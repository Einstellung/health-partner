import type { IngredientRole } from "../dishes/types";
import { foodById } from "../nutrition/foods";
import type { TemplateRole } from "../nutrition/solve";
import type { Profile, Targets } from "../nutrition/targets";
import { getLocale } from "../messages";
import { MEAL_KEYS, type DayPlan, type Meal, type MealKey, type PlannerRecord, type SolvedItem, type WeekPlan } from "../plan/types";
import { addDays, isoWeekday, weekId } from "../plan/week";
import { planLibrary, type PlanLibrary } from "../planner/library";
import { lessHave, shownName } from "../planner/packs";
import { packItem } from "../planner/trip";
import { planDayTargets } from "../planner/solve";
import { CATEGORY_ORDER, KEEPS_ORDER, type ShoppingItem } from "../plan/types";
import { freshFinishText, pickMethodForFood } from "./catalog";
import { checkComponentDraft, type ComponentDraftResult } from "./checks";
import { sauceById } from "./sauces";
import { componentPackList, roundStoredGrams, type ComponentPlanLine, type SolvedComponentPlan } from "./solve";
import { draftIncludesMeal, isBatchRef, parseComponentDraft, type ComponentDraft, type ComponentPlate } from "./types";

const PART_AT = { morning: 0, afternoon: 1, evening: 2 } as const;
const SLOT_AT = { lunch: 0.5, dinner: 1.5 } as const;

const zh = () => getLocale() === "zh-CN";

function role(r: IngredientRole): TemplateRole {
  return r === "protein" || r === "staple" ? r : r === "oil" ? "fat" : "fixed";
}

function items(lines: readonly ComponentPlanLine[]): SolvedItem[] {
  const out = new Map<string, { foodId: string; role: TemplateRole; grams: number }>();
  for (const l of lines) {
    const r = role(l.role);
    const key = `${l.food}\u0000${r}`;
    const had = out.get(key);
    if (had) had.grams += l.grams;
    else out.set(key, { foodId: l.food, role: r, grams: l.grams });
  }
  return [...out.values()].map((i) => ({ ...i, grams: roundStoredGrams(i.foodId, i.grams) }));
}

function foodShortName(id: string, isZh: boolean): string {
  const f = foodById(id);
  if (!f) return id;
  return isZh ? f.zh.replace(/（[^）]*）$/, "") : f.en || f.id.replace(/_/g, " ");
}

function isEatenRightAtPrep(draft: ComponentDraft, sessionId: string, day: number, slot: "lunch" | "dinner"): boolean {
  const s = draft.sessions.find((x) => x.id === sessionId);
  if (!s) return false;
  const firstAfter = (["lunch", "dinner"] as const).find((m) => SLOT_AT[m] > (PART_AT[s.part] ?? 9));
  return !!firstAfter && s.day === day && firstAfter === slot;
}

function plateSummary(
  draft: ComponentDraft,
  day: number,
  slot: "lunch" | "dinner",
  plate: ComponentPlate,
  lib: PlanLibrary,
  isZh: boolean,
): { name: string; searchName: string; method: string; minutes: number } {
  const prepNowParts: string[] = [];
  const reheatParts: string[] = [];
  const freshParts: string[] = [];
  const deviceMin = new Map<string, number>();

  const handleRef = (ref: { batch: string } | { food: string; method?: any }, kind: "protein" | "staple" | "veg") => {
    if (isBatchRef(ref)) {
      const b = draft.batches.find((x) => x.id === ref.batch);
      if (b) {
        const label = foodShortName(b.food, isZh);
        if (isEatenRightAtPrep(draft, b.session, day, slot)) prepNowParts.push(label);
        else reheatParts.push(label);
      }
    } else {
      const route = pickMethodForFood(ref.food, kind, lib.kitchen, ref.method);
      const mins = route.activeMin + route.waitMin;
      deviceMin.set(route.device, (deviceMin.get(route.device) ?? 0) + mins);
      freshParts.push(freshFinishText(ref.food, kind, lib.kitchen, isZh, ref.method));
    }
  };

  for (const p of plate.proteins) handleRef(p, "protein");
  if (plate.staple) handleRef(plate.staple, "staple");
  for (const v of plate.vegs) handleRef(v, "veg");

  const freshMin = deviceMin.size ? Math.max(...deviceMin.values()) : 0;

  const proteinNames = plate.proteins
    .map((p) => foodShortName(isBatchRef(p) ? (draft.batches.find((b) => b.id === p.batch)?.food ?? "") : p.food, isZh))
    .join(isZh ? "+" : " & ");
  const proteinEn = plate.proteins
    .map((p) => foodShortName(isBatchRef(p) ? (draft.batches.find((b) => b.id === p.batch)?.food ?? "") : p.food, false))
    .join(" and ");
  const stRef = plate.staple;
  const stapleName = stRef
    ? foodShortName(isBatchRef(stRef) ? (draft.batches.find((b) => b.id === stRef.batch)?.food ?? "") : stRef.food, isZh)
    : "";
  const vegNames = plate.vegs
    .map((v) => foodShortName(isBatchRef(v) ? (draft.batches.find((b) => b.id === v.batch)?.food ?? "") : v.food, isZh))
    .join(isZh ? "·" : " & ");

  const sauce = sauceById(plate.sauce);
  const sauceLabel = sauce ? (isZh ? sauce.name : sauce.nameEn) : plate.sauce;
  const titleParts = [proteinNames, stapleName, vegNames].filter(Boolean);
  const name = isZh ? `${titleParts.join(" · ")}（${sauceLabel}）` : `${titleParts.join(" · ")} (${sauceLabel})`;

  const methodClauses: string[] = [];
  if (prepNowParts.length) {
    methodClauses.push(
      isZh
        ? `取刚备好的预制组件（${prepNowParts.join("、")}）直接装盘`
        : `Plate freshly prepped ${prepNowParts.join(", ")}`,
    );
  }
  if (reheatParts.length) {
    methodClauses.push(
      isZh
        ? `冷藏取出预制组件（${reheatParts.join("、")}）复热 3–4 分钟`
        : `Reheat fridge-prepped ${reheatParts.join(", ")} (3–4 min)`,
    );
  }
  if (freshParts.length) {
    methodClauses.push(
      isZh ? `现熟：${freshParts.join("；")}` : `Cook fresh: ${freshParts.join("; ")}`,
    );
  }
  const hasPanSear = plate.proteins.some((ref) => {
    if (isBatchRef(ref)) {
      const b = draft.batches.find((x) => x.id === ref.batch);
      return !!b && pickMethodForFood(b.food, "protein", lib.kitchen, b.method).method === "pan_sear";
    }
    return pickMethodForFood(ref.food, "protein", lib.kitchen, ref.method).method === "pan_sear";
  });
  if (hasPanSear) {
    methodClauses.push(
      isZh
        ? `已用部分预算油少油煎香；配「${sauceLabel}」拌匀/蘸食`
        : `Pan-seared with budgeted oil; serve with ${sauceLabel}`,
    );
  } else {
    methodClauses.push(isZh ? `淋油并配「${sauceLabel}」拌匀/蘸食` : `Drizzle oil & serve with ${sauceLabel}`);
  }

  const minutes = Math.max(3, (reheatParts.length ? 4 : 0) + freshMin);
  return {
    name,
    searchName: `${proteinEn} bowl`.toLowerCase(),
    method: methodClauses.join(isZh ? "；" : "; "),
    minutes,
  };
}

export function dayPlansFromComponentSolved(
  plan: SolvedComponentPlan,
  draft: ComponentDraft,
  lib: PlanLibrary,
  start: string,
): DayPlan[] {
  const isZh = zh();
  const includeBreakfast = draftIncludesMeal(draft, "breakfast");
  const includeSnack = draftIncludesMeal(draft, "snack");
  return plan.days.map((solved, idx) => {
    const d = draft.days[idx]!;
    const bfDish = includeBreakfast ? lib.dish(d.breakfast) : undefined;
    const bfItems = includeBreakfast ? items(solved.meals.breakfast.lines as ComponentPlanLine[]) : [];
    const breakfast: Meal =
      !includeBreakfast || (!d.breakfast && bfItems.length === 0)
        ? { mode: "skip" }
        : {
            mode: "make",
            name: bfDish ? (isZh ? bfDish.name : bfDish.nameEn) : d.breakfast,
            searchName: (bfDish?.nameEn ?? d.breakfast).toLowerCase(),
            method: bfDish ? (isZh ? bfDish.summary : bfDish.summaryEn) : "",
            minutes: bfDish?.activeMin ?? 5,
            items: bfItems,
            solved: bfItems,
          };

    const makePlate = (slot: "lunch" | "dinner"): Meal => {
      const plate = d[slot];
      const meta = plateSummary(draft, idx + 1, slot, plate, lib, isZh);
      const solvedItems = items(solved.meals[slot].lines as ComponentPlanLine[]);
      return {
        mode: "make",
        name: meta.name,
        searchName: meta.searchName,
        method: meta.method,
        minutes: meta.minutes,
        items: solvedItems,
        solved: solvedItems,
      };
    };

    const extra = includeSnack ? [...solved.fruit, ...solved.snack] : [];
    const extraNames = [...new Set(extra.map((l) => foodById(l.food)).flatMap((f) => (f ? [shownName(f)] : [])))];
    const snackItems = items(extra as ComponentPlanLine[]);
    const snack: Meal = extra.length
      ? {
          mode: "make",
          name: extraNames.join(isZh ? "、" : ", "),
          searchName: extraNames.join(" ").toLowerCase(),
          method: "",
          minutes: 0,
          items: snackItems,
          solved: snackItems,
        }
      : { mode: "skip" };

    return {
      date: addDays(start, idx),
      breakfast,
      lunch: makePlate("lunch"),
      dinner: makePlate("dinner"),
      snack,
    };
  });
}

export interface WeekFromComponentDraft {
  result: ComponentDraftResult;
  lib: PlanLibrary;
  start: string;
  now: number;
  previous: WeekPlan | null;
  today: string;
  picks?: ComponentDraft;
}

export function weekFromComponentDraft(input: WeekFromComponentDraft): WeekPlan {
  const { result, previous, start } = input;
  if (!result.plan) throw new Error("weekFromComponentDraft needs a solved draft.");
  const fresh = dayPlansFromComponentSolved(result.plan, result.draft, input.lib, start);
  const first = fresh[0]?.date ?? start;
  const cut = first;
  const ran = !!previous?.days.some((d) => d.date >= addDays(cut, -1));
  const kept = ran && previous ? previous.days.filter((d) => d.date < cut) : [];
  const days = [...kept, ...fresh];
  const startDate = days[0]?.date ?? start;
  return {
    id: kept.length && previous ? previous.id : weekId(startDate),
    startDate,
    days,
    createdAt: input.now,
    revision: (previous?.revision ?? 0) + 1,
    planner: {
      mode: "component",
      start,
      draft: result.draft,
      ...(input.picks ? { picks: input.picks } : {}),
    },
  };
}

export function madeOnlyComponentPlan(solved: SolvedComponentPlan, plan: WeekPlan, start: string): SolvedComponentPlan {
  const byDate = new Map(plan.days.map((d) => [d.date, d]));
  const activeBatchIds = new Map<string, number>();
  const days = solved.days.map((d) => {
    const stored = byDate.get(addDays(start, d.day - 1));
    const made = (k: "breakfast" | "lunch" | "dinner") => !stored || stored[k].mode === "make";
    const lunchLines = made("lunch") ? d.meals.lunch.lines : [];
    const dinnerLines = made("dinner") ? d.meals.dinner.lines : [];
    for (const l of [...lunchLines, ...dinnerLines] as ComponentPlanLine[]) {
      if (l.batchId) activeBatchIds.set(l.batchId, (activeBatchIds.get(l.batchId) ?? 0) + l.grams);
    }
    return {
      ...d,
      meals: {
        breakfast: made("breakfast") ? d.meals.breakfast : { ...d.meals.breakfast, lines: [] },
        lunch: made("lunch") ? d.meals.lunch : { ...d.meals.lunch, lines: [] },
        dinner: made("dinner") ? d.meals.dinner : { ...d.meals.dinner, lines: [] },
      },
      fruit: !stored || stored.snack.mode === "make" ? d.fruit : [],
      snack: !stored || stored.snack.mode === "make" ? d.snack : [],
    };
  });
  return {
    ...solved,
    days,
    batches: solved.batches.map((b) => {
      const totalGrams = Math.round((activeBatchIds.get(b.id) ?? 0) * 10) / 10;
      const activeMeals = b.meals.filter((m) => {
        const stored = byDate.get(addDays(start, m.day - 1));
        return !stored || stored[m.slot].mode === "make";
      });
      return {
        ...b,
        meals: activeMeals,
        totalGrams,
        gramsPerMeal: activeMeals.length ? Math.round((totalGrams / activeMeals.length) * 10) / 10 : 0,
      };
    }),
  };
}

export function madeOnlyComponentDraft(draft: ComponentDraft, plan: WeekPlan, start: string): ComponentDraft {
  const byDate = new Map(plan.days.map((d) => [d.date, d]));
  const batches = draft.batches
    .map((b) => ({
      ...b,
      meals: b.meals.filter((m) => {
        const stored = byDate.get(addDays(start, m.day - 1));
        return !stored || stored[m.slot].mode === "make";
      }),
    }))
    .filter((b) => b.meals.length > 0);
  return { ...draft, batches };
}

export function componentShoppingList(
  solved: SolvedComponentPlan,
  draft: ComponentDraft,
  plan: WeekPlan,
  people = 1,
  have: Readonly<Record<string, number>> = {},
): ShoppingItem[] {
  const start = plan.planner?.start ?? plan.startDate;
  const times = Math.max(1, Math.round(people));
  const lines = componentPackList(madeOnlyComponentPlan(solved, plan, start), draft, times).map((l) => lessHave(l, have[l.food]));
  const items = lines.flatMap((l) => packItem(l, start) ?? []);
  return items.sort(
    (a, b) =>
      CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category) ||
      KEEPS_ORDER.indexOf(a.keeps) - KEEPS_ORDER.indexOf(b.keeps) ||
      (a.neededBy < b.neededBy ? -1 : a.neededBy > b.neededBy ? 1 : 0) ||
      a.name.localeCompare(b.name),
  );
}

export interface ComponentCheck {
  draft: ComponentDraft;
  lib: PlanLibrary;
  result: ComponentDraftResult;
}

export function checkComponentRecord(plan: WeekPlan, profile: Profile, targets: Targets): ComponentCheck | null {
  const rec: PlannerRecord | undefined = plan.planner;
  if (!rec || rec.mode !== "component") return null;
  const draft = parseComponentDraft(rec.draft);
  const lib = planLibrary(profile);
  const result = checkComponentDraft(draft, {
    profile,
    targets: planDayTargets(targets, profile, rec.start, draft.days.length),
    startWeekday: isoWeekday(rec.start),
    people: profile.people,
    library: lib,
  });
  return { draft, lib, result };
}

function overlay(old: DayPlan, next: DayPlan, onlyMade: boolean): DayPlan {
  const keys = next.planned ?? MEAL_KEYS;
  const pick = (k: MealKey) => (keys.includes(k) && (!onlyMade || old[k].mode === "make") ? next[k] : old[k]);
  return { ...old, breakfast: pick("breakfast"), lunch: pick("lunch"), dinner: pick("dinner"), snack: pick("snack") };
}

export function resolveComponentWeek(
  plan: WeekPlan,
  profile: Profile,
  targets: Targets,
  again: { draft: ComponentDraft; lib: PlanLibrary; solved: SolvedComponentPlan } | null = null,
): WeekPlan {
  const rec = plan.planner;
  if (!rec || rec.mode !== "component") return plan;
  const resolved =
    again ??
    (() => {
      const c = checkComponentRecord(plan, profile, targets);
      return c?.result.plan ? { draft: c.draft, lib: c.lib, solved: c.result.plan } : null;
    })();
  if (!resolved) return plan;
  const fresh = dayPlansFromComponentSolved(resolved.solved, resolved.draft, resolved.lib, rec.start);
  const byDate = new Map(fresh.map((d) => [d.date, d]));
  const days = plan.days.map((old) => {
    const next = byDate.get(old.date);
    return next ? overlay(old, next, true) : old;
  });
  return { ...plan, days };
}

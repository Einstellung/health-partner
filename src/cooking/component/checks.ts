import { FRIDGE_DAYS_AFTER_COOK } from "../dishes/methods";
import { isFishOrSeafood } from "../dishes/check";
import { getLocale } from "../messages";
import { foodById, type Food } from "../nutrition/foods";
import { isCookingOil } from "../nutrition/targets";
import { DAY_KCAL_FLOOR } from "../plan/checks";
import {
  calciumSources,
  DAY_PROTEIN_FLOOR,
  DAY_SODIUM_MG,
  fishMinimum,
  FRUIT_PORTIONS,
  hasCalciumSource,
  proteinKindsMinimum,
  redMeatCap,
  sameProteinMaxMeals,
  vegKindsMinimum,
  WHOLE_GRAIN_SHARE,
  type DraftContext,
  type DraftRule,
} from "../planner/checks";
import { MAX_PLAN_DAYS, MAX_PREP_SESSIONS, PREP_DAY, sortSessions, type MainSlot, type PlanSlot } from "../planner/draft";
import { planLibrary, type PlanLibrary } from "../planner/library";
import { leftoverMatters, shownName, type PackLine } from "../planner/packs";
import { sessionForMeal } from "../planner/rice";
import type { PlanLine, SolvedDay } from "../planner/solve";
import type { StoragePlan } from "../planner/storage";
import { canBatchFood, canUseComponentFood, isRiceFood } from "./catalog";
import { sauceBlocked, sauceById } from "./sauces";
import { componentBatchRawRange, componentPackList, solveComponentDraft, type SolvedComponentPlan } from "./solve";
import { planComponentStorage } from "./storage";
import {
  ALL_COMPONENT_MEALS,
  draftIncludesMeal,
  isBatchRef,
  type ComponentDraft,
  type ComponentKind,
  type ComponentPlate,
  type ComponentRef,
} from "./types";

export type ComponentRule =
  | DraftRule
  | "batch_kind"
  | "plate_protein"
  | "plate_veg"
  | "sauce"
  | "sauce_blocked"
  | "fat"
  | "protein_high";

export interface ComponentProblem {
  rule: ComponentRule;
  severity?: "error" | "warning";
  message: string;
  day?: number;
  slot?: PlanSlot;
  batch?: string;
  food?: string;
  over?: number;
}

export function hardComponentProblems(problems: readonly ComponentProblem[]): ComponentProblem[] {
  return problems.filter((p) => p.severity !== "warning");
}

export interface ComponentDraftResult {
  problems: ComponentProblem[];
  notes: string[];
  draft: ComponentDraft;
  plan: SolvedComponentPlan | null;
  shopping: PackLine[];
  storage: StoragePlan | null;
}

const DAY_VEG = { realG: 300, deepShare: 0.5 } as const;
const PART_AT = { morning: 0, afternoon: 1, evening: 2 } as const;
const SLOT_AT = { lunch: 0.5, dinner: 1.5 } as const;

const isPulse = (f: Food | undefined) => f?.proteinCategory === "soy" || f?.proteinCategory === "legume";
const g = (n: number) => Math.round(n);
const dayWord = (day: number) => (day === PREP_DAY ? "Day 0 (the prep day)" : `Day ${day}`);
const mealWord = (day: number, slot: PlanSlot) => `Day ${day} ${slot}`;

function vegOf(lines: readonly PlanLine[]): { real: number; deep: number; kinds: Set<string> } {
  let real = 0;
  let deep = 0;
  const kinds = new Set<string>();
  for (const l of lines) {
    const f = foodById(l.food);
    if (l.role !== "veg" || !f || f.aromatic) continue;
    real += l.grams;
    if (f.deepColor) deep += l.grams;
    kinds.add(l.food);
  }
  return { real, deep, kinds };
}

const vegShort = (v: { real: number; deep: number }) => v.real < DAY_VEG.realG || v.deep < DAY_VEG.deepShare * v.real;

function structureProblems(draft: ComponentDraft, lib: PlanLibrary, ctx: DraftContext): ComponentProblem[] {
  const out: ComponentProblem[] = [];
  const n = draft.days.length;
  if (n < 1 || n > MAX_PLAN_DAYS) {
    out.push({
      rule: "days",
      message: `The plan has ${n} days; it covers 1 to ${MAX_PLAN_DAYS}.`,
    });
    return out;
  }

  if (draft.sessions.length > MAX_PREP_SESSIONS) {
    out.push({
      rule: "sessions",
      message: `The draft has ${draft.sessions.length} prep sessions; at most ${MAX_PREP_SESSIONS} is allowed.`,
    });
  }

  const sessionIds = new Set<string>();
  const sessionTimes = new Set<string>();
  for (const s of sortSessions(draft.sessions)) {
    if (!s.id || sessionIds.has(s.id)) {
      out.push({
        rule: "session",
        message: `Duplicate or empty prep session id "${s.id}".`,
      });
      continue;
    }
    sessionIds.add(s.id);
    if (!(s.day >= PREP_DAY && s.day <= n) || !(s.part in PART_AT)) {
      out.push({
        rule: "session",
        message: `Session ${s.id} is on day ${s.day} ${s.part}; it must be day 0..${n} and morning, afternoon, or evening.`,
      });
      continue;
    }
    const timeKey = `${s.day}:${s.part}`;
    if (sessionTimes.has(timeKey)) {
      out.push({
        rule: "sessions",
        message: `Session ${s.id} shares ${dayWord(s.day)} ${s.part} with another prep session; put each session at a different time.`,
      });
    } else {
      sessionTimes.add(timeKey);
    }
    const slots = ctx.profile.cookSlots ?? [];
    const weekday = ((ctx.startWeekday - 1 + s.day - 1 + 7) % 7) + 1;
    if (slots.length && !slots.some((c) => c.weekday === weekday && c.part === s.part)) {
      out.push({
        rule: "cook_slot",
        message: `Session ${s.id} is on ${dayWord(s.day)} ${s.part}, outside the profile's cookSlots.`,
      });
    }
  }

  const batchById = new Map<string, ComponentDraft["batches"][number]>();
  for (const b of draft.batches) {
    if (!b.id || batchById.has(b.id)) {
      out.push({ rule: "pot", batch: b.id, message: `Duplicate or empty batch id "${b.id}".` });
    } else {
      batchById.set(b.id, b);
    }
  }
  const batchMultiProtein = new Set<string>();
  for (const d of draft.days) {
    for (const slot of ["lunch", "dinner"] as const) {
      if (d[slot].proteins.length >= 2) {
        for (const ref of d[slot].proteins) {
          if (isBatchRef(ref)) batchMultiProtein.add(ref.batch);
        }
      }
    }
  }

  for (const b of draft.batches) {
    const food = foodById(b.food);
    if (!food) {
      out.push({ rule: "dish", batch: b.id, food: b.food, message: `Batch ${b.id}: unknown food "${b.food}".` });
      continue;
    }
    if (lib.foodBlocked(b.food)) {
      out.push({
        rule: "dish_blocked",
        batch: b.id,
        food: b.food,
        message: `Batch ${b.id}: ${food.zh} (${b.food}) is blocked by dislikes or unavailable.`,
      });
    }
    const batchCheck = canBatchFood(b.food, b.kind);
    if (!batchCheck.ok) {
      const rule: ComponentRule =
        food.proteinCategory === "seafood" || food.tags.includes("fish") || food.tags.includes("seafood")
          ? "fresh_fish"
          : "batch_kind";
      out.push({ rule, batch: b.id, food: b.food, message: `Batch ${b.id}: ${batchCheck.reason}` });
    }
    if (b.rawG !== undefined && b.kind !== "protein") {
      out.push({
        rule: "pot",
        batch: b.id,
        food: b.food,
        message: `Batch ${b.id} (${b.food}) is ${b.kind}; rawG overrides are only supported for protein batches.`,
      });
    }
    const seenMeals = new Set<string>();
    const validMeals: { day: number; slot: MainSlot }[] = [];
    for (const m of b.meals) {
      if (!Number.isInteger(m.day) || m.day < 1 || m.day > n || (m.slot !== "lunch" && m.slot !== "dinner")) {
        out.push({
          rule: "pot_meals",
          batch: b.id,
          message: `Batch ${b.id}: invalid meal reference day=${String(m.day)} slot="${String(m.slot)}" (must be day 1..${n} and lunch or dinner).`,
        });
        continue;
      }
      const key = `${m.day}:${m.slot}`;
      if (seenMeals.has(key)) {
        out.push({
          rule: "pot_link",
          batch: b.id,
          day: m.day,
          slot: m.slot,
          message: `Batch ${b.id}: duplicate meal entry ${mealWord(m.day, m.slot)}.`,
        });
        continue;
      }
      seenMeals.add(key);
      const plate = draft.days[m.day - 1]?.[m.slot];
      const refs = plate ? [...plate.proteins, ...(plate.staple ? [plate.staple] : []), ...plate.vegs] : [];
      if (!refs.some((ref) => isBatchRef(ref) && ref.batch === b.id)) {
        out.push({
          rule: "pot_link",
          batch: b.id,
          day: m.day,
          slot: m.slot,
          message: `Batch ${b.id} lists ${mealWord(m.day, m.slot)}, but that plate does not reference batch ${b.id}.`,
        });
      } else {
        validMeals.push(m);
      }
    }
    if (!b.meals.length) {
      out.push({ rule: "pot_meals", batch: b.id, message: `Batch ${b.id} (${b.food}) has no meals assigned.` });
    } else if (b.rawG !== undefined) {
      const people = ctx.people ?? 1;
      const range = componentBatchRawRange(b.food, b.meals.length, people, batchMultiProtein.has(b.id));
      if (!Number.isFinite(b.rawG) || b.rawG <= 0) {
        out.push({ rule: "pot", batch: b.id, message: `Batch ${b.id}: rawG must be positive.` });
      } else if (range && (b.rawG < range.min || b.rawG > range.max)) {
        out.push({
          rule: "pot",
          batch: b.id,
          food: b.food,
          message: `Batch ${b.id} (${b.food}): rawG ${g(b.rawG)}g is outside ${range.min}–${range.max}g for ${b.meals.length} meals (${people} person(s)).`,
        });
      }
    }
    const session = draft.sessions.find((s) => s.id === b.session);
    if (!session) {
      out.push({ rule: "session", batch: b.id, message: `Batch ${b.id} references unknown session "${b.session}".` });
    } else if (session.part in PART_AT) {
      for (const m of validMeals) {
        const after = m.day - session.day;
        if (after < 0 || (after === 0 && SLOT_AT[m.slot] < PART_AT[session.part])) {
          out.push({
            rule: "fridge",
            batch: b.id,
            day: m.day,
            slot: m.slot,
            message: `Batch ${b.id}: ${mealWord(m.day, m.slot)} comes before prep session (${dayWord(session.day)} ${session.part}).`,
          });
        } else if (after > FRIDGE_DAYS_AFTER_COOK) {
          out.push({
            rule: "fridge",
            batch: b.id,
            day: m.day,
            slot: m.slot,
            message: `Batch ${b.id} (${b.food}): ${mealWord(m.day, m.slot)} is ${after} days after prep (max ${FRIDGE_DAYS_AFTER_COOK} fridge days).`,
          });
        }
      }
    }
  }

  const riceUsed = new Set<string>();
  const riceBySession = new Map<string, Set<string>>();
  const recordRice = (food: string, day: number, slot: MainSlot, batchSession?: string) => {
    riceUsed.add(food);
    const owner = batchSession ?? sessionForMeal(draft.sessions, { day, slot })?.id ?? "__pre__";
    const set = riceBySession.get(owner) ?? new Set<string>();
    set.add(food);
    riceBySession.set(owner, set);
  };
  const checkRef = (ref: ComponentRef, expectedKind: ComponentKind, day: number, slot: MainSlot) => {
    const at = mealWord(day, slot);
    if (isBatchRef(ref)) {
      const b = batchById.get(ref.batch);
      if (!b) {
        out.push({ rule: "pot", day, slot, message: `${at}: references unknown batch "${ref.batch}".` });
        return;
      }
      if (b.kind !== expectedKind) {
        out.push({ rule: "batch_kind", day, slot, batch: b.id, message: `${at}: batch ${b.id} is ${b.kind}, not ${expectedKind}.` });
      }
      if (!b.meals.some((m) => m.day === day && m.slot === slot)) {
        out.push({ rule: "pot_link", day, slot, batch: b.id, message: `${at} uses batch ${b.id}, but the batch omits ${at}.` });
      }
      if (expectedKind === "staple" && isRiceFood(b.food)) recordRice(b.food, day, slot, b.session);
      return;
    }
    const f = foodById(ref.food);
    if (!f) {
      out.push({ rule: "dish", day, slot, food: ref.food, message: `${at}: unknown ${expectedKind} food "${ref.food}".` });
      return;
    }
    if (lib.foodBlocked(ref.food)) {
      out.push({ rule: "dish_blocked", day, slot, food: ref.food, message: `${at}: ${f.zh} (${ref.food}) is blocked.` });
    }
    const freshCheck = canUseComponentFood(ref.food, expectedKind, "fresh");
    if (!freshCheck.ok) {
      out.push({
        rule: f.roles.includes(expectedKind === "protein" ? "protein" : expectedKind === "staple" ? "staple" : "veg")
          ? "batch_kind"
          : "dish_role",
        day,
        slot,
        food: ref.food,
        message: `${at}: ${freshCheck.reason}`,
      });
    }
    if (expectedKind === "staple" && isRiceFood(ref.food)) recordRice(ref.food, day, slot);
  };

  const refKey = (r: ComponentRef) => (isBatchRef(r) ? `batch:${r.batch}` : `food:${r.food}`);

  const checkPlate = (day: number, slot: MainSlot, plate: ComponentPlate) => {
    const at = mealWord(day, slot);
    if (plate.proteins.length < 1 || plate.proteins.length > 2) {
      out.push({ rule: "plate_protein", day, slot, message: `${at}: needs 1 to 2 proteins (got ${plate.proteins.length}).` });
    }
    const pKeys = new Set<string>();
    for (const p of plate.proteins) {
      const k = refKey(p);
      if (pKeys.has(k)) {
        out.push({ rule: "plate_protein", day, slot, message: `${at}: duplicate protein reference ${k}.` });
      }
      pKeys.add(k);
      checkRef(p, "protein", day, slot);
    }
    if (plate.staple) checkRef(plate.staple, "staple", day, slot);
    if (plate.vegs.length < 1 || plate.vegs.length > 3) {
      out.push({ rule: "plate_veg", day, slot, message: `${at}: needs 1 to 3 vegetables (got ${plate.vegs.length}).` });
    }
    const vKeys = new Set<string>();
    for (const v of plate.vegs) {
      const k = refKey(v);
      if (vKeys.has(k)) {
        out.push({ rule: "plate_veg", day, slot, message: `${at}: duplicate vegetable reference ${k}.` });
      }
      vKeys.add(k);
      checkRef(v, "veg", day, slot);
    }
    const sauce = sauceById(plate.sauce);
    if (!sauce) {
      out.push({ rule: "sauce", day, slot, message: `${at}: unknown dipping sauce "${plate.sauce}".` });
    } else {
      const blocked = sauceBlocked(sauce, lib);
      if (blocked) {
        out.push({
          rule: "sauce_blocked",
          day,
          slot,
          food: blocked,
          message: `${at}: dipping sauce ${sauce.nameEn} (${sauce.id}) uses blocked ingredient ${blocked}.`,
        });
      }
    }
    if (plate.oil) {
      const oilFood = foodById(plate.oil);
      if (!oilFood || !oilFood.roles.includes("fat") || (!isCookingOil(plate.oil) && plate.oil !== "sesame_oil")) {
        out.push({
          rule: "fat",
          day,
          slot,
          food: plate.oil,
          message: `${at}: invalid oil "${plate.oil}". Use a cooking oil (olive_oil, canola_oil, peanut_oil, or sesame_oil).`,
        });
      } else if (lib.foodBlocked(plate.oil)) {
        out.push({ rule: "dish_blocked", day, slot, food: plate.oil, message: `${at}: oil ${plate.oil} is blocked.` });
      }
    }
  };

  const includeBreakfast = draftIncludesMeal(draft, "breakfast");
  const includeSnack = draftIncludesMeal(draft, "snack");

  draft.days.forEach((d, idx) => {
    const day = idx + 1;
    if (includeBreakfast) {
      const bf = lib.dish(d.breakfast);
      if (!bf || bf.role !== "breakfast") {
        const block = lib.blocked(d.breakfast);
        out.push({
          rule: block ? "dish_blocked" : "dish",
          day,
          slot: "breakfast",
          ...(block ? { food: block.food } : {}),
          message: block
            ? `Day ${day} breakfast (${d.breakfast}) is blocked by ${block.food}.`
            : `Day ${day}: invalid or missing breakfast "${d.breakfast}".`,
        });
      }
    }
    if (includeSnack) {
      for (const fId of d.fruit) {
        const f = foodById(fId);
        if (!f?.roles.includes("fruit")) {
          out.push({ rule: "fruit_food", day, food: fId, message: `Day ${day}: "${fId}" is not a valid fruit.` });
        } else if (lib.foodBlocked(fId)) {
          out.push({ rule: "dish_blocked", day, food: fId, message: `Day ${day}: fruit ${fId} is blocked.` });
        }
      }
    }
    checkPlate(day, "lunch", d.lunch);
    checkPlate(day, "dinner", d.dinner);
  });

  if (draft.sessions.length <= 1) {
    if (riceUsed.size > 1) {
      out.push({
        rule: "one_rice",
        message: `Plan uses ${riceUsed.size} rice varieties (${[...riceUsed].join(", ")}); use at most one rice variety per plan.`,
      });
    }
  } else {
    for (const [scope, varieties] of riceBySession) {
      if (varieties.size > 1) {
        const label = scope === "__pre__" ? "before the first session" : `in session "${scope}"`;
        out.push({
          rule: "one_rice",
          message: `Plan uses ${varieties.size} rice varieties ${label} (${[...varieties].join(", ")}); use at most one rice variety per session window.`,
        });
      }
    }
  }

  return out;
}

const mainLines = (d: SolvedDay) => [...d.meals.lunch.lines, ...d.meals.dinner.lines];
const dayLines = (d: SolvedDay) => [...d.meals.breakfast.lines, ...mainLines(d), ...d.fruit, ...d.snack];

const SOFT_SODIUM_TARGET_MG = 1800;

function solvedProblems(
  plan: SolvedComponentPlan,
  draft: ComponentDraft,
  lib: PlanLibrary,
  shopping: readonly PackLine[],
): ComponentProblem[] {
  const out: ComponentProblem[] = [];
  const n = plan.days.length;
  const includeBreakfast = draftIncludesMeal(draft, "breakfast");
  const includeSnack = draftIncludesMeal(draft, "snack");
  const isPartialMeals = !includeBreakfast || !includeSnack;
  const meals = plan.days.flatMap((d) =>
    (["breakfast", "lunch", "dinner"] as const).map((slot) => ({ day: d.day, slot, lines: d.meals[slot].lines })),
  );
  const mainMeals = meals.filter((m) => m.slot !== "breakfast");

  const red = mainMeals.filter((m) =>
    m.lines.some((l) => l.source === "main" && l.role === "protein" && foodById(l.food)?.proteinCategory === "meat"),
  );
  if (red.length > redMeatCap(n)) {
    out.push({
      rule: "red_meat",
      severity: "warning",
      message: `Red meat appears in ${red.length} main meals; a ${n}-day plan allows at most ${redMeatCap(n)}.`,
      over: red.length - redMeatCap(n),
    });
  }

  const legumeDay = plan.days.map((d) =>
    dayLines(d).some((l) => (l.role === "protein" || l.role === "staple") && isPulse(foodById(l.food))),
  );
  const span = Math.min(3, n);
  for (let start = 0; start + span <= n; start++) {
    if (!legumeDay.slice(start, start + span).some(Boolean)) {
      out.push({
        rule: "legumes",
        severity: "warning",
        day: start + 1,
        over: 1,
        message: `No beans, tofu, or soy milk in ${span === n ? "the plan" : `Days ${start + 1}..${start + span}`}.`,
      });
    }
  }

  let servings = 0;
  let whole = 0;
  for (const m of meals) {
    const staples = m.lines.filter((l) => l.role === "staple" && !isPulse(foodById(l.food)));
    for (const l of staples) {
      servings++;
      if (foodById(l.food)?.wholeGrain) whole++;
    }
  }
  if (servings > 0 && whole < WHOLE_GRAIN_SHARE * servings) {
    out.push({
      rule: "whole_grain",
      severity: "warning",
      over: Math.ceil(WHOLE_GRAIN_SHARE * servings) - whole,
      message: `${whole} of ${servings} staple servings are whole grain; at least half must be.`,
    });
  }

  const allVegKinds = new Set<string>();
  for (const d of plan.days) {
    // Post-solve audit: verify every emitted ingredient exists and is not blocked.
    for (const slot of ["breakfast", "lunch", "dinner"] as const) {
      for (const l of d.meals[slot].lines) {
        const f = foodById(l.food);
        if (!f) {
          out.push({ rule: "dish", day: d.day, slot, food: l.food, message: `${mealWord(d.day, slot)}: solver emitted unknown food "${l.food}".` });
        } else if (lib.foodBlocked(l.food)) {
          out.push({ rule: "dish_blocked", day: d.day, slot, food: l.food, message: `${mealWord(d.day, slot)}: blocked food "${l.food}" cannot appear in solved plan.` });
        }
      }
    }
    for (const l of [...d.fruit, ...d.snack]) {
      const f = foodById(l.food);
      if (!f) {
        out.push({ rule: "dish", day: d.day, food: l.food, message: `Day ${d.day}: solver emitted unknown food "${l.food}".` });
      } else if (lib.foodBlocked(l.food)) {
        out.push({ rule: "dish_blocked", day: d.day, food: l.food, message: `Day ${d.day}: blocked food "${l.food}" cannot appear in snack/fruit.` });
      }
    }

    const v = vegOf(mainLines(d));
    if (vegShort(v)) {
      out.push({
        rule: "vegetables",
        day: d.day,
        over: Math.max(0, DAY_VEG.realG - v.real) + Math.max(0, DAY_VEG.deepShare * Math.max(v.real, DAY_VEG.realG) - v.deep),
        message: `Day ${d.day} has ${g(v.real)}g real vegetables (${g(v.deep)}g deep-colored); needs >= ${DAY_VEG.realG}g and >= 50% deep-colored.`,
      });
    }
    const kinds = vegOf(dayLines(d)).kinds;
    for (const k of kinds) allVegKinds.add(k);
    if (kinds.size < 2) {
      out.push({ rule: "veg_variety", severity: "warning", day: d.day, over: 2 - kinds.size, message: `Day ${d.day} has only ${kinds.size} vegetable kind; needs >= 2.` });
    }

    if (includeSnack) {
      const fruit = d.fruit.length + d.meals.breakfast.lines.filter((l) => l.role === "fruit").length;
      if (fruit < FRUIT_PORTIONS.min || fruit > FRUIT_PORTIONS.max) {
        out.push({ rule: "fruit", severity: "warning", day: d.day, over: Math.abs(fruit - 2), message: `Day ${d.day} has ${fruit} fruit portions (needs ${FRUIT_PORTIONS.min}..${FRUIT_PORTIONS.max}).` });
      }
    }

    if (!hasCalciumSource(dayLines(d))) {
      out.push({
        rule: "calcium",
        severity: "warning",
        day: d.day,
        over: 1 - calciumSources(dayLines(d)),
        message: `Day ${d.day} lacks a full calcium source (milk, yogurt, firm/dried tofu, sesame paste, sardines, or bok choy/gai lan).`,
      });
    }
    if (d.totals.sodium > DAY_SODIUM_MG) {
      out.push({
        rule: "sodium",
        day: d.day,
        over: d.totals.sodium - DAY_SODIUM_MG,
        message: `Day ${d.day} sodium is ${g(d.totals.sodium)}mg (max ${DAY_SODIUM_MG}mg).`,
      });
    } else if (d.totals.sodium > SOFT_SODIUM_TARGET_MG) {
      out.push({
        rule: "sodium",
        severity: "warning",
        day: d.day,
        over: d.totals.sodium - SOFT_SODIUM_TARGET_MG,
        message: `Day ${d.day} sodium is ${g(d.totals.sodium)}mg (approaching ${DAY_SODIUM_MG}mg limit; soft target ${SOFT_SODIUM_TARGET_MG}mg).`,
      });
    }
    if (isPartialMeals) {
      const includedMeals = ALL_COMPONENT_MEALS.filter((m) => draftIncludesMeal(draft, m));
      const includedProtTarget = includedMeals.reduce((sum, slot) => sum + (d.target.meals[slot]?.protein ?? 0), 0);
      const floor = 0.85 * includedProtTarget;
      if (d.totals.protein < floor) {
        const mealLabels = includedMeals.join(", ");
        out.push({
          rule: "protein",
          severity: "warning",
          day: d.day,
          over: floor - d.totals.protein,
          message: `Day ${d.day} planned meals provide only ${g(d.totals.protein)}g protein, below the ${g(Math.round(floor))}g floor for ${mealLabels}.`,
        });
      }
    } else if (d.totals.protein < DAY_PROTEIN_FLOOR * d.target.protein) {
      out.push({
        rule: "protein",
        day: d.day,
        over: DAY_PROTEIN_FLOOR * d.target.protein - d.totals.protein,
        message: `Day ${d.day} protein ${g(d.totals.protein)}g is below 90% of ${g(d.target.protein)}g.`,
      });
    }
    const highProteinThreshold = Math.round(d.target.protein * 1.15);
    if (d.totals.protein > highProteinThreshold) {
      const excess = Math.round(d.totals.protein - d.target.protein);
      out.push({
        rule: "protein_high",
        severity: "warning",
        day: d.day,
        over: excess,
        message: `Day ${d.day} protein ${g(d.totals.protein)}g is +${excess}g over target ${g(d.target.protein)}g (>115% threshold ${highProteinThreshold}g).`,
      });
    }
    if (!isPartialMeals && d.totals.kcal < DAY_KCAL_FLOOR * d.target.kcal) {
      out.push({
        rule: "kcal",
        day: d.day,
        over: DAY_KCAL_FLOOR * d.target.kcal - d.totals.kcal,
        message: `Day ${d.day} calories ${g(d.totals.kcal)} kcal are below 90% of ${g(d.target.kcal)} kcal.`,
      });
    }
    if (!isPartialMeals && d.totals.fat < d.target.fatFloor - 1) {
      out.push({
        rule: "fat",
        day: d.day,
        over: d.target.fatFloor - d.totals.fat,
        message: `Day ${d.day} fat ${g(d.totals.fat)}g is below fat floor ${g(d.target.fatFloor)}g.`,
      });
    }
  }

  if (allVegKinds.size < vegKindsMinimum(n)) {
    out.push({
      rule: "veg_variety",
      severity: "warning",
      over: vegKindsMinimum(n) - allVegKinds.size,
      message: `Plan has ${allVegKinds.size} vegetable kinds; needs >= ${vegKindsMinimum(n)}.`,
    });
  }

  const proteins = meals.flatMap((m) => m.lines.filter((l) => l.role === "protein").map((l) => ({ ...m, food: foodById(l.food) })));
  const pKinds = new Set(proteins.map((p) => p.food?.proteinCategory).filter(Boolean));
  if (pKinds.size < proteinKindsMinimum(n)) {
    out.push({
      rule: "protein_variety",
      severity: "warning",
      over: proteinKindsMinimum(n) - pKinds.size,
      message: `Plan uses ${pKinds.size} protein categories; needs >= ${proteinKindsMinimum(n)}.`,
    });
  }

  const perFood = new Map<string, Set<string>>();
  for (const m of mainMeals) {
    for (const l of m.lines) {
      if (l.source !== "main" || l.role !== "protein") continue;
      perFood.set(l.food, (perFood.get(l.food) ?? new Set()).add(`${m.day}:${m.slot}`));
    }
  }
  const maxPerProtein = sameProteinMaxMeals(n);
  for (const [food, at] of perFood) {
    if (at.size > maxPerProtein) {
      out.push({
        rule: "same_protein",
        severity: "warning",
        food,
        over: at.size - maxPerProtein,
        message: `${food} appears in ${at.size} main meals (max ${maxPerProtein}).`,
      });
    }
  }

  const fishWanted = fishMinimum(n);
  const canFish = ["salmon", "cod", "frozen_tilapia_fillet", "basa_fillet", "frozen_shrimp", "white_shrimp", "canned_tuna_water", "canned_salmon", "canned_sardine", "canned_mackerel_tomato"].some(
    (id) => !lib.foodBlocked(id),
  );
  const fishCount = meals.filter((m) =>
    m.lines.some((l) => {
      const f = foodById(l.food);
      return l.role === "protein" && f && isFishOrSeafood(f);
    }),
  ).length;
  if (canFish && fishCount < fishWanted) {
    out.push({ rule: "fish", severity: "warning", over: fishWanted - fishCount, message: `Plan needs at least ${fishWanted} fish/seafood meal(s).` });
  }

  for (const line of shopping) {
    if (!leftoverMatters(line) || !line.leftover) continue;
    const food = foodById(line.food);
    out.push({
      rule: "leftover",
      food: line.food,
      over: line.leftover.grams,
      message: `${food ? shownName(food) : line.food} (${line.food}) leaves ${g(line.leftover.grams)}g unused before Day ${line.leftover.spoilsDay}.`,
    });
  }

  return out;
}

export function checkComponentDraft(
  input: ComponentDraft,
  ctx: DraftContext,
  opts: { storage?: boolean } = {},
): ComponentDraftResult {
  const lib = ctx.library ?? planLibrary(ctx.profile);
  const draft: ComponentDraft = JSON.parse(JSON.stringify(input)) as ComponentDraft;
  const structure = structureProblems(draft, lib, ctx);
  if (structure.length || ctx.targets.length < draft.days.length) {
    return { problems: structure, notes: [], draft, plan: null, shopping: [], storage: null };
  }
  const people = ctx.people ?? 1;
  const plan = solveComponentDraft(draft, lib, ctx.targets, people);
  const shopping = componentPackList(plan, draft, people);
  const storage =
    opts.storage === false
      ? null
      : planComponentStorage({ draft, plan, shopping, profile: ctx.profile, library: lib, people });
  const notes: string[] = [];
  const includeBreakfast = draftIncludesMeal(draft, "breakfast");
  const includeSnack = draftIncludesMeal(draft, "snack");
  if (!includeBreakfast || !includeSnack) {
    const includedLabels = ALL_COMPONENT_MEALS.filter((m) => draftIncludesMeal(draft, m));
    const zh = getLocale() === "zh-CN";
    const mealLabels = zh ? includedLabels.join("、") : includedLabels.join(", ");
    for (const d of plan.days) {
      const kcalGap = Math.max(0, Math.round(d.target.kcal - d.totals.kcal));
      const proteinGap = Math.max(0, Math.round(d.target.protein - d.totals.protein));
      const fatGap = d.totals.fat < d.target.fatFloor ? Math.round(d.target.fatFloor - d.totals.fat) : 0;
      notes.push(
        zh
          ? `第 ${d.day} 天（仅${mealLabels}）提供 ${g(d.totals.kcal)} kcal / ${g(d.totals.protein)}g 蛋白 / ${g(d.totals.fat)}g 脂肪，距全天目标还差约 ${kcalGap} kcal / ${proteinGap}g 蛋白${fatGap > 0 ? ` / ${fatGap}g 脂肪` : ""}，可由未排餐次自行补充。`
          : `Day ${d.day} (${mealLabels} only): ${g(d.totals.kcal)} kcal / ${g(d.totals.protein)}g P / ${g(d.totals.fat)}g F; gap vs full-day target ~${kcalGap} kcal / ${proteinGap}g P${fatGap > 0 ? ` / ${fatGap}g F` : ""} for self-managed meals.`,
      );
    }
  }
  for (const d of plan.days) {
    if (d.snack.length) {
      const what = d.snack.map((l) => `${foodById(l.food)?.zh ?? l.food} ${g(l.grams)}g`).join(" + ");
      notes.push(
        getLocale() === "zh-CN"
          ? `第 ${d.day} 天补充加餐（${what}）以满足热量目标。`
          : `Added snack (${what}) on Day ${d.day} to meet calorie target.`,
      );
    }
  }
  return {
    problems: solvedProblems(plan, draft, lib, shopping),
    notes,
    draft,
    plan,
    shopping,
    storage,
  };
}

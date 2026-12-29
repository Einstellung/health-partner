import { FRIDGE_DAYS_AFTER_COOK } from "../dishes/methods";
import type { Dish } from "../dishes/types";
import { isAnimalMeatOrSeafood } from "../inventory";
import { getLocale } from "../messages";
import { dislikeKnown, dislikeTag, findFoodCandidates, foodById, FOODS, type Food } from "../nutrition/foods";
import type { CookPart } from "../nutrition/targets";
import { calciumSources, fishMinimum, FRUIT_PORTIONS, proteinKindsMinimum, redMeatCap, sameProteinMaxMeals, type DraftContext } from "../planner/checks";
import { DEFAULT_PLAN_DAYS, MAX_PLAN_DAYS, MAX_PREP_SESSIONS, SESSION_PART_ORDER, sortSessions, type DraftSession, type MainSlot, type MealAt } from "../planner/draft";
import { planLibrary, type PlanLibrary } from "../planner/library";
import { buyFor, isRawFlesh, leftoverChecked, shownName } from "../planner/packs";
import { sessionForMeal } from "../planner/rice";
import { fruitPortionG, growBreakfast, type SolvedDay } from "../planner/solve";
import {
  BATCH_PROTEIN_IDS,
  canBatchFood,
  canUseComponentFood,
  FRESH_PROTEIN_IDS,
  isCatalogFood,
  isRiceFood,
  listCatalogFoods,
} from "./catalog";
import { checkComponentDraft, hardComponentProblems, type ComponentDraftResult } from "./checks";
import { allDippingSauces, sauceBlocked, sauceTotals } from "./sauces";
import {
  ALL_COMPONENT_MEALS,
  draftIncludesMeal,
  isBatchRef,
  type ComponentBatch,
  type ComponentDraft,
  type ComponentKind,
  type ComponentMealSlot,
  type ComponentRef,
} from "./types";

const FRUIT_ORDER = ["apple", "banana", "orange", "mandarin", "pear", "kiwi"];
const DEFAULT_SAUCE_PRIORITY = [
  "chopped_chili_soy",
  "sesame_soy",
  "black_pepper_garlic",
  "lemon_herb_olive",
  "teriyaki_ginger",
] as const;
const PROTEIN_FAMILY: Readonly<Record<string, string>> = {
  chicken_breast: "chicken_breast",
  chicken_tender: "chicken_breast",
  ready_chicken_breast: "chicken_breast",
  beef_shank_raw: "beef",
  lean_beef: "beef",
  braised_beef_shank: "beef",
  beef_hotpot_slices: "beef",
  lean_pork_leg: "pork",
  pork_tenderloin: "pork",
  frozen_shrimp: "shrimp",
  white_shrimp: "shrimp",
  basa_fillet: "white_fish",
  frozen_tilapia_fillet: "white_fish",
  cod: "white_fish",
  salmon: "salmon",
  canned_salmon: "salmon",
  dried_tofu: "dried_tofu",
  spiced_dried_tofu: "dried_tofu",
};
const FOOD_HINT_ALIASES: Readonly<Record<string, string>> = {
  白米饭: "rice_cooked",
  米饭: "rice_cooked",
  大米: "rice_cooked",
  "white rice": "rice_cooked",
  糙米饭: "brown_rice_cooked",
  糙米: "brown_rice_cooked",
  杂粮饭: "multigrain_rice_raw",
};
const proteinFamily = (id: string) => PROTEIN_FAMILY[id] ?? id;
const PRIMARY_PROTEIN_POOL = [
  "chicken_thigh",
  "chicken_breast",
  "chicken_tender",
  "ready_chicken_breast",
  "beef_shank_raw",
  "lean_beef",
  "braised_beef_shank",
  "lean_pork_leg",
  "pork_tenderloin",
  "frozen_shrimp",
  "white_shrimp",
  "salmon",
  "cod",
  "basa_fillet",
  "frozen_tilapia_fillet",
  "canned_tuna_water",
  "canned_salmon",
] as const;
const PRIMARY_PROTEIN_SET: ReadonlySet<string> = new Set(PRIMARY_PROTEIN_POOL);
const SECONDARY_PROTEIN_POOL = [...new Set([...BATCH_PROTEIN_IDS, ...FRESH_PROTEIN_IDS])].filter(
  (id) => !PRIMARY_PROTEIN_SET.has(id),
);
const CALCIUM_BREAKFAST_PRIORITY = ["milk_toast_boiled_egg", "yogurt_oats_blueberry_walnut", "yogurt_blueberry_toast_egg", "chicken_wrap_milk"];
const LOW_SODIUM_VEG_TOPUPS = [
  "frozen_broccoli",
  "frozen_spinach",
  "carrot",
  "frozen_green_beans",
  "pumpkin",
  "red_bell_pepper",
  "red_cabbage",
  "tomato",
  "cucumber",
  "zucchini",
  "green_pepper",
  "frozen_cauliflower",
];
const LEAFY_GREEN_IDS: ReadonlySet<string> = new Set([
  "bok_choy",
  "pak_choi_white",
  "spinach",
  "frozen_spinach",
  "choy_sum",
  "gai_lan",
  "romaine",
]);
const VEG_SHELF_RANK: Readonly<Record<string, number>> = {
  "d1-2": 0,
  "d3-5": 1,
  w1: 2,
  w2plus: 3,
  pantry: 4,
};
const vegShelfRank = (food: Food): number =>
  food.category === "frozen" || food.keeps === "pantry" ? 4 : (VEG_SHELF_RANK[food.keeps] ?? 4);

function cloneDraft(d: ComponentDraft): ComponentDraft {
  return JSON.parse(JSON.stringify(d)) as ComponentDraft;
}

function defaultSessionFor(ctx: DraftContext, days: number, startOffset = 0): DraftSession {
  const slots = ctx.profile.cookSlots ?? [];
  const candidates: { day: number; part: CookPart }[] = [];
  if (startOffset > 0) {
    candidates.push({ day: 0, part: "evening" }, { day: 0, part: "afternoon" }, { day: 0, part: "morning" });
  }
  candidates.push({ day: 1, part: "morning" }, { day: 1, part: "afternoon" }, { day: 1, part: "evening" });
  for (let day = 2; day <= days; day++) {
    candidates.push({ day, part: "morning" }, { day, part: "afternoon" }, { day, part: "evening" });
  }
  if (slots.length) {
    for (const c of candidates) {
      const weekday = ((ctx.startWeekday - 1 + c.day - 1 + 7) % 7) + 1;
      if (slots.some((s) => s.weekday === weekday && s.part === c.part)) {
        return { id: "s1", day: c.day, part: c.part };
      }
    }
  }
  const first = candidates[0] ?? { day: 1, part: "morning" as CookPart };
  return { id: "s1", day: first.day, part: first.part };
}

function usableBreakfasts(lib: PlanLibrary): Dish[] {
  return lib
    .all()
    .map((d) => lib.dish(d.id))
    .filter((d): d is Dish => !!d && d.role === "breakfast" && d.equipment.every((e) => lib.kitchen.has(e)));
}

function usableFruits(lib: PlanLibrary): string[] {
  const ok = (f: Food) =>
    f.roles.includes("fruit") &&
    !lib.foodBlocked(f.id) &&
    !(buyFor(f, fruitPortionG(f)).by === "pack" && (f.keeps === "d1-2" || f.keeps === "d3-5"));
  const ordered = FRUIT_ORDER.map((id) => foodById(id)).filter((f): f is Food => !!f && ok(f));
  return (ordered.length ? ordered : FOODS.filter(ok)).map((f) => f.id);
}

function breakfastCalcium(d: Dish): number {
  return calciumSources(d.ingredients);
}

function sessionForBatchMeal(sessions: readonly DraftSession[], day: number, slot: MainSlot): DraftSession | null {
  const owner = sessionForMeal(sessions, { day, slot });
  if (!owner) return null;
  const diff = day - owner.day;
  return diff >= 0 && diff <= FRIDGE_DAYS_AFTER_COOK ? owner : null;
}

function slotAllowedByProfile(ctx: DraftContext, day: number, part: CookPart): boolean {
  const slots = ctx.profile.cookSlots ?? [];
  if (!slots.length) return true;
  const weekday = ((ctx.startWeekday - 1 + day - 1 + 7) % 7) + 1;
  return slots.some((s) => s.weekday === weekday && s.part === part);
}

function defaultSessionsFor(
  ctx: DraftContext,
  days: number,
  startOffset: number,
  opts: Pick<AutoComponentOptions, "sessions" | "prepDay" | "prepPart" | "prepDay2" | "prepPart2">,
): DraftSession[] {
  const maxAllowed = days >= 2 ? MAX_PREP_SESSIONS : 1;
  const targetCount =
    opts.prepDay2 !== undefined && opts.prepPart2
      ? Math.min(maxAllowed, 2)
      : opts.sessions === 1 || opts.sessions === 2
        ? Math.min(maxAllowed, opts.sessions)
        : days >= 4
          ? 2
          : 1;

  if (targetCount === 1) {
    const s1 =
      opts.prepDay !== undefined && opts.prepPart
        ? { id: "s1", day: opts.prepDay, part: opts.prepPart }
        : defaultSessionFor(ctx, days, startOffset);
    return [s1];
  }

  let s1: DraftSession;
  if (opts.prepDay !== undefined && opts.prepPart) {
    s1 = { id: "s1", day: opts.prepDay, part: opts.prepPart };
  } else {
    const s1Candidates: { day: number; part: CookPart }[] = [];
    if (startOffset > 0) {
      s1Candidates.push({ day: 0, part: "evening" }, { day: 0, part: "afternoon" }, { day: 0, part: "morning" });
    }
    s1Candidates.push({ day: 1, part: "morning" }, { day: 1, part: "afternoon" }, { day: 1, part: "evening" });
    if (days >= 3) {
      s1Candidates.push({ day: 2, part: "morning" }, { day: 2, part: "afternoon" }, { day: 2, part: "evening" });
    }
    const picked =
      s1Candidates.find((c) => slotAllowedByProfile(ctx, c.day, c.part)) ??
      (startOffset > 0 ? { day: 0, part: "evening" as CookPart } : { day: 1, part: "morning" as CookPart });
    s1 = { id: "s1", day: picked.day, part: picked.part };
  }

  let s2: DraftSession;
  if (opts.prepDay2 !== undefined && opts.prepPart2) {
    s2 = { id: "s2", day: opts.prepDay2, part: opts.prepPart2 };
  } else {
    const preferredS2: { day: number; part: CookPart } =
      s1.day === 0
        ? { day: Math.min(days, 4), part: "morning" }
        : { day: days >= 5 ? 4 : Math.min(days, 3), part: days >= 5 ? "evening" : "morning" };
    const s1At = s1.day * 10 + SESSION_PART_ORDER[s1.part];
    const s2Candidates: { day: number; part: CookPart }[] = [preferredS2];
    for (let day = s1.day; day <= days; day++) {
      for (const part of ["morning", "afternoon", "evening"] as const) {
        const at = day * 10 + SESSION_PART_ORDER[part];
        if (at <= s1At) continue;
        if (day === preferredS2.day && part === preferredS2.part) continue;
        if (days - day > FRIDGE_DAYS_AFTER_COOK) continue;
        if (day - s1.day > FRIDGE_DAYS_AFTER_COOK + 1) continue;
        if (day - s1.day === FRIDGE_DAYS_AFTER_COOK + 1 && part !== "morning") continue;
        s2Candidates.push({ day, part });
      }
    }
    const coversAll = (c: { day: number; part: CookPart }) => {
      const pair = sortSessions([s1, { id: "s2", day: c.day, part: c.part }]);
      for (let d = 1; d <= days; d++) {
        for (const sl of ["lunch", "dinner"] as const) {
          if (!sessionForBatchMeal(pair, d, sl)) return false;
        }
      }
      return true;
    };
    const picked =
      s2Candidates.find((c) => coversAll(c) && slotAllowedByProfile(ctx, c.day, c.part)) ??
      s2Candidates.find((c) => slotAllowedByProfile(ctx, c.day, c.part)) ??
      preferredS2;
    s2 = { id: "s2", day: picked.day, part: picked.part };
  }

  return sortSessions([s1, s2]);
}

function autoBatchRepeats(draft: ComponentDraft): void {
  if (draft.batches.length > 0 || draft.sessions.length === 0) return;

  const counts = new Map<string, { sessionId: string; kind: ComponentKind; food: string; meals: MealAt[] }>();
  draft.days.forEach((d, idx) => {
    const day = idx + 1;
    for (const slot of ["lunch", "dinner"] as const) {
      const owner = sessionForBatchMeal(draft.sessions, day, slot);
      if (!owner) continue;
      const plate = d[slot];
      const add = (kind: ComponentKind, ref: ComponentRef) => {
        if (isBatchRef(ref)) return;
        if (!canBatchFood(ref.food, kind).ok) return;
        const k = `${owner.id}:${kind}:${ref.food}`;
        const cur = counts.get(k) ?? { sessionId: owner.id, kind, food: ref.food, meals: [] };
        if (!cur.meals.some((m) => m.day === day && m.slot === slot)) cur.meals.push({ day, slot });
        counts.set(k, cur);
      };
      for (const p of plate.proteins) add("protein", p);
      if (plate.staple) add("staple", plate.staple);
      for (const v of plate.vegs) add("veg", v);
    }
  });

  let bIdx = 1;
  for (const item of counts.values()) {
    if (item.meals.length < 2) continue;
    const id = `b${bIdx++}`;
    draft.batches.push({
      id,
      kind: item.kind,
      food: item.food,
      session: item.sessionId,
      meals: item.meals,
    });
    for (const m of item.meals) {
      const plate = draft.days[m.day - 1]![m.slot];
      if (item.kind === "protein") {
        plate.proteins = plate.proteins.map((r) => (!isBatchRef(r) && r.food === item.food ? { batch: id } : r));
      } else if (item.kind === "staple" && plate.staple && !isBatchRef(plate.staple) && plate.staple.food === item.food) {
        plate.staple = { batch: id };
      } else if (item.kind === "veg") {
        plate.vegs = plate.vegs.map((r) => (!isBatchRef(r) && r.food === item.food ? { batch: id } : r));
      }
    }
  }
}

/**
 * Fills missing breakfasts, fruit, default session, auto-batches repeated components,
 * and repairs minor nutritional gaps (calcium, legumes, sodium, vegetables, whole grains).
 */
export function fillComponentDraft(
  picks: ComponentDraft,
  ctx: DraftContext,
  opts: {
    startOffset?: number;
    allowedMainProteins?: ReadonlySet<string>;
    respectStaples?: boolean;
    keepUserPlates?: boolean;
  } = {},
): ComponentDraftResult {
  const lib = ctx.library ?? planLibrary(ctx.profile);
  const draft = cloneDraft(picks);
  const n = draft.days.length;
  const includeBreakfast = draftIncludesMeal(draft, "breakfast");
  const includeSnack = draftIncludesMeal(draft, "snack");
  const proteinAllowedOnPlate = (fid: string) =>
    !lib.foodBlocked(fid) && (!opts.allowedMainProteins || opts.allowedMainProteins.has(fid));

  if (draft.batches.length > 0 && draft.sessions.length === 0) {
    draft.sessions.push(defaultSessionFor(ctx, n, opts.startOffset ?? 0));
    for (const b of draft.batches) {
      if (!b.session) b.session = draft.sessions[0]!.id;
    }
  }
  autoBatchRepeats(draft);

  const breakfasts = usableBreakfasts(lib);
  const fruits = usableFruits(lib).slice(0, 3);
  const pinnedBf = new Set(draft.days.flatMap((d, i) => (d.breakfast ? [i + 1] : [])));

  const bfHasLeftoverRisk = (d: Dish) =>
    d.ingredients.some((l) => {
      const f = foodById(l.food);
      return !!f && leftoverChecked(f);
    });

  const bfHasLegume = (bfId: string) =>
    lib.dish(bfId)?.ingredients.some((l) => ["soy", "legume"].includes(foodById(l.food)?.proteinCategory ?? "")) ?? false;

  const bfSodium = (d: Dish, day: number) => {
    const t = ctx.targets[day - 1];
    if (!t) return 9999;
    const grown = growBreakfast(d.ingredients, t);
    return grown.reduce((s, l) => s + ((foodById(l.food)?.sodium ?? 0) * l.grams) / 100, 0);
  };

  const bfOverlap = (a: Dish, b: Dish) => {
    const setA = new Set(a.ingredients.map((l) => l.food));
    let hit = 0;
    for (const l of b.ingredients) if (setA.has(l.food)) hit++;
    return hit;
  };

  const syncFruit = (dayIdx: number) => {
    if (!includeSnack || !fruits.length) return;
    const d = draft.days[dayIdx]!;
    const bfDish = includeBreakfast ? lib.dish(d.breakfast) : undefined;
    const own = bfDish?.ingredients.filter((l) => l.role === "fruit").length ?? 0;
    const want = Math.max(0, FRUIT_PORTIONS.min - own);
    while (d.fruit.length < want) {
      d.fruit.push(fruits[(2 * dayIdx + d.fruit.length) % fruits.length]!);
    }
  };

  // Pick a lean reusable set of at most 2 breakfasts across unpinned days.
  const bfPool: Dish[] = [];
  if (includeBreakfast && breakfasts.length) {
    const ranked1 = [...breakfasts].sort((a, b) => {
      const loDiff = (bfHasLeftoverRisk(a) ? 1 : 0) - (bfHasLeftoverRisk(b) ? 1 : 0);
      if (loDiff !== 0) return loDiff;
      const caDiff = (breakfastCalcium(b) >= 1 ? 1 : 0) - (breakfastCalcium(a) >= 1 ? 1 : 0);
      if (caDiff !== 0) return caDiff;
      return bfSodium(a, 1) - bfSodium(b, 1);
    });
    const bf1 = ranked1[0];
    if (bf1) {
      bfPool.push(bf1);
      if (n >= 3 && breakfasts.length > 1) {
        const ranked2 = breakfasts
          .filter((b) => b.id !== bf1.id)
          .sort((a, b) => {
            const loDiff = (bfHasLeftoverRisk(a) ? 1 : 0) - (bfHasLeftoverRisk(b) ? 1 : 0);
            if (loDiff !== 0) return loDiff;
            const legDiff = (bfHasLegume(b.id) ? 1 : 0) - (bfHasLegume(a.id) ? 1 : 0);
            if (legDiff !== 0) return legDiff;
            const ovDiff = bfOverlap(bf1, b) - bfOverlap(bf1, a);
            if (ovDiff !== 0) return ovDiff;
            return bfSodium(a, 1) - bfSodium(b, 1);
          });
        if (ranked2[0]) bfPool.push(ranked2[0]);
      }
    }
  }

  let unpinnedIdx = 0;
  draft.days.forEach((d, idx) => {
    if (includeBreakfast && !d.breakfast && bfPool.length) {
      d.breakfast = bfPool[unpinnedIdx % bfPool.length]!.id;
      unpinnedIdx++;
    }
    if (includeSnack && !d.fruit.length && fruits.length) {
      syncFruit(idx);
    }
  });

  if (opts.keepUserPlates) {
    return checkComponentDraft(draft, ctx, { storage: true });
  }

  // Deterministic repair loop on solved problems.
  let res = checkComponentDraft(draft, ctx, { storage: false });
  const allowedSauces = allDippingSauces().filter((s) => sauceBlocked(s, lib) === null).sort(
    (a, b) => sauceTotals(a).sodium - sauceTotals(b).sodium,
  );
  const dayHasLegume = (dayNum: number) => {
    const dy = draft.days[dayNum - 1];
    if (!dy) return false;
    if (bfHasLegume(dy.breakfast)) return true;
    return (["lunch", "dinner"] as const).some((sl) =>
      dy[sl].proteins.some((pr) => {
        const fid = isBatchRef(pr) ? (draft.batches.find((b) => b.id === pr.batch)?.food ?? "") : pr.food;
        return ["soy", "legume"].includes(foodById(fid)?.proteinCategory ?? "");
      }),
    );
  };
  const canDropDayLegume = (dayNum: number) => {
    const span = Math.min(3, n);
    for (let start = 1; start + span - 1 <= n; start++) {
      const end = start + span - 1;
      if (dayNum < start || dayNum > end) continue;
      let hasOther = false;
      for (let k = start; k <= end; k++) {
        if (k !== dayNum && dayHasLegume(k)) {
          hasOther = true;
          break;
        }
      }
      if (!hasOther) return false;
    }
    return true;
  };
  const safeBreakfasts = breakfasts.filter((b) => !bfHasLeftoverRisk(b));
  const preferredBreakfasts = safeBreakfasts.length ? safeBreakfasts : breakfasts;

  const hasActiveProblems = (probs: ComponentDraftResult["problems"]) =>
    (opts.respectStaples ? hardComponentProblems(probs) : probs).length > 0;

  const maxRepairSteps = Math.max(16, n * 6);
  for (let step = 0; step < maxRepairSteps && hasActiveProblems(res.problems) && res.plan; step++) {
    let changed = false;
    for (const p of res.problems) {
      if (p.rule === "calcium" && p.day) {
        const d = draft.days[p.day - 1]!;
        const ses = allowedSauces.find((s) => s.id === "sesame_soy");
        if (ses && d.dinner.sauce !== ses.id && bfHasLegume(d.breakfast) && !canDropDayLegume(p.day)) {
          d.dinner.sauce = ses.id;
          changed = true;
          break;
        }
        if (includeBreakfast && !pinnedBf.has(p.day) && (!bfHasLegume(d.breakfast) || canDropDayLegume(p.day))) {
          const caBf =
            preferredBreakfasts.find((b) => breakfastCalcium(b) >= 1 && b.id !== d.breakfast) ??
            CALCIUM_BREAKFAST_PRIORITY.map((id) => preferredBreakfasts.find((b) => b.id === id)).find(Boolean);
          if (caBf && caBf.id !== d.breakfast) {
            d.breakfast = caBf.id;
            syncFruit(p.day - 1);
            changed = true;
            break;
          }
        }
        if (ses && d.dinner.sauce !== ses.id) {
          d.dinner.sauce = ses.id;
          changed = true;
          break;
        }
        if (!lib.foodBlocked("bok_choy")) {
          if (!d.lunch.vegs.some((v) => !isBatchRef(v) && v.food === "bok_choy") && d.lunch.vegs.length < 3) {
            d.lunch.vegs.push({ food: "bok_choy" });
            changed = true;
          }
          if (!d.dinner.vegs.some((v) => !isBatchRef(v) && v.food === "bok_choy") && d.dinner.vegs.length < 3) {
            d.dinner.vegs.push({ food: "bok_choy" });
            changed = true;
          }
          if (changed) break;
        }
      }
      if (p.rule === "legumes" && p.day) {
        const targetDay = Math.min(n, p.day + Math.min(3, n) - 1);
        const d = draft.days[targetDay - 1]!;
        const soyBf = includeBreakfast
          ? preferredBreakfasts.find(
              (b) =>
                !pinnedBf.has(targetDay) &&
                b.ingredients.some((l) => ["soy", "legume"].includes(foodById(l.food)?.proteinCategory ?? "")) &&
                b.id !== d.breakfast,
            )
          : undefined;
        if (soyBf) {
          d.breakfast = soyBf.id;
          syncFruit(targetDay - 1);
          changed = true;
          break;
        }
        const pulseCounts = new Map<string, number>();
        for (const dy of draft.days) {
          for (const sl of ["lunch", "dinner"] as const) {
            for (const pr of dy[sl].proteins) {
              const fid = isBatchRef(pr) ? (draft.batches.find((b) => b.id === pr.batch)?.food ?? "") : pr.food;
              if (["soy", "legume"].includes(foodById(fid)?.proteinCategory ?? "")) {
                pulseCounts.set(fid, (pulseCounts.get(fid) ?? 0) + 1);
              }
            }
          }
        }
        const reusablePulse = [...pulseCounts.entries()]
          .find(([fid, cnt]) => cnt < sameProteinMaxMeals(n) && proteinAllowedOnPlate(fid))?.[0];
        const pantryPulse =
          reusablePulse ??
          ["canned_chickpeas", "canned_black_beans", "canned_kidney_beans"].find((fid) => proteinAllowedOnPlate(fid));
        const isRawOrSeafoodSlot = (sl: MainSlot) =>
          d[sl].proteins.some((pr) => {
            if (isBatchRef(pr)) {
              const b = draft.batches.find((x) => x.id === pr.batch);
              return b?.rawG !== undefined;
            }
            const f = foodById(pr.food);
            return f?.proteinCategory === "seafood" || !!f?.tags.includes("fish") || !!f?.tags.includes("seafood");
          });
        const openSlots = (["lunch", "dinner"] as const)
          .filter((sl) => d[sl].proteins.length < 2)
          .sort((a, b) => Number(isRawOrSeafoodSlot(a)) - Number(isRawOrSeafoodSlot(b)));
        if (pantryPulse && openSlots.length > 0) {
          d[openSlots[0]!].proteins.push({ food: pantryPulse });
          changed = true;
          break;
        }
        if (proteinAllowedOnPlate("firm_tofu") && d.lunch.proteins.length < 2 && d.dinner.proteins.length < 2) {
          d.lunch.proteins.push({ food: "firm_tofu" });
          d.dinner.proteins.push({ food: "firm_tofu" });
          changed = true;
          break;
        }
      }
      if (p.rule === "vegetables" && p.day) {
        const d = draft.days[p.day - 1]!;
        const slot: MainSlot = d.lunch.vegs.length <= d.dinner.vegs.length ? "lunch" : "dinner";
        if (d[slot].vegs.length < 3) {
          const used = new Set(d[slot].vegs.map((v) => (isBatchRef(v) ? (draft.batches.find((b) => b.id === v.batch)?.food ?? "") : v.food)));
          const hasLeafy = draft.days.some((dy) =>
            ([...dy.lunch.vegs, ...dy.dinner.vegs]).some((v) => {
              const fid = isBatchRef(v) ? (draft.batches.find((b) => b.id === v.batch)?.food ?? "") : v.food;
              return LEAFY_GREEN_IDS.has(fid);
            }),
          );
          const topup = LOW_SODIUM_VEG_TOPUPS.find(
            (fid) => !lib.foodBlocked(fid) && !used.has(fid) && !(hasLeafy && fid === "frozen_spinach"),
          );
          if (topup) {
            d[slot].vegs.push({ food: topup });
            changed = true;
            break;
          }
        }
      }
      if (p.rule === "veg_variety") {
        const allUsed = new Set(
          draft.days.flatMap((d) => [...d.lunch.vegs, ...d.dinner.vegs]).map((v) =>
            isBatchRef(v) ? (draft.batches.find((b) => b.id === v.batch)?.food ?? "") : v.food,
          ),
        );
        const hasLeafy = [...allUsed].some((fid) => LEAFY_GREEN_IDS.has(fid));
        const addFood = LOW_SODIUM_VEG_TOPUPS.find(
          (fid) => !lib.foodBlocked(fid) && !allUsed.has(fid) && !(hasLeafy && fid === "frozen_spinach"),
        );
        const preferredDay = p.day ? draft.days[p.day - 1] : undefined;
        const targetDay =
          preferredDay && (preferredDay.lunch.vegs.length < 3 || preferredDay.dinner.vegs.length < 3)
            ? preferredDay
            : draft.days.find((d) => d.lunch.vegs.length < 3 || d.dinner.vegs.length < 3);
        if (addFood && targetDay) {
          const slot: MainSlot = targetDay.lunch.vegs.length < 3 ? "lunch" : "dinner";
          targetDay[slot].vegs.push({ food: addFood });
          changed = true;
          break;
        }
      }
      if (p.rule === "sodium" && p.day) {
        const d = draft.days[p.day - 1]!;
        const lowSauce = allowedSauces[0];
        if (lowSauce && d.lunch.sauce !== lowSauce.id) {
          d.lunch.sauce = lowSauce.id;
          changed = true;
          break;
        }
        if (lowSauce && d.dinner.sauce !== lowSauce.id) {
          d.dinner.sauce = lowSauce.id;
          changed = true;
          break;
        }
        if (includeBreakfast && !pinnedBf.has(p.day)) {
          const lowerBf = [...preferredBreakfasts].sort((a, b) => bfSodium(a, p.day!) - bfSodium(b, p.day!))[0];
          if (lowerBf && lowerBf.id !== d.breakfast) {
            d.breakfast = lowerBf.id;
            syncFruit(p.day - 1);
            changed = true;
            break;
          }
        }
      }
      if (p.rule === "leftover" && p.food && includeBreakfast) {
        for (let idx = 0; idx < draft.days.length; idx++) {
          const dayNum = idx + 1;
          if (pinnedBf.has(dayNum)) continue;
          const bfDish = lib.dish(draft.days[idx]!.breakfast);
          if (!bfDish?.ingredients.some((l) => l.food === p.food)) continue;
          const alt = preferredBreakfasts.find(
            (b) => b.id !== bfDish.id && !b.ingredients.some((l) => l.food === p.food),
          );
          if (alt) {
            draft.days[idx]!.breakfast = alt.id;
            syncFruit(idx);
            changed = true;
            break;
          }
        }
        if (changed) break;
      }
      if (p.rule === "kcal" && p.day) {
        const d = draft.days[p.day - 1]!;
        const stFood = ["brown_rice_cooked", "potato", "whole_wheat_pita"].find((id) => !lib.foodBlocked(id));
        if (stFood) {
          if (!d.lunch.staple) {
            d.lunch.staple = { food: stFood };
            changed = true;
            break;
          }
          if (!d.dinner.staple) {
            d.dinner.staple = { food: stFood };
            changed = true;
            break;
          }
        }
      }
    }
    if (!changed) break;
    res = checkComponentDraft(draft, ctx, { storage: false });
  }

  return checkComponentDraft(res.draft, ctx, { storage: true });
}

export interface AutoComponentOptions {
  days?: number;
  meals?: ComponentMealSlot[];
  startOffset?: number;
  sessions?: number;      // optional 1 | 2 override
  prepDay?: number;
  prepPart?: CookPart;
  prepDay2?: number;      // optional 2nd prep session day (1..days)
  prepPart2?: CookPart;   // optional 2nd prep session part
  /** Backwards-compatible alias for preferProteins. */
  proteins?: string[];
  exclude?: string[];
  onlyProteins?: string[];
  preferProteins?: string[];
  requireProteins?: string[];
  /** Soft inventory-derived proteins (relaxed before failing with schedule_infeasible). */
  softRequireProteins?: string[];
  maxConsecutive?: number;
  maxPerProtein?: number;
  maxBatchProteins?: number;
  top?: number;
  dryRun?: boolean;
  staples?: string[];
  vegs?: string[];
  sauces?: string[];
  preferSauces?: string[];
  raw?: Record<string, number>;
  /** Soft inventory-derived raw packs (dropped lowest-priority first if capacity overflows). */
  softRaw?: Record<string, number>;
  inventoryProteins?: Record<string, number>;
  inventoryVegs?: Record<string, number>;
  recentFoods?: ReadonlySet<string>;
}

function resolveFoodHint(query: string, kind: ComponentKind, lib: PlanLibrary): string | null {
  const q = query.trim();
  if (!q) return null;
  const ok = (f: Food) => isCatalogFood(f.id, kind) && canUseComponentFood(f.id, kind, "fresh").ok && !lib.foodBlocked(f.id);

  const exact = foodById(q) ?? foodById(q.toLowerCase().replace(/[\s-]+/g, "_"));
  if (exact && ok(exact)) return exact.id;

  const aliasId = FOOD_HINT_ALIASES[q] ?? FOOD_HINT_ALIASES[q.toLowerCase()];
  if (aliasId) {
    const aliasFood = foodById(aliasId);
    if (aliasFood && ok(aliasFood)) return aliasFood.id;
  }

  const candidates = findFoodCandidates(q).filter(ok);
  return candidates[0]?.id ?? null;
}

function resolveSauceHint(query: string, lib: PlanLibrary): string | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  const available = allDippingSauces();
  const direct = available.find((s) => s.id.toLowerCase() === q);
  if (direct) {
    return sauceBlocked(direct, lib) ? null : direct.id;
  }
  const hit = available.find(
    (s) =>
      !sauceBlocked(s, lib) &&
      (s.name.toLowerCase().includes(q) || s.nameEn.toLowerCase().includes(q) || s.id.toLowerCase().includes(q)),
  );
  return hit?.id ?? null;
}

function rotatePick(pool: readonly string[], lib: PlanLibrary, recent: ReadonlySet<string>, exclude: ReadonlySet<string> = new Set()): string[] {
  const allowed = pool.filter((id) => !lib.foodBlocked(id) && !exclude.has(id));
  const fresh = allowed.filter((id) => !recent.has(id));
  const used = allowed.filter((id) => recent.has(id));
  return [...fresh, ...used];
}

export interface ComponentPlanScore {
  total: number;
  macroFit: number;
  sodiumHeadroom: number;
  variety: number;
  prepSimplicity: number;
  preferenceFit: number;
  avgProteinDiffG: number;
  maxSodiumMg: number;
}

export interface AutoComponentCandidate {
  draft: ComponentDraft;
  result: ComponentDraftResult;
  score: ComponentPlanScore;
}

export interface AutoConflict {
  code: string;
  message: string;
}

export interface AutoComponentOutcome {
  ok: boolean;
  result: ComponentDraftResult;
  draft: ComponentDraft;
  candidates: AutoComponentCandidate[];
  conflicts?: AutoConflict[];
  suggestions?: string[];
  notes: string[];
}

function emptyFailureResult(draft: ComponentDraft, messages: string[]): ComponentDraftResult {
  return {
    problems: messages.map((m) => ({ rule: "dish_blocked", message: m })),
    notes: [],
    draft,
    plan: null,
    shopping: [],
    storage: null,
  };
}

function resolveExcludeTerms(exclude: readonly string[]): { terms: string[]; unresolved: string[] } {
  const terms: string[] = [];
  const unresolved: string[] = [];
  for (const raw of exclude) {
    const word = raw.trim();
    if (!word) continue;
    const tag = dislikeTag(word);
    if (tag) {
      if (!terms.includes(tag)) terms.push(tag);
      continue;
    }
    const candidates = findFoodCandidates(word);
    if (candidates.length) {
      for (const f of candidates) {
        if (!terms.includes(f.id)) terms.push(f.id);
      }
      continue;
    }
    if (dislikeKnown(word)) {
      if (!terms.includes(word)) terms.push(word);
    } else {
      unresolved.push(word);
    }
  }
  return { terms, unresolved };
}

function consecutiveRunCount(picks: readonly (readonly string[])[], foodId: string): number {
  let run = 0;
  for (let i = picks.length - 1; i >= 0; i--) {
    if (picks[i]!.includes(foodId)) run++;
    else break;
  }
  return run;
}

function includedProteinTarget(d: SolvedDay, draft: ComponentDraft): number {
  const includeBreakfast = draftIncludesMeal(draft, "breakfast");
  const includeSnack = draftIncludesMeal(draft, "snack");
  if (includeBreakfast && includeSnack) return d.target.protein;
  return ALL_COMPONENT_MEALS.filter((slot) => draftIncludesMeal(draft, slot)).reduce(
    (sum, slot) => sum + (d.target.meals[slot]?.protein ?? 0),
    0,
  );
}

function includedProteinFloor(d: SolvedDay, draft: ComponentDraft): number {
  const includeBreakfast = draftIncludesMeal(draft, "breakfast");
  const includeSnack = draftIncludesMeal(draft, "snack");
  const target = includedProteinTarget(d, draft);
  return includeBreakfast && includeSnack ? 0.9 * target : 0.85 * target;
}

function scoreComponentPlan(
  res: ComponentDraftResult,
  preferSet: ReadonlySet<string>,
  recent: ReadonlySet<string>,
): ComponentPlanScore {
  const plan = res.plan;
  if (!plan) {
    return {
      total: -9999,
      macroFit: -9999,
      sodiumHeadroom: -999,
      variety: -999,
      prepSimplicity: -999,
      preferenceFit: 0,
      avgProteinDiffG: 999,
      maxSodiumMg: 9999,
    };
  }
  let kcalPen = 0;
  let proteinPen = 0;
  let fatPen = 0;
  let shortDayPen = 0;
  let maxSodiumMg = 0;
  let sumProtDiff = 0;

  for (const d of plan.days) {
    const kErr = Math.abs(d.totals.kcal - d.target.kcal) / Math.max(1, d.target.kcal);
    kcalPen += kErr * 40;
    const pTarget = Math.max(1, includedProteinTarget(d, res.draft));
    const pFloor = 0.85 * pTarget;
    const pDiff = d.totals.protein - pTarget;
    const pErr = Math.abs(pDiff) / pTarget;
    sumProtDiff += pDiff;
    proteinPen += pErr * 50 + (pDiff > 0.12 * pTarget ? ((pDiff - 0.12 * pTarget) / 10) * 18 : 0);
    if (d.totals.protein < pFloor) shortDayPen += 60;
    const fErr = Math.abs(d.totals.fat - d.target.fat) / Math.max(20, d.target.fat);
    fatPen += fErr * 20;
    if (d.totals.sodium > maxSodiumMg) maxSodiumMg = d.totals.sodium;
  }

  const macroFit =
    Math.round((100 - (kcalPen + proteinPen + fatPen) / Math.max(1, plan.days.length) - shortDayPen) * 10) / 10;
  const sodiumHeadroom =
    maxSodiumMg <= 1800
      ? Math.round((15 + (1800 - maxSodiumMg) / 100) * 10) / 10
      : Math.round((-(maxSodiumMg - 1750) / 40) * 10) / 10;

  // Inspect sequence & repetition
  const mealSeq: string[][] = [];
  const counts = new Map<string, number>();
  const sauces = new Set<string>();
  const distinctProteins = new Set<string>();
  let sameDayDupes = 0;
  for (const d of plan.days) {
    const lunchP = new Set(d.meals.lunch.lines.filter((l) => l.role === "protein" && l.source === "main").map((l) => l.food));
    const dinnerP = new Set(d.meals.dinner.lines.filter((l) => l.role === "protein" && l.source === "main").map((l) => l.food));
    for (const f of lunchP) {
      if (dinnerP.has(f)) sameDayDupes++;
    }
  }
  for (const p of plan.plates) {
    sauces.add(p.sauceId);
    const pFoods = [...p.batchParts, ...p.freshParts].filter((x) => x.kind === "protein").map((x) => x.food);
    mealSeq.push(pFoods);
    for (const f of pFoods) {
      distinctProteins.add(f);
      counts.set(f, (counts.get(f) ?? 0) + 1);
    }
  }
  let consecutivePairs = 0;
  for (let i = 1; i < mealSeq.length; i++) {
    if (mealSeq[i]!.some((f) => mealSeq[i - 1]!.includes(f))) consecutivePairs++;
  }
  const maxSingle = Math.max(0, ...counts.values());
  let recentOverlap = 0;
  for (const f of distinctProteins) if (recent.has(f)) recentOverlap++;

  const variety =
    distinctProteins.size * 10 +
    Math.min(3, sauces.size) * 4 -
    consecutivePairs * 40 -
    sameDayDupes * 35 -
    (maxSingle >= 3 ? (maxSingle - 2) * 20 : 0) -
    recentOverlap * 6;

  const proteinBatches = res.draft.batches.filter((b) => b.kind === "protein").length;
  const sessionsCount = Math.max(1, res.draft.sessions.length);
  const wastePenalty = res.problems.some((p) => p.rule === "leftover") ? 10 : 0;
  const prepSimplicity = 12 - (proteinBatches / sessionsCount) * 4 - wastePenalty;

  let preferenceFit = 0;
  for (const f of distinctProteins) {
    if (preferSet.has(f)) preferenceFit += 12;
  }

  const total = Math.round((macroFit + sodiumHeadroom + variety + prepSimplicity + preferenceFit) * 10) / 10;
  return {
    total,
    macroFit,
    sodiumHeadroom,
    variety,
    prepSimplicity,
    preferenceFit,
    avgProteinDiffG: Math.round((sumProtDiff / Math.max(1, plan.days.length)) * 10) / 10,
    maxSodiumMg: Math.round(maxSodiumMg),
  };
}

/**
 * Automatically searches balanced, non-repetitive 1–7 day Component Cooking plans (成分做饭法)
 * with up to 2 prep sessions (default: 7 days, twice-a-week prep):
 * supports strict intent constraints (--exclude, --only-proteins, --prefer-proteins, --require-proteins),
 * bounded beam search with anti-consecutive rotation, and multi-objective candidate scoring.
 */
export function autoGenerateComponentDraft(
  opts: AutoComponentOptions,
  ctx: DraftContext,
): AutoComponentOutcome {
  const days = Math.min(MAX_PLAN_DAYS, Math.max(1, Math.round(opts.days ?? DEFAULT_PLAN_DAYS)));
  const startOffset = opts.startOffset ?? 0;
  const recent = opts.recentFoods ?? new Set<string>();
  const notes: string[] = [];

  const sessions = defaultSessionsFor(ctx, days, startOffset, opts);

  // Merge hard --exclude into an effective library/profile so blocked foods cannot re-enter anywhere.
  const { terms: extraDislikes, unresolved: unresolvedExclude } = resolveExcludeTerms(opts.exclude ?? []);
  if (unresolvedExclude.length) {
    notes.push(`Unrecognized exclude term(s) ignored: ${unresolvedExclude.join(", ")}`);
  }
  const effectiveProfile = {
    ...ctx.profile,
    dislikes: [...new Set([...ctx.profile.dislikes, ...extraDislikes])],
  };
  const lib = planLibrary(effectiveProfile);
  const effectiveCtx: DraftContext = { ...ctx, profile: effectiveProfile, library: lib };

  const resolveStrictProteins = (rawList: readonly string[], label: string): { ids: string[]; conflicts: AutoConflict[] } => {
    const ids: string[] = [];
    const conflicts: AutoConflict[] = [];
    for (const q of rawList) {
      const fid = resolveFoodHint(q, "protein", lib);
      if (!fid) {
        const rawCandidate = foodById(q) ?? findFoodCandidates(q)[0];
        if (rawCandidate && lib.foodBlocked(rawCandidate.id)) {
          conflicts.push({
            code: "protein_blocked",
            message: `${label} "${q}" (${rawCandidate.id}) is blocked by profile dislikes/unavailable or --exclude.`,
          });
        } else {
          conflicts.push({
            code: "unknown_protein",
            message: `${label} "${q}" is not in the verified component protein catalog.`,
          });
        }
      } else if (!ids.includes(fid)) {
        ids.push(fid);
      }
    }
    return { ids, conflicts };
  };

  const suggestStaples = (query: string): string[] => {
    const norm = query.trim().toLowerCase();
    const tokens = norm.split(/[\s_-]+/).filter((t) => t.length >= 2);
    const catalog = listCatalogFoods(lib, "staple");
    const scored = catalog
      .map(({ food }) => {
        const idLow = food.id.toLowerCase();
        const enLow = food.en.toLowerCase();
        const zhLow = food.zh.toLowerCase();
        let score = 0;
        if (idLow.includes(norm) || norm.includes(idLow)) score += 6;
        if (enLow.includes(norm) || zhLow.includes(norm)) score += 5;
        const idTokens = idLow.split("_");
        for (const tok of tokens) {
          if (idTokens.includes(tok)) score += 4;
          else if (idLow.includes(tok)) score += 2;
          if (enLow.includes(tok)) score += 2;
          if (zhLow.includes(tok)) score += 3;
        }
        return { food, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || a.food.id.localeCompare(b.food.id))
      .slice(0, 4)
      .map((x) => `${x.food.id} (${x.food.zh})`);
    return scored.length ? scored : catalog.slice(0, 4).map(({ food }) => `${food.id} (${food.zh})`);
  };

  const resolveStapleList = (rawList: readonly string[]): { ids: string[]; conflicts: AutoConflict[]; suggestions: string[] } => {
    const ids: string[] = [];
    const outConflicts: AutoConflict[] = [];
    const outSuggestions: string[] = [];
    for (const q of rawList) {
      const trimmed = q.trim();
      if (!trimmed) continue;
      const fid = resolveFoodHint(trimmed, "staple", lib);
      if (fid) {
        if (!ids.includes(fid)) ids.push(fid);
        continue;
      }
      const rawCandidate =
        foodById(trimmed) ??
        foodById(trimmed.toLowerCase().replace(/[\s-]+/g, "_")) ??
        findFoodCandidates(trimmed)[0];
      if (rawCandidate && isCatalogFood(rawCandidate.id, "staple") && lib.foodBlocked(rawCandidate.id)) {
        outConflicts.push({
          code: "blocked_staple",
          message: `Staple "${trimmed}" (${rawCandidate.id}) is blocked by profile dislikes/unavailable or --exclude.`,
        });
      } else {
        const sug = suggestStaples(trimmed).join(", ");
        outConflicts.push({
          code: "unknown_staple",
          message: `Unknown staple "${trimmed}". Did you mean: ${sug}?`,
        });
        outSuggestions.push(`Use a valid staple id such as: ${sug}.`);
      }
    }
    return { ids, conflicts: outConflicts, suggestions: outSuggestions };
  };

  const onlyRes = resolveStrictProteins(opts.onlyProteins ?? [], "--only-proteins");
  const reqRes = resolveStrictProteins(opts.requireProteins ?? [], "--require-proteins");
  const stapleRes = resolveStapleList(opts.staples ?? []);
  const rawPreferQueries = [...(opts.preferProteins ?? []), ...(opts.proteins ?? [])];
  const rawPreferProteins = rawPreferQueries.map((q) => resolveFoodHint(q, "protein", lib)).filter((x): x is string => !!x);
  if (rawPreferQueries.length && rawPreferProteins.length < rawPreferQueries.length) {
    notes.push("Some preferred/requested proteins were unavailable, blocked, or outside the component catalog and were skipped.");
  }

  const conflicts: AutoConflict[] = [...onlyRes.conflicts, ...reqRes.conflicts, ...stapleRes.conflicts];
  const onlySet = onlyRes.ids.length ? new Set(onlyRes.ids) : undefined;
  const hardRequireSet = new Set(reqRes.ids);

  // Check if any explicit required protein was omitted from onlyProteins
  if (onlySet) {
    for (const r of hardRequireSet) {
      if (!onlySet.has(r)) {
        conflicts.push({
          code: "require_not_in_only",
          message: `--require-proteins item "${r}" is excluded by --only-proteins=[${onlyRes.ids.join(", ")}].`,
        });
      }
    }
  }

  // Raw weight overrides: explicit hard (opts.raw) vs soft inventory-derived (opts.softRaw)
  const hardRawOverrides = new Map<string, number>();
  for (const [k, g] of Object.entries(opts.raw ?? {})) {
    const fid = resolveFoodHint(k, "protein", lib) ?? k;
    if (Number.isFinite(g) && g > 0) hardRawOverrides.set(fid, g);
  }
  for (const fid of hardRawOverrides.keys()) {
    if (!onlySet || onlySet.has(fid)) {
      hardRequireSet.add(fid);
    }
  }

  // Hard Constraint #1: ONLY explicit user hard flags can authorize non-meat sole main-meal proteins.
  const userRequestedNonMeat = [...onlyRes.ids, ...reqRes.ids, ...hardRawOverrides.keys()].some((id) => {
    const cat = foodById(id)?.proteinCategory;
    return !!cat && !isAnimalMeatOrSeafood(id);
  });

  const preferProteins = userRequestedNonMeat
    ? rawPreferProteins
    : rawPreferProteins.filter((fid) => isAnimalMeatOrSeafood(fid));

  // Soft inventory-derived required proteins (relaxed cleanly before failing; animal-only unless user explicitly opted in)
  const softReqIds = [
    ...new Set(
      (opts.softRequireProteins ?? [])
        .map((q) => resolveFoodHint(q, "protein", lib))
        .filter(
          (fid): fid is string =>
            !!fid && (!onlySet || onlySet.has(fid)) && (userRequestedNonMeat || isAnimalMeatOrSeafood(fid)),
        ),
    ),
  ];

  const softRawOverrides = new Map<string, number>();
  for (const [k, g] of Object.entries(opts.softRaw ?? {})) {
    const fid = resolveFoodHint(k, "protein", lib);
    if (!fid || hardRawOverrides.has(fid)) continue;
    if (onlySet && !onlySet.has(fid)) continue;
    if (!userRequestedNonMeat) {
      const f = foodById(fid);
      if (!f || !isAnimalMeatOrSeafood(fid) || !isRawFlesh(f)) {
        notes.push(`Skipped non-meat/non-raw "${fid}" from softRaw (kept out of sole main-meal proteins).`);
        continue;
      }
    }
    if (Number.isFinite(g) && g > 0) softRawOverrides.set(fid, g);
  }

  const softRequireSet = new Set<string>();
  for (const fid of softReqIds) {
    if (!hardRequireSet.has(fid)) softRequireSet.add(fid);
  }
  for (const fid of softRawOverrides.keys()) {
    if (!hardRequireSet.has(fid)) softRequireSet.add(fid);
  }

  // On-hand inventory proteins mapped by catalog foodId -> grams (animal-only unless user explicitly opted in)
  const inventoryProteins = new Map<string, number>();
  for (const [k, g] of Object.entries(opts.inventoryProteins ?? {})) {
    const fid = resolveFoodHint(k, "protein", lib);
    if (fid && Number.isFinite(g) && g > 0 && (userRequestedNonMeat || isAnimalMeatOrSeafood(fid))) {
      inventoryProteins.set(fid, (inventoryProteins.get(fid) ?? 0) + g);
    }
  }

  interface RawBatchReq {
    food: string;
    rawG: number;
    sessionId: string;
    absMin: number;
    absMax: number;
    safeMinMeals: number;
    hard: boolean;
  }

  const softRawPriority = (foodId: string): number => {
    const f = foodById(foodId);
    if (!f) return 3;
    if (isRawFlesh(f)) return 0;
    if (f.category === "frozen" || (f.keeps !== "pantry" && !f.boughtDry && !f.assumedHome)) return 1;
    return 2;
  };

  const people = ctx.people ?? 1;
  const avgTargetP = ctx.targets.reduce((s, t) => s + t.protein, 0) / Math.max(1, ctx.targets.length);
  const buildRawReq = (fid: string, rawG: number, hard: boolean, idx: number): RawBatchReq | null => {
    const food = foodById(fid);
    if (!food) return null;
    const session = sessions[idx % Math.max(1, sessions.length)];
    if (!session) return null;
    const absMin = Math.max(1, Math.ceil(rawG / (food.maxG * people)));
    const absMax = Math.max(absMin, Math.floor(rawG / (food.minG * people)));
    const safeMealMaxG =
      food.protein > 0
        ? Math.min(food.maxG, (Math.max(35, avgTargetP * 0.42) / food.protein) * 100)
        : food.maxG;
    const safeMinMeals = Math.min(
      Math.min(absMax, 4),
      Math.max(absMin, days >= 2 ? 2 : 1, Math.ceil(rawG / (safeMealMaxG * people))),
    );
    return { food: fid, rawG, sessionId: session.id, absMin, absMax, safeMinMeals, hard };
  };

  const hardRawEntries = [...hardRawOverrides.entries()].filter(([fid]) => canBatchFood(fid, "protein").ok);
  const softRawEntries = [...softRawOverrides.entries()]
    .filter(([fid]) => canBatchFood(fid, "protein").ok)
    .sort(([a], [b]) => softRawPriority(a) - softRawPriority(b) || a.localeCompare(b));

  const hardRawReqs: RawBatchReq[] = [];
  const softRawReqs: RawBatchReq[] = [];
  let reqIdx = 0;
  for (const [fid, rawG] of hardRawEntries) {
    const req = buildRawReq(fid, rawG, true, reqIdx++);
    if (req) hardRawReqs.push(req);
  }
  for (const [fid, rawG] of softRawEntries) {
    const req = buildRawReq(fid, rawG, false, reqIdx++);
    if (req) softRawReqs.push(req);
  }
  const allRawReqs: RawBatchReq[] = [...hardRawReqs, ...softRawReqs];

  // Build candidate protein pool (animal meat/poultry/seafood by default; deduplicated by PROTEIN_FAMILY when onlySet is absent)
  const baseCatalogPool = userRequestedNonMeat
    ? [...rotatePick(PRIMARY_PROTEIN_POOL, lib, recent), ...rotatePick(SECONDARY_PROTEIN_POOL, lib, recent)]
    : [...rotatePick(PRIMARY_PROTEIN_POOL, lib, recent)];

  const rawSeedProteins = [
    ...new Set([
      ...reqRes.ids,
      ...hardRawOverrides.keys(),
      ...softRawReqs.map((r) => r.food),
      ...softReqIds,
      ...preferProteins,
      ...softRawOverrides.keys(),
    ]),
  ];
  const seedProteins = userRequestedNonMeat
    ? rawSeedProteins
    : rawSeedProteins.filter((fid) => isAnimalMeatOrSeafood(fid));
  const seenFamilies = new Set(seedProteins.map(proteinFamily));
  const dedupBase: string[] = [];
  for (const id of baseCatalogPool) {
    const fam = proteinFamily(id);
    if (seenFamilies.has(fam)) continue;
    seenFamilies.add(fam);
    dedupBase.push(id);
  }
  const proteinPool: string[] = onlyRes.ids.length
    ? [...onlyRes.ids]
    : [...seedProteins, ...dedupBase];

  const seafoodIdsInLib = [
    "salmon",
    "cod",
    "frozen_tilapia_fillet",
    "basa_fillet",
    "frozen_shrimp",
    "white_shrimp",
    "canned_tuna_water",
    "canned_salmon",
    "canned_sardine",
    "canned_mackerel_tomato",
  ].filter((id) => !lib.foodBlocked(id));
  const fishWanted = seafoodIdsInLib.length > 0 ? fishMinimum(days) : 0;
  const maxRed = redMeatCap(days);
  const totalSlots = days * 2;
  const planMaxProtein = sameProteinMaxMeals(days);

  // When a non-whitelist pool is constrained (e.g., dislikes: ["seafood"] on 7 days),
  // top up with additional animal cuts from PRIMARY_PROTEIN_POOL before ever considering non-meat foods.
  if (!onlySet) {
    const estPerCap = Math.min(planMaxProtein, days <= 3 ? 2 : 3);
    const poolCap = (ids: readonly string[]) => {
      const nonRed = ids.filter((id) => foodById(id)?.proteinCategory !== "meat").length * estPerCap;
      const hasRed = ids.some((id) => foodById(id)?.proteinCategory === "meat");
      return nonRed + (hasRed ? maxRed : 0);
    };
    if (poolCap(proteinPool) < totalSlots) {
      for (const id of rotatePick(PRIMARY_PROTEIN_POOL, lib, recent)) {
        if (!proteinPool.includes(id)) proteinPool.push(id);
        if (poolCap(proteinPool) >= totalSlots) break;
      }
    }
    if (poolCap(proteinPool) < totalSlots && userRequestedNonMeat) {
      for (const id of rotatePick(SECONDARY_PROTEIN_POOL, lib, recent)) {
        if (!proteinPool.includes(id)) proteinPool.push(id);
        if (poolCap(proteinPool) >= totalSlots) break;
      }
    }
  }

  const maxConsecutive = Math.min(
    3,
    Math.max(1, Math.round(opts.maxConsecutive ?? (proteinPool.length >= 2 ? 1 : 2))),
  );
  const rawMaxNeeded = allRawReqs.reduce((m, r) => Math.max(m, r.safeMinMeals), 0);
  const baseMaxPerProtein = Math.min(
    planMaxProtein,
    Math.max(
      1,
      Math.round(
        opts.maxPerProtein ??
          (days <= 3
            ? proteinPool.length >= 3
              ? 2
              : planMaxProtein
            : proteinPool.length >= 4
              ? 3
              : planMaxProtein),
      ),
    ),
  );
  const maxPerProtein = Math.min(planMaxProtein, Math.max(baseMaxPerProtein, rawMaxNeeded));
  const maxBatchProteins = Math.min(3, Math.max(1, Math.round(opts.maxBatchProteins ?? 2)));
  const minKinds = proteinKindsMinimum(days);
  const normalizedMeals = opts.meals?.length
    ? [...new Set(opts.meals)].filter((m): m is ComponentMealSlot => ALL_COMPONENT_MEALS.includes(m))
    : undefined;
  const includeBreakfast = draftIncludesMeal({ meals: normalizedMeals }, "breakfast");

  // Mathematical infeasibility pre-checks (especially under --only-proteins)
  if (!conflicts.length && onlySet) {
    const capacity = onlyRes.ids.reduce((sum, id) => {
      const cat = foodById(id)?.proteinCategory;
      const cap = cat === "meat" ? Math.min(maxRed, maxPerProtein) : maxPerProtein;
      return sum + cap;
    }, 0);
    if (capacity < totalSlots) {
      conflicts.push({
        code: "insufficient_capacity",
        message: `--only-proteins=[${onlyRes.ids.join(", ")}] can fill at most ${capacity} meal(s) across ${days} day(s) (red meat cap=${maxRed}, max per protein=${maxPerProtein}), but ${totalSlots} main meals are needed.`,
      });
    }
    const redCount = onlyRes.ids.filter((id) => foodById(id)?.proteinCategory === "meat").length;
    const nonRedIds = onlyRes.ids.filter((id) => foodById(id)?.proteinCategory !== "meat");
    const nonRedSlotsMin = totalSlots - Math.min(maxRed, redCount * maxPerProtein);
    if (nonRedIds.length === 1 && maxConsecutive === 1 && nonRedSlotsMin > maxRed + 1) {
      conflicts.push({
        code: "consecutive_repeat_impossible",
        message: `With ${days} day(s) (red meat cap=${maxRed}) and --max-consecutive=1, having only one non-red protein (${nonRedIds[0]}) cannot fill ${totalSlots} main meals without consecutive repeats.`,
      });
    }
    if (fishWanted > 0 && !onlyRes.ids.some((id) => foodById(id)?.proteinCategory === "seafood")) {
      conflicts.push({
        code: "missing_seafood_in_whitelist",
        message: `A ${days}-day plan requires >= ${fishWanted} fish/seafood meal(s), but --only-proteins=[${onlyRes.ids.join(", ")}] has no seafood.`,
      });
    }
    const kindsInOnly = new Set(onlyRes.ids.map((id) => foodById(id)?.proteinCategory).filter(Boolean));
    const bfHasExtraKind =
      includeBreakfast &&
      usableBreakfasts(lib).some((b) =>
        b.ingredients.some((l) => {
          const cat = foodById(l.food)?.proteinCategory;
          return !!cat && !kindsInOnly.has(cat);
        }),
      );
    if (kindsInOnly.size < minKinds && !bfHasExtraKind) {
      conflicts.push({
        code: "insufficient_protein_categories",
        message: `--only-proteins=[${onlyRes.ids.join(", ")}] provides only ${kindsInOnly.size} protein category (${[...kindsInOnly].join(", ")}); at least ${minKinds} are required.`,
      });
    }
  }

  const emptyDraft: ComponentDraft = { sessions: [], batches: [], days: [] };
  if (conflicts.length) {
    const onlyStapleConflicts = conflicts.every((c) => c.code === "unknown_staple" || c.code === "blocked_staple");
    const suggestions = onlyStapleConflicts
      ? [...new Set(stapleRes.suggestions)]
      : [
          ...new Set(stapleRes.suggestions),
          "Add poultry (chicken_thigh / chicken_breast) or seafood (frozen_shrimp / salmon) to --only-proteins.",
          "Use --prefer-proteins instead of --only-proteins so the planner can diversify remaining meals.",
          ...(fishWanted > 0 ? ["Pass --exclude seafood if you want a seafood-free plan."] : []),
          ...(maxConsecutive === 1 ? ["Pass --max-consecutive 2 if repeating a protein back-to-back is acceptable."] : []),
        ];
    return {
      ok: false,
      result: emptyFailureResult(emptyDraft, conflicts.map((c) => c.message)),
      draft: emptyDraft,
      candidates: [],
      conflicts,
      suggestions,
      notes,
    };
  }

  // Staples, Vegs, and Sauces setup
  const hintedStaples = stapleRes.ids;
  const hintedVegs = (opts.vegs ?? []).map((q) => resolveFoodHint(q, "veg", lib)).filter((x): x is string => !!x);
  const hintedSauces = (opts.sauces ?? []).map((q) => resolveSauceHint(q, lib)).filter((x): x is string => !!x);

  const wgPool = rotatePick(["brown_rice_cooked", "quinoa_cooked", "multigrain_rice_raw", "whole_wheat_pita", "whole_wheat_tortilla"], lib, recent);
  const rootPool = rotatePick(["potato", "sweet_potato", "waxy_corn_cob", "baby_potato"], lib, recent);
  const respectStaples = hintedStaples.length > 0;
  let chosenStaples: string[];
  if (respectStaples) {
    chosenStaples = [...hintedStaples];
  } else {
    const avgTargetKcal = ctx.targets.reduce((s, t) => s + t.kcal, 0) / Math.max(1, ctx.targets.length);
    const grain = wgPool[0];
    const root = rootPool.find((id) => id !== grain) ?? wgPool.find((id) => id !== grain && !isRiceFood(id));
    if (grain && root && avgTargetKcal >= 2200) {
      chosenStaples = [grain, grain, root];
    } else {
      chosenStaples = [grain, root].filter((id): id is string => !!id);
    }
  }

  const catalogVegs = listCatalogFoods(lib, "veg");
  const fallbackBatchVegs = catalogVegs.filter((v) => v.batchable && v.food.id !== "kelp_knot").map((v) => v.food.id);
  const fallbackFreshVegs = catalogVegs.filter((v) => !v.batchable && v.food.id !== "frozen_edamame").map((v) => v.food.id);
  const batchVegPool = rotatePick(
    [...new Set(["carrot", "pumpkin", "white_radish", "zucchini", "king_oyster_mushroom", "shiitake", ...fallbackBatchVegs])],
    lib,
    recent,
  );
  const freshVegPool = rotatePick(
    [
      ...new Set([
        "frozen_broccoli",
        "frozen_spinach",
        "frozen_green_beans",
        "red_bell_pepper",
        "red_cabbage",
        "tomato",
        "cucumber",
        "green_pepper",
        "frozen_cauliflower",
        "cherry_tomato",
        ...fallbackFreshVegs,
      ]),
    ],
    lib,
    recent,
  );
  const chosenBatchVegs = [
    ...hintedVegs.filter((v) => canBatchFood(v, "veg").ok),
    ...batchVegPool.filter((v) => !hintedVegs.includes(v)),
  ].slice(0, days >= 5 ? 3 : 2);
  const chosenFreshVegs = [
    ...hintedVegs.filter((v) => !canBatchFood(v, "veg").ok),
    ...freshVegPool.filter((v) => !hintedVegs.includes(v)),
  ].slice(0, days >= 5 ? 5 : 4);

  // Inventory-first veg pool sorted by perishability (d1-2 -> d3-5 -> w1 -> w2plus -> frozen) then grams desc.
  const invVegMap = new Map<string, number>();
  for (const [k, g] of Object.entries(opts.inventoryVegs ?? {})) {
    const fid = resolveFoodHint(k, "veg", lib);
    if (fid && Number.isFinite(g) && g >= 60) {
      invVegMap.set(fid, (invVegMap.get(fid) ?? 0) + g);
    }
  }
  const invVegEntries = [...invVegMap.entries()]
    .flatMap(([id, grams]) => {
      const food = foodById(id);
      if (!food || lib.foodBlocked(id) || !isCatalogFood(id, "veg")) return [];
      return [{ id, grams, rank: vegShelfRank(food), batchable: canBatchFood(id, "veg").ok }];
    })
    .sort((a, b) => a.rank - b.rank || b.grams - a.grams || a.id.localeCompare(b.id));

  const unblockedSauces = allDippingSauces().filter((s) => sauceBlocked(s, lib) === null);
  const resolvedPreferSauces = (opts.preferSauces ?? [])
    .map((q) => resolveSauceHint(q, lib))
    .filter((x): x is string => !!x);
  const prioritizedSauces = DEFAULT_SAUCE_PRIORITY.map((id) => unblockedSauces.find((s) => s.id === id))
    .filter((s): s is (typeof unblockedSauces)[number] => !!s);
  const extraSauces = unblockedSauces
    .filter((s) => !prioritizedSauces.some((p) => p.id === s.id))
    .sort((a, b) => sauceTotals(a).sodium - sauceTotals(b).sodium);
  const saucesPool = hintedSauces.length
    ? hintedSauces
    : [...new Set([...resolvedPreferSauces, ...prioritizedSauces.map((s) => s.id), ...extraSauces.map((s) => s.id)])].slice(0, 3);
  const fallbackSauce = saucesPool[0] ?? "black_pepper_garlic";

  // Build ordered meal slots
  const mealSlots: MealAt[] = [];
  for (let day = 1; day <= days; day++) {
    mealSlots.push({ day, slot: "lunch" }, { day, slot: "dinner" });
  }
  const slotSession = mealSlots.map((m) => sessionForBatchMeal(sessions, m.day, m.slot));
  const sessionSlotCounts = new Map<string, number>();
  for (const s of slotSession) {
    if (s) sessionSlotCounts.set(s.id, (sessionSlotCounts.get(s.id) ?? 0) + 1);
  }

  // Beam search over protein assignments
  const preferSet = new Set([...preferProteins, ...softReqIds, ...softRawOverrides.keys()]);
  const rawCandidatePool = proteinPool.slice(0, Math.max(16, seedProteins.length));
  const candidatePool = userRequestedNonMeat
    ? rawCandidatePool
    : rawCandidatePool.filter((fid) => isAnimalMeatOrSeafood(fid));

  interface BeamNode {
    picks: string[][];
    counts: Record<string, number>;
    sessionCounts: Record<string, number>;
    redUsed: number;
    fishUsed: number;
    batchesUsedBySession: Record<string, string[]>;
    cost: number;
  }

  const runBeam = (cfg: {
    maxConsecutive: number;
    allowSameDayRepeat: boolean;
    fishWanted: number;
    maxRed: number;
    maxPerProteinOverride?: number;
    activeRawReqs: readonly RawBatchReq[];
    activeRequireSet: ReadonlySet<string>;
  }): BeamNode[] => {
    const activeRawReqByFood = new Map(cfg.activeRawReqs.map((r) => [r.food, r]));
    const effectiveMaxBatchProteins = Math.max(maxBatchProteins, cfg.activeRawReqs.length);
    const capForActiveProtein = (fid: string) => {
      const req = activeRawReqByFood.get(fid);
      return req ? Math.min(planMaxProtein, Math.max(baseMaxPerProtein, req.safeMinMeals)) : baseMaxPerProtein;
    };
    let curBeam: BeamNode[] = [{ picks: [], counts: {}, sessionCounts: {}, redUsed: 0, fishUsed: 0, batchesUsedBySession: {}, cost: 0 }];
    const BEAM_WIDTH = cfg.activeRawReqs.length ? 28 : 18;

    for (let slotIdx = 0; slotIdx < mealSlots.length; slotIdx++) {
      const owner = slotSession[slotIdx] ?? null;
      const day = mealSlots[slotIdx]!.day;
      let remainingInSession = 0;
      if (owner) {
        for (let k = slotIdx + 1; k < mealSlots.length; k++) {
          if (slotSession[k]?.id === owner.id) remainingInSession++;
        }
      }
      const nextBeam: BeamNode[] = [];

      for (const node of curBeam) {
        const openBatches = owner ? (node.batchesUsedBySession[owner.id] ?? []) : [];
        for (const p of candidatePool) {
          const pf = foodById(p);
          if (!pf) continue;
          const pCount = node.counts[p] ?? 0;
          const pCap = cfg.maxPerProteinOverride ?? capForActiveProtein(p);
          if (pCount >= pCap) continue;
          const isRed = pf.proteinCategory === "meat";
          if (isRed && node.redUsed >= cfg.maxRed) continue;
          if (consecutiveRunCount(node.picks, p) >= cfg.maxConsecutive) continue;
          if (
            !cfg.allowSameDayRepeat &&
            node.picks.some((picked, k) => mealSlots[k]!.day === day && picked.includes(p))
          ) {
            continue;
          }

          let rawDayPenalty = 0;
          const rawReq = activeRawReqByFood.get(p);
          if (rawReq) {
            if (owner?.id !== rawReq.sessionId) continue;
            if ((node.sessionCounts[`${owner.id}:${p}`] ?? 0) >= rawReq.absMax) continue;
            const hasOtherRawOnDay = node.picks.some(
              (picked, k) => mealSlots[k]!.day === day && picked.some((f) => f !== p && activeRawReqByFood.has(f)),
            );
            if (hasOtherRawOnDay) {
              if (sessions.length === 1 || cfg.activeRawReqs.length >= sessions.length) {
                rawDayPenalty = 10;
              } else {
                continue;
              }
            }
          }

          const batchable = !!owner && canBatchFood(p, "protein").ok;
          const nextBatchesBySession: Record<string, string[]> = { ...node.batchesUsedBySession };
          if (owner && batchable && !openBatches.includes(p)) {
            if (openBatches.length < effectiveMaxBatchProteins) {
              nextBatchesBySession[owner.id] = [...openBatches, p];
            } else if (onlySet && !canUseComponentFood(p, "protein", "fresh").ok) {
              continue;
            }
          }

          const pushChoice = (foods: string[], comboBonus = 0) => {
            const nextCounts = { ...node.counts };
            const nextSessionCounts = owner ? { ...node.sessionCounts } : node.sessionCounts;
            let addRed = 0;
            let addFish = 0;
            for (const fid of foods) {
              nextCounts[fid] = (nextCounts[fid] ?? 0) + 1;
              if (owner) {
                const sk = `${owner.id}:${fid}`;
                nextSessionCounts[sk] = (nextSessionCounts[sk] ?? 0) + 1;
              }
              const ff = foodById(fid);
              if (ff?.proteinCategory === "meat") addRed++;
              if (ff?.proteinCategory === "seafood") addFish++;
            }
            // Step cost (lower = better): favor raw/inventory/preferred/required proteins, keep distinct proteins lean, fill session batches to 2-3 meals.
            let stepCost = 0;
            const distinctSoFar = Object.keys(node.counts).length;
            for (const fid of foods) {
              const cnt = node.counts[fid] ?? 0;
              const isBatchOpen = openBatches.includes(fid);
              const cntInSession = owner ? (node.sessionCounts[`${owner.id}:${fid}`] ?? 0) : 0;
              const fidRawReq = activeRawReqByFood.get(fid);
              const invG = inventoryProteins.get(fid);
              const fidFood = foodById(fid);
              const invTargetMeals =
                invG && invG >= Math.min(fidFood?.minG ?? 80, 80) ? Math.max(1, Math.min(3, Math.ceil(invG / 150))) : 0;
              if (fidRawReq && cntInSession < fidRawReq.safeMinMeals) stepCost -= 16;
              else if (invTargetMeals > 0 && cnt < invTargetMeals) stepCost -= cnt === 0 ? 18 : 14;
              else if (cnt === 0 && cfg.activeRequireSet.has(fid)) stepCost -= 14;
              else if (cnt === 0 && preferSet.has(fid)) stepCost -= 10;
              else if (cnt === 1 && preferSet.has(fid)) stepCost -= 5;
              else if (isBatchOpen && cntInSession === 1) stepCost -= 8;
              else if (isBatchOpen && cntInSession === 2) stepCost -= 3;
              else if (cnt === 0)
                stepCost += distinctSoFar >= (days >= 5 ? 5 : 3) ? 18 : distinctSoFar >= (days >= 5 ? 4 : 3) ? 8 : 1;
              else stepCost += cnt * 8;
              if (!isBatchOpen && batchable && owner && remainingInSession < 1 && days > 1) {
                stepCost += 6;
              }
              if (!preferSet.has(fid) && !cfg.activeRequireSet.has(fid) && !onlySet?.has(fid)) {
                const f = foodById(fid);
                if (foods.length === 1 && (f?.protein ?? 0) < 14) stepCost += 14;
                if (cnt === 0 && f && leftoverChecked(f)) stepCost += 12;
              }
              if (recent.has(fid)) stepCost += 4;
            }
            nextBeam.push({
              picks: [...node.picks, foods],
              counts: nextCounts,
              sessionCounts: nextSessionCounts,
              redUsed: node.redUsed + addRed,
              fishUsed: node.fishUsed + (addFish > 0 ? 1 : 0),
              batchesUsedBySession: nextBatchesBySession,
              cost: node.cost + stepCost + comboBonus,
            });
          };

          pushChoice([p], rawDayPenalty);
        }
      }

      // Prune while keeping schedule diversity (reserving slots for seafood-feasible branches when fishWanted > 0)
      nextBeam.sort((a, b) => a.cost - b.cost);
      const kept: BeamNode[] = [];
      const seenSig = new Set<string>();
      const tryKeep = (n: BeamNode): boolean => {
        const sig = n.picks.map((x) => x.join("+")).join("|");
        if (seenSig.has(sig)) return false;
        seenSig.add(sig);
        kept.push(n);
        return true;
      };
      if (cfg.fishWanted > 0) {
        const fishReserve = Math.floor(BEAM_WIDTH / 2);
        let fishKept = 0;
        for (const n of nextBeam) {
          if (n.fishUsed >= cfg.fishWanted && tryKeep(n)) {
            if (++fishKept >= fishReserve) break;
          }
        }
        if (fishKept === 0) {
          for (const n of nextBeam) {
            if (n.fishUsed > 0 && tryKeep(n)) {
              if (++fishKept >= Math.floor(fishReserve / 2)) break;
            }
          }
        }
      }
      for (const n of nextBeam) {
        if (kept.length >= BEAM_WIDTH) break;
        tryKeep(n);
      }
      curBeam = kept;
      if (!curBeam.length) break;
    }

    const filtered = curBeam.filter((n) => {
      for (const req of cfg.activeRequireSet) {
        if ((n.counts[req] ?? 0) < 1) return false;
      }
      if (cfg.fishWanted > 0 && n.fishUsed < cfg.fishWanted) return false;
      for (const fid of hardRawOverrides.keys()) {
        if ((n.counts[fid] ?? 0) < 1) return false;
      }
      for (const r of cfg.activeRawReqs) {
        const cnt = n.sessionCounts[`${r.sessionId}:${r.food}`] ?? 0;
        if (cnt < r.absMin || cnt > r.absMax) return false;
      }
      return true;
    });
    filtered.sort((a, b) => {
      const safeGap = (n: BeamNode) =>
        cfg.activeRawReqs.reduce(
          (gap, r) => gap + Math.max(0, r.safeMinMeals - (n.sessionCounts[`${r.sessionId}:${r.food}`] ?? 0)),
          0,
        );
      return safeGap(a) - safeGap(b) || a.cost - b.cost;
    });
    return filtered;
  };

  const fullRequireSet = new Set<string>([...hardRequireSet, ...softRequireSet]);
  let winningRawReqs: readonly RawBatchReq[] = allRawReqs;
  let validSchedules: BeamNode[] = [];

  // Stage 1: all hard + soft rawReqs, all hard + soft requireProteins, strict rotation (no same-day repeat)
  validSchedules = runBeam({
    maxConsecutive,
    allowSameDayRepeat: false,
    fishWanted,
    maxRed,
    activeRawReqs: allRawReqs,
    activeRequireSet: fullRequireSet,
  });

  // Stage 2: drop softRequireSet (soft items stay in preferSet & inventoryProteins), keep all hard + soft rawReqs & strict rotation
  if (!validSchedules.length && softRequireSet.size > 0) {
    validSchedules = runBeam({
      maxConsecutive,
      allowSameDayRepeat: false,
      fishWanted,
      maxRed,
      activeRawReqs: allRawReqs,
      activeRequireSet: hardRequireSet,
    });
  }

  // Stage 3: drop lowest-priority softRaw pack one at a time while keeping maxConsecutive & allowSameDayRepeat: false
  if (!validSchedules.length && softRawReqs.length > 0) {
    for (let dropCount = 1; dropCount <= softRawReqs.length; dropCount++) {
      const keptSoft = softRawReqs.slice(0, softRawReqs.length - dropCount);
      const droppedSoft = softRawReqs.slice(softRawReqs.length - dropCount);
      const stageRawReqs = [...hardRawReqs, ...keptSoft];
      const found = runBeam({
        maxConsecutive,
        allowSameDayRepeat: false,
        fishWanted,
        maxRed,
        activeRawReqs: stageRawReqs,
        activeRequireSet: hardRequireSet,
      });
      if (found.length) {
        validSchedules = found;
        winningRawReqs = stageRawReqs;
        const zh = getLocale() === "zh-CN";
        for (const d of droppedSoft) {
          const f = foodById(d.food);
          const label = f ? shownName(f) : d.food;
          notes.push(
            zh
              ? `库存${label}（${d.rawG}g）无法作为整包完全排入这 ${days} 天窗口，剩余克数请冷冻保存或留至下一周期使用。`
              : `Inventory ${label} (${d.rawG}g) could not fit completely as a whole pack in this ${days}-day window; freeze the remaining grams or use them in the next cycle.`,
          );
        }
        break;
      }
    }
  }

  // Stage 4 (last resort for softRaw / small whitelists only): relax maxConsecutive/allowSameDayRepeat (and fishWanted when !onlySet)
  if (!validSchedules.length) {
    const stage4Configs: { fish: number }[] = [{ fish: fishWanted }];
    if (fishWanted > 0 && !onlySet) stage4Configs.push({ fish: 0 });
    outer: for (let dropCount = 0; dropCount <= softRawReqs.length; dropCount++) {
      const keptSoft = softRawReqs.slice(0, softRawReqs.length - dropCount);
      const droppedSoft = softRawReqs.slice(softRawReqs.length - dropCount);
      const stageRawReqs = [...hardRawReqs, ...keptSoft];
      for (const sc of stage4Configs) {
        const found = runBeam({
          maxConsecutive: Math.max(maxConsecutive, 2),
          allowSameDayRepeat: true,
          fishWanted: sc.fish,
          maxRed,
          maxPerProteinOverride: planMaxProtein,
          activeRawReqs: stageRawReqs,
          activeRequireSet: hardRequireSet,
        });
        if (found.length) {
          validSchedules = found;
          winningRawReqs = stageRawReqs;
          const zh = getLocale() === "zh-CN";
          for (const d of droppedSoft) {
            const f = foodById(d.food);
            const label = f ? shownName(f) : d.food;
            notes.push(
              zh
                ? `库存${label}（${d.rawG}g）无法作为整包完全排入这 ${days} 天窗口，剩余克数请冷冻保存或留至下一周期使用。`
                : `Inventory ${label} (${d.rawG}g) could not fit completely as a whole pack in this ${days}-day window; freeze the remaining grams or use them in the next cycle.`,
            );
          }
          break outer;
        }
      }
    }
  }

  // Stage 5: only if even explicit hard constraints fail, run diagnostics and return schedule_infeasible
  if (!validSchedules.length) {
    const diagReasons: string[] = [];
    const diagSuggestions: string[] = [];
    if (
      maxConsecutive < 2 &&
      runBeam({ maxConsecutive: 2, allowSameDayRepeat: false, fishWanted, maxRed, activeRawReqs: hardRawReqs, activeRequireSet: hardRequireSet }).length > 0
    ) {
      diagReasons.push(`maxConsecutive=${maxConsecutive} blocks valid schedules (relaxing to 2 succeeds).`);
      diagSuggestions.push("Pass --max-consecutive 2 if repeating a protein back-to-back is acceptable.");
    }
    if (
      fishWanted > 0 &&
      runBeam({ maxConsecutive, allowSameDayRepeat: false, fishWanted: 0, maxRed, activeRawReqs: hardRawReqs, activeRequireSet: hardRequireSet }).length > 0
    ) {
      diagReasons.push(`fish>=${fishWanted} requirement blocks valid schedules (relaxing to 0 succeeds).`);
      diagSuggestions.push("Add seafood (frozen_shrimp/salmon) or pass --exclude seafood for a seafood-free plan.");
    }
    if (
      maxRed < totalSlots &&
      runBeam({ maxConsecutive, allowSameDayRepeat: false, fishWanted, maxRed: totalSlots, activeRawReqs: hardRawReqs, activeRequireSet: hardRequireSet }).length > 0
    ) {
      diagReasons.push(`redMeatCap=${maxRed} blocks valid schedules (relaxing to ${totalSlots} succeeds).`);
      diagSuggestions.push("Add poultry/seafood options or reduce red meat entries in --only-proteins / --require-proteins.");
    }
    if (
      !diagReasons.length &&
      runBeam({
        maxConsecutive: 2,
        allowSameDayRepeat: true,
        fishWanted: 0,
        maxRed: totalSlots,
        maxPerProteinOverride: totalSlots,
        activeRawReqs: hardRawReqs,
        activeRequireSet: hardRequireSet,
      }).length > 0
    ) {
      diagReasons.push("Combined constraints (maxConsecutive, fish minimum, redMeatCap, and maxPerProtein) leave no valid schedule.");
      diagSuggestions.push("Relax --only-proteins to --prefer-proteins, pass --max-consecutive 2, or increase --days.");
    }
    if (!diagReasons.length && hardRawReqs.length > 0) {
      diagReasons.push(
        `Raw pack constraints (${hardRawReqs.map((r) => `${r.food}=${r.rawG}g needs ${r.absMin}-${r.absMax} meals`).join(", ")}) cannot fit in the available session(s).`,
      );
      diagSuggestions.push("Increase --days, add a 2nd prep session (--sessions 2), or reduce --raw grams.");
    }
    const failReasons = [
      `Could not find a ${days}-day schedule satisfying all constraints (redMeatCap=${maxRed}, maxConsecutive=${maxConsecutive}, maxPerProtein=${maxPerProtein}${fishWanted > 0 ? `, fish>=${fishWanted}` : ""}).`,
      ...diagReasons,
    ];
    const suggestions = diagSuggestions.length
      ? diagSuggestions
      : [
          "Relax --only-proteins to --prefer-proteins or include more protein options.",
          ...(maxConsecutive === 1 ? ["Try --max-consecutive 2 if adjacent same-protein meals are acceptable."] : []),
        ];
    return {
      ok: false,
      result: emptyFailureResult(emptyDraft, failReasons),
      draft: emptyDraft,
      candidates: [],
      conflicts: failReasons.map((m) => ({ code: "schedule_infeasible", message: m })),
      suggestions,
      notes,
    };
  }

  const activeRawReqByFood = new Map<string, RawBatchReq>(winningRawReqs.map((r) => [r.food, r]));

  const buildDraftFromSchedule = (node: BeamNode, variantIdx: number): ComponentDraft => {
    const batches: ComponentBatch[] = [];
    const mealProteins = new Map<string, ComponentRef[]>();
    const pMealsBySessionFood = new Map<string, { sessionId: string; food: string; meals: MealAt[] }>();

    mealSlots.forEach((m, i) => {
      const foods = node.picks[i]!;
      const owner = slotSession[i] ?? null;
      mealProteins.set(
        `${m.day}:${m.slot}`,
        foods.map((fid) => ({ food: fid })),
      );
      if (!owner) return;
      for (const fid of foods) {
        const key = `${owner.id}:${fid}`;
        const cur = pMealsBySessionFood.get(key) ?? { sessionId: owner.id, food: fid, meals: [] };
        cur.meals.push(m);
        pMealsBySessionFood.set(key, cur);
      }
    });

    let bNum = 1;
    const appliedRaw = new Set<string>();
    for (const { sessionId, food, meals } of pMealsBySessionFood.values()) {
      if (!canBatchFood(food, "protein").ok) continue;
      const rawReq = activeRawReqByFood.get(food);
      const canApplyRaw =
        rawReq !== undefined &&
        sessionId === rawReq.sessionId &&
        !appliedRaw.has(food) &&
        meals.length >= rawReq.absMin &&
        meals.length <= rawReq.absMax;
      if (meals.length < 2 && !canApplyRaw && days !== 1) continue;
      if (meals.length < 1) continue;
      const rawG = canApplyRaw ? rawReq.rawG : undefined;
      if (rawG !== undefined) appliedRaw.add(food);
      const bid = `p${bNum++}`;
      batches.push({
        id: bid,
        kind: "protein",
        food,
        session: sessionId,
        meals,
        ...(rawG !== undefined ? { rawG } : {}),
      });
      for (const m of meals) {
        const key = `${m.day}:${m.slot}`;
        mealProteins.set(
          key,
          (mealProteins.get(key) ?? []).map((r) => (!isBatchRef(r) && r.food === food ? { batch: bid } : r)),
        );
      }
    }

    // Staples
    const mealStaple = new Map<string, ComponentRef | null>();
    const sMealsBySessionFood = new Map<string, { sessionId: string; food: string; meals: MealAt[] }>();
    mealSlots.forEach((m, idx) => {
      const food = chosenStaples[(idx + variantIdx) % chosenStaples.length] ?? chosenStaples[0] ?? "brown_rice_cooked";
      mealStaple.set(`${m.day}:${m.slot}`, { food });
      const owner = slotSession[idx] ?? null;
      if (!owner) return;
      const key = `${owner.id}:${food}`;
      const cur = sMealsBySessionFood.get(key) ?? { sessionId: owner.id, food, meals: [] };
      cur.meals.push(m);
      sMealsBySessionFood.set(key, cur);
    });
    for (const { sessionId, food, meals } of sMealsBySessionFood.values()) {
      if (!canBatchFood(food, "staple").ok) continue;
      const sessionSlots = sessionSlotCounts.get(sessionId) ?? 0;
      if (meals.length < 2 && !(isRiceFood(food) && meals.length === sessionSlots)) continue;
      const bid = `s${bNum++}`;
      batches.push({ id: bid, kind: "staple", food, session: sessionId, meals });
      for (const m of meals) mealStaple.set(`${m.day}:${m.slot}`, { batch: bid });
    }

    // Vegs
    const mealVegs = new Map<string, ComponentRef[]>();
    const vMealsBySessionFood = new Map<string, { sessionId: string; food: string; meals: MealAt[] }>();
    if (invVegEntries.length > 0) {
      const totalVegMealSlots = mealSlots.length;
      const remaining = new Map(
        invVegEntries.map((e) => [e.id, Math.max(1, Math.min(totalVegMealSlots, Math.round(e.grams / 85)))]),
      );
      const hintedSet = new Set(hintedVegs);
      const primary: string[] = [];
      const secondary: (string | undefined)[] = [];
      const hasFreshLeafyInPlan = () => {
        for (const id of primary) {
          if (LEAFY_GREEN_IDS.has(id) && foodById(id)?.category !== "frozen") return true;
        }
        for (const id of secondary) {
          if (id && LEAFY_GREEN_IDS.has(id) && foodById(id)?.category !== "frozen") return true;
        }
        return false;
      };
      const allowFallbackVeg = (id: string, excludeId?: string) => {
        if (excludeId && id === excludeId) return false;
        if (hasFreshLeafyInPlan() && LEAFY_GREEN_IDS.has(id) && !hintedSet.has(id)) return false;
        return true;
      };

      // Pass 1: primary slot per meal — honor unowned explicit hints, then perishable inventory vegs first, then fallback pool.
      const extraHints = hintedVegs.filter((id) => !remaining.has(id));
      let extraHintIdx = 0;
      let fallbackPrimaryIdx = 0;
      for (let idx = 0; idx < mealSlots.length; idx++) {
        let picked: string | undefined;
        if (extraHintIdx < extraHints.length) {
          picked = extraHints[extraHintIdx++];
        } else {
          const nextInv = invVegEntries.find((e) => (remaining.get(e.id) ?? 0) > 0);
          if (nextInv) {
            picked = nextInv.id;
            remaining.set(nextInv.id, (remaining.get(nextInv.id) ?? 1) - 1);
          }
        }
        if (!picked) {
          const pool = [...new Set([...hintedVegs, ...freshVegPool])].filter((id) => allowFallbackVeg(id));
          picked = pool[fallbackPrimaryIdx++ % Math.max(1, pool.length)] ?? "frozen_broccoli";
        }
        primary.push(picked);
      }

      // Pass 2: secondary slot per meal (must differ from primary) — prioritize remaining perishable inventory vegs,
      // preferring batchable vegs within the same perishability tier, then fall back only when inventory is exhausted.
      let fallbackSecondaryIdx = 0;
      for (let idx = 0; idx < mealSlots.length; idx++) {
        const owner = slotSession[idx] ?? null;
        const veg1 = primary[idx]!;
        const availInv = invVegEntries
          .filter((e) => (remaining.get(e.id) ?? 0) > 0 && e.id !== veg1)
          .sort((a, b) => {
            const aPerish = a.rank <= 2 ? 0 : 1;
            const bPerish = b.rank <= 2 ? 0 : 1;
            if (aPerish !== bPerish) return aPerish - bPerish;
            if (owner && a.batchable !== b.batchable) return a.batchable ? -1 : 1;
            return a.rank - b.rank || b.grams - a.grams || a.id.localeCompare(b.id);
          });
        let veg2: string | undefined;
        if (availInv.length > 0) {
          veg2 = availInv[0]!.id;
          remaining.set(veg2, (remaining.get(veg2) ?? 1) - 1);
        } else {
          const pool = [...new Set([...hintedVegs, ...(owner ? batchVegPool : []), ...freshVegPool])].filter((id) =>
            allowFallbackVeg(id, veg1),
          );
          if (pool.length > 0) {
            veg2 = pool[fallbackSecondaryIdx++ % pool.length];
          }
        }
        secondary.push(veg2);
      }

      // Deep-color guard: if a day has < 50% deep-colored veg slots from inventory alone, swap one secondary slot per meal
      // to a deep-colored fallback veg so the day clears the >= 50% deep-colored requirement.
      const deepFallback = [...new Set([...hintedVegs, ...freshVegPool])].filter(
        (id) => foodById(id)?.deepColor && !lib.foodBlocked(id),
      );
      for (let day = 1; day <= days; day++) {
        const dayIdxs = mealSlots.flatMap((m, i) => (m.day === day ? [i] : []));
        const slotPairs = dayIdxs.flatMap((i) => [primary[i]!, ...(secondary[i] ? [secondary[i]!] : [])]);
        const deepCount = slotPairs.filter((id) => foodById(id)?.deepColor).length;
        if (deepCount * 2 >= slotPairs.length) continue;
        for (const i of dayIdxs) {
          const veg1 = primary[i]!;
          const veg2 = secondary[i];
          if (foodById(veg1)?.deepColor || (veg2 && foodById(veg2)?.deepColor)) continue;
          const pick = deepFallback.find((id) => allowFallbackVeg(id, veg1));
          if (pick) secondary[i] = pick;
        }
      }

      mealSlots.forEach((m, idx) => {
        const owner = slotSession[idx] ?? null;
        const list: ComponentRef[] = [{ food: primary[idx]! }];
        const veg2 = secondary[idx];
        if (veg2 && veg2 !== primary[idx]) list.push({ food: veg2 });
        mealVegs.set(`${m.day}:${m.slot}`, list);
        if (!owner) return;
        for (const ref of list) {
          if (isBatchRef(ref) || !canBatchFood(ref.food, "veg").ok) continue;
          const key = `${owner.id}:${ref.food}`;
          const cur = vMealsBySessionFood.get(key) ?? { sessionId: owner.id, food: ref.food, meals: [] };
          cur.meals.push(m);
          vMealsBySessionFood.set(key, cur);
        }
      });
    } else {
      mealSlots.forEach((m, idx) => {
        const owner = slotSession[idx] ?? null;
        const freshV = chosenFreshVegs[idx % Math.max(1, chosenFreshVegs.length)] ?? "frozen_broccoli";
        const batchV = chosenBatchVegs.length && owner ? chosenBatchVegs[idx % chosenBatchVegs.length] : undefined;
        const list: ComponentRef[] = [{ food: freshV }];
        if (batchV && batchV !== freshV && owner) {
          list.push({ food: batchV });
          const key = `${owner.id}:${batchV}`;
          const cur = vMealsBySessionFood.get(key) ?? { sessionId: owner.id, food: batchV, meals: [] };
          cur.meals.push(m);
          vMealsBySessionFood.set(key, cur);
        } else if (chosenFreshVegs.length > 1) {
          const second = chosenFreshVegs[(idx + 1) % chosenFreshVegs.length]!;
          if (second !== freshV) list.push({ food: second });
        }
        mealVegs.set(`${m.day}:${m.slot}`, list);
      });
    }
    for (const { sessionId, food, meals } of vMealsBySessionFood.values()) {
      if (!canBatchFood(food, "veg").ok || meals.length < 2) continue;
      const bid = `v${bNum++}`;
      batches.push({ id: bid, kind: "veg", food, session: sessionId, meals });
      for (const m of meals) {
        const key = `${m.day}:${m.slot}`;
        mealVegs.set(
          key,
          (mealVegs.get(key) ?? []).map((r) => (!isBatchRef(r) && r.food === food ? { batch: bid } : r)),
        );
      }
    }

    return {
      sessions: batches.length > 0 ? sessions : [],
      batches,
      ...(normalizedMeals && normalizedMeals.length < ALL_COMPONENT_MEALS.length ? { meals: normalizedMeals } : {}),
      days: Array.from({ length: days }, (_, idx) => {
        const day = idx + 1;
        const lunchKey = `${day}:lunch`;
        const dinnerKey = `${day}:dinner`;
        const lunchSauce = saucesPool[(idx * 2 + variantIdx) % saucesPool.length] ?? fallbackSauce;
        const dinnerSauce = saucesPool[(idx * 2 + 1 + variantIdx) % saucesPool.length] ?? fallbackSauce;
        return {
          breakfast: "",
          lunch: {
            proteins: mealProteins.get(lunchKey) ?? [{ food: proteinPool[0] ?? "chicken_breast" }],
            staple: mealStaple.get(lunchKey) ?? { food: chosenStaples[0] ?? "brown_rice_cooked" },
            vegs: mealVegs.get(lunchKey) ?? [{ food: "frozen_broccoli" }],
            sauce: lunchSauce,
          },
          dinner: {
            proteins: mealProteins.get(dinnerKey) ?? [{ food: proteinPool[0] ?? "chicken_breast" }],
            staple: mealStaple.get(dinnerKey) ?? { food: chosenStaples[0] ?? "brown_rice_cooked" },
            vegs: mealVegs.get(dinnerKey) ?? [{ food: "frozen_spinach" }],
            sauce: dinnerSauce,
          },
          fruit: [],
        };
      }),
    };
  };

  // Evaluate top distinct schedules
  const evaluatedPassingFloor: AutoComponentCandidate[] = [];
  const evaluatedBelowFloor: AutoComponentCandidate[] = [];
  let bestFailed: { draft: ComponentDraft; result: ComponentDraftResult } | null = null;
  const maxEval = Math.min(10, validSchedules.length);

  for (let i = 0; i < maxEval; i++) {
    const rawDraft = buildDraftFromSchedule(validSchedules[i]!, i % 2);
    const filled = fillComponentDraft(rawDraft, effectiveCtx, {
      startOffset,
      allowedMainProteins: onlySet,
      respectStaples,
    });

    // Strict verification of --only-proteins, explicit --require-proteins, and Hard Constraint #1 (meat/seafood primary)
    let whitelistOk = true;
    let meatPrimaryOk = true;
    const mainProteins = new Set<string>();
    for (const d of filled.draft.days) {
      for (const slot of ["lunch", "dinner"] as const) {
        let slotHasAnimal = false;
        for (const ref of d[slot].proteins) {
          const fid = isBatchRef(ref) ? (filled.draft.batches.find((b) => b.id === ref.batch)?.food ?? "") : ref.food;
          if (fid) {
            mainProteins.add(fid);
            if (isAnimalMeatOrSeafood(fid)) slotHasAnimal = true;
          }
          if (onlySet && fid && !onlySet.has(fid)) whitelistOk = false;
        }
        if (!userRequestedNonMeat && !slotHasAnimal) meatPrimaryOk = false;
      }
    }
    for (const req of hardRequireSet) {
      if (!mainProteins.has(req)) whitelistOk = false;
    }

    const hard = hardComponentProblems(filled.problems);
    if (whitelistOk && meatPrimaryOk && hard.length === 0 && filled.plan) {
      const score = scoreComponentPlan(filled, preferSet, recent);
      const meetsFloor = filled.plan.days.every((d) => d.totals.protein >= includedProteinFloor(d, filled.draft));
      if (meetsFloor) evaluatedPassingFloor.push({ draft: filled.draft, result: filled, score });
      else evaluatedBelowFloor.push({ draft: filled.draft, result: filled, score });
    } else if (!bestFailed || hard.length < hardComponentProblems(bestFailed.result.problems).length) {
      bestFailed = { draft: filled.draft, result: filled };
    }
  }

  const evaluated = evaluatedPassingFloor.length > 0 ? evaluatedPassingFloor : evaluatedBelowFloor;
  evaluated.sort((a, b) => b.score.total - a.score.total);
  const topK = Math.min(5, Math.max(1, Math.round(opts.top ?? 1)));
  const candidates = evaluated.slice(0, topK);

  if (candidates.length === 0) {
    const fallbackResult = bestFailed?.result ?? emptyFailureResult(emptyDraft, ["No valid candidate plan passed all nutrition rules."]);
    const fallbackDraft = bestFailed?.draft ?? emptyDraft;
    const errMessages = hardComponentProblems(fallbackResult.problems).map((p) => p.message);
    return {
      ok: false,
      result: fallbackResult,
      draft: fallbackDraft,
      candidates: [],
      conflicts: errMessages.map((m) => ({ code: "rule_violation", message: m })),
      suggestions: [
        "Try relaxing --only-proteins or --raw bounds, or use `component propose` for manual layout.",
      ],
      notes,
    };
  }

  const best = candidates[0]!;
  return {
    ok: true,
    result: best.result,
    draft: best.draft,
    candidates,
    notes,
  };
}

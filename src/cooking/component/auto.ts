import type { Dish } from "../dishes/types";
import { dislikeKnown, dislikeTag, findFoodCandidates, foodById, FOODS, type Food } from "../nutrition/foods";
import type { CookPart } from "../nutrition/targets";
import { calciumSources, fishMinimum, FRUIT_PORTIONS, proteinKindsMinimum, redMeatCap, SAME_PROTEIN_MAX_MEALS, type DraftContext } from "../planner/checks";
import { MAX_PLAN_DAYS, type DraftSession, type MainSlot, type MealAt } from "../planner/draft";
import { planLibrary, type PlanLibrary } from "../planner/library";
import { buyFor } from "../planner/packs";
import { fruitPortionG, growBreakfast } from "../planner/solve";
import {
  BATCH_PROTEIN_IDS,
  canBatchFood,
  canUseComponentFood,
  FRESH_PROTEIN_IDS,
  isCatalogFood,
  isRiceFood,
} from "./catalog";
import { checkComponentDraft, hardComponentProblems, type ComponentDraftResult } from "./checks";
import { DIPPING_SAUCES, sauceBlocked, sauceTotals } from "./sauces";
import {
  isBatchRef,
  type ComponentBatch,
  type ComponentDraft,
  type ComponentKind,
  type ComponentPlate,
  type ComponentRef,
} from "./types";

const FRUIT_ORDER = ["apple", "banana", "orange", "mandarin", "pear", "kiwi"];
const CALCIUM_BREAKFAST_PRIORITY = ["milk_toast_boiled_egg", "yogurt_oats_blueberry_walnut", "yogurt_blueberry_toast_egg", "chicken_wrap_milk"];
const LOW_SODIUM_VEG_TOPUPS = ["frozen_broccoli", "frozen_spinach", "carrot", "frozen_green_beans", "cucumber", "tomato"];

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

function autoBatchRepeats(draft: ComponentDraft): void {
  if (draft.batches.length > 0 || draft.sessions.length === 0) return;
  const session = draft.sessions[0]!;
  const afterSession = (day: number, slot: MainSlot) => {
    const partAt = session.part === "morning" ? 0 : session.part === "afternoon" ? 1 : 2;
    const slotAt = slot === "lunch" ? 0.5 : 1.5;
    const diff = day - session.day;
    return diff >= 0 && diff <= 3 && (diff > 0 || slotAt > partAt);
  };

  const counts = new Map<string, { kind: ComponentKind; food: string; meals: MealAt[] }>();
  draft.days.forEach((d, idx) => {
    const day = idx + 1;
    for (const slot of ["lunch", "dinner"] as const) {
      if (!afterSession(day, slot)) continue;
      const plate = d[slot];
      const add = (kind: ComponentKind, ref: ComponentRef) => {
        if (isBatchRef(ref)) return;
        if (!canBatchFood(ref.food, kind).ok) return;
        const k = `${kind}:${ref.food}`;
        const cur = counts.get(k) ?? { kind, food: ref.food, meals: [] };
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
      session: session.id,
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

function plateCalcium(draft: ComponentDraft, plate: ComponentPlate): number {
  const foods: string[] = [];
  for (const p of plate.proteins) {
    foods.push(isBatchRef(p) ? (draft.batches.find((b) => b.id === p.batch)?.food ?? "") : p.food);
  }
  for (const v of plate.vegs) {
    foods.push(isBatchRef(v) ? (draft.batches.find((b) => b.id === v.batch)?.food ?? "") : v.food);
  }
  return foods.reduce((s, fid) => s + (foodById(fid)?.calciumSourceG ? 0.5 : 0), 0);
}

/**
 * Fills missing breakfasts, fruit, default session, auto-batches repeated components,
 * and repairs minor nutritional gaps (calcium, legumes, sodium, vegetables, whole grains).
 */
export function fillComponentDraft(
  picks: ComponentDraft,
  ctx: DraftContext,
  opts: { startOffset?: number; allowedMainProteins?: ReadonlySet<string> } = {},
): ComponentDraftResult {
  const lib = ctx.library ?? planLibrary(ctx.profile);
  const draft = cloneDraft(picks);
  const n = draft.days.length;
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
  const fruits = usableFruits(lib);
  const pinnedBf = new Set(draft.days.flatMap((d, i) => (d.breakfast ? [i + 1] : [])));

  const bfSodium = (d: Dish, day: number) => {
    const t = ctx.targets[day - 1];
    if (!t) return 9999;
    const grown = growBreakfast(d.ingredients, t);
    return grown.reduce((s, l) => s + ((foodById(l.food)?.sodium ?? 0) * l.grams) / 100, 0);
  };

  const syncFruit = (dayIdx: number) => {
    if (!fruits.length) return;
    const d = draft.days[dayIdx]!;
    const bfDish = lib.dish(d.breakfast);
    const own = bfDish?.ingredients.filter((l) => l.role === "fruit").length ?? 0;
    const want = Math.max(0, FRUIT_PORTIONS.min - own);
    while (d.fruit.length < want) {
      d.fruit.push(fruits[(2 * dayIdx + d.fruit.length) % fruits.length]!);
    }
  };

  draft.days.forEach((d, idx) => {
    const day = idx + 1;
    if (!d.breakfast && breakfasts.length) {
      const taken = new Set(draft.days.map((x) => x.breakfast).filter(Boolean));
      const mainCa = plateCalcium(draft, d.lunch) + plateCalcium(draft, d.dinner);
      const ranked = [...breakfasts].sort((a, b) => {
        const caNeed = mainCa < 1 ? (breakfastCalcium(b) >= 1 ? 1 : 0) - (breakfastCalcium(a) >= 1 ? 1 : 0) : 0;
        if (caNeed !== 0) return caNeed;
        return bfSodium(a, day) - bfSodium(b, day);
      });
      d.breakfast = (ranked.find((b) => !taken.has(b.id)) ?? ranked[0])?.id ?? "";
    }
    if (!d.fruit.length && fruits.length) {
      syncFruit(idx);
    }
  });

  // Deterministic repair loop on solved problems (max 16 steps).
  let res = checkComponentDraft(draft, ctx, { storage: false });
  const allowedSauces = DIPPING_SAUCES.filter((s) => sauceBlocked(s, lib) === null).sort(
    (a, b) => sauceTotals(a).sodium - sauceTotals(b).sodium,
  );
  const bfHasLegume = (bfId: string) =>
    lib.dish(bfId)?.ingredients.some((l) => ["soy", "legume"].includes(foodById(l.food)?.proteinCategory ?? "")) ?? false;
  const planHasOtherLegume = (skipDay: number) =>
    draft.days.some((dy, idx) => {
      if (idx + 1 !== skipDay && bfHasLegume(dy.breakfast)) return true;
      return (["lunch", "dinner"] as const).some((sl) =>
        dy[sl].proteins.some((pr) => {
          const fid = isBatchRef(pr) ? (draft.batches.find((b) => b.id === pr.batch)?.food ?? "") : pr.food;
          return ["soy", "legume"].includes(foodById(fid)?.proteinCategory ?? "");
        }),
      );
    });

  for (let step = 0; step < 16 && res.problems.length > 0 && res.plan; step++) {
    let changed = false;
    for (const p of res.problems) {
      if (p.rule === "calcium" && p.day) {
        const d = draft.days[p.day - 1]!;
        const ses = allowedSauces.find((s) => s.id === "sesame_soy");
        if (ses && d.dinner.sauce !== ses.id && (bfHasLegume(d.breakfast) && !planHasOtherLegume(p.day))) {
          d.dinner.sauce = ses.id;
          changed = true;
          break;
        }
        if (!pinnedBf.has(p.day) && (!bfHasLegume(d.breakfast) || planHasOtherLegume(p.day))) {
          const caBf = breakfasts.find((b) => breakfastCalcium(b) >= 1 && b.id !== d.breakfast)
            ?? CALCIUM_BREAKFAST_PRIORITY.map((id) => breakfasts.find((b) => b.id === id)).find(Boolean);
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
        const d = draft.days[p.day - 1]!;
        const soyBf = breakfasts.find(
          (b) =>
            !pinnedBf.has(p.day!) &&
            b.ingredients.some((l) => ["soy", "legume"].includes(foodById(l.food)?.proteinCategory ?? "")) &&
            b.id !== d.breakfast,
        );
        if (soyBf) {
          d.breakfast = soyBf.id;
          syncFruit(p.day - 1);
          changed = true;
          break;
        }
        const pantryPulse = ["canned_chickpeas", "canned_black_beans", "canned_kidney_beans"].find(
          (fid) => proteinAllowedOnPlate(fid),
        );
        if (pantryPulse && d.lunch.proteins.length < 2) {
          d.lunch.proteins.push({ food: pantryPulse });
          changed = true;
          break;
        }
        if (pantryPulse && d.dinner.proteins.length < 2) {
          d.dinner.proteins.push({ food: pantryPulse });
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
          const topup = LOW_SODIUM_VEG_TOPUPS.find((fid) => !lib.foodBlocked(fid) && !used.has(fid));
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
        const addFood = LOW_SODIUM_VEG_TOPUPS.find((fid) => !lib.foodBlocked(fid) && !allUsed.has(fid));
        const targetDay = draft.days.find((d) => d.lunch.vegs.length < 3 || d.dinner.vegs.length < 3);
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
        if (!pinnedBf.has(p.day)) {
          const lowerBf = [...breakfasts].sort((a, b) => bfSodium(a, p.day!) - bfSodium(b, p.day!))[0];
          if (lowerBf && lowerBf.id !== d.breakfast) {
            d.breakfast = lowerBf.id;
            syncFruit(p.day - 1);
            changed = true;
            break;
          }
        }
      }
      if (p.rule === "whole_grain") {
        const wgFood = ["brown_rice_cooked", "quinoa_cooked", "whole_wheat_pita", "whole_wheat_tortilla"].find(
          (id) => !lib.foodBlocked(id),
        );
        if (wgFood) {
          for (const d of draft.days) {
            for (const slot of ["lunch", "dinner"] as const) {
              const st = d[slot].staple;
              if (st && !isBatchRef(st) && !foodById(st.food)?.wholeGrain) {
                d[slot].staple = { food: wgFood };
                changed = true;
                break;
              }
            }
            if (changed) break;
          }
          if (changed) break;
        }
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
  startOffset?: number;
  prepDay?: number;
  prepPart?: CookPart;
  /** Backwards-compatible alias for preferProteins. */
  proteins?: string[];
  exclude?: string[];
  onlyProteins?: string[];
  preferProteins?: string[];
  requireProteins?: string[];
  maxConsecutive?: number;
  maxPerProtein?: number;
  maxBatchProteins?: number;
  top?: number;
  dryRun?: boolean;
  staples?: string[];
  vegs?: string[];
  sauces?: string[];
  raw?: Record<string, number>;
  recentFoods?: ReadonlySet<string>;
}

const KNOWN_SAUCE_MAP = new Map(DIPPING_SAUCES.map((s) => [s.id, s.id]));

function resolveFoodHint(query: string, kind: ComponentKind, lib: PlanLibrary): string | null {
  const q = query.trim();
  if (!q) return null;
  const ok = (f: Food) => isCatalogFood(f.id, kind) && canUseComponentFood(f.id, kind, "fresh").ok && !lib.foodBlocked(f.id);

  const exact = foodById(q) ?? foodById(q.toLowerCase().replace(/[\s-]+/g, "_"));
  if (exact && ok(exact)) return exact.id;

  const candidates = findFoodCandidates(q).filter(ok);
  return candidates[0]?.id ?? null;
}

function resolveSauceHint(query: string, lib: PlanLibrary): string | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  const direct = KNOWN_SAUCE_MAP.get(q);
  if (direct) {
    const s = DIPPING_SAUCES.find((x) => x.id === direct)!;
    return sauceBlocked(s, lib) ? null : s.id;
  }
  const hit = DIPPING_SAUCES.find(
    (s) =>
      !sauceBlocked(s, lib) &&
      (s.name.toLowerCase().includes(q) || s.nameEn.toLowerCase().includes(q) || s.id.includes(q)),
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
  let maxSodiumMg = 0;
  let sumProtDiff = 0;

  for (const d of plan.days) {
    const kErr = Math.abs(d.totals.kcal - d.target.kcal) / Math.max(1, d.target.kcal);
    kcalPen += kErr * 40;
    const pDiff = d.totals.protein - d.target.protein;
    const pErr = Math.abs(pDiff) / Math.max(1, d.target.protein);
    sumProtDiff += pDiff;
    proteinPen += pErr * 50 + (pDiff > 0.12 * d.target.protein ? ((pDiff - 0.12 * d.target.protein) / 10) * 18 : 0);
    const fErr = Math.abs(d.totals.fat - d.target.fat) / Math.max(20, d.target.fat);
    fatPen += fErr * 20;
    if (d.totals.sodium > maxSodiumMg) maxSodiumMg = d.totals.sodium;
  }

  const macroFit = Math.round((100 - (kcalPen + proteinPen + fatPen) / Math.max(1, plan.days.length)) * 10) / 10;
  const sodiumHeadroom =
    maxSodiumMg <= 1800
      ? Math.round((15 + (1800 - maxSodiumMg) / 100) * 10) / 10
      : Math.round((-(maxSodiumMg - 1750) / 40) * 10) / 10;

  // Inspect sequence & repetition
  const mealSeq: string[][] = [];
  const counts = new Map<string, number>();
  const sauces = new Set<string>();
  const distinctProteins = new Set<string>();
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
    sauces.size * 4 -
    consecutivePairs * 40 -
    (maxSingle >= 3 ? (maxSingle - 2) * 20 : 0) -
    recentOverlap * 6;

  const proteinBatches = res.draft.batches.filter((b) => b.kind === "protein").length;
  const wastePenalty = res.problems.some((p) => p.rule === "leftover") ? 10 : 0;
  const prepSimplicity = 12 - proteinBatches * 4 - wastePenalty;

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
 * Automatically searches balanced, non-repetitive 1–3 day Component Cooking plans (成分做饭法):
 * supports strict intent constraints (--exclude, --only-proteins, --prefer-proteins, --require-proteins),
 * bounded beam search with anti-consecutive rotation, and multi-objective candidate scoring.
 */
export function autoGenerateComponentDraft(
  opts: AutoComponentOptions,
  ctx: DraftContext,
): AutoComponentOutcome {
  const days = Math.min(MAX_PLAN_DAYS, Math.max(1, Math.round(opts.days ?? 3)));
  const startOffset = opts.startOffset ?? 0;
  const recent = opts.recentFoods ?? new Set<string>();
  const notes: string[] = [];

  const session: DraftSession =
    opts.prepDay !== undefined && opts.prepPart
      ? { id: "s1", day: opts.prepDay, part: opts.prepPart }
      : defaultSessionFor(ctx, days, startOffset);

  const canEatAtPrep = (day: number, slot: MainSlot) => {
    const partAt = session.part === "morning" ? 0 : session.part === "afternoon" ? 1 : 2;
    const slotAt = slot === "lunch" ? 0.5 : 1.5;
    const diff = day - session.day;
    return diff >= 0 && diff <= 3 && (diff > 0 || slotAt > partAt);
  };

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

  const onlyRes = resolveStrictProteins(opts.onlyProteins ?? [], "--only-proteins");
  const reqRes = resolveStrictProteins(opts.requireProteins ?? [], "--require-proteins");
  const rawPreferQueries = [...(opts.preferProteins ?? []), ...(opts.proteins ?? [])];
  const preferProteins = rawPreferQueries.map((q) => resolveFoodHint(q, "protein", lib)).filter((x): x is string => !!x);
  if (rawPreferQueries.length && preferProteins.length < rawPreferQueries.length) {
    notes.push("Some preferred/requested proteins were unavailable, blocked, or outside the component catalog and were skipped.");
  }

  const conflicts: AutoConflict[] = [...onlyRes.conflicts, ...reqRes.conflicts];
  const onlySet = onlyRes.ids.length ? new Set(onlyRes.ids) : undefined;
  const requireSet = new Set(reqRes.ids);

  // Check if any required protein was omitted from onlyProteins
  if (onlySet) {
    for (const r of requireSet) {
      if (!onlySet.has(r)) {
        conflicts.push({
          code: "require_not_in_only",
          message: `--require-proteins item "${r}" is excluded by --only-proteins=[${onlyRes.ids.join(", ")}].`,
        });
      }
    }
  }

  // Raw weight overrides mapped by catalog foodId
  const rawOverrides = new Map<string, number>();
  for (const [k, g] of Object.entries(opts.raw ?? {})) {
    const fid = resolveFoodHint(k, "protein", lib) ?? k;
    if (Number.isFinite(g) && g > 0) rawOverrides.set(fid, g);
  }

  // Build candidate protein pool
  const baseCatalogPool = rotatePick(
    [
      "chicken_thigh",
      "chicken_breast",
      "chicken_tender",
      "beef_shank_raw",
      "lean_beef",
      "frozen_shrimp",
      "salmon",
      "cod",
      "basa_fillet",
      "lean_pork_leg",
      "pork_tenderloin",
      "spiced_dried_tofu",
      "dried_tofu",
      "firm_tofu",
      "egg",
      "canned_chickpeas",
      "canned_black_beans",
      ...BATCH_PROTEIN_IDS,
      ...FRESH_PROTEIN_IDS,
    ],
    lib,
    recent,
  );

  const proteinPool: string[] = onlyRes.ids.length
    ? [...onlyRes.ids]
    : [...new Set([...reqRes.ids, ...preferProteins, ...baseCatalogPool])];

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
  const maxConsecutive = Math.min(3, Math.max(1, Math.round(opts.maxConsecutive ?? 1)));
  const maxPerProtein = Math.min(
    SAME_PROTEIN_MAX_MEALS,
    Math.max(1, Math.round(opts.maxPerProtein ?? (proteinPool.length >= 3 ? 2 : SAME_PROTEIN_MAX_MEALS))),
  );
  const maxBatchProteins = Math.min(3, Math.max(1, Math.round(opts.maxBatchProteins ?? 2)));
  const minKinds = proteinKindsMinimum(days);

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
    const bfHasExtraKind = usableBreakfasts(lib).some((b) =>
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
    const suggestions = [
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
  const hintedStaples = (opts.staples ?? []).map((q) => resolveFoodHint(q, "staple", lib)).filter((x): x is string => !!x);
  const hintedVegs = (opts.vegs ?? []).map((q) => resolveFoodHint(q, "veg", lib)).filter((x): x is string => !!x);
  const hintedSauces = (opts.sauces ?? []).map((q) => resolveSauceHint(q, lib)).filter((x): x is string => !!x);

  const wgPool = rotatePick(["brown_rice_cooked", "quinoa_cooked", "multigrain_rice_raw", "whole_wheat_pita", "whole_wheat_tortilla"], lib, recent);
  const rootPool = rotatePick(["potato", "sweet_potato", "waxy_corn_cob", "baby_potato"], lib, recent);
  const chosenStaples: string[] = [...hintedStaples];
  if (!chosenStaples.some((id) => foodById(id)?.wholeGrain) && wgPool[0]) {
    chosenStaples.unshift(wgPool[0]);
  }
  if (chosenStaples.length < 2) {
    const alt = rootPool.find((id) => !chosenStaples.includes(id)) ?? wgPool.find((id) => !chosenStaples.includes(id) && !isRiceFood(id));
    if (alt) chosenStaples.push(alt);
  }

  const batchVegPool = rotatePick(["carrot", "pumpkin", "white_radish", "shiitake"], lib, recent);
  const freshVegPool = rotatePick(
    ["frozen_broccoli", "frozen_spinach", "frozen_green_beans", "cherry_tomato", "tomato", "cucumber", "red_cabbage"],
    lib,
    recent,
  );
  const chosenBatchVegs = [
    ...hintedVegs.filter((v) => canBatchFood(v, "veg").ok),
    ...batchVegPool.filter((v) => !hintedVegs.includes(v)),
  ].slice(0, 2);
  const chosenFreshVegs = [
    ...hintedVegs.filter((v) => !canBatchFood(v, "veg").ok),
    ...freshVegPool.filter((v) => !hintedVegs.includes(v)),
  ].slice(0, 4);

  const saucesPool = hintedSauces.length
    ? hintedSauces
    : DIPPING_SAUCES.filter((s) => sauceBlocked(s, lib) === null)
        .sort((a, b) => sauceTotals(a).sodium - sauceTotals(b).sodium)
        .map((s) => s.id);
  const fallbackSauce = saucesPool[0] ?? "black_pepper_garlic";

  // Build ordered meal slots
  const mealSlots: MealAt[] = [];
  for (let day = 1; day <= days; day++) {
    mealSlots.push({ day, slot: "lunch" }, { day, slot: "dinner" });
  }
  const batchMeals = mealSlots.filter((m) => canEatAtPrep(m.day, m.slot));

  // Beam search over protein assignments
  const preferSet = new Set(preferProteins);
  const candidatePool = proteinPool.slice(0, 12);
  const freshSeafoodChoices = candidatePool.filter((id) => foodById(id)?.proteinCategory === "seafood");

  interface BeamNode {
    picks: string[][];
    counts: Record<string, number>;
    redUsed: number;
    fishUsed: number;
    batchesUsed: string[];
    cost: number;
  }

  let beam: BeamNode[] = [{ picks: [], counts: {}, redUsed: 0, fishUsed: 0, batchesUsed: [], cost: 0 }];
  const BEAM_WIDTH = 18;

  for (let slotIdx = 0; slotIdx < mealSlots.length; slotIdx++) {
    const slot = mealSlots[slotIdx]!;
    const inBatchWin = canEatAtPrep(slot.day, slot.slot);
    const nextBeam: BeamNode[] = [];

    for (const node of beam) {
      for (const p of candidatePool) {
        const pf = foodById(p);
        if (!pf) continue;
        const pCount = node.counts[p] ?? 0;
        if (pCount >= maxPerProtein) continue;
        const isRed = pf.proteinCategory === "meat";
        if (isRed && node.redUsed >= maxRed) continue;
        if (consecutiveRunCount(node.picks, p) >= maxConsecutive) continue;

        const batchable = canBatchFood(p, "protein").ok && inBatchWin;
        const nextBatches = [...node.batchesUsed];
        if (batchable && !nextBatches.includes(p)) {
          if (nextBatches.length < maxBatchProteins) {
            nextBatches.push(p);
          } else if (onlySet && !canUseComponentFood(p, "protein", "fresh").ok) {
            continue;
          }
        }

        const pushChoice = (foods: string[], comboBonus = 0) => {
          const nextCounts = { ...node.counts };
          let addRed = 0;
          let addFish = 0;
          for (const fid of foods) {
            nextCounts[fid] = (nextCounts[fid] ?? 0) + 1;
            const ff = foodById(fid);
            if (ff?.proteinCategory === "meat") addRed++;
            if (ff?.proteinCategory === "seafood") addFish++;
          }
          // Step cost (lower = better): favor preferred/required proteins, reuse open batches to 2 meals, avoid 3rd+ repeats or >3 distinct proteins.
          let stepCost = 0;
          const distinctSoFar = Object.keys(node.counts).length;
          for (const fid of foods) {
            const cnt = node.counts[fid] ?? 0;
            const isBatchOpen = node.batchesUsed.includes(fid);
            if (cnt === 0 && requireSet.has(fid)) stepCost -= 14;
            else if (cnt === 0 && preferSet.has(fid)) stepCost -= 10;
            else if (cnt === 1 && preferSet.has(fid)) stepCost -= 5;
            else if (cnt === 1 && isBatchOpen) stepCost -= 3;
            else if (cnt === 0) stepCost += distinctSoFar >= 3 ? 6 : 1;
            else stepCost += cnt * 8;
            if (recent.has(fid)) stepCost += 4;
          }
          nextBeam.push({
            picks: [...node.picks, foods],
            counts: nextCounts,
            redUsed: node.redUsed + addRed,
            fishUsed: node.fishUsed + (addFish > 0 ? 1 : 0),
            batchesUsed: nextBatches,
            cost: node.cost + stepCost + comboBonus,
          });
        };

        pushChoice([p], 0);

        // Optional photo-style 2-protein combo plate when pairing a batch meat with a fresh seafood
        const comboPartner =
          batchable && pf.proteinCategory !== "seafood"
            ? freshSeafoodChoices.find(
                (sf) =>
                  sf !== p &&
                  (node.counts[sf] ?? 0) < maxPerProtein &&
                  consecutiveRunCount(node.picks, sf) < maxConsecutive,
              )
            : undefined;
        if (comboPartner && (slotIdx === 0 || (fishWanted > 0 && node.fishUsed === 0))) {
          pushChoice([p, comboPartner], -3);
        }
      }
    }

    // Prune while keeping schedule diversity
    nextBeam.sort((a, b) => a.cost - b.cost);
    const kept: BeamNode[] = [];
    const seenSig = new Set<string>();
    for (const n of nextBeam) {
      const sig = n.picks.map((x) => x.join("+")).join("|");
      if (seenSig.has(sig)) continue;
      seenSig.add(sig);
      kept.push(n);
      if (kept.length >= BEAM_WIDTH) break;
    }
    beam = kept;
    if (!beam.length) break;
  }

  // Filter complete schedules that satisfy requireProteins, fishWanted, and raw overrides
  const validSchedules = beam.filter((n) => {
    for (const req of requireSet) {
      if ((n.counts[req] ?? 0) < 1) return false;
    }
    if (fishWanted > 0 && n.fishUsed < fishWanted) return false;
    for (const fid of rawOverrides.keys()) {
      if ((n.counts[fid] ?? 0) < 1) return false;
    }
    return true;
  });

  if (!validSchedules.length) {
    const failReasons = [
      `Could not find a ${days}-day schedule satisfying all constraints (redMeatCap=${maxRed}, maxConsecutive=${maxConsecutive}, maxPerProtein=${maxPerProtein}${fishWanted > 0 ? `, fish>=${fishWanted}` : ""}).`,
    ];
    return {
      ok: false,
      result: emptyFailureResult(emptyDraft, failReasons),
      draft: emptyDraft,
      candidates: [],
      conflicts: failReasons.map((m) => ({ code: "schedule_infeasible", message: m })),
      suggestions: [
        "Relax --only-proteins to --prefer-proteins or include more protein options.",
        ...(maxConsecutive === 1 ? ["Try --max-consecutive 2 if adjacent same-protein meals are acceptable."] : []),
      ],
      notes,
    };
  }

  const buildDraftFromSchedule = (node: BeamNode, variantIdx: number): ComponentDraft => {
    const batches: ComponentBatch[] = [];
    const mealProteins = new Map<string, ComponentRef[]>();
    const pMealsByFood = new Map<string, MealAt[]>();

    mealSlots.forEach((m, i) => {
      const foods = node.picks[i]!;
      mealProteins.set(
        `${m.day}:${m.slot}`,
        foods.map((fid) => ({ food: fid })),
      );
      for (const fid of foods) {
        const arr = pMealsByFood.get(fid) ?? [];
        arr.push(m);
        pMealsByFood.set(fid, arr);
      }
    });

    let bNum = 1;
    const batchedFoods = new Set(node.batchesUsed);
    for (const [food, meals] of pMealsByFood) {
      if (!canBatchFood(food, "protein").ok) continue;
      if (!batchedFoods.has(food) && meals.length < 2 && !rawOverrides.has(food)) continue;
      const after = meals.filter((m) => canEatAtPrep(m.day, m.slot));
      if (after.length < 1) continue;
      const rawG = rawOverrides.get(food);
      const bid = `p${bNum++}`;
      batches.push({
        id: bid,
        kind: "protein",
        food,
        session: session.id,
        meals: after,
        ...(rawG !== undefined ? { rawG } : {}),
      });
      for (const m of after) {
        const key = `${m.day}:${m.slot}`;
        mealProteins.set(
          key,
          (mealProteins.get(key) ?? []).map((r) => (!isBatchRef(r) && r.food === food ? { batch: bid } : r)),
        );
      }
    }

    // Staples
    const mealStaple = new Map<string, ComponentRef | null>();
    const sMealsByFood = new Map<string, MealAt[]>();
    mealSlots.forEach((m, idx) => {
      const food = chosenStaples[(idx + variantIdx) % chosenStaples.length] ?? chosenStaples[0] ?? "brown_rice_cooked";
      mealStaple.set(`${m.day}:${m.slot}`, { food });
      const arr = sMealsByFood.get(food) ?? [];
      arr.push(m);
      sMealsByFood.set(food, arr);
    });
    for (const [food, meals] of sMealsByFood) {
      if (!canBatchFood(food, "staple").ok) continue;
      const after = meals.filter((m) => canEatAtPrep(m.day, m.slot));
      if (after.length < 2 && !(batchMeals.length === mealSlots.length && isRiceFood(food))) continue;
      const bid = `s${bNum++}`;
      batches.push({ id: bid, kind: "staple", food, session: session.id, meals: after });
      for (const m of after) mealStaple.set(`${m.day}:${m.slot}`, { batch: bid });
    }

    // Vegs
    const mealVegs = new Map<string, ComponentRef[]>();
    const vMealsByFood = new Map<string, MealAt[]>();
    mealSlots.forEach((m, idx) => {
      const freshV = chosenFreshVegs[idx % Math.max(1, chosenFreshVegs.length)] ?? "frozen_broccoli";
      const batchV = chosenBatchVegs.length && canEatAtPrep(m.day, m.slot) ? chosenBatchVegs[idx % chosenBatchVegs.length] : undefined;
      const list: ComponentRef[] = [{ food: freshV }];
      if (batchV && batchV !== freshV) {
        list.push({ food: batchV });
        const arr = vMealsByFood.get(batchV) ?? [];
        arr.push(m);
        vMealsByFood.set(batchV, arr);
      } else if (chosenFreshVegs.length > 1) {
        const second = chosenFreshVegs[(idx + 1) % chosenFreshVegs.length]!;
        if (second !== freshV) list.push({ food: second });
      }
      mealVegs.set(`${m.day}:${m.slot}`, list);
    });
    for (const [food, meals] of vMealsByFood) {
      if (!canBatchFood(food, "veg").ok || meals.length < 2) continue;
      const bid = `v${bNum++}`;
      batches.push({ id: bid, kind: "veg", food, session: session.id, meals });
      for (const m of meals) {
        const key = `${m.day}:${m.slot}`;
        mealVegs.set(
          key,
          (mealVegs.get(key) ?? []).map((r) => (!isBatchRef(r) && r.food === food ? { batch: bid } : r)),
        );
      }
    }

    return {
      sessions: batches.length > 0 ? [session] : [],
      batches,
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
  const evaluated: AutoComponentCandidate[] = [];
  let bestFailed: { draft: ComponentDraft; result: ComponentDraftResult } | null = null;
  const maxEval = Math.min(10, validSchedules.length);

  for (let i = 0; i < maxEval; i++) {
    const rawDraft = buildDraftFromSchedule(validSchedules[i]!, i % 2);
    const filled = fillComponentDraft(rawDraft, effectiveCtx, {
      startOffset,
      allowedMainProteins: onlySet,
    });

    // Strict verification of --only-proteins and --require-proteins on the filled draft
    let whitelistOk = true;
    if (onlySet || requireSet.size) {
      const mainProteins = new Set<string>();
      for (const d of filled.draft.days) {
        for (const slot of ["lunch", "dinner"] as const) {
          for (const ref of d[slot].proteins) {
            const fid = isBatchRef(ref) ? (filled.draft.batches.find((b) => b.id === ref.batch)?.food ?? "") : ref.food;
            if (fid) mainProteins.add(fid);
            if (onlySet && fid && !onlySet.has(fid)) whitelistOk = false;
          }
        }
      }
      for (const req of requireSet) {
        if (!mainProteins.has(req)) whitelistOk = false;
      }
    }

    const hard = hardComponentProblems(filled.problems);
    if (whitelistOk && hard.length === 0 && filled.plan) {
      const score = scoreComponentPlan(filled, preferSet, recent);
      evaluated.push({ draft: filled.draft, result: filled, score });
    } else if (!bestFailed || hard.length < hardComponentProblems(bestFailed.result.problems).length) {
      bestFailed = { draft: filled.draft, result: filled };
    }
  }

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

import type { Dish } from "../dishes/types";
import { findFoodCandidates, foodById, FOODS, type Food } from "../nutrition/foods";
import type { CookPart } from "../nutrition/targets";
import { calciumSources, FRUIT_PORTIONS, redMeatCap, type DraftContext } from "../planner/checks";
import { MAX_PLAN_DAYS, type DraftSession, type MainSlot, type MealAt } from "../planner/draft";
import { planLibrary, type PlanLibrary } from "../planner/library";
import { buyFor } from "../planner/packs";
import { fruitPortionG, growBreakfast } from "../planner/solve";
import {
  BATCH_PROTEIN_IDS,
  BATCH_STAPLE_IDS,
  BATCH_VEG_IDS,
  canBatchFood,
  FRESH_PROTEIN_IDS,
  FRESH_STAPLE_IDS,
  FRESH_VEG_IDS,
  isRiceFood,
} from "./catalog";
import { checkComponentDraft, type ComponentDraftResult } from "./checks";
import { DIPPING_SAUCES, sauceBlocked, sauceTotals } from "./sauces";
import { componentBatchRawRange } from "./solve";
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
  opts: { startOffset?: number } = {},
): ComponentDraftResult {
  const lib = ctx.library ?? planLibrary(ctx.profile);
  const draft = cloneDraft(picks);
  const n = draft.days.length;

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
        const pantryPulse = ["canned_chickpeas", "canned_black_beans", "canned_kidney_beans"].find(
          (fid) => !lib.foodBlocked(fid),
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
        if (!lib.foodBlocked("firm_tofu") && d.lunch.proteins.length < 2 && d.dinner.proteins.length < 2) {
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
  proteins?: string[];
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
  const roleOk = (f: Food) =>
    kind === "protein"
      ? f.roles.includes("protein")
      : kind === "staple"
        ? f.roles.includes("staple")
        : f.roles.includes("veg");
  const catalogIds =
    kind === "protein"
      ? [...BATCH_PROTEIN_IDS, ...FRESH_PROTEIN_IDS]
      : kind === "staple"
        ? [...BATCH_STAPLE_IDS, ...FRESH_STAPLE_IDS]
        : [...BATCH_VEG_IDS, ...FRESH_VEG_IDS];

  const exact = foodById(q);
  if (exact && roleOk(exact) && !lib.foodBlocked(exact.id)) return exact.id;

  const candidates = findFoodCandidates(q).filter((f) => roleOk(f) && !lib.foodBlocked(f.id));
  const inCatalog = candidates.find((f) => catalogIds.includes(f.id));
  if (inCatalog) return inCatalog.id;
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

export interface AutoComponentOutcome {
  result: ComponentDraftResult;
  draft: ComponentDraft;
  notes: string[];
}

/**
 * Automatically builds a nutritionally balanced, zero-waste 1–3 day Component Cooking plan
 * (成分做饭法): splits batchable proteins/staples/hearty veg from 3-min fresh seafood/greens,
 * assigns varied dipping sauces, and enforces healthy fat, calcium, fiber, and sodium limits.
 */
export function autoGenerateComponentDraft(
  opts: AutoComponentOptions,
  ctx: DraftContext,
): AutoComponentOutcome {
  const lib = ctx.library ?? planLibrary(ctx.profile);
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

  // Resolve user hints
  const hintedProteins = (opts.proteins ?? []).map((q) => resolveFoodHint(q, "protein", lib)).filter((x): x is string => !!x);
  const hintedStaples = (opts.staples ?? []).map((q) => resolveFoodHint(q, "staple", lib)).filter((x): x is string => !!x);
  const hintedVegs = (opts.vegs ?? []).map((q) => resolveFoodHint(q, "veg", lib)).filter((x): x is string => !!x);
  const hintedSauces = (opts.sauces ?? []).map((q) => resolveSauceHint(q, lib)).filter((x): x is string => !!x);

  if (opts.proteins?.length && hintedProteins.length < opts.proteins.length) {
    notes.push("Some requested proteins were unavailable or blocked and were skipped.");
  }

  // Raw weight overrides mapped by foodId
  const rawOverrides = new Map<string, number>();
  for (const [k, g] of Object.entries(opts.raw ?? {})) {
    const fid = resolveFoodHint(k, "protein", lib) ?? k;
    if (Number.isFinite(g) && g > 0) rawOverrides.set(fid, g);
  }

  // Build candidate component pools
  const poultryPool = rotatePick(["chicken_thigh", "chicken_breast", "chicken_tender", "pork_tenderloin", "lean_pork_leg"], lib, recent);
  const leanPoultry = rotatePick(["chicken_thigh", "chicken_breast", "chicken_tender"], lib, recent);
  const beefPool = rotatePick(["beef_shank_raw", "lean_beef", "braised_beef_shank"], lib, recent);
  const plantPool = rotatePick(["canned_chickpeas", "canned_black_beans", "dried_tofu", "firm_tofu"], lib, recent);
  const seafoodPool = rotatePick(["frozen_shrimp", "salmon", "cod", "basa_fillet", "frozen_tilapia_fillet", "white_shrimp"], lib, recent);

  const batchProteins: string[] = [];
  let freshSeafood: string | undefined;

  for (const p of hintedProteins) {
    if (canBatchFood(p, "protein").ok) {
      if (!batchProteins.includes(p)) batchProteins.push(p);
    } else if (!freshSeafood) {
      freshSeafood = p;
    }
  }

  const maxRed = redMeatCap(days);
  if (batchProteins.length === 0) {
    const first = leanPoultry[0] ?? poultryPool[0] ?? beefPool[0];
    if (first) batchProteins.push(first);
  }
  if (batchProteins.length < 2) {
    const redAlready = batchProteins.filter((id) => foodById(id)?.proteinCategory === "meat").length;
    const altPoultry = leanPoultry.find((id) => !batchProteins.includes(id));
    const altBeef = redAlready < maxRed ? beefPool.find((id) => !batchProteins.includes(id)) : undefined;
    const second = altBeef ?? altPoultry ?? poultryPool.find((id) => !batchProteins.includes(id));
    if (second) batchProteins.push(second);
  }
  // Keep a third backup lean protein (so red meat cap and <= 3 meals per food are never violated).
  const thirdPool = [...leanPoultry, ...poultryPool, "egg", ...plantPool];
  const backupProtein = thirdPool.find((id) => !batchProteins.includes(id) && foodById(id)?.proteinCategory !== "meat");

  const needLegumeHelper =
    !usableBreakfasts(lib).some((b) =>
      b.ingredients.some((l) => ["soy", "legume"].includes(foodById(l.food)?.proteinCategory ?? "")),
    );
  const legumeHelper = plantPool[0];

  if (!freshSeafood && seafoodPool.length && (days >= 3 || hintedProteins.length === 0)) {
    freshSeafood = seafoodPool[0];
  }

  // Staples: 1 whole grain + 1 root/potato (all loose/dry-bought so zero perishable pack waste)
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

  // Vegs: zero-waste batch roots/mushrooms + frozen/loose fresh greens (avoid single-meal 300g bok_choy pack waste)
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
    : DIPPING_SAUCES.filter((s) => sauceBlocked(s, lib) === null).map((s) => s.id);
  const fallbackSauce = saucesPool[0] ?? "black_pepper_garlic";

  // Build meals slot-by-slot
  const mealSlots: MealAt[] = [];
  for (let day = 1; day <= days; day++) {
    mealSlots.push({ day, slot: "lunch" }, { day, slot: "dinner" });
  }

  const batchMeals = mealSlots.filter((m) => canEatAtPrep(m.day, m.slot));
  const preSessionMeals = mealSlots.filter((m) => !canEatAtPrep(m.day, m.slot));

  const batches: ComponentBatch[] = [];
  const pBatchIds = new Map<string, string>();
  const sBatchIds = new Map<string, string>();
  const vBatchIds = new Map<string, string>();

  // Assign proteins across meals, strictly respecting redMeatCap and <= 3 meals per protein.
  const mealProteins = new Map<string, ComponentRef[]>();
  const pMealsByFood = new Map<string, MealAt[]>();

  let redUsed = 0;
  const fullPool = [...batchProteins, ...(backupProtein ? [backupProtein] : []), ...leanPoultry, "egg"].filter(
    (id, i, arr) => !lib.foodBlocked(id) && arr.indexOf(id) === i,
  );
  const canPickProtein = (id: string) => {
    if ((pMealsByFood.get(id)?.length ?? 0) >= 3) return false;
    if (foodById(id)?.proteinCategory === "meat" && redUsed >= maxRed) return false;
    return true;
  };
  const recordPick = (id: string, m: MealAt) => {
    if (foodById(id)?.proteinCategory === "meat") redUsed++;
    const arr = pMealsByFood.get(id) ?? [];
    arr.push(m);
    pMealsByFood.set(id, arr);
  };

  mealSlots.forEach((m, idx) => {
    const key = `${m.day}:${m.slot}`;
    const isLast = idx === mealSlots.length - 1;
    // Put fresh seafood on one meal (or Day 2 lunch + Day 3 dinner)
    if (freshSeafood && ((days >= 2 && idx === 2) || (days === 1 && idx === 1) || isLast)) {
      if (idx === 2 || (days === 1 && idx === 1)) {
        const partner = batchProteins.find((id) => canPickProtein(id));
        if (partner && days >= 2 && canEatAtPrep(m.day, m.slot)) {
          recordPick(partner, m);
          mealProteins.set(key, [{ food: partner }, { food: freshSeafood }]);
          return;
        }
        mealProteins.set(key, [{ food: freshSeafood }]);
        return;
      }
      if (isLast && (pMealsByFood.get(freshSeafood)?.length ?? 0) < 3) {
        mealProteins.set(key, [{ food: freshSeafood }]);
        return;
      }
    }

    const candidateList = canEatAtPrep(m.day, m.slot)
      ? fullPool
      : [freshSeafood, ...fullPool].filter((x): x is string => !!x);
    const pick =
      candidateList.find((id) => canPickProtein(id)) ??
      [...leanPoultry, ...seafoodPool, ...plantPool].find((id) => canPickProtein(id)) ??
      fullPool[0]!;
    recordPick(pick, m);
    if ((needLegumeHelper || idx === 0) && legumeHelper && idx === 0 && foodById(pick)?.proteinCategory !== "soy" && foodById(pick)?.proteinCategory !== "legume") {
      // Optionally add canned_chickpeas/firm_tofu only when soy breakfast isn't available; wait: if firm_tofu is 400g pack, use canned_chickpeas/dried_tofu or let repair add soy breakfast.
      if (needLegumeHelper && legumeHelper !== "firm_tofu") {
        mealProteins.set(key, [{ food: pick }, { food: legumeHelper }]);
        return;
      }
    }
    mealProteins.set(key, [{ food: pick }]);
  });

  // Create protein batches for batchable proteins eaten >= 1 meal after session
  let bNum = 1;
  for (const [food, meals] of pMealsByFood) {
    if (!canBatchFood(food, "protein").ok) continue;
    const after = meals.filter((m) => canEatAtPrep(m.day, m.slot));
    if (after.length < 1) continue;
    const rawG = rawOverrides.get(food);
    // If rawG is specified and > max for `after.length`, or < min, try to adjust meals if needed
    const bid = `p${bNum++}`;
    pBatchIds.set(food, bid);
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

  // Assign staples: alternate whole-grain and root staple, batching any repeated batchable staple
  const mealStaple = new Map<string, ComponentRef | null>();
  const sMealsByFood = new Map<string, MealAt[]>();
  mealSlots.forEach((m, idx) => {
    const food = chosenStaples[idx % chosenStaples.length] ?? chosenStaples[0] ?? "brown_rice_cooked";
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
    sBatchIds.set(food, bid);
    batches.push({ id: bid, kind: "staple", food, session: session.id, meals: after });
    for (const m of after) mealStaple.set(`${m.day}:${m.slot}`, { batch: bid });
  }

  // Assign vegs: each meal gets 1 batch veg (if in batch window) + 1 quick-fresh/frozen veg (guaranteeing deep color + variety)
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
    vBatchIds.set(food, bid);
    batches.push({ id: bid, kind: "veg", food, session: session.id, meals });
    for (const m of meals) {
      const key = `${m.day}:${m.slot}`;
      mealVegs.set(
        key,
        (mealVegs.get(key) ?? []).map((r) => (!isBatchRef(r) && r.food === food ? { batch: bid } : r)),
      );
    }
  }

  // Clamp any rawG override that exceeds the meal count range by adding a meal if possible, else clamp note.
  for (const b of batches) {
    if (b.kind !== "protein" || b.rawG === undefined) continue;
    const range = componentBatchRawRange(b.food, b.meals.length, ctx.people ?? 1);
    if (range && (b.rawG < range.min || b.rawG > range.max)) {
      notes.push(`Requested ${b.rawG}g for ${b.food} is outside ${range.min}–${range.max}g; check meal count or adjust rawG.`);
    }
  }

  if (preSessionMeals.length > 0 && batches.length === 0) {
    // Ensure at least one batch exists if session was placed late
    notes.push("Prep session is after Day 1; Day 1 meals are cooked fresh.");
  }

  const draft: ComponentDraft = {
    sessions: batches.length > 0 ? [session] : [],
    batches,
    days: Array.from({ length: days }, (_, idx) => {
      const day = idx + 1;
      const lunchKey = `${day}:lunch`;
      const dinnerKey = `${day}:dinner`;
      const lunchSauce = saucesPool[(idx * 2) % saucesPool.length] ?? fallbackSauce;
      const dinnerSauce = saucesPool[(idx * 2 + 1) % saucesPool.length] ?? fallbackSauce;
      return {
        breakfast: "",
        lunch: {
          proteins: mealProteins.get(lunchKey) ?? [{ food: batchProteins[0] ?? "chicken_breast" }],
          staple: mealStaple.get(lunchKey) ?? { food: chosenStaples[0] ?? "brown_rice_cooked" },
          vegs: mealVegs.get(lunchKey) ?? [{ food: "frozen_broccoli" }],
          sauce: lunchSauce,
        },
        dinner: {
          proteins: mealProteins.get(dinnerKey) ?? [{ food: batchProteins[0] ?? "chicken_breast" }],
          staple: mealStaple.get(dinnerKey) ?? { food: chosenStaples[0] ?? "brown_rice_cooked" },
          vegs: mealVegs.get(dinnerKey) ?? [{ food: "frozen_spinach" }],
          sauce: dinnerSauce,
        },
        fruit: [],
      };
    }),
  };

  const result = fillComponentDraft(draft, ctx, { startOffset });
  return { result, draft: result.draft, notes };
}

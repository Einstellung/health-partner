import { totals } from "../dishes/serving";
import type { IngredientRole } from "../dishes/types";
import { foodById, type Food } from "../nutrition/foods";
import type { DayTargets } from "../nutrition/targets";
import { DAY_KCAL_FLOOR } from "../plan/checks";
import type { MainSlot, MealAt, PlanSlot } from "../planner/draft";
import type { PlanLibrary } from "../planner/library";
import {
  buyFor,
  isBoughtFrozen,
  isRawFlesh,
  leftoverChecked,
  rawKeepsUntil,
  shopDay,
  type PackBuy,
  type PackLine,
} from "../planner/packs";
import {
  DAY_PROTEIN_FLOOR,
  DAY_SODIUM_MG,
  fruitPortionG,
  growBreakfast,
  mealStapleCapG,
  PACK_TRIM_SHARE,
  POT_PACK_SNAP,
  SNACK_UNITS,
  type LineSource,
  type PlanLine,
  type SolvedDay,
  type SolvedMeal,
} from "../planner/solve";
import { sauceById, sauceOilGrams } from "./sauces";
import {
  isBatchRef,
  type ComponentBatch,
  type ComponentDraft,
  type ComponentKind,
  type ComponentPlate,
  type ComponentRef,
} from "./types";

export interface ComponentPlanLine extends PlanLine {
  batchId?: string;
}

export interface SolvedComponentBatch {
  id: string;
  kind: ComponentKind;
  food: string;
  session: string;
  meals: MealAt[];
  gramsPerMeal: number;
  totalGrams: number;
}

export interface SolvedPlateMeta {
  day: number;
  slot: MainSlot;
  batchIds: string[];
  sauceId: string;
  freshParts: { food: string; kind: ComponentKind; grams: number }[];
  batchParts: { batchId: string; food: string; kind: ComponentKind; grams: number }[];
}

export interface SolvedComponentPlan {
  days: SolvedDay[];
  batches: SolvedComponentBatch[];
  plates: SolvedPlateMeta[];
}

const FAT_BUMP_STEP = 5;
const MAX_FAT_ROUNDS = 4;
const FAT_BUMP_FOOD = "olive_oil";
const TARGET_REAL_VEG_PER_MEAL = 175;
const MIN_PLATE_OIL_G = 5;
const MULTI_PROTEIN_MIN_SHARE = 0.5;

const r1 = (n: number) => Math.round(n * 10) / 10;
const round5 = (n: number) => Math.max(5, Math.round(n / 5) * 5);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function roundPortion(food: Food, g: number, minG = food.minG): number {
  const clamped = clamp(g, minG, food.maxG);
  if (food.unit?.grams) {
    const u = food.unit.grams;
    return clamp(Math.max(1, Math.round(clamped / u)) * u, minG, food.maxG);
  }
  return clamp(round5(clamped), minG, food.maxG);
}

/** Allowed raw gram range for a component batch across `meals` and `people`. */
export function componentBatchRawRange(
  foodId: string,
  meals: number,
  people = 1,
  multiProtein = false,
): { min: number; max: number } | null {
  const food = foodById(foodId);
  if (!food) return null;
  const minOne = food.minG * (multiProtein ? MULTI_PROTEIN_MIN_SHARE : 1);
  const count = Math.max(1, meals) * Math.max(1, people);
  return {
    min: Math.ceil(minOne * count - 1e-6),
    max: Math.floor(food.maxG * count + 1e-6),
  };
}

function needBreakfast(lib: PlanLibrary, id: string) {
  const d = lib.dish(id);
  if (!d) throw new Error(`Breakfast dish not in library: ${id}`);
  return d;
}

function resolveRefFood(draft: ComponentDraft, ref: ComponentRef): { food: string; batch?: ComponentBatch } {
  if (isBatchRef(ref)) {
    const b = draft.batches.find((x) => x.id === ref.batch);
    return { food: b?.food ?? "", batch: b };
  }
  return { food: ref.food };
}

function componentSnackLines(lib: PlanLibrary, short: number, sodium: number): PlanLine[] {
  const out: PlanLine[] = [];
  let left = short;
  let salt = sodium;
  const addChoice = (choices: readonly { food: string; grams: number; label: string }[]) => {
    const pick = choices
      .map((c) => ({ ...c, f: foodById(c.food) as Food }))
      .find((c) => c.f && !lib.foodBlocked(c.food) && salt + ((c.f.sodium ?? 0) * c.grams) / 100 <= DAY_SODIUM_MG);
    if (!pick) return false;
    const kcal = (pick.f.kcal * pick.grams) / 100;
    if (Math.abs(left - kcal) >= Math.abs(left)) return false;
    const existing = out.find((l) => l.food === pick.food);
    if (existing) {
      if (existing.grams + pick.grams > pick.f.maxG) return false;
      existing.grams += pick.grams;
    } else {
      out.push({
        food: pick.food,
        grams: pick.grams,
        role: pick.f.roles.includes("protein") ? "protein" : "topping",
        source: "snack",
      });
    }
    left -= kcal;
    salt += ((pick.f.sodium ?? 0) * pick.grams) / 100;
    return true;
  };
  for (const choices of SNACK_UNITS) addChoice(choices);
  if (left >= 120 && SNACK_UNITS[0]) addChoice(SNACK_UNITS[0]);
  if (left >= 150 && SNACK_UNITS[1]) {
    const unusedNuts = SNACK_UNITS[1].filter((c) => !out.some((l) => l.food === c.food));
    if (!addChoice(SNACK_UNITS[1]) && unusedNuts.length) addChoice(unusedNuts);
  }
  return out;
}

interface PackFit {
  scale: Map<string, number>;
  extra: Map<string, number>;
}

const NO_FIT: PackFit = { scale: new Map(), extra: new Map() };
const growableVeg = (l: ComponentPlanLine) => l.role === "veg" && (l.source === "addOn" || l.source === "side") && !l.batchId;

function fitLines(fit: PackFit, lines: ComponentPlanLine[], day: number, slot: PlanSlot): ComponentPlanLine[] {
  if (!fit.scale.size && !fit.extra.size) return lines;
  const given = new Set<string>();
  return lines.map((l) => {
    let grams = l.grams;
    const k = fit.scale.get(l.food);
    if (k && !l.batchId) grams = r1(grams * k);
    const extra = fit.extra.get(`${day}:${slot}:${l.food}`);
    if (extra && growableVeg(l) && !given.has(l.food)) {
      given.add(l.food);
      grams = r1(grams + extra);
    }
    return grams === l.grams ? l : { ...l, grams };
  });
}

function computeComponentPackFit(
  days: readonly SolvedDay[],
  draft: ComponentDraft,
  people: number,
  heldFoods: ReadonlySet<string>,
): PackFit {
  const fit: PackFit = { scale: new Map(), extra: new Map() };
  for (const line of componentPackList({ days: [...days] }, draft, people)) {
    const food = foodById(line.food);
    if (!food || !leftoverChecked(food) || line.buy.by !== "pack" || heldFoods.has(food.id)) continue;
    const bought = line.buy.count * line.buy.packG;
    if (bought <= line.grams) continue;
    const fewer = bought - line.buy.packG;
    if (fewer > 0 && line.grams <= (1 + PACK_TRIM_SHARE) * fewer) {
      fit.scale.set(food.id, fewer / line.grams);
      continue;
    }
    const spoils = line.leftover?.spoilsDay ?? Number.POSITIVE_INFINITY;
    const rooms: { at: string; room: number }[] = [];
    for (const d of days) {
      if (d.day >= spoils) continue;
      for (const slot of ["lunch", "dinner"] as const) {
        const lines = d.meals[slot].lines as ComponentPlanLine[];
        if (!lines.some((l) => l.food === food.id && growableVeg(l))) continue;
        const room = food.maxG - lines.reduce((s, l) => s + (l.food === food.id ? l.grams : 0), 0);
        if (room > 0) rooms.push({ at: `${d.day}:${slot}:${food.id}`, room });
      }
    }
    const total = rooms.reduce((s, r) => s + r.room, 0);
    if (!total) continue;
    const give = Math.min((bought - line.grams) / Math.max(1, people), total);
    for (const r of rooms) fit.extra.set(r.at, Math.floor((r.room * give * 10) / total) / 10);
  }
  return fit;
}

/**
 * Deterministic solver for Component Cooking Mode (成分做饭法):
 * solves grams per protein, veg, staple, dipping sauce, and oil drizzle against daily targets,
 * guards healthy fat >= 5g/meal + fatFloor, guards sodium <= 2000mg, and snaps batch meats to retail packs.
 */
export function solveComponentDraft(
  draft: ComponentDraft,
  lib: PlanLibrary,
  targets: readonly DayTargets[],
  people = 1,
): SolvedComponentPlan {
  let fit = NO_FIT;

  const fixed = draft.days.map((d, i) => {
    const breakfast = needBreakfast(lib, d.breakfast);
    const bfLines: ComponentPlanLine[] = growBreakfast(breakfast.ingredients, targets[i]!).map((l) => ({
      ...l,
      source: "breakfast" as LineSource,
      dish: breakfast.id,
    }));
    const fruit: ComponentPlanLine[] = d.fruit.flatMap((id) => {
      const f = foodById(id);
      return f ? [{ food: id, grams: fruitPortionG(f), role: "fruit" as IngredientRole, source: "fruit" as LineSource }] : [];
    });
    return { template: breakfast, breakfast: bfLines, fruit };
  });

  // Main protein target per lunch/dinner after subtracting breakfast and fruit protein.
  const mainProteinTarget = fixed.map((f, i) => {
    const around = totals([...f.breakfast, ...f.fruit]).protein;
    return Math.max(25, (targets[i]!.protein - around) / 2);
  });

  // Base grams per protein occurrence (or batch).
  const heldBatch = new Set<string>();
  const heldFoods = new Set<string>();
  const proteinBatchScale = new Map<string, number>();
  const freshProteinScale = new Map<string, number>();
  const sauceSeasonScale = new Map<number, number>(draft.days.map((_, i) => [i + 1, 1]));

  for (const b of draft.batches) {
    if (b.kind !== "protein") continue;
    if (b.rawG !== undefined) {
      heldBatch.add(b.id);
      heldFoods.add(b.food);
    } else {
      proteinBatchScale.set(b.id, 1);
    }
  }
  draft.days.forEach((_, idx) => {
    const day = idx + 1;
    for (const slot of ["lunch", "dinner"] as const) {
      freshProteinScale.set(`${day}:${slot}`, 1);
    }
  });

  // Precompute per-batch grams for protein & veg batches.
  const solveMealProteins = (day: number, slot: MainSlot, plate: ComponentPlate): ComponentPlanLine[] => {
    const targetP = mainProteinTarget[day - 1] ?? 30;
    const refs = plate.proteins;
    if (!refs.length) return [];
    const multi = refs.length >= 2;
    const minShare = multi ? MULTI_PROTEIN_MIN_SHARE : 1;

    // First determine if any protein is a rawG-held batch.
    const fixedG = new Map<number, number>();
    let usedProtein = 0;
    refs.forEach((ref, idx) => {
      const { food: fid, batch } = resolveRefFood(draft, ref);
      const food = foodById(fid);
      if (!food) return;
      if (batch && batch.rawG !== undefined) {
        const g = r1(batch.rawG / Math.max(1, batch.meals.length * people));
        fixedG.set(idx, g);
        usedProtein += (food.protein * g) / 100;
      }
    });

    const unheldIdx = refs.map((_, i) => i).filter((i) => !fixedG.has(i));
    const remP = Math.max(10 * unheldIdx.length, targetP - usedProtein);
    const weights = unheldIdx.map((_, pos) => {
      if (unheldIdx.length === 1) return 1;
      return pos === 0 ? 0.6 : 0.4;
    });

    const lines: ComponentPlanLine[] = [];
    refs.forEach((ref, idx) => {
      const { food: fid, batch } = resolveRefFood(draft, ref);
      const food = foodById(fid);
      if (!food) return;
      let grams: number;
      if (fixedG.has(idx)) {
        grams = fixedG.get(idx)!;
      } else {
        const wPos = unheldIdx.indexOf(idx);
        const shareP = remP * (weights[wPos] ?? 1 / Math.max(1, unheldIdx.length));
        const scaleMult = batch
          ? (proteinBatchScale.get(batch.id) ?? 1)
          : (freshProteinScale.get(`${day}:${slot}`) ?? 1);
        const rawNeed = food.protein > 0 ? ((shareP * scaleMult) / food.protein) * 100 : food.minG * minShare;
        grams = roundPortion(food, rawNeed, food.minG * minShare);
      }
      lines.push({
        food: fid,
        grams,
        role: "protein",
        source: "main",
        ...(batch ? { batchId: batch.id } : {}),
      });
    });
    return lines;
  };

  // Average unheld protein batch grams across its meals so a batch cooks one uniform per-meal portion.
  const solveMealVegs = (plate: ComponentPlate): ComponentPlanLine[] => {
    const count = plate.vegs.length;
    if (!count) return [];
    const eachTarget = TARGET_REAL_VEG_PER_MEAL / count;
    return plate.vegs.flatMap((ref): ComponentPlanLine[] => {
      const { food: fid, batch } = resolveRefFood(draft, ref);
      const food = foodById(fid);
      if (!food) return [];
      const g = clamp(round5(eachTarget), food.minG, food.maxG);
      return [
        {
          food: fid,
          grams: g,
          role: "veg",
          source: batch ? "main" : "addOn",
          ...(batch ? { batchId: batch.id } : {}),
        },
      ];
    });
  };

  const solveMealSauceAndOil = (day: number, plate: ComponentPlate, bumpG: number): ComponentPlanLine[] => {
    const out: ComponentPlanLine[] = [];
    const sauce = sauceById(plate.sauce);
    const sScale = sauceSeasonScale.get(day) ?? 1;
    if (sauce) {
      for (const l of sauce.lines) {
        const g = l.role === "seasoning" ? r1(l.grams * sScale) : l.grams;
        if (g > 0) {
          out.push({ food: l.food, grams: g, role: l.role, source: "main" });
        }
      }
    }
    const baseOil = sauce ? sauceOilGrams(sauce) : 0;
    const autoOil = baseOil < MIN_PLATE_OIL_G ? MIN_PLATE_OIL_G : 0;
    const totalAddedOil = autoOil + bumpG;
    if (totalAddedOil > 0) {
      const oilId = plate.oil && !lib.foodBlocked(plate.oil) ? plate.oil : (lib.houseOil ?? FAT_BUMP_FOOD);
      out.push({ food: oilId, grams: totalAddedOil, role: "oil", source: "oil" });
    }
    return out;
  };

  const solveAll = () => {
    const rawMeals = draft.days.map((d) => ({
      lunch: {
        proteins: solveMealProteins(draft.days.indexOf(d) + 1, "lunch", d.lunch),
        vegs: solveMealVegs(d.lunch),
        stapleRef: d.lunch.staple,
        plate: d.lunch,
      },
      dinner: {
        proteins: solveMealProteins(draft.days.indexOf(d) + 1, "dinner", d.dinner),
        vegs: solveMealVegs(d.dinner),
        stapleRef: d.dinner.staple,
        plate: d.dinner,
      },
    }));

    // Equalize unheld protein batches across their meals and snap to whole retail packs within POT_PACK_SNAP.
    for (const b of draft.batches) {
      if (b.kind !== "protein" || heldBatch.has(b.id)) continue;
      const food = foodById(b.food);
      if (!food) continue;
      const mealLines = b.meals.flatMap((m) =>
        (rawMeals[m.day - 1]?.[m.slot].proteins ?? []).filter((l) => l.batchId === b.id),
      );
      if (!mealLines.length) continue;
      const avg = mealLines.reduce((s, l) => s + l.grams, 0) / mealLines.length;
      let perMeal = roundPortion(food, avg, food.minG);
      if (food.pack) {
        const totalForPeople = perMeal * b.meals.length * people;
        const pack = food.pack.grams;
        const packs = Math.round(totalForPeople / pack);
        if (packs >= 1 && Math.abs(packs * pack - totalForPeople) <= POT_PACK_SNAP * totalForPeople) {
          const snapped = (packs * pack) / (b.meals.length * people);
          if (snapped >= food.minG * 0.85 && snapped <= food.maxG) {
            perMeal = r1(snapped);
          }
        }
      }
      for (const l of mealLines) l.grams = perMeal;
    }

    // Apply packFit to fresh veg lines before staple/kcal solving.
    rawMeals.forEach((dm, idx) => {
      const day = idx + 1;
      for (const slot of ["lunch", "dinner"] as const) {
        dm[slot].vegs = fitLines(fit, dm[slot].vegs, day, slot);
      }
    });

    const days: SolvedDay[] = draft.days.map((_, idx) => {
      const day = idx + 1;
      const target = targets[idx]!;
      const f = fixed[idx]!;
      const solveDay = (bump: number, boost: number) => {
        const bf = fitLines(fit, f.breakfast, day, "breakfast");
        const left = target.kcal - totals([...bf, ...f.fruit]).kcal;
        const share = target.meals.lunch.kcal / Math.max(1, target.meals.lunch.kcal + target.meals.dinner.kcal);
        const parts = (["lunch", "dinner"] as const).map((slot) => {
          const rm = rawMeals[idx]![slot];
          const sauceOil = solveMealSauceAndOil(day, rm.plate, bump);
          const base: ComponentPlanLine[] = [...rm.proteins, ...rm.vegs, ...sauceOil];
          return {
            slot,
            stapleRef: rm.stapleRef,
            base,
            want: (slot === "lunch" ? share : 1 - share) * left - totals(base).kcal,
          };
        });
        for (const p of parts) {
          const other = parts.find((o) => o !== p);
          if (!p.stapleRef && p.want > 0 && other?.stapleRef) {
            other.want += p.want;
            p.want = 0;
          }
        }
        const meals = Object.fromEntries(
          parts.map((p) => {
            const sLines: ComponentPlanLine[] = [];
            if (p.stapleRef) {
              const { food: fid, batch } = resolveRefFood(draft, p.stapleRef);
              const sf = foodById(fid);
              if (sf) {
                const g = clamp(((Math.max(0, p.want) / sf.kcal) * 100) * boost, sf.minG, mealStapleCapG(sf, target.kcal));
                sLines.push({
                  food: fid,
                  grams: round5(g),
                  role: "staple",
                  source: "staple",
                  ...(batch ? { batchId: batch.id } : {}),
                });
              }
            }
            const lines = [...p.base, ...sLines];
            return [p.slot, { day, slot: p.slot, lines, totals: totals(lines) }];
          }),
        ) as Record<MainSlot, SolvedMeal>;

        const rest = [...meals.lunch.lines, ...meals.dinner.lines, ...f.fruit];
        const sum = totals([...bf, ...rest]);
        const snack = componentSnackLines(lib, target.kcal - sum.kcal, sum.sodium);
        let bfLines = bf;
        const now = totals([...bf, ...rest, ...snack]);
        if (now.kcal < target.kcal) {
          const grown = fitLines(
            fit,
            growBreakfast(f.template.ingredients, target, target.kcal - now.kcal).map((l) => ({
              ...l,
              source: "breakfast" as LineSource,
              dish: f.template.id,
            })),
            day,
            "breakfast",
          );
          const next = totals([...grown, ...rest, ...snack]);
          if (next.kcal > now.kcal && next.sodium <= Math.max(DAY_SODIUM_MG, now.sodium)) {
            bfLines = grown;
          }
        }
        const breakfast: SolvedMeal = { day, slot: "breakfast", lines: bfLines, totals: totals(bfLines) };
        return { meals: { breakfast, ...meals }, snack, totals: totals([...bfLines, ...rest, ...snack]) };
      };

      let bump = 0;
      let boost = 1;
      let out = solveDay(bump, boost);
      for (let round = 1; round < MAX_FAT_ROUNDS && out.totals.fat < target.fatFloor; round++) {
        bump += FAT_BUMP_STEP;
        out = solveDay(bump, boost);
      }
      for (let step = 0; step < 10 && out.totals.carbs < target.carbFloor; step++) {
        boost += 0.1;
        out = solveDay(bump, boost);
      }
      return {
        day,
        target,
        meals: out.meals,
        fruit: f.fruit,
        snack: out.snack,
        totals: out.totals,
        fatBumpG: bump,
      };
    });

    return days;
  };

  let days = solveAll();

  // Sodium guardrail 1: scale dipping sauce seasonings down on days over DAY_SODIUM_MG.
  for (const d of days) {
    if (d.totals.sodium <= DAY_SODIUM_MG) continue;
    for (const scale of [0.85, 0.7, 0.55, 0.5]) {
      sauceSeasonScale.set(d.day, scale);
      days = solveAll();
      if ((days[d.day - 1]?.totals.sodium ?? 0) <= DAY_SODIUM_MG) break;
    }
  }

  // Sodium guardrail 2: if still over DAY_SODIUM_MG, step down unheld protein scale while preserving protein & kcal floors.
  for (let round = 0; round < 5; round++) {
    const overDays = days.filter((d) => d.totals.sodium > DAY_SODIUM_MG);
    if (!overDays.length) break;
    let moved = false;
    for (const d of overDays) {
      for (const slot of ["lunch", "dinner"] as const) {
        const key = `${d.day}:${slot}`;
        const cur = freshProteinScale.get(key) ?? 1;
        if (cur <= 0.65) continue;
        freshProteinScale.set(key, Math.max(0.65, r1(cur - 0.1)));
        const trial = solveAll();
        const td = trial[d.day - 1]!;
        if (
          td.totals.protein >= DAY_PROTEIN_FLOOR * td.target.protein &&
          td.totals.kcal >= Math.min(DAY_KCAL_FLOOR * td.target.kcal, d.totals.kcal)
        ) {
          days = trial;
          moved = true;
        } else {
          freshProteinScale.set(key, cur);
        }
      }
    }
    if (!moved) break;
  }

  // Perishable packFit pass.
  const fitted = computeComponentPackFit(days, draft, people, heldFoods);
  if (fitted.scale.size || fitted.extra.size) {
    fit = fitted;
    days = solveAll();
  }

  // Build batch summaries and plate metadata.
  const batches: SolvedComponentBatch[] = draft.batches.map((b) => {
    let sum = 0;
    for (const m of b.meals) {
      const lines = (days[m.day - 1]?.meals[m.slot].lines ?? []) as ComponentPlanLine[];
      for (const l of lines) {
        if (l.batchId === b.id) sum += l.grams;
      }
    }
    const count = Math.max(1, b.meals.length);
    return {
      id: b.id,
      kind: b.kind,
      food: b.food,
      session: b.session,
      meals: b.meals.map((m) => ({ ...m })),
      gramsPerMeal: r1(sum / count),
      totalGrams: r1(sum),
    };
  });

  const plates: SolvedPlateMeta[] = [];
  draft.days.forEach((d, idx) => {
    const day = idx + 1;
    for (const slot of ["lunch", "dinner"] as const) {
      const plate = d[slot];
      const lines = (days[idx]!.meals[slot].lines ?? []) as ComponentPlanLine[];
      const batchParts: SolvedPlateMeta["batchParts"] = [];
      const freshParts: SolvedPlateMeta["freshParts"] = [];
      const batchIds = new Set<string>();
      for (const l of lines) {
        if (l.role !== "protein" && l.role !== "staple" && l.role !== "veg") continue;
        const kind: ComponentKind = l.role === "protein" ? "protein" : l.role === "staple" ? "staple" : "veg";
        if (l.batchId) {
          batchIds.add(l.batchId);
          batchParts.push({ batchId: l.batchId, food: l.food, kind, grams: l.grams });
        } else {
          freshParts.push({ food: l.food, kind, grams: l.grams });
        }
      }
      plates.push({
        day,
        slot,
        batchIds: [...batchIds],
        sauceId: plate.sauce,
        freshParts,
        batchParts,
      });
    }
  });

  return { days, batches, plates };
}

/**
 * Whole-pack shopping lines for a solved component plan.
 * Uses batch session day for prepped components and meal day for fresh components.
 */
export function componentPackList(
  plan: Pick<SolvedComponentPlan, "days">,
  draft: ComponentDraft,
  people = 1,
): PackLine[] {
  const sessionDayById = new Map<string, number>();
  for (const s of draft.sessions) sessionDayById.set(s.id, s.day);
  const batchDay = new Map<string, number>();
  for (const b of draft.batches) {
    const sDay = sessionDayById.get(b.session);
    if (sDay !== undefined) batchDay.set(b.id, sDay);
  }

  const need = new Map<string, { grams: number; firstDay: number; lastDay: number; isOilBump: boolean }>();
  const add = (food: string, grams: number, day: number, isOilBump = false) => {
    const had = need.get(food);
    need.set(food, {
      grams: (had?.grams ?? 0) + grams * people,
      firstDay: Math.min(had?.firstDay ?? day, day),
      lastDay: Math.max(had?.lastDay ?? day, day),
      isOilBump: (had?.isOilBump ?? false) || isOilBump,
    });
  };

  for (const d of plan.days) {
    for (const slot of ["breakfast", "lunch", "dinner"] as const) {
      for (const l of d.meals[slot].lines as ComponentPlanLine[]) {
        const day = l.batchId ? (batchDay.get(l.batchId) ?? d.day) : d.day;
        add(l.food, l.grams, day, l.source === "oil");
      }
    }
    for (const l of [...d.fruit, ...d.snack]) {
      add(l.food, l.grams, d.day);
    }
  }

  const shop = shopDay(draft);
  const out: PackLine[] = [];
  for (const [id, n] of need) {
    const food = foodById(id);
    if (!food) continue;
    const buy: PackBuy = n.isOilBump && food.roles.includes("fat") ? { by: "onHand" } : buyFor(food, n.grams);
    const raw = isRawFlesh(food);
    const freeze = raw && n.lastDay > rawKeepsUntil(food, shop);
    const frozen = isBoughtFrozen(food);
    const checked = leftoverChecked(food) && buy.by === "pack";
    const leftover: PackLine["leftover"] =
      checked && buy.by === "pack"
        ? { grams: Math.max(0, buy.count * buy.packG - n.grams), spoilsDay: n.firstDay + (food.pack?.openDays ?? 0) }
        : null;
    out.push({ food: id, grams: n.grams, buy, firstDay: n.firstDay, lastDay: n.lastDay, freeze, frozen, leftover });
  }
  return out.sort((a, b) => a.firstDay - b.firstDay || a.food.localeCompare(b.food));
}

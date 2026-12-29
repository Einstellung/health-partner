import { isObject } from "../shared/json";
import { canBatchFood, isCatalogFood } from "./component/catalog";
import { allDippingSauces, sauceBlocked, sauceTotals } from "./component/sauces";
import { dryToPlannedGrams, foodById, type Food } from "./nutrition/foods";
import { isOnHand } from "./plan/shopping";
import type { ShoppingItem } from "./plan/types";
import type { PlanLibrary } from "./planner/library";
import { isRawFlesh } from "./planner/packs";
import type { StoragePlan } from "./planner/storage";

export type InventoryPlace = "fridge" | "freezer" | "pantry";

export type InventoryAmountSource = "measured" | "estimated" | "sufficient";

const INVENTORY_PLACES: ReadonlySet<string> = new Set(["fridge", "freezer", "pantry"]);
const INVENTORY_SOURCES: ReadonlySet<string> = new Set(["measured", "estimated", "sufficient"]);

export interface InventoryItem {
  foodId: string;
  grams: number;
  where: InventoryPlace;
  source?: InventoryAmountSource;
  excludeFromMain?: boolean;
  note?: string;
  updatedAt: string;
}

export function isAnimalMeatOrSeafood(foodId: string): boolean {
  const cat = foodById(foodId)?.proteinCategory;
  return cat === "meat" || cat === "poultry" || cat === "seafood";
}

export function isCondimentOrOil(food: Food): boolean {
  return (
    food.roles.includes("sauce") ||
    food.roles.includes("fat") ||
    !!food.assumedHome ||
    (food.category === "pantry" &&
      !food.boughtDry &&
      !food.roles.includes("protein") &&
      !food.roles.includes("staple"))
  );
}

export interface CookingInventory {
  items: Record<string, InventoryItem>;
  updatedAt: string;
}

export function emptyInventory(now = Date.now()): CookingInventory {
  return {
    items: {},
    updatedAt: new Date(now).toISOString(),
  };
}

export function defaultPlaceForFood(food: Food): InventoryPlace {
  if (food.category === "frozen") return "freezer";
  if (food.keeps === "pantry" || food.boughtDry || food.assumedHome) return "pantry";
  return "fridge";
}

export function defaultGramsForFood(food: Food): number {
  return food.pack?.labelG ?? food.pack?.grams ?? (food.unit ? food.unit.grams * 10 : 500);
}

export function parseInventory(raw: unknown): CookingInventory {
  if (!isObject(raw)) return emptyInventory();
  const updatedAt = typeof raw.updatedAt === "string" ? raw.updatedAt : new Date().toISOString();
  const items: Record<string, InventoryItem> = {};
  if (isObject(raw.items)) {
    for (const [key, value] of Object.entries(raw.items)) {
      if (!isObject(value)) continue;
      const foodId = typeof value.foodId === "string" && value.foodId.trim() ? value.foodId.trim() : key;
      const grams = typeof value.grams === "number" && Number.isFinite(value.grams) && value.grams >= 0 ? Math.round(value.grams) : null;
      if (!foodId || grams === null) continue;
      const food = foodById(foodId);
      const where: InventoryPlace =
        typeof value.where === "string" && INVENTORY_PLACES.has(value.where)
          ? (value.where as InventoryPlace)
          : food
            ? defaultPlaceForFood(food)
            : "pantry";
      const source: InventoryAmountSource | undefined =
        typeof value.source === "string" && INVENTORY_SOURCES.has(value.source)
          ? (value.source as InventoryAmountSource)
          : undefined;
      const item: InventoryItem = {
        foodId,
        grams,
        where,
        ...(source ? { source } : {}),
        ...(value.excludeFromMain === true ? { excludeFromMain: true } : {}),
        updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : updatedAt,
        ...(typeof value.note === "string" && value.note.trim() ? { note: value.note } : {}),
      };
      items[foodId] = item;
    }
  }
  return { items, updatedAt };
}

export function inventoryToHaveMap(inv: CookingInventory): Record<string, number> {
  const have: Record<string, number> = {};
  for (const item of Object.values(inv.items)) {
    if (item.grams <= 0) continue;
    const food = foodById(item.foodId);
    if (item.source === "sufficient" || (food && isCondimentOrOil(food))) {
      have[item.foodId] = Math.max(item.grams, 5000);
      continue;
    }
    have[item.foodId] = dryToPlannedGrams(item.foodId, item.grams);
  }
  return have;
}

const VEG_SHELF_RANK: Readonly<Record<string, number>> = {
  "d1-2": 0,
  "d3-5": 1,
  w1: 2,
  w2plus: 3,
  pantry: 4,
};

function vegShelfRank(food: Food): number {
  if (food.category === "frozen" || food.keeps === "pantry") return 4;
  return VEG_SHELF_RANK[food.keeps] ?? 4;
}

export function inventoryToAutoHints(
  inv: CookingInventory,
  lib: Pick<PlanLibrary, "foodBlocked">,
): {
  preferProteins: string[];
  requireProteins: string[];
  supplementProteins: string[];
  raw: Record<string, number>;
  inventoryProteins: Record<string, number>;
  inventoryVegs: Record<string, number>;
  staples: string[];
  vegs: string[];
  preferSauces: string[];
} {
  const preferProteins: string[] = [];
  const requireProteins: string[] = [];
  const supplementProteins: string[] = [];
  const raw: Record<string, number> = {};
  const inventoryProteins: Record<string, number> = {};
  const inventoryVegs: Record<string, number> = {};
  const staples: string[] = [];
  const vegCandidates: { id: string; rank: number; grams: number }[] = [];
  const haveIds = new Set<string>();

  for (const item of Object.values(inv.items)) {
    if (item.grams <= 0) continue;
    const id = item.foodId;
    haveIds.add(id);
    if (lib.foodBlocked(id)) continue;
    const food = foodById(id);
    if (!food) continue;

    if (!item.excludeFromMain && isCatalogFood(id, "protein")) {
      if (isAnimalMeatOrSeafood(id)) {
        inventoryProteins[id] = item.grams;
        if (item.grams >= Math.min(food.minG, 80) && !preferProteins.includes(id)) {
          preferProteins.push(id);
        }
        if (
          item.grams >= Math.max(food.minG, 120) &&
          (item.where === "fridge" || item.where === "freezer" || food.keeps === "pantry")
        ) {
          if (!requireProteins.includes(id)) requireProteins.push(id);
        }
        if (isRawFlesh(food) && canBatchFood(id, "protein").ok && item.grams >= 180 && item.grams <= 1200) {
          raw[id] = item.grams;
        }
      } else {
        if (!supplementProteins.includes(id)) supplementProteins.push(id);
      }
    }

    if (isCatalogFood(id, "staple") && item.grams >= 200) {
      if (!staples.includes(id)) staples.push(id);
    }

    if (isCatalogFood(id, "veg") && item.grams >= 60) {
      inventoryVegs[id] = item.grams;
      if (!vegCandidates.some((v) => v.id === id)) {
        vegCandidates.push({ id, rank: vegShelfRank(food), grams: item.grams });
      }
    }
  }

  vegCandidates.sort((a, b) => a.rank - b.rank || b.grams - a.grams || a.id.localeCompare(b.id));
  const vegs = vegCandidates.map((v) => v.id);

  const allSauces = allDippingSauces().filter((s) => sauceBlocked(s, lib) === null);
  const customSauces = allSauces.filter((s) => s.custom === true).map((s) => s.id);
  const scoredBuiltIn = allSauces
    .filter((s) => !s.custom)
    .map((s) => {
      let matchedInv = 0;
      let missing = 0;
      for (const line of s.lines) {
        if (haveIds.has(line.food)) matchedInv++;
        else if (!foodById(line.food)?.assumedHome) missing++;
      }
      return { id: s.id, matchedInv, missing, sodium: sauceTotals(s).sodium };
    })
    .filter((x) => x.matchedInv > 0 && x.missing <= 1)
    .sort((a, b) => a.missing - b.missing || b.matchedInv - a.matchedInv || a.sodium - b.sodium)
    .map((x) => x.id);
  const preferSauces = [...new Set([...customSauces, ...scoredBuiltIn])];

  return { preferProteins, requireProteins, supplementProteins, raw, inventoryProteins, inventoryVegs, staples, vegs, preferSauces };
}

/**
 * Updates home inventory after a shopping trip / week storage plan.
 *
 * Freezer `rawLeftover` rows are recorded at `where: "freezer"` using
 * `Math.max(existing.grams, Math.round(row.grams))` so repeated calls remain
 * idempotent rather than double-counting the same leftover.
 * Bought pantry / boughtDry shopping items not already tracked are added at
 * `where: "pantry"` with `defaultGramsForFood(food)`.
 */
export function carryoverFromStorage(
  inv: CookingInventory,
  storage: StoragePlan | null,
  shoppingItems: readonly ShoppingItem[],
  now: number,
): { inventory: CookingInventory; added: { foodId: string; grams: number; where: InventoryPlace }[] } {
  const items: Record<string, InventoryItem> = { ...inv.items };
  const added: { foodId: string; grams: number; where: InventoryPlace }[] = [];
  const updatedAt = new Date(now).toISOString();

  for (const row of storage?.freezer ?? []) {
    if (row.kind !== "rawLeftover") continue;
    const leftoverGrams = Math.round(row.grams);
    if (leftoverGrams <= 0) continue;
    const existing = items[row.food];
    const nextGrams = existing ? Math.max(existing.grams, leftoverGrams) : leftoverGrams;
    if (!existing || nextGrams > existing.grams || existing.where !== "freezer") {
      items[row.food] = {
        foodId: row.food,
        grams: nextGrams,
        where: "freezer",
        note: "leftover from previous week",
        updatedAt,
      };
      added.push({ foodId: row.food, grams: nextGrams, where: "freezer" });
    }
  }

  for (const shopItem of shoppingItems) {
    if (isOnHand(shopItem) || !shopItem.foodId) continue;
    const food = foodById(shopItem.foodId);
    if (!food) continue;
    if ((food.keeps === "pantry" || food.boughtDry) && !items[food.id]) {
      const grams = defaultGramsForFood(food);
      items[food.id] = {
        foodId: food.id,
        grams,
        where: "pantry",
        updatedAt,
      };
      added.push({ foodId: food.id, grams, where: "pantry" });
    }
  }

  return {
    inventory: {
      items,
      updatedAt: added.length ? updatedAt : inv.updatedAt,
    },
    added,
  };
}

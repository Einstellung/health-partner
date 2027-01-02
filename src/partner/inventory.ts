// Read-only perishability & urgency view over ~/.health-partner/cooking/inventory.json.
// Never mutates src/cooking/ files; surfaces expiring fridge raw meat before pantry items.

import { daysBetween, localDate } from "../shared/day";
import { foodById, isProduce } from "../cooking/nutrition/foods";
import { loadInventory } from "../cooking/state";
import type { InventoryPlace } from "../cooking/inventory";

export interface RankedInventoryItem {
  foodId: string;
  name: string;
  grams: number;
  where: InventoryPlace;
  keeps: string | null;
  daysInStock: number;
  rank: 0 | 1 | 2 | 3 | 4;
  urgent: boolean;
  expiringSoon: boolean;
  updatedAt: string;
  note?: string;
}

function isAnimalProtein(foodId: string): boolean {
  const cat = foodById(foodId)?.proteinCategory;
  return cat === "meat" || cat === "poultry" || cat === "seafood";
}

function perishabilityRank(foodId: string, where: InventoryPlace): 0 | 1 | 2 | 3 | 4 {
  if (where === "freezer") return 3;
  if (where === "pantry") return 4;
  const food = foodById(foodId);
  if (!food) return 2;
  if (isAnimalProtein(foodId) || (food.roles.includes("protein") && (food.keeps === "d1-2" || food.keeps === "d3-5"))) {
    return 0;
  }
  if (isProduce(food) && (food.keeps === "d1-2" || food.keeps === "d3-5")) {
    return 1;
  }
  return 2;
}

export async function loadRankedInventory(
  root?: string,
  refDate: string = localDate(),
): Promise<RankedInventoryItem[]> {
  const inv = await loadInventory(root);
  const rows: RankedInventoryItem[] = [];

  for (const item of Object.values(inv.items)) {
    if (item.grams <= 0) continue;
    const food = foodById(item.foodId);
    const updatedDay = item.updatedAt.slice(0, 10);
    const daysInStock = Math.max(0, daysBetween(updatedDay, refDate) ?? 0);
    const rank = perishabilityRank(item.foodId, item.where);
    const keeps = food?.keeps ?? null;
    const urgent = rank === 0 && (daysInStock >= 2 || (keeps === "d1-2" && daysInStock >= 1));
    const expiringSoon = (rank === 0 || rank === 1) && daysInStock >= 1;

    rows.push({
      foodId: item.foodId,
      name: food ? food.zh : item.foodId,
      grams: item.grams,
      where: item.where,
      keeps,
      daysInStock,
      rank,
      urgent,
      expiringSoon,
      updatedAt: item.updatedAt,
      ...(item.note ? { note: item.note } : {}),
    });
  }

  rows.sort(
    (a, b) =>
      a.rank - b.rank ||
      b.daysInStock - a.daysInStock ||
      b.grams - a.grams ||
      a.foodId.localeCompare(b.foodId),
  );
  return rows;
}

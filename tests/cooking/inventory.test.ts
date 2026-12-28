import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { holdUserSauces, toVirtualFood, type CustomDippingSauce } from "../../src/cooking/component/user-sauces";
import {
  carryoverFromStorage,
  defaultGramsForFood,
  defaultPlaceForFood,
  emptyInventory,
  inventoryToAutoHints,
  inventoryToHaveMap,
  parseInventory,
  type CookingInventory,
} from "../../src/cooking/inventory";
import {
  dryToPlannedGrams,
  findFoodCandidates,
  foodById,
  GENERIC_CATEGORY_ALIASES,
  isGenericCategoryQuery,
} from "../../src/cooking/nutrition/foods";
import type { ShoppingItem } from "../../src/cooking/plan/types";
import type { StoragePlan } from "../../src/cooking/planner/storage";
import { inventoryPath, loadContext, loadInventory, saveInventory } from "../../src/cooking/state";

describe("food naming and generic aliases", () => {
  test("chicken_tender.en is chicken tender", () => {
    const food = foodById("chicken_tender");
    expect(food).toBeDefined();
    expect(food!.en).toBe("chicken tender");
  });

  test("all GENERIC_CATEGORY_ALIASES target existing FOODS rows", () => {
    for (const [key, ids] of Object.entries(GENERIC_CATEGORY_ALIASES)) {
      expect(ids.length).toBeGreaterThan(0);
      for (const id of ids) {
        expect(foodById(id), `alias ${key} -> unknown food ${id}`).toBeDefined();
      }
    }
  });

  test("findFoodCandidates and isGenericCategoryQuery handle generic CN/EN pantry queries", () => {
    expect(isGenericCategoryQuery("醋")).toBe(true);
    expect(isGenericCategoryQuery("vinegar")).toBe(true);
    expect(findFoodCandidates("醋").map((f) => f.id)).toEqual(["rice_vinegar", "black_vinegar"]);

    expect(isGenericCategoryQuery("酱油")).toBe(true);
    expect(isGenericCategoryQuery("生抽")).toBe(true);
    expect(isGenericCategoryQuery("soy sauce")).toBe(true);
    expect(findFoodCandidates("酱油").map((f) => f.id)).toEqual(["reduced_salt_soy_sauce", "light_soy_sauce"]);
    expect(findFoodCandidates("soy sauce").map((f) => f.id)).toEqual(["reduced_salt_soy_sauce", "light_soy_sauce"]);

    expect(isGenericCategoryQuery("食用油")).toBe(true);
    expect(isGenericCategoryQuery("cooking oil")).toBe(true);
    expect(findFoodCandidates("食用油").map((f) => f.id)).toEqual(["olive_oil", "canola_oil", "peanut_oil"]);

    expect(isGenericCategoryQuery("大米")).toBe(false);
    expect(findFoodCandidates("大米").map((f) => f.id)).toEqual(["rice_cooked"]);
    expect(findFoodCandidates("rice").map((f) => f.id)).toEqual(["rice_cooked"]);

    expect(isGenericCategoryQuery("金枪鱼罐头")).toBe(false);
    expect(findFoodCandidates("金枪鱼罐头").map((f) => f.id)).toEqual(["canned_tuna_water"]);

    expect(isGenericCategoryQuery("鸡里脊")).toBe(false);
    expect(findFoodCandidates("鸡里脊").map((f) => f.id)).toEqual(["chicken_tender"]);
    expect(findFoodCandidates("鸡里脊肉").map((f) => f.id)).toEqual(["chicken_tender"]);
    expect(findFoodCandidates("鸡小胸").map((f) => f.id)).toEqual(["chicken_tender"]);

    // Exact id match takes precedence over generic aliases
    expect(findFoodCandidates("light_soy_sauce").map((f) => f.id)).toEqual(["light_soy_sauce"]);
  });
});

describe("dryToPlannedGrams", () => {
  test("converts boughtDry grains using pack yield ratio and keeps regular foods unchanged", () => {
    expect(dryToPlannedGrams("rice_cooked", 2000)).toBe(5600);
    expect(dryToPlannedGrams("brown_rice_cooked", 1000)).toBe(3000);
    expect(dryToPlannedGrams("chicken_breast", 500)).toBe(500);
    expect(dryToPlannedGrams("unknown_food", 123.4)).toBe(123);
  });
});

describe("inventory helpers", () => {
  const now = Date.UTC(2026, 0, 10, 8, 0, 0);
  const ts = new Date(now).toISOString();

  test("defaultPlaceForFood and defaultGramsForFood", () => {
    expect(defaultPlaceForFood(foodById("frozen_shrimp")!)).toBe("freezer");
    expect(defaultPlaceForFood(foodById("rice_cooked")!)).toBe("pantry");
    expect(defaultPlaceForFood(foodById("canned_tuna_water")!)).toBe("pantry");
    expect(defaultPlaceForFood(foodById("chicken_breast")!)).toBe("fridge");

    expect(defaultGramsForFood(foodById("rice_cooked")!)).toBe(1000);
    expect(defaultGramsForFood(foodById("chicken_breast")!)).toBe(500);
    expect(defaultGramsForFood(foodById("egg")!)).toBe(500);
  });

  test("inventoryToHaveMap converts dry items to planned grams and skips zero grams", () => {
    const inv: CookingInventory = {
      updatedAt: ts,
      items: {
        rice_cooked: { foodId: "rice_cooked", grams: 2000, where: "pantry", updatedAt: ts },
        brown_rice_cooked: { foodId: "brown_rice_cooked", grams: 1000, where: "pantry", updatedAt: ts },
        chicken_breast: { foodId: "chicken_breast", grams: 500, where: "fridge", updatedAt: ts },
        empty_item: { foodId: "carrot", grams: 0, where: "fridge", updatedAt: ts },
      },
    };
    expect(inventoryToHaveMap(inv)).toEqual({
      rice_cooked: 5600,
      brown_rice_cooked: 3000,
      chicken_breast: 500,
    });
  });

  test("inventoryToAutoHints extracts prefer/require proteins, raw batch weights, staples, and vegs", () => {
    const inv: CookingInventory = {
      updatedAt: ts,
      items: {
        chicken_breast: { foodId: "chicken_breast", grams: 500, where: "fridge", updatedAt: ts },
        chicken_tender: { foodId: "chicken_tender", grams: 500, where: "freezer", updatedAt: ts },
        canned_tuna_water: { foodId: "canned_tuna_water", grams: 300, where: "pantry", updatedAt: ts },
        rice_cooked: { foodId: "rice_cooked", grams: 2000, where: "pantry", updatedAt: ts },
        broccoli: { foodId: "broccoli", grams: 300, where: "fridge", updatedAt: ts },
      },
    };
    const hints = inventoryToAutoHints(inv, { foodBlocked: (id) => id === "broccoli" });
    expect(hints.preferProteins.sort()).toEqual(["canned_tuna_water", "chicken_breast", "chicken_tender"]);
    expect(hints.requireProteins.sort()).toEqual(["canned_tuna_water", "chicken_breast", "chicken_tender"]);
    expect(hints.inventoryProteins).toEqual({
      chicken_breast: 500,
      chicken_tender: 500,
      canned_tuna_water: 300,
    });
    expect(hints.raw).toEqual({
      chicken_breast: 500,
      chicken_tender: 500,
    });
    expect(hints.staples).toEqual(["rice_cooked"]);
    expect(hints.vegs).toEqual([]);
  });

  test("carryoverFromStorage handles freezer leftovers, pantry items, and repeated-call idempotency", () => {
    const storage: StoragePlan = {
      rice: null,
      containers: [],
      boxes: [],
      fridge: [],
      freezer: [{ kind: "rawLeftover", food: "chicken_breast", grams: 240.4, weeks: 4 }],
      cupboard: [],
      nights: [],
    };
    const shopping: ShoppingItem[] = [
      {
        name: "生抽",
        en: "soy sauce",
        qty: "1 瓶",
        category: "pantry",
        keeps: "pantry",
        foodId: "light_soy_sauce",
        grams: 500,
        freezeOnArrival: false,
        neededBy: "2026-01-10",
      },
      {
        name: "大米",
        en: "rice",
        qty: "1 袋",
        category: "grains",
        keeps: "d1-2",
        foodId: "rice_cooked",
        grams: 1000,
        freezeOnArrival: false,
        neededBy: "2026-01-10",
      },
      {
        name: "盐",
        en: "salt",
        qty: "家里已有",
        category: "pantry",
        keeps: "pantry",
        foodId: "salt",
        grams: 50,
        freezeOnArrival: false,
        neededBy: "2026-01-10",
        pack: { onHand: true },
      },
      {
        name: "西兰花",
        en: "broccoli",
        qty: "300 g",
        category: "produce",
        keeps: "d3-5",
        foodId: "broccoli",
        grams: 300,
        freezeOnArrival: false,
        neededBy: "2026-01-10",
      },
    ];

    const first = carryoverFromStorage(emptyInventory(now), storage, shopping, now);
    expect(first.added).toEqual([
      { foodId: "chicken_breast", grams: 240, where: "freezer" },
      { foodId: "light_soy_sauce", grams: 500, where: "pantry" },
      { foodId: "rice_cooked", grams: 1000, where: "pantry" },
    ]);
    expect(first.inventory.items.chicken_breast).toMatchObject({
      foodId: "chicken_breast",
      grams: 240,
      where: "freezer",
      note: "leftover from previous week",
    });
    expect(first.inventory.items.light_soy_sauce).toMatchObject({
      foodId: "light_soy_sauce",
      grams: 500,
      where: "pantry",
    });
    expect(first.inventory.items.rice_cooked).toMatchObject({
      foodId: "rice_cooked",
      grams: 1000,
      where: "pantry",
    });
    expect(first.inventory.items.salt).toBeUndefined();
    expect(first.inventory.items.broccoli).toBeUndefined();

    // Repeating with the same storage + shopping does not double-count or duplicate additions
    const second = carryoverFromStorage(first.inventory, storage, shopping, now + 60_000);
    expect(second.added).toEqual([]);
    expect(second.inventory.items.chicken_breast!.grams).toBe(240);
    expect(second.inventory.items.light_soy_sauce!.grams).toBe(500);
    expect(second.inventory.items.rice_cooked!.grams).toBe(1000);
  });

  test("parseInventory handles invalid input safely", () => {
    expect(parseInventory(null).items).toEqual({});
    const parsed = parseInventory({
      updatedAt: ts,
      items: {
        chicken_breast: { foodId: "chicken_breast", grams: 400.6, where: "fridge" },
        bad_grams: { foodId: "carrot", grams: -5, where: "fridge" },
        bad_place: { foodId: "frozen_shrimp", grams: 200, where: "attic" },
      },
    });
    expect(parsed.items.chicken_breast).toMatchObject({ foodId: "chicken_breast", grams: 401, where: "fridge" });
    expect(parsed.items.bad_grams).toBeUndefined();
    expect(parsed.items.frozen_shrimp).toMatchObject({ foodId: "frozen_shrimp", grams: 200, where: "freezer" });
  });

  test("state saveInventory/loadInventory/loadContext persist inventory.json", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hp-inv-"));
    try {
      expect(inventoryPath(dir)).toBe(join(dir, "cooking", "inventory.json"));
      const empty = await loadInventory(dir);
      expect(empty.items).toEqual({});

      const inv: CookingInventory = {
        updatedAt: ts,
        items: {
          chicken_tender: { foodId: "chicken_tender", grams: 500, where: "fridge", updatedAt: ts },
        },
      };
      await saveInventory(inv, dir);
      const loaded = await loadInventory(dir);
      expect(loaded.items.chicken_tender).toMatchObject({ foodId: "chicken_tender", grams: 500, where: "fridge" });

      const ctx = await loadContext(dir, now);
      expect(ctx.inventory.items.chicken_tender).toMatchObject({ foodId: "chicken_tender", grams: 500, where: "fridge" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("inventoryToAutoHints prioritizes custom dipping sauces then matching built-in pantry sauces", () => {
    const customSauce: CustomDippingSauce = {
      id: "custom_yuzu_dip",
      name: "柚子醋蘸汁",
      nameEn: "Yuzu Dip",
      servingG: 15,
      per100g: { kcal: 80, protein: 2, fat: 0, carbs: 16, sodium: 2000 },
      tags: [],
      createdAt: ts,
    };
    try {
      holdUserSauces([customSauce]);
      expect(foodById(toVirtualFood(customSauce).id)?.zh).toBe("柚子醋蘸汁");

      const inv: CookingInventory = {
        updatedAt: ts,
        items: {
          sesame_paste: { foodId: "sesame_paste", grams: 250, where: "pantry", updatedAt: ts },
          reduced_salt_soy_sauce: { foodId: "reduced_salt_soy_sauce", grams: 500, where: "pantry", updatedAt: ts },
          rice_vinegar: { foodId: "rice_vinegar", grams: 500, where: "pantry", updatedAt: ts },
          garlic_paste: { foodId: "garlic_paste", grams: 200, where: "pantry", updatedAt: ts },
        },
      };
      const hints = inventoryToAutoHints(inv, { foodBlocked: () => false });
      expect(hints.preferSauces[0]).toBe("custom_yuzu_dip");
      // sesame_soy has all 4 ingredients in inventory -> missing=0, matchedInv=4
      expect(hints.preferSauces).toContain("sesame_soy");
      expect(hints.preferSauces.indexOf("custom_yuzu_dip")).toBeLessThan(hints.preferSauces.indexOf("sesame_soy"));
      // Unmatched soy-based sauce missing multiple specialty pastes should not rank ahead of sesame_soy
      expect(hints.preferSauces.indexOf("sesame_soy")).toBeLessThan(
        hints.preferSauces.indexOf("chopped_chili_soy") === -1 ? 999 : hints.preferSauces.indexOf("chopped_chili_soy"),
      );
    } finally {
      holdUserSauces([]);
    }
  });
});

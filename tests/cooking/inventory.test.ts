import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BATCH_VEG_IDS, pickMethodForFood } from "../../src/cooking/component/catalog";
import { holdUserSauces, toVirtualFood, type CustomDippingSauce } from "../../src/cooking/component/user-sauces";
import {
  carryoverFromStorage,
  defaultGramsForFood,
  defaultPlaceForFood,
  emptyInventory,
  inventoryToAutoHints,
  inventoryToHaveMap,
  isCondimentOrOil,
  parseInventory,
  type CookingInventory,
} from "../../src/cooking/inventory";
import {
  deleteFoodOverride,
  foodOverridesPath,
  holdFoodLabelOverrides,
  kjToKcal,
  loadFoodOverrides,
  saveFoodOverride,
} from "../../src/cooking/nutrition/food-overrides";
import {
  builtInFoodById,
  dryToPlannedGrams,
  findFoodCandidates,
  FOODS,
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

  test("Wave 1 P3-1 missing foods, aliases, and wood_ear catalog entry", () => {
    expect(FOODS.length).toBeLessThanOrEqual(260);
    expect(BATCH_VEG_IDS).toContain("wood_ear");

    const woodEarRoute = pickMethodForFood("wood_ear", "veg");
    expect(woodEarRoute.method).toBe("boil");
    expect(woodEarRoute.device).toBe("stove");
    expect(woodEarRoute.zh).toContain("泡发");

    const woodEarMicro = pickMethodForFood("wood_ear", "veg", new Set(["microwave"]));
    expect(woodEarMicro.method).toBe("microwave");
    expect(woodEarMicro.device).toBe("microwave");

    expect(findFoodCandidates("红菜椒").map((f) => f.id)).toEqual(["red_bell_pepper"]);
    expect(findFoodCandidates("红甜椒").map((f) => f.id)).toEqual(["red_bell_pepper"]);
    expect(findFoodCandidates("鸡肉丁").map((f) => f.id)).toEqual(["chicken_breast", "chicken_thigh"]);
    expect(findFoodCandidates("鸡丁").map((f) => f.id)).toEqual(["chicken_breast", "chicken_thigh"]);
    expect(findFoodCandidates("鸡胸肉丁").map((f) => f.id)).toEqual(["chicken_breast"]);
    expect(findFoodCandidates("鸡腿肉丁").map((f) => f.id)).toEqual(["chicken_thigh"]);
    expect(findFoodCandidates("干黑豆").map((f) => f.id)).toEqual(["black_soybean_dry"]);
    expect(findFoodCandidates("干黑豆")[0]!.id).not.toBe("canned_black_beans");
    expect(findFoodCandidates("黑豆（干）").map((f) => f.id)).toEqual(["black_soybean_dry"]);
    expect(findFoodCandidates("黑豆干").map((f) => f.id)).toEqual(["black_soybean_dry"]);
    expect(findFoodCandidates("生黑豆").map((f) => f.id)).toEqual(["black_soybean_dry"]);
    expect(findFoodCandidates("干黄豆").map((f) => f.id)).toEqual(["soybean_dry"]);
    expect(findFoodCandidates("干木耳").map((f) => f.id)).toEqual(["wood_ear"]);
    expect(findFoodCandidates("水发木耳").map((f) => f.id)).toEqual(["wood_ear"]);
  });
});

describe("food label overrides (P3-3)", () => {
  const now = Date.UTC(2026, 0, 10, 8, 0, 0);

  test("kjToKcal converts kJ to kcal rounded to 1 decimal", () => {
    expect(kjToKcal(377)).toBe(90.1);
    expect(kjToKcal(0)).toBe(0);
  });

  test("saveFoodOverride, loadFoodOverrides, loadContext, and deleteFoodOverride update and restore foodById", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hp-food-ov-"));
    try {
      const builtIn = builtInFoodById("canned_tuna_water")!;
      expect(builtIn).toBeDefined();
      const origKcal = builtIn.kcal;
      const origSodium = builtIn.sodium;

      expect(foodOverridesPath(dir)).toBe(join(dir, "cooking", "food-overrides.json"));

      const bad = await saveFoodOverride("not_a_real_food", { kcal: 100 }, dir, now);
      expect(bad.ok).toBe(false);

      const saved = await saveFoodOverride(
        "canned_tuna_water",
        { kcal: kjToKcal(377), sodium: 188, note: "Local can label" },
        dir,
        now,
      );
      expect(saved.ok).toBe(true);
      expect(foodById("canned_tuna_water")?.kcal).toBe(90.1);
      expect(foodById("canned_tuna_water")?.sodium).toBe(188);
      expect(foodById("canned_tuna_water")?.source).toEqual({ kind: "label", note: "Local can label" });
      // Built-in record stays untouched
      expect(builtInFoodById("canned_tuna_water")?.kcal).toBe(origKcal);
      expect(builtInFoodById("canned_tuna_water")?.sodium).toBe(origSodium);

      // Clear runtime cache and reload via loadFoodOverrides / loadContext
      holdFoodLabelOverrides({});
      expect(foodById("canned_tuna_water")?.kcal).toBe(origKcal);

      await loadFoodOverrides(dir);
      expect(foodById("canned_tuna_water")?.kcal).toBe(90.1);
      expect(foodById("canned_tuna_water")?.sodium).toBe(188);

      holdFoodLabelOverrides({});
      await loadContext(dir, now);
      expect(foodById("canned_tuna_water")?.kcal).toBe(90.1);
      expect(foodById("canned_tuna_water")?.sodium).toBe(188);

      const removed = await deleteFoodOverride("canned_tuna_water", dir);
      expect(removed.ok).toBe(true);
      expect(foodById("canned_tuna_water")?.kcal).toBe(origKcal);
      expect(foodById("canned_tuna_water")?.sodium).toBe(origSodium);
    } finally {
      holdFoodLabelOverrides({});
      rmSync(dir, { recursive: true, force: true });
    }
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

  test("inventoryToAutoHints splits animal meat/seafood from non-meat supplements, skips dry beans & excludeFromMain, and ignores tiny scraps", () => {
    const inv: CookingInventory = {
      updatedAt: ts,
      items: {
        chicken_breast: { foodId: "chicken_breast", grams: 360, where: "fridge", updatedAt: ts },
        chicken_tender: { foodId: "chicken_tender", grams: 500, where: "freezer", updatedAt: ts },
        chicken_thigh: { foodId: "chicken_thigh", grams: 50, where: "fridge", updatedAt: ts },
        canned_tuna_water: { foodId: "canned_tuna_water", grams: 420, where: "pantry", updatedAt: ts },
        frozen_shrimp: { foodId: "frozen_shrimp", grams: 150, where: "freezer", updatedAt: ts },
        pork_tenderloin: { foodId: "pork_tenderloin", grams: 300, where: "fridge", excludeFromMain: true, updatedAt: ts },
        firm_tofu: { foodId: "firm_tofu", grams: 400, where: "fridge", updatedAt: ts },
        egg: { foodId: "egg", grams: 150, where: "fridge", updatedAt: ts },
        canned_black_beans: { foodId: "canned_black_beans", grams: 400, where: "pantry", updatedAt: ts },
        black_soybean_dry: { foodId: "black_soybean_dry", grams: 400, where: "pantry", updatedAt: ts },
        soybean_dry: { foodId: "soybean_dry", grams: 400, where: "pantry", updatedAt: ts },
        rice_cooked: { foodId: "rice_cooked", grams: 2000, where: "pantry", updatedAt: ts },
        broccoli: { foodId: "broccoli", grams: 300, where: "fridge", updatedAt: ts },
      },
    };
    const hints = inventoryToAutoHints(inv, { foodBlocked: (id) => id === "broccoli" });
    // Tiny scrap chicken_thigh 50g (< minG=80) is in inventoryProteins only, NOT prefer/require/raw.
    // pork_tenderloin has excludeFromMain=true so skipped completely from protein hints.
    // Non-meat proteins go to supplementProteins only. Dry beans are not in catalog protein.
    expect(hints.preferProteins.sort()).toEqual(["canned_tuna_water", "chicken_breast", "chicken_tender", "frozen_shrimp"]);
    expect(hints.requireProteins.sort()).toEqual(["canned_tuna_water", "chicken_breast", "chicken_tender", "frozen_shrimp"]);
    expect(hints.supplementProteins.sort()).toEqual(["canned_black_beans", "egg", "firm_tofu"]);
    expect(hints.inventoryProteins).toEqual({
      chicken_breast: 360,
      chicken_tender: 500,
      chicken_thigh: 50,
      canned_tuna_water: 420,
      frozen_shrimp: 150,
    });
    expect(hints.raw).toEqual({
      chicken_breast: 360,
      chicken_tender: 500,
    });
    expect(hints.staples).toEqual(["rice_cooked"]);
    expect(hints.vegs).toEqual([]);
    expect(hints.inventoryVegs).toEqual({});
  });

  test("inventoryToAutoHints returns inventoryVegs >= 60g and sorts vegs by short shelf life then grams desc", () => {
    const inv: CookingInventory = {
      updatedAt: ts,
      items: {
        carrot: { foodId: "carrot", grams: 400, where: "fridge", updatedAt: ts },
        red_bell_pepper: { foodId: "red_bell_pepper", grams: 120, where: "fridge", updatedAt: ts },
        tomato: { foodId: "tomato", grams: 120, where: "fridge", updatedAt: ts },
        pak_choi_white: { foodId: "pak_choi_white", grams: 500, where: "fridge", updatedAt: ts },
        cucumber: { foodId: "cucumber", grams: 50, where: "fridge", updatedAt: ts },
        broccoli: { foodId: "broccoli", grams: 300, where: "fridge", updatedAt: ts },
      },
    };
    const hints = inventoryToAutoHints(inv, { foodBlocked: (id) => id === "broccoli" });
    expect(hints.inventoryVegs).toEqual({
      carrot: 400,
      red_bell_pepper: 120,
      tomato: 120,
      pak_choi_white: 500,
    });
    // d1-2 (pak_choi_white) -> d3-5 (tomato) -> w1 (red_bell_pepper) -> w2plus (carrot)
    expect(hints.vegs).toEqual(["pak_choi_white", "tomato", "red_bell_pepper", "carrot"]);
  });

  test("parseInventory preserves excludeFromMain boolean", () => {
    const parsed = parseInventory({
      updatedAt: ts,
      items: {
        firm_tofu: { foodId: "firm_tofu", grams: 400, where: "fridge", excludeFromMain: true },
        chicken_breast: { foodId: "chicken_breast", grams: 360, where: "fridge", excludeFromMain: false },
      },
    });
    expect(parsed.items.firm_tofu?.excludeFromMain).toBe(true);
    expect(parsed.items.chicken_breast?.excludeFromMain).toBeUndefined();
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
    expect(parsed.items.chicken_breast!.source).toBeUndefined();
    expect(parsed.items.bad_grams).toBeUndefined();
    expect(parsed.items.frozen_shrimp).toMatchObject({ foodId: "frozen_shrimp", grams: 200, where: "freezer" });
  });

  test("InventoryItem.source parsing, isCondimentOrOil, and sufficient semantics in inventoryToHaveMap (P3-2)", () => {
    const parsed = parseInventory({
      updatedAt: ts,
      items: {
        chicken_breast: { foodId: "chicken_breast", grams: 450, where: "fridge", source: "measured" },
        broccoli: { foodId: "broccoli", grams: 300, where: "fridge", source: "estimated" },
        light_soy_sauce: { foodId: "light_soy_sauce", grams: 100, where: "pantry", source: "sufficient" },
        olive_oil: { foodId: "olive_oil", grams: 200, where: "pantry" },
        salt: { foodId: "salt", grams: 50, where: "pantry", source: "measured" },
        rice_cooked: { foodId: "rice_cooked", grams: 1000, where: "pantry", source: "bad_source" },
        canned_tuna_water: { foodId: "canned_tuna_water", grams: 240, where: "pantry", source: "measured" },
        empty_oil: { foodId: "canola_oil", grams: 0, where: "pantry", source: "sufficient" },
      },
    });
    expect(parsed.items.chicken_breast?.source).toBe("measured");
    expect(parsed.items.broccoli?.source).toBe("estimated");
    expect(parsed.items.light_soy_sauce?.source).toBe("sufficient");
    expect(parsed.items.olive_oil?.source).toBeUndefined();
    expect(parsed.items.rice_cooked?.source).toBeUndefined();

    expect(isCondimentOrOil(foodById("light_soy_sauce")!)).toBe(true);
    expect(isCondimentOrOil(foodById("olive_oil")!)).toBe(true);
    expect(isCondimentOrOil(foodById("salt")!)).toBe(true);
    expect(isCondimentOrOil(foodById("chicken_breast")!)).toBe(false);
    expect(isCondimentOrOil(foodById("rice_cooked")!)).toBe(false);
    expect(isCondimentOrOil(foodById("canned_tuna_water")!)).toBe(false);

    expect(inventoryToHaveMap(parsed)).toEqual({
      chicken_breast: 450,
      broccoli: 300,
      light_soy_sauce: 5000,
      olive_oil: 5000,
      salt: 5000,
      rice_cooked: 2800,
      canned_tuna_water: 240,
    });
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

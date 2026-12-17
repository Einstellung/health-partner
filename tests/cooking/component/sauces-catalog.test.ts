import { describe, expect, test } from "bun:test";
import {
  BATCH_PROTEIN_IDS,
  BATCH_STAPLE_IDS,
  BATCH_VEG_IDS,
  canBatchFood,
  canUseComponentFood,
  FRESH_PROTEIN_IDS,
  FRESH_STAPLE_IDS,
  FRESH_VEG_IDS,
  listCatalogFoods,
  pickMethodForFood,
  prepMeasureGrams,
} from "../../../src/cooking/component/catalog";
import { DIPPING_SAUCES, sauceBlocked, sauceById, sauceTotals } from "../../../src/cooking/component/sauces";
import { DEFAULT_KITCHEN } from "../../../src/cooking/dishes/types";
import { dislikeKnown, dislikeTag, foodById, foodsNamed } from "../../../src/cooking/nutrition/foods";
import { planLibrary } from "../../../src/cooking/planner/library";
import { PROFILE } from "../planner/fixture";

describe("component dipping sauces & catalog", () => {
  test("all 10 dipping sauces use valid built-in foods and stay <= 500mg sodium", () => {
    expect(DIPPING_SAUCES.length).toBe(10);
    for (const s of DIPPING_SAUCES) {
      expect(sauceById(s.id)?.id).toBe(s.id);
      for (const l of s.lines) {
        const f = foodById(l.food);
        expect(f).toBeDefined();
        expect(l.grams).toBeGreaterThan(0);
      }
      const t = sauceTotals(s);
      expect(t.sodium).toBeLessThanOrEqual(500);
    }
  });

  test("dislikes filter sauces cleanly (spicy, soy, gluten)", () => {
    const noSpicy = planLibrary({ ...PROFILE, dislikes: ["spicy"] });
    const noSoy = planLibrary({ ...PROFILE, dislikes: ["soy"] });
    const allowedNoSpicy = DIPPING_SAUCES.filter((s) => sauceBlocked(s, noSpicy) === null).map((s) => s.id);
    const allowedNoSoy = DIPPING_SAUCES.filter((s) => sauceBlocked(s, noSoy) === null).map((s) => s.id);
    expect(allowedNoSpicy).not.toContain("sichuan_chili_oil");
    expect(allowedNoSpicy).toContain("black_pepper_garlic");
    expect(allowedNoSoy).toContain("black_pepper_garlic");
    expect(allowedNoSoy).toContain("lemon_herb_olive");
  });

  test("all catalog foods exist in FOODS and every food has a DEFAULT_KITCHEN cooking route", () => {
    const defaultKitchen = new Set(DEFAULT_KITCHEN);
    for (const [kind, ids] of [
      ["protein", [...BATCH_PROTEIN_IDS, ...FRESH_PROTEIN_IDS]],
      ["staple", [...BATCH_STAPLE_IDS, ...FRESH_STAPLE_IDS]],
      ["veg", [...BATCH_VEG_IDS, ...FRESH_VEG_IDS]],
    ] as const) {
      for (const id of ids) {
        expect(foodById(id)).toBeDefined();
        const route = pickMethodForFood(id, kind, defaultKitchen);
        expect(route.device === "counter" || defaultKitchen.has(route.device)).toBe(true);
      }
    }
  });

  test("seafood, thin-sliced beef, and leafy greens are rejected from fridge batches", () => {
    expect(canBatchFood("frozen_shrimp", "protein").ok).toBe(false);
    expect(canBatchFood("salmon", "protein").ok).toBe(false);
    expect(canBatchFood("beef_hotpot_slices", "protein").ok).toBe(false);
    expect(canBatchFood("spinach", "veg").ok).toBe(false);
    expect(canBatchFood("bok_choy", "veg").ok).toBe(false);
    expect(canBatchFood("frozen_broccoli", "veg").ok).toBe(false);

    expect(canBatchFood("beef_shank_raw", "protein").ok).toBe(true);
    expect(canBatchFood("chicken_breast", "protein").ok).toBe(true);
    expect(canBatchFood("potato", "staple").ok).toBe(true);
    expect(canBatchFood("carrot", "veg").ok).toBe(true);
  });

  test("listCatalogFoods respects dislikes", () => {
    const lib = planLibrary({ ...PROFILE, dislikes: ["seafood", "beef"] });
    const rows = listCatalogFoods(lib, "protein");
    expect(rows.some((r) => r.food.id === "frozen_shrimp")).toBe(false);
    expect(rows.some((r) => r.food.id === "beef_shank_raw")).toBe(false);
    expect(rows.some((r) => r.food.id === "chicken_thigh")).toBe(true);
  });

  test("strict catalog rejects uncataloged foods (milk, dry kidney beans) in both batch and fresh modes", () => {
    expect(canBatchFood("low_fat_milk", "protein").ok).toBe(false);
    expect(canUseComponentFood("low_fat_milk", "protein", "fresh").ok).toBe(false);
    expect(canBatchFood("soybean_dry", "protein").ok).toBe(false);
    expect(canUseComponentFood("soybean_dry", "protein", "fresh").ok).toBe(false);
  });

  test("prepMeasureGrams converts cooked rice target into dry grain prep weight", () => {
    const m = prepMeasureGrams("brown_rice_cooked", 1560);
    expect(m.basis).toBe("dry_for_cooked");
    expect(m.prepGrams).toBe(520);
    expect(m.cookedGrams).toBe(1560);
  });

  test("Chinese spoken aliases resolve dislikes properly (鸡腿, 海鲜)", () => {
    expect(dislikeKnown("鸡腿")).toBe(true);
    expect(foodsNamed("鸡腿").some((f) => f.id === "chicken_thigh")).toBe(true);
    expect(dislikeTag("海鲜")).toBe("seafood");
    expect(dislikeKnown("海鲜")).toBe(true);
  });
});

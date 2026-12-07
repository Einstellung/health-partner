// The docs/671 columns on the food table: sodium, added sugar, protein
// category, not-freezable and grams per piece, and the compound seasonings.

import { describe, expect, test } from "bun:test";
import { ADDED_SUGAR_G, AROMATIC, DEEP_COLOR, NOT_FREEZABLE, PIECE_G, PROTEIN_CATEGORY, SODIUM_MG } from "../../../src/cooking/nutrition/food-columns";
import { FOOD_TABLE } from "../../../src/cooking/nutrition/food-table";
import { FOODS, PROTEIN_CATEGORIES, foodById, isProduce } from "../../../src/cooking/nutrition/foods";
import { ADDED_FOODS } from "../../../src/cooking/nutrition/added-foods";
import { COMPOUND_SEASONINGS } from "../../../src/cooking/nutrition/seasonings";

const ids = new Set(FOODS.map((f) => f.id));

describe("food table columns", () => {
  test("every row has sodium and added sugar", () => {
    const missing = FOODS.filter((f) => !Number.isFinite(f.sodium) || !Number.isFinite(f.addedSugar)).map((f) => f.id);
    expect(missing).toEqual([]);
    for (const f of FOODS) {
      expect(f.sodium!, f.id).toBeGreaterThanOrEqual(0);
      expect(f.addedSugar!, f.id).toBeGreaterThanOrEqual(0);
      expect(f.addedSugar!, f.id).toBeLessThanOrEqual(f.carbs + 0.01);
    }
  });

  test("the overlay maps name only real rows, and every generated row has sodium", () => {
    for (const m of [SODIUM_MG, ADDED_SUGAR_G, PROTEIN_CATEGORY, PIECE_G]) {
      for (const id of Object.keys(m)) expect(ids.has(id), id).toBe(true);
    }
    for (const id of NOT_FREEZABLE) expect(ids.has(id), id).toBe(true);
    const unsourced = FOOD_TABLE.filter((f) => SODIUM_MG[f.id] == null).map((f) => f.id);
    expect(unsourced).toEqual([]);
  });

  test("a sodium figure from another record names it", () => {
    expect(foodById("light_soy_sauce")?.sodium).toBe(4997);
    expect(foodById("light_soy_sauce")?.sodiumSource).toBeUndefined();
    expect(foodById("olive_oil")?.sodiumSource).toMatchObject({ kind: "usda", fdcId: 171413 });
    expect(foodById("whole_wheat_bun")?.sodiumSource).toMatchObject({ kind: "tw", code: "R2400201" });
  });

  test("every seasoning row has an added-sugar entry; whole foods count 0", () => {
    for (const f of FOOD_TABLE.filter((x) => x.roles.includes("sauce"))) {
      expect(ADDED_SUGAR_G[f.id], f.id).toBeDefined();
    }
    expect(foodById("chicken_breast")?.addedSugar).toBe(0);
    expect(foodById("apple")?.addedSugar).toBe(0);
    expect(foodById("honey")?.addedSugar).toBe(79.6);
  });

  test("every protein food has a protein category", () => {
    const missing = FOODS.filter((f) => f.roles.includes("protein") && !f.proteinCategory).map((f) => f.id);
    expect(missing).toEqual([]);
    for (const f of FOODS) if (f.proteinCategory) expect(PROTEIN_CATEGORIES).toContain(f.proteinCategory);
    expect(foodById("chicken_thigh")?.proteinCategory).toBe("poultry");
    expect(foodById("lean_beef")?.proteinCategory).toBe("meat");
    expect(foodById("cod")?.proteinCategory).toBe("seafood");
    expect(foodById("tea_egg")?.proteinCategory).toBe("egg");
    expect(foodById("firm_tofu")?.proteinCategory).toBe("soy");
    expect(foodById("greek_yogurt")?.proteinCategory).toBe("dairy");
    expect(foodById("canned_chickpeas")?.proteinCategory).toBe("legume");
  });

  test("not freezable covers the docs/671 list", () => {
    for (const id of ["egg", "firm_tofu", "soft_tofu", "potato", "spinach", "bok_choy"]) {
      expect(foodById(id)?.noFreeze, id).toBe(true);
    }
    expect(foodById("chicken_breast")?.noFreeze).toBeUndefined();
    expect(foodById("frozen_tofu")?.noFreeze).toBeUndefined();
  });

  test("deep-coloured vegetables: dark green, red, orange and purple", () => {
    for (const id of ["spinach", "frozen_spinach", "bok_choy", "frozen_broccoli", "romaine", "frozen_green_beans", "tomato", "cherry_tomato", "carrot", "red_bell_pepper", "pumpkin", "red_cabbage", "green_pepper"]) {
      expect(foodById(id)?.deepColor, id).toBe(true);
    }
    for (const id of ["cabbage", "cucumber", "zucchini", "napa_cabbage", "button_mushroom", "yellow_bell_pepper", "frozen_peas", "crushed_tomatoes"]) {
      expect(foodById(id)?.deepColor, id).toBeUndefined();
    }
    for (const id of DEEP_COLOR) {
      expect(foodById(id)?.roles, id).toContain("veg");
      expect(AROMATIC.has(id), id).toBe(false);
    }
  });

  test("aromatics and sauce bases are veg lines that do not count as vegetables eaten", () => {
    for (const id of ["onion", "red_onion", "garlic", "ginger", "scallion", "crushed_tomatoes"]) {
      expect(foodById(id)?.aromatic, id).toBe(true);
    }
    for (const id of ["tomato", "carrot", "celery", "cabbage", "bok_choy"]) expect(foodById(id)?.aromatic, id).toBeUndefined();
    for (const id of AROMATIC) expect(foodById(id)?.roles, id).toContain("veg");
  });

  test("piece weights are on produce, staples and citrus only and leave unit alone", () => {
    for (const f of FOODS.filter((x) => x.piece)) {
      expect(isProduce(f) || f.roles.includes("staple") || f.category === "produce", f.id).toBe(true);
      expect(f.piece!.grams, f.id).toBeGreaterThan(0);
      expect(f.unit, f.id).toBeUndefined();
    }
    expect(foodById("apple")?.piece).toEqual({ grams: 182, label: "个" });
    expect(foodById("onion")?.piece).toEqual({ grams: 110, label: "个" });
  });
});

describe("compound seasonings", () => {
  const WANT = [
    "garlic_powder",
    "garlic_paste",
    "ginger_paste",
    "ground_ginger",
    "curry_roux",
    "curry_powder",
    "gochujang",
    "miso",
    "doubanjiang",
    "oyster_sauce",
    "light_soy_sauce",
    "reduced_salt_soy_sauce",
    "teriyaki_sauce",
    "taco_seasoning",
    "fajita_seasoning",
    "italian_seasoning",
    "lemon_pepper_seasoning",
    "smoked_paprika",
    "zaatar",
    "harissa",
    "pesto",
    "cajun_seasoning",
    "five_spice_powder",
    "ground_cumin",
    "chili_crisp",
  ];

  test("the spread across cuisines is in the table", () => {
    for (const id of WANT) expect(foodById(id), id).toBeDefined();
  });

  test("each added row is a pantry seasoning that cites its label or record", () => {
    for (const f of COMPOUND_SEASONINGS) {
      expect(f.roles, f.id).toContain("sauce");
      expect(f.category, f.id).toBe("pantry");
      expect(f.sodium, f.id).toBeDefined();
      expect(f.addedSugar, f.id).toBeDefined();
      const s = f.source;
      if (s.kind === "label") expect(s.note, f.id).toMatch(/Open Food Facts \d+/);
    }
  });

  test("the reduced-salt soy sauce has less sodium than the plain one", () => {
    expect(foodById("reduced_salt_soy_sauce")!.sodium!).toBeLessThan(foodById("light_soy_sauce")!.sodium!);
  });
});

describe("foods added for the dish library", () => {
  test("each cites its record and carries the docs/671 columns", () => {
    for (const f of ADDED_FOODS) {
      expect(foodById(f.id), f.id).toBeDefined();
      expect(Number.isFinite(f.sodium), f.id).toBe(true);
      expect(Number.isFinite(f.addedSugar), f.id).toBe(true);
      const s = f.source;
      if (s.kind === "usda") expect(s.dataset, f.id).toBe("SR Legacy");
      else if (s.kind === "tw") expect(s.code, f.id).toMatch(/^[A-Z]\d{7}$/);
      else expect(s.kind === "label" && /Open Food Facts \d+|USDA FDC Branded \d+/.test(s.note), f.id).toBe(true);
      if (f.roles.includes("protein")) expect(f.proteinCategory, f.id).toBeDefined();
    }
  });

  test("sodium per 100 g as the records give it", () => {
    const want: Record<string, number> = {
      salt: 38758,
      lemon: 2,
      lime: 2,
      light_coconut_milk: 40,
      crushed_tomatoes: 186,
      low_sodium_stock: 30,
      stock_paste: 8667,
      red_lentils_dry: 7,
      lentils_dry: 6,
      chickpeas_dry: 24,
      kidney_beans_dry: 24,
      feta: 1139,
      corn_tortilla: 45,
      breadcrumbs: 732,
      sesame_seeds: 11,
      coriander: 46,
      parsley: 56,
      basil: 4,
      dill: 61,
      mint: 30,
      cornstarch: 9,
      black_soybean_dry: 4,
      adzuki_beans_dry: 1,
      red_dates_dried: 5,
      basa_fillet: 27,
    };
    expect(ADDED_FOODS.map((f) => f.id).sort()).toEqual(Object.keys(want).sort());
    for (const [id, mg] of Object.entries(want)) expect(foodById(id)?.sodium, id).toBe(mg);
  });

  test("protein category, added sugar, pieces and packs", () => {
    expect(foodById("red_lentils_dry")?.proteinCategory).toBe("legume");
    expect(foodById("lentils_dry")?.proteinCategory).toBe("legume");
    expect(foodById("chickpeas_dry")?.proteinCategory).toBe("legume");
    expect(foodById("kidney_beans_dry")?.proteinCategory).toBe("legume");
    expect(foodById("feta")?.proteinCategory).toBe("dairy");
    expect(foodById("breadcrumbs")?.addedSugar).toBe(6.2);
    expect(foodById("light_coconut_milk")?.addedSugar).toBe(0.8);
    for (const id of ["salt", "lemon", "lime", "crushed_tomatoes", "coriander", "basil"]) {
      expect(foodById(id)?.addedSugar, id).toBe(0);
    }
    expect(foodById("basa_fillet")?.proteinCategory).toBe("seafood");
    expect(foodById("lemon")?.piece).toEqual({ grams: 84, label: "个" });
    expect(foodById("lime")?.piece).toEqual({ grams: 67, label: "个" });
    expect(foodById("corn_tortilla")?.piece).toEqual({ grams: 24, label: "张" });
  });

  test("roles fit the lines they are meant for", () => {
    // Salt, citrus, stock, coconut milk, breadcrumbs and herbs season or top a dish.
    const seasoning = [
      "salt",
      "lemon",
      "lime",
      "low_sodium_stock",
      "stock_paste",
      "light_coconut_milk",
      "breadcrumbs",
      "coriander",
      "parsley",
      "basil",
      "dill",
      "mint",
    ];
    for (const id of seasoning) expect(foodById(id)?.roles, id).toEqual(["sauce"]);
    expect(foodById("crushed_tomatoes")?.roles).toEqual(["veg"]);
    expect(foodById("corn_tortilla")?.roles).toEqual(["staple"]);
    expect(foodById("feta")?.roles).toEqual(["dairy", "fat"]);
    expect(foodById("sesame_seeds")?.roles).toEqual(["fat"]);
    expect(foodById("lentils_dry")?.roles).toEqual(["protein", "staple"]);
    for (const id of ["chickpeas_dry", "kidney_beans_dry"]) {
      const f = foodById(id)!;
      expect(f.roles, id).toEqual(["protein", "staple"]);
      expect(f.category, id).toBe("pantry");
      expect(f.keeps, id).toBe("pantry");
    }
    expect(foodById("cornstarch")?.roles).toEqual(["sauce"]);
    expect(foodById("red_dates_dried")?.roles).toEqual(["fruit"]);
  });

  test("dry chickpeas and kidney beans are the USDA raw records, with no added sugar", () => {
    const c = foodById("chickpeas_dry")!;
    expect([c.kcal, c.protein, c.fat, c.carbs]).toEqual([378, 20.5, 6.0, 63.0]);
    expect(c.source).toMatchObject({ kind: "usda", fdcId: 173756, dataset: "SR Legacy" });
    const k = foodById("kidney_beans_dry")!;
    expect([k.kcal, k.protein, k.fat, k.carbs]).toEqual([333, 23.6, 0.8, 60.0]);
    expect(k.source).toMatchObject({ kind: "usda", fdcId: 175193, dataset: "SR Legacy" });
    for (const f of [c, k]) {
      expect(f.addedSugar).toBe(0);
      expect(f.tags).toEqual([]);
    }
  });

  test("the stock paste is a long-keeping jar, so an opened one never spoils half used", () => {
    const f = foodById("stock_paste")!;
    expect(f.keeps).toBe("pantry");
    expect(f.category).toBe("pantry");
    expect(f.roles).toEqual(["sauce"]);
    expect(f.zh).toBe("浓缩高汤膏");
    expect(f.aliases).toEqual(expect.arrayContaining(["浓汤膏", "高汤膏", "浓汤宝", "bouillon paste"]));
    expect(f.source).toMatchObject({ kind: "label" });
    // Far saltier per gram than the carton stock it replaced.
    expect(f.sodium!).toBeGreaterThan(foodById("low_sodium_stock")!.sodium! * 100);
  });

  test("the soy milk beans, cornstarch and dried red dates cite their records", () => {
    expect(foodById("black_soybean_dry")?.source).toEqual({ kind: "tw", code: "H0605101", name: "青仁黑豆" });
    expect(foodById("adzuki_beans_dry")?.source).toEqual({ kind: "tw", code: "H0405101", name: "紅豆" });
    expect(foodById("cornstarch")?.source).toMatchObject({ kind: "usda", fdcId: 169698 });
    expect(foodById("red_dates_dried")?.source).toMatchObject({ kind: "usda", fdcId: 168152 });
    // Black soybeans count with the soy products, adzuki beans with the pulses.
    expect(foodById("black_soybean_dry")?.proteinCategory).toBe("soy");
    expect(foodById("adzuki_beans_dry")?.proteinCategory).toBe("legume");
    expect(foodById("sesame_seeds")?.aliases).toContain("黑芝麻");
  });
});

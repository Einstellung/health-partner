import { totals, type Totals } from "../dishes/serving";
import type { DishIngredient } from "../dishes/types";
import { foodById } from "../nutrition/foods";
import type { PlanLibrary } from "../planner/library";
import type { DippingSauce, SauceLine } from "./types";

export const DIPPING_SAUCES: readonly DippingSauce[] = [
  {
    id: "chopped_chili_soy",
    name: "剁椒蒜蓉汁",
    nameEn: "Chopped Chili & Garlic Soy",
    note: "经典小红书成分餐万能蘸水：剁椒蒜辣鲜香配香油。",
    noteEn: "Classic chili-garlic soy dip with toasted sesame oil.",
    lines: [
      { food: "garlic_chili_sauce", grams: 5, role: "seasoning", flavor: "salinity" },
      { food: "garlic_paste", grams: 3, role: "seasoning", flavor: "aroma" },
      { food: "reduced_salt_soy_sauce", grams: 4, role: "seasoning", flavor: "salinity" },
      { food: "rice_vinegar", grams: 8, role: "seasoning", flavor: "acid" },
      { food: "sesame_oil", grams: 5, role: "oil", flavor: "fat" },
    ],
  },
  {
    id: "sesame_soy",
    name: "芝麻酱拌汁",
    nameEn: "Sesame Soy Dressing",
    note: "浓郁芝麻酱配薄盐酱油与米醋，富含健康脂肪且补钙。",
    noteEn: "Rich sesame paste with reduced-salt soy, rice vinegar, and garlic.",
    lines: [
      { food: "sesame_paste", grams: 15, role: "oil", flavor: "fat" },
      { food: "reduced_salt_soy_sauce", grams: 6, role: "seasoning", flavor: "salinity" },
      { food: "rice_vinegar", grams: 6, role: "seasoning", flavor: "acid" },
      { food: "garlic_paste", grams: 3, role: "seasoning", flavor: "aroma" },
    ],
  },
  {
    id: "thai_lime_chili",
    name: "泰式青柠酸辣汁",
    nameEn: "Thai Lime Chili Dip",
    note: "青柠提酸解腻，极配白灼虾仁、鸡胸与清蒸蔬菜。",
    noteEn: "Bright lime and chili soy dip, ideal for shrimp and steamed greens.",
    lines: [
      { food: "lime", grams: 12, role: "seasoning", flavor: "acid" },
      { food: "reduced_salt_soy_sauce", grams: 5, role: "seasoning", flavor: "salinity" },
      { food: "chili_sauce", grams: 4, role: "seasoning", flavor: "salinity" },
      { food: "garlic_paste", grams: 3, role: "seasoning", flavor: "aroma" },
    ],
  },
  {
    id: "teriyaki_ginger",
    name: "姜香照烧汁",
    nameEn: "Ginger Teriyaki Glaze",
    note: "微甜咸鲜带姜香，适合鸡肉、三文鱼与烤根茎蔬菜。",
    noteEn: "Sweet-savory teriyaki glaze balanced with ginger, vinegar, and sesame.",
    lines: [
      { food: "teriyaki_sauce", grams: 10, role: "seasoning", flavor: "salinity" },
      { food: "ginger_paste", grams: 3, role: "seasoning", flavor: "aroma" },
      { food: "rice_vinegar", grams: 4, role: "seasoning", flavor: "acid" },
      { food: "sesame_seeds", grams: 4, role: "topping", flavor: "texture" },
    ],
  },
  {
    id: "black_pepper_garlic",
    name: "蒜香黑椒油醋汁",
    nameEn: "Garlic Black Pepper Vinaigrette",
    note: "无大豆无麸质不辣，橄榄油与香醋托出肉香。",
    noteEn: "Soy-free, gluten-free, non-spicy olive oil & black pepper vinaigrette.",
    lines: [
      { food: "olive_oil", grams: 6, role: "oil", flavor: "fat" },
      { food: "black_vinegar", grams: 8, role: "seasoning", flavor: "acid" },
      { food: "garlic_paste", grams: 4, role: "seasoning", flavor: "aroma" },
      { food: "ground_black_pepper", grams: 1, role: "seasoning", flavor: "aroma" },
      { food: "salt", grams: 0.5, role: "seasoning", flavor: "salinity" },
    ],
  },
  {
    id: "sichuan_chili_oil",
    name: "川味香辣汁",
    nameEn: "Sichuan Chili Oil Dip",
    note: "油辣椒配陈醋与花椒粉，麻辣鲜香、一口解乏。",
    noteEn: "Chili crisp, black vinegar, soy, and Sichuan peppercorn dip.",
    lines: [
      { food: "chili_crisp", grams: 7, role: "oil", flavor: "salinity" },
      { food: "black_vinegar", grams: 8, role: "seasoning", flavor: "acid" },
      { food: "reduced_salt_soy_sauce", grams: 4, role: "seasoning", flavor: "salinity" },
      { food: "sichuan_pepper_powder", grams: 1, role: "seasoning", flavor: "aroma" },
    ],
  },
  {
    id: "lemon_herb_olive",
    name: "地中海柠檬香草油",
    nameEn: "Lemon Herb Olive Drizzle",
    note: "无大豆无麸质不辣，柠檬清香配橄榄油与蒜香香草。",
    noteEn: "Soy-free, gluten-free Mediterranean olive oil, lemon, and herb drizzle.",
    lines: [
      { food: "olive_oil", grams: 7, role: "oil", flavor: "fat" },
      { food: "lemon", grams: 10, role: "seasoning", flavor: "acid" },
      { food: "garlic_herb_seasoning", grams: 2, role: "seasoning", flavor: "salinity" },
      { food: "ground_black_pepper", grams: 1, role: "seasoning", flavor: "aroma" },
    ],
  },
  {
    id: "japanese_miso_sesame",
    name: "日式味噌芝麻汁",
    nameEn: "Miso Sesame Dressing",
    note: "味噌咸鲜回甘，配姜蓉与香油，拌豆腐和杂粮极佳。",
    noteEn: "Umami miso, rice vinegar, sesame oil, and ginger dressing.",
    lines: [
      { food: "miso", grams: 7, role: "seasoning", flavor: "salinity" },
      { food: "rice_vinegar", grams: 6, role: "seasoning", flavor: "acid" },
      { food: "sesame_oil", grams: 5, role: "oil", flavor: "fat" },
      { food: "ginger_paste", grams: 2, role: "seasoning", flavor: "aroma" },
    ],
  },
  {
    id: "korean_gochujang",
    name: "韩式微辣拌汁",
    nameEn: "Gochujang Sesame Sauce",
    note: "韩式辣酱加米醋和香油，适合鸡腿、牛肉与蒸土豆拌碗。",
    noteEn: "Sweet-spicy gochujang thinned with rice vinegar, sesame oil, and seeds.",
    lines: [
      { food: "gochujang", grams: 10, role: "seasoning", flavor: "salinity" },
      { food: "rice_vinegar", grams: 6, role: "seasoning", flavor: "acid" },
      { food: "sesame_oil", grams: 5, role: "oil", flavor: "fat" },
      { food: "sesame_seeds", grams: 3, role: "topping", flavor: "texture" },
    ],
  },
  {
    id: "cumin_dry_rub",
    name: "孜然香辣拌油",
    nameEn: "Cumin Spice & Oil Toss",
    note: "孜然与美式辣椒粉配橄榄油，还原烧烤风味。",
    noteEn: "Smoky cumin, chili blend, olive oil, and sesame seeds.",
    lines: [
      { food: "olive_oil", grams: 6, role: "oil", flavor: "fat" },
      { food: "ground_cumin", grams: 2, role: "seasoning", flavor: "aroma" },
      { food: "chili_powder_blend", grams: 2, role: "seasoning", flavor: "salinity" },
      { food: "sesame_seeds", grams: 4, role: "topping", flavor: "texture" },
      { food: "reduced_salt_soy_sauce", grams: 4, role: "seasoning", flavor: "salinity" },
    ],
  },
];

const BY_ID = new Map<string, DippingSauce>(DIPPING_SAUCES.map((s) => [s.id, s]));

let customDippingSauces: readonly DippingSauce[] = [];

export function holdCustomDippingSauces(sauces: readonly DippingSauce[]): void {
  customDippingSauces = [...sauces];
}

export function allDippingSauces(): readonly DippingSauce[] {
  return customDippingSauces.length ? [...DIPPING_SAUCES, ...customDippingSauces] : DIPPING_SAUCES;
}

export function sauceById(id: string): DippingSauce | undefined {
  const key = id.trim();
  return BY_ID.get(key) ?? customDippingSauces.find((s) => s.id === key);
}

/** Returns the first blocked food id in `sauce` for the user's profile/library, or null if allowed. */
export function sauceBlocked(sauce: DippingSauce, lib: Pick<PlanLibrary, "foodBlocked">): string | null {
  for (const line of sauce.lines) {
    if (lib.foodBlocked(line.food)) return line.food;
  }
  return null;
}

export function sauceTotals(sauce: DippingSauce): Totals {
  const lines: DishIngredient[] = sauce.lines.map((l) => ({
    food: l.food,
    grams: l.grams,
    role: l.role,
  }));
  return totals(lines);
}

/** Grams of pure oil/added-fat carried by a sauce (used to check whether extra oil drizzle is needed). */
export function sauceOilGrams(sauce: DippingSauce): number {
  let g = 0;
  for (const l of sauce.lines) {
    if (l.role !== "oil") continue;
    const f = foodById(l.food);
    g += f ? (l.grams * f.fat) / 100 : l.grams;
  }
  return g;
}

/** True when a sauce line carries salt/sodium rather than aroma/acid/texture/pure fat. */
export function isSalinityLine(line: SauceLine): boolean {
  if (line.flavor) return line.flavor === "salinity";
  return (foodById(line.food)?.sodium ?? 0) >= 1000;
}

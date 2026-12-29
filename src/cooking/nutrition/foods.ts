// The food table's types and lookups. The rows are in food-table.ts.
//
// The model picks foods from this table by id; the program computes every
// gram, kcal and protein figure from the numbers here. A food the table does
// not have cannot be planned.

import { ADDED_FOODS } from "./added-foods";
import {
  ADDED_SUGAR_G,
  AROMATIC,
  ASSUMED_HOME,
  BOUGHT_DRY,
  CALCIUM_SOURCE,
  DEEP_COLOR,
  EXTRA_ALIASES,
  KEEPS_OVERRIDES,
  NOT_FREEZABLE,
  NUTRIENT_OVERRIDES,
  PIECE_G,
  PROTEIN_CATEGORY,
  RETAIL_PACK,
  SODIUM_MG,
  SOLD_PIECE_G,
  WHOLE_GRAIN,
  type PackKind,
} from "./food-columns";
import { SWAP_GROUP_OF } from "./swap-groups";
import { FOOD_TABLE } from "./food-table";
import { COMPOUND_SEASONINGS } from "./seasonings";

export type FoodRole = "protein" | "staple" | "veg" | "fruit" | "fat" | "sauce" | "dairy";

/** What dislikes and the weekly checks are evaluated against. */
export type FoodTag =
  | "seafood"
  | "fish"
  | "beef"
  | "pork"
  | "poultry"
  | "egg"
  | "soy"
  | "dairy"
  | "nuts"
  | "gluten"
  | "spicy";

export const FOOD_TAGS: readonly FoodTag[] = [
  "seafood",
  "fish",
  "beef",
  "pork",
  "poultry",
  "egg",
  "soy",
  "dairy",
  "nuts",
  "gluten",
  "spicy",
];

// The same values as IngredientCategory and KeepsClass in ../types.ts, spelled
// out here so this directory imports nothing from its parent (the parent
// imports it). A test holds the two lists together.
export type FoodCategory = "produce" | "protein" | "grains" | "dairy" | "pantry" | "frozen" | "other";
export type FoodKeeps = "d1-2" | "d3-5" | "w1" | "w2plus" | "pantry";

export type FoodSource =
  | { kind: "tw"; code: string; name: string }
  | { kind: "usda"; fdcId: number; dataset: "SR Legacy" | "Foundation"; name: string }
  | { kind: "label"; note: string };

/** Docs/671 多样性: 禽 畜 鱼虾 蛋 豆制品 奶, and canned pulses. */
export type ProteinCategory = "poultry" | "meat" | "seafood" | "egg" | "soy" | "dairy" | "legume";

export const PROTEIN_CATEGORIES: readonly ProteinCategory[] = [
  "poultry",
  "meat",
  "seafood",
  "egg",
  "soy",
  "dairy",
  "legume",
];

export interface Food {
  /** Stable snake_case English id; what the model writes. */
  id: string;
  zh: string;
  /** Other names people use, simplified Chinese. */
  aliases: string[];
  /** English common name resolved by images.ts for the photo; empty for none. */
  en: string;
  roles: FoodRole[];
  category: FoodCategory;
  keeps: FoodKeeps;
  /** Per 100 g edible portion. */
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  /** Sensible grams for one person's meal. */
  minG: number;
  maxG: number;
  /** Where an oil, nut or spread starts before the solver moves it. */
  defaultG?: number;
  /** Counted in whole units when solved (an egg is 50 g). */
  unit?: { grams: number; label: string };
  tags: FoodTag[];
  source: FoodSource;
  /**
   * Raw grams of the usual supermarket pack, which is what one pot cooks
   * (docs/73 一锅). Only on raw meat that is cooked once and eaten over
   * several meals; a food without it is never a pot.
   */
  potG?: number;
  // The docs/671 columns (food-columns.ts). Optional on the type because the
  // generated rows do not carry them; every row of FOODS has sodium and
  // addedSugar, which tests hold.
  /** Sodium, mg per 100 g. */
  sodium?: number;
  /** Where the sodium figure was read when not from `source`. */
  sodiumSource?: FoodSource;
  /** Added sugar, g per 100 g (docs/671 入库检查). */
  addedSugar?: number;
  /** On every food whose roles include protein. */
  proteinCategory?: ProteinCategory;
  /** A dish containing it is not frozen. */
  noFreeze?: true;
  /** A vegetable of dark green, red, orange or purple (深色蔬菜). */
  deepColor?: true;
  /** An aromatic or sauce base (onion, garlic, tinned tomatoes): a veg line that is not vegetables eaten. */
  aromatic?: true;
  /** Edible grams of one piece of countable produce, for lists only. */
  piece?: { grams: number; label: string };
  // The planner's columns (docs/671 多样性, 整包与开封, 替换组).
  /** A whole-grain staple. */
  wholeGrain?: true;
  /** A calcium source: the grams of it that make one source in a day (CALCIUM_SOURCE). */
  calciumSourceG?: number;
  /** The usual retail pack of a perishable food and the days it keeps once opened. */
  pack?: { grams: number; kind: PackKind; openDays: number; labelG?: number };
  /** In every kitchen already (salt, black pepper, sugar): never bought for a plan (food-columns.ts ASSUMED_HOME). */
  assumedHome?: true;
  /** Planned cooked or soaked but bought dry and kept in the cupboard (rice, quinoa); `zh` is the dry food's name (糙米 for 糙米饭). */
  boughtDry?: { zh: string };
  /** The swap group it belongs to (swap-groups.ts). */
  swapGroup?: string;
}

export const TAIWAN_FDA_CREDIT =
  "衛生福利部食品藥物管理署，食品營養成分資料集（2026-08-27 版），依政府資料開放授權條款－第1版使用";
export const TAIWAN_FDA_LICENSE_NAME = "政府資料開放授權條款－第1版";
export const TAIWAN_FDA_LICENSE_URL = "https://data.gov.tw/license";
export const TAIWAN_FDA_DATASET_URL = "https://data.gov.tw/dataset/8543";
export const TAIWAN_FDA_VERSION = "2026-08-27";
export const USDA_FDC_CREDIT =
  "U.S. Department of Agriculture, Agricultural Research Service. FoodData Central (SR Legacy 2018-04, Foundation Foods 2026-04-30). Public domain (CC0 1.0).";
export const USDA_FDC_URL = "https://fdc.nal.usda.gov/";

// The pot column (docs/73 一锅): the raw weight of one usual pack. Kept here
// rather than in the generated food-table.ts so a rebuild of the table does not
// lose it. Fish fillets, shrimp, eggs, ready-to-eat chicken, tofu and dairy are
// portioned per meal and have none.
export const POT_PACK_G: Readonly<Record<string, number>> = {
  chicken_breast: 400,
  chicken_thigh: 450,
  chicken_tender: 400,
  pork_tenderloin: 500,
  pork_loin: 500,
  lean_pork_leg: 500,
  ground_pork: 300,
  lean_beef: 500,
  beef_shank_raw: 600,
};

function withColumns(f: Food): Food {
  const extraAliases = EXTRA_ALIASES[f.id];
  const out: Food = {
    ...f,
    ...NUTRIENT_OVERRIDES[f.id],
    ...(extraAliases?.length ? { aliases: [...new Set([...f.aliases, ...extraAliases])] } : {}),
  };
  const keeps = KEEPS_OVERRIDES[f.id];
  if (keeps) out.keeps = keeps;
  if (WHOLE_GRAIN.has(f.id)) out.wholeGrain = true;
  const calcium = CALCIUM_SOURCE[f.id];
  if (calcium) out.calciumSourceG = calcium;
  const pack = RETAIL_PACK[f.id];
  if (pack) out.pack = { ...pack };
  if (ASSUMED_HOME.has(f.id)) out.assumedHome = true;
  const dry = BOUGHT_DRY[f.id];
  if (dry) out.boughtDry = { zh: dry };
  const group = SWAP_GROUP_OF.get(f.id);
  if (group) out.swapGroup = group;
  const pot = POT_PACK_G[f.id];
  if (pot) out.potG = pot;
  const na = SODIUM_MG[f.id];
  if (typeof na === "number") out.sodium = na;
  else if (na) {
    out.sodium = na.mg;
    out.sodiumSource = na.source;
  }
  out.addedSugar ??= ADDED_SUGAR_G[f.id] ?? 0;
  const cat = PROTEIN_CATEGORY[f.id];
  if (cat) out.proteinCategory = cat;
  if (NOT_FREEZABLE.has(f.id)) out.noFreeze = true;
  if (DEEP_COLOR.has(f.id)) out.deepColor = true;
  if (AROMATIC.has(f.id)) out.aromatic = true;
  const piece = PIECE_G[f.id] ?? SOLD_PIECE_G[f.id];
  if (piece) out.piece = { grams: piece.grams, label: piece.label };
  return out;
}

export const FOODS: readonly Food[] = [...FOOD_TABLE, ...COMPOUND_SEASONINGS, ...ADDED_FOODS].map(withColumns);

const BY_ID: ReadonlyMap<string, Food> = new Map(FOODS.map((f) => [f.id, f]));

let userFoodsList: readonly Food[] = [];
let userFoodById: ReadonlyMap<string, Food> = new Map();
let foodOverrideById: ReadonlyMap<string, Food> = new Map();

export function holdUserFoods(foods: readonly Food[]): void {
  userFoodsList = [...foods];
  userFoodById = new Map(userFoodsList.map((f) => [f.id, f]));
}

export function userFoods(): readonly Food[] {
  return userFoodsList;
}

export function holdFoodOverrides(overrides: ReadonlyMap<string, Food>): void {
  foodOverrideById = new Map(overrides);
}

export function foodOverrides(): ReadonlyMap<string, Food> {
  return foodOverrideById;
}

export function builtInFoodById(id: string): Food | undefined {
  return BY_ID.get(id);
}

const norm = (s: string) => s.trim().replace(/\s+/g, "").replace(/\(/g, "（").replace(/\)/g, "）").toLowerCase();
const stripNote = (s: string) => s.replace(/（[^）]*）$/, "");

// Name → food, in precedence order: the Chinese name, an alias, the Chinese
// name without its trailing （…） note. The first row to claim a key keeps it.
const BY_NAME: ReadonlyMap<string, Food> = (() => {
  const m = new Map<string, Food>();
  const claim = (key: string, f: Food) => {
    const k = norm(key);
    if (k && !m.has(k)) m.set(k, f);
  };
  for (const f of FOODS) claim(f.zh, f);
  for (const f of FOODS) for (const a of f.aliases) claim(a, f);
  for (const f of FOODS) claim(stripNote(f.zh), f);
  return m;
})();

export function foodById(id: string): Food | undefined {
  return foodOverrideById.get(id) ?? BY_ID.get(id) ?? userFoodById.get(id);
}

/** Generic pantry/everyday query aliases mapped to one or more food ids (keyed by norm(query)). */
export const GENERIC_CATEGORY_ALIASES: Readonly<Record<string, readonly string[]>> = {
  酱油: ["reduced_salt_soy_sauce", "light_soy_sauce"],
  生抽: ["reduced_salt_soy_sauce", "light_soy_sauce"],
  soysauce: ["reduced_salt_soy_sauce", "light_soy_sauce"],
  醋: ["rice_vinegar", "black_vinegar"],
  vinegar: ["rice_vinegar", "black_vinegar"],
  油: ["olive_oil", "canola_oil", "peanut_oil"],
  食用油: ["olive_oil", "canola_oil", "peanut_oil"],
  炒菜油: ["olive_oil", "canola_oil", "peanut_oil"],
  oil: ["olive_oil", "canola_oil", "peanut_oil"],
  cookingoil: ["olive_oil", "canola_oil", "peanut_oil"],
  米: ["rice_cooked"],
  大米: ["rice_cooked"],
  白米: ["rice_cooked"],
  白米饭: ["rice_cooked"],
  rice: ["rice_cooked"],
  金枪鱼: ["canned_tuna_water"],
  金枪鱼罐头: ["canned_tuna_water"],
  tuna: ["canned_tuna_water"],
  鸡里脊: ["chicken_tender"],
  鸡里脊肉: ["chicken_tender"],
  鸡小胸: ["chicken_tender"],
  鸡肉丁: ["chicken_breast", "chicken_thigh"],
  鸡丁: ["chicken_breast", "chicken_thigh"],
  干黑豆: ["black_soybean_dry"],
  "黑豆（干）": ["black_soybean_dry"],
  干黄豆: ["soybean_dry"],
  红菜椒: ["red_bell_pepper"],
  红甜椒: ["red_bell_pepper"],
};

/** True when a normalized query names a generic multi-option category (e.g. 醋, 酱油, 食用油). */
export function isGenericCategoryQuery(query: string): boolean {
  const ids = GENERIC_CATEGORY_ALIASES[norm(query)];
  if (!ids) return false;
  return ids.filter((id) => BY_ID.has(id)).length > 1;
}

/**
 * Converts a dry-weight amount into planned (cooked/soaked) grams for foods
 * with `boughtDry` and a pack yield ratio (`pack.grams / pack.labelG`).
 */
export function dryToPlannedGrams(foodId: string, inputGrams: number): number {
  const food = BY_ID.get(foodId);
  if (food?.boughtDry && food.pack?.labelG && food.pack.grams > 0) {
    return Math.round(inputGrams * (food.pack.grams / food.pack.labelG));
  }
  return Math.round(inputGrams);
}

const DRY_ALIAS_IDS: Readonly<Record<string, string>> = {
  whiterice: "rice_cooked",
  brownrice: "brown_rice_cooked",
  driedwoodear: "wood_ear",
  driedwoodearmushroom: "wood_ear",
};

/** Candidate foods matching an id, generic category alias, Chinese name, alias, or English name. */
export function findFoodCandidates(nameOrId: string): Food[] {
  const trimmed = nameOrId.trim();
  if (!trimmed) return [];
  const normId = trimmed.toLowerCase().replace(/[\s-]+/g, "_");
  const exact = BY_ID.get(trimmed) ?? BY_ID.get(normId) ?? userFoodById.get(trimmed) ?? userFoodById.get(normId);
  if (exact) return [exact];
  const genericIds = GENERIC_CATEGORY_ALIASES[norm(trimmed)];
  if (genericIds) {
    const matched = genericIds.flatMap((id) => {
      const f = BY_ID.get(id);
      return f ? [f] : [];
    });
    if (matched.length) return matched;
  }
  const dryId = DRY_ALIAS_IDS[enKey(trimmed)];
  if (dryId && BY_ID.has(dryId)) return [BY_ID.get(dryId)!];
  const byZh = BY_NAME.get(norm(trimmed));
  if (byZh) return [byZh];
  const byEn = BY_EN.get(enKey(trimmed));
  if (byEn?.length) return [...byEn];
  const q = trimmed.toLowerCase();
  const builtIn = FOODS.filter((f) => f.en.toLowerCase() === q || f.id.toLowerCase() === q);
  if (builtIn.length) return builtIn;
  if (userFoodsList.length) {
    const nq = norm(trimmed);
    const ek = enKey(trimmed);
    return userFoodsList.filter(
      (f) =>
        f.id.toLowerCase() === q ||
        f.en.toLowerCase() === q ||
        (f.en && enKey(f.en) === ek) ||
        norm(f.zh) === nq ||
        norm(stripNote(f.zh)) === nq ||
        f.aliases.some((a) => norm(a) === nq || a.toLowerCase() === q),
    );
  }
  return [];
}

/** A food by id, Chinese name, alias, or English name. */
export function findFood(nameOrId: string): Food | undefined {
  return findFoodCandidates(nameOrId)[0];
}

/** Counts toward a meal's vegetable-and-fruit grams. */
export function isProduce(food: Food): boolean {
  return food.roles.includes("veg") || food.roles.includes("fruit");
}

// A dislike names foods the way people say them: by id, Chinese name (with or
// without its （…） note), alias or English name. Every row a name fits counts,
// not only the first, and a food sold both fresh and frozen is one dislike:
// 西兰花 is broccoli and frozen_broccoli, and the seed dishes only use the
// frozen row (docs/pitfall/ai/685).
const ALL_BY_NAME: ReadonlyMap<string, readonly Food[]> = (() => {
  const m = new Map<string, Food[]>();
  const add = (key: string, f: Food) => {
    const k = norm(key);
    if (!k) return;
    const list = m.get(k) ?? [];
    if (!list.includes(f)) list.push(f);
    m.set(k, list);
  };
  for (const f of FOODS) {
    add(f.zh, f);
    add(stripNote(f.zh), f);
    for (const a of f.aliases) add(a, f);
  }
  return m;
})();

/** An English name compared without case, spaces or a plural ending. */
const enKey = (s: string) => norm(s).replace(/ies$/, "y").replace(/oes$/, "o").replace(/([^s])s$/, "$1");

const BY_EN: ReadonlyMap<string, readonly Food[]> = (() => {
  const m = new Map<string, Food[]>();
  for (const f of FOODS) {
    if (!f.en) continue;
    const k = enKey(f.en);
    m.set(k, [...(m.get(k) ?? []), f]);
  }
  return m;
})();

// A frozen row and the fresh row its name is made from: 冷冻西兰花 and 西兰花.
const OTHER_FORM: ReadonlyMap<string, readonly string[]> = (() => {
  const m = new Map<string, string[]>();
  for (const f of FOODS) {
    const name = stripNote(f.zh);
    const base = name.replace(/^冷?冻/, "");
    if (base === name) continue;
    const fresh = BY_NAME.get(norm(base));
    if (!fresh || fresh.id === f.id) continue;
    m.set(f.id, [...(m.get(f.id) ?? []), fresh.id]);
    m.set(fresh.id, [...(m.get(fresh.id) ?? []), f.id]);
  }
  return m;
})();

const NAMED = new Map<string, readonly Food[]>();

/**
 * The foods a word names: by id, Chinese name, alias or English name, each
 * with its fresh or frozen form. Empty for a tag and for a word the table has
 * no name for.
 */
export function foodsNamed(word: string): readonly Food[] {
  const k = word.trim();
  if (!k) return [];
  const hit = NAMED.get(k);
  if (hit) return hit;
  const direct = new Set<Food>(ALL_BY_NAME.get(norm(k)) ?? []);
  const byId = BY_ID.get(k) ?? BY_ID.get(k.toLowerCase().replace(/\s+/g, "_"));
  if (byId) direct.add(byId);
  for (const f of BY_EN.get(enKey(k)) ?? []) direct.add(f);
  const out = new Map<string, Food>();
  for (const f of direct) {
    out.set(f.id, f);
    for (const id of OTHER_FORM.get(f.id) ?? []) out.set(id, BY_ID.get(id) as Food);
  }
  const foods = [...out.values()];
  NAMED.set(k, foods);
  return foods;
}

const ZH_DISLIKE_TAGS: Readonly<Record<string, FoodTag>> = {
  海鲜: "seafood",
  水产: "seafood",
  鱼类: "fish",
  辣: "spicy",
  辛辣: "spicy",
  乳制品: "dairy",
  奶制品: "dairy",
  坚果: "nuts",
  麸质: "gluten",
  豆制品: "soy",
  禽肉: "poultry",
};

/** The tag a dislike names (fish, pork, ...), or null. */
export function dislikeTag(word: string): FoodTag | null {
  const k = word.trim().toLowerCase();
  if ((FOOD_TAGS as readonly string[]).includes(k)) return k as FoodTag;
  return ZH_DISLIKE_TAGS[word.trim()] ?? null;
}

/** Whether the program can check a dislike: it names a tag or at least one food. */
export function dislikeKnown(word: string): boolean {
  return !!dislikeTag(word) || foodsNamed(word).length > 0;
}

/** False when a dislike names one of the food's tags or the food itself (foodsNamed). */
export function foodAllowed(food: Food, dislikes: readonly string[]): boolean {
  for (const d of dislikes) {
    const k = d.trim();
    if (!k) continue;
    const tag = dislikeTag(k);
    if (tag && food.tags.includes(tag)) return false;
    if (foodsNamed(k).some((f) => f.id === food.id)) return false;
  }
  return true;
}

/** One line naming where a row's numbers come from, for the Method screen. */
export function sourceLabel(food: Food): string {
  const s = food.source;
  if (s.kind === "tw") return `Taiwan FDA ${s.code} ${s.name}`;
  if (s.kind === "usda") return `USDA FDC ${s.fdcId} (${s.dataset}) ${s.name}`;
  return `Typical label: ${s.note}`;
}

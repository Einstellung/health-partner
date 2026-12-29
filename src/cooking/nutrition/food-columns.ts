// Columns docs/671 数据模型 adds to the food table: sodium, added sugar,
// protein category, not-freezable, grams per piece, deep-coloured vegetable
// and aromatic. Kept out of the
// generated food-table.ts, like POT_PACK_G in foods.ts, so a rebuild of the
// table does not lose them; foods.ts merges them into FOODS. The compound
// seasonings added for docs/671 carry their columns inline (seasonings.ts).

import type { FoodSource, ProteinCategory } from "./foods";

/**
 * Sodium, mg per 100 g. A bare number was read from the row's own source
 * record (Taiwan FDA 鈉, USDA FDC "Sodium, Na", or the label the row cites).
 * Where that record has no sodium figure the entry names the record it was
 * read from instead. whole_wheat_bun has no label of its own: its figure is
 * the Taiwan plain steamed bun's.
 */
export const SODIUM_MG: Readonly<Record<string, number | { mg: number; source: FoodSource }>> = {
  avocado: 8, // USDA FDC 171706, Avocados, raw, California (the NUTRIENT_OVERRIDES row)
  braised_beef_shank: 64, frozen_shrimp: 225, white_shrimp: 178, egg: 147, egg_white: 183, tea_egg: 458,
  century_egg: 590, quail_egg: 89, firm_tofu: 2, soft_tofu: 32, frozen_tofu: 8, dried_tofu: 116,
  spiced_dried_tofu: 445, tofu_skin: 23, soy_milk_unsweetened: 2, frozen_edamame: 359, greek_yogurt: 36,
  plain_yogurt: 70, low_fat_milk: 28, whole_milk: 36, cottage_cheese: 308, cheese_slice: 1594,
  low_fat_cheese_slice: 1598, mozzarella: 619, canned_tuna_water: 247, canned_salmon: 408,
  canned_sardine: 307, canned_mackerel_tomato: 357, salmon: 39, frozen_tilapia_fillet: 46, cod: 54,
  hairtail: 54, scallop: 283, clam: 442, mussel: 301, squid: 239, chicken_breast: 33, chicken_thigh: 68,
  chicken_tender: 44, pork_tenderloin: 46, pork_loin: 40, lean_pork_leg: 41, ground_pork: 61, lean_beef: 58,
  beef_shank_raw: 63, beef_hotpot_slices: 57, sirloin_steak: 46, canned_chickpeas: 212,
  canned_black_beans: 218, canned_kidney_beans: 208, frozen_peas: 21, soybean_dry: 12,
  instant_white_rice: 16, rice_cooked: 2, brown_rice_cooked: 4, multigrain_rice_raw: 2, black_rice_raw: 3,
  millet_raw: 1, quinoa_cooked: 7, oats: 3, whole_wheat_toast: 455, wholegrain_toast: 355, white_toast: 443,
  whole_wheat_tortilla: 617, whole_wheat_pita: 421, steamed_bun: 182, whole_wheat_pasta_dry: 6, pasta_dry: 6,
  soba_dry: 733, soba_fresh: 136, dried_noodles: 362, fresh_noodles: 429, rice_noodles_dry: 197,
  sweet_potato: 51, purple_sweet_potato: 42, potato: 3, baby_potato: 7, sweet_corn_cob: 2, waxy_corn_cob: 1,
  frozen_corn: 3, chinese_yam: 2, taro: 5, broccoli: 13, frozen_broccoli: 11, cauliflower: 14,
  frozen_cauliflower: 33, spinach: 43, frozen_spinach: 46, carrot: 67, onion: 2, red_onion: 4, cabbage: 11,
  red_cabbage: 13, napa_cabbage: 24, bok_choy: 12, pak_choi_white: 6, water_spinach: 29, choy_sum: 21,
  gai_lan: 27, eggplant: 2, green_pepper: 4, red_bell_pepper: 1, yellow_bell_pepper: 1, cucumber: 3,
  loofah: 0, winter_melon: 2, bitter_melon: 1, zucchini: 0, green_beans: 4, frozen_green_beans: 3,
  snow_peas: 0, asparagus: 6, okra: 9, shiitake: 2, king_oyster_mushroom: 3, enoki: 2, button_mushroom: 19,
  wood_ear: 12, kelp_knot: 230, wakame: 9172, nori: 968, tomato: 2, cherry_tomato: 10, romaine: 20,
  iceberg_lettuce: 7, mung_bean_sprouts: 16, soybean_sprouts: 7, celery: 65, chinese_chives: 2,
  garlic_sprouts: 9, scallion: 1, leek: 1, ginger: 4, garlic: 4, white_radish: 27, lotus_root: 16,
  pumpkin: 1, pea_shoots: 4, frozen_mixed_veg: 47, banana: 0, apple: 3, blueberries: 0,
  frozen_blueberries: 1, kiwi: 3, orange: 5, mandarin: 2, grapes: 1, strawberries: 7, pear: 0, peach: 2,
  mango: 1, dragon_fruit: 0, watermelon: 1, cantaloupe: 12, papaya: 3, pineapple: 1, pomelo: 7,
  grapefruit: 4, guava: 0, cherries: 2, butter: 6, peanut_butter: 306, sesame_paste: 4,
  walnuts: 5, almonds: 20, cashews: 10, peanuts: 6, pistachios: 462, mixed_nuts: 4, chia_seeds: 16,
  flaxseed: 46, pumpkin_seeds: 395, light_soy_sauce: 4997, rice_vinegar: 8, black_vinegar: 1571,
  oyster_sauce: 5847, doubanjiang: 5042, chili_sauce: 4948, sweet_chili_sauce: 1968,
  garlic_chili_sauce: 5043, ketchup: 1116, teriyaki_sauce: 1840, curry_roux: 4180, miso: 4153,
  satay_sauce: 421, bbq_sauce: 2604, mapo_sauce: 1753, tomato_pasta_sauce: 768, pesto: 1211, mayonnaise: 980,
  japanese_dressing: 2853, curry_powder: 552, ground_cumin: 241, ground_black_pepper: 7, garlic_powder: 74,
  five_spice_powder: 98, ground_cinnamon: 10, smoked_paprika: 68, chili_powder_blend: 2867,
  poultry_seasoning: 27, dried_oregano: 25, dried_dill: 208, cajun_seasoning: 7920,
  lemon_pepper_seasoning: 11540, garlic_herb_seasoning: 1610, italian_seasoning: 2052,
  fajita_seasoning: 7304, taco_seasoning: 4240, bbq_seasoning: 8352,
  ready_chicken_breast: { mg: 214, source: { kind: "label", note: "Sainsbury's Chargrilled British Chicken Breast Slices, UK label per 100 g (Open Food Facts 00286558)" } },
  microwave_grain_rice: { mg: 8, source: { kind: "label", note: "Tesco Growers Harvest Microwave Wholegrain Rice, UK label per 100 g (Open Food Facts 5059697693564)" } },
  whole_wheat_bun: { mg: 182, source: { kind: "tw", code: "R2400201", name: "白饅頭" } },
  olive_oil: { mg: 2, source: { kind: "usda", fdcId: 171413, dataset: "SR Legacy", name: "Oil, olive, salad or cooking" } },
  sesame_oil: { mg: 0, source: { kind: "usda", fdcId: 171016, dataset: "SR Legacy", name: "Oil, sesame, salad or cooking" } },
  peanut_oil: { mg: 0, source: { kind: "usda", fdcId: 171410, dataset: "SR Legacy", name: "Oil, peanut, salad or cooking" } },
  canola_oil: { mg: 0, source: { kind: "usda", fdcId: 172336, dataset: "SR Legacy", name: "Oil, canola" } },
  honey: { mg: 4, source: { kind: "usda", fdcId: 169640, dataset: "SR Legacy", name: "Honey" } },
};

/**
 * Added sugar, g per 100 g, for the seasoning rows; every other row is a whole
 * or plain food and counts 0. Following docs/671 入库检查 (糖、蜂蜜、味醂、甜酱的
 * 碳水): the total sugars of the row's own record or label; where the record
 * has no sugar figure, its carbohydrate, so a sweet sauce counts in full;
 * honey counts its carbohydrate. Single spices and plain seed pastes have
 * nothing added and count 0.
 */
export const ADDED_SUGAR_G: Readonly<Record<string, number>> = {
  peanut_butter: 17.9, sesame_paste: 0, light_soy_sauce: 14.7, rice_vinegar: 2.4, black_vinegar: 8.7,
  oyster_sauce: 32.2, doubanjiang: 12.2, chili_sauce: 11.5, sweet_chili_sauce: 28.1, garlic_chili_sauce: 7.8,
  ketchup: 26.7, teriyaki_sauce: 39.2, curry_roux: 10, miso: 18, satay_sauce: 10.4, bbq_sauce: 32.1,
  mapo_sauce: 23.1, tomato_pasta_sauce: 6.6, pesto: 4.6, mayonnaise: 11.4, japanese_dressing: 25.4,
  honey: 79.6,
  curry_powder: 0, ground_cumin: 0, ground_black_pepper: 0, garlic_powder: 0, five_spice_powder: 0,
  ground_cinnamon: 0, smoked_paprika: 0, chili_powder_blend: 0, poultry_seasoning: 0, dried_oregano: 0,
  dried_dill: 0,
  cajun_seasoning: 6.9, lemon_pepper_seasoning: 12, garlic_herb_seasoning: 4.2, italian_seasoning: 19.3,
  fajita_seasoning: 14.5, taco_seasoning: 11, bbq_seasoning: 19.1,
};

/** Docs/671 多样性: 禽、畜、鱼虾、蛋、豆制品、奶, plus canned pulses. Every protein food has one. */
export const PROTEIN_CATEGORY: Readonly<Record<string, ProteinCategory>> = {
  ready_chicken_breast: "poultry", chicken_breast: "poultry", chicken_thigh: "poultry", chicken_tender: "poultry",
  braised_beef_shank: "meat", pork_tenderloin: "meat", pork_loin: "meat", lean_pork_leg: "meat",
  ground_pork: "meat", lean_beef: "meat", beef_shank_raw: "meat", beef_hotpot_slices: "meat",
  sirloin_steak: "meat",
  frozen_shrimp: "seafood", white_shrimp: "seafood", canned_tuna_water: "seafood", canned_salmon: "seafood",
  canned_sardine: "seafood", canned_mackerel_tomato: "seafood", salmon: "seafood",
  frozen_tilapia_fillet: "seafood", cod: "seafood", hairtail: "seafood", scallop: "seafood", clam: "seafood",
  mussel: "seafood", squid: "seafood",
  egg: "egg", egg_white: "egg", tea_egg: "egg", century_egg: "egg", quail_egg: "egg",
  firm_tofu: "soy", soft_tofu: "soy", frozen_tofu: "soy", dried_tofu: "soy", spiced_dried_tofu: "soy",
  tofu_skin: "soy", soy_milk_unsweetened: "soy", frozen_edamame: "soy", soybean_dry: "soy",
  soybean_sprouts: "soy",
  greek_yogurt: "dairy", plain_yogurt: "dairy", low_fat_milk: "dairy", whole_milk: "dairy",
  cottage_cheese: "dairy", cheese_slice: "dairy", low_fat_cheese_slice: "dairy", mozzarella: "dairy",
  canned_chickpeas: "legume", canned_black_beans: "legume", canned_kidney_beans: "legume",
};

/**
 * A dish with any of these in it is not frozen (docs/671 一锅): boiled eggs,
 * tofu, potato and leafy greens as the doc names them, plus salad leaves,
 * sprouts, cucumber, milk and yogurt, mayonnaise and avocado, which turn
 * watery, split or brown when thawed.
 */
export const NOT_FREEZABLE: ReadonlySet<string> = new Set([
  "egg", "egg_white", "tea_egg", "century_egg", "quail_egg",
  "firm_tofu", "soft_tofu",
  "potato", "baby_potato",
  "spinach", "bok_choy", "pak_choi_white", "water_spinach", "choy_sum", "gai_lan", "pea_shoots",
  "chinese_chives", "romaine", "iceberg_lettuce", "mung_bean_sprouts", "soybean_sprouts", "cucumber",
  "greek_yogurt", "plain_yogurt", "cottage_cheese", "low_fat_milk", "whole_milk", "soy_milk_unsweetened",
  "mayonnaise", "avocado",
]);

/**
 * Edible grams of one piece of countable produce, for the shopping list and
 * the gather list ("2 个，约 240 g"). Never used to round solved grams; that
 * is what `unit` is for. Each is the USDA SR Legacy household measure named in
 * the comment (the medium size where there are several).
 */
export const PIECE_G: Readonly<Record<string, { grams: number; label: string; fdcId: number }>> = {
  apple: { grams: 182, label: "个", fdcId: 171688 }, // 1 medium (3" dia)
  banana: { grams: 118, label: "根", fdcId: 173944 }, // 1 medium
  orange: { grams: 131, label: "个", fdcId: 169097 }, // 1 fruit (2-5/8" dia)
  mandarin: { grams: 88, label: "个", fdcId: 169105 }, // 1 medium
  kiwi: { grams: 69, label: "个", fdcId: 168153 }, // 1 fruit (2" dia)
  pear: { grams: 178, label: "个", fdcId: 169118 }, // 1 medium
  peach: { grams: 150, label: "个", fdcId: 169928 }, // 1 medium
  mango: { grams: 336, label: "个", fdcId: 169910 }, // 1 fruit without refuse
  avocado: { grams: 201, label: "个", fdcId: 171705 }, // 1 avocado
  grapefruit: { grams: 246, label: "个", fdcId: 174673 }, // twice 0.5 fruit
  pomelo: { grams: 609, label: "个", fdcId: 167754 }, // 1 fruit without refuse
  tomato: { grams: 123, label: "个", fdcId: 170457 }, // 1 medium whole
  onion: { grams: 110, label: "个", fdcId: 170000 }, // 1 medium
  red_onion: { grams: 110, label: "个", fdcId: 170000 }, // 1 medium onion
  carrot: { grams: 61, label: "根", fdcId: 170393 }, // 1 medium
  potato: { grams: 213, label: "个", fdcId: 170026 }, // 1 medium
  sweet_potato: { grams: 130, label: "个", fdcId: 168482 }, // 1 sweetpotato, 5" long
  purple_sweet_potato: { grams: 130, label: "个", fdcId: 168482 }, // 1 sweetpotato, 5" long
  cucumber: { grams: 301, label: "根", fdcId: 168409 }, // 1 cucumber (8-1/4")
  eggplant: { grams: 548, label: "个", fdcId: 169228 }, // 1 eggplant, unpeeled
  zucchini: { grams: 196, label: "根", fdcId: 169291 }, // 1 medium
  green_pepper: { grams: 119, label: "个", fdcId: 170427 }, // 1 medium
  red_bell_pepper: { grams: 119, label: "个", fdcId: 170108 }, // 1 medium
  yellow_bell_pepper: { grams: 186, label: "个", fdcId: 169383 }, // 1 large, the only size listed
  sweet_corn_cob: { grams: 102, label: "根", fdcId: 169998 }, // 1 ear, medium, kernels
  waxy_corn_cob: { grams: 102, label: "根", fdcId: 169998 }, // 1 ear, medium, kernels
  cauliflower: { grams: 588, label: "颗", fdcId: 169986 }, // 1 head medium
  cabbage: { grams: 908, label: "颗", fdcId: 169975 }, // 1 head, medium
  shiitake: { grams: 19, label: "朵", fdcId: 169242 }, // 1 piece whole
};

/**
 * Edible grams of one whole fruit as a shop sells it, for the fruits PIECE_G
 * has no USDA household measure for. Common retail sizes, not a database
 * figure: a hami melon is about 1.5 kg whole and 800 g of flesh, a pineapple
 * about 1.6 kg whole and 900 g of flesh.
 */
export const SOLD_PIECE_G: Readonly<Record<string, { grams: number; label: string }>> = {
  cantaloupe: { grams: 800, label: "个" },
  pineapple: { grams: 900, label: "个" },
  papaya: { grams: 350, label: "个" },
  guava: { grams: 150, label: "个" },
  dragon_fruit: { grams: 300, label: "个" },
};

/**
 * Deep-coloured vegetables (深色蔬菜, docs/671 入库检查): the Chinese dietary
 * guideline counts dark green, red, orange and purple ones, and asks that half
 * of the day's vegetables be of them. Pale or light-green vegetables (cabbage,
 * cucumber, zucchini, celery, mushrooms, sprouts, legumes) and
 * yellow ones are not in it.
 */
export const DEEP_COLOR: ReadonlySet<string> = new Set([
  // Dark green
  "spinach", "frozen_spinach", "broccoli", "frozen_broccoli", "bok_choy", "pak_choi_white", "water_spinach",
  "choy_sum", "gai_lan", "pea_shoots", "romaine", "green_beans", "frozen_green_beans", "green_pepper", "chinese_chives",
  // Red, orange and purple
  "tomato", "cherry_tomato", "carrot", "red_bell_pepper", "pumpkin", "red_cabbage",
]);

/**
 * Aromatics and sauce bases (docs/671 入库检查): they season the dish or are
 * its sauce, so their grams are not vegetables eaten. They are still veg lines
 * (onion browned in the pot, tinned tomatoes as the sauce); they just do not
 * count toward the real-vegetable minimum.
 */
export const AROMATIC: ReadonlySet<string> = new Set([
  "onion", "red_onion", "garlic", "ginger", "scallion", "leek", "crushed_tomatoes",
]);

/**
 * Whole-grain staples (docs/671 多样性, 全谷物): brown rice, mixed grains,
 * millet, quinoa, oats, buckwheat, whole-wheat bread, pasta, wraps and buns,
 * and corn. White rice, white flour, potato and sweet potato are staples but
 * not whole grain. "含全谷吐司" is sold as wholegrain bread and counts.
 */
export const WHOLE_GRAIN: ReadonlySet<string> = new Set([
  "brown_rice_cooked", "microwave_grain_rice", "multigrain_rice_raw", "black_rice_raw", "millet_raw",
  "quinoa_cooked", "oats", "whole_wheat_toast", "wholegrain_toast", "whole_wheat_tortilla", "whole_wheat_pita",
  "whole_wheat_bun", "whole_wheat_pasta_dry", "soba_dry", "soba_fresh", "sweet_corn_cob", "waxy_corn_cob",
  "frozen_corn", "corn_tortilla",
]);

/**
 * Calcium sources (docs/671 多样性, 钙): the foods a plan day's calcium comes
 * from, each with the grams of it that make one source, an ordinary serving
 * (a glass of milk, a pot of yogurt, a slice of cheese, a block of tofu, a
 * dish's worth of greens). A day's share of each is its grams over these,
 * summed. A rule, not an amount: the planner will compute the day's calcium
 * from the rows' own nutrient records instead.
 *
 * Dairy: milk, yogurt and cheese. Tofu pressed firm (北豆腐, frozen tofu,
 * dried tofu), set with gypsum or brine, both of which leave calcium in it
 * (USDA FDC 172475 and 172448); soft tofu is left out because the row also
 * stands for 内酯豆腐, set with glucono-delta-lactone, and tofu skin because
 * the row also stands for yuba, which is not set at all. Soy milk is left
 * out: the table has no fortified one. Tinned fish eaten with its bones
 * (sardines, salmon, whose USDA records are drained solids with bone); the
 * tinned mackerel's record does not say. Sesame paste, not whole seeds.
 * Low-oxalate greens: bok choy, pak choi and gai lan; spinach is left out,
 * its oxalate binds most of its calcium.
 */
export const CALCIUM_SOURCE: Readonly<Record<string, number>> = {
  low_fat_milk: 200, whole_milk: 200, plain_yogurt: 100, greek_yogurt: 100, cottage_cheese: 200,
  cheese_slice: 20, low_fat_cheese_slice: 20, mozzarella: 20, feta: 20,
  firm_tofu: 100, frozen_tofu: 100, dried_tofu: 50, spiced_dried_tofu: 50,
  canned_sardine: 50, canned_salmon: 60,
  sesame_paste: 15,
  bok_choy: 100, pak_choi_white: 100, gai_lan: 100,
};

/** How a pack is sold, for the shopping list's words (盒、袋、块、盒装奶、颗、把、条、罐). */
export type PackKind = "box" | "bag" | "block" | "carton" | "head" | "bunch" | "loaf" | "can" | "bottle" | "jar";

/**
 * The usual retail pack and how many days it keeps once opened or cut
 * (docs/671 整包与开封), for perishable foods only: shelf-life class d1-2,
 * d3-5 or w1. Pack grams are common supermarket sizes in China and the US
 * (a 1 lb bag of green beans, an 8 oz box of mushrooms, a 400 g block of firm
 * tofu, a 1 L carton), not a database figure; opened days follow the
 * refrigerated after-opening figures of USDA FoodKeeper, the low end where it
 * gives a range. Raw meat and fish wait in the fridge only until their cooking
 * day and what no meal uses is frozen raw, so their opened days never count;
 * they carry the pack for the list.
 * Countable produce bought loose (tomatoes, peppers, cucumbers) has no pack:
 * one piece (PIECE_G) is the unit and PIECE_OPEN_DAYS says how long a cut one
 * keeps. Foods that keep (frozen, tinned, dry, nuts, sliced cheese) carry a
 * pack too, so the list never has to say "about 300 g" of them; their opened
 * days are not checked.
 */
export const RETAIL_PACK: Readonly<Record<string, { grams: number; kind: PackKind; openDays: number; labelG?: number }>> = {
  chicken_thigh: { grams: 500, kind: "box", openDays: 1 },
  chicken_breast: { grams: 500, kind: "box", openDays: 1 },
  beef_shank_raw: { grams: 600, kind: "box", openDays: 1 },
  lean_beef: { grams: 500, kind: "box", openDays: 1 },
  lean_pork_leg: { grams: 500, kind: "box", openDays: 1 },
  pork_loin: { grams: 500, kind: "box", openDays: 1 },
  pork_tenderloin: { grams: 500, kind: "box", openDays: 1 },
  salmon: { grams: 300, kind: "box", openDays: 1 },
  white_shrimp: { grams: 400, kind: "box", openDays: 1 },
  ready_chicken_breast: { grams: 200, kind: "box", openDays: 3 },
  firm_tofu: { grams: 400, kind: "block", openDays: 3 },
  soy_milk_unsweetened: { grams: 1000, kind: "carton", openDays: 7 },
  low_fat_milk: { grams: 1000, kind: "carton", openDays: 7 },
  whole_milk: { grams: 1000, kind: "carton", openDays: 7 },
  greek_yogurt: { grams: 500, kind: "box", openDays: 7 },
  plain_yogurt: { grams: 500, kind: "box", openDays: 7 },
  fresh_noodles: { grams: 500, kind: "bag", openDays: 3 },
  soba_fresh: { grams: 400, kind: "bag", openDays: 3 },
  corn_tortilla: { grams: 300, kind: "bag", openDays: 10 },
  whole_wheat_pita: { grams: 300, kind: "bag", openDays: 7 },
  whole_wheat_toast: { grams: 450, kind: "loaf", openDays: 7 },
  wholegrain_toast: { grams: 450, kind: "loaf", openDays: 7 },
  white_toast: { grams: 450, kind: "loaf", openDays: 7 },
  spinach: { grams: 300, kind: "bag", openDays: 3 },
  bok_choy: { grams: 500, kind: "bag", openDays: 4 },
  romaine: { grams: 300, kind: "head", openDays: 5 },
  cherry_tomato: { grams: 300, kind: "box", openDays: 5 },
  green_beans: { grams: 450, kind: "bag", openDays: 5 },
  button_mushroom: { grams: 250, kind: "box", openDays: 5 },
  shiitake: { grams: 150, kind: "box", openDays: 5 },
  celery: { grams: 450, kind: "bunch", openDays: 7 },
  napa_cabbage: { grams: 1000, kind: "head", openDays: 7 },
  red_cabbage: { grams: 700, kind: "head", openDays: 7 },
  white_radish: { grams: 500, kind: "head", openDays: 7 },
  winter_melon: { grams: 500, kind: "block", openDays: 3 },
  chinese_yam: { grams: 400, kind: "bag", openDays: 7 },
  blueberries: { grams: 170, kind: "box", openDays: 5 },
  strawberries: { grams: 450, kind: "box", openDays: 3 },
  grapes: { grams: 500, kind: "bag", openDays: 5 },
  cherries: { grams: 450, kind: "box", openDays: 4 },
  watermelon: { grams: 1000, kind: "block", openDays: 3 },
  pumpkin: { grams: 600, kind: "block", openDays: 5 },
  baby_potato: { grams: 700, kind: "bag", openDays: 14 },
  // Sold frozen, a pack each (1 lb bags of vegetables and fish fillets, a 12 oz
  // bag of berries or shelled edamame). Kept frozen, so the days once opened
  // are only a bound.
  frozen_spinach: { grams: 450, kind: "bag", openDays: 30 },
  frozen_broccoli: { grams: 450, kind: "bag", openDays: 30 },
  frozen_peas: { grams: 450, kind: "bag", openDays: 30 },
  frozen_corn: { grams: 450, kind: "bag", openDays: 30 },
  frozen_green_beans: { grams: 450, kind: "bag", openDays: 30 },
  frozen_edamame: { grams: 350, kind: "bag", openDays: 30 },
  frozen_blueberries: { grams: 340, kind: "bag", openDays: 30 },
  cod: { grams: 450, kind: "bag", openDays: 30 },
  basa_fillet: { grams: 450, kind: "bag", openDays: 30 },
  frozen_tilapia_fillet: { grams: 450, kind: "bag", openDays: 30 },
  beef_hotpot_slices: { grams: 500, kind: "box", openDays: 30 },
  sirloin_steak: { grams: 400, kind: "box", openDays: 30 },
  // Tins. `grams` is what a tin gives the plan (drained for beans and fish,
  // since the table's weights are drained: a 15 oz tin of beans drains to about
  // 240 g) and counts the tins; `labelG` is the weight on the label, which the
  // list shows (「1 罐（约 400 g）」).
  canned_kidney_beans: { grams: 240, labelG: 400, kind: "can", openDays: 3 },
  canned_black_beans: { grams: 240, labelG: 400, kind: "can", openDays: 3 },
  canned_chickpeas: { grams: 240, labelG: 400, kind: "can", openDays: 3 },
  crushed_tomatoes: { grams: 400, kind: "can", openDays: 3 },
  canned_mackerel_tomato: { grams: 400, kind: "can", openDays: 3 },
  canned_tuna_water: { grams: 120, labelG: 150, kind: "can", openDays: 3 },
  canned_sardine: { grams: 90, labelG: 120, kind: "can", openDays: 3 },
  // Shelf-stable bags and boxes of the pantry (grains, noodles, dried beans,
  // nuts, bread, wraps, sliced cheese), bought whole when a plan uses them.
  oats: { grams: 500, kind: "bag", openDays: 90 },
  millet_raw: { grams: 500, kind: "bag", openDays: 90 },
  multigrain_rice_raw: { grams: 1000, kind: "bag", openDays: 90 },
  pasta_dry: { grams: 500, kind: "box", openDays: 90 },
  whole_wheat_pasta_dry: { grams: 500, kind: "box", openDays: 90 },
  rice_noodles_dry: { grams: 400, kind: "bag", openDays: 90 },
  steamed_bun: { grams: 400, kind: "bag", openDays: 7 },
  whole_wheat_tortilla: { grams: 300, kind: "bag", openDays: 10 },
  adzuki_beans_dry: { grams: 500, kind: "bag", openDays: 90 },
  black_soybean_dry: { grams: 500, kind: "bag", openDays: 90 },
  soybean_dry: { grams: 500, kind: "bag", openDays: 90 },
  lentils_dry: { grams: 500, kind: "bag", openDays: 90 },
  red_dates_dried: { grams: 250, kind: "bag", openDays: 90 },
  nori: { grams: 50, kind: "bag", openDays: 90 },
  almonds: { grams: 200, kind: "bag", openDays: 90 },
  walnuts: { grams: 200, kind: "bag", openDays: 90 },
  peanuts: { grams: 200, kind: "bag", openDays: 90 },
  mixed_nuts: { grams: 175, kind: "box", openDays: 90 },
  cheese_slice: { grams: 200, kind: "box", openDays: 14 },
  low_fat_cheese_slice: { grams: 200, kind: "box", openDays: 14 },
  // The cupboard: grains bought dry, oils, spreads, seeds, sauces, pastes and
  // spices. Nothing but ASSUMED_HOME is taken to be in a kitchen already, so a
  // plan that uses one buys the smallest usual bottle, jar or packet. Rice and
  // quinoa are planned cooked: `grams` is what the bag cooks to, `labelG` the
  // dry weight on the bag. Their opened days are not checked.
  rice_cooked: { grams: 2800, labelG: 1000, kind: "bag", openDays: 180 },
  brown_rice_cooked: { grams: 3000, labelG: 1000, kind: "bag", openDays: 180 },
  quinoa_cooked: { grams: 1500, labelG: 500, kind: "bag", openDays: 180 },
  wood_ear: { grams: 400, labelG: 50, kind: "bag", openDays: 180 },
  olive_oil: { grams: 460, kind: "bottle", openDays: 180 },
  canola_oil: { grams: 900, kind: "bottle", openDays: 180 },
  peanut_oil: { grams: 900, kind: "bottle", openDays: 180 },
  sesame_oil: { grams: 180, kind: "bottle", openDays: 180 },
  butter: { grams: 200, kind: "block", openDays: 30 },
  mozzarella: { grams: 200, kind: "bag", openDays: 5 },
  peanut_butter: { grams: 340, kind: "jar", openDays: 90 },
  sesame_paste: { grams: 200, kind: "jar", openDays: 90 },
  cashews: { grams: 200, kind: "bag", openDays: 90 },
  pistachios: { grams: 200, kind: "bag", openDays: 90 },
  chia_seeds: { grams: 200, kind: "bag", openDays: 90 },
  flaxseed: { grams: 200, kind: "bag", openDays: 90 },
  pumpkin_seeds: { grams: 200, kind: "bag", openDays: 90 },
  sesame_seeds: { grams: 100, kind: "bag", openDays: 90 },
  light_soy_sauce: { grams: 500, kind: "bottle", openDays: 180 },
  reduced_salt_soy_sauce: { grams: 500, kind: "bottle", openDays: 180 },
  rice_vinegar: { grams: 500, kind: "bottle", openDays: 180 },
  black_vinegar: { grams: 500, kind: "bottle", openDays: 180 },
  oyster_sauce: { grams: 500, kind: "bottle", openDays: 90 },
  fish_sauce: { grams: 300, kind: "bottle", openDays: 180 },
  mirin: { grams: 300, kind: "bottle", openDays: 90 },
  teriyaki_sauce: { grams: 250, kind: "bottle", openDays: 30 },
  ketchup: { grams: 340, kind: "bottle", openDays: 180 },
  bbq_sauce: { grams: 500, kind: "bottle", openDays: 120 },
  sweet_chili_sauce: { grams: 300, kind: "bottle", openDays: 90 },
  sriracha: { grams: 260, kind: "bottle", openDays: 180 },
  japanese_dressing: { grams: 250, kind: "bottle", openDays: 60 },
  mayonnaise: { grams: 400, kind: "jar", openDays: 60 },
  honey: { grams: 340, kind: "jar", openDays: 365 },
  doubanjiang: { grams: 300, kind: "jar", openDays: 90 },
  chili_sauce: { grams: 200, kind: "jar", openDays: 90 },
  garlic_chili_sauce: { grams: 200, kind: "jar", openDays: 90 },
  hoisin_sauce: { grams: 250, kind: "jar", openDays: 90 },
  gochujang: { grams: 250, kind: "jar", openDays: 90 },
  chili_crisp: { grams: 280, kind: "jar", openDays: 90 },
  satay_sauce: { grams: 200, kind: "jar", openDays: 60 },
  mapo_sauce: { grams: 100, kind: "bag", openDays: 3 },
  miso: { grams: 400, kind: "box", openDays: 90 },
  tomato_pasta_sauce: { grams: 680, kind: "jar", openDays: 5 },
  red_curry_paste: { grams: 110, kind: "jar", openDays: 30 },
  tikka_masala_paste: { grams: 280, kind: "jar", openDays: 30 },
  harissa: { grams: 200, kind: "jar", openDays: 30 },
  garlic_paste: { grams: 90, kind: "jar", openDays: 30 },
  ginger_paste: { grams: 90, kind: "jar", openDays: 30 },
  stock_paste: { grams: 230, kind: "jar", openDays: 90 },
  curry_roux: { grams: 200, kind: "box", openDays: 90 },
  curry_powder: { grams: 50, kind: "jar", openDays: 365 },
  ground_cumin: { grams: 40, kind: "jar", openDays: 365 },
  garlic_powder: { grams: 60, kind: "jar", openDays: 365 },
  five_spice_powder: { grams: 30, kind: "bag", openDays: 365 },
  ground_cinnamon: { grams: 40, kind: "jar", openDays: 365 },
  ground_ginger: { grams: 40, kind: "jar", openDays: 365 },
  smoked_paprika: { grams: 50, kind: "jar", openDays: 365 },
  chili_powder_blend: { grams: 60, kind: "jar", openDays: 365 },
  poultry_seasoning: { grams: 30, kind: "jar", openDays: 365 },
  dried_oregano: { grams: 15, kind: "jar", openDays: 365 },
  dried_dill: { grams: 15, kind: "jar", openDays: 365 },
  italian_seasoning: { grams: 20, kind: "jar", openDays: 365 },
  zaatar: { grams: 50, kind: "jar", openDays: 365 },
  sichuan_pepper_powder: { grams: 30, kind: "bag", openDays: 365 },
  cajun_seasoning: { grams: 60, kind: "jar", openDays: 365 },
  lemon_pepper_seasoning: { grams: 60, kind: "jar", openDays: 365 },
  garlic_herb_seasoning: { grams: 60, kind: "jar", openDays: 365 },
  bbq_seasoning: { grams: 60, kind: "jar", openDays: 365 },
  fajita_seasoning: { grams: 30, kind: "bag", openDays: 365 },
  taco_seasoning: { grams: 30, kind: "bag", openDays: 365 },
  light_coconut_milk: { grams: 400, kind: "can", openDays: 3 },
  low_sodium_stock: { grams: 1000, kind: "carton", openDays: 4 },
  breadcrumbs: { grams: 200, kind: "bag", openDays: 90 },
  cornstarch: { grams: 400, kind: "bag", openDays: 365 },
};

/**
 * The only foods a plan takes to be in every kitchen already (docs/671
 * 整包与开封): salt, black pepper and sugar. Water is not a food row, and the
 * cooking oil is the household's or the dish's own (planner/packs.ts). The
 * list says they are on hand; everything else is bought.
 */
export const ASSUMED_HOME: ReadonlySet<string> = new Set(["salt", "ground_black_pepper", "white_sugar"]);

/**
 * Shelf-life classes that differ from the generated table's. The table reads
 * unsweetened soy milk as fresh soy milk (d3-5), but what a plan buys is a
 * 1 L carton (RETAIL_PACK), sold shelf-stable or chilled with weeks of shelf
 * life and kept 7 to 10 days once opened (FoodKeeper, soy milk), like the
 * milk carton beside it: w1, so a carton the plan does not finish waits for
 * the next plan (docs/671 整包与开封) instead of sending the draft back.
 */
export const KEEPS_OVERRIDES: Readonly<Record<string, "w1">> = {
  soy_milk_unsweetened: "w1",
};

/**
 * Seasonings kept in the fridge once opened (USDA FoodKeeper, condiments):
 * oyster and hoisin sauce, the bean and chili pastes, tube garlic and ginger,
 * ketchup, mayonnaise and dressings, pesto and jarred pasta sauce, miso and
 * the curry pastes. Soy sauce, vinegar, oils, sugar, dry spices and fish
 * sauce go back in the cupboard.
 */
export const CHILL_AFTER_OPENING: ReadonlySet<string> = new Set([
  "oyster_sauce", "hoisin_sauce", "doubanjiang", "chili_sauce", "sweet_chili_sauce", "garlic_chili_sauce",
  "gochujang", "sriracha", "garlic_paste", "ginger_paste", "ketchup", "mayonnaise", "japanese_dressing",
  "pesto", "tomato_pasta_sauce", "miso", "satay_sauce", "bbq_sauce", "teriyaki_sauce", "mapo_sauce",
  "red_curry_paste", "tikka_masala_paste", "harissa", "sesame_paste",
]);

/**
 * Produce kept out of the fridge (USDA FoodKeeper, fresh produce): onions,
 * garlic, potatoes, sweet potatoes, taro and whole pumpkin in a cool dark
 * place; bananas, mangoes, avocados, citrus, lemons and apples for a few days
 * on the counter.
 */
export const ROOM_TEMPERATURE: ReadonlySet<string> = new Set([
  "onion", "red_onion", "garlic", "potato", "baby_potato", "sweet_potato", "purple_sweet_potato", "taro",
  "pumpkin", "banana", "mango", "avocado", "orange", "mandarin", "pomelo", "grapefruit", "lemon", "apple",
]);

/** Days a cut piece of loose produce keeps in the fridge (FoodKeeper, cut vegetables). */
export const PIECE_OPEN_DAYS = 3;

/**
 * Foods planned at their cooked or soaked weight but bought dry and kept in
 * the pantry (rice, quinoa, dried wood ear), each with the dry food's name.
 * The list buys them by that name, a whole bag (RETAIL_PACK).
 */
export const BOUGHT_DRY: Readonly<Record<string, string>> = { rice_cooked: "大米", brown_rice_cooked: "糙米", quinoa_cooked: "藜麦", wood_ear: "干木耳" };

/**
 * Rows whose generated numbers are replaced. The table's avocado is a Taiwan
 * variety (D0900301, 80 kcal and 6.8 g fat per 100 g); the avocado sold in
 * China and the US is Hass, so the row reads USDA FDC 171706 (SR Legacy,
 * "Avocados, raw, California") instead.
 */
export const NUTRIENT_OVERRIDES: Readonly<
  Record<string, { kcal: number; protein: number; fat: number; carbs: number; source: FoodSource }>
> = {
  avocado: {
    kcal: 167, protein: 2.0, fat: 15.4, carbs: 8.6,
    source: { kind: "usda", fdcId: 171706, dataset: "SR Legacy", name: "Avocados, raw, California" },
  },
};

/** Common spoken Chinese aliases merged onto foods without modifying generated food-table.ts. */
export const EXTRA_ALIASES: Readonly<Record<string, readonly string[]>> = {
  chicken_thigh: ["鸡腿", "鸡腿块", "带骨鸡腿", "鸡腿肉丁"],
  chicken_breast: ["鸡胸肉", "鸡胸脯", "鸡胸脯肉", "鸡胸肉丁", "鸡肉丁", "鸡丁"],
  beef_shank_raw: ["牛腱子", "生牛腱", "牛展"],
  spiced_dried_tofu: ["卤豆干"],
  frozen_shrimp: ["冷冻虾仁", "大虾仁", "鲜虾仁"],
  salmon: ["三文鱼排", "三文鱼柳"],
  cod: ["鳕鱼块", "鳕鱼排"],
  brown_rice_cooked: ["糙米"],
  rice_cooked: ["大米", "白米"],
  quinoa_cooked: ["藜麦"],
  red_bell_pepper: ["红菜椒"],
  black_soybean_dry: ["干黑豆", "黑豆干", "黑豆（干）", "生黑豆"],
  soybean_dry: ["干黄豆", "黄豆（干）", "生黄豆"],
  wood_ear: ["干木耳", "水发木耳"],
};

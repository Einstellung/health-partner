import { DEFAULT_KITCHEN, type Equipment } from "../dishes/types";
import { foodById, type Food } from "../nutrition/foods";
import type { PlanLibrary } from "../planner/library";
import type { ComponentCookMethod, ComponentKind } from "./types";

export const BATCH_PROTEIN_IDS: readonly string[] = [
  "chicken_breast",
  "chicken_thigh",
  "chicken_tender",
  "beef_shank_raw",
  "lean_beef",
  "lean_pork_leg",
  "pork_tenderloin",
  "firm_tofu",
  "dried_tofu",
  "spiced_dried_tofu",
  "egg",
  "braised_beef_shank",
  "ready_chicken_breast",
  "tea_egg",
  "canned_chickpeas",
  "canned_black_beans",
  "canned_kidney_beans",
];

export const FRESH_PROTEIN_IDS: readonly string[] = [
  "frozen_shrimp",
  "white_shrimp",
  "salmon",
  "cod",
  "basa_fillet",
  "frozen_tilapia_fillet",
  "scallop",
  "squid",
  "beef_hotpot_slices",
  "canned_tuna_water",
  "canned_salmon",
  "canned_sardine",
  "canned_mackerel_tomato",
];

export const BATCH_STAPLE_IDS: readonly string[] = [
  "potato",
  "baby_potato",
  "sweet_potato",
  "purple_sweet_potato",
  "waxy_corn_cob",
  "sweet_corn_cob",
  "chinese_yam",
  "taro",
  "brown_rice_cooked",
  "multigrain_rice_raw",
  "rice_cooked",
  "millet_raw",
  "quinoa_cooked",
];

export const FRESH_STAPLE_IDS: readonly string[] = [
  "oats",
  "whole_wheat_pita",
  "whole_wheat_tortilla",
  "whole_wheat_toast",
  "steamed_bun",
  "whole_wheat_bun",
  "microwave_grain_rice",
  "soba_fresh",
  "whole_wheat_pasta_dry",
];

export const BATCH_VEG_IDS: readonly string[] = [
  "carrot",
  "pumpkin",
  "white_radish",
  "lotus_root",
  "shiitake",
  "king_oyster_mushroom",
  "button_mushroom",
  "zucchini",
  "cauliflower",
  "kelp_knot",
  "wood_ear",
];

export const FRESH_VEG_IDS: readonly string[] = [
  "frozen_broccoli",
  "frozen_spinach",
  "frozen_green_beans",
  "frozen_cauliflower",
  "frozen_edamame",
  "frozen_peas",
  "broccoli",
  "bok_choy",
  "pak_choi_white",
  "spinach",
  "choy_sum",
  "gai_lan",
  "asparagus",
  "okra",
  "green_beans",
  "enoki",
  "red_bell_pepper",
  "yellow_bell_pepper",
  "green_pepper",
  "cherry_tomato",
  "tomato",
  "cucumber",
  "romaine",
  "red_cabbage",
];

const BATCH_SET: Readonly<Record<ComponentKind, ReadonlySet<string>>> = {
  protein: new Set(BATCH_PROTEIN_IDS),
  staple: new Set(BATCH_STAPLE_IDS),
  veg: new Set(BATCH_VEG_IDS),
};

const FRESH_SET: Readonly<Record<ComponentKind, ReadonlySet<string>>> = {
  protein: new Set(FRESH_PROTEIN_IDS),
  staple: new Set(FRESH_STAPLE_IDS),
  veg: new Set(FRESH_VEG_IDS),
};

const ALL_SET: Readonly<Record<ComponentKind, ReadonlySet<string>>> = {
  protein: new Set([...BATCH_PROTEIN_IDS, ...FRESH_PROTEIN_IDS]),
  staple: new Set([...BATCH_STAPLE_IDS, ...FRESH_STAPLE_IDS]),
  veg: new Set([...BATCH_VEG_IDS, ...FRESH_VEG_IDS]),
};

const RICE_IDS = new Set<string>([
  "rice_cooked",
  "brown_rice_cooked",
  "multigrain_rice_raw",
  "black_rice_raw",
  "millet_raw",
]);

const READY_TO_EAT = new Set<string>([
  "braised_beef_shank",
  "ready_chicken_breast",
  "tea_egg",
  "dried_tofu",
  "spiced_dried_tofu",
  "canned_chickpeas",
  "canned_black_beans",
  "canned_kidney_beans",
  "canned_tuna_water",
  "canned_salmon",
  "canned_sardine",
  "canned_mackerel_tomato",
  "whole_wheat_toast",
  "whole_wheat_pita",
  "whole_wheat_tortilla",
  "oats",
  "cherry_tomato",
  "tomato",
  "cucumber",
  "romaine",
  "red_cabbage",
]);

export function isRiceFood(foodId: string): boolean {
  return RICE_IDS.has(foodId);
}

export function isCatalogFood(foodId: string, kind: ComponentKind): boolean {
  return ALL_SET[kind].has(foodId);
}

export interface PrepMeasure {
  basis: "dry_for_cooked" | "as_planned";
  prepGrams: number;
  cookedGrams: number;
  label: string;
}

/**
 * Converts planned (nutritional) grams into actual kitchen prep measure grams.
 * For dry grains stored cooked in FOOD_TABLE (e.g. brown_rice_cooked), derives dry rinse weight from pack yield.
 */
export function prepMeasureGrams(foodId: string, plannedTotalGrams: number): PrepMeasure {
  const cookedGrams = Math.max(0, Math.round(plannedTotalGrams));
  const food = foodById(foodId);
  if (food?.boughtDry && food.pack?.labelG && food.pack.grams > 0 && cookedGrams > 0) {
    const dryYield = food.pack.grams / food.pack.labelG;
    const rawDry = cookedGrams / dryYield;
    const prepGrams = rawDry < 20 ? Math.max(1, Math.round(rawDry)) : Math.max(10, Math.round(rawDry / 5) * 5);
    return {
      basis: "dry_for_cooked",
      prepGrams,
      cookedGrams,
      label: `${prepGrams}g dry -> ~${cookedGrams}g cooked`,
    };
  }
  return {
    basis: "as_planned",
    prepGrams: cookedGrams,
    cookedGrams,
    label: `${cookedGrams}g`,
  };
}

export function canUseComponentFood(
  foodId: string,
  kind: ComponentKind,
  mode: "batch" | "fresh",
): { ok: boolean; reason?: string } {
  const food = foodById(foodId);
  if (!food) return { ok: false, reason: `Unknown food "${foodId}".` };
  const roleOk =
    kind === "protein"
      ? food.roles.includes("protein")
      : kind === "staple"
        ? food.roles.includes("staple")
        : food.roles.includes("veg");
  if (!roleOk) {
    return { ok: false, reason: `${food.zh} (${foodId}) cannot serve as a ${kind} component.` };
  }
  if (!ALL_SET[kind].has(foodId)) {
    return {
      ok: false,
      reason: `${food.zh} (${foodId}) is not in the verified component ${kind} catalog (run \`cooking component foods --kind ${kind}\`).`,
    };
  }
  if (mode === "fresh") {
    return { ok: true };
  }
  if (food.proteinCategory === "seafood" || food.tags.includes("fish") || food.tags.includes("seafood")) {
    return {
      ok: false,
      reason: `${food.zh} (${foodId}) is fish/seafood; reheating makes it dry and fishy, so cook it fresh in 3–5 min at the meal.`,
    };
  }
  if (foodId === "beef_hotpot_slices") {
    return {
      ok: false,
      reason: `${food.zh} (${foodId}) is thin-sliced meat that turns tough when reheated; blanch/steam it fresh in 2–3 min at the meal.`,
    };
  }
  if (BATCH_SET[kind].has(foodId)) return { ok: true };
  if (kind === "veg" && FRESH_SET.veg.has(foodId)) {
    return {
      ok: false,
      reason: `${food.zh} (${foodId}) turns soft or watery if stored cooked; cook or wash it fresh at the meal.`,
    };
  }
  if (kind === "protein" && FRESH_SET.protein.has(foodId)) {
    return {
      ok: false,
      reason: `${food.zh} (${foodId}) is best served fresh at the meal rather than batch-cooked.`,
    };
  }
  if (kind === "staple" && FRESH_SET.staple.has(foodId)) {
    return {
      ok: false,
      reason: `${food.zh} (${foodId}) is warmed/cooked fresh in a few minutes rather than batch-cooked.`,
    };
  }
  return { ok: false, reason: `${food.zh} (${foodId}) cannot be batch-prepped as ${kind}.` };
}

export function canBatchFood(foodId: string, kind: ComponentKind): { ok: boolean; reason?: string } {
  return canUseComponentFood(foodId, kind, "batch");
}

export interface MethodRoute {
  method: ComponentCookMethod;
  device: Equipment | "counter";
  activeMin: number;
  waitMin: number;
  zh: string;
  en: string;
}

const DEFAULT_SET: ReadonlySet<Equipment> = new Set(DEFAULT_KITCHEN);

function routesForFood(foodId: string, kind: ComponentKind, grams?: number): MethodRoute[] {
  const food = foodById(foodId);
  if (foodId === "quinoa_cooked") {
    return [
      { method: "simmer", device: "rice_cooker", activeMin: 3, waitMin: 20, zh: "藜麦淘洗加水用电饭煲煮熟", en: "rinse and cook quinoa in rice cooker" },
      { method: "simmer", device: "stove", activeMin: 3, waitMin: 15, zh: "藜麦淘洗加 2 倍水加盖小火焖煮 15 分钟", en: "simmer rinsed quinoa covered 15 min until tender" },
    ];
  }
  if (foodId === "oats") {
    return [
      { method: "microwave", device: "microwave", activeMin: 1, waitMin: 2, zh: "燕麦片加热水或牛奶微波 2 分钟", en: "microwave oats with hot water for 2 min" },
      { method: "boil", device: "stove", activeMin: 2, waitMin: 3, zh: "燕麦片加沸水小火煮 3 分钟", en: "simmer oats 3 min until soft" },
    ];
  }
  if (foodId === "microwave_grain_rice" || foodId === "steamed_bun" || foodId === "whole_wheat_bun") {
    return [
      { method: "microwave", device: "microwave", activeMin: 1, waitMin: 2, zh: "微波炉高火加热 2 分钟", en: "microwave 2 min until steaming hot" },
      { method: "steam", device: "steamer", activeMin: 2, waitMin: 6, zh: "上锅蒸 5–6 分钟热透", en: "steam 5–6 min until heated through" },
      { method: "steam", device: "stove", activeMin: 2, waitMin: 6, zh: "加蒸笼热锅蒸 6 分钟", en: "steam over simmering water 6 min" },
    ];
  }
  if (foodId === "soba_fresh" || foodId === "whole_wheat_pasta_dry") {
    return [
      {
        method: "boil",
        device: "stove",
        activeMin: 3,
        waitMin: foodId === "whole_wheat_pasta_dry" ? 9 : 4,
        zh: foodId === "whole_wheat_pasta_dry" ? "沸水下全麦意面煮 9 分钟捞出沥干" : "沸水下鲜荞麦面煮 3–4 分钟捞出过水",
        en: foodId === "whole_wheat_pasta_dry" ? "boil whole-wheat pasta 9 min until al dente, drain" : "boil fresh soba 3–4 min and drain",
      },
    ];
  }
  if (foodId === "kelp_knot") {
    return [
      { method: "boil", device: "stove", activeMin: 2, waitMin: 6, zh: "海带结洗净沸水煮 5–6 分钟捞出", en: "boil kelp knots 5–6 min until tender, drain" },
    ];
  }
  if (foodId === "wood_ear") {
    return [
      { method: "boil", device: "stove", activeMin: 3, waitMin: 3, zh: "干木耳提前泡发洗净去蒂，沸水焯烫 2–3 分钟捞出沥干", en: "soak dried wood ear, wash, blanch 2–3 min in boiling water and drain" },
      { method: "microwave", device: "microwave", activeMin: 2, waitMin: 2, zh: "泡发木耳洗净加一勺水盖盖微波 2 分钟", en: "microwave soaked wood ear covered with a splash of water 2 min" },
    ];
  }
  if (READY_TO_EAT.has(foodId)) {
    if (kind === "veg") {
      return [{ method: "raw", device: "counter", activeMin: 2, waitMin: 0, zh: "洗净切好直接拌汁", en: "wash and slice for the plate" }];
    }
    return [{ method: "raw", device: "counter", activeMin: 2, waitMin: 0, zh: "拆袋/切块直接分装", en: "slice/portion ready-to-eat" }];
  }
  if (isRiceFood(foodId)) {
    return [
      { method: "simmer", device: "rice_cooker", activeMin: 3, waitMin: 35, zh: "淘洗加水用电饭煲煮熟", en: "rinse and cook in rice cooker" },
      { method: "pressure_cook", device: "pressure_cooker", activeMin: 3, waitMin: 20, zh: "淘洗加水用压力锅煮熟", en: "rinse and pressure-cook" },
      { method: "simmer", device: "stove", activeMin: 5, waitMin: 25, zh: "加水煮开后小火焖熟", en: "simmer covered on stove until tender" },
    ];
  }
  if (foodId === "beef_shank_raw" || foodId === "lean_beef") {
    return [
      { method: "pressure_cook", device: "pressure_cooker", activeMin: 8, waitMin: 35, zh: "切大块焯水后加姜葱料酒，压力锅压熟冷藏切片", en: "blanch and pressure-cook tender, chill for slicing" },
      { method: "simmer", device: "stove", activeMin: 10, waitMin: 60, zh: "冷水焯水后加姜片、葱段与少许料酒去腥，小火慢炖至筷子可扎透，冷藏切片", en: "blanch and simmer gently with ginger, scallion & cooking wine until tender, chill for slicing" },
    ];
  }
  if (foodId === "chicken_breast" || foodId === "chicken_thigh" || foodId === "chicken_tender" || foodId === "pork_tenderloin" || foodId === "lean_pork_leg") {
    return [
      { method: "air_fryer", device: "air_fryer", activeMin: 5, waitMin: 16, zh: "切块加料酒、姜蒜、黑胡椒与少许底盐抓匀，空气炸锅 185°C 烤熟", en: "toss with cooking wine, ginger-garlic, black pepper & a pinch of salt; air-fry at 185°C until cooked through" },
      { method: "roast", device: "oven", activeMin: 5, waitMin: 22, zh: "切块加料酒、姜蒜、黑胡椒与少许底盐抓匀，烤箱 200°C 烤熟", en: "toss with cooking wine, ginger-garlic, black pepper & a pinch of salt; roast at 200°C until cooked through" },
      { method: "pan_sear", device: "stove", activeMin: 6, waitMin: 10, zh: "切片/切块加料酒、姜蒜、黑胡椒与少许底盐抓匀，平底锅少油（从当餐油预算取约 3–5g/份）中小火双面煎至微焦熟透", en: "marinate with cooking wine, ginger-garlic, black pepper & a pinch of salt; pan-sear in ~3–5g oil/portion over medium-low until lightly browned and cooked through" },
      { method: "steam", device: "steamer", activeMin: 5, waitMin: 15, zh: "切块加姜片、葱段、料酒与少许底盐抓匀，上锅蒸 15 分钟至熟透", en: "toss with ginger, scallion, cooking wine & a pinch of salt; steam 15 min until cooked through" },
      { method: "simmer", device: "stove", activeMin: 5, waitMin: 15, zh: "冷水下锅加姜片、葱段、料酒与少许花椒/底盐，微沸焖煮 12–15 分钟去腥熟透", en: "poach from cold water with ginger, scallion, cooking wine & a pinch of Sichuan pepper/salt at a bare simmer 12–15 min until cooked through" },
    ];
  }
  if (foodId === "egg") {
    return [
      {
        method: "boil",
        device: "stove",
        activeMin: 1,
        waitMin: 10,
        zh: "冷水下锅水开后煮满 10 分钟至蛋黄完全凝固（勿做溏心），过凉水后带壳冷藏（吃前现剥）",
        en: "boil 10 min until yolks are fully set (no runny yolks), cool in cold water, chill unpeeled (peel just before eating)",
      },
      {
        method: "steam",
        device: "steamer",
        activeMin: 1,
        waitMin: 10,
        zh: "带壳上汽蒸满 10 分钟至蛋黄完全凝固，过凉水后带壳冷藏（吃前现剥）",
        en: "steam unpeeled 10 min until yolks are fully set, cool, chill unpeeled",
      },
    ];
  }
  if (foodId === "firm_tofu") {
    return [
      { method: "steam", device: "steamer", activeMin: 3, waitMin: 10, zh: "北豆腐切大块蒸 10 分钟定型去豆腥", en: "cube firm tofu and steam 10 min" },
      { method: "microwave", device: "microwave", activeMin: 2, waitMin: 4, zh: "北豆腐切块盖盖微波 4 分钟定型", en: "cube firm tofu and microwave 4 min" },
      { method: "boil", device: "stove", activeMin: 3, waitMin: 6, zh: "北豆腐切块沸水焯煮 5 分钟捞出沥干", en: "blanch cubed firm tofu 5 min and drain" },
    ];
  }
  if (kind === "protein" && (food?.proteinCategory === "seafood" || foodId === "beef_hotpot_slices")) {
    return [
      { method: "boil", device: "stove", activeMin: 3, waitMin: 2, zh: "沸水加姜片、葱段与少许料酒烫/涮 2–3 分钟去腥至断生捞出", en: "blanch in simmering water with ginger, scallion & cooking wine 2–3 min until just cooked" },
      { method: "steam", device: "steamer", activeMin: 2, waitMin: 6, zh: "铺姜片、葱段淋少许料酒上汽清蒸 6 分钟去腥至熟", en: "steam with ginger, scallion & cooking wine 6 min until opaque and tender" },
      { method: "microwave", device: "microwave", activeMin: 2, waitMin: 3, zh: "加姜片与少许料酒盖盖微波高火 3 分钟去腥蒸熟", en: "microwave covered with ginger & cooking wine 3 min until cooked through" },
    ];
  }
  if (kind === "staple") {
    if (grams !== undefined && grams > 500) {
      const batches = Math.ceil(grams / 450);
      return [
        { method: "pressure_cook", device: "pressure_cooker", activeMin: 5, waitMin: 15, zh: "洗净切大块加水，电压力锅上汽压 12–15 分钟至软", en: "wash, chunk, and pressure-cook 12–15 min until tender" },
        { method: "steam", device: "steamer", activeMin: 5, waitMin: 25, zh: "洗净切块/整根上锅蒸约 25 分钟至筷子轻松扎透", en: "steam 25 min until fork-tender" },
        { method: "steam", device: "stove", activeMin: 5, waitMin: 25, zh: "洗净切块/整根上灶台蒸笼蒸约 25 分钟至筷子轻松扎透", en: "steam on stove with steamer basket ~25 min until fork-tender" },
        { method: "boil", device: "stove", activeMin: 5, waitMin: 20, zh: "洗净切块冷水下锅煮约 20 分钟至软，沥干", en: "boil ~20 min until tender and drain" },
        { method: "microwave", device: "microwave", activeMin: 4, waitMin: batches * 7, zh: `分 ${batches} 批加一勺水盖盖微波，每批约 7 分钟至软`, en: `microwave covered in ${batches} batches (~7 min each) until soft` },
      ];
    }
    return [
      { method: "steam", device: "steamer", activeMin: 4, waitMin: 22, zh: "洗净切块/整根上锅蒸至筷子轻松扎透", en: "steam 20–25 min until fork-tender" },
      { method: "steam", device: "stove", activeMin: 4, waitMin: 22, zh: "洗净切块/整根上灶台蒸笼蒸 20–25 分钟至筷子轻松扎透", en: "steam on stove with steamer basket 20–25 min until fork-tender" },
      { method: "microwave", device: "microwave", activeMin: 3, waitMin: 8, zh: "加一勺水盖盖微波高火 7–8 分钟至软", en: "microwave covered with a splash of water 7–8 min until soft" },
      { method: "boil", device: "stove", activeMin: 4, waitMin: 18, zh: "冷水下锅煮 15–18 分钟至软，沥干", en: "boil 15–18 min until tender and drain" },
    ];
  }
  if (food?.category === "frozen") {
    return [
      { method: "microwave", device: "microwave", activeMin: 2, waitMin: 4, zh: "冷冻直接加一勺水盖盖微波 3–4 分钟", en: "microwave from frozen with a splash of water 3–4 min" },
      { method: "boil", device: "stove", activeMin: 2, waitMin: 3, zh: "开水直接焯熟 3 分钟捞出沥干", en: "blanch from frozen 3 min and drain" },
    ];
  }
  if (kind === "veg") {
    const isBatchVeg = BATCH_SET.veg.has(foodId);
    if (isBatchVeg && grams !== undefined && grams > 600) {
      const batches = Math.ceil(grams / 500);
      return [
        { method: "steam", device: "steamer", activeMin: 5, waitMin: 12, zh: "切块上锅蒸约 12 分钟至软", en: "cut and steam ~12 min until tender" },
        { method: "steam", device: "stove", activeMin: 5, waitMin: 14, zh: "切块上灶台蒸笼蒸约 14 分钟至软", en: "cut and steam on stove with steamer basket ~14 min until tender" },
        { method: "pressure_cook", device: "pressure_cooker", activeMin: 4, waitMin: 10, zh: "切大块加水，电压力锅上汽压 6–8 分钟至软", en: "chunk and pressure-cook 6–8 min until tender" },
        { method: "boil", device: "stove", activeMin: 5, waitMin: 8, zh: "切块沸水煮 6–8 分钟捞出沥干", en: "cut and simmer 6–8 min until tender, drain" },
        { method: "air_fryer", device: "air_fryer", activeMin: 5, waitMin: 14, zh: "切块少油拌匀，空气炸锅 190°C 烤熟", en: "cut, toss lightly, and air-fry at 190°C until tender" },
        { method: "roast", device: "oven", activeMin: 5, waitMin: 22, zh: "切块铺烤盘，烤箱 200°C 烤至微焦软甜", en: "cut and roast at 200°C until tender" },
        { method: "microwave", device: "microwave", activeMin: 4, waitMin: batches * 5, zh: `分 ${batches} 批加一勺水盖盖微波，每批约 5 分钟至软`, en: `microwave covered in ${batches} batches (~5 min each) until tender` },
      ];
    }
    if (grams !== undefined && grams > 600) {
      const batches = Math.ceil(grams / 500);
      return [
        { method: "steam", device: "steamer", activeMin: 5, waitMin: 12, zh: "切块上锅蒸约 12 分钟至软", en: "cut and steam ~12 min until tender" },
        { method: "pressure_cook", device: "pressure_cooker", activeMin: 4, waitMin: 10, zh: "切大块加水，电压力锅上汽压 6–8 分钟至软", en: "chunk and pressure-cook 6–8 min until tender" },
        { method: "boil", device: "stove", activeMin: 5, waitMin: 8, zh: "切块沸水煮 6–8 分钟捞出沥干", en: "cut and simmer 6–8 min until tender, drain" },
        { method: "air_fryer", device: "air_fryer", activeMin: 5, waitMin: 14, zh: "切块少油拌匀，空气炸锅 190°C 烤熟", en: "cut, toss lightly, and air-fry at 190°C until tender" },
        { method: "roast", device: "oven", activeMin: 5, waitMin: 22, zh: "切块铺烤盘，烤箱 200°C 烤至微焦软甜", en: "cut and roast at 200°C until tender" },
        { method: "microwave", device: "microwave", activeMin: 4, waitMin: batches * 5, zh: `分 ${batches} 批加一勺水盖盖微波，每批约 5 分钟至软`, en: `microwave covered in ${batches} batches (~5 min each) until tender` },
      ];
    }
    if (isBatchVeg) {
      return [
        { method: "air_fryer", device: "air_fryer", activeMin: 4, waitMin: 12, zh: "切块少油拌匀，空气炸锅 190°C 烤熟", en: "cut, toss lightly, and air-fry at 190°C until tender" },
        { method: "roast", device: "oven", activeMin: 4, waitMin: 20, zh: "切块铺烤盘，烤箱 200°C 烤至微焦软甜", en: "cut and roast at 200°C until tender" },
        { method: "steam", device: "steamer", activeMin: 4, waitMin: 10, zh: "切块上锅蒸 10 分钟至软", en: "cut and steam 10 min until tender" },
        { method: "steam", device: "stove", activeMin: 4, waitMin: 12, zh: "切块上灶台蒸笼蒸约 12 分钟至软", en: "cut and steam on stove with steamer basket ~12 min until tender" },
        { method: "microwave", device: "microwave", activeMin: 3, waitMin: 5, zh: "切块加一勺水盖盖微波 5 分钟", en: "cut and microwave covered 5 min" },
        { method: "boil", device: "stove", activeMin: 4, waitMin: 6, zh: "切块沸水煮 5–6 分钟捞出沥干", en: "cut and simmer 5–6 min until tender, drain" },
      ];
    }
    return [
      { method: "air_fryer", device: "air_fryer", activeMin: 4, waitMin: 12, zh: "切块少油拌匀，空气炸锅 190°C 烤熟", en: "cut, toss lightly, and air-fry at 190°C until tender" },
      { method: "roast", device: "oven", activeMin: 4, waitMin: 20, zh: "切块铺烤盘，烤箱 200°C 烤至微焦软甜", en: "cut and roast at 200°C until tender" },
      { method: "steam", device: "steamer", activeMin: 4, waitMin: 10, zh: "切块上锅蒸 10 分钟至软", en: "cut and steam 10 min until tender" },
      { method: "microwave", device: "microwave", activeMin: 3, waitMin: 5, zh: "切块加一勺水盖盖微波 5 分钟", en: "cut and microwave covered 5 min" },
      { method: "boil", device: "stove", activeMin: 4, waitMin: 6, zh: "切块沸水煮 5–6 分钟捞出沥干", en: "cut and simmer 5–6 min until tender, drain" },
    ];
  }
  return [
    { method: "simmer", device: "stove", activeMin: 5, waitMin: 15, zh: "锅中煮熟后沥干冷藏", en: "cook on stove until tender and chill" },
  ];
}

export function pickMethodForFood(
  foodId: string,
  kind: ComponentKind,
  kitchen: ReadonlySet<Equipment> = DEFAULT_SET,
  requested?: ComponentCookMethod,
  grams?: number,
): MethodRoute {
  const routes = routesForFood(foodId, kind, grams);
  const fits = (r: MethodRoute) => r.device === "counter" || kitchen.has(r.device);
  if (requested) {
    const exact = routes.find((r) => r.method === requested && fits(r));
    if (exact) return exact;
  }
  return routes.find(fits) ?? routes[routes.length - 1]!;
}

export interface SessionBatchRouteInput {
  id: string;
  food: string;
  kind: ComponentKind;
  method?: ComponentCookMethod;
  prepGrams: number;
}

export function resolveSessionComponentRoutes(
  batches: readonly SessionBatchRouteInput[],
  kitchen: ReadonlySet<Equipment>,
  burners = 2,
): Map<string, MethodRoute> {
  const result = new Map<string, MethodRoute>();
  for (const b of batches) {
    result.set(b.id, pickMethodForFood(b.food, b.kind, kitchen, b.method, b.prepGrams));
  }
  if (!kitchen.has("stove") || burners < 2) return result;

  const hasLongProteinBraise = batches.some((b) => {
    if (b.kind !== "protein") return false;
    const r = result.get(b.id)!;
    return r.device === "pressure_cooker" && r.waitMin >= 20;
  });
  if (!hasLongProteinBraise) return result;

  const fits = (r: MethodRoute) => r.device === "counter" || kitchen.has(r.device);
  for (const b of batches) {
    if (b.kind !== "staple" || b.method === "pressure_cook") continue;
    const current = result.get(b.id)!;
    if (current.device !== "pressure_cooker") continue;

    if (isRiceFood(b.food)) {
      result.set(b.id, {
        method: "simmer",
        device: "stove",
        activeMin: 5,
        waitMin: 25,
        zh: "加水煮开后加盖小火焖熟（压力锅正炖肉，改用灶台并行煮饭省约 20 分钟）",
        en: "bring to a boil and simmer covered on stove (runs in parallel while pressure cooker braises meat)",
      });
    } else {
      const candidates = routesForFood(b.food, b.kind, b.prepGrams).filter(
        (r) => r.device !== "pressure_cooker" && fits(r),
      );
      const offloaded =
        candidates.find((r) => r.method === "steam" && r.device === "steamer") ??
        candidates.find((r) => r.method === "steam" && r.device === "stove") ??
        candidates.find((r) => r.method === "boil" && r.device === "stove") ??
        candidates[0];
      if (offloaded) result.set(b.id, offloaded);
    }
  }
  return result;
}

export function freshFinishText(
  foodId: string,
  kind: ComponentKind,
  kitchen: ReadonlySet<Equipment>,
  zh: boolean,
  requested?: ComponentCookMethod,
): string {
  const f = foodById(foodId);
  const name = f ? (zh ? f.zh.replace(/（[^）]*）$/, "") : f.en || f.id) : foodId;
  const r = pickMethodForFood(foodId, kind, kitchen, requested);
  return zh ? `${name}（${r.zh}）` : `${name} (${r.en})`;
}

export function listCatalogFoods(
  lib: Pick<PlanLibrary, "foodBlocked">,
  kind?: ComponentKind,
): { kind: ComponentKind; batchable: boolean; food: Food }[] {
  const kinds: ComponentKind[] = kind ? [kind] : ["protein", "staple", "veg"];
  const out: { kind: ComponentKind; batchable: boolean; food: Food }[] = [];
  for (const k of kinds) {
    for (const id of ALL_SET[k]) {
      const f = foodById(id);
      if (!f || lib.foodBlocked(id)) continue;
      out.push({ kind: k, batchable: BATCH_SET[k].has(id), food: f });
    }
  }
  return out;
}

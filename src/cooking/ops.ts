import { createHash } from "node:crypto";
import { addDays, daysBetween, isoWeekday } from "../shared/day";
import { isObject } from "../shared/json";
import {
  appendWeightEntry,
  saveHealthProfile,
  weightTrendText,
  type Goal as HealthGoal,
  type HealthProfile,
  type Sex,
  type TrainingTime,
  type WorkActivity,
} from "../shared/profile";
import { dataDir } from "../shared/store";
import { autoGenerateComponentDraft, fillComponentDraft, type AutoComponentCandidate, type AutoComponentOptions } from "./component/auto";
import { canBatchFood, listCatalogFoods, pickMethodForFood, prepMeasureGrams, resolveSessionComponentRoutes } from "./component/catalog";
import { checkComponentDraft, hardComponentProblems, type ComponentDraftResult } from "./component/checks";
import { allDippingSauces, sauceBlocked, sauceById, sauceTotals } from "./component/sauces";
import { customSauceFoodId, deleteUserSauce, saveUserSauce } from "./component/user-sauces";
import { componentBatchRawRange, componentPackList, type SolvedComponentPlan } from "./component/solve";
import {
  defaultComponentPrepSteps,
  formatComponentStorageText,
  planComponentStorage,
  scopeComponentStorageToSession,
  unusedInventoryRawWarnings,
} from "./component/storage";
import {
  checkComponentRecord,
  componentShoppingList,
  madeOnlyComponentDraft,
  madeOnlyComponentPlan,
  resolveComponentWeek,
  weekFromComponentDraft,
} from "./component/to-week";
import {
  ALL_COMPONENT_MEALS,
  draftIncludesMeal,
  isBatchRef,
  parseComponentDraft,
  type ComponentBatch,
  type ComponentDraft,
  type ComponentKind,
} from "./component/types";
import { oilRefused } from "./dishes/house-oil";
import { DEFAULT_KITCHEN, type Dish, type Equipment } from "./dishes/types";
import { deleteUserDish, saveUserDish } from "./dishes/user-dishes";
import { finishingFor } from "./finish/finishing";
import { tonightNotes } from "./finish/tonight";
import {
  carryoverFromStorage,
  defaultGramsForFood,
  defaultPlaceForFood,
  inventoryToAutoHints,
  inventoryToHaveMap,
  isCondimentOrOil,
  type CookingInventory,
  type InventoryAmountSource,
  type InventoryItem,
  type InventoryPlace,
} from "./inventory";
import { getLocale, translate } from "./messages";
import {
  deleteFoodOverride,
  kjToKcal,
  loadFoodOverrides,
  saveFoodOverride,
} from "./nutrition/food-overrides";
import {
  FOODS,
  FOOD_TAGS,
  builtInFoodById,
  dislikeKnown,
  dryToPlannedGrams,
  findFood,
  findFoodCandidates,
  foodAllowed,
  foodById,
  isGenericCategoryQuery,
} from "./nutrition/foods";
import {
  COOKING_OILS,
  COOK_PARTS,
  isCookingOil,
  type CookPart,
  type CookingOil,
  type Effort,
  type Profile,
  type Targets,
} from "./nutrition/targets";
import { targetsOf } from "./plan/solve-week";
import {
  addReaderItem,
  currentList,
  freshShoppingList,
  isOnHand,
  markShoppingDone as markShoppingDonePure,
  reconcileShoppingList,
  removeShoppingItem as removeShoppingItemPure,
  replaceShoppingItem as replaceShoppingItemPure,
} from "./plan/shopping";
import {
  CATEGORY_ORDER,
  KEEPS_ORDER,
  MEAL_KEYS,
  MEAL_MODES,
  type Deviation,
  type IngredientCategory,
  type KeepsClass,
  type MealKey,
  type MealMode,
  type PlannerRecord,
  type PrepRun,
  type ShoppingItem,
  type ShoppingState,
  type WeekPlan,
} from "./plan/types";
import { applyDeviation } from "./plan/week";
import { checkDraft, type DraftResult } from "./planner/checks";
import {
  DEFAULT_PLAN_DAYS,
  MAX_DRAFT_ROUNDS,
  MAX_PLAN_DAYS,
  PREP_DAY,
  isBatchMain,
  parseDraft,
  sortSessions,
  type DraftBatch,
  type PlanDraft,
} from "./planner/draft";
import { fillDraft } from "./planner/fill";
import { equipmentNamed, kitchenOf, planLibrary, type PlanLibrary } from "./planner/library";
import { libraryListing } from "./planner/listing";
import { packList, lessHave, isRawFlesh, shownName } from "./planner/packs";
import { prepMinutes } from "./planner/prep";
import { sessionForMeal } from "./planner/rice";
import {
  draftContext,
  editedPicks,
  redraft,
  revisionPicks,
} from "./planner/redraft";
import { planDayTargets, potRawRange, prepDayTargets, type SolvedPlan } from "./planner/solve";
import { planStorage, storageText, type StoragePlan, type StorageText } from "./planner/storage";
import { checkPlannerRecord, plannerSolveOf, resolvePlannerWeek, weekFromDraft } from "./planner/to-week";
import { plannerShoppingList } from "./planner/trip";
import {
  applyRegionLocale,
  loadContext,
  saveCookingPrefs,
  saveDraftFile,
  saveHistory,
  saveInventory,
  savePlanFile,
  saveProfilePair,
  toCharter,
  toLegacyProfile,
  undoLastPlanSnapshot,
  type CookingHistory,
  type CookingPrefs,
  type DraftFile,
  type LoadedCookingContext,
} from "./state";
import {
  MORE_DEFAULT_MIN,
  reschedule,
  runMinute,
  startRun,
  type StepEventKind,
} from "./timeline/run";
import { kitchenFor, schedule } from "./timeline/schedule";
import {
  PACK_STEP_ID,
  RICE_POT,
  readPrepSteps,
  renumber,
  withPackStep,
  type PrepStep,
} from "./timeline/steps";
import {
  runFor,
  sayLeft,
  sayNext,
  sayNow,
  timelineMinutes,
  timelineView,
  type TimelineView,
} from "./timeline/view";
import { categoryLabel, mealsView, shoppingNote, targetsSummary, weekdayName } from "./view";

export interface OpResult<T = Record<string, unknown>> {
  ok: boolean;
  data: T;
  text: string;
}

const ok = <T>(data: T, text: string): OpResult<T> => ({ ok: true, data, text });
const fail = <T>(data: T, text: string): OpResult<T> => ({ ok: false, data, text });

function isSessionPrepped(rec: PlannerRecord, sessionId: string, isFirst: boolean): boolean {
  return Boolean(rec.preppedBySession?.[sessionId] ?? (isFirst ? rec.preppedAt : undefined));
}

function getSessionPrepRun(rec: PlannerRecord | undefined, sessionId: string, isFirst: boolean): PrepRun | undefined {
  if (!rec) return undefined;
  return rec.prepRuns?.[sessionId] ?? (isFirst ? rec.prepRun : undefined);
}

function libraryContextProfile(ctx: LoadedCookingContext): Pick<Profile, "kitchen" | "dislikes" | "unavailable" | "cookingOil"> {
  if (ctx.health) return toLegacyProfile(ctx.health, ctx.prefs);
  return {
    kitchen: ctx.prefs.kitchen.length ? ctx.prefs.kitchen : [...DEFAULT_KITCHEN],
    dislikes: ctx.prefs.dislikes,
    unavailable: ctx.prefs.unavailable,
    ...(ctx.prefs.cookingOil ? { cookingOil: ctx.prefs.cookingOil } : {}),
  };
}

const isZh = () => getLocale() === "zh-CN";
const foodLabel = (id: string): string => {
  const f = foodById(id);
  return f ? shownName(f) : id;
};
const dishLabel = (d: { name: string; nameEn: string } | undefined, fallback: string): string =>
  d ? (isZh() ? d.name : d.nameEn) : fallback;
const sauceLabel = (id: string): string => {
  const s = sauceById(id);
  return s ? (isZh() ? s.name : s.nameEn) : id;
};
const partLabel = (part: CookPart): string =>
  isZh() ? translate(getLocale(), `meals.draft.part.${part}`) : part;
const goalLabelText = (goal: HealthGoal): string =>
  isZh() ? (goal === "cut" ? "减脂" : goal === "gain" ? "增肌" : "维持") : goal;
const workLabelText = (work: WorkActivity): string =>
  isZh() ? (work === "sedentary" ? "久坐" : work === "standing" ? "站立" : "体力劳动") : work;
const trainTimeLabelText = (time: TrainingTime): string =>
  isZh() ? (time === "morning" ? "早晨" : time === "midday" ? "中午" : time === "evening" ? "晚上" : "无") : time;
const inventoryPlaceLabel = (place: InventoryPlace): string =>
  isZh()
    ? place === "freezer"
      ? "冷冻"
      : place === "fridge"
        ? "冷藏"
        : "常温干货与调味"
    : place === "freezer"
      ? "Freezer"
      : place === "fridge"
        ? "Fridge"
        : "Pantry";
const effortLabelText = (effort: Effort): string =>
  isZh() ? (effort === "simple" ? "简易" : "家常") : effort;
const formatWeightLogZh = (log: readonly { kg: number; date: string }[]): string | null => {
  if (log.length === 0) return null;
  const latest = log[log.length - 1]!;
  if (log.length === 1) return `${latest.kg.toFixed(1)} kg（${latest.date}）`;
  const recent = log.slice(-7);
  const avg = recent.reduce((s, e) => s + e.kg, 0) / recent.length;
  const diff = latest.kg - avg;
  const sign = diff >= 0 ? "+" : "";
  return `${latest.kg.toFixed(1)} kg（${latest.date}，近 ${recent.length} 次均值 ${avg.toFixed(1)} kg，${sign}${diff.toFixed(1)} kg）`;
};
const equipLabel = (eq: string): string => {
  if (!isZh()) return eq;
  if (eq === "thermometer") return "温度计";
  const tr = translate(getLocale(), `meals.equipment.${eq}`);
  return tr.startsWith("meals.equipment.") ? eq : tr;
};

function targetsArithmetic(targets: Targets): string {
  const bmr = Math.round(targets.bmr);
  const tdee = Math.round(targets.tdeeAverage);
  const week = Math.round(targets.weekAverageKcal);
  const method = targets.bmrFormula === "cunningham" ? "Cunningham" : "Mifflin-St Jeor";
  const pFloor = Math.round(0.9 * targets.protein);
  const pCap = Number.isFinite(targets.proteinCap) ? Math.round(targets.proteinCap) : Math.round(targets.protein * 1.32);
  const trFatFloor = Math.round(targets.training.fatFloor);
  const trCarbFloor = Math.round(targets.training.carbFloor);
  const rsFatFloor = Math.round(targets.rest.fatFloor);
  const rsCarbFloor = Math.round(targets.rest.carbFloor);
  if (isZh()) {
    return (
      `基础代谢 ${bmr}（${method}）→ TDEE ${tdee} → 日均目标 ${week} kcal\n` +
      `  训练日：${targets.training.kcal} kcal | 蛋白质 ${targets.training.protein}g（下限 ${pFloor}g，上限 ${pCap}g）| 脂肪参考 ${targets.training.fat}g（下限 ${trFatFloor}g）| 碳水参考 ${targets.training.carbs}g（下限 ${trCarbFloor}g）\n` +
      `  休息日：${targets.rest.kcal} kcal | 蛋白质 ${targets.rest.protein}g（下限 ${pFloor}g，上限 ${pCap}g）| 脂肪参考 ${targets.rest.fat}g（下限 ${rsFatFloor}g）| 碳水参考 ${targets.rest.carbs}g（下限 ${rsCarbFloor}g）\n` +
      `  钠上限：≤ 2000 mg/天（软目标 ≤ 1800 mg）`
    );
  }
  return (
    `BMR ${bmr} (${method}) -> TDEE ${tdee} -> target ${week} kcal/day avg\n` +
    `  Training: ${targets.training.kcal} kcal | P ${targets.training.protein}g (floor ${pFloor}g, cap ${pCap}g) | F guide ${targets.training.fat}g (floor ${trFatFloor}g) | C guide ${targets.training.carbs}g (floor ${trCarbFloor}g)\n` +
    `  Rest: ${targets.rest.kcal} kcal | P ${targets.rest.protein}g (floor ${pFloor}g, cap ${pCap}g) | F guide ${targets.rest.fat}g (floor ${rsFatFloor}g) | C guide ${targets.rest.carbs}g (floor ${rsCarbFloor}g)\n` +
    `  Sodium limit: <= 2000 mg/day (soft target <= 1800 mg)`
  );
}

// --- Profile & Targets -----------------------------------------------------

export async function showProfile(root = dataDir()): Promise<OpResult> {
  const ctx = await loadContext(root);
  if (!ctx.health) {
    return ok(
      { profile: null, prefs: ctx.prefs, targets: null, sodiumMaxMg: 2000 },
      isZh()
        ? "尚未设置健康档案。请先设置性别、年龄、身高、体重、活动量、训练日、训练时间与目标。"
        : "No health profile set yet. Set sex, age, heightCm, weightKg, work, trainingDays, trainingTime, and goal first.",
    );
  }
  const legacy = toLegacyProfile(ctx.health, ctx.prefs);
  const summary = ctx.targets ? targetsSummary(ctx.targets, legacy) : null;
  const trend = isZh() ? formatWeightLogZh(ctx.health.weightLog) : weightTrendText(ctx.health.weightLog);
  const lines = isZh()
    ? [
        `档案：${ctx.health.sex === "m" ? "男" : "女"}，${ctx.health.age}岁，${ctx.health.heightCm}cm，${ctx.health.weightKg}kg` +
          (ctx.health.bodyFatPct !== undefined ? `，体脂 ${ctx.health.bodyFatPct}%` : "") +
          (ctx.health.waistCm !== undefined ? `，腰围 ${ctx.health.waistCm}cm` : ""),
        `目标：${goalLabelText(ctx.health.goal)} | 活动：${workLabelText(ctx.health.work)} | 训练日：${ctx.health.trainingDays.length ? ctx.health.trainingDays.join(",") : "无"}（${trainTimeLabelText(ctx.health.trainingTime)}）`,
        ...(trend ? [`体重记录：${trend}`] : []),
        `烹饪：${ctx.prefs.people} 人，难度=${effortLabelText(ctx.prefs.effort)}，餐盒=${ctx.prefs.boxes ? "是" : "否"}，灶眼=${ctx.prefs.burners}，地区=${ctx.prefs.region}`,
        `厨具：${ctx.prefs.kitchen.map(equipLabel).join("、")}`,
        ...(ctx.prefs.cookingOil ? [`烹饪油：${foodLabel(ctx.prefs.cookingOil)}`] : []),
        ...(ctx.prefs.preferredStaples?.length
          ? [`偏好主食：${ctx.prefs.preferredStaples.join("、")}`]
          : []),
        ...(ctx.prefs.dislikes.length ? [`忌口：${ctx.prefs.dislikes.join("、")}`] : []),
        ...(ctx.prefs.unavailable.length ? [`买不到：${ctx.prefs.unavailable.join("、")}`] : []),
        ...(ctx.prefs.cookSlots.length
          ? [`备餐时段：${ctx.prefs.cookSlots.map((s) => `第${s.weekday}天 ${partLabel(s.part)}`).join("，")}`]
          : []),
        ...(ctx.targets ? [`营养目标：${targetsArithmetic(ctx.targets)}`] : []),
        ...(summary?.warning ? [`提示：${summary.warning}`] : []),
      ]
    : [
        `Profile: ${ctx.health.sex === "m" ? "Male" : "Female"}, ${ctx.health.age}y, ${ctx.health.heightCm}cm, ${ctx.health.weightKg}kg` +
          (ctx.health.bodyFatPct !== undefined ? `, ${ctx.health.bodyFatPct}% BF` : "") +
          (ctx.health.waistCm !== undefined ? `, waist ${ctx.health.waistCm}cm` : ""),
        `Goal: ${ctx.health.goal} | Work: ${ctx.health.work} | Training days: ${ctx.health.trainingDays.length ? ctx.health.trainingDays.join(",") : "none"} (${ctx.health.trainingTime})`,
        ...(trend ? [`Weight log: ${trend}`] : []),
        `Cooking: ${ctx.prefs.people} ${ctx.prefs.people === 1 ? "person" : "people"}, effort=${ctx.prefs.effort}, boxes=${ctx.prefs.boxes}, burners=${ctx.prefs.burners}, region=${ctx.prefs.region}`,
        `Kitchen: ${ctx.prefs.kitchen.join(", ")}`,
        ...(ctx.prefs.cookingOil ? [`Cooking oil: ${ctx.prefs.cookingOil}`] : []),
        ...(ctx.prefs.preferredStaples?.length
          ? [`Preferred staples: ${ctx.prefs.preferredStaples.join(", ")}`]
          : []),
        ...(ctx.prefs.dislikes.length ? [`Dislikes: ${ctx.prefs.dislikes.join(", ")}`] : []),
        ...(ctx.prefs.unavailable.length ? [`Unavailable: ${ctx.prefs.unavailable.join(", ")}`] : []),
        ...(ctx.prefs.cookSlots.length
          ? [`Cook slots: ${ctx.prefs.cookSlots.map((s) => `day${s.weekday} ${s.part}`).join(", ")}`]
          : []),
        ...(ctx.targets ? [`Targets: ${targetsArithmetic(ctx.targets)}`] : []),
        ...(summary?.warning ? [`Note: ${summary.warning}`] : []),
      ];
  return ok({ health: ctx.health, prefs: ctx.prefs, targets: ctx.targets, summary, sodiumMaxMg: 2000 }, lines.join("\n"));
}

export interface ProfilePatchInput {
  sex?: Sex;
  age?: number;
  heightCm?: number;
  weightKg?: number;
  bodyFatPct?: number;
  waistCm?: number;
  work?: WorkActivity | "sit" | "stand" | "labor";
  trainingDays?: number[];
  trainingTime?: TrainingTime;
  goal?: HealthGoal | "steady";
  people?: number;
  kitchen?: string[];
  burners?: number;
  boxes?: boolean;
  cookSlots?: { weekday: number; part: CookPart }[];
  dislikes?: string[];
  unavailable?: string[];
  cookingOil?: string;
  preferredStaples?: string[];
  effort?: Effort;
  shops?: string[];
  region?: "CN" | "other";
  notes?: string;
}

function normalizeWork(raw: unknown): WorkActivity | undefined {
  if (raw === "sedentary" || raw === "sit") return "sedentary";
  if (raw === "standing" || raw === "stand") return "standing";
  if (raw === "physical" || raw === "labor") return "physical";
  return undefined;
}

function normalizeGoal(raw: unknown): HealthGoal | undefined {
  if (raw === "cut" || raw === "gain") return raw;
  if (raw === "maintain" || raw === "steady") return "maintain";
  return undefined;
}

function readCookingOilInput(raw: unknown): CookingOil | "none" | null {
  const w = String(raw ?? "").trim();
  if (!w) return null;
  if (/^(none|default)$/i.test(w)) return "none";
  const f = foodById(w) ?? findFood(w);
  return f && isCookingOil(f.id) ? f.id : null;
}

function resolveKitchenList(items: readonly string[]): { kitchen: string[]; unknown: string[] } {
  const out: string[] = [];
  const unknown: string[] = [];
  const validEquip = new Set<string>([
    "stove",
    "microwave",
    "rice_cooker",
    "pressure_cooker",
    "steamer",
    "soy_milk_maker",
    "oven",
    "air_fryer",
    "slow_cooker",
    "kettle",
    "toaster",
    "thermometer",
  ]);
  for (const raw of items) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (validEquip.has(trimmed)) {
      if (!out.includes(trimmed)) out.push(trimmed);
      continue;
    }
    const mapped = equipmentNamed(trimmed);
    if (mapped.length > 0) {
      for (const m of mapped) if (!out.includes(m)) out.push(m);
    } else if (/thermometer/i.test(trimmed)) {
      if (!out.includes("thermometer")) out.push("thermometer");
    } else {
      unknown.push(trimmed);
    }
  }
  return { kitchen: out, unknown };
}

export async function updateProfile(
  patch: ProfilePatchInput,
  root = dataDir(),
  now: number = Date.now(),
): Promise<OpResult> {
  const ctx = await loadContext(root, now);
  const warnings: string[] = [];

  const prevHealth: HealthProfile = ctx.health ?? {
    sex: "m",
    age: 30,
    heightCm: 175,
    weightKg: 70,
    work: "sedentary",
    trainingDays: [1, 3, 5],
    trainingTime: "evening",
    goal: "maintain",
    weightLog: [],
    updatedAt: new Date(now).toISOString(),
  };

  let healthTouched = false;
  const nextHealth: HealthProfile = { ...prevHealth, updatedAt: new Date(now).toISOString() };
  if (patch.sex === "m" || patch.sex === "f") {
    nextHealth.sex = patch.sex;
    healthTouched = true;
  }
  if (typeof patch.age === "number" && patch.age >= 18 && patch.age <= 100) {
    nextHealth.age = Math.round(patch.age);
    healthTouched = true;
  } else if (typeof patch.age === "number" && patch.age < 18) {
    return fail(
      { error: "under_18" },
      "Users under 18 should consult a physician or registered dietitian rather than using automated calorie targets.",
    );
  }
  if (typeof patch.heightCm === "number" && patch.heightCm > 80 && patch.heightCm < 260) {
    nextHealth.heightCm = patch.heightCm;
    healthTouched = true;
  }
  if (typeof patch.weightKg === "number" && patch.weightKg > 25 && patch.weightKg < 400) {
    nextHealth.weightKg = patch.weightKg;
    nextHealth.weightLog = appendWeightEntry(prevHealth.weightLog, patch.weightKg, ctx.today);
    healthTouched = true;
  }
  if (typeof patch.bodyFatPct === "number" && patch.bodyFatPct > 2 && patch.bodyFatPct < 70) {
    nextHealth.bodyFatPct = patch.bodyFatPct;
    healthTouched = true;
  }
  if (typeof patch.waistCm === "number" && patch.waistCm > 40 && patch.waistCm < 250) {
    nextHealth.waistCm = patch.waistCm;
    healthTouched = true;
  }
  const w = normalizeWork(patch.work);
  if (w) {
    nextHealth.work = w;
    healthTouched = true;
  }
  const g = normalizeGoal(patch.goal);
  if (g) {
    nextHealth.goal = g;
    healthTouched = true;
  }
  if (Array.isArray(patch.trainingDays)) {
    nextHealth.trainingDays = [...new Set(patch.trainingDays.map((d) => Math.round(Number(d))))]
      .filter((d) => d >= 1 && d <= 7)
      .sort((a, b) => a - b);
    healthTouched = true;
  }
  if (
    patch.trainingTime === "morning" ||
    patch.trainingTime === "midday" ||
    patch.trainingTime === "evening" ||
    patch.trainingTime === "none"
  ) {
    nextHealth.trainingTime = patch.trainingTime;
    healthTouched = true;
  }

  const nextPrefs: CookingPrefs = { ...ctx.prefs, updatedAt: new Date(now).toISOString() };
  if (typeof patch.people === "number" && patch.people >= 1 && patch.people <= 20) {
    nextPrefs.people = Math.round(patch.people);
  }
  if (typeof patch.burners === "number" && patch.burners >= 1 && patch.burners <= 10) {
    nextPrefs.burners = Math.round(patch.burners);
  }
  if (typeof patch.boxes === "boolean") {
    nextPrefs.boxes = patch.boxes;
  }
  if (patch.effort === "simple" || patch.effort === "homestyle") {
    nextPrefs.effort = patch.effort;
  }
  if (patch.region === "CN" || patch.region === "other") {
    nextPrefs.region = patch.region;
  }
  if (typeof patch.notes === "string") {
    nextPrefs.notes = patch.notes;
  }
  if (Array.isArray(patch.shops)) {
    nextPrefs.shops = patch.shops.map((s) => s.trim()).filter(Boolean);
  }
  if (Array.isArray(patch.kitchen)) {
    const resolved = resolveKitchenList(patch.kitchen);
    nextPrefs.kitchen = resolved.kitchen.length ? resolved.kitchen : ["stove", "microwave"];
    if (resolved.unknown.length) warnings.push(`Unrecognized equipment ignored: ${resolved.unknown.join(", ")}`);
  }
  if (Array.isArray(patch.cookSlots)) {
    nextPrefs.cookSlots = patch.cookSlots.filter(
      (s) => Number.isInteger(s.weekday) && s.weekday >= 1 && s.weekday <= 7 && COOK_PARTS.includes(s.part),
    );
  }
  if (Array.isArray(patch.dislikes)) {
    const kept: string[] = [];
    const unknown: string[] = [];
    for (const raw of patch.dislikes) {
      const word = raw.trim();
      if (!word || kept.includes(word)) continue;
      if (dislikeKnown(word) || ctx.prefs.dislikes.includes(word)) kept.push(word);
      else unknown.push(word);
    }
    nextPrefs.dislikes = kept;
    if (unknown.length) warnings.push(`Unknown dislikes not matched to any food/tag: ${unknown.join(", ")}`);
  }
  if (Array.isArray(patch.unavailable)) {
    const ids: string[] = [];
    const unknown: string[] = [];
    for (const raw of patch.unavailable) {
      const word = raw.trim();
      if (!word) continue;
      const f = foodById(word) ?? findFood(word);
      if (!f) unknown.push(word);
      else if (!ids.includes(f.id)) ids.push(f.id);
    }
    nextPrefs.unavailable = ids;
    if (unknown.length) warnings.push(`Unknown unavailable foods ignored: ${unknown.join(", ")}`);
  }
  if (patch.cookingOil !== undefined) {
    const oil = readCookingOilInput(patch.cookingOil);
    if (oil === null) {
      warnings.push(`Unknown cooking oil "${patch.cookingOil}". Known: ${COOKING_OILS.join(", ")}, or "none".`);
    } else if (oil === "none") {
      delete nextPrefs.cookingOil;
    } else if (oilRefused(oil, nextPrefs.dislikes)) {
      warnings.push(`${oil} refused because dislikes exclude it or its source.`);
    } else {
      nextPrefs.cookingOil = oil;
    }
  }
  if (nextPrefs.cookingOil && oilRefused(nextPrefs.cookingOil, nextPrefs.dislikes)) {
    warnings.push(`Cleared cooking oil ${nextPrefs.cookingOil} due to updated dislikes.`);
    delete nextPrefs.cookingOil;
  }
  if (Array.isArray(patch.preferredStaples)) {
    const cleaned: string[] = [];
    for (const raw of patch.preferredStaples) {
      const w = raw.trim();
      if (!w || /^(none|clear|default)$/i.test(w)) continue;
      if (!cleaned.includes(w)) cleaned.push(w);
    }
    if (cleaned.length) nextPrefs.preferredStaples = cleaned;
    else delete nextPrefs.preferredStaples;
  }
  if (!nextPrefs.consentedAt) nextPrefs.consentedAt = new Date(now).toISOString();
  applyRegionLocale(nextPrefs.region);

  if (!ctx.health && !healthTouched) {
    await saveCookingPrefs(nextPrefs, root);
    const lines = [
      isZh()
        ? "已保存烹饪偏好（尚未建立健康档案；请提供性别、年龄、身高、体重以计算营养目标）。"
        : "Saved cooking preferences (no health profile on file yet; provide sex, age, height, weight to set nutrition targets).",
      ...warnings,
    ];
    return ok({ health: null, prefs: nextPrefs, targets: null, notes: warnings }, lines.join("\n"));
  }

  if (healthTouched) {
    await saveProfilePair(nextHealth, nextPrefs, root);
  } else {
    await saveCookingPrefs(nextPrefs, root);
  }

  const charter = toCharter(nextHealth, nextPrefs);
  const targets = targetsOf(charter, nextPrefs.region);
  const legacy = charter.profile;
  const notes: string[] = [...warnings];

  // Auto-redraft pending draft if needed
  if (ctx.draft && ctx.draft.phase === "proposed" && targets) {
    const beforeLib = planLibrary(ctx.charter?.profile ?? legacy);
    const nextLib = planLibrary(legacy);
    if (ctx.draft.mode === "component") {
      const filled = fillComponentDraft(ctx.draft.draft, {
        profile: legacy,
        targets: planDayTargets(targets, legacy, ctx.draft.startDate, ctx.draft.draft.days.length),
        startWeekday: isoWeekday(ctx.draft.startDate),
        people: legacy.people,
        library: nextLib,
      });
      if (!filled.problems.length && filled.plan) {
        await saveDraftFile(
          {
            ...ctx.draft,
            version: ctx.draft.version + 1,
            previous: ctx.draft.draft,
            draft: filled.draft,
            updatedAt: now,
          },
          root,
        );
        notes.push(
          isZh()
            ? `待确认组件草稿已更新为 v${ctx.draft.version + 1}。`
            : `Pending component draft updated to v${ctx.draft.version + 1}.`,
        );
      } else {
        notes.push(
          isZh()
            ? `待确认组件草稿在新档案下存在问题：${filled.problems.map((p) => p.message).join("；")}`
            : `Pending component draft has issues under new profile: ${filled.problems.map((p) => p.message).join("; ")}`,
        );
      }
    } else {
      const r = redraft(
        ctx.draft.draft,
        ctx.draft.picks,
        draftContext(legacy, targets, ctx.draft.startDate, ctx.draft.draft.days.length, nextLib),
        beforeLib,
      );
      if (r.kind === "redrafted") {
        await saveDraftFile(
          {
            ...ctx.draft,
            version: ctx.draft.version + 1,
            previous: ctx.draft.draft,
            draft: r.result.draft,
            updatedAt: now,
          },
          root,
        );
        notes.push(
          isZh()
            ? `待确认草稿已更新为 v${ctx.draft.version + 1}（调整了 ${r.changes.length} 餐）。`
            : `Pending draft updated to v${ctx.draft.version + 1} (${r.changes.length} meal change(s)).`,
        );
      } else if (r.kind === "stuck") {
        notes.push(
          isZh()
            ? `待确认草稿保持不变；仍受影响的餐次：${r.held.map((h) => `第 ${h.day} 天 ${h.slot}（${h.food}）`).join("、")}。`
            : `Pending draft kept unchanged; meals still affected: ${r.held.map((h) => `day ${h.day} ${h.slot} (${h.food})`).join(", ")}.`,
        );
      }
    }
  }

  // Auto-redraft or re-solve active plan if present
  if (ctx.planFile.plan && targets) {
    const plan = ctx.planFile.plan;
    const beforeLib = planLibrary(ctx.charter?.profile ?? legacy);
    const nextLib = planLibrary(legacy);
    let updatedPlan: WeekPlan | null = null;
    let updatedShopping: ShoppingState | null = null;

    if (plan.planner?.mode === "component") {
      const rec = plan.planner;
      const filled = fillComponentDraft(parseComponentDraft(rec.draft), {
        profile: legacy,
        targets: planDayTargets(targets, legacy, rec.start, parseComponentDraft(rec.draft).days.length),
        startWeekday: isoWeekday(rec.start),
        people: legacy.people,
        library: nextLib,
      });
      if (!hardComponentProblems(filled.problems).length && filled.plan) {
        const solved = filled.plan;
        const devices = [...kitchenOf(legacy)].sort();
        const burners = kitchenFor(legacy).burners;
        const people = legacy.people ?? 1;
        const nextPrepSteps = { ...ctx.planFile.prepSteps };
        const sortedSessions = sortSessions(filled.draft.sessions);
        const nextKeyBySession: Record<string, string> = {};
        if (sortedSessions.length && filled.draft.batches.length) {
          for (let i = 0; i < sortedSessions.length; i++) {
            const session = sortedSessions[i]!;
            const isFirst = i === 0;
            const sessionPrepped = isSessionPrepped(rec, session.id, isFirst);
            const activeSolved = sessionPrepped ? solved : madeOnlyComponentPlan(solved, plan, rec.start);
            const activeDraft = sessionPrepped ? filled.draft : madeOnlyComponentDraft(filled.draft, plan, rec.start);
            if (!activeDraft.batches.some((b) => b.session === session.id)) continue;
            const sKey = computeComponentPrepKey(activeSolved, activeDraft, session.id, devices, burners, people);
            nextKeyBySession[session.id] = sKey;
            const rawSteps = defaultComponentPrepSteps(activeDraft, activeSolved, devices, people, session.id, burners);
            if (rawSteps.length) {
              const scheduled = schedule(rawSteps, { burners });
              nextPrepSteps[sKey] = renumber(rawSteps, scheduled.order);
            }
          }
        }
        const firstSessionId = sortedSessions[0]?.id;
        const nextPrepRuns: Record<string, PrepRun> = {};
        for (const [sid, run] of Object.entries(rec.prepRuns ?? {})) {
          if (nextKeyBySession[sid] && run.key === nextKeyBySession[sid]) nextPrepRuns[sid] = run;
        }
        if (
          rec.prepRun &&
          firstSessionId &&
          !nextPrepRuns[firstSessionId] &&
          nextKeyBySession[firstSessionId] &&
          rec.prepRun.key === nextKeyBySession[firstSessionId]
        ) {
          nextPrepRuns[firstSessionId] = rec.prepRun;
        }
        const keepLegacyRun =
          Boolean(rec.prepRun && firstSessionId && nextKeyBySession[firstSessionId] && rec.prepRun.key === nextKeyBySession[firstSessionId]);
        updatedPlan = {
          ...resolveComponentWeek(plan, legacy, targets, { draft: filled.draft, lib: nextLib, solved }),
          planner: {
            mode: "component",
            start: rec.start,
            draft: filled.draft,
            picks: rec.picks,
            ...(rec.preppedAt ? { preppedAt: rec.preppedAt } : {}),
            ...(rec.preppedBySession && Object.keys(rec.preppedBySession).length
              ? { preppedBySession: { ...rec.preppedBySession } }
              : {}),
            ...(keepLegacyRun ? { prepRun: rec.prepRun } : {}),
            ...(Object.keys(nextPrepRuns).length ? { prepRuns: nextPrepRuns } : {}),
          },
          revision: plan.revision + 1,
        };
        updatedShopping = reconcileShoppingList(
          ctx.planFile.shopping,
          componentShoppingList(solved, filled.draft, updatedPlan, people, ctx.planFile.shopping.have),
        );
        await savePlanFile(
          { ...ctx.planFile, plan: updatedPlan, shopping: updatedShopping, prepSteps: nextPrepSteps },
          root,
          "profile-update",
        );
        updatedPlan = null;
        updatedShopping = null;
        notes.push(
          isZh()
            ? "当前组件计划已按新档案自动更新并重算。"
            : "Active component plan updated and re-solved for updated profile.",
        );
      } else {
        notes.push(
          isZh()
            ? `当前组件计划无法自动更新：${filled.problems.map((p) => p.message).join("；")}`
            : `Active component plan could not auto-update: ${filled.problems.map((p) => p.message).join("; ")}`,
        );
      }
    } else if (plan.planner) {
      const rec = plan.planner;
      const draft = parseDraft(rec.draft);
      const r = redraft(
        draft,
        rec.picks ? parseDraft(rec.picks) : undefined,
        draftContext(legacy, targets, rec.start, draft.days.length, nextLib),
        beforeLib,
      );
      if (r.kind === "redrafted" && r.result.plan) {
        const solved = r.result.plan as SolvedPlan;
        const days = resolvePlannerWeek(plan, legacy, targets, { draft: r.result.draft, lib: nextLib, solved });
        updatedPlan = {
          ...days,
          planner: { start: rec.start, draft: r.result.draft, picks: rec.picks },
          revision: plan.revision + 1,
        };
        updatedShopping = reconcileShoppingList(
          ctx.planFile.shopping,
          plannerShoppingList(solved, r.result.draft, updatedPlan, legacy.people, ctx.planFile.shopping.have),
        );
        notes.push(
          isZh()
            ? `当前计划已按新约束自动重拟（调整了 ${r.changes.length} 处）。`
            : `Active plan re-drafted for updated constraints (${r.changes.length} change(s)).`,
        );
      } else if (r.kind === "stuck") {
        notes.push(
          isZh()
            ? `当前计划无法自动替换：${r.held.map((h) => `${addDays(rec.start, h.day - 1)} ${h.slot}（${h.food}）`).join("、")}。`
            : `Active plan could not auto-replace: ${r.held.map((h) => `${addDays(rec.start, h.day - 1)} ${h.slot} (${h.food})`).join(", ")}.`,
        );
      } else {
        const checked = checkPlannerRecord(plan, legacy, targets);
        const again = plannerSolveOf(checked);
        if (again) {
          updatedPlan = { ...resolvePlannerWeek(plan, legacy, targets, again), revision: plan.revision + 1 };
          updatedShopping = reconcileShoppingList(
            ctx.planFile.shopping,
            plannerShoppingList(again.solved, again.draft, updatedPlan, legacy.people, ctx.planFile.shopping.have),
          );
          notes.push(
            isZh()
              ? "当前计划份量与采买清单已按新目标重新计算。"
              : "Active plan portions and shopping list re-solved against new targets.",
          );
        }
      }
    }
    if (updatedPlan && updatedShopping) {
      await savePlanFile(
        { ...ctx.planFile, plan: updatedPlan, shopping: updatedShopping },
        root,
        "profile-update",
      );
    }
  }

  const lines = isZh()
    ? [
        `已保存档案（${nextHealth.sex === "m" ? "男" : "女"}，${nextHealth.age}岁，${nextHealth.heightCm}cm，${nextHealth.weightKg}kg，目标=${goalLabelText(nextHealth.goal)}）。`,
        ...(targets ? [`营养目标：${targetsArithmetic(targets)}`] : []),
        ...notes,
      ]
    : [
        `Saved profile (${nextHealth.sex === "m" ? "Male" : "Female"}, ${nextHealth.age}y, ${nextHealth.heightCm}cm, ${nextHealth.weightKg}kg, goal=${nextHealth.goal}).`,
        ...(targets ? [`Targets: ${targetsArithmetic(targets)}`] : []),
        ...notes,
      ];
  return ok({ health: nextHealth, prefs: nextPrefs, targets, notes }, lines.join("\n"));
}

export async function logWeight(
  kg: number,
  note?: string,
  root = dataDir(),
  now: number = Date.now(),
): Promise<OpResult> {
  if (!Number.isFinite(kg) || kg <= 25 || kg >= 400) {
    return fail({ error: "invalid_weight" }, "Weight must be between 25 and 400 kg.");
  }
  const ctx = await loadContext(root, now);
  if (!ctx.health) {
    return fail({ error: "no_profile" }, "Set your baseline profile first with `health-partner profile set`.");
  }
  const nextHealth: HealthProfile = {
    ...ctx.health,
    weightKg: kg,
    weightLog: appendWeightEntry(ctx.health.weightLog, kg, ctx.today, note),
    updatedAt: new Date(now).toISOString(),
  };
  await saveHealthProfile(nextHealth, root);
  const res = await updateProfile({ weightKg: kg }, root, now);
  const trend = weightTrendText(nextHealth.weightLog);
  return ok(
    { ...(res.data as Record<string, unknown>), trend },
    `Logged weight: ${trend ?? `${kg} kg`}.\n${res.text}`,
  );
}

// --- Foods & Dishes --------------------------------------------------------

function inventoryGramsMap(inv: CookingInventory): Record<string, number> {
  const out: Record<string, number> = {};
  for (const item of Object.values(inv.items)) {
    if (item.grams > 0) out[item.foodId] = item.grams;
  }
  return out;
}

function estimatedInventoryNote(
  inv: CookingInventory,
  foodIds?: ReadonlySet<string>,
): string | null {
  const est = Object.values(inv.items).filter(
    (item) => item.grams > 0 && item.source === "estimated" && (!foodIds || foodIds.has(item.foodId)),
  );
  if (!est.length) return null;
  const zh = isZh();
  const names = est.map((i) => `${foodLabel(i.foodId)}（~${i.grams}g）`);
  const namesEn = est.map((i) => `${foodLabel(i.foodId)} (~${i.grams}g)`);
  return zh
    ? `估算库存提示：以下食材克数为估算值（建议按实称重更新）：${names.join("、")}。`
    : `Estimated inventory note: quantities below are estimated (update with measured grams if known): ${namesEn.join(", ")}.`;
}

export async function searchFoods(query: string, root = dataDir()): Promise<OpResult> {
  const ctx = await loadContext(root);
  const q = query.trim().toLowerCase();
  const dislikes = ctx.prefs.dislikes;
  const matches = FOODS.filter((f) => {
    if (!q) return true;
    return (
      f.id.toLowerCase().includes(q) ||
      f.en.toLowerCase().includes(q) ||
      f.zh.toLowerCase().includes(q) ||
      f.aliases.some((a) => a.toLowerCase().includes(q)) ||
      f.tags.some((tag) => tag.toLowerCase().includes(q))
    );
  }).slice(0, 40);

  const lines = matches.map((f) => {
    const allowed = foodAllowed(f, dislikes) ? "" : " [DISLIKED]";
    const pack = f.pack ? ` pack=${f.pack.grams}g (${f.pack.kind}, open ${f.pack.openDays}d)` : "";
    const swap = f.swapGroup ? ` swap=${f.swapGroup}` : "";
    return `${f.id} | ${f.en} (${f.zh}) | ${f.kcal} kcal, P ${f.protein}g, Na ${f.sodium ?? 0}mg /100g${pack}${swap}${allowed}`;
  });
  return ok(
    { count: matches.length, foods: matches },
    matches.length
      ? lines.join("\n")
      : `No built-in foods matched "${query}". Try \`cooking usda search "${query}"\` for the full USDA corpus.`,
  );
}

export interface FoodOverrideInput {
  kcal?: number;
  kj?: number;
  protein?: number;
  fat?: number;
  carbs?: number;
  sodium?: number;
  note?: string;
}

function resolveBuiltInFood(query: string) {
  const q = query.trim();
  if (!q) return null;
  const exact = builtInFoodById(q) ?? builtInFoodById(q.toLowerCase().replace(/[\s-]+/g, "_"));
  if (exact) return exact;
  const candidates = findFoodCandidates(q).filter((c) => Boolean(builtInFoodById(c.id)));
  return candidates[0] ? builtInFoodById(candidates[0].id) ?? null : null;
}

export async function overrideFoodNutrition(
  query: string,
  patch: FoodOverrideInput,
  root = dataDir(),
  now: number = Date.now(),
): Promise<OpResult> {
  await loadContext(root, now);
  const zh = isZh();
  const food = resolveBuiltInFood(query);
  if (!food) {
    return fail(
      { error: "unknown_food" },
      zh ? `无法将“${query}”匹配到内置食材。` : `Could not match "${query}" to a built-in food.`,
    );
  }
  const numericChecks: [string, number | undefined][] = [
    ["kcal", patch.kcal],
    ["kj", patch.kj],
    ["protein", patch.protein],
    ["fat", patch.fat],
    ["carbs", patch.carbs],
    ["sodium", patch.sodium],
  ];
  for (const [field, val] of numericChecks) {
    if (val !== undefined && (!Number.isFinite(val) || val < 0)) {
      return fail(
        { error: "invalid_nutrition", field },
        zh ? `${field} 必须是非负数字。` : `${field} must be a non-negative number.`,
      );
    }
  }
  const convertedFromKj = patch.kcal === undefined && patch.kj !== undefined;
  const resolvedKcal = convertedFromKj ? kjToKcal(patch.kj!) : patch.kcal;
  const savePatch = {
    ...(resolvedKcal !== undefined ? { kcal: resolvedKcal } : {}),
    ...(patch.protein !== undefined ? { protein: patch.protein } : {}),
    ...(patch.fat !== undefined ? { fat: patch.fat } : {}),
    ...(patch.carbs !== undefined ? { carbs: patch.carbs } : {}),
    ...(patch.sodium !== undefined ? { sodium: patch.sodium } : {}),
    ...(patch.note !== undefined ? { note: patch.note } : {}),
  };
  if (Object.keys(savePatch).length === 0) {
    return fail(
      { error: "empty_patch" },
      zh
        ? "请至少提供一项营养参数（--kcal/--kj/--protein/--fat/--carbs/--sodium/--note）。"
        : "Provide at least one nutrition field (--kcal/--kj/--protein/--fat/--carbs/--sodium/--note).",
    );
  }
  const res = await saveFoodOverride(food.id, savePatch, root, now);
  if (!res.ok) {
    return fail({ error: "save_failed", problems: res.problems }, res.problems.join("\n"));
  }
  const ov = res.override;
  const parts: string[] = [];
  if (ov.kcal !== undefined) parts.push(`${ov.kcal} kcal${convertedFromKj ? ` (from ${patch.kj} kJ)` : ""}`);
  if (ov.protein !== undefined) parts.push(`P ${ov.protein}g`);
  if (ov.fat !== undefined) parts.push(`F ${ov.fat}g`);
  if (ov.carbs !== undefined) parts.push(`C ${ov.carbs}g`);
  if (ov.sodium !== undefined) parts.push(`Na ${ov.sodium}mg`);
  if (ov.note) parts.push(ov.note);
  const label = shownName(food);
  const text = zh
    ? `已覆盖食材营养标签（每 100g）：${label} (${food.id}) — ${parts.join("，")}`
    : `Saved food label override (per 100g): ${label} (${food.id}) — ${parts.join(", ")}`;
  return ok({ foodId: food.id, override: ov, convertedFromKj }, text);
}

export async function listFoodOverrides(root = dataDir()): Promise<OpResult> {
  await loadContext(root);
  const zh = isZh();
  const file = await loadFoodOverrides(root);
  const entries = Object.values(file.overrides).sort((a, b) => a.foodId.localeCompare(b.foodId));
  if (!entries.length) {
    return ok(
      { count: 0, overrides: file.overrides },
      zh ? "当前没有自定义食材营养标签覆盖。" : "No food label overrides on file.",
    );
  }
  const lines = entries.map((ov) => {
    const food = builtInFoodById(ov.foodId);
    const label = food ? shownName(food) : ov.foodId;
    const parts: string[] = [];
    if (ov.kcal !== undefined) parts.push(`${ov.kcal} kcal`);
    if (ov.protein !== undefined) parts.push(`P ${ov.protein}g`);
    if (ov.fat !== undefined) parts.push(`F ${ov.fat}g`);
    if (ov.carbs !== undefined) parts.push(`C ${ov.carbs}g`);
    if (ov.sodium !== undefined) parts.push(`Na ${ov.sodium}mg`);
    const note = ov.note ? ` [${ov.note}]` : "";
    return `- ${ov.foodId} (${label}): ${parts.join(", ") || "(note only)"}${note}`;
  });
  return ok({ count: entries.length, overrides: file.overrides }, lines.join("\n"));
}

export async function clearFoodOverride(query: string, root = dataDir()): Promise<OpResult> {
  await loadContext(root);
  const zh = isZh();
  const resolved = resolveBuiltInFood(query);
  const foodId = resolved?.id ?? query.trim();
  const res = await deleteFoodOverride(foodId, root);
  if (!res.ok) {
    return fail({ error: "not_found", problems: res.problems }, res.problems.join("\n"));
  }
  return ok(
    { foodId, removed: res.removed },
    zh
      ? `已清除食材营养标签覆盖：${foodLabel(foodId)} (${foodId})。`
      : `Cleared food label override: ${foodLabel(foodId)} (${foodId}).`,
  );
}

function historyBadge(dishId: string, history: CookingHistory, today: string): string {
  const badges: string[] = [];
  const rating = history.ratings[dishId];
  if (rating) badges.push(rating.vote === "up" ? "liked" : "avoid");
  const last = [...history.recent].reverse().find((e) => e.dishId === dishId);
  if (last) {
    const ago = daysBetween(last.date, today);
    if (ago !== null && ago >= 0 && ago <= 14) {
      badges.push(ago === 0 ? "eaten today" : `eaten ${ago}d ago`);
    }
  }
  return badges.length ? ` {${badges.join(", ")}}` : "";
}

export async function listDishes(
  opts: { role?: string; cuisine?: string; query?: string; all?: boolean } = {},
  root = dataDir(),
): Promise<OpResult> {
  const ctx = await loadContext(root);
  const lib = planLibrary(libraryContextProfile(ctx));
  const q = opts.query?.trim().toLowerCase() ?? "";

  const dishes = lib.all().filter((d) => {
    if (!opts.all && !d.equipment.every((e) => lib.kitchen.has(e))) return false;
    if (opts.role && d.role !== opts.role) return false;
    if (opts.cuisine && d.cuisine.toLowerCase() !== opts.cuisine.toLowerCase()) return false;
    if (q) {
      const hay = `${d.id} ${d.nameEn} ${d.name} ${d.cuisine} ${d.summaryEn}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const lines = libraryListing(lib, dishes);
  const byLine = lines.map((line) => {
    const id = line.startsWith("- ") ? line.slice(2).split(" ")[0] ?? "" : "";
    const badge = id ? historyBadge(id, ctx.history, ctx.today) : "";
    return badge ? `${line}${badge}` : line;
  });

  return ok(
    {
      count: dishes.length,
      dishes: dishes.map((d) => ({
        id: d.id,
        nameEn: d.nameEn,
        name: d.name,
        role: d.role,
        prep: d.prep,
        cuisine: d.cuisine,
        equipment: d.equipment,
        activeMin: d.activeMin,
        ways: d.ways?.map((w, i) => ({ way: i + 1, nameEn: w.nameEn, staple: w.staple })),
        rating: ctx.history.ratings[d.id] ?? null,
      })),
    },
    byLine.length ? byLine.join("\n") : "No dishes matched those filters for your current kitchen and dislikes.",
  );
}

export async function showDish(id: string, root = dataDir()): Promise<OpResult> {
  const ctx = await loadContext(root);
  const lib = planLibrary(libraryContextProfile(ctx));
  const dish = lib.dish(id);
  if (!dish) {
    return fail({ error: "not_found" }, `No dish "${id}" in the library (or it is blocked by your current kitchen/dislikes).`);
  }
  const lines = [
    `${dish.id}: ${dish.nameEn} (${dish.name}) [${dish.role}, ${dish.prep}, ${dish.cuisine}]`,
    `Method: ${dish.method} | Equipment: ${dish.equipment.join(", ")} | Active: ${dish.activeMin}m | Total: ${dish.totalMin}m`,
    `Summary: ${dish.summaryEn}`,
    "Ingredients (reference portion):",
    ...dish.ingredients.map((i) => `  - ${i.food}: ${i.grams}g (${i.role}${i.ground ? ", ground fresh" : ""})`),
    ...(dish.ways?.length
      ? [
          "Ways:",
          ...dish.ways.map(
            (w, idx) =>
              `  ${idx + 1}. ${w.nameEn} (staple: ${w.staple ?? "none"}, +${w.activeMin}m, addOns: ${
                w.addOns.map((a) => `${a.food} ${a.grams}g`).join(", ") || "none"
              })`,
          ),
        ]
      : []),
    ...(dish.staples.length ? [`Suggested staples: ${dish.staples.join(", ")}`] : []),
  ];
  return ok({ dish }, lines.join("\n"));
}

export async function addUserDish(raw: unknown, root = dataDir(), now: number = Date.now()): Promise<OpResult> {
  if (!isObject(raw)) return fail({ error: "invalid_json" }, "Expected a JSON Dish object.");
  await loadContext(root, now);
  const res = await saveUserDish(raw as unknown as Dish, root, now);
  if (!res.ok) {
    return fail({ problems: res.problems }, `Dish rejected by intake check:\n${res.problems.map((p) => `- ${p}`).join("\n")}`);
  }
  return ok({ dish: res.dish }, `Saved custom dish "${res.dish.id}" (${res.dish.nameEn}).`);
}

export async function removeUserDishById(id: string, root = dataDir()): Promise<OpResult> {
  await loadContext(root);
  const res = await deleteUserDish(id, root);
  if (!res.ok) return fail({ problems: res.problems }, res.problems.join("\n"));
  return ok({ id }, `Removed custom dish "${id}".`);
}

export async function rateDish(
  dishId: string,
  vote: "up" | "down",
  note?: string,
  root = dataDir(),
  now: number = Date.now(),
): Promise<OpResult> {
  const ctx = await loadContext(root, now);
  const lib = planLibrary(libraryContextProfile(ctx));
  const dish = lib.stored(dishId);
  if (!dish) return fail({ error: "not_found" }, `Unknown dish id "${dishId}".`);
  const next: CookingHistory = {
    ...ctx.history,
    ratings: {
      ...ctx.history.ratings,
      [dishId]: {
        vote,
        updatedAt: new Date(now).toISOString(),
        ...(note ? { note } : {}),
      },
    },
  };
  await saveHistory(next, root);
  return ok(
    { dishId, rating: next.ratings[dishId] },
    `Recorded ${vote === "up" ? "thumbs up" : "thumbs down"} for ${dish.nameEn} (${dishId}).`,
  );
}

// --- Draft & Plan ----------------------------------------------------------

type DishDraftFile = Extract<DraftFile, { mode?: "dish" }>;

function formatDraftText(draftFile: DishDraftFile, result: DraftResult, lib: PlanLibrary, changed: readonly string[]): string {
  const zh = isZh();
  const lines: string[] = [
    zh
      ? `草稿 v${draftFile.version}（${draftFile.phase === "applied" ? "已应用" : "待确认"}），${draftFile.startDate} 起（共 ${draftFile.draft.days.length} 天）：`
      : `Draft v${draftFile.version} (${draftFile.phase}) starting ${draftFile.startDate} (${draftFile.draft.days.length} day(s)):`,
  ];
  const d = draftFile.draft;
  if (d.sessions.length) {
    for (const s of d.sessions) {
      const date = addDays(draftFile.startDate, s.day - 1);
      const pots = d.batches.filter((b) => b.session === s.id);
      const dishes = pots.flatMap((b) => lib.dish(b.dish) ?? []);
      const est = dishes.length ? prepMinutes(dishes) : { activeMin: 0, totalMin: 0 };
      if (zh) {
        lines.push(
          `备餐（${s.day === PREP_DAY ? `${date}，第 1 天前一天` : `第 ${s.day} 天（${date}）`}，${partLabel(s.part)}，动手约 ${est.activeMin} 分钟 / 总计约 ${est.totalMin} 分钟）：${pots
            .map((b) => `${b.id}=${dishLabel(lib.dish(b.dish), b.dish)}（${b.meals.length} 顿）`)
            .join("；")}`,
        );
      } else {
        lines.push(
          `Prep (${s.day === PREP_DAY ? `${date}, day before Day 1` : `Day ${s.day} (${date})`}, ${s.part}, ~${est.activeMin}m active / ${est.totalMin}m total): ${pots
            .map((b) => `${b.id}=${lib.dish(b.dish)?.nameEn ?? b.dish} (${b.meals.length} meals)`)
            .join("; ")}`,
        );
      }
    }
  }
  if (d.prepDinner) {
    const m = d.prepDinner.main;
    const label = isBatchMain(m)
      ? (() => {
          const dish = lib.dish(d.batches.find((b) => b.id === m.batch)?.dish ?? "");
          const way = dish?.ways?.[m.way - 1];
          return (way ? (zh ? way.name : way.nameEn) : undefined) ?? m.batch;
        })()
      : dishLabel(lib.dish(m.dish), m.dish);
    lines.push(zh ? `备餐日晚餐（${addDays(draftFile.startDate, -1)}）：${label}` : `Prep-day dinner (${addDays(draftFile.startDate, -1)}): ${label}`);
  }
  d.days.forEach((day, idx) => {
    const date = addDays(draftFile.startDate, idx);
    const bf = dishLabel(lib.dish(day.breakfast), day.breakfast);
    const mealStr = (m: typeof day.lunch) => {
      const main = m.main;
      const mainName = isBatchMain(main)
        ? (() => {
            const dish = lib.dish(d.batches.find((b) => b.id === main.batch)?.dish ?? "");
            const way = dish?.ways?.[main.way - 1];
            return (way ? (zh ? way.name : way.nameEn) : undefined) ?? main.batch;
          })()
        : `${dishLabel(lib.dish(main.dish), main.dish)}${main.staple ? ` + ${foodById(main.staple) ? foodLabel(main.staple) : dishLabel(lib.dish(main.staple), main.staple)}` : ""}`;
      const sides = m.sides.map((sid) => dishLabel(lib.dish(sid), sid));
      return sides.length ? `${mainName} + ${sides.join(zh ? "、" : ", ")}` : mainName;
    };
    const fruit = day.fruit.map((f) => foodLabel(f)).join(zh ? "、" : ", ");
    const solvedDay = result.plan?.days[idx];
    const totals = solvedDay
      ? ` (${Math.round(solvedDay.totals.kcal)} kcal, ${Math.round(solvedDay.totals.protein)}g P, ${Math.round(solvedDay.totals.sodium)}mg Na)`
      : "";
    lines.push(zh ? `第 ${idx + 1} 天（${date}）${totals}：` : `Day ${idx + 1} (${date})${totals}:`);
    lines.push(zh ? `  早餐：${bf}` : `  Breakfast: ${bf}`);
    lines.push(zh ? `  午餐：${mealStr(day.lunch)}` : `  Lunch: ${mealStr(day.lunch)}`);
    lines.push(zh ? `  晚餐：${mealStr(day.dinner)}` : `  Dinner: ${mealStr(day.dinner)}`);
    if (fruit) lines.push(zh ? `  水果：${fruit}` : `  Fruit: ${fruit}`);
  });
  if (changed.length) lines.push(zh ? `自动调整：${changed.join("；")}` : `Auto-adjusted: ${changed.join("; ")}`);
  if (result.notes.length) lines.push(zh ? `备注：${result.notes.join("；")}` : `Notes: ${result.notes.join("; ")}`);
  return lines.join("\n");
}

export async function proposeDraft(raw: unknown, root = dataDir(), now: number = Date.now()): Promise<OpResult> {
  const ctx = await loadContext(root, now);
  if (!ctx.health || !ctx.targets || !ctx.charter) {
    return fail({ error: "no_profile" }, "Set your health profile first before proposing a meal plan.");
  }
  if (!isObject(raw)) return fail({ error: "invalid_json" }, "Draft payload must be a JSON object.");

  const offset = Math.min(6, Math.max(0, Math.round(Number(raw.start ?? 0)) || 0));
  const startDate = addDays(ctx.today, offset);
  const picks = parseDraft(raw);

  if (offset === 0 && picks.sessions.some((s) => s.day === PREP_DAY)) {
    return fail(
      { error: "prep_day_in_past" },
      "Session is on day 0 (the day before Day 1), but start=0 means Day 1 is today. Pass start=1 to prep today and start eating tomorrow, or schedule the session on Day 1+.",
    );
  }

  const profile = ctx.charter.profile;
  const lib = planLibrary(profile);
  const filled = fillDraft(picks, {
    profile,
    targets: planDayTargets(ctx.targets, profile, startDate, Math.min(MAX_PLAN_DAYS, Math.max(1, picks.days.length))),
    prepTarget: prepDayTargets(ctx.targets, profile, startDate),
    startWeekday: isoWeekday(startDate),
    people: profile.people,
    library: lib,
  });

  if (filled.result.problems.length || !filled.result.plan) {
    return fail(
      { problems: filled.unfilled, maxDraftRounds: MAX_DRAFT_ROUNDS },
      `Draft failed rules:\n${filled.unfilled.map((u) => `- ${u}`).join("\n")}`,
    );
  }

  const waiting = ctx.draft && ctx.draft.phase === "proposed" && ctx.draft.mode !== "component" ? ctx.draft : null;
  const file: DishDraftFile = {
    mode: "dish",
    draftId: waiting?.draftId ?? String(now),
    version: waiting ? waiting.version + 1 : 1,
    startDate,
    draft: filled.result.draft,
    picks,
    ...(waiting ? { previous: waiting.draft } : {}),
    updatedAt: now,
    phase: "proposed",
  };
  await saveDraftFile(file, root);
  return ok(
    {
      draft: file,
      revisionPicks: revisionPicks(file.draft, file.picks),
      changed: filled.changed,
      notes: filled.result.notes,
      totals: filled.result.plan.days.map((d) => d.totals),
    },
    formatDraftText(file, filled.result, lib, filled.changed),
  );
}

function formatComponentDraftText(
  draftFile: Extract<DraftFile, { mode: "component" }>,
  result: ComponentDraftResult,
  lib: PlanLibrary,
  extra?: {
    rawWarnings?: readonly { foodId: string; leftoverGrams: number; message: string }[];
    estimatedNote?: string | null;
    extraNotes?: readonly string[];
  },
): string {
  const zh = isZh();
  const d = draftFile.draft;
  const includeBreakfast = draftIncludesMeal(d, "breakfast");
  const includeLunch = draftIncludesMeal(d, "lunch");
  const includeDinner = draftIncludesMeal(d, "dinner");
  const includeSnack = draftIncludesMeal(d, "snack");
  const isPartial = !includeBreakfast || !includeLunch || !includeDinner || !includeSnack;
  const kindLabel = (k: ComponentKind) => (k === "protein" ? "蛋白" : k === "staple" ? "主食" : "蔬菜");
  const lines: string[] = [
    zh
      ? `组件草稿 v${draftFile.version}（${draftFile.phase === "applied" ? "已应用" : "待确认"}），${draftFile.startDate} 起（共 ${d.days.length} 天）：`
      : `Component Draft v${draftFile.version} (${draftFile.phase}) starting ${draftFile.startDate} (${d.days.length} day(s)):`,
  ];
  if (isPartial) {
    const includedLabels = ALL_COMPONENT_MEALS.filter((m) => draftIncludesMeal(d, m));
    lines.push(
      zh
        ? `餐次范围：仅规划 ${includedLabels.join("、")}（不含未选餐次）`
        : `Meal scope: ${includedLabels.join(", ")} only (excluded slots omitted)`,
    );
  }
  if (d.sessions.length) {
    for (const s of d.sessions) {
      const date = addDays(draftFile.startDate, s.day - 1);
      const bs = d.batches.filter((b) => b.session === s.id);
      if (zh) {
        lines.push(
          `备餐（${s.day === PREP_DAY ? `${date}，第 1 天前一天` : `第 ${s.day} 天（${date}）`}，${partLabel(s.part)}）：${bs
            .map((b) => `${b.id}=${foodLabel(b.food)} [${kindLabel(b.kind)}]（${b.meals.length} 顿）`)
            .join("；")}`,
        );
      } else {
        lines.push(
          `Prep (${s.day === PREP_DAY ? `${date}, day before Day 1` : `Day ${s.day} (${date})`}, ${s.part}): ${bs
            .map((b) => `${b.id}=${foodById(b.food)?.en ?? b.food} [${b.kind}] (${b.meals.length} meals)`)
            .join("; ")}`,
        );
      }
    }
  }
  const refLabel = (ref: { batch: string } | { food: string }) => {
    if (isBatchRef(ref)) {
      const b = d.batches.find((x) => x.id === ref.batch);
      return `[${ref.batch}] ${foodLabel(b?.food ?? ref.batch)}`;
    }
    return zh ? `${foodLabel(ref.food)}（现做）` : `${foodById(ref.food)?.en ?? ref.food} (fresh)`;
  };
  d.days.forEach((day, idx) => {
    const date = addDays(draftFile.startDate, idx);
    const bf = dishLabel(lib.dish(day.breakfast), day.breakfast);
    const plateStr = (p: ComponentDraft["days"][number]["lunch"]) => {
      const ps = p.proteins.map(refLabel).join(" + ");
      const st = p.staple ? refLabel(p.staple) : zh ? "无主食" : "no staple";
      const vs = p.vegs.map(refLabel).join(" + ");
      const sauce = sauceLabel(p.sauce);
      return zh ? `${ps} | ${st} | ${vs} | 蘸汁：${sauce}` : `${ps} | ${st} | ${vs} | dip: ${sauce}`;
    };
    const fruit = day.fruit.map((f) => foodLabel(f)).join(zh ? "、" : ", ");
    const solvedDay = result.plan?.days[idx];
    const totals = solvedDay
      ? ` (${Math.round(solvedDay.totals.kcal)} kcal, ${Math.round(solvedDay.totals.protein)}g P, ${Math.round(solvedDay.totals.fat)}g F, ${Math.round(solvedDay.totals.sodium)}mg Na)`
      : "";
    lines.push(zh ? `第 ${idx + 1} 天（${date}）${totals}：` : `Day ${idx + 1} (${date})${totals}:`);
    if (includeBreakfast && day.breakfast) {
      lines.push(zh ? `  早餐：${bf}` : `  Breakfast: ${bf}`);
    }
    if (includeLunch) {
      lines.push(zh ? `  午餐：${plateStr(day.lunch)}` : `  Lunch: ${plateStr(day.lunch)}`);
    }
    if (includeDinner) {
      lines.push(zh ? `  晚餐：${plateStr(day.dinner)}` : `  Dinner: ${plateStr(day.dinner)}`);
    }
    if (includeSnack && fruit) {
      lines.push(zh ? `  水果：${fruit}` : `  Fruit: ${fruit}`);
    }
  });
  const allNotes = [...(extra?.extraNotes ?? []), ...result.notes];
  if (allNotes.length) {
    lines.push(
      zh
        ? `${isPartial ? "营养缺口/提示" : "备注"}：${allNotes.join("；")}`
        : `${isPartial ? "Gap / Notes" : "Notes"}: ${allNotes.join("; ")}`,
    );
  }
  const advisoryWarnings = result.problems.filter((p) => p.severity === "warning").map((p) => p.message);
  if (advisoryWarnings.length) {
    lines.push(zh ? `参考警告：${advisoryWarnings.join("；")}` : `Advisory warnings: ${advisoryWarnings.join("; ")}`);
  }
  if (extra?.rawWarnings?.length) {
    lines.push(
      zh
        ? `库存保鲜提醒：${extra.rawWarnings.map((w) => w.message).join("；")}`
        : `Perishable inventory reminders: ${extra.rawWarnings.map((w) => w.message).join("; ")}`,
    );
  }
  if (extra?.estimatedNote) {
    lines.push(extra.estimatedNote);
  }
  return lines.join("\n");
}

export async function listComponentSauces(root = dataDir()): Promise<OpResult> {
  const ctx = await loadContext(root);
  const zh = isZh();
  const lib = planLibrary(libraryContextProfile(ctx));
  const sauces = allDippingSauces().map((s) => {
    const blocked = sauceBlocked(s, lib);
    const t = sauceTotals(s);
    const servingG = Math.round(s.lines.reduce((sum, l) => sum + l.grams, 0) * 10) / 10;
    return {
      id: s.id,
      name: s.name,
      nameEn: s.nameEn,
      note: s.note,
      noteEn: s.noteEn,
      custom: Boolean(s.custom),
      servingG,
      blocked,
      kcal: Math.round(t.kcal),
      addedFatG: Math.round(t.addedFat * 10) / 10,
      sodiumMg: Math.round(t.sodium),
      lines: s.lines,
    };
  });
  const allowed = sauces.filter((s) => !s.blocked);
  const lines = allowed.map((s) => {
    const tag = s.custom ? (zh ? " [自建/外购]" : " [custom]") : "";
    return zh
      ? `- ${s.id}${tag}: ${s.name} (${s.nameEn}) — 每份 ${s.servingG}g，${s.kcal} kcal，脂肪 ${s.addedFatG}g，钠 ${s.sodiumMg}mg | ${s.note}`
      : `- ${s.id}${tag}: ${s.nameEn} (${s.name}) — ${s.servingG}g/serving, ${s.kcal} kcal, ${s.addedFatG}g fat, ${s.sodiumMg}mg Na | ${s.noteEn}`;
  });
  return ok(
    { sauces: allowed, all: sauces },
    lines.length ? lines.join("\n") : zh ? "没有与当前忌口兼容的蘸料。" : "No dipping sauces compatible with dislikes.",
  );
}

export interface AddComponentSauceInput {
  name: string;
  nameEn?: string;
  id?: string;
  servingG?: number;
  perServing?: boolean;
  kcal: number;
  protein?: number;
  fat?: number;
  carbs?: number;
  sodium: number;
  note?: string;
  haveGrams?: number | boolean;
}

export async function addComponentSauce(
  input: AddComponentSauceInput,
  root = dataDir(),
  now: number = Date.now(),
): Promise<OpResult> {
  await loadContext(root, now);
  const zh = isZh();
  const name = input.name.trim();
  if (!name) {
    return fail({ error: "invalid_name" }, zh ? "蘸料名称不能为空。" : "Sauce name is required.");
  }
  const servingG = input.servingG ?? 15;
  if (!Number.isFinite(servingG) || servingG <= 0) {
    return fail({ error: "invalid_serving" }, zh ? "每份克数必须大于 0。" : "Serving size (g) must be > 0.");
  }
  const kcalRaw = input.kcal;
  const proteinRaw = input.protein ?? 0;
  const fatRaw = input.fat ?? 0;
  const carbsRaw = input.carbs ?? 0;
  const sodiumRaw = input.sodium;
  for (const [k, v] of Object.entries({ kcal: kcalRaw, protein: proteinRaw, fat: fatRaw, carbs: carbsRaw, sodium: sodiumRaw })) {
    if (!Number.isFinite(v) || v < 0) {
      return fail({ error: "invalid_nutrition", field: k }, zh ? `${k} 必须是非负数字。` : `${k} must be a non-negative number.`);
    }
  }
  const mult = input.perServing ? 100 / servingG : 1;
  const saved = await saveUserSauce(
    {
      name,
      ...(input.nameEn?.trim() ? { nameEn: input.nameEn.trim() } : {}),
      ...(input.id?.trim() ? { id: input.id.trim() } : {}),
      servingG,
      per100g: {
        kcal: kcalRaw * mult,
        protein: proteinRaw * mult,
        fat: fatRaw * mult,
        carbs: carbsRaw * mult,
        sodium: sodiumRaw * mult,
      },
      ...(input.note?.trim() ? { note: input.note.trim() } : {}),
    },
    root,
    now,
  );
  if (!saved.ok) {
    return fail({ error: "save_failed", problems: saved.problems }, saved.problems.join("\n"));
  }
  const sauce = saved.sauce;
  const foodId = customSauceFoodId(sauce.id);
  let inventoryGrams: number | undefined;
  if (input.haveGrams !== undefined && input.haveGrams !== false) {
    const g =
      typeof input.haveGrams === "number" && Number.isFinite(input.haveGrams) && input.haveGrams > 0
        ? Math.round(input.haveGrams)
        : Math.max(100, Math.round(sauce.servingG * 10));
    await setInventoryItem(foodId, g, { where: "pantry" }, root, now);
    inventoryGrams = g;
  }
  const perServingKcal = Math.round((sauce.per100g.kcal * sauce.servingG) / 100);
  const perServingFat = Math.round(((sauce.per100g.fat * sauce.servingG) / 100) * 10) / 10;
  const perServingSodium = Math.round((sauce.per100g.sodium * sauce.servingG) / 100);
  const highSodium = perServingSodium > 600;
  const warning = highSodium
    ? zh
      ? "提示：这款蘸料含钠偏高，排餐时求解器会自动控量确保全天 ≤ 2000mg。"
      : "Heads-up: this dip is high in sodium; the solver will automatically scale it down to keep daily sodium <= 2000mg."
    : null;
  const lines = zh
    ? [
        `已保存自建/外购蘸料：${sauce.name}（id=${sauce.id}）`,
        `  每份 ${sauce.servingG}g：约 ${perServingKcal} kcal，脂肪 ${perServingFat}g，钠 ${perServingSodium}mg`,
        ...(inventoryGrams !== undefined ? [`  已同步记入家庭库存：${inventoryGrams}g（常温干货与调味）`] : []),
        ...(warning ? [`  ${warning}`] : []),
      ]
    : [
        `Saved custom dipping sauce: ${sauce.nameEn} (id=${sauce.id})`,
        `  Per serving (${sauce.servingG}g): ~${perServingKcal} kcal, ${perServingFat}g fat, ${perServingSodium}mg Na`,
        ...(inventoryGrams !== undefined ? [`  Recorded in home inventory: ${inventoryGrams}g (Pantry)`] : []),
        ...(warning ? [`  ${warning}`] : []),
      ];
  return ok(
    {
      sauce,
      foodId,
      perServing: {
        servingG: sauce.servingG,
        kcal: perServingKcal,
        fat: perServingFat,
        sodiumMg: perServingSodium,
      },
      ...(inventoryGrams !== undefined ? { inventoryGrams } : {}),
      ...(warning ? { warning } : {}),
    },
    lines.join("\n"),
  );
}

export async function removeComponentSauce(idOrName: string, root = dataDir()): Promise<OpResult> {
  await loadContext(root);
  const zh = isZh();
  const res = await deleteUserSauce(idOrName, root);
  if (!res.ok) {
    return fail({ error: "not_found", problems: res.problems }, res.problems.join("\n"));
  }
  return ok(
    { removed: res.removed },
    zh
      ? `已删除自建/外购蘸料：${res.removed.name}（${res.removed.id}）。`
      : `Removed custom dipping sauce: ${res.removed.nameEn} (${res.removed.id}).`,
  );
}

export async function listComponentFoods(
  opts: { kind?: string; batchable?: boolean } = {},
  root = dataDir(),
): Promise<OpResult> {
  const ctx = await loadContext(root);
  const lib = planLibrary(libraryContextProfile(ctx));
  const kind =
    opts.kind === "protein" || opts.kind === "staple" || opts.kind === "veg"
      ? (opts.kind as ComponentKind)
      : undefined;
  const rows = listCatalogFoods(lib, kind).filter((r) =>
    opts.batchable === undefined ? true : r.batchable === opts.batchable,
  );
  const items = rows.map((r) => {
    const route = pickMethodForFood(r.food.id, r.kind, lib.kitchen);
    return {
      id: r.food.id,
      kind: r.kind,
      batchable: r.batchable,
      estMinutes: route.activeMin + route.waitMin,
      zh: r.food.zh,
      en: r.food.en,
      kcal: r.food.kcal,
      protein: r.food.protein,
      wholeGrain: !!r.food.wholeGrain,
      deepColor: !!r.food.deepColor,
    };
  });
  const lines = items.map(
    (i) => `- [${i.kind}][${i.batchable ? "batch" : `fresh ~${i.estMinutes}m`}] ${i.id}: ${i.en || i.id} (${i.zh}) — ${i.kcal} kcal/100g, ${i.protein}g P`,
  );
  return ok({ count: items.length, foods: items }, lines.length ? lines.join("\n") : "No matching component foods.");
}

function staleDraftNote(draft: DraftFile | null): string | null {
  if (!draft || draft.phase !== "proposed") return null;
  return `Note: your previous pending ${draft.mode ?? "dish"} draft (draftId=${draft.draftId}, v${draft.version}) remains unchanged on file.`;
}

function formatCandidateListText(
  candidates: readonly AutoComponentCandidate[],
  lib: PlanLibrary,
  startDate: string,
  extra?: {
    inventoryGrams?: Readonly<Record<string, number>>;
    extraNotes?: readonly string[];
    estimatedNoteFor?: (planFoodIds: ReadonlySet<string>) => string | null;
  },
): string {
  const zh = isZh();
  const lines: string[] = [
    zh
      ? `已生成 ${candidates.length} 组候选组件计划（${startDate} 起，仅预览未保存）：`
      : `Generated ${candidates.length} candidate component plan(s) starting ${startDate} (dry-run preview, not saved):`,
  ];
  candidates.forEach((cand, idx) => {
    const sc = cand.score;
    const summaryDays = cand.result.plan?.days ?? [];
    const avgP = summaryDays.length
      ? Math.round(summaryDays.reduce((s, d) => s + d.totals.protein, 0) / summaryDays.length)
      : 0;
    const avgK = summaryDays.length
      ? Math.round(summaryDays.reduce((s, d) => s + d.totals.kcal, 0) / summaryDays.length)
      : 0;
    const seq = cand.draft.days
      .map((d) => {
        const mealNames = (["lunch", "dinner"] as const).map((sl) =>
          d[sl].proteins
            .map((r) => {
              const fid = isBatchRef(r) ? (cand.draft.batches.find((b) => b.id === r.batch)?.food ?? "") : r.food;
              return foodLabel(fid);
            })
            .join("+"),
        );
        return `D${cand.draft.days.indexOf(d) + 1}: ${mealNames.join(" / ")}`;
      })
      .join(" | ");
    lines.push(
      zh
        ? `\n#${idx + 1} [评分=${sc.total}] 日均 ${avgK} kcal，蛋白质 ${avgP}g（差值 ${sc.avgProteinDiffG >= 0 ? "+" : ""}${sc.avgProteinDiffG}g），最高钠 ${sc.maxSodiumMg}mg`
        : `\n#${idx + 1} [score=${sc.total}] avg ${avgK} kcal, ${avgP}g P (diff ${sc.avgProteinDiffG >= 0 ? "+" : ""}${sc.avgProteinDiffG}g), max Na ${sc.maxSodiumMg}mg`,
    );
    lines.push(zh ? `  蛋白：${seq}` : `  Proteins: ${seq}`);
    const dummyFile: Extract<DraftFile, { mode: "component" }> = {
      mode: "component",
      draftId: "preview",
      version: idx + 1,
      startDate,
      draft: cand.draft,
      updatedAt: 0,
      phase: "proposed",
    };
    const rawWarnings = extra?.inventoryGrams
      ? unusedInventoryRawWarnings(extra.inventoryGrams, cand.result.shopping)
      : [];
    const estimatedNote = extra?.estimatedNoteFor
      ? extra.estimatedNoteFor(new Set(cand.result.shopping.map((l) => l.food)))
      : null;
    const detailLines = formatComponentDraftText(dummyFile, cand.result, lib, {
      rawWarnings,
      estimatedNote,
      extraNotes: extra?.extraNotes,
    })
      .split("\n")
      .slice(1);
    for (const dl of detailLines) lines.push(`  ${dl}`);
  });
  return lines.join("\n");
}

export async function proposeComponentDraft(
  raw: unknown,
  root = dataDir(),
  now: number = Date.now(),
): Promise<OpResult> {
  const ctx = await loadContext(root, now);
  if (!ctx.health || !ctx.targets || !ctx.charter) {
    return fail({ error: "no_profile" }, "Set your health profile first before proposing a component plan.");
  }
  if (!isObject(raw)) return fail({ error: "invalid_json" }, "Component draft payload must be a JSON object.");

  const offset = Math.min(6, Math.max(0, Math.round(Number(raw.start ?? 0)) || 0));
  const startDate = addDays(ctx.today, offset);
  const picks = parseComponentDraft(raw);

  if (offset === 0 && picks.sessions.some((s) => s.day === PREP_DAY)) {
    return fail(
      { error: "prep_day_in_past" },
      "Session is on day 0 (the day before Day 1), but start=0 means Day 1 is today. Pass start=1 to prep today and start eating tomorrow, or schedule the session on Day 1+.",
    );
  }

  const profile = ctx.charter.profile;
  const lib = planLibrary(profile);
  const filled = fillComponentDraft(
    picks,
    {
      profile,
      targets: planDayTargets(ctx.targets, profile, startDate, Math.min(MAX_PLAN_DAYS, Math.max(1, picks.days.length))),
      startWeekday: isoWeekday(startDate),
      people: profile.people,
      library: lib,
    },
    { startOffset: offset, respectStaples: true, keepUserPlates: true },
  );

  const hard = hardComponentProblems(filled.problems);
  if (hard.length || !filled.plan) {
    const stale = staleDraftNote(ctx.draft);
    return fail(
      {
        problems: filled.problems.map((p) => p.message),
        ...(stale ? { existingDraft: { mode: ctx.draft!.mode ?? "dish", draftId: ctx.draft!.draftId, version: ctx.draft!.version } } : {}),
      },
      `Component draft failed rules:\n${filled.problems.map((p) => `- ${p.message}`).join("\n")}${stale ? `\n${stale}` : ""}`,
    );
  }

  const waiting = ctx.draft && ctx.draft.phase === "proposed" ? ctx.draft : null;
  const file: Extract<DraftFile, { mode: "component" }> = {
    mode: "component",
    draftId: waiting?.draftId ?? String(now),
    version: waiting ? waiting.version + 1 : 1,
    startDate,
    draft: filled.draft,
    picks,
    ...(waiting?.mode === "component" ? { previous: waiting.draft } : {}),
    updatedAt: now,
    phase: "proposed",
  };
  await saveDraftFile(file, root);
  const warnings = filled.problems.filter((p) => p.severity === "warning").map((p) => p.message);
  const rawWarnings = unusedInventoryRawWarnings(inventoryGramsMap(ctx.inventory), filled.shopping);
  const planFoodIds = new Set(filled.shopping.map((l) => l.food));
  const estimatedNote = estimatedInventoryNote(ctx.inventory, planFoodIds);
  return ok(
    {
      mode: "component",
      draftId: file.draftId,
      draft: file,
      notes: filled.notes,
      warnings,
      rawWarnings,
      totals: filled.plan.days.map((d) => d.totals),
    },
    formatComponentDraftText(file, filled, lib, { rawWarnings, estimatedNote }),
  );
}

export async function autoComponentDraft(
  opts: AutoComponentOptions & { start?: number; apply?: boolean; useInventory?: boolean } = {},
  root = dataDir(),
  now: number = Date.now(),
): Promise<OpResult> {
  const ctx = await loadContext(root, now);
  if (!ctx.health || !ctx.targets || !ctx.charter) {
    return fail({ error: "no_profile" }, "Set your health profile first before generating a component plan.");
  }
  if (opts.dryRun && opts.apply) {
    return fail({ error: "invalid_flags" }, "Cannot combine --dry-run with --apply.");
  }
  const offset = Math.min(6, Math.max(0, Math.round(Number(opts.start ?? 0)) || 0));
  const startDate = addDays(ctx.today, offset);
  const days = Math.min(MAX_PLAN_DAYS, Math.max(1, Math.round(opts.days ?? DEFAULT_PLAN_DAYS)));
  if (offset === 0 && (opts.prepDay === PREP_DAY || opts.prepDay2 === PREP_DAY)) {
    return fail(
      { error: "prep_day_in_past" },
      "Session is on day 0 (the day before Day 1), but start=0 means Day 1 is today. Pass start=1 or schedule the session on Day 1+.",
    );
  }

  const recentFoods = new Set<string>();
  for (const d of ctx.planFile.plan?.days ?? []) {
    for (const slot of ["lunch", "dinner"] as const) {
      for (const it of d[slot].items ?? []) {
        if (it.role === "protein") recentFoods.add(it.foodId);
      }
    }
  }

  const profile = ctx.charter.profile;
  const lib = planLibrary(profile);
  const hints = opts.useInventory !== false ? inventoryToAutoHints(ctx.inventory, lib) : null;

  const onlyIdSet = new Set<string>();
  if (opts.onlyProteins?.length) {
    for (const q of opts.onlyProteins) {
      const exact = foodById(q) ?? foodById(q.toLowerCase().replace(/[\s-]+/g, "_"));
      if (exact) onlyIdSet.add(exact.id);
      for (const c of findFoodCandidates(q)) onlyIdSet.add(c.id);
    }
  }
  const excludedIdSet = new Set<string>();
  if (opts.exclude?.length) {
    for (const q of opts.exclude) {
      const exact = foodById(q) ?? foodById(q.toLowerCase().replace(/[\s-]+/g, "_"));
      if (exact) excludedIdSet.add(exact.id);
      for (const c of findFoodCandidates(q)) excludedIdSet.add(c.id);
    }
  }
  const hintAllowedProtein = (id: string): boolean => {
    if (opts.onlyProteins?.length && !onlyIdSet.has(id)) return false;
    if (excludedIdSet.has(id)) return false;
    if (opts.exclude?.length) {
      const f = foodById(id);
      if (f && !foodAllowed(f, opts.exclude)) return false;
    }
    return true;
  };
  const hintAllowedOther = (id: string): boolean => {
    if (excludedIdSet.has(id)) return false;
    if (opts.exclude?.length) {
      const f = foodById(id);
      if (f && !foodAllowed(f, opts.exclude)) return false;
    }
    return true;
  };

  const explicitRequireIds = new Set<string>();
  for (const q of opts.requireProteins ?? []) {
    const exact = foodById(q) ?? foodById(q.toLowerCase().replace(/[\s-]+/g, "_"));
    if (exact) explicitRequireIds.add(exact.id);
    for (const c of findFoodCandidates(q)) explicitRequireIds.add(c.id);
  }
  const mergedPreferProteins = hints
    ? [
        ...new Set([
          ...(opts.preferProteins ?? []),
          ...hints.preferProteins.filter(hintAllowedProtein),
          ...hints.requireProteins.filter(hintAllowedProtein),
        ]),
      ]
    : opts.preferProteins;
  const softRequireProteins = hints
    ? hints.requireProteins.filter((id) => hintAllowedProtein(id) && !explicitRequireIds.has(id))
    : [];

  const explicitRawIds = new Set<string>();
  for (const k of Object.keys(opts.raw ?? {})) {
    const exact = foodById(k) ?? foodById(k.toLowerCase().replace(/[\s-]+/g, "_"));
    if (exact) explicitRawIds.add(exact.id);
    for (const c of findFoodCandidates(k)) explicitRawIds.add(c.id);
  }
  const inventoryRaw: Record<string, number> = {};
  if (hints) {
    const people = profile.people ?? 1;
    for (const [id, g] of Object.entries(hints.raw)) {
      if (!hintAllowedProtein(id) || explicitRawIds.has(id)) continue;
      // Only animal raw flesh (no unit-counted foods, tofu, or canned beans) enters softRaw.
      const f = foodById(id);
      if (!f || !isRawFlesh(f) || f.unit || g < 180) continue;
      const range = componentBatchRawRange(id, 3, people, false);
      if (range && g > range.max) continue;
      inventoryRaw[id] = g;
    }
    // Also include fridge/freezer raw flesh batchable proteins >= 180g (e.g. 360g chicken breast)
    // as softRaw so autoComponentDraft consumes them rather than leaving raw meat unused.
    for (const item of Object.values(ctx.inventory.items)) {
      if (item.excludeFromMain) continue;
      if (item.grams < 180) continue;
      if (item.where !== "fridge" && item.where !== "freezer") continue;
      const id = item.foodId;
      if (id in inventoryRaw || explicitRawIds.has(id) || !hintAllowedProtein(id)) continue;
      const f = foodById(id);
      if (!f || !isRawFlesh(f) || f.unit || lib.foodBlocked(id)) continue;
      if (!canBatchFood(id, "protein").ok) continue;
      const range = componentBatchRawRange(id, 3, people, false);
      if (range && item.grams > range.max) continue;
      inventoryRaw[id] = item.grams;
    }
  }

  const mergedInventoryProteins: Record<string, number> = {};
  if (hints) {
    for (const [id, g] of Object.entries(hints.inventoryProteins)) {
      if (hintAllowedProtein(id)) mergedInventoryProteins[id] = g;
    }
  }
  if (opts.inventoryProteins) {
    for (const [k, g] of Object.entries(opts.inventoryProteins)) mergedInventoryProteins[k] = g;
  }

  const mergedInventoryVegs: Record<string, number> = {};
  if (hints) {
    for (const [id, g] of Object.entries(hints.inventoryVegs)) {
      if (hintAllowedOther(id)) mergedInventoryVegs[id] = g;
    }
  }
  if (opts.inventoryVegs) {
    for (const [k, g] of Object.entries(opts.inventoryVegs)) mergedInventoryVegs[k] = g;
  }

  const hintStaples = hints ? hints.staples.filter(hintAllowedOther) : [];
  const effectiveStaples = opts.staples?.length
    ? opts.staples
    : ctx.prefs.preferredStaples?.length
      ? ctx.prefs.preferredStaples
      : hintStaples.length
        ? hintStaples
        : undefined;
  const mergedPreferSauces = hints?.preferSauces.length
    ? [...new Set([...(opts.preferSauces ?? []), ...hints.preferSauces])]
    : opts.preferSauces;
  const generated = autoGenerateComponentDraft(
    {
      ...opts,
      ...(mergedPreferProteins?.length ? { preferProteins: mergedPreferProteins } : {}),
      ...(opts.requireProteins?.length ? { requireProteins: opts.requireProteins } : {}),
      ...(softRequireProteins.length ? { softRequireProteins } : {}),
      ...(opts.raw && Object.keys(opts.raw).length ? { raw: opts.raw } : {}),
      ...(Object.keys(inventoryRaw).length ? { softRaw: inventoryRaw } : {}),
      ...(Object.keys(mergedInventoryProteins).length ? { inventoryProteins: mergedInventoryProteins } : {}),
      ...(Object.keys(mergedInventoryVegs).length ? { inventoryVegs: mergedInventoryVegs } : {}),
      ...(effectiveStaples ? { staples: effectiveStaples } : {}),
      ...(mergedPreferSauces?.length ? { preferSauces: mergedPreferSauces } : {}),
      days,
      startOffset: offset,
      recentFoods,
    },
    {
      profile,
      targets: planDayTargets(ctx.targets, profile, startDate, days),
      startWeekday: isoWeekday(startDate),
      people: profile.people,
      library: lib,
    },
  );

  const hard = hardComponentProblems(generated.result.problems);
  if (!generated.ok || hard.length || !generated.result.plan) {
    const stale = staleDraftNote(ctx.draft);
    const conflictLines = generated.conflicts?.map((c) => `- [${c.code}] ${c.message}`) ?? [];
    const problemLines = generated.result.problems.map((p) => `- ${p.message}`);
    const detailLines = conflictLines.length ? conflictLines : problemLines;
    const suggestionLines = generated.suggestions?.length
      ? [`${isZh() ? "建议：" : "Suggestions:"}\n${generated.suggestions.map((s) => `  * ${s}`).join("\n")}`]
      : [];
    return fail(
      {
        error: "infeasible",
        conflicts: generated.conflicts ?? [],
        suggestions: generated.suggestions ?? [],
        problems: generated.result.problems.map((p) => p.message),
        ...(stale ? { existingDraft: { mode: ctx.draft!.mode ?? "dish", draftId: ctx.draft!.draftId, version: ctx.draft!.version } } : {}),
      },
      `${isZh() ? "自动生成组件计划失败：" : "Auto component plan failed:"}\n${detailLines.join("\n")}${suggestionLines.length ? `\n${suggestionLines.join("\n")}` : ""}${stale ? `\n${stale}` : ""}`,
    );
  }

  const isPreviewOnly = Boolean(opts.dryRun) || (opts.top ?? 1) > 1;
  if (isPreviewOnly) {
    const invGrams = opts.useInventory !== false ? inventoryGramsMap(ctx.inventory) : undefined;
    const rawWarnings = invGrams
      ? unusedInventoryRawWarnings(invGrams, generated.result.shopping)
      : [];
    return ok(
      {
        mode: "component",
        dryRun: true,
        saved: false,
        startDate,
        candidates: generated.candidates.map((c, idx) => ({
          rank: idx + 1,
          score: c.score,
          draft: c.draft,
          totals: c.result.plan?.days.map((d) => d.totals) ?? [],
          rawWarnings: invGrams ? unusedInventoryRawWarnings(invGrams, c.result.shopping) : [],
          notes: [...generated.notes, ...c.result.notes],
        })),
        rawWarnings,
        notes: [...generated.notes, ...generated.result.notes],
      },
      formatCandidateListText(generated.candidates, lib, startDate, {
        ...(invGrams ? { inventoryGrams: invGrams } : {}),
        ...(generated.notes.length ? { extraNotes: generated.notes } : {}),
        ...(opts.useInventory !== false
          ? { estimatedNoteFor: (planFoodIds) => estimatedInventoryNote(ctx.inventory, planFoodIds) }
          : {}),
      }),
    );
  }

  const waiting = ctx.draft && ctx.draft.phase === "proposed" ? ctx.draft : null;
  const file: Extract<DraftFile, { mode: "component" }> = {
    mode: "component",
    draftId: waiting?.draftId ?? String(now),
    version: waiting ? waiting.version + 1 : 1,
    startDate,
    draft: generated.draft,
    picks: generated.draft,
    ...(waiting?.mode === "component" ? { previous: waiting.draft } : {}),
    updatedAt: now,
    phase: "proposed",
  };
  await saveDraftFile(file, root);

  const rawWarnings =
    opts.useInventory !== false
      ? unusedInventoryRawWarnings(inventoryGramsMap(ctx.inventory), generated.result.shopping)
      : [];
  const planFoodIds = new Set(generated.result.shopping.map((l) => l.food));
  const estimatedNote = opts.useInventory !== false ? estimatedInventoryNote(ctx.inventory, planFoodIds) : null;
  const summary = formatComponentDraftText(file, generated.result, lib, {
    rawWarnings,
    estimatedNote,
    ...(generated.notes.length ? { extraNotes: generated.notes } : {}),
  });
  if (opts.apply) {
    const applied = await applyDraft(root, now, { expectedMode: "component", draftId: file.draftId });
    if (!applied.ok) return applied;
    return ok(
      {
        mode: "component",
        draftId: file.draftId,
        draft: file,
        applied: applied.data,
        score: generated.candidates[0]?.score,
        rawWarnings,
        totals: generated.result.plan.days.map((d) => d.totals),
      },
      `${summary}\n\n${applied.text}`,
    );
  }

  return ok(
    {
      mode: "component",
      draftId: file.draftId,
      draft: file,
      score: generated.candidates[0]?.score,
      notes: [...generated.notes, ...generated.result.notes],
      rawWarnings,
      totals: generated.result.plan.days.map((d) => d.totals),
    },
    summary,
  );
}

export async function showDraft(root = dataDir()): Promise<OpResult> {
  const ctx = await loadContext(root);
  if (!ctx.draft) return ok({ draft: null }, "No draft on file.");
  if (!ctx.charter || !ctx.targets) {
    return ok({ draft: ctx.draft }, `Draft v${ctx.draft.version} (${ctx.draft.phase}), start=${ctx.draft.startDate}.`);
  }
  const lib = planLibrary(ctx.charter.profile);
  if (ctx.draft.mode === "component") {
    const result = checkComponentDraft(ctx.draft.draft, {
      profile: ctx.charter.profile,
      targets: planDayTargets(ctx.targets, ctx.charter.profile, ctx.draft.startDate, ctx.draft.draft.days.length),
      startWeekday: isoWeekday(ctx.draft.startDate),
      people: ctx.charter.profile.people,
      library: lib,
    });
    return ok(
      { mode: "component", draft: ctx.draft, problems: result.problems },
      formatComponentDraftText(ctx.draft, result, lib),
    );
  }
  const result = checkDraft(ctx.draft.draft, {
    profile: ctx.charter.profile,
    targets: planDayTargets(ctx.targets, ctx.charter.profile, ctx.draft.startDate, ctx.draft.draft.days.length),
    prepTarget: prepDayTargets(ctx.targets, ctx.charter.profile, ctx.draft.startDate),
    startWeekday: isoWeekday(ctx.draft.startDate),
    people: ctx.charter.profile.people,
    library: lib,
  });
  return ok(
    { draft: ctx.draft, revisionPicks: revisionPicks(ctx.draft.draft, ctx.draft.picks), problems: result.problems },
    formatDraftText(ctx.draft, result, lib, []),
  );
}

export async function applyDraft(
  root = dataDir(),
  now: number = Date.now(),
  opts: { expectedMode?: "component" | "dish"; draftId?: string } = {},
): Promise<OpResult> {
  const ctx = await loadContext(root, now);
  if (!ctx.draft || ctx.draft.phase !== "proposed") {
    return fail({ error: "no_pending_draft" }, "No pending draft to apply. Propose a draft first.");
  }
  const actualMode: "component" | "dish" = ctx.draft.mode === "component" ? "component" : "dish";
  if (opts.expectedMode && actualMode !== opts.expectedMode) {
    return fail(
      { error: "draft_mode_mismatch", expectedMode: opts.expectedMode, actualMode },
      `Pending draft is mode "${actualMode}", not "${opts.expectedMode}". Use \`cooking ${actualMode === "component" ? "component" : "draft"} apply\` instead.`,
    );
  }
  if (opts.draftId && ctx.draft.draftId !== opts.draftId) {
    return fail(
      { error: "draft_id_mismatch", expectedDraftId: opts.draftId, actualDraftId: ctx.draft.draftId },
      `Pending draftId is "${ctx.draft.draftId}", which does not match --draft-id "${opts.draftId}".`,
    );
  }
  if (!ctx.charter || !ctx.targets) {
    return fail({ error: "no_profile" }, "Profile with targets is required before applying a draft.");
  }
  const profile = ctx.charter.profile;
  const lib = planLibrary(profile);

  if (ctx.draft.mode === "component") {
    const result = checkComponentDraft(ctx.draft.draft, {
      profile,
      targets: planDayTargets(ctx.targets, profile, ctx.draft.startDate, ctx.draft.draft.days.length),
      startWeekday: isoWeekday(ctx.draft.startDate),
      people: profile.people,
      library: lib,
    });
    const hard = hardComponentProblems(result.problems);
    if (!result.plan || hard.length > 0) {
      return fail(
        { error: "draft_failed_checks", problems: hard.map((p) => p.message) },
        `Component draft failed nutrition/safety checks and cannot be applied:\n${hard.map((p) => `- ${p.message}`).join("\n")}`,
      );
    }
    const plan = weekFromComponentDraft({
      result,
      lib,
      start: ctx.draft.startDate,
      now,
      today: ctx.today,
      previous: ctx.planFile.plan,
      picks: ctx.draft.picks,
    });
    const have = Object.keys(ctx.inventory.items).length > 0 ? inventoryToHaveMap(ctx.inventory) : {};
    const shopping = freshShoppingList(
      ctx.planFile.shopping,
      componentShoppingList(result.plan, result.draft, plan, profile.people, have),
      have,
    );

    const nextPrepSteps = { ...ctx.planFile.prepSteps };
    if (result.draft.sessions.length && result.draft.batches.length) {
      const devices = [...kitchenOf(profile)].sort();
      const burners = kitchenFor(profile).burners;
      const people = profile.people ?? 1;
      for (const session of sortSessions(result.draft.sessions)) {
        if (!result.draft.batches.some((b) => b.session === session.id)) continue;
        const key = computeComponentPrepKey(result.plan, result.draft, session.id, devices, burners, people);
        const rawSteps = defaultComponentPrepSteps(result.draft, result.plan, devices, people, session.id, burners);
        if (rawSteps.length) {
          const scheduled = schedule(rawSteps, { burners });
          nextPrepSteps[key] = renumber(rawSteps, scheduled.order);
        }
      }
    }

    await savePlanFile({ ...ctx.planFile, plan, shopping, prepSteps: nextPrepSteps }, root, "apply-component-draft");
    await saveDraftFile({ ...ctx.draft, phase: "applied", updatedAt: now }, root);

    const toBuy = currentList(shopping).filter((i) => !isOnHand(i));
    const freeze = toBuy.filter((i) => i.freezeOnArrival).length;
    const warnings = result.problems.filter((p) => p.severity === "warning").map((p) => p.message);
    const rawWarnings = unusedInventoryRawWarnings(inventoryGramsMap(ctx.inventory), result.shopping);
    const lines = isZh()
      ? [
          `已应用 ${ctx.draft.draft.days.length} 天组件计划（${ctx.draft.startDate} 起）。`,
          `采买清单已生成：待采买 ${toBuy.length} 项${freeze ? `（${freeze} 项买回当天分装冷冻）` : ""}。`,
          ...(result.notes.length ? [`提示：${result.notes.join("；")}`] : []),
          ...(warnings.length ? [`参考警告：${warnings.join("；")}`] : []),
          ...(rawWarnings.length ? [`库存保鲜提醒：${rawWarnings.map((w) => w.message).join("；")}`] : []),
        ]
      : [
          `Applied ${ctx.draft.draft.days.length}-day component plan starting ${ctx.draft.startDate}.`,
          `Shopping list ready: ${toBuy.length} item(s) to buy${freeze ? ` (${freeze} freeze on arrival)` : ""}.`,
          ...(result.notes.length ? [`Notes: ${result.notes.join("; ")}`] : []),
          ...(warnings.length ? [`Advisory warnings: ${warnings.join("; ")}`] : []),
          ...(rawWarnings.length ? [`Perishable inventory reminders: ${rawWarnings.map((w) => w.message).join("; ")}`] : []),
        ];
    return ok(
      {
        mode: "component",
        draftId: ctx.draft.draftId,
        plan,
        shoppingCount: toBuy.length,
        freezeCount: freeze,
        notes: result.notes,
        warnings,
        rawWarnings,
      },
      lines.join("\n"),
    );
  }

  const result = checkDraft(ctx.draft.draft, {
    profile,
    targets: planDayTargets(ctx.targets, profile, ctx.draft.startDate, ctx.draft.draft.days.length),
    prepTarget: prepDayTargets(ctx.targets, profile, ctx.draft.startDate),
    startWeekday: isoWeekday(ctx.draft.startDate),
    people: profile.people,
    library: lib,
  });
  if (!result.plan || result.problems.length > 0) {
    return fail(
      { error: "draft_failed_checks", problems: result.problems.map((p) => p.message) },
      `Draft failed checks under your current profile and cannot be applied:\n${result.problems.map((p) => `- ${p.message}`).join("\n")}`,
    );
  }
  const plan = weekFromDraft({
    result,
    lib,
    start: ctx.draft.startDate,
    now,
    today: ctx.today,
    previous: ctx.planFile.plan,
    picks: ctx.draft.picks,
  });
  const have = Object.keys(ctx.inventory.items).length > 0 ? inventoryToHaveMap(ctx.inventory) : {};
  const shopping = freshShoppingList(
    ctx.planFile.shopping,
    plannerShoppingList(result.plan, result.draft, plan, profile.people, have),
    have,
  );
  await savePlanFile({ ...ctx.planFile, plan, shopping }, root, "apply-draft");
  await saveDraftFile({ ...ctx.draft, phase: "applied", updatedAt: now }, root);

  const recentEntries: { date: string; dishId: string; meal: string }[] = [];
  result.draft.days.forEach((d, idx) => {
    const date = addDays(ctx.draft!.startDate, idx);
    recentEntries.push({ date, dishId: d.breakfast, meal: "breakfast" });
    for (const slot of ["lunch", "dinner"] as const) {
      const m = d[slot].main;
      const dishId = isBatchMain(m) ? result.draft.batches.find((b) => b.id === m.batch)?.dish : m.dish;
      if (dishId) recentEntries.push({ date, dishId, meal: slot });
    }
  });
  await saveHistory({ ...ctx.history, recent: [...ctx.history.recent, ...recentEntries] }, root);

  const toBuy = currentList(shopping).filter((i) => !isOnHand(i));
  const freeze = toBuy.filter((i) => i.freezeOnArrival).length;
  const warnings = result.problems.map((p) => p.message);
  const lines = isZh()
    ? [
        `已应用 ${ctx.draft.draft.days.length} 天计划（${ctx.draft.startDate} 起）。`,
        `采买清单已生成：待采买 ${toBuy.length} 项${freeze ? `（${freeze} 项买回当天分装冷冻）` : ""}。`,
        ...(result.notes.length ? [`提示：${result.notes.join("；")}`] : []),
        ...(warnings.length ? [`参考警告：${warnings.join("；")}`] : []),
      ]
    : [
        `Applied ${ctx.draft.draft.days.length}-day plan starting ${ctx.draft.startDate}.`,
        `Shopping list ready: ${toBuy.length} item(s) to buy${freeze ? ` (${freeze} freeze on arrival)` : ""}.`,
        ...(result.notes.length ? [`Notes: ${result.notes.join("; ")}`] : []),
        ...(warnings.length ? [`Advisory warnings: ${warnings.join("; ")}`] : []),
      ];
  return ok({ plan, shoppingCount: toBuy.length, freezeCount: freeze, warnings }, lines.join("\n"));
}

export async function showPlan(opts: { day?: string } = {}, root = dataDir()): Promise<OpResult> {
  const ctx = await loadContext(root);
  const zh = isZh();
  const locale = getLocale();
  if (!ctx.planFile.plan) {
    return ok({ plan: null }, zh ? "当前没有生效的饮食计划。请先生成并应用草稿。" : "No active meal plan. Propose and apply a draft first.");
  }
  const view = mealsView(ctx.state, ctx.today, ctx.prefs.region);
  const profile = ctx.charter?.profile ?? null;
  const days = opts.day ? view.week.filter((d) => d.date === opts.day) : view.week;
  if (opts.day && days.length === 0) {
    return fail({ error: "date_not_in_plan" }, zh ? `日期 ${opts.day} 不在当前计划中。` : `Date ${opts.day} is not in the current plan.`);
  }

  const lines: string[] = [];
  for (const day of days) {
    const headerTarget = day.targets
      ? ` / ${day.targets.kcal} kcal · P ${Math.round(day.totals.protein)}/${day.targets.protein}g`
      : "";
    lines.push(`${day.date} (${day.weekday}, ${day.kindLabel}): ${Math.round(day.totals.kcal)} kcal${headerTarget}`);
    for (const meal of day.meals) {
      if (meal.mode !== "make") {
        lines.push(
          `  - ${meal.label}: ${meal.word}${meal.name ? ` (${meal.name})` : ""}${meal.note ? ` [${meal.note}]` : ""}`,
        );
        continue;
      }
      const fin = profile ? finishingFor(meal, profile, locale) : null;
      const kcal = meal.totals ? `${Math.round(meal.totals.kcal)} kcal, ${Math.round(meal.totals.protein)}g P` : "";
      const min = meal.minutes ? (zh ? `${meal.minutes} 分钟` : `${meal.minutes}m`) : "";
      const meta = [kcal, min].filter(Boolean).join(", ");
      lines.push(
        `  - ${meal.label}: ${meal.name}${meta ? ` (${meta})` : ""}${meal.postWorkout ? (zh ? " [练后]" : " [post-workout]") : ""}`,
      );
      if (fin) {
        lines.push(zh ? `    完成方式：${fin.line}` : `    Finish: ${fin.line}`);
      } else if (meal.method) {
        lines.push(zh ? `    做法：${meal.method}` : `    How: ${meal.method}`);
      }
      if (meal.rows.length) {
        const ing = meal.rows
          .map((r) => `${zh ? r.name.replace(/（[^）]*）$/, "") : r.en || r.name} ${r.amount}g${r.units ? ` (${r.units})` : ""}`)
          .join(zh ? "、" : ", ");
        lines.push(zh ? `    食材：${ing}` : `    Ingredients: ${ing}`);
      }
    }
  }
  const tonight = tonightNotes(ctx.state, ctx.today, locale, ctx.prefs.region);
  if (tonight.length) {
    lines.push(zh ? "今晚提醒：" : "Tonight reminders:");
    for (const note of tonight) lines.push(`  - ${note}`);
  }
  return ok({ days, tonight }, lines.join("\n"));
}

export async function tonightReminders(root = dataDir()): Promise<OpResult> {
  const ctx = await loadContext(root);
  const zh = isZh();
  if (!ctx.planFile.plan) return ok({ notes: [] }, zh ? "当前没有生效的饮食计划。" : "No active meal plan.");
  const notes = tonightNotes(ctx.state, ctx.today, getLocale(), ctx.prefs.region);
  return ok(
    { date: ctx.today, notes },
    notes.length
      ? `${zh ? `今晚提醒（${ctx.today}）：` : `Tonight (${ctx.today}):`}\n${notes.map((n) => `- ${n}`).join("\n")}`
      : zh
        ? "今晚无需为明天提前准备。"
        : "Nothing to prep tonight for tomorrow.",
  );
}

export async function setBatchRaw(
  batchId: string,
  rawG: number,
  opts: { setHave?: boolean } = {},
  root = dataDir(),
  now: number = Date.now(),
): Promise<OpResult> {
  const ctx = await loadContext(root, now);
  const plan = ctx.planFile.plan;
  if (!plan?.planner || !ctx.charter || !ctx.targets) {
    return fail({ error: "no_planner_plan" }, "No active planner-backed meal plan to update.");
  }
  if (!Number.isFinite(rawG) || rawG <= 0) {
    return fail({ error: "invalid_raw_g" }, "rawG must be a positive number in grams.");
  }

  if (plan.planner.mode === "component") {
    const profile = ctx.charter.profile;
    const beforeDraft = parseComponentDraft(plan.planner.draft);
    const targetBatch = beforeDraft.batches.find((b) => b.id === batchId);
    if (!targetBatch) {
      return fail(
        { error: "unknown_batch", batches: beforeDraft.batches.map((b) => b.id) },
        `Unknown batch "${batchId}". Active batches: ${beforeDraft.batches.map((b) => `${b.id} (${b.food})`).join(", ") || "none"}.`,
      );
    }
    if (targetBatch.kind !== "protein") {
      return fail(
        { error: "set_raw_non_protein", batchId, kind: targetBatch.kind },
        `Batch "${batchId}" (${targetBatch.food}) has kind "${targetBatch.kind}". \`plan set-raw\` is only supported on protein batches.`,
      );
    }
    const people = profile.people ?? 1;
    const multiProtein = beforeDraft.days.some((d) =>
      (["lunch", "dinner"] as const).some(
        (slot) => d[slot].proteins.length >= 2 && d[slot].proteins.some((p) => isBatchRef(p) && p.batch === batchId),
      ),
    );
    const range = componentBatchRawRange(targetBatch.food, targetBatch.meals.length, people, multiProtein);
    if (range && (rawG < range.min || rawG > range.max)) {
      return fail(
        { error: "pot_raw_out_of_range", range, rawG, people },
        `Total rawG=${rawG}g for ${targetBatch.food} (${targetBatch.meals.length} meals, ${people} person(s)) is outside allowed range ${range.min}–${range.max}g.`,
      );
    }
    const nextBatches: ComponentBatch[] = beforeDraft.batches.map((b) => (b.id === batchId ? { ...b, rawG } : b));
    const nextDraft: ComponentDraft = { ...beforeDraft, batches: nextBatches };
    const candidate: WeekPlan = {
      ...plan,
      planner: { ...plan.planner, draft: nextDraft },
    };
    const checked = checkComponentRecord(candidate, profile, ctx.targets);
    const hard = checked ? hardComponentProblems(checked.result.problems) : [];
    if (!checked || !checked.result.plan || hard.length > 0) {
      const problems = hard.length
        ? hard.map((p) => p.message)
        : checked
          ? checked.result.problems.map((p) => p.message)
          : ["could not solve"];
      return fail({ error: "set_raw_failed_checks", problems }, `Could not update raw weight:\n${problems.map((p) => `- ${p}`).join("\n")}`);
    }
    const nextPlan: WeekPlan = {
      ...resolveComponentWeek(candidate, profile, ctx.targets, {
        draft: checked.draft,
        lib: checked.lib,
        solved: checked.result.plan,
      }),
      revision: plan.revision + 1,
    };
    const nextHave = { ...ctx.planFile.shopping.have };
    if (opts.setHave) nextHave[targetBatch.food] = rawG;
    const nextShopping = reconcileShoppingList(
      { ...ctx.planFile.shopping, have: nextHave },
      componentShoppingList(checked.result.plan, checked.draft, nextPlan, people, nextHave),
    );
    const nextPrepSteps = { ...ctx.planFile.prepSteps };
    if (checked.draft.sessions.length && checked.draft.batches.length) {
      const devices = [...kitchenOf(profile)].sort();
      const burners = kitchenFor(profile).burners;
      for (const session of sortSessions(checked.draft.sessions)) {
        if (!checked.draft.batches.some((b) => b.session === session.id)) continue;
        const key = computeComponentPrepKey(checked.result.plan, checked.draft, session.id, devices, burners, people);
        const rawSteps = defaultComponentPrepSteps(checked.draft, checked.result.plan, devices, people, session.id, burners);
        if (rawSteps.length) {
          const scheduled = schedule(rawSteps, { burners });
          nextPrepSteps[key] = renumber(rawSteps, scheduled.order);
        }
      }
    }
    await savePlanFile(
      { ...ctx.planFile, plan: nextPlan, shopping: nextShopping, prepSteps: nextPrepSteps },
      root,
      `set-raw-${batchId}`,
    );
    return ok(
      { batchId, rawG, plan: nextPlan, shopping: nextShopping },
      `Updated component batch ${batchId} (${foodById(targetBatch.food)?.en ?? targetBatch.food}) to ${rawG}g total raw weight${opts.setHave ? " and deducted from shopping list" : ""}. Re-solved portions and shopping list.`,
    );
  }

  const profile = ctx.charter.profile;
  const lib = planLibrary(profile);
  const beforeDraft = parseDraft(plan.planner.draft);
  const targetBatch = beforeDraft.batches.find((b) => b.id === batchId);
  if (!targetBatch) {
    return fail(
      { error: "unknown_batch", batches: beforeDraft.batches.map((b) => b.id) },
      `Unknown batch "${batchId}". Active batches: ${beforeDraft.batches.map((b) => `${b.id} (${b.dish})`).join(", ") || "none"}.`,
    );
  }

  const dish = lib.dish(targetBatch.dish);
  const people = profile.people ?? 1;
  const perPerson = rawG / people;
  if (dish) {
    const range = potRawRange(dish, targetBatch.meals.length);
    if (range && (perPerson < range.min || perPerson > range.max)) {
      return fail(
        { error: "pot_raw_out_of_range", range, perPerson, people },
        `Total rawG=${rawG}g (${Math.round(perPerson)}g per person) for ${dish.nameEn} (${targetBatch.meals.length} meals) is outside allowed range ${Math.round(range.min * people)}–${Math.round(range.max * people)}g total.`,
      );
    }
  }

  const nextBatches: DraftBatch[] = beforeDraft.batches.map((b) =>
    b.id === batchId ? { ...b, rawG } : b,
  );
  const nextDraft: PlanDraft = { ...beforeDraft, batches: nextBatches };
  const picks = editedPicks(
    beforeDraft,
    nextDraft,
    plan.planner.picks ? parseDraft(plan.planner.picks) : undefined,
  );
  const candidate: WeekPlan = {
    ...plan,
    planner: { ...plan.planner, draft: nextDraft, picks },
  };
  const checked = checkPlannerRecord(candidate, profile, ctx.targets);
  const again = plannerSolveOf(checked);
  if (!checked || !again) {
    const problems = checked ? checked.result.problems.map((p) => p.message) : ["could not solve"];
    return fail({ problems }, `Could not update raw weight:\n${problems.map((p) => `- ${p}`).join("\n")}`);
  }

  const nextPlan: WeekPlan = {
    ...resolvePlannerWeek(candidate, profile, ctx.targets, again),
    revision: plan.revision + 1,
  };
  const nextHave = { ...ctx.planFile.shopping.have };
  if (opts.setHave && dish) {
    const proteinLine = dish.ingredients.find((l) => l.role === "protein");
    if (proteinLine) nextHave[proteinLine.food] = rawG;
  }
  const nextShopping = reconcileShoppingList(
    { ...ctx.planFile.shopping, have: nextHave },
    plannerShoppingList(again.solved, again.draft, nextPlan, people, nextHave),
  );

  await savePlanFile(
    { ...ctx.planFile, plan: nextPlan, shopping: nextShopping },
    root,
    `set-raw-${batchId}`,
  );
  return ok(
    { batchId, rawG, plan: nextPlan, shopping: nextShopping },
    `Updated batch ${batchId} (${dish?.nameEn ?? targetBatch.dish}) to ${rawG}g total raw weight${opts.setHave ? " and deducted from shopping list" : ""}. Re-solved portions and shopping list.`,
  );
}

function resolveDeviationDate(raw: string, startDate: string, today: string): string | null {
  const word = raw.trim().toLowerCase();
  if (word === "today") return today;
  if (word === "yesterday") return addDays(today, -1);
  if (word === "tomorrow") return addDays(today, 1);
  if (/^\d{4}-\d{2}-\d{2}$/.test(word)) return word;
  const n = Number(word);
  if (Number.isFinite(n) && n >= 1 && n <= 7) return addDays(startDate, Math.round(n) - 1);
  return null;
}

export async function recordDeviation(
  input: { day: string; meal: string; became: string; place?: string; said: string },
  root = dataDir(),
  now: number = Date.now(),
): Promise<OpResult> {
  const ctx = await loadContext(root, now);
  const plan = ctx.planFile.plan;
  if (!plan) return fail({ error: "no_plan" }, "No active meal plan to record a deviation against.");

  const date = resolveDeviationDate(input.day, plan.startDate, ctx.today);
  if (!date || !plan.days.some((d) => d.date === date)) {
    return fail({ error: "invalid_day" }, `Day "${input.day}" is not in the active plan.`);
  }
  const meal = input.meal.trim().toLowerCase() as MealKey;
  if (!MEAL_KEYS.includes(meal)) {
    return fail({ error: "invalid_meal" }, `Meal must be one of: ${MEAL_KEYS.join(", ")}.`);
  }
  const mode = input.became.trim().toLowerCase() as MealMode;
  if (!MEAL_MODES.includes(mode) || mode === "make") {
    return fail(
      { error: "invalid_mode" },
      `became must be one of: ${MEAL_MODES.filter((m) => m !== "make").join(", ")}.`,
    );
  }
  const said = input.said.trim() || `${mode}${input.place ? ` at ${input.place}` : ""}`;
  const deviation: Deviation = {
    date,
    meal,
    became: mode,
    ...(input.place?.trim() ? { place: input.place.trim() } : {}),
    said,
    changed: "",
    at: now,
  };

  const moved = applyDeviation(plan, deviation, ctx.charter?.profile ?? null, ctx.today);
  let nextPlan = moved.plan;
  let nextShopping = ctx.planFile.shopping;
  let nextPrepSteps = ctx.planFile.prepSteps;

  if (nextPlan.planner && ctx.charter && ctx.targets) {
    if (nextPlan.planner.mode === "component") {
      const checked = checkComponentRecord(nextPlan, ctx.charter.profile, ctx.targets);
      if (checked?.result.plan) {
        nextPlan = resolveComponentWeek(nextPlan, ctx.charter.profile, ctx.targets, {
          draft: checked.draft,
          lib: checked.lib,
          solved: checked.result.plan,
        });
        nextShopping = reconcileShoppingList(
          nextShopping,
          componentShoppingList(
            checked.result.plan,
            checked.draft,
            nextPlan,
            ctx.charter.profile.people,
            nextShopping.have,
          ),
        );
        const rec = nextPlan.planner;
        if (rec) {
          const sortedSessions = sortSessions(checked.draft.sessions);
          const devices = [...kitchenOf(ctx.charter.profile)].sort();
          const burners = kitchenFor(ctx.charter.profile).burners;
          const people = ctx.charter.profile.people ?? 1;
          for (let i = 0; i < sortedSessions.length; i++) {
            const session = sortedSessions[i]!;
            const isFirst = i === 0;
            if (isSessionPrepped(rec, session.id, isFirst)) continue;
            const activePlan = madeOnlyComponentPlan(checked.result.plan, nextPlan, rec.start);
            const activeDraft = madeOnlyComponentDraft(checked.draft, nextPlan, rec.start);
            if (!activeDraft.batches.some((b) => b.session === session.id)) continue;
            const key = computeComponentPrepKey(activePlan, activeDraft, session.id, devices, burners, people);
            const rawSteps = defaultComponentPrepSteps(activeDraft, activePlan, devices, people, session.id, burners);
            if (rawSteps.length) {
              const scheduled = schedule(rawSteps, { burners });
              nextPrepSteps = { ...nextPrepSteps, [key]: renumber(rawSteps, scheduled.order) };
            }
          }
        }
      }
    } else {
      const checked = checkPlannerRecord(nextPlan, ctx.charter.profile, ctx.targets);
      const again = plannerSolveOf(checked);
      if (again) {
        nextPlan = resolvePlannerWeek(nextPlan, ctx.charter.profile, ctx.targets, again);
        nextShopping = reconcileShoppingList(
          nextShopping,
          plannerShoppingList(again.solved, again.draft, nextPlan, ctx.charter.profile.people, nextShopping.have),
        );
      }
    }
  }
  nextPlan = { ...nextPlan, revision: nextPlan.revision + 1 };
  const storedDev: Deviation = {
    ...deviation,
    changed: moved.attention.length
      ? `${moved.attention.map((r) => `${r.date} ${r.meal}`).join(", ")} needs another look.`
      : "Nothing else moved.",
  };
  await savePlanFile(
    {
      ...ctx.planFile,
      plan: nextPlan,
      shopping: nextShopping,
      prepSteps: nextPrepSteps,
      deviations: [...ctx.planFile.deviations, storedDev],
    },
    root,
    "deviation",
  );
  return ok(
    { deviation: storedDev, attention: moved.attention },
    `Recorded deviation on ${date} ${meal} (${mode}). ${storedDev.changed}`,
  );
}

export async function undoPlan(root = dataDir()): Promise<OpResult> {
  const res = await undoLastPlanSnapshot(root);
  if (!res) return fail({ error: "no_snapshot" }, "Nothing to undo.");
  return ok(
    { restoredFrom: res.file, revision: res.restored.plan?.revision ?? null },
    `Restored previous state from ${res.file}.`,
  );
}

// --- Home Inventory --------------------------------------------------------

export async function showInventory(root = dataDir()): Promise<OpResult> {
  const ctx = await loadContext(root);
  const zh = isZh();
  const entries = Object.values(ctx.inventory.items).filter((i) => i.grams > 0);
  if (entries.length === 0) {
    return ok(
      { inventory: ctx.inventory, count: 0, places: { freezer: [], fridge: [], pantry: [] } },
      zh
        ? "家庭库存为空。可用 `health-partner cooking inventory set <食材> [克数]` 录入家里已有食材。"
        : "Home inventory is empty. Use `health-partner cooking inventory set <food> [grams]` to record items on hand.",
    );
  }
  const places: Record<InventoryPlace, InventoryItem[]> = { freezer: [], fridge: [], pantry: [] };
  for (const item of entries) {
    places[item.where].push(item);
  }
  const order: InventoryPlace[] = ["freezer", "fridge", "pantry"];
  const lines: string[] = [zh ? `家庭库存（共 ${entries.length} 项）：` : `Home inventory (${entries.length} item(s)):`];
  for (const place of order) {
    const rows = places[place].sort((a, b) => a.foodId.localeCompare(b.foodId));
    if (!rows.length) continue;
    lines.push(`  [${inventoryPlaceLabel(place)}]`);
    for (const r of rows) {
      const f = foodById(r.foodId);
      const label = f ? shownName(f) : r.foodId;
      const noMain = r.excludeFromMain ? (zh ? "（不作正餐蛋白）" : " (excluded from main protein)") : "";
      const note = r.note ? (zh ? `（${r.note}）` : ` (${r.note})`) : "";
      if (r.source === "sufficient") {
        lines.push(
          zh
            ? `    - ${label}：够用（按每餐用量与钠核算）${noMain}${note}`
            : `    - ${label}: sufficient (tracked per meal for sodium & oil)${noMain}${note}`,
        );
      } else if (r.source === "estimated") {
        lines.push(
          zh
            ? `    - ${label}：约 ${r.grams}g（估算）${noMain}${note}`
            : `    - ${label}: ~${r.grams}g (estimated)${noMain}${note}`,
        );
      } else if (r.source === "measured") {
        lines.push(
          zh
            ? `    - ${label}：${r.grams}g（实测）${noMain}${note}`
            : `    - ${label}: ${r.grams}g (measured)${noMain}${note}`,
        );
      } else {
        lines.push(zh ? `    - ${label}：${r.grams}g${noMain}${note}` : `    - ${label}: ${r.grams}g${noMain}${note}`);
      }
    }
  }
  return ok({ inventory: ctx.inventory, count: entries.length, places }, lines.join("\n"));
}

export async function setInventoryItem(
  query: string,
  grams?: number,
  opts: { where?: InventoryPlace; note?: string; excludeFromMain?: boolean } = {},
  root = dataDir(),
  now: number = Date.now(),
): Promise<OpResult> {
  const ctx = await loadContext(root, now);
  const zh = isZh();
  if (grams !== undefined && (!Number.isFinite(grams) || grams < 0)) {
    return fail(
      { error: "invalid_grams" },
      zh ? "克数必须是非负数字。" : "Grams must be a non-negative number.",
    );
  }
  const candidates = findFoodCandidates(query);
  if (candidates.length === 0) {
    return fail(
      { error: "unknown_food" },
      zh ? `无法将“${query}”匹配到内置食材。` : `Could not match "${query}" to a built-in food.`,
    );
  }
  const targets = isGenericCategoryQuery(query) ? candidates : [candidates[0]!];
  const nextItems: Record<string, InventoryItem> = { ...ctx.inventory.items };
  const updatedAt = new Date(now).toISOString();
  const changed: { foodId: string; name: string; grams: number; where: InventoryPlace; source?: InventoryAmountSource }[] = [];

  if (grams === 0) {
    for (const f of targets) {
      delete nextItems[f.id];
      changed.push({ foodId: f.id, name: shownName(f), grams: 0, where: defaultPlaceForFood(f) });
    }
    const nextInv: CookingInventory = { items: nextItems, updatedAt };
    await saveInventory(nextInv, root);
    const labelList = changed.map((c) => c.name).join(zh ? "、" : ", ");
    return ok(
      { inventory: nextInv, items: changed },
      zh ? `已从家庭库存清除：${labelList}。` : `Cleared from home inventory: ${labelList}.`,
    );
  }

  for (const f of targets) {
    const amount = grams === undefined ? defaultGramsForFood(f) : Math.round(grams);
    const where: InventoryPlace = opts.where ?? defaultPlaceForFood(f);
    const source: InventoryAmountSource =
      grams !== undefined ? "measured" : isCondimentOrOil(f) ? "sufficient" : "estimated";
    const note = opts.note?.trim();
    nextItems[f.id] = {
      foodId: f.id,
      grams: amount,
      where,
      source,
      ...(opts.excludeFromMain ? { excludeFromMain: true } : {}),
      updatedAt,
      ...(note ? { note } : {}),
    };
    changed.push({ foodId: f.id, name: shownName(f), grams: amount, where, source });
  }
  const nextInv: CookingInventory = { items: nextItems, updatedAt };
  await saveInventory(nextInv, root);
  const summary = changed
    .map((c) => {
      if (c.source === "sufficient") {
        return zh
          ? `${c.name} 够用（${inventoryPlaceLabel(c.where)}）`
          : `${c.name} sufficient (${inventoryPlaceLabel(c.where)})`;
      }
      if (c.source === "estimated") {
        return zh
          ? `${c.name} 约 ${c.grams}g（估算，${inventoryPlaceLabel(c.where)}）`
          : `${c.name} ~${c.grams}g (estimated, ${inventoryPlaceLabel(c.where)})`;
      }
      return zh
        ? `${c.name} ${c.grams}g（${inventoryPlaceLabel(c.where)}）`
        : `${c.name} ${c.grams}g (${inventoryPlaceLabel(c.where)})`;
    })
    .join(zh ? "、" : ", ");
  return ok(
    { inventory: nextInv, items: changed },
    zh ? `已记录家庭库存：${summary}。` : `Recorded in home inventory: ${summary}.`,
  );
}

export async function removeInventoryItem(
  query: string,
  root = dataDir(),
  now: number = Date.now(),
): Promise<OpResult> {
  const ctx = await loadContext(root, now);
  const zh = isZh();
  const candidates = findFoodCandidates(query);
  const nextItems: Record<string, InventoryItem> = { ...ctx.inventory.items };
  const removed: string[] = [];

  if (candidates.length > 0) {
    const matchedIds = isGenericCategoryQuery(query)
      ? candidates.map((c) => c.id).filter((id) => id in nextItems)
      : candidates.map((c) => c.id).filter((id) => id in nextItems).slice(0, 1);
    for (const id of matchedIds) {
      delete nextItems[id];
      removed.push(id);
    }
  } else if (query.trim() in nextItems) {
    const key = query.trim();
    delete nextItems[key];
    removed.push(key);
  }

  if (removed.length === 0) {
    return fail(
      { error: "not_found" },
      zh ? `家庭库存中未找到“${query}”。` : `No item matching "${query}" in home inventory.`,
    );
  }
  const nextInv: CookingInventory = { items: nextItems, updatedAt: new Date(now).toISOString() };
  await saveInventory(nextInv, root);
  const names = removed.map((id) => foodLabel(id)).join(zh ? "、" : ", ");
  return ok(
    { inventory: nextInv, removed },
    zh ? `已从家庭库存移除：${names}。` : `Removed from home inventory: ${names}.`,
  );
}

export async function clearInventory(root = dataDir(), now: number = Date.now()): Promise<OpResult> {
  const ctx = await loadContext(root, now);
  const zh = isZh();
  const nextInv: CookingInventory = { items: {}, updatedAt: new Date(now).toISOString() };
  await saveInventory(nextInv, root);
  return ok(
    { inventory: nextInv, clearedCount: Object.keys(ctx.inventory.items).length },
    zh ? "已清空家庭库存。" : "Cleared home inventory.",
  );
}

// --- Shopping (conversational, zero UI) ------------------------------------

export async function showShopping(root = dataDir()): Promise<OpResult> {
  const ctx = await loadContext(root);
  const zh = isZh();
  const list = currentList(ctx.planFile.shopping);
  if (list.length === 0) {
    return ok({ items: [], doneOn: ctx.planFile.shopping.doneOn }, zh ? "采买清单为空。" : "Shopping list is empty.");
  }
  const toBuy = list.filter((i) => !isOnHand(i));
  const onHand = list.filter((i) => isOnHand(i));

  const byCat = new Map<IngredientCategory, ShoppingItem[]>();
  for (const item of toBuy) {
    const arr = byCat.get(item.category) ?? [];
    arr.push(item);
    byCat.set(item.category, arr);
  }
  const lines: string[] = [];
  if (ctx.planFile.shopping.doneOn) {
    lines.push(
      zh
        ? `本次主采买已于 ${ctx.planFile.shopping.doneOn} 标记完成。`
        : `Main trip marked done on ${ctx.planFile.shopping.doneOn}.`,
    );
  }
  lines.push(zh ? `待采买（${toBuy.length} 项）：` : `To buy (${toBuy.length} items):`);
  for (const cat of CATEGORY_ORDER) {
    const rows = byCat.get(cat);
    if (!rows?.length) continue;
    lines.push(`  [${categoryLabel(cat)}]`);
    for (const r of rows) {
      const note = shoppingNote(r);
      const after = r.afterDone ? (zh ? "（补买）" : " (extra trip)") : "";
      const label = zh ? r.name : r.en || r.name;
      lines.push(
        zh
          ? `    - ${label}：${r.qty} — ${note}（需在 ${r.neededBy} 前备齐）${after}`
          : `    - ${label}: ${r.qty} — ${note} (needed by ${r.neededBy})${after}`,
      );
    }
  }
  if (onHand.length) {
    lines.push(zh ? `家里已有 / 常备（${onHand.length} 项）：` : `Already at home / pantry (${onHand.length}):`);
    for (const r of onHand) {
      const label = zh ? r.name : r.en || r.name;
      lines.push(zh ? `  - ${label}：${shoppingNote(r)}` : `  - ${label}: ${shoppingNote(r)}`);
    }
  }
  let rawWarnings: { foodId: string; invGrams: number; usedGrams: number; leftoverGrams: number; message: string }[] = [];
  if (ctx.planFile.plan?.planner?.mode === "component" && ctx.charter && ctx.targets) {
    const checked = checkComponentRecord(ctx.planFile.plan, ctx.charter.profile, ctx.targets);
    if (checked) {
      rawWarnings = unusedInventoryRawWarnings(inventoryGramsMap(ctx.inventory), checked.result.shopping);
      if (rawWarnings.length) {
        lines.push(zh ? "库存保鲜提醒：" : "Perishable inventory reminders:");
        for (const w of rawWarnings) lines.push(`  - ${w.message}`);
      }
    }
  }
  const onHandIds = new Set(onHand.map((i) => i.foodId).filter((x): x is string => Boolean(x)));
  const estNote = estimatedInventoryNote(ctx.inventory, onHandIds);
  if (estNote) lines.push(estNote);
  return ok(
    { toBuy, onHand, doneOn: ctx.planFile.shopping.doneOn, ...(rawWarnings.length ? { rawWarnings } : {}) },
    lines.join("\n"),
  );
}

export async function setHave(
  foodQuery: string,
  grams: number,
  root = dataDir(),
  now: number = Date.now(),
): Promise<OpResult> {
  const ctx = await loadContext(root, now);
  const zh = isZh();
  if (!ctx.planFile.plan) {
    return fail({ error: "no_plan" }, zh ? "当前没有生效的饮食计划。" : "No active meal plan.");
  }
  if (!Number.isFinite(grams) || grams < 0) {
    return fail({ error: "invalid_grams" }, zh ? "克数必须是非负数字。" : "Grams must be >= 0.");
  }

  const activeIds = new Set(currentList(ctx.planFile.shopping).map((i) => i.foodId).filter((x): x is string => Boolean(x)));
  const candidates = findFoodCandidates(foodQuery);
  if (candidates.length === 0) {
    return fail(
      { error: "unknown_food" },
      zh ? `无法将“${foodQuery}”匹配到内置食材。` : `Could not match "${foodQuery}" to a built-in food.`,
    );
  }
  const targets = isGenericCategoryQuery(foodQuery)
    ? (() => {
        const onList = candidates.filter((c) => activeIds.has(c.id));
        return onList.length > 0 ? onList : [candidates[0]!];
      })()
    : [candidates.find((c) => activeIds.has(c.id)) ?? candidates[0]!];

  const nextHave = { ...ctx.planFile.shopping.have };
  const nextInvItems: Record<string, InventoryItem> = { ...ctx.inventory.items };
  const updatedAt = new Date(now).toISOString();
  const plannedById: Record<string, number> = {};

  for (const f of targets) {
    if (grams === 0) {
      delete nextHave[f.id];
      plannedById[f.id] = 0;
    } else {
      const plannedGrams = dryToPlannedGrams(f.id, grams);
      nextHave[f.id] = plannedGrams;
      plannedById[f.id] = plannedGrams;
      nextInvItems[f.id] = {
        foodId: f.id,
        grams: Math.round(grams),
        where: nextInvItems[f.id]?.where ?? defaultPlaceForFood(f),
        updatedAt,
      };
    }
  }

  let nextShopping: ShoppingState = { ...ctx.planFile.shopping, have: nextHave };
  if (ctx.planFile.plan.planner && ctx.charter && ctx.targets) {
    if (ctx.planFile.plan.planner.mode === "component") {
      const checked = checkComponentRecord(ctx.planFile.plan, ctx.charter.profile, ctx.targets);
      if (checked?.result.plan) {
        nextShopping = reconcileShoppingList(
          nextShopping,
          componentShoppingList(
            checked.result.plan,
            checked.draft,
            ctx.planFile.plan,
            ctx.charter.profile.people,
            nextHave,
          ),
        );
      }
    } else {
      const checked = checkPlannerRecord(ctx.planFile.plan, ctx.charter.profile, ctx.targets);
      const again = plannerSolveOf(checked);
      if (again) {
        nextShopping = reconcileShoppingList(
          nextShopping,
          plannerShoppingList(again.solved, again.draft, ctx.planFile.plan, ctx.charter.profile.people, nextHave),
        );
      }
    }
  }
  await savePlanFile({ ...ctx.planFile, shopping: nextShopping }, root, "shopping-have");
  if (grams > 0) {
    await saveInventory({ items: nextInvItems, updatedAt }, root);
  }

  const currentItems = currentList(nextShopping);
  const updatedItems = targets.map((f) => currentItems.find((i) => i.foodId === f.id) ?? null);
  const first = targets[0]!;
  const firstItem = updatedItems[0] ?? null;

  let text: string;
  if (grams === 0) {
    const names = targets.map((f) => (zh ? shownName(f) : `${f.en} (${f.id})`)).join(zh ? "、" : ", ");
    text = zh ? `已清除 ${names} 的家里已有数量。` : `Cleared on-hand quantity for ${names}.`;
  } else {
    const parts = targets.map((f, idx) => {
      const item = updatedItems[idx];
      const planned = plannedById[f.id] ?? Math.round(grams);
      const dryNote =
        planned !== Math.round(grams)
          ? zh
            ? `（折合熟重/泡发 ${planned}g）`
            : ` (~${planned}g cooked/soaked)`
          : "";
      if (zh) {
        return `${shownName(f)} ${Math.round(grams)}g${dryNote}${item ? ` → ${item.qty}（${shoppingNote(item)}）` : ""}`;
      }
      return `${Math.round(grams)}g of ${f.en} (${f.id}) on hand${dryNote}${item ? ` -> ${item.qty} (${shoppingNote(item)})` : ""}`;
    });
    text = zh
      ? `已记录家里已有：${parts.join("；")}。`
      : targets.length === 1
        ? `Recorded ${parts[0]}.`
        : `Recorded on hand: ${parts.join("; ")}.`;
  }

  return ok(
    {
      foodId: first.id,
      foodIds: targets.map((f) => f.id),
      grams,
      plannedGrams: plannedById[first.id] ?? 0,
      item: firstItem,
      items: updatedItems,
    },
    text,
  );
}

export async function addShoppingItem(
  input: { name: string; qty?: string; category?: string; keeps?: string; today?: boolean },
  root = dataDir(),
): Promise<OpResult> {
  const ctx = await loadContext(root);
  const doneOn = ctx.planFile.shopping.doneOn;
  if (doneOn && !input.today) {
    return fail(
      { error: "trip_done", doneOn },
      `This trip was marked done on ${doneOn}. Pass --today if you are stopping by a store today.`,
    );
  }
  const cat = CATEGORY_ORDER.includes(input.category as IngredientCategory)
    ? (input.category as IngredientCategory)
    : "other";
  const keeps = KEEPS_ORDER.includes(input.keeps as KeepsClass) ? (input.keeps as KeepsClass) : "w1";
  const item: ShoppingItem = {
    name: input.name.trim(),
    en: input.name.trim().toLowerCase(),
    qty: input.qty?.trim() ?? "",
    category: cat,
    keeps,
    neededBy: ctx.today,
    freezeOnArrival: false,
    ...(doneOn && input.today ? { afterDone: true as const } : {}),
  };
  const nextShopping = addReaderItem(ctx.planFile.shopping, item);
  if (nextShopping === ctx.planFile.shopping) {
    return ok({ added: false }, `"${item.name}" is already on the shopping list.`);
  }
  await savePlanFile({ ...ctx.planFile, shopping: nextShopping }, root, "shopping-add");
  return ok({ added: true, item }, `Added "${item.name}"${item.qty ? ` (${item.qty})` : ""} to shopping list.`);
}

export async function removeShoppingItem(name: string, root = dataDir()): Promise<OpResult> {
  const ctx = await loadContext(root);
  const hit = removeShoppingItemPure(ctx.planFile.shopping, name.trim());
  if (!hit) return fail({ error: "not_found" }, `No item matching "${name}" on the shopping list.`);
  await savePlanFile({ ...ctx.planFile, shopping: hit.state }, root, "shopping-remove");
  return ok({ removed: hit.removed }, `Removed "${hit.removed.en || hit.removed.name}" from the shopping list.`);
}

export async function replaceShoppingItem(
  from: string,
  to: string,
  qty = "",
  root = dataDir(),
): Promise<OpResult> {
  const ctx = await loadContext(root);
  const hit = replaceShoppingItemPure(ctx.planFile.shopping, from.trim(), {
    name: to.trim(),
    en: to.trim().toLowerCase(),
    qty: qty.trim(),
  });
  if (!hit) return fail({ error: "not_found" }, `No item matching "${from}" on the shopping list.`);
  await savePlanFile({ ...ctx.planFile, shopping: hit.state }, root, "shopping-replace");
  return ok({ replaced: hit.line }, `Replaced "${from}" with "${hit.line.name}".`);
}

export async function markShoppingDone(root = dataDir(), now: number = Date.now()): Promise<OpResult> {
  const ctx = await loadContext(root, now);
  const zh = isZh();
  const nextShopping = markShoppingDonePure(ctx.planFile.shopping, ctx.today);
  await savePlanFile({ ...ctx.planFile, shopping: nextShopping }, root, "shopping-done");

  let storage: StoragePlan | null = null;
  if (ctx.planFile.plan?.planner && ctx.charter && ctx.targets) {
    const profile = ctx.charter.profile;
    const people = profile.people ?? 1;
    const have = ctx.planFile.shopping.have;
    if (ctx.planFile.plan.planner.mode === "component") {
      const checked = checkComponentRecord(ctx.planFile.plan, profile, ctx.targets);
      if (checked?.result.plan) {
        storage = planComponentStorage({
          draft: checked.draft,
          plan: checked.result.plan,
          shopping: componentPackList(checked.result.plan, checked.draft, people).map((line) => lessHave(line, have[line.food])),
          profile,
          library: checked.lib,
          people,
          inventoryGrams: inventoryGramsMap(ctx.inventory),
        });
      }
    } else {
      const checked = checkPlannerRecord(ctx.planFile.plan, profile, ctx.targets);
      if (checked?.result.plan) {
        storage = planStorage({
          draft: checked.draft,
          plan: checked.result.plan,
          shopping: packList(checked.result.plan, checked.draft, people).map((line) => lessHave(line, have[line.food])),
          profile,
          library: checked.lib,
          people,
        });
      }
    }
  }

  const carried = carryoverFromStorage(
    ctx.inventory,
    storage,
    currentList(ctx.planFile.shopping),
    now,
  );
  if (carried.added.length > 0) {
    await saveInventory(carried.inventory, root);
  }

  const base = zh
    ? `已标记本次采买完成（${ctx.today}）。`
    : `Marked shopping trip done on ${ctx.today}.`;
  const carriedLine = carried.added.length
    ? zh
      ? `\n已自动结转到家庭库存：${carried.added.map((a) => `${foodLabel(a.foodId)} ${a.grams}g（${inventoryPlaceLabel(a.where)}）`).join("、")}。`
      : `\nCarried over to home inventory: ${carried.added.map((a) => `${foodLabel(a.foodId)} ${a.grams}g (${inventoryPlaceLabel(a.where)})`).join(", ")}.`
    : "";
  return ok({ doneOn: ctx.today, carriedOver: carried.added }, `${base}${carriedLine}`);
}

// --- Batch Prep (headless scheduler for hands-free voice cooking) ----------

interface PrepPotView {
  id: string;
  dish: string;
  name: string;
  method: string;
  equipment: Equipment[];
  portions: number;
  rows: { food: string; name: string; grams: number; weightBasis?: "dry_for_cooked" | "as_planned"; cookedGrams?: number }[];
}

interface PrepSessionSummary {
  id: string;
  day: number;
  date: string;
  part: CookPart;
  prepped: boolean;
}

interface PrepFlavorView {
  id: string;
  name: string;
  custom: boolean;
  servingG: number;
  kcal: number;
  fat: number;
  sodiumMg: number;
  ingredients: string;
  note: string;
}

interface ResolvedPrepContext {
  mode: "dish" | "component";
  plan: WeekPlan;
  profile: Profile;
  lib: PlanLibrary;
  batchIds: string[];
  pots: PrepPotView[];
  flavors?: PrepFlavorView[];
  sessionId: string;
  sessionDate: string;
  sessionPart: CookPart;
  isFirstSession: boolean;
  sessions: PrepSessionSummary[];
  devices: Equipment[];
  burners: number;
  key: string;
  storage: StorageText;
  defaultSteps?: PrepStep[];
  rawWarnings?: { foodId: string; invGrams: number; usedGrams: number; leftoverGrams: number; message: string }[];
}

type PrepContextResult =
  | { ok: true; prep: ResolvedPrepContext }
  | { ok: false; error: "no_prep" | "unknown_session"; message: string; availableSessions?: string[] };

function computeComponentPrepKey(
  solved: SolvedComponentPlan,
  draft: ComponentDraft,
  sessionId: string,
  devices: readonly Equipment[],
  burners: number,
  people: number,
): string {
  const pots = solved.batches
    .filter((b) => b.session === sessionId)
    .map((b) => ({
      id: b.id,
      food: b.food,
      portions: b.meals.length * people,
      grams: Math.round(b.totalGrams * people),
    }));
  const raw = JSON.stringify({
    v: 3,
    mode: "component",
    pots,
    devices: [...devices].sort(),
    burners,
    batches: draft.batches
      .filter((b) => b.session === sessionId)
      .map((b) => [b.id, b.rawG ?? null]),
  });
  return createHash("sha256").update(raw).digest("hex").slice(0, 16);
}

function computePrepKey(
  solved: SolvedPlan,
  draft: PlanDraft,
  sessionId: string,
  devices: readonly Equipment[],
  burners: number,
  people: number,
): string {
  const pots = solved.batches
    .filter((b) => b.session === sessionId)
    .map((b) => ({
      id: b.id,
      dish: b.dish,
      portions: b.meals.length * people,
      rows: b.lines.map((l) => `${l.food}:${Math.round(l.grams * people)}`).sort(),
    }));
  const raw = JSON.stringify({
    v: 1,
    pots,
    devices: [...devices].sort(),
    burners,
    batches: draft.batches
      .filter((b) => b.session === sessionId)
      .map((b) => [b.id, b.rawG ?? null]),
  });
  return createHash("sha256").update(raw).digest("hex").slice(0, 16);
}

function selectSession(
  rec: PlannerRecord,
  rawSessions: Parameters<typeof sortSessions>[0],
  requestedSessionId?: string,
):
  | { ok: true; session: ReturnType<typeof sortSessions>[number]; isFirst: boolean; summaries: PrepSessionSummary[] }
  | { ok: false; error: "no_prep" | "unknown_session"; message: string; availableSessions?: string[] } {
  const sorted = sortSessions(rawSessions);
  if (!sorted.length) {
    return { ok: false, error: "no_prep", message: "No batch-prep session in the active meal plan." };
  }
  const summaries: PrepSessionSummary[] = sorted.map((s, idx) => ({
    id: s.id,
    day: s.day,
    date: addDays(rec.start, s.day - 1),
    part: s.part,
    prepped: isSessionPrepped(rec, s.id, idx === 0),
  }));
  if (requestedSessionId !== undefined && requestedSessionId.trim() !== "") {
    const target = requestedSessionId.trim();
    const idx = sorted.findIndex((s) => s.id === target);
    if (idx === -1) {
      const ids = sorted.map((s) => s.id);
      return {
        ok: false,
        error: "unknown_session",
        message: `Unknown prep session "${target}". Available session(s): ${ids.join(", ")}.`,
        availableSessions: ids,
      };
    }
    return { ok: true, session: sorted[idx]!, isFirst: idx === 0, summaries };
  }
  const nextPendingIdx = summaries.findIndex((s) => !s.prepped);
  const pickIdx = nextPendingIdx !== -1 ? nextPendingIdx : sorted.length - 1;
  return { ok: true, session: sorted[pickIdx]!, isFirst: pickIdx === 0, summaries };
}

function resolvePrepContext(ctx: LoadedCookingContext, requestedSessionId?: string): PrepContextResult {
  const plan = ctx.planFile.plan;
  if (!plan?.planner || !ctx.charter || !ctx.targets) {
    return { ok: false, error: "no_prep", message: "No batch-prep session in the active meal plan." };
  }
  const profile = ctx.charter.profile;
  const devices = [...kitchenOf(profile)].sort();
  const burners = kitchenFor(profile).burners;
  const people = profile.people ?? 1;
  const have = ctx.planFile.shopping.have;

  if (plan.planner.mode === "component") {
    const checked = checkComponentRecord(plan, profile, ctx.targets);
    const baseSolved = checked?.result.plan;
    const baseDraft = checked?.draft;
    if (!checked || !baseSolved || !baseDraft) {
      return { ok: false, error: "no_prep", message: "No batch-prep session in the active meal plan." };
    }
    const sel = selectSession(plan.planner, baseDraft.sessions, requestedSessionId);
    if (!sel.ok) return sel;
    const session = sel.session;
    const sessionPrepped = isSessionPrepped(plan.planner, session.id, sel.isFirst);
    const solved = sessionPrepped ? baseSolved : madeOnlyComponentPlan(baseSolved, plan, plan.planner.start);
    const draft = sessionPrepped ? baseDraft : madeOnlyComponentDraft(baseDraft, plan, plan.planner.start);
    const packLines = componentPackList(solved, draft, people).map((line) => lessHave(line, have[line.food]));
    const invGrams = inventoryGramsMap(ctx.inventory);
    const sp = planComponentStorage({
      draft,
      plan: solved,
      shopping: packLines,
      profile,
      library: checked.lib,
      people,
      inventoryGrams: invGrams,
    });
    const rawWarnings = unusedInventoryRawWarnings(invGrams, packLines);
    const sessionBatches = draft.batches.filter((b) => b.session === session.id);
    const measuredById = new Map(
      sessionBatches.map((b) => {
        const sb = solved.batches.find((x) => x.id === b.id);
        return [b.id, prepMeasureGrams(b.food, (sb?.totalGrams ?? 0) * people)];
      }),
    );
    const routes = resolveSessionComponentRoutes(
      sessionBatches.map((b) => ({
        id: b.id,
        food: b.food,
        kind: b.kind,
        method: b.method,
        prepGrams: measuredById.get(b.id)!.prepGrams,
      })),
      checked.lib.kitchen,
      burners,
    );
    const zh = isZh();
    const pots: PrepPotView[] = sessionBatches.map((b) => {
      const food = foodById(b.food);
      const measured = measuredById.get(b.id)!;
      const route = routes.get(b.id)!;
      const name = food ? shownName(food) : b.food;
      return {
        id: b.id,
        dish: b.food,
        name,
        method: zh ? route.zh : route.en,
        equipment: route.device === "counter" ? [] : [route.device],
        portions: b.meals.length * people,
        rows: [
          {
            food: b.food,
            name,
            grams: measured.prepGrams,
            ...(measured.basis === "dry_for_cooked"
              ? { weightBasis: measured.basis, cookedGrams: measured.cookedGrams }
              : {}),
          },
        ],
      };
    });
    const scopedSp = scopeComponentStorageToSession(sp, draft, session.id, sel.isFirst, people);
    const rawDefaultSteps = defaultComponentPrepSteps(draft, solved, devices, people, session.id, burners);
    const defaultSteps = rawDefaultSteps.length
      ? renumber(rawDefaultSteps, schedule(rawDefaultSteps, { burners }).order)
      : undefined;
    const sortedSessions = sortSessions(draft.sessions);
    const flavorIds: string[] = [];
    const seenFlavorIds = new Set<string>();
    const addFlavor = (sauceId: string) => {
      if (!sauceId || seenFlavorIds.has(sauceId)) return;
      seenFlavorIds.add(sauceId);
      flavorIds.push(sauceId);
    };
    for (const b of sessionBatches) {
      for (const m of b.meals) {
        const plate = draft.days[m.day - 1]?.[m.slot];
        if (plate?.sauce) addFlavor(plate.sauce);
      }
    }
    if (!flavorIds.length) {
      draft.days.forEach((d, idx) => {
        const day = idx + 1;
        for (const slot of ["lunch", "dinner"] as const) {
          if (sessionForMeal(sortedSessions, { day, slot })?.id === session.id) {
            addFlavor(d[slot].sauce);
          }
        }
      });
    }
    const flavors: PrepFlavorView[] = flavorIds.flatMap((fid) => {
      const s = sauceById(fid);
      if (!s) return [];
      const t = sauceTotals(s);
      const servingG = Math.round(s.lines.reduce((sum, l) => sum + l.grams, 0) * 10) / 10;
      const ingredients = s.custom
        ? zh
          ? "外购/自建蘸料（按营养标签计）"
          : "Store-bought/custom dip (label nutrition)"
        : s.lines.map((l) => `${foodLabel(l.food)} ${l.grams}g`).join(zh ? "、" : ", ");
      return [
        {
          id: s.id,
          name: zh ? s.name : s.nameEn,
          custom: Boolean(s.custom),
          servingG,
          kcal: Math.round(t.kcal),
          fat: Math.round(t.addedFat * 10) / 10,
          sodiumMg: Math.round(t.sodium),
          ingredients,
          note: zh ? s.note : s.noteEn,
        },
      ];
    });
    return {
      ok: true,
      prep: {
        mode: "component",
        plan,
        profile,
        lib: checked.lib,
        batchIds: sessionBatches.map((b) => b.id),
        pots,
        ...(flavors.length ? { flavors } : {}),
        sessionId: session.id,
        sessionDate: addDays(plan.planner.start, session.day - 1),
        sessionPart: session.part,
        isFirstSession: sel.isFirst,
        sessions: sel.summaries,
        devices,
        burners,
        key: computeComponentPrepKey(solved, draft, session.id, devices, burners, people),
        storage: formatComponentStorageText(scopedSp, draft, checked.lib),
        ...(defaultSteps ? { defaultSteps } : {}),
        ...(rawWarnings.length ? { rawWarnings } : {}),
      },
    };
  }

  const checked = checkPlannerRecord(plan, profile, ctx.targets);
  const solved = checked?.result.plan;
  const draft = checked?.draft;
  if (!checked || !solved || !draft) {
    return { ok: false, error: "no_prep", message: "No batch-prep session in the active meal plan." };
  }
  const sel = selectSession(plan.planner, draft.sessions, requestedSessionId);
  if (!sel.ok) return sel;
  const session = sel.session;
  const sp =
    checked.result.storage && Object.keys(have).length === 0
      ? checked.result.storage
      : planStorage({
          draft,
          plan: solved,
          shopping: packList(solved, draft, people).map((line) => lessHave(line, have[line.food])),
          profile,
          library: checked.lib,
          people,
        });
  const formatted = storageText(sp, checked.lib);
  const hasRiceBatches = (sp.riceBatches?.length ?? 0) > 0 || (formatted.rices?.length ?? 0) > 0;
  const sessionRice = formatted.rices?.find((r) => r.sessionId === session.id) ?? null;
  const storage: StorageText = hasRiceBatches
    ? { ...formatted, rice: sessionRice ? { name: sessionRice.name, detail: sessionRice.detail } : null }
    : formatted;
  const sessionBatches = draft.batches.filter((b) => b.session === session.id);
  const zh = isZh();
  const pots: PrepPotView[] = sessionBatches.map((b) => {
    const dish = checked.lib.dish(b.dish);
    const solvedBatch = solved.batches.find((sb) => sb.id === b.id);
    return {
      id: b.id,
      dish: b.dish,
      name: dishLabel(dish, b.dish),
      method: dish ? (zh ? dish.summary : dish.summaryEn) : "",
      equipment: dish?.equipment ?? [],
      portions: b.meals.length * people,
      rows: (solvedBatch?.lines ?? []).map((l) => ({
        food: l.food,
        name: foodLabel(l.food),
        grams: Math.round(l.grams * people),
      })),
    };
  });
  return {
    ok: true,
    prep: {
      mode: "dish",
      plan,
      profile,
      lib: checked.lib,
      batchIds: sessionBatches.map((b) => b.id),
      pots,
      sessionId: session.id,
      sessionDate: addDays(plan.planner.start, session.day - 1),
      sessionPart: session.part,
      isFirstSession: sel.isFirst,
      sessions: sel.summaries,
      devices,
      burners,
      key: computePrepKey(solved, draft, session.id, devices, burners, people),
      storage,
    },
  };
}

function stepByNumOrId(view: TimelineView, raw: string | number): string | null {
  const s = String(raw).trim();
  const n = Number(s);
  if (Number.isInteger(n) && n >= 1) {
    const numbered = view.steps.find((st) => st.n === n);
    if (!numbered) return null;
    const waits = view.steps.filter((w) => w.under === numbered.id);
    if (numbered.status === "done") {
      const openWait = waits.find((w) => w.status !== "done");
      if (openWait) return openWait.id;
    }
    return numbered.id;
  }
  return view.steps.find((st) => st.id === s)?.id ?? null;
}

function nextWaitDue(view: TimelineView, nowMin: number): { stepId: string; text: string; inMin: number } | null {
  const waiting = view.steps
    .filter((s) => s.status === "waiting" && s.end > nowMin)
    .sort((a, b) => a.end - b.end);
  const first = waiting[0];
  if (!first) return null;
  return { stepId: first.id, text: first.text, inMin: Math.max(0, first.end - nowMin) };
}

function formatTimelineLines(view: TimelineView): string[] {
  const zh = isZh();
  const statusLabel = (st: TimelineView["steps"][number]["status"]) => {
    if (!zh) return st;
    if (st === "done") return "已完成";
    if (st === "waiting") return "等待中";
    if (st === "doing") return "进行中";
    return "待开始";
  };
  const lines: string[] = [];
  for (const s of view.steps) {
    const tag = s.n !== null ? `${s.n}.` : zh ? "   随后：" : "   after:";
    const dur = zh
      ? `${s.activeMin ? `动手 ${s.activeMin} 分钟` : ""}${s.activeMin && s.waitMin ? " + " : ""}${s.waitMin ? `等待 ${s.waitMin} 分钟` : ""}`
      : `${s.activeMin ? `${s.activeMin}m active` : ""}${s.activeMin && s.waitMin ? " + " : ""}${s.waitMin ? `${s.waitMin}m wait` : ""}`;
    const timing = view.started
      ? `t+${s.start}..${s.end}m`
      : zh
        ? `第 ${s.start}..${s.end} 分钟`
        : `min ${s.start}..${s.end}`;
    lines.push(`${tag} [${statusLabel(s.status)}] ${s.text} (${s.deviceLabel}, ${dur || (zh ? "0 分钟" : "0m")}, ${timing})`);
  }
  return lines;
}

export async function showPrep(root = dataDir(), now: number = Date.now(), sessionId?: string): Promise<OpResult> {
  const ctx = await loadContext(root, now);
  const zh = isZh();
  const resolved = resolvePrepContext(ctx, sessionId);
  if (!resolved.ok) {
    if (resolved.error === "unknown_session") {
      return fail({ error: resolved.error, sessionId, sessions: resolved.availableSessions }, resolved.message);
    }
    return ok({ prep: null }, resolved.message);
  }
  const prep = resolved.prep;

  const pots = prep.pots;

  const steps = ctx.planFile.prepSteps[prep.key] ?? prep.defaultSteps ?? null;
  const run = runFor(getSessionPrepRun(prep.plan.planner, prep.sessionId, prep.isFirstSession), prep.key);
  const view = steps
    ? timelineView({
        steps: withPackStep(steps),
        kitchen: { burners: prep.burners },
        boxes: prep.profile.boxes !== false,
        run,
        now,
      })
    : null;

  const sessionIdx = prep.sessions.findIndex((s) => s.id === prep.sessionId) + 1;
  const sessionHeader = zh
    ? prep.sessions.length > 1
      ? `备餐场次 ${prep.sessionId}（${sessionIdx}/${prep.sessions.length}）：${prep.sessionDate}（${weekdayName(prep.sessionDate)}，${partLabel(prep.sessionPart)}）| key=${prep.key}`
      : `备餐场次 ${prep.sessionId}：${prep.sessionDate}（${weekdayName(prep.sessionDate)}，${partLabel(prep.sessionPart)}）| key=${prep.key}`
    : prep.sessions.length > 1
      ? `Prep session ${prep.sessionId} (${sessionIdx}/${prep.sessions.length}): ${prep.sessionDate} (${weekdayName(prep.sessionDate)}, ${prep.sessionPart}) | key=${prep.key}`
      : `Prep session ${prep.sessionId}: ${prep.sessionDate} (${weekdayName(prep.sessionDate)}, ${prep.sessionPart}) | key=${prep.key}`;
  const lines: string[] = zh
    ? [
        sessionHeader,
        ...(prep.sessions.length > 1
          ? [
              `场次：${prep.sessions
                .map((s) => `${s.id}（${s.date} ${partLabel(s.part)}，${s.prepped ? "已完成" : "待办"}）`)
                .join("，")}`,
            ]
          : []),
        `厨具：${prep.devices.map(equipLabel).join("、")}（${prep.burners} 个灶眼）| 分装餐盒：${prep.profile.boxes !== false ? "是" : "否"}`,
        "本轮备餐：",
        ...pots.map(
          (p) =>
            `  - [${p.id}] ${p.name}（${p.portions} 份）：${p.method}\n    食材：${p.rows
              .map((r) =>
                r.weightBasis === "dry_for_cooked" && r.cookedGrams
                  ? `${r.name} ${r.grams}g 干米 → 约 ${r.cookedGrams}g 熟`
                  : `${r.name} ${r.grams}g`,
              )
              .join("、")}`,
        ),
        ...(prep.storage.rice ? [`米饭：${prep.storage.rice.detail}`] : []),
        ...(prep.flavors?.length
          ? [
              "本轮搭配蘸料/风味：",
              ...prep.flavors.map(
                (fl) =>
                  `  - ${fl.name}${fl.custom ? " [自建/外购]" : ""}（${fl.servingG}g，约 ${fl.kcal} kcal / ${fl.sodiumMg}mg 钠）：${fl.ingredients}`,
              ),
            ]
          : []),
        "容器：",
        ...prep.storage.containers.map((c) => `  - ${c.name}：${c.count}`),
        "收纳方式：",
        ...prep.storage.places.flatMap((pl) => [
          `  [${pl.label}]`,
          ...pl.rows.map((r) => `    - ${r.name}：${r.detail}${r.until ? `（${r.until}）` : ""}`),
        ]),
        ...(prep.rawWarnings?.length
          ? [
              "库存保鲜提醒：",
              ...prep.rawWarnings.map((w) => `  - ${w.message}`),
            ]
          : []),
        ...(view
          ? ["并行时间线：", ...formatTimelineLines(view)]
          : ["并行时间线：尚未上传备餐步骤。开始前请先生成 PrepStep[] 并调用 `health-partner cooking prep set-steps`。"]),
      ]
    : [
        sessionHeader,
        ...(prep.sessions.length > 1
          ? [
              `Sessions: ${prep.sessions
                .map((s) => `${s.id} (${s.date} ${s.part}, ${s.prepped ? "done" : "pending"})`)
                .join(", ")}`,
            ]
          : []),
        `Kitchen: ${prep.devices.join(", ")} (${prep.burners} burners) | Boxes: ${prep.profile.boxes !== false}`,
        "Pots:",
        ...pots.map(
          (p) =>
            `  - [${p.id}] ${p.name} (${p.portions} portions): ${p.method}\n    Ingredients: ${p.rows
              .map((r) =>
                r.weightBasis === "dry_for_cooked" && r.cookedGrams
                  ? `${r.name} ${r.grams}g dry (~${r.cookedGrams}g cooked)`
                  : `${r.name} ${r.grams}g`,
              )
              .join(", ")}`,
        ),
        ...(prep.storage.rice ? [`Rice: ${prep.storage.rice.detail}`] : []),
        ...(prep.flavors?.length
          ? [
              "Paired dips / flavors:",
              ...prep.flavors.map(
                (fl) =>
                  `  - ${fl.name}${fl.custom ? " [custom]" : ""} (${fl.servingG}g, ~${fl.kcal} kcal / ${fl.sodiumMg}mg Na): ${fl.ingredients}`,
              ),
            ]
          : []),
        "Containers:",
        ...prep.storage.containers.map((c) => `  - ${c.name}: ${c.count}`),
        "Storage:",
        ...prep.storage.places.flatMap((pl) => [
          `  [${pl.label}]`,
          ...pl.rows.map((r) => `    - ${r.name}: ${r.detail} (${r.until})`),
        ]),
        ...(prep.rawWarnings?.length
          ? [
              "Perishable inventory reminders:",
              ...prep.rawWarnings.map((w) => `  - ${w.message}`),
            ]
          : []),
        ...(view
          ? ["Timeline:", ...formatTimelineLines(view)]
          : ["Timeline: No prep steps uploaded yet. Generate PrepStep[] and call `health-partner cooking prep set-steps` before starting."]),
      ];

  return ok(
    {
      key: prep.key,
      sessionId: prep.sessionId,
      sessions: prep.sessions,
      date: prep.sessionDate,
      part: prep.sessionPart,
      pots,
      ...(prep.flavors?.length ? { flavors: prep.flavors } : {}),
      storage: prep.storage,
      ...(prep.rawWarnings?.length ? { rawWarnings: prep.rawWarnings } : {}),
      devices: prep.devices,
      burners: prep.burners,
      steps: steps ?? null,
      view,
    },
    lines.join("\n"),
  );
}

export async function setPrepSteps(
  raw: unknown,
  root = dataDir(),
  now: number = Date.now(),
  sessionId?: string,
): Promise<OpResult> {
  const ctx = await loadContext(root, now);
  const resolved = resolvePrepContext(ctx, sessionId);
  if (!resolved.ok) {
    return fail(
      { error: resolved.error, ...(resolved.availableSessions ? { sessions: resolved.availableSessions } : {}) },
      resolved.message,
    );
  }
  const prep = resolved.prep;

  const potIds = new Set(prep.batchIds);
  if (prep.storage.rice) potIds.add(RICE_POT);
  const payload = Array.isArray(raw) ? { steps: raw } : raw;
  const parsed = readPrepSteps(payload, {
    pots: potIds,
    devices: new Set(prep.devices),
  });
  if (!parsed.ok) {
    return fail({ error: parsed.error }, `Prep steps rejected: ${parsed.error}`);
  }

  const kitchen = { burners: prep.burners };
  const initial = schedule(parsed.value, kitchen);
  const ordered = renumber(parsed.value, initial.order);
  const nextSteps = { ...ctx.planFile.prepSteps, [prep.key]: ordered };
  await savePlanFile({ ...ctx.planFile, prepSteps: nextSteps }, root, "prep-steps");

  const withPack = withPackStep(ordered);
  const view = timelineView({
    steps: withPack,
    kitchen,
    boxes: prep.profile.boxes !== false,
    run: null,
    now,
  });
  const mins = timelineMinutes(ordered, kitchen);
  return ok(
    { key: prep.key, sessionId: prep.sessionId, ...mins, view },
    `Saved ${ordered.length} prep steps for session ${prep.sessionId} (~${mins.activeMin}m active, ~${mins.totalMin}m total):\n${formatTimelineLines(view).join("\n")}`,
  );
}

export async function startPrep(root = dataDir(), now: number = Date.now(), sessionId?: string): Promise<OpResult> {
  const ctx = await loadContext(root, now);
  const resolved = resolvePrepContext(ctx, sessionId);
  if (!resolved.ok) {
    return fail(
      { error: resolved.error, ...(resolved.availableSessions ? { sessions: resolved.availableSessions } : {}) },
      resolved.message,
    );
  }
  const prep = resolved.prep;
  const steps = ctx.planFile.prepSteps[prep.key] ?? prep.defaultSteps;
  if (!steps) return fail({ error: "no_steps" }, `Upload prep steps for session ${prep.sessionId} with \`cooking prep set-steps\` before starting.`);

  const existing = runFor(getSessionPrepRun(prep.plan.planner, prep.sessionId, prep.isFirstSession), prep.key);
  const run: PrepRun = existing ?? startRun(prep.key, now);
  if (!existing && prep.plan.planner) {
    const nextPlan: WeekPlan = {
      ...prep.plan,
      planner: {
        ...prep.plan.planner,
        prepRun: run,
        prepRuns: { ...(prep.plan.planner.prepRuns ?? {}), [prep.sessionId]: run },
      },
    };
    await savePlanFile({ ...ctx.planFile, plan: nextPlan }, root);
  }
  const view = timelineView({
    steps: withPackStep(steps),
    kitchen: { burners: prep.burners },
    boxes: prep.profile.boxes !== false,
    run,
    now,
  });
  const nowLine = sayNow(view);
  const nextLine = sayNext(view);
  const leftLine = sayLeft(view);
  const due = nextWaitDue(view, runMinute(run, now));
  return ok(
    {
      key: prep.key,
      sessionId: prep.sessionId,
      startedAt: run.startedAt,
      now: nowLine,
      next: nextLine,
      left: leftLine,
      nextWaitDue: due,
      view,
    },
    `${nowLine}\n${nextLine}\n${leftLine}`,
  );
}

export async function prepEvent(
  stepRef: string | number,
  eventKind: StepEventKind,
  minutes?: number,
  root = dataDir(),
  now: number = Date.now(),
  sessionId?: string,
): Promise<OpResult> {
  const ctx = await loadContext(root, now);
  const resolved = resolvePrepContext(ctx, sessionId);
  if (!resolved.ok) {
    return fail(
      { error: resolved.error, ...(resolved.availableSessions ? { sessions: resolved.availableSessions } : {}) },
      resolved.message,
    );
  }
  const prep = resolved.prep;
  const steps = ctx.planFile.prepSteps[prep.key] ?? prep.defaultSteps;
  if (!steps) return fail({ error: "no_steps" }, `No prep steps stored for session ${prep.sessionId}.`);
  const run = runFor(getSessionPrepRun(prep.plan.planner, prep.sessionId, prep.isFirstSession), prep.key);
  if (!run) return fail({ error: "not_started" }, `Prep session ${prep.sessionId} has not started yet. Call \`cooking prep start\` first.`);

  const allSteps = withPackStep(steps);
  const kitchen = { burners: prep.burners };
  const beforeView = timelineView({
    steps: allSteps,
    kitchen,
    boxes: prep.profile.boxes !== false,
    run,
    now,
  });
  const stepId = stepByNumOrId(beforeView, stepRef);
  if (!stepId) {
    return fail({ error: "unknown_step" }, `No step matching "${stepRef}".`);
  }

  const nowMin = runMinute(run, now);
  const res = reschedule(
    allSteps,
    kitchen,
    run,
    {
      step: stepId,
      event: eventKind,
      ...(eventKind === "more" ? { minutes: minutes ?? MORE_DEFAULT_MIN } : {}),
    },
    nowMin,
  );
  if (!res.applied) {
    return fail({ error: "not_applied", stepId }, `Step "${stepRef}" could not be updated (already done or unknown).`);
  }
  if (prep.plan.planner) {
    const nextPlan: WeekPlan = {
      ...prep.plan,
      planner: {
        ...prep.plan.planner,
        prepRun: res.run,
        prepRuns: { ...(prep.plan.planner.prepRuns ?? {}), [prep.sessionId]: res.run },
      },
    };
    await savePlanFile({ ...ctx.planFile, plan: nextPlan }, root);
  }

  const afterView = timelineView({
    steps: allSteps,
    kitchen,
    boxes: prep.profile.boxes !== false,
    run: res.run,
    now,
  });
  const nowLine = sayNow(afterView);
  const nextLine = sayNext(afterView);
  const leftLine = sayLeft(afterView);
  const due = nextWaitDue(afterView, nowMin);
  const finished = afterView.steps.every((s) => s.status === "done");
  return ok(
    { applied: true, sessionId: prep.sessionId, stepId, finished, now: nowLine, next: nextLine, left: leftLine, nextWaitDue: due, view: afterView },
    `${nowLine}\n${nextLine}\n${leftLine}`,
  );
}

export async function prepStatus(root = dataDir(), now: number = Date.now(), sessionId?: string): Promise<OpResult> {
  const ctx = await loadContext(root, now);
  const resolved = resolvePrepContext(ctx, sessionId);
  if (!resolved.ok) {
    return fail(
      { error: resolved.error, ...(resolved.availableSessions ? { sessions: resolved.availableSessions } : {}) },
      resolved.message,
    );
  }
  const prep = resolved.prep;
  const steps = ctx.planFile.prepSteps[prep.key] ?? prep.defaultSteps;
  if (!steps) return fail({ error: "no_steps" }, `No prep steps stored for session ${prep.sessionId}.`);
  const run = runFor(getSessionPrepRun(prep.plan.planner, prep.sessionId, prep.isFirstSession), prep.key);
  const view = timelineView({
    steps: withPackStep(steps),
    kitchen: { burners: prep.burners },
    boxes: prep.profile.boxes !== false,
    run,
    now,
  });
  const nowLine = sayNow(view);
  const nextLine = sayNext(view);
  const leftLine = sayLeft(view);
  const nowMin = run ? runMinute(run, now) : 0;
  const due = run ? nextWaitDue(view, nowMin) : null;
  const finished = view.steps.every((s) => s.status === "done");
  const lines = [
    nowLine,
    nextLine,
    leftLine,
    ...(due ? [`Next timer due: ${due.text} in ${due.inMin} min`] : []),
    ...formatTimelineLines(view),
  ];
  return ok(
    {
      sessionId: prep.sessionId,
      sessions: prep.sessions,
      started: view.started,
      finished,
      now: nowLine,
      next: nextLine,
      left: leftLine,
      nextWaitDue: due,
      view,
    },
    lines.join("\n"),
  );
}

export async function finishPrep(root = dataDir(), now: number = Date.now(), sessionId?: string): Promise<OpResult> {
  const ctx = await loadContext(root, now);
  const zh = isZh();
  const plan = ctx.planFile.plan;
  if (!plan?.planner) return fail({ error: "no_prep" }, zh ? "当前没有可标记完成的备餐计划。" : "No planner meal plan to mark prepped.");
  const resolved = resolvePrepContext(ctx, sessionId);
  if (!resolved.ok) {
    if (resolved.error === "unknown_session") {
      return fail({ error: resolved.error, sessionId, sessions: resolved.availableSessions }, resolved.message);
    }
    if (sessionId) {
      return fail({ error: resolved.error }, resolved.message);
    }
    const nextPlan: WeekPlan = {
      ...plan,
      planner: { ...plan.planner, preppedAt: now },
      revision: plan.revision + 1,
    };
    await savePlanFile({ ...ctx.planFile, plan: nextPlan }, root, "prep-done");
    return ok({ preppedAt: now }, zh ? "已标记备餐完成。" : "Batch prep marked complete.");
  }

  const prep = resolved.prep;
  const nextPreppedBySession: Record<string, number> = {
    ...(plan.planner.preppedBySession ?? {}),
    [prep.sessionId]: now,
  };
  const updatedSessions = prep.sessions.map((s, idx) => ({
    ...s,
    prepped: Boolean(nextPreppedBySession[s.id] ?? (idx === 0 ? plan.planner!.preppedAt : undefined)),
  }));
  const allDone = updatedSessions.every((s) => s.prepped);
  const nextPending = updatedSessions.find((s) => !s.prepped) ?? null;
  const nextPlan: WeekPlan = {
    ...plan,
    planner: {
      ...plan.planner,
      preppedBySession: nextPreppedBySession,
      ...(allDone ? { preppedAt: now } : {}),
    },
    revision: plan.revision + 1,
  };
  await savePlanFile({ ...ctx.planFile, plan: nextPlan }, root, "prep-done");

  const msg = zh
    ? updatedSessions.length > 1
      ? nextPending
        ? `已标记备餐场次 ${prep.sessionId} 完成。下一待办场次：${nextPending.id}（${nextPending.date}，${partLabel(nextPending.part)}）。`
        : `已标记备餐场次 ${prep.sessionId} 完成。全部 ${updatedSessions.length} 场备餐均已完成。`
      : `已标记备餐场次 ${prep.sessionId} 完成。`
    : updatedSessions.length > 1
      ? nextPending
        ? `Batch prep session ${prep.sessionId} marked complete. Next pending session: ${nextPending.id} (${nextPending.date}, ${nextPending.part}).`
        : `Batch prep session ${prep.sessionId} marked complete. All ${updatedSessions.length} prep sessions are complete.`
      : `Batch prep session ${prep.sessionId} marked complete.`;
  return ok(
    {
      sessionId: prep.sessionId,
      preppedAt: allDone ? now : (plan.planner.preppedAt ?? null),
      preppedBySession: nextPreppedBySession,
      allDone,
      nextPending,
      sessions: updatedSessions,
    },
    msg,
  );
}

export { FOOD_TAGS, PACK_STEP_ID };

import { join } from "node:path";
import { localDate } from "../shared/day";
import { isObject, readJsonFile, writeJsonAtomic } from "../shared/json";
import { loadHealthProfile, saveHealthProfile, type HealthProfile } from "../shared/profile";
import { cookingDir, dataDir, popLastSnapshot, saveSnapshot } from "../shared/store";
import { DEFAULT_KITCHEN } from "./dishes/types";
import { loadUserDishes } from "./dishes/user-dishes";
import { loadUserSauces } from "./component/user-sauces";
import { loadFoodOverrides } from "./nutrition/food-overrides";
import {
  COOK_PARTS,
  isCookingOil,
  type CookPart,
  type CookingOil,
  type Effort,
  type Goal,
  type Profile,
  type Region,
  type Targets,
  type TrainTime,
  type Work,
} from "./nutrition/targets";
import { targetsOf } from "./plan/solve-week";
import {
  EMPTY_SHOPPING,
  MEAL_KEYS,
  type Deviation,
  type MealsCharter,
  type MealsState,
  type ShoppingState,
  type WeekPlan,
} from "./plan/types";
import { parseComponentDraft, type ComponentDraft } from "./component/types";
import { parseInventory, type CookingInventory } from "./inventory";
import { setLocale, type Locale } from "./messages";
import { parseDraft, type PlanDraft } from "./planner/draft";
import { hostRegion } from "./region";
import { isStepList, type PrepStep } from "./timeline/steps";

export interface CookingPrefs {
  people: number;
  kitchen: string[];
  burners: number;
  boxes: boolean;
  cookSlots: { weekday: number; part: CookPart }[];
  dislikes: string[];
  unavailable: string[];
  cookingOil?: CookingOil;
  effort: Effort;
  shops: string[];
  region: Region;
  preferredStaples?: string[];
  notes?: string;
  consentedAt?: string;
  updatedAt: string;
}

export type DraftFile =
  | {
      mode?: "dish";
      draftId: string;
      version: number;
      startDate: string;
      draft: PlanDraft;
      picks?: PlanDraft;
      previous?: PlanDraft;
      updatedAt: number;
      phase: "proposed" | "applied";
    }
  | {
      mode: "component";
      draftId: string;
      version: number;
      startDate: string;
      draft: ComponentDraft;
      picks?: ComponentDraft;
      previous?: ComponentDraft;
      updatedAt: number;
      phase: "proposed" | "applied";
    };

export interface DishRating {
  vote: "up" | "down";
  note?: string;
  updatedAt: string;
}

export interface DishEatenEntry {
  date: string;
  dishId: string;
  meal: string;
}

export interface CookingHistory {
  ratings: Record<string, DishRating>;
  recent: DishEatenEntry[];
}

export interface CookingPlanFile {
  version: 1;
  plan: WeekPlan | null;
  shopping: ShoppingState;
  deviations: Deviation[];
  prepSteps: Record<string, PrepStep[]>;
  updatedAt: string;
}

export function prefsPath(root = dataDir()): string {
  return join(cookingDir(root), "prefs.json");
}

export function planPath(root = dataDir()): string {
  return join(cookingDir(root), "plan.json");
}

export function draftPath(root = dataDir()): string {
  return join(cookingDir(root), "draft.json");
}

export function historyPath(root = dataDir()): string {
  return join(cookingDir(root), "history.json");
}

export function inventoryPath(root = dataDir()): string {
  return join(cookingDir(root), "inventory.json");
}

export function defaultPrefs(): CookingPrefs {
  return {
    people: 1,
    kitchen: [...DEFAULT_KITCHEN],
    burners: 2,
    boxes: true,
    cookSlots: [],
    dislikes: [],
    unavailable: [],
    effort: "simple",
    shops: [],
    region: hostRegion(),
    updatedAt: new Date().toISOString(),
  };
}

export function parseCookingPrefs(raw: unknown): CookingPrefs {
  const base = defaultPrefs();
  if (!isObject(raw)) return base;
  const slots = Array.isArray(raw.cookSlots)
    ? raw.cookSlots.flatMap((item) => {
        if (!isObject(item)) return [];
        const w = Number(item.weekday);
        const p = item.part;
        if (Number.isInteger(w) && w >= 1 && w <= 7 && COOK_PARTS.includes(p as CookPart)) {
          return [{ weekday: w, part: p as CookPart }];
        }
        return [];
      })
    : base.cookSlots;

  const strList = (v: unknown, fallback: string[]) =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim().length > 0) : fallback;

  const preferredStaples = strList(raw.preferredStaples, []);

  return {
    people: typeof raw.people === "number" && raw.people >= 1 ? Math.round(raw.people) : base.people,
    kitchen: strList(raw.kitchen, base.kitchen),
    burners: typeof raw.burners === "number" && raw.burners >= 1 ? Math.round(raw.burners) : base.burners,
    boxes: typeof raw.boxes === "boolean" ? raw.boxes : base.boxes,
    cookSlots: slots,
    dislikes: strList(raw.dislikes, []),
    unavailable: strList(raw.unavailable, []),
    ...(isCookingOil(raw.cookingOil) ? { cookingOil: raw.cookingOil } : {}),
    effort: raw.effort === "homestyle" ? "homestyle" : "simple",
    shops: strList(raw.shops, []),
    region: raw.region === "CN" ? "CN" : raw.region === "other" ? "other" : base.region,
    ...(preferredStaples.length ? { preferredStaples } : {}),
    ...(typeof raw.notes === "string" ? { notes: raw.notes } : {}),
    ...(typeof raw.consentedAt === "string" ? { consentedAt: raw.consentedAt } : {}),
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : base.updatedAt,
  };
}

export async function loadCookingPrefs(root = dataDir()): Promise<CookingPrefs> {
  const raw = await readJsonFile(prefsPath(root));
  return parseCookingPrefs(raw);
}

export async function saveCookingPrefs(prefs: CookingPrefs, root = dataDir()): Promise<void> {
  await writeJsonAtomic(prefsPath(root), { ...prefs, updatedAt: new Date().toISOString() });
}

function mapGoal(goal: HealthProfile["goal"]): Goal {
  return goal === "maintain" ? "steady" : goal;
}

function mapWork(work: HealthProfile["work"]): Work {
  if (work === "sedentary") return "sit";
  if (work === "standing") return "stand";
  return "labor";
}

function mapTrainTime(time: HealthProfile["trainingTime"]): TrainTime {
  return time === "none" ? "morning" : time;
}

export function toLegacyProfile(health: HealthProfile, prefs: CookingPrefs): Profile {
  return {
    consent: "health",
    sex: health.sex,
    age: health.age,
    heightCm: health.heightCm,
    weightKg: health.weightKg,
    ...(health.bodyFatPct !== undefined ? { bodyFatPct: health.bodyFatPct } : {}),
    ...(health.waistCm !== undefined ? { waistCm: health.waistCm } : {}),
    goal: mapGoal(health.goal),
    trainingDays: health.trainingDays,
    trainTime: mapTrainTime(health.trainingTime),
    work: mapWork(health.work),
    effort: prefs.effort,
    people: prefs.people,
    dislikes: prefs.dislikes,
    unavailable: prefs.unavailable,
    ...(prefs.cookingOil ? { cookingOil: prefs.cookingOil } : {}),
    shops: prefs.shops,
    kitchen: prefs.kitchen,
    boxes: prefs.boxes,
    burners: prefs.burners,
    cookSlots: prefs.cookSlots,
  };
}

export function toCharter(health: HealthProfile, prefs: CookingPrefs): MealsCharter {
  return {
    profile: toLegacyProfile(health, prefs),
    text: prefs.notes ?? "",
    updatedAt: Date.parse(prefs.updatedAt) || Date.now(),
  };
}

function validatePlan(raw: unknown): WeekPlan | null {
  if (!isObject(raw)) return null;
  if (typeof raw.id !== "string" || typeof raw.startDate !== "string") return null;
  if (typeof raw.revision !== "number" || !Array.isArray(raw.days)) return null;
  const dayOk = (d: unknown) =>
    isObject(d) && typeof d.date === "string" && MEAL_KEYS.every((k) => isObject(d[k]) && typeof d[k].mode === "string");
  if (!raw.days.every(dayOk)) return null;
  return raw as unknown as WeekPlan;
}

function validateShopping(raw: unknown): ShoppingState {
  if (!isObject(raw)) return { ...EMPTY_SHOPPING };
  return {
    items: Array.isArray(raw.items) ? (raw.items as ShoppingState["items"]) : [],
    reader: Array.isArray(raw.reader) ? (raw.reader as ShoppingState["reader"]) : [],
    dropped: isObject(raw.dropped) ? (raw.dropped as Record<string, true>) : {},
    replaced: isObject(raw.replaced) ? (raw.replaced as ShoppingState["replaced"]) : {},
    checked: isObject(raw.checked) ? (raw.checked as Record<string, true>) : {},
    doneOn: typeof raw.doneOn === "string" ? raw.doneOn : null,
    have: isObject(raw.have) ? (raw.have as Record<string, number>) : {},
  };
}

export async function loadPlanFile(root = dataDir()): Promise<CookingPlanFile> {
  const raw = await readJsonFile(planPath(root));
  if (!isObject(raw)) {
    return {
      version: 1,
      plan: null,
      shopping: { ...EMPTY_SHOPPING },
      deviations: [],
      prepSteps: {},
      updatedAt: new Date().toISOString(),
    };
  }
  const prepSteps: Record<string, PrepStep[]> = {};
  if (isObject(raw.prepSteps)) {
    for (const [k, v] of Object.entries(raw.prepSteps)) {
      if (isStepList(v)) prepSteps[k] = v;
    }
  }
  return {
    version: 1,
    plan: validatePlan(raw.plan),
    shopping: validateShopping(raw.shopping),
    deviations: Array.isArray(raw.deviations) ? (raw.deviations as Deviation[]) : [],
    prepSteps,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date().toISOString(),
  };
}

export async function savePlanFile(
  file: CookingPlanFile,
  root = dataDir(),
  snapshotTag?: string,
): Promise<void> {
  if (snapshotTag) {
    const existing = await readJsonFile(planPath(root));
    if (existing !== null) await saveSnapshot(snapshotTag, existing, root);
  }
  const next: CookingPlanFile = {
    version: 1,
    plan: file.plan,
    shopping: file.shopping,
    deviations: file.deviations,
    prepSteps: file.prepSteps,
    updatedAt: new Date().toISOString(),
  };
  await writeJsonAtomic(planPath(root), next);
}

export async function undoLastPlanSnapshot(root = dataDir()): Promise<{ file: string; restored: CookingPlanFile } | null> {
  const popped = await popLastSnapshot(root);
  if (!popped) return null;
  await writeJsonAtomic(planPath(root), popped.payload);
  const restored = await loadPlanFile(root);
  return { file: popped.file, restored };
}

export function parseDraftFile(raw: unknown): DraftFile | null {
  if (!isObject(raw)) return null;
  if (typeof raw.draftId !== "string" || typeof raw.startDate !== "string") return null;
  if (typeof raw.version !== "number" || typeof raw.updatedAt !== "number") return null;
  if (raw.phase !== "proposed" && raw.phase !== "applied") return null;
  if (!isObject(raw.draft) || !Array.isArray(raw.draft.days)) return null;
  if (raw.mode === "component") {
    return {
      mode: "component",
      draftId: raw.draftId,
      version: raw.version,
      startDate: raw.startDate,
      draft: parseComponentDraft(raw.draft),
      ...(isObject(raw.picks) && Array.isArray(raw.picks.days) ? { picks: parseComponentDraft(raw.picks) } : {}),
      ...(isObject(raw.previous) && Array.isArray(raw.previous.days)
        ? { previous: parseComponentDraft(raw.previous) }
        : {}),
      updatedAt: raw.updatedAt,
      phase: raw.phase,
    };
  }
  return {
    draftId: raw.draftId,
    version: raw.version,
    startDate: raw.startDate,
    draft: parseDraft(raw.draft),
    ...(isObject(raw.picks) && Array.isArray(raw.picks.days) ? { picks: parseDraft(raw.picks) } : {}),
    ...(isObject(raw.previous) && Array.isArray(raw.previous.days) ? { previous: parseDraft(raw.previous) } : {}),
    updatedAt: raw.updatedAt,
    phase: raw.phase,
  };
}

export async function loadDraftFile(root = dataDir()): Promise<DraftFile | null> {
  const raw = await readJsonFile(draftPath(root));
  return parseDraftFile(raw);
}

export async function saveDraftFile(file: DraftFile, root = dataDir()): Promise<void> {
  await writeJsonAtomic(draftPath(root), file);
}

export async function loadHistory(root = dataDir()): Promise<CookingHistory> {
  const raw = await readJsonFile(historyPath(root));
  if (!isObject(raw)) return { ratings: {}, recent: [] };
  const ratings: Record<string, DishRating> = {};
  if (isObject(raw.ratings)) {
    for (const [id, v] of Object.entries(raw.ratings)) {
      if (isObject(v) && (v.vote === "up" || v.vote === "down") && typeof v.updatedAt === "string") {
        ratings[id] = {
          vote: v.vote,
          updatedAt: v.updatedAt,
          ...(typeof v.note === "string" ? { note: v.note } : {}),
        };
      }
    }
  }
  const recent: DishEatenEntry[] = [];
  if (Array.isArray(raw.recent)) {
    for (const item of raw.recent) {
      if (isObject(item) && typeof item.date === "string" && typeof item.dishId === "string" && typeof item.meal === "string") {
        recent.push({ date: item.date, dishId: item.dishId, meal: item.meal });
      }
    }
  }
  return { ratings, recent };
}

export async function saveHistory(history: CookingHistory, root = dataDir()): Promise<void> {
  await writeJsonAtomic(historyPath(root), {
    ratings: history.ratings,
    recent: history.recent.slice(-200),
  });
}

export async function loadInventory(root = dataDir()): Promise<CookingInventory> {
  const raw = await readJsonFile(inventoryPath(root));
  return parseInventory(raw);
}

export async function saveInventory(inv: CookingInventory, root = dataDir()): Promise<void> {
  await writeJsonAtomic(inventoryPath(root), {
    items: inv.items,
    updatedAt: new Date().toISOString(),
  });
}

export interface LoadedCookingContext {
  root: string;
  today: string;
  now: number;
  health: HealthProfile | null;
  prefs: CookingPrefs;
  charter: MealsCharter | null;
  targets: Targets | null;
  planFile: CookingPlanFile;
  state: MealsState;
  draft: DraftFile | null;
  history: CookingHistory;
  inventory: CookingInventory;
}

let localeOverride: Locale | null = null;

export function localeForRegion(region: Region): Locale {
  return region === "CN" ? "zh-CN" : "en";
}

export function setLocaleOverride(locale: Locale | null): void {
  localeOverride = locale;
  if (locale !== null) setLocale(locale);
}

export function applyRegionLocale(region: Region): void {
  setLocale(localeOverride ?? localeForRegion(region));
}

export async function loadContext(root = dataDir(), now: number = Date.now()): Promise<LoadedCookingContext> {
  await loadUserDishes(root);
  await loadUserSauces(root);
  await loadFoodOverrides(root);
  const [health, prefs, planFile, draft, history, inventory] = await Promise.all([
    loadHealthProfile(root),
    loadCookingPrefs(root),
    loadPlanFile(root),
    loadDraftFile(root),
    loadHistory(root),
    loadInventory(root),
  ]);
  applyRegionLocale(prefs.region);
  const charter = health ? toCharter(health, prefs) : null;
  const targets = targetsOf(charter, prefs.region);
  const state: MealsState = {
    charter,
    plan: planFile.plan,
    shopping: planFile.shopping,
    deviations: planFile.deviations,
  };
  return {
    root,
    today: localDate(now),
    now,
    health,
    prefs,
    charter,
    targets,
    planFile,
    state,
    draft,
    history,
    inventory,
  };
}

export async function saveProfilePair(
  health: HealthProfile,
  prefs: CookingPrefs,
  root = dataDir(),
): Promise<void> {
  await Promise.all([saveHealthProfile(health, root), saveCookingPrefs(prefs, root)]);
}

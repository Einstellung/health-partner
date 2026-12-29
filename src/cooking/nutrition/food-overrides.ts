import { join } from "node:path";
import { isObject, readJsonFile, writeJsonAtomic } from "../../shared/json";
import { cookingDir, dataDir } from "../../shared/store";
import { builtInFoodById, holdFoodOverrides, type Food } from "./foods";

const OVERRIDES_VERSION = 1;

export interface FoodLabelOverride {
  foodId: string;
  kcal?: number;
  protein?: number;
  fat?: number;
  carbs?: number;
  sodium?: number;
  note?: string;
  updatedAt: string;
}

export interface FoodOverridesFile {
  version: 1;
  overrides: Record<string, FoodLabelOverride>;
}

export type FoodLabelOverridePatch = Omit<FoodLabelOverride, "foodId" | "updatedAt">;

const NUTRIENT_KEYS = ["kcal", "protein", "fat", "carbs", "sodium"] as const;
type NutrientKey = (typeof NUTRIENT_KEYS)[number];

export function foodOverridesPath(root = dataDir()): string {
  return join(cookingDir(root), "food-overrides.json");
}

export function kjToKcal(kj: number): number {
  return Math.round((kj / 4.184) * 10) / 10;
}

function finiteNonNeg(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

export function parseFoodOverridesFile(raw: unknown): FoodOverridesFile | null {
  if (!isObject(raw)) return null;
  const overrides: Record<string, FoodLabelOverride> = {};
  if (isObject(raw.overrides)) {
    for (const [key, item] of Object.entries(raw.overrides)) {
      if (!isObject(item)) continue;
      const foodId = typeof item.foodId === "string" && item.foodId.trim() ? item.foodId.trim() : key;
      if (foodId !== key || !builtInFoodById(foodId)) continue;
      if (typeof item.updatedAt !== "string") continue;
      const parsed: FoodLabelOverride = {
        foodId,
        updatedAt: item.updatedAt,
        ...(typeof item.note === "string" && item.note.trim() ? { note: item.note.trim() } : {}),
      };
      let valid = true;
      for (const k of NUTRIENT_KEYS) {
        if (item[k] === undefined) continue;
        const n = finiteNonNeg(item[k]);
        if (n === null) {
          valid = false;
          break;
        }
        parsed[k] = n;
      }
      if (!valid) continue;
      overrides[foodId] = parsed;
    }
  }
  return { version: OVERRIDES_VERSION, overrides };
}

export function applyOverrides(overrides: Readonly<Record<string, FoodLabelOverride>>): void {
  const map = new Map<string, Food>();
  for (const [id, ov] of Object.entries(overrides)) {
    const base = builtInFoodById(id);
    if (!base) continue;
    const merged: Food = {
      ...base,
      ...(ov.kcal !== undefined ? { kcal: ov.kcal } : {}),
      ...(ov.protein !== undefined ? { protein: ov.protein } : {}),
      ...(ov.fat !== undefined ? { fat: ov.fat } : {}),
      ...(ov.carbs !== undefined ? { carbs: ov.carbs } : {}),
      ...(ov.sodium !== undefined ? { sodium: ov.sodium } : {}),
      source: { kind: "label", note: ov.note || "User package label override" },
    };
    if (ov.sodium !== undefined) {
      delete merged.sodiumSource;
    }
    map.set(id, merged);
  }
  holdFoodOverrides(map);
}

let heldOverrides: Record<string, FoodLabelOverride> = {};

export function holdFoodLabelOverrides(record: Readonly<Record<string, FoodLabelOverride>>): void {
  heldOverrides = { ...record };
  applyOverrides(heldOverrides);
}

export async function loadFoodOverrides(root = dataDir()): Promise<FoodOverridesFile> {
  const raw = await readJsonFile(foodOverridesPath(root));
  const parsed = parseFoodOverridesFile(raw) ?? { version: OVERRIDES_VERSION, overrides: {} };
  holdFoodLabelOverrides(parsed.overrides);
  return parsed;
}

export type FoodOverrideWrite =
  | { ok: true; overrides: Record<string, FoodLabelOverride>; override: FoodLabelOverride }
  | { ok: false; problems: string[] };

export async function saveFoodOverride(
  foodId: string,
  patch: FoodLabelOverridePatch,
  root = dataDir(),
  now: number = Date.now(),
): Promise<FoodOverrideWrite> {
  const id = foodId.trim();
  if (!id || !builtInFoodById(id)) {
    return { ok: false, problems: [`Unknown built-in food "${foodId}".`] };
  }
  const problems: string[] = [];
  const nutrientPatch: Partial<Record<NutrientKey, number>> = {};
  for (const k of NUTRIENT_KEYS) {
    const val = patch[k];
    if (val === undefined) continue;
    if (finiteNonNeg(val) === null) {
      problems.push(`${k} must be a non-negative finite number.`);
    } else {
      nutrientPatch[k] = round1(val);
    }
  }
  if (problems.length) return { ok: false, problems };

  const current = await loadFoodOverrides(root);
  const prev = current.overrides[id];
  const note = patch.note !== undefined ? patch.note.trim() || undefined : prev?.note;
  const override: FoodLabelOverride = {
    foodId: id,
    ...(prev ? {
      ...(prev.kcal !== undefined ? { kcal: prev.kcal } : {}),
      ...(prev.protein !== undefined ? { protein: prev.protein } : {}),
      ...(prev.fat !== undefined ? { fat: prev.fat } : {}),
      ...(prev.carbs !== undefined ? { carbs: prev.carbs } : {}),
      ...(prev.sodium !== undefined ? { sodium: prev.sodium } : {}),
    } : {}),
    ...nutrientPatch,
    ...(note ? { note } : {}),
    updatedAt: new Date(now).toISOString(),
  };
  const next: Record<string, FoodLabelOverride> = { ...current.overrides, [id]: override };
  await writeJsonAtomic(foodOverridesPath(root), { version: OVERRIDES_VERSION, overrides: next });
  holdFoodLabelOverrides(next);
  return { ok: true, overrides: next, override };
}

export type FoodOverrideRemoval =
  | { ok: true; overrides: Record<string, FoodLabelOverride>; removed: FoodLabelOverride }
  | { ok: false; problems: string[] };

export async function deleteFoodOverride(
  foodId: string,
  root = dataDir(),
): Promise<FoodOverrideRemoval> {
  const id = foodId.trim();
  if (!id) return { ok: false, problems: ["Provide a food id."] };
  const current = await loadFoodOverrides(root);
  const removed = current.overrides[id];
  if (!removed) {
    return { ok: false, problems: [`No food label override for "${id}".`] };
  }
  const { [id]: _gone, ...rest } = current.overrides;
  await writeJsonAtomic(foodOverridesPath(root), { version: OVERRIDES_VERSION, overrides: rest });
  holdFoodLabelOverrides(rest);
  return { ok: true, overrides: rest, removed };
}

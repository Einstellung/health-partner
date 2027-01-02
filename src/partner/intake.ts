// Eating-mode-agnostic nutrition verifier, intake ledger & personal favorites pool.
// Reuses read-only food table, label overrides, targets, and inventory from src/cooking/.

import { join } from "node:path";
import { addDays, isoWeekday, localDate } from "../shared/day";
import { appendJsonlLine, isObject, readJsonFile, readJsonlFile, writeJsonAtomic } from "../shared/json";
import { loadHealthProfile } from "../shared/profile";
import { intakeDir } from "../shared/store";
import { loadFoodOverrides } from "../cooking/nutrition/food-overrides";
import { dryToPlannedGrams, findFood, foodAllowed, foodById, type Food } from "../cooking/nutrition/foods";
import { targetsForWeekday, type DayTargets } from "../cooking/nutrition/targets";
import { targetsOf } from "../cooking/plan/solve-week";
import { loadCookingPrefs, loadInventory, saveInventory, toCharter } from "../cooking/state";
import { generateId, monthsBetween, normalizeTags, round1 } from "./math";
import type {
  FavoriteMeal,
  IntakeEntry,
  IntakeItemInput,
  IntakeMode,
  IntakePrecision,
  IntakeSlot,
  MacroTotals,
  ResolvedIntakeItem,
} from "./types";

export const DEFAULT_SODIUM_CAP_MG = 2000;

export function emptyMacros(): MacroTotals {
  return { kcal: 0, protein: 0, fat: 0, carbs: 0, sodium: 0 };
}

export function sumMacros(list: readonly MacroTotals[]): MacroTotals {
  let kcal = 0;
  let protein = 0;
  let fat = 0;
  let carbs = 0;
  let sodium = 0;
  for (const m of list) {
    kcal += m.kcal;
    protein += m.protein;
    fat += m.fat;
    carbs += m.carbs;
    sodium += m.sodium;
  }
  return {
    kcal: Math.round(kcal),
    protein: round1(protein),
    fat: round1(fat),
    carbs: round1(carbs),
    sodium: Math.round(sodium),
  };
}

function intakeMonthPath(month: string, root?: string): string {
  return join(intakeDir(root), `${month}.jsonl`);
}

function favoritesPath(root?: string): string {
  return join(intakeDir(root), "favorites.json");
}

function isValidMacros(raw: unknown): raw is MacroTotals {
  return (
    isObject(raw) &&
    typeof raw.kcal === "number" &&
    typeof raw.protein === "number" &&
    typeof raw.fat === "number" &&
    typeof raw.carbs === "number" &&
    typeof raw.sodium === "number"
  );
}

function parseIntakeEntry(raw: unknown): IntakeEntry | null {
  if (!isObject(raw)) return null;
  if (typeof raw.id !== "string" || typeof raw.date !== "string") return null;
  if (typeof raw.slot !== "string" || typeof raw.mode !== "string" || typeof raw.precision !== "string") return null;
  if (!isValidMacros(raw.totals)) return null;
  return {
    id: raw.id,
    date: raw.date,
    ...(typeof raw.time === "string" ? { time: raw.time } : {}),
    slot: raw.slot as IntakeSlot,
    mode: raw.mode as IntakeMode,
    precision: raw.precision as IntakePrecision,
    items: Array.isArray(raw.items) ? (raw.items as ResolvedIntakeItem[]) : [],
    totals: raw.totals,
    tags: Array.isArray(raw.tags) ? raw.tags.filter((x): x is string => typeof x === "string") : [],
    ...(typeof raw.note === "string" ? { note: raw.note } : {}),
    createdAt: typeof raw.createdAt === "string" ? raw.createdAt : new Date().toISOString(),
  };
}

export async function loadIntakeRange(
  startDate: string,
  endDate: string,
  root?: string,
): Promise<IntakeEntry[]> {
  const months = monthsBetween(startDate, endDate);
  const rows: IntakeEntry[] = [];
  for (const m of months) {
    const rawLines = await readJsonlFile(intakeMonthPath(m, root));
    for (const line of rawLines) {
      const entry = parseIntakeEntry(line);
      if (entry && entry.date >= startDate && entry.date <= endDate) {
        rows.push(entry);
      }
    }
  }
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
  return rows;
}

/** Parses "chicken_breast:250,rice_cooked:250,西兰花=150" into IntakeItemInput[]. */
export function parseInlineItems(spec: string): IntakeItemInput[] {
  const parts = spec
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean);
  const out: IntakeItemInput[] = [];
  for (const part of parts) {
    const sep = part.search(/[:=]/);
    if (sep === -1) {
      out.push({ food: part, grams: 100 });
      continue;
    }
    const food = part.slice(0, sep).trim();
    const numRaw = part.slice(sep + 1).trim().replace(/g$/i, "");
    const grams = Number(numRaw);
    out.push({ food, grams: Number.isFinite(grams) && grams > 0 ? grams : 100 });
  }
  return out;
}

export interface ResolutionResult {
  resolved: ResolvedIntakeItem[];
  unresolved: string[];
  totals: MacroTotals;
  dislikesHit: string[];
}

function foodMacrosForGrams(food: Food, grams: number): MacroTotals {
  const factor = grams / 100;
  return {
    kcal: Math.round(food.kcal * factor),
    protein: round1(food.protein * factor),
    fat: round1(food.fat * factor),
    carbs: round1(food.carbs * factor),
    sodium: Math.round((food.sodium ?? 0) * factor),
  };
}

export async function resolveIntakeItems(
  inputs: readonly IntakeItemInput[],
  root?: string,
  defaultPrecision: IntakePrecision = "measured",
): Promise<ResolutionResult> {
  await loadFoodOverrides(root);
  const prefs = await loadCookingPrefs(root);
  const resolved: ResolvedIntakeItem[] = [];
  const unresolved: string[] = [];
  const dislikesHitSet = new Set<string>();

  for (const item of inputs) {
    const lookup = (item.foodId ?? item.food)?.trim();
    const hasDirectMacros =
      item.kcal !== undefined ||
      item.protein !== undefined ||
      item.fat !== undefined ||
      item.carbs !== undefined ||
      item.sodium !== undefined;

    if (lookup) {
      const food = foodById(lookup) ?? findFood(lookup);
      if (food) {
        const grams =
          item.grams !== undefined && Number.isFinite(item.grams) && item.grams > 0
            ? Math.round(item.grams)
            : food.unit?.grams ?? food.defaultG ?? 100;
        const macros = foodMacrosForGrams(food, grams);
        if (!foodAllowed(food, prefs.dislikes)) {
          dislikesHitSet.add(food.zh);
        }
        resolved.push({
          foodId: food.id,
          name: item.name?.trim() || food.zh,
          grams,
          macros,
          precision: item.precision ?? defaultPrecision,
          resolvedFrom: "food_table",
        });
        continue;
      }
      if (!hasDirectMacros) {
        unresolved.push(lookup);
        continue;
      }
    }

    if (hasDirectMacros) {
      const macros: MacroTotals = {
        kcal: Math.round(Number(item.kcal ?? 0) || 0),
        protein: round1(Number(item.protein ?? 0) || 0),
        fat: round1(Number(item.fat ?? 0) || 0),
        carbs: round1(Number(item.carbs ?? 0) || 0),
        sodium: Math.round(Number(item.sodium ?? 0) || 0),
      };
      resolved.push({
        ...(item.foodId ? { foodId: item.foodId } : {}),
        name: item.name?.trim() || lookup || "estimated_item",
        ...(item.grams !== undefined && Number.isFinite(item.grams) && item.grams > 0
          ? { grams: Math.round(item.grams) }
          : {}),
        macros,
        precision: item.precision ?? (lookup ? "estimated" : defaultPrecision),
        resolvedFrom: "direct",
      });
    } else if (item.name?.trim()) {
      unresolved.push(item.name.trim());
    }
  }

  return {
    resolved,
    unresolved,
    totals: sumMacros(resolved.map((r) => r.macros)),
    dislikesHit: [...dislikesHitSet],
  };
}

export interface DayTargetSummary {
  kind: "training" | "rest";
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  sodiumCap: number;
}

export function dayTargetSummary(dt: DayTargets | null): DayTargetSummary | null {
  if (!dt) return null;
  return {
    kind: dt.kind,
    kcal: dt.kcal,
    protein: dt.protein,
    fat: dt.fat,
    carbs: dt.carbs,
    sodiumCap: DEFAULT_SODIUM_CAP_MG,
  };
}

export async function getDayTargetForDate(date: string, root?: string): Promise<DayTargetSummary | null> {
  const [health, prefs] = await Promise.all([loadHealthProfile(root), loadCookingPrefs(root)]);
  if (!health) return null;
  const targets = targetsOf(toCharter(health, prefs), prefs.region);
  if (!targets) return null;
  const dt = targetsForWeekday(targets, health, isoWeekday(date));
  return dayTargetSummary(dt);
}

export interface RollingIntakeStats {
  daysWindow: number;
  loggedDays: number;
  avgKcal: number | null;
  avgProtein: number | null;
  avgFat: number | null;
  avgCarbs: number | null;
  avgSodium: number | null;
  precisionCounts: Record<IntakePrecision, number>;
  modeCounts: Record<IntakeMode, number>;
  totals: MacroTotals;
}

export function computeRollingIntakeStats(
  entries: readonly IntakeEntry[],
  daysWindow: number,
): RollingIntakeStats {
  const activeDates = new Set<string>();
  const precisionCounts: Record<IntakePrecision, number> = { measured: 0, label: 0, estimated: 0 };
  const modeCounts: Record<IntakeMode, number> = {
    assembly: 0,
    onepot: 0,
    cook: 0,
    delivery: 0,
    out: 0,
    skip: 0,
  };
  for (const e of entries) {
    precisionCounts[e.precision] = (precisionCounts[e.precision] ?? 0) + 1;
    modeCounts[e.mode] = (modeCounts[e.mode] ?? 0) + 1;
    if (e.mode !== "skip") activeDates.add(e.date);
  }
  const totals = sumMacros(entries.map((e) => e.totals));
  const loggedDays = activeDates.size;
  return {
    daysWindow,
    loggedDays,
    avgKcal: loggedDays > 0 ? Math.round(totals.kcal / loggedDays) : null,
    avgProtein: loggedDays > 0 ? round1(totals.protein / loggedDays) : null,
    avgFat: loggedDays > 0 ? round1(totals.fat / loggedDays) : null,
    avgCarbs: loggedDays > 0 ? round1(totals.carbs / loggedDays) : null,
    avgSodium: loggedDays > 0 ? Math.round(totals.sodium / loggedDays) : null,
    precisionCounts,
    modeCounts,
    totals,
  };
}

export interface IntakeCheckResult {
  date: string;
  candidateItems: ResolvedIntakeItem[];
  unresolved: string[];
  candidateTotals: MacroTotals;
  alreadyLoggedToday: MacroTotals;
  projectedToday: MacroTotals;
  todayTargets: DayTargetSummary | null;
  remainingAfter: {
    kcal: number | null;
    protein: number | null;
    fat: number | null;
    carbs: number | null;
    sodiumRemaining: number;
  };
  sodiumOverCap: boolean;
  dislikesHit: string[];
  rolling7d: RollingIntakeStats;
}

export async function checkIntake(
  opts: {
    date?: string;
    items: readonly IntakeItemInput[];
    precision?: IntakePrecision;
  },
  root?: string,
): Promise<IntakeCheckResult> {
  const date = opts.date ?? localDate();
  const [resolution, weekEntries, todayTargets] = await Promise.all([
    resolveIntakeItems(opts.items, root, opts.precision ?? "measured"),
    loadIntakeRange(addDays(date, -6), date, root),
    getDayTargetForDate(date, root),
  ]);
  const todayEntries = weekEntries.filter((e) => e.date === date);
  const alreadyLoggedToday = sumMacros(todayEntries.map((e) => e.totals));
  const projectedToday = sumMacros([alreadyLoggedToday, resolution.totals]);

  return {
    date,
    candidateItems: resolution.resolved,
    unresolved: resolution.unresolved,
    candidateTotals: resolution.totals,
    alreadyLoggedToday,
    projectedToday,
    todayTargets,
    remainingAfter: {
      kcal: todayTargets ? todayTargets.kcal - projectedToday.kcal : null,
      protein: todayTargets ? round1(todayTargets.protein - projectedToday.protein) : null,
      fat: todayTargets ? round1(todayTargets.fat - projectedToday.fat) : null,
      carbs: todayTargets ? round1(todayTargets.carbs - projectedToday.carbs) : null,
      sodiumRemaining: DEFAULT_SODIUM_CAP_MG - projectedToday.sodium,
    },
    sodiumOverCap: projectedToday.sodium > DEFAULT_SODIUM_CAP_MG,
    dislikesHit: resolution.dislikesHit,
    rolling7d: computeRollingIntakeStats(weekEntries, 7),
  };
}

export interface InventoryDeduction {
  foodId: string;
  deductedGrams: number;
  remainingGrams: number;
  removed: boolean;
}

export async function logIntake(
  opts: {
    date?: string;
    time?: string;
    slot: IntakeSlot;
    mode: IntakeMode;
    precision?: IntakePrecision;
    items?: readonly IntakeItemInput[];
    tags?: readonly string[];
    note?: string;
    deductInventory?: boolean;
  },
  root?: string,
): Promise<{ entry: IntakeEntry; unresolved: string[]; deducted: InventoryDeduction[] }> {
  const date = opts.date ?? localDate();
  const defaultPrecision: IntakePrecision =
    opts.precision ?? (opts.mode === "delivery" || opts.mode === "out" ? "estimated" : "measured");
  const resolution =
    opts.mode === "skip" || !opts.items?.length
      ? { resolved: [], unresolved: [], totals: emptyMacros(), dislikesHit: [] }
      : await resolveIntakeItems(opts.items, root, defaultPrecision);

  const entry: IntakeEntry = {
    id: generateId("in"),
    date,
    ...(opts.time ? { time: opts.time } : {}),
    slot: opts.slot,
    mode: opts.mode,
    precision: defaultPrecision,
    items: resolution.resolved,
    totals: resolution.totals,
    tags: normalizeTags(opts.tags),
    ...(opts.note?.trim() ? { note: opts.note.trim() } : {}),
    createdAt: new Date().toISOString(),
  };

  await appendJsonlLine(intakeMonthPath(date.slice(0, 7), root), entry);

  const deducted: InventoryDeduction[] = [];
  if (opts.deductInventory && resolution.resolved.length > 0) {
    const inv = await loadInventory(root);
    let dirty = false;
    for (const item of resolution.resolved) {
      if (!item.foodId || !item.grams || item.grams <= 0) continue;
      const existing = inv.items[item.foodId];
      if (!existing) continue;
      const plannedFor100 = dryToPlannedGrams(item.foodId, 100);
      const deductG =
        plannedFor100 > 0 && plannedFor100 !== 100
          ? Math.round(item.grams * (100 / plannedFor100))
          : Math.round(item.grams);
      const remaining = Math.max(0, existing.grams - deductG);
      if (remaining <= 0) {
        delete inv.items[item.foodId];
        deducted.push({ foodId: item.foodId, deductedGrams: existing.grams, remainingGrams: 0, removed: true });
      } else {
        // Preserve existing.updatedAt so fridge meat aging stays honest!
        inv.items[item.foodId] = { ...existing, grams: remaining };
        deducted.push({ foodId: item.foodId, deductedGrams: deductG, remainingGrams: remaining, removed: false });
      }
      dirty = true;
    }
    if (dirty) {
      await saveInventory(inv, root);
    }
  }

  return { entry, unresolved: resolution.unresolved, deducted };
}

interface FavoritesFile {
  version: 1;
  items: FavoriteMeal[];
  updatedAt: string;
}

async function loadFavoritesFile(root?: string): Promise<FavoritesFile> {
  const raw = await readJsonFile(favoritesPath(root));
  if (!isObject(raw) || !Array.isArray(raw.items)) {
    return { version: 1, items: [], updatedAt: new Date().toISOString() };
  }
  return {
    version: 1,
    items: raw.items as FavoriteMeal[],
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date().toISOString(),
  };
}

export async function listFavorites(root?: string): Promise<FavoriteMeal[]> {
  const file = await loadFavoritesFile(root);
  return [...file.items].sort((a, b) => b.usedCount - a.usedCount || b.updatedAt.localeCompare(a.updatedAt));
}

export async function addFavorite(
  opts: {
    name: string;
    slot?: IntakeSlot;
    mode: IntakeMode;
    items: readonly IntakeItemInput[];
    tags?: readonly string[];
    note?: string;
    precision?: IntakePrecision;
  },
  root?: string,
): Promise<{ favorite: FavoriteMeal; unresolved: string[] }> {
  const resolution = await resolveIntakeItems(opts.items, root, opts.precision ?? "measured");
  const file = await loadFavoritesFile(root);
  const key = opts.name.trim().toLowerCase();
  const existingIdx = file.items.findIndex((f) => f.name.trim().toLowerCase() === key);
  const now = new Date().toISOString();
  const fav: FavoriteMeal = {
    id: existingIdx >= 0 ? file.items[existingIdx]!.id : generateId("fav"),
    name: opts.name.trim(),
    ...(opts.slot ? { slot: opts.slot } : {}),
    mode: opts.mode,
    items: resolution.resolved,
    totals: resolution.totals,
    tags: normalizeTags(opts.tags),
    ...(opts.note?.trim() ? { note: opts.note.trim() } : {}),
    usedCount: existingIdx >= 0 ? file.items[existingIdx]!.usedCount : 0,
    updatedAt: now,
  };
  if (existingIdx >= 0) file.items[existingIdx] = fav;
  else file.items.push(fav);
  file.updatedAt = now;
  await writeJsonAtomic(favoritesPath(root), file);
  return { favorite: fav, unresolved: resolution.unresolved };
}

export async function removeFavorite(idOrName: string, root?: string): Promise<FavoriteMeal | null> {
  const file = await loadFavoritesFile(root);
  const q = idOrName.trim().toLowerCase();
  const idx = file.items.findIndex((f) => f.id.toLowerCase() === q || f.name.trim().toLowerCase() === q);
  if (idx === -1) return null;
  const [removed] = file.items.splice(idx, 1);
  file.updatedAt = new Date().toISOString();
  await writeJsonAtomic(favoritesPath(root), file);
  return removed ?? null;
}

export async function bumpFavoriteUsage(idOrName: string, root?: string): Promise<FavoriteMeal | null> {
  const file = await loadFavoritesFile(root);
  const q = idOrName.trim().toLowerCase();
  const item = file.items.find((f) => f.id.toLowerCase() === q || f.name.trim().toLowerCase() === q);
  if (!item) return null;
  item.usedCount += 1;
  item.updatedAt = new Date().toISOString();
  file.updatedAt = item.updatedAt;
  await writeJsonAtomic(favoritesPath(root), file);
  return item;
}

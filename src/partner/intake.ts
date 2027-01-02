// Eating-mode-agnostic nutrition verifier, intake ledger & personal favorites pool.
// Reuses read-only food table, label overrides, targets, and inventory from src/cooking/.

import { addDays, isoWeekday, localDate } from "../shared/day";
import { loadHealthProfile } from "../shared/profile";
import { loadFoodOverrides } from "../cooking/nutrition/food-overrides";
import { dryToPlannedGrams, findFood, foodAllowed, foodById, type Food } from "../cooking/nutrition/foods";
import { targetsForWeekday, type DayTargets } from "../cooking/nutrition/targets";
import { targetsOf } from "../cooking/plan/solve-week";
import { loadCookingPrefs, loadInventory, saveInventory, toCharter } from "../cooking/state";
import { withPartnerDb } from "./db";
import { generateId, normalizeTags, round1 } from "./math";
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

interface IntakeRow {
  id: string;
  date: string;
  time: string | null;
  slot: string;
  mode: string;
  precision: string;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  sodium: number;
  items_json: string;
  tags_json: string;
  note: string | null;
  created_at: string;
}

interface FavoriteRow {
  id: string;
  name: string;
  slot: string | null;
  mode: string;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  sodium: number;
  items_json: string;
  tags_json: string;
  note: string | null;
  used_count: number;
  updated_at: string;
}

function parseJsonArray<T>(raw: string): T[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function rowToIntakeEntry(r: IntakeRow): IntakeEntry {
  return {
    id: r.id,
    date: r.date,
    ...(r.time ? { time: r.time } : {}),
    slot: r.slot as IntakeSlot,
    mode: r.mode as IntakeMode,
    precision: r.precision as IntakePrecision,
    items: parseJsonArray<ResolvedIntakeItem>(r.items_json),
    totals: {
      kcal: r.kcal,
      protein: r.protein,
      fat: r.fat,
      carbs: r.carbs,
      sodium: r.sodium,
    },
    tags: parseJsonArray<string>(r.tags_json).filter((x): x is string => typeof x === "string"),
    ...(r.note ? { note: r.note } : {}),
    createdAt: r.created_at,
  };
}

function rowToFavorite(r: FavoriteRow): FavoriteMeal {
  return {
    id: r.id,
    name: r.name,
    ...(r.slot ? { slot: r.slot as IntakeSlot } : {}),
    mode: r.mode as IntakeMode,
    items: parseJsonArray<ResolvedIntakeItem>(r.items_json),
    totals: {
      kcal: r.kcal,
      protein: r.protein,
      fat: r.fat,
      carbs: r.carbs,
      sodium: r.sodium,
    },
    tags: parseJsonArray<string>(r.tags_json).filter((x): x is string => typeof x === "string"),
    ...(r.note ? { note: r.note } : {}),
    usedCount: r.used_count,
    updatedAt: r.updated_at,
  };
}

export async function loadIntakeRange(
  startDate: string,
  endDate: string,
  root?: string,
): Promise<IntakeEntry[]> {
  return withPartnerDb(root, (db) => {
    const rows = db
      .query("SELECT * FROM intake_entries WHERE date >= ? AND date <= ? ORDER BY date, created_at")
      .all(startDate, endDate) as IntakeRow[];
    return rows.map(rowToIntakeEntry);
  });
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

export interface DayTargetCore {
  kind: "training" | "rest";
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  sodiumCap: number;
}

export interface DayTargetSummary extends DayTargetCore {
  trainingDaySource?: "workout_logged" | "schedule";
  dayTargetsByKind?: {
    training: DayTargetCore;
    rest: DayTargetCore;
  };
}

function dayTargetCore(dt: DayTargets): DayTargetCore {
  return {
    kind: dt.kind,
    kcal: dt.kcal,
    protein: dt.protein,
    fat: dt.fat,
    carbs: dt.carbs,
    sodiumCap: DEFAULT_SODIUM_CAP_MG,
  };
}

export function dayTargetSummary(dt: DayTargets | null): DayTargetSummary | null {
  if (!dt) return null;
  return dayTargetCore(dt);
}

export async function getDayTargetForDate(date: string, root?: string): Promise<DayTargetSummary | null> {
  const [health, prefs] = await Promise.all([loadHealthProfile(root), loadCookingPrefs(root)]);
  if (!health) return null;
  const targets = targetsOf(toCharter(health, prefs), prefs.region);
  if (!targets) return null;

  const workoutLogged = withPartnerDb(root, (db) => {
    const row = db.query("SELECT 1 FROM workouts WHERE date = ? LIMIT 1").get(date);
    return row !== null;
  });

  const dt = workoutLogged ? targets.training : targetsForWeekday(targets, health, isoWeekday(date));
  return {
    ...dayTargetCore(dt),
    trainingDaySource: workoutLogged ? "workout_logged" : "schedule",
    dayTargetsByKind: {
      training: dayTargetCore(targets.training),
      rest: dayTargetCore(targets.rest),
    },
  };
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

  withPartnerDb(root, (db) => {
    db.prepare(`
      INSERT INTO intake_entries (
        id, date, time, slot, mode, precision, kcal, protein, fat, carbs, sodium,
        items_json, tags_json, note, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      entry.id,
      entry.date,
      entry.time ?? null,
      entry.slot,
      entry.mode,
      entry.precision,
      entry.totals.kcal,
      entry.totals.protein,
      entry.totals.fat,
      entry.totals.carbs,
      entry.totals.sodium,
      JSON.stringify(entry.items),
      JSON.stringify(entry.tags),
      entry.note ?? null,
      entry.createdAt,
    );
  });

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

export async function listFavorites(root?: string): Promise<FavoriteMeal[]> {
  return withPartnerDb(root, (db) => {
    const rows = db
      .query("SELECT * FROM favorites ORDER BY used_count DESC, updated_at DESC")
      .all() as FavoriteRow[];
    return rows.map(rowToFavorite);
  });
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
  const key = opts.name.trim().toLowerCase();
  const now = new Date().toISOString();

  const fav = withPartnerDb(root, (db) => {
    const existing = db
      .query("SELECT id, used_count FROM favorites WHERE lower(trim(name)) = ? LIMIT 1")
      .get(key) as { id: string; used_count: number } | null;

    const meal: FavoriteMeal = {
      id: existing ? existing.id : generateId("fav"),
      name: opts.name.trim(),
      ...(opts.slot ? { slot: opts.slot } : {}),
      mode: opts.mode,
      items: resolution.resolved,
      totals: resolution.totals,
      tags: normalizeTags(opts.tags),
      ...(opts.note?.trim() ? { note: opts.note.trim() } : {}),
      usedCount: existing ? existing.used_count : 0,
      updatedAt: now,
    };

    db.prepare(`
      INSERT OR REPLACE INTO favorites (
        id, name, slot, mode, kcal, protein, fat, carbs, sodium,
        items_json, tags_json, note, used_count, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      meal.id,
      meal.name,
      meal.slot ?? null,
      meal.mode,
      meal.totals.kcal,
      meal.totals.protein,
      meal.totals.fat,
      meal.totals.carbs,
      meal.totals.sodium,
      JSON.stringify(meal.items),
      JSON.stringify(meal.tags),
      meal.note ?? null,
      meal.usedCount,
      meal.updatedAt,
    );

    return meal;
  });

  return { favorite: fav, unresolved: resolution.unresolved };
}

export async function removeFavorite(idOrName: string, root?: string): Promise<FavoriteMeal | null> {
  const q = idOrName.trim().toLowerCase();
  return withPartnerDb(root, (db) => {
    const row = db
      .query("SELECT * FROM favorites WHERE lower(id) = ? OR lower(trim(name)) = ? LIMIT 1")
      .get(q, q) as FavoriteRow | null;
    if (!row) return null;
    db.prepare("DELETE FROM favorites WHERE id = ?").run(row.id);
    return rowToFavorite(row);
  });
}

export async function bumpFavoriteUsage(idOrName: string, root?: string): Promise<FavoriteMeal | null> {
  const q = idOrName.trim().toLowerCase();
  const now = new Date().toISOString();
  return withPartnerDb(root, (db) => {
    const row = db
      .query("SELECT * FROM favorites WHERE lower(id) = ? OR lower(trim(name)) = ? LIMIT 1")
      .get(q, q) as FavoriteRow | null;
    if (!row) return null;
    const nextCount = row.used_count + 1;
    db.prepare("UPDATE favorites SET used_count = ?, updated_at = ? WHERE id = ?").run(nextCount, now, row.id);
    return rowToFavorite({ ...row, used_count: nextCount, updated_at: now });
  });
}

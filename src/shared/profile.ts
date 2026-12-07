import { join } from "node:path";
import { localDate } from "./day";
import { isObject, readJsonFile, writeJsonAtomic } from "./json";
import { dataDir } from "./store";

export type Sex = "m" | "f";
export type Goal = "cut" | "gain" | "maintain";
export type WorkActivity = "sedentary" | "standing" | "physical";
export type TrainingTime = "morning" | "midday" | "evening" | "none";

export interface WeightEntry {
  date: string;
  kg: number;
  note?: string;
}

/** Shared personal biometrics and activity baseline across all health-partner modules. */
export interface HealthProfile {
  sex: Sex;
  age: number;
  heightCm: number;
  weightKg: number;
  bodyFatPct?: number;
  waistCm?: number;
  work: WorkActivity;
  /** ISO weekdays 1 (Mon) .. 7 (Sun). */
  trainingDays: number[];
  trainingTime: TrainingTime;
  goal: Goal;
  weightLog: WeightEntry[];
  updatedAt: string;
}

export function profilePath(root = dataDir()): string {
  return join(root, "profile.json");
}

function parseWeightLog(raw: unknown): WeightEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: WeightEntry[] = [];
  for (const item of raw) {
    if (!isObject(item)) continue;
    if (typeof item.date === "string" && typeof item.kg === "number" && Number.isFinite(item.kg)) {
      out.push({
        date: item.date,
        kg: item.kg,
        ...(typeof item.note === "string" ? { note: item.note } : {}),
      });
    }
  }
  return out;
}

export function parseHealthProfile(raw: unknown): HealthProfile | null {
  if (!isObject(raw)) return null;
  if (raw.sex !== "m" && raw.sex !== "f") return null;
  if (typeof raw.age !== "number" || typeof raw.heightCm !== "number" || typeof raw.weightKg !== "number") {
    return null;
  }
  if (raw.work !== "sedentary" && raw.work !== "standing" && raw.work !== "physical") return null;
  if (raw.goal !== "cut" && raw.goal !== "gain" && raw.goal !== "maintain") return null;
  if (
    raw.trainingTime !== "morning" &&
    raw.trainingTime !== "midday" &&
    raw.trainingTime !== "evening" &&
    raw.trainingTime !== "none"
  ) {
    return null;
  }
  const trainingDays = Array.isArray(raw.trainingDays)
    ? raw.trainingDays.filter((d): d is number => typeof d === "number" && d >= 1 && d <= 7)
    : [];

  return {
    sex: raw.sex,
    age: raw.age,
    heightCm: raw.heightCm,
    weightKg: raw.weightKg,
    ...(typeof raw.bodyFatPct === "number" ? { bodyFatPct: raw.bodyFatPct } : {}),
    ...(typeof raw.waistCm === "number" ? { waistCm: raw.waistCm } : {}),
    work: raw.work,
    trainingDays,
    trainingTime: raw.trainingTime,
    goal: raw.goal,
    weightLog: parseWeightLog(raw.weightLog),
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date().toISOString(),
  };
}

export async function loadHealthProfile(root = dataDir()): Promise<HealthProfile | null> {
  const raw = await readJsonFile(profilePath(root));
  return parseHealthProfile(raw);
}

export async function saveHealthProfile(profile: HealthProfile, root = dataDir()): Promise<void> {
  await writeJsonAtomic(profilePath(root), profile);
}

export function appendWeightEntry(
  log: readonly WeightEntry[],
  kg: number,
  date: string = localDate(),
  note?: string,
): WeightEntry[] {
  const filtered = log.filter((e) => e.date !== date);
  const next = [...filtered, { date, kg, ...(note ? { note } : {}) }].sort((a, b) =>
    a.date.localeCompare(b.date),
  );
  return next.slice(-180);
}

export function weightTrendText(log: readonly WeightEntry[]): string | null {
  if (log.length === 0) return null;
  const latest = log[log.length - 1]!;
  if (log.length === 1) return `${latest.kg.toFixed(1)} kg on ${latest.date}`;
  const recent = log.slice(-7);
  const avg = recent.reduce((s, e) => s + e.kg, 0) / recent.length;
  const diff = latest.kg - avg;
  const sign = diff >= 0 ? "+" : "";
  return `${latest.kg.toFixed(1)} kg on ${latest.date} (7-entry avg ${avg.toFixed(1)} kg, ${sign}${diff.toFixed(1)} kg)`;
}

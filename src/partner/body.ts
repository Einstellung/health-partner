// Append-only body events ledger: workouts, subjective check-ins, and slow objective measures (DEXA/tape/labs/scale).

import { join } from "node:path";
import { addDays, localDate } from "../shared/day";
import { appendJsonlLine, isObject, readJsonlFile } from "../shared/json";
import { appendWeightEntry, loadHealthProfile, saveHealthProfile } from "../shared/profile";
import { bodyDir } from "../shared/store";
import { generateId, normalizeTags, round1, round2 } from "./math";
import {
  BODY_MEASURE_SOURCES,
  type BodyEvent,
  type BodyMeasurement,
  type BodyMeasureSource,
  type CheckinEvent,
  type WorkoutEvent,
} from "./types";

function eventsPath(root?: string): string {
  return join(bodyDir(root), "events.jsonl");
}

function parseBodyEvent(raw: unknown): BodyEvent | null {
  if (!isObject(raw)) return null;
  if (typeof raw.id !== "string" || typeof raw.date !== "string" || typeof raw.kind !== "string") return null;
  if (raw.kind === "workout" && typeof raw.summary === "string") {
    return raw as unknown as WorkoutEvent;
  }
  if (raw.kind === "checkin") {
    return raw as unknown as CheckinEvent;
  }
  if (raw.kind === "measure" && typeof raw.source === "string") {
    return raw as unknown as BodyMeasurement;
  }
  return null;
}

export async function loadBodyEvents(root?: string): Promise<BodyEvent[]> {
  const raw = await readJsonlFile(eventsPath(root));
  const out: BodyEvent[] = [];
  for (const item of raw) {
    const parsed = parseBodyEvent(item);
    if (parsed) out.push(parsed);
  }
  out.sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
  return out;
}

export async function logWorkout(
  input: {
    date?: string;
    summary: string;
    rpe?: number;
    tags?: readonly string[];
    note?: string;
  },
  root?: string,
): Promise<WorkoutEvent> {
  const summary = input.summary.trim();
  if (!summary) throw new Error("Workout summary cannot be empty.");
  const event: WorkoutEvent = {
    kind: "workout",
    id: generateId("wk"),
    date: input.date ?? localDate(),
    summary,
    ...(typeof input.rpe === "number" && Number.isFinite(input.rpe) ? { rpe: round1(input.rpe) } : {}),
    tags: normalizeTags(input.tags),
    ...(input.note?.trim() ? { note: input.note.trim() } : {}),
    createdAt: new Date().toISOString(),
  };
  await appendJsonlLine(eventsPath(root), event);
  return event;
}

export async function logCheckin(
  input: {
    date?: string;
    energy?: number;
    soreness?: number;
    mood?: string;
    tags?: readonly string[];
    note?: string;
  },
  root?: string,
): Promise<CheckinEvent> {
  const event: CheckinEvent = {
    kind: "checkin",
    id: generateId("ck"),
    date: input.date ?? localDate(),
    ...(typeof input.energy === "number" && Number.isFinite(input.energy) ? { energy: round1(input.energy) } : {}),
    ...(typeof input.soreness === "number" && Number.isFinite(input.soreness) ? { soreness: round1(input.soreness) } : {}),
    ...(input.mood?.trim() ? { mood: input.mood.trim() } : {}),
    tags: normalizeTags(input.tags),
    ...(input.note?.trim() ? { note: input.note.trim() } : {}),
    createdAt: new Date().toISOString(),
  };
  await appendJsonlLine(eventsPath(root), event);
  return event;
}

export interface MeasurementInput {
  date?: string;
  source?: BodyMeasureSource;
  weightKg?: number;
  smmKg?: number;
  bodyFatPct?: number;
  visceralFat?: number;
  waistCm?: number;
  shoulderCm?: number;
  chestCm?: number;
  armCm?: number;
  rhrBpm?: number;
  labs?: Record<string, number | string>;
  note?: string;
}

export async function logMeasurement(
  input: MeasurementInput,
  root?: string,
): Promise<{ event: BodyMeasurement; profileWeightSynced: boolean }> {
  const source: BodyMeasureSource =
    input.source && BODY_MEASURE_SOURCES.includes(input.source) ? input.source : "other";
  const date = input.date ?? localDate();
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? round2(v) : undefined);

  const event: BodyMeasurement = {
    kind: "measure",
    id: generateId("ms"),
    date,
    source,
    ...(num(input.weightKg) !== undefined ? { weightKg: num(input.weightKg) } : {}),
    ...(num(input.smmKg) !== undefined ? { smmKg: num(input.smmKg) } : {}),
    ...(num(input.bodyFatPct) !== undefined ? { bodyFatPct: num(input.bodyFatPct) } : {}),
    ...(num(input.visceralFat) !== undefined ? { visceralFat: num(input.visceralFat) } : {}),
    ...(num(input.waistCm) !== undefined ? { waistCm: num(input.waistCm) } : {}),
    ...(num(input.shoulderCm) !== undefined ? { shoulderCm: num(input.shoulderCm) } : {}),
    ...(num(input.chestCm) !== undefined ? { chestCm: num(input.chestCm) } : {}),
    ...(num(input.armCm) !== undefined ? { armCm: num(input.armCm) } : {}),
    ...(num(input.rhrBpm) !== undefined ? { rhrBpm: num(input.rhrBpm) } : {}),
    ...(input.labs && Object.keys(input.labs).length > 0 ? { labs: input.labs } : {}),
    ...(input.note?.trim() ? { note: input.note.trim() } : {}),
    createdAt: new Date().toISOString(),
  };

  await appendJsonlLine(eventsPath(root), event);

  let profileWeightSynced = false;
  if (event.weightKg !== undefined) {
    const profile = await loadHealthProfile(root);
    if (profile) {
      const nextLog = appendWeightEntry(profile.weightLog, event.weightKg, date, event.note ?? source);
      const latest = nextLog.at(-1);
      await saveHealthProfile(
        {
          ...profile,
          weightKg: latest ? latest.kg : event.weightKg,
          weightLog: nextLog,
          updatedAt: new Date().toISOString(),
        },
        root,
      );
      profileWeightSynced = true;
    }
  }

  return { event, profileWeightSynced };
}

export interface ProgressDelta {
  firstDate: string;
  firstValue: number;
  latestDate: string;
  latestValue: number;
  delta: number;
  count: number;
}

const PROGRESS_FIELDS = ["weightKg", "smmKg", "bodyFatPct", "waistCm", "shoulderCm", "rhrBpm"] as const;
type ProgressField = (typeof PROGRESS_FIELDS)[number];

export interface BodySummary {
  daysWindow: number;
  workouts: WorkoutEvent[];
  workoutCount: number;
  checkins: CheckinEvent[];
  latestBySource: Partial<Record<BodyMeasureSource, BodyMeasurement>>;
  deltas: Record<ProgressField, ProgressDelta | null>;
}

export async function loadBodySummary(
  refDate: string = localDate(),
  days = 90,
  root?: string,
): Promise<BodySummary> {
  const start = addDays(refDate, -(Math.max(1, days) - 1));
  const events = await loadBodyEvents(root);
  const inRange = events.filter((e) => e.date >= start && e.date <= refDate);
  const workouts = inRange.filter((e): e is WorkoutEvent => e.kind === "workout");
  const checkins = inRange.filter((e): e is CheckinEvent => e.kind === "checkin");
  const measuresInRange = inRange.filter((e): e is BodyMeasurement => e.kind === "measure");
  const allMeasures = events.filter((e): e is BodyMeasurement => e.kind === "measure" && e.date <= refDate);

  const latestBySource: Partial<Record<BodyMeasureSource, BodyMeasurement>> = {};
  for (const m of allMeasures) {
    latestBySource[m.source] = m;
  }

  const deltas: Record<ProgressField, ProgressDelta | null> = {
    weightKg: null,
    smmKg: null,
    bodyFatPct: null,
    waistCm: null,
    shoulderCm: null,
    rhrBpm: null,
  };

  for (const field of PROGRESS_FIELDS) {
    const pts = measuresInRange
      .filter((m) => typeof m[field] === "number" && Number.isFinite(m[field]))
      .map((m) => ({ date: m.date, value: m[field] as number }));
    if (pts.length === 0) continue;
    const first = pts[0]!;
    const latest = pts.at(-1)!;
    deltas[field] = {
      firstDate: first.date,
      firstValue: first.value,
      latestDate: latest.date,
      latestValue: latest.value,
      delta: round2(latest.value - first.value),
      count: pts.length,
    };
  }

  return {
    daysWindow: days,
    workouts,
    workoutCount: workouts.length,
    checkins,
    latestBySource,
    deltas,
  };
}

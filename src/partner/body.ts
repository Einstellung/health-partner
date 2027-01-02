// Structured body ledger & deterministic training analytics backed by `health.db` (bun:sqlite).
// Stores workouts, normalized exercises & sets, check-ins, measurements, and training profile.
// Pure facts & calculations only — no hardcoded coaching plans or readiness scores.

import { addDays, daysBetween, isoWeekday, localDate } from "../shared/day";
import { isObject } from "../shared/json";
import { appendWeightEntry, loadHealthProfile, saveHealthProfile } from "../shared/profile";
import { withPartnerDb } from "./db";
import {
  CORE_MOVEMENT_PATTERNS,
  MUSCLE_GROUPS,
  findExercise,
  normalizeStrengthSet,
  resolveCardioCompendium,
  resolveCardioMetrics,
  type ExerciseCatalogItem,
} from "./exercises";
import { generateId, mean, normalizeTags, pctDelta, round1, round2 } from "./math";
import {
  BODY_MEASURE_SOURCES,
  EXPERIENCE_LEVELS,
  SET_TYPES,
  TRAINING_FOCUSES,
  WORKOUT_SOURCES,
  type BodyEvent,
  type BodyMeasurement,
  type BodyMeasureSource,
  type BodyStatusSnapshot,
  type CheckinEvent,
  type ExerciseEntryInput,
  type ExerciseHistoryPoint,
  type ExercisePrFlag,
  type ExerciseProgressionDelta,
  type ExerciseReviewProgress,
  type ExerciseSetInput,
  type ExperienceLevel,
  type PatternCoverageEntry,
  type RecentExerciseSummary,
  type ResolvedExerciseEntry,
  type ResolvedExerciseSet,
  type SetType,
  type TrainingFocus,
  type TrainingProfile,
  type TrainingReviewStats,
  type WhoAerobicSummary,
  type WorkoutEvent,
  type WorkoutSource,
  type WorkoutStats,
  type WorkoutTrendBucket,
} from "./types";

// --- Row Types ---

interface TrainingProfileRow {
  equipment_json: string;
  session_minutes: number | null;
  experience_level: string | null;
  focus: string | null;
  constraints_json: string;
  notes: string | null;
  updated_at: string;
}

interface WorkoutRow {
  id: string;
  date: string;
  summary: string;
  duration_min: number | null;
  rpe: number | null;
  source: string;
  external_id: string | null;
  avg_hr_bpm: number | null;
  reported_kcal: number | null;
  estimated_kcal: number | null;
  kcal_precision: string | null;
  tags_json: string;
  note: string | null;
  created_at: string;
}

interface WorkoutExerciseRow {
  id: number;
  workout_id: string;
  seq: number;
  exercise_id: string | null;
  name: string;
  modality: string;
  pattern: string | null;
  muscle_groups_json: string;
  secondary_muscles_json: string;
  load_kind: string | null;
  resolved_from: string;
  note: string | null;
}

interface WorkoutSetRow {
  workout_exercise_id: number;
  set_index: number;
  set_type: string;
  reps: number | null;
  weight_kg: number | null;
  effective_weight_kg: number | null;
  raw_weight: number | null;
  raw_unit: string | null;
  per_side: number;
  rpe: number | null;
  rir: number | null;
  duration_min: number | null;
  distance_km: number | null;
  speed_kmh: number | null;
  pace_min_per_km: number | null;
  incline_pct: number | null;
  watts: number | null;
  avg_hr_bpm: number | null;
  reported_kcal: number | null;
  estimated_kcal: number | null;
  kcal_method: string | null;
  est_1rm_kg: number | null;
  tonnage_kg: number | null;
}

interface CheckinRow {
  id: string;
  date: string;
  energy: number | null;
  soreness: number | null;
  mood: string | null;
  tags_json: string;
  note: string | null;
  created_at: string;
}

interface MeasureRow {
  id: string;
  date: string;
  source: string;
  weight_kg: number | null;
  smm_kg: number | null;
  body_fat_pct: number | null;
  visceral_fat: number | null;
  waist_cm: number | null;
  shoulder_cm: number | null;
  chest_cm: number | null;
  arm_cm: number | null;
  rhr_bpm: number | null;
  labs_json: string | null;
  note: string | null;
  created_at: string;
}

interface ExerciseHistoryViewRow {
  date: string;
  workout_id: string;
  exercise_id: string | null;
  name: string;
  modality: string;
  pattern: string | null;
  muscle_groups_json: string;
  working_sets: number;
  total_reps: number;
  top_weight_kg: number | null;
  max_est_1rm_kg: number | null;
  tonnage_kg: number;
  avg_rpe: number | null;
  cardio_min: number;
  cardio_km: number;
  avg_speed_kmh: number | null;
  estimated_kcal: number;
}

// --- JSON helpers ---

function parseStringArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function parseLabs(raw: string | null): Record<string, number | string> | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (isObject(parsed) && Object.keys(parsed).length > 0) {
      return parsed as Record<string, number | string>;
    }
  } catch {
    // ignore
  }
  return undefined;
}

function emptyTrainingProfile(): TrainingProfile {
  return {
    equipment: [],
    sessionMinutes: null,
    experienceLevel: null,
    focus: null,
    constraints: [],
    notes: null,
    updatedAt: null,
  };
}

function rowToTrainingProfile(r: TrainingProfileRow | null): TrainingProfile {
  if (!r) return emptyTrainingProfile();
  return {
    equipment: parseStringArray(r.equipment_json),
    sessionMinutes: r.session_minutes,
    experienceLevel:
      r.experience_level && (EXPERIENCE_LEVELS as readonly string[]).includes(r.experience_level)
        ? (r.experience_level as ExperienceLevel)
        : null,
    focus:
      r.focus && (TRAINING_FOCUSES as readonly string[]).includes(r.focus)
        ? (r.focus as TrainingFocus)
        : null,
    constraints: parseStringArray(r.constraints_json),
    notes: r.notes,
    updatedAt: r.updated_at,
  };
}

function rowToCheckin(r: CheckinRow): CheckinEvent {
  return {
    kind: "checkin",
    id: r.id,
    date: r.date,
    ...(r.energy !== null ? { energy: round1(r.energy) } : {}),
    ...(r.soreness !== null ? { soreness: round1(r.soreness) } : {}),
    ...(r.mood ? { mood: r.mood } : {}),
    tags: parseStringArray(r.tags_json),
    ...(r.note ? { note: r.note } : {}),
    createdAt: r.created_at,
  };
}

function rowToMeasure(r: MeasureRow): BodyMeasurement {
  const source: BodyMeasureSource = (BODY_MEASURE_SOURCES as readonly string[]).includes(r.source)
    ? (r.source as BodyMeasureSource)
    : "other";
  const labs = parseLabs(r.labs_json);
  return {
    kind: "measure",
    id: r.id,
    date: r.date,
    source,
    ...(r.weight_kg !== null ? { weightKg: round2(r.weight_kg) } : {}),
    ...(r.smm_kg !== null ? { smmKg: round2(r.smm_kg) } : {}),
    ...(r.body_fat_pct !== null ? { bodyFatPct: round2(r.body_fat_pct) } : {}),
    ...(r.visceral_fat !== null ? { visceralFat: round2(r.visceral_fat) } : {}),
    ...(r.waist_cm !== null ? { waistCm: round2(r.waist_cm) } : {}),
    ...(r.shoulder_cm !== null ? { shoulderCm: round2(r.shoulder_cm) } : {}),
    ...(r.chest_cm !== null ? { chestCm: round2(r.chest_cm) } : {}),
    ...(r.arm_cm !== null ? { armCm: round2(r.arm_cm) } : {}),
    ...(r.rhr_bpm !== null ? { rhrBpm: round2(r.rhr_bpm) } : {}),
    ...(labs ? { labs } : {}),
    ...(r.note ? { note: r.note } : {}),
    createdAt: r.created_at,
  };
}

function computeWorkoutStats(
  exercises: readonly ResolvedExerciseEntry[],
  reportedKcal?: number,
): WorkoutStats {
  let workingSets = 0;
  let warmupSets = 0;
  let totalReps = 0;
  let tonnageKg = 0;
  let cardioMin = 0;
  let cardioKm = 0;
  let estKcalSum = 0;
  let hasEstKcal = false;
  let repKcalSum = 0;
  let hasRepKcal = false;
  const setsByMuscleGroup: Record<string, number> = {};
  const setsByPattern: Record<string, number> = {};

  for (const ex of exercises) {
    const isCardio = ex.modality === "cardio" || ex.modality === "sport";
    for (const s of ex.sets) {
      if (s.reportedKcal !== undefined) {
        repKcalSum += s.reportedKcal;
        hasRepKcal = true;
      } else if (s.estimatedKcal !== undefined) {
        estKcalSum += s.estimatedKcal;
        hasEstKcal = true;
      }

      if (s.setType === "warmup") {
        warmupSets += 1;
        continue;
      }

      if (isCardio) {
        cardioMin += s.durationMin ?? 0;
        cardioKm += s.distanceKm ?? 0;
        const pat = ex.pattern ?? "cardio";
        setsByPattern[pat] = (setsByPattern[pat] ?? 0) + 1;
      } else if (ex.modality === "strength") {
        workingSets += 1;
        totalReps += s.reps ?? 0;
        tonnageKg += s.tonnageKg ?? 0;
        for (const mg of ex.muscleGroups) {
          setsByMuscleGroup[mg] = (setsByMuscleGroup[mg] ?? 0) + 1;
        }
        if (ex.pattern) {
          setsByPattern[ex.pattern] = (setsByPattern[ex.pattern] ?? 0) + 1;
        }
      }
    }
  }

  return {
    workingSets,
    warmupSets,
    totalReps,
    tonnageKg: round1(tonnageKg),
    cardioMin: round1(cardioMin),
    cardioKm: round2(cardioKm),
    estimatedKcal: hasEstKcal ? Math.round(estKcalSum) : null,
    reportedKcal: reportedKcal !== undefined ? Math.round(reportedKcal) : hasRepKcal ? Math.round(repKcalSum) : null,
    setsByMuscleGroup,
    setsByPattern,
  };
}

function hydrateWorkouts(
  db: Parameters<Parameters<typeof withPartnerDb>[1]>[0],
  workoutRows: readonly WorkoutRow[],
): WorkoutEvent[] {
  if (workoutRows.length === 0) return [];
  const ids = workoutRows.map((w) => w.id);
  const placeholders = ids.map(() => "?").join(",");
  const exRows = db
    .query(`SELECT * FROM workout_exercises WHERE workout_id IN (${placeholders}) ORDER BY workout_id, seq`)
    .all(...ids) as WorkoutExerciseRow[];

  const exByWorkout = new Map<string, WorkoutExerciseRow[]>();
  const exIds: number[] = [];
  for (const ex of exRows) {
    exIds.push(ex.id);
    const list = exByWorkout.get(ex.workout_id) ?? [];
    list.push(ex);
    exByWorkout.set(ex.workout_id, list);
  }

  const setsByEx = new Map<number, WorkoutSetRow[]>();
  if (exIds.length > 0) {
    const sPlaceholders = exIds.map(() => "?").join(",");
    const setRows = db
      .query(
        `SELECT * FROM workout_sets WHERE workout_exercise_id IN (${sPlaceholders}) ORDER BY workout_exercise_id, set_index`,
      )
      .all(...exIds) as WorkoutSetRow[];
    for (const s of setRows) {
      const list = setsByEx.get(s.workout_exercise_id) ?? [];
      list.push(s);
      setsByEx.set(s.workout_exercise_id, list);
    }
  }

  return workoutRows.map((w) => {
    const wExRows = exByWorkout.get(w.id) ?? [];
    const exercises: ResolvedExerciseEntry[] = wExRows.map((ex) => {
      const sRows = setsByEx.get(ex.id) ?? [];
      const sets: ResolvedExerciseSet[] = sRows.map((s) => ({
        setIndex: s.set_index,
        setType: (SET_TYPES as readonly string[]).includes(s.set_type) ? (s.set_type as SetType) : "working",
        ...(s.reps !== null ? { reps: s.reps } : {}),
        ...(s.weight_kg !== null ? { weightKg: s.weight_kg } : {}),
        ...(s.effective_weight_kg !== null ? { effectiveWeightKg: s.effective_weight_kg } : {}),
        ...(s.raw_weight !== null ? { rawWeight: s.raw_weight } : {}),
        ...(s.raw_unit === "kg" || s.raw_unit === "lb" ? { rawUnit: s.raw_unit } : {}),
        perSide: s.per_side === 1,
        ...(s.rpe !== null ? { rpe: s.rpe } : {}),
        ...(s.rir !== null ? { rir: s.rir } : {}),
        ...(s.duration_min !== null ? { durationMin: s.duration_min } : {}),
        ...(s.distance_km !== null ? { distanceKm: s.distance_km } : {}),
        ...(s.speed_kmh !== null ? { speedKmh: s.speed_kmh } : {}),
        ...(s.pace_min_per_km !== null ? { paceMinPerKm: s.pace_min_per_km } : {}),
        ...(s.incline_pct !== null ? { inclinePct: s.incline_pct } : {}),
        ...(s.watts !== null ? { watts: s.watts } : {}),
        ...(s.avg_hr_bpm !== null ? { avgHrBpm: s.avg_hr_bpm } : {}),
        ...(s.reported_kcal !== null ? { reportedKcal: s.reported_kcal } : {}),
        ...(s.estimated_kcal !== null ? { estimatedKcal: s.estimated_kcal } : {}),
        ...(s.kcal_method ? { kcalMethod: s.kcal_method } : {}),
        est1RmKg: s.est_1rm_kg,
        tonnageKg: s.tonnage_kg,
      }));
      return {
        seq: ex.seq,
        ...(ex.exercise_id ? { exerciseId: ex.exercise_id } : {}),
        name: ex.name,
        modality: ex.modality as ResolvedExerciseEntry["modality"],
        ...(ex.pattern ? { pattern: ex.pattern } : {}),
        muscleGroups: parseStringArray(ex.muscle_groups_json),
        secondaryMuscles: parseStringArray(ex.secondary_muscles_json),
        ...(ex.load_kind ? { loadKind: ex.load_kind } : {}),
        resolvedFrom: ex.resolved_from === "catalog" ? "catalog" : "custom",
        ...(ex.note ? { note: ex.note } : {}),
        sets,
      };
    });

    const source: WorkoutSource = (WORKOUT_SOURCES as readonly string[]).includes(w.source)
      ? (w.source as WorkoutSource)
      : "voice";
    const stats = exercises.length > 0 ? computeWorkoutStats(exercises, w.reported_kcal ?? undefined) : undefined;

    return {
      kind: "workout",
      id: w.id,
      date: w.date,
      summary: w.summary,
      ...(w.duration_min !== null ? { durationMin: w.duration_min } : {}),
      ...(w.rpe !== null ? { rpe: round1(w.rpe) } : {}),
      source,
      ...(w.external_id ? { externalId: w.external_id } : {}),
      ...(w.avg_hr_bpm !== null ? { avgHrBpm: w.avg_hr_bpm } : {}),
      ...(w.reported_kcal !== null ? { reportedKcal: w.reported_kcal } : {}),
      ...(w.estimated_kcal !== null ? { estimatedKcal: w.estimated_kcal } : {}),
      ...(w.kcal_precision === "device" || w.kcal_precision === "estimated"
        ? { kcalPrecision: w.kcal_precision }
        : {}),
      tags: parseStringArray(w.tags_json),
      ...(w.note ? { note: w.note } : {}),
      createdAt: w.created_at,
      ...(exercises.length > 0 ? { exercises } : {}),
      ...(stats ? { stats } : {}),
    };
  });
}

// --- Training Profile ---

export async function loadTrainingProfile(root?: string): Promise<TrainingProfile> {
  return withPartnerDb(root, (db) => {
    const row = db.query("SELECT * FROM training_profile WHERE id = 1").get() as TrainingProfileRow | null;
    return rowToTrainingProfile(row);
  });
}

export interface TrainingProfilePatch {
  equipment?: readonly string[];
  sessionMinutes?: number | null;
  experienceLevel?: ExperienceLevel | null;
  focus?: TrainingFocus | null;
  constraints?: readonly string[];
  notes?: string | null;
}

export async function saveTrainingProfile(
  patch: TrainingProfilePatch,
  root?: string,
): Promise<TrainingProfile> {
  const now = new Date().toISOString();
  return withPartnerDb(root, (db) => {
    const curRow = db.query("SELECT * FROM training_profile WHERE id = 1").get() as TrainingProfileRow | null;
    const cur = rowToTrainingProfile(curRow);

    const next: TrainingProfile = {
      equipment: patch.equipment !== undefined ? normalizeTags(patch.equipment) : cur.equipment,
      sessionMinutes:
        patch.sessionMinutes !== undefined
          ? patch.sessionMinutes !== null && Number.isFinite(patch.sessionMinutes) && patch.sessionMinutes > 0
            ? Math.round(patch.sessionMinutes)
            : null
          : cur.sessionMinutes,
      experienceLevel: patch.experienceLevel !== undefined ? patch.experienceLevel : cur.experienceLevel,
      focus: patch.focus !== undefined ? patch.focus : cur.focus,
      constraints: patch.constraints !== undefined ? normalizeTags(patch.constraints) : cur.constraints,
      notes:
        patch.notes !== undefined ? (patch.notes?.trim() ? patch.notes.trim() : null) : cur.notes,
      updatedAt: now,
    };

    db.prepare(`
      INSERT OR REPLACE INTO training_profile (
        id, equipment_json, session_minutes, experience_level, focus, constraints_json, notes, updated_at
      ) VALUES (1, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      JSON.stringify(next.equipment),
      next.sessionMinutes,
      next.experienceLevel,
      next.focus,
      JSON.stringify(next.constraints),
      next.notes,
      now,
    );
    return next;
  });
}

// --- Core Queries ---

export function hasWorkoutOnDate(date: string, root?: string): boolean {
  return withPartnerDb(root, (db) => {
    return db.query("SELECT 1 FROM workouts WHERE date = ? LIMIT 1").get(date) !== null;
  });
}

export async function loadBodyEvents(root?: string): Promise<BodyEvent[]> {
  return withPartnerDb(root, (db) => {
    const wRows = db.query("SELECT * FROM workouts ORDER BY date, created_at").all() as WorkoutRow[];
    const cRows = db.query("SELECT * FROM checkins ORDER BY date, created_at").all() as CheckinRow[];
    const mRows = db.query("SELECT * FROM measurements ORDER BY date, created_at").all() as MeasureRow[];

    const out: BodyEvent[] = [
      ...hydrateWorkouts(db, wRows),
      ...cRows.map(rowToCheckin),
      ...mRows.map(rowToMeasure),
    ];
    out.sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
    return out;
  });
}

// --- Exercise Resolution & Workout Logging ---

function normalizeSetType(raw: string | undefined): SetType {
  if (raw && (SET_TYPES as readonly string[]).includes(raw)) return raw as SetType;
  return "working";
}

function expandExerciseEntry(
  input: ExerciseEntryInput,
  seq: number,
  bodyWeightKg: number | null,
): ResolvedExerciseEntry {
  const lookup = (input.exerciseId ?? input.name ?? "").trim();
  const catalog: ExerciseCatalogItem | null = lookup ? findExercise(lookup) : null;

  const name = catalog
    ? input.name?.trim() || catalog.zh
    : input.name?.trim() || input.exerciseId?.trim() || `exercise_${seq + 1}`;
  const modality: ResolvedExerciseEntry["modality"] =
    input.modality ?? catalog?.modality ?? (input.durationMin && !input.reps ? "cardio" : "strength");
  const pattern = input.pattern?.trim().toLowerCase() || catalog?.pattern || undefined;
  const muscleGroups =
    input.muscleGroups && input.muscleGroups.length > 0
      ? normalizeTags(input.muscleGroups)
      : catalog
        ? [...catalog.muscleGroups]
        : modality === "cardio" || modality === "sport"
          ? ["cardio"]
          : [];
  const secondaryMuscles =
    input.secondaryMuscles && input.secondaryMuscles.length > 0
      ? normalizeTags(input.secondaryMuscles)
      : catalog
        ? [...catalog.secondaryMuscles]
        : [];
  const loadKind = input.loadKind?.trim().toLowerCase() || catalog?.loadKind || undefined;

  const isCardio = modality === "cardio" || modality === "sport";
  const rawSetList: ExerciseSetInput[] = [];

  if (Array.isArray(input.sets) && input.sets.length > 0) {
    for (const s of input.sets) {
      const repeat = Math.max(1, Math.min(50, Math.round(s.count ?? s.setCount ?? 1)));
      for (let i = 0; i < repeat; i++) {
        rawSetList.push({
          ...s,
          unit: s.unit ?? input.unit,
          perSide: s.perSide ?? input.perSide,
          rpe: s.rpe ?? input.rpe,
          rir: s.rir ?? input.rir,
          inclinePct: s.inclinePct ?? input.inclinePct,
          watts: s.watts ?? input.watts,
          avgHrBpm: s.avgHrBpm ?? input.avgHrBpm,
        });
      }
    }
  } else {
    const hasShorthand =
      input.setCount !== undefined ||
      input.reps !== undefined ||
      input.weight !== undefined ||
      input.weightKg !== undefined ||
      input.weightLb !== undefined ||
      input.durationMin !== undefined ||
      input.distanceKm !== undefined ||
      input.distanceMi !== undefined ||
      input.speedKmh !== undefined ||
      input.speedMph !== undefined ||
      input.paceMinPerKm !== undefined ||
      input.paceMinPerMi !== undefined ||
      input.watts !== undefined ||
      input.reportedKcal !== undefined;

    if (hasShorthand) {
      const repeat = Math.max(1, Math.min(50, Math.round(input.setCount ?? 1)));
      for (let i = 0; i < repeat; i++) {
        rawSetList.push({
          reps: input.reps,
          weight: input.weight,
          unit: input.unit,
          weightKg: input.weightKg,
          weightLb: input.weightLb,
          perSide: input.perSide,
          rpe: input.rpe,
          rir: input.rir,
          durationMin: input.durationMin,
          distanceKm: input.distanceKm,
          distanceMi: input.distanceMi,
          speedKmh: input.speedKmh,
          speedMph: input.speedMph,
          paceMinPerKm: input.paceMinPerKm,
          paceMinPerMi: input.paceMinPerMi,
          inclinePct: input.inclinePct,
          watts: input.watts,
          avgHrBpm: input.avgHrBpm,
          reportedKcal: input.reportedKcal,
        });
      }
    }
  }

  const sets: ResolvedExerciseSet[] = rawSetList.map((s, idx) => {
    const setType = normalizeSetType(s.setType);
    if (isCardio) {
      const cardio = resolveCardioMetrics(
        {
          durationMin: s.durationMin,
          distanceKm: s.distanceKm,
          distanceMi: s.distanceMi,
          speedKmh: s.speedKmh,
          speedMph: s.speedMph,
          paceMinPerKm: s.paceMinPerKm,
          paceMinPerMi: s.paceMinPerMi,
          inclinePct: s.inclinePct,
          watts: s.watts,
          avgHrBpm: s.avgHrBpm,
          reportedKcal: s.reportedKcal,
          rpe: s.rpe,
        },
        catalog,
        bodyWeightKg,
      );
      return {
        setIndex: idx,
        setType,
        perSide: false,
        ...(s.rpe !== undefined ? { rpe: round1(s.rpe) } : {}),
        ...(s.rir !== undefined ? { rir: round1(s.rir) } : {}),
        ...(cardio.durationMin !== undefined ? { durationMin: cardio.durationMin } : {}),
        ...(cardio.distanceKm !== undefined ? { distanceKm: cardio.distanceKm } : {}),
        ...(cardio.speedKmh !== undefined ? { speedKmh: cardio.speedKmh } : {}),
        ...(cardio.paceMinPerKm !== undefined ? { paceMinPerKm: cardio.paceMinPerKm } : {}),
        ...(cardio.inclinePct !== undefined ? { inclinePct: cardio.inclinePct } : {}),
        ...(cardio.watts !== undefined ? { watts: cardio.watts } : {}),
        ...(cardio.avgHrBpm !== undefined ? { avgHrBpm: cardio.avgHrBpm } : {}),
        ...(cardio.reportedKcal !== undefined ? { reportedKcal: cardio.reportedKcal } : {}),
        ...(cardio.estimatedKcal !== undefined ? { estimatedKcal: cardio.estimatedKcal } : {}),
        ...(cardio.kcalMethod ? { kcalMethod: cardio.kcalMethod } : {}),
        est1RmKg: null,
        tonnageKg: null,
      };
    }

    const norm = normalizeStrengthSet({
      setType,
      reps: s.reps,
      weight: s.weight,
      unit: s.unit,
      weightKg: s.weightKg,
      weightLb: s.weightLb,
      perSide: s.perSide,
      rpe: s.rpe,
      rir: s.rir,
    });
    const durMin =
      typeof s.durationMin === "number" && Number.isFinite(s.durationMin) && s.durationMin > 0
        ? round1(s.durationMin)
        : undefined;
    return {
      setIndex: idx,
      setType,
      ...(norm.reps !== undefined ? { reps: norm.reps } : {}),
      ...(norm.weightKg !== undefined ? { weightKg: norm.weightKg } : {}),
      ...(norm.effectiveWeightKg !== undefined ? { effectiveWeightKg: norm.effectiveWeightKg } : {}),
      ...(norm.rawWeight !== undefined ? { rawWeight: norm.rawWeight } : {}),
      ...(norm.rawUnit ? { rawUnit: norm.rawUnit } : {}),
      perSide: norm.perSide,
      ...(norm.rpe !== undefined ? { rpe: norm.rpe } : {}),
      ...(norm.rir !== undefined ? { rir: norm.rir } : {}),
      ...(durMin !== undefined ? { durationMin: durMin } : {}),
      ...(s.reportedKcal !== undefined ? { reportedKcal: Math.round(s.reportedKcal) } : {}),
      est1RmKg: norm.est1RmKg,
      tonnageKg: norm.tonnageKg,
    };
  });

  return {
    seq,
    ...(catalog ? { exerciseId: catalog.id } : {}),
    name,
    modality,
    ...(pattern ? { pattern } : {}),
    muscleGroups,
    secondaryMuscles,
    ...(loadKind ? { loadKind } : {}),
    resolvedFrom: catalog ? "catalog" : "custom",
    ...(input.note?.trim() ? { note: input.note.trim() } : {}),
    sets,
  };
}

function buildAutoSummary(exercises: readonly ResolvedExerciseEntry[]): string {
  const parts: string[] = [];
  for (const ex of exercises.slice(0, 4)) {
    const working = ex.sets.filter((s) => s.setType !== "warmup");
    if (ex.modality === "cardio" || ex.modality === "sport") {
      const dur = round1(working.reduce((sum, s) => sum + (s.durationMin ?? 0), 0));
      const km = round2(working.reduce((sum, s) => sum + (s.distanceKm ?? 0), 0));
      const bits: string[] = [];
      if (dur > 0) bits.push(`${dur}min`);
      if (km > 0) bits.push(`${km}km`);
      parts.push(bits.length ? `${ex.name} ${bits.join("/")}` : ex.name);
      continue;
    }
    const maxW = working.reduce<number | null>(
      (m, s) => (s.weightKg !== undefined ? (m === null ? s.weightKg : Math.max(m, s.weightKg)) : m),
      null,
    );
    const setsCount = working.length;
    const firstReps = working[0]?.reps;
    if (maxW !== null && setsCount > 0 && firstReps !== undefined) {
      parts.push(`${ex.name} ${maxW}kg×${setsCount}×${firstReps}`);
    } else if (setsCount > 0 && firstReps !== undefined) {
      parts.push(`${ex.name} ${setsCount}×${firstReps}`);
    } else {
      parts.push(ex.name);
    }
  }
  if (exercises.length > 4) parts.push(`+${exercises.length - 4}`);
  return parts.join(", ") || "workout";
}

function computeExerciseMetrics(ex: ResolvedExerciseEntry): {
  topWeightKg: number | null;
  est1RmKg: number | null;
  tonnageKg: number;
  totalReps: number;
  bestPaceMinPerKm: number | null;
} {
  const working = ex.sets.filter((s) => s.setType !== "warmup");
  let topWeightKg: number | null = null;
  let est1RmKg: number | null = null;
  let tonnageKg = 0;
  let totalReps = 0;
  let bestPaceMinPerKm: number | null = null;

  for (const s of working) {
    if (s.weightKg !== undefined) {
      topWeightKg = topWeightKg === null ? s.weightKg : Math.max(topWeightKg, s.weightKg);
    }
    if (s.est1RmKg !== null) {
      est1RmKg = est1RmKg === null ? s.est1RmKg : Math.max(est1RmKg, s.est1RmKg);
    }
    tonnageKg += s.tonnageKg ?? 0;
    totalReps += s.reps ?? 0;
    if (s.paceMinPerKm !== undefined && s.paceMinPerKm > 0) {
      bestPaceMinPerKm =
        bestPaceMinPerKm === null ? s.paceMinPerKm : Math.min(bestPaceMinPerKm, s.paceMinPerKm);
    }
  }

  return {
    topWeightKg,
    est1RmKg,
    tonnageKg: round1(tonnageKg),
    totalReps,
    bestPaceMinPerKm,
  };
}

export interface LogWorkoutInput {
  date?: string;
  summary?: string;
  durationMin?: number;
  rpe?: number;
  source?: WorkoutSource;
  externalId?: string;
  avgHrBpm?: number;
  reportedKcal?: number;
  tags?: readonly string[];
  note?: string;
  exercises?: readonly ExerciseEntryInput[];
}

export async function logWorkout(
  input: LogWorkoutInput,
  root?: string,
): Promise<WorkoutEvent> {
  const health = await loadHealthProfile(root);
  const bodyWeightKg = health?.weightKg ?? null;
  const date = input.date ?? localDate();
  const source: WorkoutSource =
    input.source && WORKOUT_SOURCES.includes(input.source) ? input.source : "voice";

  const exercises = (input.exercises ?? []).map((ex, seq) =>
    expandExerciseEntry(ex, seq, bodyWeightKg),
  );
  const summary = (input.summary?.trim() || (exercises.length > 0 ? buildAutoSummary(exercises) : "")).trim();
  if (!summary) {
    throw new Error("Workout summary cannot be empty (provide --summary or exercises in --file).");
  }

  const stats = exercises.length > 0 ? computeWorkoutStats(exercises, input.reportedKcal) : undefined;
  const derivedDurationMin =
    typeof input.durationMin === "number" && Number.isFinite(input.durationMin) && input.durationMin > 0
      ? round1(input.durationMin)
      : stats && stats.cardioMin > 0 && exercises.every((e) => e.modality === "cardio" || e.modality === "sport")
        ? stats.cardioMin
        : undefined;

  const reportedKcal =
    typeof input.reportedKcal === "number" && Number.isFinite(input.reportedKcal) && input.reportedKcal > 0
      ? Math.round(input.reportedKcal)
      : stats?.reportedKcal ?? undefined;
  const estimatedKcal = stats?.estimatedKcal ?? undefined;
  const kcalPrecision: WorkoutEvent["kcalPrecision"] =
    reportedKcal !== undefined ? "device" : estimatedKcal !== undefined ? "estimated" : undefined;

  const id = generateId("wk");
  const createdAt = new Date().toISOString();
  const tags = normalizeTags(input.tags);
  const externalId = input.externalId?.trim() || undefined;
  const rpe = typeof input.rpe === "number" && Number.isFinite(input.rpe) ? round1(input.rpe) : undefined;
  const avgHrBpm =
    typeof input.avgHrBpm === "number" && Number.isFinite(input.avgHrBpm) && input.avgHrBpm > 0
      ? round1(input.avgHrBpm)
      : undefined;
  const note = input.note?.trim() || undefined;

  const progression = withPartnerDb(root, (db) => {
    if (externalId) {
      const dup = db.query("SELECT id FROM workouts WHERE external_id = ? LIMIT 1").get(externalId);
      if (dup) {
        throw new Error(`Workout with externalId "${externalId}" already exists.`);
      }
    }

    // Compute progression & PRs against existing history BEFORE inserting this workout.
    const progList: ExerciseProgressionDelta[] = [];
    for (const ex of exercises) {
      const key = ex.exerciseId ?? ex.name.trim().toLowerCase();
      const cur = computeExerciseMetrics(ex);
      const priorRows = ex.exerciseId
        ? (db
            .query(
              `SELECT * FROM v_exercise_history
               WHERE exercise_id = ? AND date <= ?
               ORDER BY date, workout_id`,
            )
            .all(ex.exerciseId, date) as ExerciseHistoryViewRow[])
        : (db
            .query(
              `SELECT * FROM v_exercise_history
               WHERE lower(trim(name)) = ? AND date <= ?
               ORDER BY date, workout_id`,
            )
            .all(key, date) as ExerciseHistoryViewRow[]);

      const last = priorRows.at(-1) ?? null;
      const lastPace =
        last && last.avg_speed_kmh && last.avg_speed_kmh > 0 ? round2(60 / last.avg_speed_kmh) : null;

      const prs: ExercisePrFlag[] = [];
      if (priorRows.length > 0) {
        const prevMaxWeight = priorRows.reduce<number | null>(
          (m, r) => (r.top_weight_kg !== null ? (m === null ? r.top_weight_kg : Math.max(m, r.top_weight_kg)) : m),
          null,
        );
        const prevMaxE1rm = priorRows.reduce<number | null>(
          (m, r) => (r.max_est_1rm_kg !== null ? (m === null ? r.max_est_1rm_kg : Math.max(m, r.max_est_1rm_kg)) : m),
          null,
        );
        const prevMaxVol = priorRows.reduce((m, r) => Math.max(m, r.tonnage_kg), 0);
        const prevMaxReps = priorRows.reduce((m, r) => Math.max(m, r.total_reps), 0);
        const prevBestPace = priorRows.reduce<number | null>((m, r) => {
          if (!r.avg_speed_kmh || r.avg_speed_kmh <= 0) return m;
          const p = 60 / r.avg_speed_kmh;
          return m === null ? p : Math.min(m, p);
        }, null);

        if (cur.topWeightKg !== null && prevMaxWeight !== null && cur.topWeightKg > prevMaxWeight) {
          prs.push("weight_pr");
        }
        if (cur.est1RmKg !== null && prevMaxE1rm !== null && cur.est1RmKg > prevMaxE1rm) {
          prs.push("e1rm_pr");
        }
        if (cur.tonnageKg > 0 && cur.tonnageKg > prevMaxVol) {
          prs.push("volume_pr");
        }
        if (
          cur.totalReps > prevMaxReps &&
          (cur.topWeightKg === null || (prevMaxWeight !== null && cur.topWeightKg >= prevMaxWeight))
        ) {
          prs.push("reps_pr");
        }
        if (cur.bestPaceMinPerKm !== null && prevBestPace !== null && cur.bestPaceMinPerKm < prevBestPace - 0.02) {
          prs.push("pace_pr");
        }
      }

      progList.push({
        exerciseKey: key,
        name: ex.name,
        previousDate: last?.date ?? null,
        topWeightKg: cur.topWeightKg,
        est1RmKg: cur.est1RmKg,
        tonnageKg: cur.tonnageKg,
        totalReps: cur.totalReps,
        bestPaceMinPerKm: cur.bestPaceMinPerKm,
        deltaVsLast: last
          ? {
              topWeightKg:
                cur.topWeightKg !== null && last.top_weight_kg !== null
                  ? round2(cur.topWeightKg - last.top_weight_kg)
                  : null,
              est1RmKg:
                cur.est1RmKg !== null && last.max_est_1rm_kg !== null
                  ? round1(cur.est1RmKg - last.max_est_1rm_kg)
                  : null,
              tonnageKg: round1(cur.tonnageKg - last.tonnage_kg),
              bestPaceMinPerKm:
                cur.bestPaceMinPerKm !== null && lastPace !== null
                  ? round2(cur.bestPaceMinPerKm - lastPace)
                  : null,
            }
          : null,
        prs,
      });
    }

    const tx = db.transaction(() => {
      db.prepare(`
        INSERT INTO workouts (
          id, date, summary, duration_min, rpe, source, external_id, avg_hr_bpm,
          reported_kcal, estimated_kcal, kcal_precision, tags_json, note, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        date,
        summary,
        derivedDurationMin ?? null,
        rpe ?? null,
        source,
        externalId ?? null,
        avgHrBpm ?? null,
        reportedKcal ?? null,
        estimatedKcal ?? null,
        kcalPrecision ?? null,
        JSON.stringify(tags),
        note ?? null,
        createdAt,
      );

      const insertEx = db.prepare(`
        INSERT INTO workout_exercises (
          workout_id, seq, exercise_id, name, modality, pattern,
          muscle_groups_json, secondary_muscles_json, load_kind, resolved_from, note
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insertSet = db.prepare(`
        INSERT INTO workout_sets (
          workout_exercise_id, set_index, set_type, reps, weight_kg, effective_weight_kg,
          raw_weight, raw_unit, per_side, rpe, rir, duration_min, distance_km, speed_kmh,
          pace_min_per_km, incline_pct, watts, avg_hr_bpm, reported_kcal, estimated_kcal,
          kcal_method, est_1rm_kg, tonnage_kg
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const ex of exercises) {
        const exInfo = insertEx.run(
          id,
          ex.seq,
          ex.exerciseId ?? null,
          ex.name,
          ex.modality,
          ex.pattern ?? null,
          JSON.stringify(ex.muscleGroups),
          JSON.stringify(ex.secondaryMuscles),
          ex.loadKind ?? null,
          ex.resolvedFrom,
          ex.note ?? null,
        );
        const exRowId = Number(exInfo.lastInsertRowid);
        for (const s of ex.sets) {
          insertSet.run(
            exRowId,
            s.setIndex,
            s.setType,
            s.reps ?? null,
            s.weightKg ?? null,
            s.effectiveWeightKg ?? null,
            s.rawWeight ?? null,
            s.rawUnit ?? null,
            s.perSide ? 1 : 0,
            s.rpe ?? null,
            s.rir ?? null,
            s.durationMin ?? null,
            s.distanceKm ?? null,
            s.speedKmh ?? null,
            s.paceMinPerKm ?? null,
            s.inclinePct ?? null,
            s.watts ?? null,
            s.avgHrBpm ?? null,
            s.reportedKcal ?? null,
            s.estimatedKcal ?? null,
            s.kcalMethod ?? null,
            s.est1RmKg,
            s.tonnageKg,
          );
        }
      }
    });
    tx();

    return progList;
  });

  return {
    kind: "workout",
    id,
    date,
    summary,
    ...(derivedDurationMin !== undefined ? { durationMin: derivedDurationMin } : {}),
    ...(rpe !== undefined ? { rpe } : {}),
    source,
    ...(externalId ? { externalId } : {}),
    ...(avgHrBpm !== undefined ? { avgHrBpm } : {}),
    ...(reportedKcal !== undefined ? { reportedKcal } : {}),
    ...(estimatedKcal !== undefined ? { estimatedKcal } : {}),
    ...(kcalPrecision ? { kcalPrecision } : {}),
    tags,
    ...(note ? { note } : {}),
    createdAt,
    ...(exercises.length > 0 ? { exercises } : {}),
    ...(stats ? { stats } : {}),
    ...(progression.length > 0 ? { progression } : {}),
  };
}

// --- Check-ins & Measurements ---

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
  withPartnerDb(root, (db) => {
    db.prepare(`
      INSERT INTO checkins (id, date, energy, soreness, mood, tags_json, note, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      event.id,
      event.date,
      event.energy ?? null,
      event.soreness ?? null,
      event.mood ?? null,
      JSON.stringify(event.tags),
      event.note ?? null,
      event.createdAt,
    );
  });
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

  withPartnerDb(root, (db) => {
    db.prepare(`
      INSERT INTO measurements (
        id, date, source, weight_kg, smm_kg, body_fat_pct, visceral_fat,
        waist_cm, shoulder_cm, chest_cm, arm_cm, rhr_bpm, labs_json, note, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      event.id,
      event.date,
      event.source,
      event.weightKg ?? null,
      event.smmKg ?? null,
      event.bodyFatPct ?? null,
      event.visceralFat ?? null,
      event.waistCm ?? null,
      event.shoulderCm ?? null,
      event.chestCm ?? null,
      event.armCm ?? null,
      event.rhrBpm ?? null,
      event.labs ? JSON.stringify(event.labs) : null,
      event.note ?? null,
      event.createdAt,
    );
  });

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

// --- Aggregation Helpers ---

function trendOfStrengthSeries(first: number | null, latest: number | null): ExerciseReviewProgress["trend"] {
  if (first === null || latest === null) return "insufficient_data";
  const diff = latest - first;
  const pct = first > 0 ? Math.abs(diff) / first : 0;
  if (diff >= 0.5 || (diff > 0 && pct >= 0.01)) return "progressing";
  if (diff <= -0.5 || (diff < 0 && pct >= 0.01)) return "declining";
  return "flat";
}

function trendOfCardioSpeed(firstSpeed: number | null, latestSpeed: number | null): ExerciseReviewProgress["trend"] {
  if (firstSpeed === null || latestSpeed === null) return "insufficient_data";
  const diff = latestSpeed - firstSpeed;
  if (diff >= 0.2) return "progressing";
  if (diff <= -0.2) return "declining";
  return "flat";
}

function aggregateWorkoutsWindow(workouts: readonly WorkoutEvent[]): {
  workoutCount: number;
  workingSets: number;
  totalReps: number;
  tonnageKg: number;
  cardioMin: number;
  cardioKm: number;
  estimatedKcal: number;
  setsByMuscleGroup: Record<string, number>;
  setsByPattern: Record<string, number>;
  whoAerobic: WhoAerobicSummary;
} {
  let workingSets = 0;
  let totalReps = 0;
  let tonnageKg = 0;
  let cardioMin = 0;
  let cardioKm = 0;
  let estimatedKcal = 0;
  let moderateMin = 0;
  let vigorousMin = 0;
  const strengthDateSet = new Set<string>();
  const setsByMuscleGroup: Record<string, number> = {};
  const setsByPattern: Record<string, number> = {};

  for (const w of workouts) {
    if (w.reportedKcal !== undefined) estimatedKcal += w.reportedKcal;
    else if (w.estimatedKcal !== undefined) estimatedKcal += w.estimatedKcal;

    const exList = w.exercises ?? [];
    let hasStrength = false;
    for (const ex of exList) {
      const isCardio = ex.modality === "cardio" || ex.modality === "sport";
      const cat = ex.exerciseId ? findExercise(ex.exerciseId) : findExercise(ex.name);
      for (const s of ex.sets) {
        if (s.setType === "warmup") continue;
        if (isCardio) {
          const dur = s.durationMin ?? 0;
          cardioMin += dur;
          cardioKm += s.distanceKm ?? 0;
          const pat = ex.pattern ?? "cardio";
          setsByPattern[pat] = (setsByPattern[pat] ?? 0) + 1;
          if (dur > 0) {
            const comp = resolveCardioCompendium(cat, {
              speedKmh: s.speedKmh,
              watts: s.watts,
              rpe: s.rpe ?? w.rpe,
            });
            const met = comp.met ?? (s.speedKmh !== undefined && s.speedKmh >= 8.0 ? 8.5 : undefined);
            if (
              (met !== undefined && met >= 6.0) ||
              (s.rpe ?? w.rpe ?? 0) >= 7 ||
              (cat?.id === "treadmill_run" && (s.speedKmh ?? 0) >= 8.0)
            ) {
              vigorousMin += dur;
            } else if (met === undefined || met >= 3.0) {
              moderateMin += dur;
            }
          }
        } else if (ex.modality === "strength") {
          hasStrength = true;
          workingSets += 1;
          totalReps += s.reps ?? 0;
          tonnageKg += s.tonnageKg ?? 0;
          for (const mg of ex.muscleGroups) {
            setsByMuscleGroup[mg] = (setsByMuscleGroup[mg] ?? 0) + 1;
          }
          if (ex.pattern) {
            setsByPattern[ex.pattern] = (setsByPattern[ex.pattern] ?? 0) + 1;
          }
        }
      }
    }
    if (hasStrength || (exList.length === 0 && !w.tags.includes("cardio"))) {
      strengthDateSet.add(w.date);
    }
  }

  return {
    workoutCount: workouts.length,
    workingSets,
    totalReps,
    tonnageKg: round1(tonnageKg),
    cardioMin: round1(cardioMin),
    cardioKm: round2(cardioKm),
    estimatedKcal: Math.round(estimatedKcal),
    setsByMuscleGroup,
    setsByPattern,
    whoAerobic: {
      moderateMin: round1(moderateMin),
      vigorousMin: round1(vigorousMin),
      equivalentModerateMin: Math.round(moderateMin + 2 * vigorousMin),
      strengthDays: strengthDateSet.size,
    },
  };
}

function buildExerciseProgressMap(
  workouts: readonly WorkoutEvent[],
): Map<string, { exerciseId: string | null; name: string; modality: string; pattern: string | null; points: Array<{ date: string; topWeightKg: number | null; est1RmKg: number | null; tonnageKg: number; avgRpe: number | null; cardioMin: number; speedKmh: number | null; paceMinPerKm: number | null }> }> {
  const map = new Map<
    string,
    {
      exerciseId: string | null;
      name: string;
      modality: string;
      pattern: string | null;
      points: Array<{
        date: string;
        topWeightKg: number | null;
        est1RmKg: number | null;
        tonnageKg: number;
        avgRpe: number | null;
        cardioMin: number;
        speedKmh: number | null;
        paceMinPerKm: number | null;
      }>;
    }
  >();

  for (const w of workouts) {
    for (const ex of w.exercises ?? []) {
      const key = ex.exerciseId ?? ex.name.trim().toLowerCase();
      let bucket = map.get(key);
      if (!bucket) {
        bucket = {
          exerciseId: ex.exerciseId ?? null,
          name: ex.name,
          modality: ex.modality,
          pattern: ex.pattern ?? null,
          points: [],
        };
        map.set(key, bucket);
      }
      const m = computeExerciseMetrics(ex);
      const working = ex.sets.filter((s) => s.setType !== "warmup");
      const rpes = working
        .map((s) => s.rpe ?? w.rpe)
        .filter((v): v is number => v !== undefined && Number.isFinite(v));
      const speeds = working
        .map((s) => s.speedKmh)
        .filter((v): v is number => v !== undefined && Number.isFinite(v));
      const cardioMin = round1(working.reduce((sum, s) => sum + (s.durationMin ?? 0), 0));

      bucket.name = ex.name;
      bucket.points.push({
        date: w.date,
        topWeightKg: m.topWeightKg,
        est1RmKg: m.est1RmKg,
        tonnageKg: m.tonnageKg,
        avgRpe: rpes.length > 0 ? round1(mean(rpes)!) : null,
        cardioMin,
        speedKmh: speeds.length > 0 ? round2(mean(speeds)!) : null,
        paceMinPerKm: m.bestPaceMinPerKm,
      });
    }
  }
  return map;
}

// --- Status Snapshot ---

export async function buildBodyStatus(
  refDate: string = localDate(),
  root?: string,
): Promise<BodyStatusSnapshot> {
  const start7d = addDays(refDate, -6);
  const prevStart7d = addDays(refDate, -13);
  const prevEnd7d = addDays(refDate, -7);
  const start28d = addDays(refDate, -27);

  return withPartnerDb(root, (db) => {
    const profileRow = db.query("SELECT * FROM training_profile WHERE id = 1").get() as TrainingProfileRow | null;
    const trainingProfile = rowToTrainingProfile(profileRow);

    const lastWRow = db
      .query("SELECT * FROM workouts WHERE date <= ? ORDER BY date DESC, created_at DESC LIMIT 1")
      .get(refDate) as WorkoutRow | null;
    const latestW = lastWRow ? hydrateWorkouts(db, [lastWRow])[0] ?? null : null;

    const lastCRow = db
      .query("SELECT * FROM checkins WHERE date <= ? ORDER BY date DESC, created_at DESC LIMIT 1")
      .get(refDate) as CheckinRow | null;
    const latestCheckin = lastCRow ? rowToCheckin(lastCRow) : null;

    const w28Rows = db
      .query("SELECT * FROM workouts WHERE date >= ? AND date <= ? ORDER BY date, created_at")
      .all(start28d, refDate) as WorkoutRow[];
    const w28 = hydrateWorkouts(db, w28Rows);

    const w7 = w28.filter((w) => w.date >= start7d && w.date <= refDate);
    const wPrev7 = w28.filter((w) => w.date >= prevStart7d && w.date <= prevEnd7d);

    const agg7 = aggregateWorkoutsWindow(w7);
    const aggPrev7 = aggregateWorkoutsWindow(wPrev7);
    const agg28 = aggregateWorkoutsWindow(w28);

    const trainedToday = w7.some((w) => w.date === refDate);
    const daysSinceLastWorkout = latestW ? daysBetween(latestW.date, refDate) : null;

    const latestMuscleGroups = latestW?.exercises
      ? [...new Set(latestW.exercises.flatMap((e) => e.muscleGroups))]
      : [];

    // Pattern coverage across last 28d (including most recent hit across all history if >28d)
    const lastHitByPattern = new Map<string, string>();
    const patternRows = db
      .query(
        `SELECT we.pattern AS pattern, MAX(w.date) AS last_date
         FROM workout_exercises we
         JOIN workouts w ON w.id = we.workout_id
         WHERE we.pattern IS NOT NULL AND w.date <= ?
         GROUP BY we.pattern`,
      )
      .all(refDate) as Array<{ pattern: string; last_date: string }>;
    for (const r of patternRows) lastHitByPattern.set(r.pattern, r.last_date);

    const weeklyPatternCoverage: PatternCoverageEntry[] = CORE_MOVEMENT_PATTERNS.map((pattern) => {
      const lastDate = lastHitByPattern.get(pattern) ?? null;
      return {
        pattern,
        sets7d: agg7.setsByPattern[pattern] ?? 0,
        sets28dWeeklyAvg: round1((agg28.setsByPattern[pattern] ?? 0) / 4),
        daysSinceLastHit: lastDate ? daysBetween(lastDate, refDate) : null,
        lastDate,
      };
    });

    const weeklyMuscleSets: Record<string, { sets7d: number; sets28dWeeklyAvg: number }> = {};
    for (const mg of MUSCLE_GROUPS) {
      if (mg === "cardio") continue;
      weeklyMuscleSets[mg] = {
        sets7d: agg7.setsByMuscleGroup[mg] ?? 0,
        sets28dWeeklyAvg: round1((agg28.setsByMuscleGroup[mg] ?? 0) / 4),
      };
    }

    const exMap = buildExerciseProgressMap(w28);
    const recentExercises: RecentExerciseSummary[] = [...exMap.entries()]
      .map(([exerciseKey, info]) => {
        const lastPt = info.points.at(-1)!;
        const firstPt = info.points[0]!;
        const isCardio = info.modality === "cardio" || info.modality === "sport";
        const bestEst1RmKg = info.points.reduce<number | null>(
          (m, p) => (p.est1RmKg !== null ? (m === null ? p.est1RmKg : Math.max(m, p.est1RmKg)) : m),
          null,
        );
        const trend =
          info.points.length < 2
            ? "insufficient_data"
            : isCardio
              ? trendOfCardioSpeed(firstPt.speedKmh, lastPt.speedKmh)
              : trendOfStrengthSeries(firstPt.est1RmKg ?? firstPt.topWeightKg, lastPt.est1RmKg ?? lastPt.topWeightKg);

        return {
          exerciseKey,
          exerciseId: info.exerciseId,
          name: info.name,
          modality: info.modality,
          pattern: info.pattern,
          lastDate: lastPt.date,
          lastTopWeightKg: lastPt.topWeightKg,
          lastEst1RmKg: lastPt.est1RmKg,
          lastTonnageKg: lastPt.tonnageKg,
          lastAvgRpe: lastPt.avgRpe,
          lastCardioMin: lastPt.cardioMin,
          lastSpeedKmh: lastPt.speedKmh,
          bestEst1RmKg,
          sessions28d: info.points.length,
          trend,
        };
      })
      .sort((a, b) => b.lastDate.localeCompare(a.lastDate) || b.sessions28d - a.sessions28d)
      .slice(0, 15);

    return {
      trainingProfile,
      trainedToday,
      daysSinceLastWorkout,
      latestWorkout: latestW
        ? {
            id: latestW.id,
            date: latestW.date,
            summary: latestW.summary,
            durationMin: latestW.durationMin ?? null,
            rpe: latestW.rpe ?? null,
            source: latestW.source ?? "voice",
            workingSets: latestW.stats?.workingSets ?? 0,
            tonnageKg: latestW.stats?.tonnageKg ?? 0,
            cardioMin: latestW.stats?.cardioMin ?? 0,
            muscleGroups: latestMuscleGroups,
          }
        : null,
      latestCheckin,
      rolling7d: {
        workoutCount: agg7.workoutCount,
        workingSets: agg7.workingSets,
        totalReps: agg7.totalReps,
        tonnageKg: agg7.tonnageKg,
        cardioMin: agg7.cardioMin,
        cardioKm: agg7.cardioKm,
        estimatedKcal: agg7.estimatedKcal,
        setsByMuscleGroup: agg7.setsByMuscleGroup,
        setsByPattern: agg7.setsByPattern,
        whoAerobic7d: agg7.whoAerobic,
        prev7d: {
          workoutCount: aggPrev7.workoutCount,
          workingSets: aggPrev7.workingSets,
          tonnageKg: aggPrev7.tonnageKg,
          cardioMin: aggPrev7.cardioMin,
          cardioKm: aggPrev7.cardioKm,
        },
        deltasVsPrev7d: {
          workoutCount: agg7.workoutCount - aggPrev7.workoutCount,
          workingSets: agg7.workingSets - aggPrev7.workingSets,
          tonnageKg: round1(agg7.tonnageKg - aggPrev7.tonnageKg),
          tonnagePct: aggPrev7.tonnageKg > 0 ? pctDelta(agg7.tonnageKg, aggPrev7.tonnageKg) : null,
          cardioMin: round1(agg7.cardioMin - aggPrev7.cardioMin),
        },
      },
      planningSignals: {
        weeklyPatternCoverage,
        weeklyMuscleSets,
        recentExercises,
      },
    };
  });
}

// --- Trends Query ---

function isoWeekKey(dateStr: string): { bucket: string; startDate: string; endDate: string } {
  const wd = isoWeekday(dateStr); // 1 (Mon) .. 7 (Sun)
  const mon = addDays(dateStr, -(wd - 1));
  const sun = addDays(mon, 6);
  const thu = addDays(mon, 3);
  const year = thu.slice(0, 4);
  const jan1 = `${year}-01-01`;
  const diffDays = daysBetween(jan1, thu) ?? 0;
  const weekNum = Math.floor(diffDays / 7) + 1;
  return {
    bucket: `${year}-W${String(weekNum).padStart(2, "0")}`,
    startDate: mon,
    endDate: sun,
  };
}

export async function loadTrainingTrends(
  opts: {
    groupBy?: "week" | "month";
    days?: number;
    refDate?: string;
    exercise?: string;
  },
  root?: string,
): Promise<
  | { mode: "exercise"; exerciseQuery: string; startDate: string; endDate: string; points: ExerciseHistoryPoint[] }
  | { mode: "bucket"; groupBy: "week" | "month"; startDate: string; endDate: string; buckets: WorkoutTrendBucket[] }
> {
  const refDate = opts.refDate ?? localDate();
  const days = Math.max(1, Math.round(opts.days ?? 90));
  const startDate = addDays(refDate, -(days - 1));

  return withPartnerDb(root, (db) => {
    if (opts.exercise?.trim()) {
      const q = opts.exercise.trim();
      const cat = findExercise(q);
      const qLower = q.toLowerCase();
      const rows = cat
        ? (db
            .query(
              `SELECT * FROM v_exercise_history
               WHERE date >= ? AND date <= ? AND (exercise_id = ? OR lower(name) LIKE ?)
               ORDER BY date, workout_id`,
            )
            .all(startDate, refDate, cat.id, `%${qLower}%`) as ExerciseHistoryViewRow[])
        : (db
            .query(
              `SELECT * FROM v_exercise_history
               WHERE date >= ? AND date <= ? AND (lower(name) LIKE ? OR lower(COALESCE(exercise_id,'')) LIKE ?)
               ORDER BY date, workout_id`,
            )
            .all(startDate, refDate, `%${qLower}%`, `%${qLower}%`) as ExerciseHistoryViewRow[]);

      return {
        mode: "exercise" as const,
        exerciseQuery: q,
        startDate,
        endDate: refDate,
        points: rows.map((r) => ({
          date: r.date,
          workoutId: r.workout_id,
          exerciseId: r.exercise_id,
          name: r.name,
          modality: r.modality,
          workingSets: r.working_sets,
          totalReps: r.total_reps,
          topWeightKg: r.top_weight_kg,
          maxEst1RmKg: r.max_est_1rm_kg,
          tonnageKg: r.tonnage_kg,
          avgRpe: r.avg_rpe,
          cardioMin: r.cardio_min,
          cardioKm: r.cardio_km,
          avgSpeedKmh: r.avg_speed_kmh,
          estimatedKcal: r.estimated_kcal,
        })),
      };
    }

    const groupBy = opts.groupBy === "month" ? "month" : "week";
    const wRows = db
      .query("SELECT * FROM workouts WHERE date >= ? AND date <= ? ORDER BY date, created_at")
      .all(startDate, refDate) as WorkoutRow[];
    const workouts = hydrateWorkouts(db, wRows);

    const bucketMap = new Map<string, { startDate: string; endDate: string; workouts: WorkoutEvent[] }>();
    for (const w of workouts) {
      let info: { bucket: string; startDate: string; endDate: string };
      if (groupBy === "month") {
        const ym = w.date.slice(0, 7);
        info = { bucket: ym, startDate: `${ym}-01`, endDate: w.date };
      } else {
        info = isoWeekKey(w.date);
      }
      const existing = bucketMap.get(info.bucket);
      if (existing) {
        if (w.date > existing.endDate) existing.endDate = w.date;
        existing.workouts.push(w);
      } else {
        bucketMap.set(info.bucket, { startDate: info.startDate, endDate: info.endDate, workouts: [w] });
      }
    }

    const buckets: WorkoutTrendBucket[] = [...bucketMap.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([bucket, data]) => {
        const agg = aggregateWorkoutsWindow(data.workouts);
        const rpes = data.workouts
          .map((w) => w.rpe)
          .filter((v): v is number => v !== undefined && Number.isFinite(v));
        return {
          bucket,
          startDate: data.startDate,
          endDate: data.endDate,
          workoutCount: agg.workoutCount,
          workingSets: agg.workingSets,
          tonnageKg: agg.tonnageKg,
          cardioMin: agg.cardioMin,
          cardioKm: agg.cardioKm,
          avgRpe: rpes.length > 0 ? round1(mean(rpes)!) : null,
          estimatedKcal: agg.estimatedKcal,
          setsByMuscleGroup: agg.setsByMuscleGroup,
        };
      });

    return {
      mode: "bucket" as const,
      groupBy,
      startDate,
      endDate: refDate,
      buckets,
    };
  });
}

// --- Body Summary (used by `body summary` & `review`) ---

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
  training: TrainingReviewStats;
}

export async function loadBodySummary(
  refDate: string = localDate(),
  days = 90,
  root?: string,
): Promise<BodySummary> {
  const windowDays = Math.max(1, Math.round(days));
  const start = addDays(refDate, -(windowDays - 1));
  const prevEnd = addDays(start, -1);
  const prevStart = addDays(prevEnd, -(windowDays - 1));

  return withPartnerDb(root, (db) => {
    const wRows = db
      .query("SELECT * FROM workouts WHERE date >= ? AND date <= ? ORDER BY date, created_at")
      .all(start, refDate) as WorkoutRow[];
    const prevWRows = db
      .query("SELECT * FROM workouts WHERE date >= ? AND date <= ? ORDER BY date, created_at")
      .all(prevStart, prevEnd) as WorkoutRow[];
    const cRows = db
      .query("SELECT * FROM checkins WHERE date >= ? AND date <= ? ORDER BY date, created_at")
      .all(start, refDate) as CheckinRow[];
    const allMRows = db
      .query("SELECT * FROM measurements WHERE date <= ? ORDER BY date, created_at")
      .all(refDate) as MeasureRow[];

    const workouts = hydrateWorkouts(db, wRows);
    const prevWorkouts = hydrateWorkouts(db, prevWRows);
    const checkins = cRows.map(rowToCheckin);
    const allMeasures = allMRows.map(rowToMeasure);
    const measuresInRange = allMeasures.filter((m) => m.date >= start);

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

    const aggCur = aggregateWorkoutsWindow(workouts);
    const aggPrev = aggregateWorkoutsWindow(prevWorkouts);

    const rpeDistribution: Record<string, number> = {};
    for (const w of workouts) {
      if (w.rpe === undefined) continue;
      const bucket = String(Math.round(w.rpe));
      rpeDistribution[bucket] = (rpeDistribution[bucket] ?? 0) + 1;
    }

    const exMap = buildExerciseProgressMap(workouts);
    const exerciseProgression: ExerciseReviewProgress[] = [...exMap.entries()].map(
      ([exerciseKey, info]) => {
        const first = info.points[0]!;
        const latest = info.points.at(-1)!;
        const isCardio = info.modality === "cardio" || info.modality === "sport";
        const firstW = first.topWeightKg;
        const latestW = latest.topWeightKg;
        const first1rm = first.est1RmKg;
        const latest1rm = latest.est1RmKg;
        const trend =
          info.points.length < 2
            ? "insufficient_data"
            : isCardio
              ? trendOfCardioSpeed(first.speedKmh, latest.speedKmh)
              : trendOfStrengthSeries(first1rm ?? firstW, latest1rm ?? latestW);

        return {
          exerciseKey,
          exerciseId: info.exerciseId,
          name: info.name,
          modality: info.modality,
          sessions: info.points.length,
          firstDate: first.date,
          latestDate: latest.date,
          firstTopWeightKg: firstW,
          latestTopWeightKg: latestW,
          weightDeltaKg: firstW !== null && latestW !== null ? round2(latestW - firstW) : null,
          firstEst1RmKg: first1rm,
          latestEst1RmKg: latest1rm,
          est1RmDeltaKg: first1rm !== null && latest1rm !== null ? round1(latest1rm - first1rm) : null,
          firstPaceMinPerKm: first.paceMinPerKm,
          latestPaceMinPerKm: latest.paceMinPerKm,
          trend,
        };
      },
    );

    const energies = checkins.map((c) => c.energy).filter((v): v is number => v !== undefined);
    const soreness = checkins.map((c) => c.soreness).filter((v): v is number => v !== undefined);

    const training: TrainingReviewStats = {
      workoutCount: aggCur.workoutCount,
      workingSets: aggCur.workingSets,
      totalReps: aggCur.totalReps,
      tonnageKg: aggCur.tonnageKg,
      cardioMin: aggCur.cardioMin,
      cardioKm: aggCur.cardioKm,
      estimatedKcal: aggCur.estimatedKcal,
      setsByMuscleGroup: aggCur.setsByMuscleGroup,
      setsByPattern: aggCur.setsByPattern,
      rpeDistribution,
      prevWindow: {
        startDate: prevStart,
        endDate: prevEnd,
        workoutCount: aggPrev.workoutCount,
        workingSets: aggPrev.workingSets,
        tonnageKg: aggPrev.tonnageKg,
        cardioMin: aggPrev.cardioMin,
        cardioKm: aggPrev.cardioKm,
      },
      deltasVsPrevWindow: {
        workoutCount: aggCur.workoutCount - aggPrev.workoutCount,
        workingSets: aggCur.workingSets - aggPrev.workingSets,
        tonnageKg: round1(aggCur.tonnageKg - aggPrev.tonnageKg),
        tonnagePct: aggPrev.tonnageKg > 0 ? pctDelta(aggCur.tonnageKg, aggPrev.tonnageKg) : null,
        cardioMin: round1(aggCur.cardioMin - aggPrev.cardioMin),
      },
      exerciseProgression,
      checkinAvg: {
        count: checkins.length,
        avgEnergy: energies.length > 0 ? round1(mean(energies)!) : null,
        avgSoreness: soreness.length > 0 ? round1(mean(soreness)!) : null,
      },
    };

    return {
      daysWindow: windowDays,
      workouts,
      workoutCount: workouts.length,
      checkins,
      latestBySource,
      deltas,
      training,
    };
  });
}

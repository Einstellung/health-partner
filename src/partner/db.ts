// Unified structured SQLite store (`health.db`) via native `bun:sqlite`.
// Zero external runtime dependencies. Auto-migrates legacy Partner v1 JSON/JSONL files once
// on first open without deleting them. Keeps `profile.json` and `cooking/` untouched.

import { Database, type SQLQueryBindings } from "bun:sqlite";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isObject } from "../shared/json";
import { dataDir, dbPath } from "../shared/store";

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS training_profile (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  equipment_json TEXT NOT NULL,
  session_minutes INTEGER,
  experience_level TEXT,
  focus TEXT,
  constraints_json TEXT NOT NULL,
  notes TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sleep_nights (
  date TEXT PRIMARY KEY,
  bedtime TEXT,
  waketime TEXT,
  duration_min INTEGER NOT NULL,
  score REAL,
  hr_bpm REAL,
  hrv_ms REAL,
  resp_rate REAL,
  snore_min REAL,
  sleep_debt_min REAL,
  deep_min INTEGER,
  rem_min INTEGER,
  light_min INTEGER,
  awake_min INTEGER,
  source TEXT NOT NULL,
  tags_json TEXT NOT NULL,
  exclude_from_baseline INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS intake_entries (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  time TEXT,
  slot TEXT NOT NULL,
  mode TEXT NOT NULL,
  precision TEXT NOT NULL,
  kcal INTEGER NOT NULL,
  protein REAL NOT NULL,
  fat REAL NOT NULL,
  carbs REAL NOT NULL,
  sodium INTEGER NOT NULL,
  items_json TEXT NOT NULL,
  tags_json TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_intake_date ON intake_entries(date, created_at);

CREATE TABLE IF NOT EXISTS favorites (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slot TEXT,
  mode TEXT NOT NULL,
  kcal INTEGER NOT NULL,
  protein REAL NOT NULL,
  fat REAL NOT NULL,
  carbs REAL NOT NULL,
  sodium INTEGER NOT NULL,
  items_json TEXT NOT NULL,
  tags_json TEXT NOT NULL,
  note TEXT,
  used_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS workouts (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  summary TEXT NOT NULL,
  duration_min REAL,
  rpe REAL,
  source TEXT NOT NULL DEFAULT 'voice',
  external_id TEXT UNIQUE,
  avg_hr_bpm REAL,
  reported_kcal REAL,
  estimated_kcal REAL,
  kcal_precision TEXT,
  tags_json TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_workouts_date ON workouts(date, created_at);

CREATE TABLE IF NOT EXISTS workout_exercises (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workout_id TEXT NOT NULL REFERENCES workouts(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  exercise_id TEXT,
  name TEXT NOT NULL,
  modality TEXT NOT NULL,
  pattern TEXT,
  muscle_groups_json TEXT NOT NULL,
  secondary_muscles_json TEXT NOT NULL,
  load_kind TEXT,
  resolved_from TEXT NOT NULL,
  note TEXT
);
CREATE INDEX IF NOT EXISTS idx_wex_workout ON workout_exercises(workout_id, seq);
CREATE INDEX IF NOT EXISTS idx_wex_exid ON workout_exercises(exercise_id);

CREATE TABLE IF NOT EXISTS workout_sets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workout_exercise_id INTEGER NOT NULL REFERENCES workout_exercises(id) ON DELETE CASCADE,
  set_index INTEGER NOT NULL,
  set_type TEXT NOT NULL DEFAULT 'working',
  reps INTEGER,
  weight_kg REAL,
  effective_weight_kg REAL,
  raw_weight REAL,
  raw_unit TEXT,
  per_side INTEGER NOT NULL DEFAULT 0,
  rpe REAL,
  rir REAL,
  duration_min REAL,
  distance_km REAL,
  speed_kmh REAL,
  pace_min_per_km REAL,
  incline_pct REAL,
  watts REAL,
  avg_hr_bpm REAL,
  reported_kcal REAL,
  estimated_kcal REAL,
  kcal_method TEXT,
  est_1rm_kg REAL,
  tonnage_kg REAL
);
CREATE INDEX IF NOT EXISTS idx_wsets_ex ON workout_sets(workout_exercise_id, set_index);

CREATE TABLE IF NOT EXISTS checkins (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  energy REAL,
  soreness REAL,
  mood TEXT,
  tags_json TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_checkins_date ON checkins(date, created_at);

CREATE TABLE IF NOT EXISTS measurements (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  source TEXT NOT NULL,
  weight_kg REAL,
  smm_kg REAL,
  body_fat_pct REAL,
  visceral_fat REAL,
  waist_cm REAL,
  shoulder_cm REAL,
  chest_cm REAL,
  arm_cm REAL,
  rhr_bpm REAL,
  labs_json TEXT,
  note TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_measures_date ON measurements(date, created_at);

CREATE TABLE IF NOT EXISTS journal_entries (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  timestamp TEXT NOT NULL,
  trigger TEXT NOT NULL,
  proactive INTEGER NOT NULL,
  action TEXT NOT NULL,
  state_snapshot_json TEXT,
  tags_json TEXT NOT NULL,
  note TEXT
);
CREATE INDEX IF NOT EXISTS idx_journal_date ON journal_entries(date, timestamp);

CREATE TABLE IF NOT EXISTS journal_outcomes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ref_id TEXT NOT NULL,
  date TEXT NOT NULL,
  timestamp TEXT NOT NULL,
  adherence TEXT NOT NULL,
  note TEXT,
  metrics_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_jout_ref ON journal_outcomes(ref_id, timestamp);

CREATE VIEW IF NOT EXISTS v_workout_summary AS
SELECT
  w.id AS workout_id,
  w.date AS date,
  w.summary AS summary,
  w.duration_min AS duration_min,
  w.rpe AS rpe,
  w.source AS source,
  COALESCE(SUM(CASE WHEN ws.set_type != 'warmup' AND ws.reps IS NOT NULL THEN 1 ELSE 0 END), 0) AS working_sets,
  COALESCE(SUM(CASE WHEN ws.set_type != 'warmup' THEN COALESCE(ws.reps, 0) ELSE 0 END), 0) AS total_reps,
  ROUND(COALESCE(SUM(CASE WHEN ws.set_type != 'warmup' THEN COALESCE(ws.tonnage_kg, 0) ELSE 0 END), 0), 1) AS tonnage_kg,
  ROUND(COALESCE(SUM(ws.duration_min), 0), 1) AS cardio_min,
  ROUND(COALESCE(SUM(ws.distance_km), 0), 2) AS cardio_km,
  w.reported_kcal AS reported_kcal,
  w.estimated_kcal AS estimated_kcal
FROM workouts w
LEFT JOIN workout_exercises we ON we.workout_id = w.id
LEFT JOIN workout_sets ws ON ws.workout_exercise_id = we.id
GROUP BY w.id;

CREATE VIEW IF NOT EXISTS v_exercise_history AS
SELECT
  w.date AS date,
  w.id AS workout_id,
  we.exercise_id AS exercise_id,
  we.name AS name,
  we.modality AS modality,
  we.pattern AS pattern,
  we.muscle_groups_json AS muscle_groups_json,
  COALESCE(SUM(CASE WHEN ws.set_type != 'warmup' AND (ws.reps IS NOT NULL OR ws.duration_min IS NOT NULL) THEN 1 ELSE 0 END), 0) AS working_sets,
  COALESCE(SUM(CASE WHEN ws.set_type != 'warmup' THEN COALESCE(ws.reps, 0) ELSE 0 END), 0) AS total_reps,
  MAX(CASE WHEN ws.set_type != 'warmup' THEN ws.weight_kg ELSE NULL END) AS top_weight_kg,
  MAX(CASE WHEN ws.set_type != 'warmup' THEN ws.est_1rm_kg ELSE NULL END) AS max_est_1rm_kg,
  ROUND(COALESCE(SUM(CASE WHEN ws.set_type != 'warmup' THEN COALESCE(ws.tonnage_kg, 0) ELSE 0 END), 0), 1) AS tonnage_kg,
  ROUND(AVG(CASE WHEN ws.set_type != 'warmup' THEN COALESCE(ws.rpe, w.rpe) ELSE NULL END), 1) AS avg_rpe,
  ROUND(COALESCE(SUM(ws.duration_min), 0), 1) AS cardio_min,
  ROUND(COALESCE(SUM(ws.distance_km), 0), 2) AS cardio_km,
  ROUND(AVG(ws.speed_kmh), 2) AS avg_speed_kmh,
  ROUND(COALESCE(SUM(COALESCE(ws.reported_kcal, ws.estimated_kcal, 0)), 0), 0) AS estimated_kcal
FROM workout_exercises we
JOIN workouts w ON w.id = we.workout_id
LEFT JOIN workout_sets ws ON ws.workout_exercise_id = we.id
GROUP BY we.id;

CREATE VIEW IF NOT EXISTS v_daily_overview AS
WITH dates AS (
  SELECT date FROM sleep_nights
  UNION
  SELECT date FROM intake_entries
  UNION
  SELECT date FROM workouts
  UNION
  SELECT date FROM checkins
),
intake_agg AS (
  SELECT
    date,
    SUM(kcal) AS kcal,
    ROUND(SUM(protein), 1) AS protein,
    ROUND(SUM(fat), 1) AS fat,
    ROUND(SUM(carbs), 1) AS carbs,
    SUM(sodium) AS sodium,
    COUNT(*) AS meal_count
  FROM intake_entries
  GROUP BY date
),
workout_agg AS (
  SELECT
    date,
    COUNT(*) AS workout_count,
    SUM(working_sets) AS working_sets,
    ROUND(SUM(tonnage_kg), 1) AS tonnage_kg,
    ROUND(SUM(cardio_min), 1) AS cardio_min,
    ROUND(AVG(rpe), 1) AS avg_rpe
  FROM v_workout_summary
  GROUP BY date
),
checkin_agg AS (
  SELECT
    date,
    ROUND(AVG(energy), 1) AS energy,
    ROUND(AVG(soreness), 1) AS soreness
  FROM checkins
  GROUP BY date
)
SELECT
  d.date AS date,
  s.duration_min AS sleep_duration_min,
  s.hr_bpm AS sleep_hr_bpm,
  s.hrv_ms AS sleep_hrv_ms,
  s.sleep_debt_min AS sleep_debt_min,
  i.kcal AS intake_kcal,
  i.protein AS intake_protein,
  i.fat AS intake_fat,
  i.carbs AS intake_carbs,
  i.sodium AS intake_sodium,
  COALESCE(i.meal_count, 0) AS meal_count,
  COALESCE(w.workout_count, 0) AS workout_count,
  COALESCE(w.working_sets, 0) AS working_sets,
  COALESCE(w.tonnage_kg, 0) AS tonnage_kg,
  COALESCE(w.cardio_min, 0) AS cardio_min,
  w.avg_rpe AS workout_avg_rpe,
  c.energy AS checkin_energy,
  c.soreness AS checkin_soreness
FROM dates d
LEFT JOIN sleep_nights s ON s.date = d.date
LEFT JOIN intake_agg i ON i.date = d.date
LEFT JOIN workout_agg w ON w.date = d.date
LEFT JOIN checkin_agg c ON c.date = d.date
ORDER BY d.date;
`;

function ensureSchema(db: Database): void {
  db.exec(SCHEMA_SQL);
}

function readJsonSync(filePath: string): unknown | null {
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, "utf8")) as unknown;
  } catch {
    return null;
  }
}

function readJsonlSync(filePath: string): unknown[] {
  if (!existsSync(filePath)) return [];
  let raw: string;
  try {
    raw = readFileSync(filePath, "utf8");
  } catch {
    return [];
  }
  const out: unknown[] = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      out.push(JSON.parse(trimmed) as unknown);
    } catch {
      // Skip malformed legacy lines cleanly
    }
  }
  return out;
}

function numOrNull(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function strOrNull(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

function tagsJson(v: unknown): string {
  if (!Array.isArray(v)) return "[]";
  return JSON.stringify(v.filter((x): x is string => typeof x === "string"));
}

function migrateLegacyV1IfNeeded(db: Database, root: string): void {
  const row = db.query("SELECT value FROM meta WHERE key = 'migrated_v1_files'").get() as { value: string } | null;
  if (row?.value === "1") return;

  const tx = db.transaction(() => {
    const now = new Date().toISOString();

    // 1. Sleep nights (sleep/nights.json)
    const sleepRaw = readJsonSync(join(root, "sleep", "nights.json"));
    if (isObject(sleepRaw) && isObject(sleepRaw.nights)) {
      const insertSleep = db.prepare(`
        INSERT OR IGNORE INTO sleep_nights (
          date, bedtime, waketime, duration_min, score, hr_bpm, hrv_ms, resp_rate,
          snore_min, sleep_debt_min, deep_min, rem_min, light_min, awake_min,
          source, tags_json, exclude_from_baseline, note, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const [key, n] of Object.entries(sleepRaw.nights)) {
        if (!isObject(n)) continue;
        const date = typeof n.date === "string" ? n.date : key;
        const dur = numOrNull(n.durationMin);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || dur === null || dur <= 0) continue;
        const stages = isObject(n.stages) ? n.stages : {};
        insertSleep.run(
          date,
          strOrNull(n.bedtime),
          strOrNull(n.waketime),
          Math.round(dur),
          numOrNull(n.score),
          numOrNull(n.hrBpm),
          numOrNull(n.hrvMs),
          numOrNull(n.respRate),
          numOrNull(n.snoreMin),
          numOrNull(n.sleepDebtMin),
          numOrNull(stages.deepMin),
          numOrNull(stages.remMin),
          numOrNull(stages.lightMin),
          numOrNull(stages.awakeMin),
          typeof n.source === "string" && n.source.trim() ? n.source.trim() : "eight_sleep",
          tagsJson(n.tags),
          n.excludeFromBaseline === true ? 1 : 0,
          strOrNull(n.note),
          typeof n.updatedAt === "string" ? n.updatedAt : now,
        );
      }
    }

    // 2. Favorites (intake/favorites.json)
    const favRaw = readJsonSync(join(root, "intake", "favorites.json"));
    if (isObject(favRaw) && Array.isArray(favRaw.items)) {
      const insertFav = db.prepare(`
        INSERT OR IGNORE INTO favorites (
          id, name, slot, mode, kcal, protein, fat, carbs, sodium,
          items_json, tags_json, note, used_count, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const f of favRaw.items) {
        if (!isObject(f) || typeof f.id !== "string" || typeof f.name !== "string" || typeof f.mode !== "string") continue;
        const totals = isObject(f.totals) ? f.totals : {};
        insertFav.run(
          f.id,
          f.name,
          strOrNull(f.slot),
          f.mode,
          Math.round(numOrNull(totals.kcal) ?? 0),
          numOrNull(totals.protein) ?? 0,
          numOrNull(totals.fat) ?? 0,
          numOrNull(totals.carbs) ?? 0,
          Math.round(numOrNull(totals.sodium) ?? 0),
          JSON.stringify(Array.isArray(f.items) ? f.items : []),
          tagsJson(f.tags),
          strOrNull(f.note),
          Math.round(numOrNull(f.usedCount) ?? 0),
          typeof f.updatedAt === "string" ? f.updatedAt : now,
        );
      }
    }

    // 3. Intake entries (intake/*.jsonl)
    const intakeFolder = join(root, "intake");
    if (existsSync(intakeFolder)) {
      const insertIntake = db.prepare(`
        INSERT OR IGNORE INTO intake_entries (
          id, date, time, slot, mode, precision, kcal, protein, fat, carbs, sodium,
          items_json, tags_json, note, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const file of readdirSync(intakeFolder).filter((f) => f.endsWith(".jsonl")).sort()) {
        for (const row of readJsonlSync(join(intakeFolder, file))) {
          if (!isObject(row) || typeof row.id !== "string" || typeof row.date !== "string") continue;
          if (typeof row.slot !== "string" || typeof row.mode !== "string" || typeof row.precision !== "string") continue;
          if (!isObject(row.totals)) continue;
          insertIntake.run(
            row.id,
            row.date,
            strOrNull(row.time),
            row.slot,
            row.mode,
            row.precision,
            Math.round(numOrNull(row.totals.kcal) ?? 0),
            numOrNull(row.totals.protein) ?? 0,
            numOrNull(row.totals.fat) ?? 0,
            numOrNull(row.totals.carbs) ?? 0,
            Math.round(numOrNull(row.totals.sodium) ?? 0),
            JSON.stringify(Array.isArray(row.items) ? row.items : []),
            tagsJson(row.tags),
            strOrNull(row.note),
            typeof row.createdAt === "string" ? row.createdAt : now,
          );
        }
      }
    }

    // 4. Body events (body/events.jsonl)
    const bodyEvents = readJsonlSync(join(root, "body", "events.jsonl"));
    if (bodyEvents.length > 0) {
      const insertWorkout = db.prepare(`
        INSERT OR IGNORE INTO workouts (
          id, date, summary, duration_min, rpe, source, external_id, avg_hr_bpm,
          reported_kcal, estimated_kcal, kcal_precision, tags_json, note, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insertWorkoutEx = db.prepare(`
        INSERT INTO workout_exercises (
          workout_id, seq, exercise_id, name, modality, pattern,
          muscle_groups_json, secondary_muscles_json, load_kind, resolved_from, note
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insertWorkoutSet = db.prepare(`
        INSERT INTO workout_sets (
          workout_exercise_id, set_index, set_type, reps, weight_kg, effective_weight_kg,
          raw_weight, raw_unit, per_side, rpe, rir, duration_min, distance_km, speed_kmh,
          pace_min_per_km, incline_pct, watts, avg_hr_bpm, reported_kcal, estimated_kcal,
          kcal_method, est_1rm_kg, tonnage_kg
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insertCheckin = db.prepare(`
        INSERT OR IGNORE INTO checkins (id, date, energy, soreness, mood, tags_json, note, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insertMeasure = db.prepare(`
        INSERT OR IGNORE INTO measurements (
          id, date, source, weight_kg, smm_kg, body_fat_pct, visceral_fat,
          waist_cm, shoulder_cm, chest_cm, arm_cm, rhr_bpm, labs_json, note, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const ev of bodyEvents) {
        if (!isObject(ev) || typeof ev.id !== "string" || typeof ev.date !== "string" || typeof ev.kind !== "string") continue;
        const createdAt = typeof ev.createdAt === "string" ? ev.createdAt : now;
        if (ev.kind === "workout" && typeof ev.summary === "string") {
          const info = insertWorkout.run(
            ev.id,
            ev.date,
            ev.summary,
            numOrNull(ev.durationMin),
            numOrNull(ev.rpe),
            typeof ev.source === "string" && ev.source.trim() ? ev.source.trim() : "voice",
            strOrNull(ev.externalId),
            numOrNull(ev.avgHrBpm),
            numOrNull(ev.reportedKcal),
            numOrNull(ev.estimatedKcal),
            strOrNull(ev.kcalPrecision),
            tagsJson(ev.tags),
            strOrNull(ev.note),
            createdAt,
          );
          if (info.changes > 0 && Array.isArray(ev.exercises)) {
            ev.exercises.forEach((ex, seq) => {
              if (!isObject(ex) || typeof ex.name !== "string") return;
              const exInfo = insertWorkoutEx.run(
                ev.id as string,
                seq,
                strOrNull(ex.exerciseId),
                ex.name,
                typeof ex.modality === "string" ? ex.modality : "strength",
                strOrNull(ex.pattern),
                tagsJson(ex.muscleGroups),
                tagsJson(ex.secondaryMuscles),
                strOrNull(ex.loadKind),
                typeof ex.resolvedFrom === "string" ? ex.resolvedFrom : "custom",
                strOrNull(ex.note),
              );
              const exRowId = Number(exInfo.lastInsertRowid);
              if (Array.isArray(ex.sets)) {
                ex.sets.forEach((s, idx) => {
                  if (!isObject(s)) return;
                  const weightKg = numOrNull(s.weightKg);
                  const perSide = s.perSide === true ? 1 : 0;
                  const effW = numOrNull(s.effectiveWeightKg) ?? (weightKg !== null ? (perSide ? weightKg * 2 : weightKg) : null);
                  const reps = numOrNull(s.reps);
                  const tonnage = numOrNull(s.tonnageKg) ?? (effW !== null && reps !== null ? Math.round(effW * reps * 10) / 10 : null);
                  insertWorkoutSet.run(
                    exRowId,
                    idx,
                    typeof s.setType === "string" ? s.setType : "working",
                    reps !== null ? Math.round(reps) : null,
                    weightKg,
                    effW,
                    numOrNull(s.rawWeight),
                    strOrNull(s.rawUnit),
                    perSide,
                    numOrNull(s.rpe),
                    numOrNull(s.rir),
                    numOrNull(s.durationMin),
                    numOrNull(s.distanceKm),
                    numOrNull(s.speedKmh),
                    numOrNull(s.paceMinPerKm),
                    numOrNull(s.inclinePct),
                    numOrNull(s.watts),
                    numOrNull(s.avgHrBpm),
                    numOrNull(s.reportedKcal),
                    numOrNull(s.estimatedKcal),
                    strOrNull(s.kcalMethod),
                    numOrNull(s.est1RmKg),
                    tonnage,
                  );
                });
              }
            });
          }
        } else if (ev.kind === "checkin") {
          insertCheckin.run(
            ev.id,
            ev.date,
            numOrNull(ev.energy),
            numOrNull(ev.soreness),
            strOrNull(ev.mood),
            tagsJson(ev.tags),
            strOrNull(ev.note),
            createdAt,
          );
        } else if (ev.kind === "measure" && typeof ev.source === "string") {
          insertMeasure.run(
            ev.id,
            ev.date,
            ev.source,
            numOrNull(ev.weightKg),
            numOrNull(ev.smmKg),
            numOrNull(ev.bodyFatPct),
            numOrNull(ev.visceralFat),
            numOrNull(ev.waistCm),
            numOrNull(ev.shoulderCm),
            numOrNull(ev.chestCm),
            numOrNull(ev.armCm),
            numOrNull(ev.rhrBpm),
            isObject(ev.labs) ? JSON.stringify(ev.labs) : null,
            strOrNull(ev.note),
            createdAt,
          );
        }
      }
    }

    // 5. Journal entries & outcomes (journal/*.jsonl)
    const journalFolder = join(root, "journal");
    if (existsSync(journalFolder)) {
      const insertEntry = db.prepare(`
        INSERT OR IGNORE INTO journal_entries (
          id, date, timestamp, trigger, proactive, action, state_snapshot_json, tags_json, note
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insertOutcome = db.prepare(`
        INSERT INTO journal_outcomes (ref_id, date, timestamp, adherence, note, metrics_json)
        VALUES (?, ?, ?, ?, ?, ?)
      `);
      for (const file of readdirSync(journalFolder).filter((f) => f.endsWith(".jsonl")).sort()) {
        for (const row of readJsonlSync(join(journalFolder, file))) {
          if (!isObject(row) || typeof row.kind !== "string" || typeof row.date !== "string") continue;
          const ts = typeof row.timestamp === "string" ? row.timestamp : now;
          if (row.kind === "entry") {
            if (typeof row.id !== "string" || typeof row.trigger !== "string" || typeof row.action !== "string") continue;
            insertEntry.run(
              row.id,
              row.date,
              ts,
              row.trigger,
              row.proactive ? 1 : 0,
              row.action,
              isObject(row.stateSnapshot) ? JSON.stringify(row.stateSnapshot) : null,
              tagsJson(row.tags),
              strOrNull(row.note),
            );
          } else if (row.kind === "outcome") {
            if (typeof row.refId !== "string" || typeof row.adherence !== "string") continue;
            insertOutcome.run(
              row.refId,
              row.date,
              ts,
              row.adherence,
              strOrNull(row.note),
              isObject(row.metrics) ? JSON.stringify(row.metrics) : null,
            );
          }
        }
      }
    }

    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('migrated_v1_files', '1')").run();
  });

  tx();
}

export function withPartnerDb<T>(root: string | undefined, fn: (db: Database) => T): T {
  const dir = root ?? dataDir();
  mkdirSync(dir, { recursive: true });
  const db = new Database(dbPath(dir), { create: true });
  try {
    db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
    ensureSchema(db);
    migrateLegacyV1IfNeeded(db, dir);
    return fn(db);
  } finally {
    db.close();
  }
}

const READ_START_RE = /^(SELECT|WITH|EXPLAIN|PRAGMA)\b/i;
const WRITE_KEYWORD_RE =
  /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|REPLACE|ATTACH|DETACH|VACUUM|REINDEX|BEGIN|COMMIT|ROLLBACK|SAVEPOINT|RELEASE)\b/i;
const SAFE_PRAGMA_RE =
  /^PRAGMA\s+(table_info|table_xinfo|index_list|index_info|foreign_key_list|database_list|user_version|schema_version)\b/i;

function stripCommentsAndStrings(sql: string): string {
  return sql
    .replace(/--[^\r\n]*/g, " ")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/'(?:''|[^'])*'/g, "''")
    .replace(/"(?:""|[^"])*"/g, '""');
}

export function validateReadOnlySql(rawSql: string): string {
  const trimmed = rawSql.trim().replace(/;+\s*$/, "").trim();
  if (!trimmed) {
    throw new Error("SQL query cannot be empty.");
  }
  const stripped = stripCommentsAndStrings(trimmed).trim();
  if (!stripped) {
    throw new Error("SQL query cannot be empty.");
  }
  if (stripped.includes(";")) {
    throw new Error("Only a single read-only SQL statement is allowed.");
  }
  if (!READ_START_RE.test(stripped)) {
    throw new Error("Only read-only SELECT, WITH, EXPLAIN, or PRAGMA queries are allowed.");
  }
  if (WRITE_KEYWORD_RE.test(stripped)) {
    throw new Error("Write/DDL statements are forbidden in read-only db query.");
  }
  if (/^PRAGMA\b/i.test(stripped) && (!SAFE_PRAGMA_RE.test(stripped) || stripped.includes("="))) {
    throw new Error("Only read-only schema inspection PRAGMAs are allowed.");
  }
  return trimmed;
}

export interface ReadOnlyQueryResult {
  columns: string[];
  rows: Record<string, unknown>[];
  rowCount: number;
  truncated: boolean;
}

export function runReadOnlyQuery(sql: string, root?: string, limit = 200): ReadOnlyQueryResult {
  const safeSql = validateReadOnlySql(sql);
  const maxRows = Math.max(1, Math.min(2000, Math.round(limit)));
  const dir = root ?? dataDir();
  // Ensure DB exists and legacy files are migrated before opening read-only.
  withPartnerDb(dir, () => undefined);

  const db = new Database(dbPath(dir), { readonly: true });
  try {
    db.exec("PRAGMA busy_timeout = 5000;");
    const stmt = db.query(safeSql);
    const allRows = stmt.all(...([] as SQLQueryBindings[])) as Record<string, unknown>[];
    const truncated = allRows.length > maxRows;
    const rows = truncated ? allRows.slice(0, maxRows) : allRows;
    const columns =
      rows.length > 0
        ? Object.keys(rows[0]!)
        : Array.isArray((stmt as { columnNames?: string[] }).columnNames)
          ? (stmt as { columnNames: string[] }).columnNames
          : [];
    return {
      columns,
      rows,
      rowCount: rows.length,
      truncated,
    };
  } finally {
    db.close();
  }
}

export interface SchemaColumnInfo {
  name: string;
  type: string;
  notNull: boolean;
  pk: boolean;
}

export interface SchemaObjectInfo {
  name: string;
  type: "table" | "view";
  columns: SchemaColumnInfo[];
}

export interface PartnerDbSchema {
  dbPath: string;
  tables: SchemaObjectInfo[];
}

export function describePartnerSchema(root?: string): PartnerDbSchema {
  const dir = root ?? dataDir();
  return withPartnerDb(dir, (db) => {
    const objects = db
      .query(
        `SELECT name, type FROM sqlite_master
         WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%'
         ORDER BY CASE type WHEN 'table' THEN 0 ELSE 1 END, name`,
      )
      .all() as Array<{ name: string; type: "table" | "view" }>;

    const tables: SchemaObjectInfo[] = objects.map((obj) => {
      const safeName = obj.name.replace(/"/g, '""');
      const cols = db.query(`PRAGMA table_info("${safeName}")`).all() as Array<{
        name: string;
        type: string;
        notnull: number;
        pk: number;
      }>;
      return {
        name: obj.name,
        type: obj.type,
        columns: cols.map((c) => ({
          name: c.name,
          type: c.type || "ANY",
          notNull: c.notnull === 1,
          pk: c.pk > 0,
        })),
      };
    });

    return { dbPath: dbPath(dir), tables };
  });
}

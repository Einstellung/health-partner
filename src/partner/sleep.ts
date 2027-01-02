// Sleep objective facts ledger and robust 28-day baseline statistics.
// Indexed strictly by WAKE date YYYY-MM-DD so cross-midnight bedtimes never mis-attribute.
// Pure math only — no hardcoded readiness/tier coaching rules.

import { addDays, daysBetween, localDate } from "../shared/day";
import { withPartnerDb } from "./db";
import {
  bedtimeRelativeMinutes,
  computeBaseline,
  computeDelta,
  formatRelativeBedtime,
  mean,
  normalizeTags,
  round1,
  sampleSd,
} from "./math";
import type { SleepNight, SleepStages, SleepSummary } from "./types";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const BASELINE_WINDOW_DAYS = 28;
const MIN_BASELINE_NIGHTS = 7;

interface SleepRow {
  date: string;
  bedtime: string | null;
  waketime: string | null;
  duration_min: number;
  score: number | null;
  hr_bpm: number | null;
  hrv_ms: number | null;
  resp_rate: number | null;
  snore_min: number | null;
  sleep_debt_min: number | null;
  deep_min: number | null;
  rem_min: number | null;
  light_min: number | null;
  awake_min: number | null;
  source: string;
  tags_json: string;
  exclude_from_baseline: number;
  note: string | null;
  updated_at: string;
}

function cleanStages(raw: SleepStages | undefined): SleepStages | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const out: SleepStages = {};
  if (typeof raw.deepMin === "number" && Number.isFinite(raw.deepMin)) out.deepMin = Math.round(raw.deepMin);
  if (typeof raw.remMin === "number" && Number.isFinite(raw.remMin)) out.remMin = Math.round(raw.remMin);
  if (typeof raw.lightMin === "number" && Number.isFinite(raw.lightMin)) out.lightMin = Math.round(raw.lightMin);
  if (typeof raw.awakeMin === "number" && Number.isFinite(raw.awakeMin)) out.awakeMin = Math.round(raw.awakeMin);
  return Object.keys(out).length > 0 ? out : undefined;
}

function rowToSleepNight(r: SleepRow): SleepNight {
  const stages: SleepStages = {};
  if (r.deep_min !== null) stages.deepMin = r.deep_min;
  if (r.rem_min !== null) stages.remMin = r.rem_min;
  if (r.light_min !== null) stages.lightMin = r.light_min;
  if (r.awake_min !== null) stages.awakeMin = r.awake_min;

  let tags: string[] = [];
  try {
    const parsed = JSON.parse(r.tags_json) as unknown;
    if (Array.isArray(parsed)) tags = normalizeTags(parsed.filter((x): x is string => typeof x === "string"));
  } catch {
    tags = [];
  }

  return {
    date: r.date,
    ...(r.bedtime ? { bedtime: r.bedtime } : {}),
    ...(r.waketime ? { waketime: r.waketime } : {}),
    durationMin: Math.round(r.duration_min),
    ...(r.score !== null ? { score: round1(r.score) } : {}),
    ...(r.hr_bpm !== null ? { hrBpm: round1(r.hr_bpm) } : {}),
    ...(r.hrv_ms !== null ? { hrvMs: round1(r.hrv_ms) } : {}),
    ...(r.resp_rate !== null ? { respRate: round1(r.resp_rate) } : {}),
    ...(r.snore_min !== null ? { snoreMin: round1(r.snore_min) } : {}),
    ...(r.sleep_debt_min !== null ? { sleepDebtMin: round1(r.sleep_debt_min) } : {}),
    ...(Object.keys(stages).length > 0 ? { stages } : {}),
    source: r.source || "eight_sleep",
    tags,
    ...(r.exclude_from_baseline === 1 ? { excludeFromBaseline: true } : {}),
    ...(r.note ? { note: r.note } : {}),
    updatedAt: r.updated_at,
  };
}

function upsertSleepNightSql(
  db: Parameters<Parameters<typeof withPartnerDb>[1]>[0],
  night: SleepNight,
): void {
  db.prepare(`
    INSERT OR REPLACE INTO sleep_nights (
      date, bedtime, waketime, duration_min, score, hr_bpm, hrv_ms, resp_rate,
      snore_min, sleep_debt_min, deep_min, rem_min, light_min, awake_min,
      source, tags_json, exclude_from_baseline, note, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    night.date,
    night.bedtime ?? null,
    night.waketime ?? null,
    night.durationMin,
    night.score ?? null,
    night.hrBpm ?? null,
    night.hrvMs ?? null,
    night.respRate ?? null,
    night.snoreMin ?? null,
    night.sleepDebtMin ?? null,
    night.stages?.deepMin ?? null,
    night.stages?.remMin ?? null,
    night.stages?.lightMin ?? null,
    night.stages?.awakeMin ?? null,
    night.source,
    JSON.stringify(night.tags),
    night.excludeFromBaseline ? 1 : 0,
    night.note ?? null,
    night.updatedAt,
  );
}

export async function loadSleepNights(root?: string): Promise<Record<string, SleepNight>> {
  return withPartnerDb(root, (db) => {
    const rows = db.query("SELECT * FROM sleep_nights ORDER BY date").all() as SleepRow[];
    const nights: Record<string, SleepNight> = {};
    for (const r of rows) {
      nights[r.date] = rowToSleepNight(r);
    }
    return nights;
  });
}

export async function saveSleepNights(nights: Record<string, SleepNight>, root?: string): Promise<void> {
  withPartnerDb(root, (db) => {
    const tx = db.transaction(() => {
      for (const n of Object.values(nights)) {
        upsertSleepNightSql(db, n);
      }
    });
    tx();
  });
}

export interface SleepNightInput {
  date: string;
  bedtime?: string;
  waketime?: string;
  durationMin: number;
  score?: number;
  hrBpm?: number;
  hrvMs?: number;
  respRate?: number;
  snoreMin?: number;
  sleepDebtMin?: number;
  stages?: SleepStages;
  source?: string;
  tags?: readonly string[];
  excludeFromBaseline?: boolean;
  note?: string;
}

function finiteOrUndefined(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

function isExcludedFromBaseline(night: SleepNight): boolean {
  return night.excludeFromBaseline === true || night.tags.includes("illness");
}

function nums(items: readonly (number | undefined)[]): number[] {
  return items.filter((v): v is number => v !== undefined && Number.isFinite(v));
}

function isDebtNight(n: SleepNight): boolean {
  if (n.sleepDebtMin !== undefined) return n.sleepDebtMin >= 30;
  return n.durationMin < 420;
}

export function computeSleepSummary(
  nightsMap: Readonly<Record<string, SleepNight>>,
  refDate: string = localDate(),
): SleepSummary {
  const sortedAsc = Object.values(nightsMap)
    .filter((n) => n.date <= refDate)
    .sort((a, b) => a.date.localeCompare(b.date));
  const latestNight = sortedAsc.at(-1) ?? null;
  const latestIsToday = latestNight?.date === refDate;

  const baselineEnd = latestNight ? addDays(latestNight.date, -1) : addDays(refDate, -1);
  const baselineStart = addDays(baselineEnd, -(BASELINE_WINDOW_DAYS - 1));
  const baselineNights = sortedAsc.filter(
    (n) => n.date >= baselineStart && n.date <= baselineEnd && !isExcludedFromBaseline(n),
  );
  const calibrating = baselineNights.length < MIN_BASELINE_NIGHTS;

  const durBase = computeBaseline(nums(baselineNights.map((n) => n.durationMin)));
  const hrBase = computeBaseline(nums(baselineNights.map((n) => n.hrBpm)));
  const hrvBase = computeBaseline(nums(baselineNights.map((n) => n.hrvMs)));
  const respBase = computeBaseline(nums(baselineNights.map((n) => n.respRate)));
  const bedRels = baselineNights
    .map((n) => (n.bedtime ? bedtimeRelativeMinutes(n.bedtime) : null))
    .filter((v): v is number => v !== null);
  const bedBase = computeBaseline(bedRels);

  const latestBedRel = latestNight?.bedtime ? bedtimeRelativeMinutes(latestNight.bedtime) : null;
  const bedtimeOffsetMin =
    latestBedRel !== null && bedBase !== null ? round1(latestBedRel - bedBase.median) : null;

  const rollingStart = addDays(refDate, -6);
  const weekNights = sortedAsc.filter((n) => n.date >= rollingStart && n.date <= refDate);
  const weekBedRels = weekNights
    .map((n) => (n.bedtime ? bedtimeRelativeMinutes(n.bedtime) : null))
    .filter((v): v is number => v !== null);

  let cumulativeDebtMin = 0;
  for (const n of weekNights) {
    if (n.sleepDebtMin !== undefined && n.sleepDebtMin > 0) cumulativeDebtMin += n.sleepDebtMin;
    else if (n.durationMin < 450) cumulativeDebtMin += 450 - n.durationMin;
  }

  let consecutiveDebtNights = 0;
  for (let i = sortedAsc.length - 1; i >= 0; i--) {
    const cur = sortedAsc[i]!;
    if (i < sortedAsc.length - 1) {
      const next = sortedAsc[i + 1]!;
      const gap = daysBetween(cur.date, next.date);
      if (gap === null || gap > 1) break;
    }
    if (isDebtNight(cur)) consecutiveDebtNights++;
    else break;
  }

  const avgDur = mean(nums(weekNights.map((n) => n.durationMin)));
  const avgHr = mean(nums(weekNights.map((n) => n.hrBpm)));
  const avgHrv = mean(nums(weekNights.map((n) => n.hrvMs)));
  const avgResp = mean(nums(weekNights.map((n) => n.respRate)));
  const avgScore = mean(nums(weekNights.map((n) => n.score)));

  return {
    latestNight,
    latestIsToday,
    calibrating,
    baselineWindowDays: BASELINE_WINDOW_DAYS,
    baselineCount: baselineNights.length,
    baseline: {
      durationMin: durBase,
      hrBpm: hrBase,
      hrvMs: hrvBase,
      respRate: respBase,
      bedtimeRelMin: bedBase,
      bedtimeFormatted: bedBase ? formatRelativeBedtime(bedBase.median) : null,
    },
    deltas: {
      durationMin: latestNight ? computeDelta(latestNight.durationMin, durBase, calibrating) : null,
      hrBpm: latestNight ? computeDelta(latestNight.hrBpm, hrBase, calibrating) : null,
      hrvMs: latestNight ? computeDelta(latestNight.hrvMs, hrvBase, calibrating) : null,
      respRate: latestNight ? computeDelta(latestNight.respRate, respBase, calibrating) : null,
      bedtimeOffsetMin,
    },
    rolling7d: {
      count: weekNights.length,
      avgDurationMin: avgDur !== null ? round1(avgDur) : null,
      avgHrBpm: avgHr !== null ? round1(avgHr) : null,
      avgHrvMs: avgHrv !== null ? round1(avgHrv) : null,
      avgRespRate: avgResp !== null ? round1(avgResp) : null,
      avgScore: avgScore !== null ? round1(avgScore) : null,
      bedtimeSdMin: weekBedRels.length >= 2 ? round1(sampleSd(weekBedRels)) : null,
      cumulativeDebtMin: round1(cumulativeDebtMin),
      consecutiveDebtNights,
    },
  };
}

export async function ingestSleepNight(
  input: SleepNightInput,
  root?: string,
): Promise<{ night: SleepNight; summary: SleepSummary }> {
  if (!DATE_RE.test(input.date)) {
    throw new Error(`Invalid wake date "${input.date}". Expected YYYY-MM-DD.`);
  }
  const durationMin = finiteOrUndefined(input.durationMin);
  if (durationMin === undefined || durationMin <= 0) {
    throw new Error("durationMin must be a positive number of minutes.");
  }
  const night: SleepNight = {
    date: input.date,
    ...(input.bedtime?.trim() ? { bedtime: input.bedtime.trim() } : {}),
    ...(input.waketime?.trim() ? { waketime: input.waketime.trim() } : {}),
    durationMin: Math.round(durationMin),
    ...(finiteOrUndefined(input.score) !== undefined ? { score: round1(input.score!) } : {}),
    ...(finiteOrUndefined(input.hrBpm) !== undefined ? { hrBpm: round1(input.hrBpm!) } : {}),
    ...(finiteOrUndefined(input.hrvMs) !== undefined ? { hrvMs: round1(input.hrvMs!) } : {}),
    ...(finiteOrUndefined(input.respRate) !== undefined ? { respRate: round1(input.respRate!) } : {}),
    ...(finiteOrUndefined(input.snoreMin) !== undefined ? { snoreMin: round1(input.snoreMin!) } : {}),
    ...(finiteOrUndefined(input.sleepDebtMin) !== undefined ? { sleepDebtMin: round1(input.sleepDebtMin!) } : {}),
    ...(input.stages ? { stages: cleanStages(input.stages) } : {}),
    source: input.source?.trim() || "eight_sleep",
    tags: normalizeTags(input.tags),
    ...(input.excludeFromBaseline ? { excludeFromBaseline: true } : {}),
    ...(input.note?.trim() ? { note: input.note.trim() } : {}),
    updatedAt: new Date().toISOString(),
  };

  return withPartnerDb(root, (db) => {
    upsertSleepNightSql(db, night);
    const rows = db.query("SELECT * FROM sleep_nights ORDER BY date").all() as SleepRow[];
    const nights: Record<string, SleepNight> = {};
    for (const r of rows) nights[r.date] = rowToSleepNight(r);
    return {
      night,
      summary: computeSleepSummary(nights, night.date),
    };
  });
}

export async function getSleepSummary(
  refDate: string = localDate(),
  root?: string,
): Promise<SleepSummary> {
  const nights = await loadSleepNights(root);
  return computeSleepSummary(nights, refDate);
}

export async function listSleepNights(
  days = 14,
  refDate: string = localDate(),
  root?: string,
): Promise<SleepNight[]> {
  const nights = await loadSleepNights(root);
  const start = addDays(refDate, -(Math.max(1, days) - 1));
  return Object.values(nights)
    .filter((n) => n.date >= start && n.date <= refDate)
    .sort((a, b) => a.date.localeCompare(b.date));
}

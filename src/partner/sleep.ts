// Sleep objective facts ledger and robust 28-day baseline statistics.
// Indexed strictly by WAKE date YYYY-MM-DD so cross-midnight bedtimes never mis-attribute.
// Pure math only — no hardcoded readiness/tier coaching rules.

import { join } from "node:path";
import { addDays, daysBetween, localDate } from "../shared/day";
import { isObject, readJsonFile, writeJsonAtomic } from "../shared/json";
import { sleepDir } from "../shared/store";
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

interface SleepFile {
  version: 1;
  nights: Record<string, SleepNight>;
  updatedAt: string;
}

function nightsPath(root?: string): string {
  return join(sleepDir(root), "nights.json");
}

function cleanStages(raw: unknown): SleepStages | undefined {
  if (!isObject(raw)) return undefined;
  const out: SleepStages = {};
  if (typeof raw.deepMin === "number" && Number.isFinite(raw.deepMin)) out.deepMin = Math.round(raw.deepMin);
  if (typeof raw.remMin === "number" && Number.isFinite(raw.remMin)) out.remMin = Math.round(raw.remMin);
  if (typeof raw.lightMin === "number" && Number.isFinite(raw.lightMin)) out.lightMin = Math.round(raw.lightMin);
  if (typeof raw.awakeMin === "number" && Number.isFinite(raw.awakeMin)) out.awakeMin = Math.round(raw.awakeMin);
  return Object.keys(out).length > 0 ? out : undefined;
}

function parseSleepNight(raw: unknown): SleepNight | null {
  if (!isObject(raw)) return null;
  if (typeof raw.date !== "string" || !DATE_RE.test(raw.date)) return null;
  if (typeof raw.durationMin !== "number" || !Number.isFinite(raw.durationMin) || raw.durationMin <= 0) return null;
  const stages = cleanStages(raw.stages);
  return {
    date: raw.date,
    ...(typeof raw.bedtime === "string" && raw.bedtime.trim() ? { bedtime: raw.bedtime.trim() } : {}),
    ...(typeof raw.waketime === "string" && raw.waketime.trim() ? { waketime: raw.waketime.trim() } : {}),
    durationMin: Math.round(raw.durationMin),
    ...(typeof raw.score === "number" && Number.isFinite(raw.score) ? { score: round1(raw.score) } : {}),
    ...(typeof raw.hrBpm === "number" && Number.isFinite(raw.hrBpm) ? { hrBpm: round1(raw.hrBpm) } : {}),
    ...(typeof raw.hrvMs === "number" && Number.isFinite(raw.hrvMs) ? { hrvMs: round1(raw.hrvMs) } : {}),
    ...(typeof raw.respRate === "number" && Number.isFinite(raw.respRate) ? { respRate: round1(raw.respRate) } : {}),
    ...(typeof raw.snoreMin === "number" && Number.isFinite(raw.snoreMin) ? { snoreMin: round1(raw.snoreMin) } : {}),
    ...(typeof raw.sleepDebtMin === "number" && Number.isFinite(raw.sleepDebtMin)
      ? { sleepDebtMin: round1(raw.sleepDebtMin) }
      : {}),
    ...(stages ? { stages } : {}),
    source: typeof raw.source === "string" && raw.source.trim() ? raw.source.trim() : "eight_sleep",
    tags: Array.isArray(raw.tags) ? normalizeTags(raw.tags.filter((x): x is string => typeof x === "string")) : [],
    ...(raw.excludeFromBaseline === true ? { excludeFromBaseline: true } : {}),
    ...(typeof raw.note === "string" && raw.note.trim() ? { note: raw.note.trim() } : {}),
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date().toISOString(),
  };
}

export async function loadSleepNights(root?: string): Promise<Record<string, SleepNight>> {
  const raw = await readJsonFile(nightsPath(root));
  if (!isObject(raw) || !isObject(raw.nights)) return {};
  const nights: Record<string, SleepNight> = {};
  for (const [k, v] of Object.entries(raw.nights)) {
    const parsed = parseSleepNight(v);
    if (parsed && parsed.date === k) nights[k] = parsed;
    else if (parsed) nights[parsed.date] = parsed;
  }
  return nights;
}

export async function saveSleepNights(nights: Record<string, SleepNight>, root?: string): Promise<void> {
  const file: SleepFile = {
    version: 1,
    nights,
    updatedAt: new Date().toISOString(),
  };
  await writeJsonAtomic(nightsPath(root), file);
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
  const nights = await loadSleepNights(root);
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
  nights[night.date] = night;
  await saveSleepNights(nights, root);
  return {
    night,
    summary: computeSleepSummary(nights, night.date),
  };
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

// Pure arithmetic and robust statistical helpers (no coaching logic).

import type { MetricBaseline, MetricDelta } from "./types";

export function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function mean(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((s, v) => s + v, 0) / values.length;
}

export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid]!;
  return (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function sampleSd(values: readonly number[]): number {
  if (values.length < 2) return 0;
  const m = mean(values)!;
  const variance = values.reduce((s, v) => s + (v - m) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}

/** Median absolute deviation around the median. */
export function mad(values: readonly number[]): number | null {
  const med = median(values);
  if (med === null) return null;
  const absDevs = values.map((v) => Math.abs(v - med));
  return median(absDevs);
}

/**
 * Robust standard deviation estimate: 1.4826 * MAD.
 * Falls back to sample SD when MAD is 0 but values vary (e.g. quantized integers with >50% ties).
 */
export function robustSd(values: readonly number[]): number {
  if (values.length < 2) return 0;
  const m = mad(values);
  if (m !== null && m > 0) return 1.4826 * m;
  return sampleSd(values);
}

export function computeBaseline(values: readonly number[]): MetricBaseline | null {
  if (values.length === 0) return null;
  const med = median(values)!;
  return {
    median: round2(med),
    robustSd: round2(robustSd(values)),
    sampleCount: values.length,
  };
}

export function pctDelta(value: number, base: number): number | null {
  if (!Number.isFinite(value) || !Number.isFinite(base) || base === 0) return null;
  return round1(((value - base) / Math.abs(base)) * 100);
}

export function robustZ(value: number, base: number, sd: number, calibrating = false): number | null {
  if (calibrating || !Number.isFinite(value) || !Number.isFinite(base) || !Number.isFinite(sd) || sd <= 0) {
    return null;
  }
  return round2((value - base) / sd);
}

export function computeDelta(
  value: number | undefined,
  baseline: MetricBaseline | null,
  calibrating: boolean,
): MetricDelta | null {
  if (value === undefined || !Number.isFinite(value)) return null;
  if (!baseline) {
    return {
      value: round2(value),
      baseline: null,
      delta: null,
      pctDelta: null,
      robustZ: null,
    };
  }
  return {
    value: round2(value),
    baseline: baseline.median,
    delta: round2(value - baseline.median),
    pctDelta: pctDelta(value, baseline.median),
    robustZ: robustZ(value, baseline.median, baseline.robustSd, calibrating),
  };
}

const CLOCK_RE = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/;
const ISO_TIME_RE = /T(\d{2}):(\d{2})(?::(\d{2}))?/;

/** Parses "HH:MM", "HH:MM:SS", or an ISO timestamp's local wall-clock time to minutes [0, 1440). */
export function parseClockMinutes(clock: string): number | null {
  const s = clock.trim();
  if (!s) return null;
  const m = CLOCK_RE.exec(s);
  if (m) {
    const hh = Number(m[1]);
    const mm = Number(m[2]);
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
    return hh * 60 + mm;
  }
  const iso = ISO_TIME_RE.exec(s);
  if (iso) {
    // Parse with Date if timezone offset / Z is present so we get local clock time consistently
    if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)) {
      const d = new Date(s);
      if (!Number.isNaN(d.getTime())) {
        return d.getHours() * 60 + d.getMinutes();
      }
    }
    const hh = Number(iso[1]);
    const mm = Number(iso[2]);
    if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
      return hh * 60 + mm;
    }
  }
  return null;
}

/**
 * Converts a bedtime clock string to signed minutes relative to midnight 00:00 in [-720, +720).
 * Examples: "23:30" -> -30, "00:00" -> 0, "01:30" -> +90, "22:00" -> -120.
 */
export function bedtimeRelativeMinutes(clock: string): number | null {
  const mins = parseClockMinutes(clock);
  if (mins === null) return null;
  return mins >= 720 ? mins - 1440 : mins;
}

/** Formats signed relative bedtime minutes back to "HH:MM" (e.g. -30 -> "23:30", 90 -> "01:30"). */
export function formatRelativeBedtime(relMin: number): string {
  const wrapped = ((Math.round(relMin) % 1440) + 1440) % 1440;
  const hh = Math.floor(wrapped / 60);
  const mm = wrapped % 60;
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

export function normalizeTags(tags: readonly string[] | undefined): string[] {
  if (!tags || tags.length === 0) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of tags) {
    const clean = t.trim().toLowerCase();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

export function monthsBetween(startDate: string, endDate: string): string[] {
  const sYear = Number(startDate.slice(0, 4));
  const sMonth = Number(startDate.slice(5, 7));
  const eYear = Number(endDate.slice(0, 4));
  const eMonth = Number(endDate.slice(5, 7));
  if (![sYear, sMonth, eYear, eMonth].every(Number.isFinite)) return [];
  const out: string[] = [];
  let y = sYear;
  let m = sMonth;
  while (y < eYear || (y === eYear && m <= eMonth)) {
    out.push(`${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}`);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

export function generateId(prefix: string): string {
  const stamp = Date.now().toString(36);
  const rand = Math.floor(Math.random() * 0xffff)
    .toString(16)
    .padStart(4, "0");
  return `${prefix}_${stamp}_${rand}`;
}

// Unified read-only status snapshot (`hp status`) and objective review aggregator (`hp review`).

import { addDays, isoWeekday, localDate } from "../shared/day";
import { loadHealthProfile } from "../shared/profile";
import { loadCookingPrefs } from "../cooking/state";
import { isTrainingDay } from "../cooking/nutrition/targets";
import { buildBodyStatus, loadBodyEvents, loadBodySummary, type BodySummary } from "./body";
import {
  computeRollingIntakeStats,
  DEFAULT_SODIUM_CAP_MG,
  getDayTargetForDate,
  listFavorites,
  loadIntakeRange,
  sumMacros,
  type DayTargetSummary,
  type RollingIntakeStats,
} from "./intake";
import { loadRankedInventory, type RankedInventoryItem } from "./inventory";
import { computeGuardrails, loadResolvedJournal } from "./journal";
import { mean, pctDelta, round1, round2 } from "./math";
import { getSleepSummary, listSleepNights } from "./sleep";
import type {
  BodyStatusSnapshot,
  FavoriteMeal,
  IntakeEntry,
  JournalAdherence,
  JournalGuardrails,
  MacroTotals,
  ResolvedJournalEntry,
  SleepRecoveryAlignmentBucket,
  SleepSummary,
} from "./types";

export interface RecentContextEvent {
  date: string;
  source: "intake" | "workout" | "checkin" | "sleep";
  summary: string;
  tags: string[];
}

export interface PartnerStatus {
  date: string;
  weekday: number;
  profile: {
    exists: boolean;
    goal: string | null;
    weightKg: number | null;
    isTrainingDay: boolean;
    trainingDaySource: "workout_logged" | "schedule";
    dislikes: string[];
    preferredStaples: string[];
  };
  targets: DayTargetSummary | null;
  sleep: SleepSummary;
  body: BodyStatusSnapshot;
  intake: {
    todayEntries: IntakeEntry[];
    todayTotals: MacroTotals;
    remaining: {
      kcal: number | null;
      protein: number | null;
      fat: number | null;
      carbs: number | null;
      sodiumRemaining: number;
    };
    rolling7d: RollingIntakeStats;
  };
  inventory: {
    urgent: RankedInventoryItem[];
    top: RankedInventoryItem[];
    totalItems: number;
  };
  recentContext: RecentContextEvent[];
  favorites: FavoriteMeal[];
  journal7d: ResolvedJournalEntry[];
  guardrails: JournalGuardrails;
}

export async function buildPartnerStatus(
  root?: string,
  refDate: string = localDate(),
  nowMs: number = Date.now(),
): Promise<PartnerStatus> {
  const start7d = addDays(refDate, -6);
  const start48h = addDays(refDate, -2);

  const [health, prefs, targets, sleep, body, intake7d, rankedInv, bodyEvents, favorites, journal7d] =
    await Promise.all([
      loadHealthProfile(root),
      loadCookingPrefs(root),
      getDayTargetForDate(refDate, root),
      getSleepSummary(refDate, root),
      buildBodyStatus(refDate, root),
      loadIntakeRange(start7d, refDate, root),
      loadRankedInventory(root, refDate),
      loadBodyEvents(root),
      listFavorites(root),
      loadResolvedJournal(start7d, refDate, root),
    ]);

  const todayEntries = intake7d.filter((e) => e.date === refDate);
  const todayTotals = sumMacros(todayEntries.map((e) => e.totals));
  const weekday = isoWeekday(refDate);
  const trainingToday = targets
    ? targets.kind === "training"
    : body.trainedToday || (health ? isTrainingDay(health, weekday) : false);
  const trainingDaySource: "workout_logged" | "schedule" =
    targets?.trainingDaySource ?? (body.trainedToday ? "workout_logged" : "schedule");

  const recentContext: RecentContextEvent[] = [];
  for (const e of intake7d) {
    if (e.date >= start48h && (e.tags.length > 0 || e.mode === "out" || e.mode === "delivery")) {
      recentContext.push({
        date: e.date,
        source: "intake",
        summary: e.note ?? `${e.slot} (${e.mode}, ${e.totals.kcal} kcal / ${e.totals.sodium}mg Na)`,
        tags: e.tags,
      });
    }
  }
  for (const ev of bodyEvents) {
    if (ev.date < start48h || ev.date > refDate) continue;
    if (ev.kind === "workout") {
      const detailParts: string[] = [];
      if (ev.stats && ev.stats.workingSets > 0) detailParts.push(`${ev.stats.workingSets} sets`);
      if (ev.stats && ev.stats.tonnageKg > 0) detailParts.push(`${ev.stats.tonnageKg}kg`);
      if (ev.stats && ev.stats.cardioMin > 0) detailParts.push(`${ev.stats.cardioMin}m cardio`);
      if (ev.rpe !== undefined) detailParts.push(`RPE ${ev.rpe}`);
      recentContext.push({
        date: ev.date,
        source: "workout",
        summary: `${ev.summary}${detailParts.length > 0 ? ` (${detailParts.join(", ")})` : ""}`,
        tags: ev.tags,
      });
    } else if (ev.kind === "checkin") {
      recentContext.push({
        date: ev.date,
        source: "checkin",
        summary:
          ev.note ??
          `energy=${ev.energy ?? "-"} soreness=${ev.soreness ?? "-"} mood=${ev.mood ?? "-"}`,
        tags: ev.tags,
      });
    }
  }
  if (sleep.latestNight && sleep.latestNight.date >= start48h && sleep.latestNight.tags.length > 0) {
    recentContext.push({
      date: sleep.latestNight.date,
      source: "sleep",
      summary: sleep.latestNight.note ?? `sleep ${sleep.latestNight.durationMin}m`,
      tags: sleep.latestNight.tags,
    });
  }
  recentContext.sort((a, b) => a.date.localeCompare(b.date));

  const guardrails = computeGuardrails(journal7d, todayEntries, refDate, nowMs);

  return {
    date: refDate,
    weekday,
    profile: {
      exists: health !== null,
      goal: health?.goal ?? null,
      weightKg: health?.weightKg ?? null,
      isTrainingDay: trainingToday,
      trainingDaySource,
      dislikes: prefs.dislikes,
      preferredStaples: prefs.preferredStaples ?? [],
    },
    targets,
    sleep,
    body,
    intake: {
      todayEntries,
      todayTotals,
      remaining: {
        kcal: targets ? targets.kcal - todayTotals.kcal : null,
        protein: targets ? round1(targets.protein - todayTotals.protein) : null,
        fat: targets ? round1(targets.fat - todayTotals.fat) : null,
        carbs: targets ? round1(targets.carbs - todayTotals.carbs) : null,
        sodiumRemaining: DEFAULT_SODIUM_CAP_MG - todayTotals.sodium,
      },
      rolling7d: computeRollingIntakeStats(intake7d, 7),
    },
    inventory: {
      urgent: rankedInv.filter((x) => x.urgent),
      top: rankedInv.slice(0, 8),
      totalItems: rankedInv.length,
    },
    recentContext,
    favorites: favorites.slice(0, 10),
    journal7d,
    guardrails,
  };
}

export function formatPartnerStatusText(s: PartnerStatus): string {
  const lines: string[] = [];
  lines.push(
    `Status ${s.date} (${s.profile.isTrainingDay ? "training" : "rest"}[${s.profile.trainingDaySource}]${s.profile.goal ? `, goal: ${s.profile.goal}` : ""})`,
  );
  if (s.sleep.latestNight) {
    const n = s.sleep.latestNight;
    const hrvD = s.sleep.deltas.hrvMs;
    const hrD = s.sleep.deltas.hrBpm;
    const hrvPart =
      hrvD?.pctDelta !== null && hrvD?.pctDelta !== undefined
        ? `HRV ${n.hrvMs} (${hrvD.pctDelta >= 0 ? "+" : ""}${hrvD.pctDelta}% vs base)`
        : `HRV ${n.hrvMs ?? "-"}`;
    const hrPart =
      hrD?.delta !== null && hrD?.delta !== undefined
        ? `HR ${n.hrBpm} (${hrD.delta >= 0 ? "+" : ""}${hrD.delta})`
        : `HR ${n.hrBpm ?? "-"}`;
    lines.push(
      `Sleep (${n.date}${s.sleep.calibrating ? ", calibrating" : ""}): ${round1(n.durationMin / 60)}h, ${hrvPart}, ${hrPart}, debt ${n.sleepDebtMin ?? 0}m`,
    );
  } else {
    lines.push("Sleep: no nights logged yet.");
  }
  const b = s.body;
  const bodyBits: string[] = [
    `7d: ${b.rolling7d.workoutCount}w`,
    `${b.rolling7d.workingSets} sets`,
    `${b.rolling7d.tonnageKg}kg`,
  ];
  if (b.rolling7d.cardioMin > 0) bodyBits.push(`${b.rolling7d.cardioMin}m cardio`);
  if (b.latestWorkout) {
    bodyBits.push(`last: ${b.latestWorkout.date} ${b.latestWorkout.summary}`);
  } else {
    bodyBits.push("last: none");
  }
  if (b.latestCheckin) {
    bodyBits.push(
      `checkin(${b.latestCheckin.date}): E=${b.latestCheckin.energy ?? "-"} S=${b.latestCheckin.soreness ?? "-"}`,
    );
  }
  lines.push(`Body: ${bodyBits.join(" | ")}`);
  const rem = s.intake.remaining;
  lines.push(
    `Intake today: ${s.intake.todayTotals.kcal} kcal / ${s.intake.todayTotals.protein}g P / ${s.intake.todayTotals.sodium}mg Na` +
      (s.targets
        ? ` | left: ${rem.kcal} kcal, ${rem.protein}g P, ${rem.sodiumRemaining}mg Na`
        : " | no profile targets"),
  );
  if (s.inventory.urgent.length > 0) {
    lines.push(
      `Urgent inventory: ${s.inventory.urgent.map((i) => `${i.name} ${i.grams}g (${i.where}, ${i.daysInStock}d)`).join(", ")}`,
    );
  }
  const g = s.guardrails;
  const openSlots = Object.values(g.slots)
    .filter((sl) => !sl.satisfied)
    .map((sl) => sl.slot)
    .join(", ");
  lines.push(
    `Guardrails: proactive ${g.dailyProactiveCount}/${g.dailyProactiveLimit}, open slots: ${openSlots || "none"}, anomalyAsk: ${g.anomalyAsk.canAsk ? "ok" : g.anomalyAsk.reason}`,
  );
  return lines.join("\n");
}

export interface PartnerReview {
  date: string;
  daysWindow: number;
  startDate: string;
  sleep: {
    nightsCount: number;
    avgDurationMin: number | null;
    avgHrBpm: number | null;
    avgHrvMs: number | null;
    avgRespRate: number | null;
    avgScore: number | null;
    baseline28d: SleepSummary["baseline"];
    periodShift: {
      earlyHrBpm: number | null;
      lateHrBpm: number | null;
      hrDelta: number | null;
      earlyHrvMs: number | null;
      lateHrvMs: number | null;
      hrvDelta: number | null;
    } | null;
  };
  intake: RollingIntakeStats;
  body: BodySummary;
  adherence: {
    totalEntries: number;
    withOutcome: number;
    counts: Record<JournalAdherence, number>;
    followedOrAdaptedRate: number | null;
    byTrigger: Record<string, { total: number; followed: number; adapted: number; skipped: number; ignored: number }>;
  };
}

function summarizeAlignmentBucket(
  nights: Array<{ durationMin: number; hrvDeltaPct: number | null; hrDeltaBpm: number | null }>,
): SleepRecoveryAlignmentBucket {
  const hrvDeltas = nights.map((n) => n.hrvDeltaPct).filter((v): v is number => v !== null);
  const hrDeltas = nights.map((n) => n.hrDeltaBpm).filter((v): v is number => v !== null);
  const durs = nights.map((n) => n.durationMin);
  return {
    nightsCount: nights.length,
    avgHrvDeltaPct: hrvDeltas.length > 0 ? round1(mean(hrvDeltas)!) : null,
    avgHrDeltaBpm: hrDeltas.length > 0 ? round1(mean(hrDeltas)!) : null,
    avgDurationMin: durs.length > 0 ? round1(mean(durs)!) : null,
  };
}

export async function buildPartnerReview(
  root?: string,
  days = 7,
  refDate: string = localDate(),
): Promise<PartnerReview> {
  const windowDays = Math.max(1, Math.round(days));
  const startDate = addDays(refDate, -(windowDays - 1));
  const prevDayOfStart = addDays(startDate, -1);

  const [sleepNights, sleepSummary, intakeRows, body, allBodyEvents, journalRows] = await Promise.all([
    listSleepNights(windowDays, refDate, root),
    getSleepSummary(refDate, root),
    loadIntakeRange(startDate, refDate, root),
    loadBodySummary(refDate, windowDays, root),
    loadBodyEvents(root),
    loadResolvedJournal(startDate, refDate, root),
  ]);

  const nums = (vals: (number | undefined)[]) =>
    vals.filter((v): v is number => v !== undefined && Number.isFinite(v));

  let periodShift: PartnerReview["sleep"]["periodShift"] = null;
  if (windowDays >= 30 && sleepNights.length >= 6) {
    const k = Math.min(14, Math.floor(sleepNights.length / 2));
    const early = sleepNights.slice(0, k);
    const late = sleepNights.slice(-k);
    const eHr = mean(nums(early.map((n) => n.hrBpm)));
    const lHr = mean(nums(late.map((n) => n.hrBpm)));
    const eHrv = mean(nums(early.map((n) => n.hrvMs)));
    const lHrv = mean(nums(late.map((n) => n.hrvMs)));
    periodShift = {
      earlyHrBpm: eHr !== null ? round2(eHr) : null,
      lateHrBpm: lHr !== null ? round2(lHr) : null,
      hrDelta: eHr !== null && lHr !== null ? round2(lHr - eHr) : null,
      earlyHrvMs: eHrv !== null ? round2(eHrv) : null,
      lateHrvMs: lHrv !== null ? round2(lHrv) : null,
      hrvDelta: eHrv !== null && lHrv !== null ? round2(lHrv - eHrv) : null,
    };
  }

  // Factual sleep recovery alignment: compare sleep nights whose preceding calendar day had a workout vs rest.
  const workoutDates = new Set(
    allBodyEvents
      .filter((e) => e.kind === "workout" && e.date >= prevDayOfStart && e.date <= refDate)
      .map((e) => e.date),
  );
  const hrvMed = sleepSummary.baseline.hrvMs?.median ?? null;
  const hrMed = sleepSummary.baseline.hrBpm?.median ?? null;
  const afterTrain: Array<{ durationMin: number; hrvDeltaPct: number | null; hrDeltaBpm: number | null }> = [];
  const afterRest: Array<{ durationMin: number; hrvDeltaPct: number | null; hrDeltaBpm: number | null }> = [];

  for (const n of sleepNights) {
    const prevDate = addDays(n.date, -1);
    const rec = {
      durationMin: n.durationMin,
      hrvDeltaPct: n.hrvMs !== undefined && hrvMed !== null ? pctDelta(n.hrvMs, hrvMed) : null,
      hrDeltaBpm: n.hrBpm !== undefined && hrMed !== null ? round1(n.hrBpm - hrMed) : null,
    };
    if (workoutDates.has(prevDate)) afterTrain.push(rec);
    else afterRest.push(rec);
  }
  body.training.sleepRecoveryAlignment = {
    afterTrainingDay: summarizeAlignmentBucket(afterTrain),
    afterRestDay: summarizeAlignmentBucket(afterRest),
  };

  const counts: Record<JournalAdherence, number> = { followed: 0, adapted: 0, skipped: 0, ignored: 0 };
  const byTrigger: PartnerReview["adherence"]["byTrigger"] = {};
  let withOutcome = 0;

  for (const row of journalRows) {
    if (!byTrigger[row.trigger]) {
      byTrigger[row.trigger] = { total: 0, followed: 0, adapted: 0, skipped: 0, ignored: 0 };
    }
    byTrigger[row.trigger]!.total += 1;
    if (row.outcome) {
      withOutcome += 1;
      counts[row.outcome.adherence] += 1;
      byTrigger[row.trigger]![row.outcome.adherence] += 1;
    }
  }

  const followedOrAdaptedRate =
    withOutcome > 0 ? round1(((counts.followed + counts.adapted) / withOutcome) * 100) : null;

  return {
    date: refDate,
    daysWindow: windowDays,
    startDate,
    sleep: {
      nightsCount: sleepNights.length,
      avgDurationMin: mean(nums(sleepNights.map((n) => n.durationMin))) !== null
        ? round1(mean(nums(sleepNights.map((n) => n.durationMin)))!)
        : null,
      avgHrBpm: mean(nums(sleepNights.map((n) => n.hrBpm))) !== null
        ? round1(mean(nums(sleepNights.map((n) => n.hrBpm)))!)
        : null,
      avgHrvMs: mean(nums(sleepNights.map((n) => n.hrvMs))) !== null
        ? round1(mean(nums(sleepNights.map((n) => n.hrvMs)))!)
        : null,
      avgRespRate: mean(nums(sleepNights.map((n) => n.respRate))) !== null
        ? round1(mean(nums(sleepNights.map((n) => n.respRate)))!)
        : null,
      avgScore: mean(nums(sleepNights.map((n) => n.score))) !== null
        ? round1(mean(nums(sleepNights.map((n) => n.score)))!)
        : null,
      baseline28d: sleepSummary.baseline,
      periodShift,
    },
    intake: computeRollingIntakeStats(intakeRows, windowDays),
    body,
    adherence: {
      totalEntries: journalRows.length,
      withOutcome,
      counts,
      followedOrAdaptedRate,
      byTrigger,
    },
  };
}

export function formatPartnerReviewText(r: PartnerReview): string {
  const lines: string[] = [];
  lines.push(`Review (${r.daysWindow}d: ${r.startDate} .. ${r.date})`);
  lines.push(
    `Sleep: ${r.sleep.nightsCount} nights, avg ${r.sleep.avgDurationMin !== null ? round1(r.sleep.avgDurationMin / 60) + "h" : "-"}, HR ${r.sleep.avgHrBpm ?? "-"}, HRV ${r.sleep.avgHrvMs ?? "-"}`,
  );
  lines.push(
    `Intake: ${r.intake.loggedDays}/${r.daysWindow} days, avg ${r.intake.avgKcal ?? "-"} kcal / ${r.intake.avgProtein ?? "-"}g P / ${r.intake.avgSodium ?? "-"}mg Na`,
  );
  const tr = r.body.training;
  const wDelta = tr.deltasVsPrevWindow.workoutCount;
  const tParts: string[] = [
    `${tr.workoutCount} workouts (${wDelta >= 0 ? "+" : ""}${wDelta} vs prev)`,
    `${tr.workingSets} sets`,
    `${tr.tonnageKg}kg`,
  ];
  if (tr.cardioMin > 0) tParts.push(`${tr.cardioMin}m cardio`);
  const d = r.body.deltas;
  const deltaParts: string[] = [];
  if (d.weightKg) deltaParts.push(`weight ${d.weightKg.delta >= 0 ? "+" : ""}${d.weightKg.delta}kg`);
  if (d.smmKg) deltaParts.push(`SMM ${d.smmKg.delta >= 0 ? "+" : ""}${d.smmKg.delta}kg`);
  if (d.bodyFatPct) deltaParts.push(`BF ${d.bodyFatPct.delta >= 0 ? "+" : ""}${d.bodyFatPct.delta}%`);
  if (d.waistCm) deltaParts.push(`waist ${d.waistCm.delta >= 0 ? "+" : ""}${d.waistCm.delta}cm`);
  lines.push(`Body: ${tParts.join(", ")}${deltaParts.length ? ` | ${deltaParts.join(", ")}` : ""}`);
  const progressing = tr.exerciseProgression.filter((e) => e.trend === "progressing");
  if (progressing.length > 0) {
    lines.push(
      `Progressing: ${progressing
        .slice(0, 4)
        .map((e) =>
          e.est1RmDeltaKg !== null
            ? `${e.name} e1RM ${e.est1RmDeltaKg >= 0 ? "+" : ""}${e.est1RmDeltaKg}kg`
            : `${e.name} improving`,
        )
        .join(", ")}`,
    );
  }
  lines.push(
    `Adherence: ${r.adherence.followedOrAdaptedRate !== null ? r.adherence.followedOrAdaptedRate + "%" : "-"} (${r.adherence.withOutcome}/${r.adherence.totalEntries} with outcome)`,
  );
  return lines.join("\n");
}

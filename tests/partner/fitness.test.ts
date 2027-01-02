import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saveHealthProfile } from "../../src/shared/profile";
import { defaultPrefs, saveCookingPrefs } from "../../src/cooking/state";
import {
  estimate1RmKg,
  findExercise,
  lbToKg,
  resolveCardioMetrics,
  resolveRpeRir,
  searchExercises,
} from "../../src/partner/exercises";
import {
  loadBodySummary,
  loadTrainingProfile,
  loadTrainingTrends,
  logCheckin,
  logWorkout,
  saveTrainingProfile,
} from "../../src/partner/body";
import { describePartnerSchema, runReadOnlyQuery, validateReadOnlySql } from "../../src/partner/db";
import { checkIntake, listFavorites, loadIntakeRange } from "../../src/partner/intake";
import { loadResolvedJournal } from "../../src/partner/journal";
import { ingestSleepNight, loadSleepNights } from "../../src/partner/sleep";
import { buildPartnerReview, buildPartnerStatus } from "../../src/partner/status";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "hp-fitness-unit-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

async function seedDefaultProfile(root: string): Promise<void> {
  await saveHealthProfile(
    {
      sex: "m",
      age: 30,
      heightCm: 172,
      weightKg: 70,
      work: "sedentary",
      trainingDays: [1, 2, 3, 4, 5],
      trainingTime: "evening",
      goal: "gain",
      weightLog: [{ date: "2027-01-01", kg: 70 }],
      updatedAt: "2027-01-01T00:00:00.000Z",
    },
    root,
  );
  await saveCookingPrefs({ ...defaultPrefs(), region: "CN" }, root);
}

test("legacy v1 JSON/JSONL files auto-migrate idempotently into health.db without deleting originals", async () => {
  mkdirSync(join(dir, "sleep"), { recursive: true });
  mkdirSync(join(dir, "intake"), { recursive: true });
  mkdirSync(join(dir, "body"), { recursive: true });
  mkdirSync(join(dir, "journal"), { recursive: true });

  const sleepFile = join(dir, "sleep", "nights.json");
  writeFileSync(
    sleepFile,
    JSON.stringify({
      version: 1,
      nights: {
        "2026-12-31": {
          date: "2026-12-31",
          durationMin: 460,
          bedtime: "23:30",
          hrBpm: 53,
          hrvMs: 65,
          source: "eight_sleep",
          tags: [],
          updatedAt: "2026-12-31T08:00:00.000Z",
        },
      },
      updatedAt: "2026-12-31T08:00:00.000Z",
    }),
  );

  const favFile = join(dir, "intake", "favorites.json");
  writeFileSync(
    favFile,
    JSON.stringify({
      version: 1,
      items: [
        {
          id: "fav_legacy",
          name: "eggs + milk",
          slot: "breakfast",
          mode: "assembly",
          items: [],
          totals: { kcal: 320, protein: 24, fat: 14, carbs: 20, sodium: 280 },
          tags: [],
          usedCount: 3,
          updatedAt: "2026-12-31T08:00:00.000Z",
        },
      ],
      updatedAt: "2026-12-31T08:00:00.000Z",
    }),
  );

  const intakeFile = join(dir, "intake", "2026-12.jsonl");
  writeFileSync(
    intakeFile,
    JSON.stringify({
      id: "in_legacy",
      date: "2026-12-31",
      slot: "lunch",
      mode: "delivery",
      precision: "estimated",
      items: [],
      totals: { kcal: 700, protein: 40, fat: 22, carbs: 80, sodium: 900 },
      tags: ["out"],
      createdAt: "2026-12-31T12:00:00.000Z",
    }) + "\n",
  );

  const bodyFile = join(dir, "body", "events.jsonl");
  writeFileSync(
    bodyFile,
    [
      JSON.stringify({
        kind: "workout",
        id: "wk_legacy",
        date: "2026-12-31",
        summary: "legacy push session",
        rpe: 7,
        tags: ["legacy"],
        createdAt: "2026-12-31T18:00:00.000Z",
      }),
      JSON.stringify({
        kind: "checkin",
        id: "ck_legacy",
        date: "2026-12-31",
        energy: 4,
        soreness: 2,
        tags: [],
        createdAt: "2026-12-31T09:00:00.000Z",
      }),
      JSON.stringify({
        kind: "measure",
        id: "ms_legacy",
        date: "2026-12-31",
        source: "dexa",
        smmKg: 31.0,
        bodyFatPct: 15.0,
        createdAt: "2026-12-31T10:00:00.000Z",
      }),
    ].join("\n") + "\n",
  );

  const journalFile = join(dir, "journal", "2026-12.jsonl");
  writeFileSync(
    journalFile,
    [
      JSON.stringify({
        kind: "entry",
        id: "j_legacy",
        date: "2026-12-31",
        timestamp: "2026-12-31T08:00:00.000Z",
        trigger: "morning_brief",
        proactive: true,
        action: "Legacy advice",
        tags: [],
      }),
      JSON.stringify({
        kind: "outcome",
        refId: "j_legacy",
        date: "2026-12-31",
        timestamp: "2026-12-31T20:00:00.000Z",
        adherence: "followed",
      }),
    ].join("\n") + "\n",
  );

  // Trigger open & migration twice to confirm idempotency
  const nights1 = await loadSleepNights(dir);
  const nights2 = await loadSleepNights(dir);
  expect(nights1["2026-12-31"]?.durationMin).toBe(460);
  expect(Object.keys(nights2).length).toBe(1);

  expect((await listFavorites(dir))[0]?.name).toBe("eggs + milk");
  expect((await loadIntakeRange("2026-12-31", "2026-12-31", dir)).length).toBe(1);
  expect((await loadResolvedJournal("2026-12-31", "2026-12-31", dir))[0]?.outcome?.adherence).toBe("followed");

  // Legacy summary-only workout remains readable in status/review/summary without error
  const summary = await loadBodySummary("2026-12-31", 7, dir);
  expect(summary.workoutCount).toBe(1);
  expect(summary.workouts[0]?.summary).toBe("legacy push session");
  expect(summary.checkins.length).toBe(1);
  expect(summary.latestBySource.dexa?.smmKg).toBe(31.0);

  const status = await buildPartnerStatus(dir, "2026-12-31");
  expect(status.body.latestWorkout?.summary).toBe("legacy push session");
  const review = await buildPartnerReview(dir, 7, "2026-12-31");
  expect(review.body.workoutCount).toBe(1);

  // Original legacy files must remain untouched
  expect(existsSync(sleepFile)).toBe(true);
  expect(existsSync(intakeFile)).toBe(true);
  expect(existsSync(bodyFile)).toBe(true);
  expect(existsSync(journalFile)).toBe(true);
  expect(existsSync(join(dir, "health.db"))).toBe(true);
});

test("deterministic physiology math: lb/kg, perSide tonnage, Epley 1RM, RPE/RIR, ACSM running & 2024 Compendium", async () => {
  await seedDefaultProfile(dir);

  expect(lbToKg(135)).toBe(61.23);
  expect(estimate1RmKg(60, 8)).toBe(76);
  expect(estimate1RmKg(100, 1)).toBe(100);
  expect(estimate1RmKg(40, 15)).toBeNull();
  expect(resolveRpeRir(8, undefined)).toEqual({ rpe: 8, rir: 2 });
  expect(resolveRpeRir(undefined, 3)).toEqual({ rpe: 7, rir: 3 });

  const runCat = findExercise("跑步机");
  expect(runCat?.id).toBe("treadmill_run");
  const run = resolveCardioMetrics({ durationMin: 20, speedKmh: 9, inclinePct: 0 }, runCat, 70);
  expect(run.distanceKm).toBe(3);
  expect(run.paceMinPerKm).toBe(6.67);
  expect(run.kcalMethod).toBe("acsm_running");
  // S = 150 m/min -> VO2 = 0.2*150 + 3.5 = 33.5 -> (33.5*70/1000)*5*20 = 234.5 -> 235 kcal
  expect(run.estimatedKcal).toBe(235);
  expect(run.intensity).toBe("vigorous");

  const bikeCat = findExercise("动感单车");
  const bike = resolveCardioMetrics({ durationMin: 30, watts: 140 }, bikeCat, 70);
  expect(bike.kcalMethod).toBe("compendium_2024:01228");
  expect(bike.estimatedKcal).toBe(280); // 8.0 * 70 * 0.5

  const rowCat = findExercise("rowing machine");
  const row = resolveCardioMetrics({ durationMin: 20, watts: 120 }, rowCat, 70);
  expect(row.kcalMethod).toBe("compendium_2024:02072");

  expect(searchExercises({ pattern: "vertical_pull" }).some((e) => e.id === "lat_pulldown")).toBe(true);

  // Acceptance #1 + lb/kg + perSide dumbbell check
  const wk = await logWorkout(
    {
      date: "2027-01-02",
      source: "voice",
      rpe: 8,
      exercises: [
        { name: "卧推", setCount: 4, reps: 8, weight: 60, unit: "kg" },
        { name: "哑铃划船", sets: [{ count: 3, reps: 10, weightLb: 50, perSide: true }] },
        { name: "深蹲", setCount: 1, reps: 5, weightLb: 135 },
        { name: "跑步机", durationMin: 20, speedKmh: 9 },
      ],
    },
    dir,
  );
  expect(wk.exercises?.[0]?.exerciseId).toBe("barbell_bench_press");
  expect(wk.exercises?.[0]?.muscleGroups).toContain("chest");
  expect(wk.exercises?.[0]?.sets.reduce((s, x) => s + (x.tonnageKg ?? 0), 0)).toBe(1920);
  expect(wk.exercises?.[0]?.sets[0]?.est1RmKg).toBe(76);

  // Dumbbell row: 50 lb = 22.68 kg per hand, effective = 45.36 kg * 10 = 453.6 kg per set
  expect(wk.exercises?.[1]?.sets[0]?.weightKg).toBe(22.68);
  expect(wk.exercises?.[1]?.sets[0]?.effectiveWeightKg).toBe(45.36);
  expect(wk.exercises?.[1]?.sets[0]?.tonnageKg).toBe(453.6);

  // Squat 135 lb -> 61.23 kg
  expect(wk.exercises?.[2]?.sets[0]?.weightKg).toBe(61.23);
  expect(wk.stats?.workingSets).toBe(8);
  expect(wk.stats?.cardioMin).toBe(20);
  expect(wk.stats?.cardioKm).toBe(3);

  const st = await buildPartnerStatus(dir, "2027-01-02");
  expect(st.body.latestWorkout?.tonnageKg).toBe(wk.stats?.tonnageKg);
  expect(st.body.planningSignals.recentExercises.some((e) => e.exerciseId === "barbell_bench_press")).toBe(true);

  // Duplicate externalId rejected
  await logWorkout({ date: "2027-01-02", summary: "watch sync", externalId: "hk-123" }, dir);
  await expect(
    logWorkout({ date: "2027-01-02", summary: "watch sync dup", externalId: "hk-123" }, dir),
  ).rejects.toThrow("hk-123");
});

test("Acceptance #2: Saturday defaults to rest target and switches to training target after logging workout", async () => {
  await seedDefaultProfile(dir);
  // 2027-01-02 is Saturday (ISO weekday 6), NOT in [1,2,3,4,5]
  const before = await buildPartnerStatus(dir, "2027-01-02");
  expect(before.weekday).toBe(6);
  expect(before.profile.isTrainingDay).toBe(false);
  expect(before.profile.trainingDaySource).toBe("schedule");
  expect(before.targets?.kind).toBe("rest");
  expect(before.targets?.dayTargetsByKind?.training.kcal).toBeGreaterThan(before.targets?.kcal ?? 0);

  const chkBefore = await checkIntake(
    { date: "2027-01-02", items: [{ name: "rice bowl", kcal: 600, protein: 40, fat: 15, carbs: 75, sodium: 600 }] },
    dir,
  );
  expect(chkBefore.todayTargets?.kind).toBe("rest");

  await logWorkout(
    {
      date: "2027-01-02",
      exercises: [{ name: "卧推", setCount: 4, reps: 8, weightKg: 60 }],
    },
    dir,
  );

  const after = await buildPartnerStatus(dir, "2027-01-02");
  expect(after.profile.isTrainingDay).toBe(true);
  expect(after.profile.trainingDaySource).toBe("workout_logged");
  expect(after.targets?.kind).toBe("training");
  expect(after.targets?.kcal).toBe(after.targets?.dayTargetsByKind?.training.kcal);
});

test("Acceptance #4 & #5: 4 workouts/7d, PR detection, prev window comparison, checkin+HRV, sleepRecoveryAlignment", async () => {
  await seedDefaultProfile(dir);

  // Baseline sleep nights (2026-12-20 .. 2026-12-29, HRV ~68, HR ~52)
  for (let d = 20; d <= 29; d++) {
    await ingestSleepNight(
      {
        date: `2026-12-${String(d).padStart(2, "0")}`,
        durationMin: 465,
        bedtime: "23:30",
        hrBpm: 52,
        hrvMs: 68,
        respRate: 14,
      },
      dir,
    );
  }
  // 2026-12-30 night after rest day (2026-12-29)
  await ingestSleepNight({ date: "2026-12-30", durationMin: 470, hrBpm: 52, hrvMs: 69 }, dir);
  // 2026-12-31 night after training day (2026-12-30)
  await ingestSleepNight({ date: "2026-12-31", durationMin: 430, hrBpm: 55, hrvMs: 60 }, dir);
  // 2027-01-01 night after training day (2026-12-31)
  await ingestSleepNight({ date: "2027-01-01", durationMin: 420, hrBpm: 56, hrvMs: 59 }, dir);
  // 2027-01-02 night after rest day (2027-01-01) — >10% lower HRV too
  await ingestSleepNight({ date: "2027-01-02", durationMin: 440, hrBpm: 55, hrvMs: 60 }, dir);

  // Previous 7d workout (2026-12-23)
  await logWorkout(
    { date: "2026-12-23", exercises: [{ name: "卧推", setCount: 3, reps: 8, weightKg: 55 }] },
    dir,
  );

  // Current 7d: 4 workouts (2026-12-27 .. 2027-01-02)
  await logWorkout(
    { date: "2026-12-27", rpe: 7, exercises: [{ name: "深蹲", setCount: 4, reps: 6, weightKg: 70 }] },
    dir,
  );
  await logWorkout(
    { date: "2026-12-29", rpe: 8, exercises: [{ name: "卧推", setCount: 4, reps: 8, weightKg: 60 }] },
    dir,
  );
  await logWorkout(
    { date: "2026-12-30", rpe: 8, exercises: [{ name: "引体向上", setCount: 4, reps: 8 }] },
    dir,
  );
  const w4 = await logWorkout(
    { date: "2026-12-31", rpe: 8.5, exercises: [{ name: "卧推", setCount: 4, reps: 8, weightKg: 62.5 }] },
    dir,
  );

  expect(w4.progression?.[0]?.prs).toContain("weight_pr");
  expect(w4.progression?.[0]?.prs).toContain("e1rm_pr");
  expect(w4.progression?.[0]?.deltaVsLast?.topWeightKg).toBe(2.5);

  await logCheckin({ date: "2027-01-02", energy: 3, soreness: 4, mood: "tired" }, dir);

  const st = await buildPartnerStatus(dir, "2027-01-02");
  expect(st.body.latestCheckin?.soreness).toBe(4);
  expect(st.sleep.deltas.hrvMs?.pctDelta).toBeLessThan(-10);
  expect(st.body.rolling7d.workoutCount).toBe(4);
  expect(st.body.rolling7d.prev7d.workoutCount).toBe(1);

  const rev = await buildPartnerReview(dir, 7, "2027-01-02");
  expect(rev.body.training.workoutCount).toBe(4);
  expect(rev.body.training.setsByMuscleGroup.chest).toBe(8);
  expect(rev.body.training.setsByMuscleGroup.legs).toBe(4);
  expect(rev.body.training.setsByMuscleGroup.back).toBe(4);
  expect(rev.body.training.deltasVsPrevWindow.tonnageKg).toBeGreaterThan(0);
  // Preceding day had workout: 12-27 -> 12-28, 12-29 -> 12-30, 12-30 -> 12-31, 12-31 -> 01-01 (4 nights)
  // Preceding day was rest:     12-26 -> 12-27, 12-28 -> 12-29, 01-01 -> 01-02 (3 nights)
  expect(rev.body.training.sleepRecoveryAlignment?.afterTrainingDay.nightsCount).toBe(4);
  expect(rev.body.training.sleepRecoveryAlignment?.afterRestDay.nightsCount).toBe(3);
  const benchProg = rev.body.training.exerciseProgression.find((e) => e.exerciseId === "barbell_bench_press");
  expect(benchProg?.trend).toBe("progressing");
  expect(benchProg?.weightDeltaKg).toBe(2.5);

  // Training profile, trends, and read-only SQL checks
  const tp = await saveTrainingProfile(
    { equipment: ["commercial_gym"], sessionMinutes: 40, experienceLevel: "novice", focus: "hypertrophy" },
    dir,
  );
  expect(tp.sessionMinutes).toBe(40);
  expect((await loadTrainingProfile(dir)).experienceLevel).toBe("novice");

  const wkTrends = await loadTrainingTrends({ groupBy: "week", days: 30, refDate: "2027-01-02" }, dir);
  expect(wkTrends.mode).toBe("bucket");
  if (wkTrends.mode === "bucket") expect(wkTrends.buckets.length).toBeGreaterThanOrEqual(2);

  const moTrends = await loadTrainingTrends({ groupBy: "month", days: 60, refDate: "2027-01-02" }, dir);
  expect(moTrends.mode).toBe("bucket");

  const exTrends = await loadTrainingTrends({ exercise: "bench", days: 60, refDate: "2027-01-02" }, dir);
  expect(exTrends.mode).toBe("exercise");
  if (exTrends.mode === "exercise") expect(exTrends.points.length).toBe(3);

  const schema = describePartnerSchema(dir);
  expect(schema.tables.some((t) => t.name === "v_daily_overview" && t.type === "view")).toBe(true);

  const q = runReadOnlyQuery("SELECT date, workout_count, tonnage_kg FROM v_daily_overview WHERE workout_count > 0 ORDER BY date", dir);
  expect(q.rowCount).toBe(5);

  expect(() => validateReadOnlySql("DROP TABLE workouts")).toThrow();
  expect(() => validateReadOnlySql("DELETE FROM workouts")).toThrow();
  expect(() => validateReadOnlySql("SELECT 1; DROP TABLE workouts")).toThrow();
  expect(() => validateReadOnlySql("PRAGMA journal_mode = DELETE")).toThrow();
});

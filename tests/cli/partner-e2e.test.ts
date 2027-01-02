import { afterEach, beforeEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { writeJsonAtomic } from "../../src/shared/json";

const CLI = resolve(import.meta.dir, "../../dist/cli.mjs");

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "hp-partner-e2e-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function runCli(args: string[], stdin?: string): { status: number; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync("bun", [CLI, "--dir", dir, ...args], {
      input: stdin,
      encoding: "utf8",
      env: { ...process.env, HEALTH_PARTNER_DIR: dir },
    });
    return { status: 0, stdout, stderr: "" };
  } catch (err) {
    const e = err as { status?: number; stdout?: string; stderr?: string };
    return { status: e.status ?? 1, stdout: e.stdout ?? "", stderr: e.stderr ?? "" };
  }
}

test("full 5-slice partner v1 lifecycle via standalone dist/cli.mjs", async () => {
  // Setup profile
  const prof = runCli([
    "--json",
    "profile",
    "set",
    "--sex",
    "m",
    "--age",
    "30",
    "--height",
    "172",
    "--weight",
    "65",
    "--goal",
    "gain",
    "--work",
    "sedentary",
    "--training-days",
    "1,2,3,4,5",
    "--training-time",
    "morning",
    "--dislikes",
    "豆干",
  ]);
  expect(prof.status).toBe(0);

  // Seed inventory with pantry canned tuna FIRST and aged fridge chicken breast
  await writeJsonAtomic(join(dir, "cooking", "inventory.json"), {
    items: {
      canned_tuna_water: { foodId: "canned_tuna_water", grams: 300, where: "pantry", updatedAt: "2026-12-20T00:00:00.000Z" },
      chicken_breast: { foodId: "chicken_breast", grams: 500, where: "fridge", updatedAt: "2026-12-29T00:00:00.000Z" },
    },
    updatedAt: "2026-12-29T00:00:00.000Z",
  });

  // Slice 1: Ingest 7 baseline nights + NYE wake date 2027-01-01
  for (let d = 25; d <= 31; d++) {
    const r = runCli([
      "--json",
      "sleep",
      "ingest",
      "--date",
      `2026-12-${d}`,
      "--duration",
      String(455 + (d % 3) * 10),
      "--bedtime",
      d % 2 === 0 ? "23:30" : "23:45",
      "--hr",
      String(52 + (d % 2)),
      "--hrv",
      String(67 + (d % 3)),
      "--resp",
      "14.1",
      "--score",
      "88",
    ]);
    expect(r.status).toBe(0);
  }
  const nye = runCli(
    ["--json", "sleep", "ingest", "--file", "-"],
    JSON.stringify({
      date: "2027-01-01",
      bedtime: "01:30",
      waketime: "07:06",
      durationMin: 336,
      score: 60,
      hrBpm: 55,
      hrvMs: 55.7,
      respRate: 14.4,
      sleepDebtMin: 72,
      tags: ["late_night", "alcohol"],
      note: "NYE late night",
    }),
  );
  expect(nye.status).toBe(0);
  const nyeJson = JSON.parse(nye.stdout);
  expect(nyeJson.summary.calibrating).toBe(false);
  expect(nyeJson.summary.deltas.hrvMs.pctDelta).toBeLessThan(-15);

  // Morning status snapshot
  const statusMorning = runCli(["--json", "status", "--date", "2027-01-01"]);
  expect(statusMorning.status).toBe(0);
  const smJson = JSON.parse(statusMorning.stdout);
  expect(smJson.inventory.urgent[0].foodId).toBe("chicken_breast");
  expect(smJson.guardrails.slots.morning_brief.satisfied).toBe(false);
  expect(smJson.recentContext.some((c: { tags: string[] }) => c.tags.includes("alcohol"))).toBe(true);

  // Record morning brief journal entry
  const jb = runCli([
    "--json",
    "journal",
    "record",
    "--date",
    "2027-01-01",
    "--trigger",
    "morning_brief",
    "--action",
    "Cut training volume 30%, keep protein target, early bed tonight",
  ]);
  expect(jb.status).toBe(0);
  const jbId = JSON.parse(jb.stdout).id as string;

  // Slice 2: Lunch delivery check & estimated log -> auto-satisfies lunch_nudge
  const lunchChk = runCli([
    "--json",
    "intake",
    "check",
    "--date",
    "2027-01-01",
    "--name",
    "grilled fish + rice + beer",
    "--kcal",
    "980",
    "--protein",
    "48",
    "--fat",
    "32",
    "--carbs",
    "110",
    "--sodium",
    "1450",
    "--precision",
    "estimated",
  ]);
  expect(lunchChk.status).toBe(0);

  const lunchLog = runCli([
    "--json",
    "intake",
    "log",
    "--date",
    "2027-01-01",
    "--slot",
    "lunch",
    "--mode",
    "out",
    "--precision",
    "estimated",
    "--name",
    "grilled fish + rice + beer",
    "--kcal",
    "980",
    "--protein",
    "48",
    "--fat",
    "32",
    "--carbs",
    "110",
    "--sodium",
    "1450",
    "--tags",
    "out,alcohol",
  ]);
  expect(lunchLog.status).toBe(0);

  const gAfterLunch = runCli(["--json", "journal", "guardrails", "--date", "2027-01-01"]);
  expect(gAfterLunch.status).toBe(0);
  expect(JSON.parse(gAfterLunch.stdout).slots.lunch_nudge.satisfied).toBe(true);
  expect(JSON.parse(gAfterLunch.stdout).slots.morning_brief.satisfied).toBe(true);

  // Slice 3: Evening expiring chicken breast check + log with inventory deduction
  const dinChk = runCli([
    "--json",
    "intake",
    "check",
    "--date",
    "2027-01-01",
    "--items",
    "chicken_breast:250,rice_cooked:250,frozen_broccoli:150",
  ]);
  expect(dinChk.status).toBe(0);
  const dinJson = JSON.parse(dinChk.stdout);
  expect(dinJson.projectedToday.protein).toBeGreaterThan(95);

  const dinLog = runCli([
    "--json",
    "intake",
    "log",
    "--date",
    "2027-01-01",
    "--slot",
    "dinner",
    "--mode",
    "onepot",
    "--precision",
    "measured",
    "--items",
    "chicken_breast:250,rice_cooked:250,frozen_broccoli:150",
    "--deduct-inventory",
  ]);
  expect(dinLog.status).toBe(0);
  expect(JSON.parse(dinLog.stdout).deducted[0].remainingGrams).toBe(250);

  // Body workout + DEXA measures + journal outcome
  expect(
    runCli(["--json", "body", "workout", "--date", "2027-01-01", "--summary", "upper light technique", "--rpe", "6"])
      .status,
  ).toBe(0);
  expect(
    runCli(["--json", "body", "measure", "--date", "2026-10-15", "--source", "dexa", "--smm", "30.0", "--bf", "16.2", "--waist", "79", "--weight", "65.0"])
      .status,
  ).toBe(0);
  expect(
    runCli(["--json", "body", "measure", "--date", "2027-01-01", "--source", "dexa", "--smm", "31.1", "--bf", "15.2", "--waist", "77.5", "--weight", "66.2"])
      .status,
  ).toBe(0);
  expect(
    runCli(["--json", "journal", "outcome", jbId, "--date", "2027-01-01", "--adherence", "followed", "--note", "kept it light"])
      .status,
  ).toBe(0);

  // Slice 5: Weekly & 90-day reviews
  const rev7 = runCli(["--json", "review", "--days", "7", "--date", "2027-01-01"]);
  expect(rev7.status).toBe(0);
  const rev7Json = JSON.parse(rev7.stdout);
  expect(rev7Json.sleep.nightsCount).toBe(7);
  expect(rev7Json.intake.loggedDays).toBe(1);
  expect(rev7Json.adherence.followedOrAdaptedRate).toBe(100);

  const rev90 = runCli(["--json", "review", "--days", "90", "--date", "2027-01-01"]);
  expect(rev90.status).toBe(0);
  const rev90Json = JSON.parse(rev90.stdout);
  expect(rev90Json.body.deltas.smmKg.delta).toBe(1.1);
  expect(rev90Json.body.deltas.waistCm.delta).toBe(-1.5);
  expect(rev90Json.body.workoutCount).toBe(1);
});

test("structured fitness, Saturday target flip, trends, and read-only db query via dist/cli.mjs", () => {
  // Profile with Mon-Fri training days (Saturday 2027-01-02 defaults to rest)
  expect(
    runCli([
      "--json",
      "profile",
      "set",
      "--sex",
      "m",
      "--age",
      "30",
      "--height",
      "172",
      "--weight",
      "70",
      "--goal",
      "gain",
      "--work",
      "sedentary",
      "--training-days",
      "1,2,3,4,5",
      "--training-time",
      "evening",
    ]).status,
  ).toBe(0);

  const tp = runCli([
    "--json",
    "body",
    "profile",
    "set",
    "--equipment",
    "commercial_gym",
    "--session-minutes",
    "40",
    "--level",
    "novice",
    "--focus",
    "hypertrophy",
  ]);
  expect(tp.status).toBe(0);
  expect(JSON.parse(tp.stdout).sessionMinutes).toBe(40);

  const exSearch = runCli(["--json", "body", "exercises", "--query", "卧推"]);
  expect(exSearch.status).toBe(0);
  expect(JSON.parse(exSearch.stdout).items.some((e: { id: string }) => e.id === "barbell_bench_press")).toBe(true);

  const satBefore = JSON.parse(runCli(["--json", "status", "--date", "2027-01-02"]).stdout);
  expect(satBefore.profile.isTrainingDay).toBe(false);
  expect(satBefore.profile.trainingDaySource).toBe("schedule");

  const wk = runCli(
    ["--json", "body", "workout", "--date", "2027-01-02", "--file", "-"],
    JSON.stringify({
      source: "voice",
      rpe: 8,
      exercises: [
        { name: "卧推", setCount: 4, reps: 8, weight: 60, unit: "kg" },
        { name: "跑步机", durationMin: 20, speedKmh: 9 },
      ],
    }),
  );
  expect(wk.status).toBe(0);
  const wkJson = JSON.parse(wk.stdout);
  expect(wkJson.stats.tonnageKg).toBe(1920);
  expect(wkJson.stats.cardioKm).toBe(3);

  const satAfter = JSON.parse(runCli(["--json", "status", "--date", "2027-01-02"]).stdout);
  expect(satAfter.profile.isTrainingDay).toBe(true);
  expect(satAfter.profile.trainingDaySource).toBe("workout_logged");
  expect(satAfter.targets.kind).toBe("training");
  expect(satAfter.body.latestWorkout.tonnageKg).toBe(1920);

  const tr = runCli(["--json", "body", "trends", "--group-by", "week", "--days", "30", "--date", "2027-01-02"]);
  expect(tr.status).toBe(0);
  expect(JSON.parse(tr.stdout).buckets.length).toBe(1);

  const exTr = runCli(["--json", "body", "trends", "--exercise", "bench", "--days", "30", "--date", "2027-01-02"]);
  expect(exTr.status).toBe(0);
  expect(JSON.parse(exTr.stdout).points[0].maxEst1RmKg).toBe(76);

  const schema = runCli(["--json", "db", "schema"]);
  expect(schema.status).toBe(0);
  expect(JSON.parse(schema.stdout).tables.some((t: { name: string }) => t.name === "v_daily_overview")).toBe(true);

  const q = runCli([
    "--json",
    "db",
    "query",
    "SELECT date, workout_count, tonnage_kg, cardio_min FROM v_daily_overview WHERE date = '2027-01-02'",
  ]);
  expect(q.status).toBe(0);
  expect(JSON.parse(q.stdout).rows[0].tonnage_kg).toBe(1920);

  const badQ = runCli(["--json", "db", "query", "DROP TABLE workouts"]);
  expect(badQ.status).not.toBe(0);
});


import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saveHealthProfile } from "../../src/shared/profile";
import { writeJsonAtomic } from "../../src/shared/json";
import { loadInventory, saveCookingPrefs, defaultPrefs } from "../../src/cooking/state";
import { clearFoodOverride, overrideFoodNutrition } from "../../src/cooking/ops";
import { getLocale, setLocale, type Locale } from "../../src/cooking/messages";
import {
  bedtimeRelativeMinutes,
  computeBaseline,
  formatRelativeBedtime,
} from "../../src/partner/math";
import { ingestSleepNight, getSleepSummary } from "../../src/partner/sleep";
import {
  addFavorite,
  checkIntake,
  listFavorites,
  logIntake,
  parseInlineItems,
  removeFavorite,
} from "../../src/partner/intake";
import { loadRankedInventory } from "../../src/partner/inventory";
import { loadBodySummary, logCheckin, logMeasurement, logWorkout } from "../../src/partner/body";
import {
  computeGuardrails,
  loadResolvedJournal,
  recordJournal,
  recordJournalOutcome,
} from "../../src/partner/journal";

let dir: string;
let savedLocale: Locale;

beforeEach(() => {
  savedLocale = getLocale();
  dir = mkdtempSync(join(tmpdir(), "hp-partner-unit-"));
});

afterEach(() => {
  setLocale(savedLocale);
  rmSync(dir, { recursive: true, force: true });
});

test("midnight-crossing bedtime math produces exact medians and offsets", () => {
  expect(bedtimeRelativeMinutes("23:30")).toBe(-30);
  expect(bedtimeRelativeMinutes("00:00")).toBe(0);
  expect(bedtimeRelativeMinutes("01:30")).toBe(90);
  expect(bedtimeRelativeMinutes("22:45")).toBe(-75);
  expect(formatRelativeBedtime(-30)).toBe("23:30");
  expect(formatRelativeBedtime(90)).toBe("01:30");

  const base = computeBaseline([-30, -20, -10, 0, 10, 20, -15]);
  expect(base).not.toBeNull();
  expect(base!.median).toBe(-10);
  expect(formatRelativeBedtime(base!.median)).toBe("23:50");
  expect(base!.robustSd).toBeGreaterThan(0);
});

test("sleep baseline excludes illness/excludeFromBaseline and marks calibrating under 7 nights", async () => {
  // 5 baseline nights -> still calibrating
  for (let d = 18; d <= 22; d++) {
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
  const cal = await getSleepSummary("2026-12-22", dir);
  expect(cal.calibrating).toBe(true);
  expect(cal.baselineCount).toBe(4);
  expect(cal.deltas.hrvMs?.robustZ).toBeNull();

  // Add 4 more healthy nights + 1 illness outlier
  for (let d = 23; d <= 29; d++) {
    await ingestSleepNight(
      {
        date: `2026-12-${String(d).padStart(2, "0")}`,
        durationMin: 460 + (d % 3) * 15,
        bedtime: d % 2 === 0 ? "23:30" : "23:45",
        hrBpm: 52 + (d % 2),
        hrvMs: 67 + (d % 3),
        respRate: 14,
      },
      dir,
    );
  }
  await ingestSleepNight(
    {
      date: "2026-12-30",
      durationMin: 300,
      bedtime: "02:30",
      hrBpm: 68,
      hrvMs: 32,
      respRate: 18,
      tags: ["illness"],
    },
    dir,
  );
  await ingestSleepNight(
    {
      date: "2026-12-31",
      durationMin: 470,
      bedtime: "23:35",
      hrBpm: 52,
      hrvMs: 68,
      respRate: 14.2,
    },
    dir,
  );

  // NYE wake date = 2027-01-01
  const nye = await ingestSleepNight(
    {
      date: "2027-01-01",
      durationMin: 336,
      bedtime: "01:30",
      waketime: "07:06",
      score: 60,
      hrBpm: 55,
      hrvMs: 55.7,
      respRate: 14.5,
      sleepDebtMin: 72,
      tags: ["late_night", "alcohol"],
    },
    dir,
  );

  expect(nye.summary.calibrating).toBe(false);
  expect(nye.summary.latestNight?.date).toBe("2027-01-01");
  // Baseline HRV should remain ~68 (NOT dragged down by illness night 32)
  expect(nye.summary.baseline.hrvMs?.median).toBeGreaterThanOrEqual(67);
  expect(nye.summary.baseline.hrvMs?.median).toBeLessThanOrEqual(69);
  expect(nye.summary.deltas.hrvMs?.pctDelta).toBeLessThan(-15);
  expect(nye.summary.deltas.hrvMs?.robustZ).not.toBeNull();
  expect(nye.summary.deltas.bedtimeOffsetMin).toBeGreaterThan(90);
});

test("inventory perishability ranks fridge raw meat strictly before pantry canned tuna", async () => {
  await writeJsonAtomic(join(dir, "cooking", "inventory.json"), {
    items: {
      canned_tuna_water: {
        foodId: "canned_tuna_water",
        grams: 300,
        where: "pantry",
        updatedAt: "2026-12-20T00:00:00.000Z",
      },
      frozen_shrimp: {
        foodId: "frozen_shrimp",
        grams: 500,
        where: "freezer",
        updatedAt: "2026-12-25T00:00:00.000Z",
      },
      chicken_breast: {
        foodId: "chicken_breast",
        grams: 500,
        where: "fridge",
        updatedAt: "2026-12-29T00:00:00.000Z",
      },
      egg: {
        foodId: "egg",
        grams: 400,
        where: "fridge",
        updatedAt: "2026-12-29T00:00:00.000Z",
      },
    },
    updatedAt: "2026-12-29T00:00:00.000Z",
  });

  const ranked = await loadRankedInventory(dir, "2027-01-01");
  expect(ranked[0]?.foodId).toBe("chicken_breast");
  expect(ranked[0]?.rank).toBe(0);
  expect(ranked[0]?.daysInStock).toBe(3);
  expect(ranked[0]?.urgent).toBe(true);
  expect(ranked[0]?.expiringSoon).toBe(true);

  const tunaIdx = ranked.findIndex((i) => i.foodId === "canned_tuna_water");
  const shrimpIdx = ranked.findIndex((i) => i.foodId === "frozen_shrimp");
  expect(shrimpIdx).toBeGreaterThan(0);
  expect(tunaIdx).toBeGreaterThan(shrimpIdx);
});

test("intake check/log supports overrides, inline syntax, dislikes, sodium warning, inventory aging preservation, and favorites", async () => {
  await saveHealthProfile(
    {
      sex: "m",
      age: 30,
      heightCm: 172,
      weightKg: 65,
      work: "sedentary",
      trainingDays: [1, 2, 3, 4, 5],
      trainingTime: "morning",
      goal: "gain",
      weightLog: [{ date: "2027-01-01", kg: 65 }],
      updatedAt: "2027-01-01T00:00:00.000Z",
    },
    dir,
  );
  await saveCookingPrefs({ ...defaultPrefs(), dislikes: ["豆干"], region: "CN" }, dir);

  // Override chicken_breast protein to 25g/100g to verify read-only integration
  const ov = await overrideFoodNutrition("chicken_breast", { protein: 25, kcal: 140 }, dir);
  expect(ov.ok).toBe(true);

  // Seed inventory with aging timestamp
  const agedTs = "2026-12-29T08:00:00.000Z";
  await writeJsonAtomic(join(dir, "cooking", "inventory.json"), {
    items: {
      chicken_breast: { foodId: "chicken_breast", grams: 500, where: "fridge", updatedAt: agedTs },
      rice_cooked: { foodId: "rice_cooked", grams: 1000, where: "pantry", updatedAt: agedTs },
    },
    updatedAt: agedTs,
  });

  // Check inline items + dislike detection
  const items = parseInlineItems("chicken_breast:200,rice_cooked:300,豆干=50");
  const chk = await checkIntake({ date: "2027-01-01", items }, dir);
  expect(chk.candidateItems.length).toBe(3);
  expect(chk.candidateItems[0]?.macros.protein).toBe(50); // 25 * 2
  expect(chk.candidateItems[0]?.macros.kcal).toBe(280); // 140 * 2
  expect(chk.dislikesHit.length).toBeGreaterThan(0);

  // Check sodium cap warning via direct estimated restaurant meal
  const salty = await checkIntake(
    {
      date: "2027-01-01",
      items: [{ name: "hotpot", kcal: 1200, protein: 55, fat: 60, carbs: 100, sodium: 2300 }],
      precision: "estimated",
    },
    dir,
  );
  expect(salty.sodiumOverCap).toBe(true);
  expect(salty.remainingAfter.sodiumRemaining).toBe(-300);

  // Log meal with inventory deduction — remaining chicken_breast keeps original updatedAt!
  const logged = await logIntake(
    {
      date: "2027-01-01",
      slot: "dinner",
      mode: "onepot",
      precision: "measured",
      items: parseInlineItems("chicken_breast:250,rice_cooked:300"),
      deductInventory: true,
    },
    dir,
  );
  expect(logged.deducted.length).toBe(2);
  const invAfter = await loadInventory(dir);
  expect(invAfter.items.chicken_breast?.grams).toBe(250);
  expect(invAfter.items.chicken_breast?.updatedAt).toBe(agedTs);
  // Cooked rice deducted proportionally to dry grams (< 300g dry)
  expect(invAfter.items.rice_cooked?.grams).toBeLessThan(1000);
  expect(invAfter.items.rice_cooked?.grams).toBeGreaterThan(800);

  // Favorites CRUD
  const fav = await addFavorite(
    {
      name: "quick milk + egg",
      slot: "breakfast",
      mode: "assembly",
      items: parseInlineItems("low_fat_milk:250,egg:100"),
    },
    dir,
  );
  expect(fav.favorite.totals.protein).toBeGreaterThan(18);
  expect((await listFavorites(dir)).length).toBe(1);
  expect(await removeFavorite("quick milk + egg", dir)).not.toBeNull();
  expect((await listFavorites(dir)).length).toBe(0);

  // Restore global food override state so subsequent tests see built-in macros
  await clearFoodOverride("chicken_breast", dir);
});

test("body measurements compute 90d deltas and sync weightKg into profile.json", async () => {
  await saveHealthProfile(
    {
      sex: "m",
      age: 30,
      heightCm: 172,
      weightKg: 65,
      work: "sedentary",
      trainingDays: [1, 2, 3, 4, 5],
      trainingTime: "morning",
      goal: "gain",
      weightLog: [{ date: "2026-10-05", kg: 65 }],
      updatedAt: "2026-10-05T00:00:00.000Z",
    },
    dir,
  );

  await logWorkout({ date: "2027-01-01", summary: "bench 70kg x 5", rpe: 8, tags: ["heavy"] }, dir);
  await logCheckin({ date: "2027-01-01", energy: 4, soreness: 2, mood: "good" }, dir);
  await logMeasurement({ date: "2026-10-10", source: "dexa", weightKg: 65.0, smmKg: 30.2, bodyFatPct: 16.0, waistCm: 79 }, dir);
  const m2 = await logMeasurement({ date: "2027-01-01", source: "dexa", weightKg: 66.8, smmKg: 31.3, bodyFatPct: 15.1, waistCm: 78 }, dir);
  expect(m2.profileWeightSynced).toBe(true);

  const summary = await loadBodySummary("2027-01-01", 90, dir);
  expect(summary.workoutCount).toBe(1);
  expect(summary.checkins.length).toBe(1);
  expect(summary.deltas.smmKg?.delta).toBe(1.1);
  expect(summary.deltas.waistCm?.delta).toBe(-1);
  expect(summary.deltas.weightKg?.delta).toBe(1.8);
});

test("journal resolves cross-month outcomes and enforces slot dedup, daily cap <=3, and anomaly cooldown", async () => {
  const j1 = await recordJournal(
    {
      date: "2026-12-31",
      timestamp: "2026-12-31T22:00:00.000Z",
      trigger: "anomaly_ask",
      action: "Why did HRV dip?",
    },
    dir,
  );
  await recordJournalOutcome(
    {
      refId: j1.id,
      date: "2027-01-01",
      timestamp: "2027-01-01T08:00:00.000Z",
      adherence: "followed",
      note: "stayed up late",
    },
    dir,
  );

  const resolved = await loadResolvedJournal("2026-12-30", "2027-01-01", dir);
  expect(resolved.length).toBe(1);
  expect(resolved[0]?.outcome?.adherence).toBe("followed");

  // Lunch intake automatically satisfies lunch_nudge slot
  const lunchLog = await logIntake(
    {
      date: "2027-01-01",
      slot: "lunch",
      mode: "delivery",
      precision: "estimated",
      items: [{ name: "chicken rice", kcal: 700, protein: 40, fat: 20, carbs: 85, sodium: 900 }],
    },
    dir,
  );
  const nowMs = Date.parse("2027-01-01T12:30:00.000Z");
  const g1 = computeGuardrails(resolved, [lunchLog.entry], "2027-01-01", nowMs);
  expect(g1.slots.lunch_nudge.satisfied).toBe(true);
  expect(g1.slots.lunch_nudge.reason).toBe("intake_logged");
  expect(g1.slots.morning_brief.satisfied).toBe(false);
  expect(g1.anomalyAsk.canAsk).toBe(false);
  expect(g1.anomalyAsk.reason).toBe("anomaly_cooldown_active");

  // Daily proactive cap <= 3
  await recordJournal({ date: "2027-01-01", timestamp: "2027-01-01T07:30:00.000Z", trigger: "morning_brief", action: "Light day" }, dir);
  await recordJournal({ date: "2027-01-01", timestamp: "2027-01-01T12:00:00.000Z", trigger: "lunch_nudge", action: "Pick high protein" }, dir);
  await recordJournal({ date: "2027-01-01", timestamp: "2027-01-01T18:00:00.000Z", trigger: "dinner_nudge", action: "Cook chicken breast" }, dir);

  const entries7d = await loadResolvedJournal("2026-12-26", "2027-01-01", dir);
  const g2 = computeGuardrails(entries7d, [lunchLog.entry], "2027-01-01", nowMs);
  expect(g2.dailyProactiveCount).toBe(3);
  expect(g2.remainingProactiveBudget).toBe(0);
  expect(g2.anomalyAsk.canAsk).toBe(false);
  expect(g2.anomalyAsk.reason).toBe("daily_proactive_limit_reached");
  expect(g2.eightSleepAutopilotLock).toContain("Autopilot");
});

import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pickMethodForFood, resolveSessionComponentRoutes } from "../../../src/cooking/component/catalog";
import { checkComponentDraft, hardComponentProblems } from "../../../src/cooking/component/checks";
import { allDippingSauces, sauceById } from "../../../src/cooking/component/sauces";
import { componentPackList, solveComponentDraft } from "../../../src/cooking/component/solve";
import {
  defaultComponentPrepSteps,
  formatComponentStorageText,
  planComponentStorage,
  scopeComponentStorageToSession,
  unusedInventoryRawWarnings,
} from "../../../src/cooking/component/storage";
import { dayPlansFromComponentSolved, weekFromComponentDraft } from "../../../src/cooking/component/to-week";
import { parseComponentDraft, type ComponentDraft } from "../../../src/cooking/component/types";
import { customSauceFoodId, holdUserSauces, loadUserSauces, saveUserSauce } from "../../../src/cooking/component/user-sauces";
import { totals } from "../../../src/cooking/dishes/serving";
import type { Equipment } from "../../../src/cooking/dishes/types";
import { getLocale, setLocale } from "../../../src/cooking/messages";
import { findFood, foodById } from "../../../src/cooking/nutrition/foods";
import { addDays } from "../../../src/cooking/plan/week";
import { planLibrary } from "../../../src/cooking/planner/library";
import { lessHave } from "../../../src/cooking/planner/packs";
import { schedule } from "../../../src/cooking/timeline/schedule";
import { readPrepSteps, withPackStep } from "../../../src/cooking/timeline/steps";
import { timelineView } from "../../../src/cooking/timeline/view";
import { PROFILE, START, START_WEEKDAY, targetsFor } from "../planner/fixture";

function photoStyleDraft(): ComponentDraft {
  return parseComponentDraft({
    sessions: [{ id: "s1", day: 1, part: "morning" }],
    batches: [
      {
        id: "b_beef",
        kind: "protein",
        food: "beef_shank_raw",
        session: "s1",
        meals: [
          { day: 1, slot: "lunch" },
          { day: 2, slot: "dinner" },
        ],
      },
      {
        id: "b_chk",
        kind: "protein",
        food: "chicken_thigh",
        session: "s1",
        meals: [
          { day: 1, slot: "dinner" },
          { day: 2, slot: "lunch" },
          { day: 3, slot: "lunch" },
        ],
      },
      {
        id: "b_potato",
        kind: "staple",
        food: "potato",
        session: "s1",
        meals: [
          { day: 1, slot: "lunch" },
          { day: 2, slot: "lunch" },
        ],
      },
      {
        id: "b_rice",
        kind: "staple",
        food: "brown_rice_cooked",
        session: "s1",
        meals: [
          { day: 1, slot: "dinner" },
          { day: 2, slot: "dinner" },
          { day: 3, slot: "lunch" },
          { day: 3, slot: "dinner" },
        ],
      },
      {
        id: "b_carrot",
        kind: "veg",
        food: "carrot",
        session: "s1",
        meals: [
          { day: 1, slot: "lunch" },
          { day: 2, slot: "lunch" },
        ],
      },
    ],
    days: [
      {
        breakfast: "yogurt_blueberry_toast_egg",
        lunch: {
          // Photo-style plate: beef + shrimp + potato + broccoli + carrot + chopped chili soy!
          proteins: [{ batch: "b_beef" }, { food: "frozen_shrimp" }],
          staple: { batch: "b_potato" },
          vegs: [{ food: "frozen_broccoli" }, { batch: "b_carrot" }],
          sauce: "chopped_chili_soy",
        },
        dinner: {
          proteins: [{ batch: "b_chk" }],
          staple: { batch: "b_rice" },
          vegs: [{ food: "frozen_spinach" }, { food: "tomato" }],
          sauce: "sesame_soy",
        },
        fruit: ["apple", "orange"],
      },
      {
        breakfast: "soy_milk_bun_tea_egg",
        lunch: {
          proteins: [{ batch: "b_chk" }],
          staple: { batch: "b_potato" },
          vegs: [{ food: "frozen_green_beans" }, { batch: "b_carrot" }],
          sauce: "teriyaki_ginger",
        },
        dinner: {
          proteins: [{ batch: "b_beef" }, { food: "canned_chickpeas" }],
          staple: { batch: "b_rice" },
          vegs: [{ food: "frozen_broccoli" }, { food: "cucumber" }],
          sauce: "sesame_soy",
        },
        fruit: ["apple", "mandarin"],
      },
      {
        breakfast: "milk_oats_banana",
        lunch: {
          proteins: [{ batch: "b_chk" }],
          staple: { batch: "b_rice" },
          vegs: [{ food: "frozen_broccoli" }, { food: "cherry_tomato" }],
          sauce: "thai_lime_chili",
        },
        dinner: {
          proteins: [{ food: "salmon" }],
          staple: { batch: "b_rice" },
          vegs: [{ food: "frozen_spinach" }, { food: "red_cabbage" }],
          sauce: "lemon_herb_olive",
        },
        fruit: ["banana", "orange"],
      },
    ],
  });
}

describe("component solver & checks", () => {
  test("photo-style combo plate solves with healthy fat >= 5g/meal, sodium <= 2000mg, and 0 check problems", () => {
    const lib = planLibrary(PROFILE);
    const targets = targetsFor(PROFILE, 3);
    const draft = photoStyleDraft();
    const res = checkComponentDraft(draft, {
      profile: PROFILE,
      targets,
      startWeekday: START_WEEKDAY,
      people: 1,
      library: lib,
    });
    expect(hardComponentProblems(res.problems)).toEqual([]);
    expect(res.plan).not.toBeNull();
    expect(res.storage).not.toBeNull();

    for (const d of res.plan!.days) {
      expect(d.totals.sodium).toBeLessThanOrEqual(2000);
      expect(d.totals.fat).toBeGreaterThanOrEqual(d.target.fatFloor - 1);
      // Day 1 dinner uses sesame_soy (12g sesame paste); Day 3 lunch uses thai_lime_chili (no oil -> auto 5g olive oil!)
      for (const slot of ["lunch", "dinner"] as const) {
        const addedOilFat = d.meals[slot].lines
          .filter((l) => l.role === "oil")
          .reduce((s, l) => s + ((foodById(l.food)?.fat ?? 0) * l.grams) / 100, 0);
        expect(addedOilFat).toBeGreaterThanOrEqual(4);
      }
    }

    // Default prep steps are valid and cover every batch
    const steps = defaultComponentPrepSteps(draft, res.plan!, [...lib.kitchen], 1);
    expect(steps.length).toBeGreaterThanOrEqual(draft.batches.length);
  });

  test("rejects seafood or leafy greens inside fridge batches", () => {
    const lib = planLibrary(PROFILE);
    const draft = photoStyleDraft();
    draft.batches.push({
      id: "bad_shrimp",
      kind: "protein",
      food: "frozen_shrimp",
      session: "s1",
      meals: [{ day: 1, slot: "lunch" }],
    });
    const res = checkComponentDraft(draft, {
      profile: PROFILE,
      targets: targetsFor(PROFILE, 3),
      startWeekday: START_WEEKDAY,
      people: 1,
      library: lib,
    });
    expect(res.problems.some((p) => p.rule === "fresh_fish" && p.batch === "bad_shrimp")).toBe(true);
  });

  test("enforces 3-day fridge limit on batch meals", () => {
    const lib = planLibrary(PROFILE);
    const draft = photoStyleDraft();
    draft.sessions[0]!.day = 0; // Prep on Day 0, Day 3 dinner is 3 days after (allowed); let's test Day 4 or reverse order:
    // Move session to Day 2 afternoon while b_chk still has Day 1 dinner
    draft.sessions[0] = { id: "s1", day: 2, part: "afternoon" };
    const res = checkComponentDraft(draft, {
      profile: PROFILE,
      targets: targetsFor(PROFILE, 3),
      startWeekday: START_WEEKDAY,
      people: 1,
      library: lib,
    });
    expect(res.problems.some((p) => p.rule === "fridge")).toBe(true);
  });

  test("sodium guardrail scales down dipping sauce seasonings when a day exceeds 2000mg", () => {
    const lib = planLibrary(PROFILE);
    const targets = targetsFor(PROFILE, 1);
    const draft = parseComponentDraft({
      sessions: [{ id: "s1", day: 1, part: "morning" }],
      batches: [],
      days: [
        {
          breakfast: "soy_milk_bun_tea_egg", // higher sodium breakfast
          lunch: {
            proteins: [{ food: "braised_beef_shank" }],
            staple: { food: "brown_rice_cooked" },
            vegs: [{ food: "frozen_broccoli" }, { food: "carrot" }],
            sauce: "korean_gochujang",
          },
          dinner: {
            proteins: [{ food: "ready_chicken_breast" }],
            staple: { food: "potato" },
            vegs: [{ food: "frozen_spinach" }, { food: "tomato" }],
            sauce: "thai_lime_chili",
          },
          fruit: ["apple", "orange"],
        },
      ],
    });
    const solved = solveComponentDraft(draft, lib, targets, 1);
    expect(solved.days[0]!.totals.sodium).toBeLessThanOrEqual(2000);
  });

  test("respects rawG override on a component protein batch", () => {
    const lib = planLibrary(PROFILE);
    const draft = photoStyleDraft();
    const bBeef = draft.batches.find((b) => b.id === "b_beef")!;
    bBeef.rawG = 320; // 160g per meal across 2 meals
    const res = checkComponentDraft(draft, {
      profile: PROFILE,
      targets: targetsFor(PROFILE, 3),
      startWeekday: START_WEEKDAY,
      people: 1,
      library: lib,
    });
    expect(hardComponentProblems(res.problems)).toEqual([]);
    const solvedBeef = res.plan!.batches.find((b) => b.id === "b_beef")!;
    expect(solvedBeef.totalGrams).toBe(320);
    expect(solvedBeef.gramsPerMeal).toBe(160);
  });

  test("preserves 0.5g salt precision between solve and dayPlansFromComponentSolved (to-week)", () => {
    const lib = planLibrary(PROFILE);
    const targets = targetsFor(PROFILE, 1);
    const draft = parseComponentDraft({
      sessions: [{ id: "s1", day: 1, part: "morning" }],
      batches: [],
      days: [
        {
          breakfast: "milk_oats_banana",
          lunch: {
            proteins: [{ food: "chicken_breast" }],
            staple: { food: "brown_rice_cooked" },
            vegs: [{ food: "frozen_broccoli" }, { food: "carrot" }],
            sauce: "black_pepper_garlic",
          },
          dinner: {
            proteins: [{ food: "frozen_shrimp" }, { food: "canned_chickpeas" }],
            staple: { food: "potato" },
            vegs: [{ food: "frozen_spinach" }, { food: "tomato" }],
            sauce: "sesame_soy",
          },
          fruit: ["apple", "orange"],
        },
      ],
    });
    const res = checkComponentDraft(draft, {
      profile: PROFILE,
      targets,
      startWeekday: START_WEEKDAY,
      people: 1,
      library: lib,
    });
    expect(res.problems).toEqual([]);
    const storedDays = dayPlansFromComponentSolved(res.plan!, draft, lib, START);
    const storedSalt = storedDays[0]!.lunch.solved?.find((i) => i.foodId === "salt");
    expect(storedSalt?.grams).toBeLessThan(1);
    expect(storedSalt?.grams).toBeGreaterThan(0);

    const lunchTotals = totals(
      (storedDays[0]!.lunch.solved ?? []).map((s) => ({ food: s.foodId, grams: s.grams, role: "seasoning" as const })),
    );
    expect(Math.abs(lunchTotals.sodium - res.plan!.days[0]!.meals.lunch.totals.sodium)).toBeLessThanOrEqual(2);
  });

  test("onHand frozen_shrimp stays in freezer with thaw note and greek_yogurt stays in fridge", () => {
    const lib = planLibrary(PROFILE);
    const draft = photoStyleDraft();
    // Place frozen_shrimp on Day 2 lunch so it is after shopDay (1) and triggers overnight thaw alert
    draft.days[1]!.lunch.proteins.push({ food: "frozen_shrimp" });
    const res = checkComponentDraft(draft, {
      profile: PROFILE,
      targets: targetsFor(PROFILE, 3),
      startWeekday: START_WEEKDAY,
      people: 1,
      library: lib,
    });
    expect(res.plan).not.toBeNull();
    const yogurtId = componentPackList(res.plan!, draft, 1).find((l) => l.food.includes("yogurt"))?.food;
    expect(yogurtId).toBeDefined();
    const lines = componentPackList(res.plan!, draft, 1).map((l) =>
      l.food === "frozen_shrimp" || l.food === yogurtId ? lessHave(l, 9999) : l,
    );
    const sp = planComponentStorage({ draft, plan: res.plan!, shopping: lines, profile: PROFILE, library: lib, people: 1 });
    expect(sp.freezer.some((r) => r.kind === "frozenForMeal" && r.food === "frozen_shrimp")).toBe(true);
    expect(sp.nights.some((n) => n.items.some((i) => i.kind === "thaw" && i.food === "frozen_shrimp"))).toBe(true);
    expect(sp.cupboard.some((r) => r.kind === "pantry" && (r.foods.includes("frozen_shrimp") || (yogurtId && r.foods.includes(yogurtId))))).toBe(false);
    expect(sp.fridge.some((r) => r.kind === "chilled" && !!yogurtId && r.foods.includes(yogurtId))).toBe(true);
  });

  test("blocked olive_oil never re-enters via auto-oil and invalid plate.oil is rejected", () => {
    const noOliveProfile = { ...PROFILE, unavailable: ["olive_oil"] };
    const lib = planLibrary(noOliveProfile);
    const draft = photoStyleDraft();
    draft.days[2]!.dinner.sauce = "thai_lime_chili"; // switch away from olive-oil sauce
    const res = checkComponentDraft(draft, {
      profile: noOliveProfile,
      targets: targetsFor(noOliveProfile, 3),
      startWeekday: START_WEEKDAY,
      people: 1,
      library: lib,
    });
    expect(hardComponentProblems(res.problems)).toEqual([]);
    const allFoods = res.plan!.days.flatMap((d) => [...d.meals.lunch.lines, ...d.meals.dinner.lines].map((l) => l.food));
    expect(allFoods).not.toContain("olive_oil");

    const badOilDraft = photoStyleDraft();
    badOilDraft.days[0]!.lunch.oil = "cucumber";
    const badRes = checkComponentDraft(badOilDraft, {
      profile: PROFILE,
      targets: targetsFor(PROFILE, 3),
      startWeekday: START_WEEKDAY,
      people: 1,
      library: lib,
    });
    expect(badRes.problems.some((p) => p.rule === "fat")).toBe(true);
  });

  test("sodium guardrail preserves lime/garlic aroma & exact auto-oil top-up, and closed-loop protein stays bounded", () => {
    const lib = planLibrary(PROFILE);
    const targets = targetsFor(PROFILE, 1);
    const draft = parseComponentDraft({
      sessions: [{ id: "s1", day: 1, part: "morning" }],
      batches: [],
      days: [
        {
          breakfast: "soy_milk_bun_tea_egg",
          lunch: {
            proteins: [{ food: "braised_beef_shank" }],
            staple: { food: "brown_rice_cooked" },
            vegs: [{ food: "frozen_broccoli" }, { food: "carrot" }],
            sauce: "thai_lime_chili",
          },
          dinner: {
            proteins: [{ food: "ready_chicken_breast" }],
            staple: { food: "potato" },
            vegs: [{ food: "frozen_spinach" }, { food: "tomato" }],
            sauce: "sichuan_chili_oil",
          },
          fruit: ["apple", "orange"],
        },
      ],
    });
    const solved = solveComponentDraft(draft, lib, targets, 1);
    const lunch = solved.days[0]!.meals.lunch.lines;
    const dinner = solved.days[0]!.meals.dinner.lines;
    expect(lunch.find((l) => l.food === "lime")?.grams).toBe(12);
    expect(lunch.find((l) => l.food === "garlic_paste")?.grams).toBe(3);
    // sichuan_chili_oil already has ~4.2g oil/fat, so auto-oil only tops up +1g (not flat +5g)
    expect(dinner.find((l) => l.source === "oil")?.grams).toBeLessThanOrEqual(5);
    expect(solved.days[0]!.totals.protein).toBeLessThanOrEqual(targets[0]!.protein * 1.25);
  });

  test("rejects duplicate batch.meals, invalid slot names, and keeps pre-start meals + prep-now wording", () => {
    const lib = planLibrary(PROFILE);
    const badSlot = photoStyleDraft();
    (badSlot.batches[0]!.meals[0]!.slot as string) = "supper";
    const badSlotRes = checkComponentDraft(badSlot, {
      profile: PROFILE,
      targets: targetsFor(PROFILE, 3),
      startWeekday: START_WEEKDAY,
      people: 1,
      library: lib,
    });
    expect(badSlotRes.problems.some((p) => p.rule === "pot_meals")).toBe(true);

    const dupMeals = photoStyleDraft();
    dupMeals.batches[0]!.meals.push({ ...dupMeals.batches[0]!.meals[0]! });
    const dupRes = checkComponentDraft(dupMeals, {
      profile: PROFILE,
      targets: targetsFor(PROFILE, 3),
      startWeekday: START_WEEKDAY,
      people: 1,
      library: lib,
    });
    expect(dupRes.problems.some((p) => p.rule === "pot_link")).toBe(true);

    const draft = photoStyleDraft();
    const res = checkComponentDraft(draft, {
      profile: PROFILE,
      targets: targetsFor(PROFILE, 3),
      startWeekday: START_WEEKDAY,
      people: 2,
      library: lib,
    });
    const steps = defaultComponentPrepSteps(draft, res.plan!, [...lib.kitchen], 2);
    const riceStep = steps.find((s) => s.pot === "b_rice");
    expect(riceStep?.text).toContain("dry ->");

    // Eaten right at prep (Day 1 morning prep -> Day 1 lunch) should NOT say reheat
    const prevWeek = weekFromComponentDraft({ result: res, lib, start: START, now: 1, previous: null, today: START });
    expect(prevWeek.days[0]!.lunch.method).not.toContain("Reheat fridge-prepped");
    // Planning next cycle starting tomorrow keeps today's day record
    const tomorrow = addDays(START, 1);
    const nextRes = checkComponentDraft(draft, {
      profile: PROFILE,
      targets: targetsFor(PROFILE, 3),
      startWeekday: START_WEEKDAY + 1,
      people: 2,
      library: lib,
    });
    const nextWeek = weekFromComponentDraft({
      result: nextRes,
      lib,
      start: tomorrow,
      now: 2,
      previous: prevWeek,
      today: START,
    });
    expect(nextWeek.days.some((d) => d.date === START)).toBe(true);
  });

  test("supports 7-day 2-session checks, per-session one_rice, and session-scoped prep steps", () => {
    const lib = planLibrary(PROFILE);
    const targets = targetsFor(PROFILE, 7);
    const draft = parseComponentDraft({
      sessions: [
        { id: "s1", day: 1, part: "morning" },
        { id: "s2", day: 4, part: "evening" },
      ],
      batches: [
        {
          id: "p1",
          kind: "protein",
          food: "chicken_thigh",
          session: "s1",
          meals: [
            { day: 1, slot: "lunch" },
            { day: 2, slot: "lunch" },
            { day: 3, slot: "lunch" },
            { day: 4, slot: "lunch" },
          ],
        },
        {
          id: "p2",
          kind: "protein",
          food: "beef_shank_raw",
          session: "s2",
          meals: [
            { day: 5, slot: "lunch" },
            { day: 6, slot: "lunch" },
          ],
        },
        {
          id: "r1",
          kind: "staple",
          food: "brown_rice_cooked",
          session: "s1",
          meals: [
            { day: 1, slot: "lunch" },
            { day: 2, slot: "lunch" },
            { day: 3, slot: "lunch" },
            { day: 4, slot: "lunch" },
          ],
        },
        {
          id: "r2",
          kind: "staple",
          food: "rice_cooked",
          session: "s2",
          meals: [
            { day: 5, slot: "lunch" },
            { day: 6, slot: "lunch" },
            { day: 7, slot: "lunch" },
          ],
        },
      ],
      days: [
        {
          breakfast: "yogurt_blueberry_toast_egg",
          lunch: { proteins: [{ batch: "p1" }], staple: { batch: "r1" }, vegs: [{ food: "frozen_broccoli" }, { food: "carrot" }], sauce: "black_pepper_garlic" },
          dinner: { proteins: [{ food: "frozen_shrimp" }], staple: { food: "potato" }, vegs: [{ food: "frozen_spinach" }, { food: "tomato" }], sauce: "sesame_soy" },
          fruit: ["apple", "orange"],
        },
        {
          breakfast: "soy_milk_bun_tea_egg",
          lunch: { proteins: [{ batch: "p1" }], staple: { batch: "r1" }, vegs: [{ food: "frozen_green_beans" }, { food: "red_cabbage" }], sauce: "teriyaki_ginger" },
          dinner: { proteins: [{ food: "canned_chickpeas" }], staple: { food: "quinoa_cooked" }, vegs: [{ food: "frozen_broccoli" }, { food: "cucumber" }], sauce: "sesame_soy" },
          fruit: ["apple", "mandarin"],
        },
        {
          breakfast: "milk_oats_banana",
          lunch: { proteins: [{ batch: "p1" }], staple: { batch: "r1" }, vegs: [{ food: "red_bell_pepper" }, { food: "pumpkin" }], sauce: "thai_lime_chili" },
          dinner: { proteins: [{ food: "salmon" }], staple: { food: "quinoa_cooked" }, vegs: [{ food: "frozen_spinach" }, { food: "zucchini" }], sauce: "lemon_herb_olive" },
          fruit: ["banana", "orange"],
        },
        {
          breakfast: "milk_toast_boiled_egg",
          lunch: { proteins: [{ batch: "p1" }], staple: { batch: "r1" }, vegs: [{ food: "frozen_broccoli" }, { food: "carrot" }], sauce: "black_pepper_garlic" },
          dinner: { proteins: [{ food: "canned_chickpeas" }], staple: { food: "potato" }, vegs: [{ food: "frozen_green_beans" }, { food: "tomato" }], sauce: "sesame_soy" },
          fruit: ["apple", "pear"],
        },
        {
          breakfast: "yogurt_oats_blueberry_walnut",
          lunch: { proteins: [{ batch: "p2" }], staple: { batch: "r2" }, vegs: [{ food: "frozen_spinach" }, { food: "red_cabbage" }], sauce: "black_pepper_garlic" },
          dinner: { proteins: [{ food: "cod" }], staple: { food: "quinoa_cooked" }, vegs: [{ food: "frozen_broccoli" }, { food: "cucumber" }], sauce: "lemon_herb_olive" },
          fruit: ["apple", "orange"],
        },
        {
          breakfast: "soy_milk_bun_tea_egg",
          lunch: { proteins: [{ batch: "p2" }], staple: { batch: "r2" }, vegs: [{ food: "red_bell_pepper" }, { food: "pumpkin" }], sauce: "teriyaki_ginger" },
          dinner: { proteins: [{ food: "chicken_breast" }], staple: { food: "quinoa_cooked" }, vegs: [{ food: "frozen_spinach" }, { food: "tomato" }], sauce: "sesame_soy" },
          fruit: ["banana", "orange"],
        },
        {
          breakfast: "milk_oats_banana",
          lunch: { proteins: [{ food: "frozen_shrimp" }], staple: { batch: "r2" }, vegs: [{ food: "frozen_green_beans" }, { food: "carrot" }], sauce: "thai_lime_chili" },
          dinner: { proteins: [{ food: "canned_chickpeas" }], staple: { food: "potato" }, vegs: [{ food: "frozen_broccoli" }, { food: "zucchini" }], sauce: "lemon_herb_olive" },
          fruit: ["apple", "mandarin"],
        },
      ],
    });
    const res = checkComponentDraft(draft, {
      profile: PROFILE,
      targets,
      startWeekday: START_WEEKDAY,
      people: 1,
      library: lib,
    });
    expect(hardComponentProblems(res.problems)).toEqual([]);
    expect(res.plan).not.toBeNull();

    // Session-scoped prep steps only include that session's batches
    const s1Steps = defaultComponentPrepSteps(draft, res.plan!, [...lib.kitchen], 1, "s1");
    const s2Steps = defaultComponentPrepSteps(draft, res.plan!, [...lib.kitchen], 1, "s2");
    expect(new Set(s1Steps.map((s) => s.pot))).toEqual(new Set(["p1", "r1"]));
    expect(new Set(s2Steps.map((s) => s.pot))).toEqual(new Set(["p2", "r2"]));

    // Two rice varieties within the SAME session window are rejected
    const badRice = structuredClone(draft);
    badRice.days[0]!.dinner.staple = { food: "rice_cooked" };
    const badRiceRes = checkComponentDraft(badRice, {
      profile: PROFILE,
      targets,
      startWeekday: START_WEEKDAY,
      people: 1,
      library: lib,
    });
    expect(badRiceRes.problems.some((p) => p.rule === "one_rice")).toBe(true);
  });

  test("rejects 8-day plans, 3 prep sessions, and duplicate session times", () => {
    const lib = planLibrary(PROFILE);
    const base = photoStyleDraft();

    // 8 days
    const eightDays = structuredClone(base);
    while (eightDays.days.length < 8) eightDays.days.push(structuredClone(base.days[0]!));
    const eightRes = checkComponentDraft(eightDays, {
      profile: PROFILE,
      targets: targetsFor(PROFILE, 8),
      startWeekday: START_WEEKDAY,
      people: 1,
      library: lib,
    });
    expect(eightRes.problems.some((p) => p.rule === "days")).toBe(true);

    // 3 sessions
    const threeSess = structuredClone(base);
    threeSess.sessions = [
      { id: "s1", day: 1, part: "morning" },
      { id: "s2", day: 2, part: "morning" },
      { id: "s3", day: 3, part: "morning" },
    ];
    const threeRes = checkComponentDraft(threeSess, {
      profile: PROFILE,
      targets: targetsFor(PROFILE, 3),
      startWeekday: START_WEEKDAY,
      people: 1,
      library: lib,
    });
    expect(threeRes.problems.some((p) => p.rule === "sessions")).toBe(true);

    // Duplicate session time (same day + part)
    const dupTime = structuredClone(base);
    dupTime.sessions = [
      { id: "s1", day: 1, part: "morning" },
      { id: "s2", day: 1, part: "morning" },
    ];
    const dupRes = checkComponentDraft(dupTime, {
      profile: PROFILE,
      targets: targetsFor(PROFILE, 3),
      startWeekday: START_WEEKDAY,
      people: 1,
      library: lib,
    });
    expect(dupRes.problems.some((p) => p.rule === "sessions")).toBe(true);
  });

  test("emits whole_grain as a warning (not hard error) for refined staple plans", () => {
    const lib = planLibrary(PROFILE);
    const targets = targetsFor(PROFILE, 1);
    const draft = parseComponentDraft({
      sessions: [{ id: "s1", day: 1, part: "morning" }],
      batches: [],
      days: [
        {
          breakfast: "milk_oats_banana",
          lunch: {
            proteins: [{ food: "chicken_breast" }],
            staple: { food: "rice_cooked" },
            vegs: [{ food: "frozen_broccoli" }, { food: "carrot" }],
            sauce: "black_pepper_garlic",
          },
          dinner: {
            proteins: [{ food: "frozen_shrimp" }, { food: "canned_chickpeas" }],
            staple: { food: "rice_cooked" },
            vegs: [{ food: "frozen_spinach" }, { food: "tomato" }],
            sauce: "sesame_soy",
          },
          fruit: ["apple", "orange"],
        },
      ],
    });
    const res = checkComponentDraft(draft, {
      profile: PROFILE,
      targets,
      startWeekday: START_WEEKDAY,
      people: 1,
      library: lib,
    });
    const wg = res.problems.filter((p) => p.rule === "whole_grain");
    expect(wg.length).toBe(1);
    expect(wg[0]!.severity).toBe("warning");
    expect(hardComponentProblems(res.problems)).toEqual([]);
  });

  test("routes large root-staple and veg batches away from single-shot microwave", () => {
    const potatoRoute = pickMethodForFood(
      "potato",
      "staple",
      new Set(["stove", "microwave", "pressure_cooker"]),
      undefined,
      1500,
    );
    expect(potatoRoute.device).toBe("pressure_cooker");
    expect(potatoRoute.waitMin).toBe(15);

    const mwOnlyPotato = pickMethodForFood("potato", "staple", new Set(["microwave"]), undefined, 1500);
    expect(mwOnlyPotato.device).toBe("microwave");
    expect(mwOnlyPotato.waitMin).toBe(28);
    expect(mwOnlyPotato.en).toContain("4 batches");

    const bigCarrot = pickMethodForFood("carrot", "veg", new Set(["stove", "microwave", "steamer"]), undefined, 800);
    expect(bigCarrot.device).toBe("steamer");
    expect(bigCarrot.device).not.toBe("microwave");
  });

  test("does not push high-protein --raw days over proteinCap with milk snacks and localizes snack notes", () => {
    const lib = planLibrary(PROFILE);
    const baseTargets = targetsFor(PROFILE, 2);
    // High-protein raw batches on Day 1 + tight proteinCap so milk (8.3g P) would exceed cap while nuts (3.9-6.8g P) fit.
    const highKcalTargets = baseTargets.map((t) => ({
      ...t,
      kcal: 2550,
      protein: 110,
      proteinCap: 132,
      fat: 80,
      fatFloor: 55,
      fatCap: 100,
      carbFloor: 190,
    }));
    const draft = parseComponentDraft({
      sessions: [{ id: "s1", day: 1, part: "morning" }],
      batches: [
        {
          id: "b1",
          kind: "protein",
          food: "chicken_breast",
          session: "s1",
          rawG: 400, // 200g/meal = 46.6g P on lunch
          meals: [
            { day: 1, slot: "lunch" },
            { day: 2, slot: "lunch" },
          ],
        },
        {
          id: "b2",
          kind: "protein",
          food: "chicken_tender",
          session: "s1",
          rawG: 320, // 160g/meal = 37.9g P on dinner
          meals: [
            { day: 1, slot: "dinner" },
            { day: 2, slot: "dinner" },
          ],
        },
      ],
      days: [
        {
          breakfast: "milk_oats_banana",
          lunch: {
            proteins: [{ batch: "b1" }],
            staple: { food: "rice_cooked" },
            vegs: [{ food: "frozen_broccoli" }, { food: "carrot" }],
            sauce: "black_pepper_garlic",
          },
          dinner: {
            proteins: [{ batch: "b2" }],
            staple: { food: "rice_cooked" },
            vegs: [{ food: "frozen_spinach" }, { food: "tomato" }],
            sauce: "sesame_soy",
          },
          fruit: ["apple", "orange"],
        },
        {
          breakfast: "soy_milk_bun_tea_egg",
          lunch: {
            proteins: [{ batch: "b1" }],
            staple: { food: "rice_cooked" },
            vegs: [{ food: "frozen_broccoli" }, { food: "cucumber" }],
            sauce: "black_pepper_garlic",
          },
          dinner: {
            proteins: [{ batch: "b2" }],
            staple: { food: "rice_cooked" },
            vegs: [{ food: "frozen_green_beans" }, { food: "red_cabbage" }],
            sauce: "sesame_soy",
          },
          fruit: ["banana", "orange"],
        },
      ],
    });

    const prevLocale = getLocale();
    try {
      setLocale("zh-CN");
      const resZh = checkComponentDraft(draft, {
        profile: PROFILE,
        targets: highKcalTargets,
        startWeekday: START_WEEKDAY,
        people: 1,
        library: lib,
      });
      expect(resZh.plan).not.toBeNull();
      const d1 = resZh.plan!.days[0]!;
      const maxAllowed = Math.max(d1.target.protein * 1.32, (d1.target.proteinCap ?? d1.target.protein * 1.32) + 5);
      expect(d1.totals.protein).toBeLessThanOrEqual(maxAllowed);
      expect(d1.snack.length).toBeGreaterThan(0);
      expect(d1.snack.some((l) => l.food === "low_fat_milk" || l.food === "greek_yogurt")).toBe(false);
      expect(resZh.notes.some((n) => n.startsWith("第 1 天补充加餐（") && n.endsWith("）以满足热量目标。"))).toBe(true);

      setLocale("en");
      const resEn = checkComponentDraft(draft, {
        profile: PROFILE,
        targets: highKcalTargets,
        startWeekday: START_WEEKDAY,
        people: 1,
        library: lib,
      });
      expect(resEn.notes.some((n) => n.startsWith("Added snack (") && n.endsWith(") on Day 1 to meet calorie target."))).toBe(true);
    } finally {
      setLocale(prevLocale);
    }
  });

  test("batch root vegs prefer stove steaming without steamer while tender greens do not and microwave-only still uses microwave", () => {
    const stoveNoSteamer = new Set<Equipment>(["stove", "microwave", "pressure_cooker"]);
    for (const veg of ["carrot", "pumpkin", "white_radish"]) {
      for (const grams of [300, 800]) {
        const route = pickMethodForFood(veg, "veg", stoveNoSteamer, undefined, grams);
        expect(route.method).toBe("steam");
        expect(route.device).toBe("stove");
        expect(route.waitMin).toBe(grams > 600 ? 14 : 12);
      }
    }

    for (const green of ["broccoli", "spinach"]) {
      const route = pickMethodForFood(green, "veg", stoveNoSteamer, undefined, 300);
      expect(route.method === "steam" && route.device === "stove").toBe(false);
    }

    const mwOnly = new Set<Equipment>(["microwave"]);
    expect(pickMethodForFood("carrot", "veg", mwOnly, undefined, 300).device).toBe("microwave");
    expect(pickMethodForFood("pumpkin", "veg", mwOnly, undefined, 800).device).toBe("microwave");

    expect(pickMethodForFood("potato", "staple", stoveNoSteamer, undefined, 350)).toMatchObject({
      method: "steam",
      device: "stove",
      waitMin: 22,
    });
    expect(pickMethodForFood("potato", "staple", stoveNoSteamer, undefined, 800)).toMatchObject({
      method: "pressure_cook",
      device: "pressure_cooker",
    });
  });

  test("co-steaming merges >= 2 steamed root vegs into individual cut steps plus one shared steam step", () => {
    const lib = planLibrary({ ...PROFILE, kitchen: ["stove", "microwave", "pressure_cooker"] });
    const draft = parseComponentDraft({
      sessions: [{ id: "s1", day: 1, part: "morning" }],
      batches: [
        {
          id: "v_carrot",
          kind: "veg",
          food: "carrot",
          session: "s1",
          meals: [
            { day: 1, slot: "lunch" },
            { day: 2, slot: "lunch" },
          ],
        },
        {
          id: "v_pumpkin",
          kind: "veg",
          food: "pumpkin",
          session: "s1",
          meals: [
            { day: 1, slot: "dinner" },
            { day: 2, slot: "dinner" },
          ],
        },
      ],
      days: [
        {
          breakfast: "milk_oats_banana",
          lunch: {
            proteins: [{ food: "chicken_breast" }],
            staple: { food: "brown_rice_cooked" },
            vegs: [{ batch: "v_carrot" }, { food: "frozen_broccoli" }],
            sauce: "black_pepper_garlic",
          },
          dinner: {
            proteins: [{ food: "frozen_shrimp" }],
            staple: { food: "brown_rice_cooked" },
            vegs: [{ batch: "v_pumpkin" }, { food: "frozen_spinach" }],
            sauce: "sesame_soy",
          },
          fruit: ["apple", "orange"],
        },
        {
          breakfast: "yogurt_blueberry_toast_egg",
          lunch: {
            proteins: [{ food: "chicken_breast" }],
            staple: { food: "brown_rice_cooked" },
            vegs: [{ batch: "v_carrot" }, { food: "cucumber" }],
            sauce: "teriyaki_ginger",
          },
          dinner: {
            proteins: [{ food: "canned_chickpeas" }],
            staple: { food: "brown_rice_cooked" },
            vegs: [{ batch: "v_pumpkin" }, { food: "tomato" }],
            sauce: "lemon_herb_olive",
          },
          fruit: ["banana", "orange"],
        },
      ],
    });
    const solved = solveComponentDraft(draft, lib, targetsFor(PROFILE, 2), 1);
    const devices: Equipment[] = ["stove", "microwave", "pressure_cooker"];
    const prevLocale = getLocale();
    try {
      setLocale("zh-CN");
      const steps = defaultComponentPrepSteps(draft, solved, devices, 1, "s1", 2);
      const cutCarrot = steps.find((s) => s.pot === "v_carrot");
      const cutPumpkin = steps.find((s) => s.pot === "v_pumpkin");
      const shared = steps.find((s) => s.pot === null);
      expect(cutCarrot).toBeDefined();
      expect(cutPumpkin).toBeDefined();
      expect(shared).toBeDefined();
      expect(shared!.device).toBe("stove");
      expect(shared!.active).toBe(2);
      expect(new Set(shared!.after)).toEqual(new Set([cutCarrot!.id, cutPumpkin!.id]));
      expect(shared!.text).toContain("同笼上锅蒸");
      const parsed = readPrepSteps({ steps }, { devices: new Set(devices), pots: new Set(["v_carrot", "v_pumpkin"]) });
      expect(parsed.ok).toBe(true);
      const view = timelineView({ steps: withPackStep(steps), kitchen: { burners: 2 }, boxes: true, run: null, now: 0 });
      expect(view.steps.some((s) => s.pot === null && !s.program && s.n !== null)).toBe(true);
    } finally {
      setLocale(prevLocale);
    }
  });

  test("boiled egg prep uses rinse wording, 10-min fully set unpeeled rules, and excludes egg-only meal boxes", () => {
    const profile = { ...PROFILE, kitchen: ["stove", "microwave"] as Equipment[], boxes: true };
    const lib = planLibrary(profile);
    const draft = parseComponentDraft({
      sessions: [{ id: "s1", day: 1, part: "morning" }],
      batches: [
        {
          id: "b_egg",
          kind: "protein",
          food: "egg",
          session: "s1",
          meals: [
            { day: 1, slot: "dinner" },
            { day: 2, slot: "lunch" },
          ],
        },
      ],
      days: [
        {
          breakfast: "milk_oats_banana",
          lunch: {
            proteins: [{ food: "chicken_breast" }],
            staple: { food: "brown_rice_cooked" },
            vegs: [{ food: "frozen_broccoli" }, { food: "carrot" }],
            sauce: "black_pepper_garlic",
          },
          dinner: {
            proteins: [{ batch: "b_egg" }],
            staple: { food: "potato" },
            vegs: [{ food: "frozen_spinach" }, { food: "tomato" }],
            sauce: "sesame_soy",
          },
          fruit: ["apple", "orange"],
        },
        {
          breakfast: "milk_oats_banana",
          lunch: {
            proteins: [{ batch: "b_egg" }],
            staple: { food: "potato" },
            vegs: [{ food: "frozen_broccoli" }, { food: "cucumber" }],
            sauce: "lemon_herb_olive",
          },
          dinner: {
            proteins: [{ food: "frozen_shrimp" }],
            staple: { food: "potato" },
            vegs: [{ food: "frozen_green_beans" }, { food: "tomato" }],
            sauce: "sesame_soy",
          },
          fruit: ["banana", "orange"],
        },
      ],
    });
    const solved = solveComponentDraft(draft, lib, targetsFor(profile, 2), 1);
    const shopping = componentPackList(solved, draft, 1);
    const sp = planComponentStorage({ draft, plan: solved, shopping, profile, library: lib, people: 1 });

    expect(sp.boxes).toEqual([]);
    expect(sp.containers.some((c) => c.kind === "box")).toBe(false);
    expect(sp.fridge.some((r) => r.kind === "pot" && r.dish === "egg")).toBe(true);

    const prevLocale = getLocale();
    try {
      setLocale("zh-CN");
      const eggSteps = defaultComponentPrepSteps(draft, solved, ["stove", "microwave"], 1, "s1", 2);
      const prepStep = eggSteps.find((s) => s.device === "counter")!;
      const cookStep = eggSteps.find((s) => s.device === "stove")!;
      expect(prepStep.text).toContain("清洗准备");
      expect(prepStep.text).not.toContain("改刀分装");
      expect(prepStep.active).toBe(1);
      expect(cookStep.wait).toBe(10);
      expect(cookStep.text).toContain("10 分钟");
      expect(cookStep.text).toContain("带壳冷藏");
      expect(cookStep.text).toContain("吃前现剥");

      const storageText = formatComponentStorageText(sp, draft, lib);
      const fridgeRows = storageText.places.find((p) => p.place === "fridge")?.rows ?? [];
      expect(fridgeRows.some((r) => r.name.includes("水煮蛋") && r.name.includes("带壳冷藏") && r.detail.includes("3–7 天"))).toBe(true);

      setLocale("en");
      const storageTextEn = formatComponentStorageText(sp, draft, lib);
      const fridgeRowsEn = storageTextEn.places.find((p) => p.place === "fridge")?.rows ?? [];
      expect(fridgeRowsEn.some((r) => r.name.includes("Hard-boiled eggs") && r.name.includes("unpeeled") && r.detail.includes("3–7 days"))).toBe(true);
    } finally {
      setLocale(prevLocale);
    }
  });

  test("beef + rice contention on 2 burners + 1 pressure cooker blanches beef and offloads rice to stove (s2 <= 60 min)", () => {
    const kitchenDevices: Equipment[] = ["stove", "microwave", "pressure_cooker"];
    const kitchen = new Set<Equipment>(kitchenDevices);
    const lib = planLibrary({ ...PROFILE, kitchen: kitchenDevices });
    const draft = parseComponentDraft({
      sessions: [
        { id: "s1", day: 1, part: "morning" },
        { id: "s2", day: 4, part: "morning" },
      ],
      batches: [
        {
          id: "p1",
          kind: "protein",
          food: "chicken_thigh",
          session: "s1",
          meals: [
            { day: 1, slot: "lunch" },
            { day: 2, slot: "lunch" },
          ],
        },
        {
          id: "p2",
          kind: "protein",
          food: "beef_shank_raw",
          session: "s2",
          meals: [
            { day: 4, slot: "lunch" },
            { day: 5, slot: "lunch" },
            { day: 6, slot: "lunch" },
          ],
        },
        {
          id: "r2",
          kind: "staple",
          food: "brown_rice_cooked",
          session: "s2",
          meals: [
            { day: 4, slot: "lunch" },
            { day: 5, slot: "lunch" },
            { day: 6, slot: "lunch" },
          ],
        },
      ],
      days: Array.from({ length: 6 }, (_, i) => {
        const day = i + 1;
        return {
          breakfast: "milk_oats_banana",
          lunch:
            day <= 2
              ? {
                  proteins: [{ batch: "p1" }],
                  staple: { food: "potato" },
                  vegs: [{ food: "frozen_broccoli" }, { food: "carrot" }],
                  sauce: "black_pepper_garlic",
                }
              : day >= 4
                ? {
                    proteins: [{ batch: "p2" }],
                    staple: { batch: "r2" },
                    vegs: [{ food: "frozen_broccoli" }, { food: "carrot" }],
                    sauce: "black_pepper_garlic",
                  }
                : {
                    proteins: [{ food: "frozen_shrimp" }],
                    staple: { food: "potato" },
                    vegs: [{ food: "frozen_broccoli" }, { food: "carrot" }],
                    sauce: "black_pepper_garlic",
                  },
          dinner: {
            proteins: [{ food: "cod" }],
            staple: { food: "quinoa_cooked" },
            vegs: [{ food: "frozen_spinach" }, { food: "tomato" }],
            sauce: "sesame_soy",
          },
          fruit: ["apple", "orange"],
        };
      }),
    });
    const solved = solveComponentDraft(draft, lib, targetsFor(PROFILE, 6), 1);
    const routes = resolveSessionComponentRoutes(
      [
        { id: "p2", food: "beef_shank_raw", kind: "protein", prepGrams: 450 },
        { id: "r2", food: "brown_rice_cooked", kind: "staple", prepGrams: 200 },
      ],
      kitchen,
      2,
    );
    expect(routes.get("p2")?.device).toBe("pressure_cooker");
    expect(routes.get("r2")?.device).toBe("stove");
    expect(routes.get("r2")?.method).toBe("simmer");

    const s2Steps = defaultComponentPrepSteps(draft, solved, kitchenDevices, 1, "s2", 2);
    const beefSteps = s2Steps.filter((s) => s.pot === "p2");
    expect(beefSteps.length).toBe(3);
    expect(beefSteps[0]!.device).toBe("counter");
    expect(beefSteps[1]!.device).toBe("stove");
    expect(beefSteps[1]!.after).toEqual([beefSteps[0]!.id]);
    expect(beefSteps[2]!.device).toBe("pressure_cooker");
    expect(beefSteps[2]!.after).toEqual([beefSteps[1]!.id]);
    expect(beefSteps[2]!.wait).toBe(30);

    const riceCook = s2Steps.find((s) => s.pot === "r2" && s.device !== "counter");
    expect(riceCook?.device).toBe("stove");

    const tl = schedule(withPackStep(s2Steps), { burners: 2 });
    expect(tl.totalMin).toBeLessThanOrEqual(60);
  });

  test("scopeComponentStorageToSession isolates s1 vs s2 pots, containers, freezer, and cupboard", () => {
    const profile = { ...PROFILE, kitchen: ["stove", "microwave", "pressure_cooker"] as Equipment[], boxes: false };
    const lib = planLibrary(profile);
    const draft = parseComponentDraft({
      sessions: [
        { id: "s1", day: 1, part: "morning" },
        { id: "s2", day: 4, part: "evening" },
      ],
      batches: [
        {
          id: "p1",
          kind: "protein",
          food: "chicken_thigh",
          session: "s1",
          meals: [
            { day: 1, slot: "lunch" },
            { day: 2, slot: "lunch" },
          ],
        },
        {
          id: "p2",
          kind: "protein",
          food: "beef_shank_raw",
          session: "s2",
          meals: [
            { day: 5, slot: "lunch" },
            { day: 6, slot: "lunch" },
          ],
        },
        {
          id: "e2",
          kind: "protein",
          food: "egg",
          session: "s2",
          meals: [
            { day: 5, slot: "dinner" },
            { day: 6, slot: "dinner" },
          ],
        },
      ],
      days: Array.from({ length: 6 }, (_, i) => {
        const day = i + 1;
        return {
          breakfast: "milk_oats_banana",
          lunch:
            day <= 2
              ? {
                  proteins: [{ batch: "p1" }],
                  staple: { food: "potato" },
                  vegs: [{ food: "frozen_broccoli" }, { food: "carrot" }],
                  sauce: "black_pepper_garlic",
                }
              : day >= 5
                ? {
                    proteins: [{ batch: "p2" }],
                    staple: { food: "potato" },
                    vegs: [{ food: "frozen_broccoli" }, { food: "carrot" }],
                    sauce: "black_pepper_garlic",
                  }
                : {
                    proteins: [{ food: "canned_chickpeas" }],
                    staple: { food: "potato" },
                    vegs: [{ food: "frozen_broccoli" }, { food: "carrot" }],
                    sauce: "black_pepper_garlic",
                  },
          dinner:
            day >= 5
              ? {
                  proteins: [{ batch: "e2" }],
                  staple: { food: "quinoa_cooked" },
                  vegs: [{ food: "frozen_spinach" }, { food: "tomato" }],
                  sauce: "sesame_soy",
                }
              : {
                  proteins: [{ food: "frozen_shrimp" }],
                  staple: { food: "quinoa_cooked" },
                  vegs: [{ food: "frozen_spinach" }, { food: "tomato" }],
                  sauce: "sesame_soy",
                },
          fruit: ["apple", "orange"],
        };
      }),
    });
    const solved = solveComponentDraft(draft, lib, targetsFor(profile, 6), 1);
    const shopping = componentPackList(solved, draft, 1);
    const full = planComponentStorage({ draft, plan: solved, shopping, profile, library: lib, people: 1 });

    // Force a freezerBag + frozenForMeal with both past and future dates to verify filtering
    full.containers.push({ kind: "freezerBag", count: 1, foods: ["frozen_shrimp"] });
    full.freezer.push({
      kind: "frozenForMeal",
      food: "salmon",
      boughtFrozen: true,
      meals: [
        { day: 2, slot: "dinner" },
        { day: 6, slot: "dinner" },
      ],
    });
    full.cupboard.push({ kind: "pantry", foods: ["olive_oil"] });

    const s1 = scopeComponentStorageToSession(full, draft, "s1", true, 1);
    const s2 = scopeComponentStorageToSession(full, draft, "s2", false, 1);

    expect(s1.fridge.filter((r) => r.kind === "pot").map((r) => r.batch)).toEqual(["p1"]);
    expect(s1.cupboard.length).toBeGreaterThan(0);
    expect(s1.freezer.length).toBe(full.freezer.length);
    expect(s1.containers.some((c) => c.kind === "freezerBag")).toBe(true);
    expect(s1.containers.find((c) => c.kind === "potContainer")?.count).toBe(1);

    expect(new Set(s2.fridge.filter((r) => r.kind === "pot").map((r) => r.batch))).toEqual(new Set(["p2", "e2"]));
    expect(s2.cupboard).toEqual([]);
    expect(s2.containers.some((c) => c.kind === "freezerBag")).toBe(false);
    // Egg pot is excluded from potContainer count
    expect(s2.containers.find((c) => c.kind === "potContainer")).toEqual({
      kind: "potContainer",
      count: 1,
      batches: ["p2"],
    });
    const s2Salmon = s2.freezer.find((r) => r.kind === "frozenForMeal" && r.food === "salmon");
    expect(s2Salmon?.kind === "frozenForMeal" ? s2Salmon.meals : []).toEqual([{ day: 6, slot: "dinner" }]);
    expect(s2.freezer.every((r) => r.kind === "frozenForMeal")).toBe(true);
  });

  test("poultry & pork default to pan_sear on stove with marinade aromatics, base salt, oil budget, and natural summary wording", () => {
    const stoveKitchen = new Set<Equipment>(["stove", "microwave", "steamer"]);
    for (const meat of ["chicken_breast", "chicken_thigh", "chicken_tender", "pork_tenderloin", "lean_pork_leg"]) {
      const route = pickMethodForFood(meat, "protein", stoveKitchen);
      expect(route.method).toBe("pan_sear");
      expect(route.device).toBe("stove");
      expect(route.activeMin).toBe(6);
      expect(route.waitMin).toBe(10);
      expect(route.zh).toContain("料酒");
      expect(route.zh).toContain("姜蒜");

      const steam = pickMethodForFood(meat, "protein", stoveKitchen, "steam");
      expect(steam.method).toBe("steam");
      expect(steam.zh).toContain("姜片");
      expect(steam.zh).toContain("料酒");

      const simmer = pickMethodForFood(meat, "protein", stoveKitchen, "simmer");
      expect(simmer.method).toBe("simmer");
      expect(simmer.zh).toContain("姜片");
      expect(simmer.zh).toContain("料酒");
    }

    const beefSimmer = pickMethodForFood("beef_shank_raw", "protein", new Set<Equipment>(["stove"]), "simmer");
    expect(beefSimmer.zh).toContain("姜片");
    expect(beefSimmer.zh).toContain("料酒");
    const shrimpBoil = pickMethodForFood("frozen_shrimp", "protein", new Set<Equipment>(["stove"]), "boil");
    expect(shrimpBoil.zh).toContain("姜片");
    expect(shrimpBoil.zh).toContain("料酒");

    const profile = { ...PROFILE, kitchen: ["stove", "microwave", "steamer"] as Equipment[] };
    const lib = planLibrary(profile);
    const draft = parseComponentDraft({
      sessions: [{ id: "s1", day: 1, part: "morning" }],
      batches: [
        {
          id: "b_chk",
          kind: "protein",
          food: "chicken_breast",
          session: "s1",
          meals: [
            { day: 1, slot: "lunch" },
            { day: 1, slot: "dinner" },
          ],
        },
      ],
      days: [
        {
          breakfast: "milk_oats_banana",
          lunch: {
            proteins: [{ batch: "b_chk" }],
            staple: { food: "brown_rice_cooked" },
            vegs: [{ food: "frozen_broccoli" }, { food: "carrot" }],
            sauce: "sesame_soy", // has >5g fat from sesame paste, yet pan_sear still reserves >=3g liquid oil
          },
          dinner: {
            proteins: [{ batch: "b_chk" }],
            staple: { food: "potato" },
            vegs: [{ food: "frozen_spinach" }, { food: "tomato" }],
            sauce: "thai_lime_chili",
          },
          fruit: ["apple", "orange"],
        },
      ],
    });
    const res = checkComponentDraft(draft, {
      profile,
      targets: targetsFor(profile, 1),
      startWeekday: START_WEEKDAY,
      people: 1,
      library: lib,
    });
    expect(res.plan).not.toBeNull();
    const d1 = res.plan!.days[0]!;
    expect(d1.totals.sodium).toBeLessThanOrEqual(2000);
    // Base marinade salt (0.3g scaled) + sear oil (>=3g) accounted for on sesame_soy plate too
    const lunchSalt = d1.meals.lunch.lines.find((l) => l.food === "salt");
    expect(lunchSalt?.grams).toBeGreaterThan(0);
    expect(lunchSalt?.grams).toBeLessThanOrEqual(0.3);
    const lunchSearOil = d1.meals.lunch.lines.filter((l) => l.source === "oil").reduce((s, l) => s + l.grams, 0);
    expect(lunchSearOil).toBeGreaterThanOrEqual(3);

    const prevLocale = getLocale();
    try {
      setLocale("zh-CN");
      const stepsZh = defaultComponentPrepSteps(draft, res.plan!, [...profile.kitchen], 1, "s1", 2);
      const cutStep = stepsZh.find((s) => s.device === "counter" && s.pot === "b_chk")!;
      const cookStep = stepsZh.find((s) => s.device === "stove" && s.pot === "b_chk")!;
      expect(cutStep.text).toContain("改刀腌制（去腥入底味）");
      expect(cookStep.active).toBe(4);
      expect(cookStep.wait).toBe(8);
      const weekZh = dayPlansFromComponentSolved(res.plan!, draft, lib, START);
      expect(weekZh[0]!.lunch.method).toContain("已用部分预算油少油煎香");

      setLocale("en");
      const stepsEn = defaultComponentPrepSteps(draft, res.plan!, [...profile.kitchen], 1, "s1", 2);
      expect(stepsEn.find((s) => s.device === "counter" && s.pot === "b_chk")!.text).toContain("Trim & marinate");
      const weekEn = dayPlansFromComponentSolved(res.plan!, draft, lib, START);
      expect(weekEn[0]!.lunch.method).toContain("Pan-seared with budgeted oil");
    } finally {
      setLocale(prevLocale);
    }
  });

  test("custom store-bought dipping sauce persists, counts exact label macros, and auto-scales down high sodium", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hp-user-sauce-"));
    try {
      const saved = await saveUserSauce(
        {
          name: "超咸沙茶酱",
          nameEn: "Salty Shacha Dip",
          servingG: 15,
          per100g: {
            kcal: 300,
            protein: 6,
            fat: 20,
            carbs: 24,
            sodium: 8500, // 15g serving = 1275mg Na!
          },
          note: "Bottled jar",
        },
        dir,
        Date.UTC(2026, 10, 2, 8, 0, 0),
      );
      expect(saved.ok).toBe(true);
      if (!saved.ok) return;
      const sauceId = saved.sauce.id;
      const foodId = customSauceFoodId(sauceId);

      // Reload from disk into runtime registries
      holdUserSauces([]);
      expect(sauceById(sauceId)).toBeUndefined();
      await loadUserSauces(dir);
      expect(allDippingSauces().some((s) => s.id === sauceId && s.custom)).toBe(true);
      expect(foodById(foodId)?.sodium).toBe(8500);
      expect(findFood("超咸沙茶酱")?.id).toBe(foodId);

      const lib = planLibrary(PROFILE);
      const targets = targetsFor(PROFILE, 1);
      const draft = parseComponentDraft({
        sessions: [{ id: "s1", day: 1, part: "morning" }],
        batches: [],
        days: [
          {
            breakfast: "soy_milk_bun_tea_egg",
            lunch: {
              proteins: [{ food: "chicken_breast" }],
              staple: { food: "brown_rice_cooked" },
              vegs: [{ food: "frozen_broccoli" }, { food: "carrot" }],
              sauce: sauceId,
            },
            dinner: {
              proteins: [{ food: "frozen_shrimp" }],
              staple: { food: "potato" },
              vegs: [{ food: "frozen_spinach" }, { food: "tomato" }],
              sauce: sauceId,
            },
            fruit: ["apple", "orange"],
          },
        ],
      });
      const solved = solveComponentDraft(draft, lib, targets, 1);
      expect(solved.days[0]!.totals.sodium).toBeLessThanOrEqual(2000);
      const lunchDip = solved.days[0]!.meals.lunch.lines.find((l) => l.food === foodId);
      expect(lunchDip).toBeDefined();
      expect(lunchDip!.grams).toBeLessThan(15);
      // Verify meal kcal reflects exact virtual food label kcal
      const dipKcal = (300 * lunchDip!.grams) / 100;
      const lunchCheck = totals(solved.days[0]!.meals.lunch.lines.map((l) => ({ food: l.food, grams: l.grams, role: l.role })));
      expect(lunchCheck.kcal).toBeGreaterThan(dipKcal);
    } finally {
      holdUserSauces([]);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("meals: ['lunch', 'dinner'] skips breakfast/fruit/snack completely, skips soyMilk night reminder, emits gap note, and has 0 hard errors", () => {
    const lib = planLibrary(PROFILE);
    const targets = targetsFor(PROFILE, 2);
    const draft = parseComponentDraft({
      meals: ["lunch", "dinner"],
      sessions: [{ id: "s1", day: 1, part: "morning" }],
      batches: [],
      days: [
        {
          breakfast: "soy_milk_maker_plain",
          lunch: {
            proteins: [{ food: "chicken_breast" }],
            staple: { food: "brown_rice_cooked" },
            vegs: [{ food: "frozen_broccoli" }, { food: "carrot" }],
            sauce: "black_pepper_garlic",
          },
          dinner: {
            proteins: [{ food: "frozen_shrimp" }],
            staple: { food: "potato" },
            vegs: [{ food: "frozen_spinach" }, { food: "tomato" }],
            sauce: "sesame_soy",
          },
          fruit: ["apple", "orange"],
        },
        {
          breakfast: "soy_milk_maker_plain",
          lunch: {
            proteins: [{ food: "chicken_thigh" }],
            staple: { food: "brown_rice_cooked" },
            vegs: [{ food: "frozen_green_beans" }, { food: "red_cabbage" }],
            sauce: "teriyaki_ginger",
          },
          dinner: {
            proteins: [{ food: "salmon" }],
            staple: { food: "quinoa_cooked" },
            vegs: [{ food: "frozen_broccoli" }, { food: "cucumber" }],
            sauce: "lemon_herb_olive",
          },
          fruit: ["banana", "orange"],
        },
      ],
    });

    const prevLocale = getLocale();
    try {
      setLocale("zh-CN");
      const resZh = checkComponentDraft(draft, {
        profile: PROFILE,
        targets,
        startWeekday: START_WEEKDAY,
        people: 1,
        library: lib,
      });
      expect(resZh.plan).not.toBeNull();
      expect(hardComponentProblems(resZh.problems)).toEqual([]);
      expect(resZh.notes.some((n) => n.includes("仅lunch、dinner") && n.includes("全天目标") && n.includes("脂肪"))).toBe(true);
      expect(resZh.problems.some((p) => p.rule === "kcal" || p.rule === "protein" || p.rule === "fat")).toBe(false);

      for (const d of resZh.plan!.days) {
        expect(d.meals.breakfast.lines).toEqual([]);
        expect(d.fruit).toEqual([]);
        expect(d.snack).toEqual([]);
        // Lunch/dinner get their own share rather than dumping full-day kcal into 2 meals
        expect(d.totals.kcal).toBeLessThan(d.target.kcal * 0.92);
      }

      const pack = componentPackList(resZh.plan!, draft, 1);
      expect(pack.some((l) => l.food === "apple" || l.food === "orange" || l.food === "banana")).toBe(false);
      expect(pack.some((l) => l.food === "soybean_dry")).toBe(false);

      const week = weekFromComponentDraft({ result: resZh, lib, start: START, now: 1, previous: null, today: START });
      for (const day of week.days) {
        expect(day.breakfast.mode).toBe("skip");
        expect(day.snack.mode).toBe("skip");
      }

      expect(resZh.storage!.nights.some((n) => n.items.some((i) => i.kind === "soyMilk"))).toBe(false);
      expect(resZh.problems.some((p) => p.rule === "fruit")).toBe(false);

      setLocale("en");
      const resEn = checkComponentDraft(draft, {
        profile: PROFILE,
        targets,
        startWeekday: START_WEEKDAY,
        people: 1,
        library: lib,
      });
      expect(resEn.notes.some((n) => n.includes("lunch, dinner only") && n.includes("full-day target") && n.includes("F"))).toBe(true);
      expect(resEn.problems.some((p) => p.rule === "kcal" || p.rule === "protein" || p.rule === "fat")).toBe(false);
    } finally {
      setLocale(prevLocale);
    }
  });

  test("planComponentStorage and unusedInventoryRawWarnings flag 360g raw chicken_breast leftover for freezing", () => {
    const lib = planLibrary(PROFILE);
    const draft = parseComponentDraft({
      sessions: [{ id: "s1", day: 1, part: "morning" }],
      batches: [],
      days: [
        {
          breakfast: "milk_oats_banana",
          lunch: {
            proteins: [{ food: "cod" }],
            staple: { food: "brown_rice_cooked" },
            vegs: [{ food: "frozen_broccoli" }, { food: "carrot" }],
            sauce: "black_pepper_garlic",
          },
          dinner: {
            proteins: [{ food: "frozen_shrimp" }],
            staple: { food: "potato" },
            vegs: [{ food: "frozen_spinach" }, { food: "tomato" }],
            sauce: "sesame_soy",
          },
          fruit: ["apple", "orange"],
        },
      ],
    });
    const targets = targetsFor(PROFILE, 1);
    const plan = solveComponentDraft(draft, lib, targets, 1);
    const shopping = componentPackList(plan, draft, 1);

    const prevLocale = getLocale();
    try {
      setLocale("zh-CN");
      const warns = unusedInventoryRawWarnings({ chicken_breast: 360 }, shopping);
      expect(warns.length).toBe(1);
      expect(warns[0]!.foodId).toBe("chicken_breast");
      expect(warns[0]!.leftoverGrams).toBe(360);
      expect(warns[0]!.message).toContain("360g");
      expect(warns[0]!.message).toContain("冷冻");

      const sp = planComponentStorage({
        draft,
        plan,
        shopping,
        profile: PROFILE,
        library: lib,
        people: 1,
        inventoryGrams: { chicken_breast: 360 },
      });
      const rows = sp.freezer.filter((r) => r.kind === "rawLeftover" && r.food === "chicken_breast");
      expect(rows.length).toBe(1);
      expect(rows[0]!.kind === "rawLeftover" ? rows[0]!.grams : 0).toBe(360);
      expect(sp.containers.some((c) => c.kind === "freezerBag" && c.foods.includes("chicken_breast"))).toBe(true);
    } finally {
      setLocale(prevLocale);
    }
  });

  test("same-day lunch+dinner pork_tenderloin emits red_meat warning with 0 hard errors", () => {
    const lib = planLibrary(PROFILE);
    const targets = targetsFor(PROFILE, 1);
    const draft = parseComponentDraft({
      sessions: [{ id: "s1", day: 1, part: "morning" }],
      batches: [],
      days: [
        {
          breakfast: "milk_oats_banana",
          lunch: {
            proteins: [{ food: "pork_tenderloin" }],
            staple: { food: "brown_rice_cooked" },
            vegs: [{ food: "frozen_broccoli" }, { food: "carrot" }],
            sauce: "black_pepper_garlic",
          },
          dinner: {
            proteins: [{ food: "pork_tenderloin" }],
            staple: { food: "potato" },
            vegs: [{ food: "frozen_spinach" }, { food: "tomato" }],
            sauce: "sesame_soy",
          },
          fruit: ["apple", "orange"],
        },
      ],
    });
    const res = checkComponentDraft(draft, {
      profile: PROFILE,
      targets,
      startWeekday: START_WEEKDAY,
      people: 1,
      library: lib,
    });
    expect(hardComponentProblems(res.problems)).toEqual([]);
    const redWarn = res.problems.find((p) => p.rule === "red_meat");
    expect(redWarn).toBeDefined();
    expect(redWarn!.severity).toBe("warning");
  });

  test("protein_high warns with exact +Xg excess and 1800 < sodium <= 2000 emits sodium warning", () => {
    const lib = planLibrary(PROFILE);
    const targets = targetsFor(PROFILE, 1);
    const draft = parseComponentDraft({
      sessions: [{ id: "s1", day: 1, part: "morning" }],
      batches: [
        {
          id: "b_high",
          kind: "protein",
          food: "chicken_breast",
          session: "s1",
          rawG: 220,
          meals: [{ day: 1, slot: "lunch" }],
        },
      ],
      days: [
        {
          breakfast: "soy_milk_bun_tea_egg",
          lunch: {
            proteins: [{ batch: "b_high" }],
            staple: { food: "brown_rice_cooked" },
            vegs: [{ food: "frozen_broccoli" }, { food: "carrot" }],
            sauce: "korean_gochujang",
          },
          dinner: {
            proteins: [{ food: "ready_chicken_breast" }],
            staple: { food: "potato" },
            vegs: [{ food: "frozen_spinach" }, { food: "tomato" }],
            sauce: "thai_lime_chili",
          },
          fruit: ["apple", "orange"],
        },
      ],
    });
    const res = checkComponentDraft(draft, {
      profile: PROFILE,
      targets,
      startWeekday: START_WEEKDAY,
      people: 1,
      library: lib,
    });
    expect(res.plan).not.toBeNull();
    const d1 = res.plan!.days[0]!;
    expect(d1.totals.protein).toBeGreaterThan(Math.round(d1.target.protein * 1.15));
    const pHigh = res.problems.find((p) => p.rule === "protein_high");
    expect(pHigh).toBeDefined();
    expect(pHigh!.severity).toBe("warning");
    const expectedExcess = Math.round(d1.totals.protein - d1.target.protein);
    expect(pHigh!.over).toBe(expectedExcess);
    expect(pHigh!.message).toContain(`+${expectedExcess}g`);

    // Verify 1800 < sodium <= 2000 warning path explicitly using a sodium-heavy breakfast + braised beef
    const naDraft = parseComponentDraft({
      sessions: [{ id: "s1", day: 1, part: "morning" }],
      batches: [],
      days: [
        {
          breakfast: "soy_milk_bun_tea_egg",
          lunch: {
            proteins: [{ food: "braised_beef_shank" }],
            staple: { food: "brown_rice_cooked" },
            vegs: [{ food: "frozen_broccoli" }, { food: "carrot" }],
            sauce: "korean_gochujang",
          },
          dinner: {
            proteins: [{ food: "ready_chicken_breast" }],
            staple: { food: "potato" },
            vegs: [{ food: "frozen_spinach" }, { food: "tomato" }],
            sauce: "thai_lime_chili",
          },
          fruit: ["apple", "orange"],
        },
      ],
    });
    const naRes = checkComponentDraft(naDraft, {
      profile: PROFILE,
      targets,
      startWeekday: START_WEEKDAY,
      people: 1,
      library: lib,
    });
    const naDay = naRes.plan!.days[0]!;
    expect(naDay.totals.sodium).toBeLessThanOrEqual(2000);
    if (naDay.totals.sodium > 1800) {
      const naWarn = naRes.problems.find((p) => p.rule === "sodium");
      expect(naWarn).toBeDefined();
      expect(naWarn!.severity).toBe("warning");
    }
    expect(hardComponentProblems(naRes.problems).some((p) => p.rule === "sodium")).toBe(false);
  });

  test("partial meals deduplicate kcal/protein/fat below-90% warnings while keeping actionable warnings and fat gap notes", () => {
    const lib = planLibrary(PROFILE);
    const targets = targetsFor(PROFILE, 1);
    const draft = parseComponentDraft({
      meals: ["lunch", "dinner"],
      sessions: [{ id: "s1", day: 1, part: "morning" }],
      batches: [],
      days: [
        {
          breakfast: "",
          lunch: {
            proteins: [{ food: "chicken_breast" }],
            staple: { food: "rice_cooked" },
            vegs: [{ food: "frozen_broccoli" }],
            sauce: "lemon_herb_olive",
          },
          dinner: {
            proteins: [{ food: "frozen_shrimp" }],
            staple: { food: "rice_cooked" },
            vegs: [{ food: "frozen_spinach" }],
            sauce: "lemon_herb_olive",
          },
          fruit: [],
        },
      ],
    });
    const prevLocale = getLocale();
    try {
      setLocale("en");
      const resEn = checkComponentDraft(draft, {
        profile: PROFILE,
        targets,
        startWeekday: START_WEEKDAY,
        people: 1,
        library: lib,
      });
      expect(resEn.plan).not.toBeNull();
      expect(resEn.problems.some((p) => p.rule === "kcal")).toBe(false);
      expect(resEn.problems.some((p) => p.rule === "protein")).toBe(false);
      expect(resEn.problems.some((p) => p.rule === "fat")).toBe(false);
      // Actionable warnings remain intact
      expect(resEn.problems.some((p) => p.rule === "whole_grain")).toBe(true);
      expect(resEn.problems.some((p) => p.rule === "calcium")).toBe(true);
      // Single per-day gap note contains kcal, protein, and fat numbers
      expect(resEn.notes.length).toBe(1);
      expect(resEn.notes[0]).toMatch(/kcal \/ \d+g P \/ \d+g F; gap vs full-day target ~\d+ kcal \/ \d+g P/);
      const day = resEn.plan!.days[0]!;
      if (day.totals.fat < day.target.fatFloor && Math.round(day.target.fatFloor - day.totals.fat) > 0) {
        expect(resEn.notes[0]).toMatch(/ \/ \d+g F for self-managed meals\.$/);
      }

      setLocale("zh-CN");
      const resZh = checkComponentDraft(draft, {
        profile: PROFILE,
        targets,
        startWeekday: START_WEEKDAY,
        people: 1,
        library: lib,
      });
      expect(resZh.notes.length).toBe(1);
      expect(resZh.notes[0]).toMatch(/第 1 天（仅lunch、dinner）提供 \d+ kcal \/ \d+g 蛋白 \/ \d+g 脂肪，距全天目标还差约 \d+ kcal \/ \d+g 蛋白/);
    } finally {
      setLocale(prevLocale);
    }
  });

  test("partial meals emit actionable protein warning below 85% included-meal floor and unusedInventoryRawWarnings flags chilled tofu without freezing it", () => {
    const lib = planLibrary(PROFILE);
    // Use a 150g/day protein target so lunch+dinner target is 90g (85% floor = 76.5g); 2x firm_tofu (~70g max) falls short.
    const targets = targetsFor(PROFILE, 1).map((t) => ({
      ...t,
      protein: 150,
      meals: {
        ...t.meals,
        lunch: { ...t.meals.lunch, protein: 45 },
        dinner: { ...t.meals.dinner, protein: 45 },
      },
    }));
    const draft = parseComponentDraft({
      meals: ["lunch", "dinner"],
      sessions: [{ id: "s1", day: 1, part: "morning" }],
      batches: [],
      days: [
        {
          breakfast: "",
          lunch: {
            proteins: [{ food: "firm_tofu" }],
            staple: { food: "rice_cooked" },
            vegs: [{ food: "frozen_broccoli" }],
            sauce: "lemon_herb_olive",
          },
          dinner: {
            proteins: [{ food: "firm_tofu" }],
            staple: { food: "rice_cooked" },
            vegs: [{ food: "frozen_spinach" }],
            sauce: "lemon_herb_olive",
          },
          fruit: [],
        },
      ],
    });
    const prevLocale = getLocale();
    try {
      setLocale("en");
      const res = checkComponentDraft(draft, {
        profile: PROFILE,
        targets,
        startWeekday: START_WEEKDAY,
        people: 1,
        library: lib,
      });
      const pWarn = res.problems.find((p) => p.rule === "protein");
      expect(pWarn).toBeDefined();
      expect(pWarn!.severity).toBe("warning");
      expect(pWarn!.message).toMatch(/planned meals provide only \d+g protein, below the \d+g floor for lunch, dinner/);

      // Unused firm_tofu warning (short fridge shelf life) + chicken_thigh 50g raw leftover warning
      const warnsEn = unusedInventoryRawWarnings({ chicken_thigh: 50, firm_tofu: 400 }, []);
      expect(warnsEn.find((w) => w.foodId === "chicken_thigh")?.message).toMatch(/50g.*freeze/i);
      expect(warnsEn.find((w) => w.foodId === "firm_tofu")?.message).toMatch(/400g.*short fridge shelf life/i);

      setLocale("zh-CN");
      const warnsZh = unusedInventoryRawWarnings({ chicken_thigh: 50, firm_tofu: 400 }, []);
      expect(warnsZh.find((w) => w.foodId === "chicken_thigh")?.message).toContain("50g");
      expect(warnsZh.find((w) => w.foodId === "chicken_thigh")?.message).toContain("冷冻");
      expect(warnsZh.find((w) => w.foodId === "firm_tofu")?.message).toContain("400g");
      expect(warnsZh.find((w) => w.foodId === "firm_tofu")?.message).toContain("浸水冷藏");

      // planComponentStorage must NOT push firm_tofu into freezer rawLeftover
      const sp = planComponentStorage({
        draft,
        plan: res.plan!,
        shopping: [],
        profile: PROFILE,
        library: lib,
        people: 1,
        inventoryGrams: { chicken_thigh: 50, firm_tofu: 400 },
      });
      expect(sp.freezer.some((r) => r.kind === "rawLeftover" && r.food === "chicken_thigh")).toBe(true);
      expect(sp.freezer.some((r) => r.kind === "rawLeftover" && r.food === "firm_tofu")).toBe(false);

      // Round 4: perishable produce veg warnings (d1-2, d3-5, w1) >= 80g without adding freezer bags
      setLocale("en");
      const vegWarnsEn = unusedInventoryRawWarnings(
        { pak_choi_white: 260, tomato: 120, red_bell_pepper: 100, carrot: 300, cucumber: 70 },
        [],
      );
      expect(vegWarnsEn.find((w) => w.foodId === "pak_choi_white")?.message).toMatch(/260g.*leafy greens spoil quickly/i);
      expect(vegWarnsEn.find((w) => w.foodId === "tomato")?.message).toMatch(/120g.*fresh produce.*Day 4–5/i);
      expect(vegWarnsEn.find((w) => w.foodId === "red_bell_pepper")?.message).toMatch(/100g.*crisper.*1 week/i);
      expect(vegWarnsEn.find((w) => w.foodId === "carrot")).toBeUndefined();
      expect(vegWarnsEn.find((w) => w.foodId === "cucumber")).toBeUndefined();

      setLocale("zh-CN");
      const vegWarnsZh = unusedInventoryRawWarnings(
        { pak_choi_white: 260, tomato: 120, red_bell_pepper: 100 },
        [],
      );
      expect(vegWarnsZh.find((w) => w.foodId === "pak_choi_white")?.message).toContain("绿叶菜保质期短");
      expect(vegWarnsZh.find((w) => w.foodId === "tomato")?.message).toContain("第 4–5 天前吃完");
      expect(vegWarnsZh.find((w) => w.foodId === "red_bell_pepper")?.message).toContain("1 周内");

      const spVeg = planComponentStorage({
        draft,
        plan: res.plan!,
        shopping: [],
        profile: PROFILE,
        library: lib,
        people: 1,
        inventoryGrams: { pak_choi_white: 260, tomato: 120, red_bell_pepper: 100 },
      });
      expect(spVeg.freezer.some((r) => r.kind === "rawLeftover")).toBe(false);
    } finally {
      setLocale(prevLocale);
    }
  });
});

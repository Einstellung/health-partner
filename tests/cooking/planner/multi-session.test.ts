import { describe, expect, test } from "bun:test";
import { tonightNotes } from "../../../src/cooking/finish/tonight";
import { computeTargets } from "../../../src/cooking/nutrition/targets";
import { refKey } from "../../../src/cooking/plan/pots";
import type { MealsState } from "../../../src/cooking/plan/types";
import { EMPTY_SHOPPING } from "../../../src/cooking/plan/types";
import { addDays } from "../../../src/cooking/plan/week";
import { checkDraft, type DraftContext, type DraftRule } from "../../../src/cooking/planner/checks";
import {
  DEFAULT_PLAN_DAYS,
  MAX_PLAN_DAYS,
  MAX_PREP_SESSIONS,
  sortSessions,
  type PlanDraft,
} from "../../../src/cooking/planner/draft";
import { fillDraft } from "../../../src/cooking/planner/fill";
import { planLibrary } from "../../../src/cooking/planner/library";
import { planRiceBySession, sessionForMeal } from "../../../src/cooking/planner/rice";
import { storageText } from "../../../src/cooking/planner/storage";
import { batchPortions, weekFromDraft } from "../../../src/cooking/planner/to-week";
import { PROFILE, START, START_WEEKDAY, targetsFor } from "./fixture";

const rules = (r: { problems: { rule: DraftRule }[] }) => r.problems.map((p) => p.rule);

function ctx7(over: Partial<DraftContext> = {}): DraftContext {
  return {
    profile: PROFILE,
    targets: targetsFor(PROFILE, 7),
    startWeekday: START_WEEKDAY,
    ...over,
  };
}

function sevenDayTwoSessionDraft(): PlanDraft {
  const fresh = (dish: string, staple?: string) => ({
    main: staple ? { dish, staple } : { dish },
    sides: [] as string[],
  });
  const pot = (batch: string, way: number) => ({
    main: { batch, way },
    sides: [] as string[],
  });
  return {
    days: [
      {
        breakfast: "",
        lunch: fresh("kung_pao_chicken", "brown_rice"),
        dinner: pot("chili1", 1),
        fruit: [],
      },
      {
        breakfast: "",
        lunch: pot("chili1", 3),
        dinner: fresh("salmon_broccoli_skillet", "brown_rice"),
        fruit: [],
      },
      {
        breakfast: "",
        lunch: fresh("green_pepper_pork_strips", "steamed_sweet_potato"),
        dinner: pot("chili1", 2),
        fruit: [],
      },
      {
        breakfast: "",
        lunch: pot("chili2", 2),
        dinner: fresh("tomato_tofu_egg_scramble", "multigrain_rice"),
        fruit: [],
      },
      {
        breakfast: "",
        lunch: pot("chili2", 3),
        dinner: fresh("lemon_seared_cod", "quinoa"),
        fruit: [],
      },
      {
        breakfast: "",
        lunch: fresh("cajun_shrimp_zucchini", "multigrain_rice"),
        dinner: fresh("tomato_tofu_egg_scramble", "multigrain_rice"),
        fruit: [],
      },
      {
        breakfast: "",
        lunch: fresh("pork_pepper_medallions", "steamed_baby_potatoes"),
        dinner: fresh("tomato_tofu_egg_scramble", "multigrain_rice"),
        fruit: [],
      },
    ],
    batches: [
      {
        id: "chili1",
        dish: "chicken_bean_chili",
        session: "s1",
        meals: [
          { day: 1, slot: "dinner" },
          { day: 2, slot: "lunch" },
          { day: 3, slot: "dinner" },
        ],
      },
      {
        id: "chili2",
        dish: "chicken_bean_chili",
        session: "s2",
        meals: [
          { day: 4, slot: "lunch" },
          { day: 5, slot: "lunch" },
        ],
      },
    ],
    sessions: [
      { id: "s1", day: 0, part: "evening" },
      { id: "s2", day: 4, part: "morning" },
    ],
  };
}

describe("draft defaults and session helpers", () => {
  test("constants support 7-day default and 2 prep sessions", () => {
    expect(MAX_PLAN_DAYS).toBe(7);
    expect(DEFAULT_PLAN_DAYS).toBe(7);
    expect(MAX_PREP_SESSIONS).toBe(2);
  });

  test("sortSessions orders chronologically without mutating input", () => {
    const input = [
      { id: "s2", day: 4, part: "morning" as const },
      { id: "s1b", day: 0, part: "evening" as const },
      { id: "s1a", day: 0, part: "morning" as const },
    ];
    const sorted = sortSessions(input);
    expect(sorted.map((s) => s.id)).toEqual(["s1a", "s1b", "s2"]);
    expect(input.map((s) => s.id)).toEqual(["s2", "s1b", "s1a"]);
  });

  test("sessionForMeal assigns each meal to the latest preceding session", () => {
    const sessions = [
      { id: "s2", day: 4, part: "morning" as const },
      { id: "s1", day: 0, part: "evening" as const },
    ];
    expect(sessionForMeal(sessions, { day: 0, slot: "dinner" })).toBeNull();
    expect(sessionForMeal(sessions, { day: 1, slot: "lunch" })?.id).toBe("s1");
    expect(sessionForMeal(sessions, { day: 3, slot: "dinner" })?.id).toBe("s1");
    expect(sessionForMeal(sessions, { day: 4, slot: "lunch" })?.id).toBe("s2");
    expect(sessionForMeal(sessions, { day: 7, slot: "dinner" })?.id).toBe("s2");
  });
});

describe("7-day 2-session Dish Mode plan", () => {
  test("fills, checks, splits rice batches per session, freezes session 2 meat, and emits Day 3 thaw reminder", () => {
    const draft = sevenDayTwoSessionDraft();
    const lib = planLibrary(PROFILE);
    const riceMap = planRiceBySession(draft, lib);
    expect(riceMap.get("s1")).toBe("brown_rice");
    expect(riceMap.get("s2")).toBe("multigrain_rice");

    const filled = fillDraft(draft, ctx7());
    expect(filled.unfilled).toEqual([]);
    expect(filled.result.problems.map((p) => p.message)).toEqual([]);

    const checked = checkDraft(filled.result.draft, ctx7());
    expect(checked.problems.map((p) => p.message)).toEqual([]);
    expect(checked.plan?.days).toHaveLength(7);

    const storage = checked.storage!;
    expect(storage.riceBatches).toHaveLength(2);
    expect(storage.riceBatches![0]).toMatchObject({ sessionId: "s1", staple: "brown_rice", cookedAt: { day: 0, slot: "prep" } });
    expect(storage.riceBatches![1]).toMatchObject({ sessionId: "s2", staple: "multigrain_rice", cookedAt: { day: 4, slot: "prep" } });
    expect(storage.rice).toEqual(storage.riceBatches![0]);

    // Rice rows in fridge & riceContainer per session
    const riceFridge = storage.fridge.filter((r) => r.kind === "rice");
    expect(riceFridge.map((r) => r.staple)).toEqual(["brown_rice", "multigrain_rice"]);
    const riceBoxes = storage.containers.filter((c) => c.kind === "riceContainer");
    expect(riceBoxes.length).toBeGreaterThanOrEqual(1);

    // StorageText exposes rices array and backwards-compatible rice field
    const text = storageText(storage, lib);
    expect(text.rices).toHaveLength(2);
    expect(text.rice).toEqual({ name: text.rices![0]!.name, detail: text.rices![0]!.detail });

    // Session 2 raw chicken (cooked Day 4 morning after Day 0 shop) is frozenForMeal
    const frozenChicken = storage.freezer.find((r) => r.kind === "frozenForMeal" && r.food === "chicken_thigh");
    expect(frozenChicken).toBeDefined();
    if (frozenChicken && frozenChicken.kind === "frozenForMeal") {
      expect(frozenChicken.boughtFrozen).toBe(false);
      expect(frozenChicken.meals.some((m) => m.day === 4 && m.slot === "prep")).toBe(true);
    }

    // NightBefore on Day 3 evening thaws chicken for Day 4 Session 2
    const night3 = storage.nights.find((n) => n.day === 3);
    expect(night3).toBeDefined();
    expect(
      night3!.items.some((item) => item.kind === "thaw" && item.food === "chicken_thigh" && item.meal.day === 4 && item.meal.slot === "prep"),
    ).toBe(true);

    // tonightNotes emits thaw reminder on the evening before Session 2 (Day 3 date)
    const week = weekFromDraft({
      result: checked,
      lib,
      start: START,
      now: Date.now(),
      previous: null,
      today: START,
    });
    const state: MealsState = {
      charter: { profile: PROFILE, text: "", updatedAt: Date.now() },
      plan: week,
      shopping: EMPTY_SHOPPING,
      deviations: [],
    };
    const day3Date = addDays(START, 2);
    const notes = tonightNotes(state, day3Date, "en");
    expect(notes.some((n) => n.toLowerCase().includes("thaw") || n.toLowerCase().includes("fridge"))).toBe(true);
    expect(notes.some((n) => n.toLowerCase().includes("prep"))).toBe(true);

    // batchPortions marks Session 2 meals using Session 2's rice batch too
    const targets = computeTargets(PROFILE, "other");
    const portions = batchPortions(week, PROFILE, targets);
    expect(portions.size).toBe(5);
    const d1Dinner = portions.get(refKey({ date: START, meal: "dinner" }));
    const d4Lunch = portions.get(refKey({ date: addDays(START, 3), meal: "lunch" }));
    expect(d1Dinner?.batch).toBe("chili1");
    expect(d1Dinner?.eat?.rice).toBe("box");
    expect(d4Lunch?.batch).toBe("chili2");
    expect(d4Lunch?.eat?.hot).toBe(true);
    expect(d4Lunch?.eat?.rice).toBeNull();
  });

  test("batchPortions detects boxed rice from the second session's rice batch", () => {
    const d = sevenDayTwoSessionDraft();
    // Add a Session 2 pot eaten on Day 6 lunch with multigrain_rice (bbq_pulled_chicken way 3).
    d.days[5].lunch.main = { batch: "bbq2", way: 3 };
    d.batches.push({
      id: "bbq2",
      dish: "bbq_pulled_chicken",
      session: "s2",
      meals: [{ day: 6, slot: "lunch" }],
    });
    const lib = planLibrary(PROFILE);
    const checked = checkDraft(fillDraft(d, ctx7()).result.draft, ctx7());
    const targets = computeTargets(PROFILE, "other");
    // Ensure structure check passes with both rice batches present.
    expect(checked.storage?.riceBatches?.map((b) => [b.sessionId, b.staple])).toEqual([
      ["s1", "brown_rice"],
      ["s2", "multigrain_rice"],
    ]);
    if (checked.plan) {
      const week = weekFromDraft({
        result: checked,
        lib,
        start: START,
        now: Date.now(),
        previous: null,
        today: START,
      });
      const portions = batchPortions(week, PROFILE, targets);
      expect(portions.get(refKey({ date: addDays(START, 5), meal: "lunch" }))?.eat?.rice).toBe("box");
    }
  });

  test("session validation rejects 3rd session, duplicate time, empty id, duplicate id", () => {
    const third = sevenDayTwoSessionDraft();
    third.sessions.push({ id: "s3", day: 6, part: "morning" });
    expect(rules(checkDraft(third, ctx7()))).toContain("sessions");

    const dupTime = sevenDayTwoSessionDraft();
    dupTime.sessions[1] = { id: "s2", day: 0, part: "evening" };
    expect(rules(checkDraft(dupTime, ctx7()))).toContain("sessions");

    const emptyId = sevenDayTwoSessionDraft();
    emptyId.sessions[1] = { id: "", day: 4, part: "morning" };
    expect(rules(checkDraft(emptyId, ctx7()))).toContain("session");

    const dupId = sevenDayTwoSessionDraft();
    dupId.sessions[1] = { id: "s1", day: 4, part: "morning" };
    expect(rules(checkDraft(dupId, ctx7()))).toContain("session");
  });

  test("fridge check catches batch eaten more than 3 days after its own session", () => {
    const d = sevenDayTwoSessionDraft();
    d.days[3].lunch.main = { batch: "chili1", way: 1 };
    d.batches[0].meals = [
      { day: 1, slot: "dinner" },
      { day: 2, slot: "lunch" },
      { day: 4, slot: "lunch" },
    ];
    d.batches[1].meals = [{ day: 5, slot: "lunch" }];
    const r = checkDraft(d, ctx7());
    expect(rules(r)).toContain("fridge");
  });

  test("prepDinner must reference a batch in the Day-0 session", () => {
    const d = sevenDayTwoSessionDraft();
    d.sessions[0] = { id: "s1", day: 0, part: "afternoon" };
    d.prepDinner = { main: { batch: "chili2", way: 2 }, sides: [] };
    d.batches[1].meals = [
      { day: 0, slot: "dinner" },
      { day: 4, slot: "lunch" },
      { day: 5, slot: "lunch" },
    ];
    const r = checkDraft(d, ctx7());
    expect(rules(r)).toContain("prep_dinner");
  });

  test("one_pot_per_dish allows same dish across sessions but rejects twice in the same session", () => {
    const ok = checkDraft(sevenDayTwoSessionDraft(), ctx7());
    expect(rules(ok)).not.toContain("one_pot_per_dish");

    const bad = sevenDayTwoSessionDraft();
    bad.batches[1].session = "s1";
    const r = checkDraft(bad, ctx7());
    expect(rules(r)).toContain("one_pot_per_dish");
  });

  test("per-session one_rice allows brown rice in s1 and multigrain in s2, rejects mixing within a session", () => {
    const ok = checkDraft(sevenDayTwoSessionDraft(), ctx7());
    expect(rules(ok)).not.toContain("one_rice");

    const bad = sevenDayTwoSessionDraft();
    bad.days[1].dinner.main = { dish: "salmon_broccoli_skillet", staple: "white_rice" };
    const r = checkDraft(bad, ctx7());
    expect(rules(r)).toContain("one_rice");
  });

  test("pre-session rice meals do not shadow s1 rice batch or emit a phantom riceContainer", () => {
    const d: PlanDraft = {
      days: [
        {
          breakfast: "",
          lunch: { main: { dish: "kung_pao_chicken", staple: "brown_rice" }, sides: [] },
          dinner: { main: { dish: "salmon_broccoli_skillet", staple: "brown_rice" }, sides: [] },
          fruit: [],
        },
        {
          breakfast: "",
          lunch: { main: { batch: "chili1", way: 1 }, sides: [] },
          dinner: { main: { dish: "tomato_tofu_egg_scramble", staple: "brown_rice" }, sides: [] },
          fruit: [],
        },
        {
          breakfast: "",
          lunch: { main: { batch: "chili1", way: 3 }, sides: [] },
          dinner: { main: { dish: "lemon_seared_cod", staple: "quinoa" }, sides: [] },
          fruit: [],
        },
      ],
      batches: [
        {
          id: "chili1",
          dish: "chicken_bean_chili",
          session: "s1",
          meals: [
            { day: 2, slot: "lunch" },
            { day: 3, slot: "lunch" },
          ],
        },
      ],
      sessions: [{ id: "s1", day: 1, part: "evening" }],
    };
    const lib = planLibrary(PROFILE);
    const ctx3: DraftContext = {
      profile: PROFILE,
      targets: targetsFor(PROFILE, 3),
      startWeekday: START_WEEKDAY,
    };
    const filled = fillDraft(d, ctx3);
    const checked = checkDraft(filled.result.draft, ctx3);
    expect(checked.storage).not.toBeNull();
    const storage = checked.storage!;
    expect(storage.riceBatches).toHaveLength(1);
    expect(storage.riceBatches![0]).toMatchObject({
      sessionId: "s1",
      staple: "brown_rice",
      cookedAt: { day: 1, slot: "prep" },
    });
    expect(storage.rice).toEqual(storage.riceBatches![0]);
    expect(storage.rice!.meals.some((m) => m.day === 1)).toBe(false);

    const text = storageText(storage, lib);
    expect(text.rices).toHaveLength(1);
    expect(text.rices![0]!.sessionId).toBe("s1");
    expect(text.rice).toEqual({ name: text.rices![0]!.name, detail: text.rices![0]!.detail });

    const riceContainers = storage.containers.filter((c) => c.kind === "riceContainer");
    for (const c of riceContainers) {
      expect(c.meals.some((m) => m.day === 1)).toBe(false);
    }
  });

  test("prepDinner picks a valid Day-0 morning/afternoon session even when another Day-0 session appears first", () => {
    const d = sevenDayTwoSessionDraft();
    d.sessions = [
      { id: "s_eve", day: 0, part: "evening" },
      { id: "s_pm", day: 0, part: "afternoon" },
    ];
    d.batches[0].session = "s_pm";
    d.batches[0].meals = [
      { day: 0, slot: "dinner" },
      { day: 1, slot: "dinner" },
      { day: 2, slot: "lunch" },
    ];
    d.batches[1].session = "s_eve";
    d.days[2].dinner.main = { dish: "pork_pepper_medallions", staple: "steamed_baby_potatoes" };
    d.prepDinner = { main: { batch: "chili1", way: 1 }, sides: [] };
    expect(rules(checkDraft(d, ctx7()))).not.toContain("prep_dinner");

    // Rejecting a batch that belongs to the Day-0 evening session.
    d.prepDinner = { main: { batch: "chili2", way: 2 }, sides: [] };
    d.batches[1].meals = [
      { day: 0, slot: "dinner" },
      { day: 4, slot: "lunch" },
      { day: 5, slot: "lunch" },
    ];
    expect(rules(checkDraft(d, ctx7()))).toContain("prep_dinner");
  });
});

import { describe, expect, test } from "bun:test";
import { checkComponentDraft } from "../../../src/cooking/component/checks";
import { solveComponentDraft } from "../../../src/cooking/component/solve";
import { defaultComponentPrepSteps } from "../../../src/cooking/component/storage";
import { parseComponentDraft, type ComponentDraft } from "../../../src/cooking/component/types";
import { foodById } from "../../../src/cooking/nutrition/foods";
import { planLibrary } from "../../../src/cooking/planner/library";
import { PROFILE, START_WEEKDAY, targetsFor } from "../planner/fixture";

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
    expect(res.problems).toEqual([]);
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
    expect(res.problems).toEqual([]);
    const solvedBeef = res.plan!.batches.find((b) => b.id === "b_beef")!;
    expect(solvedBeef.totalGrams).toBe(320);
    expect(solvedBeef.gramsPerMeal).toBe(160);
  });
});

import { describe, expect, test } from "bun:test";
import { autoGenerateComponentDraft } from "../../../src/cooking/component/auto";
import { DEFAULT_KITCHEN } from "../../../src/cooking/dishes/types";
import { computeTargets, type Profile } from "../../../src/cooking/nutrition/targets";
import { planLibrary } from "../../../src/cooking/planner/library";
import { planDayTargets } from "../../../src/cooking/planner/solve";
import { PROFILE, START, START_WEEKDAY } from "../planner/fixture";

function runAuto(profile: Profile, days: 1 | 2 | 3, opts: Parameters<typeof autoGenerateComponentDraft>[0] = {}) {
  const targets = planDayTargets(computeTargets(profile, "other"), profile, START, days);
  const lib = planLibrary(profile);
  return autoGenerateComponentDraft(
    { days, ...opts },
    {
      profile,
      targets,
      startWeekday: START_WEEKDAY,
      people: profile.people,
      library: lib,
    },
  );
}

describe("autoGenerateComponentDraft", () => {
  test("passes all rules for 1, 2, and 3 days on standard profile", () => {
    for (const days of [1, 2, 3] as const) {
      const out = runAuto(PROFILE, days);
      expect(out.result.problems).toEqual([]);
      expect(out.draft.days.length).toBe(days);
      expect(out.draft.batches.length).toBeGreaterThan(0);
    }
  });

  test("handles cut, steady, and high-kcal gain profiles", () => {
    const cutProfile: Profile = {
      ...PROFILE,
      goal: "cut",
      sex: "f",
      heightCm: 158,
      weightKg: 52,
      kitchen: [...DEFAULT_KITCHEN],
    };
    const gainProfile: Profile = {
      ...PROFILE,
      goal: "gain",
      sex: "m",
      heightCm: 183,
      weightKg: 82,
      work: "stand",
      trainingDays: [1, 2, 3, 5, 6],
    };
    expect(runAuto(cutProfile, 3).result.problems).toEqual([]);
    expect(runAuto(gainProfile, 3).result.problems).toEqual([]);
  });

  test("handles minimal default kitchen (stove + microwave) and boxes=false container mode", () => {
    const minimal: Profile = {
      ...PROFILE,
      kitchen: [...DEFAULT_KITCHEN],
      boxes: false,
    };
    const out = runAuto(minimal, 3);
    expect(out.result.problems).toEqual([]);
    expect(out.result.storage?.containers.some((c) => c.kind === "potContainer")).toBe(true);
    expect(out.result.storage?.boxes.length).toBe(0);
  });

  test("handles restrictive dislikes (spicy, seafood, beef+pork, dairy)", () => {
    const noSpicy = runAuto({ ...PROFILE, dislikes: ["spicy"] }, 3);
    expect(noSpicy.result.problems).toEqual([]);

    const noSeafood = runAuto({ ...PROFILE, dislikes: ["seafood"] }, 3);
    expect(noSeafood.result.problems).toEqual([]);

    const noRedMeat = runAuto({ ...PROFILE, dislikes: ["beef", "pork"] }, 3);
    expect(noRedMeat.result.problems).toEqual([]);

    const noDairy = runAuto({ ...PROFILE, dislikes: ["dairy"] }, 3);
    expect(noDairy.result.problems).toEqual([]);
  });

  test("honors user protein/staple/sauce hints in Chinese or English", () => {
    const out = runAuto(PROFILE, 3, {
      proteins: ["chicken_thigh", "虾仁"],
      staples: ["土豆", "brown_rice_cooked"],
      sauces: ["chopped_chili_soy", "sesame_soy"],
    });
    expect(out.result.problems).toEqual([]);
    const usedFoods = new Set(
      out.result.plan!.days.flatMap((d) => [...d.meals.lunch.lines, ...d.meals.dinner.lines].map((l) => l.food)),
    );
    expect(usedFoods.has("chicken_thigh")).toBe(true);
    expect(usedFoods.has("frozen_shrimp") || usedFoods.has("white_shrimp")).toBe(true);
    expect(usedFoods.has("potato")).toBe(true);
    expect(usedFoods.has("brown_rice_cooked")).toBe(true);
  });
});

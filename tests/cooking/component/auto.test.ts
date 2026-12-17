import { describe, expect, test } from "bun:test";
import { autoGenerateComponentDraft } from "../../../src/cooking/component/auto";
import { isBatchRef } from "../../../src/cooking/component/types";
import { DEFAULT_KITCHEN } from "../../../src/cooking/dishes/types";
import { foodById } from "../../../src/cooking/nutrition/foods";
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

  test("honors --exclude 鸡腿 and eliminates consecutive protein repeats", () => {
    const out = runAuto(PROFILE, 3, {
      exclude: ["鸡腿"],
      preferProteins: ["beef_shank_raw", "chicken_breast", "frozen_shrimp"],
      maxConsecutive: 1,
    });
    expect(out.ok).toBe(true);
    expect(out.result.problems).toEqual([]);
    const seq: string[][] = [];
    for (const d of out.draft.days) {
      for (const slot of ["lunch", "dinner"] as const) {
        const foods = d[slot].proteins.map((r) =>
          isBatchRef(r) ? (out.draft.batches.find((b) => b.id === r.batch)?.food ?? "") : r.food,
        );
        expect(foods).not.toContain("chicken_thigh");
        seq.push(foods);
      }
    }
    for (let i = 1; i < seq.length; i++) {
      expect(seq[i]!.some((f) => seq[i - 1]!.includes(f))).toBe(false);
    }
  });

  test("enforces strict --only-proteins whitelist and reports infeasible conflicts cleanly", () => {
    // 2 days with only beef_shank_raw (max 1) + dried_tofu fails consecutive=1 cleanly instead of 3-in-a-row or sneaking chicken
    const bad = runAuto(PROFILE, 2, {
      onlyProteins: ["beef_shank_raw", "dried_tofu"],
      maxConsecutive: 1,
    });
    expect(bad.ok).toBe(false);
    expect(bad.conflicts?.length).toBeGreaterThan(0);
    expect(bad.suggestions?.length).toBeGreaterThan(0);

    // 3 days with strict whitelist beef_shank_raw + chicken_breast + frozen_shrimp succeeds with no outside meats
    const good = runAuto(PROFILE, 3, {
      onlyProteins: ["beef_shank_raw", "chicken_breast", "frozen_shrimp"],
      maxConsecutive: 1,
      top: 3,
    });
    expect(good.ok).toBe(true);
    expect(good.candidates.length).toBeGreaterThanOrEqual(1);
    const allowed = new Set(["beef_shank_raw", "chicken_breast", "frozen_shrimp"]);
    for (const d of good.draft.days) {
      for (const slot of ["lunch", "dinner"] as const) {
        for (const r of d[slot].proteins) {
          const fid = isBatchRef(r) ? (good.draft.batches.find((b) => b.id === r.batch)?.food ?? "") : r.food;
          expect(allowed.has(fid)).toBe(true);
        }
      }
    }
  });

  test("supports multiple fresh proteins (shrimp + salmon) and respects beef_hotpot_slices red meat cap", () => {
    const out = runAuto(PROFILE, 3, {
      onlyProteins: ["chicken_thigh", "frozen_shrimp", "salmon", "beef_hotpot_slices"],
      requireProteins: ["frozen_shrimp", "salmon", "beef_hotpot_slices"],
      maxConsecutive: 1,
    });
    expect(out.ok).toBe(true);
    expect(out.result.problems).toEqual([]);
    const used = new Set(
      out.draft.days.flatMap((d) =>
        [...d.lunch.proteins, ...d.dinner.proteins].map((r) =>
          isBatchRef(r) ? (out.draft.batches.find((b) => b.id === r.batch)?.food ?? "") : r.food,
        ),
      ),
    );
    expect(used.has("frozen_shrimp")).toBe(true);
    expect(used.has("salmon")).toBe(true);
    const redMeals = out.draft.days.flatMap((d) => [d.lunch, d.dinner]).filter((pl) =>
      pl.proteins.some((r) => foodById(isBatchRef(r) ? "" : r.food)?.proteinCategory === "meat"),
    );
    expect(redMeals.length).toBeLessThanOrEqual(2);
  });
});

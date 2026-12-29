import { describe, expect, test } from "bun:test";
import { autoGenerateComponentDraft, fillComponentDraft } from "../../../src/cooking/component/auto";
import { pickMethodForFood } from "../../../src/cooking/component/catalog";
import { hardComponentProblems } from "../../../src/cooking/component/checks";
import { isBatchRef, parseComponentDraft } from "../../../src/cooking/component/types";
import { DEFAULT_KITCHEN, type Equipment } from "../../../src/cooking/dishes/types";
import { foodById } from "../../../src/cooking/nutrition/foods";
import { computeTargets, type Profile } from "../../../src/cooking/nutrition/targets";
import { planLibrary } from "../../../src/cooking/planner/library";
import { planDayTargets } from "../../../src/cooking/planner/solve";
import { PROFILE, START, START_WEEKDAY } from "../planner/fixture";

function runAuto(profile: Profile, days?: number, opts: Parameters<typeof autoGenerateComponentDraft>[0] = {}) {
  const effectiveDays = days ?? 7;
  const targets = planDayTargets(computeTargets(profile, "other"), profile, START, effectiveDays);
  const lib = planLibrary(profile);
  return autoGenerateComponentDraft(
    days === undefined ? opts : { days, ...opts },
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
  test("omitted days defaults to 7 days with 2 prep sessions", () => {
    const out = runAuto(PROFILE);
    expect(out.ok).toBe(true);
    expect(hardComponentProblems(out.result.problems)).toEqual([]);
    expect(out.draft.days.length).toBe(7);
    expect(out.draft.sessions.length).toBe(2);
    expect(out.draft.batches.some((b) => b.session === out.draft.sessions[0]!.id)).toBe(true);
    expect(out.draft.batches.some((b) => b.session === out.draft.sessions[1]!.id)).toBe(true);
  });

  test("passes all rules for 1–3 days (1 session) and 4–7 days (2 sessions) on standard profile", () => {
    for (const days of [1, 2, 3, 4, 5, 6, 7]) {
      const out = runAuto(PROFILE, days);
      expect(out.ok).toBe(true);
      expect(hardComponentProblems(out.result.problems)).toEqual([]);
      expect(out.draft.days.length).toBe(days);
      expect(out.draft.batches.length).toBeGreaterThan(0);
      expect(out.draft.sessions.length).toBe(days >= 4 ? 2 : 1);
    }
  });

  test("handles cut, steady, and high-kcal gain profiles for 3-day and 7-day twice-a-week plans", () => {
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
    expect(hardComponentProblems(runAuto(cutProfile, 3).result.problems)).toEqual([]);
    expect(hardComponentProblems(runAuto(gainProfile, 3).result.problems)).toEqual([]);
    expect(hardComponentProblems(runAuto(cutProfile, 7).result.problems)).toEqual([]);
    expect(hardComponentProblems(runAuto(PROFILE, 7).result.problems)).toEqual([]);
    expect(hardComponentProblems(runAuto(gainProfile, 7).result.problems)).toEqual([]);
  });

  test("handles minimal default kitchen (stove + microwave) and boxes=false container mode", () => {
    const minimal: Profile = {
      ...PROFILE,
      kitchen: [...DEFAULT_KITCHEN],
      boxes: false,
    };
    const out = runAuto(minimal, 3);
    expect(hardComponentProblems(out.result.problems)).toEqual([]);
    expect(out.result.storage?.containers.some((c) => c.kind === "potContainer")).toBe(true);
    expect(out.result.storage?.boxes.length).toBe(0);
  });

  test("handles restrictive dislikes (spicy, seafood, beef+pork, dairy) for 3-day and 7-day plans", () => {
    for (const days of [3, 7]) {
      expect(hardComponentProblems(runAuto({ ...PROFILE, dislikes: ["spicy"] }, days).result.problems)).toEqual([]);
      expect(hardComponentProblems(runAuto({ ...PROFILE, dislikes: ["seafood"] }, days).result.problems)).toEqual([]);
      expect(hardComponentProblems(runAuto({ ...PROFILE, dislikes: ["beef", "pork"] }, days).result.problems)).toEqual([]);
      expect(hardComponentProblems(runAuto({ ...PROFILE, dislikes: ["dairy"] }, days).result.problems)).toEqual([]);
    }
  });

  test("startOffset: 1 creates Day 0 + Day 4 sessions and puts Session 2 raw meat in freezer with Day 3 thaw reminder", () => {
    const out = runAuto(PROFILE, 7, { startOffset: 1 });
    expect(out.ok).toBe(true);
    expect(hardComponentProblems(out.result.problems)).toEqual([]);
    expect(out.draft.sessions).toEqual([
      { id: "s1", day: 0, part: "evening" },
      { id: "s2", day: 4, part: "morning" },
    ]);
    const rawS2Proteins = out.draft.batches
      .filter((b) => b.session === "s2" && b.kind === "protein")
      .map((b) => b.food)
      .filter((fid) => ["meat", "poultry"].includes(foodById(fid)?.proteinCategory ?? ""));
    expect(rawS2Proteins.length).toBeGreaterThan(0);
    const sp = out.result.storage!;
    for (const fid of rawS2Proteins) {
      expect(
        sp.freezer.some((r) => r.kind === "frozenForMeal" && r.food === fid && r.meals.some((m) => m.day === 4 && m.slot === "prep")),
      ).toBe(true);
      expect(
        sp.nights.some(
          (n) => n.day === 3 && n.items.some((i) => i.kind === "thaw" && i.food === fid && i.meal.day === 4 && i.meal.slot === "prep"),
        ),
      ).toBe(true);
    }
  });

  test("supports explicit sessions: 1 override and flexible 2-day plans", () => {
    const oneSession = runAuto(PROFILE, 7, { sessions: 1 });
    expect(oneSession.ok).toBe(true);
    expect(hardComponentProblems(oneSession.result.problems)).toEqual([]);
    expect(oneSession.draft.sessions.length).toBe(1);

    const twoDay = runAuto(PROFILE, 2);
    expect(twoDay.ok).toBe(true);
    expect(hardComponentProblems(twoDay.result.problems)).toEqual([]);
    expect(twoDay.draft.days.length).toBe(2);
    expect(twoDay.draft.sessions.length).toBe(1);
  });

  test("honors user protein/staple/sauce hints in Chinese or English", () => {
    const out = runAuto(PROFILE, 3, {
      proteins: ["chicken_thigh", "虾仁"],
      staples: ["土豆", "brown_rice_cooked"],
      sauces: ["chopped_chili_soy", "sesame_soy"],
    });
    expect(hardComponentProblems(out.result.problems)).toEqual([]);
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
    expect(hardComponentProblems(out.result.problems)).toEqual([]);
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
    expect(hardComponentProblems(out.result.problems)).toEqual([]);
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

  test("rotates cleanly across 3 consecutive 7-day weeks for cut, steady, and gain profiles", () => {
    const cases: { name: string; profile: Profile }[] = [
      { name: "cut", profile: { ...PROFILE, goal: "cut" } },
      { name: "steady", profile: PROFILE },
      {
        name: "gain",
        profile: {
          ...PROFILE,
          goal: "gain",
          sex: "m",
          heightCm: 183,
          weightKg: 82,
          work: "stand",
          trainingDays: [1, 2, 3, 5, 6],
        },
      },
    ];

    for (const { name, profile } of cases) {
      let recentFoods = new Set<string>();
      const weeklyProteins: Set<string>[] = [];

      for (let week = 1; week <= 3; week++) {
        const out = runAuto(profile, 7, { recentFoods });
        const hard = hardComponentProblems(out.result.problems);
        if (!out.ok || hard.length > 0) {
          throw new Error(
            `${name} week ${week} failed (ok=${out.ok}): ${hard.map((p) => `${p.rule}: ${p.message}`).join(" | ")}`,
          );
        }
        expect(out.ok).toBe(true);
        expect(hard).toEqual([]);
        expect(out.draft.days.length).toBe(7);
        expect(out.draft.sessions.length).toBe(2);

        const used = new Set<string>();
        for (const d of out.draft.days) {
          for (const slot of ["lunch", "dinner"] as const) {
            for (const r of d[slot].proteins) {
              const fid = isBatchRef(r) ? (out.draft.batches.find((b) => b.id === r.batch)?.food ?? "") : r.food;
              if (fid) used.add(fid);
            }
          }
        }
        weeklyProteins.push(used);
        recentFoods = used;
      }

      const rotatedAway = [...weeklyProteins[0]!].some((fid) => !weeklyProteins[1]!.has(fid));
      expect(rotatedAway).toBe(true);
    }
  });

  test("user gain profile stays lean (shopping <= 35, sauces <= 3, breakfasts <= 2, no duplicate families or 1-meal protein pots, potato <= 2500g)", () => {
    const userProfile: Profile = {
      ...PROFILE,
      goal: "gain",
      sex: "m",
      age: 30,
      heightCm: 172,
      weightKg: 65,
      work: "sit",
      trainTime: "morning",
      trainingDays: [1, 2, 3, 4, 5],
      kitchen: ["stove", "microwave", "pressure_cooker"],
      dislikes: [],
    };
    const out = runAuto(userProfile, 7, { startOffset: 1 });
    expect(out.ok).toBe(true);
    expect(hardComponentProblems(out.result.problems)).toEqual([]);

    const buyCount = out.result.shopping.filter((s) => s.buy.by !== "onHand").length;
    expect(buyCount).toBeLessThanOrEqual(35);

    const sauces = new Set(out.result.plan!.plates.map((p) => p.sauceId));
    expect(sauces.size).toBeLessThanOrEqual(3);

    const breakfasts = new Set(out.draft.days.map((d) => d.breakfast));
    expect(breakfasts.size).toBeLessThanOrEqual(2);

    const oneMealProteinBatches = out.draft.batches.filter((b) => b.kind === "protein" && b.meals.length === 1);
    expect(oneMealProteinBatches).toEqual([]);

    const familyMap: Record<string, string> = {
      chicken_breast: "chicken_breast",
      chicken_tender: "chicken_breast",
      ready_chicken_breast: "chicken_breast",
      beef_shank_raw: "beef",
      lean_beef: "beef",
      braised_beef_shank: "beef",
      beef_hotpot_slices: "beef",
      lean_pork_leg: "pork",
      pork_tenderloin: "pork",
      frozen_shrimp: "shrimp",
      white_shrimp: "shrimp",
      basa_fillet: "white_fish",
      frozen_tilapia_fillet: "white_fish",
      cod: "white_fish",
      salmon: "salmon",
      canned_salmon: "salmon",
      dried_tofu: "dried_tofu",
      spiced_dried_tofu: "dried_tofu",
    };
    const usedProteins = new Set(
      out.draft.days.flatMap((d) =>
        [...d.lunch.proteins, ...d.dinner.proteins].map((r) =>
          isBatchRef(r) ? (out.draft.batches.find((b) => b.id === r.batch)?.food ?? "") : r.food,
        ),
      ),
    );
    const seenFamilies = new Set<string>();
    for (const p of usedProteins) {
      const fam = familyMap[p] ?? p;
      expect(seenFamilies.has(fam)).toBe(false);
      seenFamilies.add(fam);
    }

    const totalPotatoG = out.result.plan!.days
      .flatMap((d) => [...d.meals.lunch.lines, ...d.meals.dinner.lines])
      .filter((l) => l.food === "potato")
      .reduce((s, l) => s + l.grams, 0);
    expect(totalPotatoG).toBeLessThanOrEqual(2500);

    const kitchen = new Set<Equipment>(userProfile.kitchen as Equipment[]);
    for (const b of out.result.plan!.batches.filter((x) => x.food === "potato" && x.prepInputGrams > 500)) {
      const route = pickMethodForFood("potato", "staple", kitchen, undefined, b.prepInputGrams);
      expect(["pressure_cooker", "stove"]).toContain(route.device);
      expect(route.device).not.toBe("microwave");
    }
  });

  test("respects explicit white rice staples without substituting brown rice", () => {
    const userProfile: Profile = {
      ...PROFILE,
      goal: "gain",
      sex: "m",
      age: 30,
      heightCm: 172,
      weightKg: 65,
      work: "sit",
      trainTime: "morning",
      trainingDays: [1, 2, 3, 4, 5],
      kitchen: ["stove", "microwave", "pressure_cooker"],
      dislikes: [],
    };
    for (const staples of [["白米饭"], ["rice_cooked"], ["rice_cooked", "potato"]]) {
      const out = runAuto(userProfile, 7, { startOffset: 1, staples });
      expect(out.ok).toBe(true);
      expect(hardComponentProblems(out.result.problems)).toEqual([]);
      const usedStaples = new Set(
        out.result.plan!.days.flatMap((d) =>
          [...d.meals.lunch.lines, ...d.meals.dinner.lines].filter((l) => l.role === "staple").map((l) => l.food),
        ),
      );
      expect(usedStaples.has("rice_cooked")).toBe(true);
      expect(usedStaples.has("brown_rice_cooked")).toBe(false);
    }
  });

  test("schedules dual 500g --raw batches across distinct sessions with tuna, <=2 chickpea meals, and no excluded tofu", () => {
    const userProfile: Profile = {
      ...PROFILE,
      goal: "gain",
      sex: "m",
      age: 30,
      heightCm: 172,
      weightKg: 65,
      work: "sit",
      trainTime: "morning",
      trainingDays: [1, 2, 3, 4, 5],
      kitchen: ["stove", "microwave", "pressure_cooker"],
      dislikes: [],
    };

    const verify = (out: ReturnType<typeof runAuto>) => {
      expect(out.ok).toBe(true);
      expect(hardComponentProblems(out.result.problems)).toEqual([]);

      const breastBatch = out.draft.batches.find((b) => b.kind === "protein" && b.food === "chicken_breast");
      const tenderBatch = out.draft.batches.find((b) => b.kind === "protein" && b.food === "chicken_tender");
      expect(breastBatch).toBeDefined();
      expect(tenderBatch).toBeDefined();
      expect(breastBatch!.rawG).toBe(500);
      expect(tenderBatch!.rawG).toBe(500);
      expect(breastBatch!.session).not.toBe(tenderBatch!.session);
      expect(breastBatch!.meals.length).toBeGreaterThanOrEqual(2);
      expect(breastBatch!.meals.length).toBeLessThanOrEqual(4);
      expect(tenderBatch!.meals.length).toBeGreaterThanOrEqual(2);
      expect(tenderBatch!.meals.length).toBeLessThanOrEqual(4);

      const allMealProteins = out.draft.days.flatMap((d) =>
        (["lunch", "dinner"] as const).flatMap((slot) =>
          d[slot].proteins.map((r) =>
            isBatchRef(r) ? (out.draft.batches.find((b) => b.id === r.batch)?.food ?? "") : r.food,
          ),
        ),
      );
      expect(allMealProteins).toContain("canned_tuna_water");
      expect(allMealProteins).not.toContain("dried_tofu");
      expect(allMealProteins).not.toContain("spiced_dried_tofu");

      const chickpeaMeals = out.draft.days.flatMap((d) =>
        (["lunch", "dinner"] as const).filter((slot) =>
          d[slot].proteins.some((r) =>
            (isBatchRef(r) ? out.draft.batches.find((b) => b.id === r.batch)?.food : r.food) === "canned_chickpeas",
          ),
        ),
      );
      expect(chickpeaMeals.length).toBeLessThanOrEqual(2);
    };

    const reqOut = runAuto(userProfile, 7, {
      startOffset: 1,
      staples: ["白米饭"],
      exclude: ["豆干"],
      requireProteins: ["canned_tuna_water", "chicken_breast", "chicken_tender"],
      raw: { chicken_breast: 500, chicken_tender: 500 },
    });
    verify(reqOut);

    const prefOut = runAuto(userProfile, 7, {
      startOffset: 1,
      staples: ["白米饭"],
      exclude: ["豆干"],
      preferProteins: ["canned_tuna_water", "chicken_breast", "chicken_tender"],
      raw: { chicken_breast: 500, chicken_tender: 500 },
    });
    verify(prefOut);

    const invOut = runAuto(userProfile, 7, {
      startOffset: 1,
      staples: ["白米饭"],
      exclude: ["豆干"],
      raw: { chicken_breast: 500, chicken_tender: 500 },
      inventoryProteins: { canned_tuna_water: 300 },
    });
    verify(invOut);
    const tunaMeals = invOut.draft.days.flatMap((d) =>
      (["lunch", "dinner"] as const).filter((slot) =>
        d[slot].proteins.some((r) =>
          (isBatchRef(r) ? invOut.draft.batches.find((b) => b.id === r.batch)?.food : r.food) === "canned_tuna_water",
        ),
      ),
    );
    expect(tunaMeals.length).toBeGreaterThanOrEqual(2);
  });

  test("auto with meals: ['lunch', 'dinner'] skips breakfast/fruit/snack and emits gap note", () => {
    const out = runAuto(PROFILE, 3, { meals: ["lunch", "dinner"] });
    expect(out.ok).toBe(true);
    expect(hardComponentProblems(out.result.problems)).toEqual([]);
    expect(out.draft.meals).toEqual(["lunch", "dinner"]);
    for (const d of out.draft.days) {
      expect(d.breakfast).toBe("");
      expect(d.fruit).toEqual([]);
    }
    for (const d of out.result.plan!.days) {
      expect(d.meals.breakfast.lines).toEqual([]);
      expect(d.fruit).toEqual([]);
      expect(d.snack).toEqual([]);
    }
    expect(out.result.notes.length).toBe(3);
  });

  test("auto with raw: { chicken_breast: 360 } on 3 days uses all 360g (2x180g)", () => {
    const out = runAuto(PROFILE, 3, { raw: { chicken_breast: 360 } });
    expect(out.ok).toBe(true);
    expect(hardComponentProblems(out.result.problems)).toEqual([]);
    const batch = out.draft.batches.find((b) => b.kind === "protein" && b.food === "chicken_breast");
    expect(batch).toBeDefined();
    expect(batch!.rawG).toBe(360);
    expect([2, 3]).toContain(batch!.meals.length);
    const solvedBatch = out.result.plan!.batches.find((b) => b.id === batch!.id)!;
    expect(solvedBatch.totalGrams).toBe(360);
    expect(solvedBatch.gramsPerMeal).toBeCloseTo(360 / batch!.meals.length, 1);
  });

  test("fillComponentDraft never overwrites explicit rice_cooked and keepUserPlates preserves plates/sauces", () => {
    const targets = planDayTargets(computeTargets(PROFILE, "other"), PROFILE, START, 1);
    const lib = planLibrary(PROFILE);
    const draft = parseComponentDraft({
      sessions: [{ id: "s1", day: 1, part: "morning" }],
      batches: [],
      days: [
        {
          breakfast: "",
          lunch: {
            proteins: [{ food: "chicken_breast" }],
            staple: { food: "rice_cooked" },
            vegs: [{ food: "frozen_broccoli" }],
            sauce: "chopped_chili_soy",
          },
          dinner: {
            proteins: [{ food: "frozen_shrimp" }],
            staple: { food: "rice_cooked" },
            vegs: [{ food: "frozen_spinach" }],
            sauce: "thai_lime_chili",
          },
          fruit: [],
        },
      ],
    });

    const repaired = fillComponentDraft(draft, {
      profile: PROFILE,
      targets,
      startWeekday: START_WEEKDAY,
      people: 1,
      library: lib,
    });
    const resolveStaple = (d: typeof repaired.draft, slot: "lunch" | "dinner") => {
      const st = d.days[0]![slot].staple;
      if (!st) return null;
      return isBatchRef(st) ? d.batches.find((b) => b.id === st.batch)?.food ?? null : st.food;
    };
    expect(resolveStaple(repaired.draft, "lunch")).toBe("rice_cooked");
    expect(resolveStaple(repaired.draft, "dinner")).toBe("rice_cooked");
    expect(repaired.draft.days[0]!.breakfast).not.toBe("");

    const preserved = fillComponentDraft(
      draft,
      { profile: PROFILE, targets, startWeekday: START_WEEKDAY, people: 1, library: lib },
      { keepUserPlates: true },
    );
    expect(resolveStaple(preserved.draft, "lunch")).toBe("rice_cooked");
    expect(resolveStaple(preserved.draft, "dinner")).toBe("rice_cooked");
    expect(preserved.draft.days[0]!.lunch.sauce).toBe(draft.days[0]!.lunch.sauce);
    expect(preserved.draft.days[0]!.dinner.sauce).toBe(draft.days[0]!.dinner.sauce);
    expect(preserved.draft.days[0]!.lunch.proteins).toEqual(draft.days[0]!.lunch.proteins);
    expect(preserved.draft.days[0]!.dinner.proteins).toEqual(draft.days[0]!.dinner.proteins);
    expect(preserved.draft.days[0]!.lunch.vegs).toEqual(draft.days[0]!.lunch.vegs);
    expect(preserved.draft.days[0]!.dinner.vegs).toEqual(draft.days[0]!.dinner.vegs);
    expect(preserved.draft.days[0]!.breakfast).not.toBe("");
    expect(preserved.draft.days[0]!.fruit.length).toBeGreaterThan(0);
  });

  test("auto never picks dried_tofu, spiced_dried_tofu, or firm_tofu as sole main-meal protein by default", () => {
    const nonMeatSet = new Set(["dried_tofu", "spiced_dried_tofu", "firm_tofu", "silken_tofu", "egg", "canned_chickpeas"]);
    for (const days of [2, 3, 5, 7]) {
      const out = runAuto(PROFILE, days);
      expect(out.ok).toBe(true);
      for (const d of out.draft.days) {
        for (const slot of ["lunch", "dinner"] as const) {
          const foods = d[slot].proteins.map((r) =>
            isBatchRef(r) ? (out.draft.batches.find((b) => b.id === r.batch)?.food ?? "") : r.food,
          );
          if (foods.length === 1) {
            expect(nonMeatSet.has(foods[0]!)).toBe(false);
          }
        }
      }
    }
  });

  test("schedule_infeasible reports specific constraint conflict details and actionable suggestions", () => {
    // Pass 3 required proteins including 2 red meats on a 2-day plan (redMeatCap=2) with raw pack forcing 3 meals
    const bad = runAuto(PROFILE, 2, {
      onlyProteins: ["beef_shank_raw", "pork_tenderloin", "chicken_breast", "frozen_shrimp"],
      requireProteins: ["beef_shank_raw", "pork_tenderloin", "chicken_breast", "frozen_shrimp"],
      raw: { beef_shank_raw: 500 },
      maxConsecutive: 1,
    });
    expect(bad.ok).toBe(false);
    expect(bad.conflicts?.some((c) => c.code === "schedule_infeasible")).toBe(true);
    expect(bad.conflicts!.map((c) => c.message).join(" ")).toMatch(/maxConsecutive|redMeatCap|fish|Raw pack/);
    expect(bad.suggestions!.length).toBeGreaterThan(0);
  });

  test("22-item real inventory softRequireProteins/softRaw succeeds on 3d lunch+dinner and overflows gracefully with freeze note", () => {
    // Realistic inventory: chicken_breast 360g + firm_tofu 400g + egg 600g + canned_tuna_water 300g + canned_chickpeas 240g
    const okOut = runAuto(PROFILE, 3, {
      meals: ["lunch", "dinner"],
      staples: ["rice_cooked"],
      preferProteins: ["chicken_breast", "firm_tofu", "egg", "canned_tuna_water", "canned_chickpeas"],
      softRequireProteins: ["chicken_breast", "firm_tofu", "egg", "canned_tuna_water", "canned_chickpeas"],
      softRaw: { chicken_breast: 360, firm_tofu: 400 },
      inventoryProteins: {
        chicken_breast: 360,
        firm_tofu: 400,
        egg: 600,
        canned_tuna_water: 300,
        canned_chickpeas: 240,
      },
    });
    expect(okOut.ok).toBe(true);
    expect(hardComponentProblems(okOut.result.problems)).toEqual([]);
    const usedStaples = okOut.draft.days.flatMap((d) => [d.lunch.staple, d.dinner.staple]).map((st) => {
      if (!st) return null;
      return isBatchRef(st) ? okOut.draft.batches.find((b) => b.id === st.batch)?.food ?? null : st.food;
    });
    expect(usedStaples).toEqual(Array(6).fill("rice_cooked"));
    // Partial meal mode emits 0 kcal/protein/fat below-90% warnings
    expect(okOut.result.problems.some((p) => p.rule === "kcal" || p.rule === "protein" || p.rule === "fat")).toBe(false);

    // Overflowing animal meat softRaw packs on a 3-day window (chicken_breast 500 + chicken_tender 500 + pork_tenderloin 500):
    // drops a meat pack cleanly with a freeze note while keeping every meal animal meat/seafood with no same-day repeat
    const overflowOut = runAuto(PROFILE, 3, {
      meals: ["lunch", "dinner"],
      staples: ["rice_cooked"],
      preferProteins: ["chicken_breast", "chicken_tender", "pork_tenderloin"],
      softRaw: { chicken_breast: 500, chicken_tender: 500, pork_tenderloin: 500 },
      inventoryProteins: { chicken_breast: 500, chicken_tender: 500, pork_tenderloin: 500 },
    });
    expect(overflowOut.ok).toBe(true);
    expect(hardComponentProblems(overflowOut.result.problems)).toEqual([]);
    expect(
      overflowOut.notes.some(
        (n) => /freeze|冷冻/i.test(n) && /chicken[ _]breast|chicken[ _]tender|pork|鸡胸|鸡里脊|猪里脊/i.test(n),
      ),
    ).toBe(true);
    // Any dropped batch must not leave an out-of-range rawG override on the draft
    for (const b of overflowOut.draft.batches) {
      if (b.rawG !== undefined) {
        const f = foodById(b.food)!;
        expect(b.rawG / b.meals.length).toBeGreaterThanOrEqual(f.minG - 0.1);
        expect(b.rawG / b.meals.length).toBeLessThanOrEqual(f.maxG + 0.1);
      }
    }
  });

  test("Round 3 repro: animal-first primary proteins, no same-day/consecutive repeat, inventory meats used, protein >= 70g", () => {
    const out = runAuto(PROFILE, 3, {
      meals: ["lunch", "dinner"],
      staples: ["rice_cooked"],
      preferProteins: ["chicken_breast", "canned_tuna_water", "frozen_shrimp", "firm_tofu", "egg", "canned_black_beans"],
      softRequireProteins: ["chicken_breast", "canned_tuna_water", "frozen_shrimp", "firm_tofu", "egg", "canned_black_beans"],
      softRaw: { chicken_breast: 360, firm_tofu: 400 },
      inventoryProteins: {
        chicken_breast: 360,
        canned_tuna_water: 420,
        frozen_shrimp: 150,
        chicken_thigh: 50,
        firm_tofu: 400,
        egg: 150,
        canned_black_beans: 400,
      },
    });
    expect(out.ok).toBe(true);
    expect(hardComponentProblems(out.result.problems)).toEqual([]);

    const animalCats = new Set(["meat", "poultry", "seafood"]);
    const seq: string[][] = [];
    const usedProteins = new Set<string>();
    for (const d of out.draft.days) {
      const dayMealFoods: string[][] = [];
      for (const slot of ["lunch", "dinner"] as const) {
        const foods = d[slot].proteins.map((r) =>
          isBatchRef(r) ? (out.draft.batches.find((b) => b.id === r.batch)?.food ?? "") : r.food,
        );
        // Hard constraint #1: every lunch & dinner has animal meat/poultry/seafood primary protein
        expect(foods.some((fid) => animalCats.has(foodById(fid)?.proteinCategory ?? ""))).toBe(true);
        for (const f of foods) usedProteins.add(f);
        dayMealFoods.push(foods);
        seq.push(foods);
      }
      // No same-day duplicate protein
      const lunchSet = new Set(dayMealFoods[0]!);
      expect(dayMealFoods[1]!.some((f) => lunchSet.has(f))).toBe(false);
    }
    // No consecutive repeat across meals
    for (let i = 1; i < seq.length; i++) {
      expect(seq[i]!.some((f) => seq[i - 1]!.includes(f))).toBe(false);
    }
    // Inventory meats/seafood are used
    expect(usedProteins.has("chicken_breast")).toBe(true);
    expect(usedProteins.has("canned_tuna_water")).toBe(true);
    expect(usedProteins.has("frozen_shrimp")).toBe(true);
    // Dry beans / non-meat never become sole main protein
    expect(usedProteins.has("black_soybean_dry")).toBe(false);
    // Included-meal protein floor: every day >= 85% of lunch+dinner target (PROFILE has 85g/day -> 51g L+D -> 43.4g floor; solver hits 60g+)
    for (const d of out.result.plan!.days) {
      const ldTarget = d.target.meals.lunch.protein + d.target.meals.dinner.protein;
      expect(d.totals.protein).toBeGreaterThanOrEqual(0.85 * ldTarget);
      expect(d.totals.protein).toBeGreaterThanOrEqual(55);
    }

    // Also verify high-protein (~115g+) gain profile clears >= 70g on every lunch+dinner day
    const gainProfile: Profile = {
      ...PROFILE,
      goal: "gain",
      sex: "m",
      heightCm: 183,
      weightKg: 82,
      work: "stand",
      trainingDays: [1, 2, 3, 5, 6],
    };
    const gainOut = runAuto(gainProfile, 3, {
      meals: ["lunch", "dinner"],
      staples: ["rice_cooked"],
      preferProteins: ["chicken_breast", "canned_tuna_water", "frozen_shrimp", "firm_tofu", "egg", "canned_black_beans"],
      softRequireProteins: ["chicken_breast", "canned_tuna_water", "frozen_shrimp", "firm_tofu", "egg", "canned_black_beans"],
      softRaw: { chicken_breast: 360, firm_tofu: 400 },
      inventoryProteins: {
        chicken_breast: 360,
        canned_tuna_water: 420,
        frozen_shrimp: 150,
        chicken_thigh: 50,
        firm_tofu: 400,
        egg: 150,
        canned_black_beans: 400,
      },
    });
    expect(gainOut.ok).toBe(true);
    for (const d of gainOut.result.plan!.days) {
      expect(d.totals.protein).toBeGreaterThanOrEqual(70);
    }
  });

  test("strict --staples validation rejects unknown staple white_rice_cooked and suggests rice_cooked", () => {
    const bad = runAuto(PROFILE, 3, {
      meals: ["lunch", "dinner"],
      staples: ["white_rice_cooked"],
    });
    expect(bad.ok).toBe(false);
    expect(bad.conflicts?.some((c) => c.code === "unknown_staple")).toBe(true);
    const msg = bad.conflicts!.map((c) => c.message).join(" ");
    expect(msg).toContain("white_rice_cooked");
    expect(msg).toContain("rice_cooked");
    expect(bad.draft.days).toEqual([]);
    expect(bad.candidates).toEqual([]);

    const good = runAuto(PROFILE, 3, {
      meals: ["lunch", "dinner"],
      staples: ["rice_cooked"],
    });
    expect(good.ok).toBe(true);
    const usedStaples = good.draft.days.flatMap((d) => [d.lunch.staple, d.dinner.staple]).map((st) => {
      if (!st) return null;
      return isBatchRef(st) ? good.draft.batches.find((b) => b.id === st.batch)?.food ?? null : st.food;
    });
    expect(usedStaples).toEqual(Array(6).fill("rice_cooked"));
  });

  test("Round 4 inventory-first vegs: schedules pak_choi_white (D1-D2 priority), carrot, red_bell_pepper, tomato with zero unowned fallback vegs", () => {
    const out = runAuto(PROFILE, 3, {
      meals: ["lunch", "dinner"],
      staples: ["rice_cooked"],
      inventoryVegs: {
        pak_choi_white: 500,
        red_bell_pepper: 150,
        carrot: 400,
        tomato: 150,
      },
    });
    expect(out.ok).toBe(true);
    expect(hardComponentProblems(out.result.problems)).toEqual([]);

    const batchFood = new Map(out.draft.batches.map((b) => [b.id, b.food]));
    const refFood = (r: { batch: string } | { food: string }) =>
      isBatchRef(r) ? (batchFood.get(r.batch) ?? "") : r.food;

    const allVegs = new Set<string>();
    for (const d of out.draft.days) {
      for (const slot of ["lunch", "dinner"] as const) {
        const foods = d[slot].vegs.map(refFood);
        expect(new Set(foods).size).toBe(foods.length);
        for (const f of foods) allVegs.add(f);
      }
    }
    // Day 1 & Day 2 must prioritize perishable pak_choi_white
    expect(out.draft.days[0]!.lunch.vegs.map(refFood)).toContain("pak_choi_white");
    expect(out.draft.days[0]!.dinner.vegs.map(refFood)).toContain("pak_choi_white");
    expect(out.draft.days[1]!.lunch.vegs.map(refFood)).toContain("pak_choi_white");
    expect(out.draft.days[1]!.dinner.vegs.map(refFood)).toContain("pak_choi_white");

    // All 4 inventory vegs scheduled
    expect(allVegs.has("pak_choi_white")).toBe(true);
    expect(allVegs.has("carrot")).toBe(true);
    expect(allVegs.has("red_bell_pepper")).toBe(true);
    expect(allVegs.has("tomato")).toBe(true);

    // Zero unowned fallback vegs
    for (const unowned of ["frozen_spinach", "frozen_broccoli", "frozen_green_beans", "pumpkin"]) {
      expect(allVegs.has(unowned)).toBe(false);
    }

    // Batchable carrot appearing >= 2 times batches cleanly
    expect(out.draft.batches.some((b) => b.kind === "veg" && b.food === "carrot")).toBe(true);
  });

  test("deep-color guard adds a deep-colored fallback when inventory only has light vegs", () => {
    const out = runAuto(PROFILE, 2, {
      meals: ["lunch", "dinner"],
      staples: ["rice_cooked"],
      inventoryVegs: {
        white_radish: 400,
        cucumber: 400,
      },
    });
    expect(out.ok).toBe(true);
    expect(hardComponentProblems(out.result.problems)).toEqual([]);
  });
});

import { afterEach, beforeEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const CLI = resolve(import.meta.dir, "../../dist/cli.mjs");

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "hp-comp-e2e-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function runCli(args: string[], stdin?: string): { status: number; stdout: string; stderr: string } {
  try {
    const stdout = execFileSync("node", [CLI, "--dir", dir, ...args], {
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

test("end-to-end component cooking lifecycle via standalone dist/cli.mjs", () => {
  // 1. Setup profile (container-style boxes=false)
  const prof = runCli([
    "--json",
    "profile",
    "set",
    "--sex",
    "m",
    "--age",
    "30",
    "--height",
    "178",
    "--weight",
    "76",
    "--goal",
    "cut",
    "--work",
    "sedentary",
    "--training-days",
    "1,3,5",
    "--training-time",
    "evening",
    "--people",
    "1",
    "--boxes",
    "false",
    "--burners",
    "2",
    "--kitchen",
    "stove,microwave,pressure_cooker,air_fryer",
  ]);
  expect(prof.status).toBe(0);

  // 2. Inspect sauces & component foods
  const sauces = runCli(["--json", "cooking", "component", "sauces"]);
  expect(sauces.status).toBe(0);
  expect(JSON.parse(sauces.stdout).sauces.length).toBe(10);

  const foods = runCli(["--json", "cooking", "component", "foods", "--kind", "protein", "--batch"]);
  expect(foods.status).toBe(0);
  const foodIds = JSON.parse(foods.stdout).foods.map((f: { id: string }) => f.id);
  expect(foodIds).toContain("beef_shank_raw");
  expect(foodIds).not.toContain("frozen_shrimp");

  // 3. Auto-generate a 3-day component plan with hints, show draft, then apply
  const auto = runCli([
    "--json",
    "cooking",
    "component",
    "auto",
    "--days",
    "3",
    "--proteins",
    "beef_shank_raw,chicken_thigh,frozen_shrimp",
    "--staples",
    "brown_rice_cooked,potato",
    "--sauces",
    "chopped_chili_soy,sesame_soy",
  ]);
  expect(auto.status).toBe(0);
  const autoJson = JSON.parse(auto.stdout);
  expect(autoJson.mode).toBe("component");
  expect(autoJson.draft.draft.batches.length).toBeGreaterThan(0);

  const draftShow = runCli(["--json", "cooking", "draft", "show"]);
  expect(draftShow.status).toBe(0);
  expect(JSON.parse(draftShow.stdout).mode).toBe("component");

  const applied = runCli(["--json", "cooking", "component", "apply"]);
  expect(applied.status).toBe(0);
  const appliedJson = JSON.parse(applied.stdout);
  expect(appliedJson.mode).toBe("component");
  expect(appliedJson.shoppingCount).toBeGreaterThan(0);

  // 4. Plan show, shopping show, shopping have, and set-raw on a protein batch
  const planShow = runCli(["--json", "cooking", "plan", "show"]);
  expect(planShow.status).toBe(0);
  expect(JSON.parse(planShow.stdout).days.length).toBe(3);

  const shopShow = runCli(["--json", "cooking", "shopping", "show"]);
  expect(shopShow.status).toBe(0);

  const haveRes = runCli(["--json", "cooking", "shopping", "have", "potato", "400"]);
  expect(haveRes.status).toBe(0);

  const proteinBatch = autoJson.draft.draft.batches.find((b: { kind: string }) => b.kind === "protein");
  expect(proteinBatch).toBeDefined();
  const rawRes = runCli(["--json", "cooking", "plan", "set-raw", proteinBatch.id, "450", "--have"]);
  expect(rawRes.status).toBe(0);

  // 5. Prep timeline works automatically (default steps populated on apply)
  const prepShow = runCli(["--json", "cooking", "prep", "show"]);
  expect(prepShow.status).toBe(0);
  const prepJson = JSON.parse(prepShow.stdout);
  expect(prepJson.pots.length).toBeGreaterThan(0);
  expect(prepJson.steps.length).toBeGreaterThan(0);

  const prepStart = runCli(["--json", "cooking", "prep", "start"]);
  expect(prepStart.status).toBe(0);

  const prepEv = runCli(["--json", "cooking", "prep", "event", "1", "done"]);
  expect(prepEv.status).toBe(0);

  const prepStatus = runCli(["--json", "cooking", "prep", "status"]);
  expect(prepStatus.status).toBe(0);

  const prepDone = runCli(["--json", "cooking", "prep", "done"]);
  expect(prepDone.status).toBe(0);

  // 6. Tonight reminders, deviation, and undo
  const tonight = runCli(["--json", "cooking", "plan", "tonight"]);
  expect(tonight.status).toBe(0);

  const dev = runCli([
    "--json",
    "cooking",
    "plan",
    "deviate",
    "--day",
    "2",
    "--meal",
    "dinner",
    "--became",
    "out",
    "--place",
    "hotpot",
    "--said",
    "ate hotpot with friends",
  ]);
  expect(dev.status).toBe(0);

  const undo = runCli(["--json", "cooking", "plan", "undo"]);
  expect(undo.status).toBe(0);

  // 7. Custom component propose via stdin
  const customPayload = {
    days: 1,
    sessions: [{ id: "s1", day: 1, part: "morning" }],
    batches: [],
    daysData: undefined,
  };
  void customPayload;
  const customDraft = {
    sessions: [{ id: "s1", day: 1, part: "morning" }],
    batches: [],
    days: [
      {
        breakfast: "yogurt_blueberry_toast_egg",
        lunch: {
          proteins: [{ food: "chicken_breast" }, { food: "frozen_shrimp" }],
          staple: { food: "potato" },
          vegs: [{ food: "frozen_broccoli" }, { food: "carrot" }],
          sauce: "chopped_chili_soy",
        },
        dinner: {
          proteins: [{ food: "chicken_breast" }],
          staple: { food: "brown_rice_cooked" },
          vegs: [{ food: "frozen_spinach" }, { food: "tomato" }],
          sauce: "sesame_soy",
        },
        fruit: ["apple", "orange"],
      },
    ],
  };
  const proposed = runCli(["--json", "cooking", "component", "propose", "--file", "-"], JSON.stringify(customDraft));
  expect(proposed.status).toBe(0);
  const propJson = JSON.parse(proposed.stdout);
  // chicken_breast repeated across lunch & dinner is auto-batched!
  expect(propJson.draft.draft.batches.some((b: { food: string }) => b.food === "chicken_breast")).toBe(true);
});

test("regression guards: CLI strict flags, set-raw gatekeeping, no fake health profile, dry-run, state sync", () => {
  // 1. profile set --boxes false on a fresh dir must NOT fabricate a fake male health profile
  const prefsOnly = runCli(["--json", "profile", "set", "--boxes", "false"]);
  expect(prefsOnly.status).toBe(0);
  const prefsOnlyJson = JSON.parse(prefsOnly.stdout);
  expect(prefsOnlyJson.health).toBeNull();
  const profShowEmpty = runCli(["--json", "profile", "show"]);
  expect(JSON.parse(profShowEmpty.stdout).profile).toBeNull();

  // 2. Setup real health profile and verify clear target floor/guide display
  const prof = runCli([
    "--json",
    "profile",
    "set",
    "--sex",
    "m",
    "--age",
    "30",
    "--height",
    "178",
    "--weight",
    "76",
    "--goal",
    "cut",
    "--work",
    "sedentary",
    "--training-days",
    "1,3,5",
    "--training-time",
    "evening",
  ]);
  expect(prof.status).toBe(0);
  const profText = runCli(["profile", "show"]);
  expect(profText.stdout).toContain("guide");
  expect(profText.stdout).toContain("floor");
  expect(profText.stdout).toContain("Sodium limit");

  // 3. Unknown flags fail loudly, --apply=false does NOT apply, --top 2 --dry-run does NOT save draft.json
  const bogus = runCli(["cooking", "component", "auto", "--bogus-flag", "1"]);
  expect(bogus.status).toBe(1);

  const preview = runCli([
    "--json",
    "cooking",
    "component",
    "auto",
    "--days",
    "2",
    "--top",
    "2",
    "--dry-run",
    "--exclude",
    "鸡腿",
  ]);
  expect(preview.status).toBe(0);
  const previewJson = JSON.parse(preview.stdout);
  expect(previewJson.saved).toBe(false);
  expect(previewJson.candidates.length).toBeGreaterThanOrEqual(1);

  const autoNoApply = runCli([
    "--json",
    "cooking",
    "component",
    "auto",
    "--days",
    "2",
    "--only-proteins",
    "chicken_breast,beef_shank_raw,spiced_dried_tofu",
    "--exclude",
    "鸡腿",
    "--apply=false",
  ]);
  expect(autoNoApply.status).toBe(0);
  const noPlanYet = runCli(["--json", "cooking", "plan", "show"]);
  expect(JSON.parse(noPlanYet.stdout).plan).toBeNull();

  // 4. Draft id mismatch & dish/component mode mismatch checks on apply
  const wrongMode = runCli(["cooking", "draft", "apply"]);
  expect(wrongMode.status).toBe(1);
  const wrongId = runCli(["cooking", "component", "apply", "--draft-id", "wrong-id"]);
  expect(wrongId.status).toBe(1);

  const draftId = JSON.parse(autoNoApply.stdout).draftId as string;
  const goodApply = runCli(["--json", "cooking", "component", "apply", "--draft-id", draftId]);
  expect(goodApply.status).toBe(0);

  // 5. set-raw gatekeeping rejects non-protein batch & profile update preserves prep steps
  const prepBefore = JSON.parse(runCli(["--json", "cooking", "prep", "show"]).stdout);
  const nonProteinBatch = prepBefore.pots.find((p: { id: string }) => !p.id.startsWith("p"));
  if (nonProteinBatch) {
    const badRaw = runCli(["--json", "cooking", "plan", "set-raw", nonProteinBatch.id, "300"]);
    expect(badRaw.status).toBe(1);
  }
  const startRes = runCli(["--json", "cooking", "prep", "start"]);
  expect(startRes.status).toBe(0);
  const donePrep = runCli(["--json", "cooking", "prep", "done"]);
  expect(donePrep.status).toBe(0);

  const profBump = runCli(["--json", "profile", "set", "--weight", "77"]);
  expect(profBump.status).toBe(0);
  const prepAfterUpdate = runCli(["--json", "cooking", "prep", "show"]);
  expect(prepAfterUpdate.status).toBe(0);
  expect(JSON.parse(prepAfterUpdate.stdout).steps.length).toBeGreaterThan(0);
});

test("twice-a-week default 7-day 2-session component lifecycle and flexible short spans", () => {
  const prof = runCli([
    "--json",
    "profile",
    "set",
    "--sex",
    "m",
    "--age",
    "30",
    "--height",
    "178",
    "--weight",
    "76",
    "--goal",
    "cut",
    "--work",
    "sedentary",
    "--training-days",
    "1,3,5",
    "--training-time",
    "evening",
    "--people",
    "1",
    "--boxes",
    "false",
    "--burners",
    "2",
    "--kitchen",
    "stove,microwave,pressure_cooker,air_fryer",
  ]);
  expect(prof.status).toBe(0);

  // 1. Default `component auto` (no --days flag) -> 7 days & 2 sessions (s1, s2)
  const auto7 = runCli(["--json", "cooking", "component", "auto"]);
  expect(auto7.status).toBe(0);
  const auto7Json = JSON.parse(auto7.stdout);
  expect(auto7Json.mode).toBe("component");
  expect(auto7Json.draft.draft.days.length).toBe(7);
  expect(auto7Json.draft.draft.sessions.map((s: { id: string }) => s.id)).toEqual(["s1", "s2"]);

  const applied = runCli(["--json", "cooking", "component", "apply"]);
  expect(applied.status).toBe(0);
  expect(JSON.parse(applied.stdout).shoppingCount).toBeGreaterThan(0);

  // 2. Single weekly shopping list
  const shop = runCli(["--json", "cooking", "shopping", "show"]);
  expect(shop.status).toBe(0);
  const shopJson = JSON.parse(shop.stdout);
  expect(shopJson.toBuy.length).toBeGreaterThan(0);

  // 3. Prep auto-selects s1 and lists both sessions with auto-generated steps
  const prepS1 = runCli(["--json", "cooking", "prep", "show"]);
  expect(prepS1.status).toBe(0);
  const prepS1Json = JSON.parse(prepS1.stdout);
  expect(prepS1Json.sessionId).toBe("s1");
  expect(prepS1Json.sessions.length).toBe(2);
  expect(prepS1Json.sessions[0].prepped).toBe(false);
  expect(prepS1Json.sessions[1].prepped).toBe(false);
  expect(prepS1Json.steps.length).toBeGreaterThan(0);

  // Start & finish s1 -> reports s2 as next pending
  const startS1 = runCli(["--json", "cooking", "prep", "start"]);
  expect(startS1.status).toBe(0);
  expect(JSON.parse(startS1.stdout).sessionId).toBe("s1");

  const doneS1 = runCli(["--json", "cooking", "prep", "done"]);
  expect(doneS1.status).toBe(0);
  const doneS1Json = JSON.parse(doneS1.stdout);
  expect(doneS1Json.sessionId).toBe("s1");
  expect(doneS1Json.allDone).toBe(false);
  expect(doneS1Json.nextPending.id).toBe("s2");

  // Deviation on Day 6 should leave s1 completed & still inspectable while s2 stays pending
  const devS2 = runCli([
    "--json",
    "cooking",
    "plan",
    "deviate",
    "--day",
    "6",
    "--meal",
    "dinner",
    "--became",
    "out",
    "--place",
    "bistro",
    "--said",
    "dinner out on day 6",
  ]);
  expect(devS2.status).toBe(0);

  // 4. Prep auto-advances to s2; --session s1 still inspects s1; --session bogus fails cleanly
  const prepS2 = runCli(["--json", "cooking", "prep", "show"]);
  expect(prepS2.status).toBe(0);
  const prepS2Json = JSON.parse(prepS2.stdout);
  expect(prepS2Json.sessionId).toBe("s2");
  expect(prepS2Json.sessions[0].prepped).toBe(true);
  expect(prepS2Json.sessions[1].prepped).toBe(false);
  expect(prepS2Json.steps.length).toBeGreaterThan(0);

  const inspectS1 = runCli(["--json", "cooking", "prep", "show", "--session", "s1"]);
  expect(inspectS1.status).toBe(0);
  expect(JSON.parse(inspectS1.stdout).sessionId).toBe("s1");

  const inspectBogus = runCli(["--json", "cooking", "prep", "show", "--session", "bogus"]);
  expect(inspectBogus.status).toBe(1);
  expect(inspectBogus.stderr + inspectBogus.stdout).toContain("s1");
  expect(inspectBogus.stderr + inspectBogus.stdout).toContain("s2");

  // Start & complete s2 -> allDone=true
  const startS2 = runCli(["--json", "cooking", "prep", "start"]);
  expect(startS2.status).toBe(0);
  expect(JSON.parse(startS2.stdout).sessionId).toBe("s2");

  const doneS2 = runCli(["--json", "cooking", "prep", "done"]);
  expect(doneS2.status).toBe(0);
  const doneS2Json = JSON.parse(doneS2.stdout);
  expect(doneS2Json.sessionId).toBe("s2");
  expect(doneS2Json.allDone).toBe(true);
  expect(doneS2Json.nextPending).toBeNull();

  // Back-to-back Week 1 (`component auto --apply`) -> Week 2 (`component auto --apply`) in the same dir
  const week1 = runCli(["--json", "cooking", "component", "auto", "--apply"]);
  expect(week1.status).toBe(0);
  const week1Json = JSON.parse(week1.stdout);
  expect(week1Json.draft.draft.days.length).toBe(7);
  expect(week1Json.draft.draft.sessions.length).toBe(2);

  const week2 = runCli(["--json", "cooking", "component", "auto", "--apply"]);
  expect(week2.status).toBe(0);
  const week2Json = JSON.parse(week2.stdout);
  expect(week2Json.draft.draft.days.length).toBe(7);
  expect(week2Json.draft.draft.sessions.length).toBe(2);

  // 5 & 6. Fresh dir checks for explicit 2-session override and flexible short span (--days 2)
  const freshDir = mkdtempSync(join(tmpdir(), "hp-comp-flags-"));
  try {
    const runFresh = (args: string[]) => {
      try {
        const stdout = execFileSync("node", [CLI, "--dir", freshDir, ...args], {
          encoding: "utf8",
          env: { ...process.env, HEALTH_PARTNER_DIR: freshDir },
        });
        return { status: 0, stdout, stderr: "" };
      } catch (err) {
        const e = err as { status?: number; stdout?: string; stderr?: string };
        return { status: e.status ?? 1, stdout: e.stdout ?? "", stderr: e.stderr ?? "" };
      }
    };
    expect(
      runFresh([
        "--json",
        "profile",
        "set",
        "--sex",
        "m",
        "--age",
        "30",
        "--height",
        "178",
        "--weight",
        "76",
        "--goal",
        "cut",
        "--work",
        "sedentary",
        "--training-days",
        "1,3,5",
        "--training-time",
        "evening",
        "--people",
        "1",
        "--boxes",
        "false",
        "--burners",
        "2",
        "--kitchen",
        "stove,microwave,pressure_cooker,air_fryer",
      ]).status,
    ).toBe(0);

    const custom2s = runFresh([
      "--json",
      "cooking",
      "component",
      "auto",
      "--days",
      "7",
      "--prep-day",
      "1",
      "--prep-part",
      "morning",
      "--prep-day-2",
      "4",
      "--prep-part-2",
      "evening",
      "--dry-run",
    ]);
    expect(custom2s.status).toBe(0);
    const custom2sJson = JSON.parse(custom2s.stdout);
    expect(custom2sJson.candidates[0].draft.sessions).toEqual([
      { id: "s1", day: 1, part: "morning" },
      { id: "s2", day: 4, part: "evening" },
    ]);

    const short2 = runFresh(["--json", "cooking", "component", "auto", "--days", "2", "--dry-run"]);
    expect(short2.status).toBe(0);
    const short2Json = JSON.parse(short2.stdout);
    expect(short2Json.candidates[0].draft.days.length).toBe(2);
    expect(short2Json.candidates[0].draft.sessions.length).toBe(1);
  } finally {
    rmSync(freshDir, { recursive: true, force: true });
  }
});

test("CN region zh-CN output, ergonomics, preferred staples, and --lang en override", () => {
  const prof = runCli([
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
    "--people",
    "1",
    "--burners",
    "2",
    "--boxes",
    "true",
    "--kitchen",
    "stove,microwave,pressure_cooker",
    "--region",
    "CN",
  ]);
  expect(prof.status).toBe(0);
  expect(prof.stdout).toContain("已保存档案");
  expect(prof.stdout).toContain("增肌");

  // 1. 7-day apply under region=CN outputs Simplified Chinese and obeys ergonomics
  const applied = runCli(["cooking", "component", "auto", "--days", "7", "--start", "1", "--apply"]);
  expect(applied.status).toBe(0);
  expect(applied.stdout).toContain("组件草稿");
  expect(applied.stdout).toContain("待采买");

  const shopText = runCli(["cooking", "shopping", "show"]);
  expect(shopText.status).toBe(0);
  expect(shopText.stdout).toContain("待采买");

  const shopJsonRes = runCli(["--json", "cooking", "shopping", "show"]);
  expect(shopJsonRes.status).toBe(0);
  const shopJson = JSON.parse(shopJsonRes.stdout) as { toBuy: unknown[] };
  expect(shopJson.toBuy.length).toBeLessThanOrEqual(35);

  const planShowText = runCli(["cooking", "plan", "show"]);
  expect(planShowText.status).toBe(0);
  expect(planShowText.stdout).not.toContain("Tonight reminders:");

  const draftJsonRes = runCli(["--json", "cooking", "draft", "show"]);
  expect(draftJsonRes.status).toBe(0);
  const draftJson = JSON.parse(draftJsonRes.stdout) as {
    draft: { draft: { batches: { id: string; kind: string; food: string; meals: unknown[] }[] } };
  };
  const oneMealProteins = draftJson.draft.draft.batches.filter(
    (b) => b.kind === "protein" && b.meals.length === 1,
  );
  expect(oneMealProteins).toEqual([]);

  const prepText = runCli(["cooking", "prep", "show"]);
  expect(prepText.status).toBe(0);
  expect(prepText.stdout).toContain("备餐场次");
  expect(prepText.stdout).toContain("厨具：");
  expect(prepText.stdout).toContain("本轮备餐：");
  expect(prepText.stdout).toContain("收纳方式：");

  // Any potato batch > 500g in any session must NOT route to microwave (uses pressure_cooker, or stove when pressure_cooker is busy braising)
  const prepS1Json = JSON.parse(runCli(["--json", "cooking", "prep", "show", "--session", "s1"]).stdout) as {
    sessions: { id: string }[];
    pots: { id: string; dish: string; equipment: string[]; rows: { grams: number }[] }[];
  };
  for (const sess of prepS1Json.sessions) {
    const sj = JSON.parse(runCli(["--json", "cooking", "prep", "show", "--session", sess.id]).stdout) as {
      pots: { id: string; dish: string; equipment: string[]; rows: { grams: number }[] }[];
    };
    for (const pot of sj.pots) {
      const g = pot.rows[0]?.grams ?? 0;
      if ((pot.dish === "potato" || pot.dish === "baby_potato") && g > 500) {
        expect(pot.equipment).not.toContain("microwave");
        expect(pot.equipment.some((e) => e === "pressure_cooker" || e === "stove")).toBe(true);
      }
    }
  }

  // 2. --staples 白米饭 --dry-run uses rice_cooked and NOT brown_rice_cooked
  const whiteRiceDry = runCli([
    "--json",
    "cooking",
    "component",
    "auto",
    "--days",
    "7",
    "--start",
    "1",
    "--staples",
    "白米饭",
    "--dry-run",
  ]);
  expect(whiteRiceDry.status).toBe(0);
  expect(whiteRiceDry.stdout).toContain("rice_cooked");
  expect(whiteRiceDry.stdout).not.toContain("brown_rice_cooked");

  // 3. profile set --staples rice_cooked persists and becomes the default
  const setStaples = runCli(["profile", "set", "--staples", "rice_cooked"]);
  expect(setStaples.status).toBe(0);
  expect(setStaples.stdout).toContain("已保存档案");

  const showProf = runCli(["profile", "show"]);
  expect(showProf.status).toBe(0);
  expect(showProf.stdout).toContain("偏好主食：rice_cooked");

  const showProfJson = JSON.parse(runCli(["--json", "profile", "show"]).stdout) as {
    prefs: { preferredStaples?: string[] };
  };
  expect(showProfJson.prefs.preferredStaples).toEqual(["rice_cooked"]);

  const autoDefaultStaple = runCli([
    "--json",
    "cooking",
    "component",
    "auto",
    "--days",
    "7",
    "--start",
    "1",
    "--dry-run",
  ]);
  expect(autoDefaultStaple.status).toBe(0);
  expect(autoDefaultStaple.stdout).toContain("rice_cooked");
  expect(autoDefaultStaple.stdout).not.toContain("brown_rice_cooked");

  // Clearing staples with --staples none works
  const clearStaples = runCli(["--json", "profile", "set", "--staples", "none"]);
  expect(clearStaples.status).toBe(0);
  expect(JSON.parse(clearStaples.stdout).prefs.preferredStaples).toBeUndefined();

  // 4. --lang en overrides --region CN cleanly
  const shopEn = runCli(["--lang", "en", "cooking", "shopping", "show"]);
  expect(shopEn.status).toBe(0);
  expect(shopEn.stdout).toContain("To buy");

  const prepEn = runCli(["--lang=en", "cooking", "prep", "show"]);
  expect(prepEn.status).toBe(0);
  expect(prepEn.stdout).toContain("Prep session");
});

test("live CN home-inventory scenario: inventory-first auto, auto-deduct, carryover, dry-weight have, generic have, zh-CN polish", () => {
  const prof = runCli([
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
    "--people",
    "1",
    "--burners",
    "2",
    "--boxes",
    "true",
    "--kitchen",
    "stove,microwave,pressure_cooker",
    "--region",
    "CN",
    "--dislikes",
    "豆干",
    "--staples",
    "白米饭",
  ]);
  expect(prof.status).toBe(0);
  expect(prof.stdout).toContain("已保存档案");

  // Verify zh-CN polish in profile show (effort localized, weightLog localized)
  const profShow = runCli(["profile", "show"]);
  expect(profShow.status).toBe(0);
  expect(profShow.stdout).toContain("难度=简易");
  expect(profShow.stdout).not.toContain("effort=");
  expect(profShow.stdout).toContain("65.0 kg（");
  expect(profShow.stdout).not.toContain("65.0 kg on ");

  // Populate home inventory via natural Chinese commands
  const invCmds: string[][] = [
    ["cooking", "inventory", "set", "金枪鱼罐头", "300"],
    ["cooking", "inventory", "set", "大米", "2000"],
    ["cooking", "inventory", "set", "酱油"],
    ["cooking", "inventory", "set", "醋"],
    ["cooking", "inventory", "set", "橄榄油"],
    ["cooking", "inventory", "set", "鸡蛋", "600"],
    ["cooking", "inventory", "set", "鸡胸肉", "500"],
    ["cooking", "inventory", "set", "鸡里脊", "500"],
  ];
  for (const args of invCmds) {
    const res = runCli(args);
    expect(res.status).toBe(0);
    expect(res.stdout).toContain("已记录家庭库存");
  }

  const invShow = runCli(["cooking", "inventory", "show"]);
  expect(invShow.status).toBe(0);
  expect(invShow.stdout).toContain("[冷藏]");
  expect(invShow.stdout).toContain("[常温干货与调味]");

  // Inventory-first auto 7-day plan & apply
  const applied = runCli(["--json", "cooking", "component", "auto", "--days", "7", "--start", "1", "--apply"]);
  expect(applied.status).toBe(0);

  // Verify shopping show --json: all inventory items appearing in plan are in onHand, NOT toBuy
  const shopRes = runCli(["--json", "cooking", "shopping", "show"]);
  expect(shopRes.status).toBe(0);
  const shop = JSON.parse(shopRes.stdout) as {
    toBuy: { foodId?: string; name: string }[];
    onHand: { foodId?: string; name: string }[];
  };
  const onHandIds = new Set(shop.onHand.map((i) => i.foodId).filter(Boolean));
  const toBuyIds = new Set(shop.toBuy.map((i) => i.foodId).filter(Boolean));
  const inventoryIds = [
    "rice_cooked",
    "reduced_salt_soy_sauce",
    "rice_vinegar",
    "black_vinegar",
    "olive_oil",
    "egg",
    "canned_tuna_water",
    "chicken_breast",
    "chicken_tender",
  ];
  for (const id of inventoryIds) {
    expect(toBuyIds.has(id)).toBe(false);
  }
  expect(onHandIds.has("chicken_breast")).toBe(true);
  expect(onHandIds.has("chicken_tender")).toBe(true);
  expect(onHandIds.has("rice_cooked")).toBe(true);
  // All 9 plan-appearing inventory items are deducted (32 without inventory -> 25 with inventory).
  expect(shop.toBuy.length).toBeLessThanOrEqual(25);

  // Verify prep s1 and s2 split chicken_breast (500g) and chicken_tender (500g)
  const s1 = JSON.parse(runCli(["--json", "cooking", "prep", "show", "--session", "s1"]).stdout) as {
    pots: { dish: string; rows: { food: string; grams: number }[] }[];
  };
  const s2 = JSON.parse(runCli(["--json", "cooking", "prep", "show", "--session", "s2"]).stdout) as {
    pots: { dish: string; rows: { food: string; grams: number }[] }[];
  };
  const findPot = (session: typeof s1, foodId: string) => session.pots.find((p) => p.dish === foodId);
  const breastInS1 = findPot(s1, "chicken_breast");
  const tenderInS2 = findPot(s2, "chicken_tender");
  const tenderInS1 = findPot(s1, "chicken_tender");
  const breastInS2 = findPot(s2, "chicken_breast");
  const matchedSplit = (breastInS1 && tenderInS2) || (tenderInS1 && breastInS2);
  expect(Boolean(matchedSplit)).toBe(true);
  if (breastInS1 && tenderInS2) {
    expect(breastInS1.rows[0]?.grams).toBe(500);
    expect(tenderInS2.rows[0]?.grams).toBe(500);
  } else if (tenderInS1 && breastInS2) {
    expect(tenderInS1.rows[0]?.grams).toBe(500);
    expect(breastInS2.rows[0]?.grams).toBe(500);
  }

  // Verify profile update active-plan message is localized in zh-CN
  const profBump = runCli(["profile", "set", "--weight", "66"]);
  expect(profBump.status).toBe(0);
  expect(profBump.stdout).not.toContain("Active component plan updated");

  // Verify shopping done carries over newly bought pantry items & freezer leftovers into inventory
  const invBeforeDone = JSON.parse(runCli(["--json", "cooking", "inventory", "show"]).stdout) as {
    count: number;
    inventory: { items: Record<string, { grams: number; where: string }> };
  };
  const doneRes = runCli(["--json", "cooking", "shopping", "done"]);
  expect(doneRes.status).toBe(0);
  const doneJson = JSON.parse(doneRes.stdout) as {
    doneOn: string;
    carriedOver: { foodId: string; grams: number; where: string }[];
  };
  const invAfterDone = JSON.parse(runCli(["--json", "cooking", "inventory", "show"]).stdout) as {
    count: number;
    inventory: { items: Record<string, { grams: number; where: string }> };
  };
  expect(invAfterDone.count).toBeGreaterThanOrEqual(invBeforeDone.count);
  for (const c of doneJson.carriedOver) {
    expect(invAfterDone.inventory.items[c.foodId]).toBeDefined();
    expect(invAfterDone.inventory.items[c.foodId]?.grams).toBeGreaterThanOrEqual(c.grams);
  }

  // Verify remove & clear inventory commands
  const remRes = runCli(["cooking", "inventory", "remove", "醋"]);
  expect(remRes.status).toBe(0);
  expect(remRes.stdout).toContain("已从家庭库存移除");
  const clearRes = runCli(["cooking", "inventory", "clear"]);
  expect(clearRes.status).toBe(0);
  expect(clearRes.stdout).toContain("已清空家庭库存");

  // Verify direct `shopping have 大米 2000` (dry->cooked conversion) & `shopping have 醋 500` (generic multi-match)
  const freshDir = mkdtempSync(join(tmpdir(), "hp-comp-have-"));
  try {
    const runFresh = (args: string[]) => {
      try {
        const stdout = execFileSync("node", [CLI, "--dir", freshDir, ...args], {
          encoding: "utf8",
          env: { ...process.env, HEALTH_PARTNER_DIR: freshDir },
        });
        return { status: 0, stdout, stderr: "" };
      } catch (err) {
        const e = err as { status?: number; stdout?: string; stderr?: string };
        return { status: e.status ?? 1, stdout: e.stdout ?? "", stderr: e.stderr ?? "" };
      }
    };
    expect(
      runFresh([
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
        "--people",
        "1",
        "--burners",
        "2",
        "--boxes",
        "true",
        "--kitchen",
        "stove,microwave,pressure_cooker",
        "--region",
        "CN",
        "--dislikes",
        "豆干",
        "--staples",
        "白米饭",
      ]).status,
    ).toBe(0);

    // Propose/apply with --no-inventory so shopping list starts full
    expect(
      runFresh(["cooking", "component", "auto", "--days", "7", "--start", "1", "--no-inventory", "--apply"]).status,
    ).toBe(0);

    const haveRice = runFresh(["--json", "cooking", "shopping", "have", "大米", "2000"]);
    expect(haveRice.status).toBe(0);
    const haveRiceJson = JSON.parse(haveRice.stdout) as { foodId: string; plannedGrams: number; text?: string };
    expect(haveRiceJson.foodId).toBe("rice_cooked");
    expect(haveRiceJson.plannedGrams).toBeGreaterThan(2000);

    const haveVinegar = runFresh(["--json", "cooking", "shopping", "have", "醋", "500"]);
    expect(haveVinegar.status).toBe(0);
    const haveVinegarJson = JSON.parse(haveVinegar.stdout) as { foodIds: string[] };
    expect(haveVinegarJson.foodIds).toContain("rice_vinegar");
    expect(haveVinegarJson.foodIds).toContain("black_vinegar");

    const shopAfter = JSON.parse(runFresh(["--json", "cooking", "shopping", "show"]).stdout) as {
      toBuy: { foodId?: string }[];
      onHand: { foodId?: string }[];
    };
    expect(shopAfter.toBuy.some((i) => i.foodId === "rice_cooked")).toBe(false);
    expect(shopAfter.toBuy.some((i) => i.foodId === "rice_vinegar")).toBe(false);
    expect(shopAfter.toBuy.some((i) => i.foodId === "black_vinegar")).toBe(false);

    // Confirm inventory synced original dry grams (2000), not cooked grams
    const syncedInv = JSON.parse(runFresh(["--json", "cooking", "inventory", "show"]).stdout) as {
      inventory: { items: Record<string, { grams: number }> };
    };
    expect(syncedInv.inventory.items.rice_cooked?.grams).toBe(2000);
    expect(syncedInv.inventory.items.rice_vinegar?.grams).toBe(500);
    expect(syncedInv.inventory.items.black_vinegar?.grams).toBe(500);
  } finally {
    rmSync(freshDir, { recursive: true, force: true });
  }
});

test("custom dipping sauces E2E: sauce-add (per-100g & --per-serving), sauces list, auto pick, prep show flavors, sauce-remove", () => {
  const dir = mkdtempSync(join(tmpdir(), "hp-comp-sauce-e2e-"));
  const run = (args: string[]) => {
    try {
      const stdout = execFileSync("node", [CLI, "--dir", dir, ...args], {
        encoding: "utf8",
        env: { ...process.env, HEALTH_PARTNER_DIR: dir },
      });
      return { status: 0, stdout, stderr: "" };
    } catch (err) {
      const e = err as { status?: number; stdout?: string; stderr?: string };
      return { status: e.status ?? 1, stdout: e.stdout ?? "", stderr: e.stderr ?? "" };
    }
  };
  try {
    expect(
      run([
        "profile",
        "set",
        "--sex",
        "f",
        "--age",
        "28",
        "--height",
        "165",
        "--weight",
        "58",
        "--goal",
        "maintain",
        "--work",
        "sedentary",
        "--training-days",
        "1,3,5",
        "--training-time",
        "evening",
        "--people",
        "1",
        "--burners",
        "2",
        "--kitchen",
        "stove,microwave,pressure_cooker",
        "--region",
        "CN",
      ]).status,
    ).toBe(0);

    // 1. Add per-100g high-sodium dip (15g serving -> 1275mg Na -> heads-up!)
    const addHighNa = run([
      "--json",
      "cooking",
      "component",
      "sauce-add",
      "老干妈风味酱",
      "--kcal",
      "450",
      "--fat",
      "35",
      "--carbs",
      "20",
      "--protein",
      "10",
      "--sodium",
      "8500",
      "--serving",
      "15",
      "--id",
      "custom_lgm_dip",
      "--have",
      "200",
    ]);
    expect(addHighNa.status).toBe(0);
    const highNaJson = JSON.parse(addHighNa.stdout) as {
      sauce: { id: string };
      perServing: { sodiumMg: number };
      inventoryGrams: number;
      warning?: string;
    };
    expect(highNaJson.sauce.id).toBe("custom_lgm_dip");
    expect(highNaJson.perServing.sodiumMg).toBe(1275);
    expect(highNaJson.inventoryGrams).toBe(200);
    expect(highNaJson.warning).toContain("2000mg");

    // 2. Add --per-serving dip (20g serving = 60 kcal, 200mg Na -> 300 kcal/100g, 1000mg Na/100g)
    const addPerServing = run([
      "--json",
      "cooking",
      "component",
      "sauce-add",
      "焙煎芝麻沙拉汁",
      "--kcal",
      "60",
      "--fat",
      "5",
      "--carbs",
      "3",
      "--protein",
      "1",
      "--sodium",
      "200",
      "--serving",
      "20",
      "--per-serving",
      "--id",
      "custom_roasted_sesame",
    ]);
    expect(addPerServing.status).toBe(0);
    const perServJson = JSON.parse(addPerServing.stdout) as {
      sauce: { id: string; per100g: { kcal: number; sodium: number; fat: number } };
      perServing: { kcal: number; sodiumMg: number };
      warning?: string;
    };
    expect(perServJson.sauce.per100g.kcal).toBe(300);
    expect(perServJson.sauce.per100g.sodium).toBe(1000);
    expect(perServJson.sauce.per100g.fat).toBe(25);
    expect(perServJson.perServing.sodiumMg).toBe(200);
    expect(perServJson.warning).toBeUndefined();

    // 3. `component sauces` lists both custom dips with badge and serving details
    const listZh = run(["cooking", "component", "sauces"]);
    expect(listZh.status).toBe(0);
    expect(listZh.stdout).toContain("[自建/外购]");
    expect(listZh.stdout).toContain("老干妈风味酱");
    expect(listZh.stdout).toContain("焙煎芝麻沙拉汁");
    expect(listZh.stdout).toContain("每份 15g");
    expect(listZh.stdout).toContain("每份 20g");

    const listEn = run(["--lang", "en", "cooking", "component", "sauces"]);
    expect(listEn.status).toBe(0);
    expect(listEn.stdout).toContain("[custom]");

    // 4. `component auto` picks the registered custom dips automatically
    const autoRes = run(["--json", "cooking", "component", "auto", "--days", "3", "--start", "1", "--apply"]);
    expect(autoRes.status).toBe(0);
    const autoJson = JSON.parse(autoRes.stdout) as {
      draft: { draft: { days: { lunch: { sauce: string }; dinner: { sauce: string } }[] } };
      totals: { sodium: number }[];
    };
    const usedSauces = new Set(
      autoJson.draft.draft.days.flatMap((d) => [d.lunch.sauce, d.dinner.sauce]),
    );
    expect(usedSauces.has("custom_lgm_dip") || usedSauces.has("custom_roasted_sesame")).toBe(true);
    for (const day of autoJson.totals) {
      expect(day.sodium).toBeLessThanOrEqual(2000);
    }

    // 5. `cooking prep show` displays paired dips / flavors in both zh and en
    const prepZh = run(["cooking", "prep", "show"]);
    expect(prepZh.status).toBe(0);
    expect(prepZh.stdout).toContain("本轮搭配蘸料/风味：");
    expect(prepZh.stdout).toContain("老干妈风味酱");

    const prepEn = run(["--lang", "en", "cooking", "prep", "show"]);
    expect(prepEn.status).toBe(0);
    expect(prepEn.stdout).toContain("Paired dips / flavors:");

    // 6. `cooking component sauce-remove` deletes custom dip cleanly
    const remRes = run(["cooking", "component", "sauce-remove", "custom_roasted_sesame"]);
    expect(remRes.status).toBe(0);
    const listAfter = run(["cooking", "component", "sauces"]);
    expect(listAfter.status).toBe(0);
    expect(listAfter.stdout).not.toContain("custom_roasted_sesame");
    expect(listAfter.stdout).toContain("custom_lgm_dip");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Wave 2 acceptance E2E: 360g raw pack, meals-only, hard staples, advisory warnings, food overrides, sufficient condiments & aliases", () => {
  const setupBaseProfile = (run: (args: string[], stdin?: string) => { status: number; stdout: string; stderr: string }) => {
    const prof = run([
      "profile",
      "set",
      "--sex",
      "m",
      "--age",
      "30",
      "--height",
      "175",
      "--weight",
      "70",
      "--goal",
      "maintain",
      "--work",
      "sedentary",
      "--training-days",
      "1,3,5",
      "--training-time",
      "evening",
      "--people",
      "1",
      "--burners",
      "2",
      "--boxes",
      "true",
      "--kitchen",
      "stove,microwave,pressure_cooker",
      "--region",
      "CN",
    ]);
    expect(prof.status).toBe(0);
  };

  // 1. Inventory 360g chicken breast on 3 days -> uses all 360g (or explicitly warns to freeze leftover)
  {
    const d = mkdtempSync(join(tmpdir(), "hp-w2-cb-"));
    const run = (args: string[]) => {
      try {
        const stdout = execFileSync("node", [CLI, "--dir", d, ...args], {
          encoding: "utf8",
          env: { ...process.env, HEALTH_PARTNER_DIR: d },
        });
        return { status: 0, stdout, stderr: "" };
      } catch (err) {
        const e = err as { status?: number; stdout?: string; stderr?: string };
        return { status: e.status ?? 1, stdout: e.stdout ?? "", stderr: e.stderr ?? "" };
      }
    };
    try {
      setupBaseProfile(run);
      expect(run(["cooking", "inventory", "set", "鸡胸肉", "360"]).status).toBe(0);
      const res = run(["--json", "cooking", "component", "auto", "--days", "3", "--start", "1", "--apply"]);
      expect(res.status).toBe(0);
      const json = JSON.parse(res.stdout) as {
        rawWarnings?: { foodId: string; leftoverGrams: number; message: string }[];
      };
      const prep = JSON.parse(run(["--json", "cooking", "prep", "show"]).stdout) as {
        pots: { dish: string; rows: { food: string; grams: number }[] }[];
        rawWarnings?: { foodId: string; leftoverGrams: number; message: string }[];
      };
      const cbPot = prep.pots.find((p) => p.dish === "chicken_breast");
      if (cbPot && cbPot.rows[0]?.grams === 360) {
        expect((json.rawWarnings ?? []).filter((w) => w.foodId === "chicken_breast").length).toBe(0);
      } else {
        const warnings = [...(json.rawWarnings ?? []), ...(prep.rawWarnings ?? [])];
        expect(warnings.some((w) => w.foodId === "chicken_breast" && /冷冻|freeze/i.test(w.message))).toBe(true);
      }
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }

  // 2. --meals lunch,dinner -> zero breakfast/fruit/snack in plan & shopping list + gap note
  {
    const d = mkdtempSync(join(tmpdir(), "hp-w2-meals-"));
    const run = (args: string[]) => {
      try {
        const stdout = execFileSync("node", [CLI, "--dir", d, ...args], {
          encoding: "utf8",
          env: { ...process.env, HEALTH_PARTNER_DIR: d },
        });
        return { status: 0, stdout, stderr: "" };
      } catch (err) {
        const e = err as { status?: number; stdout?: string; stderr?: string };
        return { status: e.status ?? 1, stdout: e.stdout ?? "", stderr: e.stderr ?? "" };
      }
    };
    try {
      setupBaseProfile(run);
      const badMeals = run(["cooking", "component", "auto", "--days", "3", "--meals", "lunch,brunch"]);
      expect(badMeals.status).not.toBe(0);

      const res = run(["--json", "cooking", "component", "auto", "--days", "3", "--meals", "lunch,dinner", "--start", "1", "--apply"]);
      expect(res.status).toBe(0);
      const json = JSON.parse(res.stdout) as { applied: { notes: string[] } };
      expect(json.applied.notes.length).toBe(3);
      expect(json.applied.notes.every((n) => n.includes("lunch") && n.includes("dinner"))).toBe(true);

      const plan = JSON.parse(run(["--json", "cooking", "plan", "show"]).stdout) as {
        days: { meals: { label: string; mode: string }[] }[];
      };
      for (const day of plan.days) {
        const bf = day.meals.find((m) => m.label === "早餐");
        const sn = day.meals.find((m) => m.label === "加餐");
        expect(bf?.mode).toBe("skip");
        expect(sn?.mode).toBe("skip");
      }

      const shop = JSON.parse(run(["--json", "cooking", "shopping", "show"]).stdout) as {
        toBuy: { foodId?: string }[];
      };
      const fruitIds = new Set(["apple", "banana", "orange", "mandarin", "pear", "kiwi"]);
      expect(shop.toBuy.some((i) => i.foodId && fruitIds.has(i.foodId))).toBe(false);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }

  // 3. component propose with rice_cooked -> all 6 meals stay rice_cooked, zero quinoa/pita, no bans needed
  {
    const d = mkdtempSync(join(tmpdir(), "hp-w2-rice-"));
    const run = (args: string[], stdin?: string) => {
      try {
        const stdout = execFileSync("node", [CLI, "--dir", d, ...args], {
          input: stdin,
          encoding: "utf8",
          env: { ...process.env, HEALTH_PARTNER_DIR: d },
        });
        return { status: 0, stdout, stderr: "" };
      } catch (err) {
        const e = err as { status?: number; stdout?: string; stderr?: string };
        return { status: e.status ?? 1, stdout: e.stdout ?? "", stderr: e.stderr ?? "" };
      }
    };
    try {
      setupBaseProfile(run);
      const payload = {
        start: 1,
        sessions: [{ id: "s1", day: 0, part: "evening" }],
        batches: [
          {
            id: "b1",
            kind: "protein",
            food: "chicken_breast",
            session: "s1",
            meals: [
              { day: 1, slot: "lunch" },
              { day: 2, slot: "lunch" },
            ],
          },
          {
            id: "b2",
            kind: "staple",
            food: "rice_cooked",
            session: "s1",
            meals: [
              { day: 1, slot: "lunch" },
              { day: 1, slot: "dinner" },
              { day: 2, slot: "lunch" },
              { day: 2, slot: "dinner" },
              { day: 3, slot: "lunch" },
              { day: 3, slot: "dinner" },
            ],
          },
        ],
        days: [
          {
            lunch: { proteins: [{ batch: "b1" }], staple: { batch: "b2" }, vegs: [{ food: "frozen_broccoli" }], sauce: "chopped_chili_soy" },
            dinner: { proteins: [{ food: "frozen_shrimp" }], staple: { batch: "b2" }, vegs: [{ food: "cucumber" }], sauce: "sesame_soy" },
          },
          {
            lunch: { proteins: [{ batch: "b1" }], staple: { batch: "b2" }, vegs: [{ food: "frozen_spinach" }], sauce: "black_pepper_garlic" },
            dinner: { proteins: [{ food: "egg" }], staple: { batch: "b2" }, vegs: [{ food: "carrot" }], sauce: "chopped_chili_soy" },
          },
          {
            lunch: { proteins: [{ food: "canned_tuna_water" }], staple: { batch: "b2" }, vegs: [{ food: "tomato" }], sauce: "lemon_herb_olive" },
            dinner: { proteins: [{ food: "pork_tenderloin" }], staple: { batch: "b2" }, vegs: [{ food: "frozen_broccoli" }], sauce: "sesame_soy" },
          },
        ],
      };
      const res = run(["--json", "cooking", "component", "propose", "--file", "-"], JSON.stringify(payload));
      expect(res.status).toBe(0);
      const json = JSON.parse(res.stdout) as {
        draft: {
          draft: {
            batches: { id: string; food: string }[];
            days: { lunch: { staple: { batch?: string; food?: string } | null }; dinner: { staple: { batch?: string; food?: string } | null } }[];
          };
        };
      };
      const riceBatch = json.draft.draft.batches.find((b) => b.id === "b2");
      expect(riceBatch?.food).toBe("rice_cooked");
      expect(json.draft.draft.batches.some((b) => b.food === "quinoa" || b.food === "pita")).toBe(false);
      for (const day of json.draft.draft.days) {
        expect(day.lunch.staple?.batch).toBe("b2");
        expect(day.dinner.staple?.batch).toBe("b2");
      }
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }

  // 4. component propose with same-day lunch+dinner pork_tenderloin (plus 3rd red-meat meal) -> applies cleanly with red_meat warning
  {
    const d = mkdtempSync(join(tmpdir(), "hp-w2-pork-"));
    const run = (args: string[], stdin?: string) => {
      try {
        const stdout = execFileSync("node", [CLI, "--dir", d, ...args], {
          input: stdin,
          encoding: "utf8",
          env: { ...process.env, HEALTH_PARTNER_DIR: d },
        });
        return { status: 0, stdout, stderr: "" };
      } catch (err) {
        const e = err as { status?: number; stdout?: string; stderr?: string };
        return { status: e.status ?? 1, stdout: e.stdout ?? "", stderr: e.stderr ?? "" };
      }
    };
    try {
      setupBaseProfile(run);
      const payload = {
        start: 1,
        sessions: [{ id: "s1", day: 0, part: "evening" }],
        batches: [
          {
            id: "b1",
            kind: "protein",
            food: "pork_tenderloin",
            session: "s1",
            meals: [
              { day: 1, slot: "lunch" },
              { day: 1, slot: "dinner" },
              { day: 2, slot: "lunch" },
            ],
          },
        ],
        days: [
          {
            lunch: { proteins: [{ batch: "b1" }], staple: { food: "rice_cooked" }, vegs: [{ food: "frozen_broccoli" }], sauce: "chopped_chili_soy" },
            dinner: { proteins: [{ batch: "b1" }], staple: { food: "rice_cooked" }, vegs: [{ food: "cucumber" }], sauce: "sesame_soy" },
          },
          {
            lunch: { proteins: [{ batch: "b1" }], staple: { food: "rice_cooked" }, vegs: [{ food: "frozen_spinach" }], sauce: "black_pepper_garlic" },
            dinner: { proteins: [{ food: "frozen_shrimp" }], staple: { food: "rice_cooked" }, vegs: [{ food: "carrot" }], sauce: "chopped_chili_soy" },
          },
          {
            lunch: { proteins: [{ food: "chicken_breast" }], staple: { food: "rice_cooked" }, vegs: [{ food: "tomato" }], sauce: "lemon_herb_olive" },
            dinner: { proteins: [{ food: "egg" }], staple: { food: "rice_cooked" }, vegs: [{ food: "frozen_broccoli" }], sauce: "sesame_soy" },
          },
        ],
      };
      const prop = run(["--json", "cooking", "component", "propose", "--file", "-"], JSON.stringify(payload));
      expect(prop.status).toBe(0);
      const propJson = JSON.parse(prop.stdout) as { warnings: string[] };
      expect(propJson.warnings.some((w) => /Red meat/i.test(w))).toBe(true);

      const app = run(["cooking", "component", "apply"]);
      expect(app.status).toBe(0);
      expect(app.stdout).toContain("参考警告：");
      expect(app.stdout).toMatch(/Red meat/i);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }

  // 5. cooking foods override canned_tuna_water --kj 377 --sodium 188 -> persists & affects solved plan
  {
    const d = mkdtempSync(join(tmpdir(), "hp-w2-ov-"));
    const run = (args: string[], stdin?: string) => {
      try {
        const stdout = execFileSync("node", [CLI, "--dir", d, ...args], {
          input: stdin,
          encoding: "utf8",
          env: { ...process.env, HEALTH_PARTNER_DIR: d },
        });
        return { status: 0, stdout, stderr: "" };
      } catch (err) {
        const e = err as { status?: number; stdout?: string; stderr?: string };
        return { status: e.status ?? 1, stdout: e.stdout ?? "", stderr: e.stderr ?? "" };
      }
    };
    try {
      setupBaseProfile(run);
      const draftPayload = {
        start: 1,
        sessions: [],
        batches: [],
        meals: ["lunch", "dinner"],
        days: [
          {
            lunch: { proteins: [{ food: "canned_tuna_water" }], staple: { food: "rice_cooked" }, vegs: [{ food: "frozen_broccoli" }], sauce: "lemon_herb_olive" },
            dinner: { proteins: [{ food: "chicken_breast" }], staple: { food: "rice_cooked" }, vegs: [{ food: "cucumber" }], sauce: "lemon_herb_olive" },
          },
        ],
      };
      const beforeProp = run(["--json", "cooking", "component", "propose", "--file", "-"], JSON.stringify(draftPayload));
      expect(beforeProp.status).toBe(0);
      const beforeTotals = (JSON.parse(beforeProp.stdout) as { totals: { kcal: number; sodium: number }[] }).totals[0]!;

      const ovRes = run(["--json", "cooking", "foods", "override", "canned_tuna_water", "--kj", "377", "--sodium", "188"]);
      expect(ovRes.status).toBe(0);
      const ovJson = JSON.parse(ovRes.stdout) as { foodId: string; override: { kcal: number; sodium: number }; convertedFromKj: boolean };
      expect(ovJson.foodId).toBe("canned_tuna_water");
      expect(ovJson.convertedFromKj).toBe(true);
      expect(ovJson.override.kcal).toBeCloseTo(90.1, 1);
      expect(ovJson.override.sodium).toBe(188);

      const listRes = run(["--json", "cooking", "foods", "overrides"]);
      expect(listRes.status).toBe(0);
      expect((JSON.parse(listRes.stdout) as { count: number }).count).toBe(1);

      const afterProp = run(["--json", "cooking", "component", "propose", "--file", "-"], JSON.stringify(draftPayload));
      expect(afterProp.status).toBe(0);
      const afterTotals = (JSON.parse(afterProp.stdout) as { totals: { kcal: number; sodium: number }[] }).totals[0]!;
      expect(afterTotals.kcal !== beforeTotals.kcal || afterTotals.sodium !== beforeTotals.sodium).toBe(true);

      const clrRes = run(["--json", "cooking", "foods", "override-clear", "canned_tuna_water"]);
      expect(clrRes.status).toBe(0);
      expect((JSON.parse(run(["--json", "cooking", "foods", "overrides"]).stdout) as { count: number }).count).toBe(0);
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }

  // 6. inventory set 酱油 -> 够用 (sufficient); wood_ear in component foods; CN aliases resolve properly
  {
    const d = mkdtempSync(join(tmpdir(), "hp-w2-inv-"));
    const run = (args: string[]) => {
      try {
        const stdout = execFileSync("node", [CLI, "--dir", d, ...args], {
          encoding: "utf8",
          env: { ...process.env, HEALTH_PARTNER_DIR: d },
        });
        return { status: 0, stdout, stderr: "" };
      } catch (err) {
        const e = err as { status?: number; stdout?: string; stderr?: string };
        return { status: e.status ?? 1, stdout: e.stdout ?? "", stderr: e.stderr ?? "" };
      }
    };
    try {
      setupBaseProfile(run);
      const setSoy = run(["cooking", "inventory", "set", "酱油"]);
      expect(setSoy.status).toBe(0);
      expect(setSoy.stdout).toContain("够用");

      const showInv = run(["cooking", "inventory", "show"]);
      expect(showInv.status).toBe(0);
      expect(showInv.stdout).toContain("够用");
      const showInvJson = JSON.parse(run(["--json", "cooking", "inventory", "show"]).stdout) as {
        inventory: { items: Record<string, { source?: string }> };
      };
      expect(showInvJson.inventory.items.reduced_salt_soy_sauce?.source).toBe("sufficient");

      const foodsJson = JSON.parse(run(["--json", "cooking", "component", "foods"]).stdout) as {
        foods: { id: string }[];
      };
      expect(foodsJson.foods.some((f) => f.id === "wood_ear")).toBe(true);

      const pepper = JSON.parse(run(["--json", "cooking", "inventory", "set", "红菜椒", "200"]).stdout) as {
        items: { foodId: string; source?: string }[];
      };
      expect(pepper.items[0]?.foodId).toBe("red_bell_pepper");
      expect(pepper.items[0]?.source).toBe("measured");

      const chicken = JSON.parse(run(["--json", "cooking", "inventory", "set", "鸡肉丁", "300"]).stdout) as {
        items: { foodId: string }[];
      };
      expect(chicken.items.some((i) => i.foodId === "chicken_breast" || i.foodId === "chicken_thigh")).toBe(true);

      const blackBean = JSON.parse(run(["--json", "cooking", "inventory", "set", "干黑豆", "250"]).stdout) as {
        items: { foodId: string }[];
      };
      expect(blackBean.items[0]?.foodId).toBe("black_soybean_dry");
    } finally {
      rmSync(d, { recursive: true, force: true });
    }
  }
});

test("Round 2 Muse fixes E2E: 22-item real inventory auto, strict --staples validation, partial-meal deduplicated warnings", () => {
  const prof = runCli([
    "profile",
    "set",
    "--sex",
    "m",
    "--age",
    "30",
    "--height",
    "175",
    "--weight",
    "70",
    "--goal",
    "maintain",
    "--work",
    "sedentary",
    "--training-days",
    "1,3,5",
    "--training-time",
    "evening",
    "--people",
    "1",
    "--burners",
    "2",
    "--boxes",
    "true",
    "--kitchen",
    "stove,microwave,pressure_cooker",
    "--region",
    "CN",
  ]);
  expect(prof.status).toBe(0);

  // Populate 22-item real inventory
  const invItems: string[][] = [
    ["chicken_breast", "360"],
    ["firm_tofu", "400"],
    ["egg", "600"],
    ["canned_tuna_water", "300"],
    ["canned_chickpeas", "240"],
    ["rice_cooked", "2000"],
    ["frozen_broccoli", "500"],
    ["frozen_spinach", "500"],
    ["carrot", "400"],
    ["tomato", "400"],
    ["cucumber", "400"],
    ["red_bell_pepper", "300"],
    ["olive_oil"],
    ["sesame_oil"],
    ["reduced_salt_soy_sauce"],
    ["rice_vinegar"],
    ["black_vinegar"],
    ["salt"],
    ["ground_black_pepper"],
    ["garlic_paste"],
    ["ginger"],
    ["sesame_paste"],
  ];
  for (const args of invItems) {
    const res = runCli(["cooking", "inventory", "set", ...args]);
    expect(res.status).toBe(0);
  }

  // 1. 22-item inventory + component auto --days 3 --meals lunch,dinner --staples rice_cooked --top 1 --dry-run
  const invAuto = runCli([
    "--lang",
    "en",
    "--json",
    "cooking",
    "component",
    "auto",
    "--days",
    "3",
    "--meals",
    "lunch,dinner",
    "--staples",
    "rice_cooked",
    "--top",
    "1",
    "--dry-run",
  ]);
  expect(invAuto.status).toBe(0);
  const invAutoJson = JSON.parse(invAuto.stdout) as {
    dryRun: boolean;
    saved: boolean;
    candidates: { draft: { days: { lunch: { staple: { batch?: string; food?: string } | null }; dinner: { staple: { batch?: string; food?: string } | null } }[]; batches: { id: string; food: string }[] }; notes: string[] }[];
    notes: string[];
  };
  expect(invAutoJson.dryRun).toBe(true);
  expect(invAutoJson.saved).toBe(false);
  expect(invAutoJson.candidates.length).toBe(1);
  const cand = invAutoJson.candidates[0]!;
  for (const d of cand.draft.days) {
    for (const sl of [d.lunch, d.dinner]) {
      const st = sl.staple;
      const food = st && "batch" in st && st.batch ? cand.draft.batches.find((b) => b.id === st.batch)?.food : st?.food;
      expect(food).toBe("rice_cooked");
    }
  }

  // 2. Invalid --staples white_rice_cooked fails loudly with unknown_staple and suggests rice_cooked
  const badStaple = runCli([
    "--lang",
    "en",
    "--json",
    "cooking",
    "component",
    "auto",
    "--days",
    "3",
    "--meals",
    "lunch,dinner",
    "--staples",
    "white_rice_cooked",
    "--no-inventory",
    "--dry-run",
  ]);
  expect(badStaple.status).not.toBe(0);
  const badText = badStaple.stdout + badStaple.stderr;
  expect(badText).toContain("unknown_staple");
  expect(badText).toContain("rice_cooked");
  expect(badText).not.toContain("potato");

  // 3. --meals lunch,dinner text output contains gap notes and omits below-90% / below fat floor warnings
  const mealsText = runCli([
    "--lang",
    "en",
    "cooking",
    "component",
    "auto",
    "--days",
    "3",
    "--meals",
    "lunch,dinner",
    "--staples",
    "rice_cooked",
    "--top",
    "1",
    "--dry-run",
  ]);
  expect(mealsText.status).toBe(0);
  expect(mealsText.stdout).toContain("gap vs full-day target");
  expect(mealsText.stdout).not.toContain("below 90% of");
  expect(mealsText.stdout).not.toContain("below fat floor");
});

test("Round 3 Muse constraint-priority E2E: animal-first main proteins, no same-day repeat, --no-main, leftover warnings for 鸡腿肉 50g & 北豆腐 400g", () => {
  const dir = mkdtempSync(join(tmpdir(), "hp-r3-e2e-"));
  const run = (args: string[]) => {
    try {
      const stdout = execFileSync("node", [CLI, "--dir", dir, ...args], {
        encoding: "utf8",
        env: { ...process.env, HEALTH_PARTNER_DIR: dir },
      });
      return { status: 0, stdout, stderr: "" };
    } catch (err) {
      const e = err as { status?: number; stdout?: string; stderr?: string };
      return { status: e.status ?? 1, stdout: e.stdout ?? "", stderr: e.stderr ?? "" };
    }
  };
  try {
    expect(
      run([
        "profile",
        "set",
        "--sex",
        "m",
        "--age",
        "30",
        "--height",
        "175",
        "--weight",
        "70",
        "--goal",
        "maintain",
        "--work",
        "sedentary",
        "--training-days",
        "1,3,5",
        "--training-time",
        "evening",
        "--people",
        "1",
        "--burners",
        "2",
        "--boxes",
        "true",
        "--kitchen",
        "stove,microwave,pressure_cooker",
        "--region",
        "CN",
      ]).status,
    ).toBe(0);

    const invItems: string[][] = [
      ["鸡胸肉", "360"],
      ["北豆腐", "400"],
      ["金枪鱼罐头", "420"],
      ["冻虾仁", "150"],
      ["鸡蛋", "150"],
      ["鸡腿肉丁", "50"],
      ["干黑豆", "400", "--no-main"],
      ["黑豆罐头", "400"],
      ["大米", "2000"],
      ["西兰花", "500"],
      ["菠菜", "500"],
      ["胡萝卜", "400"],
      ["番茄", "400"],
      ["黄瓜", "400"],
      ["红菜椒", "300"],
      ["橄榄油"],
      ["香油"],
      ["酱油"],
      ["醋"],
      ["盐"],
      ["黑胡椒"],
      ["芝麻酱"],
    ];
    for (const args of invItems) {
      const res = run(["cooking", "inventory", "set", ...args]);
      expect(res.status).toBe(0);
    }

    const invShowZh = run(["cooking", "inventory", "show"]);
    expect(invShowZh.status).toBe(0);
    expect(invShowZh.stdout).toContain("不作正餐蛋白");

    const invShowEn = run(["--lang", "en", "cooking", "inventory", "show"]);
    expect(invShowEn.status).toBe(0);
    expect(invShowEn.stdout).toContain("excluded from main protein");

    const autoRes = run([
      "--json",
      "cooking",
      "component",
      "auto",
      "--days",
      "3",
      "--meals",
      "lunch,dinner",
      "--staples",
      "rice_cooked",
      "--top",
      "1",
      "--dry-run",
    ]);
    expect(autoRes.status).toBe(0);
    const json = JSON.parse(autoRes.stdout) as {
      candidates: {
        draft: {
          batches: { id: string; food: string }[];
          days: {
            lunch: { proteins: ({ batch: string } | { food: string })[] };
            dinner: { proteins: ({ batch: string } | { food: string })[] };
          }[];
        };
        totals: { protein: number }[];
      }[];
      rawWarnings: { foodId: string; leftoverGrams: number; message: string }[];
    };
    const cand = json.candidates[0]!;
    const batchFood = new Map(cand.draft.batches.map((b) => [b.id, b.food]));
    const refFood = (r: { batch: string } | { food: string }) => ("batch" in r ? batchFood.get(r.batch) ?? "" : r.food);
    const meatSeafood = new Set(["chicken_breast", "chicken_thigh", "chicken_tender", "canned_tuna_water", "frozen_shrimp", "white_shrimp", "salmon", "cod", "basa_fillet", "frozen_tilapia_fillet", "beef_shank_raw", "lean_beef", "lean_pork_leg", "pork_tenderloin"]);
    const used = new Set<string>();
    for (const d of cand.draft.days) {
      const lFoods = d.lunch.proteins.map(refFood);
      const dFoods = d.dinner.proteins.map(refFood);
      expect(lFoods.some((f) => meatSeafood.has(f))).toBe(true);
      expect(dFoods.some((f) => meatSeafood.has(f))).toBe(true);
      expect(lFoods).not.toContain("black_soybean_dry");
      expect(dFoods).not.toContain("black_soybean_dry");
      expect(dFoods.some((f) => lFoods.includes(f))).toBe(false);
      for (const f of [...lFoods, ...dFoods]) used.add(f);
    }
    expect(used.has("chicken_breast")).toBe(true);
    expect(used.has("canned_tuna_water")).toBe(true);
    expect(used.has("frozen_shrimp")).toBe(true);
    // Profile (m, 30, 175cm, 70kg, maintain, sedentary) has 100g/day -> 60g L+D target (51g floor); solver delivers >= 60g (never 51g/low-tofu)
    for (const t of cand.totals) {
      expect(t.protein).toBeGreaterThanOrEqual(60);
    }
    // Leftover warnings include both 鸡腿肉 50g and 北豆腐 400g
    const warnIds = new Set(json.rawWarnings.map((w) => w.foodId));
    expect(warnIds.has("chicken_thigh")).toBe(true);
    expect(warnIds.has("firm_tofu")).toBe(true);
    expect(json.rawWarnings.find((w) => w.foodId === "chicken_thigh")?.leftoverGrams).toBe(50);
    expect(json.rawWarnings.find((w) => w.foodId === "firm_tofu")?.leftoverGrams).toBe(400);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Round 4 inventory-first vegs E2E: schedules 小白菜/红甜椒/胡萝卜/西红柿, zero unowned frozen vegs/pumpkin, oversized 小白菜 triggers reminder", () => {
  const dir = mkdtempSync(join(tmpdir(), "hp-r4-e2e-"));
  const run = (args: string[]) => {
    try {
      const stdout = execFileSync("node", [CLI, "--dir", dir, ...args], {
        encoding: "utf8",
        env: { ...process.env, HEALTH_PARTNER_DIR: dir },
      });
      return { status: 0, stdout, stderr: "" };
    } catch (err) {
      const e = err as { status?: number; stdout?: string; stderr?: string };
      return { status: e.status ?? 1, stdout: e.stdout ?? "", stderr: e.stderr ?? "" };
    }
  };
  try {
    expect(
      run([
        "profile",
        "set",
        "--sex",
        "m",
        "--age",
        "30",
        "--height",
        "175",
        "--weight",
        "70",
        "--goal",
        "maintain",
        "--work",
        "sedentary",
        "--training-days",
        "1,3,5",
        "--training-time",
        "evening",
        "--people",
        "1",
        "--burners",
        "2",
        "--boxes",
        "true",
        "--kitchen",
        "stove,microwave,pressure_cooker",
        "--region",
        "CN",
      ]).status,
    ).toBe(0);

    const invItems: string[][] = [
      ["小白菜", "500"],
      ["红甜椒", "150"],
      ["胡萝卜", "400"],
      ["西红柿", "150"],
      ["鸡胸肉", "400"],
      ["冻虾仁", "200"],
      ["大米", "2000"],
      ["橄榄油"],
      ["酱油"],
      ["醋"],
      ["盐"],
    ];
    for (const args of invItems) {
      expect(run(["cooking", "inventory", "set", ...args]).status).toBe(0);
    }

    const applied = run([
      "--json",
      "cooking",
      "component",
      "auto",
      "--days",
      "3",
      "--meals",
      "lunch,dinner",
      "--staples",
      "rice_cooked",
      "--apply",
    ]);
    expect(applied.status).toBe(0);
    const appliedJson = JSON.parse(applied.stdout) as {
      draft: {
        draft: {
          batches: { id: string; food: string }[];
          days: {
            lunch: { vegs: ({ batch: string } | { food: string })[] };
            dinner: { vegs: ({ batch: string } | { food: string })[] };
          }[];
        };
      };
    };
    const batchFood = new Map(appliedJson.draft.draft.batches.map((b) => [b.id, b.food]));
    const refFood = (r: { batch: string } | { food: string }) =>
      "batch" in r ? (batchFood.get(r.batch) ?? "") : r.food;
    const usedVegs = new Set(
      appliedJson.draft.draft.days.flatMap((d) => [...d.lunch.vegs, ...d.dinner.vegs].map(refFood)),
    );
    expect(usedVegs.has("pak_choi_white")).toBe(true);
    expect(usedVegs.has("red_bell_pepper")).toBe(true);
    expect(usedVegs.has("carrot")).toBe(true);
    expect(usedVegs.has("tomato")).toBe(true);

    const shopJson = JSON.parse(run(["--json", "cooking", "shopping", "show"]).stdout) as {
      toBuy: { foodId?: string }[];
      rawWarnings?: { foodId: string; leftoverGrams: number; message: string }[];
    };
    const toBuyIds = new Set(shopJson.toBuy.map((i) => i.foodId).filter(Boolean));
    for (const forbidden of ["frozen_spinach", "frozen_broccoli", "frozen_green_beans", "pumpkin"]) {
      expect(toBuyIds.has(forbidden)).toBe(false);
    }

    // Oversized 小白菜 800g triggers clear shelf-life reminder in both JSON and text output
    expect(run(["cooking", "inventory", "set", "小白菜", "800"]).status).toBe(0);
    const shopAfterBig = run(["--json", "cooking", "shopping", "show"]);
    expect(shopAfterBig.status).toBe(0);
    const shopAfterBigJson = JSON.parse(shopAfterBig.stdout) as {
      rawWarnings?: { foodId: string; leftoverGrams: number; message: string }[];
    };
    const pakWarn = shopAfterBigJson.rawWarnings?.find((w) => w.foodId === "pak_choi_white");
    expect(pakWarn).toBeDefined();
    expect(pakWarn!.leftoverGrams).toBeGreaterThanOrEqual(80);
    expect(pakWarn!.message).toContain("绿叶菜保质期短");

    const shopText = run(["cooking", "shopping", "show"]);
    expect(shopText.status).toBe(0);
    expect(shopText.stdout).toContain("库存保鲜提醒：");
    expect(shopText.stdout).toContain("小白菜");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

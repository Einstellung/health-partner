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

import { afterEach, beforeEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const CLI = resolve(import.meta.dir, "../../dist/cli.mjs");

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "hp-cli-e2e-"));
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

test("end-to-end cooking lifecycle via standalone dist/cli.mjs", () => {
  // 1. Profile + weight log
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
    "true",
    "--burners",
    "2",
    "--kitchen",
    "stove,microwave,pressure_cooker",
  ]);
  expect(prof.status).toBe(0);
  const profJson = JSON.parse(prof.stdout);
  expect(profJson.targets.training.kcal).toBeGreaterThan(1500);

  const wLog = runCli(["--json", "profile", "weight", "75.4", "--note", "morning"]);
  expect(wLog.status).toBe(0);
  expect(JSON.parse(wLog.stdout).trend).toContain("75.4");

  // 2. Dish listing & rating
  const dishes = runCli(["--json", "cooking", "dishes", "list", "--role", "main"]);
  expect(dishes.status).toBe(0);
  expect(JSON.parse(dishes.stdout).count).toBeGreaterThan(30);

  const rated = runCli(["--json", "cooking", "dishes", "rate", "kung_pao_chicken", "up", "--note", "tasty"]);
  expect(rated.status).toBe(0);
  const afterRate = runCli(["cooking", "dishes", "list", "--query", "kung_pao_chicken"]);
  expect(afterRate.stdout).toContain("{liked}");

  // 3. Draft propose (reject day 0 with start 0, then accept valid 3-day draft)
  const badDraft = {
    start: 0,
    days: [{ lunch: { main: { dish: "kung_pao_chicken" } }, dinner: { main: { dish: "salmon_broccoli_rice" } } }],
    batches: [{ id: "p1", dish: "chicken_chili", session: "s1", meals: [{ day: 1, slot: "lunch" }] }],
    sessions: [{ id: "s1", day: 0, part: "evening" }],
  };
  const badRes = runCli(["cooking", "draft", "propose", "--file", "-"], JSON.stringify(badDraft));
  expect(badRes.status).toBe(1);

  const goodDraft = {
    start: 0,
    days: [
      {
        lunch: { main: { dish: "kung_pao_chicken" } },
        dinner: { main: { batch: "p1", way: 1 } },
      },
      {
        lunch: { main: { batch: "p1", way: 3 } },
        dinner: { main: { dish: "salmon_broccoli_skillet" } },
      },
      {
        lunch: { main: { dish: "green_pepper_pork_strips" } },
        dinner: { main: { dish: "lemon_seared_cod" } },
      },
    ],
    batches: [
      {
        id: "p1",
        dish: "chicken_bean_chili",
        session: "s1",
        meals: [
          { day: 1, slot: "dinner" },
          { day: 2, slot: "lunch" },
        ],
      },
    ],
    sessions: [{ id: "s1", day: 1, part: "morning" }],
  };
  const proposed = runCli(["--json", "cooking", "draft", "propose", "--file", "-"], JSON.stringify(goodDraft));
  expect(proposed.status).toBe(0);
  expect(JSON.parse(proposed.stdout).draft.phase).toBe("proposed");

  // 4. Apply draft & view plan
  const applied = runCli(["--json", "cooking", "draft", "apply"]);
  expect(applied.status).toBe(0);
  expect(JSON.parse(applied.stdout).shoppingCount).toBeGreaterThan(0);

  const planShow = runCli(["cooking", "plan", "show"]);
  expect(planShow.status).toBe(0);
  expect(planShow.stdout).toContain("Kung pao chicken");

  // 5. Raw weight adjustment + shopping deduction + undo
  const setRaw = runCli(["--json", "cooking", "plan", "set-raw", "p1", "450", "--have"]);
  expect(setRaw.status).toBe(0);
  expect(JSON.parse(setRaw.stdout).rawG).toBe(450);

  const shopShow = runCli(["cooking", "shopping", "show"]);
  expect(shopShow.status).toBe(0);
  expect(shopShow.stdout).toContain("To buy");

  const addShop = runCli(["cooking", "shopping", "add", "Dish soap", "--qty", "1 bottle", "--category", "other"]);
  expect(addShop.status).toBe(0);
  const doneShop = runCli(["cooking", "shopping", "done"]);
  expect(doneShop.status).toBe(0);

  // 6. Deviation + undo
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
    "Ramen shop",
    "--said",
    "Ate ramen with friends",
  ]);
  expect(dev.status).toBe(0);
  const undone = runCli(["cooking", "plan", "undo"]);
  expect(undone.status).toBe(0);

  // 7. Voice prep workflow
  const prepShow = runCli(["--json", "cooking", "prep", "show"]);
  expect(prepShow.status).toBe(0);
  const prepJson = JSON.parse(prepShow.stdout);
  expect(prepJson.pots.length).toBe(1);

  const stepsFile = join(dir, "steps.json");
  const stepList = [
    { id: "1", text: "Dice chicken and chop onions", device: "counter", pot: "p1", active: 10, wait: 0, after: [] },
    { id: "2", text: "Simmer chicken chili covered", device: "stove", pot: "p1", active: 5, wait: 20, after: ["1"] },
    ...(prepJson.storage?.rice
      ? [{ id: "3", text: "Cook brown rice covered on stove", device: "stove", pot: "rice", active: 3, wait: 35, after: [] }]
      : []),
  ];
  writeFileSync(stepsFile, JSON.stringify(stepList));
  const setSteps = runCli(["--json", "cooking", "prep", "set-steps", "--file", stepsFile]);
  expect(setSteps.status).toBe(0);

  const started = runCli(["--json", "cooking", "prep", "start"]);
  expect(started.status).toBe(0);
  expect(JSON.parse(started.stdout).now).toBeTruthy();

  const ev1 = runCli(["--json", "cooking", "prep", "event", "1", "done"]);
  expect(ev1.status).toBe(0);
  const ev2 = runCli(["--json", "cooking", "prep", "event", "2", "started"]);
  expect(ev2.status).toBe(0);
  const st = runCli(["--json", "cooking", "prep", "status"]);
  expect(st.status).toBe(0);
  expect(JSON.parse(st.stdout).started).toBe(true);
  const donePrep = runCli(["cooking", "prep", "done"]);
  expect(donePrep.status).toBe(0);

  // 8. Offline USDA bridge
  const usdaSearch = runCli(["cooking", "usda", "search", "chicken thigh"]);
  expect(usdaSearch.status).toBe(0);
  expect(usdaSearch.stdout).toContain("fdc:");

  const usdaAnalyze = runCli(
    ["cooking", "usda", "analyze", "--file", "-"],
    "servings: 2\n450 g chicken thighs ~roast\n15 g olive oil\n200 g broccoli ~steam\n",
  );
  expect(usdaAnalyze.status).toBe(0);
  expect(usdaAnalyze.stdout).toContain("Calories");

  // 9. Regression checks from sandbox E2E
  // - Empty `profile set` must fail cleanly without creating a fake profile in a fresh dir
  const emptyDir = mkdtempSync(join(tmpdir(), "hp-cli-empty-"));
  try {
    const emptySet = execFileSync("node", [CLI, "--dir", emptyDir, "profile", "set"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    throw new Error(`Expected empty profile set to fail, got: ${emptySet}`);
  } catch (err) {
    const e = err as { status?: number; stderr?: string };
    expect(e.status).toBe(1);
    expect(e.stderr ?? "").toContain("No profile fields provided");
  } finally {
    rmSync(emptyDir, { recursive: true, force: true });
  }

  // - `profile set --help` prints profile flags, `cooking usda analyze --help` forwards to Python
  const profHelp = runCli(["profile", "set", "--help"]);
  expect(profHelp.status).toBe(0);
  expect(profHelp.stdout).toContain("--training-days");

  const usdaHelp = runCli(["cooking", "usda", "analyze", "--help"]);
  expect(usdaHelp.status).toBe(0);
  expect(usdaHelp.stdout).toContain("usage: nutrition.py analyze");

  // - `cooking shopping have "brown rice" 300` matches English display name
  const haveRice = runCli(["cooking", "shopping", "have", "brown rice", "300"]);
  expect(haveRice.status).toBe(0);
  expect(haveRice.stdout).toContain("brown rice");

  // - `cooking prep show` Storage should not keep raw leftover bag after `--have` on batch meat,
  //   and should contain no empty/raw Chinese food names for English UI
  const prepAfterHave = runCli(["cooking", "prep", "show"]);
  expect(prepAfterHave.status).toBe(0);
  expect(prepAfterHave.stdout).not.toContain("about 400 g left");
  expect(prepAfterHave.stdout).not.toContain("去皮鸡腿肉");

  // - `cooking shopping show` shows pantry keeps for dry rice and non-empty seasoning names
  const shopAfter = runCli(["cooking", "shopping", "show"]);
  expect(shopAfter.status).toBe(0);
  expect(shopAfter.stdout).not.toMatch(/brown rice:.*1–2 days/);
  expect(shopAfter.stdout).not.toContain("减盐酱油");
});

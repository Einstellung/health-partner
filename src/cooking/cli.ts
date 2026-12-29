import { readFileSync } from "node:fs";
import { failOutput, printOutput } from "../shared/format";
import { dataDir } from "../shared/store";
import { ALL_COMPONENT_MEALS, type ComponentMealSlot } from "./component/types";
import {
  addComponentSauce,
  addShoppingItem,
  addUserDish,
  applyDraft,
  autoComponentDraft,
  clearFoodOverride,
  clearInventory,
  finishPrep,
  listComponentFoods,
  listComponentSauces,
  listDishes,
  listFoodOverrides,
  logWeight,
  markShoppingDone,
  overrideFoodNutrition,
  prepEvent,
  prepStatus,
  proposeComponentDraft,
  proposeDraft,
  rateDish,
  recordDeviation,
  removeComponentSauce,
  removeInventoryItem,
  removeShoppingItem,
  removeUserDishById,
  replaceShoppingItem,
  searchFoods,
  setBatchRaw,
  setHave,
  setInventoryItem,
  setPrepSteps,
  showDish,
  showDraft,
  showInventory,
  showPlan,
  showPrep,
  showProfile,
  showShopping,
  startPrep,
  tonightReminders,
  undoPlan,
  updateProfile,
  type OpResult,
  type ProfilePatchInput,
} from "./ops";
import { setLocaleOverride } from "./state";
import { runUsdaCommand } from "./usda";

export interface ParsedArgs {
  positional: string[];
  flags: Record<string, string | boolean>;
  json: boolean;
  dir: string;
  lang?: "zh-CN" | "en";
}

function parseLang(raw: string): "zh-CN" | "en" | null {
  const v = raw.trim().toLowerCase();
  if (v === "zh" || v === "zh-cn" || v === "zh_cn" || v === "cn") return "zh-CN";
  if (v === "en" || v === "en-us" || v === "en_us") return "en";
  return null;
}

const BOOLEAN_FLAGS = new Set<string>([
  "json",
  "all",
  "apply",
  "dry-run",
  "dryRun",
  "have",
  "today",
  "batch",
  "fresh",
  "inventory",
  "main",
  "no-main",
  "noMain",
  "per-serving",
  "perServing",
  "help",
]);

export function parseCliArgs(argv: readonly string[]): ParsedArgs {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  let json = false;
  let dir = dataDir();
  let lang: "zh-CN" | "en" | undefined;

  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i]!;
    if (tok === "--json") {
      json = true;
      continue;
    }
    if (tok === "--dir" && i + 1 < argv.length) {
      dir = argv[++i]!;
      continue;
    }
    if (tok === "--lang" && i + 1 < argv.length) {
      const raw = argv[++i]!;
      const parsed = parseLang(raw);
      if (parsed) lang = parsed;
      else flags.lang = raw;
      continue;
    }
    if (tok.startsWith("--no-")) {
      const k = tok.slice(5);
      if (k === "json") json = false;
      else if (k) flags[k] = false;
      continue;
    }
    if (tok.startsWith("--")) {
      const eq = tok.indexOf("=");
      if (eq !== -1) {
        const k = tok.slice(2, eq);
        const v = tok.slice(eq + 1);
        if (k === "json") json = v !== "false" && v !== "0";
        else if (k === "dir") dir = v;
        else if (k === "lang") {
          const parsed = parseLang(v);
          if (parsed) lang = parsed;
          else flags.lang = v;
        }
        else flags[k] = v;
      } else {
        const k = tok.slice(2);
        const next = argv[i + 1];
        if (BOOLEAN_FLAGS.has(k)) {
          if (next === "true" || next === "false") {
            flags[k] = next;
            i++;
          } else {
            flags[k] = true;
          }
        } else if (next !== undefined && !next.startsWith("--")) {
          flags[k] = next;
          i++;
        } else {
          flags[k] = true;
        }
      }
      continue;
    }
    positional.push(tok);
  }
  return { positional, flags, json, dir, ...(lang ? { lang } : {}) };
}

function boolFlag(flags: Record<string, string | boolean>, name: string): { present: boolean; value: boolean; invalid?: string } {
  const v = flags[name];
  if (v === undefined) return { present: false, value: false };
  if (v === true || v === "true" || v === "1" || v === "yes") return { present: true, value: true };
  if (v === false || v === "false" || v === "0" || v === "no") return { present: true, value: false };
  return { present: true, value: false, invalid: `Invalid boolean value "${String(v)}" for --${name} (expected true or false).` };
}

function rejectUnknownFlags(
  flags: Record<string, string | boolean>,
  allowed: readonly string[],
  json: boolean,
  cmdLabel: string,
): boolean {
  const allowSet = new Set(allowed);
  const unknown = Object.keys(flags).filter((k) => !allowSet.has(k));
  if (unknown.length) {
    failOutput(
      json,
      `Unknown flag(s) for \`${cmdLabel}\`: ${unknown.map((k) => `--${k}`).join(", ")}. Allowed: ${allowed.map((k) => `--${k}`).join(", ") || "none"}.`,
      { error: "unknown_flags", unknown, allowed },
    );
    return true;
  }
  return false;
}

function readInputText(flags: Record<string, string | boolean>, inlineArg?: string): string {
  if (typeof flags.file === "string") {
    return flags.file === "-" ? readFileSync(0, "utf8") : readFileSync(flags.file, "utf8");
  }
  if (inlineArg === "-") return readFileSync(0, "utf8");
  if (inlineArg) return inlineArg;
  if (!process.stdin.isTTY) return readFileSync(0, "utf8");
  throw new Error("Expected --file <path>, inline JSON, or stdin (-).");
}

function readJsonPayload(flags: Record<string, string | boolean>, inlineArg?: string): unknown {
  const raw = readInputText(flags, inlineArg);
  return JSON.parse(raw) as unknown;
}

function numFlag(flags: Record<string, string | boolean>, name: string): number | undefined {
  const v = flags[name];
  if (v === undefined || v === true) return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

function strFlag(flags: Record<string, string | boolean>, name: string): string | undefined {
  const v = flags[name];
  return typeof v === "string" ? v : undefined;
}

function listFlag(flags: Record<string, string | boolean>, name: string): string[] | undefined {
  const v = strFlag(flags, name);
  if (v === undefined) return undefined;
  return v.split(",").map((s) => s.trim()).filter(Boolean);
}

function parseCookSlots(raw: string | undefined): { weekday: number; part: "morning" | "afternoon" | "evening" }[] | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("[")) return JSON.parse(trimmed) as { weekday: number; part: "morning" | "afternoon" | "evening" }[];
  return trimmed.split(",").flatMap((tok) => {
    const [d, p] = tok.trim().split(/[:\s]+/);
    const weekday = Number(d);
    if (Number.isInteger(weekday) && weekday >= 1 && weekday <= 7 && (p === "morning" || p === "afternoon" || p === "evening")) {
      return [{ weekday, part: p }];
    }
    return [];
  });
}

export function buildProfilePatchFromFlags(flags: Record<string, string | boolean>): ProfilePatchInput {
  const patch: ProfilePatchInput = {};
  const sex = strFlag(flags, "sex");
  if (sex === "m" || sex === "f") patch.sex = sex;
  const age = numFlag(flags, "age");
  if (age !== undefined) patch.age = age;
  const height = numFlag(flags, "height") ?? numFlag(flags, "heightCm");
  if (height !== undefined) patch.heightCm = height;
  const weight = numFlag(flags, "weight") ?? numFlag(flags, "weightKg");
  if (weight !== undefined) patch.weightKg = weight;
  const bf = numFlag(flags, "bf") ?? numFlag(flags, "bodyFatPct");
  if (bf !== undefined) patch.bodyFatPct = bf;
  const waist = numFlag(flags, "waist") ?? numFlag(flags, "waistCm");
  if (waist !== undefined) patch.waistCm = waist;
  const work = strFlag(flags, "work");
  if (work) patch.work = work as ProfilePatchInput["work"];
  const goal = strFlag(flags, "goal");
  if (goal) patch.goal = goal as ProfilePatchInput["goal"];
  const trainDays = listFlag(flags, "training-days") ?? listFlag(flags, "trainingDays");
  if (trainDays) patch.trainingDays = trainDays.map(Number).filter((n) => Number.isFinite(n));
  const trainTime = strFlag(flags, "training-time") ?? strFlag(flags, "trainingTime");
  if (trainTime) patch.trainingTime = trainTime as ProfilePatchInput["trainingTime"];
  const people = numFlag(flags, "people");
  if (people !== undefined) patch.people = people;
  const burners = numFlag(flags, "burners");
  if (burners !== undefined) patch.burners = burners;
  if (flags.boxes === "true" || flags.boxes === true) patch.boxes = true;
  if (flags.boxes === "false") patch.boxes = false;
  const effort = strFlag(flags, "effort");
  if (effort === "simple" || effort === "homestyle") patch.effort = effort;
  const region = strFlag(flags, "region");
  if (region === "CN" || region === "other") patch.region = region;
  const oil = strFlag(flags, "oil") ?? strFlag(flags, "cookingOil");
  if (oil !== undefined) patch.cookingOil = oil;
  const kitchen = listFlag(flags, "kitchen");
  if (kitchen) patch.kitchen = kitchen;
  const dislikes = listFlag(flags, "dislikes");
  if (dislikes) patch.dislikes = dislikes;
  const unavailable = listFlag(flags, "unavailable");
  if (unavailable) patch.unavailable = unavailable;
  const shops = listFlag(flags, "shops");
  if (shops) patch.shops = shops;
  const staples = listFlag(flags, "staples") ?? listFlag(flags, "preferred-staples") ?? listFlag(flags, "preferredStaples");
  if (staples !== undefined) patch.preferredStaples = staples;
  const slots = parseCookSlots(strFlag(flags, "cook-slots") ?? strFlag(flags, "cookSlots"));
  if (slots) patch.cookSlots = slots;
  const notes = strFlag(flags, "notes");
  if (notes !== undefined) patch.notes = notes;
  return patch;
}

function emit(res: OpResult, json: boolean): void {
  if (!res.ok) failOutput(json, res.text, res.data);
  printOutput(json, res.data, res.text);
}

export const PROFILE_HELP = `Profile flags (\`health-partner profile set\` or \`health-partner cooking profile set\`):
  --sex m|f
  --age <years>
  --height <cm>
  --weight <kg>
  --bf <bodyFatPct>
  --waist <cm>
  --work sedentary|standing|physical
  --goal cut|gain|maintain
  --training-days <1..7 comma list, Mon=1>
  --training-time morning|midday|evening|none
  --people <count>
  --kitchen <comma list: stove,microwave,rice_cooker,pressure_cooker,steamer,soy_milk_maker,oven,air_fryer,slow_cooker,kettle,toaster,thermometer>
  --burners <count>
  --boxes true|false
  --cook-slots "7:evening,4:afternoon"   (Mon=1..Sun=7)
  --dislikes <comma list>
  --unavailable <comma list>
  --oil <cooking oil foodId or none>
  --staples <comma list, e.g. rice_cooked or 白米饭, or none to clear>
  --effort simple|homestyle
  --region CN|other
  --lang zh|zh-CN|en   (global output language override)
  --file <profile.json> | -
`;

export const COOKING_HELP = `Cooking commands (under \`health-partner cooking\`, global \`--lang zh|en\`):
  profile show | set [--file <json> | --people N --kitchen ... --dislikes ... --unavailable ... --oil ... --staples ... --boxes true|false --burners N --cook-slots "7:evening"]
  foods search <query>
  foods override <food> [--kcal <n>] [--kj <n>] [--protein <g>] [--fat <g>] [--carbs <g>] [--sodium <mg>] [--note <text>]
  foods overrides
  foods override-clear <food>
  dishes list [--role main|breakfast|staple|side] [--cuisine <name>] [--query <text>] [--all]
  dishes show <dishId>
  dishes add --file <dish.json> | -
  dishes remove <dishId>
  dishes rate <dishId> up|down [--note "..."]
  draft propose --file <draft.json> | -
  draft show
  draft apply [--draft-id <id>]
  component auto [--days 1..7 (default 7, twice-a-week)] [--meals breakfast,lunch,dinner,snack] [--start 0|1] [--sessions 1|2] [--prep-day N] [--prep-part morning|afternoon|evening] [--prep-day-2 N] [--prep-part-2 morning|afternoon|evening] [--proteins ... (strict whitelist alias for --only-proteins)] [--only-proteins ...] [--prefer-proteins ...] [--require-proteins ...] [--exclude ...] [--max-consecutive N] [--max-per-protein N] [--max-batch-proteins N] [--top 1..5] [--dry-run] [--staples ...] [--vegs ...] [--sauces ...] [--raw "food:grams,..."] [--no-inventory] [--apply]
  component propose --file <component-draft.json> | -
  component apply [--draft-id <id>]
  component sauces
  component sauce-add <name> --kcal <n> --sodium <mg> [--fat <g>] [--carbs <g>] [--protein <g>] [--serving <g>] [--per-serving] [--id <id>] [--note <text>] [--have [grams]]
  component sauce-remove <id-or-name>
  component foods [--kind protein|staple|veg] [--batch|--fresh]
  inventory show
  inventory set <food> [grams] [--where fridge|freezer|pantry] [--no-main] [--note "..."]
  inventory add <food> [grams] [--where fridge|freezer|pantry] [--no-main] [--note "..."]
  inventory remove <food>
  inventory clear
  plan show [--day YYYY-MM-DD]
  plan tonight
  plan set-raw <batchId> <grams> [--have]
  plan deviate --day today|yesterday|1..7 --meal breakfast|lunch|dinner|snack --became out|delivery|bought|skip [--place "..."] --said "..."
  plan undo
  shopping show
  shopping have <foodIdOrName> <grams>
  shopping add <name> [--qty "..."] [--category produce|protein|dairy|frozen|grains|pantry|other] [--keeps d1-2|d3-5|w1|w2plus|pantry] [--today]
  shopping remove <name>
  shopping replace <from> <to> [--qty "..."]
  shopping done
  prep show [--session <id>]
  prep set-steps [--session <id>] --file <steps.json> | -
  prep start [--session <id>]
  prep event <stepNumOrId> started|done|more [minutes] [--session <id>]
  prep status [--session <id>]
  prep done [--session <id>]
  usda search|portions|analyze|day|shop|targets ... (offline USDA FoodData Central engine; pass --help after subcommand)
`;

const PROFILE_SET_FLAGS = [
  "sex", "age", "height", "heightCm", "weight", "weightKg", "bf", "bodyFatPct", "waist", "waistCm",
  "work", "goal", "training-days", "trainingDays", "training-time", "trainingTime", "people",
  "burners", "boxes", "effort", "region", "oil", "cookingOil", "kitchen", "dislikes", "unavailable",
  "shops", "staples", "preferred-staples", "preferredStaples", "cook-slots", "cookSlots", "notes", "file", "help",
] as const;

const COMPONENT_AUTO_FLAGS = [
  "days", "meals", "start", "sessions", "prep-day", "prepDay", "prep-part", "prepPart",
  "prep-day-2", "prepDay2", "prep-part-2", "prepPart2",
  "proteins", "exclude", "only-proteins", "onlyProteins", "prefer-proteins", "preferProteins",
  "require-proteins", "requireProteins", "max-consecutive", "maxConsecutive",
  "max-per-protein", "maxPerProtein", "max-batch-proteins", "maxBatchProteins",
  "top", "dry-run", "dryRun", "staples", "vegs", "sauces", "raw", "apply", "inventory", "help",
] as const;

export async function runProfileCommand(args: ParsedArgs): Promise<void> {
  setLocaleOverride(args.lang ?? null);
  try {
    const [sub, ...rest] = args.positional;
    if (args.flags.help || sub === "help") {
      printOutput(args.json, { help: PROFILE_HELP }, PROFILE_HELP);
      return;
    }
    if (!sub || sub === "show") {
      if (rejectUnknownFlags(args.flags, ["help"], args.json, "profile show")) return;
      emit(await showProfile(args.dir), args.json);
      return;
    }
    if (sub === "set") {
      if (rejectUnknownFlags(args.flags, PROFILE_SET_FLAGS, args.json, "profile set")) return;
      const hasJsonInput = Boolean(args.flags.file || rest[0] === "-");
      const patch = hasJsonInput
        ? (readJsonPayload(args.flags, rest[0]) as ProfilePatchInput)
        : buildProfilePatchFromFlags(args.flags);
      if (!hasJsonInput && Object.keys(patch).length === 0) {
        return failOutput(args.json, `No profile fields provided.\n\n${PROFILE_HELP}`);
      }
      emit(await updateProfile(patch, args.dir), args.json);
      return;
    }
    if (sub === "weight") {
      if (rejectUnknownFlags(args.flags, ["kg", "note", "help"], args.json, "profile weight")) return;
      const kg = Number(rest[0] ?? numFlag(args.flags, "kg"));
      const note = strFlag(args.flags, "note");
      emit(await logWeight(kg, note, args.dir), args.json);
      return;
    }
    failOutput(args.json, `Unknown profile subcommand "${sub}". Use: show, set, weight.`);
  } finally {
    setLocaleOverride(null);
  }
}

export async function runCookingCommand(args: ParsedArgs): Promise<void> {
  setLocaleOverride(args.lang ?? null);
  try {
    await runCookingCommandInner(args);
  } finally {
    setLocaleOverride(null);
  }
}

async function runCookingCommandInner(args: ParsedArgs): Promise<void> {
  const [group, sub, ...rest] = args.positional;
  if (!group || group === "--help" || group === "help" || (args.flags.help && group !== "usda" && group !== "profile")) {
    printOutput(args.json, { help: COOKING_HELP }, COOKING_HELP);
    return;
  }

  switch (group) {
    case "profile": {
      if (args.flags.help || sub === "help") {
        printOutput(args.json, { help: PROFILE_HELP }, PROFILE_HELP);
        return;
      }
      if (!sub || sub === "show") {
        if (rejectUnknownFlags(args.flags, ["help"], args.json, "cooking profile show")) return;
        return emit(await showProfile(args.dir), args.json);
      }
      if (sub === "set") {
        if (rejectUnknownFlags(args.flags, PROFILE_SET_FLAGS, args.json, "cooking profile set")) return;
        const hasJsonInput = Boolean(args.flags.file || rest[0] === "-");
        const patch = hasJsonInput
          ? (readJsonPayload(args.flags, rest[0]) as ProfilePatchInput)
          : buildProfilePatchFromFlags(args.flags);
        if (!hasJsonInput && Object.keys(patch).length === 0) {
          return failOutput(args.json, `No profile fields provided.\n\n${PROFILE_HELP}`);
        }
        return emit(await updateProfile(patch, args.dir), args.json);
      }
      return failOutput(args.json, `Unknown cooking profile subcommand "${sub}".`);
    }

    case "foods": {
      if (sub === "search") {
        if (rejectUnknownFlags(args.flags, ["help"], args.json, "cooking foods search")) return;
        return emit(await searchFoods(rest.join(" "), args.dir), args.json);
      }
      if (sub === "override") {
        if (
          rejectUnknownFlags(
            args.flags,
            ["kcal", "kj", "protein", "fat", "carbs", "sodium", "note", "help"],
            args.json,
            "cooking foods override",
          )
        ) {
          return;
        }
        const foodQuery = rest.join(" ").trim();
        if (!foodQuery) {
          return failOutput(
            args.json,
            "Usage: cooking foods override <food> [--kcal <n>] [--kj <n>] [--protein <g>] [--fat <g>] [--carbs <g>] [--sodium <mg>] [--note <text>]",
          );
        }
        return emit(
          await overrideFoodNutrition(
            foodQuery,
            {
              kcal: numFlag(args.flags, "kcal"),
              kj: numFlag(args.flags, "kj"),
              protein: numFlag(args.flags, "protein"),
              fat: numFlag(args.flags, "fat"),
              carbs: numFlag(args.flags, "carbs"),
              sodium: numFlag(args.flags, "sodium"),
              note: strFlag(args.flags, "note"),
            },
            args.dir,
          ),
          args.json,
        );
      }
      if (sub === "overrides") {
        if (rejectUnknownFlags(args.flags, ["help"], args.json, "cooking foods overrides")) return;
        return emit(await listFoodOverrides(args.dir), args.json);
      }
      if (sub === "override-clear") {
        if (rejectUnknownFlags(args.flags, ["help"], args.json, "cooking foods override-clear")) return;
        const foodQuery = rest.join(" ").trim();
        if (!foodQuery) {
          return failOutput(args.json, "Usage: cooking foods override-clear <food>");
        }
        return emit(await clearFoodOverride(foodQuery, args.dir), args.json);
      }
      return failOutput(args.json, `Unknown foods subcommand "${sub}". Use: search, override, overrides, override-clear.`);
    }

    case "dishes": {
      if (!sub || sub === "list") {
        if (rejectUnknownFlags(args.flags, ["role", "cuisine", "query", "all", "help"], args.json, "cooking dishes list")) return;
        const allFlag = boolFlag(args.flags, "all");
        if (allFlag.invalid) return failOutput(args.json, allFlag.invalid);
        return emit(
          await listDishes(
            {
              role: strFlag(args.flags, "role"),
              cuisine: strFlag(args.flags, "cuisine"),
              query: strFlag(args.flags, "query"),
              all: allFlag.value,
            },
            args.dir,
          ),
          args.json,
        );
      }
      if (sub === "show") {
        if (rejectUnknownFlags(args.flags, ["help"], args.json, "cooking dishes show")) return;
        if (!rest[0]) return failOutput(args.json, "Usage: cooking dishes show <dishId>");
        return emit(await showDish(rest[0], args.dir), args.json);
      }
      if (sub === "add") {
        if (rejectUnknownFlags(args.flags, ["file", "help"], args.json, "cooking dishes add")) return;
        return emit(await addUserDish(readJsonPayload(args.flags, rest[0]), args.dir), args.json);
      }
      if (sub === "remove") {
        if (rejectUnknownFlags(args.flags, ["help"], args.json, "cooking dishes remove")) return;
        if (!rest[0]) return failOutput(args.json, "Usage: cooking dishes remove <dishId>");
        return emit(await removeUserDishById(rest[0], args.dir), args.json);
      }
      if (sub === "rate") {
        if (rejectUnknownFlags(args.flags, ["note", "help"], args.json, "cooking dishes rate")) return;
        const [dishId, vote] = rest;
        if (!dishId || (vote !== "up" && vote !== "down")) {
          return failOutput(args.json, "Usage: cooking dishes rate <dishId> up|down [--note \"...\"]");
        }
        return emit(await rateDish(dishId, vote, strFlag(args.flags, "note"), args.dir), args.json);
      }
      return failOutput(args.json, `Unknown dishes subcommand "${sub}".`);
    }

    case "draft": {
      if (sub === "propose") {
        if (rejectUnknownFlags(args.flags, ["file", "help"], args.json, "cooking draft propose")) return;
        return emit(await proposeDraft(readJsonPayload(args.flags, rest[0]), args.dir), args.json);
      }
      if (!sub || sub === "show") {
        if (rejectUnknownFlags(args.flags, ["help"], args.json, "cooking draft show")) return;
        return emit(await showDraft(args.dir), args.json);
      }
      if (sub === "apply") {
        if (rejectUnknownFlags(args.flags, ["draft-id", "draftId", "help"], args.json, "cooking draft apply")) return;
        return emit(
          await applyDraft(args.dir, Date.now(), {
            expectedMode: "dish",
            draftId: strFlag(args.flags, "draft-id") ?? strFlag(args.flags, "draftId"),
          }),
          args.json,
        );
      }
      return failOutput(args.json, `Unknown draft subcommand "${sub}".`);
    }

    case "plan": {
      if (!sub || sub === "show") {
        if (rejectUnknownFlags(args.flags, ["day", "help"], args.json, "cooking plan show")) return;
        return emit(await showPlan({ day: strFlag(args.flags, "day") }, args.dir), args.json);
      }
      if (sub === "tonight") {
        if (rejectUnknownFlags(args.flags, ["help"], args.json, "cooking plan tonight")) return;
        return emit(await tonightReminders(args.dir), args.json);
      }
      if (sub === "set-raw") {
        if (rejectUnknownFlags(args.flags, ["have", "help"], args.json, "cooking plan set-raw")) return;
        const haveFlag = boolFlag(args.flags, "have");
        if (haveFlag.invalid) return failOutput(args.json, haveFlag.invalid);
        const [batchId, gramsStr] = rest;
        if (!batchId || !gramsStr) return failOutput(args.json, "Usage: cooking plan set-raw <batchId> <grams> [--have]");
        return emit(await setBatchRaw(batchId, Number(gramsStr), { setHave: haveFlag.value }, args.dir), args.json);
      }
      if (sub === "deviate") {
        if (rejectUnknownFlags(args.flags, ["day", "meal", "became", "place", "said", "help"], args.json, "cooking plan deviate")) return;
        const day = strFlag(args.flags, "day") ?? rest[0] ?? "";
        const meal = strFlag(args.flags, "meal") ?? rest[1] ?? "";
        const became = strFlag(args.flags, "became") ?? rest[2] ?? "";
        const place = strFlag(args.flags, "place");
        const said = strFlag(args.flags, "said") ?? "";
        return emit(await recordDeviation({ day, meal, became, place, said }, args.dir), args.json);
      }
      if (sub === "undo") {
        if (rejectUnknownFlags(args.flags, ["help"], args.json, "cooking plan undo")) return;
        return emit(await undoPlan(args.dir), args.json);
      }
      return failOutput(args.json, `Unknown plan subcommand "${sub}".`);
    }

    case "inventory": {
      if (!sub || sub === "show") {
        if (rejectUnknownFlags(args.flags, ["help"], args.json, "cooking inventory show")) return;
        return emit(await showInventory(args.dir), args.json);
      }
      if (sub === "set" || sub === "add") {
        if (rejectUnknownFlags(args.flags, ["where", "note", "main", "no-main", "noMain", "help"], args.json, `cooking inventory ${sub}`)) return;
        const [food, gramsStr] = rest;
        if (!food) {
          return failOutput(
            args.json,
            `Usage: cooking inventory ${sub} <food> [grams] [--where fridge|freezer|pantry] [--no-main] [--note "..."]`,
          );
        }
        const grams = gramsStr !== undefined ? Number(gramsStr) : undefined;
        const whereRaw = strFlag(args.flags, "where");
        if (whereRaw !== undefined && whereRaw !== "fridge" && whereRaw !== "freezer" && whereRaw !== "pantry") {
          return failOutput(args.json, `Invalid --where "${whereRaw}". Use: fridge, freezer, or pantry.`);
        }
        const noMainExplicit =
          args.flags["no-main"] !== undefined
            ? boolFlag(args.flags, "no-main")
            : args.flags.noMain !== undefined
              ? boolFlag(args.flags, "noMain")
              : null;
        if (noMainExplicit?.invalid) return failOutput(args.json, noMainExplicit.invalid);
        const excludeFromMain =
          noMainExplicit?.present
            ? noMainExplicit.value
            : args.flags.main === false
              ? true
              : args.flags.main === true
                ? false
                : undefined;
        return emit(
          await setInventoryItem(
            food,
            grams,
            {
              ...(whereRaw ? { where: whereRaw } : {}),
              ...(excludeFromMain !== undefined ? { excludeFromMain } : {}),
              ...(strFlag(args.flags, "note") !== undefined ? { note: strFlag(args.flags, "note") } : {}),
            },
            args.dir,
          ),
          args.json,
        );
      }
      if (sub === "remove") {
        if (rejectUnknownFlags(args.flags, ["help"], args.json, "cooking inventory remove")) return;
        const food = rest.join(" ");
        if (!food) return failOutput(args.json, "Usage: cooking inventory remove <food>");
        return emit(await removeInventoryItem(food, args.dir), args.json);
      }
      if (sub === "clear") {
        if (rejectUnknownFlags(args.flags, ["help"], args.json, "cooking inventory clear")) return;
        return emit(await clearInventory(args.dir), args.json);
      }
      return failOutput(args.json, `Unknown inventory subcommand "${sub}". Use: show, set, add, remove, clear.`);
    }

    case "shopping": {
      if (!sub || sub === "show") {
        if (rejectUnknownFlags(args.flags, ["help"], args.json, "cooking shopping show")) return;
        return emit(await showShopping(args.dir), args.json);
      }
      if (sub === "have") {
        if (rejectUnknownFlags(args.flags, ["help"], args.json, "cooking shopping have")) return;
        const [food, grams] = rest;
        if (!food || grams === undefined) return failOutput(args.json, "Usage: cooking shopping have <foodIdOrName> <grams>");
        return emit(await setHave(food, Number(grams), args.dir), args.json);
      }
      if (sub === "add") {
        if (rejectUnknownFlags(args.flags, ["name", "qty", "category", "keeps", "today", "help"], args.json, "cooking shopping add")) return;
        const todayFlag = boolFlag(args.flags, "today");
        if (todayFlag.invalid) return failOutput(args.json, todayFlag.invalid);
        const name = rest.join(" ") || strFlag(args.flags, "name") || "";
        if (!name) return failOutput(args.json, "Usage: cooking shopping add <name> [--qty ...] [--category ...] [--keeps ...] [--today]");
        return emit(
          await addShoppingItem(
            {
              name,
              qty: strFlag(args.flags, "qty"),
              category: strFlag(args.flags, "category"),
              keeps: strFlag(args.flags, "keeps"),
              today: todayFlag.value,
            },
            args.dir,
          ),
          args.json,
        );
      }
      if (sub === "remove") {
        if (rejectUnknownFlags(args.flags, ["help"], args.json, "cooking shopping remove")) return;
        const name = rest.join(" ");
        if (!name) return failOutput(args.json, "Usage: cooking shopping remove <name>");
        return emit(await removeShoppingItem(name, args.dir), args.json);
      }
      if (sub === "replace") {
        if (rejectUnknownFlags(args.flags, ["qty", "help"], args.json, "cooking shopping replace")) return;
        const [from, to] = rest;
        if (!from || !to) return failOutput(args.json, "Usage: cooking shopping replace <from> <to> [--qty ...]");
        return emit(await replaceShoppingItem(from, to, strFlag(args.flags, "qty") ?? "", args.dir), args.json);
      }
      if (sub === "done") {
        if (rejectUnknownFlags(args.flags, ["help"], args.json, "cooking shopping done")) return;
        return emit(await markShoppingDone(args.dir), args.json);
      }
      return failOutput(args.json, `Unknown shopping subcommand "${sub}".`);
    }

    case "prep": {
      if (!sub || sub === "show") {
        if (rejectUnknownFlags(args.flags, ["session", "help"], args.json, "cooking prep show")) return;
        return emit(await showPrep(args.dir, Date.now(), strFlag(args.flags, "session")), args.json);
      }
      if (sub === "set-steps") {
        if (rejectUnknownFlags(args.flags, ["file", "session", "help"], args.json, "cooking prep set-steps")) return;
        return emit(
          await setPrepSteps(readJsonPayload(args.flags, rest[0]), args.dir, Date.now(), strFlag(args.flags, "session")),
          args.json,
        );
      }
      if (sub === "start") {
        if (rejectUnknownFlags(args.flags, ["session", "help"], args.json, "cooking prep start")) return;
        return emit(await startPrep(args.dir, Date.now(), strFlag(args.flags, "session")), args.json);
      }
      if (sub === "event") {
        if (rejectUnknownFlags(args.flags, ["session", "help"], args.json, "cooking prep event")) return;
        const [stepRef, kind, mins] = rest;
        if (!stepRef || (kind !== "started" && kind !== "done" && kind !== "more")) {
          return failOutput(args.json, "Usage: cooking prep event <stepNumOrId> started|done|more [minutes] [--session <id>]");
        }
        return emit(
          await prepEvent(
            stepRef,
            kind,
            mins !== undefined ? Number(mins) : undefined,
            args.dir,
            Date.now(),
            strFlag(args.flags, "session"),
          ),
          args.json,
        );
      }
      if (sub === "status") {
        if (rejectUnknownFlags(args.flags, ["session", "help"], args.json, "cooking prep status")) return;
        return emit(await prepStatus(args.dir, Date.now(), strFlag(args.flags, "session")), args.json);
      }
      if (sub === "done") {
        if (rejectUnknownFlags(args.flags, ["session", "help"], args.json, "cooking prep done")) return;
        return emit(await finishPrep(args.dir, Date.now(), strFlag(args.flags, "session")), args.json);
      }
      return failOutput(args.json, `Unknown prep subcommand "${sub}".`);
    }

    case "component": {
      if (sub === "sauces") {
        if (rejectUnknownFlags(args.flags, ["help"], args.json, "cooking component sauces")) return;
        return emit(await listComponentSauces(args.dir), args.json);
      }
      if (sub === "sauce-add") {
        if (
          rejectUnknownFlags(
            args.flags,
            [
              "kcal",
              "sodium",
              "fat",
              "carbs",
              "protein",
              "serving",
              "per-serving",
              "perServing",
              "id",
              "note",
              "name-en",
              "nameEn",
              "have",
              "help",
            ],
            args.json,
            "cooking component sauce-add",
          )
        ) {
          return;
        }
        const name = rest[0]?.trim();
        const kcal = numFlag(args.flags, "kcal");
        const sodium = numFlag(args.flags, "sodium");
        if (!name || kcal === undefined || sodium === undefined) {
          return failOutput(
            args.json,
            "Usage: cooking component sauce-add <name> --kcal <n> --sodium <mg> [--fat <g>] [--carbs <g>] [--protein <g>] [--serving <g>] [--per-serving] [--id <id>] [--note <text>] [--have [grams]]",
          );
        }
        const perServingFlag =
          args.flags["per-serving"] !== undefined
            ? boolFlag(args.flags, "per-serving")
            : boolFlag(args.flags, "perServing");
        if (perServingFlag.invalid) return failOutput(args.json, perServingFlag.invalid);
        let haveGrams: number | boolean | undefined;
        const rawHave = args.flags.have;
        if (rawHave === true) {
          if (rest[1] !== undefined && /^\d+(\.\d+)?$/.test(rest[1])) {
            haveGrams = Number(rest[1]);
          } else {
            haveGrams = true;
          }
        } else if (typeof rawHave === "string") {
          if (rawHave === "true") haveGrams = true;
          else if (rawHave === "false") haveGrams = false;
          else {
            const parsed = Number(rawHave);
            if (!Number.isFinite(parsed) || parsed < 0) {
              return failOutput(args.json, `Invalid --have value "${rawHave}". Expected grams >= 0.`);
            }
            haveGrams = parsed > 0 ? parsed : false;
          }
        }
        return emit(
          await addComponentSauce(
            {
              name,
              ...(strFlag(args.flags, "name-en") ?? strFlag(args.flags, "nameEn")
                ? { nameEn: strFlag(args.flags, "name-en") ?? strFlag(args.flags, "nameEn") }
                : {}),
              ...(strFlag(args.flags, "id") ? { id: strFlag(args.flags, "id") } : {}),
              servingG: numFlag(args.flags, "serving"),
              perServing: perServingFlag.value,
              kcal,
              protein: numFlag(args.flags, "protein"),
              fat: numFlag(args.flags, "fat"),
              carbs: numFlag(args.flags, "carbs"),
              sodium,
              ...(strFlag(args.flags, "note") ? { note: strFlag(args.flags, "note") } : {}),
              ...(haveGrams !== undefined ? { haveGrams } : {}),
            },
            args.dir,
          ),
          args.json,
        );
      }
      if (sub === "sauce-remove") {
        if (rejectUnknownFlags(args.flags, ["help"], args.json, "cooking component sauce-remove")) return;
        const idOrName = rest.join(" ").trim();
        if (!idOrName) {
          return failOutput(args.json, "Usage: cooking component sauce-remove <id-or-name>");
        }
        return emit(await removeComponentSauce(idOrName, args.dir), args.json);
      }
      if (sub === "foods") {
        if (rejectUnknownFlags(args.flags, ["kind", "batch", "fresh", "help"], args.json, "cooking component foods")) return;
        const bFlag = boolFlag(args.flags, "batch");
        const fFlag = boolFlag(args.flags, "fresh");
        if (bFlag.invalid) return failOutput(args.json, bFlag.invalid);
        if (fFlag.invalid) return failOutput(args.json, fFlag.invalid);
        const batchable = bFlag.value ? true : fFlag.value ? false : undefined;
        return emit(
          await listComponentFoods({ kind: strFlag(args.flags, "kind"), batchable }, args.dir),
          args.json,
        );
      }
      if (sub === "propose") {
        if (rejectUnknownFlags(args.flags, ["file", "help"], args.json, "cooking component propose")) return;
        return emit(await proposeComponentDraft(readJsonPayload(args.flags, rest[0]), args.dir), args.json);
      }
      if (sub === "apply") {
        if (rejectUnknownFlags(args.flags, ["draft-id", "draftId", "help"], args.json, "cooking component apply")) return;
        return emit(
          await applyDraft(args.dir, Date.now(), {
            expectedMode: "component",
            draftId: strFlag(args.flags, "draft-id") ?? strFlag(args.flags, "draftId"),
          }),
          args.json,
        );
      }
      if (!sub || sub === "auto") {
        if (rejectUnknownFlags(args.flags, COMPONENT_AUTO_FLAGS, args.json, "cooking component auto")) return;
        const applyFlag = boolFlag(args.flags, "apply");
        const dryRunFlag = args.flags["dry-run"] !== undefined ? boolFlag(args.flags, "dry-run") : boolFlag(args.flags, "dryRun");
        if (applyFlag.invalid) return failOutput(args.json, applyFlag.invalid);
        if (dryRunFlag.invalid) return failOutput(args.json, dryRunFlag.invalid);

        const rawPairs = listFlag(args.flags, "raw");
        const raw: Record<string, number> = {};
        for (const pair of rawPairs ?? []) {
          const [food, gStr] = pair.split(/[:=]/);
          const g = Number(gStr);
          if (food?.trim() && Number.isFinite(g) && g > 0) raw[food.trim()] = g;
        }
        const rawMeals = listFlag(args.flags, "meals");
        let meals: ComponentMealSlot[] | undefined;
        if (rawMeals !== undefined) {
          const validSet = new Set<string>(ALL_COMPONENT_MEALS);
          const invalid = rawMeals.filter((m) => !validSet.has(m));
          if (rawMeals.length === 0 || invalid.length > 0) {
            return failOutput(
              args.json,
              `Invalid --meals value${invalid.length ? ` (${invalid.join(", ")})` : ""}. Allowed: ${ALL_COMPONENT_MEALS.join(", ")}.`,
            );
          }
          meals = [...new Set(rawMeals)] as ComponentMealSlot[];
        }
        const proteinsFlag = listFlag(args.flags, "proteins");
        const onlyProteinsFlag = listFlag(args.flags, "only-proteins") ?? listFlag(args.flags, "onlyProteins");
        const mergedOnlyProteins =
          proteinsFlag || onlyProteinsFlag
            ? [...new Set([...(onlyProteinsFlag ?? []), ...(proteinsFlag ?? [])])]
            : undefined;
        const prepPart = strFlag(args.flags, "prep-part") ?? strFlag(args.flags, "prepPart");
        const prepPart2 = strFlag(args.flags, "prep-part-2") ?? strFlag(args.flags, "prepPart2");
        return emit(
          await autoComponentDraft(
            {
              days: numFlag(args.flags, "days"),
              ...(meals ? { meals } : {}),
              start: numFlag(args.flags, "start"),
              sessions: numFlag(args.flags, "sessions"),
              prepDay: numFlag(args.flags, "prep-day") ?? numFlag(args.flags, "prepDay"),
              ...(prepPart === "morning" || prepPart === "afternoon" || prepPart === "evening" ? { prepPart } : {}),
              prepDay2: numFlag(args.flags, "prep-day-2") ?? numFlag(args.flags, "prepDay2"),
              ...(prepPart2 === "morning" || prepPart2 === "afternoon" || prepPart2 === "evening" ? { prepPart2 } : {}),
              exclude: listFlag(args.flags, "exclude"),
              ...(mergedOnlyProteins ? { onlyProteins: mergedOnlyProteins } : {}),
              preferProteins: listFlag(args.flags, "prefer-proteins") ?? listFlag(args.flags, "preferProteins"),
              requireProteins: listFlag(args.flags, "require-proteins") ?? listFlag(args.flags, "requireProteins"),
              maxConsecutive: numFlag(args.flags, "max-consecutive") ?? numFlag(args.flags, "maxConsecutive"),
              maxPerProtein: numFlag(args.flags, "max-per-protein") ?? numFlag(args.flags, "maxPerProtein"),
              maxBatchProteins: numFlag(args.flags, "max-batch-proteins") ?? numFlag(args.flags, "maxBatchProteins"),
              top: numFlag(args.flags, "top"),
              dryRun: dryRunFlag.value,
              staples: listFlag(args.flags, "staples"),
              vegs: listFlag(args.flags, "vegs"),
              sauces: listFlag(args.flags, "sauces"),
              ...(Object.keys(raw).length ? { raw } : {}),
              useInventory: args.flags.inventory !== false,
              apply: applyFlag.value,
            },
            args.dir,
          ),
          args.json,
        );
      }
      return failOutput(args.json, `Unknown component subcommand "${sub}". Use: auto, propose, apply, sauces, sauce-add, sauce-remove, foods.`);
    }

    case "usda": {
      if (!sub) {
        if (args.flags.help) {
          const res = runUsdaCommand(["--help"]);
          if (!res.ok) return failOutput(args.json, res.error || "USDA command failed");
          return printOutput(args.json, { output: res.output }, res.output);
        }
        return failOutput(args.json, "Usage: cooking usda search|portions|analyze|day|shop|targets ...");
      }
      const rawArgs = [sub, ...rest];
      for (const [k, v] of Object.entries(args.flags)) {
        if (k === "file") continue;
        if (v === true) rawArgs.push(`--${k}`);
        else rawArgs.push(`--${k}`, String(v));
      }
      let stdinText: string | undefined;
      if (!args.flags.help && (args.flags.file || rest[0] === "-")) {
        stdinText = readInputText(args.flags, rest[0]);
        if (sub === "analyze" && args.flags.file && rest[0] !== "-") rawArgs.push("-");
      }
      const res = runUsdaCommand(rawArgs, stdinText);
      if (!res.ok) return failOutput(args.json, res.error || "USDA command failed");
      return printOutput(args.json, { output: res.output }, res.output);
    }

    default:
      return failOutput(args.json, `Unknown cooking command "${group}". Run \`health-partner cooking help\`.`);
  }
}

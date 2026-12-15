import { readFileSync } from "node:fs";
import { failOutput, printOutput } from "../shared/format";
import { dataDir } from "../shared/store";
import {
  addShoppingItem,
  addUserDish,
  applyDraft,
  autoComponentDraft,
  finishPrep,
  listComponentFoods,
  listComponentSauces,
  listDishes,
  logWeight,
  markShoppingDone,
  prepEvent,
  prepStatus,
  proposeComponentDraft,
  proposeDraft,
  rateDish,
  recordDeviation,
  removeShoppingItem,
  removeUserDishById,
  replaceShoppingItem,
  searchFoods,
  setBatchRaw,
  setHave,
  setPrepSteps,
  showDish,
  showDraft,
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
import { runUsdaCommand } from "./usda";

export interface ParsedArgs {
  positional: string[];
  flags: Record<string, string | boolean>;
  json: boolean;
  dir: string;
}

export function parseCliArgs(argv: readonly string[]): ParsedArgs {
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};
  let json = false;
  let dir = dataDir();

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
    if (tok.startsWith("--")) {
      const eq = tok.indexOf("=");
      if (eq !== -1) {
        const k = tok.slice(2, eq);
        const v = tok.slice(eq + 1);
        if (k === "json") json = v !== "false";
        else if (k === "dir") dir = v;
        else flags[k] = v;
      } else {
        const k = tok.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith("--")) {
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
  return { positional, flags, json, dir };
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
  --cook-slots "0:evening,4:afternoon"
  --dislikes <comma list>
  --unavailable <comma list>
  --oil <cooking oil foodId or none>
  --effort simple|homestyle
  --region CN|other
  --file <profile.json> | -
`;

export const COOKING_HELP = `Cooking commands (under \`health-partner cooking\`):
  profile show | set [--file <json> | --people N --kitchen ... --dislikes ... --unavailable ... --oil ... --boxes true|false --burners N --cook-slots "0:evening"]
  foods search <query>
  dishes list [--role main|breakfast|staple|side] [--cuisine <name>] [--query <text>] [--all]
  dishes show <dishId>
  dishes add --file <dish.json> | -
  dishes remove <dishId>
  dishes rate <dishId> up|down [--note "..."]
  draft propose --file <draft.json> | -
  draft show
  draft apply
  component auto [--days 1..3] [--start 0|1] [--prep-day N] [--prep-part morning|afternoon|evening] [--proteins ...] [--staples ...] [--vegs ...] [--sauces ...] [--raw "food:grams,..."] [--apply]
  component propose --file <component-draft.json> | -
  component apply
  component sauces
  component foods [--kind protein|staple|veg] [--batch|--fresh]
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
  prep show
  prep set-steps --file <steps.json> | -
  prep start
  prep event <stepNumOrId> started|done|more [minutes]
  prep status
  prep done
  usda search|portions|analyze|day|shop|targets ... (offline USDA FoodData Central engine; pass --help after subcommand)
`;

export async function runProfileCommand(args: ParsedArgs): Promise<void> {
  const [sub, ...rest] = args.positional;
  if (args.flags.help || sub === "help") {
    printOutput(args.json, { help: PROFILE_HELP }, PROFILE_HELP);
    return;
  }
  if (!sub || sub === "show") {
    emit(await showProfile(args.dir), args.json);
    return;
  }
  if (sub === "set") {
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
    const kg = Number(rest[0] ?? numFlag(args.flags, "kg"));
    const note = strFlag(args.flags, "note");
    emit(await logWeight(kg, note, args.dir), args.json);
    return;
  }
  failOutput(args.json, `Unknown profile subcommand "${sub}". Use: show, set, weight.`);
}

export async function runCookingCommand(args: ParsedArgs): Promise<void> {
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
      if (!sub || sub === "show") return emit(await showProfile(args.dir), args.json);
      if (sub === "set") {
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
      if (sub === "search") return emit(await searchFoods(rest.join(" "), args.dir), args.json);
      return failOutput(args.json, `Unknown foods subcommand "${sub}". Use: search <query>.`);
    }

    case "dishes": {
      if (!sub || sub === "list") {
        return emit(
          await listDishes(
            {
              role: strFlag(args.flags, "role"),
              cuisine: strFlag(args.flags, "cuisine"),
              query: strFlag(args.flags, "query"),
              all: Boolean(args.flags.all),
            },
            args.dir,
          ),
          args.json,
        );
      }
      if (sub === "show") {
        if (!rest[0]) return failOutput(args.json, "Usage: cooking dishes show <dishId>");
        return emit(await showDish(rest[0], args.dir), args.json);
      }
      if (sub === "add") {
        return emit(await addUserDish(readJsonPayload(args.flags, rest[0]), args.dir), args.json);
      }
      if (sub === "remove") {
        if (!rest[0]) return failOutput(args.json, "Usage: cooking dishes remove <dishId>");
        return emit(await removeUserDishById(rest[0], args.dir), args.json);
      }
      if (sub === "rate") {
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
        return emit(await proposeDraft(readJsonPayload(args.flags, rest[0]), args.dir), args.json);
      }
      if (!sub || sub === "show") return emit(await showDraft(args.dir), args.json);
      if (sub === "apply") return emit(await applyDraft(args.dir), args.json);
      return failOutput(args.json, `Unknown draft subcommand "${sub}".`);
    }

    case "plan": {
      if (!sub || sub === "show") return emit(await showPlan({ day: strFlag(args.flags, "day") }, args.dir), args.json);
      if (sub === "tonight") return emit(await tonightReminders(args.dir), args.json);
      if (sub === "set-raw") {
        const [batchId, gramsStr] = rest;
        if (!batchId || !gramsStr) return failOutput(args.json, "Usage: cooking plan set-raw <batchId> <grams> [--have]");
        return emit(await setBatchRaw(batchId, Number(gramsStr), { setHave: Boolean(args.flags.have) }, args.dir), args.json);
      }
      if (sub === "deviate") {
        const day = strFlag(args.flags, "day") ?? rest[0] ?? "";
        const meal = strFlag(args.flags, "meal") ?? rest[1] ?? "";
        const became = strFlag(args.flags, "became") ?? rest[2] ?? "";
        const place = strFlag(args.flags, "place");
        const said = strFlag(args.flags, "said") ?? "";
        return emit(await recordDeviation({ day, meal, became, place, said }, args.dir), args.json);
      }
      if (sub === "undo") return emit(await undoPlan(args.dir), args.json);
      return failOutput(args.json, `Unknown plan subcommand "${sub}".`);
    }

    case "shopping": {
      if (!sub || sub === "show") return emit(await showShopping(args.dir), args.json);
      if (sub === "have") {
        const [food, grams] = rest;
        if (!food || grams === undefined) return failOutput(args.json, "Usage: cooking shopping have <foodIdOrName> <grams>");
        return emit(await setHave(food, Number(grams), args.dir), args.json);
      }
      if (sub === "add") {
        const name = rest.join(" ") || strFlag(args.flags, "name") || "";
        if (!name) return failOutput(args.json, "Usage: cooking shopping add <name> [--qty ...] [--category ...] [--keeps ...] [--today]");
        return emit(
          await addShoppingItem(
            {
              name,
              qty: strFlag(args.flags, "qty"),
              category: strFlag(args.flags, "category"),
              keeps: strFlag(args.flags, "keeps"),
              today: Boolean(args.flags.today),
            },
            args.dir,
          ),
          args.json,
        );
      }
      if (sub === "remove") {
        const name = rest.join(" ");
        if (!name) return failOutput(args.json, "Usage: cooking shopping remove <name>");
        return emit(await removeShoppingItem(name, args.dir), args.json);
      }
      if (sub === "replace") {
        const [from, to] = rest;
        if (!from || !to) return failOutput(args.json, "Usage: cooking shopping replace <from> <to> [--qty ...]");
        return emit(await replaceShoppingItem(from, to, strFlag(args.flags, "qty") ?? "", args.dir), args.json);
      }
      if (sub === "done") return emit(await markShoppingDone(args.dir), args.json);
      return failOutput(args.json, `Unknown shopping subcommand "${sub}".`);
    }

    case "prep": {
      if (!sub || sub === "show") return emit(await showPrep(args.dir), args.json);
      if (sub === "set-steps") {
        return emit(await setPrepSteps(readJsonPayload(args.flags, rest[0]), args.dir), args.json);
      }
      if (sub === "start") return emit(await startPrep(args.dir), args.json);
      if (sub === "event") {
        const [stepRef, kind, mins] = rest;
        if (!stepRef || (kind !== "started" && kind !== "done" && kind !== "more")) {
          return failOutput(args.json, "Usage: cooking prep event <stepNumOrId> started|done|more [minutes]");
        }
        return emit(await prepEvent(stepRef, kind, mins !== undefined ? Number(mins) : undefined, args.dir), args.json);
      }
      if (sub === "status") return emit(await prepStatus(args.dir), args.json);
      if (sub === "done") return emit(await finishPrep(args.dir), args.json);
      return failOutput(args.json, `Unknown prep subcommand "${sub}".`);
    }

    case "component": {
      if (sub === "sauces") {
        return emit(await listComponentSauces(args.dir), args.json);
      }
      if (sub === "foods") {
        const batchable = args.flags.batch ? true : args.flags.fresh ? false : undefined;
        return emit(
          await listComponentFoods({ kind: strFlag(args.flags, "kind"), batchable }, args.dir),
          args.json,
        );
      }
      if (sub === "propose") {
        return emit(await proposeComponentDraft(readJsonPayload(args.flags, rest[0]), args.dir), args.json);
      }
      if (sub === "apply") {
        return emit(await applyDraft(args.dir), args.json);
      }
      if (!sub || sub === "auto") {
        const rawPairs = listFlag(args.flags, "raw");
        const raw: Record<string, number> = {};
        for (const pair of rawPairs ?? []) {
          const [food, gStr] = pair.split(/[:=]/);
          const g = Number(gStr);
          if (food?.trim() && Number.isFinite(g) && g > 0) raw[food.trim()] = g;
        }
        const prepPart = strFlag(args.flags, "prep-part") ?? strFlag(args.flags, "prepPart");
        return emit(
          await autoComponentDraft(
            {
              days: numFlag(args.flags, "days"),
              start: numFlag(args.flags, "start"),
              prepDay: numFlag(args.flags, "prep-day") ?? numFlag(args.flags, "prepDay"),
              ...(prepPart === "morning" || prepPart === "afternoon" || prepPart === "evening" ? { prepPart } : {}),
              proteins: listFlag(args.flags, "proteins"),
              staples: listFlag(args.flags, "staples"),
              vegs: listFlag(args.flags, "vegs"),
              sauces: listFlag(args.flags, "sauces"),
              ...(Object.keys(raw).length ? { raw } : {}),
              apply: Boolean(args.flags.apply),
            },
            args.dir,
          ),
          args.json,
        );
      }
      return failOutput(args.json, `Unknown component subcommand "${sub}". Use: auto, propose, apply, sauces, foods.`);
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

// Self-contained CLI router for Partner thin domains:
// status, review, intake, sleep, body, journal, db.
// Leaves src/cooking/cli.ts completely untouched.

import { readFileSync } from "node:fs";
import { addDays, localDate } from "../shared/day";
import { failOutput, printOutput } from "../shared/format";
import { isObject } from "../shared/json";
import { dataDir } from "../shared/store";
import {
  loadBodySummary,
  loadTrainingProfile,
  loadTrainingTrends,
  logCheckin,
  logMeasurement,
  logWorkout,
  saveTrainingProfile,
  type LogWorkoutInput,
} from "./body";
import { describePartnerSchema, runReadOnlyQuery } from "./db";
import { searchExercises } from "./exercises";
import {
  addFavorite,
  checkIntake,
  listFavorites,
  loadIntakeRange,
  logIntake,
  parseInlineItems,
  removeFavorite,
  sumMacros,
} from "./intake";
import { computeGuardrails, loadResolvedJournal, recordJournal, recordJournalOutcome } from "./journal";
import { round1 } from "./math";
import { getSleepSummary, ingestSleepNight, listSleepNights, type SleepNightInput } from "./sleep";
import { buildPartnerReview, buildPartnerStatus, formatPartnerReviewText, formatPartnerStatusText } from "./status";
import {
  BODY_MEASURE_SOURCES,
  EXPERIENCE_LEVELS,
  INTAKE_MODES,
  INTAKE_PRECISIONS,
  INTAKE_SLOTS,
  JOURNAL_ADHERENCES,
  JOURNAL_TRIGGERS,
  TRAINING_FOCUSES,
  WORKOUT_SOURCES,
  type BodyMeasureSource,
  type ExerciseEntryInput,
  type ExperienceLevel,
  type IntakeItemInput,
  type IntakeMode,
  type IntakePrecision,
  type IntakeSlot,
  type JournalAdherence,
  type JournalTrigger,
  type TrainingFocus,
  type WorkoutSource,
} from "./types";

export const PARTNER_HELP = `Partner (facts, measurement, SQLite ledger, training diagnostics & guardrails):
  status [--date YYYY-MM-DD]
  review [--days 7|90] [--date YYYY-MM-DD]

  intake check [--items "food:grams,..."] [--file <json|->] [--name <n>] [--kcal <n> --protein <g> --fat <g> --carbs <g> --sodium <mg>] [--precision measured|label|estimated] [--date YYYY-MM-DD]
  intake log   --slot breakfast|lunch|dinner|snack --mode assembly|onepot|cook|delivery|out|skip [--items "..."] [--file <json|->] [--name <n> --kcal <n> ...] [--precision ...] [--tags a,b] [--note "..."] [--deduct-inventory] [--date YYYY-MM-DD] [--time HH:MM]
  intake today [--date YYYY-MM-DD]
  intake fav list
  intake fav add --name <n> --mode <m> [--slot <s>] [--items "..."] [--file <json|->] [--tags a,b] [--note "..."]
  intake fav remove <id-or-name>

  sleep ingest [--file <json|->] [--date YYYY-MM-DD --duration <min> --bedtime HH:MM --waketime HH:MM --score <n> --hr <bpm> --hrv <ms> --resp <rpm> --snore <min> --debt <min> --source <s> --tags a,b --exclude-from-baseline --note "..."]
  sleep summary [--date YYYY-MM-DD]
  sleep list [--days 14] [--date YYYY-MM-DD]

  body workout [--file <json|->] [--summary "..."] [--duration <min>] [--rpe <1-10>] [--source voice|apple_health|manual|other] [--external-id <id>] [--hr <bpm>] [--kcal <n>] [--tags a,b] [--note "..."] [--date YYYY-MM-DD]
  body profile [show | set [--equipment a,b] [--session-minutes <n>] [--level novice|intermediate|advanced] [--focus hypertrophy|strength|general_fitness|fat_loss_retention|endurance] [--constraints a,b] [--notes "..."]]
  body exercises [--query <q>] [--pattern <p>] [--modality strength|cardio|mobility|sport]
  body trends [--group-by week|month] [--days 90] [--exercise <id-or-name>] [--date YYYY-MM-DD]
  body checkin [--energy <1-5>] [--soreness <1-5>] [--mood "..."] [--tags a,b] [--note "..."] [--date YYYY-MM-DD]
  body measure --source dexa|tape|lab|scale|other [--weight <kg>] [--smm <kg>] [--bf <pct>] [--visceral <n>] [--waist <cm>] [--shoulder <cm>] [--chest <cm>] [--arm <cm>] [--rhr <bpm>] [--labs '{"ldl":95}'] [--note "..."] [--date YYYY-MM-DD]
  body summary [--days 90] [--date YYYY-MM-DD]

  journal record --trigger morning_brief|lunch_nudge|dinner_nudge|bedtime_nudge|anomaly_ask|reactive|review --action "..." [--proactive|--no-proactive] [--state-json '{}'] [--state-file <path>] [--tags a,b] [--note "..."] [--date YYYY-MM-DD]
  journal outcome <refId> --adherence followed|adapted|skipped|ignored [--note "..."] [--metrics '{}'] [--date YYYY-MM-DD]
  journal list [--days 7] [--date YYYY-MM-DD]
  journal guardrails [--date YYYY-MM-DD]

  db schema
  db query [<sql>] [--file <sql|->] [--limit <n>]`;

export const PARTNER_AREAS = new Set(["status", "review", "intake", "sleep", "body", "journal", "db"]);

interface ParsedPartnerArgs {
  positional: string[];
  flags: Record<string, string | boolean>;
  json: boolean;
  dir: string;
}

const PARTNER_BOOL_FLAGS = new Set([
  "json",
  "help",
  "deduct-inventory",
  "deductInventory",
  "exclude-from-baseline",
  "excludeFromBaseline",
  "proactive",
]);

function parseArgs(argv: readonly string[]): ParsedPartnerArgs {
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
        else flags[k] = v;
      } else {
        const k = tok.slice(2);
        const next = argv[i + 1];
        if (PARTNER_BOOL_FLAGS.has(k)) {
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
  return { positional, flags, json, dir };
}

function strFlag(flags: Record<string, string | boolean>, ...names: string[]): string | undefined {
  for (const n of names) {
    const v = flags[n];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return undefined;
}

function numFlag(flags: Record<string, string | boolean>, ...names: string[]): number | undefined {
  const raw = strFlag(flags, ...names);
  if (raw === undefined) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

function boolFlag(flags: Record<string, string | boolean>, ...names: string[]): boolean | undefined {
  for (const n of names) {
    const v = flags[n];
    if (v === undefined) continue;
    if (v === true || v === "true" || v === "1" || v === "yes") return true;
    if (v === false || v === "false" || v === "0" || v === "no") return false;
  }
  return undefined;
}

function listFlag(flags: Record<string, string | boolean>, ...names: string[]): string[] | undefined {
  const raw = strFlag(flags, ...names);
  if (raw === undefined) return undefined;
  return raw
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function readTextPayload(fileArg: string): string {
  return fileArg === "-" ? readFileSync(0, "utf8") : readFileSync(fileArg, "utf8");
}

function readJsonPayload(fileArg: string): unknown {
  return JSON.parse(readTextPayload(fileArg)) as unknown;
}

function readItemsFromFlags(flags: Record<string, string | boolean>): IntakeItemInput[] {
  const items: IntakeItemInput[] = [];
  const fileArg = strFlag(flags, "file");
  if (fileArg) {
    const parsed = readJsonPayload(fileArg);
    if (Array.isArray(parsed)) {
      items.push(...(parsed as IntakeItemInput[]));
    } else if (isObject(parsed) && Array.isArray(parsed.items)) {
      items.push(...(parsed.items as IntakeItemInput[]));
    } else if (isObject(parsed)) {
      items.push(parsed as unknown as IntakeItemInput);
    }
  }
  const inline = strFlag(flags, "items");
  if (inline) items.push(...parseInlineItems(inline));

  const directKcal = numFlag(flags, "kcal");
  const directProtein = numFlag(flags, "protein");
  const directFat = numFlag(flags, "fat");
  const directCarbs = numFlag(flags, "carbs");
  const directSodium = numFlag(flags, "sodium");
  if (
    directKcal !== undefined ||
    directProtein !== undefined ||
    directFat !== undefined ||
    directCarbs !== undefined ||
    directSodium !== undefined
  ) {
    items.push({
      name: strFlag(flags, "name") ?? "item",
      ...(numFlag(flags, "grams") !== undefined ? { grams: numFlag(flags, "grams") } : {}),
      kcal: directKcal ?? 0,
      protein: directProtein ?? 0,
      fat: directFat ?? 0,
      carbs: directCarbs ?? 0,
      sodium: directSodium ?? 0,
    });
  }
  return items;
}

function assertEnum<T extends string>(val: string | undefined, allowed: readonly T[]): T | null {
  if (!val || !(allowed as readonly string[]).includes(val)) return null;
  return val as T;
}

export async function runPartnerCommand(argv: readonly string[]): Promise<void> {
  const parsed = parseArgs(argv);
  const [area, sub, sub2, ...rest] = parsed.positional;
  const { flags, json, dir } = parsed;

  if (flags.help && !sub) {
    return printOutput(json, { help: PARTNER_HELP }, PARTNER_HELP);
  }

  const date = strFlag(flags, "date") ?? localDate();

  switch (area) {
    case "status": {
      const s = await buildPartnerStatus(dir, date);
      return printOutput(json, s, formatPartnerStatusText(s));
    }

    case "review": {
      const days = numFlag(flags, "days") ?? 7;
      const r = await buildPartnerReview(dir, days, date);
      return printOutput(json, r, formatPartnerReviewText(r));
    }

    case "intake": {
      if (sub === "check") {
        const items = readItemsFromFlags(flags);
        const precisionRaw = strFlag(flags, "precision");
        const precision = precisionRaw
          ? assertEnum<IntakePrecision>(precisionRaw, INTAKE_PRECISIONS) ?? undefined
          : undefined;
        if (precisionRaw && !precision) {
          failOutput(json, `Invalid --precision "${precisionRaw}". Allowed: ${INTAKE_PRECISIONS.join(", ")}.`);
        }
        const res = await checkIntake({ date, items, precision }, dir);
        const textLines = [
          `Check ${res.date} (${res.todayTargets ? `${res.todayTargets.kind}[${res.todayTargets.trainingDaySource ?? "schedule"}]` : "no targets"}): candidate ${res.candidateTotals.kcal} kcal / ${res.candidateTotals.protein}g P / ${res.candidateTotals.fat}g F / ${res.candidateTotals.carbs}g C / ${res.candidateTotals.sodium}mg Na`,
          `Projected today: ${res.projectedToday.kcal} kcal / ${res.projectedToday.protein}g P / ${res.projectedToday.sodium}mg Na` +
            (res.todayTargets
              ? ` | left: ${res.remainingAfter.kcal} kcal, ${res.remainingAfter.protein}g P, ${res.remainingAfter.sodiumRemaining}mg Na`
              : ""),
        ];
        if (res.sodiumOverCap) textLines.push("WARNING: sodium exceeds 2000mg cap.");
        if (res.dislikesHit.length > 0) textLines.push(`WARNING: dislikes hit: ${res.dislikesHit.join(", ")}`);
        if (res.unresolved.length > 0) textLines.push(`Unresolved: ${res.unresolved.join(", ")}`);
        return printOutput(json, res, textLines.join("\n"));
      }

      if (sub === "log") {
        const slot = assertEnum<IntakeSlot>(strFlag(flags, "slot"), INTAKE_SLOTS);
        if (!slot) failOutput(json, `Missing/invalid --slot. Allowed: ${INTAKE_SLOTS.join(", ")}.`);
        const mode = assertEnum<IntakeMode>(strFlag(flags, "mode"), INTAKE_MODES);
        if (!mode) failOutput(json, `Missing/invalid --mode. Allowed: ${INTAKE_MODES.join(", ")}.`);
        const precisionRaw = strFlag(flags, "precision");
        const precision = precisionRaw
          ? assertEnum<IntakePrecision>(precisionRaw, INTAKE_PRECISIONS) ?? undefined
          : undefined;
        if (precisionRaw && !precision) {
          failOutput(json, `Invalid --precision "${precisionRaw}". Allowed: ${INTAKE_PRECISIONS.join(", ")}.`);
        }
        const items = readItemsFromFlags(flags);
        const res = await logIntake(
          {
            date,
            time: strFlag(flags, "time"),
            slot,
            mode,
            precision,
            items,
            tags: listFlag(flags, "tags"),
            note: strFlag(flags, "note"),
            deductInventory: boolFlag(flags, "deduct-inventory", "deductInventory") ?? false,
          },
          dir,
        );
        const lines = [
          `Logged ${res.entry.slot} (${res.entry.mode}, ${res.entry.precision}): ${res.entry.totals.kcal} kcal / ${res.entry.totals.protein}g P / ${res.entry.totals.sodium}mg Na`,
        ];
        if (res.deducted.length > 0) {
          lines.push(
            `Inventory deducted: ${res.deducted.map((d) => `${d.foodId} -${d.deductedGrams}g (left ${d.remainingGrams}g)`).join(", ")}`,
          );
        }
        if (res.unresolved.length > 0) lines.push(`Unresolved: ${res.unresolved.join(", ")}`);
        return printOutput(json, res, lines.join("\n"));
      }

      if (sub === "today") {
        const entries = await loadIntakeRange(date, date, dir);
        const totals = sumMacros(entries.map((e) => e.totals));
        const text =
          entries.length === 0
            ? `No intake logged for ${date}.`
            : `${date}: ${totals.kcal} kcal / ${totals.protein}g P / ${totals.sodium}mg Na (${entries.length} entries)\n` +
              entries
                .map(
                  (e) =>
                    `- ${e.slot} [${e.mode}/${e.precision}] ${e.totals.kcal} kcal, ${e.totals.protein}g P, ${e.totals.sodium}mg Na${e.note ? ` — ${e.note}` : ""}`,
                )
                .join("\n");
        return printOutput(json, { date, totals, entries }, text);
      }

      if (sub === "fav") {
        if (sub2 === "list" || !sub2) {
          const items = await listFavorites(dir);
          const text =
            items.length === 0
              ? "No favorite meals saved."
              : items.map((f) => `- ${f.name} [${f.mode}] ${f.totals.kcal} kcal / ${f.totals.protein}g P (used ${f.usedCount}x)`).join("\n");
          return printOutput(json, { count: items.length, items }, text);
        }
        if (sub2 === "add") {
          const name = strFlag(flags, "name");
          if (!name) failOutput(json, "Missing --name for intake fav add.");
          const mode = assertEnum<IntakeMode>(strFlag(flags, "mode") ?? "assembly", INTAKE_MODES);
          if (!mode) failOutput(json, `Invalid --mode. Allowed: ${INTAKE_MODES.join(", ")}.`);
          const slotRaw = strFlag(flags, "slot");
          const slot = slotRaw ? assertEnum<IntakeSlot>(slotRaw, INTAKE_SLOTS) ?? undefined : undefined;
          const res = await addFavorite(
            {
              name,
              slot,
              mode,
              items: readItemsFromFlags(flags),
              tags: listFlag(flags, "tags"),
              note: strFlag(flags, "note"),
            },
            dir,
          );
          return printOutput(
            json,
            res,
            `Saved favorite "${res.favorite.name}" (${res.favorite.totals.kcal} kcal / ${res.favorite.totals.protein}g P).`,
          );
        }
        if (sub2 === "remove") {
          const target = rest.join(" ").trim() || strFlag(flags, "id", "name");
          if (!target) failOutput(json, "Usage: health-partner intake fav remove <id-or-name>");
          const removed = await removeFavorite(target, dir);
          if (!removed) failOutput(json, `Favorite "${target}" not found.`);
          return printOutput(json, { ok: true, removed }, `Removed favorite "${removed.name}".`);
        }
        return failOutput(json, `Unknown intake fav subcommand "${sub2}". Use: list, add, remove.`);
      }

      return failOutput(json, `Unknown intake subcommand "${sub ?? ""}". Use: check, log, today, fav.`);
    }

    case "sleep": {
      if (sub === "ingest") {
        let payload: SleepNightInput;
        const fileArg = strFlag(flags, "file");
        if (fileArg) {
          const raw = readJsonPayload(fileArg);
          if (!isObject(raw)) failOutput(json, "sleep ingest --file must contain a JSON object.");
          payload = {
            date: typeof raw.date === "string" ? raw.date : date,
            durationMin: Number(raw.durationMin),
            ...(typeof raw.bedtime === "string" ? { bedtime: raw.bedtime } : {}),
            ...(typeof raw.waketime === "string" ? { waketime: raw.waketime } : {}),
            ...(typeof raw.score === "number" ? { score: raw.score } : {}),
            ...(typeof raw.hrBpm === "number" ? { hrBpm: raw.hrBpm } : {}),
            ...(typeof raw.hrvMs === "number" ? { hrvMs: raw.hrvMs } : {}),
            ...(typeof raw.respRate === "number" ? { respRate: raw.respRate } : {}),
            ...(typeof raw.snoreMin === "number" ? { snoreMin: raw.snoreMin } : {}),
            ...(typeof raw.sleepDebtMin === "number" ? { sleepDebtMin: raw.sleepDebtMin } : {}),
            ...(isObject(raw.stages) ? { stages: raw.stages as SleepNightInput["stages"] } : {}),
            ...(typeof raw.source === "string" ? { source: raw.source } : {}),
            ...(Array.isArray(raw.tags)
              ? { tags: raw.tags.filter((x): x is string => typeof x === "string") }
              : {}),
            ...(raw.excludeFromBaseline === true ? { excludeFromBaseline: true } : {}),
            ...(typeof raw.note === "string" ? { note: raw.note } : {}),
          };
        } else {
          const durationMin = numFlag(flags, "duration", "durationMin");
          if (durationMin === undefined) failOutput(json, "Missing --duration <min> (or --file <json|->).");
          payload = {
            date,
            durationMin,
            bedtime: strFlag(flags, "bedtime"),
            waketime: strFlag(flags, "waketime"),
            score: numFlag(flags, "score"),
            hrBpm: numFlag(flags, "hr", "hrBpm"),
            hrvMs: numFlag(flags, "hrv", "hrvMs"),
            respRate: numFlag(flags, "resp", "respRate"),
            snoreMin: numFlag(flags, "snore", "snoreMin"),
            sleepDebtMin: numFlag(flags, "debt", "sleepDebtMin"),
            source: strFlag(flags, "source"),
            tags: listFlag(flags, "tags"),
            excludeFromBaseline: boolFlag(flags, "exclude-from-baseline", "excludeFromBaseline"),
            note: strFlag(flags, "note"),
          };
        }
        const res = await ingestSleepNight(payload, dir);
        return printOutput(
          json,
          res,
          `Ingested sleep ${res.night.date}: ${round1(res.night.durationMin / 60)}h, HR ${res.night.hrBpm ?? "-"}, HRV ${res.night.hrvMs ?? "-"}, debt ${res.night.sleepDebtMin ?? 0}m${res.summary.calibrating ? " (calibrating)" : ""}`,
        );
      }

      if (sub === "summary" || !sub) {
        const summary = await getSleepSummary(date, dir);
        const text = !summary.latestNight
          ? "No sleep nights logged yet."
          : `Sleep ${summary.latestNight.date}${summary.calibrating ? " (calibrating)" : ""}: ${round1(summary.latestNight.durationMin / 60)}h, HR ${summary.latestNight.hrBpm ?? "-"} (base ${summary.baseline.hrBpm?.median ?? "-"}), HRV ${summary.latestNight.hrvMs ?? "-"} (base ${summary.baseline.hrvMs?.median ?? "-"}), 7d debt ${summary.rolling7d.cumulativeDebtMin}m`;
        return printOutput(json, summary, text);
      }

      if (sub === "list") {
        const days = numFlag(flags, "days") ?? 14;
        const nights = await listSleepNights(days, date, dir);
        const text =
          nights.length === 0
            ? "No sleep nights in range."
            : nights
                .map(
                  (n) =>
                    `${n.date}: ${round1(n.durationMin / 60)}h, bed ${n.bedtime ?? "-"}, HR ${n.hrBpm ?? "-"}, HRV ${n.hrvMs ?? "-"}, debt ${n.sleepDebtMin ?? 0}m`,
                )
                .join("\n");
        return printOutput(json, { count: nights.length, nights }, text);
      }

      return failOutput(json, `Unknown sleep subcommand "${sub}". Use: ingest, summary, list.`);
    }

    case "body": {
      if (sub === "workout") {
        let payload: LogWorkoutInput;
        const fileArg = strFlag(flags, "file");
        const flagSourceRaw = strFlag(flags, "source");
        const flagSource = flagSourceRaw
          ? assertEnum<WorkoutSource>(flagSourceRaw, WORKOUT_SOURCES) ?? undefined
          : undefined;
        if (flagSourceRaw && !flagSource) {
          failOutput(json, `Invalid --source "${flagSourceRaw}". Allowed: ${WORKOUT_SOURCES.join(", ")}.`);
        }

        if (fileArg) {
          const raw = readJsonPayload(fileArg);
          if (!isObject(raw)) failOutput(json, "body workout --file must contain a JSON object.");
          const rawSource = typeof raw.source === "string" ? raw.source : undefined;
          const resolvedSource = rawSource
            ? assertEnum<WorkoutSource>(rawSource, WORKOUT_SOURCES) ?? undefined
            : flagSource;
          if (rawSource && !resolvedSource) {
            failOutput(json, `Invalid source "${rawSource}". Allowed: ${WORKOUT_SOURCES.join(", ")}.`);
          }
          payload = {
            date: strFlag(flags, "date") ?? (typeof raw.date === "string" ? raw.date : date),
            summary: strFlag(flags, "summary") ?? (typeof raw.summary === "string" ? raw.summary : undefined),
            durationMin: numFlag(flags, "duration", "durationMin") ?? (typeof raw.durationMin === "number" ? raw.durationMin : undefined),
            rpe: numFlag(flags, "rpe") ?? (typeof raw.rpe === "number" ? raw.rpe : undefined),
            source: resolvedSource,
            externalId: strFlag(flags, "external-id", "externalId") ?? (typeof raw.externalId === "string" ? raw.externalId : undefined),
            avgHrBpm: numFlag(flags, "hr", "avgHrBpm") ?? (typeof raw.avgHrBpm === "number" ? raw.avgHrBpm : undefined),
            reportedKcal: numFlag(flags, "kcal", "reportedKcal") ?? (typeof raw.reportedKcal === "number" ? raw.reportedKcal : undefined),
            tags:
              listFlag(flags, "tags") ??
              (Array.isArray(raw.tags) ? raw.tags.filter((x): x is string => typeof x === "string") : undefined),
            note: strFlag(flags, "note") ?? (typeof raw.note === "string" ? raw.note : undefined),
            exercises: Array.isArray(raw.exercises) ? (raw.exercises as ExerciseEntryInput[]) : undefined,
          };
        } else {
          const summary = strFlag(flags, "summary");
          if (!summary) failOutput(json, "Missing --summary (or --file <json|->) for body workout.");
          payload = {
            date,
            summary,
            durationMin: numFlag(flags, "duration", "durationMin"),
            rpe: numFlag(flags, "rpe"),
            source: flagSource,
            externalId: strFlag(flags, "external-id", "externalId"),
            avgHrBpm: numFlag(flags, "hr", "avgHrBpm"),
            reportedKcal: numFlag(flags, "kcal", "reportedKcal"),
            tags: listFlag(flags, "tags"),
            note: strFlag(flags, "note"),
          };
        }

        const event = await logWorkout(payload, dir);
        const bits: string[] = [];
        if (event.stats && event.stats.workingSets > 0) bits.push(`${event.stats.workingSets} sets`);
        if (event.stats && event.stats.tonnageKg > 0) bits.push(`${event.stats.tonnageKg}kg`);
        if (event.stats && event.stats.cardioMin > 0) bits.push(`${event.stats.cardioMin}m/${event.stats.cardioKm}km`);
        if (event.rpe !== undefined) bits.push(`RPE ${event.rpe}`);
        const prs = (event.progression ?? []).flatMap((p) => p.prs.map((flag) => `${p.name}:${flag}`));
        if (prs.length > 0) bits.push(`PRs: ${prs.join(", ")}`);
        return printOutput(
          json,
          event,
          `Logged workout ${event.date}: ${event.summary}${bits.length ? ` (${bits.join(" | ")})` : ""}`,
        );
      }

      if (sub === "profile") {
        if (!sub2 || sub2 === "show") {
          const tp = await loadTrainingProfile(dir);
          const text = `Training profile: level=${tp.experienceLevel ?? "-"}, focus=${tp.focus ?? "-"}, session=${tp.sessionMinutes ?? "-"}m, equipment=${tp.equipment.join(",") || "-"}, constraints=${tp.constraints.join(",") || "-"}`;
          return printOutput(json, tp, text);
        }
        if (sub2 === "set") {
          const levelRaw = strFlag(flags, "level", "experience-level", "experienceLevel");
          const level = levelRaw
            ? assertEnum<ExperienceLevel>(levelRaw, EXPERIENCE_LEVELS) ?? undefined
            : undefined;
          if (levelRaw && !level) {
            failOutput(json, `Invalid --level "${levelRaw}". Allowed: ${EXPERIENCE_LEVELS.join(", ")}.`);
          }
          const focusRaw = strFlag(flags, "focus");
          const focus = focusRaw
            ? assertEnum<TrainingFocus>(focusRaw, TRAINING_FOCUSES) ?? undefined
            : undefined;
          if (focusRaw && !focus) {
            failOutput(json, `Invalid --focus "${focusRaw}". Allowed: ${TRAINING_FOCUSES.join(", ")}.`);
          }
          const tp = await saveTrainingProfile(
            {
              equipment: listFlag(flags, "equipment"),
              sessionMinutes: numFlag(flags, "session-minutes", "sessionMinutes"),
              experienceLevel: level,
              focus,
              constraints: listFlag(flags, "constraints"),
              notes: strFlag(flags, "notes"),
            },
            dir,
          );
          return printOutput(
            json,
            tp,
            `Updated training profile: level=${tp.experienceLevel ?? "-"}, focus=${tp.focus ?? "-"}, session=${tp.sessionMinutes ?? "-"}m, equipment=${tp.equipment.join(",") || "-"}`,
          );
        }
        return failOutput(json, `Unknown body profile subcommand "${sub2}". Use: show, set.`);
      }

      if (sub === "exercises") {
        const items = searchExercises({
          query: strFlag(flags, "query", "q") ?? (sub2 && !sub2.startsWith("-") ? sub2 : undefined),
          pattern: strFlag(flags, "pattern"),
          modality: strFlag(flags, "modality"),
        });
        const text =
          items.length === 0
            ? "No matching exercises in catalog."
            : items
                .map(
                  (e) =>
                    `${e.id} | ${e.zh} (${e.en}) [${e.modality}/${e.pattern}] muscles=${e.muscleGroups.join(",") || "-"}`,
                )
                .join("\n");
        return printOutput(json, { count: items.length, items }, text);
      }

      if (sub === "trends") {
        const groupByRaw = strFlag(flags, "group-by", "groupBy");
        const groupBy: "week" | "month" = groupByRaw === "month" ? "month" : "week";
        const days = numFlag(flags, "days") ?? 90;
        const exercise = strFlag(flags, "exercise");
        const res = await loadTrainingTrends({ groupBy, days, refDate: date, exercise }, dir);
        if (res.mode === "exercise") {
          const text =
            res.points.length === 0
              ? `No exercise history found for "${res.exerciseQuery}".`
              : res.points
                  .map(
                    (p) =>
                      `${p.date}: ${p.name} ${p.modality === "cardio" ? `${p.cardioMin}m/${p.cardioKm}km` : `top ${p.topWeightKg ?? "-"}kg, e1RM ${p.maxEst1RmKg ?? "-"}kg, ${p.workingSets} sets, ${p.tonnageKg}kg`}`,
                  )
                  .join("\n");
          return printOutput(json, res, text);
        }
        const text =
          res.buckets.length === 0
            ? `No workouts in range (${res.startDate} .. ${res.endDate}).`
            : res.buckets
                .map(
                  (b) =>
                    `${b.bucket}: ${b.workoutCount}w, ${b.workingSets} sets, ${b.tonnageKg}kg${b.cardioMin > 0 ? `, ${b.cardioMin}m cardio` : ""}`,
                )
                .join("\n");
        return printOutput(json, res, text);
      }

      if (sub === "checkin") {
        const event = await logCheckin(
          {
            date,
            energy: numFlag(flags, "energy"),
            soreness: numFlag(flags, "soreness"),
            mood: strFlag(flags, "mood"),
            tags: listFlag(flags, "tags"),
            note: strFlag(flags, "note"),
          },
          dir,
        );
        return printOutput(
          json,
          event,
          `Logged checkin ${event.date}: energy=${event.energy ?? "-"} soreness=${event.soreness ?? "-"} mood=${event.mood ?? "-"}`,
        );
      }

      if (sub === "measure") {
        const source = assertEnum<BodyMeasureSource>(strFlag(flags, "source") ?? "other", BODY_MEASURE_SOURCES);
        if (!source) failOutput(json, `Invalid --source. Allowed: ${BODY_MEASURE_SOURCES.join(", ")}.`);
        let labs: Record<string, number | string> | undefined;
        const labsRaw = strFlag(flags, "labs");
        if (labsRaw) {
          const parsedLabs = JSON.parse(labsRaw) as unknown;
          if (isObject(parsedLabs)) labs = parsedLabs as Record<string, number | string>;
        }
        const res = await logMeasurement(
          {
            date,
            source,
            weightKg: numFlag(flags, "weight", "weightKg"),
            smmKg: numFlag(flags, "smm", "smmKg"),
            bodyFatPct: numFlag(flags, "bf", "bodyFatPct"),
            visceralFat: numFlag(flags, "visceral", "visceralFat"),
            waistCm: numFlag(flags, "waist", "waistCm"),
            shoulderCm: numFlag(flags, "shoulder", "shoulderCm"),
            chestCm: numFlag(flags, "chest", "chestCm"),
            armCm: numFlag(flags, "arm", "armCm"),
            rhrBpm: numFlag(flags, "rhr", "rhrBpm"),
            labs,
            note: strFlag(flags, "note"),
          },
          dir,
        );
        return printOutput(
          json,
          res,
          `Logged ${res.event.source} measure ${res.event.date}${res.profileWeightSynced ? " (synced profile weight)" : ""}`,
        );
      }

      if (sub === "summary" || !sub) {
        const days = numFlag(flags, "days") ?? 90;
        const s = await loadBodySummary(date, days, dir);
        const parts: string[] = [
          `Body (${days}d): ${s.workoutCount} workouts, ${s.training.workingSets} sets, ${s.training.tonnageKg}kg`,
        ];
        if (s.training.cardioMin > 0) parts.push(`${s.training.cardioMin}m cardio`);
        if (s.deltas.weightKg) parts.push(`weight ${s.deltas.weightKg.latestValue}kg (${s.deltas.weightKg.delta >= 0 ? "+" : ""}${s.deltas.weightKg.delta})`);
        if (s.deltas.smmKg) parts.push(`SMM ${s.deltas.smmKg.latestValue}kg (${s.deltas.smmKg.delta >= 0 ? "+" : ""}${s.deltas.smmKg.delta})`);
        if (s.deltas.waistCm) parts.push(`waist ${s.deltas.waistCm.latestValue}cm (${s.deltas.waistCm.delta >= 0 ? "+" : ""}${s.deltas.waistCm.delta})`);
        return printOutput(json, s, parts.join(" | "));
      }

      return failOutput(
        json,
        `Unknown body subcommand "${sub}". Use: workout, profile, exercises, trends, checkin, measure, summary.`,
      );
    }

    case "journal": {
      if (sub === "record") {
        const trigger = assertEnum<JournalTrigger>(strFlag(flags, "trigger"), JOURNAL_TRIGGERS);
        if (!trigger) failOutput(json, `Missing/invalid --trigger. Allowed: ${JOURNAL_TRIGGERS.join(", ")}.`);
        const action = strFlag(flags, "action");
        if (!action) failOutput(json, "Missing --action for journal record.");

        let stateSnapshot: Record<string, unknown> | undefined;
        const stateFile = strFlag(flags, "state-file", "stateFile");
        const stateJson = strFlag(flags, "state-json", "stateJson");
        if (stateFile) {
          const raw = readJsonPayload(stateFile);
          if (isObject(raw)) stateSnapshot = raw;
        } else if (stateJson) {
          const raw = JSON.parse(stateJson) as unknown;
          if (isObject(raw)) stateSnapshot = raw;
        }

        const record = await recordJournal(
          {
            date,
            trigger,
            proactive: boolFlag(flags, "proactive"),
            action,
            stateSnapshot,
            tags: listFlag(flags, "tags"),
            note: strFlag(flags, "note"),
          },
          dir,
        );
        return printOutput(json, record, `Recorded journal ${record.id} [${record.trigger}]: ${record.action}`);
      }

      if (sub === "outcome") {
        const refId = sub2 ?? strFlag(flags, "ref", "id");
        if (!refId) failOutput(json, "Usage: health-partner journal outcome <refId> --adherence followed|adapted|skipped|ignored");
        const adherence = assertEnum<JournalAdherence>(strFlag(flags, "adherence"), JOURNAL_ADHERENCES);
        if (!adherence) failOutput(json, `Missing/invalid --adherence. Allowed: ${JOURNAL_ADHERENCES.join(", ")}.`);
        let metrics: Record<string, number | string> | undefined;
        const mRaw = strFlag(flags, "metrics");
        if (mRaw) {
          const parsedM = JSON.parse(mRaw) as unknown;
          if (isObject(parsedM)) metrics = parsedM as Record<string, number | string>;
        }
        const res = await recordJournalOutcome(
          {
            refId,
            date,
            adherence,
            note: strFlag(flags, "note"),
            metrics,
          },
          dir,
        );
        return printOutput(
          json,
          res,
          `Recorded outcome for ${refId}: ${adherence}${res.found ? "" : " (warning: refId not found)"}`,
        );
      }

      if (sub === "list") {
        const days = numFlag(flags, "days") ?? 7;
        const rows = await loadResolvedJournal(addDays(date, -(Math.max(1, days) - 1)), date, dir);
        const text =
          rows.length === 0
            ? "No journal entries in range."
            : rows
                .map((r) => `- ${r.date} ${r.id} [${r.trigger}] ${r.action}${r.outcome ? ` -> ${r.outcome.adherence}` : ""}`)
                .join("\n");
        return printOutput(json, { count: rows.length, entries: rows }, text);
      }

      if (sub === "guardrails" || !sub) {
        const [entries7d, todayIntake] = await Promise.all([
          loadResolvedJournal(addDays(date, -6), date, dir),
          loadIntakeRange(date, date, dir),
        ]);
        const g = computeGuardrails(entries7d, todayIntake, date);
        const openSlots = Object.values(g.slots)
          .filter((s) => !s.satisfied)
          .map((s) => `${s.slot}(${s.defaultTime})`)
          .join(", ");
        const text = `Guardrails ${g.date}: proactive ${g.dailyProactiveCount}/${g.dailyProactiveLimit} | open: ${openSlots || "none"} | anomalyAsk: ${g.anomalyAsk.canAsk ? "ok" : g.anomalyAsk.reason}`;
        return printOutput(json, g, text);
      }

      return failOutput(json, `Unknown journal subcommand "${sub}". Use: record, outcome, list, guardrails.`);
    }

    case "db": {
      if (sub === "schema" || !sub) {
        const schema = describePartnerSchema(dir);
        const text = schema.tables
          .map((t) => `[${t.type}] ${t.name}: ${t.columns.map((c) => `${c.name}(${c.type})`).join(", ")}`)
          .join("\n");
        return printOutput(json, schema, text);
      }

      if (sub === "query") {
        const fileArg = strFlag(flags, "file");
        const sql = fileArg
          ? readTextPayload(fileArg)
          : [sub2, ...rest].filter((x): x is string => Boolean(x)).join(" ").trim();
        if (!sql) failOutput(json, "Usage: health-partner db query \"SELECT ...\" [--file <path|->] [--limit <n>]");
        const limit = numFlag(flags, "limit") ?? 200;
        const res = runReadOnlyQuery(sql, dir, limit);
        const text =
          res.rowCount === 0
            ? "(0 rows)"
            : `${res.columns.join("\t")}\n` +
              res.rows.map((r) => res.columns.map((c) => String(r[c] ?? "")).join("\t")).join("\n") +
              (res.truncated ? `\n... (truncated at ${limit} rows)` : "");
        return printOutput(json, res, text);
      }

      return failOutput(json, `Unknown db subcommand "${sub}". Use: schema, query.`);
    }

    default:
      return failOutput(json, `Unknown partner area "${area}".`);
  }
}

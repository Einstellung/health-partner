// Append-only decision/intervention -> adherence -> outcome trajectory ledger
// plus deterministic proactive slot deduplication and frequency guardrails.

import { join } from "node:path";
import { addDays, localDate } from "../shared/day";
import { appendJsonlLine, isObject, readJsonlFile } from "../shared/json";
import { journalDir } from "../shared/store";
import { generateId, monthsBetween, normalizeTags, round1 } from "./math";
import type {
  IntakeEntry,
  JournalAdherence,
  JournalGuardrails,
  JournalLine,
  JournalOutcomeRecord,
  JournalRecord,
  JournalTrigger,
  NudgeSlot,
  ResolvedJournalEntry,
  SlotStatus,
} from "./types";

export const DAILY_PROACTIVE_LIMIT = 3;
export const ANOMALY_ASK_LIMIT_7D = 2;
export const ANOMALY_ASK_COOLDOWN_HOURS = 48;
export const EIGHT_SLEEP_AUTOPILOT_LOCK =
  "Autopilot stays ON; never alter Eight Sleep temperature/settings without explicit user confirmation.";

const DEFAULT_SLOT_META: Record<NudgeSlot, { defaultTime: string; conditional: boolean }> = {
  morning_brief: { defaultTime: "morning_briefing", conditional: false },
  lunch_nudge: { defaultTime: "12:00", conditional: false },
  dinner_nudge: { defaultTime: "18:00", conditional: false },
  bedtime_nudge: { defaultTime: "22:00", conditional: true },
};

const PROACTIVE_BY_DEFAULT: ReadonlySet<JournalTrigger> = new Set([
  "morning_brief",
  "lunch_nudge",
  "dinner_nudge",
  "bedtime_nudge",
  "anomaly_ask",
]);

function journalMonthPath(month: string, root?: string): string {
  return join(journalDir(root), `${month}.jsonl`);
}

function parseJournalLine(raw: unknown): JournalLine | null {
  if (!isObject(raw)) return null;
  if (raw.kind === "entry") {
    if (
      typeof raw.id !== "string" ||
      typeof raw.date !== "string" ||
      typeof raw.trigger !== "string" ||
      typeof raw.action !== "string"
    ) {
      return null;
    }
    return raw as unknown as JournalRecord;
  }
  if (raw.kind === "outcome") {
    if (typeof raw.refId !== "string" || typeof raw.date !== "string" || typeof raw.adherence !== "string") {
      return null;
    }
    return raw as unknown as JournalOutcomeRecord;
  }
  return null;
}

export async function recordJournal(
  input: {
    date?: string;
    timestamp?: string;
    trigger: JournalTrigger;
    proactive?: boolean;
    action: string;
    stateSnapshot?: Record<string, unknown>;
    tags?: readonly string[];
    note?: string;
  },
  root?: string,
): Promise<JournalRecord> {
  const action = input.action.trim();
  if (!action) throw new Error("Journal action cannot be empty.");
  const date = input.date ?? localDate();
  const timestamp = input.timestamp ?? new Date().toISOString();
  const record: JournalRecord = {
    kind: "entry",
    id: generateId("j"),
    date,
    timestamp,
    trigger: input.trigger,
    proactive: input.proactive ?? PROACTIVE_BY_DEFAULT.has(input.trigger),
    action,
    ...(input.stateSnapshot ? { stateSnapshot: input.stateSnapshot } : {}),
    tags: normalizeTags(input.tags),
    ...(input.note?.trim() ? { note: input.note.trim() } : {}),
  };
  await appendJsonlLine(journalMonthPath(date.slice(0, 7), root), record);
  return record;
}

export async function recordJournalOutcome(
  input: {
    refId: string;
    date?: string;
    timestamp?: string;
    adherence: JournalAdherence;
    note?: string;
    metrics?: Record<string, number | string>;
  },
  root?: string,
): Promise<{ found: boolean; record: JournalOutcomeRecord }> {
  const refId = input.refId.trim();
  if (!refId) throw new Error("refId cannot be empty.");
  const date = input.date ?? localDate();
  const timestamp = input.timestamp ?? new Date().toISOString();

  // Check existence over the past 6 months
  const months = monthsBetween(addDays(date, -180), date);
  let found = false;
  for (const m of months) {
    const lines = await readJsonlFile(journalMonthPath(m, root));
    if (lines.some((l) => isObject(l) && l.kind === "entry" && l.id === refId)) {
      found = true;
      break;
    }
  }

  const record: JournalOutcomeRecord = {
    kind: "outcome",
    refId,
    date,
    timestamp,
    adherence: input.adherence,
    ...(input.note?.trim() ? { note: input.note.trim() } : {}),
    ...(input.metrics && Object.keys(input.metrics).length > 0 ? { metrics: input.metrics } : {}),
  };
  await appendJsonlLine(journalMonthPath(date.slice(0, 7), root), record);
  return { found, record };
}

export async function loadResolvedJournal(
  startDate: string,
  endDate: string,
  root?: string,
): Promise<ResolvedJournalEntry[]> {
  // Scan slightly beyond endDate so outcomes logged after midnight or next month still attach.
  const scanEnd = addDays(endDate, 31);
  const months = monthsBetween(startDate, scanEnd);
  const entries: JournalRecord[] = [];
  const outcomesByRef = new Map<string, JournalOutcomeRecord>();

  for (const m of months) {
    const rawLines = await readJsonlFile(journalMonthPath(m, root));
    for (const raw of rawLines) {
      const line = parseJournalLine(raw);
      if (!line) continue;
      if (line.kind === "entry") {
        if (line.date >= startDate && line.date <= endDate) entries.push(line);
      } else {
        const prev = outcomesByRef.get(line.refId);
        if (!prev || line.timestamp >= prev.timestamp) {
          outcomesByRef.set(line.refId, line);
        }
      }
    }
  }

  entries.sort((a, b) => a.date.localeCompare(b.date) || a.timestamp.localeCompare(b.timestamp));
  return entries.map((e) => {
    const out = outcomesByRef.get(e.id);
    if (!out) return e;
    return {
      ...e,
      outcome: {
        date: out.date,
        timestamp: out.timestamp,
        adherence: out.adherence,
        ...(out.note ? { note: out.note } : {}),
        ...(out.metrics ? { metrics: out.metrics } : {}),
      },
    };
  });
}

export function computeGuardrails(
  entries7d: readonly JournalRecord[],
  todayIntakeEntries: readonly IntakeEntry[],
  refDate: string = localDate(),
  nowMs: number = Date.now(),
): JournalGuardrails {
  const todayEntries = entries7d.filter((e) => e.date === refDate);
  const dailyProactiveCount = todayEntries.filter((e) => e.proactive).length;
  const remainingProactiveBudget = Math.max(0, DAILY_PROACTIVE_LIMIT - dailyProactiveCount);

  const hasSlotEntry = (slot: NudgeSlot) => todayEntries.some((e) => e.trigger === slot);
  const hasIntakeSlot = (slot: "lunch" | "dinner") => todayIntakeEntries.some((e) => e.slot === slot);

  const makeSlot = (slot: NudgeSlot, satisfied: boolean, reason: string | null): SlotStatus => ({
    slot,
    defaultTime: DEFAULT_SLOT_META[slot].defaultTime,
    conditional: DEFAULT_SLOT_META[slot].conditional,
    satisfied,
    reason,
  });

  const morningDone = hasSlotEntry("morning_brief");
  const lunchDone = hasSlotEntry("lunch_nudge") || hasIntakeSlot("lunch");
  const dinnerDone = hasSlotEntry("dinner_nudge") || hasIntakeSlot("dinner");
  const bedtimeDone = hasSlotEntry("bedtime_nudge");

  const start7d = addDays(refDate, -6);
  const anomalyAsks7d = entries7d
    .filter((e) => e.trigger === "anomaly_ask" && e.date >= start7d && e.date <= refDate)
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  const lastAsk = anomalyAsks7d.at(-1) ?? null;
  let hoursSinceLast: number | null = null;
  if (lastAsk) {
    const t = Date.parse(lastAsk.timestamp);
    if (Number.isFinite(t)) {
      hoursSinceLast = round1(Math.max(0, (nowMs - t) / 3_600_000));
    }
  }

  let canAsk = true;
  let askReason: string | null = null;
  if (dailyProactiveCount >= DAILY_PROACTIVE_LIMIT) {
    canAsk = false;
    askReason = "daily_proactive_limit_reached";
  } else if (anomalyAsks7d.length >= ANOMALY_ASK_LIMIT_7D) {
    canAsk = false;
    askReason = "weekly_anomaly_limit_reached";
  } else if (hoursSinceLast !== null && hoursSinceLast < ANOMALY_ASK_COOLDOWN_HOURS) {
    canAsk = false;
    askReason = "anomaly_cooldown_active";
  }

  return {
    date: refDate,
    dailyProactiveLimit: DAILY_PROACTIVE_LIMIT,
    dailyProactiveCount,
    remainingProactiveBudget,
    slots: {
      morning_brief: makeSlot("morning_brief", morningDone, morningDone ? "already_sent" : null),
      lunch_nudge: makeSlot(
        "lunch_nudge",
        lunchDone,
        hasSlotEntry("lunch_nudge") ? "already_sent" : hasIntakeSlot("lunch") ? "intake_logged" : null,
      ),
      dinner_nudge: makeSlot(
        "dinner_nudge",
        dinnerDone,
        hasSlotEntry("dinner_nudge") ? "already_sent" : hasIntakeSlot("dinner") ? "intake_logged" : null,
      ),
      bedtime_nudge: makeSlot("bedtime_nudge", bedtimeDone, bedtimeDone ? "already_sent" : null),
    },
    anomalyAsk: {
      limit7d: ANOMALY_ASK_LIMIT_7D,
      count7d: anomalyAsks7d.length,
      cooldownHours: ANOMALY_ASK_COOLDOWN_HOURS,
      hoursSinceLast,
      canAsk,
      reason: askReason,
    },
    eightSleepAutopilotLock: EIGHT_SLEEP_AUTOPILOT_LOCK,
  };
}

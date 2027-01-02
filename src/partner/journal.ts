// Append-only decision/intervention -> adherence -> outcome trajectory ledger
// plus deterministic proactive slot deduplication and frequency guardrails.

import { addDays, localDate } from "../shared/day";
import { isObject } from "../shared/json";
import { withPartnerDb } from "./db";
import { generateId, normalizeTags, round1 } from "./math";
import type {
  IntakeEntry,
  JournalAdherence,
  JournalGuardrails,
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

interface JournalEntryRow {
  id: string;
  date: string;
  timestamp: string;
  trigger: string;
  proactive: number;
  action: string;
  state_snapshot_json: string | null;
  tags_json: string;
  note: string | null;
}

interface JournalOutcomeRow {
  ref_id: string;
  date: string;
  timestamp: string;
  adherence: string;
  note: string | null;
  metrics_json: string | null;
}

function parseJsonObject<T>(raw: string | null): T | undefined {
  if (!raw) return undefined;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return isObject(parsed) ? (parsed as T) : undefined;
  } catch {
    return undefined;
  }
}

function parseJsonTags(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) return parsed.filter((x): x is string => typeof x === "string");
  } catch {
    // ignore
  }
  return [];
}

function rowToJournalRecord(r: JournalEntryRow): JournalRecord {
  const snapshot = parseJsonObject<Record<string, unknown>>(r.state_snapshot_json);
  return {
    kind: "entry",
    id: r.id,
    date: r.date,
    timestamp: r.timestamp,
    trigger: r.trigger as JournalTrigger,
    proactive: r.proactive === 1,
    action: r.action,
    ...(snapshot ? { stateSnapshot: snapshot } : {}),
    tags: parseJsonTags(r.tags_json),
    ...(r.note ? { note: r.note } : {}),
  };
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
  withPartnerDb(root, (db) => {
    db.prepare(`
      INSERT INTO journal_entries (
        id, date, timestamp, trigger, proactive, action, state_snapshot_json, tags_json, note
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      record.id,
      record.date,
      record.timestamp,
      record.trigger,
      record.proactive ? 1 : 0,
      record.action,
      record.stateSnapshot ? JSON.stringify(record.stateSnapshot) : null,
      JSON.stringify(record.tags),
      record.note ?? null,
    );
  });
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

  const record: JournalOutcomeRecord = {
    kind: "outcome",
    refId,
    date,
    timestamp,
    adherence: input.adherence,
    ...(input.note?.trim() ? { note: input.note.trim() } : {}),
    ...(input.metrics && Object.keys(input.metrics).length > 0 ? { metrics: input.metrics } : {}),
  };

  const found = withPartnerDb(root, (db) => {
    const existing = db.query("SELECT 1 FROM journal_entries WHERE id = ? LIMIT 1").get(refId);
    db.prepare(`
      INSERT INTO journal_outcomes (ref_id, date, timestamp, adherence, note, metrics_json)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      record.refId,
      record.date,
      record.timestamp,
      record.adherence,
      record.note ?? null,
      record.metrics ? JSON.stringify(record.metrics) : null,
    );
    return existing !== null;
  });

  return { found, record };
}

export async function loadResolvedJournal(
  startDate: string,
  endDate: string,
  root?: string,
): Promise<ResolvedJournalEntry[]> {
  return withPartnerDb(root, (db) => {
    const entryRows = db
      .query(
        "SELECT * FROM journal_entries WHERE date >= ? AND date <= ? ORDER BY date, timestamp",
      )
      .all(startDate, endDate) as JournalEntryRow[];
    if (entryRows.length === 0) return [];

    const outcomeRows = db
      .query(
        `SELECT ref_id, date, timestamp, adherence, note, metrics_json
         FROM journal_outcomes
         WHERE ref_id IN (SELECT id FROM journal_entries WHERE date >= ? AND date <= ?)
         ORDER BY timestamp`,
      )
      .all(startDate, endDate) as JournalOutcomeRow[];

    const latestByRef = new Map<string, JournalOutcomeRow>();
    for (const o of outcomeRows) {
      const prev = latestByRef.get(o.ref_id);
      if (!prev || o.timestamp >= prev.timestamp) {
        latestByRef.set(o.ref_id, o);
      }
    }

    return entryRows.map((row) => {
      const entry = rowToJournalRecord(row);
      const out = latestByRef.get(entry.id);
      if (!out) return entry;
      const metrics = parseJsonObject<Record<string, number | string>>(out.metrics_json);
      return {
        ...entry,
        outcome: {
          date: out.date,
          timestamp: out.timestamp,
          adherence: out.adherence as JournalAdherence,
          ...(out.note ? { note: out.note } : {}),
          ...(metrics ? { metrics } : {}),
        },
      };
    });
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

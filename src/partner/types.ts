// Pure domain types for the thin Partner v1 facts, measurement, ledger & guardrails layer.
// Keep this layer strictly factual — no hardcoded coaching tiers or decision rule trees.

export type IntakePrecision = "measured" | "label" | "estimated";

export type IntakeMode = "assembly" | "onepot" | "cook" | "delivery" | "out" | "skip";

export type IntakeSlot = "breakfast" | "lunch" | "dinner" | "snack";

export const INTAKE_PRECISIONS: readonly IntakePrecision[] = ["measured", "label", "estimated"];
export const INTAKE_MODES: readonly IntakeMode[] = ["assembly", "onepot", "cook", "delivery", "out", "skip"];
export const INTAKE_SLOTS: readonly IntakeSlot[] = ["breakfast", "lunch", "dinner", "snack"];

export interface MacroTotals {
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  sodium: number;
}

export interface IntakeItemInput {
  /** Food table id, Chinese name, alias, or English name. */
  food?: string;
  foodId?: string;
  /** Display name (required for direct macro items without a food table match). */
  name?: string;
  grams?: number;
  /** Direct macro values (used when food/foodId is omitted or for restaurant/label estimates). */
  kcal?: number;
  protein?: number;
  fat?: number;
  carbs?: number;
  sodium?: number;
  precision?: IntakePrecision;
}

export interface ResolvedIntakeItem {
  foodId?: string;
  name: string;
  grams?: number;
  macros: MacroTotals;
  precision: IntakePrecision;
  resolvedFrom: "food_table" | "direct";
}

export interface IntakeEntry {
  id: string;
  date: string;
  time?: string;
  slot: IntakeSlot;
  mode: IntakeMode;
  precision: IntakePrecision;
  items: ResolvedIntakeItem[];
  totals: MacroTotals;
  tags: string[];
  note?: string;
  createdAt: string;
}

export interface FavoriteMeal {
  id: string;
  name: string;
  slot?: IntakeSlot;
  mode: IntakeMode;
  items: ResolvedIntakeItem[];
  totals: MacroTotals;
  tags: string[];
  note?: string;
  usedCount: number;
  updatedAt: string;
}

export interface SleepStages {
  deepMin?: number;
  remMin?: number;
  lightMin?: number;
  awakeMin?: number;
}

/** One night of sleep facts, indexed strictly by WAKE date YYYY-MM-DD. */
export interface SleepNight {
  date: string;
  bedtime?: string;
  waketime?: string;
  durationMin: number;
  score?: number;
  hrBpm?: number;
  hrvMs?: number;
  respRate?: number;
  snoreMin?: number;
  sleepDebtMin?: number;
  stages?: SleepStages;
  source: string;
  tags: string[];
  excludeFromBaseline?: boolean;
  note?: string;
  updatedAt: string;
}

export interface MetricBaseline {
  median: number;
  robustSd: number;
  sampleCount: number;
}

export interface MetricDelta {
  value: number;
  baseline: number | null;
  delta: number | null;
  pctDelta: number | null;
  robustZ: number | null;
}

export interface SleepSummary {
  latestNight: SleepNight | null;
  latestIsToday: boolean;
  calibrating: boolean;
  baselineWindowDays: number;
  baselineCount: number;
  baseline: {
    durationMin: MetricBaseline | null;
    hrBpm: MetricBaseline | null;
    hrvMs: MetricBaseline | null;
    respRate: MetricBaseline | null;
    bedtimeRelMin: MetricBaseline | null;
    bedtimeFormatted: string | null;
  };
  deltas: {
    durationMin: MetricDelta | null;
    hrBpm: MetricDelta | null;
    hrvMs: MetricDelta | null;
    respRate: MetricDelta | null;
    bedtimeOffsetMin: number | null;
  };
  rolling7d: {
    count: number;
    avgDurationMin: number | null;
    avgHrBpm: number | null;
    avgHrvMs: number | null;
    avgRespRate: number | null;
    avgScore: number | null;
    bedtimeSdMin: number | null;
    cumulativeDebtMin: number;
    consecutiveDebtNights: number;
  };
}

export type BodyMeasureSource = "dexa" | "tape" | "lab" | "scale" | "other";
export const BODY_MEASURE_SOURCES: readonly BodyMeasureSource[] = ["dexa", "tape", "lab", "scale", "other"];

export interface WorkoutEvent {
  kind: "workout";
  id: string;
  date: string;
  summary: string;
  rpe?: number;
  tags: string[];
  note?: string;
  createdAt: string;
}

export interface CheckinEvent {
  kind: "checkin";
  id: string;
  date: string;
  energy?: number;
  soreness?: number;
  mood?: string;
  tags: string[];
  note?: string;
  createdAt: string;
}

export interface BodyMeasurement {
  kind: "measure";
  id: string;
  date: string;
  source: BodyMeasureSource;
  weightKg?: number;
  smmKg?: number;
  bodyFatPct?: number;
  visceralFat?: number;
  waistCm?: number;
  shoulderCm?: number;
  chestCm?: number;
  armCm?: number;
  rhrBpm?: number;
  labs?: Record<string, number | string>;
  note?: string;
  createdAt: string;
}

export type BodyEvent = WorkoutEvent | CheckinEvent | BodyMeasurement;

export type NudgeSlot = "morning_brief" | "lunch_nudge" | "dinner_nudge" | "bedtime_nudge";
export const NUDGE_SLOTS: readonly NudgeSlot[] = ["morning_brief", "lunch_nudge", "dinner_nudge", "bedtime_nudge"];

export type JournalTrigger = NudgeSlot | "anomaly_ask" | "reactive" | "review";
export const JOURNAL_TRIGGERS: readonly JournalTrigger[] = [
  "morning_brief",
  "lunch_nudge",
  "dinner_nudge",
  "bedtime_nudge",
  "anomaly_ask",
  "reactive",
  "review",
];

export type JournalAdherence = "followed" | "adapted" | "skipped" | "ignored";
export const JOURNAL_ADHERENCES: readonly JournalAdherence[] = ["followed", "adapted", "skipped", "ignored"];

export interface JournalRecord {
  kind: "entry";
  id: string;
  date: string;
  timestamp: string;
  trigger: JournalTrigger;
  proactive: boolean;
  action: string;
  stateSnapshot?: Record<string, unknown>;
  tags: string[];
  note?: string;
}

export interface JournalOutcomeRecord {
  kind: "outcome";
  refId: string;
  date: string;
  timestamp: string;
  adherence: JournalAdherence;
  note?: string;
  metrics?: Record<string, number | string>;
}

export type JournalLine = JournalRecord | JournalOutcomeRecord;

export interface ResolvedJournalEntry extends JournalRecord {
  outcome?: {
    date: string;
    timestamp: string;
    adherence: JournalAdherence;
    note?: string;
    metrics?: Record<string, number | string>;
  };
}

export interface SlotStatus {
  slot: NudgeSlot;
  defaultTime: string;
  conditional: boolean;
  satisfied: boolean;
  reason: string | null;
}

export interface JournalGuardrails {
  date: string;
  dailyProactiveLimit: number;
  dailyProactiveCount: number;
  remainingProactiveBudget: number;
  slots: Record<NudgeSlot, SlotStatus>;
  anomalyAsk: {
    limit7d: number;
    count7d: number;
    cooldownHours: number;
    hoursSinceLast: number | null;
    canAsk: boolean;
    reason: string | null;
  };
  eightSleepAutopilotLock: string;
}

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

export type WorkoutSource = "voice" | "apple_health" | "manual" | "other";
export const WORKOUT_SOURCES: readonly WorkoutSource[] = ["voice", "apple_health", "manual", "other"];

export type SetType = "working" | "warmup" | "drop" | "backoff";
export const SET_TYPES: readonly SetType[] = ["working", "warmup", "drop", "backoff"];

export type ExperienceLevel = "novice" | "intermediate" | "advanced";
export const EXPERIENCE_LEVELS: readonly ExperienceLevel[] = ["novice", "intermediate", "advanced"];

export type TrainingFocus = "hypertrophy" | "strength" | "general_fitness" | "fat_loss_retention" | "endurance";
export const TRAINING_FOCUSES: readonly TrainingFocus[] = [
  "hypertrophy",
  "strength",
  "general_fitness",
  "fat_loss_retention",
  "endurance",
];

export type EquipmentOption =
  | "commercial_gym"
  | "home_barbell"
  | "home_dumbbell"
  | "resistance_bands"
  | "bodyweight"
  | "cardio_machines";

export interface TrainingProfile {
  equipment: string[];
  sessionMinutes: number | null;
  experienceLevel: ExperienceLevel | null;
  focus: TrainingFocus | null;
  constraints: string[];
  notes: string | null;
  updatedAt: string | null;
}

export interface ExerciseSetInput {
  /** Shorthand repeat count (e.g. count: 4 expands to 4 identical sets). */
  count?: number;
  setCount?: number;
  setType?: SetType;
  reps?: number;
  /** Raw weight value paired with `unit` ("kg" | "lb"). */
  weight?: number;
  unit?: "kg" | "lb";
  weightKg?: number;
  weightLb?: number;
  /** True for per-hand dumbbell/kettlebell/unilateral loads (doubles effective tonnage). */
  perSide?: boolean;
  rpe?: number;
  rir?: number;
  durationMin?: number;
  distanceKm?: number;
  distanceMi?: number;
  speedKmh?: number;
  speedMph?: number;
  paceMinPerKm?: number;
  paceMinPerMi?: number;
  inclinePct?: number;
  watts?: number;
  avgHrBpm?: number;
  reportedKcal?: number;
}

export interface ResolvedExerciseSet {
  setIndex: number;
  setType: SetType;
  reps?: number;
  weightKg?: number;
  effectiveWeightKg?: number;
  rawWeight?: number;
  rawUnit?: "kg" | "lb";
  perSide: boolean;
  rpe?: number;
  rir?: number;
  durationMin?: number;
  distanceKm?: number;
  speedKmh?: number;
  paceMinPerKm?: number;
  inclinePct?: number;
  watts?: number;
  avgHrBpm?: number;
  reportedKcal?: number;
  estimatedKcal?: number;
  kcalMethod?: string;
  est1RmKg: number | null;
  tonnageKg: number | null;
}

export interface ExerciseEntryInput {
  /** Canonical exerciseId, Chinese/English name, or alias. */
  exerciseId?: string;
  name?: string;
  modality?: "strength" | "cardio" | "mobility" | "sport";
  pattern?: string;
  muscleGroups?: string[];
  secondaryMuscles?: string[];
  loadKind?: string;
  /** Shorthand sets expansion when all sets are uniform. */
  setCount?: number;
  reps?: number;
  weight?: number;
  unit?: "kg" | "lb";
  weightKg?: number;
  weightLb?: number;
  perSide?: boolean;
  rpe?: number;
  rir?: number;
  durationMin?: number;
  distanceKm?: number;
  distanceMi?: number;
  speedKmh?: number;
  speedMph?: number;
  paceMinPerKm?: number;
  paceMinPerMi?: number;
  inclinePct?: number;
  watts?: number;
  avgHrBpm?: number;
  reportedKcal?: number;
  sets?: ExerciseSetInput[];
  note?: string;
}

export interface ResolvedExerciseEntry {
  seq: number;
  exerciseId?: string;
  name: string;
  modality: "strength" | "cardio" | "mobility" | "sport";
  pattern?: string;
  muscleGroups: string[];
  secondaryMuscles: string[];
  loadKind?: string;
  resolvedFrom: "catalog" | "custom";
  note?: string;
  sets: ResolvedExerciseSet[];
}

export type ExercisePrFlag = "weight_pr" | "e1rm_pr" | "volume_pr" | "reps_pr" | "pace_pr";

export interface ExerciseProgressionDelta {
  exerciseKey: string;
  name: string;
  previousDate: string | null;
  topWeightKg: number | null;
  est1RmKg: number | null;
  tonnageKg: number;
  totalReps: number;
  bestPaceMinPerKm: number | null;
  deltaVsLast: {
    topWeightKg: number | null;
    est1RmKg: number | null;
    tonnageKg: number | null;
    bestPaceMinPerKm: number | null;
  } | null;
  prs: ExercisePrFlag[];
}

export interface WorkoutStats {
  workingSets: number;
  warmupSets: number;
  totalReps: number;
  tonnageKg: number;
  cardioMin: number;
  cardioKm: number;
  estimatedKcal: number | null;
  reportedKcal: number | null;
  setsByMuscleGroup: Record<string, number>;
  setsByPattern: Record<string, number>;
}

export interface WorkoutEvent {
  kind: "workout";
  id: string;
  date: string;
  summary: string;
  durationMin?: number;
  rpe?: number;
  source?: WorkoutSource;
  externalId?: string;
  avgHrBpm?: number;
  reportedKcal?: number;
  estimatedKcal?: number;
  kcalPrecision?: "device" | "estimated";
  tags: string[];
  note?: string;
  createdAt: string;
  exercises?: ResolvedExerciseEntry[];
  stats?: WorkoutStats;
  progression?: ExerciseProgressionDelta[];
}

export interface WhoAerobicSummary {
  moderateMin: number;
  vigorousMin: number;
  /** WHO 2020 equivalent moderate minutes: moderateMin + 2 * vigorousMin (guideline: 150-300). */
  equivalentModerateMin: number;
  strengthDays: number;
}

export interface PatternCoverageEntry {
  pattern: string;
  sets7d: number;
  sets28dWeeklyAvg: number;
  daysSinceLastHit: number | null;
  lastDate: string | null;
}

export interface RecentExerciseSummary {
  exerciseKey: string;
  exerciseId: string | null;
  name: string;
  modality: string;
  pattern: string | null;
  lastDate: string;
  lastTopWeightKg: number | null;
  lastEst1RmKg: number | null;
  lastTonnageKg: number;
  lastAvgRpe: number | null;
  lastCardioMin: number;
  lastSpeedKmh: number | null;
  bestEst1RmKg: number | null;
  sessions28d: number;
  trend: "progressing" | "flat" | "declining" | "insufficient_data";
}

export interface BodyStatusSnapshot {
  trainingProfile: TrainingProfile;
  trainedToday: boolean;
  daysSinceLastWorkout: number | null;
  latestWorkout: {
    id: string;
    date: string;
    summary: string;
    durationMin: number | null;
    rpe: number | null;
    source: string;
    workingSets: number;
    tonnageKg: number;
    cardioMin: number;
    muscleGroups: string[];
  } | null;
  latestCheckin: CheckinEvent | null;
  rolling7d: {
    workoutCount: number;
    workingSets: number;
    totalReps: number;
    tonnageKg: number;
    cardioMin: number;
    cardioKm: number;
    estimatedKcal: number;
    setsByMuscleGroup: Record<string, number>;
    setsByPattern: Record<string, number>;
    whoAerobic7d: WhoAerobicSummary;
    prev7d: {
      workoutCount: number;
      workingSets: number;
      tonnageKg: number;
      cardioMin: number;
      cardioKm: number;
    };
    deltasVsPrev7d: {
      workoutCount: number;
      workingSets: number;
      tonnageKg: number;
      tonnagePct: number | null;
      cardioMin: number;
    };
  };
  planningSignals: {
    weeklyPatternCoverage: PatternCoverageEntry[];
    weeklyMuscleSets: Record<string, { sets7d: number; sets28dWeeklyAvg: number }>;
    recentExercises: RecentExerciseSummary[];
  };
}

export interface SleepRecoveryAlignmentBucket {
  nightsCount: number;
  avgHrvDeltaPct: number | null;
  avgHrDeltaBpm: number | null;
  avgDurationMin: number | null;
}

export interface ExerciseReviewProgress {
  exerciseKey: string;
  exerciseId: string | null;
  name: string;
  modality: string;
  sessions: number;
  firstDate: string;
  latestDate: string;
  firstTopWeightKg: number | null;
  latestTopWeightKg: number | null;
  weightDeltaKg: number | null;
  firstEst1RmKg: number | null;
  latestEst1RmKg: number | null;
  est1RmDeltaKg: number | null;
  firstPaceMinPerKm: number | null;
  latestPaceMinPerKm: number | null;
  trend: "progressing" | "flat" | "declining" | "insufficient_data";
}

export interface TrainingReviewStats {
  workoutCount: number;
  workingSets: number;
  totalReps: number;
  tonnageKg: number;
  cardioMin: number;
  cardioKm: number;
  estimatedKcal: number;
  setsByMuscleGroup: Record<string, number>;
  setsByPattern: Record<string, number>;
  rpeDistribution: Record<string, number>;
  prevWindow: {
    startDate: string;
    endDate: string;
    workoutCount: number;
    workingSets: number;
    tonnageKg: number;
    cardioMin: number;
    cardioKm: number;
  };
  deltasVsPrevWindow: {
    workoutCount: number;
    workingSets: number;
    tonnageKg: number;
    tonnagePct: number | null;
    cardioMin: number;
  };
  exerciseProgression: ExerciseReviewProgress[];
  checkinAvg: {
    count: number;
    avgEnergy: number | null;
    avgSoreness: number | null;
  };
  sleepRecoveryAlignment?: {
    afterTrainingDay: SleepRecoveryAlignmentBucket;
    afterRestDay: SleepRecoveryAlignmentBucket;
  };
}

export interface WorkoutTrendBucket {
  bucket: string;
  startDate: string;
  endDate: string;
  workoutCount: number;
  workingSets: number;
  tonnageKg: number;
  cardioMin: number;
  cardioKm: number;
  avgRpe: number | null;
  estimatedKcal: number;
  setsByMuscleGroup: Record<string, number>;
}

export interface ExerciseHistoryPoint {
  date: string;
  workoutId: string;
  exerciseId: string | null;
  name: string;
  modality: string;
  workingSets: number;
  totalReps: number;
  topWeightKg: number | null;
  maxEst1RmKg: number | null;
  tonnageKg: number;
  avgRpe: number | null;
  cardioMin: number;
  cardioKm: number;
  avgSpeedKmh: number | null;
  estimatedKcal: number;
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

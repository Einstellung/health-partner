// Deterministic exercise catalog, unit conversions, kinematics, and evidence-cited
// physiology calculations (zero LLM math).
// Sources documented in skills/partner/data/SOURCE.md.

import { round1, round2 } from "./math";

export type ExerciseModality = "strength" | "cardio" | "mobility" | "sport";

export type MovementPattern =
  | "squat"
  | "hinge"
  | "horizontal_push"
  | "vertical_push"
  | "horizontal_pull"
  | "vertical_pull"
  | "core"
  | "isolation"
  | "cardio"
  | "other";

export type MuscleGroup = "chest" | "back" | "shoulders" | "arms" | "legs" | "core" | "cardio";

export type LoadKind =
  | "barbell"
  | "dumbbell"
  | "machine"
  | "cable"
  | "bodyweight"
  | "bodyweight_weighted"
  | "cardio"
  | "other";

export type AerobicIntensity = "light" | "moderate" | "vigorous";

export const CORE_MOVEMENT_PATTERNS: readonly MovementPattern[] = [
  "squat",
  "hinge",
  "horizontal_push",
  "vertical_push",
  "horizontal_pull",
  "vertical_pull",
  "cardio",
];

export const MUSCLE_GROUPS: readonly MuscleGroup[] = [
  "chest",
  "back",
  "shoulders",
  "arms",
  "legs",
  "core",
  "cardio",
];

export const LB_TO_KG = 0.45359237;
export const MI_TO_KM = 1.609344;

export interface ExerciseCatalogItem {
  id: string;
  zh: string;
  en: string;
  aliases: readonly string[];
  modality: ExerciseModality;
  pattern: MovementPattern;
  muscleGroups: readonly MuscleGroup[];
  secondaryMuscles: readonly MuscleGroup[];
  loadKind: LoadKind;
  /** Default 2024 Adult Compendium of Physical Activities code (when applicable). */
  compendiumCode?: string;
  /** Default MET value from 2024 Adult Compendium (or marked estimate for general sport). */
  defaultMet?: number;
  isGeneralSportEstimate?: boolean;
}

export const EXERCISE_CATALOG: readonly ExerciseCatalogItem[] = [
  // --- Squat ---
  {
    id: "barbell_back_squat",
    zh: "杠铃深蹲",
    en: "Barbell Back Squat",
    aliases: ["深蹲", "后蹲", "高杠深蹲", "低杠深蹲", "back squat", "squat", "barbell squat"],
    modality: "strength",
    pattern: "squat",
    muscleGroups: ["legs"],
    secondaryMuscles: ["core"],
    loadKind: "barbell",
  },
  {
    id: "barbell_front_squat",
    zh: "杠铃前蹲",
    en: "Barbell Front Squat",
    aliases: ["前蹲", "front squat"],
    modality: "strength",
    pattern: "squat",
    muscleGroups: ["legs"],
    secondaryMuscles: ["core", "back"],
    loadKind: "barbell",
  },
  {
    id: "goblet_squat",
    zh: "高脚杯深蹲",
    en: "Goblet Squat",
    aliases: ["哑铃深蹲", "壶铃深蹲", "goblet squat"],
    modality: "strength",
    pattern: "squat",
    muscleGroups: ["legs"],
    secondaryMuscles: ["core"],
    loadKind: "dumbbell",
  },
  {
    id: "leg_press",
    zh: "腿举",
    en: "Leg Press",
    aliases: ["倒蹬", "器械蹬腿", "leg press"],
    modality: "strength",
    pattern: "squat",
    muscleGroups: ["legs"],
    secondaryMuscles: [],
    loadKind: "machine",
  },
  {
    id: "hack_squat",
    zh: "哈克深蹲",
    en: "Hack Squat",
    aliases: ["哈克", "器械深蹲", "hack squat"],
    modality: "strength",
    pattern: "squat",
    muscleGroups: ["legs"],
    secondaryMuscles: [],
    loadKind: "machine",
  },
  {
    id: "bulgarian_split_squat",
    zh: "保加利亚分腿蹲",
    en: "Bulgarian Split Squat",
    aliases: ["分腿蹲", "弓箭步", "箭步蹲", "哑铃弓箭步", "split squat", "lunge", "walking lunge"],
    modality: "strength",
    pattern: "squat",
    muscleGroups: ["legs"],
    secondaryMuscles: ["core"],
    loadKind: "dumbbell",
  },
  {
    id: "leg_extension",
    zh: "坐姿腿屈伸",
    en: "Leg Extension",
    aliases: ["腿屈伸", "股四头肌伸展", "leg extension"],
    modality: "strength",
    pattern: "isolation",
    muscleGroups: ["legs"],
    secondaryMuscles: [],
    loadKind: "machine",
  },

  // --- Hinge ---
  {
    id: "barbell_deadlift",
    zh: "杠铃硬拉",
    en: "Barbell Deadlift",
    aliases: ["硬拉", "传统硬拉", "deadlift", "conventional deadlift"],
    modality: "strength",
    pattern: "hinge",
    muscleGroups: ["legs", "back"],
    secondaryMuscles: ["core", "arms"],
    loadKind: "barbell",
  },
  {
    id: "romanian_deadlift",
    zh: "罗马尼亚硬拉",
    en: "Romanian Deadlift",
    aliases: ["直腿硬拉", "哑铃罗马尼亚硬拉", "rdl", "romanian deadlift", "stiff leg deadlift"],
    modality: "strength",
    pattern: "hinge",
    muscleGroups: ["legs"],
    secondaryMuscles: ["back", "core"],
    loadKind: "barbell",
  },
  {
    id: "trap_bar_deadlift",
    zh: "六角杠硬拉",
    en: "Trap Bar Deadlift",
    aliases: ["六角杠", "trap bar deadlift", "hex bar deadlift"],
    modality: "strength",
    pattern: "hinge",
    muscleGroups: ["legs", "back"],
    secondaryMuscles: ["core"],
    loadKind: "barbell",
  },
  {
    id: "hip_thrust",
    zh: "臀推",
    en: "Hip Thrust",
    aliases: ["杠铃臀推", "臀桥", "hip thrust", "glute bridge"],
    modality: "strength",
    pattern: "hinge",
    muscleGroups: ["legs"],
    secondaryMuscles: ["core"],
    loadKind: "barbell",
  },
  {
    id: "leg_curl",
    zh: "腿弯举",
    en: "Leg Curl",
    aliases: ["俯卧腿弯举", "坐姿腿弯举", "腘绳肌弯举", "leg curl", "hamstring curl"],
    modality: "strength",
    pattern: "isolation",
    muscleGroups: ["legs"],
    secondaryMuscles: [],
    loadKind: "machine",
  },
  {
    id: "back_extension",
    zh: "山羊挺身",
    en: "Back Extension",
    aliases: ["罗马椅挺身", "背屈伸", "back extension", "hyperextension"],
    modality: "strength",
    pattern: "hinge",
    muscleGroups: ["back", "legs"],
    secondaryMuscles: ["core"],
    loadKind: "bodyweight",
  },

  // --- Horizontal Push ---
  {
    id: "barbell_bench_press",
    zh: "杠铃卧推",
    en: "Barbell Bench Press",
    aliases: ["卧推", "平板卧推", "平板杠铃卧推", "bench", "bench press", "flat bench"],
    modality: "strength",
    pattern: "horizontal_push",
    muscleGroups: ["chest"],
    secondaryMuscles: ["shoulders", "arms"],
    loadKind: "barbell",
  },
  {
    id: "incline_barbell_bench_press",
    zh: "上斜杠铃卧推",
    en: "Incline Barbell Bench Press",
    aliases: ["上斜卧推", "上斜杠铃", "incline bench", "incline barbell press"],
    modality: "strength",
    pattern: "horizontal_push",
    muscleGroups: ["chest", "shoulders"],
    secondaryMuscles: ["arms"],
    loadKind: "barbell",
  },
  {
    id: "dumbbell_bench_press",
    zh: "哑铃卧推",
    en: "Dumbbell Bench Press",
    aliases: ["平板哑铃卧推", "哑铃推胸", "db bench", "dumbbell press"],
    modality: "strength",
    pattern: "horizontal_push",
    muscleGroups: ["chest"],
    secondaryMuscles: ["shoulders", "arms"],
    loadKind: "dumbbell",
  },
  {
    id: "incline_dumbbell_press",
    zh: "上斜哑铃卧推",
    en: "Incline Dumbbell Press",
    aliases: ["上斜哑铃", "上斜哑铃推胸", "incline db press", "incline dumbbell bench"],
    modality: "strength",
    pattern: "horizontal_push",
    muscleGroups: ["chest", "shoulders"],
    secondaryMuscles: ["arms"],
    loadKind: "dumbbell",
  },
  {
    id: "machine_chest_press",
    zh: "器械推胸",
    en: "Machine Chest Press",
    aliases: ["坐姿推胸", "固定器械推胸", "chest press", "machine press"],
    modality: "strength",
    pattern: "horizontal_push",
    muscleGroups: ["chest"],
    secondaryMuscles: ["shoulders", "arms"],
    loadKind: "machine",
  },
  {
    id: "dip",
    zh: "双杠臂屈伸",
    en: "Dip",
    aliases: ["双杠", "臂屈伸", "dips", "chest dip", "tricep dip"],
    modality: "strength",
    pattern: "horizontal_push",
    muscleGroups: ["chest", "arms"],
    secondaryMuscles: ["shoulders"],
    loadKind: "bodyweight",
  },
  {
    id: "push_up",
    zh: "俯卧撑",
    en: "Push-Up",
    aliases: ["pushup", "push up", "pushups", "push-ups"],
    modality: "strength",
    pattern: "horizontal_push",
    muscleGroups: ["chest"],
    secondaryMuscles: ["shoulders", "arms", "core"],
    loadKind: "bodyweight",
  },
  {
    id: "cable_chest_fly",
    zh: "龙门架夹胸",
    en: "Cable Chest Fly",
    aliases: ["夹胸", "绳索夹胸", "飞鸟夹胸", "蝴蝶机夹胸", "pec deck", "chest fly", "cable fly"],
    modality: "strength",
    pattern: "isolation",
    muscleGroups: ["chest"],
    secondaryMuscles: [],
    loadKind: "cable",
  },

  // --- Vertical Push ---
  {
    id: "overhead_press",
    zh: "杠铃肩推",
    en: "Overhead Press",
    aliases: ["站姿推举", "军事推举", "杠铃推举", "ohp", "military press", "barbell overhead press"],
    modality: "strength",
    pattern: "vertical_push",
    muscleGroups: ["shoulders"],
    secondaryMuscles: ["arms", "core"],
    loadKind: "barbell",
  },
  {
    id: "dumbbell_shoulder_press",
    zh: "哑铃肩推",
    en: "Dumbbell Shoulder Press",
    aliases: ["坐姿哑铃推举", "肩推", "哑铃推举", "db ohp", "db shoulder press"],
    modality: "strength",
    pattern: "vertical_push",
    muscleGroups: ["shoulders"],
    secondaryMuscles: ["arms"],
    loadKind: "dumbbell",
  },
  {
    id: "machine_shoulder_press",
    zh: "器械肩推",
    en: "Machine Shoulder Press",
    aliases: ["器械推举", "坐姿器械肩推", "shoulder press machine"],
    modality: "strength",
    pattern: "vertical_push",
    muscleGroups: ["shoulders"],
    secondaryMuscles: ["arms"],
    loadKind: "machine",
  },
  {
    id: "lateral_raise",
    zh: "侧平举",
    en: "Lateral Raise",
    aliases: ["哑铃侧平举", "绳索侧平举", "side raise", "side lateral raise"],
    modality: "strength",
    pattern: "isolation",
    muscleGroups: ["shoulders"],
    secondaryMuscles: [],
    loadKind: "dumbbell",
  },

  // --- Vertical Pull ---
  {
    id: "pull_up",
    zh: "引体向上",
    en: "Pull-Up",
    aliases: ["引体", "反握引体", "chin up", "chin-up", "pullup", "pull up", "pull-ups"],
    modality: "strength",
    pattern: "vertical_pull",
    muscleGroups: ["back"],
    secondaryMuscles: ["arms"],
    loadKind: "bodyweight",
  },
  {
    id: "lat_pulldown",
    zh: "高位下拉",
    en: "Lat Pulldown",
    aliases: ["下拉", "宽握高位下拉", "对握下拉", "pulldown", "lat pull down"],
    modality: "strength",
    pattern: "vertical_pull",
    muscleGroups: ["back"],
    secondaryMuscles: ["arms"],
    loadKind: "cable",
  },

  // --- Horizontal Pull ---
  {
    id: "barbell_row",
    zh: "杠铃划船",
    en: "Barbell Row",
    aliases: ["俯身划船", "bent over row", "pendlay row", "bb row"],
    modality: "strength",
    pattern: "horizontal_pull",
    muscleGroups: ["back"],
    secondaryMuscles: ["arms", "core"],
    loadKind: "barbell",
  },
  {
    id: "seated_cable_row",
    zh: "坐姿划船",
    en: "Seated Cable Row",
    aliases: ["绳索划船", "器械划船", "划船", "cable row", "seated row"],
    modality: "strength",
    pattern: "horizontal_pull",
    muscleGroups: ["back"],
    secondaryMuscles: ["arms"],
    loadKind: "cable",
  },
  {
    id: "dumbbell_row",
    zh: "哑铃划船",
    en: "Dumbbell Row",
    aliases: ["单臂哑铃划船", "单臂划船", "db row", "one arm row", "single arm row"],
    modality: "strength",
    pattern: "horizontal_pull",
    muscleGroups: ["back"],
    secondaryMuscles: ["arms"],
    loadKind: "dumbbell",
  },
  {
    id: "face_pull",
    zh: "面拉",
    en: "Face Pull",
    aliases: ["绳索面拉", "face pulls"],
    modality: "strength",
    pattern: "horizontal_pull",
    muscleGroups: ["shoulders", "back"],
    secondaryMuscles: [],
    loadKind: "cable",
  },

  // --- Arms, Calves & Core ---
  {
    id: "bicep_curl",
    zh: "二头弯举",
    en: "Bicep Curl",
    aliases: ["弯举", "哑铃弯举", "杠铃弯举", "锤式弯举", "curl", "biceps curl", "hammer curl"],
    modality: "strength",
    pattern: "isolation",
    muscleGroups: ["arms"],
    secondaryMuscles: [],
    loadKind: "dumbbell",
  },
  {
    id: "tricep_pushdown",
    zh: "绳索下压",
    en: "Tricep Pushdown",
    aliases: ["三头下压", "臂屈伸下压", "绳索臂屈伸", "pushdown", "triceps pushdown"],
    modality: "strength",
    pattern: "isolation",
    muscleGroups: ["arms"],
    secondaryMuscles: [],
    loadKind: "cable",
  },
  {
    id: "calf_raise",
    zh: "提踵",
    en: "Calf Raise",
    aliases: ["站姿提踵", "坐姿提踵", "小腿提踵", "calf raises"],
    modality: "strength",
    pattern: "isolation",
    muscleGroups: ["legs"],
    secondaryMuscles: [],
    loadKind: "machine",
  },
  {
    id: "plank",
    zh: "平板支撑",
    en: "Plank",
    aliases: ["核心支撑", "side plank"],
    modality: "strength",
    pattern: "core",
    muscleGroups: ["core"],
    secondaryMuscles: ["shoulders"],
    loadKind: "bodyweight",
  },
  {
    id: "hanging_leg_raise",
    zh: "悬垂举腿",
    en: "Hanging Leg Raise",
    aliases: ["举腿", "卷腹", "腹肌", "leg raise", "crunch", "ab crunch"],
    modality: "strength",
    pattern: "core",
    muscleGroups: ["core"],
    secondaryMuscles: [],
    loadKind: "bodyweight",
  },

  // --- Cardio & Conditioning (2024 Adult Compendium verified codes) ---
  {
    id: "treadmill_run",
    zh: "跑步",
    en: "Running / Treadmill Run",
    aliases: ["跑步机", "慢跑", "跑", "户外跑", "jogging", "jog", "running", "run", "treadmill"],
    modality: "cardio",
    pattern: "cardio",
    muscleGroups: ["cardio"],
    secondaryMuscles: ["legs"],
    loadKind: "cardio",
    compendiumCode: "12020",
    defaultMet: 7.5,
  },
  {
    id: "treadmill_walk",
    zh: "快走",
    en: "Walking / Treadmill Walk",
    aliases: ["步行", "走步", "爬坡走", "坡度走", "走路", "walking", "walk", "incline walk"],
    modality: "cardio",
    pattern: "cardio",
    muscleGroups: ["cardio"],
    secondaryMuscles: ["legs"],
    loadKind: "cardio",
    compendiumCode: "17355",
    defaultMet: 3.8,
  },
  {
    id: "stationary_bike",
    zh: "动感单车",
    en: "Stationary Cycling",
    aliases: ["骑行", "单车", "固定单车", "骑车", "cycling", "bike", "spin", "indoor bike"],
    modality: "cardio",
    pattern: "cardio",
    muscleGroups: ["cardio"],
    secondaryMuscles: ["legs"],
    loadKind: "cardio",
    compendiumCode: "01200",
    defaultMet: 6.8,
  },
  {
    id: "rowing_ergometer",
    zh: "划船机",
    en: "Rowing Ergometer",
    aliases: ["测功仪", "rowing", "rowing machine", "erg", "concept2"],
    modality: "cardio",
    pattern: "cardio",
    muscleGroups: ["cardio"],
    secondaryMuscles: ["back", "legs"],
    loadKind: "cardio",
    compendiumCode: "02070",
    defaultMet: 7.3,
  },
  {
    id: "elliptical",
    zh: "椭圆机",
    en: "Elliptical Trainer",
    aliases: ["太空漫步机", "elliptical"],
    modality: "cardio",
    pattern: "cardio",
    muscleGroups: ["cardio"],
    secondaryMuscles: ["legs"],
    loadKind: "cardio",
    compendiumCode: "02048",
    defaultMet: 5.0,
  },
  {
    id: "stair_climber",
    zh: "楼梯机",
    en: "Stair Climber",
    aliases: ["攀爬机", "爬楼机", "登山机", "stairmaster", "stair climber", "stair treadmill"],
    modality: "cardio",
    pattern: "cardio",
    muscleGroups: ["cardio"],
    secondaryMuscles: ["legs"],
    loadKind: "cardio",
    compendiumCode: "02065",
    defaultMet: 9.3,
  },
  {
    id: "swimming",
    zh: "游泳",
    en: "Swimming",
    aliases: ["自由泳", "蛙泳", "游", "swim", "lap swimming"],
    modality: "cardio",
    pattern: "cardio",
    muscleGroups: ["cardio"],
    secondaryMuscles: ["back", "shoulders", "legs"],
    loadKind: "cardio",
    compendiumCode: "18290",
    defaultMet: 8.0,
  },
  {
    id: "jump_rope",
    zh: "跳绳",
    en: "Jump Rope",
    aliases: ["rope skipping", "skipping"],
    modality: "cardio",
    pattern: "cardio",
    muscleGroups: ["cardio"],
    secondaryMuscles: ["legs"],
    loadKind: "cardio",
    compendiumCode: "02068",
    defaultMet: 11.0,
  },
  {
    id: "hiit_circuit",
    zh: "HIIT间歇训练",
    en: "HIIT / Conditioning Circuit",
    aliases: ["hiit", "tabata", "间歇", "波比跳", "循环训练", "burpees"],
    modality: "cardio",
    pattern: "cardio",
    muscleGroups: ["cardio"],
    secondaryMuscles: ["legs", "core"],
    loadKind: "cardio",
    compendiumCode: "02210",
    defaultMet: 7.0,
  },
  {
    id: "basketball_sport",
    zh: "篮球/球类运动",
    en: "Basketball / Court Sport",
    aliases: ["篮球", "打球", "羽毛球", "网球", "足球", "basketball", "badminton", "tennis", "soccer"],
    modality: "sport",
    pattern: "cardio",
    muscleGroups: ["cardio"],
    secondaryMuscles: ["legs"],
    loadKind: "cardio",
    defaultMet: 7.0,
    isGeneralSportEstimate: true,
  },
  {
    id: "mobility_stretch",
    zh: "拉伸/活动度",
    en: "Stretching / Mobility",
    aliases: ["拉伸", "放松", "泡沫轴", "瑜伽", "stretching", "mobility", "yoga"],
    modality: "mobility",
    pattern: "other",
    muscleGroups: [],
    secondaryMuscles: [],
    loadKind: "other",
    compendiumCode: "02101",
    defaultMet: 2.3,
  },
];

const BY_ID = new Map<string, ExerciseCatalogItem>();
const EXACT_ALIAS = new Map<string, ExerciseCatalogItem>();

function normKey(s: string): string {
  return s.trim().toLowerCase().replace(/[\s_-]+/g, " ");
}

for (const item of EXERCISE_CATALOG) {
  BY_ID.set(item.id, item);
  EXACT_ALIAS.set(normKey(item.id), item);
  EXACT_ALIAS.set(normKey(item.zh), item);
  EXACT_ALIAS.set(normKey(item.en), item);
  for (const a of item.aliases) {
    EXACT_ALIAS.set(normKey(a), item);
  }
}

export function exerciseById(id: string): ExerciseCatalogItem | null {
  return BY_ID.get(id.trim()) ?? null;
}

export function findExercise(query: string): ExerciseCatalogItem | null {
  const clean = query.trim();
  if (!clean) return null;
  const direct = BY_ID.get(clean);
  if (direct) return direct;

  const q = normKey(clean);
  const exact = EXACT_ALIAS.get(q);
  if (exact) return exact;

  // Fallback substring match preferring the longest matching alias/name.
  let bestItem: ExerciseCatalogItem | null = null;
  let bestLen = 0;
  for (const item of EXERCISE_CATALOG) {
    const candidates = [item.zh, item.en, ...item.aliases];
    for (const c of candidates) {
      const ck = normKey(c);
      if (ck.length < 2) continue;
      if (q.includes(ck) || (q.length >= 2 && ck.includes(q))) {
        const scoreLen = q.includes(ck) ? ck.length : q.length;
        if (scoreLen > bestLen) {
          bestLen = scoreLen;
          bestItem = item;
        }
      }
    }
  }
  return bestItem;
}

export function searchExercises(opts?: {
  query?: string;
  pattern?: string;
  modality?: string;
}): ExerciseCatalogItem[] {
  const q = opts?.query?.trim() ? normKey(opts.query) : "";
  const pat = opts?.pattern?.trim().toLowerCase() ?? "";
  const mod = opts?.modality?.trim().toLowerCase() ?? "";

  return EXERCISE_CATALOG.filter((item) => {
    if (pat && item.pattern !== pat) return false;
    if (mod && item.modality !== mod) return false;
    if (!q) return true;
    const hay = [item.id, item.zh, item.en, ...item.aliases].map(normKey);
    return hay.some((h) => h.includes(q) || q.includes(h));
  });
}

// --- Deterministic Unit Conversions & Formulas ---

export function lbToKg(lb: number): number {
  return round2(lb * LB_TO_KG);
}

export function miToKm(mi: number): number {
  return round2(mi * MI_TO_KM);
}

/** Epley (1985) estimated 1RM formula, valid for reps in [1, 12]. */
export function estimate1RmKg(weightKg: number, reps: number): number | null {
  if (!Number.isFinite(weightKg) || weightKg <= 0 || !Number.isFinite(reps) || reps < 1 || reps > 12) {
    return null;
  }
  if (reps === 1) return round1(weightKg);
  return round1(weightKg * (1 + reps / 30));
}

/**
 * Helms et al. (2016) RIR-based RPE scale mapping (10 = 0 RIR .. 5 = 5 RIR).
 */
export function resolveRpeRir(rpe?: number, rir?: number): { rpe?: number; rir?: number } {
  const hasRpe = typeof rpe === "number" && Number.isFinite(rpe);
  const hasRir = typeof rir === "number" && Number.isFinite(rir);
  if (hasRpe && hasRir) {
    return { rpe: round1(rpe), rir: round1(rir) };
  }
  if (hasRpe) {
    const out: { rpe: number; rir?: number } = { rpe: round1(rpe) };
    if (rpe >= 5 && rpe <= 10) out.rir = round1(10 - rpe);
    return out;
  }
  if (hasRir) {
    const out: { rpe?: number; rir: number } = { rir: round1(rir) };
    if (rir >= 0 && rir <= 5) out.rpe = round1(10 - rir);
    return out;
  }
  return {};
}

export interface NormalizedStrengthSet {
  reps?: number;
  weightKg?: number;
  effectiveWeightKg?: number;
  rawWeight?: number;
  rawUnit?: "kg" | "lb";
  perSide: boolean;
  rpe?: number;
  rir?: number;
  est1RmKg: number | null;
  tonnageKg: number | null;
}

export function normalizeStrengthSet(input: {
  setType?: "working" | "warmup" | "drop" | "backoff";
  reps?: number;
  weight?: number;
  unit?: "kg" | "lb";
  weightKg?: number;
  weightLb?: number;
  perSide?: boolean;
  rpe?: number;
  rir?: number;
}): NormalizedStrengthSet {
  const setType = input.setType ?? "working";
  const perSide = input.perSide === true;
  const reps = typeof input.reps === "number" && Number.isFinite(input.reps) && input.reps > 0
    ? Math.round(input.reps)
    : undefined;

  let rawWeight: number | undefined;
  let rawUnit: "kg" | "lb" | undefined;
  let weightKg: number | undefined;

  if (typeof input.weightLb === "number" && Number.isFinite(input.weightLb) && input.weightLb >= 0) {
    rawWeight = input.weightLb;
    rawUnit = "lb";
    weightKg = lbToKg(input.weightLb);
  } else if (typeof input.weight === "number" && Number.isFinite(input.weight) && input.weight >= 0) {
    const unit = input.unit === "lb" ? "lb" : "kg";
    rawWeight = input.weight;
    rawUnit = unit;
    weightKg = unit === "lb" ? lbToKg(input.weight) : round2(input.weight);
  } else if (typeof input.weightKg === "number" && Number.isFinite(input.weightKg) && input.weightKg >= 0) {
    rawWeight = input.weightKg;
    rawUnit = "kg";
    weightKg = round2(input.weightKg);
  }

  const effectiveWeightKg = weightKg !== undefined ? round2(perSide ? weightKg * 2 : weightKg) : undefined;
  const rr = resolveRpeRir(input.rpe, input.rir);

  const isWarmup = setType === "warmup";
  const est1RmKg =
    !isWarmup && weightKg !== undefined && weightKg > 0 && reps !== undefined
      ? estimate1RmKg(weightKg, reps)
      : null;
  const tonnageKg =
    !isWarmup && effectiveWeightKg !== undefined && effectiveWeightKg > 0 && reps !== undefined
      ? round1(effectiveWeightKg * reps)
      : null;

  return {
    ...(reps !== undefined ? { reps } : {}),
    ...(weightKg !== undefined ? { weightKg } : {}),
    ...(effectiveWeightKg !== undefined ? { effectiveWeightKg } : {}),
    ...(rawWeight !== undefined ? { rawWeight } : {}),
    ...(rawUnit !== undefined ? { rawUnit } : {}),
    perSide,
    ...(rr.rpe !== undefined ? { rpe: rr.rpe } : {}),
    ...(rr.rir !== undefined ? { rir: rr.rir } : {}),
    est1RmKg,
    tonnageKg,
  };
}

/** Verified 2024 Adult Compendium running code & MET lookup by speed in mph. */
function runningCompendiumForSpeed(speedKmh: number): { code: string; met: number } {
  const mph = speedKmh / MI_TO_KM;
  if (mph < 4.25) return { code: "12028", met: 6.5 };
  if (mph < 4.9) return { code: "12029", met: 7.8 };
  if (mph < 5.35) return { code: "12030", met: 8.5 };
  if (mph < 5.9) return { code: "12045", met: 9.0 };
  if (mph < 6.5) return { code: "12050", met: 9.3 };
  if (mph < 6.85) return { code: "12060", met: 10.5 };
  if (mph < 7.25) return { code: "12070", met: 11.0 };
  if (mph < 7.75) return { code: "12080", met: 11.8 };
  if (mph < 8.3) return { code: "12090", met: 12.0 };
  if (mph < 8.8) return { code: "12100", met: 12.5 };
  if (mph < 9.5) return { code: "12110", met: 13.0 };
  return { code: "12120", met: 14.8 };
}

/** Verified 2024 Adult Compendium stationary bike code & MET lookup by watts. */
function bikeCompendiumForWatts(watts: number): { code: string; met: number } {
  if (watts <= 35) return { code: "01210", met: 3.5 };
  if (watts <= 55) return { code: "01214", met: 4.0 };
  if (watts <= 69) return { code: "01216", met: 5.0 };
  if (watts <= 89) return { code: "01218", met: 5.8 };
  if (watts <= 100) return { code: "01220", met: 6.0 };
  if (watts <= 125) return { code: "01224", met: 6.8 };
  if (watts <= 150) return { code: "01228", met: 8.0 };
  if (watts <= 199) return { code: "01232", met: 10.3 };
  if (watts <= 229) return { code: "01236", met: 10.8 };
  if (watts <= 250) return { code: "01240", met: 12.5 };
  if (watts <= 325) return { code: "01244", met: 13.8 };
  return { code: "01248", met: 16.3 };
}

/** Verified 2024 Adult Compendium rowing ergometer code & MET lookup by watts. */
function rowingCompendiumForWatts(watts: number): { code: string; met: number } {
  if (watts < 100) return { code: "02071", met: 5.0 };
  if (watts < 150) return { code: "02072", met: 7.5 };
  if (watts < 200) return { code: "02073", met: 11.0 };
  return { code: "02074", met: 14.0 };
}

export function resolveCardioCompendium(
  item: ExerciseCatalogItem | null,
  opts: { speedKmh?: number; watts?: number; rpe?: number },
): { code?: string; met?: number; isGeneralSport?: boolean } {
  if (!item) return {};
  if (item.id === "treadmill_run") {
    if (opts.speedKmh && opts.speedKmh > 0) return runningCompendiumForSpeed(opts.speedKmh);
    return { code: "12020", met: 7.5 };
  }
  if (item.id === "stationary_bike") {
    if (opts.watts && opts.watts > 0) return bikeCompendiumForWatts(opts.watts);
    return { code: "01200", met: 6.8 };
  }
  if (item.id === "rowing_ergometer") {
    if (opts.watts && opts.watts > 0) return rowingCompendiumForWatts(opts.watts);
    return { code: "02070", met: 7.3 };
  }
  if (item.id === "elliptical") {
    return opts.rpe !== undefined && opts.rpe >= 7
      ? { code: "02049", met: 9.0 }
      : { code: "02048", met: 5.0 };
  }
  if (item.id === "swimming") {
    if (opts.rpe !== undefined && opts.rpe <= 5) return { code: "18240", met: 5.8 };
    if (opts.rpe !== undefined && opts.rpe >= 8) return { code: "18230", met: 9.8 };
    return { code: "18290", met: 8.0 };
  }
  if (item.id === "hiit_circuit") {
    return opts.rpe !== undefined && opts.rpe >= 8
      ? { code: "02214", met: 11.0 }
      : { code: "02210", met: 7.0 };
  }
  return {
    ...(item.compendiumCode ? { code: item.compendiumCode } : {}),
    ...(item.defaultMet !== undefined ? { met: item.defaultMet } : {}),
    ...(item.isGeneralSportEstimate ? { isGeneralSport: true } : {}),
  };
}

export interface CardioMetricsInput {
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
  rpe?: number;
}

export interface ResolvedCardioMetrics {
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
  met?: number;
  intensity: AerobicIntensity;
}

export function resolveCardioMetrics(
  input: CardioMetricsInput,
  catalogItem: ExerciseCatalogItem | null,
  bodyWeightKg?: number | null,
): ResolvedCardioMetrics {
  const pos = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined);

  let durationMin = pos(input.durationMin);
  let distanceKm = pos(input.distanceKm) ?? (pos(input.distanceMi) ? miToKm(input.distanceMi!) : undefined);
  let speedKmh = pos(input.speedKmh) ?? (pos(input.speedMph) ? round2(input.speedMph! * MI_TO_KM) : undefined);
  let paceMinPerKm =
    pos(input.paceMinPerKm) ?? (pos(input.paceMinPerMi) ? round2(input.paceMinPerMi! / MI_TO_KM) : undefined);

  // Convert between speed and pace when one is supplied.
  if (speedKmh !== undefined && paceMinPerKm === undefined) {
    paceMinPerKm = round2(60 / speedKmh);
  } else if (paceMinPerKm !== undefined && speedKmh === undefined) {
    speedKmh = round2(60 / paceMinPerKm);
  }

  // Complete missing third kinematic variable from any two of (duration, distance, speed).
  if (durationMin !== undefined && speedKmh !== undefined && distanceKm === undefined) {
    distanceKm = round2((speedKmh * durationMin) / 60);
  } else if (durationMin !== undefined && distanceKm !== undefined && speedKmh === undefined) {
    speedKmh = round2((distanceKm / durationMin) * 60);
    paceMinPerKm = round2(durationMin / distanceKm);
  } else if (distanceKm !== undefined && speedKmh !== undefined && durationMin === undefined) {
    durationMin = round1((distanceKm / speedKmh) * 60);
  }

  const inclinePct = typeof input.inclinePct === "number" && Number.isFinite(input.inclinePct) ? round1(input.inclinePct) : undefined;
  const watts = pos(input.watts) !== undefined ? round1(input.watts!) : undefined;
  const avgHrBpm = pos(input.avgHrBpm) !== undefined ? round1(input.avgHrBpm!) : undefined;
  const reportedKcal = pos(input.reportedKcal) !== undefined ? Math.round(input.reportedKcal!) : undefined;

  const comp = resolveCardioCompendium(catalogItem, { speedKmh, watts, rpe: input.rpe });
  let estimatedKcal: number | undefined;
  let kcalMethod: string | undefined;

  if (reportedKcal !== undefined) {
    kcalMethod = "device";
  } else if (durationMin !== undefined && bodyWeightKg && bodyWeightKg > 0) {
    const isRunOrWalk = catalogItem?.id === "treadmill_run" || catalogItem?.id === "treadmill_walk";
    if (isRunOrWalk && speedKmh !== undefined) {
      const S = (speedKmh * 1000) / 60; // m/min
      const G = (inclinePct ?? 0) / 100; // fractional grade
      const useRunning = catalogItem?.id === "treadmill_run" || speedKmh >= 8.0;
      const vo2 = useRunning
        ? 0.2 * S + 0.9 * S * G + 3.5
        : 0.1 * S + 1.8 * S * G + 3.5;
      estimatedKcal = Math.round(((vo2 * bodyWeightKg) / 1000) * 5 * durationMin);
      kcalMethod = useRunning ? "acsm_running" : "acsm_walking";
    } else if (comp.met !== undefined) {
      estimatedKcal = Math.round(comp.met * bodyWeightKg * (durationMin / 60));
      kcalMethod = comp.code
        ? `compendium_2024:${comp.code}`
        : comp.isGeneralSport
          ? "met_estimate"
          : "compendium_2024";
    }
  }

  // WHO 2020 aerobic intensity classification: vigorous >= 6.0 MET (or RPE >= 7 or run >= 8 km/h)
  const metVal = comp.met ?? (speedKmh !== undefined && speedKmh >= 8.0 ? 8.5 : undefined);
  let intensity: AerobicIntensity = "moderate";
  if (
    (metVal !== undefined && metVal >= 6.0) ||
    (input.rpe !== undefined && input.rpe >= 7) ||
    (catalogItem?.id === "treadmill_run" && speedKmh !== undefined && speedKmh >= 8.0)
  ) {
    intensity = "vigorous";
  } else if (metVal !== undefined && metVal < 3.0) {
    intensity = "light";
  }

  return {
    ...(durationMin !== undefined ? { durationMin: round1(durationMin) } : {}),
    ...(distanceKm !== undefined ? { distanceKm: round2(distanceKm) } : {}),
    ...(speedKmh !== undefined ? { speedKmh: round2(speedKmh) } : {}),
    ...(paceMinPerKm !== undefined ? { paceMinPerKm: round2(paceMinPerKm) } : {}),
    ...(inclinePct !== undefined ? { inclinePct } : {}),
    ...(watts !== undefined ? { watts } : {}),
    ...(avgHrBpm !== undefined ? { avgHrBpm } : {}),
    ...(reportedKcal !== undefined ? { reportedKcal } : {}),
    ...(estimatedKcal !== undefined ? { estimatedKcal } : {}),
    ...(kcalMethod !== undefined ? { kcalMethod } : {}),
    ...(metVal !== undefined ? { met: metVal } : {}),
    intensity,
  };
}

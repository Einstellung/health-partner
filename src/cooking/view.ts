import { formatDateTime, getLocale, t, translate } from "./messages";
import { fishMeals } from "./plan/checks";
import type { MealCells, Nutrition, TemplateRole } from "./nutrition/solve";
import type { DayTargets, Goal, MealTarget, Profile, Region, Targets } from "./nutrition/targets";
import { potPortions, refKey, thawTonight, type PotPortion } from "./plan/pots";
import { dayTargetsOn, mealNumbers, sumNutrition, targetsOf } from "./plan/solve-week";
import {
  FLAVOURS,
  MEAL_KEYS,
  type DayPlan,
  type Flavour,
  type IngredientCategory,
  type KeepsClass,
  type Meal,
  type MealKey,
  type MealMode,
  type MealsState,
  type PackNote,
  type ShoppingItem,
  type WeekPlan,
} from "./plan/types";
import { addDays, isoWeekday, planExhausted } from "./plan/week";
import { batchPortions } from "./planner/to-week";

export function modeWord(mode: MealMode): string {
  switch (mode) {
    case "make":
      return t("meals.mode.make");
    case "out":
      return t("meals.mode.out");
    case "delivery":
      return t("meals.mode.delivery");
    case "bought":
      return t("meals.mode.bought");
    case "skip":
      return t("meals.mode.skip");
  }
}

export function mealLabel(meal: MealKey): string {
  switch (meal) {
    case "breakfast":
      return t("meals.meal.breakfast");
    case "lunch":
      return t("meals.meal.lunch");
    case "dinner":
      return t("meals.meal.dinner");
    case "snack":
      return t("meals.meal.snack");
  }
}

export function flavourLabel(flavour: Flavour | null | undefined): string {
  if (!flavour) return "";
  const known = FLAVOURS.some((f) => f.id === flavour);
  return known ? translate(getLocale(), `meals.flavour.${flavour}`) : "";
}

export function goalLabel(goal: Goal): string {
  return goal === "cut" ? t("meals.goal.cut") : goal === "gain" ? t("meals.goal.gain") : t("meals.goal.steady");
}

export function keepsLabel(keeps: KeepsClass): string {
  switch (keeps) {
    case "d1-2":
      return t("meals.keeps.d1-2");
    case "d3-5":
      return t("meals.keeps.d3-5");
    case "w1":
      return t("meals.keeps.w1");
    case "w2plus":
      return t("meals.keeps.w2plus");
    case "pantry":
      return t("meals.keeps.pantry");
  }
}

export function categoryLabel(category: IngredientCategory): string {
  return translate(getLocale(), `meals.category.${category}`);
}

export function weekdayName(date: string): string {
  const wd = isoWeekday(date);
  if (!wd) return "";
  return formatDateTime(new Date(`${date}T00:00:00Z`), { weekday: "long", timeZone: "UTC" });
}

export function dayWord(date: string, today: string): string {
  if (date === today) return t("meals.today");
  if (date === addDays(today, 1)) return t("meals.tomorrow");
  return weekdayName(date);
}

export interface TargetsColumn {
  kind: "training" | "rest";
  label: string;
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
}

export interface TargetsSummary {
  goal: string;
  columns: TargetsColumn[];
  line: string;
  warning: string | null;
}

export function targetsSummary(targets: Targets, profile: Profile): TargetsSummary {
  const col = (kind: "training" | "rest", d: DayTargets): TargetsColumn => ({
    kind,
    label: kind === "training" ? t("meals.trainingDay") : t("meals.restDay"),
    kcal: d.kcal,
    protein: d.protein,
    fat: d.fat,
    carbs: d.carbs,
  });
  const columns: TargetsColumn[] = [];
  if (targets.trainingDaysPerWeek > 0) columns.push(col("training", targets.training));
  if (targets.trainingDaysPerWeek < 7) columns.push(col("rest", targets.rest));
  const avg = Math.round(targets.weekAverageKcal);
  const gap = Math.round(Math.abs(targets.tdeeAverage - targets.weekAverageKcal));
  const line =
    profile.goal === "cut"
      ? t("meals.targetsLine.cut", {
          avg,
          gap,
          kg: Math.abs(targets.weightChangeKgPerWeek).toFixed(2),
        })
      : profile.goal === "gain"
        ? t("meals.targetsLine.gain", { avg, gap })
        : t("meals.targetsLine.steady", { avg });
  const warning =
    profile.goal === "gain" && targets.bmi >= targets.bmiCuts.overweight
      ? t("meals.overweightWarning", { bmi: targets.bmi.toFixed(1) })
      : null;
  return { goal: goalLabel(profile.goal), columns, line, warning };
}

export interface IngredientRow {
  foodId: string;
  name: string;
  en: string;
  role: TemplateRole;
  category: IngredientCategory;
  grams: number;
  amount: string;
  units: string | null;
  potLabel: string | null;
  kcal: number;
  protein: number;
}

export interface MealView {
  key: MealKey;
  label: string;
  mode: MealMode;
  word: string;
  name: string;
  flavour: Flavour | null;
  flavourLabel: string;
  minutes: number | null;
  method: string;
  searchName: string;
  postWorkout: boolean;
  target: MealTarget | null;
  totals: Nutrition | null;
  cells: MealCells | null;
  rows: IngredientRow[];
  note: string;
  pot: PotPortion | null;
  meal: Meal;
}

export interface DayView {
  date: string;
  word: string;
  weekday: string;
  training: boolean;
  kindLabel: string;
  targets: DayTargets | null;
  totals: Nutrition;
  meals: MealView[];
  arrangement: string;
  thaw: string[];
  day: DayPlan;
}

export function potLabel(portion: Pick<PotPortion, "pot" | "count">): string {
  return t("meals.pot.label", { name: portion.pot.name, count: portion.count });
}

export function boxName(ref: { date: string; meal: MealKey }): string {
  return t("meals.pot.box", { weekday: weekdayName(ref.date), meal: mealLabel(ref.meal) });
}

export function thawLine(entry: { pot: { name: string }; ref: { date: string; meal: MealKey } }): string {
  return t("meals.pot.thaw", { box: boxName(entry.ref), name: entry.pot.name });
}

function ingredientRows(
  meal: Meal,
  key: MealKey,
  dayT: DayTargets | null,
  portion: PotPortion | null,
): {
  rows: IngredientRow[];
  totals: Nutrition | null;
  cells: MealCells | null;
} {
  const numbers = dayT ? mealNumbers(meal, key, dayT) : null;
  if (!numbers) return { rows: [], totals: null, cells: null };
  const rows = numbers.rows.map((r) => ({
    foodId: r.foodId,
    name: r.food.zh,
    en: r.food.en,
    role: r.role,
    category: r.food.category,
    grams: r.grams,
    amount: r.grams >= 1 ? String(r.grams) : t("meals.pinch"),
    units: r.food.unit ? `${Math.round(r.grams / r.food.unit.grams)} ${r.food.unit.label}` : null,
    potLabel: portion && !portion.batch && r.role === "protein" && r.foodId === portion.pot.foodId ? potLabel(portion) : null,
    kcal: r.kcal,
    protein: r.protein,
  }));
  return { rows, totals: numbers.totals, cells: numbers.cells };
}

export function mealView(meal: Meal, key: MealKey, dayT: DayTargets | null, portion: PotPortion | null = null): MealView {
  const made = meal.mode === "make";
  const pot = made ? portion : null;
  const { rows, totals, cells } = made ? ingredientRows(meal, key, dayT, pot) : { rows: [], totals: null, cells: null };
  return {
    key,
    label: mealLabel(key),
    mode: meal.mode,
    word: modeWord(meal.mode),
    name: (made ? meal.name : meal.place) ?? "",
    flavour: made ? (meal.flavour ?? null) : null,
    flavourLabel: made ? flavourLabel(meal.flavour) : "",
    minutes: made ? (meal.minutes ?? null) : null,
    method: made ? (meal.method ?? "") : "",
    searchName: made ? (meal.searchName ?? "") : "",
    postWorkout: dayT?.postWorkout === key,
    target: dayT ? dayT.meals[key] : null,
    totals,
    cells,
    rows,
    note: meal.note ?? "",
    pot,
    meal,
  };
}

export function mealPortions(plan: WeekPlan | null, profile: Profile | null, targets: Targets | null): Map<string, PotPortion> {
  if (!plan) return new Map();
  const out = potPortions(plan);
  if (!plan.planner || !profile || !targets) return out;
  for (const [key, portion] of batchPortions(plan, profile, targets)) if (!out.has(key)) out.set(key, portion);
  return out;
}

export function dayView(
  day: DayPlan,
  today: string,
  targets: Targets | null,
  profile: Profile | null,
  plan: WeekPlan | null = null,
  portions: Map<string, PotPortion> = mealPortions(plan, profile, targets),
): DayView {
  const dayT = targets && profile ? dayTargetsOn(targets, profile, day.date) : null;
  const order: readonly MealKey[] = (dayT?.order ?? MEAL_KEYS).filter((k) => !day.planned || day.planned.includes(k));
  const meals = order.map((k) => mealView(day[k], k, dayT, portions.get(refKey({ date: day.date, meal: k })) ?? null));
  const training = dayT?.kind === "training";
  return {
    date: day.date,
    word: dayWord(day.date, today),
    weekday: weekdayName(day.date),
    training,
    kindLabel: training ? t("meals.trainingDay") : t("meals.restDay"),
    targets: day.planned ? null : dayT,
    totals: sumNutrition(meals.flatMap((m) => (m.totals ? [m.totals] : []))),
    meals,
    arrangement: training ? t("meals.arrangementTraining") : t("meals.arrangementRest"),
    thaw: plan ? thawTonight(plan, day.date).map(thawLine) : [],
    day,
  };
}

export interface WeekSummary {
  averageKcal: number;
  averageProtein: number;
  fishMeals: number;
  madeMeals: number;
}

export function weekSummary(plan: WeekPlan, days: readonly DayView[]): WeekSummary {
  const counted = days.filter((d) => !d.day.planned && d.meals.some((m) => m.totals));
  const avg = (f: (n: Nutrition) => number) =>
    counted.length ? counted.reduce((s, d) => s + f(d.totals), 0) / counted.length : 0;
  return {
    averageKcal: avg((n) => n.kcal),
    averageProtein: avg((n) => n.protein),
    fishMeals: fishMeals(plan),
    madeMeals: plan.days.reduce((s, d) => s + MEAL_KEYS.filter((k) => d[k].mode === "make").length, 0),
  };
}

export interface MealsView {
  profile: Profile | null;
  targets: Targets | null;
  summary: TargetsSummary | null;
  week: DayView[];
  upcoming: DayView[];
  headline: DayView[];
  later: DayView[];
  weekSummary: WeekSummary | null;
  exhausted: boolean;
}

export function mealsView(state: MealsState, today: string, region: Region): MealsView {
  const profile = state.charter?.profile ?? null;
  const targets = targetsOf(state.charter, region);
  const plan = state.plan;
  const portions = mealPortions(plan, profile, targets);
  const week = plan ? plan.days.map((d) => dayView(d, today, targets, profile, plan, portions)) : [];
  const upcoming = week.filter((d) => d.date >= today);
  return {
    profile,
    targets,
    summary: targets && profile ? targetsSummary(targets, profile) : null,
    week,
    upcoming,
    headline: upcoming.slice(0, 2),
    later: upcoming.slice(2),
    weekSummary: plan ? weekSummary(plan, week) : null,
    exhausted: planExhausted(plan, today),
  };
}

export function dayViewOn(state: MealsState, date: string, today: string, region: Region): DayView | null {
  const day = state.plan?.days.find((d) => d.date === date);
  if (!day) return null;
  return dayView(day, today, targetsOf(state.charter, region), state.charter?.profile ?? null, state.plan);
}

export function shoppingNote(item: ShoppingItem): string {
  if (item.pack) return packNote(item, item.pack);
  return item.freezeOnArrival
    ? t("meals.shoppingNoteFreeze", { keeps: keepsLabel(item.keeps) })
    : keepsLabel(item.keeps);
}

function packNote(item: ShoppingItem, pack: PackNote): string {
  const head = pack.frozen
    ? t("meals.pack.keepFrozen")
    : item.freezeOnArrival
      ? t("meals.pack.freeze")
      : keepsLabel(pack.onHand && pack.have === undefined ? "pantry" : item.keeps);
  if (!pack.leftover) return head;
  return `${head} · ${t("meals.pack.leftover", { grams: pack.leftover.grams, weekday: weekdayName(pack.leftover.useBy) })}`;
}

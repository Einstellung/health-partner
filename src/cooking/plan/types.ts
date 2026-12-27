// The meals line's data (docs/73): one week of four meals a day — breakfast,
// lunch, dinner and a snack — simple food by default, a proper meal when the
// reader asks for one, with grams the program solves against the reader's body goal; the one
// shopping trip derived from it; and the sentences the reader says when a meal
// went differently.
//
// It is a research room in the sense docs/63 means, with the reader themselves
// as its field of view, but it mints no Lab: a lab with no claimed sources is
// offered every unclaimed source by labsForSource, and this room collects
// nothing. It keeps its own file instead. None of the bureau's vocabulary
// (room, lab, bureau) is ever shown to the reader.

import type { Profile } from "../nutrition/targets";
import type { TemplateItem, TemplateRole } from "../nutrition/solve";

// What one meal is. All five are equal — delivery is a plan, not a failure to
// plan, and a skipped meal is a meal (docs/north-star/diet.md).
//
// make      made at home from foods in the food table; the only mode with
//           grams
// out       eaten somewhere, at a place the reader names
// delivery  ordered in, from a place the reader names
// bought    picked up on the way, not from a place worth planning
// skip      not eaten, on purpose
export type MealMode = "make" | "out" | "delivery" | "bought" | "skip";

export const MEAL_MODES: readonly MealMode[] = ["make", "out", "delivery", "bought", "skip"];

// The four meals a day. A day is an object with named fields rather than a
// list, because every caller wants one of them by name. This order is the
// canonical one; the order they are eaten in depends on training (dayPlan in
// nutrition/targets.ts).
export type MealKey = "breakfast" | "lunch" | "dinner" | "snack";

export const MEAL_KEYS: readonly MealKey[] = ["breakfast", "lunch", "dinner", "snack"];

export type MainMealKey = Exclude<MealKey, "snack">;

export const MAIN_MEAL_KEYS: readonly MainMealKey[] = ["breakfast", "lunch", "dinner"];

/** Which meal of which day. The unit a deviation points at. */
export interface MealRef {
  date: string;
  meal: MealKey;
}

// A meal's taste, from a fixed list so the program can check that two meals in
// a row do not taste the same (docs/73 每顿怎么搭). Most are what one ready-made
// jar or packet gives; the `local` ones belong to a cuisine and are planned
// only when the reader's own words ask for it.
export type Flavour =
  | "herb"
  | "garlic"
  | "lemon-pepper"
  | "black-pepper"
  | "cajun"
  | "tex-mex"
  | "smoked-paprika"
  | "cumin"
  | "bbq"
  | "curry"
  | "tomato"
  | "pesto"
  | "vinaigrette"
  | "sweet"
  | "plain"
  | "soy-ginger"
  | "scallion-oil"
  | "sesame"
  | "teriyaki"
  | "sweet-sour"
  | "spicy-sichuan"
  | "hot-sour"
  | "miso";

export const FLAVOURS: readonly { id: Flavour; zh: string; en: string; local?: true }[] = [
  { id: "herb", zh: "香草", en: "Herbs" },
  { id: "garlic", zh: "蒜香", en: "Garlic" },
  { id: "lemon-pepper", zh: "柠檬胡椒", en: "Lemon pepper" },
  { id: "black-pepper", zh: "黑椒", en: "Black pepper" },
  { id: "cajun", zh: "卡津", en: "Cajun" },
  { id: "tex-mex", zh: "墨西哥风味", en: "Tex-Mex" },
  { id: "smoked-paprika", zh: "烟熏红椒", en: "Smoked paprika" },
  { id: "cumin", zh: "孜然", en: "Cumin" },
  { id: "bbq", zh: "烧烤", en: "BBQ" },
  { id: "curry", zh: "咖喱", en: "Curry" },
  { id: "tomato", zh: "番茄", en: "Tomato" },
  { id: "pesto", zh: "青酱", en: "Pesto" },
  { id: "vinaigrette", zh: "油醋", en: "Vinaigrette" },
  { id: "sweet", zh: "甜口", en: "Sweet" },
  { id: "plain", zh: "原味", en: "Plain" },
  { id: "soy-ginger", zh: "姜葱酱油", en: "Soy & ginger", local: true },
  { id: "scallion-oil", zh: "葱油", en: "Scallion oil", local: true },
  { id: "sesame", zh: "麻酱", en: "Sesame", local: true },
  { id: "teriyaki", zh: "照烧", en: "Teriyaki", local: true },
  { id: "sweet-sour", zh: "糖醋", en: "Sweet & sour", local: true },
  { id: "spicy-sichuan", zh: "麻辣", en: "Sichuan spicy", local: true },
  { id: "hot-sour", zh: "酸辣", en: "Hot & sour", local: true },
  { id: "miso", zh: "味噌", en: "Miso", local: true },
];

/** One food of a made meal at its solved weight, as stored. */
export interface SolvedItem {
  foodId: string;
  role: TemplateRole;
  grams: number;
}

/**
 * One of the four meals of one day.
 *
 * A made meal carries what the model chose — the template (`items`), a
 * flavour, a one-line method, hands-on minutes — and the grams the program
 * solved for it (`solved`). The grams depend on that day's meal target, so
 * they are re-solved whenever the profile changes (solve-week.ts). Every other
 * mode carries only the place and the reader's note.
 */
export interface Meal {
  mode: MealMode;
  // What the meal is called on screen, in the reader's language
  // ("虾仁西兰花杂粮饭"). Made meals only.
  name?: string;
  // The dish's common English name, what its photograph is searched by
  // (photo-search.ts) and the photo cache's key.
  searchName?: string;
  flavour?: Flavour;
  // One line on how it is put together, in the reader's language.
  method?: string;
  // Hands-on minutes.
  minutes?: number;
  // A one-off proper meal the reader asked for ("周六想好好做一顿"): its
  // minutes are not held to the effort level's cap (checks.ts). Made meals only.
  proper?: true;
  // The model's template: food ids from the food table and their roles, with
  // grams for the fixed items. A meal that eats from a pot has the pot's food
  // as its protein item, put there by the program.
  items?: TemplateItem[];
  // The id of the pot this meal eats a share of (WeekPlan.pots). Made meals only.
  pot?: string;
  // Every row at its solved weight, written by the program. Absent until the
  // meal has been solved.
  solved?: SolvedItem[];
  // Where, for out, delivery and bought, in the reader's own words.
  place?: string;
  // One line of the reader's own about this meal.
  note?: string;
}

export interface DayPlan {
  // Local "YYYY-MM-DD".
  date: string;
  breakfast: Meal;
  lunch: Meal;
  dinner: Meal;
  snack: Meal;
  // The meals of this day the plan covers, when not all four: the prep day
  // before a planner plan's Day 1 covers only the dinner eaten from the prep
  // session (docs/671 对话). The others are stored as skips and not drawn.
  planned?: MealKey[];
}

/**
 * One protein food cooked once and eaten over two to four meals (docs/73 一锅).
 * The model names the food, the meal it is cooked at, what it is called and
 * how it is cooked; the program splits it, says where each share is kept and
 * writes the packing step (plan/pots.ts). Absent from weeks planned before.
 */
export interface Pot {
  // The model's own short id, unique in the week; meals point at it.
  id: string;
  foodId: string;
  // Raw grams of the whole pot for one person: the food's pack by default.
  rawG: number;
  // The meal it is cooked at, which eats its share fresh.
  cook: MealRef;
  // What it is called on screen ("卤牛腱"), in the reader's language.
  name: string;
  // One line on how it is cooked, in the reader's language.
  method: string;
  // The boxes it was packed into after the cook meal, set when a meal of a pot
  // already cooked went differently. From then on the shares and labels stay
  // as packed and a box no meal eats is a spare another meal can take.
  packed?: PotBox[];
}

/** One box a cooked pot was packed into: the meal written on it, and where it waits. */
export interface PotBox {
  for: MealRef;
  storage: "fridge" | "freezer";
}

/**
 * The draft a plan was made from (docs/671 数据模型), day 1 on `start`. A
 * profile change solves it again through the planner core (planner/to-week.ts)
 * rather than the weekly solver. Absent on weeks planned before.
 */
export interface PlannerRecord {
  mode?: "dish" | "component";
  start: string;
  // planner/draft.ts PlanDraft, read back through parseDraft: plan/ does not
  // import the planner.
  draft: unknown;
  // The model's picks the draft was filled from (the breakfasts and staples
  // they asked for), the same shape; a redraft after a profile change keeps
  // them. Absent on plans written before it was kept.
  picks?: unknown;
  // When the reader tapped Done on the prep page (docs/671 备餐页). A prep
  // whose day is past counts as done without it: the plan is the record.
  preppedAt?: number;
  // The prep under way (docs/671 时间线与语音): set by Start, written on
  // every step event, kept after Done. Absent until the reader starts.
  prepRun?: PrepRun;
  // Per-session completion timestamps (session.id -> ms) for multi-session plans.
  preppedBySession?: Record<string, number>;
  // Per-session active/completed prep runs (session.id -> PrepRun).
  prepRuns?: Record<string, PrepRun>;
}

/**
 * One step's progress in a prep run, in whole minutes from its start. Only
 * what happened is kept; the timeline is laid out again from it on every read
 * (meals/timeline/run.ts).
 */
export interface PrepStepRun {
  started?: number;
  // The hands-on part ended; the waiting part, if any, runs from here.
  handsDone?: number;
  done?: number;
  // "More": the part under way is now expected to end at this minute.
  handsUntil?: number;
  waitUntil?: number;
}

export interface PrepRun {
  // The stored steps it follows (info-meals-recipes.json); a run over other
  // steps than the ones stored now is not shown.
  key: string;
  // Milliseconds; the only clock time kept.
  startedAt: number;
  steps: Record<string, PrepStepRun>;
}

export interface WeekPlan {
  // "week-" + startDate.
  id: string;
  // Local date of day one. days[i] is startDate + i.
  startDate: string;
  // In date order: seven on a week planned before docs/671; on a planner plan,
  // the old plan's days before the day it was applied, then its prep day when
  // its dinner is the plan's, then its 1 to 3 days.
  days: DayPlan[];
  // What is cooked once and eaten over several meals. Absent on a week with none.
  pots?: Pot[];
  createdAt: number;
  // Bumped by every applied adjustment, deviation and re-solve.
  revision: number;
  planner?: PlannerRecord;
}

// The aisle a food is bought in. A shopping list is walked through a store, so
// the grouping is the store's, not the nutritionist's.
export type IngredientCategory =
  | "produce"
  | "protein"
  | "grains"
  | "dairy"
  | "pantry"
  | "frozen"
  | "other";

// How long the thing keeps refrigerated, in the FoodKeeper classes. The list
// is ordered by this, shortest first.
export type KeepsClass = "d1-2" | "d3-5" | "w1" | "w2plus" | "pantry";

// The order a list walks a store in. Exported because the UI groups by it too.
export const CATEGORY_ORDER: readonly IngredientCategory[] = [
  "produce",
  "protein",
  "dairy",
  "frozen",
  "grains",
  "pantry",
  "other",
];

// Shortest first. The index into this is the sort key inside a category.
export const KEEPS_ORDER: readonly KeepsClass[] = ["d1-2", "d3-5", "w1", "w2plus", "pantry"];

// One photograph the image search found for an ingredient. Files from older
// builds also hold dish photographs under `dish:` keys, which nothing shows.
export interface DishPhoto {
  // The full-size image, what the card loads.
  url: string;
  // The search's own thumbnail, which is what a 40px square wants.
  thumb: string;
  // The page the picture sits on: what the `img:` proxy sends as Referer
  // (docs/pitfall/30).
  pageUrl: string;
  // That page's host without `www.`.
  site: string;
  foundAt: number;
}

// A search that found nothing usable. Kept, rather than left absent, so a name
// the search has nothing for is not asked again every time a week is planned.
export interface DishPhotoMiss {
  none: true;
  checkedAt: number;
}

// A picture an image model drew for a dish (docs/73 图片). The bytes are their
// own file, named for their hash (photo-store.ts saveDrawingFile); the cache
// holds where.
export interface DishDrawing {
  // The app-data path of the image, `meals-pictures/<hash>.<ext>`.
  drawing: string;
  drawnAt: number;
  // Being drawn again (DishDrawingClaim), the old picture shown meanwhile.
  drawingSince?: number;
  // The image as a data: URI, set in memory by the screen once the file has
  // been read. Never written.
  src?: string;
}

// A device drawing this dish now. Written before the paid call so the other
// devices, reading the synced cache, leave the dish alone. It lapses rather
// than being cleared: a claim older than DRAWING_CLAIM_MS is nobody's. A dish
// drawn before and being drawn again keeps its DishDrawing with the claim's
// time on it instead.
export interface DishDrawingClaim {
  drawingSince: number;
}

export type DishPhotoEntry = DishPhoto | DishPhotoMiss | DishDrawing | DishDrawingClaim;

/** Whether a cache entry is a search that came back empty. */
export function isDishPhotoMiss(entry: DishPhotoEntry): entry is DishPhotoMiss {
  return (entry as DishPhotoMiss).none === true;
}

/** Whether a cache entry is a photograph the search found. */
export function isDishPhoto(entry: DishPhotoEntry): entry is DishPhoto {
  return typeof (entry as DishPhoto).url === "string";
}

/** Whether a cache entry is a picture an image model drew. */
export function isDishDrawing(entry: DishPhotoEntry): entry is DishDrawing {
  return typeof (entry as DishDrawing).drawing === "string";
}

/** Whether a cache entry is a device saying it is drawing the dish. */
export function isDishDrawingClaim(entry: DishPhotoEntry): entry is DishDrawingClaim {
  return typeof (entry as DishDrawingClaim).drawingSince === "number";
}

export interface ShoppingItem {
  name: string;
  // The English common name this line resolves its photograph by.
  en: string;
  // "600 g", or "12 个" for a food counted in units. Free text on a line the
  // reader added.
  qty: string;
  category: IngredientCategory;
  keeps: KeepsClass;
  // The food-table row a derived line totals. Absent on a line the reader
  // added.
  foodId?: string;
  // The weight a derived line stands for: every meal that uses the food, times
  // the people eating.
  grams?: number;
  // Raw protein that keeps a day or two and is not needed for another two:
  // freeze it the moment it is home.
  freezeOnArrival: boolean;
  // Set on the lines of a plan made by the planner, bought in whole packs
  // (planner/trip.ts); absent on a week from the old weekly card.
  pack?: PackNote;
  // The earliest day a meal needs it, local date. Empty on a line the reader
  // asked for, which no meal is waiting on.
  neededBy: string;
  // Set on the lines the reader added by saying so, which is what keeps them
  // through a re-derive (shopping.ts).
  source?: "reader";
  // Added after the trip was called done: it belongs to "still to get" rather
  // than to the aisles that were already walked.
  afterDone?: boolean;
}

/** What a whole-pack line says under its name. */
export interface PackNote {
  // Bought frozen and kept frozen.
  frozen?: true;
  // A seasoning, oil or dry staple kept at home rather than bought, or a food
  // the reader has enough of at home already (`have`).
  onHand?: true;
  // The grams the reader said they have at home, taken off what is bought
  // (ShoppingState.have).
  have?: number;
  // What a perishable pack leaves that no meal uses, and the day an opened
  // pack of it spoils. Only a leftover worth saying (packs.ts leftoverMatters).
  leftover?: { grams: number; useBy: string };
}

/**
 * The one shopping trip a week (docs/73 采购单).
 *
 * The derived half and the reader's half are kept apart: a re-solve re-derives
 * `items` from the week, and a washing-up liquid nobody planned must not vanish
 * with it. The reader's removals and swaps are overrides keyed by the derived
 * line for the same reason. `currentList` is the only thing that puts the four
 * together, and it is pure.
 */
export interface ShoppingState {
  // Derived from the week's made meals. Rebuilt whole by deriveShoppingList, or
  // by planner/trip.ts plannerShoppingList on a planner plan.
  items: ShoppingItem[];
  // Lines the reader asked for, in the order they asked.
  reader: ShoppingItem[];
  // Derived lines the reader took off, by key.
  dropped: Record<string, true>;
  // Derived lines the reader swapped for something else, by key.
  replaced: Record<string, ShoppingReplacement>;
  // Ticked in the shop, by key, so a tick survives a re-derive.
  checked: Record<string, true>;
  // The local date the trip was called done, or null while it is still a list.
  doneOn: string | null;
  // What the reader said they have at home already, grams by food id, weighed
  // the way the list weighs the food. Taken off the derived lines before they
  // are rounded to packs; a new trip starts without it, like the ticks.
  have: Record<string, number>;
}

/** What a derived line was swapped for. Everything the line draws itself with. */
export interface ShoppingReplacement {
  name: string;
  en: string;
  category: IngredientCategory;
  keeps: KeepsClass;
  qty: string;
}

export const EMPTY_SHOPPING: ShoppingState = {
  items: [],
  reader: [],
  dropped: {},
  replaced: {},
  checked: {},
  doneOn: null,
  have: {},
};

// What the reader told onboarding (docs/73 开场), and what they have said about
// their meals since. Targets are never stored: they are recomputed from the
// profile every time (nutrition/targets.ts).
export interface MealsCharter {
  profile: Profile;
  // What the reader has said about their meals in their own words ("lunch is
  // the canteen on weekdays"), kept for the model. Empty until they say
  // something the profile has no field for.
  text: string;
  updatedAt: number;
}

// A meal that went differently, said in one sentence. The plan is the record,
// so this is the only input a normal week takes (diet.md 计划就是记录).
export interface Deviation {
  date: string;
  meal: MealKey;
  // The reader's own sentence.
  said: string;
  // What the meal actually was.
  became: MealMode;
  place?: string;
  // What the program did about it, one line, written by the program.
  changed: string;
  at: number;
}

export interface MealsState {
  charter: MealsCharter | null;
  // The week being eaten. One at a time.
  plan: WeekPlan | null;
  shopping: ShoppingState;
  deviations: Deviation[];
  // When the reader last said the pictures are wrong (docs/73 图片). Absent
  // means never asked.
  photosAskedAt?: number;
}

// 2 is the quick-meals-with-a-body-goal schema (2026-09-24). A file of an
// earlier version is read as empty apart from the photo ask: its free-text
// dishes cannot be solved, so the reader goes through onboarding and plans
// afresh.
export const MEALS_VERSION = 2 as const;

export const EMPTY_MEALS: MealsState = {
  charter: null,
  plan: null,
  shopping: EMPTY_SHOPPING,
  deviations: [],
};

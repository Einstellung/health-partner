import type { CookPart } from "../nutrition/targets";
import type { DraftAsked, DraftSession, MainSlot, MealAt } from "../planner/draft";

export type ComponentKind = "protein" | "staple" | "veg";

export type ComponentMealSlot = "breakfast" | "lunch" | "dinner" | "snack";

export const ALL_COMPONENT_MEALS: readonly ComponentMealSlot[] = ["breakfast", "lunch", "dinner", "snack"];

export type ComponentCookMethod =
  | "steam"
  | "simmer"
  | "pressure_cook"
  | "roast"
  | "air_fryer"
  | "pan_sear"
  | "microwave"
  | "boil"
  | "raw";

export type SauceFlavor = "salinity" | "acid" | "aroma" | "heat" | "fat" | "texture" | "sweetness";

export interface SauceLine {
  food: string;
  grams: number;
  role: "oil" | "seasoning" | "topping";
  flavor?: SauceFlavor;
}

export interface DippingSauce {
  id: string;
  name: string;
  nameEn: string;
  note: string;
  noteEn: string;
  lines: readonly SauceLine[];
  custom?: boolean;
}

export type ComponentRef = { batch: string } | { food: string; method?: ComponentCookMethod };

export interface ComponentPlate {
  proteins: ComponentRef[];
  staple: ComponentRef | null;
  vegs: ComponentRef[];
  sauce: string;
  oil?: string;
}

export interface ComponentBatch {
  id: string;
  kind: ComponentKind;
  food: string;
  method?: ComponentCookMethod;
  session: string;
  meals: MealAt[];
  rawG?: number;
}

export interface ComponentDay {
  breakfast: string;
  lunch: ComponentPlate;
  dinner: ComponentPlate;
  fruit: string[];
}

export interface ComponentDraft {
  days: ComponentDay[];
  batches: ComponentBatch[];
  sessions: DraftSession[];
  asked?: DraftAsked;
  meals?: ComponentMealSlot[];
}

export function draftIncludesMeal(draft: Pick<ComponentDraft, "meals">, slot: ComponentMealSlot): boolean {
  return !draft.meals?.length || draft.meals.includes(slot);
}

export function isBatchRef(ref: ComponentRef): ref is { batch: string } {
  return "batch" in ref && typeof (ref as { batch?: unknown }).batch === "string";
}

const str = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const int = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : Number.NaN);
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : Number.NaN);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

const VALID_METHODS = new Set<string>([
  "steam",
  "simmer",
  "pressure_cook",
  "roast",
  "air_fryer",
  "pan_sear",
  "microwave",
  "boil",
  "raw",
]);

function toMethod(v: unknown): ComponentCookMethod | undefined {
  const s = str(v);
  return VALID_METHODS.has(s) ? (s as ComponentCookMethod) : undefined;
}

function toRef(raw: unknown): ComponentRef | null {
  if (typeof raw === "string") {
    const s = raw.trim();
    return s ? { food: s } : null;
  }
  const r = obj(raw);
  const batch = str(r.batch);
  if (batch) return { batch };
  const food = str(r.food);
  if (!food) return null;
  const method = toMethod(r.method);
  return method ? { food, method } : { food };
}

function toPlate(raw: unknown): ComponentPlate {
  const p = obj(raw);
  const rawProteins = Array.isArray(p.proteins) ? p.proteins : p.protein !== undefined ? [p.protein] : [];
  const proteins = rawProteins.map(toRef).filter((x): x is ComponentRef => x !== null);
  const staple = p.staple === null || p.staple === undefined || p.staple === "" ? null : toRef(p.staple);
  const rawVegs = Array.isArray(p.vegs) ? p.vegs : p.veg !== undefined ? [p.veg] : [];
  const vegs = rawVegs.map(toRef).filter((x): x is ComponentRef => x !== null);
  const sauce = str(p.sauce);
  const oil = str(p.oil);
  return {
    proteins,
    staple,
    vegs,
    sauce,
    ...(oil ? { oil } : {}),
  };
}

function collectBatchMeals(days: readonly ComponentDay[], batchId: string): MealAt[] {
  const out: MealAt[] = [];
  days.forEach((d, idx) => {
    const day = idx + 1;
    for (const slot of ["lunch", "dinner"] as const) {
      const plate = d[slot];
      const refs: ComponentRef[] = [...plate.proteins, ...(plate.staple ? [plate.staple] : []), ...plate.vegs];
      if (refs.some((ref) => isBatchRef(ref) && ref.batch === batchId)) {
        out.push({ day, slot });
      }
    }
  });
  return out;
}

/**
 * Parse untrusted JSON into a normalized ComponentDraft.
 * Supports `session` shorthand, string foodId shorthands, and auto-derives `batches[].meals` when omitted.
 */
export function parseComponentDraft(raw: unknown): ComponentDraft {
  const r = obj(raw);
  const askedObj = obj(r.asked);
  const asked: DraftAsked = {
    ...(str(askedObj.breakfast) ? { breakfast: str(askedObj.breakfast) } : {}),
    ...(str(askedObj.staple) ? { staple: str(askedObj.staple) } : {}),
  };

  let sessions: DraftSession[] = list(r.sessions).map((s, idx) => {
    const so = obj(s);
    return {
      id: str(so.id) || `s${idx + 1}`,
      day: int(so.day),
      part: str(so.part) as CookPart,
    };
  });
  if (!sessions.length && r.session && typeof r.session === "object") {
    const so = obj(r.session);
    sessions = [
      {
        id: str(so.id) || "s1",
        day: int(so.day),
        part: str(so.part) as CookPart,
      },
    ];
  }

  const days: ComponentDay[] = list(r.days).map((d) => {
    const day = obj(d);
    return {
      breakfast: str(day.breakfast),
      lunch: toPlate(day.lunch),
      dinner: toPlate(day.dinner),
      fruit: list(day.fruit).map(str).filter(Boolean),
    };
  });

  const defaultSessionId = sessions[0]?.id ?? "s1";
  const batches: ComponentBatch[] = list(r.batches).map((b) => {
    const bo = obj(b);
    const id = str(bo.id);
    const kindRaw = str(bo.kind);
    const kind: ComponentKind =
      kindRaw === "staple" || kindRaw === "veg" || kindRaw === "protein" ? kindRaw : "protein";
    const method = toMethod(bo.method);
    const explicitMeals: MealAt[] = list(bo.meals).map((m) => ({
      day: int(obj(m).day),
      slot: str(obj(m).slot) as MainSlot,
    }));
    const meals = explicitMeals.length > 0 ? explicitMeals : id ? collectBatchMeals(days, id) : [];
    return {
      id,
      kind,
      food: str(bo.food),
      ...(method ? { method } : {}),
      session: str(bo.session) || defaultSessionId,
      meals,
      ...(bo.rawG !== undefined && bo.rawG !== null ? { rawG: num(bo.rawG) } : {}),
    };
  });

  const validMeals = new Set<string>(ALL_COMPONENT_MEALS);
  const parsedMeals = [
    ...new Set(
      list(r.meals)
        .map(str)
        .filter((s): s is ComponentMealSlot => validMeals.has(s)),
    ),
  ];

  return {
    days,
    batches,
    sessions,
    ...(Object.keys(asked).length ? { asked } : {}),
    ...(parsedMeals.length ? { meals: parsedMeals } : {}),
  };
}

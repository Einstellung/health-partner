// The plan's rice (docs/671 一锅): within each prep session window, every rice
// staple is the same rice, cooked as one batch at that session and kept like a
// pot. Staple variety comes from the staples that are not rice (or from a
// different rice in a second prep session).

import {
  draftMeal,
  draftMeals,
  isBatchMain,
  SESSION_PART_ORDER,
  sortSessions,
  type DraftSession,
  type MainSlot,
  type MealAt,
  type PlanDraft,
} from "./draft";
import type { PlanLibrary } from "./library";

const SLOT_AT = { lunch: 0.5, dinner: 1.5 } as const;

/** The staple eaten with a lunch or dinner (the prep day's dinner at day 0): a food or staple dish id. */
export function stapleOf(draft: PlanDraft, lib: PlanLibrary, day: number, slot: MainSlot): string | null {
  const main = draftMeal(draft, day, slot)?.main;
  if (!main) return null;
  if (!isBatchMain(main)) return main.staple ?? null;
  const batch = draft.batches.find((b) => b.id === main.batch);
  return lib.dish(batch?.dish ?? "")?.ways?.[main.way - 1]?.staple ?? null;
}

/**
 * True for a rice staple (white, brown, multigrain, millet rice): a dish the
 * library cooks in the rice cooker first, whichever way this kitchen cooks it.
 */
export function isRiceStaple(lib: PlanLibrary, ref: string | null): ref is string {
  return !!ref && !!lib.stored(ref)?.equipment.includes("rice_cooker");
}

/** The lunches and dinners whose staple is a rice, in time order, the prep day's dinner first. */
export function riceMeals(draft: PlanDraft, lib: PlanLibrary): { meal: MealAt; staple: string }[] {
  const out: { meal: MealAt; staple: string }[] = [];
  for (const { day, slot } of draftMeals(draft)) {
    const staple = stapleOf(draft, lib, day, slot);
    if (isRiceStaple(lib, staple)) out.push({ meal: { day, slot }, staple });
  }
  return out;
}

/**
 * The latest chronologically ordered session that precedes `meal`, or null if
 * `meal` comes before the first session (or when there are no sessions).
 */
export function sessionForMeal(sessions: readonly DraftSession[], meal: MealAt): DraftSession | null {
  const ordered = sortSessions(sessions);
  let chosen: DraftSession | null = null;
  for (const s of ordered) {
    const partAt = SESSION_PART_ORDER[s.part] ?? 9;
    if (meal.day > s.day || (meal.day === s.day && SLOT_AT[meal.slot] > partAt)) {
      chosen = s;
    }
  }
  return chosen;
}

/** The plan's one rice: the rice most of its rice meals have, the earliest on a tie; null when no meal has rice. */
export function planRice(draft: PlanDraft, lib: PlanLibrary): string | null {
  const counts = new Map<string, number>();
  for (const r of riceMeals(draft, lib)) counts.set(r.staple, (counts.get(r.staple) ?? 0) + 1);
  let best: string | null = null;
  for (const [staple, n] of counts) if (best === null || n > (counts.get(best) ?? 0)) best = staple;
  return best;
}

/**
 * The dominant rice staple per prep session key (`session.id`, or `"__pre__"`
 * for rice meals before the first session). With 0 or 1 sessions, every active
 * key maps to `planRice(draft, lib)` for backwards compatibility.
 */
export function planRiceBySession(draft: PlanDraft, lib: PlanLibrary): Map<string, string> {
  const out = new Map<string, string>();
  const meals = riceMeals(draft, lib);
  if (!meals.length) return out;
  if (draft.sessions.length <= 1) {
    const single = planRice(draft, lib);
    if (single) {
      for (const { meal } of meals) {
        const key = sessionForMeal(draft.sessions, meal)?.id ?? "__pre__";
        if (!out.has(key)) out.set(key, single);
      }
    }
    return out;
  }
  const countsByKey = new Map<string, Map<string, number>>();
  for (const { meal, staple } of meals) {
    const key = sessionForMeal(draft.sessions, meal)?.id ?? "__pre__";
    const counts = countsByKey.get(key) ?? new Map<string, number>();
    counts.set(staple, (counts.get(staple) ?? 0) + 1);
    countsByKey.set(key, counts);
  }
  for (const [key, counts] of countsByKey) {
    let best: string | null = null;
    for (const [staple, n] of counts) if (best === null || n > (counts.get(best) ?? 0)) best = staple;
    if (best) out.set(key, best);
  }
  return out;
}

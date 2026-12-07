import { join } from "node:path";
import { isObject, readJsonFile, writeJsonAtomic } from "../../shared/json";
import { cookingDir, dataDir } from "../../shared/store";
import { checkDish } from "./check";
import { SEED_DISHES } from "./seed";
import { DISH_ROLES, type Dish } from "./types";

const DISHES_VERSION = 1;

export interface UserDishes {
  dishes: Record<string, Dish>;
}

const SEED_IDS: ReadonlySet<string> = new Set(SEED_DISHES.map((d) => d.id));

function isDish(raw: unknown): raw is Dish {
  return (
    isObject(raw) &&
    typeof raw.id === "string" &&
    typeof raw.name === "string" &&
    typeof raw.nameEn === "string" &&
    DISH_ROLES.includes(raw.role as never) &&
    Array.isArray(raw.ingredients) &&
    Array.isArray(raw.equipment) &&
    Array.isArray(raw.staples)
  );
}

export function dishesPath(root = dataDir()): string {
  return join(cookingDir(root), "dishes.json");
}

export function parseUserDishFile(raw: unknown): UserDishes | null {
  if (!isObject(raw)) return null;
  const dishes: Record<string, Dish> = {};
  if (isObject(raw.dishes)) {
    for (const [id, dish] of Object.entries(raw.dishes)) {
      if (!isDish(dish) || dish.id !== id || SEED_IDS.has(id)) continue;
      dishes[id] = { ...dish, origin: "user" };
    }
  }
  return { dishes };
}

export function userDishFileBody(state: UserDishes): string {
  return JSON.stringify({ version: DISHES_VERSION, dishes: state.dishes }, null, 2);
}

export type UserDishWrite =
  | { ok: true; dishes: Record<string, Dish>; dish: Dish }
  | { ok: false; problems: string[] };

export function writeUserDish(
  current: Readonly<Record<string, Dish>>,
  dish: Dish,
  now: string,
): UserDishWrite {
  const id = dish.id.trim();
  if (!id) return { ok: false, problems: ["the dish needs an id"] };
  if (SEED_IDS.has(id)) {
    return { ok: false, problems: [`${id} is a seed dish; give the user dish an id of its own`] };
  }
  const stored: Dish = { ...dish, id, origin: "user", createdAt: current[id]?.createdAt ?? now };
  const others = Object.values(current).filter((d) => d.id !== id);
  const stapleDishIds = new Set(
    [...SEED_DISHES, ...others, stored].filter((d) => d.role === "staple").map((d) => d.id),
  );
  const check = checkDish(stored, { stapleDishIds });
  if (!check.ok) return { ok: false, problems: check.failures.map((f) => `${id}: ${f.message}`) };
  return { ok: true, dishes: { ...current, [id]: stored }, dish: stored };
}

export type UserDishRemoval =
  | { ok: true; dishes: Record<string, Dish> }
  | { ok: false; problems: string[] };

export function removeUserDish(current: Readonly<Record<string, Dish>>, id: string): UserDishRemoval {
  if (SEED_IDS.has(id)) {
    return { ok: false, problems: [`${id} is a seed dish; only user dishes can be removed`] };
  }
  if (!current[id]) return { ok: false, problems: [`no user dish with id "${id}"`] };
  const { [id]: _gone, ...rest } = current;
  return { ok: true, dishes: rest };
}

let held: readonly Dish[] = [];

export function userDishes(): readonly Dish[] {
  return held;
}

export function libraryDishes(): readonly Dish[] {
  return held.length ? [...SEED_DISHES, ...held] : SEED_DISHES;
}

export function holdUserDishes(dishes: readonly Dish[]): void {
  held = [...dishes];
}

export async function loadUserDishes(root = dataDir()): Promise<UserDishes> {
  const raw = await readJsonFile(dishesPath(root));
  const parsed = parseUserDishFile(raw) ?? { dishes: {} };
  holdUserDishes(Object.values(parsed.dishes));
  return parsed;
}

export async function saveUserDish(
  dish: Dish,
  root = dataDir(),
  now: number = Date.now(),
): Promise<UserDishWrite> {
  const current = await loadUserDishes(root);
  const out = writeUserDish(current.dishes, dish, new Date(now).toISOString());
  if (!out.ok) return out;
  await writeJsonAtomic(dishesPath(root), { version: DISHES_VERSION, dishes: out.dishes });
  holdUserDishes(Object.values(out.dishes));
  return out;
}

export async function deleteUserDish(id: string, root = dataDir()): Promise<UserDishRemoval> {
  const current = await loadUserDishes(root);
  const out = removeUserDish(current.dishes, id);
  if (!out.ok) return out;
  await writeJsonAtomic(dishesPath(root), { version: DISHES_VERSION, dishes: out.dishes });
  holdUserDishes(Object.values(out.dishes));
  return out;
}

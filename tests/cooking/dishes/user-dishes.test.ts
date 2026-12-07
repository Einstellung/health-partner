import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SEED_DISHES } from "../../../src/cooking/dishes/seed";
import type { Dish } from "../../../src/cooking/dishes/types";
import {
  deleteUserDish,
  holdUserDishes,
  libraryDishes,
  loadUserDishes,
  saveUserDish,
} from "../../../src/cooking/dishes/user-dishes";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "hp-user-dishes-"));
  holdUserDishes([]);
});

afterEach(() => {
  holdUserDishes([]);
  rmSync(dir, { recursive: true, force: true });
});

function sampleUserDish(id = "user_braised_chicken"): Dish {
  const base = SEED_DISHES.find((d) => d.id === "kung_pao_chicken")!;
  return {
    ...base,
    id,
    name: "用户焖鸡丁",
    nameEn: "User braised chicken",
    method: "braise",
    equipment: ["stove"],
    summary: "鸡丁加调味焖熟。",
    summaryEn: "Simmer diced chicken in sauce until tender.",
    origin: "user",
    createdAt: "2026-12-06T00:00:00.000Z",
  };
}

test("saveUserDish validates via checkDish and persists to dishes.json", async () => {
  const saved = await saveUserDish(sampleUserDish(), dir, 1_000);
  expect(saved.ok).toBe(true);
  expect(libraryDishes().some((d) => d.id === "user_braised_chicken")).toBe(true);

  holdUserDishes([]);
  const reloaded = await loadUserDishes(dir);
  expect(Object.keys(reloaded.dishes)).toEqual(["user_braised_chicken"]);
});

test("saveUserDish rejects seed ids and failing nutrition checks", async () => {
  const seedDup = await saveUserDish(sampleUserDish(SEED_DISHES[0]!.id), dir, 1_000);
  expect(seedDup.ok).toBe(false);

  const tooSalty = sampleUserDish("user_salty");
  tooSalty.ingredients = [...tooSalty.ingredients, { food: "salt", grams: 12, role: "seasoning" }];
  const bad = await saveUserDish(tooSalty, dir, 1_000);
  expect(bad.ok).toBe(false);
});

test("deleteUserDish removes custom dishes and protects seed dishes", async () => {
  await saveUserDish(sampleUserDish("user_temp"), dir, 1_000);
  const seedDel = await deleteUserDish(SEED_DISHES[0]!.id, dir);
  expect(seedDel.ok).toBe(false);

  const okDel = await deleteUserDish("user_temp", dir);
  expect(okDel.ok).toBe(true);
  expect(libraryDishes().some((d) => d.id === "user_temp")).toBe(false);
});

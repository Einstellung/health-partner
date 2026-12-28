import { createHash } from "node:crypto";
import { join } from "node:path";
import { isObject, readJsonFile, writeJsonAtomic } from "../../shared/json";
import { cookingDir, dataDir } from "../../shared/store";
import { FOOD_TAGS, holdUserFoods, type Food, type FoodTag } from "../nutrition/foods";
import { DIPPING_SAUCES, holdCustomDippingSauces } from "./sauces";
import type { DippingSauce } from "./types";

const SAUCES_VERSION = 1;

const BUILT_IN_IDS: ReadonlySet<string> = new Set(DIPPING_SAUCES.map((s) => s.id));

export interface CustomDippingSauce {
  id: string;
  name: string;
  nameEn: string;
  servingG: number;
  per100g: {
    kcal: number;
    protein: number;
    fat: number;
    carbs: number;
    sodium: number; // mg per 100g
  };
  note?: string;
  tags?: FoodTag[];
  createdAt: string;
}

export interface UserSaucesFile {
  sauces: Record<string, CustomDippingSauce>;
}

export function saucesPath(root = dataDir()): string {
  return join(cookingDir(root), "sauces.json");
}

export function customSauceFoodId(sauceId: string): string {
  return `custom_sauce_${sauceId}`;
}

export function toVirtualFood(s: CustomDippingSauce): Food {
  return {
    id: customSauceFoodId(s.id),
    zh: s.name,
    en: s.nameEn,
    aliases: [...new Set([s.id, s.name, s.nameEn].filter(Boolean))],
    roles: ["sauce"],
    category: "pantry",
    keeps: "pantry",
    kcal: s.per100g.kcal,
    protein: s.per100g.protein,
    fat: s.per100g.fat,
    carbs: s.per100g.carbs,
    sodium: s.per100g.sodium,
    addedSugar: 0,
    minG: 1,
    maxG: Math.max(60, Math.round(s.servingG * 4)),
    tags: s.tags ? [...s.tags] : [],
    source: { kind: "label", note: s.note || "User dipping sauce label" },
  };
}

export function toDippingSauce(s: CustomDippingSauce): DippingSauce {
  return {
    id: s.id,
    name: s.name,
    nameEn: s.nameEn,
    custom: true,
    note: s.note || `外购/自建蘸料（每份 ${s.servingG}g）`,
    noteEn: s.note || `Store-bought/custom dip (${s.servingG}g serving)`,
    lines: [
      {
        food: customSauceFoodId(s.id),
        grams: s.servingG,
        role: s.per100g.fat >= 25 ? "oil" : "seasoning",
        flavor: s.per100g.sodium >= 1000 ? "salinity" : "aroma",
      },
    ],
  };
}

export function slugifySauceId(name: string, existingIds: ReadonlySet<string> = new Set()): string {
  const ascii = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const base = ascii
    ? ascii.startsWith("custom_")
      ? ascii
      : `custom_${ascii}`
    : `custom_dip_${createHash("sha256").update(name.trim()).digest("hex").slice(0, 6)}`;
  const taken = (id: string) => BUILT_IN_IDS.has(id) || existingIds.has(id);
  if (!taken(base)) return base;
  let n = 2;
  while (taken(`${base}_${n}`)) n++;
  return `${base}_${n}`;
}

function finiteNonNeg(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
}

function isCustomDippingSauce(raw: unknown): raw is CustomDippingSauce {
  if (!isObject(raw)) return false;
  if (typeof raw.id !== "string" || !raw.id.trim()) return false;
  if (typeof raw.name !== "string" || !raw.name.trim()) return false;
  if (typeof raw.nameEn !== "string" || !raw.nameEn.trim()) return false;
  if (typeof raw.servingG !== "number" || !Number.isFinite(raw.servingG) || raw.servingG <= 0) return false;
  if (!isObject(raw.per100g)) return false;
  if (
    finiteNonNeg(raw.per100g.kcal) === null ||
    finiteNonNeg(raw.per100g.protein) === null ||
    finiteNonNeg(raw.per100g.fat) === null ||
    finiteNonNeg(raw.per100g.carbs) === null ||
    finiteNonNeg(raw.per100g.sodium) === null
  ) {
    return false;
  }
  return typeof raw.createdAt === "string";
}

export function parseUserSaucesFile(raw: unknown): UserSaucesFile | null {
  if (!isObject(raw)) return null;
  const sauces: Record<string, CustomDippingSauce> = {};
  if (isObject(raw.sauces)) {
    for (const [id, item] of Object.entries(raw.sauces)) {
      if (!isCustomDippingSauce(item) || item.id !== id || BUILT_IN_IDS.has(id)) continue;
      const tags = Array.isArray(item.tags)
        ? item.tags.filter((t): t is FoodTag => typeof t === "string" && (FOOD_TAGS as readonly string[]).includes(t))
        : undefined;
      sauces[id] = {
        id: item.id,
        name: item.name.trim(),
        nameEn: item.nameEn.trim(),
        servingG: item.servingG,
        per100g: {
          kcal: item.per100g.kcal,
          protein: item.per100g.protein,
          fat: item.per100g.fat,
          carbs: item.per100g.carbs,
          sodium: item.per100g.sodium,
        },
        ...(typeof item.note === "string" && item.note.trim() ? { note: item.note.trim() } : {}),
        ...(tags?.length ? { tags } : {}),
        createdAt: item.createdAt,
      };
    }
  }
  return { sauces };
}

let heldSauces: readonly CustomDippingSauce[] = [];

export function userSauces(): readonly CustomDippingSauce[] {
  return heldSauces;
}

export function holdUserSauces(sauces: readonly CustomDippingSauce[]): void {
  heldSauces = [...sauces];
  holdUserFoods(heldSauces.map(toVirtualFood));
  holdCustomDippingSauces(heldSauces.map(toDippingSauce));
}

export async function loadUserSauces(root = dataDir()): Promise<UserSaucesFile> {
  const raw = await readJsonFile(saucesPath(root));
  const parsed = parseUserSaucesFile(raw) ?? { sauces: {} };
  holdUserSauces(Object.values(parsed.sauces));
  return parsed;
}

export type SaveUserSauceInput = Omit<CustomDippingSauce, "id" | "nameEn" | "createdAt"> & {
  id?: string;
  nameEn?: string;
};

export type UserSauceWrite =
  | { ok: true; sauces: Record<string, CustomDippingSauce>; sauce: CustomDippingSauce }
  | { ok: false; problems: string[] };

export async function saveUserSauce(
  input: SaveUserSauceInput,
  root = dataDir(),
  now: number = Date.now(),
): Promise<UserSauceWrite> {
  const name = input.name.trim();
  if (!name) return { ok: false, problems: ["Sauce name is required."] };
  const nameEn = (input.nameEn ?? name).trim() || name;
  if (!Number.isFinite(input.servingG) || input.servingG <= 0) {
    return { ok: false, problems: ["servingG must be > 0."] };
  }
  const p = input.per100g;
  for (const [k, v] of Object.entries(p)) {
    if (!Number.isFinite(v) || v < 0) {
      return { ok: false, problems: [`per100g.${k} must be a non-negative number.`] };
    }
  }
  const current = await loadUserSauces(root);
  const existingIds = new Set(Object.keys(current.sauces));
  let id: string;
  if (input.id?.trim()) {
    const rawId = input.id.trim().toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
    if (!rawId) return { ok: false, problems: ["Invalid sauce id."] };
    if (BUILT_IN_IDS.has(rawId)) {
      return { ok: false, problems: [`"${rawId}" is a built-in dipping sauce; choose a different id.`] };
    }
    id = rawId;
  } else {
    id = slugifySauceId(name, existingIds);
  }
  const tags = input.tags?.filter((t) => (FOOD_TAGS as readonly string[]).includes(t));
  const sauce: CustomDippingSauce = {
    id,
    name,
    nameEn,
    servingG: Math.round(input.servingG * 10) / 10,
    per100g: {
      kcal: Math.round(p.kcal * 10) / 10,
      protein: Math.round(p.protein * 10) / 10,
      fat: Math.round(p.fat * 10) / 10,
      carbs: Math.round(p.carbs * 10) / 10,
      sodium: Math.round(p.sodium * 10) / 10,
    },
    ...(input.note?.trim() ? { note: input.note.trim() } : {}),
    ...(tags?.length ? { tags } : {}),
    createdAt: current.sauces[id]?.createdAt ?? new Date(now).toISOString(),
  };
  const next = { ...current.sauces, [id]: sauce };
  await writeJsonAtomic(saucesPath(root), { version: SAUCES_VERSION, sauces: next });
  holdUserSauces(Object.values(next));
  return { ok: true, sauces: next, sauce };
}

export type UserSauceRemoval =
  | { ok: true; sauces: Record<string, CustomDippingSauce>; removed: CustomDippingSauce }
  | { ok: false; problems: string[] };

export async function deleteUserSauce(idOrName: string, root = dataDir()): Promise<UserSauceRemoval> {
  const key = idOrName.trim();
  if (!key) return { ok: false, problems: ["Provide a sauce id or name."] };
  if (BUILT_IN_IDS.has(key)) {
    return { ok: false, problems: [`"${key}" is a built-in dipping sauce; only custom sauces can be removed.`] };
  }
  const current = await loadUserSauces(root);
  const low = key.toLowerCase();
  const match =
    current.sauces[key] ??
    Object.values(current.sauces).find(
      (s) =>
        s.id.toLowerCase() === low ||
        customSauceFoodId(s.id).toLowerCase() === low ||
        s.name.toLowerCase() === low ||
        s.nameEn.toLowerCase() === low,
    );
  if (!match) {
    return { ok: false, problems: [`No custom dipping sauce matching "${key}".`] };
  }
  const { [match.id]: _gone, ...rest } = current.sauces;
  await writeJsonAtomic(saucesPath(root), { version: SAUCES_VERSION, sauces: rest });
  holdUserSauces(Object.values(rest));
  return { ok: true, sauces: rest, removed: match };
}

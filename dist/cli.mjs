#!/usr/bin/env node

// src/shared/format.ts
function printOutput(jsonMode, payload, text) {
  if (jsonMode) {
    process.stdout.write(JSON.stringify(payload, null, 2) + `
`);
  } else {
    process.stdout.write(text.endsWith(`
`) ? text : text + `
`);
  }
}
function failOutput(jsonMode, message, details, code = 1) {
  if (jsonMode) {
    process.stdout.write(JSON.stringify({ ok: false, error: message, ...details !== undefined ? { details } : {} }, null, 2) + `
`);
  } else {
    process.stderr.write(`Error: ${message}
`);
    if (Array.isArray(details)) {
      for (const line of details)
        process.stderr.write(`- ${String(line)}
`);
    }
  }
  process.exit(code);
}

// src/cooking/cli.ts
import { readFileSync } from "node:fs";

// src/shared/store.ts
import { mkdir, readdir, readFile, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
var MAX_SNAPSHOTS = 20;
function dataDir() {
  const env = process.env.HEALTH_PARTNER_DIR?.trim();
  return env ? resolve(env) : join(homedir(), ".health-partner");
}
function cookingDir(root = dataDir()) {
  return join(root, "cooking");
}
function versionsDir(root = dataDir()) {
  return join(cookingDir(root), "versions");
}
async function saveSnapshot(tag, payload, root = dataDir()) {
  const dir = versionsDir(root);
  await mkdir(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "");
  const cleanTag = tag.replace(/[^a-z0-9_-]/gi, "-").slice(0, 32) || "snap";
  const file = `${stamp}-${cleanTag}.json`;
  const path = join(dir, file);
  await writeFile(path, JSON.stringify(payload, null, 2) + `
`, "utf8");
  const entries = (await readdir(dir)).filter((f) => f.endsWith(".json")).sort();
  if (entries.length > MAX_SNAPSHOTS) {
    const drop = entries.slice(0, entries.length - MAX_SNAPSHOTS);
    await Promise.all(drop.map((f) => unlink(join(dir, f)).catch(() => {
      return;
    })));
  }
  return file;
}
async function popLastSnapshot(root = dataDir()) {
  const dir = versionsDir(root);
  let entries;
  try {
    entries = (await readdir(dir)).filter((f) => f.endsWith(".json")).sort();
  } catch (err) {
    if (err?.code === "ENOENT")
      return null;
    throw err;
  }
  const latest = entries.at(-1);
  if (!latest)
    return null;
  const path = join(dir, latest);
  const raw = await readFile(path, "utf8");
  const payload = JSON.parse(raw);
  await unlink(path);
  return { file: latest, payload };
}

// src/cooking/component/types.ts
var ALL_COMPONENT_MEALS = ["breakfast", "lunch", "dinner", "snack"];
function draftIncludesMeal(draft, slot) {
  return !draft.meals?.length || draft.meals.includes(slot);
}
function isBatchRef(ref) {
  return "batch" in ref && typeof ref.batch === "string";
}
var str = (v) => typeof v === "string" ? v.trim() : "";
var int = (v) => typeof v === "number" && Number.isFinite(v) ? Math.round(v) : Number.NaN;
var num = (v) => typeof v === "number" && Number.isFinite(v) ? v : Number.NaN;
var obj = (v) => v && typeof v === "object" && !Array.isArray(v) ? v : {};
var list = (v) => Array.isArray(v) ? v : [];
var VALID_METHODS = new Set([
  "steam",
  "simmer",
  "pressure_cook",
  "roast",
  "air_fryer",
  "pan_sear",
  "microwave",
  "boil",
  "raw"
]);
function toMethod(v) {
  const s = str(v);
  return VALID_METHODS.has(s) ? s : undefined;
}
function toRef(raw) {
  if (typeof raw === "string") {
    const s = raw.trim();
    return s ? { food: s } : null;
  }
  const r = obj(raw);
  const batch = str(r.batch);
  if (batch)
    return { batch };
  const food = str(r.food);
  if (!food)
    return null;
  const method = toMethod(r.method);
  return method ? { food, method } : { food };
}
function toPlate(raw) {
  const p = obj(raw);
  const rawProteins = Array.isArray(p.proteins) ? p.proteins : p.protein !== undefined ? [p.protein] : [];
  const proteins = rawProteins.map(toRef).filter((x) => x !== null);
  const staple = p.staple === null || p.staple === undefined || p.staple === "" ? null : toRef(p.staple);
  const rawVegs = Array.isArray(p.vegs) ? p.vegs : p.veg !== undefined ? [p.veg] : [];
  const vegs = rawVegs.map(toRef).filter((x) => x !== null);
  const sauce = str(p.sauce);
  const oil = str(p.oil);
  return {
    proteins,
    staple,
    vegs,
    sauce,
    ...oil ? { oil } : {}
  };
}
function collectBatchMeals(days, batchId) {
  const out = [];
  days.forEach((d, idx) => {
    const day = idx + 1;
    for (const slot of ["lunch", "dinner"]) {
      const plate = d[slot];
      const refs = [...plate.proteins, ...plate.staple ? [plate.staple] : [], ...plate.vegs];
      if (refs.some((ref) => isBatchRef(ref) && ref.batch === batchId)) {
        out.push({ day, slot });
      }
    }
  });
  return out;
}
function parseComponentDraft(raw) {
  const r = obj(raw);
  const askedObj = obj(r.asked);
  const asked = {
    ...str(askedObj.breakfast) ? { breakfast: str(askedObj.breakfast) } : {},
    ...str(askedObj.staple) ? { staple: str(askedObj.staple) } : {}
  };
  let sessions = list(r.sessions).map((s, idx) => {
    const so = obj(s);
    return {
      id: str(so.id) || `s${idx + 1}`,
      day: int(so.day),
      part: str(so.part)
    };
  });
  if (!sessions.length && r.session && typeof r.session === "object") {
    const so = obj(r.session);
    sessions = [
      {
        id: str(so.id) || "s1",
        day: int(so.day),
        part: str(so.part)
      }
    ];
  }
  const days = list(r.days).map((d) => {
    const day = obj(d);
    return {
      breakfast: str(day.breakfast),
      lunch: toPlate(day.lunch),
      dinner: toPlate(day.dinner),
      fruit: list(day.fruit).map(str).filter(Boolean)
    };
  });
  const defaultSessionId = sessions[0]?.id ?? "s1";
  const batches = list(r.batches).map((b) => {
    const bo = obj(b);
    const id = str(bo.id);
    const kindRaw = str(bo.kind);
    const kind = kindRaw === "staple" || kindRaw === "veg" || kindRaw === "protein" ? kindRaw : "protein";
    const method = toMethod(bo.method);
    const explicitMeals = list(bo.meals).map((m) => ({
      day: int(obj(m).day),
      slot: str(obj(m).slot)
    }));
    const meals = explicitMeals.length > 0 ? explicitMeals : id ? collectBatchMeals(days, id) : [];
    return {
      id,
      kind,
      food: str(bo.food),
      ...method ? { method } : {},
      session: str(bo.session) || defaultSessionId,
      meals,
      ...bo.rawG !== undefined && bo.rawG !== null ? { rawG: num(bo.rawG) } : {}
    };
  });
  const validMeals = new Set(ALL_COMPONENT_MEALS);
  const parsedMeals = [
    ...new Set(list(r.meals).map(str).filter((s) => validMeals.has(s)))
  ];
  return {
    days,
    batches,
    sessions,
    ...Object.keys(asked).length ? { asked } : {},
    ...parsedMeals.length ? { meals: parsedMeals } : {}
  };
}

// src/cooking/ops.ts
import { createHash as createHash2 } from "node:crypto";

// src/shared/day.ts
var DAY_MS = 86400000;
var DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
function localDate(now = Date.now()) {
  const d = new Date(now);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function dayNumber(date) {
  if (!DATE_RE.test(date))
    return null;
  const ms = Date.parse(`${date}T00:00:00Z`);
  return Number.isNaN(ms) ? null : Math.round(ms / DAY_MS);
}
function fromDayNumber(n) {
  return new Date(n * DAY_MS).toISOString().slice(0, 10);
}
function addDays(date, n) {
  const d = dayNumber(date);
  return d === null ? date : fromDayNumber(d + n);
}
function daysBetween(from, to) {
  const a = dayNumber(from);
  const b = dayNumber(to);
  return a === null || b === null ? null : b - a;
}
function isoWeekday(date) {
  const d = dayNumber(date);
  if (d === null)
    return 0;
  return ((d + 3) % 7 + 7) % 7 + 1;
}

// src/shared/json.ts
import { mkdir as mkdir2, readFile as readFile2, rename, writeFile as writeFile2 } from "node:fs/promises";
import { dirname } from "node:path";
function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
async function readJsonFile(path) {
  try {
    const raw = await readFile2(path, "utf8");
    return JSON.parse(raw);
  } catch (err) {
    const code = err?.code;
    if (code === "ENOENT")
      return null;
    throw err;
  }
}
async function writeJsonAtomic(path, value) {
  await mkdir2(dirname(path), { recursive: true });
  const tmp = `${path}.tmp.${process.pid}.${Date.now()}`;
  const body = JSON.stringify(value, null, 2) + `
`;
  await writeFile2(tmp, body, "utf8");
  await rename(tmp, path);
}

// src/shared/profile.ts
import { join as join2 } from "node:path";
function profilePath(root = dataDir()) {
  return join2(root, "profile.json");
}
function parseWeightLog(raw) {
  if (!Array.isArray(raw))
    return [];
  const out = [];
  for (const item of raw) {
    if (!isObject(item))
      continue;
    if (typeof item.date === "string" && typeof item.kg === "number" && Number.isFinite(item.kg)) {
      out.push({
        date: item.date,
        kg: item.kg,
        ...typeof item.note === "string" ? { note: item.note } : {}
      });
    }
  }
  return out;
}
function parseHealthProfile(raw) {
  if (!isObject(raw))
    return null;
  if (raw.sex !== "m" && raw.sex !== "f")
    return null;
  if (typeof raw.age !== "number" || typeof raw.heightCm !== "number" || typeof raw.weightKg !== "number") {
    return null;
  }
  if (raw.work !== "sedentary" && raw.work !== "standing" && raw.work !== "physical")
    return null;
  if (raw.goal !== "cut" && raw.goal !== "gain" && raw.goal !== "maintain")
    return null;
  if (raw.trainingTime !== "morning" && raw.trainingTime !== "midday" && raw.trainingTime !== "evening" && raw.trainingTime !== "none") {
    return null;
  }
  const trainingDays = Array.isArray(raw.trainingDays) ? raw.trainingDays.filter((d) => typeof d === "number" && d >= 1 && d <= 7) : [];
  return {
    sex: raw.sex,
    age: raw.age,
    heightCm: raw.heightCm,
    weightKg: raw.weightKg,
    ...typeof raw.bodyFatPct === "number" ? { bodyFatPct: raw.bodyFatPct } : {},
    ...typeof raw.waistCm === "number" ? { waistCm: raw.waistCm } : {},
    work: raw.work,
    trainingDays,
    trainingTime: raw.trainingTime,
    goal: raw.goal,
    weightLog: parseWeightLog(raw.weightLog),
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date().toISOString()
  };
}
async function loadHealthProfile(root = dataDir()) {
  const raw = await readJsonFile(profilePath(root));
  return parseHealthProfile(raw);
}
async function saveHealthProfile(profile, root = dataDir()) {
  await writeJsonAtomic(profilePath(root), profile);
}
function appendWeightEntry(log, kg, date = localDate(), note) {
  const filtered = log.filter((e) => e.date !== date);
  const next = [...filtered, { date, kg, ...note ? { note } : {} }].sort((a, b) => a.date.localeCompare(b.date));
  return next.slice(-180);
}
function weightTrendText(log) {
  if (log.length === 0)
    return null;
  const latest = log[log.length - 1];
  if (log.length === 1)
    return `${latest.kg.toFixed(1)} kg on ${latest.date}`;
  const recent = log.slice(-7);
  const avg = recent.reduce((s, e) => s + e.kg, 0) / recent.length;
  const diff = latest.kg - avg;
  const sign = diff >= 0 ? "+" : "";
  return `${latest.kg.toFixed(1)} kg on ${latest.date} (7-entry avg ${avg.toFixed(1)} kg, ${sign}${diff.toFixed(1)} kg)`;
}

// src/cooking/nutrition/added-foods.ts
var tw = (code, name) => ({ kind: "tw", code, name });
var usda = (fdcId, name) => ({ kind: "usda", fdcId, dataset: "SR Legacy", name });
var herb = () => ({ category: "produce", keeps: "d3-5", roles: ["sauce"], minG: 1, maxG: 15, tags: [], addedSugar: 0 });
var ADDED_FOODS = [
  { id: "salt", zh: "盐", aliases: ["食盐", "精盐"], en: "salt", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 0, protein: 0, fat: 0, carbs: 0, minG: 0.5, maxG: 5, tags: [], sodium: 38758, addedSugar: 0, source: usda(173468, "Salt, table") },
  { id: "lemon", zh: "柠檬", aliases: ["鲜柠檬", "柠檬汁"], en: "lemon", roles: ["sauce"], category: "produce", keeps: "w2plus", kcal: 29, protein: 1.1, fat: 0.3, carbs: 9.3, minG: 5, maxG: 60, tags: [], sodium: 2, addedSugar: 0, piece: { grams: 84, label: "个" }, source: usda(167746, "Lemons, raw, without peel") },
  { id: "lime", zh: "青柠", aliases: ["青柠檬", "青柠汁"], en: "lime", roles: ["sauce"], category: "produce", keeps: "w2plus", kcal: 30, protein: 0.7, fat: 0.2, carbs: 10.5, minG: 5, maxG: 60, tags: [], sodium: 2, addedSugar: 0, piece: { grams: 67, label: "个" }, source: usda(168155, "Limes, raw") },
  { id: "light_coconut_milk", zh: "低脂椰浆", aliases: ["淡椰浆", "低脂椰奶", "椰浆"], en: "coconut milk", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 61, protein: 0.4, fat: 6, carbs: 1.3, minG: 30, maxG: 200, tags: [], sodium: 40, addedSugar: 0.8, source: { kind: "label", note: "Tesco Light Coconut Milk, UK label per 100 g (Open Food Facts 5054269746730)" } },
  { id: "crushed_tomatoes", zh: "番茄碎罐头", aliases: ["罐头番茄碎", "碎番茄罐头", "番茄罐头"], en: "tinned tomatoes", roles: ["veg"], category: "pantry", keeps: "pantry", kcal: 32, protein: 1.6, fat: 0.3, carbs: 7.3, minG: 50, maxG: 300, tags: [], sodium: 186, addedSugar: 0, source: usda(170501, "Tomatoes, crushed, canned") },
  { id: "low_sodium_stock", zh: "低钠鸡汤（高汤）", aliases: ["低钠高汤", "低盐高汤", "低钠鸡高汤"], en: "chicken stock", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 16, protein: 2, fat: 0.6, carbs: 1.2, minG: 50, maxG: 500, tags: ["poultry"], sodium: 30, addedSugar: 0.1, source: usda(171609, "Soup, chicken broth, low sodium, canned") },
  { id: "stock_paste", zh: "浓缩高汤膏", aliases: ["浓汤膏", "高汤膏", "浓汤宝", "高汤浓缩膏", "bouillon paste", "stock paste"], en: "chicken stock paste", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 250, protein: 8.3, fat: 6, carbs: 33.3, minG: 1, maxG: 15, defaultG: 3, tags: ["poultry"], sodium: 8667, addedSugar: 16.7, source: { kind: "label", note: "Better Than Bouillon Organic Reduced Sodium Roasted Chicken Base, jarred paste, label per 100 g (Open Food Facts 0098308242673); the label rounds fat to 0 per 6 g teaspoon, 6 g per 100 g (0.4 g a teaspoon) is the amount that makes its 15 kcal a teaspoon add up" } },
  { id: "red_lentils_dry", zh: "红扁豆（干）", aliases: ["红小扁豆", "红兵豆"], en: "lentils", roles: ["protein", "staple"], category: "pantry", keeps: "pantry", kcal: 358, protein: 23.9, fat: 2.2, carbs: 63.1, minG: 30, maxG: 120, tags: [], sodium: 7, addedSugar: 0, proteinCategory: "legume", source: usda(174284, "Lentils, pink or red, raw") },
  { id: "lentils_dry", zh: "绿扁豆（干）", aliases: ["棕扁豆", "褐扁豆", "兵豆", "小扁豆"], en: "lentils", roles: ["protein", "staple"], category: "pantry", keeps: "pantry", kcal: 352, protein: 24.6, fat: 1.1, carbs: 63.4, minG: 30, maxG: 120, tags: [], sodium: 6, addedSugar: 0, proteinCategory: "legume", source: usda(172420, "Lentils, raw") },
  { id: "chickpeas_dry", zh: "干鹰嘴豆", aliases: ["鹰嘴豆干", "干鸡心豆", "干埃及豆"], en: "chickpeas", roles: ["protein", "staple"], category: "pantry", keeps: "pantry", kcal: 378, protein: 20.5, fat: 6, carbs: 63, minG: 30, maxG: 120, tags: [], sodium: 24, addedSugar: 0, proteinCategory: "legume", source: usda(173756, "Chickpeas (garbanzo beans, bengal gram), mature seeds, raw") },
  { id: "kidney_beans_dry", zh: "干红芸豆", aliases: ["红芸豆干", "干红腰豆", "干芸豆"], en: "kidney beans", roles: ["protein", "staple"], category: "pantry", keeps: "pantry", kcal: 333, protein: 23.6, fat: 0.8, carbs: 60, minG: 30, maxG: 120, tags: [], sodium: 24, addedSugar: 0, proteinCategory: "legume", source: usda(175193, "Beans, kidney, all types, mature seeds, raw") },
  { id: "feta", zh: "菲达奶酪", aliases: ["菲达", "希腊白奶酪"], en: "feta", roles: ["dairy", "fat"], category: "dairy", keeps: "w1", kcal: 265, protein: 14.2, fat: 21.5, carbs: 3.9, minG: 10, maxG: 40, tags: ["dairy"], sodium: 1139, addedSugar: 0, proteinCategory: "dairy", source: usda(173420, "Cheese, feta") },
  { id: "corn_tortilla", zh: "玉米饼皮", aliases: ["玉米薄饼", "墨西哥玉米饼"], en: "corn tortillas", roles: ["staple"], category: "grains", keeps: "w1", kcal: 218, protein: 5.7, fat: 2.9, carbs: 44.6, minG: 24, maxG: 150, tags: [], sodium: 45, addedSugar: 0, piece: { grams: 24, label: "张" }, source: usda(175036, "Tortillas, ready-to-bake or -fry, corn") },
  { id: "breadcrumbs", zh: "面包糠", aliases: ["面包屑", "日式面包糠"], en: "breadcrumbs", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 395, protein: 13.4, fat: 5.3, carbs: 72, minG: 5, maxG: 30, tags: ["gluten"], sodium: 732, addedSugar: 6.2, source: usda(174928, "Bread, crumbs, dry, grated, plain") },
  { id: "sesame_seeds", zh: "芝麻", aliases: ["白芝麻", "黑芝麻", "熟芝麻"], en: "sesame seed", roles: ["fat"], category: "pantry", keeps: "pantry", kcal: 573, protein: 17.7, fat: 49.7, carbs: 23.5, minG: 2, maxG: 15, defaultG: 5, tags: [], sodium: 11, addedSugar: 0, source: usda(170150, "Seeds, sesame seeds, whole, dried") },
  { id: "cornstarch", zh: "玉米淀粉", aliases: ["淀粉", "太白粉", "生粉", "芡粉"], en: "cornstarch", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 381, protein: 0.3, fat: 0.1, carbs: 91.3, minG: 1, maxG: 10, tags: [], sodium: 9, addedSugar: 0, source: usda(169698, "Cornstarch") },
  { id: "black_soybean_dry", zh: "黑豆（干）", aliases: ["黑大豆", "青仁黑豆"], en: "dried black soybeans", roles: ["protein"], category: "pantry", keeps: "pantry", kcal: 340, protein: 37, fat: 14.2, carbs: 33.7, minG: 5, maxG: 60, tags: ["soy"], sodium: 4, addedSugar: 0, proteinCategory: "soy", source: tw("H0605101", "青仁黑豆") },
  { id: "adzuki_beans_dry", zh: "红豆（干）", aliases: ["赤小豆", "红小豆", "赤豆"], en: "dried adzuki beans", roles: ["protein", "staple"], category: "pantry", keeps: "pantry", kcal: 290, protein: 20.9, fat: 0.6, carbs: 61.5, minG: 5, maxG: 100, tags: [], sodium: 1, addedSugar: 0, proteinCategory: "legume", source: tw("H0405101", "紅豆") },
  { id: "red_dates_dried", zh: "红枣（干）", aliases: ["干红枣", "大枣", "枣干"], en: "dried red dates", roles: ["fruit"], category: "pantry", keeps: "pantry", kcal: 281, protein: 4.7, fat: 0.5, carbs: 72.5, minG: 5, maxG: 40, tags: [], sodium: 5, addedSugar: 0, source: usda(168152, "Jujube, Chinese, fresh, dried") },
  { id: "basa_fillet", zh: "龙利鱼", aliases: ["巴沙鱼", "巴沙鱼片", "冷冻龙利鱼", "龙利鱼片", "鲶鱼片"], en: "white fish fillets", roles: ["protein"], category: "frozen", keeps: "w2plus", kcal: 88, protein: 18.6, fat: 1.8, carbs: 0, minG: 80, maxG: 300, tags: ["seafood", "fish"], sodium: 27, addedSugar: 0, proteinCategory: "seafood", source: { kind: "label", note: "USDA FDC Branded 2099832, swai (Pangasius hypophthalmus) fillets, per 100 g; ingredient list is the fish only" } },
  { id: "coriander", zh: "香菜", aliases: ["芫荽", "鲜香菜"], en: "coriander", ...herb(), kcal: 23, protein: 2.1, fat: 0.5, carbs: 3.7, sodium: 46, source: usda(169997, "Coriander (cilantro) leaves, raw") },
  { id: "parsley", zh: "欧芹", aliases: ["洋香菜", "巴西里", "鲜欧芹"], en: "parsley", ...herb(), kcal: 36, protein: 3, fat: 0.8, carbs: 6.3, sodium: 56, source: usda(170416, "Parsley, fresh") },
  { id: "basil", zh: "罗勒", aliases: ["鲜罗勒", "甜罗勒"], en: "basil", ...herb(), kcal: 23, protein: 3.2, fat: 0.6, carbs: 2.7, sodium: 4, source: usda(172232, "Basil, fresh") },
  { id: "dill", zh: "莳萝（鲜）", aliases: ["鲜莳萝"], en: "dill", ...herb(), kcal: 43, protein: 3.5, fat: 1.1, carbs: 7, sodium: 61, source: usda(172233, "Dill weed, fresh") },
  { id: "mint", zh: "薄荷", aliases: ["鲜薄荷", "留兰香"], en: "mint", ...herb(), kcal: 44, protein: 3.3, fat: 0.7, carbs: 8.4, sodium: 30, source: usda(173475, "Spearmint, fresh") }
];

// src/cooking/nutrition/food-columns.ts
var SODIUM_MG = {
  avocado: 8,
  braised_beef_shank: 64,
  frozen_shrimp: 225,
  white_shrimp: 178,
  egg: 147,
  egg_white: 183,
  tea_egg: 458,
  century_egg: 590,
  quail_egg: 89,
  firm_tofu: 2,
  soft_tofu: 32,
  frozen_tofu: 8,
  dried_tofu: 116,
  spiced_dried_tofu: 445,
  tofu_skin: 23,
  soy_milk_unsweetened: 2,
  frozen_edamame: 359,
  greek_yogurt: 36,
  plain_yogurt: 70,
  low_fat_milk: 28,
  whole_milk: 36,
  cottage_cheese: 308,
  cheese_slice: 1594,
  low_fat_cheese_slice: 1598,
  mozzarella: 619,
  canned_tuna_water: 247,
  canned_salmon: 408,
  canned_sardine: 307,
  canned_mackerel_tomato: 357,
  salmon: 39,
  frozen_tilapia_fillet: 46,
  cod: 54,
  hairtail: 54,
  scallop: 283,
  clam: 442,
  mussel: 301,
  squid: 239,
  chicken_breast: 33,
  chicken_thigh: 68,
  chicken_tender: 44,
  pork_tenderloin: 46,
  pork_loin: 40,
  lean_pork_leg: 41,
  ground_pork: 61,
  lean_beef: 58,
  beef_shank_raw: 63,
  beef_hotpot_slices: 57,
  sirloin_steak: 46,
  canned_chickpeas: 212,
  canned_black_beans: 218,
  canned_kidney_beans: 208,
  frozen_peas: 21,
  soybean_dry: 12,
  instant_white_rice: 16,
  rice_cooked: 2,
  brown_rice_cooked: 4,
  multigrain_rice_raw: 2,
  black_rice_raw: 3,
  millet_raw: 1,
  quinoa_cooked: 7,
  oats: 3,
  whole_wheat_toast: 455,
  wholegrain_toast: 355,
  white_toast: 443,
  whole_wheat_tortilla: 617,
  whole_wheat_pita: 421,
  steamed_bun: 182,
  whole_wheat_pasta_dry: 6,
  pasta_dry: 6,
  soba_dry: 733,
  soba_fresh: 136,
  dried_noodles: 362,
  fresh_noodles: 429,
  rice_noodles_dry: 197,
  sweet_potato: 51,
  purple_sweet_potato: 42,
  potato: 3,
  baby_potato: 7,
  sweet_corn_cob: 2,
  waxy_corn_cob: 1,
  frozen_corn: 3,
  chinese_yam: 2,
  taro: 5,
  broccoli: 13,
  frozen_broccoli: 11,
  cauliflower: 14,
  frozen_cauliflower: 33,
  spinach: 43,
  frozen_spinach: 46,
  carrot: 67,
  onion: 2,
  red_onion: 4,
  cabbage: 11,
  red_cabbage: 13,
  napa_cabbage: 24,
  bok_choy: 12,
  pak_choi_white: 6,
  water_spinach: 29,
  choy_sum: 21,
  gai_lan: 27,
  eggplant: 2,
  green_pepper: 4,
  red_bell_pepper: 1,
  yellow_bell_pepper: 1,
  cucumber: 3,
  loofah: 0,
  winter_melon: 2,
  bitter_melon: 1,
  zucchini: 0,
  green_beans: 4,
  frozen_green_beans: 3,
  snow_peas: 0,
  asparagus: 6,
  okra: 9,
  shiitake: 2,
  king_oyster_mushroom: 3,
  enoki: 2,
  button_mushroom: 19,
  wood_ear: 12,
  kelp_knot: 230,
  wakame: 9172,
  nori: 968,
  tomato: 2,
  cherry_tomato: 10,
  romaine: 20,
  iceberg_lettuce: 7,
  mung_bean_sprouts: 16,
  soybean_sprouts: 7,
  celery: 65,
  chinese_chives: 2,
  garlic_sprouts: 9,
  scallion: 1,
  leek: 1,
  ginger: 4,
  garlic: 4,
  white_radish: 27,
  lotus_root: 16,
  pumpkin: 1,
  pea_shoots: 4,
  frozen_mixed_veg: 47,
  banana: 0,
  apple: 3,
  blueberries: 0,
  frozen_blueberries: 1,
  kiwi: 3,
  orange: 5,
  mandarin: 2,
  grapes: 1,
  strawberries: 7,
  pear: 0,
  peach: 2,
  mango: 1,
  dragon_fruit: 0,
  watermelon: 1,
  cantaloupe: 12,
  papaya: 3,
  pineapple: 1,
  pomelo: 7,
  grapefruit: 4,
  guava: 0,
  cherries: 2,
  butter: 6,
  peanut_butter: 306,
  sesame_paste: 4,
  walnuts: 5,
  almonds: 20,
  cashews: 10,
  peanuts: 6,
  pistachios: 462,
  mixed_nuts: 4,
  chia_seeds: 16,
  flaxseed: 46,
  pumpkin_seeds: 395,
  light_soy_sauce: 4997,
  rice_vinegar: 8,
  black_vinegar: 1571,
  oyster_sauce: 5847,
  doubanjiang: 5042,
  chili_sauce: 4948,
  sweet_chili_sauce: 1968,
  garlic_chili_sauce: 5043,
  ketchup: 1116,
  teriyaki_sauce: 1840,
  curry_roux: 4180,
  miso: 4153,
  satay_sauce: 421,
  bbq_sauce: 2604,
  mapo_sauce: 1753,
  tomato_pasta_sauce: 768,
  pesto: 1211,
  mayonnaise: 980,
  japanese_dressing: 2853,
  curry_powder: 552,
  ground_cumin: 241,
  ground_black_pepper: 7,
  garlic_powder: 74,
  five_spice_powder: 98,
  ground_cinnamon: 10,
  smoked_paprika: 68,
  chili_powder_blend: 2867,
  poultry_seasoning: 27,
  dried_oregano: 25,
  dried_dill: 208,
  cajun_seasoning: 7920,
  lemon_pepper_seasoning: 11540,
  garlic_herb_seasoning: 1610,
  italian_seasoning: 2052,
  fajita_seasoning: 7304,
  taco_seasoning: 4240,
  bbq_seasoning: 8352,
  ready_chicken_breast: { mg: 214, source: { kind: "label", note: "Sainsbury's Chargrilled British Chicken Breast Slices, UK label per 100 g (Open Food Facts 00286558)" } },
  microwave_grain_rice: { mg: 8, source: { kind: "label", note: "Tesco Growers Harvest Microwave Wholegrain Rice, UK label per 100 g (Open Food Facts 5059697693564)" } },
  whole_wheat_bun: { mg: 182, source: { kind: "tw", code: "R2400201", name: "白饅頭" } },
  olive_oil: { mg: 2, source: { kind: "usda", fdcId: 171413, dataset: "SR Legacy", name: "Oil, olive, salad or cooking" } },
  sesame_oil: { mg: 0, source: { kind: "usda", fdcId: 171016, dataset: "SR Legacy", name: "Oil, sesame, salad or cooking" } },
  peanut_oil: { mg: 0, source: { kind: "usda", fdcId: 171410, dataset: "SR Legacy", name: "Oil, peanut, salad or cooking" } },
  canola_oil: { mg: 0, source: { kind: "usda", fdcId: 172336, dataset: "SR Legacy", name: "Oil, canola" } },
  honey: { mg: 4, source: { kind: "usda", fdcId: 169640, dataset: "SR Legacy", name: "Honey" } }
};
var ADDED_SUGAR_G = {
  peanut_butter: 17.9,
  sesame_paste: 0,
  light_soy_sauce: 14.7,
  rice_vinegar: 2.4,
  black_vinegar: 8.7,
  oyster_sauce: 32.2,
  doubanjiang: 12.2,
  chili_sauce: 11.5,
  sweet_chili_sauce: 28.1,
  garlic_chili_sauce: 7.8,
  ketchup: 26.7,
  teriyaki_sauce: 39.2,
  curry_roux: 10,
  miso: 18,
  satay_sauce: 10.4,
  bbq_sauce: 32.1,
  mapo_sauce: 23.1,
  tomato_pasta_sauce: 6.6,
  pesto: 4.6,
  mayonnaise: 11.4,
  japanese_dressing: 25.4,
  honey: 79.6,
  curry_powder: 0,
  ground_cumin: 0,
  ground_black_pepper: 0,
  garlic_powder: 0,
  five_spice_powder: 0,
  ground_cinnamon: 0,
  smoked_paprika: 0,
  chili_powder_blend: 0,
  poultry_seasoning: 0,
  dried_oregano: 0,
  dried_dill: 0,
  cajun_seasoning: 6.9,
  lemon_pepper_seasoning: 12,
  garlic_herb_seasoning: 4.2,
  italian_seasoning: 19.3,
  fajita_seasoning: 14.5,
  taco_seasoning: 11,
  bbq_seasoning: 19.1
};
var PROTEIN_CATEGORY = {
  ready_chicken_breast: "poultry",
  chicken_breast: "poultry",
  chicken_thigh: "poultry",
  chicken_tender: "poultry",
  braised_beef_shank: "meat",
  pork_tenderloin: "meat",
  pork_loin: "meat",
  lean_pork_leg: "meat",
  ground_pork: "meat",
  lean_beef: "meat",
  beef_shank_raw: "meat",
  beef_hotpot_slices: "meat",
  sirloin_steak: "meat",
  frozen_shrimp: "seafood",
  white_shrimp: "seafood",
  canned_tuna_water: "seafood",
  canned_salmon: "seafood",
  canned_sardine: "seafood",
  canned_mackerel_tomato: "seafood",
  salmon: "seafood",
  frozen_tilapia_fillet: "seafood",
  cod: "seafood",
  hairtail: "seafood",
  scallop: "seafood",
  clam: "seafood",
  mussel: "seafood",
  squid: "seafood",
  egg: "egg",
  egg_white: "egg",
  tea_egg: "egg",
  century_egg: "egg",
  quail_egg: "egg",
  firm_tofu: "soy",
  soft_tofu: "soy",
  frozen_tofu: "soy",
  dried_tofu: "soy",
  spiced_dried_tofu: "soy",
  tofu_skin: "soy",
  soy_milk_unsweetened: "soy",
  frozen_edamame: "soy",
  soybean_dry: "soy",
  soybean_sprouts: "soy",
  greek_yogurt: "dairy",
  plain_yogurt: "dairy",
  low_fat_milk: "dairy",
  whole_milk: "dairy",
  cottage_cheese: "dairy",
  cheese_slice: "dairy",
  low_fat_cheese_slice: "dairy",
  mozzarella: "dairy",
  canned_chickpeas: "legume",
  canned_black_beans: "legume",
  canned_kidney_beans: "legume"
};
var NOT_FREEZABLE = new Set([
  "egg",
  "egg_white",
  "tea_egg",
  "century_egg",
  "quail_egg",
  "firm_tofu",
  "soft_tofu",
  "potato",
  "baby_potato",
  "spinach",
  "bok_choy",
  "pak_choi_white",
  "water_spinach",
  "choy_sum",
  "gai_lan",
  "pea_shoots",
  "chinese_chives",
  "romaine",
  "iceberg_lettuce",
  "mung_bean_sprouts",
  "soybean_sprouts",
  "cucumber",
  "greek_yogurt",
  "plain_yogurt",
  "cottage_cheese",
  "low_fat_milk",
  "whole_milk",
  "soy_milk_unsweetened",
  "mayonnaise",
  "avocado"
]);
var PIECE_G = {
  apple: { grams: 182, label: "个", fdcId: 171688 },
  banana: { grams: 118, label: "根", fdcId: 173944 },
  orange: { grams: 131, label: "个", fdcId: 169097 },
  mandarin: { grams: 88, label: "个", fdcId: 169105 },
  kiwi: { grams: 69, label: "个", fdcId: 168153 },
  pear: { grams: 178, label: "个", fdcId: 169118 },
  peach: { grams: 150, label: "个", fdcId: 169928 },
  mango: { grams: 336, label: "个", fdcId: 169910 },
  avocado: { grams: 201, label: "个", fdcId: 171705 },
  grapefruit: { grams: 246, label: "个", fdcId: 174673 },
  pomelo: { grams: 609, label: "个", fdcId: 167754 },
  tomato: { grams: 123, label: "个", fdcId: 170457 },
  onion: { grams: 110, label: "个", fdcId: 170000 },
  red_onion: { grams: 110, label: "个", fdcId: 170000 },
  carrot: { grams: 61, label: "根", fdcId: 170393 },
  potato: { grams: 213, label: "个", fdcId: 170026 },
  sweet_potato: { grams: 130, label: "个", fdcId: 168482 },
  purple_sweet_potato: { grams: 130, label: "个", fdcId: 168482 },
  cucumber: { grams: 301, label: "根", fdcId: 168409 },
  eggplant: { grams: 548, label: "个", fdcId: 169228 },
  zucchini: { grams: 196, label: "根", fdcId: 169291 },
  green_pepper: { grams: 119, label: "个", fdcId: 170427 },
  red_bell_pepper: { grams: 119, label: "个", fdcId: 170108 },
  yellow_bell_pepper: { grams: 186, label: "个", fdcId: 169383 },
  sweet_corn_cob: { grams: 102, label: "根", fdcId: 169998 },
  waxy_corn_cob: { grams: 102, label: "根", fdcId: 169998 },
  cauliflower: { grams: 588, label: "颗", fdcId: 169986 },
  cabbage: { grams: 908, label: "颗", fdcId: 169975 },
  shiitake: { grams: 19, label: "朵", fdcId: 169242 }
};
var SOLD_PIECE_G = {
  cantaloupe: { grams: 800, label: "个" },
  pineapple: { grams: 900, label: "个" },
  papaya: { grams: 350, label: "个" },
  guava: { grams: 150, label: "个" },
  dragon_fruit: { grams: 300, label: "个" }
};
var DEEP_COLOR = new Set([
  "spinach",
  "frozen_spinach",
  "broccoli",
  "frozen_broccoli",
  "bok_choy",
  "pak_choi_white",
  "water_spinach",
  "choy_sum",
  "gai_lan",
  "pea_shoots",
  "romaine",
  "green_beans",
  "frozen_green_beans",
  "green_pepper",
  "chinese_chives",
  "tomato",
  "cherry_tomato",
  "carrot",
  "red_bell_pepper",
  "pumpkin",
  "red_cabbage"
]);
var AROMATIC = new Set([
  "onion",
  "red_onion",
  "garlic",
  "ginger",
  "scallion",
  "leek",
  "crushed_tomatoes"
]);
var WHOLE_GRAIN = new Set([
  "brown_rice_cooked",
  "microwave_grain_rice",
  "multigrain_rice_raw",
  "black_rice_raw",
  "millet_raw",
  "quinoa_cooked",
  "oats",
  "whole_wheat_toast",
  "wholegrain_toast",
  "whole_wheat_tortilla",
  "whole_wheat_pita",
  "whole_wheat_bun",
  "whole_wheat_pasta_dry",
  "soba_dry",
  "soba_fresh",
  "sweet_corn_cob",
  "waxy_corn_cob",
  "frozen_corn",
  "corn_tortilla"
]);
var CALCIUM_SOURCE = {
  low_fat_milk: 200,
  whole_milk: 200,
  plain_yogurt: 100,
  greek_yogurt: 100,
  cottage_cheese: 200,
  cheese_slice: 20,
  low_fat_cheese_slice: 20,
  mozzarella: 20,
  feta: 20,
  firm_tofu: 100,
  frozen_tofu: 100,
  dried_tofu: 50,
  spiced_dried_tofu: 50,
  canned_sardine: 50,
  canned_salmon: 60,
  sesame_paste: 15,
  bok_choy: 100,
  pak_choi_white: 100,
  gai_lan: 100
};
var RETAIL_PACK = {
  chicken_thigh: { grams: 500, kind: "box", openDays: 1 },
  chicken_breast: { grams: 500, kind: "box", openDays: 1 },
  beef_shank_raw: { grams: 600, kind: "box", openDays: 1 },
  lean_beef: { grams: 500, kind: "box", openDays: 1 },
  lean_pork_leg: { grams: 500, kind: "box", openDays: 1 },
  pork_loin: { grams: 500, kind: "box", openDays: 1 },
  pork_tenderloin: { grams: 500, kind: "box", openDays: 1 },
  salmon: { grams: 300, kind: "box", openDays: 1 },
  white_shrimp: { grams: 400, kind: "box", openDays: 1 },
  ready_chicken_breast: { grams: 200, kind: "box", openDays: 3 },
  firm_tofu: { grams: 400, kind: "block", openDays: 3 },
  soy_milk_unsweetened: { grams: 1000, kind: "carton", openDays: 7 },
  low_fat_milk: { grams: 1000, kind: "carton", openDays: 7 },
  whole_milk: { grams: 1000, kind: "carton", openDays: 7 },
  greek_yogurt: { grams: 500, kind: "box", openDays: 7 },
  plain_yogurt: { grams: 500, kind: "box", openDays: 7 },
  fresh_noodles: { grams: 500, kind: "bag", openDays: 3 },
  soba_fresh: { grams: 400, kind: "bag", openDays: 3 },
  corn_tortilla: { grams: 300, kind: "bag", openDays: 10 },
  whole_wheat_pita: { grams: 300, kind: "bag", openDays: 7 },
  whole_wheat_toast: { grams: 450, kind: "loaf", openDays: 7 },
  wholegrain_toast: { grams: 450, kind: "loaf", openDays: 7 },
  white_toast: { grams: 450, kind: "loaf", openDays: 7 },
  spinach: { grams: 300, kind: "bag", openDays: 3 },
  bok_choy: { grams: 500, kind: "bag", openDays: 4 },
  romaine: { grams: 300, kind: "head", openDays: 5 },
  cherry_tomato: { grams: 300, kind: "box", openDays: 5 },
  green_beans: { grams: 450, kind: "bag", openDays: 5 },
  button_mushroom: { grams: 250, kind: "box", openDays: 5 },
  shiitake: { grams: 150, kind: "box", openDays: 5 },
  celery: { grams: 450, kind: "bunch", openDays: 7 },
  napa_cabbage: { grams: 1000, kind: "head", openDays: 7 },
  red_cabbage: { grams: 700, kind: "head", openDays: 7 },
  white_radish: { grams: 500, kind: "head", openDays: 7 },
  winter_melon: { grams: 500, kind: "block", openDays: 3 },
  chinese_yam: { grams: 400, kind: "bag", openDays: 7 },
  blueberries: { grams: 170, kind: "box", openDays: 5 },
  strawberries: { grams: 450, kind: "box", openDays: 3 },
  grapes: { grams: 500, kind: "bag", openDays: 5 },
  cherries: { grams: 450, kind: "box", openDays: 4 },
  watermelon: { grams: 1000, kind: "block", openDays: 3 },
  pumpkin: { grams: 600, kind: "block", openDays: 5 },
  baby_potato: { grams: 700, kind: "bag", openDays: 14 },
  frozen_spinach: { grams: 450, kind: "bag", openDays: 30 },
  frozen_broccoli: { grams: 450, kind: "bag", openDays: 30 },
  frozen_peas: { grams: 450, kind: "bag", openDays: 30 },
  frozen_corn: { grams: 450, kind: "bag", openDays: 30 },
  frozen_green_beans: { grams: 450, kind: "bag", openDays: 30 },
  frozen_edamame: { grams: 350, kind: "bag", openDays: 30 },
  frozen_blueberries: { grams: 340, kind: "bag", openDays: 30 },
  cod: { grams: 450, kind: "bag", openDays: 30 },
  basa_fillet: { grams: 450, kind: "bag", openDays: 30 },
  frozen_tilapia_fillet: { grams: 450, kind: "bag", openDays: 30 },
  beef_hotpot_slices: { grams: 500, kind: "box", openDays: 30 },
  sirloin_steak: { grams: 400, kind: "box", openDays: 30 },
  canned_kidney_beans: { grams: 240, labelG: 400, kind: "can", openDays: 3 },
  canned_black_beans: { grams: 240, labelG: 400, kind: "can", openDays: 3 },
  canned_chickpeas: { grams: 240, labelG: 400, kind: "can", openDays: 3 },
  crushed_tomatoes: { grams: 400, kind: "can", openDays: 3 },
  canned_mackerel_tomato: { grams: 400, kind: "can", openDays: 3 },
  canned_tuna_water: { grams: 120, labelG: 150, kind: "can", openDays: 3 },
  canned_sardine: { grams: 90, labelG: 120, kind: "can", openDays: 3 },
  oats: { grams: 500, kind: "bag", openDays: 90 },
  millet_raw: { grams: 500, kind: "bag", openDays: 90 },
  multigrain_rice_raw: { grams: 1000, kind: "bag", openDays: 90 },
  pasta_dry: { grams: 500, kind: "box", openDays: 90 },
  whole_wheat_pasta_dry: { grams: 500, kind: "box", openDays: 90 },
  rice_noodles_dry: { grams: 400, kind: "bag", openDays: 90 },
  steamed_bun: { grams: 400, kind: "bag", openDays: 7 },
  whole_wheat_tortilla: { grams: 300, kind: "bag", openDays: 10 },
  adzuki_beans_dry: { grams: 500, kind: "bag", openDays: 90 },
  black_soybean_dry: { grams: 500, kind: "bag", openDays: 90 },
  soybean_dry: { grams: 500, kind: "bag", openDays: 90 },
  lentils_dry: { grams: 500, kind: "bag", openDays: 90 },
  red_dates_dried: { grams: 250, kind: "bag", openDays: 90 },
  nori: { grams: 50, kind: "bag", openDays: 90 },
  almonds: { grams: 200, kind: "bag", openDays: 90 },
  walnuts: { grams: 200, kind: "bag", openDays: 90 },
  peanuts: { grams: 200, kind: "bag", openDays: 90 },
  mixed_nuts: { grams: 175, kind: "box", openDays: 90 },
  cheese_slice: { grams: 200, kind: "box", openDays: 14 },
  low_fat_cheese_slice: { grams: 200, kind: "box", openDays: 14 },
  rice_cooked: { grams: 2800, labelG: 1000, kind: "bag", openDays: 180 },
  brown_rice_cooked: { grams: 3000, labelG: 1000, kind: "bag", openDays: 180 },
  quinoa_cooked: { grams: 1500, labelG: 500, kind: "bag", openDays: 180 },
  wood_ear: { grams: 400, labelG: 50, kind: "bag", openDays: 180 },
  olive_oil: { grams: 460, kind: "bottle", openDays: 180 },
  canola_oil: { grams: 900, kind: "bottle", openDays: 180 },
  peanut_oil: { grams: 900, kind: "bottle", openDays: 180 },
  sesame_oil: { grams: 180, kind: "bottle", openDays: 180 },
  butter: { grams: 200, kind: "block", openDays: 30 },
  mozzarella: { grams: 200, kind: "bag", openDays: 5 },
  peanut_butter: { grams: 340, kind: "jar", openDays: 90 },
  sesame_paste: { grams: 200, kind: "jar", openDays: 90 },
  cashews: { grams: 200, kind: "bag", openDays: 90 },
  pistachios: { grams: 200, kind: "bag", openDays: 90 },
  chia_seeds: { grams: 200, kind: "bag", openDays: 90 },
  flaxseed: { grams: 200, kind: "bag", openDays: 90 },
  pumpkin_seeds: { grams: 200, kind: "bag", openDays: 90 },
  sesame_seeds: { grams: 100, kind: "bag", openDays: 90 },
  light_soy_sauce: { grams: 500, kind: "bottle", openDays: 180 },
  reduced_salt_soy_sauce: { grams: 500, kind: "bottle", openDays: 180 },
  rice_vinegar: { grams: 500, kind: "bottle", openDays: 180 },
  black_vinegar: { grams: 500, kind: "bottle", openDays: 180 },
  oyster_sauce: { grams: 500, kind: "bottle", openDays: 90 },
  fish_sauce: { grams: 300, kind: "bottle", openDays: 180 },
  mirin: { grams: 300, kind: "bottle", openDays: 90 },
  teriyaki_sauce: { grams: 250, kind: "bottle", openDays: 30 },
  ketchup: { grams: 340, kind: "bottle", openDays: 180 },
  bbq_sauce: { grams: 500, kind: "bottle", openDays: 120 },
  sweet_chili_sauce: { grams: 300, kind: "bottle", openDays: 90 },
  sriracha: { grams: 260, kind: "bottle", openDays: 180 },
  japanese_dressing: { grams: 250, kind: "bottle", openDays: 60 },
  mayonnaise: { grams: 400, kind: "jar", openDays: 60 },
  honey: { grams: 340, kind: "jar", openDays: 365 },
  doubanjiang: { grams: 300, kind: "jar", openDays: 90 },
  chili_sauce: { grams: 200, kind: "jar", openDays: 90 },
  garlic_chili_sauce: { grams: 200, kind: "jar", openDays: 90 },
  hoisin_sauce: { grams: 250, kind: "jar", openDays: 90 },
  gochujang: { grams: 250, kind: "jar", openDays: 90 },
  chili_crisp: { grams: 280, kind: "jar", openDays: 90 },
  satay_sauce: { grams: 200, kind: "jar", openDays: 60 },
  mapo_sauce: { grams: 100, kind: "bag", openDays: 3 },
  miso: { grams: 400, kind: "box", openDays: 90 },
  tomato_pasta_sauce: { grams: 680, kind: "jar", openDays: 5 },
  red_curry_paste: { grams: 110, kind: "jar", openDays: 30 },
  tikka_masala_paste: { grams: 280, kind: "jar", openDays: 30 },
  harissa: { grams: 200, kind: "jar", openDays: 30 },
  garlic_paste: { grams: 90, kind: "jar", openDays: 30 },
  ginger_paste: { grams: 90, kind: "jar", openDays: 30 },
  stock_paste: { grams: 230, kind: "jar", openDays: 90 },
  curry_roux: { grams: 200, kind: "box", openDays: 90 },
  curry_powder: { grams: 50, kind: "jar", openDays: 365 },
  ground_cumin: { grams: 40, kind: "jar", openDays: 365 },
  garlic_powder: { grams: 60, kind: "jar", openDays: 365 },
  five_spice_powder: { grams: 30, kind: "bag", openDays: 365 },
  ground_cinnamon: { grams: 40, kind: "jar", openDays: 365 },
  ground_ginger: { grams: 40, kind: "jar", openDays: 365 },
  smoked_paprika: { grams: 50, kind: "jar", openDays: 365 },
  chili_powder_blend: { grams: 60, kind: "jar", openDays: 365 },
  poultry_seasoning: { grams: 30, kind: "jar", openDays: 365 },
  dried_oregano: { grams: 15, kind: "jar", openDays: 365 },
  dried_dill: { grams: 15, kind: "jar", openDays: 365 },
  italian_seasoning: { grams: 20, kind: "jar", openDays: 365 },
  zaatar: { grams: 50, kind: "jar", openDays: 365 },
  sichuan_pepper_powder: { grams: 30, kind: "bag", openDays: 365 },
  cajun_seasoning: { grams: 60, kind: "jar", openDays: 365 },
  lemon_pepper_seasoning: { grams: 60, kind: "jar", openDays: 365 },
  garlic_herb_seasoning: { grams: 60, kind: "jar", openDays: 365 },
  bbq_seasoning: { grams: 60, kind: "jar", openDays: 365 },
  fajita_seasoning: { grams: 30, kind: "bag", openDays: 365 },
  taco_seasoning: { grams: 30, kind: "bag", openDays: 365 },
  light_coconut_milk: { grams: 400, kind: "can", openDays: 3 },
  low_sodium_stock: { grams: 1000, kind: "carton", openDays: 4 },
  breadcrumbs: { grams: 200, kind: "bag", openDays: 90 },
  cornstarch: { grams: 400, kind: "bag", openDays: 365 }
};
var ASSUMED_HOME = new Set(["salt", "ground_black_pepper", "white_sugar"]);
var KEEPS_OVERRIDES = {
  soy_milk_unsweetened: "w1"
};
var CHILL_AFTER_OPENING = new Set([
  "oyster_sauce",
  "hoisin_sauce",
  "doubanjiang",
  "chili_sauce",
  "sweet_chili_sauce",
  "garlic_chili_sauce",
  "gochujang",
  "sriracha",
  "garlic_paste",
  "ginger_paste",
  "ketchup",
  "mayonnaise",
  "japanese_dressing",
  "pesto",
  "tomato_pasta_sauce",
  "miso",
  "satay_sauce",
  "bbq_sauce",
  "teriyaki_sauce",
  "mapo_sauce",
  "red_curry_paste",
  "tikka_masala_paste",
  "harissa",
  "sesame_paste"
]);
var ROOM_TEMPERATURE = new Set([
  "onion",
  "red_onion",
  "garlic",
  "potato",
  "baby_potato",
  "sweet_potato",
  "purple_sweet_potato",
  "taro",
  "pumpkin",
  "banana",
  "mango",
  "avocado",
  "orange",
  "mandarin",
  "pomelo",
  "grapefruit",
  "lemon",
  "apple"
]);
var BOUGHT_DRY = { rice_cooked: "大米", brown_rice_cooked: "糙米", quinoa_cooked: "藜麦", wood_ear: "干木耳" };
var NUTRIENT_OVERRIDES = {
  avocado: {
    kcal: 167,
    protein: 2,
    fat: 15.4,
    carbs: 8.6,
    source: { kind: "usda", fdcId: 171706, dataset: "SR Legacy", name: "Avocados, raw, California" }
  }
};
var EXTRA_ALIASES = {
  chicken_thigh: ["鸡腿", "鸡腿块", "带骨鸡腿", "鸡腿肉丁"],
  chicken_breast: ["鸡胸肉", "鸡胸脯", "鸡胸脯肉", "鸡胸肉丁", "鸡肉丁", "鸡丁"],
  beef_shank_raw: ["牛腱子", "生牛腱", "牛展"],
  spiced_dried_tofu: ["卤豆干"],
  frozen_shrimp: ["冷冻虾仁", "大虾仁", "鲜虾仁"],
  salmon: ["三文鱼排", "三文鱼柳"],
  cod: ["鳕鱼块", "鳕鱼排"],
  brown_rice_cooked: ["糙米"],
  rice_cooked: ["大米", "白米"],
  quinoa_cooked: ["藜麦"],
  red_bell_pepper: ["红菜椒"],
  black_soybean_dry: ["干黑豆", "黑豆干", "黑豆（干）", "生黑豆"],
  soybean_dry: ["干黄豆", "黄豆（干）", "生黄豆"],
  wood_ear: ["干木耳", "水发木耳"]
};

// src/cooking/nutrition/swap-groups.ts
var SWAP_GROUPS = [
  {
    id: "beans",
    basis: "protein",
    tiers: [
      ["canned_kidney_beans", "canned_chickpeas", "canned_black_beans"],
      ["kidney_beans_dry", "chickpeas_dry", "black_soybean_dry"],
      ["frozen_edamame", "firm_tofu"]
    ]
  },
  { id: "flatbread", basis: "kcal", tiers: [["whole_wheat_pita", "corn_tortilla", "whole_wheat_tortilla", "steamed_bun"]] },
  { id: "noodles", basis: "kcal", tiers: [["soba_dry", "whole_wheat_pasta_dry", "pasta_dry", "rice_noodles_dry"]] },
  { id: "whole_grains", basis: "kcal", tiers: [["brown_rice_cooked", "multigrain_rice_raw", "quinoa_cooked", "millet_raw"]] },
  { id: "white_fish", basis: "protein", tiers: [["cod", "frozen_tilapia_fillet", "basa_fillet"]] },
  {
    id: "canned_fish",
    basis: "protein",
    tiers: [["canned_tuna_water", "canned_salmon", "canned_mackerel_tomato", "canned_sardine"]]
  },
  { id: "leafy_greens", basis: "weight", tiers: [["spinach", "bok_choy"]] }
];
var BY_ID = new Map(SWAP_GROUPS.map((g) => [g.id, g]));
function swapGroupById(id) {
  return BY_ID.get(id);
}
var SWAP_GROUP_OF = new Map(SWAP_GROUPS.flatMap((g) => g.tiers.flat().map((food) => [food, g.id])));

// src/cooking/nutrition/food-table.ts
var FOOD_TABLE = [
  { id: "ready_chicken_breast", zh: "即食鸡胸肉", aliases: ["鸡胸肉即食", "即食鸡胸"], en: "chicken breast", roles: ["protein"], category: "protein", keeps: "w1", kcal: 118, protein: 23, fat: 2, carbs: 2, minG: 60, maxG: 250, tags: ["poultry"], source: { kind: "label", note: "Typical plain ready-to-eat chicken breast pack" } },
  { id: "braised_beef_shank", zh: "卤牛腱（熟）", aliases: ["卤牛肉", "酱牛肉"], en: "beef", roles: ["protein"], category: "protein", keeps: "d3-5", kcal: 201, protein: 33.7, fat: 6.4, carbs: 0, minG: 60, maxG: 200, tags: ["beef"], source: { kind: "usda", fdcId: 169442, dataset: "SR Legacy", name: 'Beef, shank crosscuts, separable lean only, trimmed to 1/4" fat, choice, cooked, simmered' } },
  { id: "frozen_shrimp", zh: "冻虾仁", aliases: ["虾仁"], en: "raw frozen prawns", roles: ["protein"], category: "frozen", keeps: "w2plus", kcal: 73, protein: 16.3, fat: 0.4, carbs: 1.3, minG: 80, maxG: 300, tags: ["seafood"], source: { kind: "tw", code: "J2200401", name: "海鱸蝦仁" } },
  { id: "white_shrimp", zh: "白虾（去壳）", aliases: ["大虾", "鲜虾"], en: "prawn", roles: ["protein"], category: "protein", keeps: "d1-2", kcal: 96, protein: 21.4, fat: 0.5, carbs: 0, minG: 80, maxG: 300, tags: ["seafood"], source: { kind: "tw", code: "J2100902", name: "白對蝦(小)" } },
  { id: "egg", zh: "鸡蛋", aliases: ["蛋", "水煮蛋", "煮鸡蛋"], en: "egg", roles: ["protein"], category: "protein", keeps: "w2plus", kcal: 132, protein: 12.5, fat: 8.6, carbs: 2, minG: 50, maxG: 150, unit: { grams: 50, label: "个" }, tags: ["egg"], source: { kind: "tw", code: "K0100102", name: "雞蛋(黃殼)" } },
  { id: "egg_white", zh: "鸡蛋白", aliases: ["蛋清", "蛋白"], en: "egg white", roles: ["protein"], category: "protein", keeps: "d3-5", kcal: 50, protein: 11.2, fat: 0.1, carbs: 0.5, minG: 30, maxG: 200, tags: ["egg"], source: { kind: "tw", code: "K01061", name: "雞蛋白平均值" } },
  { id: "tea_egg", zh: "茶叶蛋", aliases: ["卤蛋"], en: "egg", roles: ["protein"], category: "protein", keeps: "d3-5", kcal: 143, protein: 13.8, fat: 9.4, carbs: 0.9, minG: 50, maxG: 150, unit: { grams: 50, label: "个" }, tags: ["egg"], source: { kind: "tw", code: "K0112102", name: "茶葉蛋(浸泡隔夜)" } },
  { id: "century_egg", zh: "皮蛋", aliases: ["松花蛋"], en: "century egg", roles: ["protein"], category: "protein", keeps: "w2plus", kcal: 164, protein: 12.8, fat: 11.4, carbs: 2.7, minG: 50, maxG: 120, unit: { grams: 60, label: "个" }, tags: ["egg"], source: { kind: "tw", code: "K0213101", name: "鴨皮蛋" } },
  { id: "quail_egg", zh: "鹌鹑蛋", aliases: [], en: "quail egg", roles: ["protein"], category: "protein", keeps: "w2plus", kcal: 163, protein: 12.3, fat: 12.1, carbs: 0, minG: 30, maxG: 100, unit: { grams: 10, label: "个" }, tags: ["egg"], source: { kind: "tw", code: "K0311101", name: "鵪鶉水煮蛋" } },
  { id: "firm_tofu", zh: "北豆腐", aliases: ["老豆腐", "卤水豆腐", "板豆腐", "传统豆腐"], en: "firm tofu", roles: ["protein"], category: "protein", keeps: "d3-5", kcal: 87, protein: 8.5, fat: 3.4, carbs: 6, minG: 80, maxG: 300, tags: ["soy"], source: { kind: "tw", code: "R4700901", name: "傳統豆腐" } },
  { id: "soft_tofu", zh: "嫩豆腐", aliases: ["南豆腐", "内酯豆腐"], en: "tofu", roles: ["protein"], category: "protein", keeps: "d3-5", kcal: 51, protein: 4.9, fat: 3, carbs: 1.6, minG: 100, maxG: 350, tags: ["soy"], source: { kind: "tw", code: "R4701201", name: "嫩豆腐" } },
  { id: "frozen_tofu", zh: "冻豆腐", aliases: [], en: "tofu", roles: ["protein"], category: "frozen", keeps: "w2plus", kcal: 127, protein: 12.9, fat: 7.1, carbs: 3.9, minG: 80, maxG: 250, tags: ["soy"], source: { kind: "tw", code: "R4701001", name: "冷凍豆腐" } },
  { id: "dried_tofu", zh: "豆干", aliases: ["豆腐干", "白干"], en: "tofu", roles: ["protein"], category: "protein", keeps: "d3-5", kcal: 155, protein: 17.4, fat: 8.6, carbs: 3.5, minG: 50, maxG: 200, tags: ["soy"], source: { kind: "tw", code: "R4700203", name: "小方豆干" } },
  { id: "spiced_dried_tofu", zh: "五香豆干", aliases: ["香干"], en: "tofu", roles: ["protein"], category: "protein", keeps: "d3-5", kcal: 192, protein: 19.3, fat: 10.6, carbs: 6.2, minG: 50, maxG: 200, tags: ["soy"], source: { kind: "tw", code: "R4700202", name: "五香豆干" } },
  { id: "tofu_skin", zh: "豆腐皮", aliases: ["油皮", "腐皮"], en: "tofu skin", roles: ["protein"], category: "protein", keeps: "w1", kcal: 208, protein: 25.3, fat: 11, carbs: 2.4, minG: 30, maxG: 120, tags: ["soy"], source: { kind: "tw", code: "R4700401", name: "豆腐皮" } },
  { id: "soy_milk_unsweetened", zh: "无糖豆浆", aliases: ["豆浆", "豆奶"], en: "soya milk", roles: ["protein", "dairy"], category: "dairy", keeps: "d3-5", kcal: 32, protein: 3.6, fat: 1.9, carbs: 0.7, minG: 200, maxG: 500, tags: ["soy"], source: { kind: "tw", code: "H1150201", name: "豆漿(無糖)" } },
  { id: "frozen_edamame", zh: "冷冻毛豆仁", aliases: ["毛豆", "毛豆仁", "青豆"], en: "edamame", roles: ["protein", "veg"], category: "frozen", keeps: "w2plus", kcal: 121, protein: 12.5, fat: 6.1, carbs: 9.8, minG: 50, maxG: 200, tags: ["soy"], source: { kind: "tw", code: "H1100301", name: "冷凍毛豆仁" } },
  { id: "greek_yogurt", zh: "无糖希腊酸奶", aliases: ["希腊酸奶", "希腊式酸奶"], en: "greek yogurt", roles: ["protein", "dairy"], category: "dairy", keeps: "w1", kcal: 59, protein: 10.2, fat: 0.4, carbs: 3.6, minG: 100, maxG: 350, tags: ["dairy"], source: { kind: "usda", fdcId: 170894, dataset: "SR Legacy", name: "Yogurt, Greek, plain, nonfat (Includes foods for USDA's Food Distribution Program)" } },
  { id: "plain_yogurt", zh: "无糖酸奶", aliases: ["原味酸奶", "酸奶"], en: "yogurt", roles: ["protein", "dairy"], category: "dairy", keeps: "w1", kcal: 63, protein: 5.2, fat: 1.6, carbs: 7, minG: 100, maxG: 300, tags: ["dairy"], source: { kind: "usda", fdcId: 170886, dataset: "SR Legacy", name: "Yogurt, plain, low fat" } },
  { id: "low_fat_milk", zh: "低脂牛奶", aliases: ["低脂奶", "牛奶"], en: "milk", roles: ["protein", "dairy"], category: "dairy", keeps: "w1", kcal: 43, protein: 3.3, fat: 1.1, carbs: 5, minG: 200, maxG: 500, tags: ["dairy"], source: { kind: "tw", code: "L0106101", name: "低脂鮮乳" } },
  { id: "whole_milk", zh: "全脂牛奶", aliases: ["纯牛奶", "鲜牛奶"], en: "milk", roles: ["protein", "dairy"], category: "dairy", keeps: "w1", kcal: 63, protein: 3.2, fat: 3.6, carbs: 4.6, minG: 200, maxG: 500, tags: ["dairy"], source: { kind: "tw", code: "L0102103", name: "全脂鮮乳(6月取樣)" } },
  { id: "cottage_cheese", zh: "茅屋奶酪", aliases: ["农家奶酪", "白软干酪"], en: "cheese", roles: ["protein", "dairy"], category: "dairy", keeps: "w1", kcal: 81, protein: 10.4, fat: 2.3, carbs: 4.8, minG: 80, maxG: 250, tags: ["dairy"], source: { kind: "usda", fdcId: 172182, dataset: "SR Legacy", name: "Cheese, cottage, lowfat, 2% milkfat" } },
  { id: "cheese_slice", zh: "奶酪片", aliases: ["芝士片", "起司片"], en: "cheese", roles: ["dairy", "fat"], category: "dairy", keeps: "w2plus", kcal: 309, protein: 18.3, fat: 23.7, carbs: 5.9, minG: 10, maxG: 40, unit: { grams: 20, label: "片" }, tags: ["dairy"], source: { kind: "tw", code: "L0500101", name: "切片乾酪" } },
  { id: "low_fat_cheese_slice", zh: "低脂奶酪片", aliases: ["低脂芝士片"], en: "cheese", roles: ["dairy", "protein"], category: "dairy", keeps: "w2plus", kcal: 241, protein: 21.7, fat: 13, carbs: 8.8, minG: 10, maxG: 40, unit: { grams: 20, label: "片" }, tags: ["dairy"], source: { kind: "tw", code: "L0500201", name: "切片乾酪(低脂)" } },
  { id: "mozzarella", zh: "马苏里拉奶酪", aliases: ["马苏里拉", "拉丝奶酪"], en: "mozzarella", roles: ["dairy", "fat"], category: "dairy", keeps: "w2plus", kcal: 254, protein: 24.3, fat: 15.9, carbs: 2.8, minG: 15, maxG: 60, tags: ["dairy"], source: { kind: "usda", fdcId: 170847, dataset: "SR Legacy", name: "Cheese, mozzarella, part skim milk" } },
  { id: "canned_tuna_water", zh: "水浸金枪鱼罐头（沥干）", aliases: ["金枪鱼罐头", "吞拿鱼罐头", "水浸金枪鱼"], en: "tuna", roles: ["protein"], category: "pantry", keeps: "pantry", kcal: 86, protein: 19.4, fat: 1, carbs: 0, minG: 60, maxG: 250, tags: ["seafood", "fish"], source: { kind: "usda", fdcId: 173709, dataset: "SR Legacy", name: "Fish, tuna, light, canned in water, drained solids (Includes foods for USDA's Food Distribution Program)" } },
  { id: "canned_salmon", zh: "三文鱼罐头（沥干）", aliases: ["罐头三文鱼"], en: "salmon", roles: ["protein"], category: "pantry", keeps: "pantry", kcal: 167, protein: 23.6, fat: 7.4, carbs: 0, minG: 60, maxG: 200, tags: ["seafood", "fish"], source: { kind: "usda", fdcId: 173693, dataset: "SR Legacy", name: "Fish, salmon, sockeye, canned, drained solids" } },
  { id: "canned_sardine", zh: "油浸沙丁鱼罐头（沥干）", aliases: ["沙丁鱼罐头", "沙丁鱼"], en: "sardines", roles: ["protein"], category: "pantry", keeps: "pantry", kcal: 208, protein: 24.6, fat: 11.4, carbs: 0, minG: 50, maxG: 150, tags: ["seafood", "fish"], source: { kind: "usda", fdcId: 175139, dataset: "SR Legacy", name: "Fish, sardine, Atlantic, canned in oil, drained solids with bone" } },
  { id: "canned_mackerel_tomato", zh: "茄汁鲭鱼罐头", aliases: ["茄汁青花鱼罐头", "茄汁鲭鱼"], en: "mackerel", roles: ["protein"], category: "pantry", keeps: "pantry", kcal: 115, protein: 17.6, fat: 3.8, carbs: 2.8, minG: 60, maxG: 200, tags: ["seafood", "fish"], source: { kind: "tw", code: "R6900201", name: "茄汁鯖魚罐頭" } },
  { id: "salmon", zh: "三文鱼", aliases: ["鲑鱼", "三文鱼块"], en: "salmon", roles: ["protein"], category: "protein", keeps: "d1-2", kcal: 174, protein: 20.7, fat: 9.5, carbs: 0, minG: 80, maxG: 250, tags: ["seafood", "fish"], source: { kind: "tw", code: "J0402402", name: "大西洋鮭魚切片(中段)" } },
  { id: "frozen_tilapia_fillet", zh: "冷冻鲷鱼片", aliases: ["鲷鱼片", "罗非鱼片", "冷冻鱼片"], en: "white fish fillets", roles: ["protein"], category: "frozen", keeps: "w2plus", kcal: 110, protein: 18.2, fat: 3.6, carbs: 2.5, minG: 80, maxG: 300, tags: ["seafood", "fish"], source: { kind: "tw", code: "J0412002", name: "台灣鯛魚片(生)" } },
  { id: "cod", zh: "鳕鱼", aliases: ["冷冻鳕鱼", "银鳕鱼"], en: "cod", roles: ["protein"], category: "frozen", keeps: "w2plus", kcal: 82, protein: 17.8, fat: 0.7, carbs: 0, minG: 80, maxG: 300, tags: ["seafood", "fish"], source: { kind: "usda", fdcId: 171955, dataset: "SR Legacy", name: "Fish, cod, Atlantic, raw" } },
  { id: "hairtail", zh: "带鱼", aliases: ["白带鱼"], en: "beltfish", roles: ["protein"], category: "frozen", keeps: "w2plus", kcal: 102, protein: 19.6, fat: 2, carbs: 0, minG: 80, maxG: 250, tags: ["seafood", "fish"], source: { kind: "tw", code: "J0413801", name: "白帶魚" } },
  { id: "scallop", zh: "扇贝肉", aliases: ["扇贝", "带子"], en: "scallops", roles: ["protein"], category: "frozen", keeps: "w2plus", kcal: 70, protein: 13.7, fat: 1.2, carbs: 2.3, minG: 80, maxG: 250, tags: ["seafood"], source: { kind: "tw", code: "J3100401", name: "蝦夷海扇蛤" } },
  { id: "clam", zh: "花蛤（去壳）", aliases: ["蛤蜊", "花甲"], en: "clams", roles: ["protein"], category: "protein", keeps: "d1-2", kcal: 37, protein: 7.5, fat: 0.5, carbs: 4.1, minG: 80, maxG: 300, tags: ["seafood"], source: { kind: "tw", code: "J3101201", name: "菲律賓簾蛤" } },
  { id: "mussel", zh: "青口（去壳）", aliases: ["淡菜", "贻贝"], en: "mussels", roles: ["protein"], category: "frozen", keeps: "w2plus", kcal: 96, protein: 17.8, fat: 2.2, carbs: 2.6, minG: 80, maxG: 250, tags: ["seafood"], source: { kind: "tw", code: "J3100501", name: "綠殼菜蛤" } },
  { id: "squid", zh: "鱿鱼", aliases: ["鱿鱼圈", "鱿鱼须"], en: "squid", roles: ["protein"], category: "frozen", keeps: "w2plus", kcal: 50, protein: 11.3, fat: 0.2, carbs: 3, minG: 80, maxG: 250, tags: ["seafood"], source: { kind: "tw", code: "J3500401", name: "泡魷魚" } },
  { id: "chicken_breast", zh: "鸡胸肉（生）", aliases: ["鸡胸", "鸡大胸"], en: "chicken breast", roles: ["protein"], category: "protein", keeps: "d1-2", kcal: 117, protein: 23.3, fat: 1.9, carbs: 0.6, minG: 80, maxG: 250, tags: ["poultry"], source: { kind: "tw", code: "I0402402", name: "去皮清肉(肉雞)" } },
  { id: "chicken_thigh", zh: "去皮鸡腿肉（生）", aliases: ["鸡腿肉", "鸡腿排", "去骨鸡腿"], en: "chicken thighs", roles: ["protein"], category: "protein", keeps: "d1-2", kcal: 165, protein: 19.8, fat: 8.9, carbs: 0, minG: 80, maxG: 250, tags: ["poultry"], source: { kind: "tw", code: "I0404501", name: "去皮去骨雞腿(肉雞)" } },
  { id: "chicken_tender", zh: "鸡里脊（生）", aliases: ["鸡柳", "鸡小胸"], en: "chicken tender", roles: ["protein"], category: "protein", keeps: "d1-2", kcal: 106, protein: 23.7, fat: 0.6, carbs: 0, minG: 80, maxG: 250, tags: ["poultry"], source: { kind: "tw", code: "I0402102", name: "里肌肉(肉雞)" } },
  { id: "pork_tenderloin", zh: "猪里脊（生）", aliases: ["里脊肉", "猪小里脊", "猪柳"], en: "pork", roles: ["protein"], category: "protein", keeps: "d1-2", kcal: 139, protein: 21.1, fat: 5.4, carbs: 0, minG: 80, maxG: 250, tags: ["pork"], source: { kind: "tw", code: "I0306101", name: "豬小里肌" } },
  { id: "pork_loin", zh: "猪大排（生）", aliases: ["猪外脊", "猪大里脊"], en: "pork", roles: ["protein"], category: "protein", keeps: "d1-2", kcal: 212, protein: 19.2, fat: 14.4, carbs: 0, minG: 80, maxG: 250, tags: ["pork"], source: { kind: "tw", code: "I0304101", name: "豬大里肌" } },
  { id: "lean_pork_leg", zh: "猪后腿瘦肉（生）", aliases: ["瘦猪肉", "猪瘦肉"], en: "pork", roles: ["protein"], category: "protein", keeps: "d1-2", kcal: 120, protein: 21.1, fat: 3.4, carbs: 0.3, minG: 80, maxG: 250, tags: ["pork"], source: { kind: "tw", code: "I0302301", name: "豬後腿瘦肉" } },
  { id: "ground_pork", zh: "猪肉末（生）", aliases: ["猪绞肉", "肉末"], en: "minced pork", roles: ["protein"], category: "protein", keeps: "d1-2", kcal: 205, protein: 18.5, fat: 14, carbs: 0, minG: 50, maxG: 200, tags: ["pork"], source: { kind: "tw", code: "I0310402", name: "豬絞肉(90％瘦肉率)" } },
  { id: "lean_beef", zh: "牛后腿肉（生）", aliases: ["瘦牛肉", "牛里脊", "牛肉"], en: "beef", roles: ["protein"], category: "protein", keeps: "d1-2", kcal: 122, protein: 19.4, fat: 4.3, carbs: 3.7, minG: 80, maxG: 250, tags: ["beef"], source: { kind: "tw", code: "I0108101", name: "牛後腿肉" } },
  { id: "beef_shank_raw", zh: "牛腱子（生）", aliases: ["牛腱", "腱子肉"], en: "beef", roles: ["protein"], category: "protein", keeps: "d1-2", kcal: 151, protein: 23.7, fat: 5.5, carbs: 4, minG: 80, maxG: 250, tags: ["beef"], source: { kind: "tw", code: "I0108302", name: "牛後腿腱子心(2022年取樣)" } },
  { id: "beef_hotpot_slices", zh: "牛肉片（火锅片）", aliases: ["肥牛片", "牛肉卷"], en: "beef", roles: ["protein"], category: "frozen", keeps: "w2plus", kcal: 120, protein: 20.3, fat: 3.7, carbs: 0.9, minG: 80, maxG: 250, tags: ["beef"], source: { kind: "tw", code: "I0110103", name: "牛梅花肉火鍋片" } },
  { id: "sirloin_steak", zh: "西冷牛排（生）", aliases: ["牛排", "沙朗牛排"], en: "beef", roles: ["protein"], category: "frozen", keeps: "w2plus", kcal: 162, protein: 20.4, fat: 8.3, carbs: 1.5, minG: 100, maxG: 250, tags: ["beef"], source: { kind: "tw", code: "I0100301", name: "沙朗牛排" } },
  { id: "canned_chickpeas", zh: "鹰嘴豆罐头（沥干）", aliases: ["鹰嘴豆"], en: "chickpeas", roles: ["protein", "staple"], category: "pantry", keeps: "pantry", kcal: 138, protein: 7, fat: 2.5, carbs: 22.9, minG: 50, maxG: 250, tags: [], source: { kind: "usda", fdcId: 173801, dataset: "SR Legacy", name: "Chickpeas (garbanzo beans, bengal gram), mature seeds, canned, drained, rinsed in tap water" } },
  { id: "canned_black_beans", zh: "黑豆罐头（沥干）", aliases: ["黑豆"], en: "black beans", roles: ["protein", "staple"], category: "pantry", keeps: "pantry", kcal: 118, protein: 6.9, fat: 1.3, carbs: 19.8, minG: 50, maxG: 250, tags: [], source: { kind: "usda", fdcId: 2644285, dataset: "Foundation", name: "Beans, black, canned, sodium added, drained and rinsed" } },
  { id: "canned_kidney_beans", zh: "红腰豆罐头（沥干）", aliases: ["红腰豆", "芸豆"], en: "kidney beans", roles: ["protein", "staple"], category: "pantry", keeps: "pantry", kcal: 121, protein: 8.1, fat: 0.9, carbs: 20.8, minG: 50, maxG: 250, tags: [], source: { kind: "usda", fdcId: 175243, dataset: "SR Legacy", name: "Beans, kidney, red, mature seeds, canned, drained solids, rinsed in tap water" } },
  { id: "frozen_peas", zh: "冷冻豌豆", aliases: ["青豌豆", "豌豆粒"], en: "frozen peas", roles: ["staple", "veg"], category: "frozen", keeps: "w2plus", kcal: 79, protein: 6.1, fat: 0.6, carbs: 17.1, minG: 50, maxG: 200, tags: [], source: { kind: "tw", code: "H1200501", name: "冷凍豌豆仁" } },
  { id: "soybean_dry", zh: "黄豆（干）", aliases: ["大豆"], en: "soya bean", roles: ["protein"], category: "pantry", keeps: "pantry", kcal: 359, protein: 35.6, fat: 15.7, carbs: 33, minG: 20, maxG: 60, tags: ["soy"], source: { kind: "tw", code: "H1105101", name: "黃豆" } },
  { id: "microwave_grain_rice", zh: "即食杂粮饭", aliases: ["杂粮饭", "微波杂粮饭", "自热杂粮饭"], en: "rice", roles: ["staple"], category: "grains", keeps: "pantry", kcal: 150, protein: 3.5, fat: 1, carbs: 32, minG: 80, maxG: 400, tags: [], source: { kind: "label", note: "Typical microwavable mixed-grain rice pouch" } },
  { id: "instant_white_rice", zh: "即食白米饭", aliases: ["微波米饭", "自热米饭"], en: "rice", roles: ["staple"], category: "grains", keeps: "pantry", kcal: 167, protein: 3.2, fat: 0.3, carbs: 37.1, minG: 80, maxG: 400, tags: [], source: { kind: "tw", code: "R1100101", name: "免煮飯" } },
  { id: "rice_cooked", zh: "米饭", aliases: ["白米饭", "大米饭"], en: "rice", roles: ["staple"], category: "grains", keeps: "d1-2", kcal: 182, protein: 3.1, fat: 0.3, carbs: 41, minG: 80, maxG: 400, tags: [], source: { kind: "tw", code: "A0550601", name: "白飯" } },
  { id: "brown_rice_cooked", zh: "糙米饭", aliases: [], en: "brown rice", roles: ["staple"], category: "grains", keeps: "d1-2", kcal: 123, protein: 2.7, fat: 1, carbs: 25.6, minG: 80, maxG: 400, tags: [], source: { kind: "usda", fdcId: 169704, dataset: "SR Legacy", name: "Rice, brown, long-grain, cooked (Includes foods for USDA's Food Distribution Program)" } },
  { id: "multigrain_rice_raw", zh: "五谷杂粮米（生）", aliases: ["杂粮米", "五谷米"], en: "rice", roles: ["staple"], category: "grains", keeps: "pantry", kcal: 348, protein: 8.7, fat: 2.9, carbs: 72.9, minG: 30, maxG: 130, tags: [], source: { kind: "tw", code: "A0510301", name: "五穀米" } },
  { id: "black_rice_raw", zh: "紫米（生）", aliases: ["黑米", "黑糯米"], en: "rice", roles: ["staple"], category: "grains", keeps: "pantry", kcal: 350, protein: 10.1, fat: 3.5, carbs: 70.1, minG: 20, maxG: 100, tags: [], source: { kind: "tw", code: "A0500801", name: "黑秈糯糙米" } },
  { id: "millet_raw", zh: "小米（生）", aliases: ["黄小米"], en: "millet", roles: ["staple"], category: "grains", keeps: "pantry", kcal: 365, protein: 11.3, fat: 3.7, carbs: 71.7, minG: 20, maxG: 100, tags: [], source: { kind: "tw", code: "A0200101", name: "小米" } },
  { id: "quinoa_cooked", zh: "藜麦（熟）", aliases: ["藜麦饭"], en: "quinoa", roles: ["staple"], category: "grains", keeps: "d3-5", kcal: 120, protein: 4.4, fat: 1.9, carbs: 21.3, minG: 80, maxG: 300, tags: [], source: { kind: "usda", fdcId: 168917, dataset: "SR Legacy", name: "Quinoa, cooked" } },
  { id: "oats", zh: "即食燕麦片", aliases: ["燕麦片", "燕麦", "快熟燕麦"], en: "oats", roles: ["staple"], category: "grains", keeps: "pantry", kcal: 383, protein: 12.3, fat: 9.7, carbs: 64.1, minG: 20, maxG: 120, tags: ["gluten"], source: { kind: "tw", code: "A0810101", name: "燕麥片" } },
  { id: "whole_wheat_toast", zh: "全麦吐司", aliases: ["全麦面包", "全麦切片面包"], en: "bread", roles: ["staple"], category: "grains", keeps: "w1", kcal: 252, protein: 12.4, fat: 3.5, carbs: 42.7, minG: 35, maxG: 180, tags: ["gluten"], source: { kind: "usda", fdcId: 172688, dataset: "SR Legacy", name: "Bread, whole-wheat, commercially prepared" } },
  { id: "wholegrain_toast", zh: "含全谷吐司", aliases: ["杂粮吐司"], en: "bread", roles: ["staple"], category: "grains", keeps: "w1", kcal: 283, protein: 10, fat: 6.1, carbs: 49.2, minG: 35, maxG: 180, tags: ["gluten", "dairy"], source: { kind: "tw", code: "Q1000201", name: "土司(含全穀粉)" } },
  { id: "white_toast", zh: "白吐司", aliases: ["吐司", "切片面包"], en: "white bread", roles: ["staple"], category: "grains", keeps: "w1", kcal: 283, protein: 9.5, fat: 6.3, carbs: 48.6, minG: 35, maxG: 180, tags: ["gluten", "dairy"], source: { kind: "tw", code: "Q1000101", name: "土司" } },
  { id: "whole_wheat_tortilla", zh: "全麦卷饼皮", aliases: ["全麦饼皮", "墨西哥卷饼皮"], en: "flour tortilla", roles: ["staple"], category: "grains", keeps: "w2plus", kcal: 310, protein: 9.8, fat: 9.8, carbs: 45.9, minG: 40, maxG: 150, tags: ["gluten"], source: { kind: "usda", fdcId: 174081, dataset: "SR Legacy", name: "Tortillas, ready-to-bake or -fry, whole wheat" } },
  { id: "whole_wheat_pita", zh: "全麦口袋饼", aliases: ["皮塔饼"], en: "pita bread", roles: ["staple"], category: "grains", keeps: "w1", kcal: 262, protein: 9.8, fat: 1.7, carbs: 55.9, minG: 40, maxG: 150, tags: ["gluten"], source: { kind: "usda", fdcId: 174916, dataset: "SR Legacy", name: "Bread, pita, whole-wheat" } },
  { id: "steamed_bun", zh: "馒头", aliases: ["白馒头"], en: "steamed bun", roles: ["staple"], category: "grains", keeps: "w2plus", kcal: 246, protein: 8.1, fat: 1.2, carbs: 51.3, minG: 50, maxG: 250, tags: ["gluten"], source: { kind: "tw", code: "R2400201", name: "白饅頭" } },
  { id: "whole_wheat_bun", zh: "全麦馒头", aliases: ["杂粮馒头"], en: "whole-wheat steamed bun", roles: ["staple"], category: "grains", keeps: "w2plus", kcal: 225, protein: 8, fat: 1.5, carbs: 46, minG: 50, maxG: 250, tags: ["gluten"], source: { kind: "label", note: "Typical whole-wheat steamed bun (label)" } },
  { id: "whole_wheat_pasta_dry", zh: "全麦意面（干）", aliases: ["全麦意大利面", "全麦通心粉"], en: "spaghetti", roles: ["staple"], category: "grains", keeps: "pantry", kcal: 352, protein: 13.9, fat: 2.9, carbs: 73.4, minG: 40, maxG: 160, tags: ["gluten"], source: { kind: "usda", fdcId: 169738, dataset: "SR Legacy", name: "Pasta, whole-wheat, dry (Includes foods for USDA's Food Distribution Program)" } },
  { id: "pasta_dry", zh: "意面（干）", aliases: ["意大利面", "通心粉"], en: "spaghetti", roles: ["staple"], category: "grains", keeps: "pantry", kcal: 371, protein: 13, fat: 1.5, carbs: 74.7, minG: 40, maxG: 160, tags: ["gluten"], source: { kind: "usda", fdcId: 169736, dataset: "SR Legacy", name: "Pasta, dry, enriched" } },
  { id: "soba_dry", zh: "荞麦面（干）", aliases: ["荞麦挂面", "日式荞麦面"], en: "dry soba noodles", roles: ["staple"], category: "grains", keeps: "pantry", kcal: 341, protein: 12.7, fat: 1.7, carbs: 70.6, minG: 40, maxG: 160, tags: ["gluten"], source: { kind: "tw", code: "R2001501", name: "蕎麥麵(乾)" } },
  { id: "soba_fresh", zh: "荞麦面（鲜）", aliases: ["鲜荞麦面", "湿荞麦面"], en: "fresh soba noodles", roles: ["staple"], category: "grains", keeps: "d3-5", kcal: 148, protein: 6.3, fat: 1.5, carbs: 28.6, minG: 80, maxG: 350, tags: ["gluten"], source: { kind: "tw", code: "R2001502", name: "蕎麥麵(濕)" } },
  { id: "dried_noodles", zh: "挂面（干）", aliases: ["面条", "干面条"], en: "noodles", roles: ["staple"], category: "grains", keeps: "pantry", kcal: 347, protein: 11.6, fat: 1.5, carbs: 72.5, minG: 40, maxG: 160, tags: ["gluten"], source: { kind: "tw", code: "R2000101", name: "乾麵條" } },
  { id: "fresh_noodles", zh: "鲜面条", aliases: ["拉面", "湿面条"], en: "noodles", roles: ["staple"], category: "grains", keeps: "d3-5", kcal: 290, protein: 9.1, fat: 0.8, carbs: 62.1, minG: 80, maxG: 300, tags: ["gluten"], source: { kind: "tw", code: "R2000901", name: "拉麵" } },
  { id: "rice_noodles_dry", zh: "米粉（干）", aliases: ["米线", "干米粉"], en: "rice vermicelli", roles: ["staple"], category: "grains", keeps: "pantry", kcal: 353, protein: 0.4, fat: 0.6, carbs: 87.2, minG: 40, maxG: 150, tags: [], source: { kind: "tw", code: "R1100301", name: "細米粉" } },
  { id: "sweet_potato", zh: "红薯", aliases: ["地瓜", "番薯", "甘薯", "黄心红薯"], en: "sweet potato", roles: ["staple"], category: "produce", keeps: "w2plus", kcal: 115, protein: 1.3, fat: 0.2, carbs: 27.8, minG: 80, maxG: 400, tags: [], source: { kind: "tw", code: "B0400601", name: "黃肉甘藷" } },
  { id: "purple_sweet_potato", zh: "紫薯", aliases: ["红心红薯"], en: "sweet potato", roles: ["staple"], category: "produce", keeps: "w2plus", kcal: 109, protein: 1.8, fat: 0.2, carbs: 25.4, minG: 80, maxG: 400, tags: [], source: { kind: "tw", code: "B0400401", name: "紅肉甘藷" } },
  { id: "potato", zh: "土豆", aliases: ["马铃薯", "洋芋"], en: "potatoes", roles: ["staple"], category: "produce", keeps: "w2plus", kcal: 74, protein: 2.6, fat: 0.2, carbs: 15.8, minG: 100, maxG: 500, tags: [], source: { kind: "tw", code: "B0700201", name: "馬鈴薯" } },
  { id: "baby_potato", zh: "小土豆", aliases: ["迷你土豆"], en: "potatoes", roles: ["staple"], category: "produce", keeps: "w2plus", kcal: 57, protein: 1.7, fat: 0, carbs: 12.8, minG: 100, maxG: 500, tags: [], source: { kind: "tw", code: "B0700301", name: "小馬鈴薯(珍珠馬鈴薯)" } },
  { id: "sweet_corn_cob", zh: "甜玉米", aliases: ["玉米", "玉米棒"], en: "sweetcorn", roles: ["staple", "veg"], category: "produce", keeps: "d3-5", kcal: 97, protein: 3.3, fat: 2.5, carbs: 17.8, minG: 80, maxG: 300, tags: [], source: { kind: "tw", code: "A0400301", name: "甜玉米" } },
  { id: "waxy_corn_cob", zh: "糯玉米", aliases: ["黏玉米"], en: "sweetcorn", roles: ["staple"], category: "produce", keeps: "d3-5", kcal: 165, protein: 4.7, fat: 1.9, carbs: 33.4, minG: 80, maxG: 300, tags: [], source: { kind: "tw", code: "A0400501", name: "糯玉米" } },
  { id: "frozen_corn", zh: "冷冻玉米粒", aliases: ["玉米粒"], en: "sweetcorn", roles: ["staple", "veg"], category: "frozen", keeps: "w2plus", kcal: 88, protein: 3, fat: 0.8, carbs: 20.7, minG: 40, maxG: 200, tags: [], source: { kind: "usda", fdcId: 168398, dataset: "SR Legacy", name: "Corn, sweet, yellow, frozen, kernels cut off cob, unprepared (Includes foods for USDA's Food Distribution Program)" } },
  { id: "chinese_yam", zh: "山药", aliases: ["铁棍山药", "淮山"], en: "Chinese yam", roles: ["staple", "veg"], category: "produce", keeps: "w1", kcal: 72, protein: 2.5, fat: 0.1, carbs: 15.7, minG: 80, maxG: 300, tags: [], source: { kind: "tw", code: "B0100208", name: "山藥(白皮削)" } },
  { id: "taro", zh: "芋头", aliases: ["芋艿"], en: "taro", roles: ["staple"], category: "produce", keeps: "w1", kcal: 123, protein: 2.5, fat: 1.1, carbs: 26.4, minG: 80, maxG: 300, tags: [], source: { kind: "tw", code: "B0500101", name: "芋頭" } },
  { id: "broccoli", zh: "西兰花", aliases: ["西蓝花", "青花菜"], en: "broccoli", roles: ["veg"], category: "produce", keeps: "d3-5", kcal: 33, protein: 3.4, fat: 0.4, carbs: 6.5, minG: 80, maxG: 300, tags: [], source: { kind: "tw", code: "E5800402", name: "青花菜(2021年取樣)" } },
  { id: "frozen_broccoli", zh: "冷冻西兰花", aliases: ["冻西兰花"], en: "broccoli", roles: ["veg"], category: "frozen", keeps: "w2plus", kcal: 19, protein: 2.5, fat: 0.2, carbs: 4.4, minG: 80, maxG: 300, tags: [], source: { kind: "tw", code: "E5800501", name: "冷凍青花菜" } },
  { id: "cauliflower", zh: "菜花", aliases: ["花椰菜", "花菜"], en: "cauliflower", roles: ["veg"], category: "produce", keeps: "d3-5", kcal: 19, protein: 1.8, fat: 0.1, carbs: 4.5, minG: 80, maxG: 300, tags: [], source: { kind: "tw", code: "E5800101", name: "花椰菜" } },
  { id: "frozen_cauliflower", zh: "冷冻菜花", aliases: ["冷冻花椰菜"], en: "frozen cauliflower", roles: ["veg"], category: "frozen", keeps: "w2plus", kcal: 15, protein: 1.3, fat: 0.1, carbs: 4.5, minG: 80, maxG: 300, tags: [], source: { kind: "tw", code: "E5800201", name: "冷凍花椰菜" } },
  { id: "spinach", zh: "菠菜", aliases: [], en: "spinach", roles: ["veg"], category: "produce", keeps: "d1-2", kcal: 14, protein: 2.2, fat: 0.3, carbs: 2.4, minG: 80, maxG: 300, tags: [], source: { kind: "tw", code: "E5000101", name: "菠菜" } },
  { id: "frozen_spinach", zh: "冷冻菠菜", aliases: ["冻菠菜"], en: "spinach", roles: ["veg"], category: "frozen", keeps: "w2plus", kcal: 13, protein: 2.1, fat: 0, carbs: 2.9, minG: 80, maxG: 300, tags: [], source: { kind: "tw", code: "E5000301", name: "冷凍菠菜" } },
  { id: "carrot", zh: "胡萝卜", aliases: ["红萝卜"], en: "carrots", roles: ["veg"], category: "produce", keeps: "w2plus", kcal: 32, protein: 1, fat: 0.2, carbs: 8.5, minG: 30, maxG: 200, tags: [], source: { kind: "tw", code: "E0200101", name: "胡蘿蔔" } },
  { id: "onion", zh: "洋葱", aliases: ["黄洋葱", "圆葱"], en: "onion", roles: ["veg"], category: "produce", keeps: "w2plus", kcal: 39, protein: 1, fat: 0.2, carbs: 9.5, minG: 20, maxG: 150, tags: [], source: { kind: "tw", code: "E2400301", name: "黃洋蔥" } },
  { id: "red_onion", zh: "紫洋葱", aliases: ["红洋葱"], en: "red onions", roles: ["veg"], category: "produce", keeps: "w2plus", kcal: 29, protein: 0.9, fat: 0.1, carbs: 7.3, minG: 20, maxG: 150, tags: [], source: { kind: "tw", code: "E2400201", name: "紫洋蔥" } },
  { id: "cabbage", zh: "圆白菜", aliases: ["卷心菜", "包菜", "甘蓝", "高丽菜"], en: "cabbage", roles: ["veg"], category: "produce", keeps: "w1", kcal: 22, protein: 1.4, fat: 0.2, carbs: 4.9, minG: 80, maxG: 300, tags: [], source: { kind: "tw", code: "E3000103", name: "甘藍(圓球形)" } },
  { id: "red_cabbage", zh: "紫甘蓝", aliases: ["紫椰菜"], en: "red cabbage", roles: ["veg"], category: "produce", keeps: "w1", kcal: 24, protein: 1.5, fat: 0.2, carbs: 5.9, minG: 50, maxG: 200, tags: [], source: { kind: "tw", code: "E3000201", name: "紫色甘藍" } },
  { id: "napa_cabbage", zh: "大白菜", aliases: ["白菜", "结球白菜"], en: "napa cabbage", roles: ["veg"], category: "produce", keeps: "w1", kcal: 15, protein: 1.2, fat: 0.3, carbs: 2.9, minG: 80, maxG: 300, tags: [], source: { kind: "tw", code: "E33001", name: "結球白菜平均值" } },
  { id: "bok_choy", zh: "上海青", aliases: ["青江菜", "小油菜", "油菜"], en: "bok choy", roles: ["veg"], category: "produce", keeps: "d3-5", kcal: 12, protein: 1.4, fat: 0.2, carbs: 2.4, minG: 80, maxG: 300, tags: [], source: { kind: "tw", code: "E3201302", name: "青江菜(水耕)(4月取樣)" } },
  { id: "pak_choi_white", zh: "小白菜", aliases: [], en: "bok choy", roles: ["veg"], category: "produce", keeps: "d1-2", kcal: 10, protein: 1.1, fat: 0.3, carbs: 1.8, minG: 80, maxG: 300, tags: [], source: { kind: "tw", code: "E3200704", name: "小白菜(水耕)(10月取樣)" } },
  { id: "water_spinach", zh: "空心菜", aliases: ["蕹菜", "通菜"], en: "water spinach", roles: ["veg"], category: "produce", keeps: "d1-2", kcal: 17, protein: 2.2, fat: 0.3, carbs: 3.8, minG: 80, maxG: 300, tags: [], source: { kind: "tw", code: "E5600204", name: "蕹菜(水耕)(10月取樣)" } },
  { id: "choy_sum", zh: "菜心", aliases: ["油菜心", "菜苔"], en: "choy sum", roles: ["veg"], category: "produce", keeps: "d1-2", kcal: 27, protein: 3.2, fat: 0.9, carbs: 4, minG: 80, maxG: 300, tags: [], source: { kind: "tw", code: "E3201001", name: "油菜心" } },
  { id: "gai_lan", zh: "芥蓝", aliases: ["芥兰"], en: "gai lan", roles: ["veg"], category: "produce", keeps: "d3-5", kcal: 16, protein: 1.7, fat: 0.3, carbs: 3.2, minG: 80, maxG: 300, tags: [], source: { kind: "tw", code: "E3900101", name: "芥藍菜" } },
  { id: "eggplant", zh: "茄子", aliases: ["长茄子", "紫茄子"], en: "eggplant", roles: ["veg"], category: "produce", keeps: "d3-5", kcal: 25, protein: 1, fat: 0.2, carbs: 5.9, minG: 80, maxG: 300, tags: [], source: { kind: "usda", fdcId: 169228, dataset: "SR Legacy", name: "Eggplant, raw" } },
  { id: "green_pepper", zh: "青椒", aliases: ["柿子椒", "菜椒"], en: "green pepper", roles: ["veg"], category: "produce", keeps: "w1", kcal: 19, protein: 0.8, fat: 0.3, carbs: 4.9, minG: 30, maxG: 200, tags: [], source: { kind: "tw", code: "E7500101", name: "甜椒(青皮)" } },
  { id: "red_bell_pepper", zh: "红彩椒", aliases: ["彩椒", "红甜椒", "甜椒"], en: "bell pepper", roles: ["veg"], category: "produce", keeps: "w1", kcal: 30, protein: 0.8, fat: 0.5, carbs: 7.1, minG: 30, maxG: 200, tags: [], source: { kind: "tw", code: "E7500201", name: "甜椒(紅皮)" } },
  { id: "yellow_bell_pepper", zh: "黄彩椒", aliases: ["黄甜椒"], en: "yellow pepper", roles: ["veg"], category: "produce", keeps: "w1", kcal: 25, protein: 0.8, fat: 0.3, carbs: 6, minG: 30, maxG: 200, tags: [], source: { kind: "tw", code: "E7500301", name: "甜椒(黃皮)" } },
  { id: "cucumber", zh: "黄瓜", aliases: ["小黄瓜", "青瓜", "胡瓜"], en: "cucumber", roles: ["veg"], category: "produce", keeps: "w1", kcal: 13, protein: 0.7, fat: 0.1, carbs: 2.9, minG: 80, maxG: 300, tags: [], source: { kind: "tw", code: "E6400101", name: "胡瓜" } },
  { id: "loofah", zh: "丝瓜", aliases: [], en: "loofah", roles: ["veg"], category: "produce", keeps: "d3-5", kcal: 17, protein: 1.1, fat: 0.1, carbs: 3.9, minG: 80, maxG: 300, tags: [], source: { kind: "tw", code: "E6800101", name: "絲瓜" } },
  { id: "winter_melon", zh: "冬瓜", aliases: [], en: "winter melon", roles: ["veg"], category: "produce", keeps: "w1", kcal: 9, protein: 0.4, fat: 0.1, carbs: 2.4, minG: 100, maxG: 350, tags: [], source: { kind: "tw", code: "E62001", name: "冬瓜平均值" } },
  { id: "bitter_melon", zh: "苦瓜", aliases: ["凉瓜"], en: "bitter melon", roles: ["veg"], category: "produce", keeps: "d3-5", kcal: 13, protein: 0.9, fat: 0.1, carbs: 4.2, minG: 80, maxG: 250, tags: [], source: { kind: "tw", code: "E6500201", name: "苦瓜(青皮)" } },
  { id: "zucchini", zh: "西葫芦", aliases: ["绿西葫芦", "角瓜"], en: "zucchini", roles: ["veg"], category: "produce", keeps: "w1", kcal: 11, protein: 2.2, fat: 0, carbs: 1.8, minG: 80, maxG: 300, tags: [], source: { kind: "tw", code: "E7100201", name: "綠櫛瓜" } },
  { id: "green_beans", zh: "四季豆", aliases: ["豆角", "芸豆角", "扁豆"], en: "green beans", roles: ["veg"], category: "produce", keeps: "d3-5", kcal: 26, protein: 1.7, fat: 0.2, carbs: 5.3, minG: 80, maxG: 250, tags: [], source: { kind: "tw", code: "H1000201", name: "敏豆莢" } },
  { id: "frozen_green_beans", zh: "冷冻四季豆", aliases: ["冻豆角"], en: "green beans", roles: ["veg"], category: "frozen", keeps: "w2plus", kcal: 33, protein: 1.8, fat: 0.2, carbs: 7.5, minG: 80, maxG: 250, tags: [], source: { kind: "usda", fdcId: 169962, dataset: "SR Legacy", name: "Beans, snap, green, frozen, all styles, unprepared (Includes foods for USDA's Food Distribution Program)" } },
  { id: "snow_peas", zh: "荷兰豆", aliases: ["甜豆", "豌豆荚"], en: "snow peas", roles: ["veg"], category: "produce", keeps: "d3-5", kcal: 44, protein: 2.4, fat: 0, carbs: 9.9, minG: 60, maxG: 200, tags: [], source: { kind: "tw", code: "H1200301", name: "高山大豌豆莢" } },
  { id: "asparagus", zh: "芦笋", aliases: ["绿芦笋"], en: "asparagus", roles: ["veg"], category: "produce", keeps: "d3-5", kcal: 20, protein: 1.3, fat: 0.2, carbs: 4.5, minG: 60, maxG: 200, tags: [], source: { kind: "tw", code: "E1700201", name: "綠蘆筍" } },
  { id: "okra", zh: "秋葵", aliases: ["黄秋葵"], en: "okra", roles: ["veg"], category: "produce", keeps: "d3-5", kcal: 28, protein: 2.1, fat: 0.1, carbs: 7.5, minG: 50, maxG: 200, tags: [], source: { kind: "tw", code: "E7600101", name: "黃秋葵" } },
  { id: "shiitake", zh: "香菇", aliases: ["鲜香菇", "冬菇"], en: "shiitake", roles: ["veg"], category: "produce", keeps: "d3-5", kcal: 31, protein: 3, fat: 0.2, carbs: 7.1, minG: 30, maxG: 150, tags: [], source: { kind: "tw", code: "G0800101", name: "香菇(大)" } },
  { id: "king_oyster_mushroom", zh: "杏鲍菇", aliases: [], en: "king oyster mushrooms", roles: ["veg"], category: "produce", keeps: "w1", kcal: 35, protein: 2.7, fat: 0.2, carbs: 8.3, minG: 50, maxG: 200, tags: [], source: { kind: "tw", code: "G13002", name: "杏鮑菇平均值" } },
  { id: "enoki", zh: "金针菇", aliases: [], en: "enoki", roles: ["veg"], category: "produce", keeps: "d3-5", kcal: 33, protein: 2.6, fat: 0.3, carbs: 7.2, minG: 50, maxG: 200, tags: [], source: { kind: "tw", code: "G1600101", name: "金針菇" } },
  { id: "button_mushroom", zh: "白蘑菇", aliases: ["口蘑", "蘑菇", "洋菇"], en: "mushrooms", roles: ["veg"], category: "produce", keeps: "d3-5", kcal: 23, protein: 3, fat: 0.2, carbs: 3.8, minG: 50, maxG: 200, tags: [], source: { kind: "tw", code: "G2000101", name: "洋菇" } },
  { id: "wood_ear", zh: "木耳（泡发）", aliases: ["黑木耳", "木耳"], en: "wood ear mushrooms", roles: ["veg"], category: "produce", keeps: "d3-5", kcal: 24, protein: 0.9, fat: 0.1, carbs: 8.8, minG: 30, maxG: 150, tags: [], source: { kind: "tw", code: "G0100101", name: "木耳" } },
  { id: "kelp_knot", zh: "海带结", aliases: ["海带", "海带丝"], en: "kelp knot", roles: ["veg"], category: "produce", keeps: "d3-5", kcal: 12, protein: 0.8, fat: 0.1, carbs: 3.6, minG: 50, maxG: 200, tags: ["seafood"], source: { kind: "tw", code: "F0700104", name: "海帶結" } },
  { id: "wakame", zh: "裙带菜", aliases: ["海带芽"], en: "wakame", roles: ["veg"], category: "pantry", keeps: "w1", kcal: 39, protein: 5, fat: 0, carbs: 11.6, minG: 20, maxG: 100, tags: ["seafood"], source: { kind: "tw", code: "F0800101", name: "裙帶菜" } },
  { id: "nori", zh: "紫菜（干）", aliases: ["海苔", "紫菜"], en: "dried nori", roles: ["veg"], category: "pantry", keeps: "pantry", kcal: 212, protein: 28.1, fat: 0.9, carbs: 47.9, minG: 2, maxG: 10, tags: ["seafood"], source: { kind: "tw", code: "F0210101", name: "紫菜" } },
  { id: "tomato", zh: "番茄", aliases: ["西红柿", "大番茄"], en: "tomato", roles: ["veg"], category: "produce", keeps: "d3-5", kcal: 17, protein: 0.7, fat: 0.1, carbs: 4, minG: 80, maxG: 300, tags: [], source: { kind: "tw", code: "E7400101", name: "牛番茄" } },
  { id: "cherry_tomato", zh: "小番茄", aliases: ["圣女果", "樱桃番茄", "小西红柿"], en: "cherry tomatoes", roles: ["veg", "fruit"], category: "produce", keeps: "d3-5", kcal: 31, protein: 1.1, fat: 0.5, carbs: 6.9, minG: 50, maxG: 250, tags: [], source: { kind: "tw", code: "E7400401", name: "聖女小番茄" } },
  { id: "romaine", zh: "罗马生菜", aliases: ["生菜", "长叶生菜"], en: "lettuce", roles: ["veg"], category: "produce", keeps: "d3-5", kcal: 11, protein: 1, fat: 0.2, carbs: 2.3, minG: 50, maxG: 250, tags: [], source: { kind: "tw", code: "E5300104", name: "蘿美萵苣" } },
  { id: "iceberg_lettuce", zh: "球生菜", aliases: ["西生菜", "结球生菜"], en: "iceberg lettuce", roles: ["veg"], category: "produce", keeps: "d3-5", kcal: 12, protein: 0.7, fat: 0.1, carbs: 2.8, minG: 50, maxG: 250, tags: [], source: { kind: "tw", code: "E5300601", name: "結球萵苣" } },
  { id: "mung_bean_sprouts", zh: "绿豆芽", aliases: ["豆芽"], en: "bean sprouts", roles: ["veg"], category: "produce", keeps: "d1-2", kcal: 21, protein: 2.3, fat: 0.2, carbs: 4.1, minG: 50, maxG: 250, tags: [], source: { kind: "tw", code: "E7700701", name: "綠豆芽" } },
  { id: "soybean_sprouts", zh: "黄豆芽", aliases: [], en: "bean sprouts", roles: ["veg", "protein"], category: "produce", keeps: "d1-2", kcal: 41, protein: 5.3, fat: 1.6, carbs: 5, minG: 50, maxG: 250, tags: ["soy"], source: { kind: "tw", code: "E7700401", name: "黃豆芽" } },
  { id: "celery", zh: "芹菜", aliases: ["西芹", "旱芹"], en: "celery", roles: ["veg"], category: "produce", keeps: "w1", kcal: 13, protein: 0.8, fat: 0.1, carbs: 3.1, minG: 50, maxG: 200, tags: [], source: { kind: "tw", code: "E37002", name: "芹菜平均值" } },
  { id: "chinese_chives", zh: "韭菜", aliases: [], en: "chives", roles: ["veg"], category: "produce", keeps: "d1-2", kcal: 18, protein: 1.9, fat: 0.4, carbs: 3.9, minG: 30, maxG: 200, tags: [], source: { kind: "tw", code: "E2600201", name: "韮菜" } },
  { id: "garlic_sprouts", zh: "蒜苗", aliases: ["蒜薹", "青蒜"], en: "garlic shoots", roles: ["veg"], category: "produce", keeps: "d3-5", kcal: 47, protein: 2.2, fat: 0.1, carbs: 12, minG: 30, maxG: 150, tags: [], source: { kind: "tw", code: "E2100301", name: "蒜苗" } },
  { id: "scallion", zh: "小葱", aliases: ["香葱", "葱"], en: "spring onion", roles: ["veg"], category: "produce", keeps: "d3-5", kcal: 26, protein: 1.1, fat: 0.2, carbs: 6.8, minG: 5, maxG: 30, tags: [], source: { kind: "tw", code: "E2300101", name: "青蔥(有機)" } },
  { id: "leek", zh: "大葱", aliases: ["京葱"], en: "leek", roles: ["veg"], category: "produce", keeps: "w1", kcal: 28, protein: 1.3, fat: 0.1, carbs: 6.7, minG: 10, maxG: 80, tags: [], source: { kind: "tw", code: "E2300102", name: "山東大蔥" } },
  { id: "ginger", zh: "姜", aliases: ["生姜", "老姜"], en: "ginger", roles: ["veg"], category: "produce", keeps: "w2plus", kcal: 47, protein: 1.1, fat: 0.5, carbs: 11.7, minG: 2, maxG: 20, tags: [], source: { kind: "tw", code: "E1900103", name: "老薑" } },
  { id: "garlic", zh: "大蒜", aliases: ["蒜", "蒜头", "蒜瓣"], en: "garlic", roles: ["veg"], category: "produce", keeps: "w2plus", kcal: 115, protein: 6.7, fat: 0.2, carbs: 26.4, minG: 3, maxG: 20, tags: [], source: { kind: "tw", code: "E2100101", name: "大蒜" } },
  { id: "white_radish", zh: "白萝卜", aliases: ["萝卜"], en: "daikon radish", roles: ["veg"], category: "produce", keeps: "w1", kcal: 14, protein: 0.7, fat: 0.1, carbs: 3.3, minG: 80, maxG: 300, tags: [], source: { kind: "tw", code: "E0400101", name: "白蘿蔔" } },
  { id: "lotus_root", zh: "莲藕", aliases: ["藕"], en: "lotus root", roles: ["veg", "staple"], category: "produce", keeps: "w1", kcal: 58, protein: 2, fat: 0.2, carbs: 13.5, minG: 60, maxG: 250, tags: [], source: { kind: "tw", code: "B0900101", name: "蓮藕" } },
  { id: "pumpkin", zh: "南瓜", aliases: ["贝贝南瓜"], en: "pumpkin", roles: ["veg", "staple"], category: "produce", keeps: "w2plus", kcal: 69, protein: 1.9, fat: 0.2, carbs: 17.3, minG: 80, maxG: 300, tags: [], source: { kind: "tw", code: "E63001", name: "南瓜平均值" } },
  { id: "pea_shoots", zh: "豌豆苗", aliases: ["豆苗"], en: "pea shoots", roles: ["veg"], category: "produce", keeps: "d1-2", kcal: 27, protein: 3.7, fat: 0.5, carbs: 4.4, minG: 50, maxG: 200, tags: [], source: { kind: "tw", code: "E5400101", name: "豌豆苗" } },
  { id: "frozen_mixed_veg", zh: "冷冻什锦蔬菜", aliases: ["什锦蔬菜", "冷冻杂菜", "三色蔬菜"], en: "frozen mixed vegetables", roles: ["veg", "staple"], category: "frozen", keeps: "w2plus", kcal: 72, protein: 3.3, fat: 0.5, carbs: 13.5, minG: 80, maxG: 300, tags: [], source: { kind: "usda", fdcId: 170471, dataset: "SR Legacy", name: "Vegetables, mixed, frozen, unprepared" } },
  { id: "banana", zh: "香蕉", aliases: [], en: "banana", roles: ["fruit"], category: "produce", keeps: "d3-5", kcal: 89, protein: 1.6, fat: 0.2, carbs: 23.7, minG: 50, maxG: 200, tags: [], source: { kind: "tw", code: "D0800102", name: "北蕉(5月取樣)" } },
  { id: "apple", zh: "苹果", aliases: ["富士苹果"], en: "apples", roles: ["fruit"], category: "produce", keeps: "w2plus", kcal: 47, protein: 0.2, fat: 0.1, carbs: 13.1, minG: 80, maxG: 250, tags: [], source: { kind: "tw", code: "D3200404", name: "富士蘋果" } },
  { id: "blueberries", zh: "蓝莓", aliases: [], en: "blueberries", roles: ["fruit"], category: "produce", keeps: "d3-5", kcal: 51, protein: 0.5, fat: 0.3, carbs: 13.6, minG: 50, maxG: 200, tags: [], source: { kind: "tw", code: "D5000101", name: "藍莓(台灣)" } },
  { id: "frozen_blueberries", zh: "冷冻蓝莓", aliases: ["冻蓝莓"], en: "blueberries", roles: ["fruit"], category: "frozen", keeps: "w2plus", kcal: 51, protein: 0.4, fat: 0.6, carbs: 12.2, minG: 50, maxG: 200, tags: [], source: { kind: "usda", fdcId: 173950, dataset: "SR Legacy", name: "Blueberries, frozen, unsweetened (Includes foods for USDA's Food Distribution Program)" } },
  { id: "kiwi", zh: "猕猴桃", aliases: ["奇异果"], en: "kiwi", roles: ["fruit"], category: "produce", keeps: "w1", kcal: 52, protein: 1.1, fat: 0.3, carbs: 14, minG: 70, maxG: 250, tags: [], source: { kind: "tw", code: "D0500201", name: "奇異果" } },
  { id: "orange", zh: "橙子", aliases: ["橙", "甜橙"], en: "orange", roles: ["fruit"], category: "produce", keeps: "w1", kcal: 40, protein: 0.8, fat: 0.1, carbs: 11, minG: 100, maxG: 300, tags: [], source: { kind: "tw", code: "D3600101", name: "柳橙" } },
  { id: "mandarin", zh: "橘子", aliases: ["砂糖橘", "柑橘", "桔子"], en: "orange", roles: ["fruit"], category: "produce", keeps: "w1", kcal: 38, protein: 0.8, fat: 0.2, carbs: 10, minG: 80, maxG: 250, tags: [], source: { kind: "tw", code: "D3400101", name: "椪柑" } },
  { id: "grapes", zh: "葡萄", aliases: ["巨峰葡萄"], en: "grapes", roles: ["fruit"], category: "produce", keeps: "d3-5", kcal: 63, protein: 0.5, fat: 0.3, carbs: 16.6, minG: 80, maxG: 250, tags: [], source: { kind: "tw", code: "D1700201", name: "巨峰葡萄" } },
  { id: "strawberries", zh: "草莓", aliases: [], en: "strawberries", roles: ["fruit"], category: "produce", keeps: "d1-2", kcal: 36, protein: 1, fat: 0.2, carbs: 9.3, minG: 80, maxG: 250, tags: [], source: { kind: "tw", code: "D1400101", name: "草莓" } },
  { id: "pear", zh: "梨", aliases: ["雪梨", "鸭梨"], en: "pears", roles: ["fruit"], category: "produce", keeps: "w1", kcal: 40, protein: 0.3, fat: 0.1, carbs: 11.1, minG: 100, maxG: 300, tags: [], source: { kind: "tw", code: "D3000202", name: "大雪梨" } },
  { id: "peach", zh: "水蜜桃", aliases: ["桃子", "桃"], en: "peach", roles: ["fruit"], category: "produce", keeps: "d3-5", kcal: 37, protein: 0.9, fat: 0.2, carbs: 9.7, minG: 100, maxG: 300, tags: [], source: { kind: "tw", code: "D28001", name: "水蜜桃平均值" } },
  { id: "mango", zh: "芒果", aliases: [], en: "mango", roles: ["fruit"], category: "produce", keeps: "d3-5", kcal: 41, protein: 0.4, fat: 0.2, carbs: 11, minG: 80, maxG: 250, tags: [], source: { kind: "tw", code: "D2100204", name: "愛文芒果" } },
  { id: "dragon_fruit", zh: "火龙果", aliases: ["白心火龙果"], en: "dragon fruit", roles: ["fruit"], category: "produce", keeps: "w1", kcal: 49, protein: 0.9, fat: 0.4, carbs: 12.4, minG: 100, maxG: 300, tags: [], source: { kind: "tw", code: "D0700101", name: "紅龍果(白肉)" } },
  { id: "watermelon", zh: "西瓜", aliases: [], en: "watermelon", roles: ["fruit"], category: "produce", keeps: "d3-5", kcal: 32, protein: 0.8, fat: 0.1, carbs: 8, minG: 150, maxG: 400, tags: [], source: { kind: "tw", code: "D19002", name: "西瓜平均值(紅肉小瓜)" } },
  { id: "cantaloupe", zh: "哈密瓜", aliases: ["甜瓜", "香瓜"], en: "cantaloupe", roles: ["fruit"], category: "produce", keeps: "d3-5", kcal: 32, protein: 1.1, fat: 0, carbs: 8.2, minG: 100, maxG: 300, tags: [], source: { kind: "tw", code: "D2000406", name: "藍寶石洋香瓜" } },
  { id: "papaya", zh: "木瓜", aliases: [], en: "papaya", roles: ["fruit"], category: "produce", keeps: "d3-5", kcal: 36, protein: 0.6, fat: 0.1, carbs: 9.9, minG: 100, maxG: 300, tags: [], source: { kind: "tw", code: "D02001", name: "木瓜平均值" } },
  { id: "pineapple", zh: "菠萝", aliases: ["凤梨"], en: "pineapple chunks", roles: ["fruit"], category: "produce", keeps: "d3-5", kcal: 49, protein: 0.5, fat: 0.1, carbs: 13.2, minG: 80, maxG: 250, tags: [], source: { kind: "tw", code: "D1100203", name: "金鑽鳳梨" } },
  { id: "pomelo", zh: "柚子", aliases: ["白柚", "蜜柚"], en: "pomelo", roles: ["fruit"], category: "produce", keeps: "w2plus", kcal: 36, protein: 0.6, fat: 0.1, carbs: 9.6, minG: 100, maxG: 300, tags: [], source: { kind: "tw", code: "D3500201", name: "白柚" } },
  { id: "grapefruit", zh: "西柚", aliases: ["葡萄柚"], en: "grapefruit", roles: ["fruit"], category: "produce", keeps: "w1", kcal: 35, protein: 0.7, fat: 0.2, carbs: 9.2, minG: 100, maxG: 300, tags: [], source: { kind: "tw", code: "D3700401", name: "黃皮葡萄柚" } },
  { id: "guava", zh: "番石榴", aliases: ["芭乐"], en: "guava", roles: ["fruit"], category: "produce", keeps: "d3-5", kcal: 36, protein: 0.7, fat: 0.2, carbs: 10.6, minG: 100, maxG: 300, tags: [], source: { kind: "tw", code: "D1500203", name: "珍珠芭樂" } },
  { id: "cherries", zh: "樱桃", aliases: ["车厘子"], en: "cherries", roles: ["fruit"], category: "produce", keeps: "d3-5", kcal: 73, protein: 1.2, fat: 0.3, carbs: 19.1, minG: 80, maxG: 250, tags: [], source: { kind: "tw", code: "D3300101", name: "櫻桃" } },
  { id: "avocado", zh: "牛油果", aliases: ["鳄梨", "酪梨"], en: "avocado", roles: ["fat", "fruit"], category: "produce", keeps: "d3-5", kcal: 80, protein: 1.4, fat: 6.8, carbs: 6.3, minG: 30, maxG: 150, defaultG: 50, tags: [], source: { kind: "tw", code: "D0900301", name: "酪梨(室溫存放3天)" } },
  { id: "olive_oil", zh: "橄榄油", aliases: [], en: "olive oil", roles: ["fat"], category: "pantry", keeps: "pantry", kcal: 884, protein: 0, fat: 100, carbs: 0, minG: 0, maxG: 20, defaultG: 10, tags: [], source: { kind: "tw", code: "M2700101", name: "橄欖油" } },
  { id: "sesame_oil", zh: "香油", aliases: ["芝麻油", "麻油"], en: "sesame seed oil", roles: ["fat"], category: "pantry", keeps: "pantry", kcal: 884, protein: 0.1, fat: 100, carbs: 0, minG: 0, maxG: 15, defaultG: 5, tags: [], source: { kind: "tw", code: "M1500101", name: "白芝麻油" } },
  { id: "peanut_oil", zh: "花生油", aliases: [], en: "peanut oil", roles: ["fat"], category: "pantry", keeps: "pantry", kcal: 883, protein: 0, fat: 99.9, carbs: 0, minG: 0, maxG: 20, defaultG: 10, tags: ["nuts"], source: { kind: "tw", code: "M1600101", name: "花生油" } },
  { id: "canola_oil", zh: "菜籽油", aliases: ["菜油", "食用油"], en: "rapeseed oil", roles: ["fat"], category: "pantry", keeps: "pantry", kcal: 883, protein: 0, fat: 99.9, carbs: 0, minG: 0, maxG: 20, defaultG: 10, tags: [], source: { kind: "tw", code: "M1700101", name: "油菜籽油" } },
  { id: "butter", zh: "黄油", aliases: ["牛油"], en: "butter", roles: ["fat"], category: "dairy", keeps: "w2plus", kcal: 733, protein: 0.6, fat: 82.7, carbs: 0.9, minG: 0, maxG: 15, defaultG: 5, tags: ["dairy"], source: { kind: "tw", code: "M0900101", name: "奶油(固態,不加鹽)" } },
  { id: "peanut_butter", zh: "花生酱", aliases: [], en: "peanut butter", roles: ["fat", "sauce"], category: "pantry", keeps: "pantry", kcal: 635, protein: 24, fat: 54.3, carbs: 17.9, minG: 5, maxG: 30, defaultG: 10, tags: ["nuts"], source: { kind: "tw", code: "P1300901", name: "花生醬" } },
  { id: "sesame_paste", zh: "芝麻酱", aliases: ["麻酱"], en: "chinese sesame sauce", roles: ["fat", "sauce"], category: "pantry", keeps: "pantry", kcal: 620, protein: 20.8, fat: 52.8, carbs: 21.3, minG: 5, maxG: 30, defaultG: 15, tags: [], source: { kind: "tw", code: "P1000901", name: "麻醬" } },
  { id: "walnuts", zh: "核桃", aliases: ["核桃仁"], en: "walnuts", roles: ["fat"], category: "pantry", keeps: "pantry", kcal: 655, protein: 15.4, fat: 67.9, carbs: 11.2, minG: 5, maxG: 30, defaultG: 10, tags: ["nuts"], source: { kind: "tw", code: "C0405101", name: "生核桃" } },
  { id: "almonds", zh: "杏仁", aliases: ["巴旦木", "扁桃仁"], en: "almonds", roles: ["fat"], category: "pantry", keeps: "pantry", kcal: 550, protein: 27.3, fat: 47.8, carbs: 17, minG: 5, maxG: 30, defaultG: 10, tags: ["nuts"], source: { kind: "tw", code: "C0105101", name: "甘扁桃仁片(生)" } },
  { id: "cashews", zh: "腰果", aliases: [], en: "cashew nuts", roles: ["fat"], category: "pantry", keeps: "pantry", kcal: 556, protein: 16.4, fat: 43.7, carbs: 35.2, minG: 5, maxG: 30, defaultG: 10, tags: ["nuts"], source: { kind: "tw", code: "C0810101", name: "原味腰果" } },
  { id: "peanuts", zh: "花生米（烤）", aliases: ["花生", "花生仁"], en: "peanuts", roles: ["fat"], category: "pantry", keeps: "pantry", kcal: 587, protein: 24.4, fat: 49.7, carbs: 21.3, minG: 5, maxG: 30, defaultG: 10, tags: ["nuts"], source: { kind: "usda", fdcId: 173806, dataset: "SR Legacy", name: "Peanuts, all types, dry-roasted, without salt" } },
  { id: "pistachios", zh: "开心果（去壳）", aliases: ["开心果"], en: "pistachios", roles: ["fat"], category: "pantry", keeps: "pantry", kcal: 573, protein: 22.4, fat: 52.7, carbs: 20.1, minG: 5, maxG: 30, defaultG: 10, tags: ["nuts"], source: { kind: "tw", code: "C0710101", name: "開心果" } },
  { id: "mixed_nuts", zh: "每日坚果", aliases: ["混合坚果", "坚果"], en: "mixed nuts", roles: ["fat"], category: "pantry", keeps: "pantry", kcal: 607, protein: 19.5, fat: 53.5, carbs: 22.4, minG: 10, maxG: 30, defaultG: 25, tags: ["nuts"], source: { kind: "usda", fdcId: 170585, dataset: "SR Legacy", name: "Nuts, mixed nuts, dry roasted, with peanuts, without salt added" } },
  { id: "chia_seeds", zh: "奇亚籽", aliases: [], en: "chia seeds", roles: ["fat"], category: "pantry", keeps: "pantry", kcal: 486, protein: 16.5, fat: 30.7, carbs: 42.1, minG: 5, maxG: 20, defaultG: 10, tags: [], source: { kind: "usda", fdcId: 170554, dataset: "SR Legacy", name: "Seeds, chia seeds, dried" } },
  { id: "flaxseed", zh: "亚麻籽", aliases: ["亚麻籽粉", "胡麻籽"], en: "flaxseed", roles: ["fat"], category: "pantry", keeps: "pantry", kcal: 476, protein: 20.8, fat: 40.3, carbs: 28.1, minG: 5, maxG: 20, defaultG: 10, tags: [], source: { kind: "tw", code: "C1305101", name: "亞麻仁籽" } },
  { id: "pumpkin_seeds", zh: "南瓜子（去壳）", aliases: ["南瓜子仁"], en: "pumpkin seeds", roles: ["fat"], category: "pantry", keeps: "pantry", kcal: 594, protein: 25.9, fat: 47.2, carbs: 19.5, minG: 5, maxG: 30, defaultG: 10, tags: [], source: { kind: "tw", code: "R7101602", name: "調味南瓜子(帶殼)" } },
  { id: "light_soy_sauce", zh: "生抽", aliases: ["酱油", "味极鲜"], en: "soy sauce", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 90, protein: 7.8, fat: 0, carbs: 14.7, minG: 5, maxG: 20, tags: ["soy", "gluten"], source: { kind: "tw", code: "P0700101", name: "醬油" } },
  { id: "rice_vinegar", zh: "白醋", aliases: ["米醋"], en: "rice vinegar", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 10, protein: 0, fat: 0, carbs: 2.4, minG: 5, maxG: 20, tags: [], source: { kind: "tw", code: "P0600101", name: "米醋" } },
  { id: "black_vinegar", zh: "香醋", aliases: ["陈醋", "黑醋"], en: "balsamic vinegar", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 37, protein: 0.5, fat: 0, carbs: 8.7, minG: 5, maxG: 20, tags: [], source: { kind: "tw", code: "P0600701", name: "烏醋" } },
  { id: "oyster_sauce", zh: "蚝油", aliases: [], en: "oyster sauce", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 156, protein: 6.5, fat: 0.1, carbs: 32.2, minG: 5, maxG: 20, tags: ["seafood"], source: { kind: "tw", code: "P0800301", name: "蠔油" } },
  { id: "doubanjiang", zh: "豆瓣酱", aliases: ["郫县豆瓣"], en: "chilli bean paste", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 170, protein: 14.2, fat: 8.1, carbs: 12.2, minG: 5, maxG: 20, tags: ["soy", "gluten", "spicy"], source: { kind: "tw", code: "P1004101", name: "豆瓣醬" } },
  { id: "chili_sauce", zh: "辣椒酱", aliases: ["剁椒", "辣酱"], en: "chilli sauce", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 73, protein: 2.6, fat: 2.9, carbs: 11.5, minG: 5, maxG: 20, tags: ["spicy"], source: { kind: "tw", code: "P1003201", name: "辣椒醬" } },
  { id: "sweet_chili_sauce", zh: "甜辣酱", aliases: ["泰式甜辣酱"], en: "sweet chilli sauce", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 115, protein: 1, fat: 0, carbs: 28.1, minG: 5, maxG: 30, tags: ["spicy"], source: { kind: "tw", code: "P1002501", name: "甜辣醬" } },
  { id: "garlic_chili_sauce", zh: "蒜蓉辣酱", aliases: [], en: "chilli sauce", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 69, protein: 2.3, fat: 4.2, carbs: 7.8, minG: 5, maxG: 20, tags: ["spicy"], source: { kind: "tw", code: "P1003101", name: "辣蒜蓉醬" } },
  { id: "ketchup", zh: "番茄酱", aliases: ["番茄沙司"], en: "tomato ketchup", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 111, protein: 1.6, fat: 0.1, carbs: 26.7, minG: 5, maxG: 30, tags: [], source: { kind: "tw", code: "P1003501", name: "蕃茄醬" } },
  { id: "teriyaki_sauce", zh: "照烧汁", aliases: ["照烧酱"], en: "teriyaki sauce", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 227, protein: 3, fat: 0.5, carbs: 52.6, minG: 10, maxG: 30, tags: ["soy", "gluten"], source: { kind: "tw", code: "P1002901", name: "日式照燒醬" } },
  { id: "curry_roux", zh: "咖喱块", aliases: ["日式咖喱块", "咖喱"], en: "curry roux", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 505, protein: 5.6, fat: 34.5, carbs: 45.4, minG: 10, maxG: 40, tags: ["gluten", "dairy"], source: { kind: "tw", code: "P0200501", name: "咖哩塊" } },
  { id: "miso", zh: "味噌", aliases: ["味噌酱"], en: "miso paste", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 206, protein: 10.6, fat: 4.5, carbs: 33.1, minG: 10, maxG: 30, tags: ["soy"], source: { kind: "tw", code: "P1200101", name: "味噌" } },
  { id: "satay_sauce", zh: "沙茶酱", aliases: [], en: "satay sauce", roles: ["sauce", "fat"], category: "pantry", keeps: "pantry", kcal: 721, protein: 10.2, fat: 71.8, carbs: 10.4, minG: 5, maxG: 20, tags: ["seafood", "spicy"], source: { kind: "tw", code: "P1001701", name: "沙茶醬" } },
  { id: "bbq_sauce", zh: "烧烤酱", aliases: ["烤肉酱"], en: "barbeque sauce", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 155, protein: 5.2, fat: 0.8, carbs: 32.1, minG: 10, maxG: 30, tags: ["soy", "gluten"], source: { kind: "tw", code: "P1002301", name: "烤肉醬" } },
  { id: "mapo_sauce", zh: "麻婆豆腐酱", aliases: ["麻婆酱"], en: "mapo tofu sauce", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 185, protein: 2.9, fat: 9.5, carbs: 23.1, minG: 20, maxG: 60, tags: ["soy", "spicy"], source: { kind: "tw", code: "P1004601", name: "麻婆醬" } },
  { id: "tomato_pasta_sauce", zh: "番茄意面酱", aliases: ["意面酱", "番茄酱料"], en: "passata", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 67, protein: 3.2, fat: 2.5, carbs: 8.9, minG: 50, maxG: 150, tags: [], source: { kind: "tw", code: "P1001301", name: "蕃茄義大利麵醬" } },
  { id: "pesto", zh: "青酱", aliases: ["罗勒酱"], en: "pesto", roles: ["sauce", "fat"], category: "pantry", keeps: "w1", kcal: 79, protein: 0.9, fat: 5.4, carbs: 7.7, minG: 15, maxG: 50, tags: ["dairy", "nuts"], source: { kind: "tw", code: "P1001201", name: "青醬" } },
  { id: "mayonnaise", zh: "沙拉酱", aliases: ["蛋黄酱", "美乃滋"], en: "mayonnaise", roles: ["sauce", "fat"], category: "pantry", keeps: "pantry", kcal: 644, protein: 1.9, fat: 65.7, carbs: 11.4, minG: 5, maxG: 20, tags: ["egg"], source: { kind: "tw", code: "P1100101", name: "沙拉醬" } },
  { id: "japanese_dressing", zh: "和风沙拉汁", aliases: ["油醋汁", "和风汁"], en: "Japanese sesame dressing", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 128, protein: 2.1, fat: 1.7, carbs: 26.3, minG: 10, maxG: 30, tags: ["soy"], source: { kind: "tw", code: "P1100401", name: "和風沙拉醬" } },
  { id: "honey", zh: "蜂蜜", aliases: [], en: "honey", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 308, protein: 0.2, fat: 0.2, carbs: 79.6, minG: 5, maxG: 20, tags: [], source: { kind: "tw", code: "N0700201", name: "蜂蜜(春蜜)" } },
  { id: "curry_powder", zh: "咖喱粉", aliases: [], en: "curry powder", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 344, protein: 13.9, fat: 14.1, carbs: 58.5, minG: 2, maxG: 10, tags: [], source: { kind: "tw", code: "P0200401", name: "咖哩粉" } },
  { id: "ground_cumin", zh: "孜然粉", aliases: ["孜然"], en: "ground cumin", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 342, protein: 19.5, fat: 25.8, carbs: 37, minG: 1, maxG: 5, tags: [], source: { kind: "tw", code: "P0100201", name: "小茴香粉" } },
  { id: "ground_black_pepper", zh: "黑胡椒粉", aliases: ["黑胡椒", "黑椒粉"], en: "black pepper", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 325, protein: 11.6, fat: 6.7, carbs: 67.7, minG: 1, maxG: 4, tags: [], source: { kind: "tw", code: "P0101301", name: "黑胡椒粉" } },
  { id: "garlic_powder", zh: "蒜粉", aliases: ["大蒜粉"], en: "garlic powder", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 300, protein: 18.1, fat: 0.4, carbs: 71.9, minG: 1, maxG: 5, tags: [], source: { kind: "tw", code: "P0101701", name: "蒜粉" } },
  { id: "five_spice_powder", zh: "五香粉", aliases: [], en: "five spice powder", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 268, protein: 8.7, fat: 8.9, carbs: 68.1, minG: 1, maxG: 3, tags: [], source: { kind: "tw", code: "P0100401", name: "五香粉" } },
  { id: "ground_cinnamon", zh: "肉桂粉", aliases: ["桂皮粉"], en: "ground cinnamon", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 241, protein: 4.2, fat: 2.9, carbs: 78.8, minG: 1, maxG: 3, tags: [], source: { kind: "tw", code: "P0100601", name: "肉桂粉" } },
  { id: "smoked_paprika", zh: "烟熏红椒粉", aliases: ["红椒粉", "甜椒粉"], en: "smoked paprika", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 282, protein: 14.1, fat: 12.9, carbs: 54, minG: 2, maxG: 6, tags: [], source: { kind: "usda", fdcId: 171329, dataset: "SR Legacy", name: "Spices, paprika" } },
  { id: "chili_powder_blend", zh: "美式辣椒粉（混合）", aliases: ["墨西哥辣椒粉"], en: "chili powder", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 282, protein: 13.5, fat: 14.3, carbs: 49.7, minG: 2, maxG: 6, tags: ["spicy"], source: { kind: "usda", fdcId: 171319, dataset: "SR Legacy", name: "Spices, chili powder" } },
  { id: "poultry_seasoning", zh: "鸡肉香草调味粉", aliases: ["禽肉调味粉"], en: "poultry seasoning", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 307, protein: 9.6, fat: 7.5, carbs: 65.6, minG: 1, maxG: 4, tags: [], source: { kind: "usda", fdcId: 171331, dataset: "SR Legacy", name: "Spices, poultry seasoning" } },
  { id: "dried_oregano", zh: "牛至碎（干）", aliases: ["牛至"], en: "dried oregano", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 265, protein: 9, fat: 4.3, carbs: 68.9, minG: 1, maxG: 3, tags: [], source: { kind: "usda", fdcId: 171328, dataset: "SR Legacy", name: "Spices, oregano, dried" } },
  { id: "dried_dill", zh: "莳萝碎（干）", aliases: ["莳萝"], en: "dried dill", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 253, protein: 20, fat: 4.4, carbs: 55.8, minG: 1, maxG: 3, tags: [], source: { kind: "usda", fdcId: 171322, dataset: "SR Legacy", name: "Spices, dill weed, dried" } },
  { id: "cajun_seasoning", zh: "卡津调味粉", aliases: ["卡真粉", "卡郡粉"], en: "cajun", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 276, protein: 8.8, fat: 6.8, carbs: 38, minG: 2, maxG: 5, tags: ["spicy"], source: { kind: "label", note: "Schwartz Cajun Seasoning, UK label per 100 g (Open Food Facts 50020737)" } },
  { id: "lemon_pepper_seasoning", zh: "柠檬胡椒调味粉", aliases: ["柠檬胡椒"], en: "lemon pepper seasoning", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 225, protein: 6, fat: 2, carbs: 44, minG: 1, maxG: 4, tags: [], source: { kind: "label", note: "MasterFoods Lemon Pepper Seasoning, Australian label per 100 g (Open Food Facts 93716956)" } },
  { id: "garlic_herb_seasoning", zh: "蒜香香草调味粉", aliases: ["蒜香香草粉"], en: "garlic herb seasoning", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 308, protein: 14.4, fat: 3.4, carbs: 57.3, minG: 2, maxG: 6, tags: [], source: { kind: "label", note: "Mingle Garlic & Herb Seasoning, Australian label per 100 g (Open Food Facts 9350465009904)" } },
  { id: "italian_seasoning", zh: "意式香草调味料", aliases: ["意大利香草", "意式香草"], en: "italian seasoning", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 346, protein: 12.6, fat: 1.9, carbs: 67.1, minG: 2, maxG: 6, tags: [], source: { kind: "label", note: "Schwartz Garlic Italian Seasoning, UK label per 100 g (Open Food Facts 50225552)" } },
  { id: "fajita_seasoning", zh: "法吉塔调味粉", aliases: ["法吉塔调味料"], en: "fajita seasoning", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 282, protein: 7.7, fat: 3.7, carbs: 48.7, minG: 3, maxG: 10, tags: ["spicy"], source: { kind: "label", note: "Sainsbury's Fajita Seasoning Mix, UK label per 100 g (Open Food Facts 00322003)" } },
  { id: "taco_seasoning", zh: "塔可调味粉", aliases: ["塔可调味料"], en: "taco seasoning", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 317, protein: 8.4, fat: 6.2, carbs: 48, minG: 3, maxG: 10, tags: ["spicy"], source: { kind: "label", note: "Asda Taco Seasoning, UK label per 100 g (Open Food Facts 5054781749493)" } },
  { id: "bbq_seasoning", zh: "烧烤调味粉", aliases: ["烧烤粉"], en: "bbq seasoning", roles: ["sauce"], category: "pantry", keeps: "pantry", kcal: 277, protein: 9, fat: 6.1, carbs: 38, minG: 2, maxG: 6, tags: ["dairy", "spicy"], source: { kind: "label", note: "Schwartz BBQ Seasoning (its flavouring contains milk), Irish label per 100 g (Open Food Facts 5000225016850)" } }
];

// src/cooking/nutrition/seasonings.ts
var pantry = { category: "pantry", keeps: "pantry" };
var COMPOUND_SEASONINGS = [
  { id: "garlic_paste", zh: "蒜蓉（管装）", aliases: ["蒜泥", "管装蒜蓉", "蒜蓉酱"], en: "garlic paste", ...pantry, roles: ["sauce"], kcal: 101, protein: 3.8, fat: 0.4, carbs: 19.9, minG: 2, maxG: 10, tags: [], sodium: 393, addedSugar: 4.7, source: { kind: "label", note: "Tesco Crushed Garlic, UK label per 100 g (Open Food Facts 5053947370366)" } },
  { id: "ginger_paste", zh: "姜蓉（管装）", aliases: ["姜泥", "管装姜蓉", "姜蓉"], en: "ginger paste", ...pantry, roles: ["sauce"], kcal: 21, protein: 0.7, fat: 0.5, carbs: 2.8, minG: 2, maxG: 10, tags: [], sodium: 332, addedSugar: 0.5, source: { kind: "label", note: "Tesco Ginger Paste, UK label per 100 g (Open Food Facts 5053947370311)" } },
  { id: "ground_ginger", zh: "姜粉", aliases: ["生姜粉"], en: "ground ginger", ...pantry, roles: ["sauce"], kcal: 335, protein: 9, fat: 4.2, carbs: 71.6, minG: 1, maxG: 3, tags: [], sodium: 27, addedSugar: 0, source: { kind: "usda", fdcId: 170926, dataset: "SR Legacy", name: "Spices, ginger, ground" } },
  { id: "sichuan_pepper_powder", zh: "花椒粉", aliases: [], en: "Sichuan pepper powder", ...pantry, roles: ["sauce"], kcal: 271, protein: 10, fat: 9.2, carbs: 63.2, minG: 1, maxG: 3, tags: ["spicy"], sodium: 565, addedSugar: 0, source: { kind: "tw", code: "P0100801", name: "花椒粉" } },
  { id: "reduced_salt_soy_sauce", zh: "减盐酱油", aliases: ["减盐生抽", "低钠酱油", "薄盐酱油"], en: "reduced-sodium soy sauce", ...pantry, roles: ["sauce"], kcal: 57, protein: 9.1, fat: 0.3, carbs: 5.6, minG: 5, maxG: 20, tags: ["soy", "gluten"], sodium: 3598, addedSugar: 0.5, source: { kind: "usda", fdcId: 172473, dataset: "SR Legacy", name: "Soy sauce made from soy and wheat (shoyu), low sodium" } },
  { id: "hoisin_sauce", zh: "海鲜酱", aliases: ["海鲜酱汁"], en: "hoisin sauce", ...pantry, roles: ["sauce"], kcal: 220, protein: 3.3, fat: 3.4, carbs: 44.1, minG: 5, maxG: 20, tags: ["soy", "gluten"], sodium: 1615, addedSugar: 27.3, source: { kind: "usda", fdcId: 172886, dataset: "SR Legacy", name: "Sauce, hoisin, ready-to-serve" } },
  { id: "fish_sauce", zh: "鱼露", aliases: [], en: "fish sauce", ...pantry, roles: ["sauce"], kcal: 64, protein: 10.2, fat: 0.2, carbs: 5.3, minG: 2, maxG: 10, tags: ["seafood", "fish"], sodium: 8908, addedSugar: 5, source: { kind: "tw", code: "P0800401", name: "魚露" } },
  { id: "mirin", zh: "味醂", aliases: ["味淋", "日式甜料酒"], en: "mirin", ...pantry, roles: ["sauce"], kcal: 212, protein: 0, fat: 0, carbs: 53, minG: 5, maxG: 20, tags: [], sodium: 20, addedSugar: 53, source: { kind: "label", note: "Yutaka Mirin, label per 100 g (Open Food Facts 5014276512018)" } },
  { id: "white_sugar", zh: "白砂糖", aliases: ["白糖", "砂糖"], en: "granulated sugar", ...pantry, roles: ["sauce"], kcal: 387, protein: 0, fat: 0, carbs: 100, minG: 1, maxG: 10, tags: [], sodium: 1, addedSugar: 100, source: { kind: "usda", fdcId: 169655, dataset: "SR Legacy", name: "Sugars, granulated" } },
  { id: "gochujang", zh: "韩式辣酱", aliases: ["苦椒酱", "韩国辣椒酱"], en: "gochujang", ...pantry, roles: ["sauce"], kcal: 233, protein: 5, fat: 2.2, carbs: 42.2, minG: 5, maxG: 20, tags: ["soy", "gluten", "spicy"], sodium: 2640, addedSugar: 25.2, source: { kind: "label", note: "Sempio Gochujang Korean Chili Paste, label per 100 g (Open Food Facts 8801005000178)" } },
  { id: "chili_crisp", zh: "油辣椒（辣椒脆）", aliases: ["老干妈", "香辣脆"], en: "chili crisp", ...pantry, roles: ["sauce", "fat"], kcal: 617, protein: 12.8, fat: 60.2, carbs: 8.1, minG: 3, maxG: 15, tags: ["soy", "spicy"], sodium: 2360, addedSugar: 2, source: { kind: "label", note: "Lao Gan Ma Spicy Sauce, label per 100 g (Open Food Facts 6921804700207)" } },
  { id: "sriracha", zh: "是拉差辣椒酱", aliases: ["是拉差"], en: "sriracha", ...pantry, roles: ["sauce"], kcal: 139, protein: 2.3, fat: 1.2, carbs: 28, minG: 3, maxG: 15, tags: ["spicy"], sodium: 2872, addedSugar: 22, source: { kind: "label", note: "Flying Goose Sriracha, label per 100 g (Open Food Facts 8853662056005)" } },
  { id: "red_curry_paste", zh: "泰式红咖喱酱", aliases: ["红咖喱酱"], en: "Thai red curry paste", ...pantry, roles: ["sauce"], kcal: 136, protein: 6.1, fat: 1.6, carbs: 24.2, minG: 5, maxG: 30, tags: ["seafood", "spicy"], sodium: 5586, addedSugar: 7.3, source: { kind: "label", note: "Mae Ploy Red Curry Paste, label per 100 g (Open Food Facts 0044738102346)" } },
  { id: "tikka_masala_paste", zh: "印度玛莎拉咖喱酱", aliases: ["提卡玛莎拉酱"], en: "tikka masala paste", ...pantry, roles: ["sauce"], kcal: 270, protein: 3, fat: 22.9, carbs: 7.8, minG: 10, maxG: 40, tags: [], sodium: 1880, addedSugar: 0.8, source: { kind: "label", note: "Patak's Tikka Masala Spice Paste, label per 100 g (Open Food Facts 5011308000994)" } },
  { id: "harissa", zh: "哈里萨辣酱", aliases: ["哈里萨"], en: "harissa", ...pantry, roles: ["sauce"], kcal: 72, protein: 2.9, fat: 1, carbs: 11, minG: 5, maxG: 20, tags: ["spicy"], sodium: 680, addedSugar: 6.9, source: { kind: "label", note: "Le Phare du Cap Bon Harissa, label per 100 g (Open Food Facts 6194049100013)" } },
  { id: "zaatar", zh: "扎塔香料", aliases: ["扎塔尔"], en: "za'atar", ...pantry, roles: ["sauce"], kcal: 337, protein: 11, fat: 8.8, carbs: 49, minG: 2, maxG: 6, tags: [], sodium: 1600, addedSugar: 0, source: { kind: "label", note: "Euroma Za'atar, Dutch label per 100 g (Open Food Facts 8717600176913)" } }
];

// src/cooking/nutrition/foods.ts
var FOOD_TAGS = [
  "seafood",
  "fish",
  "beef",
  "pork",
  "poultry",
  "egg",
  "soy",
  "dairy",
  "nuts",
  "gluten",
  "spicy"
];
var POT_PACK_G = {
  chicken_breast: 400,
  chicken_thigh: 450,
  chicken_tender: 400,
  pork_tenderloin: 500,
  pork_loin: 500,
  lean_pork_leg: 500,
  ground_pork: 300,
  lean_beef: 500,
  beef_shank_raw: 600
};
function withColumns(f) {
  const extraAliases = EXTRA_ALIASES[f.id];
  const out = {
    ...f,
    ...NUTRIENT_OVERRIDES[f.id],
    ...extraAliases?.length ? { aliases: [...new Set([...f.aliases, ...extraAliases])] } : {}
  };
  const keeps = KEEPS_OVERRIDES[f.id];
  if (keeps)
    out.keeps = keeps;
  if (WHOLE_GRAIN.has(f.id))
    out.wholeGrain = true;
  const calcium = CALCIUM_SOURCE[f.id];
  if (calcium)
    out.calciumSourceG = calcium;
  const pack = RETAIL_PACK[f.id];
  if (pack)
    out.pack = { ...pack };
  if (ASSUMED_HOME.has(f.id))
    out.assumedHome = true;
  const dry = BOUGHT_DRY[f.id];
  if (dry)
    out.boughtDry = { zh: dry };
  const group = SWAP_GROUP_OF.get(f.id);
  if (group)
    out.swapGroup = group;
  const pot = POT_PACK_G[f.id];
  if (pot)
    out.potG = pot;
  const na = SODIUM_MG[f.id];
  if (typeof na === "number")
    out.sodium = na;
  else if (na) {
    out.sodium = na.mg;
    out.sodiumSource = na.source;
  }
  out.addedSugar ??= ADDED_SUGAR_G[f.id] ?? 0;
  const cat = PROTEIN_CATEGORY[f.id];
  if (cat)
    out.proteinCategory = cat;
  if (NOT_FREEZABLE.has(f.id))
    out.noFreeze = true;
  if (DEEP_COLOR.has(f.id))
    out.deepColor = true;
  if (AROMATIC.has(f.id))
    out.aromatic = true;
  const piece = PIECE_G[f.id] ?? SOLD_PIECE_G[f.id];
  if (piece)
    out.piece = { grams: piece.grams, label: piece.label };
  return out;
}
var FOODS = [...FOOD_TABLE, ...COMPOUND_SEASONINGS, ...ADDED_FOODS].map(withColumns);
var BY_ID2 = new Map(FOODS.map((f) => [f.id, f]));
var userFoodsList = [];
var userFoodById = new Map;
var foodOverrideById = new Map;
function holdUserFoods(foods) {
  userFoodsList = [...foods];
  userFoodById = new Map(userFoodsList.map((f) => [f.id, f]));
}
function holdFoodOverrides(overrides) {
  foodOverrideById = new Map(overrides);
}
function builtInFoodById(id) {
  return BY_ID2.get(id);
}
var norm = (s) => s.trim().replace(/\s+/g, "").replace(/\(/g, "（").replace(/\)/g, "）").toLowerCase();
var stripNote = (s) => s.replace(/（[^）]*）$/, "");
var BY_NAME = (() => {
  const m = new Map;
  const claim = (key, f) => {
    const k = norm(key);
    if (k && !m.has(k))
      m.set(k, f);
  };
  for (const f of FOODS)
    claim(f.zh, f);
  for (const f of FOODS)
    for (const a of f.aliases)
      claim(a, f);
  for (const f of FOODS)
    claim(stripNote(f.zh), f);
  return m;
})();
function foodById(id) {
  return foodOverrideById.get(id) ?? BY_ID2.get(id) ?? userFoodById.get(id);
}
var GENERIC_CATEGORY_ALIASES = {
  酱油: ["reduced_salt_soy_sauce", "light_soy_sauce"],
  生抽: ["reduced_salt_soy_sauce", "light_soy_sauce"],
  soysauce: ["reduced_salt_soy_sauce", "light_soy_sauce"],
  醋: ["rice_vinegar", "black_vinegar"],
  vinegar: ["rice_vinegar", "black_vinegar"],
  油: ["olive_oil", "canola_oil", "peanut_oil"],
  食用油: ["olive_oil", "canola_oil", "peanut_oil"],
  炒菜油: ["olive_oil", "canola_oil", "peanut_oil"],
  oil: ["olive_oil", "canola_oil", "peanut_oil"],
  cookingoil: ["olive_oil", "canola_oil", "peanut_oil"],
  米: ["rice_cooked"],
  大米: ["rice_cooked"],
  白米: ["rice_cooked"],
  白米饭: ["rice_cooked"],
  rice: ["rice_cooked"],
  金枪鱼: ["canned_tuna_water"],
  金枪鱼罐头: ["canned_tuna_water"],
  tuna: ["canned_tuna_water"],
  鸡里脊: ["chicken_tender"],
  鸡里脊肉: ["chicken_tender"],
  鸡小胸: ["chicken_tender"],
  鸡肉丁: ["chicken_breast", "chicken_thigh"],
  鸡丁: ["chicken_breast", "chicken_thigh"],
  干黑豆: ["black_soybean_dry"],
  "黑豆（干）": ["black_soybean_dry"],
  干黄豆: ["soybean_dry"],
  红菜椒: ["red_bell_pepper"],
  红甜椒: ["red_bell_pepper"]
};
function isGenericCategoryQuery(query) {
  const ids = GENERIC_CATEGORY_ALIASES[norm(query)];
  if (!ids)
    return false;
  return ids.filter((id) => BY_ID2.has(id)).length > 1;
}
function dryToPlannedGrams(foodId, inputGrams) {
  const food = BY_ID2.get(foodId);
  if (food?.boughtDry && food.pack?.labelG && food.pack.grams > 0) {
    return Math.round(inputGrams * (food.pack.grams / food.pack.labelG));
  }
  return Math.round(inputGrams);
}
var DRY_ALIAS_IDS = {
  whiterice: "rice_cooked",
  brownrice: "brown_rice_cooked",
  driedwoodear: "wood_ear",
  driedwoodearmushroom: "wood_ear"
};
function findFoodCandidates(nameOrId) {
  const trimmed = nameOrId.trim();
  if (!trimmed)
    return [];
  const normId = trimmed.toLowerCase().replace(/[\s-]+/g, "_");
  const exact = BY_ID2.get(trimmed) ?? BY_ID2.get(normId) ?? userFoodById.get(trimmed) ?? userFoodById.get(normId);
  if (exact)
    return [exact];
  const genericIds = GENERIC_CATEGORY_ALIASES[norm(trimmed)];
  if (genericIds) {
    const matched = genericIds.flatMap((id) => {
      const f = BY_ID2.get(id);
      return f ? [f] : [];
    });
    if (matched.length)
      return matched;
  }
  const dryId = DRY_ALIAS_IDS[enKey(trimmed)];
  if (dryId && BY_ID2.has(dryId))
    return [BY_ID2.get(dryId)];
  const byZh = BY_NAME.get(norm(trimmed));
  if (byZh)
    return [byZh];
  const byEn = BY_EN.get(enKey(trimmed));
  if (byEn?.length)
    return [...byEn];
  const q = trimmed.toLowerCase();
  const builtIn = FOODS.filter((f) => f.en.toLowerCase() === q || f.id.toLowerCase() === q);
  if (builtIn.length)
    return builtIn;
  if (userFoodsList.length) {
    const nq = norm(trimmed);
    const ek = enKey(trimmed);
    return userFoodsList.filter((f) => f.id.toLowerCase() === q || f.en.toLowerCase() === q || f.en && enKey(f.en) === ek || norm(f.zh) === nq || norm(stripNote(f.zh)) === nq || f.aliases.some((a) => norm(a) === nq || a.toLowerCase() === q));
  }
  return [];
}
function findFood(nameOrId) {
  return findFoodCandidates(nameOrId)[0];
}
function isProduce(food) {
  return food.roles.includes("veg") || food.roles.includes("fruit");
}
var ALL_BY_NAME = (() => {
  const m = new Map;
  const add = (key, f) => {
    const k = norm(key);
    if (!k)
      return;
    const list2 = m.get(k) ?? [];
    if (!list2.includes(f))
      list2.push(f);
    m.set(k, list2);
  };
  for (const f of FOODS) {
    add(f.zh, f);
    add(stripNote(f.zh), f);
    for (const a of f.aliases)
      add(a, f);
  }
  return m;
})();
var enKey = (s) => norm(s).replace(/ies$/, "y").replace(/oes$/, "o").replace(/([^s])s$/, "$1");
var BY_EN = (() => {
  const m = new Map;
  for (const f of FOODS) {
    if (!f.en)
      continue;
    const k = enKey(f.en);
    m.set(k, [...m.get(k) ?? [], f]);
  }
  return m;
})();
var OTHER_FORM = (() => {
  const m = new Map;
  for (const f of FOODS) {
    const name = stripNote(f.zh);
    const base = name.replace(/^冷?冻/, "");
    if (base === name)
      continue;
    const fresh = BY_NAME.get(norm(base));
    if (!fresh || fresh.id === f.id)
      continue;
    m.set(f.id, [...m.get(f.id) ?? [], fresh.id]);
    m.set(fresh.id, [...m.get(fresh.id) ?? [], f.id]);
  }
  return m;
})();
var NAMED = new Map;
function foodsNamed(word) {
  const k = word.trim();
  if (!k)
    return [];
  const hit = NAMED.get(k);
  if (hit)
    return hit;
  const direct = new Set(ALL_BY_NAME.get(norm(k)) ?? []);
  const byId = BY_ID2.get(k) ?? BY_ID2.get(k.toLowerCase().replace(/\s+/g, "_"));
  if (byId)
    direct.add(byId);
  for (const f of BY_EN.get(enKey(k)) ?? [])
    direct.add(f);
  const out = new Map;
  for (const f of direct) {
    out.set(f.id, f);
    for (const id of OTHER_FORM.get(f.id) ?? [])
      out.set(id, BY_ID2.get(id));
  }
  const foods = [...out.values()];
  NAMED.set(k, foods);
  return foods;
}
var ZH_DISLIKE_TAGS = {
  海鲜: "seafood",
  水产: "seafood",
  鱼类: "fish",
  辣: "spicy",
  辛辣: "spicy",
  乳制品: "dairy",
  奶制品: "dairy",
  坚果: "nuts",
  麸质: "gluten",
  豆制品: "soy",
  禽肉: "poultry"
};
function dislikeTag(word) {
  const k = word.trim().toLowerCase();
  if (FOOD_TAGS.includes(k))
    return k;
  return ZH_DISLIKE_TAGS[word.trim()] ?? null;
}
function dislikeKnown(word) {
  return !!dislikeTag(word) || foodsNamed(word).length > 0;
}
function foodAllowed(food, dislikes) {
  for (const d of dislikes) {
    const k = d.trim();
    if (!k)
      continue;
    const tag = dislikeTag(k);
    if (tag && food.tags.includes(tag))
      return false;
    if (foodsNamed(k).some((f) => f.id === food.id))
      return false;
  }
  return true;
}

// src/cooking/dishes/methods.ts
var FRIDGE_DAYS_AFTER_COOK = 3;
var COOKED = { fridgeDays: FRIDGE_DAYS_AFTER_COOK, freezeWeeks: 3 };
var GRAIN = { fridgeDays: FRIDGE_DAYS_AFTER_COOK, freezeWeeks: 3 };
var METHODS = [
  { id: "stew", zh: "炖煮", storage: COOKED },
  { id: "braise", zh: "卤", storage: COOKED },
  { id: "pressure_cook", zh: "压力锅", storage: COOKED },
  { id: "slow_cook", zh: "慢炖", storage: COOKED },
  { id: "roast", zh: "烤盘、烤箱烤", storage: COOKED },
  { id: "bake", zh: "焗烤", storage: COOKED },
  { id: "steam", zh: "蒸", storage: COOKED },
  { id: "simmer", zh: "煮（汤、白煮肉、手撕肉、煮蛋）", storage: COOKED },
  { id: "grain", zh: "煮米饭和谷物", storage: GRAIN },
  { id: "pan_fry", zh: "煎（含鱼、牛排）", storage: null },
  { id: "stir_fry", zh: "少油炒", storage: null },
  { id: "cold_dress", zh: "凉拌", storage: null },
  { id: "pickle", zh: "醋渍", storage: null },
  { id: "marinate", zh: "腌泡", storage: null },
  { id: "greens", zh: "绿叶菜", storage: null },
  { id: "salad", zh: "沙拉", storage: null },
  { id: "microwave", zh: "微波加热", storage: null },
  { id: "toast", zh: "烤面包", storage: null },
  { id: "assemble", zh: "组装，不开火", storage: null }
];
var BREAKFAST_METHODS = ["assemble", "simmer", "microwave", "steam", "toast"];
var BY_ID3 = new Map(METHODS.map((m) => [m.id, m]));
function methodById(id) {
  return BY_ID3.get(id);
}
function dishStorage(dish) {
  const s = methodById(dish.method)?.storage;
  if (!s)
    return null;
  const blocked = dish.ingredients.some((i) => foodById(i.food)?.noFreeze);
  const freezable = s.freezeWeeks > 0 && !blocked;
  return { fridgeDays: s.fridgeDays, freezable, freezeWeeks: freezable ? s.freezeWeeks : 0 };
}

// src/cooking/dishes/types.ts
var DISH_ROLES = ["main", "breakfast", "staple", "side"];
var INGREDIENT_ROLES = [
  "protein",
  "veg",
  "staple",
  "oil",
  "seasoning",
  "fruit",
  "topping"
];
var ADD_ON_ROLES = ["veg", "fruit", "topping"];
var CUISINES = [
  "chinese",
  "japanese",
  "southeast_asian",
  "american",
  "mexican",
  "italian",
  "mediterranean",
  "other"
];
var EQUIPMENT = [
  "stove",
  "oven",
  "air_fryer",
  "rice_cooker",
  "pressure_cooker",
  "slow_cooker",
  "steamer",
  "microwave",
  "kettle",
  "soy_milk_maker",
  "toaster"
];
var DEFAULT_KITCHEN = ["stove", "microwave"];

// src/cooking/component/catalog.ts
var BATCH_PROTEIN_IDS = [
  "chicken_breast",
  "chicken_thigh",
  "chicken_tender",
  "beef_shank_raw",
  "lean_beef",
  "lean_pork_leg",
  "pork_tenderloin",
  "firm_tofu",
  "dried_tofu",
  "spiced_dried_tofu",
  "egg",
  "braised_beef_shank",
  "ready_chicken_breast",
  "tea_egg",
  "canned_chickpeas",
  "canned_black_beans",
  "canned_kidney_beans"
];
var FRESH_PROTEIN_IDS = [
  "frozen_shrimp",
  "white_shrimp",
  "salmon",
  "cod",
  "basa_fillet",
  "frozen_tilapia_fillet",
  "scallop",
  "squid",
  "beef_hotpot_slices",
  "canned_tuna_water",
  "canned_salmon",
  "canned_sardine",
  "canned_mackerel_tomato"
];
var BATCH_STAPLE_IDS = [
  "potato",
  "baby_potato",
  "sweet_potato",
  "purple_sweet_potato",
  "waxy_corn_cob",
  "sweet_corn_cob",
  "chinese_yam",
  "taro",
  "brown_rice_cooked",
  "multigrain_rice_raw",
  "rice_cooked",
  "millet_raw",
  "quinoa_cooked"
];
var FRESH_STAPLE_IDS = [
  "oats",
  "whole_wheat_pita",
  "whole_wheat_tortilla",
  "whole_wheat_toast",
  "steamed_bun",
  "whole_wheat_bun",
  "microwave_grain_rice",
  "soba_fresh",
  "whole_wheat_pasta_dry"
];
var BATCH_VEG_IDS = [
  "carrot",
  "pumpkin",
  "white_radish",
  "lotus_root",
  "shiitake",
  "king_oyster_mushroom",
  "button_mushroom",
  "zucchini",
  "cauliflower",
  "kelp_knot",
  "wood_ear"
];
var FRESH_VEG_IDS = [
  "frozen_broccoli",
  "frozen_spinach",
  "frozen_green_beans",
  "frozen_cauliflower",
  "frozen_edamame",
  "frozen_peas",
  "broccoli",
  "bok_choy",
  "pak_choi_white",
  "spinach",
  "choy_sum",
  "gai_lan",
  "asparagus",
  "okra",
  "green_beans",
  "enoki",
  "red_bell_pepper",
  "yellow_bell_pepper",
  "green_pepper",
  "cherry_tomato",
  "tomato",
  "cucumber",
  "romaine",
  "red_cabbage"
];
var BATCH_SET = {
  protein: new Set(BATCH_PROTEIN_IDS),
  staple: new Set(BATCH_STAPLE_IDS),
  veg: new Set(BATCH_VEG_IDS)
};
var FRESH_SET = {
  protein: new Set(FRESH_PROTEIN_IDS),
  staple: new Set(FRESH_STAPLE_IDS),
  veg: new Set(FRESH_VEG_IDS)
};
var ALL_SET = {
  protein: new Set([...BATCH_PROTEIN_IDS, ...FRESH_PROTEIN_IDS]),
  staple: new Set([...BATCH_STAPLE_IDS, ...FRESH_STAPLE_IDS]),
  veg: new Set([...BATCH_VEG_IDS, ...FRESH_VEG_IDS])
};
var RICE_IDS = new Set([
  "rice_cooked",
  "brown_rice_cooked",
  "multigrain_rice_raw",
  "black_rice_raw",
  "millet_raw"
]);
var READY_TO_EAT = new Set([
  "braised_beef_shank",
  "ready_chicken_breast",
  "tea_egg",
  "dried_tofu",
  "spiced_dried_tofu",
  "canned_chickpeas",
  "canned_black_beans",
  "canned_kidney_beans",
  "canned_tuna_water",
  "canned_salmon",
  "canned_sardine",
  "canned_mackerel_tomato",
  "whole_wheat_toast",
  "whole_wheat_pita",
  "whole_wheat_tortilla",
  "oats",
  "cherry_tomato",
  "tomato",
  "cucumber",
  "romaine",
  "red_cabbage"
]);
function isRiceFood(foodId) {
  return RICE_IDS.has(foodId);
}
function isCatalogFood(foodId, kind) {
  return ALL_SET[kind].has(foodId);
}
function prepMeasureGrams(foodId, plannedTotalGrams) {
  const cookedGrams = Math.max(0, Math.round(plannedTotalGrams));
  const food = foodById(foodId);
  if (food?.boughtDry && food.pack?.labelG && food.pack.grams > 0 && cookedGrams > 0) {
    const dryYield = food.pack.grams / food.pack.labelG;
    const rawDry = cookedGrams / dryYield;
    const prepGrams = rawDry < 20 ? Math.max(1, Math.round(rawDry)) : Math.max(10, Math.round(rawDry / 5) * 5);
    return {
      basis: "dry_for_cooked",
      prepGrams,
      cookedGrams,
      label: `${prepGrams}g dry -> ~${cookedGrams}g cooked`
    };
  }
  return {
    basis: "as_planned",
    prepGrams: cookedGrams,
    cookedGrams,
    label: `${cookedGrams}g`
  };
}
function canUseComponentFood(foodId, kind, mode) {
  const food = foodById(foodId);
  if (!food)
    return { ok: false, reason: `Unknown food "${foodId}".` };
  const roleOk = kind === "protein" ? food.roles.includes("protein") : kind === "staple" ? food.roles.includes("staple") : food.roles.includes("veg");
  if (!roleOk) {
    return { ok: false, reason: `${food.zh} (${foodId}) cannot serve as a ${kind} component.` };
  }
  if (!ALL_SET[kind].has(foodId)) {
    return {
      ok: false,
      reason: `${food.zh} (${foodId}) is not in the verified component ${kind} catalog (run \`cooking component foods --kind ${kind}\`).`
    };
  }
  if (mode === "fresh") {
    return { ok: true };
  }
  if (food.proteinCategory === "seafood" || food.tags.includes("fish") || food.tags.includes("seafood")) {
    return {
      ok: false,
      reason: `${food.zh} (${foodId}) is fish/seafood; reheating makes it dry and fishy, so cook it fresh in 3–5 min at the meal.`
    };
  }
  if (foodId === "beef_hotpot_slices") {
    return {
      ok: false,
      reason: `${food.zh} (${foodId}) is thin-sliced meat that turns tough when reheated; blanch/steam it fresh in 2–3 min at the meal.`
    };
  }
  if (BATCH_SET[kind].has(foodId))
    return { ok: true };
  if (kind === "veg" && FRESH_SET.veg.has(foodId)) {
    return {
      ok: false,
      reason: `${food.zh} (${foodId}) turns soft or watery if stored cooked; cook or wash it fresh at the meal.`
    };
  }
  if (kind === "protein" && FRESH_SET.protein.has(foodId)) {
    return {
      ok: false,
      reason: `${food.zh} (${foodId}) is best served fresh at the meal rather than batch-cooked.`
    };
  }
  if (kind === "staple" && FRESH_SET.staple.has(foodId)) {
    return {
      ok: false,
      reason: `${food.zh} (${foodId}) is warmed/cooked fresh in a few minutes rather than batch-cooked.`
    };
  }
  return { ok: false, reason: `${food.zh} (${foodId}) cannot be batch-prepped as ${kind}.` };
}
function canBatchFood(foodId, kind) {
  return canUseComponentFood(foodId, kind, "batch");
}
var DEFAULT_SET = new Set(DEFAULT_KITCHEN);
function routesForFood(foodId, kind, grams) {
  const food = foodById(foodId);
  if (foodId === "quinoa_cooked") {
    return [
      { method: "simmer", device: "rice_cooker", activeMin: 3, waitMin: 20, zh: "藜麦淘洗加水用电饭煲煮熟", en: "rinse and cook quinoa in rice cooker" },
      { method: "simmer", device: "stove", activeMin: 3, waitMin: 15, zh: "藜麦淘洗加 2 倍水加盖小火焖煮 15 分钟", en: "simmer rinsed quinoa covered 15 min until tender" }
    ];
  }
  if (foodId === "oats") {
    return [
      { method: "microwave", device: "microwave", activeMin: 1, waitMin: 2, zh: "燕麦片加热水或牛奶微波 2 分钟", en: "microwave oats with hot water for 2 min" },
      { method: "boil", device: "stove", activeMin: 2, waitMin: 3, zh: "燕麦片加沸水小火煮 3 分钟", en: "simmer oats 3 min until soft" }
    ];
  }
  if (foodId === "microwave_grain_rice" || foodId === "steamed_bun" || foodId === "whole_wheat_bun") {
    return [
      { method: "microwave", device: "microwave", activeMin: 1, waitMin: 2, zh: "微波炉高火加热 2 分钟", en: "microwave 2 min until steaming hot" },
      { method: "steam", device: "steamer", activeMin: 2, waitMin: 6, zh: "上锅蒸 5–6 分钟热透", en: "steam 5–6 min until heated through" },
      { method: "steam", device: "stove", activeMin: 2, waitMin: 6, zh: "加蒸笼热锅蒸 6 分钟", en: "steam over simmering water 6 min" }
    ];
  }
  if (foodId === "soba_fresh" || foodId === "whole_wheat_pasta_dry") {
    return [
      {
        method: "boil",
        device: "stove",
        activeMin: 3,
        waitMin: foodId === "whole_wheat_pasta_dry" ? 9 : 4,
        zh: foodId === "whole_wheat_pasta_dry" ? "沸水下全麦意面煮 9 分钟捞出沥干" : "沸水下鲜荞麦面煮 3–4 分钟捞出过水",
        en: foodId === "whole_wheat_pasta_dry" ? "boil whole-wheat pasta 9 min until al dente, drain" : "boil fresh soba 3–4 min and drain"
      }
    ];
  }
  if (foodId === "kelp_knot") {
    return [
      { method: "boil", device: "stove", activeMin: 2, waitMin: 6, zh: "海带结洗净沸水煮 5–6 分钟捞出", en: "boil kelp knots 5–6 min until tender, drain" }
    ];
  }
  if (foodId === "wood_ear") {
    return [
      { method: "boil", device: "stove", activeMin: 3, waitMin: 3, zh: "干木耳提前泡发洗净去蒂，沸水焯烫 2–3 分钟捞出沥干", en: "soak dried wood ear, wash, blanch 2–3 min in boiling water and drain" },
      { method: "microwave", device: "microwave", activeMin: 2, waitMin: 2, zh: "泡发木耳洗净加一勺水盖盖微波 2 分钟", en: "microwave soaked wood ear covered with a splash of water 2 min" }
    ];
  }
  if (READY_TO_EAT.has(foodId)) {
    if (kind === "veg") {
      return [{ method: "raw", device: "counter", activeMin: 2, waitMin: 0, zh: "洗净切好直接拌汁", en: "wash and slice for the plate" }];
    }
    return [{ method: "raw", device: "counter", activeMin: 2, waitMin: 0, zh: "拆袋/切块直接分装", en: "slice/portion ready-to-eat" }];
  }
  if (isRiceFood(foodId)) {
    return [
      { method: "simmer", device: "rice_cooker", activeMin: 3, waitMin: 35, zh: "淘洗加水用电饭煲煮熟", en: "rinse and cook in rice cooker" },
      { method: "pressure_cook", device: "pressure_cooker", activeMin: 3, waitMin: 20, zh: "淘洗加水用压力锅煮熟", en: "rinse and pressure-cook" },
      { method: "simmer", device: "stove", activeMin: 5, waitMin: 25, zh: "加水煮开后小火焖熟", en: "simmer covered on stove until tender" }
    ];
  }
  if (foodId === "beef_shank_raw" || foodId === "lean_beef") {
    return [
      { method: "pressure_cook", device: "pressure_cooker", activeMin: 8, waitMin: 35, zh: "切大块焯水后加姜葱料酒，压力锅压熟冷藏切片", en: "blanch and pressure-cook tender, chill for slicing" },
      { method: "simmer", device: "stove", activeMin: 10, waitMin: 60, zh: "冷水焯水后加姜片、葱段与少许料酒去腥，小火慢炖至筷子可扎透，冷藏切片", en: "blanch and simmer gently with ginger, scallion & cooking wine until tender, chill for slicing" }
    ];
  }
  if (foodId === "chicken_breast" || foodId === "chicken_thigh" || foodId === "chicken_tender" || foodId === "pork_tenderloin" || foodId === "lean_pork_leg") {
    return [
      { method: "air_fryer", device: "air_fryer", activeMin: 5, waitMin: 16, zh: "切块加料酒、姜蒜、黑胡椒与少许底盐抓匀，空气炸锅 185°C 烤熟", en: "toss with cooking wine, ginger-garlic, black pepper & a pinch of salt; air-fry at 185°C until cooked through" },
      { method: "roast", device: "oven", activeMin: 5, waitMin: 22, zh: "切块加料酒、姜蒜、黑胡椒与少许底盐抓匀，烤箱 200°C 烤熟", en: "toss with cooking wine, ginger-garlic, black pepper & a pinch of salt; roast at 200°C until cooked through" },
      { method: "pan_sear", device: "stove", activeMin: 6, waitMin: 10, zh: "切片/切块加料酒、姜蒜、黑胡椒与少许底盐抓匀，平底锅少油（从当餐油预算取约 3–5g/份）中小火双面煎至微焦熟透", en: "marinate with cooking wine, ginger-garlic, black pepper & a pinch of salt; pan-sear in ~3–5g oil/portion over medium-low until lightly browned and cooked through" },
      { method: "steam", device: "steamer", activeMin: 5, waitMin: 15, zh: "切块加姜片、葱段、料酒与少许底盐抓匀，上锅蒸 15 分钟至熟透", en: "toss with ginger, scallion, cooking wine & a pinch of salt; steam 15 min until cooked through" },
      { method: "simmer", device: "stove", activeMin: 5, waitMin: 15, zh: "冷水下锅加姜片、葱段、料酒与少许花椒/底盐，微沸焖煮 12–15 分钟去腥熟透", en: "poach from cold water with ginger, scallion, cooking wine & a pinch of Sichuan pepper/salt at a bare simmer 12–15 min until cooked through" }
    ];
  }
  if (foodId === "egg") {
    return [
      {
        method: "boil",
        device: "stove",
        activeMin: 1,
        waitMin: 10,
        zh: "冷水下锅水开后煮满 10 分钟至蛋黄完全凝固（勿做溏心），过凉水后带壳冷藏（吃前现剥）",
        en: "boil 10 min until yolks are fully set (no runny yolks), cool in cold water, chill unpeeled (peel just before eating)"
      },
      {
        method: "steam",
        device: "steamer",
        activeMin: 1,
        waitMin: 10,
        zh: "带壳上汽蒸满 10 分钟至蛋黄完全凝固，过凉水后带壳冷藏（吃前现剥）",
        en: "steam unpeeled 10 min until yolks are fully set, cool, chill unpeeled"
      }
    ];
  }
  if (foodId === "firm_tofu") {
    return [
      { method: "steam", device: "steamer", activeMin: 3, waitMin: 10, zh: "北豆腐切大块蒸 10 分钟定型去豆腥", en: "cube firm tofu and steam 10 min" },
      { method: "microwave", device: "microwave", activeMin: 2, waitMin: 4, zh: "北豆腐切块盖盖微波 4 分钟定型", en: "cube firm tofu and microwave 4 min" },
      { method: "boil", device: "stove", activeMin: 3, waitMin: 6, zh: "北豆腐切块沸水焯煮 5 分钟捞出沥干", en: "blanch cubed firm tofu 5 min and drain" }
    ];
  }
  if (kind === "protein" && (food?.proteinCategory === "seafood" || foodId === "beef_hotpot_slices")) {
    return [
      { method: "boil", device: "stove", activeMin: 3, waitMin: 2, zh: "沸水加姜片、葱段与少许料酒烫/涮 2–3 分钟去腥至断生捞出", en: "blanch in simmering water with ginger, scallion & cooking wine 2–3 min until just cooked" },
      { method: "steam", device: "steamer", activeMin: 2, waitMin: 6, zh: "铺姜片、葱段淋少许料酒上汽清蒸 6 分钟去腥至熟", en: "steam with ginger, scallion & cooking wine 6 min until opaque and tender" },
      { method: "microwave", device: "microwave", activeMin: 2, waitMin: 3, zh: "加姜片与少许料酒盖盖微波高火 3 分钟去腥蒸熟", en: "microwave covered with ginger & cooking wine 3 min until cooked through" }
    ];
  }
  if (kind === "staple") {
    if (grams !== undefined && grams > 500) {
      const batches = Math.ceil(grams / 450);
      return [
        { method: "pressure_cook", device: "pressure_cooker", activeMin: 5, waitMin: 15, zh: "洗净切大块加水，电压力锅上汽压 12–15 分钟至软", en: "wash, chunk, and pressure-cook 12–15 min until tender" },
        { method: "steam", device: "steamer", activeMin: 5, waitMin: 25, zh: "洗净切块/整根上锅蒸约 25 分钟至筷子轻松扎透", en: "steam 25 min until fork-tender" },
        { method: "steam", device: "stove", activeMin: 5, waitMin: 25, zh: "洗净切块/整根上灶台蒸笼蒸约 25 分钟至筷子轻松扎透", en: "steam on stove with steamer basket ~25 min until fork-tender" },
        { method: "boil", device: "stove", activeMin: 5, waitMin: 20, zh: "洗净切块冷水下锅煮约 20 分钟至软，沥干", en: "boil ~20 min until tender and drain" },
        { method: "microwave", device: "microwave", activeMin: 4, waitMin: batches * 7, zh: `分 ${batches} 批加一勺水盖盖微波，每批约 7 分钟至软`, en: `microwave covered in ${batches} batches (~7 min each) until soft` }
      ];
    }
    return [
      { method: "steam", device: "steamer", activeMin: 4, waitMin: 22, zh: "洗净切块/整根上锅蒸至筷子轻松扎透", en: "steam 20–25 min until fork-tender" },
      { method: "steam", device: "stove", activeMin: 4, waitMin: 22, zh: "洗净切块/整根上灶台蒸笼蒸 20–25 分钟至筷子轻松扎透", en: "steam on stove with steamer basket 20–25 min until fork-tender" },
      { method: "microwave", device: "microwave", activeMin: 3, waitMin: 8, zh: "加一勺水盖盖微波高火 7–8 分钟至软", en: "microwave covered with a splash of water 7–8 min until soft" },
      { method: "boil", device: "stove", activeMin: 4, waitMin: 18, zh: "冷水下锅煮 15–18 分钟至软，沥干", en: "boil 15–18 min until tender and drain" }
    ];
  }
  if (food?.category === "frozen") {
    return [
      { method: "microwave", device: "microwave", activeMin: 2, waitMin: 4, zh: "冷冻直接加一勺水盖盖微波 3–4 分钟", en: "microwave from frozen with a splash of water 3–4 min" },
      { method: "boil", device: "stove", activeMin: 2, waitMin: 3, zh: "开水直接焯熟 3 分钟捞出沥干", en: "blanch from frozen 3 min and drain" }
    ];
  }
  if (kind === "veg") {
    const isBatchVeg = BATCH_SET.veg.has(foodId);
    if (isBatchVeg && grams !== undefined && grams > 600) {
      const batches = Math.ceil(grams / 500);
      return [
        { method: "steam", device: "steamer", activeMin: 5, waitMin: 12, zh: "切块上锅蒸约 12 分钟至软", en: "cut and steam ~12 min until tender" },
        { method: "steam", device: "stove", activeMin: 5, waitMin: 14, zh: "切块上灶台蒸笼蒸约 14 分钟至软", en: "cut and steam on stove with steamer basket ~14 min until tender" },
        { method: "pressure_cook", device: "pressure_cooker", activeMin: 4, waitMin: 10, zh: "切大块加水，电压力锅上汽压 6–8 分钟至软", en: "chunk and pressure-cook 6–8 min until tender" },
        { method: "boil", device: "stove", activeMin: 5, waitMin: 8, zh: "切块沸水煮 6–8 分钟捞出沥干", en: "cut and simmer 6–8 min until tender, drain" },
        { method: "air_fryer", device: "air_fryer", activeMin: 5, waitMin: 14, zh: "切块少油拌匀，空气炸锅 190°C 烤熟", en: "cut, toss lightly, and air-fry at 190°C until tender" },
        { method: "roast", device: "oven", activeMin: 5, waitMin: 22, zh: "切块铺烤盘，烤箱 200°C 烤至微焦软甜", en: "cut and roast at 200°C until tender" },
        { method: "microwave", device: "microwave", activeMin: 4, waitMin: batches * 5, zh: `分 ${batches} 批加一勺水盖盖微波，每批约 5 分钟至软`, en: `microwave covered in ${batches} batches (~5 min each) until tender` }
      ];
    }
    if (grams !== undefined && grams > 600) {
      const batches = Math.ceil(grams / 500);
      return [
        { method: "steam", device: "steamer", activeMin: 5, waitMin: 12, zh: "切块上锅蒸约 12 分钟至软", en: "cut and steam ~12 min until tender" },
        { method: "pressure_cook", device: "pressure_cooker", activeMin: 4, waitMin: 10, zh: "切大块加水，电压力锅上汽压 6–8 分钟至软", en: "chunk and pressure-cook 6–8 min until tender" },
        { method: "boil", device: "stove", activeMin: 5, waitMin: 8, zh: "切块沸水煮 6–8 分钟捞出沥干", en: "cut and simmer 6–8 min until tender, drain" },
        { method: "air_fryer", device: "air_fryer", activeMin: 5, waitMin: 14, zh: "切块少油拌匀，空气炸锅 190°C 烤熟", en: "cut, toss lightly, and air-fry at 190°C until tender" },
        { method: "roast", device: "oven", activeMin: 5, waitMin: 22, zh: "切块铺烤盘，烤箱 200°C 烤至微焦软甜", en: "cut and roast at 200°C until tender" },
        { method: "microwave", device: "microwave", activeMin: 4, waitMin: batches * 5, zh: `分 ${batches} 批加一勺水盖盖微波，每批约 5 分钟至软`, en: `microwave covered in ${batches} batches (~5 min each) until tender` }
      ];
    }
    if (isBatchVeg) {
      return [
        { method: "air_fryer", device: "air_fryer", activeMin: 4, waitMin: 12, zh: "切块少油拌匀，空气炸锅 190°C 烤熟", en: "cut, toss lightly, and air-fry at 190°C until tender" },
        { method: "roast", device: "oven", activeMin: 4, waitMin: 20, zh: "切块铺烤盘，烤箱 200°C 烤至微焦软甜", en: "cut and roast at 200°C until tender" },
        { method: "steam", device: "steamer", activeMin: 4, waitMin: 10, zh: "切块上锅蒸 10 分钟至软", en: "cut and steam 10 min until tender" },
        { method: "steam", device: "stove", activeMin: 4, waitMin: 12, zh: "切块上灶台蒸笼蒸约 12 分钟至软", en: "cut and steam on stove with steamer basket ~12 min until tender" },
        { method: "microwave", device: "microwave", activeMin: 3, waitMin: 5, zh: "切块加一勺水盖盖微波 5 分钟", en: "cut and microwave covered 5 min" },
        { method: "boil", device: "stove", activeMin: 4, waitMin: 6, zh: "切块沸水煮 5–6 分钟捞出沥干", en: "cut and simmer 5–6 min until tender, drain" }
      ];
    }
    return [
      { method: "air_fryer", device: "air_fryer", activeMin: 4, waitMin: 12, zh: "切块少油拌匀，空气炸锅 190°C 烤熟", en: "cut, toss lightly, and air-fry at 190°C until tender" },
      { method: "roast", device: "oven", activeMin: 4, waitMin: 20, zh: "切块铺烤盘，烤箱 200°C 烤至微焦软甜", en: "cut and roast at 200°C until tender" },
      { method: "steam", device: "steamer", activeMin: 4, waitMin: 10, zh: "切块上锅蒸 10 分钟至软", en: "cut and steam 10 min until tender" },
      { method: "microwave", device: "microwave", activeMin: 3, waitMin: 5, zh: "切块加一勺水盖盖微波 5 分钟", en: "cut and microwave covered 5 min" },
      { method: "boil", device: "stove", activeMin: 4, waitMin: 6, zh: "切块沸水煮 5–6 分钟捞出沥干", en: "cut and simmer 5–6 min until tender, drain" }
    ];
  }
  return [
    { method: "simmer", device: "stove", activeMin: 5, waitMin: 15, zh: "锅中煮熟后沥干冷藏", en: "cook on stove until tender and chill" }
  ];
}
function pickMethodForFood(foodId, kind, kitchen = DEFAULT_SET, requested, grams) {
  const routes = routesForFood(foodId, kind, grams);
  const fits = (r) => r.device === "counter" || kitchen.has(r.device);
  if (requested) {
    const exact = routes.find((r) => r.method === requested && fits(r));
    if (exact)
      return exact;
  }
  return routes.find(fits) ?? routes[routes.length - 1];
}
function resolveSessionComponentRoutes(batches, kitchen, burners = 2) {
  const result = new Map;
  for (const b of batches) {
    result.set(b.id, pickMethodForFood(b.food, b.kind, kitchen, b.method, b.prepGrams));
  }
  if (!kitchen.has("stove") || burners < 2)
    return result;
  const hasLongProteinBraise = batches.some((b) => {
    if (b.kind !== "protein")
      return false;
    const r = result.get(b.id);
    return r.device === "pressure_cooker" && r.waitMin >= 20;
  });
  if (!hasLongProteinBraise)
    return result;
  const fits = (r) => r.device === "counter" || kitchen.has(r.device);
  for (const b of batches) {
    if (b.kind !== "staple" || b.method === "pressure_cook")
      continue;
    const current = result.get(b.id);
    if (current.device !== "pressure_cooker")
      continue;
    if (isRiceFood(b.food)) {
      result.set(b.id, {
        method: "simmer",
        device: "stove",
        activeMin: 5,
        waitMin: 25,
        zh: "加水煮开后加盖小火焖熟（压力锅正炖肉，改用灶台并行煮饭省约 20 分钟）",
        en: "bring to a boil and simmer covered on stove (runs in parallel while pressure cooker braises meat)"
      });
    } else {
      const candidates = routesForFood(b.food, b.kind, b.prepGrams).filter((r) => r.device !== "pressure_cooker" && fits(r));
      const offloaded = candidates.find((r) => r.method === "steam" && r.device === "steamer") ?? candidates.find((r) => r.method === "steam" && r.device === "stove") ?? candidates.find((r) => r.method === "boil" && r.device === "stove") ?? candidates[0];
      if (offloaded)
        result.set(b.id, offloaded);
    }
  }
  return result;
}
function freshFinishText(foodId, kind, kitchen, zh, requested) {
  const f = foodById(foodId);
  const name = f ? zh ? f.zh.replace(/（[^）]*）$/, "") : f.en || f.id : foodId;
  const r = pickMethodForFood(foodId, kind, kitchen, requested);
  return zh ? `${name}（${r.zh}）` : `${name} (${r.en})`;
}
function listCatalogFoods(lib, kind) {
  const kinds = kind ? [kind] : ["protein", "staple", "veg"];
  const out = [];
  for (const k of kinds) {
    for (const id of ALL_SET[k]) {
      const f = foodById(id);
      if (!f || lib.foodBlocked(id))
        continue;
      out.push({ kind: k, batchable: BATCH_SET[k].has(id), food: f });
    }
  }
  return out;
}

// src/cooking/dishes/serving.ts
var REFERENCE_TARGET = {
  main: { by: "protein", value: 25 },
  breakfast: { by: "as_written", value: 0 },
  staple: { by: "kcal", value: 200 },
  side: { by: "veg", value: 150 }
};
var CHEESES = new Set(["cheese_slice", "low_fat_cheese_slice", "mozzarella"]);
function isAddedFat(food) {
  return food.roles.includes("fat") || food.roles.includes("sauce") || CHEESES.has(food.id);
}
function totals(lines) {
  const t = { kcal: 0, protein: 0, fat: 0, carbs: 0, addedFat: 0, sodium: 0, addedSugar: 0, vegG: 0, realVegG: 0, deepVegG: 0 };
  for (const line of lines) {
    const f = foodById(line.food);
    if (!f)
      continue;
    const k = line.grams / 100;
    t.kcal += f.kcal * k;
    t.protein += f.protein * k;
    t.fat += f.fat * k;
    t.carbs += f.carbs * k;
    if (isAddedFat(f) || line.role === "topping")
      t.addedFat += f.fat * k;
    t.sodium += (f.sodium ?? 0) * k;
    t.addedSugar += (f.addedSugar ?? 0) * k;
    if (line.role === "veg") {
      t.vegG += line.grams;
      if (!f.aromatic) {
        t.realVegG += line.grams;
        if (f.deepColor)
          t.deepVegG += line.grams;
      }
    }
  }
  return t;
}
function referenceServing(dish) {
  const target = REFERENCE_TARGET[dish.role];
  const base = totals(dish.ingredients);
  if (target.by === "as_written")
    return { ...base, factor: 1, ingredients: dish.ingredients.map((i) => ({ ...i })) };
  const have = target.by === "protein" ? base.protein : target.by === "kcal" ? base.kcal : base.vegG;
  if (!(have > 0))
    return null;
  const factor = target.value / have;
  const ingredients = dish.ingredients.map((i) => ({ ...i, grams: i.grams * factor }));
  return { ...totals(ingredients), factor, ingredients };
}
function wayServing(serving, way) {
  const ingredients = [...serving.ingredients, ...way.addOns.map((i) => ({ ...i }))];
  return { ...totals(ingredients), factor: serving.factor, ingredients };
}

// src/cooking/component/sauces.ts
var DIPPING_SAUCES = [
  {
    id: "chopped_chili_soy",
    name: "剁椒蒜蓉汁",
    nameEn: "Chopped Chili & Garlic Soy",
    note: "经典小红书成分餐万能蘸水：剁椒蒜辣鲜香配香油。",
    noteEn: "Classic chili-garlic soy dip with toasted sesame oil.",
    lines: [
      { food: "garlic_chili_sauce", grams: 5, role: "seasoning", flavor: "salinity" },
      { food: "garlic_paste", grams: 3, role: "seasoning", flavor: "aroma" },
      { food: "reduced_salt_soy_sauce", grams: 4, role: "seasoning", flavor: "salinity" },
      { food: "rice_vinegar", grams: 8, role: "seasoning", flavor: "acid" },
      { food: "sesame_oil", grams: 5, role: "oil", flavor: "fat" }
    ]
  },
  {
    id: "sesame_soy",
    name: "芝麻酱拌汁",
    nameEn: "Sesame Soy Dressing",
    note: "浓郁芝麻酱配薄盐酱油与米醋，富含健康脂肪且补钙。",
    noteEn: "Rich sesame paste with reduced-salt soy, rice vinegar, and garlic.",
    lines: [
      { food: "sesame_paste", grams: 15, role: "oil", flavor: "fat" },
      { food: "reduced_salt_soy_sauce", grams: 6, role: "seasoning", flavor: "salinity" },
      { food: "rice_vinegar", grams: 6, role: "seasoning", flavor: "acid" },
      { food: "garlic_paste", grams: 3, role: "seasoning", flavor: "aroma" }
    ]
  },
  {
    id: "thai_lime_chili",
    name: "泰式青柠酸辣汁",
    nameEn: "Thai Lime Chili Dip",
    note: "青柠提酸解腻，极配白灼虾仁、鸡胸与清蒸蔬菜。",
    noteEn: "Bright lime and chili soy dip, ideal for shrimp and steamed greens.",
    lines: [
      { food: "lime", grams: 12, role: "seasoning", flavor: "acid" },
      { food: "reduced_salt_soy_sauce", grams: 5, role: "seasoning", flavor: "salinity" },
      { food: "chili_sauce", grams: 4, role: "seasoning", flavor: "salinity" },
      { food: "garlic_paste", grams: 3, role: "seasoning", flavor: "aroma" }
    ]
  },
  {
    id: "teriyaki_ginger",
    name: "姜香照烧汁",
    nameEn: "Ginger Teriyaki Glaze",
    note: "微甜咸鲜带姜香，适合鸡肉、三文鱼与烤根茎蔬菜。",
    noteEn: "Sweet-savory teriyaki glaze balanced with ginger, vinegar, and sesame.",
    lines: [
      { food: "teriyaki_sauce", grams: 10, role: "seasoning", flavor: "salinity" },
      { food: "ginger_paste", grams: 3, role: "seasoning", flavor: "aroma" },
      { food: "rice_vinegar", grams: 4, role: "seasoning", flavor: "acid" },
      { food: "sesame_seeds", grams: 4, role: "topping", flavor: "texture" }
    ]
  },
  {
    id: "black_pepper_garlic",
    name: "蒜香黑椒油醋汁",
    nameEn: "Garlic Black Pepper Vinaigrette",
    note: "无大豆无麸质不辣，橄榄油与香醋托出肉香。",
    noteEn: "Soy-free, gluten-free, non-spicy olive oil & black pepper vinaigrette.",
    lines: [
      { food: "olive_oil", grams: 6, role: "oil", flavor: "fat" },
      { food: "black_vinegar", grams: 8, role: "seasoning", flavor: "acid" },
      { food: "garlic_paste", grams: 4, role: "seasoning", flavor: "aroma" },
      { food: "ground_black_pepper", grams: 1, role: "seasoning", flavor: "aroma" },
      { food: "salt", grams: 0.5, role: "seasoning", flavor: "salinity" }
    ]
  },
  {
    id: "sichuan_chili_oil",
    name: "川味香辣汁",
    nameEn: "Sichuan Chili Oil Dip",
    note: "油辣椒配陈醋与花椒粉，麻辣鲜香、一口解乏。",
    noteEn: "Chili crisp, black vinegar, soy, and Sichuan peppercorn dip.",
    lines: [
      { food: "chili_crisp", grams: 7, role: "oil", flavor: "salinity" },
      { food: "black_vinegar", grams: 8, role: "seasoning", flavor: "acid" },
      { food: "reduced_salt_soy_sauce", grams: 4, role: "seasoning", flavor: "salinity" },
      { food: "sichuan_pepper_powder", grams: 1, role: "seasoning", flavor: "aroma" }
    ]
  },
  {
    id: "lemon_herb_olive",
    name: "地中海柠檬香草油",
    nameEn: "Lemon Herb Olive Drizzle",
    note: "无大豆无麸质不辣，柠檬清香配橄榄油与蒜香香草。",
    noteEn: "Soy-free, gluten-free Mediterranean olive oil, lemon, and herb drizzle.",
    lines: [
      { food: "olive_oil", grams: 7, role: "oil", flavor: "fat" },
      { food: "lemon", grams: 10, role: "seasoning", flavor: "acid" },
      { food: "garlic_herb_seasoning", grams: 2, role: "seasoning", flavor: "salinity" },
      { food: "ground_black_pepper", grams: 1, role: "seasoning", flavor: "aroma" }
    ]
  },
  {
    id: "japanese_miso_sesame",
    name: "日式味噌芝麻汁",
    nameEn: "Miso Sesame Dressing",
    note: "味噌咸鲜回甘，配姜蓉与香油，拌豆腐和杂粮极佳。",
    noteEn: "Umami miso, rice vinegar, sesame oil, and ginger dressing.",
    lines: [
      { food: "miso", grams: 7, role: "seasoning", flavor: "salinity" },
      { food: "rice_vinegar", grams: 6, role: "seasoning", flavor: "acid" },
      { food: "sesame_oil", grams: 5, role: "oil", flavor: "fat" },
      { food: "ginger_paste", grams: 2, role: "seasoning", flavor: "aroma" }
    ]
  },
  {
    id: "korean_gochujang",
    name: "韩式微辣拌汁",
    nameEn: "Gochujang Sesame Sauce",
    note: "韩式辣酱加米醋和香油，适合鸡腿、牛肉与蒸土豆拌碗。",
    noteEn: "Sweet-spicy gochujang thinned with rice vinegar, sesame oil, and seeds.",
    lines: [
      { food: "gochujang", grams: 10, role: "seasoning", flavor: "salinity" },
      { food: "rice_vinegar", grams: 6, role: "seasoning", flavor: "acid" },
      { food: "sesame_oil", grams: 5, role: "oil", flavor: "fat" },
      { food: "sesame_seeds", grams: 3, role: "topping", flavor: "texture" }
    ]
  },
  {
    id: "cumin_dry_rub",
    name: "孜然香辣拌油",
    nameEn: "Cumin Spice & Oil Toss",
    note: "孜然与美式辣椒粉配橄榄油，还原烧烤风味。",
    noteEn: "Smoky cumin, chili blend, olive oil, and sesame seeds.",
    lines: [
      { food: "olive_oil", grams: 6, role: "oil", flavor: "fat" },
      { food: "ground_cumin", grams: 2, role: "seasoning", flavor: "aroma" },
      { food: "chili_powder_blend", grams: 2, role: "seasoning", flavor: "salinity" },
      { food: "sesame_seeds", grams: 4, role: "topping", flavor: "texture" },
      { food: "reduced_salt_soy_sauce", grams: 4, role: "seasoning", flavor: "salinity" }
    ]
  }
];
var BY_ID4 = new Map(DIPPING_SAUCES.map((s) => [s.id, s]));
var customDippingSauces = [];
function holdCustomDippingSauces(sauces) {
  customDippingSauces = [...sauces];
}
function allDippingSauces() {
  return customDippingSauces.length ? [...DIPPING_SAUCES, ...customDippingSauces] : DIPPING_SAUCES;
}
function sauceById(id) {
  const key = id.trim();
  return BY_ID4.get(key) ?? customDippingSauces.find((s) => s.id === key);
}
function sauceBlocked(sauce, lib) {
  for (const line of sauce.lines) {
    if (lib.foodBlocked(line.food))
      return line.food;
  }
  return null;
}
function sauceTotals(sauce) {
  const lines = sauce.lines.map((l) => ({
    food: l.food,
    grams: l.grams,
    role: l.role
  }));
  return totals(lines);
}
function sauceOilGrams(sauce) {
  let g = 0;
  for (const l of sauce.lines) {
    if (l.role !== "oil")
      continue;
    const f = foodById(l.food);
    g += f ? l.grams * f.fat / 100 : l.grams;
  }
  return g;
}
function isSalinityLine(line) {
  if (line.flavor)
    return line.flavor === "salinity";
  return (foodById(line.food)?.sodium ?? 0) >= 1000;
}

// src/cooking/plan/types.ts
var MEAL_MODES = ["make", "out", "delivery", "bought", "skip"];
var MEAL_KEYS = ["breakfast", "lunch", "dinner", "snack"];
var MAIN_MEAL_KEYS = ["breakfast", "lunch", "dinner"];
var FLAVOURS = [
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
  { id: "miso", zh: "味噌", en: "Miso", local: true }
];
var CATEGORY_ORDER = [
  "produce",
  "protein",
  "dairy",
  "frozen",
  "grains",
  "pantry",
  "other"
];
var KEEPS_ORDER = ["d1-2", "d3-5", "w1", "w2plus", "pantry"];
var EMPTY_SHOPPING = {
  items: [],
  reader: [],
  dropped: {},
  replaced: {},
  checked: {},
  doneOn: null,
  have: {}
};

// src/cooking/plan/pots.ts
var FRIDGE_DAYS = FRIDGE_DAYS_AFTER_COOK;
var MIN_POT_MEALS = 2;
function compareRefs(a, b) {
  if (a.date !== b.date)
    return a.date < b.date ? -1 : 1;
  return MEAL_KEYS.indexOf(a.meal) - MEAL_KEYS.indexOf(b.meal);
}
function refKey(ref) {
  return `${ref.date}|${ref.meal}`;
}
var same = (a, b) => a.date === b.date && a.meal === b.meal;
function potMeals(plan, id) {
  const out = [];
  for (const day of plan.days) {
    for (const key of MEAL_KEYS) {
      const meal = day[key];
      if (meal.mode === "make" && meal.pot === id)
        out.push({ date: day.date, meal: key });
    }
  }
  return out;
}
function potShareG(rawG, meals) {
  return meals > 0 ? Math.round(rawG / meals / 5) * 5 : 0;
}
function potStorage(cook, ref) {
  if (same(cook, ref))
    return "fresh";
  const days = daysBetween(cook.date, ref.date) ?? 0;
  return days <= FRIDGE_DAYS ? "fridge" : "freezer";
}
function potBoxing(plan, pot) {
  if (!Array.isArray(pot.packed))
    return null;
  const free = [...pot.packed].sort((a, b) => compareRefs(a.for, b.for));
  const take = (i) => free.splice(i, 1)[0];
  const taken = [];
  const rest = [];
  for (const ref of potMeals(plan, pot.id)) {
    if (same(ref, pot.cook))
      continue;
    const i = free.findIndex((b) => same(b.for, ref));
    if (i >= 0)
      taken.push({ ref, box: take(i) });
    else
      rest.push(ref);
  }
  const unboxed = [];
  for (const ref of rest) {
    const wants = (daysBetween(pot.cook.date, ref.date) ?? 0) <= FRIDGE_DAYS ? "fridge" : "freezer";
    const i = free.findIndex((b) => b.storage === wants);
    const j = i >= 0 ? i : free.length ? 0 : -1;
    if (j >= 0)
      taken.push({ ref, box: take(j) });
    else
      unboxed.push(ref);
  }
  return { taken, spares: free, unboxed };
}
function potPortions(plan) {
  const out = new Map;
  for (const pot of plan.pots ?? []) {
    const boxing = potBoxing(plan, pot);
    if (boxing) {
      const packed = [...pot.packed ?? []].sort((a, b) => compareRefs(a.for, b.for));
      const count = packed.length + 1;
      const boxes2 = packed.map((b) => ({ ref: b.for, storage: b.storage }));
      const base = { pot, count, shareG: potShareG(pot.rawG, count), boxes: boxes2 };
      if (potMeals(plan, pot.id).some((r) => same(r, pot.cook))) {
        out.set(refKey(pot.cook), { ...base, ref: pot.cook, index: 1, storage: "fresh", cooks: true });
      }
      for (const { ref, box } of boxing.taken) {
        out.set(refKey(ref), { ...base, ref, index: packed.indexOf(box) + 2, storage: box.storage, cooks: false });
      }
      continue;
    }
    const meals = potMeals(plan, pot.id);
    if (meals.length < MIN_POT_MEALS)
      continue;
    const shareG = potShareG(pot.rawG, meals.length);
    const boxes = meals.filter((r) => !same(r, pot.cook)).map((ref) => ({ ref, storage: potStorage(pot.cook, ref) }));
    meals.forEach((ref, i) => {
      out.set(refKey(ref), {
        pot,
        ref,
        index: i + 1,
        count: meals.length,
        shareG,
        storage: potStorage(pot.cook, ref),
        cooks: same(ref, pot.cook),
        boxes
      });
    });
  }
  return out;
}
function thawTonight(plan, date) {
  const out = [];
  for (const portion of potPortions(plan).values()) {
    if (portion.storage !== "freezer" || daysBetween(date, portion.ref.date) !== 1)
      continue;
    out.push({ pot: portion.pot, ref: portion.ref });
  }
  return out.sort((a, b) => compareRefs(a.ref, b.ref));
}
function settlePots(plan, left) {
  if (!plan.pots)
    return plan;
  const was = left ? potPortions(left.before).get(refKey(left.ref)) : undefined;
  const today = left?.today ?? null;
  const pots = [];
  for (const pot of plan.pots) {
    const meals = potMeals(plan, pot.id);
    const first = meals[0];
    if (!first)
      continue;
    if (!meals.some((r) => same(r, pot.cook))) {
      const { packed: _2, ...rest2 } = pot;
      pots.push({ ...rest2, cook: first });
      continue;
    }
    const cooked = today !== null && pot.cook.date <= today;
    if (cooked && !pot.packed && was && was.pot.id === pot.id && !was.cooks) {
      const packed = was.boxes.map((b) => ({ for: b.ref, storage: b.storage === "freezer" ? "freezer" : "fridge" }));
      pots.push({ ...pot, packed });
    } else {
      pots.push(pot);
    }
  }
  const { pots: _, ...rest } = plan;
  return pots.length ? { ...rest, pots } : rest;
}

// src/cooking/nutrition/targets.ts
var COOKING_OILS = ["peanut_oil", "canola_oil", "olive_oil"];
function isCookingOil(id) {
  return COOKING_OILS.includes(id);
}
var COOK_PARTS = ["morning", "afternoon", "evening"];
var BMI_CUTS = {
  CN: { overweight: 24, obese: 28 },
  other: { overweight: 25, obese: 30 }
};
var FAT_PCT = {
  CN: { default: 0.25, cap: 0.3 },
  other: { default: 0.3, cap: 0.35 }
};
var PAL_BASE = { sit: 1.4, stand: 1.6, labor: 1.8 };
var KCAL_PER_KG = 7700;
var TRAINING_PAL_BONUS = 0.1;
var GAIN_SURPLUS = 0.05;
var MEAL_SHARE = {
  breakfast: 0.25,
  lunch: 0.35,
  dinner: 0.3,
  snack: 0.1
};
var POST_WORKOUT_SHIFT = 0.05;
var r5 = (x) => Math.round(x / 5) * 5;
var r50 = (x) => Math.round(x / 50) * 50;
var ceil5 = (x) => Math.ceil(x / 5) * 5;
var floor5 = (x) => Math.floor(x / 5) * 5;
function bodyFatInRange(sex, pct) {
  if (pct == null || !Number.isFinite(pct))
    return false;
  return sex === "m" ? pct >= 5 && pct <= 45 : pct >= 10 && pct <= 55;
}
function isTrainingDay(profile, isoWeekday2) {
  return profile.trainingDays.includes(isoWeekday2);
}
function dayPlan(isTraining, trainTime) {
  if (!isTraining)
    return { order: ["breakfast", "lunch", "snack", "dinner"], postWorkout: null };
  if (trainTime === "morning")
    return { order: ["snack", "breakfast", "lunch", "dinner"], postWorkout: "breakfast" };
  if (trainTime === "midday")
    return { order: ["breakfast", "snack", "lunch", "dinner"], postWorkout: "lunch" };
  return { order: ["breakfast", "lunch", "snack", "dinner"], postWorkout: "dinner" };
}
function mealTargets(day, postWorkout) {
  const snackP = Math.min(10, day.protein * 0.1);
  const mainP = (day.protein - snackP) / 3;
  const share = { ...MEAL_SHARE };
  if (postWorkout) {
    const others = ["breakfast", "lunch", "dinner"].filter((m) => m !== postWorkout);
    const pool = others.reduce((s, m) => s + MEAL_SHARE[m], 0);
    for (const m of others)
      share[m] = MEAL_SHARE[m] - POST_WORKOUT_SHIFT * MEAL_SHARE[m] / pool;
    share[postWorkout] = MEAL_SHARE[postWorkout] + POST_WORKOUT_SHIFT;
  }
  const t = (m) => ({ kcal: day.kcal * share[m], protein: m === "snack" ? snackP : mainP });
  return { breakfast: t("breakfast"), lunch: t("lunch"), dinner: t("dinner"), snack: t("snack") };
}
function computeTargets(profile, region) {
  const W = profile.weightKg;
  const H = profile.heightCm;
  const male = profile.sex === "m";
  const cuts = BMI_CUTS[region];
  const fatPct = FAT_PCT[region];
  const bmi = W / (H / 100) ** 2;
  const bfOk = bodyFatInRange(profile.sex, profile.bodyFatPct);
  const ffm = bfOk ? W * (1 - profile.bodyFatPct / 100) : null;
  const mifflin = 10 * W + 6.25 * H - 5 * profile.age + (male ? 5 : -161);
  const bmr = ffm != null ? 22 * ffm + 500 : mifflin;
  const nTrain = new Set(profile.trainingDays.filter((d) => d >= 1 && d <= 7)).size;
  const palBase = PAL_BASE[profile.work];
  const palTraining = Math.min(2, palBase + TRAINING_PAL_BONUS);
  const palRest = palBase;
  const palAverage = (nTrain * palTraining + (7 - nTrain) * palRest) / 7;
  const tdeeTraining = bmr * palTraining;
  const tdeeRest = bmr * palRest;
  const tdeeAverage = bmr * palAverage;
  const bmiClass = bmi < cuts.overweight ? "normal" : bmi < cuts.obese ? "overweight" : "obese";
  let weeklyKcal = tdeeAverage;
  let deficit = 0;
  let cutRule = null;
  if (profile.goal === "cut") {
    if (bmiClass === "normal") {
      deficit = 0.005 * W * KCAL_PER_KG / 7;
      weeklyKcal = tdeeAverage - deficit;
      cutRule = "weight-percent";
    } else {
      weeklyKcal = tdeeAverage * (bmiClass === "overweight" ? 0.85 : 0.8);
      deficit = tdeeAverage - weeklyKcal;
      cutRule = bmiClass === "overweight" ? "overweight-85" : "obese-80";
    }
  } else if (profile.goal === "gain") {
    weeklyKcal = tdeeAverage * (1 + GAIN_SURPLUS);
  }
  const kcalFloor = Math.max(bmr, male ? 1200 : 1000);
  const dayKcal = (pal) => {
    let k = weeklyKcal * pal / palAverage;
    if (profile.goal === "cut")
      k = Math.max(k, kcalFloor);
    return r50(k);
  };
  const trains = nTrain >= 2;
  const overweightRef = cuts.overweight * (H / 100) ** 2;
  const usesReferenceWeight = bmi >= cuts.overweight;
  const refWeightKg = usesReferenceWeight ? overweightRef : W;
  let proteinRule;
  let rawProtein;
  if (profile.goal === "cut" && trains && ffm != null) {
    proteinRule = { kind: "ffm", perKg: 2.3, ffmKg: ffm };
    rawProtein = 2.3 * ffm;
  } else {
    const perKg = profile.goal === "cut" ? trains ? 1.8 : 1.4 : profile.goal === "gain" ? trains ? 1.8 : 1.6 : trains ? 1.4 : 1.2;
    proteinRule = { kind: "weight", perKg, refWeightKg, usesReferenceWeight };
    rawProtein = perKg * refWeightKg;
  }
  const proteinFloor = male ? 65 : 55;
  const proteinCap = Math.min(2.2 * W, ffm != null ? 3.1 * ffm : Infinity);
  const protein = r5(Math.min(proteinCap, Math.max(proteinFloor, rawProtein)));
  const carbFloor = profile.goal === "gain" && trains ? Math.max(130, 3 * W) : 130;
  const day = (kind) => {
    const pal = kind === "training" ? palTraining : palRest;
    let kcal = dayKcal(pal);
    const fatFloor = Math.max(0.5 * W, 0.2 * kcal / 9);
    const fatCap = fatPct.cap * kcal / 9;
    const fatMin = ceil5(fatFloor);
    let fat = Math.max(fatMin, Math.min(r5(fatPct.default * kcal / 9), fatCap));
    let carbs = (kcal - 4 * protein - 9 * fat) / 4;
    let kcalRaisedForCarbs = false;
    if (carbs < carbFloor) {
      fat = Math.max(fatMin, floor5((kcal - 4 * protein - 4 * carbFloor) / 9));
      carbs = (kcal - 4 * protein - 9 * fat) / 4;
      if (carbs < carbFloor) {
        kcal = Math.ceil((4 * protein + 9 * fat + 4 * carbFloor) / 50) * 50;
        carbs = (kcal - 4 * protein - 9 * fat) / 4;
        kcalRaisedForCarbs = true;
      }
    }
    const { order, postWorkout } = dayPlan(kind === "training", profile.trainTime);
    return {
      kind,
      pal,
      tdee: bmr * pal,
      kcal,
      protein,
      ...Number.isFinite(proteinCap) ? { proteinCap: Math.round(proteinCap * 10) / 10 } : {},
      fat,
      carbs: r5(carbs),
      fatFloor,
      fatCap,
      carbFloor,
      kcalRaisedForCarbs,
      order,
      postWorkout,
      meals: mealTargets({ kcal, protein }, postWorkout)
    };
  };
  const training = day("training");
  const rest = day("rest");
  const weekAverageKcal = (nTrain * training.kcal + (7 - nTrain) * rest.kcal) / 7;
  return {
    region,
    bmi,
    bmiCuts: cuts,
    bmiClass,
    ffm,
    bmr,
    bmrFormula: ffm != null ? "cunningham" : "mifflin",
    mifflin,
    trainingDaysPerWeek: nTrain,
    palBase,
    palTraining,
    palRest,
    palAverage,
    tdeeTraining,
    tdeeRest,
    tdeeAverage,
    weeklyKcal,
    deficit,
    cutRule,
    kcalFloor,
    protein,
    proteinRule,
    proteinFloor,
    proteinCap,
    fatDefaultPct: fatPct.default,
    fatCapPct: fatPct.cap,
    training,
    rest,
    weekAverageKcal,
    weightChangeKgPerWeek: (weekAverageKcal - tdeeAverage) * 7 / KCAL_PER_KG
  };
}
function targetsForWeekday(targets, profile, isoWeekday2) {
  return isTrainingDay(profile, isoWeekday2) ? targets.training : targets.rest;
}

// src/cooking/plan/week.ts
function lastDate(plan) {
  return plan.days.length ? plan.days[plan.days.length - 1]?.date ?? "" : "";
}
function dayOn(plan, date) {
  return plan?.days.find((d) => d.date === date) ?? null;
}
function planExhausted(plan, localDate2) {
  if (!plan || plan.days.length === 0)
    return true;
  const diff = daysBetween(lastDate(plan), localDate2);
  return diff === null ? true : diff > 0;
}
function weekId(startDate) {
  return `week-${startDate}`;
}
function settle(meal, became, place) {
  if (became === "make")
    return meal.mode === "make" ? meal : { mode: "make" };
  const next = { mode: became };
  if (place)
    next.place = place;
  if (meal.note)
    next.note = meal.note;
  return next;
}
function applyDeviation(plan, deviation, profile = null, today = null) {
  const target = dayOn(plan, deviation.date);
  const before = target?.[deviation.meal];
  if (!target || !before)
    return { plan, attention: [] };
  const ref = { date: deviation.date, meal: deviation.meal };
  const settled = settle(before, deviation.became, deviation.place);
  const days = plan.days.map((d) => d.date === ref.date ? { ...d, [ref.meal]: settled } : d);
  const next = settlePots({ ...plan, days, revision: plan.revision + 1 }, { ref, before: plan, today });
  const attention = [];
  if (settled.mode === "make" && !settled.items?.length)
    attention.push(ref);
  if (before.mode === "make" && settled.mode !== "make") {
    const after = nextMadeMainMeal(next, ref, profile);
    if (after)
      attention.push(after);
  }
  return { plan: next, attention: attention.slice(0, 2) };
}
function nextMadeMainMeal(plan, ref, profile) {
  const limit = addDays(ref.date, 1);
  const training = profile ? isTrainingDay(profile, isoWeekday(ref.date)) : false;
  const eaten = dayPlan(training, profile?.trainTime ?? "evening").order;
  const order = (key) => eaten.indexOf(key);
  for (const day of plan.days) {
    if (day.date < ref.date || day.date > limit)
      continue;
    for (const key of MAIN_MEAL_KEYS) {
      if (day.date === ref.date && order(key) <= order(ref.meal))
        continue;
      if (day[key].mode === "make")
        return { date: day.date, meal: key };
    }
  }
  return null;
}

// src/cooking/plan/shopping.ts
function shoppingItemKey(item) {
  return `${item.category}\x00${item.name.trim().toLowerCase()}`;
}
function currentList(state) {
  const out = [];
  for (const item of state.items) {
    const key = shoppingItemKey(item);
    if (state.dropped[key])
      continue;
    const swap = state.replaced[key];
    out.push(swap ? { ...item, ...swap } : { ...item });
  }
  for (const item of state.reader)
    out.push({ ...item });
  return out;
}
function isOnHand(item) {
  return item.pack?.onHand === true;
}
function reconcileShoppingList(state, derived) {
  return { ...state, items: [...derived] };
}
function freshShoppingList(previous, derived, have = {}) {
  const reader = previous.doneOn ? [] : previous.reader.map(({ afterDone: _after, ...line }) => line);
  return { items: [...derived], reader, dropped: {}, replaced: {}, checked: {}, doneOn: null, have: { ...have } };
}
function addReaderItem(state, item) {
  const key = shoppingItemKey(item);
  if (state.reader.some((i) => shoppingItemKey(i) === key))
    return state;
  const line = { ...item, source: "reader" };
  if (state.doneOn)
    line.afterDone = true;
  else
    delete line.afterDone;
  return { ...state, reader: [...state.reader, line] };
}
function removeShoppingItem(state, name) {
  const wanted = name.trim().toLowerCase();
  const list2 = currentList(state);
  const hit = list2.find((i) => i.name.trim().toLowerCase() === wanted);
  if (!hit)
    return null;
  if (hit.source === "reader") {
    return {
      state: { ...state, reader: state.reader.filter((i) => i.name.trim().toLowerCase() !== wanted) },
      removed: hit
    };
  }
  const source = state.items.find((i) => {
    const key = shoppingItemKey(i);
    const swap = state.replaced[key];
    return (swap?.name ?? i.name).trim().toLowerCase() === wanted;
  });
  if (!source)
    return null;
  return {
    state: { ...state, dropped: { ...state.dropped, [shoppingItemKey(source)]: true } },
    removed: hit
  };
}
function replaceShoppingItem(state, from, to) {
  const wanted = from.trim().toLowerCase();
  const source = state.items.find((i) => {
    const key2 = shoppingItemKey(i);
    if (state.dropped[key2])
      return false;
    const swap2 = state.replaced[key2];
    return (swap2?.name ?? i.name).trim().toLowerCase() === wanted;
  });
  if (!source)
    return null;
  const key = shoppingItemKey(source);
  const swap = {
    name: to.name.trim(),
    en: to.en.trim().toLowerCase(),
    category: source.category,
    keeps: source.keeps,
    qty: (to.qty ?? "").trim() || source.qty
  };
  return {
    state: { ...state, replaced: { ...state.replaced, [key]: swap } },
    line: { ...source, ...swap }
  };
}
function markShoppingDone(state, date) {
  return { ...state, doneOn: date };
}

// src/cooking/messages-en.ts
var messages_en_default = {
  title: "Meals",
  back: "Back",
  done: "Done",
  photoCreditPrefix: "Ingredient photos from",
  trainingDay: "Training day",
  restDay: "Rest day",
  training: "Training",
  rest: "Rest",
  dailyTargets: "Daily targets",
  howCalculated: "How it's calculated ›",
  calories: "Calories",
  protein: "Protein",
  fat: "Fat",
  carbs: "Carbs",
  methodTitle: "Method & sources",
  methodIntro: "Every number in Meals comes from the steps below. Worked lines use your answers.",
  "table.food": "Food",
  "table.source": "Source",
  "section.bmr": "Basal metabolic rate",
  "section.activity": "Activity factor",
  "section.calorieTarget": "Calorie target",
  "section.protein": "Protein",
  "section.fatCarbs": "Fat and carbs",
  "section.splitting": "Splitting across meals",
  "section.foodNumbers": "Food numbers",
  "section.weightChange": "When your weight changes",
  vitaminDTitle: "A note on vitamin D",
  vitaminDNote: "Food rarely reaches the recommended vitamin D intake on its own, even with fish, eggs and milk, and milk is not fortified in most of Europe or China. " + "A common preventive supplement amount is 400 IU (10 micrograms) a day, taken with a meal that has some fat; the usual upper limit for adults is 4000 IU a day. " + "You may need more if you use a lot of sunscreen, stay indoors, live far from the equator in winter, have darker skin, carry more body weight or are older, and a blood test for 25-hydroxyvitamin D shows where you stand; talk to a doctor or pharmacist before starting if you have kidney stones, high blood calcium or sarcoidosis, or take medicines such as diuretics or anti-seizure drugs. " + "Meals does not put supplements in the plan or the shopping list, and this note is general information, not medical advice.",
  medicalNote: "Not medical advice. This is a meal plan, not a diagnosis or treatment. Talk to a doctor or registered " + "dietitian before changing how you eat if you are pregnant or breastfeeding, under 18, have diabetes, " + "kidney or liver disease, a history of eating disorders, or take medication that depends on what you eat. " + "Stop and see a doctor if you feel dizzy, faint or unwell.",
  healthDataNote: "Sex, age, height, weight and body fat are used to calculate these targets; waist is only stored. They are kept on this device, and in your own Google Drive if you sync. The targets go to your AI provider with each message in the Meals chat, and the rest when the AI looks it up. The developer does not receive them or use them for ads.",
  footNote: "Food values per 100 g from the Taiwan FDA Food Nutrient Database and USDA FoodData Central; packaged " + "foods use typical label values. See Method & sources. Not medical advice.",
  askToday: "Ask about today",
  askWeekday: "Ask about {weekday}",
  minutes: "{count} min",
  ingredient: "Ingredient",
  how: "How",
  howTargetsWork: "How targets work ›",
  "recipe.open": "Full recipe",
  "recipe.openAria": "{meal}: {name}, see the full recipe",
  "recipe.writing": "Writing the steps for your kitchen…",
  "recipe.failed": "The steps could not be written.",
  "recipe.retry": "Try again",
  "recipe.listSep": ", ",
  "finish.need": "Have out",
  "finish.potCook": "How the pot is cooked",
  "recipe.pack": "Pack the rest with its sauce into {count} boxes, one per meal, each marked with its day and meal: {where}.",
  "recipe.packFridge": "{boxes} in the fridge",
  "recipe.packFreezer": "{boxes} in the freezer today",
  "recipe.packJoin": "; ",
  "pot.label": "1/{count} of the {name} pot",
  "pot.box": "{weekday} {meal}",
  "pot.thaw": "Tonight, move the {box} box of {name} from the freezer to the fridge.",
  plannedAgainstTarget: "Planned against target. {arrangement}",
  arrangementTraining: "The snack moves to right after training; the meal after it carries more of the day's calories.",
  arrangementRest: "No training today: a little less food, the same protein.",
  replayOnboarding: "Replay onboarding",
  shopping: "Shopping",
  bought: "Bought",
  boughtDate: "Bought · {weekday}",
  askShopping: "Ask about shopping",
  progress: "{bought} of {total}",
  toGetOnWay: "To get on the way",
  didntGet: "Didn't get",
  didntGetHint: "Say so in Ask and the week adjusts",
  stillToBuy: "Still to buy",
  onHandTitle: "Should be at home",
  onHandHint: "Check the cupboard and add what's missing",
  left: { one: "{count} left", other: "{count} left" },
  added: "added",
  sex: "Sex",
  age: "Age",
  yearsUnit: "yr",
  height: "Height",
  weight: "Weight",
  bodyFatOptional: "Body fat · optional",
  bodyFatUnknown: "Don't know body fat",
  waistOptional: "Waist · optional",
  waistFill: "Add waist",
  waistHint: "Waist is only kept as a trend. It does not enter the formulas.",
  days: "Days",
  noTrainingNow: "Not training right now",
  when: "When",
  less: "Less",
  more: "More",
  next: "Next",
  peopleQuestion: "How many people are eating",
  shopWhereQuestion: "Where do you shop (pick any)",
  kitchenQuestion: "What's in your kitchen (pick any)",
  avoidQuestion: "Anything to avoid (pick any)",
  otherAvoidHint: "Say any other things to avoid directly in the conversation.",
  saveFailed: "Could not save your answers. Try again.",
  makeWeekPlan: "Make this week's plan",
  tapToChange: "Tap an answer to change it.",
  "consent.what": "What",
  "consent.why": "Why",
  "consent.where": "Where",
  "consent.undo": "Undo",
  "consent.whatValue": "Sex, age, height, weight, and your goal, training and kind of work. Body fat percentage and waist are optional; waist is not used in any calculation.",
  "consent.whyValue": "To work out your daily calories and protein, and from them your meal plan, portions and shopping list. The AI can also look it up when you ask about your meals.",
  "consent.whereValue": "On this device, and in your own Google Drive if you sync. Your goal, training days and daily targets go to your AI provider with each message in the Meals chat; the rest goes too when the AI looks it up. The developer does not receive it or use it for ads.",
  "consent.undoValue": "You can change your answers at any time with “Replay onboarding” on the Meals screen. The app has no way yet to withdraw consent or delete this data; turning Meals off in Settings does not delete it.",
  "onboarding.intro": "A few questions first, all taps, a minute or two. Once you answer, I work out your daily calories and protein, then plan the week.",
  "onboarding.noConsentReply": "OK, I won't save anything from these questions. Meals needs them to work out calories and plan. Answers saved earlier stay as they are. If you change your mind, tap Agree above.",
  "onboarding.q.consent": "Before planning I need your weight and body fat. Both count as health information, so I'm asking separately whether you want to share them.",
  "onboarding.q.goal": "What do you mainly want from this stretch?",
  "onboarding.q.body": "Your body numbers. Tap plus and minus to set them. Body fat and waist can stay empty if you don't know them.",
  "onboarding.q.train": "Which days a week do you train, and at what time of day? On training days the snack moves to right after training.",
  "onboarding.q.work": "Leaving training aside, what is your usual day at work like?",
  "onboarding.q.logistics": "A few last practical things, all on one screen.",
  "onboarding.agree": "Agree",
  "onboarding.disagree": "Don't agree",
  "onboarding.goal.cut": "Lose fat",
  "onboarding.goal.cutSub": "About 0.5% of body weight a week, with protein high to keep muscle",
  "onboarding.goal.gain": "Build muscle",
  "onboarding.goal.gainSub": "5% above maintenance, with more on training days",
  "onboarding.goal.steady": "Steady energy",
  "onboarding.goal.steadySub": "Eat at maintenance, spread evenly over meals, no afternoon slump",
  "onboarding.sex.m": "Male",
  "onboarding.sex.f": "Female",
  "onboarding.time.morning": "Before work in the morning",
  "onboarding.time.morningShort": "Morning",
  "onboarding.time.midday": "Lunch break",
  "onboarding.time.middayShort": "Lunch break",
  "onboarding.time.evening": "After work",
  "onboarding.time.eveningShort": "After work",
  "onboarding.work.sit": "Mostly sitting",
  "onboarding.work.sitSub": "Office, driving",
  "onboarding.work.stand": "On my feet or walking",
  "onboarding.work.standSub": "Shop, teaching, nursing",
  "onboarding.work.labor": "Physical work",
  "onboarding.work.laborSub": "Moving goods, construction, farming",
  "onboarding.people.n1": "1 person",
  "onboarding.people.n2": "2 people",
  "onboarding.people.n3": "3 people",
  "onboarding.people.n4plus": "4 or more",
  "onboarding.shop.supermarket": "Supermarket",
  "onboarding.shop.online": "Online",
  "onboarding.shop.market": "Wet market",
  "onboarding.shop.convenience": "Convenience store",
  "onboarding.kitchen.pot": "One pot",
  "onboarding.kitchen.microwave": "Microwave",
  "onboarding.kitchen.riceCooker": "Rice cooker",
  "onboarding.kitchen.pressureCooker": "Electric pressure cooker",
  "onboarding.kitchen.steamer": "Steamer",
  "onboarding.kitchen.soyMilk": "Soy milk maker",
  "onboarding.kitchen.oven": "Oven",
  "onboarding.kitchen.airFryer": "Air fryer",
  "onboarding.avoid.none": "None",
  "onboarding.avoid.noneAnswer": "No dislikes",
  "onboarding.avoid.beef": "No beef",
  "onboarding.avoid.seafood": "No seafood",
  "onboarding.avoid.spicy": "Nothing spicy",
  "onboarding.weekday.1": "Mon",
  "onboarding.weekday.2": "Tue",
  "onboarding.weekday.3": "Wed",
  "onboarding.weekday.4": "Thu",
  "onboarding.weekday.5": "Fri",
  "onboarding.weekday.6": "Sat",
  "onboarding.weekday.7": "Sun",
  "onboarding.daysJoined": "{days}",
  "onboarding.listSep": ", ",
  "onboarding.answer.bodyFat": "Body fat {pct}%",
  "onboarding.answer.bodyFatUnknown": "Body fat unknown",
  "onboarding.answer.waist": "Waist {cm} cm",
  "onboarding.result.daily": "Done. {kcal} kcal a day, {protein} g protein.",
  "onboarding.result.mixed": "Done. {trainingKcal} kcal on training days, {restKcal} kcal on rest days, {protein} g protein every day.",
  "onboarding.result.cut": "Averaged over the week, that is {gap} kcal a day below maintenance, about {kg} kg lost per week.",
  "onboarding.result.gain": "Averaged over the week, that is {gap} kcal a day above maintenance.",
  "onboarding.result.steady": "Eat at maintenance.",
  "onboarding.result.closing": "If your weight changes, tell me in the conversation and I'll recalculate.",
  "onboarding.result.join": "{first} {second} {third}",
  "mode.make": "Make",
  "mode.out": "Eat out",
  "mode.delivery": "Delivery",
  "mode.bought": "Bought",
  "mode.skip": "Skip",
  "meal.breakfast": "Breakfast",
  "meal.lunch": "Lunch",
  "meal.dinner": "Dinner",
  "meal.snack": "Snack",
  "goal.cut": "Lose fat",
  "goal.gain": "Build muscle",
  "goal.steady": "Steady energy",
  "keeps.d1-2": "1–2 days",
  "keeps.d3-5": "3–5 days",
  "keeps.w1": "1 week",
  "keeps.w2plus": "2+ weeks",
  "keeps.pantry": "pantry",
  "category.produce": "Produce",
  "category.protein": "Protein",
  "category.grains": "Grains",
  "category.dairy": "Dairy",
  "category.pantry": "Pantry",
  "category.frozen": "Frozen",
  "category.other": "Other",
  today: "Today",
  tomorrow: "Tomorrow",
  pictureDrawn: "AI-generated image",
  shoppingNoteFreeze: "{keeps} · freeze on arrival",
  "targetsLine.cut": "Weekly average {avg} kcal a day, about {gap} under maintenance: roughly {kg} kg a week.",
  "targetsLine.gain": "Weekly average {avg} kcal a day, about {gap} over maintenance.",
  "targetsLine.steady": "Weekly average {avg} kcal a day, at maintenance.",
  overweightWarning: "BMI {bmi} is in the overweight range. Losing fat or holding weight first usually works better.",
  cellProtein: "Protein",
  cellVeg: "Veg",
  cellCarb: "Carb",
  cellsAriaLabel: "Protein {protein}, veg {veg}, carbs {carbs}",
  yes: "yes",
  no: "no",
  mealAfterTraining: "{label} · after training",
  "tool.updatingTargets": "Updating your meal targets",
  "tool.recordingDeviation": "Recording what you ate instead",
  "tool.addingToList": "Adding to the shopping list",
  "tool.removingFromList": "Taking a line off the shopping list",
  "tool.swappingLine": "Swapping a line on the shopping list",
  "tool.startingPrep": "Starting the prep",
  "tool.prepStep": "Noting the step",
  "tool.prepSay": "Checking the timeline",
  "tool.refreshingPhotos": "Looking for better photographs",
  "tool.readPlan": "Reading the meal plan",
  "tool.readPrep": "Reading the prep session",
  "tool.readShopping": "Reading the shopping list",
  "tool.readRecipes": "Reading the recipes",
  "tool.readCharter": "Reading their meals profile",
  "tool.readFoods": "Reading the food table",
  "tool.readDraft": "Reading the draft plan",
  "edit.startMoves": "The first day moves from {was} to {now}",
  "edit.range": "The plan runs from {from} to {to}, where it ran from {oldFrom} to {oldTo}",
  "edit.pot": "Pot: {dish}",
  "edit.potRaw": "Pot: {dish}, raw weight {g} g",
  "edit.meal": "{date} {slot}: {name}",
  "edit.prepDinner": "{date} dinner (the prep day): {name}",
  "edit.session": "Prep session: {date}, {part}",
  "edit.sessionGone": "Prep session is removed",
  "edit.prepDinnerOn": "A dinner on the prep day, {date}, is added",
  "edit.prepDinnerOff": "The dinner on the prep day, {date}, is removed",
  "edit.note": "{date} {slot} note: {note}",
  "edit.noteGone": "{date} {slot} note removed",
  "edit.dishAdded": "Added dish {name} ({id})",
  "edit.dishChanged": "Changed dish {name} ({id})",
  "edit.dishRemoved": "Removed dish {name} ({id})",
  "edit.have": "{food} at home: {g} g, bought less",
  "edit.haveGone": "{food} at home no longer counted",
  "flavour.soy-ginger": "Soy & ginger",
  "flavour.garlic": "Garlic",
  "flavour.scallion-oil": "Scallion oil",
  "flavour.tomato": "Tomato",
  "flavour.curry": "Curry",
  "flavour.sesame": "Sesame",
  "flavour.teriyaki": "Teriyaki",
  "flavour.sweet-sour": "Sweet & sour",
  "flavour.spicy-sichuan": "Sichuan spicy",
  "flavour.hot-sour": "Hot & sour",
  "flavour.black-pepper": "Black pepper",
  "flavour.lemon-pepper": "Lemon pepper",
  "flavour.vinaigrette": "Vinaigrette",
  "flavour.miso": "Miso",
  "flavour.pesto": "Pesto",
  "flavour.sweet": "Sweet",
  "flavour.plain": "Plain",
  "flavour.herb": "Herbs",
  "flavour.cajun": "Cajun",
  "flavour.tex-mex": "Tex-Mex",
  "flavour.smoked-paprika": "Smoked paprika",
  "flavour.cumin": "Cumin",
  "flavour.bbq": "BBQ",
  "unit.kcal": "kcal",
  "unit.g": "g",
  pinch: "a pinch",
  "unit.min": "min",
  "abbr.protein": "P",
  "abbr.fat": "F",
  "abbr.carbs": "C",
  guideLine: "Fat {fat} g · Carbs {carbs} g (guide {fatTarget} / {carbsTarget} g)",
  "shopping.left": "{count} left",
  "shopping.bought": "Bought · {weekday}",
  "shopping.toGet": "{count} to get",
  "shopping.missed": "{count} you didn't get",
  "shopping.allGot": "Everything on the list.",
  "shopping.more": "and {count} more",
  "receipt.updatedProfile": "Updated your profile",
  "receipt.recordedDeviation": "Recorded a change of plan",
  "receipt.addedToList": "Added to the shopping list",
  "receipt.removedFromList": "Took a line off the list",
  "receipt.swappedLine": "Swapped a line on the list",
  "field.weightKg": "Weight",
  "field.heightCm": "Height",
  "field.bodyFatPct": "Body fat",
  "field.waistCm": "Waist",
  "field.goal": "Goal",
  "field.trainingDays": "Training days",
  "field.trainTime": "Training time",
  "field.work": "Work",
  "field.effort": "Effort",
  "field.people": "People eating",
  "field.dislikes": "Dislikes",
  "field.shops": "Shops",
  "field.kitchen": "Kitchen",
  "field.cookingOil": "Cooking oil",
  "field.notes": "Notes",
  listJoin: ", ",
  "applied.week": "Saved the week · {count} to buy",
  "applied.change": "Changed {meals} · {count} to buy",
  "applied.freeze": "{count} to freeze on arrival",
  "pack.box": { one: "{count} pack", other: "{count} packs" },
  "pack.bag": { one: "{count} bag", other: "{count} bags" },
  "pack.block": { one: "{count} block", other: "{count} blocks" },
  "pack.carton": { one: "{count} carton", other: "{count} cartons" },
  "pack.head": { one: "{count} head", other: "{count} heads" },
  "pack.bunch": { one: "{count} bunch", other: "{count} bunches" },
  "pack.loaf": { one: "{count} loaf", other: "{count} loaves" },
  "pack.can": { one: "{count} can", other: "{count} cans" },
  "pack.bottle": { one: "{count} bottle", other: "{count} bottles" },
  "pack.jar": { one: "{count} jar", other: "{count} jars" },
  "pack.piece": { one: "{count} piece", other: "{count} pieces" },
  "pack.about": "{qty} (about {grams} g)",
  "pack.aboutWeight": "about {grams} g",
  "pack.needOf": "about {grams} g needed · {buy}",
  "pack.onHand": "on hand",
  "pack.have": "{grams} g at home",
  "pack.freeze": "freeze in portions the day you buy it",
  "pack.keepFrozen": "buy frozen and keep it frozen",
  "pack.leftover": "about {grams} g left once opened, use by {weekday}",
  "pack.pot": { one: "1 pot, {count} meal", other: "1 pot, {count} meals" },
  "store.place.fridge": "Fridge",
  "store.place.freezer": "Freezer",
  "store.place.cupboard": "Cupboard",
  "store.day": "Day {day}",
  "store.meal": "Day {day} {slot}",
  "store.prep": "Day {day} prep",
  "store.prepDay": "Prep day",
  "store.prepDayPrep": "Prep day, at the prep",
  "store.prepDayMeal": "Prep day {slot}",
  "store.count": "{count}",
  "store.box.name": "Food boxes",
  "store.box.spec": "about {ml} ml, lidded, microwave-safe, glass preferred",
  "store.box.split": "portions in the pots: {total}; eaten at the prep meal: {now}; boxed: {count}",
  "store.box.what": { one: "Only {dish}, {count} portion", other: "Only {dish}, {count} portions" },
  "store.box.whatRice": { one: "{dish}, {count} portion, and {rice}", other: "{dish}, {count} portions, and {rice}" },
  "store.box.with": "Made fresh at the meal: {items}",
  "store.box.keep": "Fridge · eat by {meal}",
  "store.container.name": "Large lidded containers",
  "store.container.detail": "one per pot, for what is left in it",
  "store.riceBox.name": "Lidded container for rice",
  "store.riceBox.detail": "{rice} for {meals}",
  "store.bag.name": "Freezer bags",
  "store.bag.detail": "to freeze raw meat and fish flat: {foods}",
  "store.fridgeLede": "Let the pots stop steaming, then cover them and put them in the fridge within 2 hours.",
  "store.pot.boxed": { one: "{dish} · {count} box", other: "{dish} · {count} boxes" },
  "store.pot.boxedDo": "Lids on, on the lower shelf of the fridge.",
  "store.pot.left": { one: "{dish} · {count} portion left", other: "{dish} · {count} portions left" },
  "store.pot.leftDo": "With its sauce into one lidded container, in the fridge. Spoon out one portion each time and heat it through.",
  "store.eatBy": "Eat by {meal}",
  "store.useOn": "For {when}",
  "store.useBy": "Use by day {day}",
  "store.rice.left": { one: "{rice} · {count} portion", other: "{rice} · {count} portions" },
  "store.rice.boxes": "Into the pot boxes. Spread it out to cool and get it in the fridge within 1 hour; reheat until steaming hot.",
  "store.rice.split": "{boxes} into the pot boxes, the other {rest} into a lidded container. Spread it out to cool and get it in the fridge within 1 hour; reheat until steaming hot.",
  "store.rice.container": "Into a lidded container. Spread it out to cool and get it in the fridge within 1 hour; take out one portion at a time and reheat it until steaming hot.",
  "store.rice.cook": { one: "{rice} · one batch, {count} portion", other: "{rice} · one batch, {count} portions" },
  "store.rice.cookDo": "Cooked once at {when}, for {meals}",
  "store.raw.name": "{food} (raw)",
  "store.raw.do": "In its pack on the bottom shelf of the fridge.",
  "store.opened.produce": "Once opened, fold the bag shut and clip it; vegetable drawer.",
  "store.opened.water": "Once opened, under fresh water in a lidded box in the fridge; change the water daily.",
  "store.opened.lid": "Once opened, closed tight in the fridge.",
  "store.opened.bread": "Bag clipped shut, at room temperature.",
  "store.chilled.produce": "Vegetable drawer.",
  "store.chilled.other": "In the fridge.",
  "store.jars.name": "{foods} · opened jars",
  "store.jars.do": "Lids tight, in the fridge.",
  "store.leftover.name": "{food} (raw) · about {grams} g left",
  "store.leftover.do": "Flat in a freezer bag, air pressed out, the date written on it.",
  "store.leftover.until": { one: "Use within {count} week", other: "Use within {count} weeks" },
  "store.frozen.portion": "The day you buy it, take out the portion for {meals}, freeze it flat in a dated bag, and move it to the fridge the night before.",
  "store.frozen.fish": "Keep frozen; move it to the fridge the night before, or cook it from frozen for a few minutes more.",
  "store.frozen.keep": "Keep frozen; move it to the fridge the night before.",
  "store.frozen.other": "Bag clipped shut, kept frozen.",
  "store.room.do": "Not in the fridge; somewhere cool and airy.",
  "store.pantry.do": "Lids tight and bags clipped, back in the cupboard.",
  "store.night.title": "Evening of day {day}",
  "store.night.prepDayTitle": "Evening of the prep day",
  "store.night.soyMilk": "Load the soy milk maker with {foods} and water, set the timer ({meal})",
  "store.night.thawFish": "Move {food} from the freezer to the fridge ({meal}); if you forget, cook it from frozen",
  "store.night.thaw": "Move the {food} portion from the freezer to the fridge ({meal})",
  "draft.kicker": "Meal plan draft",
  "draft.version": "Version {count}",
  "draft.range": "{from} to {to}",
  "draft.days": { one: "{count} day", other: "{count} days" },
  "draft.pots": { one: "{count} pot", other: "{count} pots" },
  "draft.note": "Portions and the shopping list come once you confirm.",
  "draft.potMeals": { one: "{count} meal", other: "{count} meals" },
  "draft.pot": "Pot {letter}",
  "draft.day": "Day {day}",
  "draft.prepDay": "Prep day",
  "draft.row.breakfast": "Breakfast",
  "draft.row.lunch": "Lunch",
  "draft.row.dinner": "Dinner",
  "draft.row.fruit": "Fruit",
  "draft.row.prep": "Prep",
  "draft.row.night": "Tonight",
  "draft.fresh": "fresh",
  "draft.now": "eat it hot",
  "draft.changed": "changed",
  "draft.with": "with {staple}",
  "draft.side": "plus {side}",
  "draft.prepAt": "Cook in the {part}",
  "draft.prepTime": "{active} min hands-on · about {total} min",
  "draft.prepRice": "{rice}, one batch",
  "draft.part.morning": "morning",
  "draft.part.afternoon": "afternoon",
  "draft.part.evening": "evening",
  "draft.confirm": "Looks good",
  "draft.hint": "To change a meal, just tell me",
  "draft.applied": "Plan saved",
  "draft.prepWhen": "prep {weekday} {part}",
  "draft.openPlan": "View plan",
  "draft.openShopping": "Shopping list",
  "equipment.stove": "Stove",
  "equipment.oven": "Oven",
  "equipment.air_fryer": "Air fryer",
  "equipment.rice_cooker": "Rice cooker",
  "equipment.pressure_cooker": "Pressure cooker",
  "equipment.slow_cooker": "Slow cooker",
  "equipment.steamer": "Steamer",
  "equipment.microwave": "Microwave",
  "equipment.kettle": "Kettle",
  "equipment.soy_milk_maker": "Soy milk maker",
  "equipment.toaster": "Toaster",
  "cuisine.chinese": "Chinese",
  "cuisine.japanese": "Japanese",
  "cuisine.southeast_asian": "Southeast Asian",
  "cuisine.american": "American",
  "cuisine.mexican": "Mexican",
  "cuisine.italian": "Italian",
  "cuisine.mediterranean": "Mediterranean",
  "cuisine.other": "Other",
  "tool.draftingPlan": "Drafting the meal plan",
  "tool.applyingPlan": "Saving the meal plan",
  "receipt.draftedPlan": "Drafted a meal plan",
  "receipt.revisedPlan": "Revised the draft",
  "receipt.appliedPlan": "Saved the meal plan",
  "planNote.calcium": "No calcium source on {days}. Tell Lumen to add milk, yogurt, firm tofu or a green like bok choy.",
  "planNote.onDays": "{what} on {days}.",
  "planNote.plain": "{what}.",
  "planNote.more": {
    one: "And {count} more thing the plan falls short on; ask Lumen about it.",
    other: "And {count} more things the plan falls short on; ask Lumen about them."
  },
  "planNote.rule.vegetables": "Fewer vegetables than the plan aims for",
  "planNote.rule.veg_variety": "Too few kinds of vegetable",
  "planNote.rule.fruit": "Not about two pieces of fruit a day",
  "planNote.rule.sodium": "More salt than the daily limit",
  "planNote.rule.protein": "Short of protein",
  "planNote.rule.kcal": "Short of calories",
  "planNote.rule.red_meat": "More red meat than the plan allows",
  "planNote.rule.legumes": "Three days in a row without beans, lentils or tofu",
  "planNote.rule.whole_grain": "Fewer than half the staples are whole grain",
  "planNote.rule.protein_variety": "Too few kinds of protein",
  "planNote.rule.same_protein": "The same protein in too many meals",
  "planNote.rule.fish": "No fish or shrimp in the plan",
  "planNote.rule.leftover": "A pack gets opened and not used up",
  "planNote.rule.dish_blocked": "A dish uses a food you don't eat or can't get",
  "planNote.rule.equipment": "A dish needs equipment you don't have",
  "planNote.rule.cook_slot": "A prep session falls outside your cooking times",
  "planNote.rule.other": "Something in the plan breaks a planning rule",
  "entry.kicker": "Batch cook",
  "entry.when": "{day}, {part}",
  "entry.prepRow": "Prep · {part} · {active} min hands-on · {total} min in all",
  "entry.noneTitle": "No batch cook planned",
  "entry.noneLine": "One shop and one cook cover the next 1 to 3 days.",
  "entry.plan": "Plan a batch cook",
  "entry.planFoot": "One shop, one cook, 1 to 3 days",
  "entry.openPrep": "Open the prep",
  "entry.replan": "Re-plan",
  "entry.nextKicker": "Up next",
  "entry.nothingNext": "Nothing left to eat in this plan",
  "entry.nextWhen": "{day} · {meal}",
  "entry.prepList": "Prep list",
  "entry.planNext": "Plan the next batch cook",
  "entry.usedUpTitle": "This plan is used up",
  "entry.setup": "Set up meals",
  "entry.setupFoot": "A few questions, then a plan",
  "entry.tilePrep": "Prep: {when}",
  "prep.title": "Prep · {date}",
  "prep.cooked": "What you cook",
  "prep.eats": "Eaten at",
  "prep.shop": "Have ready",
  "prep.containers": "Containers",
  "prep.packing": "Packing",
  "prep.fridge": "Into the fridge",
  "prep.evenings": "Breakfast and the evenings",
  "prep.portion": "{kcal} kcal · protein {protein} g a portion",
  "prep.forDishes": "for {dishes}",
  "prep.fromFreezer": "from the freezer",
  "prep.group.protein": "Meat, eggs and tofu",
  "prep.group.veg": "Vegetables",
  "prep.group.dry": "Cans and dry goods",
  "prep.group.seasoning": "Seasonings",
  "prep.done": "Done cooking",
  "prep.doneHint": "Tap when the pots are in the fridge. The meals after this eat what you boxed.",
  "prep.doneAlready": "Prep done. The meals after this eat what you boxed.",
  "prep.missing": "This plan has no prep to show.",
  askPlan: "Ask about the plan",
  restOfPlan: "Later in the plan",
  "timeline.counter": "Counter",
  "timeline.packBoxes": "When nothing is steaming any more, pack the boxes and put everything away, within 2 hours.",
  "timeline.packPots": "When nothing is steaming any more, cover the pots and put everything away, within 2 hours.",
  "timeline.minutes": { one: "{count} minute", other: "{count} minutes" },
  "timeline.sayNow": "Now: {step}",
  "timeline.sayNext": "Next: {step}",
  "timeline.sayNextIn": "Next, in {minutes}: {step}",
  "timeline.sayWaiting": "Nothing for your hands right now. {device}: {minutes} to go.",
  "timeline.sayLeft": "About {minutes} to go, {hands} of it hands-on. Done around {time}.",
  "timeline.sayLeftBefore": "{minutes} in all, {hands} of it hands-on.",
  "timeline.sayDone": "That's every step. Tap Done once it's all put away.",
  "timeline.sayLast": "That's the last step.",
  "timeline.sayDue": "{device} is done.",
  "timeline.title": "Timeline",
  "timeline.writing": "Writing the steps…",
  "timeline.start": "Start prep",
  "timeline.startedAt": "Started at {time}",
  "timeline.hands": "{minutes} min hands-on",
  "timeline.wait": "wait {minutes} min",
  "timeline.started": "Started",
  "timeline.stepDone": "Done",
  "timeline.late": "Running late",
  "timeline.lateBy": "+{minutes} min",
  "timeline.ends": "Ends {time}",
  "timeline.legendHands": "Hands-on",
  "timeline.resumeVoice": "Resume voice",
  "timeline.voiceOff": "Voice isn't available on this device, so the timeline runs without it.",
  "timeline.graph": "Steps by pot",
  "timeline.legendBackground": "Pot runs on its own",
  "timeline.legendIdle": "Waits for another pot",
  "timeline.atMinute": "min {minute}",
  "timeline.untilMinute": "until min {minute}",
  "timeline.untilClock": "until {time}",
  "timeline.handsTo": "Hands to: {pot}",
  "timeline.mergeInto": "merges {from} → {to}",
  "timeline.background": "Background: {device} {minutes} min, {until}",
  "timeline.thenWait": "Then: wait {minutes} min, {until}",
  "timeline.potDone": "{pot} done",
  "timeline.handsFree": "Hands free {minutes} min",
  "timeline.handsFreeAway": "Hands free {minutes} min, you can step away",
  "timeline.readyAt": "{pot} ready {at}",
  "timeline.backAt": "Back {at} for step {n} ({pot})",
  "timeline.riceShort": "Rice",
  "timeline.cardHands": "Hands",
  "timeline.cardBackground": "Background",
  "timeline.cardNext": "Next",
  "timeline.leftMin": "{minutes} min left",
  "timeline.handsFreeNow": "Hands free, you can step away",
  "timeline.potRunning": "{device}, {minutes} min left",
  "timeline.potIdle": "paused, back {at}",
  "timeline.potLater": "starts {at}",
  "timeline.potReady": "ready",
  "timeline.nextIn": "in {minutes} min",
  "timeline.nextRightAfter": "right after",
  "timeline.allDone": "All steps done",
  "prepCard.title": "Batch cook",
  "prepCard.allDone": "Every step done",
  "finish.box": "the {name} box",
  "finish.portion": "a portion of {name}",
  "finish.and": "{a} and {b}",
  "finish.needBox": "{name} box",
  "finish.needBoxes": "{name} box ×{count}",
  "finish.needContainer": "{name}, one portion from the big container",
  "finish.needRice": "{name}, one portion from the rice container",
  "finish.needPot": "{name}, one portion from the pot",
  "finish.reheatMicrowave": "put {what} in the microwave with the lid ajar{water}, on high for {min} minutes, stirring once halfway, until steaming hot with no cold centre.",
  "finish.reheatStove": "tip {what} into a pan with a splash of water, cover and heat over medium-low for {min} minutes, stirring once, until steaming hot all through.",
  "finish.riceWater": ", a splash of water over the rice",
  "finish.ladle": "ladle {what} from the pot.",
  "finish.lineLadle": "ladle {what} from the pot",
  "finish.lineHeat": "heat {what} {min} min",
  "finish.lineAct": "{act} {min} min",
  "finish.lineJoin": ", ",
  "finish.plate": "Plate up.",
  "finish.wrap": "fill the {staple} with {what} and the vegetables.",
  "finish.oil": "cooking oil",
  "finish.tonightThaw": "Move the {food} for tomorrow's {meal} from the freezer to the fridge tonight.",
  "finish.tonightSoyMilk": "Load the soy milk maker with {foods} and water tonight, set for tomorrow's breakfast.",
  "finish.prepSession": "prep session",
  "anchor.kickoff": "Plan this week.",
  "anchor.title": "Meals",
  "anchor.placeholder": "Ask about meals…",
  "anchor.noPlan": "No week planned yet",
  "anchor.thisWeek": "This week's meals",
  "anchor.leftToBuy": { one: "This week's meals · {count} still to buy", other: "This week's meals · {count} still to buy" },
  "ask.aboutMeals": "Ask about meals",
  "ask.aboutNumbers": "Ask about the numbers",
  "ask.aboutShopping": "Ask about shopping",
  "ask.aboutToday": "Ask about today",
  "ask.aboutWeekday": "Ask about {weekday}",
  "ask.aboutPlan": "Ask about the plan",
  "errors.noProvider": "No AI provider configured (Settings).",
  "errors.extractorFailed": "The article extractor could not be loaded. Try again."
};

// src/cooking/messages-zh.ts
var messagesZh = {
  "mode.make": "自己做",
  "mode.out": "外食",
  "mode.delivery": "外卖",
  "mode.bought": "外购",
  "mode.skip": "跳过",
  "meal.breakfast": "早餐",
  "meal.lunch": "午餐",
  "meal.dinner": "晚餐",
  "meal.snack": "加餐",
  "goal.cut": "减脂",
  "goal.gain": "增肌",
  "goal.steady": "稳定精力",
  "keeps.d1-2": "1–2 天",
  "keeps.d3-5": "3–5 天",
  "keeps.w1": "1 周",
  "keeps.w2plus": "2 周以上",
  "keeps.pantry": "常温",
  "category.produce": "蔬果",
  "category.protein": "蛋白",
  "category.grains": "主食",
  "category.dairy": "乳制品",
  "category.pantry": "干货调味",
  "category.frozen": "冷冻",
  "category.other": "其他",
  today: "今天",
  tomorrow: "明天",
  trainingDay: "训练日",
  restDay: "休息日",
  arrangementTraining: "加餐移到训练后紧接着吃；之后那一餐承担当天更多热量。",
  arrangementRest: "今天不训练：食量略少，蛋白质不变。",
  shoppingNoteFreeze: "{keeps} · 买回冷冻",
  "targetsLine.cut": "周均每天 {avg} kcal，约低于维持热量 {gap} kcal：大约每周减 {kg} kg。",
  "targetsLine.gain": "周均每天 {avg} kcal，约高于维持热量 {gap} kcal。",
  "targetsLine.steady": "周均每天 {avg} kcal，按维持热量吃。",
  overweightWarning: "BMI {bmi} 处于超重范围，通常先减脂或维持体重更合适。",
  pinch: "少许",
  "pot.label": "{name}这锅的 1/{count}",
  "pot.box": "{weekday}{meal}",
  "pot.thaw": "今晚把{name}的「{box}」盒从冷冻挪到冷藏。",
  "flavour.soy-ginger": "姜葱酱油",
  "flavour.garlic": "蒜香",
  "flavour.scallion-oil": "葱油",
  "flavour.tomato": "番茄",
  "flavour.curry": "咖喱",
  "flavour.sesame": "芝麻",
  "flavour.teriyaki": "照烧",
  "flavour.sweet-sour": "酸甜",
  "flavour.spicy-sichuan": "川式麻辣",
  "flavour.hot-sour": "酸辣",
  "flavour.black-pepper": "黑椒",
  "flavour.lemon-pepper": "柠檬黑椒",
  "flavour.vinaigrette": "油醋汁",
  "flavour.miso": "味噌",
  "flavour.pesto": "青酱",
  "flavour.sweet": "甜口",
  "flavour.plain": "原味",
  "flavour.herb": "香草",
  "flavour.cajun": "卡真",
  "flavour.tex-mex": "墨西哥风味",
  "flavour.smoked-paprika": "烟熏红椒",
  "flavour.cumin": "孜然",
  "flavour.bbq": "烧烤",
  listJoin: "、",
  "applied.week": "已保存本周计划 · 需买 {count} 项",
  "applied.change": "已修改{meals} · 需买 {count} 项",
  "applied.freeze": "{count} 项买回需冷冻",
  "pack.box": "{count} 盒",
  "pack.bag": "{count} 袋",
  "pack.block": "{count} 块",
  "pack.carton": "{count} 盒",
  "pack.head": "{count} 颗",
  "pack.bunch": "{count} 把",
  "pack.loaf": "{count} 袋",
  "pack.can": "{count} 罐",
  "pack.bottle": "{count} 瓶",
  "pack.jar": "{count} 罐",
  "pack.piece": "{count} 个",
  "pack.about": "{qty}（约 {grams} g）",
  "pack.aboutWeight": "约 {grams} g",
  "pack.needOf": "需约 {grams} g · 买 {buy}",
  "pack.onHand": "家里常备",
  "pack.have": "家里已有 {grams} g",
  "pack.freeze": "买回当天分装冷冻",
  "pack.keepFrozen": "买冷冻装，直接冷冻",
  "pack.leftover": "开封后约剩 {grams} g，{weekday}前用完",
  "pack.pot": "一锅分 {count} 顿",
  "store.place.fridge": "冷藏",
  "store.place.freezer": "冷冻",
  "store.place.cupboard": "常温",
  "store.day": "第 {day} 天",
  "store.meal": "第 {day} 天{slot}",
  "store.prep": "第 {day} 天备餐",
  "store.prepDay": "备餐日",
  "store.prepDayPrep": "备餐日备餐时",
  "store.prepDayMeal": "备餐日{slot}",
  "store.count": "{count}",
  "store.box.name": "分装餐盒",
  "store.box.spec": "约 {ml} ml，带盖可微波，玻璃盒优先",
  "store.box.split": "锅里共 {total} 份；备餐当天吃 {now} 份；分装 {count} 盒",
  "store.box.what": "仅{dish}，{count} 份",
  "store.box.whatRice": "{dish}（{count} 份）+ {rice}",
  "store.box.with": "吃时现做：{items}",
  "store.box.keep": "冷藏 · {meal}前吃完",
  "store.container.name": "带盖大保鲜盒",
  "store.container.detail": "每锅一个，装锅里剩下的份量",
  "store.riceBox.name": "米饭保鲜盒",
  "store.riceBox.detail": "{rice}，供{meals}吃",
  "store.bag.name": "冷冻密封袋",
  "store.bag.detail": "用于把生肉、生鱼压平冷冻：{foods}",
  "store.fridgeLede": "等锅不再冒热气后加盖，2 小时内放进冷藏。",
  "store.pot.boxed": "{dish} · {count} 盒",
  "store.pot.boxedDo": "盖紧，放冷藏下层。",
  "store.pot.left": "{dish} · 剩 {count} 份",
  "store.pot.leftDo": "连汤汁倒进一个带盖保鲜盒冷藏，吃时按顿舀出热透。",
  "store.eatBy": "{meal}前吃完",
  "store.useOn": "用于{when}",
  "store.useBy": "第 {day} 天前用完",
  "store.rice.left": "{rice} · {count} 份",
  "store.rice.boxes": "放进各菜餐盒。摊凉后 1 小时内冷藏，吃前彻底热透。",
  "store.rice.split": "{boxes} 份放进各菜餐盒，其余 {rest} 份放进带盖保鲜盒。摊凉后 1 小时内冷藏，吃前彻底热透。",
  "store.rice.container": "装进带盖保鲜盒。摊凉后 1 小时内冷藏，吃时按顿取出彻底热透。",
  "store.rice.cook": "{rice} · 一锅煮 {count} 份",
  "store.rice.cookDo": "{when}一次煮好，供{meals}吃",
  "store.raw.name": "{food}（生）",
  "store.raw.do": "连原包装放冷藏最下层。",
  "store.opened.produce": "开封后折口夹紧，放蔬果抽屉。",
  "store.opened.water": "开封后浸清水放带盖盒冷藏，每天换水。",
  "store.opened.lid": "开封后拧紧或盖紧，放冷藏。",
  "store.opened.bread": "袋口夹紧，常温保存。",
  "store.chilled.produce": "放蔬果抽屉。",
  "store.chilled.other": "放冷藏。",
  "store.jars.name": "{foods} · 已开封瓶罐",
  "store.jars.do": "盖紧，放冷藏。",
  "store.leftover.name": "{food}（生）· 约剩 {grams} g",
  "store.leftover.do": "装进冷冻袋压平排空气，写上日期。",
  "store.leftover.until": "{count} 周内用完",
  "store.frozen.portion": "买回当天分出{meals}要用的份量，压平装袋标日期冷冻，前一晚挪到冷藏。",
  "store.frozen.fish": "保持冷冻；前一晚挪到冷藏，或冷冻直接多煎几分钟。",
  "store.frozen.keep": "保持冷冻；前一晚挪到冷藏。",
  "store.frozen.other": "袋口夹紧，继续冷冻。",
  "store.room.do": "不要放冷藏，放在阴凉通风处。",
  "store.pantry.do": "盖紧或夹好袋口，放回橱柜。",
  "store.night.title": "第 {day} 天晚上",
  "store.night.prepDayTitle": "备餐日晚上",
  "store.night.soyMilk": "把{foods}和水放进豆浆机，定时好（{meal}）",
  "store.night.thawFish": "把{food}从冷冻挪到冷藏（{meal}）；忘了也可以冷冻直接煎熟",
  "store.night.thaw": "把分装好的{food}从冷冻挪到冷藏（{meal}）",
  "draft.part.morning": "上午",
  "draft.part.afternoon": "下午",
  "draft.part.evening": "晚上",
  "equipment.stove": "灶台",
  "equipment.oven": "烤箱",
  "equipment.air_fryer": "空气炸锅",
  "equipment.rice_cooker": "电饭煲",
  "equipment.pressure_cooker": "电压力锅",
  "equipment.slow_cooker": "慢炖锅",
  "equipment.steamer": "蒸锅",
  "equipment.microwave": "微波炉",
  "equipment.kettle": "电热水壶",
  "equipment.soy_milk_maker": "豆浆机",
  "equipment.toaster": "烤面包机",
  "cuisine.chinese": "中式",
  "cuisine.japanese": "日式",
  "cuisine.southeast_asian": "东南亚",
  "cuisine.american": "美式",
  "cuisine.mexican": "墨西哥",
  "cuisine.italian": "意式",
  "cuisine.mediterranean": "地中海",
  "cuisine.other": "其他",
  "timeline.counter": "操作台",
  "timeline.packBoxes": "等锅不再冒热气后，2 小时内分装餐盒并全部收进冰箱。",
  "timeline.packPots": "等锅不再冒热气后，2 小时内加盖并全部收进冰箱。",
  "timeline.minutes": "{count} 分钟",
  "timeline.sayNow": "现在：{step}",
  "timeline.sayNext": "下一步：{step}",
  "timeline.sayNextIn": "{minutes}后下一步：{step}",
  "timeline.sayWaiting": "现在不用动手。{device}还要 {minutes}。",
  "timeline.sayLeft": "大约还要 {minutes}，其中动手 {hands}，预计 {time} 完成。",
  "timeline.sayLeftBefore": "全程 {minutes}，其中动手 {hands}。",
  "timeline.sayDone": "全部步骤完成了，都收好就点「完成」。",
  "timeline.sayLast": "这是最后一步。",
  "timeline.sayDue": "{device}到点了。",
  "timeline.title": "时间线",
  "timeline.writing": "正在生成步骤…",
  "timeline.start": "开始备餐",
  "timeline.startedAt": "{time} 开始",
  "timeline.hands": "动手 {minutes} 分钟",
  "timeline.wait": "等待 {minutes} 分钟",
  "timeline.started": "进行中",
  "timeline.stepDone": "完成",
  "timeline.late": "已超时",
  "timeline.lateBy": "+{minutes} 分钟",
  "timeline.ends": "{time} 结束",
  "timeline.legendHands": "动手",
  "timeline.resumeVoice": "恢复语音",
  "timeline.voiceOff": "当前设备不支持语音，时间线将静音运行。",
  "timeline.graph": "按锅查看步骤",
  "timeline.legendBackground": "锅具自动运行",
  "timeline.legendIdle": "等待其他锅完成",
  "timeline.atMinute": "第 {minute} 分钟",
  "timeline.untilMinute": "至第 {minute} 分钟",
  "timeline.untilClock": "至 {time}",
  "timeline.handsTo": "转手处理：{pot}",
  "timeline.mergeInto": "合并 {from} → {to}",
  "timeline.background": "后台：{device} {minutes} 分钟，{until}",
  "timeline.thenWait": "随后等待 {minutes} 分钟，{until}",
  "timeline.potDone": "{pot}完成",
  "timeline.handsFree": "空手 {minutes} 分钟",
  "timeline.handsFreeAway": "空手 {minutes} 分钟，可以先走开",
  "timeline.readyAt": "{pot} {at} 就绪",
  "timeline.backAt": "{at} 回来做第 {n} 步（{pot}）",
  "timeline.riceShort": "米饭",
  "timeline.cardHands": "动手",
  "timeline.cardBackground": "后台",
  "timeline.cardNext": "下一步",
  "timeline.leftMin": "还剩 {minutes} 分钟",
  "timeline.handsFreeNow": "现在空手，可以先走开",
  "timeline.potRunning": "{device}，还剩 {minutes} 分钟",
  "timeline.potIdle": "等待中，{at} 回来",
  "timeline.potLater": "{at} 开始",
  "timeline.potReady": "已完成",
  "timeline.nextIn": "{minutes} 分钟后",
  "timeline.nextRightAfter": "紧接着",
  "timeline.allDone": "全部步骤已完成",
  "finish.need": "先拿出",
  "finish.potCook": "这锅怎么做的",
  "finish.box": "{name}餐盒",
  "finish.portion": "一份{name}",
  "finish.and": "{a}和{b}",
  "finish.needBox": "{name}餐盒",
  "finish.needBoxes": "{name}餐盒 ×{count}",
  "finish.needContainer": "{name}（从大保鲜盒取一份）",
  "finish.needRice": "{name}（从米饭保鲜盒取一份）",
  "finish.needPot": "{name}（从锅里盛一份）",
  "finish.reheatMicrowave": "把{what}盖子留条缝放进微波炉{water}，高火 {min} 分钟，中间拌一次，热透到中心无凉意。",
  "finish.reheatStove": "把{what}倒入锅中加一点水，加盖中小火加热 {min} 分钟，中间拌一次，彻底热透。",
  "finish.riceWater": "，米饭上淋一点水",
  "finish.ladle": "从锅里盛出{what}。",
  "finish.lineLadle": "从锅里盛出{what}",
  "finish.lineHeat": "{what}加热 {min} 分钟",
  "finish.lineAct": "{act} {min} 分钟",
  "finish.lineJoin": "，",
  "finish.plate": "装盘即可。",
  "finish.wrap": "把{what}和蔬菜卷进{staple}里。",
  "finish.oil": "食用油",
  "finish.tonightThaw": "今晚把明天{meal}要用的{food}从冷冻挪到冷藏。",
  "finish.tonightSoyMilk": "今晚把{foods}和水放进豆浆机，定时明天早餐。",
  "finish.prepSession": "备餐"
};
var messages_zh_default = messagesZh;

// src/cooking/messages.ts
var CATALOG_EN = messages_en_default;
var CATALOG_ZH = messages_zh_default;
var PLACEHOLDER = /\{(\w+)\}/g;
var rulesEn = new Intl.PluralRules("en");
var rulesZh = new Intl.PluralRules("zh-CN");
var currentLocale = "en";
function formatMessage(msg, rules, params) {
  const raw = typeof msg === "string" ? msg : typeof params?.count === "number" ? msg[rules.select(params.count)] ?? msg.other : msg.other;
  if (!params)
    return raw;
  return raw.replace(PLACEHOLDER, (whole, name) => (name in params) ? String(params[name]) : whole);
}
function getLocale() {
  return currentLocale;
}
function setLocale(locale) {
  currentLocale = locale;
}
function translate(locale, key, params) {
  const name = key.startsWith("meals.") ? key.slice("meals.".length) : key;
  const isZh = locale === "zh-CN";
  const fromZh = isZh ? CATALOG_ZH[name] : undefined;
  const msg = fromZh ?? CATALOG_EN[name];
  return msg === undefined ? key : formatMessage(msg, fromZh !== undefined ? rulesZh : rulesEn, params);
}
function t(key, params) {
  return translate(currentLocale, key, params);
}
function formatDateTime(value, options) {
  return new Intl.DateTimeFormat(currentLocale === "zh-CN" ? "zh-CN" : "en-US", options).format(value);
}

// src/cooking/planner/draft.ts
var MAX_PLAN_DAYS = 7;
var DEFAULT_PLAN_DAYS = 7;
var PREP_DAY = 0;
var POT_MEALS = { min: 1, max: 3 };
var MAX_PREP_SESSIONS = 2;
var MAX_DRAFT_ROUNDS = 4;
var PLAN_SLOTS = ["breakfast", "lunch", "dinner"];
var MAIN_SLOTS = ["lunch", "dinner"];
function isBatchMain(main) {
  return "batch" in main;
}
var SESSION_PART_ORDER = {
  morning: 0,
  afternoon: 1,
  evening: 2
};
function sortSessions(sessions) {
  return [...sessions].sort((a, b) => a.day - b.day || (SESSION_PART_ORDER[a.part] ?? 9) - (SESSION_PART_ORDER[b.part] ?? 9));
}
function mealName(day, slot) {
  return day === PREP_DAY ? `Day 0 ${slot} (the prep day)` : `Day ${day} ${slot}`;
}
function draftMeal(draft, day, slot) {
  if (day === PREP_DAY)
    return slot === "dinner" ? draft.prepDinner : undefined;
  return draft.days[day - 1]?.[slot];
}
function draftMeals(draft) {
  return [
    ...draft.prepDinner ? [{ day: PREP_DAY, slot: "dinner", meal: draft.prepDinner }] : [],
    ...draft.days.flatMap((d, i) => MAIN_SLOTS.map((slot) => ({ day: i + 1, slot, meal: d[slot] })))
  ];
}
var str2 = (v) => typeof v === "string" ? v.trim() : "";
var int2 = (v) => typeof v === "number" && Number.isFinite(v) ? Math.round(v) : Number.NaN;
var num2 = (v) => typeof v === "number" && Number.isFinite(v) ? v : Number.NaN;
var obj2 = (v) => v && typeof v === "object" ? v : {};
var list2 = (v) => Array.isArray(v) ? v : [];
function toMain(raw) {
  const m = obj2(raw);
  if (str2(m.batch))
    return { batch: str2(m.batch), way: int2(m.way) };
  const staple = str2(m.staple);
  return staple ? { dish: str2(m.dish), staple } : { dish: str2(m.dish) };
}
function toMeal(raw) {
  const m = obj2(raw);
  return { main: toMain(m.main), sides: list2(m.sides).map(str2).filter(Boolean) };
}
function parseDraft(raw) {
  const r = obj2(raw);
  const asked = { breakfast: str2(obj2(r.asked).breakfast), staple: str2(obj2(r.asked).staple) };
  return {
    ...r.prepDinner && typeof r.prepDinner === "object" ? { prepDinner: toMeal(r.prepDinner) } : {},
    ...asked.breakfast || asked.staple ? { asked: { ...asked.breakfast ? { breakfast: asked.breakfast } : {}, ...asked.staple ? { staple: asked.staple } : {} } } : {},
    days: list2(r.days).map((d) => {
      const day = obj2(d);
      return {
        breakfast: str2(day.breakfast),
        lunch: toMeal(day.lunch),
        dinner: toMeal(day.dinner),
        fruit: list2(day.fruit).map(str2).filter(Boolean)
      };
    }),
    batches: list2(r.batches).map((b) => {
      const batch = obj2(b);
      return {
        id: str2(batch.id),
        dish: str2(batch.dish),
        session: str2(batch.session),
        meals: list2(batch.meals).map((m) => ({ day: int2(obj2(m).day), slot: str2(obj2(m).slot) })),
        ...batch.rawG !== undefined && batch.rawG !== null ? { rawG: num2(batch.rawG) } : {}
      };
    }),
    sessions: list2(r.sessions).map((s) => {
      const session = obj2(s);
      return { id: str2(session.id), day: int2(session.day), part: str2(session.part) };
    })
  };
}

// src/cooking/planner/packs.ts
var LEFTOVER_IGNORE = { share: 0.2, grams: 50 };
var LEFTOVER_CHECKED = new Set(["d1-2", "d3-5"]);
var wholeCount = (grams, unit) => Math.max(1, Math.ceil(grams / unit - 0.02));
function leftoverChecked(food) {
  return LEFTOVER_CHECKED.has(food.keeps) && !!food.pack && !keptInCupboard(food) && !isRawFlesh(food) && !isBoughtFrozen(food);
}
var SHOP_DAY = 1;
function shopDay(draft) {
  return Math.min(SHOP_DAY, ...draft.sessions.map((s) => s.day).filter((d) => Number.isFinite(d)));
}
var RAW_KEEP_DAYS = { "d1-2": 1, "d3-5": 3 };
function isRawFlesh(food) {
  return food.category === "protein" && food.keeps in RAW_KEEP_DAYS && ["meat", "poultry", "seafood"].includes(food.proteinCategory ?? "");
}
function rawKeepsUntil(food, shop = SHOP_DAY) {
  return shop + (RAW_KEEP_DAYS[food.keeps] ?? 0);
}
function isBoughtFrozen(food) {
  return food.category === "frozen";
}
function keptInCupboard(food) {
  if (food.boughtDry)
    return true;
  if (food.category === "produce")
    return false;
  const keeps = food.keeps === "pantry" || food.keeps === "w2plus";
  return keeps && (food.roles.includes("sauce") || food.roles.includes("fat")) && !food.roles.includes("protein");
}
function buyFor(food, grams) {
  if (food.assumedHome)
    return { by: "onHand" };
  if (food.pack)
    return { by: "pack", count: wholeCount(grams, food.pack.grams), packG: food.pack.grams, kind: food.pack.kind, ...food.pack.labelG ? { labelG: food.pack.labelG } : {} };
  if (food.unit)
    return { by: "unit", count: Math.max(1, Math.round(grams / food.unit.grams)) };
  if (food.piece)
    return { by: "piece", count: wholeCount(grams, food.piece.grams), pieceG: food.piece.grams };
  return { by: "weight" };
}
function dayNeeded(draft, day, slot) {
  if (slot === "breakfast")
    return day;
  const main = draftMeal(draft, day, slot)?.main;
  if (!main || !isBatchMain(main))
    return day;
  const batch = draft.batches.find((b) => b.id === main.batch);
  const session = draft.sessions.find((s) => s.id === batch?.session);
  return session?.day ?? day;
}
function homeOils(plan) {
  const out = new Set;
  const meals = [...plan.days.flatMap((d) => [d.meals.breakfast, d.meals.lunch, d.meals.dinner]), ...plan.prepDinner ? [plan.prepDinner] : []];
  for (const m of meals)
    for (const l of m.lines)
      if (l.role === "oil" && (l.cookingOil || l.source === "oil"))
        out.add(l.food);
  return out;
}
function packList(plan, draft, people = 1) {
  const atHome = homeOils(plan);
  const need = new Map;
  const add = (food, grams, day) => {
    const had = need.get(food);
    need.set(food, {
      grams: (had?.grams ?? 0) + grams * people,
      firstDay: Math.min(had?.firstDay ?? day, day),
      lastDay: Math.max(had?.lastDay ?? day, day)
    });
  };
  for (const d of plan.days) {
    for (const slot of ["breakfast", "lunch", "dinner"]) {
      for (const l of d.meals[slot].lines)
        add(l.food, l.grams, l.source === "main" ? dayNeeded(draft, d.day, slot) : d.day);
    }
    for (const l of [...d.fruit, ...d.snack])
      add(l.food, l.grams, d.day);
  }
  if (plan.prepDinner) {
    for (const l of plan.prepDinner.lines)
      add(l.food, l.grams, l.source === "main" ? dayNeeded(draft, PREP_DAY, "dinner") : PREP_DAY);
  }
  const shop = shopDay(draft);
  const out = [];
  for (const [id, n] of need) {
    const food = foodById(id);
    if (!food)
      continue;
    const buy = atHome.has(id) ? { by: "onHand" } : buyFor(food, n.grams);
    const raw = isRawFlesh(food);
    const freeze = raw && n.lastDay > rawKeepsUntil(food, shop);
    const frozen = isBoughtFrozen(food);
    const checked = leftoverChecked(food) && buy.by === "pack";
    const leftover = checked && buy.by === "pack" ? { grams: Math.max(0, buy.count * buy.packG - n.grams), spoilsDay: n.firstDay + (food.pack?.openDays ?? 0) } : null;
    out.push({ food: id, grams: n.grams, buy, firstDay: n.firstDay, lastDay: n.lastDay, freeze, frozen, leftover });
  }
  return out.sort((a, b) => a.firstDay - b.firstDay || a.food.localeCompare(b.food));
}
function lessHave(line, have) {
  const food = foodById(line.food);
  if (!food || !have || have <= 0 || line.buy.by === "onHand")
    return line;
  const rest = line.grams - have;
  if (rest < 1)
    return { ...line, buy: { by: "onHand" }, have, freeze: false, leftover: null };
  const buy = buyFor(food, rest);
  const leftover = line.leftover && buy.by === "pack" ? { ...line.leftover, grams: Math.max(0, buy.count * buy.packG - rest) } : null;
  return { ...line, buy, have, leftover };
}
function leftoverMatters(line) {
  if (!line.leftover || line.buy.by !== "pack")
    return false;
  return line.leftover.grams >= Math.max(LEFTOVER_IGNORE.share * line.buy.packG, LEFTOVER_IGNORE.grams);
}
var BOUGHT_DRY_EN = {
  rice_cooked: "white rice",
  brown_rice_cooked: "brown rice",
  quinoa_cooked: "quinoa",
  wood_ear: "dried wood ear mushrooms"
};
function shownName(food) {
  if (getLocale() !== "zh-CN") {
    return food.en || food.id.replace(/_/g, " ");
  }
  return food.zh.replace(/（[^）]*）$/, "");
}
function boughtName(food) {
  if (getLocale() !== "zh-CN") {
    return BOUGHT_DRY_EN[food.id] ?? shownName(food);
  }
  return food.boughtDry?.zh ?? shownName(food);
}
var about = (g) => Math.max(10, Math.round(g / 10) * 10);
function buyText(line) {
  const b = line.buy;
  if (b.by === "onHand" && line.have)
    return t("meals.pack.have", { grams: Math.round(line.have) });
  if (b.by === "pack")
    return t("meals.pack.about", { qty: t(`meals.pack.${b.kind}`, { count: b.count }), grams: b.count * (b.labelG ?? b.packG) });
  if (b.by === "piece")
    return t("meals.pack.about", { qty: t("meals.pack.piece", { count: b.count }), grams: about(b.count * b.pieceG) });
  if (b.by === "unit")
    return t("meals.pack.piece", { count: b.count });
  if (b.by === "onHand")
    return t("meals.pack.onHand");
  return "";
}

// src/cooking/inventory.ts
var INVENTORY_PLACES = new Set(["fridge", "freezer", "pantry"]);
var INVENTORY_SOURCES = new Set(["measured", "estimated", "sufficient"]);
function isAnimalMeatOrSeafood(foodId) {
  const cat = foodById(foodId)?.proteinCategory;
  return cat === "meat" || cat === "poultry" || cat === "seafood";
}
function isCondimentOrOil(food) {
  return food.roles.includes("sauce") || food.roles.includes("fat") || !!food.assumedHome || food.category === "pantry" && !food.boughtDry && !food.roles.includes("protein") && !food.roles.includes("staple");
}
function emptyInventory(now = Date.now()) {
  return {
    items: {},
    updatedAt: new Date(now).toISOString()
  };
}
function defaultPlaceForFood(food) {
  if (food.category === "frozen")
    return "freezer";
  if (food.keeps === "pantry" || food.boughtDry || food.assumedHome)
    return "pantry";
  return "fridge";
}
function defaultGramsForFood(food) {
  return food.pack?.labelG ?? food.pack?.grams ?? (food.unit ? food.unit.grams * 10 : 500);
}
function parseInventory(raw) {
  if (!isObject(raw))
    return emptyInventory();
  const updatedAt = typeof raw.updatedAt === "string" ? raw.updatedAt : new Date().toISOString();
  const items = {};
  if (isObject(raw.items)) {
    for (const [key, value] of Object.entries(raw.items)) {
      if (!isObject(value))
        continue;
      const foodId = typeof value.foodId === "string" && value.foodId.trim() ? value.foodId.trim() : key;
      const grams = typeof value.grams === "number" && Number.isFinite(value.grams) && value.grams >= 0 ? Math.round(value.grams) : null;
      if (!foodId || grams === null)
        continue;
      const food = foodById(foodId);
      const where = typeof value.where === "string" && INVENTORY_PLACES.has(value.where) ? value.where : food ? defaultPlaceForFood(food) : "pantry";
      const source = typeof value.source === "string" && INVENTORY_SOURCES.has(value.source) ? value.source : undefined;
      const item = {
        foodId,
        grams,
        where,
        ...source ? { source } : {},
        ...value.excludeFromMain === true ? { excludeFromMain: true } : {},
        updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : updatedAt,
        ...typeof value.note === "string" && value.note.trim() ? { note: value.note } : {}
      };
      items[foodId] = item;
    }
  }
  return { items, updatedAt };
}
function inventoryToHaveMap(inv) {
  const have = {};
  for (const item of Object.values(inv.items)) {
    if (item.grams <= 0)
      continue;
    const food = foodById(item.foodId);
    if (item.source === "sufficient" || food && isCondimentOrOil(food)) {
      have[item.foodId] = Math.max(item.grams, 5000);
      continue;
    }
    have[item.foodId] = dryToPlannedGrams(item.foodId, item.grams);
  }
  return have;
}
var VEG_SHELF_RANK = {
  "d1-2": 0,
  "d3-5": 1,
  w1: 2,
  w2plus: 3,
  pantry: 4
};
function vegShelfRank(food) {
  if (food.category === "frozen" || food.keeps === "pantry")
    return 4;
  return VEG_SHELF_RANK[food.keeps] ?? 4;
}
function inventoryToAutoHints(inv, lib) {
  const preferProteins = [];
  const requireProteins = [];
  const supplementProteins = [];
  const raw = {};
  const inventoryProteins = {};
  const inventoryVegs = {};
  const staples = [];
  const vegCandidates = [];
  const haveIds = new Set;
  for (const item of Object.values(inv.items)) {
    if (item.grams <= 0)
      continue;
    const id = item.foodId;
    haveIds.add(id);
    if (lib.foodBlocked(id))
      continue;
    const food = foodById(id);
    if (!food)
      continue;
    if (!item.excludeFromMain && isCatalogFood(id, "protein")) {
      if (isAnimalMeatOrSeafood(id)) {
        inventoryProteins[id] = item.grams;
        if (item.grams >= Math.min(food.minG, 80) && !preferProteins.includes(id)) {
          preferProteins.push(id);
        }
        if (item.grams >= Math.max(food.minG, 120) && (item.where === "fridge" || item.where === "freezer" || food.keeps === "pantry")) {
          if (!requireProteins.includes(id))
            requireProteins.push(id);
        }
        if (isRawFlesh(food) && canBatchFood(id, "protein").ok && item.grams >= 180 && item.grams <= 1200) {
          raw[id] = item.grams;
        }
      } else {
        if (!supplementProteins.includes(id))
          supplementProteins.push(id);
      }
    }
    if (isCatalogFood(id, "staple") && item.grams >= 200) {
      if (!staples.includes(id))
        staples.push(id);
    }
    if (isCatalogFood(id, "veg") && item.grams >= 60) {
      inventoryVegs[id] = item.grams;
      if (!vegCandidates.some((v) => v.id === id)) {
        vegCandidates.push({ id, rank: vegShelfRank(food), grams: item.grams });
      }
    }
  }
  vegCandidates.sort((a, b) => a.rank - b.rank || b.grams - a.grams || a.id.localeCompare(b.id));
  const vegs = vegCandidates.map((v) => v.id);
  const allSauces = allDippingSauces().filter((s) => sauceBlocked(s, lib) === null);
  const customSauces = allSauces.filter((s) => s.custom === true).map((s) => s.id);
  const scoredBuiltIn = allSauces.filter((s) => !s.custom).map((s) => {
    let matchedInv = 0;
    let missing = 0;
    for (const line of s.lines) {
      if (haveIds.has(line.food))
        matchedInv++;
      else if (!foodById(line.food)?.assumedHome)
        missing++;
    }
    return { id: s.id, matchedInv, missing, sodium: sauceTotals(s).sodium };
  }).filter((x) => x.matchedInv > 0 && x.missing <= 1).sort((a, b) => a.missing - b.missing || b.matchedInv - a.matchedInv || a.sodium - b.sodium).map((x) => x.id);
  const preferSauces = [...new Set([...customSauces, ...scoredBuiltIn])];
  return { preferProteins, requireProteins, supplementProteins, raw, inventoryProteins, inventoryVegs, staples, vegs, preferSauces };
}
function carryoverFromStorage(inv, storage, shoppingItems, now) {
  const items = { ...inv.items };
  const added = [];
  const updatedAt = new Date(now).toISOString();
  for (const row of storage?.freezer ?? []) {
    if (row.kind !== "rawLeftover")
      continue;
    const leftoverGrams = Math.round(row.grams);
    if (leftoverGrams <= 0)
      continue;
    const existing = items[row.food];
    const nextGrams = existing ? Math.max(existing.grams, leftoverGrams) : leftoverGrams;
    if (!existing || nextGrams > existing.grams || existing.where !== "freezer") {
      items[row.food] = {
        foodId: row.food,
        grams: nextGrams,
        where: "freezer",
        note: "leftover from previous week",
        updatedAt
      };
      added.push({ foodId: row.food, grams: nextGrams, where: "freezer" });
    }
  }
  for (const shopItem of shoppingItems) {
    if (isOnHand(shopItem) || !shopItem.foodId)
      continue;
    const food = foodById(shopItem.foodId);
    if (!food)
      continue;
    if ((food.keeps === "pantry" || food.boughtDry) && !items[food.id]) {
      const grams = defaultGramsForFood(food);
      items[food.id] = {
        foodId: food.id,
        grams,
        where: "pantry",
        updatedAt
      };
      added.push({ foodId: food.id, grams, where: "pantry" });
    }
  }
  return {
    inventory: {
      items,
      updatedAt: added.length ? updatedAt : inv.updatedAt
    },
    added
  };
}

// src/cooking/dishes/check.ts
var LIMITS = {
  main: { proteinShare: 0.3, proteinShareWithStaple: 0.2, addedFatG: 10, sodiumMg: 600, addedSugarG: 10, vegG: null, realVegG: 150, deepVegShare: 0.5 },
  breakfast: { proteinShare: 0.2, proteinShareWithStaple: 0.2, addedFatG: 10, sodiumMg: null, addedSugarG: 10, vegG: null, realVegG: null, deepVegShare: null },
  staple: { proteinShare: null, proteinShareWithStaple: null, addedFatG: 5, sodiumMg: 200, addedSugarG: 5, vegG: null, realVegG: null, deepVegShare: null },
  side: { proteinShare: null, proteinShareWithStaple: null, addedFatG: 5, sodiumMg: 200, addedSugarG: 5, vegG: 150, realVegG: null, deepVegShare: null }
};
var ACTIVE_MIN = { batch: 20, fresh: 15, breakfast: 5, way: 5 };
var BREAKFAST_PROTEIN_MIN_G = 15;
var MULTI_PROTEIN_MIN_SHARE = 0.5;
var SUMMARY_MAX_CHARS = 40;
var WAYS = { min: 2, max: 3 };
var LINE_FOOD_ROLES = {
  protein: ["protein", "dairy"],
  veg: ["veg"],
  staple: ["staple"],
  oil: ["fat"],
  seasoning: ["sauce"],
  fruit: ["fruit"],
  topping: ["fat", "dairy", "sauce"]
};
var MINCE_ZH = /肉末|肉馅|肉糜|绞肉|碎肉/;
var MINCE_EN = /\b(minced?|ground (pork|beef|turkey|chicken|lamb|meat))\b/i;
function isMincedMeat(food) {
  if (!food.roles.includes("protein"))
    return false;
  return [food.zh, ...food.aliases].some((n) => MINCE_ZH.test(n)) || MINCE_EN.test(food.en) || /(^|_)(mince|minced|ground_(pork|beef|turkey|chicken|lamb|meat))/.test(food.id);
}
var GROUNDABLE = ["meat", "poultry"];
function isFishOrSeafood(food) {
  return food.proteinCategory === "seafood" || food.tags.includes("fish") || food.tags.includes("seafood");
}
var r1 = (n) => Math.round(n * 10) / 10;
var FINISH_STEPS = { min: 1, max: 3, zhChars: 40, enChars: 160 };
var FINISH_HOME = ["salt", "ground_black_pepper", "water", ...COOKING_OILS];
var FINISH_BANNED = /温度计|说明书|thermometer|manual|\d+\s*(?:克|毫升|g\b|ml\b)/i;
function zhNames(food) {
  return [food.zh, food.zh.replace(/（[^）]*）$/, ""), ...food.aliases].filter((n) => n.length >= 2);
}
function checkFinish(finish, foods) {
  const out = [];
  const add = (message, food) => out.push({ rule: "finish", message, ...food ? { food } : {} });
  if (!finish || finish.length === 0) {
    add("eating-day steps: none");
    return out;
  }
  if (!finish.some((f) => f.equipment.every((e) => DEFAULT_KITCHEN.includes(e))))
    add("eating-day steps: none fits a stove and a microwave");
  const allowed = new Set([...foods, ...FINISH_HOME]);
  const allowedNames = [...allowed].flatMap((id) => {
    const f = foodById(id);
    return f ? zhNames(f) : [];
  });
  finish.forEach((f, i) => {
    const at = `eating-day steps ${i + 1}`;
    if (!(Number.isFinite(f.minutes) && f.minutes > 0))
      add(`${at}: minutes must be a positive number`);
    if (!f.act.trim() || !f.actEn.trim())
      add(`${at}: the action is empty`);
    for (const e of f.equipment)
      if (!EQUIPMENT.includes(e))
        add(`${at}: unknown equipment ${e}`);
    const n = f.steps.length;
    if (n < FINISH_STEPS.min || n > FINISH_STEPS.max)
      add(`${at}: ${n} steps, ${FINISH_STEPS.min} to ${FINISH_STEPS.max} allowed`);
    if (f.stepsEn.length !== n)
      add(`${at}: ${n} Chinese steps but ${f.stepsEn.length} English`);
    for (const s of f.steps)
      if (!s.trim() || [...s].length > FINISH_STEPS.zhChars)
        add(`${at}: step "${s}" is empty or over ${FINISH_STEPS.zhChars} characters`);
    for (const s of f.stepsEn)
      if (!s.trim() || s.length > FINISH_STEPS.enChars)
        add(`${at}: step "${s}" is empty or over ${FINISH_STEPS.enChars} characters`);
    const text = [f.act, ...f.steps].join(" ");
    const textEn = [f.actEn, ...f.stepsEn].join(" ");
    for (const t2 of [text, textEn]) {
      if (FINISH_BANNED.test(t2))
        add(`${at}: no thermometer, manual or weights in the steps`);
      for (const p of t2.match(/\{[^}]*\}/g) ?? [])
        if (p !== "{oil}")
          add(`${at}: unknown placeholder ${p}`);
    }
    for (const food of FOODS) {
      if (allowed.has(food.id))
        continue;
      const named = zhNames(food).find((name) => text.includes(name) && !allowedNames.some((a) => a.includes(name)));
      if (named)
        add(`${at}: names ${food.id} (${named}), which the dish does not carry`, food.id);
    }
  });
  return out;
}
function checkDish(dish, opts = {}) {
  const fail = [];
  const add = (f) => fail.push(f);
  const ways = dish.ways ?? [];
  const isBatchMain2 = dish.role === "main" && dish.prep === "batch";
  const isStaple = (id) => foodById(id)?.roles.includes("staple") || opts.stapleDishIds?.has(id) === true;
  const checkLines = (lines, allowed, way) => {
    const at = way == null ? "" : `way ${way + 1}: `;
    for (const line of lines) {
      const food = foodById(line.food);
      const tag = way == null ? {} : { way };
      if (!food) {
        add({ rule: "unknown_food", food: line.food, ...tag, message: `${at}${line.food} is not in the food table` });
        continue;
      }
      if (isMincedMeat(food)) {
        add({
          rule: "minced_meat",
          food: line.food,
          ...tag,
          message: `${at}${line.food} is pre-packaged mince; use a whole cut (cubes, slices, shreds), or a named lean cut with ground: true to be ground fresh`
        });
      }
      if (line.ground && (way != null || line.role !== "protein" || !GROUNDABLE.includes(food.proteinCategory))) {
        add({
          rule: "ground",
          food: line.food,
          ...tag,
          message: `${at}${line.food}: only a protein line of a whole meat or poultry cut can be ground fresh`
        });
      }
      if (line.cookingOil && (line.role !== "oil" || !isCookingOil(line.food))) {
        add({
          rule: "cooking_oil",
          food: line.food,
          ...tag,
          message: `${at}${line.food}: only an oil line of ${COOKING_OILS.join(", ")} can be the household's cooking oil`
        });
      }
      if (!allowed.includes(line.role)) {
        add({ rule: "line", food: line.food, ...tag, message: `${at}${line.food}: line role ${line.role} is not allowed here` });
      } else if (!LINE_FOOD_ROLES[line.role].some((r) => food.roles.includes(r))) {
        add({ rule: "line", food: line.food, ...tag, message: `${at}${line.food} cannot be a ${line.role} line` });
      }
      if (!(line.grams > 0))
        add({ rule: "line", food: line.food, ...tag, message: `${at}${line.food}: grams must be above 0` });
    }
  };
  if (!dish.summary.trim() || !dish.summaryEn.trim()) {
    add({ rule: "summary", message: "the dish needs a one-sentence summary of how it is cooked, in Chinese and in English" });
  } else if ([...dish.summary].length > SUMMARY_MAX_CHARS) {
    add({
      rule: "summary",
      message: `the Chinese summary is ${[...dish.summary].length} characters; it must be at most ${SUMMARY_MAX_CHARS}`,
      actual: [...dish.summary].length,
      limit: SUMMARY_MAX_CHARS
    });
  }
  checkLines(dish.ingredients, INGREDIENT_ROLES);
  if (dish.ingredients.some((i) => i.ground) && !(dish.summary.includes("现绞") && /ground fresh|freshly ground/i.test(dish.summaryEn))) {
    add({
      rule: "ground",
      message: "a dish with a freshly ground cut says so in both summaries (现绞 / ground fresh), so the shopping list asks for it ground that day"
    });
  }
  if (dish.ingredients.length === 0)
    add({ rule: "line", message: "the dish has no ingredients" });
  const method = methodById(dish.method);
  if (!method)
    add({ rule: "method", message: `method ${dish.method} is not in the method table` });
  else if (dish.prep === "batch" && !method.storage && dish.role !== "breakfast") {
    add({
      rule: "batch_method",
      message: `${method.id} (${method.zh}) is made at the meal; only hands-off methods (stew, braise, pressure cook, slow cook, roast, bake, steam, simmer, grain) can be batched`
    });
  }
  if (isBatchMain2) {
    for (const line of dish.ingredients) {
      const food = foodById(line.food);
      if (line.role === "protein" && food && isFishOrSeafood(food)) {
        add({
          rule: "fresh_fish",
          food: line.food,
          message: `${line.food} is fish or seafood; reheated it turns dry and fishy, so the main is made fresh at the meal, never batch`
        });
      }
    }
  }
  if (dish.role === "breakfast") {
    if (dish.prep !== "fresh")
      add({ rule: "prep", message: "a breakfast is put together at the meal and is never batch" });
    if (method && !BREAKFAST_METHODS.includes(method.id)) {
      add({ rule: "breakfast_method", message: `a breakfast is made by ${BREAKFAST_METHODS.join(", ")}, not ${method.id}` });
    }
    const count = (role) => dish.ingredients.filter((i) => i.role === role).length;
    const protein = count("protein");
    const staple = count("staple");
    if (protein < 1 || staple < 1) {
      add({
        rule: "breakfast_items",
        message: `a breakfast needs at least one protein item and one staple item; this has ${protein} protein, ${staple} staple`
      });
    }
  }
  if (!CUISINES.includes(dish.cuisine))
    add({ rule: "cuisine", message: `cuisine ${dish.cuisine} is unknown` });
  for (const e of [...dish.equipment, ...(dish.routes ?? []).flatMap((r) => r.equipment)]) {
    if (!EQUIPMENT.includes(e))
      add({ rule: "equipment", message: `equipment ${e} is unknown` });
  }
  for (const r of dish.routes ?? []) {
    if (!r.summary.trim() || !r.summaryEn.trim() || [...r.summary].length > SUMMARY_MAX_CHARS) {
      add({ rule: "summary", message: `the route on ${r.equipment.join(", ")} needs a summary in Chinese (at most ${SUMMARY_MAX_CHARS} characters) and in English` });
    }
  }
  if (dish.staples.length && !(dish.role === "main" && dish.prep === "fresh")) {
    add({
      rule: "staples",
      message: isBatchMain2 ? "a batch main names its staple on each way, not in staples" : `only a fresh main lists staples; a ${dish.role} has none`
    });
  }
  for (const s of dish.staples) {
    if (!isStaple(s))
      add({ rule: "staples", message: `staple ${s} is neither a staple food nor a staple dish` });
  }
  if (isBatchMain2) {
    if (ways.length < WAYS.min || ways.length > WAYS.max) {
      add({
        rule: "ways",
        message: `a batch main needs ${WAYS.min} to ${WAYS.max} ways to eat it; this has ${ways.length}`,
        actual: ways.length,
        limit: ways.length < WAYS.min ? WAYS.min : WAYS.max
      });
    }
  } else if (ways.length) {
    add({ rule: "ways", message: "only a batch main has ways to eat it" });
  }
  ways.forEach((w, n) => {
    if (!w.name.trim() || !w.nameEn.trim())
      add({ rule: "ways", way: n, message: `way ${n + 1}: needs a Chinese and an English name` });
    if (w.staple != null && !isStaple(w.staple)) {
      add({ rule: "staples", way: n, message: `way ${n + 1}: staple ${w.staple} is neither a staple food nor a staple dish` });
    }
    checkLines(w.addOns, ADD_ON_ROLES, n);
    if (!(w.activeMin >= 0) || w.activeMin > ACTIVE_MIN.way) {
      add({
        rule: "active_time",
        way: n,
        message: `way ${n + 1}: putting it together takes ${w.activeMin} min; it must be 0 to ${ACTIVE_MIN.way}`,
        actual: w.activeMin,
        limit: ACTIVE_MIN.way
      });
    }
  });
  if (!(dish.activeMin > 0) || !(dish.totalMin >= dish.activeMin)) {
    add({
      rule: "times",
      message: `activeMin ${dish.activeMin} must be above 0 and totalMin ${dish.totalMin} at least that`
    });
  }
  const activeLimit = dish.role === "breakfast" ? ACTIVE_MIN.breakfast : ACTIVE_MIN[dish.prep];
  if (dish.activeMin > activeLimit) {
    const what = dish.role === "breakfast" ? "a breakfast" : dish.prep === "batch" ? "a batch pot" : "a fresh dish";
    add({
      rule: "active_time",
      message: `hands-on ${dish.activeMin} min is over ${activeLimit} min for ${what}`,
      actual: dish.activeMin,
      limit: activeLimit
    });
  }
  if (dish.finish !== undefined) {
    if (dish.role !== "side" && dish.role !== "staple")
      add({ rule: "finish", message: "only a side or a staple has eating-day steps" });
    for (const f of checkFinish(dish.finish, dish.ingredients.map((l) => l.food)))
      add(f);
  }
  const serving = referenceServing(dish);
  if (!serving) {
    const by = dish.role === "staple" ? "kcal" : dish.role === "side" ? "vegetables" : "protein";
    add({ rule: "scale", message: `the ingredients have no ${by} to scale the reference serving by` });
    return { ok: false, failures: fail, serving: null, ways: [] };
  }
  if (dish.role === "breakfast" && serving.protein < BREAKFAST_PROTEIN_MIN_G) {
    add({
      rule: "breakfast_protein",
      message: `a breakfast has ${r1(serving.protein)} g protein, under ${BREAKFAST_PROTEIN_MIN_G} g`,
      actual: serving.protein,
      limit: BREAKFAST_PROTEIN_MIN_G
    });
  }
  const lim = LIMITS[dish.role];
  const hasStaple = dish.ingredients.some((i) => i.role === "staple");
  const wayServings = isBatchMain2 ? ways.map((w) => wayServing(serving, w)) : [];
  const plates = wayServings.length ? wayServings.map((s, way) => ({ s, way })) : [{ s: serving }];
  for (const { s, way } of plates) {
    const at = way == null ? "" : `way ${way + 1}: `;
    const tag = way == null ? {} : { way };
    const shareMin = hasStaple ? lim.proteinShareWithStaple : lim.proteinShare;
    const share = s.kcal > 0 ? s.protein * 4 / s.kcal : 0;
    if (shareMin != null && share < shareMin) {
      add({
        rule: "protein_share",
        ...tag,
        message: `${at}protein is ${r1(share * 100)}% of kcal, under ${Math.round(shareMin * 100)}%${hasStaple ? " (with a staple)" : ""}`,
        actual: share,
        limit: shareMin
      });
    }
    if (s.addedFat > lim.addedFatG) {
      add({
        rule: "added_fat",
        ...tag,
        message: `${at}added fat ${r1(s.addedFat)} g is over ${lim.addedFatG} g`,
        actual: s.addedFat,
        limit: lim.addedFatG
      });
    }
    if (lim.sodiumMg != null && s.sodium > lim.sodiumMg) {
      add({
        rule: "sodium",
        ...tag,
        message: `${at}sodium ${Math.round(s.sodium)} mg is over ${lim.sodiumMg} mg`,
        actual: s.sodium,
        limit: lim.sodiumMg
      });
    }
    if (s.addedSugar > lim.addedSugarG) {
      add({
        rule: "added_sugar",
        ...tag,
        message: `${at}added sugar ${r1(s.addedSugar)} g is over ${lim.addedSugarG} g`,
        actual: s.addedSugar,
        limit: lim.addedSugarG
      });
    }
    if (lim.vegG != null && s.vegG < lim.vegG) {
      add({
        rule: "vegetables",
        ...tag,
        message: `${at}vegetables ${Math.round(s.vegG)} g are under ${lim.vegG} g`,
        actual: s.vegG,
        limit: lim.vegG
      });
    }
    if (lim.realVegG != null && s.realVegG < lim.realVegG) {
      add({
        rule: "real_veg",
        ...tag,
        message: `${at}real vegetables ${Math.round(s.realVegG)} g are under ${lim.realVegG} g (onion, garlic, ginger, scallion and tinned tomatoes do not count)`,
        actual: s.realVegG,
        limit: lim.realVegG
      });
    }
    if (lim.deepVegShare != null && s.realVegG > 0 && s.deepVegG < s.realVegG * lim.deepVegShare) {
      add({
        rule: "deep_veg",
        ...tag,
        message: `${at}deep-coloured vegetables are ${Math.round(s.deepVegG)} g of ${Math.round(s.realVegG)} g real vegetables, under ${Math.round(lim.deepVegShare * 100)}%`,
        actual: s.deepVegG / s.realVegG,
        limit: lim.deepVegShare
      });
    }
  }
  const proteinLines = serving.ingredients.filter((i) => i.role === "protein").length;
  const minShare = dish.role === "main" && proteinLines >= 2 ? MULTI_PROTEIN_MIN_SHARE : 1;
  for (const line of serving.ingredients) {
    if (line.role !== "protein")
      continue;
    const f = foodById(line.food);
    if (!f)
      continue;
    const min = f.minG * minShare;
    if (line.grams < min || line.grams > f.maxG) {
      add({
        rule: "protein_grams",
        food: line.food,
        message: `${line.food} ${Math.round(line.grams)} g is outside ${min}-${f.maxG} g`,
        actual: line.grams,
        limit: line.grams < min ? min : f.maxG
      });
    }
  }
  return fail.length ? { ok: false, failures: fail, serving, ways: wayServings } : { ok: true, serving, ways: wayServings };
}

// src/cooking/plan/checks.ts
var DAY_KCAL_FLOOR = 0.9;
function isFishy(meal) {
  return (meal.items ?? []).some((i) => {
    const tags = foodById(i.foodId)?.tags ?? [];
    return tags.includes("fish") || tags.includes("seafood");
  });
}
function fishMeals(plan) {
  let n = 0;
  for (const day of plan.days)
    for (const key of MEAL_KEYS)
      if (day[key].mode === "make" && isFishy(day[key]))
        n++;
  return n;
}

// src/cooking/dishes/user-dishes.ts
import { join as join3 } from "node:path";

// src/cooking/dishes/seed.ts
var CREATED_AT = "2026-10-25T00:00:00.000Z";
var line = (role) => (food, grams) => ({ food, grams, role });
var pr = line("protein");
var ve = line("veg");
var st = line("staple");
var oi = line("oil");
var co = (food, grams) => ({ food, grams, role: "oil", cookingOil: true });
var se = line("seasoning");
var fr = line("fruit");
var tp = line("topping");
var gr = (food, grams) => ({ food, grams, role: "protein", ground: true });
var dish = (s) => ({
  id: s.id,
  name: s.zh,
  nameEn: s.en,
  summary: s.sum,
  summaryEn: s.sumEn,
  taste: s.taste,
  tasteEn: s.tasteEn,
  role: s.role ?? "main",
  cuisine: s.c,
  method: s.m,
  equipment: s.eq ?? ["stove"],
  activeMin: s.t[0],
  totalMin: s.t[1],
  prep: s.ways ? "batch" : "fresh",
  staples: s.staples ?? [],
  ingredients: s.i,
  ...s.ways ? { ways: s.ways } : {},
  ...s.routes ? { routes: s.routes } : {},
  origin: "seed",
  createdAt: CREATED_AT
});
var batchStaple = (s) => ({ ...dish({ ...s, role: "staple" }), prep: "batch" });
var route = (equipment, t2, summary, summaryEn) => ({
  equipment,
  activeMin: t2[0],
  totalMin: t2[1],
  summary,
  summaryEn
});
var way = (name, nameEn, staple, addOns, activeMin = 3) => ({
  name,
  nameEn,
  staple,
  addOns,
  activeMin
});
var RICE = "white_rice";
var BROWN = "brown_rice";
var GRAINS = "multigrain_rice";
var MILLET = "millet_rice";
var QUINOA = "quinoa";
var PASTA = "pasta";
var WW_PASTA = "whole_wheat_pasta";
var SOBA = "soba_noodles";
var VERMICELLI = "rice_vermicelli";
var SWEET_POTATO = "steamed_sweet_potato";
var MICROWAVE_POTATO = "microwave_potato";
var BABY_POTATOES = "steamed_baby_potatoes";
var CORN = "steamed_waxy_corn";
var STAPLES = [
  batchStaple({
    id: RICE,
    zh: "米饭",
    en: "Steamed white rice",
    sum: "白米淘洗后加水，用电饭锅煮熟",
    sumEn: "White rice rinsed and cooked with water in a rice cooker.",
    taste: "味道清淡，软糯微甜，没有咸味。",
    tasteEn: "Plain and mild, soft and slightly sweet, with no salt.",
    c: "chinese",
    m: "grain",
    eq: ["rice_cooker"],
    t: [3, 40],
    i: [st("rice_cooked", 110)],
    routes: [
      route(["pressure_cooker"], [3, 30], "白米淘洗后加等量水，压力锅高压 4 分钟，自然泄压 10 分钟", "White rice rinsed, with an equal volume of water, 4 minutes at high pressure, then 10 minutes natural release."),
      route(["stove"], [5, 30], "白米淘洗后加水煮开，盖盖小火煮 15 分钟，关火焖 10 分钟", "White rice rinsed and brought to a boil, covered on low 15 minutes, then 10 minutes covered off the heat.")
    ]
  }),
  batchStaple({
    id: BROWN,
    zh: "糙米饭",
    en: "Brown rice",
    sum: "糙米淘洗后加水，用电饭锅煮熟",
    sumEn: "Brown rice rinsed and cooked with water in a rice cooker.",
    taste: "比白米饭更有嚼劲，带麸皮的谷物香，没有咸味。",
    tasteEn: "Chewier than white rice, with a bran-like grain flavour and no salt.",
    c: "chinese",
    m: "grain",
    eq: ["rice_cooker"],
    t: [3, 60],
    i: [st("brown_rice_cooked", 163)],
    routes: [
      route(["pressure_cooker"], [3, 45], "糙米淘洗后加水，压力锅高压 22 分钟，自然泄压 10 分钟", "Brown rice rinsed, with water, 22 minutes at high pressure, then 10 minutes natural release."),
      route(["stove"], [5, 60], "糙米淘洗后加水煮开，盖盖小火煮 40 分钟，关火焖 10 分钟", "Brown rice rinsed and brought to a boil, covered on low 40 minutes, then 10 minutes covered off the heat.")
    ]
  }),
  batchStaple({
    id: GRAINS,
    zh: "五谷杂粮饭",
    en: "Multigrain rice",
    sum: "杂粮米淘洗后加水，用电饭锅煮熟",
    sumEn: "Mixed grains rinsed and cooked with water in a rice cooker.",
    taste: "杂粮颗粒有嚼劲，比白米饭粗糙，带谷物香，没有咸味。",
    tasteEn: "Chewy mixed grains, coarser than white rice, with a grainy flavour and no salt.",
    c: "chinese",
    m: "grain",
    eq: ["rice_cooker"],
    t: [3, 50],
    i: [st("multigrain_rice_raw", 57)],
    routes: [
      route(["pressure_cooker"], [3, 45], "杂粮米淘洗后加水，压力锅高压 20 分钟，自然泄压 10 分钟", "Mixed grains rinsed, with water, 20 minutes at high pressure, then 10 minutes natural release."),
      route(["stove"], [5, 55], "杂粮米淘洗后加水煮开，盖盖小火煮 35 分钟，关火焖 10 分钟", "Mixed grains rinsed and brought to a boil, covered on low 35 minutes, then 10 minutes covered off the heat.")
    ]
  }),
  batchStaple({
    id: MILLET,
    zh: "小米饭",
    en: "Millet rice",
    sum: "小米淘洗后加水，用电饭锅煮熟",
    sumEn: "Millet rinsed and cooked with water in a rice cooker.",
    taste: "小米颗粒细，软糯，带淡淡的谷物甜香，没有咸味。",
    tasteEn: "Fine, soft grains with a faint sweet, grainy aroma and no salt.",
    c: "chinese",
    m: "grain",
    eq: ["rice_cooker"],
    t: [3, 35],
    i: [st("millet_raw", 55)],
    routes: [
      route(["pressure_cooker"], [3, 30], "小米淘洗后加水，压力锅高压 10 分钟，自然泄压 10 分钟", "Millet rinsed, with water, 10 minutes at high pressure, then 10 minutes natural release."),
      route(["stove"], [5, 30], "小米淘洗后加水煮开，盖盖小火煮 20 分钟，关火焖 5 分钟", "Millet rinsed and brought to a boil, covered on low 20 minutes, then 5 minutes covered off the heat.")
    ]
  }),
  batchStaple({ id: QUINOA, zh: "藜麦饭", en: "Cooked quinoa", sum: "藜麦冲洗后加水煮 15 分钟，吸干水分", sumEn: "Quinoa rinsed and simmered in water for 15 minutes until the water is absorbed.", taste: "颗粒小，有嚼劲，带一点坚果香和泥土味，没有咸味。", tasteEn: "Small, chewy grains with a slight nutty, earthy flavour and no salt.", c: "mediterranean", m: "grain", t: [5, 20], i: [st("quinoa_cooked", 167)] }),
  batchStaple({ id: PASTA, zh: "水煮意面", en: "Boiled pasta", sum: "意面下入沸盐水煮 10 分钟，捞出沥干", sumEn: "Pasta boiled in salted water for 10 minutes and drained.", taste: "味道清淡，煮到有嚼劲，盐水煮过略带咸味。", tasteEn: "Plain, cooked to a chewy bite and lightly salted from the cooking water.", c: "italian", m: "grain", t: [5, 15], i: [st("pasta_dry", 54)] }),
  batchStaple({ id: WW_PASTA, zh: "水煮全麦意面", en: "Boiled whole-wheat pasta", sum: "全麦意面下入沸盐水煮 10 分钟，捞出沥干", sumEn: "Whole-wheat pasta boiled in salted water for 10 minutes and drained.", taste: "麦香比白意面重，更粗糙更有嚼劲，盐水煮过略带咸味。", tasteEn: "A stronger wheat flavour than white pasta, coarser and chewier, lightly salted from the cooking water.", c: "italian", m: "grain", t: [5, 15], i: [st("whole_wheat_pasta_dry", 57)] }),
  batchStaple({ id: SOBA, zh: "水煮荞麦面", en: "Boiled soba noodles", sum: "荞麦面下入沸水煮熟，过凉水沥干", sumEn: "Soba boiled until tender, rinsed cold and drained.", taste: "有荞麦的谷物香，口感软而易断，过凉水后清爽。", tasteEn: "Nutty buckwheat flavour with a soft, easily broken bite, cool and fresh after the cold rinse.", c: "japanese", m: "grain", t: [5, 10], i: [st("soba_fresh", 135)] }),
  batchStaple({
    id: VERMICELLI,
    zh: "泡发米粉",
    en: "Rice vermicelli",
    sum: "干米粉用开水泡软，沥干",
    sumEn: "Dried rice vermicelli soaked in boiling water until soft, then drained.",
    taste: "味道清淡，细而软滑，没有咸味。",
    tasteEn: "Plain, thin and soft-smooth, with no salt.",
    c: "southeast_asian",
    m: "grain",
    eq: ["kettle"],
    t: [5, 12],
    i: [st("rice_noodles_dry", 57)],
    routes: [route(["stove"], [5, 15], "锅里烧开水后关火，放干米粉泡软，沥干", "Water boiled in a pot and taken off the heat, the dried vermicelli soaked in it until soft, then drained.")]
  }),
  batchStaple({
    id: SWEET_POTATO,
    zh: "蒸红薯",
    en: "Steamed sweet potato",
    sum: "红薯洗净连皮上锅蒸 25 分钟",
    sumEn: "Sweet potato washed and steamed with the skin on for 25 minutes.",
    taste: "自带甜味，软糯，皮薄，没有调味。",
    tasteEn: "Naturally sweet and soft with a thin skin, unseasoned.",
    c: "chinese",
    m: "steam",
    eq: ["steamer"],
    t: [3, 30],
    i: [st("sweet_potato", 174)],
    routes: [route(["microwave"], [3, 12], "红薯洗净扎几个孔，微波 8 分钟至软", "Sweet potato washed and pricked, microwaved about 8 minutes until soft.")]
  }),
  batchStaple({ id: MICROWAVE_POTATO, zh: "微波土豆", en: "Microwaved potato", sum: "土豆洗净扎孔，微波 8 分钟至软", sumEn: "Potato washed and pricked, microwaved about 8 minutes until soft.", taste: "淡淡的土豆香，粉糯，没有调味。", tasteEn: "A mild potato flavour, floury and soft, unseasoned.", c: "american", m: "steam", eq: ["microwave"], t: [3, 12], i: [st("potato", 270)] }),
  batchStaple({
    id: BABY_POTATOES,
    zh: "蒸小土豆",
    en: "Steamed baby potatoes",
    sum: "小土豆上锅蒸 20 分钟，拌橄榄油、烟熏红椒粉和盐",
    sumEn: "Baby potatoes steamed 20 minutes, tossed with olive oil, smoked paprika and salt.",
    taste: "带皮软糯，橄榄油和烟熏红椒粉带淡淡烟熏味，微咸。",
    tasteEn: "Soft, with the skin on, coated in olive oil, lightly salted, with a faint smoky paprika note.",
    c: "american",
    m: "steam",
    eq: ["steamer"],
    t: [5, 25],
    i: [st("baby_potato", 340), oi("olive_oil", 3), se("smoked_paprika", 1), se("salt", 0.3)],
    routes: [route(["stove"], [5, 25], "小土豆冷水下锅煮开再煮 15 分钟，沥干，拌橄榄油、红椒粉和盐", "Baby potatoes brought to a boil from cold and simmered 15 minutes, drained, tossed with olive oil, smoked paprika and salt.")]
  }),
  batchStaple({
    id: CORN,
    zh: "蒸糯玉米",
    en: "Steamed waxy corn",
    sum: "糯玉米带叶上锅蒸 20 分钟",
    sumEn: "Waxy corn cobs steamed for 20 minutes.",
    taste: "软糯微甜，有嚼劲，没有调味。",
    tasteEn: "Soft, chewy and slightly sweet, unseasoned.",
    c: "chinese",
    m: "steam",
    eq: ["steamer"],
    t: [3, 25],
    i: [st("waxy_corn_cob", 121)],
    routes: [route(["stove"], [3, 20], "糯玉米放进开水锅里煮 15 分钟", "Waxy corn cobs boiled in a pot of water for 15 minutes.")]
  })
];
var SIDES = [
  dish({ id: "steamed_broccoli_lemon", zh: "柠檬清蒸西兰花", en: "Steamed broccoli with lemon", sum: "冷冻西兰花上锅蒸 5 分钟，淋柠檬汁和橄榄油", sumEn: "Frozen broccoli steamed 5 minutes, dressed with lemon and olive oil.", taste: "清淡，柠檬的酸和橄榄油香，西兰花蒸软。", tasteEn: "Light, with lemon tang and olive oil; steamed soft broccoli.", role: "side", c: "mediterranean", m: "steam", eq: ["steamer"], t: [3, 8], i: [ve("frozen_broccoli", 150), se("lemon", 6), oi("olive_oil", 3), se("salt", 0.3)] }),
  dish({ id: "garlic_bok_choy", zh: "蒜蓉炒上海青", en: "Stir-fried bok choy with garlic paste", sum: "上海青大火快炒，加蒜蓉酱和盐调味", sumEn: "Bok choy stir-fried hot with garlic paste and salt.", taste: "蒜香，微咸，上海青大火炒得脆嫩多汁。", tasteEn: "Garlicky and lightly salted; bok choy stir-fried hot, crisp and juicy.", role: "side", c: "chinese", m: "stir_fry", t: [5, 7], i: [ve("bok_choy", 160), se("garlic_paste", 2), co("canola_oil", 3), se("salt", 0.3)] }),
  dish({ id: "oyster_broccoli", zh: "蚝油西兰花", en: "Blanched broccoli with oyster sauce", sum: "冷冻西兰花焯水沥干，淋蚝油和香油", sumEn: "Frozen broccoli blanched and drained, dressed with oyster sauce and sesame oil.", taste: "蚝油的咸鲜微甜，香油提香，西兰花焯过后软中带脆。", tasteEn: "Savoury, slightly sweet oyster sauce with sesame oil; blanched broccoli, tender with a little bite.", role: "side", c: "chinese", m: "greens", t: [5, 8], i: [ve("frozen_broccoli", 150), se("oyster_sauce", 2), oi("sesame_oil", 1.5)] }),
  dish({ id: "goma_ae_spinach", zh: "芝麻酱拌菠菜", en: "Spinach with sesame dressing", sum: "冷冻菠菜解冻挤干，拌芝麻酱和酱油", sumEn: "Frozen spinach thawed and squeezed dry, mixed with sesame paste and soy sauce.", taste: "芝麻酱浓香，酱油带淡淡咸味，菠菜软。", tasteEn: "Rich sesame paste with a light soy saltiness; soft spinach.", role: "side", c: "japanese", m: "greens", t: [5, 8], i: [ve("frozen_spinach", 150), oi("sesame_paste", 6), se("light_soy_sauce", 1.5)] }),
  dish({ id: "greek_cucumber_tomato_salad", zh: "希腊风黄瓜番茄沙拉", en: "Greek-style cucumber and tomato salad", sum: "黄瓜、番茄、红洋葱切块，撒牛至，淋橄榄油和柠檬汁", sumEn: "Cucumber, tomato and red onion cut up, sprinkled with oregano and dressed with oil and lemon.", taste: "酸爽，柠檬汁和橄榄油拌着，牛至带草香，黄瓜番茄脆而多汁，红洋葱微辛。", tasteEn: "Fresh and tart with lemon and olive oil, herby oregano, crisp juicy cucumber and tomato, and a little sharp red onion.", role: "side", c: "mediterranean", m: "salad", eq: [], t: [6, 6], i: [ve("cucumber", 75), ve("tomato", 65), ve("red_onion", 10), oi("olive_oil", 3), se("dried_oregano", 0.5), se("lemon", 5)] }),
  dish({ id: "steamed_pumpkin_soy", zh: "酱油蒸南瓜块", en: "Steamed pumpkin with soy sauce", sum: "南瓜切块上锅蒸 10 分钟，拌酱油和香油", sumEn: "Pumpkin cubes steamed 10 minutes, tossed with soy sauce and sesame oil.", taste: "南瓜蒸软后自带甜味，粉糯，酱油淡咸，香油带香。", tasteEn: "Steamed pumpkin is naturally sweet and soft; light soy saltiness and a little sesame oil.", role: "side", c: "chinese", m: "steam", eq: ["steamer"], t: [3, 13], i: [ve("pumpkin", 160), se("reduced_salt_soy_sauce", 2), oi("sesame_oil", 1.5)] }),
  dish({ id: "fresh_salsa_salad", zh: "青柠番茄碎（salsa）", en: "Fresh tomato salsa with lime", sum: "番茄、洋葱、黄瓜切小丁，拌青柠汁和盐", sumEn: "Tomato, onion and cucumber diced and mixed with lime juice and salt.", taste: "青柠的酸，番茄洋葱黄瓜切成小丁，生吃，清爽多汁，咸味淡。", tasteEn: "Lime tang with diced tomato, onion and cucumber, raw, fresh and juicy; lightly salted.", role: "side", c: "mexican", m: "salad", eq: [], t: [6, 6], i: [ve("tomato", 110), ve("red_onion", 20), ve("cucumber", 30), se("lime", 8), se("salt", 0.3)] }),
  dish({ id: "sauteed_zucchini_lemon", zh: "柠檬炒西葫芦", en: "Sauteed zucchini with lemon", sum: "西葫芦切片用油炒软，加柠檬汁和意式香草", sumEn: "Zucchini slices sauteed soft in a little oil, finished with lemon and Italian herbs.", taste: "西葫芦炒软后清甜，柠檬汁带酸，意式香草味。", tasteEn: "Sauteed zucchini is soft and mildly sweet, with lemon tang and Italian herbs.", role: "side", c: "italian", m: "stir_fry", t: [6, 8], i: [ve("zucchini", 150), co("olive_oil", 4), se("italian_seasoning", 1), se("lemon", 4), se("salt", 0.3)] }),
  dish({ id: "lemon_green_beans_almond", zh: "杏仁柠檬四季豆", en: "Microwaved green beans with almonds", sum: "冷冻四季豆微波加热 3 分钟，拌柠檬汁和盐，撒杏仁", sumEn: "Frozen green beans microwaved 3 minutes, tossed with lemon and salt, topped with almonds.", taste: "柠檬的酸，微咸，四季豆微波后偏软，杏仁脆。", tasteEn: "Lemon tang and a little salt; microwaved green beans are fairly soft, with crunchy almonds.", role: "side", c: "american", m: "microwave", eq: ["microwave"], t: [4, 7], i: [ve("frozen_green_beans", 150), tp("almonds", 6), se("lemon", 5), se("salt", 0.3)] }),
  dish({ id: "microwave_spinach_sesame", zh: "微波菠菜拌芝麻", en: "Microwaved spinach with sesame", sum: "冷冻菠菜微波加热 4 分钟，挤干水，拌酱油、香油和芝麻", sumEn: "Frozen spinach microwaved 4 minutes and squeezed dry, mixed with soy sauce, sesame oil and sesame seeds.", taste: "酱油、香油和芝麻的香，菠菜软，咸味淡。", tasteEn: "Soy sauce, sesame oil and sesame seeds; soft spinach, lightly salted.", role: "side", c: "japanese", m: "microwave", eq: ["microwave"], t: [4, 8], i: [ve("frozen_spinach", 150), oi("sesame_seeds", 4), oi("sesame_oil", 1), se("reduced_salt_soy_sauce", 2)] }),
  dish({ id: "quick_garlic_spinach", zh: "蒜蓉快炒菠菜", en: "Quick stir-fried spinach with garlic paste", sum: "菠菜大火快炒 2 分钟，加蒜蓉酱和盐调味", sumEn: "Spinach stir-fried hot for 2 minutes with garlic paste and salt.", taste: "蒜香，微咸，菠菜快炒后软嫩出水。", tasteEn: "Garlicky and lightly salted; quick-fried spinach is soft and a little watery.", role: "side", c: "chinese", m: "stir_fry", t: [4, 6], i: [ve("spinach", 160), se("garlic_paste", 2), co("canola_oil", 3), se("salt", 0.3)] }),
  dish({
    id: "steamed_carrot_coins",
    zh: "清蒸胡萝卜片",
    en: "Steamed carrot coins",
    sum: "胡萝卜切厚片上锅蒸 10 分钟，拌橄榄油、少许盐和黑胡椒",
    sumEn: "Carrot cut into thick coins and steamed 10 minutes, tossed with olive oil, a pinch of salt and black pepper.",
    taste: "胡萝卜自带的甜，橄榄油和黑胡椒提味，蒸软。",
    tasteEn: "The natural sweetness of carrot with olive oil and black pepper; steamed soft.",
    role: "side",
    c: "american",
    m: "steam",
    eq: ["steamer"],
    t: [3, 13],
    i: [ve("carrot", 150), oi("olive_oil", 3), se("salt", 0.1), se("ground_black_pepper", 0.3)],
    routes: [route(["microwave"], [3, 8], "胡萝卜切厚片加一勺水，盖上微波 5 分钟，拌橄榄油、盐和黑胡椒", "Carrot coins with a spoon of water, covered and microwaved 5 minutes, tossed with olive oil, salt and black pepper.")]
  }),
  dish({ id: "soy_green_beans_microwave", zh: "酱油四季豆", en: "Microwaved green beans with soy sauce", sum: "冷冻四季豆微波加热 4 分钟，拌酱油和香油", sumEn: "Frozen green beans microwaved 4 minutes, tossed with soy sauce and sesame oil.", taste: "酱油的咸香，香油提香，四季豆微波后偏软。", tasteEn: "Salty soy and sesame oil; microwaved green beans are fairly soft.", role: "side", c: "chinese", m: "microwave", eq: ["microwave"], t: [3, 7], i: [ve("frozen_green_beans", 150), se("reduced_salt_soy_sauce", 3), oi("sesame_oil", 1.5)] }),
  dish({ id: "tomato_cucumber_salad", zh: "番茄黄瓜沙拉", en: "Tomato and cucumber salad", sum: "番茄和黄瓜切块，拌橄榄油、米醋和盐，不用开火", sumEn: "Tomato and cucumber cut up and tossed with olive oil, rice vinegar and salt; no cooking.", taste: "微酸清爽，米醋和橄榄油拌着，番茄黄瓜多汁。", tasteEn: "Fresh and lightly sour with rice vinegar and olive oil; juicy tomato and cucumber.", role: "side", c: "mediterranean", m: "salad", eq: [], t: [4, 4], i: [ve("tomato", 100), ve("cucumber", 50), oi("olive_oil", 3), se("rice_vinegar", 6), se("salt", 0.3)] }),
  dish({ id: "purple_cabbage_vinegar", zh: "醋拌紫甘蓝丝", en: "Shredded purple cabbage with vinegar", sum: "紫甘蓝和胡萝卜切丝，拌米醋、橄榄油和盐，不用开火", sumEn: "Purple cabbage and carrot shredded and tossed with rice vinegar, olive oil and salt; no cooking.", taste: "偏酸，紫甘蓝脆，胡萝卜丝带点甜，米醋和橄榄油拌着。", tasteEn: "Fairly sour with crunchy red cabbage and a little sweet carrot, dressed in rice vinegar and olive oil.", role: "side", c: "american", m: "salad", eq: [], t: [5, 5], i: [ve("red_cabbage", 130), ve("carrot", 25), oi("olive_oil", 3), se("rice_vinegar", 8), se("salt", 0.3)] }),
  dish({ id: "romaine_cherry_tomato_salad", zh: "生菜小番茄沙拉", en: "Romaine and cherry tomato salad", sum: "罗马生菜撕块，加对半切的小番茄，拌橄榄油和柠檬汁，不用开火", sumEn: "Romaine torn up with halved cherry tomatoes, tossed with olive oil and lemon juice; no cooking.", taste: "柠檬汁带酸，罗马生菜脆，小番茄多汁，橄榄油拌着。", tasteEn: "Lemon tang, crisp romaine and juicy cherry tomatoes dressed with olive oil.", role: "side", c: "mediterranean", m: "salad", eq: [], t: [4, 4], i: [ve("romaine", 100), ve("cherry_tomato", 60), oi("olive_oil", 3), se("lemon", 6), se("salt", 0.3)] })
];
var BREAKFASTS = [
  dish({
    id: "milk_toast_boiled_egg",
    zh: "牛奶全麦吐司水煮蛋",
    en: "Milk, whole-wheat toast and a boiled egg",
    sum: "鸡蛋煮 8 分钟，两片吐司在平底锅煎热，牛奶倒杯即可",
    sumEn: "Boil the egg 8 minutes, pan-toast two slices of bread, pour the milk.",
    taste: "清淡，全麦吐司煎热后微脆，水煮蛋味淡，配一杯牛奶。",
    tasteEn: "Plain: whole-wheat toast pan-warmed and slightly crisp, a boiled egg and a glass of milk.",
    role: "breakfast",
    c: "american",
    m: "simmer",
    eq: ["stove"],
    t: [4, 12],
    i: [pr("low_fat_milk", 250), pr("egg", 100), st("whole_wheat_toast", 70)]
  }),
  dish({
    id: "soy_milk_bun_tea_egg",
    zh: "豆浆馒头茶叶蛋",
    en: "Soy milk, steamed bun and tea egg",
    sum: "馒头上锅蒸热，配现成的茶叶蛋、豆浆和橘子",
    sumEn: "Steam the bun until hot; serve with a ready tea egg, soy milk and a mandarin.",
    taste: "馒头松软微甜，茶叶蛋咸香带茶味，豆浆有豆香，橘子酸甜。",
    tasteEn: "Soft, faintly sweet bun, a salty tea egg with a tea aroma, soy milk with a beany taste and a sweet-tart mandarin.",
    role: "breakfast",
    c: "chinese",
    m: "steam",
    eq: ["steamer"],
    t: [3, 8],
    i: [pr("soy_milk_unsweetened", 250), pr("tea_egg", 50), st("steamed_bun", 50), fr("mandarin", 100)]
  }),
  dish({
    id: "yogurt_blueberry_toast_egg",
    zh: "酸奶蓝莓吐司水煮蛋",
    en: "Yogurt with blueberries, toast and a boiled egg",
    sum: "鸡蛋煮 8 分钟，吐司在平底锅煎热，酸奶拌蓝莓",
    sumEn: "Boil the egg 8 minutes, pan-toast the bread, stir blueberries into the yogurt.",
    taste: "酸奶微酸，蓝莓酸甜，吐司煎热，水煮蛋味淡。",
    tasteEn: "Mildly sour yogurt with sweet-tart blueberries, warm toast and a plain boiled egg.",
    role: "breakfast",
    c: "american",
    m: "simmer",
    eq: ["stove"],
    t: [4, 12],
    i: [pr("plain_yogurt", 150), pr("egg", 50), st("wholegrain_toast", 35), fr("frozen_blueberries", 60)]
  }),
  dish({
    id: "milk_oats_banana",
    zh: "牛奶燕麦片香蕉水煮蛋",
    en: "Milk, oat cereal, banana and a boiled egg",
    sum: "鸡蛋煮 8 分钟，燕麦片倒进牛奶泡软，切香蕉片放上面",
    sumEn: "Boil the egg 8 minutes, soak the oats in milk and top with sliced banana.",
    taste: "燕麦泡软后软糯，香蕉带甜，水煮蛋味淡，整体清淡。",
    tasteEn: "Oats softened in milk, sweet banana and a plain boiled egg; a light breakfast.",
    role: "breakfast",
    c: "american",
    m: "assemble",
    eq: [],
    t: [3, 3],
    i: [pr("low_fat_milk", 250), pr("egg", 50), st("oats", 30), fr("banana", 80)]
  }),
  dish({
    id: "microwave_egg_cheese_tortilla",
    zh: "鸡蛋奶酪玉米饼卷",
    en: "Scrambled egg and cheese tortilla",
    sum: "鸡蛋打散微波 1 分半炒熟，和奶酪片、番茄一起卷进玉米饼",
    sumEn: "Microwave the beaten egg 90 seconds, then roll it with cheese and tomato in corn tortillas.",
    taste: "鸡蛋软嫩咸香，奶酪片带奶香，番茄微酸，玉米饼包着吃。",
    tasteEn: "Soft salty scrambled egg, creamy cheese and slightly tart tomato in a corn tortilla.",
    role: "breakfast",
    c: "mexican",
    m: "microwave",
    eq: ["microwave"],
    t: [4, 5],
    i: [pr("egg", 100), pr("cheese_slice", 10), st("corn_tortilla", 60), ve("tomato", 50)]
  }),
  dish({
    id: "yogurt_oats_blueberry_walnut",
    zh: "希腊酸奶燕麦蓝莓核桃",
    en: "Greek yogurt, oats, blueberries and walnuts",
    sum: "燕麦片拌进希腊酸奶，放上蓝莓和核桃碎，不用开火",
    sumEn: "Stir oats into Greek yogurt and top with blueberries and chopped walnuts; no cooking.",
    taste: "希腊酸奶浓稠微酸，燕麦软，蓝莓酸甜，核桃脆，没有加糖。",
    tasteEn: "Thick, mildly sour Greek yogurt with soft oats, sweet-tart blueberries and crunchy walnuts; no added sugar.",
    role: "breakfast",
    c: "american",
    m: "assemble",
    eq: [],
    t: [3, 3],
    i: [pr("greek_yogurt", 200), st("oats", 30), fr("frozen_blueberries", 60), tp("walnuts", 8)]
  }),
  dish({
    id: "pita_egg_yogurt_tomato",
    zh: "口袋饼水煮蛋酸奶小番茄",
    en: "Pita with a boiled egg, Greek yogurt and cherry tomatoes",
    sum: "鸡蛋煮 8 分钟，口袋饼切开，配希腊酸奶和小番茄",
    sumEn: "Boil the egg 8 minutes; serve with sliced pita, Greek yogurt and cherry tomatoes.",
    taste: "希腊酸奶微酸，口袋饼软，水煮蛋味淡，小番茄多汁，橄榄油提香。",
    tasteEn: "Mildly sour Greek yogurt, soft pita, a plain boiled egg, juicy cherry tomatoes and a little olive oil.",
    role: "breakfast",
    c: "mediterranean",
    m: "simmer",
    t: [4, 12],
    i: [pr("egg", 50), pr("greek_yogurt", 100), st("whole_wheat_pita", 40), ve("cherry_tomato", 60), oi("olive_oil", 3)]
  }),
  dish({
    id: "miso_egg_soup_rice_ball_egg",
    zh: "味噌蛋花汤饭团水煮蛋",
    en: "Miso egg-drop soup, rice ball and a boiled egg",
    sum: "热水化开味噌煮开，淋入蛋液成蛋花，米饭捏成饭团裹海苔，再配水煮蛋",
    sumEn: "Dissolve miso in hot water, drop in beaten egg for egg-drop soup; shape rice into a ball wrapped in nori; serve with a boiled egg.",
    taste: "味噌汤咸鲜，蛋花软，饭团裹海苔咸香，水煮蛋味淡。",
    tasteEn: "Salty-savoury miso soup with soft egg ribbons, a nori-wrapped rice ball and a plain boiled egg.",
    role: "breakfast",
    c: "japanese",
    m: "simmer",
    t: [5, 12],
    i: [pr("egg", 50), pr("egg", 50), se("miso", 6), st("rice_cooked", 100), ve("nori", 1)]
  }),
  dish({
    id: "chicken_wrap_milk",
    zh: "鸡胸肉口袋饼配牛奶",
    en: "Chicken pita with milk",
    sum: "即食鸡胸肉撕丝，和黄瓜一起塞进口袋饼，配一杯牛奶",
    sumEn: "Shred ready-cooked chicken, stuff it into a pita with cucumber, serve with a glass of milk.",
    taste: "鸡肉丝偏咸鲜，黄瓜脆，口袋饼软，配一杯牛奶。",
    tasteEn: "Savoury shredded chicken with crisp cucumber in soft pita, with a glass of milk.",
    role: "breakfast",
    c: "american",
    m: "assemble",
    eq: [],
    t: [4, 4],
    i: [pr("ready_chicken_breast", 60), pr("low_fat_milk", 250), st("whole_wheat_pita", 40), ve("cucumber", 40)]
  }),
  dish({
    id: "sweet_potato_egg_soy_milk",
    zh: "蒸红薯水煮蛋豆浆",
    en: "Steamed sweet potato, boiled egg and soy milk",
    sum: "红薯和鸡蛋放进同一个蒸锅蒸 15 分钟，配一杯豆浆",
    sumEn: "Steam the sweet potato and egg together for 15 minutes; serve with soy milk.",
    taste: "红薯蒸软自带甜，鸡蛋味淡，豆浆有豆香，整体清淡。",
    tasteEn: "Naturally sweet steamed sweet potato, a plain egg and soy milk with a beany taste; a light breakfast.",
    role: "breakfast",
    c: "chinese",
    m: "steam",
    eq: ["steamer"],
    t: [3, 18],
    i: [pr("soy_milk_unsweetened", 250), pr("egg", 50), st("sweet_potato", 150)]
  }),
  dish({
    id: "soy_milk_maker_plain",
    zh: "自磨黄豆浆茶叶蛋馒头",
    en: "Home-made soy milk, tea egg and steamed bun",
    sum: "前一晚黄豆加水入豆浆机，设好定时；早上馒头微波热 1 分钟，配茶叶蛋",
    sumEn: "Load the soybeans and water into the soy milk maker the night before and set the timer; in the morning microwave the bun 1 minute and serve with a tea egg.",
    taste: "自磨黄豆浆豆香浓，偏稠，茶叶蛋咸香，馒头松软，橘子酸甜。",
    tasteEn: "Home-made soy milk with a strong bean flavour and a thick body, a salty tea egg, a soft bun and a sweet-tart mandarin.",
    role: "breakfast",
    c: "chinese",
    m: "assemble",
    eq: ["soy_milk_maker", "microwave"],
    t: [4, 35],
    i: [pr("soybean_dry", 25), pr("tea_egg", 50), st("steamed_bun", 100), fr("mandarin", 100)]
  }),
  dish({
    id: "soy_milk_maker_five_grain",
    zh: "五谷豆浆水煮蛋半个馒头",
    en: "Five-grain soy milk, two boiled eggs and half a steamed bun",
    sum: "前一晚黄豆燕麦小米红豆加水入豆浆机定时；早上煮 2 个蛋，配半个馒头",
    sumEn: "Load the soybeans, oats, millet and adzuki beans with water into the soy milk maker the night before and set the timer; in the morning boil two eggs 8 minutes and serve with half a bun.",
    taste: "五谷豆浆带谷物和豆香，偏稠，水煮蛋味淡，馒头松软，苹果酸甜。",
    tasteEn: "Grain-and-bean soy milk, rather thick, with plain boiled eggs, a soft half bun and a sweet-tart apple.",
    role: "breakfast",
    c: "chinese",
    m: "simmer",
    eq: ["soy_milk_maker", "stove"],
    t: [5, 40],
    i: [pr("soybean_dry", 20), st("adzuki_beans_dry", 8), st("oats", 15), st("millet_raw", 10), pr("egg", 100), st("steamed_bun", 50), fr("apple", 100)]
  }),
  dish({
    id: "soy_milk_maker_black_bean_walnut",
    zh: "黑豆核桃豆浆水煮蛋吐司",
    en: "Black bean walnut soy milk, boiled egg and toast",
    sum: "前一晚黄豆、黑豆、核桃加水入豆浆机，设好定时；早上煮蛋，配吐司",
    sumEn: "Load the soybeans, black soybeans and walnuts with water into the soy milk maker the night before and set the timer; in the morning boil the egg 8 minutes and serve with toast.",
    taste: "黑豆核桃豆浆有豆香和核桃的油香，偏稠，水煮蛋味淡，配吐司。",
    tasteEn: "Soy milk with a beany taste and walnut richness, rather thick, with a plain boiled egg and toast.",
    role: "breakfast",
    c: "chinese",
    m: "simmer",
    eq: ["soy_milk_maker", "stove"],
    t: [5, 40],
    i: [pr("soybean_dry", 20), pr("black_soybean_dry", 10), tp("walnuts", 8), pr("egg", 50), st("whole_wheat_toast", 70)]
  }),
  dish({
    id: "soy_milk_maker_red_date",
    zh: "红枣豆浆茶叶蛋全麦吐司",
    en: "Red date soy milk, tea egg and whole-wheat toast",
    sum: "前一晚黄豆、红枣加水入豆浆机，设好定时；早上倒出，配茶叶蛋和全麦吐司",
    sumEn: "Load the soybeans, dried red dates and water into the soy milk maker the night before and set the timer; in the morning pour it out and serve with a tea egg and whole-wheat toast.",
    taste: "红枣豆浆带红枣的甜香，茶叶蛋咸香，配全麦吐司。",
    tasteEn: "Soy milk with the sweet aroma of red dates, a salty tea egg and whole-wheat toast.",
    role: "breakfast",
    c: "chinese",
    m: "assemble",
    eq: ["soy_milk_maker"],
    t: [3, 35],
    i: [pr("soybean_dry", 25), fr("red_dates_dried", 10), pr("tea_egg", 50), st("whole_wheat_toast", 70)]
  })
];
var AMERICAN = [
  dish({
    id: "chicken_bean_chili",
    zh: "鸡腿丁红芸豆炖菜（chili）",
    en: "Chicken and kidney bean chili",
    sum: "鸡腿肉丁、红芸豆、番茄、彩椒加辣椒粉和孜然炖 40 分钟",
    sumEn: "Diced chicken thigh, kidney beans, tomato and pepper simmered 40 minutes with chili powder and cumin.",
    taste: "咸香微辣，辣椒粉和孜然味明显，番茄带一点酸，红芸豆软糯，汤汁偏稠。",
    tasteEn: "Savoury and mildly spicy, with clear chili powder and cumin, a little tomato tang, soft kidney beans and a thick sauce.",
    c: "american",
    m: "stew",
    t: [15, 60],
    i: [pr("chicken_thigh", 125), st("canned_kidney_beans", 80), ve("crushed_tomatoes", 130), ve("onion", 40), ve("red_bell_pepper", 30), se("chili_powder_blend", 3), se("ground_cumin", 1)],
    ways: [
      way("鸡丁豆子炖菜盖糙米饭配菠菜", "Chicken chili over brown rice with spinach", BROWN, [ve("frozen_spinach", 140)]),
      way("鸡丁豆子炖菜卷玉米饼配生菜", "Chicken chili in corn tortillas with lettuce", "corn_tortilla", [ve("romaine", 90), ve("cherry_tomato", 80), tp("lime", 8)]),
      way("鸡丁豆子炖菜配土豆和西兰花", "Chicken chili on a microwaved potato with broccoli", MICROWAVE_POTATO, [ve("frozen_broccoli", 140)])
    ]
  }),
  dish({
    id: "beef_black_bean_chili",
    zh: "牛肉黑豆炖菜（chili）",
    en: "Beef chunk and black bean chili",
    sum: "牛腱块加黑豆、番茄、彩椒和烟熏红椒粉，小火炖 90 分钟",
    sumEn: "Beef shank chunks simmered 90 minutes with black beans, tomato, pepper and smoked paprika.",
    taste: "咸香带烟熏味，辣椒粉和孜然让它微辣，牛腱炖到软烂，黑豆绵软，汤汁偏稠。",
    tasteEn: "Savoury and smoky, mildly spicy from chili powder and cumin; the shank is braised tender, the black beans are soft and the sauce is thick.",
    c: "american",
    m: "stew",
    t: [15, 120],
    i: [pr("beef_shank_raw", 135), st("canned_black_beans", 80), ve("crushed_tomatoes", 130), ve("onion", 40), ve("red_bell_pepper", 40), se("smoked_paprika", 2), se("ground_cumin", 1), se("chili_powder_blend", 2)],
    ways: [
      way("牛肉黑豆炖菜配蒸红薯和四季豆", "Beef chili on sweet potato with green beans", SWEET_POTATO, [ve("frozen_green_beans", 130), tp("lime", 8)]),
      way("牛肉黑豆炖菜盖糙米饭配生菜", "Beef chili over brown rice with lettuce", BROWN, [ve("romaine", 110), ve("red_bell_pepper", 50)]),
      way("牛肉黑豆炖菜卷全麦饼配紫甘蓝", "Beef chili in a whole-wheat wrap with red cabbage", "whole_wheat_tortilla", [ve("red_cabbage", 110), ve("tomato", 50)])
    ]
  }),
  dish({
    id: "pressure_cooker_pulled_pork",
    zh: "压力锅手撕猪肉",
    en: "Pressure-cooker pulled pork",
    sum: "猪腿肉加洋葱和烧烤酱，压力锅压 45 分钟后撕散",
    sumEn: "Pork leg with onion and barbecue sauce, pressure-cooked 45 minutes, then shredded.",
    taste: "烧烤酱的甜咸带烟熏味，米醋压住一点腻，猪肉撕成丝，软嫩多汁。",
    tasteEn: "Sweet-salty barbecue with a smoky edge and a little vinegar tang; the pork is shredded, soft and moist.",
    c: "american",
    m: "pressure_cook",
    eq: ["pressure_cooker"],
    t: [10, 70],
    i: [pr("lean_pork_leg", 120), ve("onion", 50), se("bbq_sauce", 12), se("smoked_paprika", 1.5), se("rice_vinegar", 6), se("stock_paste", 1.25)],
    ways: [
      way("手撕猪肉夹口袋饼配胡萝卜生菜", "Pulled pork in pita with carrot and lettuce", "whole_wheat_pita", [ve("carrot", 70), ve("romaine", 100)]),
      way("手撕猪肉配土豆和西兰花", "Pulled pork on a microwaved potato with broccoli", MICROWAVE_POTATO, [ve("frozen_broccoli", 160)]),
      way("手撕猪肉盖糙米饭配四季豆", "Pulled pork over brown rice with green beans", BROWN, [ve("frozen_green_beans", 160)])
    ]
  }),
  dish({
    id: "bbq_pulled_chicken",
    zh: "烧烤味手撕鸡",
    en: "BBQ pulled chicken",
    sum: "鸡胸肉加洋葱、烧烤酱和高汤，压力锅压 15 分钟后撕成丝",
    sumEn: "Chicken breast with onion, barbecue sauce and stock, pressure-cooked 15 minutes, then shredded.",
    taste: "烧烤酱的甜咸带烟熏味，蒜粉提香，鸡胸撕成丝，比猪肉清淡，汤汁不多。",
    tasteEn: "Sweet-salty barbecue with a smoky edge and a hint of garlic; the breast is shredded, leaner than pork, with little sauce.",
    c: "american",
    m: "pressure_cook",
    eq: ["pressure_cooker"],
    t: [10, 35],
    i: [pr("chicken_breast", 108), ve("onion", 50), se("bbq_sauce", 12), se("garlic_powder", 1), se("smoked_paprika", 1.5), se("stock_paste", 1.5)],
    ways: [
      way("烧烤手撕鸡夹口袋饼配生菜番茄", "BBQ chicken in pita with lettuce and tomato", "whole_wheat_pita", [ve("romaine", 90), ve("tomato", 80)]),
      way("烧烤手撕鸡配蒸红薯和四季豆", "BBQ chicken on sweet potato with green beans", SWEET_POTATO, [ve("frozen_green_beans", 160)]),
      way("烧烤手撕鸡盖杂粮饭配玉米", "BBQ chicken over multigrain rice with corn", GRAINS, [ve("frozen_corn", 60), ve("red_cabbage", 100)])
    ]
  }),
  dish({
    id: "paprika_braised_chicken_thighs",
    zh: "红椒粉焖鸡腿肉",
    en: "Paprika braised chicken thighs",
    sum: "鸡腿肉、胡萝卜、洋葱抹红椒粉，平底锅加盖焖 30 分钟",
    sumEn: "Chicken thighs, carrot and onion rubbed with paprika and braised under a lid in one pan for 30 minutes.",
    taste: "红椒粉的烟熏微甜，洋葱和胡萝卜的甜味融进汤汁，鸡腿肉软嫩，调味温和不辣。",
    tasteEn: "Smoky-sweet paprika with the sweetness of onion and carrot in the juices; soft thigh meat, gently seasoned and not spicy.",
    c: "american",
    m: "braise",
    eq: ["stove"],
    t: [10, 40],
    i: [pr("chicken_thigh", 125), ve("carrot", 70), ve("onion", 50), se("smoked_paprika", 2), se("poultry_seasoning", 1.5), se("garlic_powder", 1), se("salt", 0.4), co("olive_oil", 3), se("stock_paste", 1.25)],
    ways: [
      way("红椒焖鸡腿配小土豆和生菜", "Paprika chicken with baby potatoes and lettuce", BABY_POTATOES, [ve("romaine", 80), ve("cucumber", 50)]),
      way("红椒焖鸡腿夹口袋饼配番茄黄瓜", "Paprika chicken in pita with tomato and cucumber", "whole_wheat_pita", [ve("tomato", 80), ve("cucumber", 50)]),
      way("红椒焖鸡腿配藜麦和菠菜", "Paprika chicken over quinoa with spinach", QUINOA, [ve("frozen_spinach", 110)])
    ]
  }),
  dish({
    id: "chicken_vegetable_soup",
    zh: "鸡肉蔬菜汤",
    en: "Chicken and vegetable soup",
    sum: "鸡胸肉、胡萝卜、芹菜、洋葱加高汤小火煮 30 分钟",
    sumEn: "Chicken breast, carrot, celery and onion simmered in stock for 30 minutes.",
    taste: "清淡的鸡汤味，胡萝卜和芹菜带一点甜和清香，鸡胸肉软，汤清不油。",
    tasteEn: "A light chicken broth with the mild sweetness of carrot and the fresh note of celery; tender breast and a clear, not oily soup.",
    c: "american",
    m: "simmer",
    t: [12, 40],
    i: [pr("chicken_breast", 108), ve("carrot", 60), ve("celery", 50), ve("onion", 40), se("stock_paste", 5), se("poultry_seasoning", 1)],
    ways: [
      way("鸡肉蔬菜汤配全麦吐司和生菜", "Chicken soup with whole-wheat toast and lettuce", "whole_wheat_toast", [ve("romaine", 110)]),
      way("鸡肉蔬菜汤加全麦意面配菠菜", "Chicken soup with whole-wheat pasta and spinach", WW_PASTA, [ve("frozen_spinach", 110)]),
      way("鸡肉蔬菜汤泡饭配四季豆", "Chicken soup over rice with green beans", RICE, [ve("frozen_green_beans", 100)])
    ]
  }),
  dish({
    id: "beef_pot_roast",
    zh: "蔬菜炖牛腱",
    en: "Pot roast beef with vegetables",
    sum: "牛腱切块和胡萝卜、洋葱、番茄一起压力锅炖 45 分钟",
    sumEn: "Beef shank cubes with carrot, onion and tomato, pressure-cooked 45 minutes.",
    taste: "咸鲜带番茄的微酸，黑胡椒味轻，牛腱炖软，胡萝卜和洋葱出甜，汤汁多。",
    tasteEn: "Savoury with a mild tomato tang and light black pepper; soft shank, sweet carrot and onion, and plenty of juices.",
    c: "american",
    m: "pressure_cook",
    eq: ["pressure_cooker"],
    t: [15, 75],
    i: [pr("beef_shank_raw", 105), ve("carrot", 70), ve("onion", 50), ve("crushed_tomatoes", 130), se("stock_paste", 1.5), se("garlic_powder", 1), se("ground_black_pepper", 0.5), se("salt", 0.4)],
    ways: [
      way("蔬菜炖牛腱配小土豆和四季豆", "Pot roast with baby potatoes and green beans", BABY_POTATOES, [ve("frozen_green_beans", 130)]),
      way("蔬菜炖牛腱拌全麦意面配生菜", "Pot roast with whole-wheat pasta and lettuce", WW_PASTA, [ve("romaine", 80), ve("cherry_tomato", 70)]),
      way("蔬菜炖牛腱配蒸红薯和西兰花", "Pot roast on sweet potato with broccoli", SWEET_POTATO, [ve("frozen_broccoli", 140)])
    ]
  }),
  dish({
    id: "beef_mushroom_paprika_stew",
    zh: "红椒粉蘑菇炖牛肉",
    en: "Beef and mushroom paprika stew",
    sum: "牛腱块、蘑菇、洋葱加高汤和红椒粉，压力锅压 40 分钟",
    sumEn: "Beef shank cubes, mushroom and onion with stock and paprika, pressure-cooked 40 minutes.",
    taste: "红椒粉的烟熏微甜，蘑菇出鲜，牛腱软烂，汤汁咸鲜不辣。",
    tasteEn: "Smoky-sweet paprika with the savoury depth of mushroom; falling-apart shank in a salty, savoury, not spicy sauce.",
    c: "american",
    m: "pressure_cook",
    eq: ["pressure_cooker"],
    t: [12, 65],
    i: [pr("beef_shank_raw", 120), ve("button_mushroom", 100), ve("onion", 40), se("stock_paste", 2.5), se("smoked_paprika", 1.5), se("garlic_powder", 1), se("salt", 0.3)],
    ways: [
      way("蘑菇炖牛肉拌全麦意面配彩椒", "Paprika beef with whole-wheat pasta and red pepper", WW_PASTA, [ve("red_bell_pepper", 100)]),
      way("蘑菇炖牛肉盖糙米饭配四季豆", "Paprika beef over brown rice with green beans", BROWN, [ve("frozen_green_beans", 130)]),
      way("蘑菇炖牛肉配土豆和西兰花", "Paprika beef on a microwaved potato with broccoli", MICROWAVE_POTATO, [ve("frozen_broccoli", 140)])
    ]
  }),
  dish({
    id: "pressure_cooker_pepper_steak",
    zh: "彩椒炖牛肉（pepper steak）",
    en: "Pressure-cooker pepper steak",
    sum: "牛腱块、彩椒、洋葱、番茄碎加酱油，压力锅压 40 分钟",
    sumEn: "Beef shank cubes with peppers, onion, crushed tomato and soy sauce, pressure-cooked 40 minutes.",
    taste: "酱油的咸鲜加番茄的微酸，彩椒带甜和一点青味，牛腱软烂，黑胡椒味轻。",
    tasteEn: "Soy-sauce saltiness with a mild tomato tang, sweet bell pepper with a slightly green edge, soft shank and light black pepper.",
    c: "american",
    m: "pressure_cook",
    eq: ["pressure_cooker"],
    t: [12, 65],
    i: [pr("beef_shank_raw", 105), ve("green_pepper", 60), ve("red_bell_pepper", 50), ve("onion", 50), ve("crushed_tomatoes", 130), se("reduced_salt_soy_sauce", 4), se("garlic_powder", 1), se("ground_black_pepper", 0.5)],
    ways: [
      way("彩椒炖牛肉盖糙米饭配西兰花", "Pepper steak over brown rice with broccoli", BROWN, [ve("frozen_broccoli", 140)]),
      way("彩椒炖牛肉配土豆和四季豆", "Pepper steak on a microwaved potato with green beans", MICROWAVE_POTATO, [ve("frozen_green_beans", 130)]),
      way("彩椒炖牛肉卷全麦饼配生菜", "Pepper steak in a whole-wheat wrap with lettuce", "whole_wheat_tortilla", [ve("romaine", 90), ve("carrot", 60)])
    ]
  }),
  dish({
    id: "steak_spinach_salad",
    zh: "牛排菠菜沙拉",
    en: "Seared steak and spinach salad",
    sum: "西冷牛排煎到喜欢的熟度，切片放在菠菜和小番茄上",
    sumEn: "Sirloin steak pan-seared to taste, sliced over spinach and cherry tomatoes.",
    taste: "牛排外面煎出焦香、里面偏嫩，黑胡椒咸香，菠菜和小番茄清爽，米醋带一点酸。",
    tasteEn: "Seared steak with a browned crust and tender middle, peppery and salty, on fresh spinach and cherry tomatoes with a light vinegar tang.",
    c: "american",
    m: "pan_fry",
    t: [12, 15],
    staples: [BABY_POTATOES, MICROWAVE_POTATO, "whole_wheat_toast"],
    i: [pr("sirloin_steak", 120), ve("spinach", 105), ve("cherry_tomato", 75), ve("red_onion", 20), oi("olive_oil", 4), se("rice_vinegar", 6), se("ground_black_pepper", 0.5), se("salt", 0.4)]
  }),
  dish({
    id: "tuna_cucumber_bowl",
    zh: "金枪鱼黄瓜沙拉碗",
    en: "Tuna and cucumber salad bowl",
    sum: "水浸金枪鱼拌橄榄油和柠檬汁，配黄瓜、生菜和小番茄，不用开火",
    sumEn: "Canned tuna mixed with olive oil and lemon juice, served on cucumber, lettuce and cherry tomato; no cooking.",
    taste: "清爽微酸，柠檬汁和橄榄油拌的金枪鱼味道偏淡，黄瓜和生菜脆。",
    tasteEn: "Fresh and lightly tart; tuna dressed with lemon and olive oil tastes mild, with crisp cucumber and romaine.",
    c: "american",
    m: "assemble",
    eq: [],
    t: [8, 8],
    staples: ["whole_wheat_pita", "whole_wheat_toast", MICROWAVE_POTATO],
    i: [pr("canned_tuna_water", 125), oi("olive_oil", 4), ve("cucumber", 50), ve("cherry_tomato", 70), ve("romaine", 90), se("lemon", 8), se("salt", 0.2)]
  }),
  dish({
    id: "chicken_cobb_salad",
    zh: "鸡肉鸡蛋沙拉（Cobb）",
    en: "Chicken Cobb-style salad",
    sum: "即食鸡胸肉和水煮蛋切块，铺在生菜和番茄上，淋油醋汁",
    sumEn: "Ready-cooked chicken and boiled egg over lettuce and tomato with a vinaigrette.",
    taste: "味道清淡，油醋汁微酸，即食鸡胸肉紧实，鸡蛋软，生菜和番茄脆爽。",
    tasteEn: "Light, with a slightly tart vinaigrette; firm ready-cooked chicken, soft egg, crisp romaine and tomato.",
    c: "american",
    m: "assemble",
    eq: [],
    t: [10, 10],
    staples: ["whole_wheat_pita", QUINOA],
    i: [pr("ready_chicken_breast", 85), pr("egg", 65), ve("romaine", 120), ve("tomato", 85), oi("olive_oil", 4), se("rice_vinegar", 6)]
  }),
  dish({
    id: "salmon_broccoli_skillet",
    zh: "香煎三文鱼配西兰花",
    en: "Pan-seared salmon with broccoli",
    sum: "三文鱼皮朝下煎熟，冷冻西兰花同锅煎软，挤上柠檬汁",
    sumEn: "Salmon seared skin-side down, frozen broccoli cooked in the same pan, finished with lemon.",
    taste: "三文鱼皮脆肉嫩、油脂香，柠檬汁和柠檬胡椒带酸和胡椒味，西兰花煎软有一点焦香。",
    tasteEn: "Salmon with crisp skin and rich, tender flesh; lemon juice and lemon pepper add tang and pepper, and the broccoli is pan-softened with a little browning.",
    c: "american",
    m: "pan_fry",
    t: [12, 15],
    staples: [BABY_POTATOES, QUINOA, BROWN],
    i: [pr("salmon", 120), ve("frozen_broccoli", 185), co("olive_oil", 3), se("lemon", 8), se("lemon_pepper_seasoning", 1), se("salt", 0.2)]
  }),
  dish({
    id: "cajun_shrimp_zucchini",
    zh: "卡津香料炒虾仁西葫芦",
    en: "Cajun shrimp with zucchini",
    sum: "虾仁用卡津香料拌匀，和西葫芦、彩椒大火快炒",
    sumEn: "Shrimp tossed in Cajun spice and stir-fried quickly with zucchini and pepper.",
    taste: "卡津香料的咸香微辣，带烟熏和香草味，虾仁弹牙，西葫芦和彩椒大火炒到断生，脆中带软。",
    tasteEn: "Salty and mildly spicy from Cajun seasoning, with smoky and herby notes; springy shrimp and zucchini and pepper stir-fried just tender.",
    c: "american",
    m: "stir_fry",
    t: [12, 15],
    staples: [BROWN, GRAINS, PASTA],
    i: [pr("white_shrimp", 115), ve("zucchini", 80), ve("red_bell_pepper", 110), se("cajun_seasoning", 1.5), co("olive_oil", 4)]
  })
];
var MEDITERRANEAN = [
  dish({
    id: "lemon_herb_braised_chicken",
    zh: "柠檬香草焖鸡胸",
    en: "Lemon-herb braised chicken breast",
    sum: "鸡胸肉和西葫芦、红洋葱加柠檬汁、牛至和少许高汤，加盖焖 15 分钟",
    sumEn: "Chicken breast with zucchini and red onion, lemon, oregano and a little stock, braised under a lid 15 minutes.",
    taste: "柠檬的酸香加牛至的草本味，调味清淡，鸡胸肉嫩，西葫芦出水带清甜。",
    tasteEn: "Lemony and herby with oregano, lightly seasoned; tender breast and watery, mildly sweet zucchini.",
    c: "mediterranean",
    m: "braise",
    eq: ["stove"],
    t: [10, 30],
    i: [pr("chicken_breast", 108), ve("zucchini", 80), ve("red_onion", 40), se("lemon", 10), se("dried_oregano", 1), se("salt", 0.4), co("olive_oil", 4), se("stock_paste", 1.25)],
    ways: [
      way("柠檬焖鸡胸配藜麦和菠菜番茄", "Lemon chicken over quinoa with spinach and tomato", QUINOA, [ve("frozen_spinach", 90), ve("tomato", 80)]),
      way("柠檬焖鸡胸夹口袋饼配生菜番茄", "Lemon chicken in pita with lettuce and tomato", "whole_wheat_pita", [ve("romaine", 80), ve("tomato", 80)]),
      way("柠檬焖鸡胸配小土豆和四季豆", "Lemon chicken with baby potatoes and green beans", BABY_POTATOES, [ve("frozen_green_beans", 130)])
    ]
  }),
  dish({
    id: "greek_lemon_chicken_soup",
    zh: "希腊柠檬鸡汤",
    en: "Greek-style lemon chicken soup",
    sum: "鸡胸肉、胡萝卜、芹菜加高汤煮软，起锅前挤柠檬汁加干莳萝",
    sumEn: "Chicken breast, carrot and celery simmered in stock, finished with lemon juice and dried dill.",
    taste: "清鸡汤里有明显的柠檬酸和莳萝草香，胡萝卜和芹菜清甜，整体清淡。",
    tasteEn: "A light chicken broth with clear lemon sourness and dill, mildly sweet carrot and celery.",
    c: "mediterranean",
    m: "simmer",
    t: [12, 40],
    i: [pr("chicken_breast", 100), ve("carrot", 50), ve("celery", 40), se("stock_paste", 5), se("lemon", 20), se("dried_dill", 0.5)],
    ways: [
      way("柠檬鸡汤配口袋饼和黄瓜", "Lemon chicken soup with pita and cucumber", "whole_wheat_pita", [ve("cucumber", 60), ve("tomato", 80)]),
      way("柠檬鸡汤泡饭配南瓜", "Lemon chicken soup over rice with pumpkin", RICE, [ve("pumpkin", 120)]),
      way("柠檬鸡汤加全麦意面配小番茄", "Lemon chicken soup with whole-wheat pasta and cherry tomatoes", WW_PASTA, [ve("cherry_tomato", 70), ve("cucumber", 40)])
    ]
  }),
  dish({
    id: "chicken_chickpea_stew",
    zh: "鸡肉鹰嘴豆炖菜",
    en: "Chicken and chickpea stew",
    sum: "鸡胸肉块、鹰嘴豆、番茄、胡萝卜加孜然和辣椒酱炖 30 分钟",
    sumEn: "Chicken cubes, chickpeas, tomato and carrot simmered 30 minutes with cumin and harissa.",
    taste: "孜然和肉桂的暖香，哈里萨辣酱带一点辣，番茄微酸，鹰嘴豆粉糯，汤汁偏稠。",
    tasteEn: "Warm cumin and cinnamon with a little heat from harissa and a mild tomato tang; floury chickpeas in a thick sauce.",
    c: "mediterranean",
    m: "stew",
    t: [15, 45],
    i: [pr("chicken_breast", 115), st("canned_chickpeas", 80), ve("crushed_tomatoes", 130), ve("onion", 40), ve("carrot", 40), se("ground_cumin", 1), se("ground_cinnamon", 0.5), se("harissa", 5)],
    ways: [
      way("鹰嘴豆炖鸡配藜麦和黄瓜菠菜", "Chickpea stew over quinoa with cucumber and spinach", QUINOA, [ve("cucumber", 60), ve("frozen_spinach", 80)]),
      way("鹰嘴豆炖鸡夹口袋饼配生菜番茄", "Chickpea stew in pita with lettuce and tomato", "whole_wheat_pita", [ve("romaine", 80), ve("tomato", 80)]),
      way("鹰嘴豆炖鸡盖糙米饭配西兰花", "Chickpea stew over brown rice with broccoli", BROWN, [ve("frozen_broccoli", 140)])
    ]
  }),
  dish({
    id: "tomato_beef_kofta",
    zh: "番茄汁炖牛肉丸（kofta）",
    en: "Beef kofta simmered in tomato sauce",
    sum: "牛后腿肉现绞，拌孜然、红椒粉和洋葱碎捏丸，放进番茄汁煮 20 分钟",
    sumEn: "Lean beef round ground fresh, mixed with cumin, paprika and onion, rolled into balls and simmered 20 minutes in tomato sauce.",
    taste: "孜然和红椒粉的烟熏香，肉丸紧实微弹，番茄汁微酸，不辣。",
    tasteEn: "Cumin and smoked paprika, with firm, slightly springy meatballs in a mildly tangy tomato sauce; not spicy.",
    c: "mediterranean",
    m: "stew",
    eq: ["stove"],
    t: [15, 40],
    i: [gr("lean_beef", 110), ve("red_onion", 30), se("ground_cumin", 1.5), se("smoked_paprika", 1.5), se("garlic_powder", 1), se("salt", 0.4), ve("crushed_tomatoes", 130)],
    ways: [
      way("牛肉丸夹口袋饼配黄瓜番茄", "Kofta in pita with cucumber and tomato", "whole_wheat_pita", [ve("cucumber", 70), ve("tomato", 80)]),
      way("牛肉丸配藜麦和小番茄彩椒", "Kofta over quinoa with cherry tomatoes and red pepper", QUINOA, [ve("cherry_tomato", 100), ve("red_bell_pepper", 60)]),
      way("牛肉丸盖米饭配紫甘蓝", "Kofta over rice with red cabbage", RICE, [ve("red_cabbage", 150), tp("lime", 8)])
    ]
  }),
  dish({
    id: "lemon_dill_steamed_salmon",
    zh: "柠檬莳萝蒸三文鱼",
    en: "Lemon-dill steamed salmon",
    sum: "三文鱼和四季豆、红彩椒淋柠檬汁、撒干莳萝，上锅蒸 10 分钟",
    sumEn: "Salmon with green beans and red pepper, lemon and dried dill, steamed 10 minutes.",
    taste: "清蒸的清淡口味，柠檬的酸和莳萝的草香，三文鱼油润，四季豆和彩椒脆甜。",
    tasteEn: "Light steamed flavour with lemon tang and dill; rich, moist salmon with crisp-sweet green beans and bell pepper.",
    c: "mediterranean",
    m: "steam",
    eq: ["steamer"],
    t: [10, 20],
    staples: [BABY_POTATOES, QUINOA, WW_PASTA],
    i: [pr("salmon", 120), ve("green_beans", 110), ve("red_bell_pepper", 70), se("lemon", 10), se("dried_dill", 0.5), oi("olive_oil", 2), se("salt", 0.3)]
  }),
  dish({
    id: "tomato_braised_cod",
    zh: "番茄炖鳕鱼",
    en: "Tomato-braised cod",
    sum: "番茄、洋葱和西葫芦煮成酱，铺上鳕鱼加盖煮 10 分钟",
    sumEn: "Tomato, onion and zucchini cooked into a sauce, cod laid on top and cooked under a lid 10 minutes.",
    taste: "番茄酸甜，牛至带草香，鳕鱼肉细嫩易散，酱汁清爽。",
    tasteEn: "Sweet-tart tomato with oregano; delicate cod that flakes easily in a light sauce.",
    c: "mediterranean",
    m: "stew",
    eq: ["stove"],
    t: [10, 25],
    staples: [PASTA, BROWN, "whole_wheat_pita"],
    i: [pr("cod", 140), ve("tomato", 150), ve("onion", 40), ve("zucchini", 50), se("dried_oregano", 1), co("olive_oil", 4), se("salt", 0.3)]
  }),
  dish({
    id: "lentil_tomato_stew",
    zh: "番茄扁豆炖菜",
    en: "Lentil and tomato stew",
    sum: "扁豆、番茄、胡萝卜、芹菜加高汤和孜然煮 30 分钟，挤柠檬汁",
    sumEn: "Lentils, tomato, carrot and celery simmered 30 minutes in stock with cumin, finished with lemon.",
    taste: "番茄微酸，孜然和牛至的香，扁豆绵软，起锅前挤柠檬提酸，汤汁偏稠。",
    tasteEn: "Mildly tart tomato with cumin and oregano; soft lentils, a squeeze of lemon at the end and a thick sauce.",
    c: "mediterranean",
    m: "stew",
    t: [12, 45],
    i: [st("lentils_dry", 75), ve("crushed_tomatoes", 130), ve("carrot", 50), ve("onion", 40), ve("celery", 30), se("stock_paste", 2), se("ground_cumin", 1), se("dried_oregano", 1), se("lemon", 8)],
    ways: [
      way("番茄扁豆炖菜夹口袋饼配黄瓜", "Lentil stew in pita with cucumber", "whole_wheat_pita", [ve("cucumber", 60), ve("tomato", 80)]),
      way("番茄扁豆炖菜盖糙米饭配菠菜", "Lentil stew over brown rice with spinach", BROWN, [ve("frozen_spinach", 110)]),
      way("番茄扁豆炖菜配土豆和小番茄", "Lentil stew on a microwaved potato with cherry tomatoes", MICROWAVE_POTATO, [ve("cherry_tomato", 70)])
    ]
  }),
  dish({
    id: "harissa_braised_chicken",
    zh: "辣椒酱焖鸡腿（harissa）",
    en: "Harissa braised chicken thighs",
    sum: "鸡腿肉、彩椒、西葫芦和红洋葱拌北非辣椒酱，压力锅压 10 分钟",
    sumEn: "Chicken thighs, pepper, zucchini and red onion tossed in harissa, pressure-cooked 10 minutes.",
    taste: "哈里萨辣酱的辣和烟熏香，辣度中等，孜然提味，彩椒和西葫芦出汁带甜，鸡腿肉软嫩。",
    tasteEn: "Medium heat and smokiness from harissa with cumin; bell pepper and zucchini give sweet juices around soft thigh meat.",
    c: "mediterranean",
    m: "pressure_cook",
    eq: ["pressure_cooker"],
    t: [10, 30],
    i: [pr("chicken_thigh", 125), ve("red_bell_pepper", 60), ve("zucchini", 50), ve("red_onion", 40), se("harissa", 8), se("ground_cumin", 1), co("olive_oil", 2), se("salt", 0.3), se("stock_paste", 1.5)],
    ways: [
      way("哈里萨焖鸡腿配藜麦和四季豆", "Harissa chicken over quinoa with green beans", QUINOA, [ve("frozen_green_beans", 100)]),
      way("哈里萨焖鸡腿夹口袋饼配生菜", "Harissa chicken in pita with lettuce", "whole_wheat_pita", [ve("romaine", 80), ve("tomato", 80)]),
      way("哈里萨焖鸡腿配小土豆和胡萝卜", "Harissa chicken with baby potatoes and carrot", BABY_POTATOES, [ve("carrot", 120)])
    ]
  }),
  dish({
    id: "greek_beef_stifado",
    zh: "希腊洋葱番茄炖牛腱（stifado）",
    en: "Greek beef stifado",
    sum: "牛腱切块和大量洋葱、番茄、肉桂一起压力锅炖 45 分钟",
    sumEn: "Beef shank cubes with plenty of onion, tomato and cinnamon, pressure-cooked 45 minutes.",
    taste: "大量洋葱和番茄的酸甜，一点肉桂的暖香，牛腱炖软，汤汁偏稠偏甜。",
    tasteEn: "Sweet-tart onion and tomato with a touch of warm cinnamon; soft shank in a thick, rather sweet sauce.",
    c: "mediterranean",
    m: "pressure_cook",
    eq: ["pressure_cooker"],
    t: [15, 75],
    i: [pr("beef_shank_raw", 105), ve("onion", 70), ve("crushed_tomatoes", 130), se("ground_cinnamon", 0.5), se("dried_oregano", 1), se("stock_paste", 1.25), se("salt", 0.4)],
    ways: [
      way("洋葱炖牛腱拌意面配生菜", "Stifado with pasta and lettuce", PASTA, [ve("romaine", 110), ve("cherry_tomato", 50)]),
      way("洋葱炖牛腱配小土豆和四季豆", "Stifado with baby potatoes and green beans", BABY_POTATOES, [ve("frozen_green_beans", 160)]),
      way("洋葱炖牛腱盖糙米饭配西兰花", "Stifado over brown rice with broccoli", BROWN, [ve("frozen_broccoli", 160)])
    ]
  }),
  dish({
    id: "lubia_beef_green_beans",
    zh: "番茄四季豆炖牛肉（lubia）",
    en: "Lebanese beef and green bean stew (lubia)",
    sum: "牛腱块、四季豆、番茄碎加肉桂和孜然，压力锅炖 35 分钟",
    sumEn: "Beef shank cubes, green beans and crushed tomato with cinnamon and cumin, pressure-cooked 35 minutes.",
    taste: "番茄的微酸加肉桂和孜然的暖香，四季豆煮软，牛腱软烂，不辣。",
    tasteEn: "Mild tomato tang with warm cinnamon and cumin; well-cooked soft green beans and tender shank; not spicy.",
    c: "mediterranean",
    m: "pressure_cook",
    eq: ["pressure_cooker"],
    t: [12, 60],
    i: [pr("beef_shank_raw", 105), ve("green_beans", 120), ve("crushed_tomatoes", 130), ve("onion", 40), se("ground_cinnamon", 0.5), se("ground_cumin", 1), se("garlic_paste", 2), co("olive_oil", 3), se("salt", 0.3)],
    ways: [
      way("四季豆炖牛肉盖米饭配黄瓜", "Lubia over rice with cucumber", RICE, [ve("cucumber", 70)]),
      way("四季豆炖牛肉配藜麦和小番茄", "Lubia over quinoa with cherry tomatoes", QUINOA, [ve("cherry_tomato", 70)]),
      way("四季豆炖牛肉夹口袋饼配生菜", "Lubia in pita with lettuce", "whole_wheat_pita", [ve("romaine", 80), ve("tomato", 80)])
    ]
  }),
  dish({
    id: "shakshuka",
    zh: "鸡肉番茄红椒焖蛋（shakshuka）",
    en: "Shakshuka with chicken",
    sum: "番茄、彩椒、洋葱炒软煮成酱，拌入鸡肉丝，打入鸡蛋盖盖焖熟",
    sumEn: "Tomato, pepper and onion cooked into a sauce, shredded chicken stirred in, eggs set in it under a lid.",
    taste: "番茄红椒酱酸甜，带烟熏红椒香，鸡蛋焖熟后可蘸酱，鸡肉丝补一点咸鲜，不辣。",
    tasteEn: "A sweet-tart tomato and pepper sauce with smoked paprika, eggs set in it to dip, and shredded chicken for savouriness; not spicy.",
    c: "mediterranean",
    m: "pan_fry",
    t: [12, 20],
    staples: ["whole_wheat_pita", "whole_wheat_toast"],
    i: [pr("egg", 100), pr("ready_chicken_breast", 85), ve("tomato", 170), ve("red_bell_pepper", 70), ve("onion", 30), se("smoked_paprika", 1.5), co("olive_oil", 2)]
  }),
  dish({
    id: "mediterranean_chicken_salad",
    zh: "地中海鸡肉沙拉",
    en: "Mediterranean chicken salad",
    sum: "即食鸡胸肉拌黄瓜、番茄和红洋葱，淋橄榄油、柠檬汁，撒牛至",
    sumEn: "Ready-cooked chicken tossed with cucumber, tomato and red onion, dressed with oil and lemon, sprinkled with oregano.",
    taste: "清爽微酸，柠檬汁和橄榄油拌的黄瓜番茄多汁，牛至带草香，鸡肉味淡。",
    tasteEn: "Fresh and lightly tart with lemon and olive oil, juicy cucumber and tomato, oregano, and mild chicken.",
    c: "mediterranean",
    m: "assemble",
    eq: [],
    t: [10, 10],
    staples: ["whole_wheat_pita", QUINOA, BABY_POTATOES],
    i: [pr("ready_chicken_breast", 105), ve("cucumber", 50), ve("tomato", 120), ve("red_onion", 20), oi("olive_oil", 4), se("dried_oregano", 1), se("lemon", 8)]
  }),
  dish({
    id: "tuna_edamame_salad",
    zh: "金枪鱼毛豆沙拉",
    en: "Tuna and edamame salad",
    sum: "水浸金枪鱼和解冻毛豆拌黄瓜、彩椒和生菜，淋橄榄油和柠檬汁",
    sumEn: "Canned tuna and thawed edamame tossed with cucumber, red pepper and lettuce, dressed with oil and lemon.",
    taste: "清爽微酸，金枪鱼咸鲜，毛豆有嚼劲，彩椒、黄瓜和生菜脆。",
    tasteEn: "Fresh and lightly tart; savoury tuna, chewy edamame, crisp bell pepper, cucumber and romaine.",
    c: "mediterranean",
    m: "assemble",
    eq: [],
    t: [8, 8],
    staples: ["whole_wheat_pita", "whole_wheat_toast"],
    i: [pr("canned_tuna_water", 110), pr("frozen_edamame", 70), ve("cucumber", 50), ve("red_bell_pepper", 100), ve("romaine", 70), ve("red_onion", 20), oi("olive_oil", 3), se("lemon", 10)]
  }),
  dish({
    id: "sardine_edamame_salad",
    zh: "沙丁鱼毛豆沙拉",
    en: "Sardine and edamame salad",
    sum: "油浸沙丁鱼和解冻毛豆铺在菠菜、胡萝卜丝上，淋橄榄油和柠檬汁，不用开火",
    sumEn: "Canned sardines and thawed edamame over spinach and grated carrot, dressed with olive oil and lemon; no cooking.",
    taste: "油浸沙丁鱼的鱼味明显、偏咸，柠檬汁提酸，毛豆有嚼劲，菠菜和胡萝卜丝清脆。",
    tasteEn: "Oil-packed sardines taste distinctly fishy and salty, lifted by lemon; chewy edamame with fresh spinach and shredded carrot.",
    c: "mediterranean",
    m: "assemble",
    eq: [],
    t: [8, 8],
    staples: ["whole_wheat_pita", "whole_wheat_toast"],
    i: [pr("canned_sardine", 90), pr("frozen_edamame", 80), ve("spinach", 160), ve("carrot", 70), ve("red_onion", 15), oi("olive_oil", 3), se("lemon", 10)]
  }),
  dish({
    id: "tomato_shrimp_skillet",
    zh: "番茄菠菜烩虾",
    en: "Tomato and spinach shrimp skillet",
    sum: "番茄煮成酱，下虾煮熟，拌入菠菜，撒牛至",
    sumEn: "Tomato cooked into a sauce, shrimp poached in it, spinach wilted in, sprinkled with oregano.",
    taste: "番茄酱汁酸甜，牛至带草香，虾弹牙，菠菜拌入后变软。",
    tasteEn: "Sweet-tart tomato sauce with oregano, springy shrimp and spinach wilted in.",
    c: "mediterranean",
    m: "stir_fry",
    t: [12, 18],
    staples: [PASTA, QUINOA, BROWN],
    i: [pr("white_shrimp", 110), ve("tomato", 150), ve("spinach", 80), se("dried_oregano", 1), co("olive_oil", 3)]
  }),
  dish({
    id: "lemon_seared_cod",
    zh: "柠檬香煎鳕鱼",
    en: "Lemon pan-seared cod with broccoli",
    sum: "鳕鱼煎至两面金黄，冷冻西兰花和豌豆同锅煎软，挤柠檬汁",
    sumEn: "Cod pan-seared golden on both sides, frozen broccoli and peas softened in the same pan, finished with lemon.",
    taste: "鳕鱼煎出金黄的边，肉细嫩，柠檬汁酸味清爽，西兰花和豌豆煎软，整体清淡。",
    tasteEn: "Cod with a golden crust and delicate flesh, a clean lemon tang, pan-softened broccoli and peas; a light dish.",
    c: "mediterranean",
    m: "pan_fry",
    t: [12, 15],
    staples: [BABY_POTATOES, QUINOA, WW_PASTA],
    i: [pr("cod", 140), ve("frozen_broccoli", 175), ve("frozen_peas", 30), co("olive_oil", 4), se("lemon", 10), se("salt", 0.4)]
  })
];
var ITALIAN = [
  dish({
    id: "beef_meatballs_marinara",
    zh: "意式番茄汁炖牛肉丸",
    en: "Beef meatballs simmered in marinara",
    sum: "牛后腿肉现绞，拌面包糠捏丸，放进番茄洋葱酱汁煮 20 分钟",
    sumEn: "Lean beef round ground fresh, mixed with breadcrumbs, rolled and simmered 20 minutes in a tomato and onion sauce.",
    taste: "番茄洋葱酱微酸，意式香草味，加了面包糠的肉丸偏软嫩。",
    tasteEn: "A mildly tangy tomato and onion sauce with Italian herbs; meatballs with breadcrumbs are soft and tender.",
    c: "italian",
    m: "stew",
    eq: ["stove"],
    t: [18, 40],
    i: [gr("lean_beef", 110), ve("crushed_tomatoes", 130), ve("onion", 30), se("breadcrumbs", 10), se("italian_seasoning", 1.5), se("dried_oregano", 1)],
    ways: [
      way("番茄牛肉丸拌意面配西兰花", "Meatballs with pasta and broccoli", PASTA, [ve("frozen_broccoli", 150)]),
      way("番茄牛肉丸配炒菠菜", "Meatballs over sauteed spinach", null, [ve("frozen_spinach", 150)], 5),
      way("牛肉丸配吐司和番茄生菜", "Meatballs on toast with tomato and lettuce", "white_toast", [ve("tomato", 90), ve("romaine", 80)])
    ]
  }),
  dish({
    id: "chicken_cacciatore",
    zh: "意式番茄蘑菇炖鸡（cacciatore）",
    en: "Chicken cacciatore",
    sum: "鸡胸肉块、蘑菇、彩椒加番茄和牛至焖煮 30 分钟",
    sumEn: "Chicken cubes, mushroom and pepper braised 30 minutes in tomato with oregano.",
    taste: "番茄的酸甜，蘑菇的鲜，牛至和意式香草，鸡胸肉软，酱汁适合拌主食。",
    tasteEn: "Sweet-tart tomato, savoury mushroom, oregano and Italian herbs; tender breast in a sauce that suits pasta or toast.",
    c: "italian",
    m: "braise",
    t: [15, 45],
    i: [pr("chicken_breast", 108), ve("crushed_tomatoes", 130), ve("red_bell_pepper", 50), ve("button_mushroom", 50), ve("onion", 30), se("dried_oregano", 1), se("italian_seasoning", 1.5), co("olive_oil", 3), se("salt", 0.2)],
    ways: [
      way("蘑菇炖鸡拌全麦意面配生菜", "Cacciatore with whole-wheat pasta and lettuce", WW_PASTA, [ve("romaine", 80)]),
      way("蘑菇炖鸡配吐司和菠菜", "Cacciatore on toast with spinach", "white_toast", [ve("frozen_spinach", 100)]),
      way("蘑菇炖鸡配土豆和西兰花", "Cacciatore on a microwaved potato with broccoli", MICROWAVE_POTATO, [ve("frozen_broccoli", 140)])
    ]
  }),
  dish({
    id: "beef_ragu",
    zh: "意式番茄炖牛肉块",
    en: "Italian tomato beef stew",
    sum: "牛腱块、番茄碎、洋葱、胡萝卜加意式香草，压力锅炖 35 分钟",
    sumEn: "Beef shank chunks with crushed tomato, onion and carrot and Italian herbs, pressure-cooked 35 minutes.",
    taste: "番茄酸甜，意式香草味，牛腱块软烂，胡萝卜和洋葱带甜，调味不重。",
    tasteEn: "Sweet-tart tomato with Italian herbs, tender chunks of shank and sweet carrot and onion; lightly seasoned.",
    c: "italian",
    m: "pressure_cook",
    eq: ["pressure_cooker"],
    t: [10, 60],
    i: [pr("beef_shank_raw", 105), ve("crushed_tomatoes", 130), ve("onion", 40), ve("carrot", 40), se("italian_seasoning", 1.5), se("dried_oregano", 1), se("salt", 0.2)],
    ways: [
      way("意式炖牛肉拌意面配四季豆", "Beef ragu with pasta and green beans", PASTA, [ve("frozen_green_beans", 130)]),
      way("意式炖牛肉拌全麦意面配小番茄", "Beef ragu with whole-wheat pasta and cherry tomatoes", WW_PASTA, [ve("cherry_tomato", 70), ve("romaine", 80)]),
      way("意式炖牛肉配土豆和西兰花", "Beef ragu on a microwaved potato with broccoli", MICROWAVE_POTATO, [ve("frozen_broccoli", 140)])
    ]
  }),
  dish({
    id: "chicken_mushroom_ragu",
    zh: "意式鸡腿丁蘑菇番茄酱（ragu）",
    en: "Chicken thigh and mushroom ragu",
    sum: "鸡腿肉丁和蘑菇炒香，加番茄碎小火炖 30 分钟",
    sumEn: "Diced chicken thigh and mushroom sauteed, then simmered 30 minutes in crushed tomato.",
    taste: "番茄微酸，蘑菇出鲜，鸡腿丁嫩，意式香草味，酱汁稠，适合拌面。",
    tasteEn: "Mildly tart tomato with savoury mushrooms, tender chicken thigh and Italian herbs; a thick sauce that coats pasta.",
    c: "italian",
    m: "stew",
    t: [15, 45],
    i: [pr("chicken_thigh", 135), ve("button_mushroom", 100), ve("crushed_tomatoes", 130), ve("onion", 30), se("italian_seasoning", 1.5), co("olive_oil", 2), se("salt", 0.2)],
    ways: [
      way("鸡丁蘑菇酱拌全麦意面配菠菜", "Chicken ragu with whole-wheat pasta and spinach", WW_PASTA, [ve("frozen_spinach", 105)]),
      way("鸡丁蘑菇酱配藜麦和彩椒", "Chicken ragu over quinoa with red pepper", QUINOA, [ve("red_bell_pepper", 100)]),
      way("鸡丁蘑菇酱配吐司和生菜小番茄", "Chicken ragu on toast with lettuce and cherry tomatoes", "white_toast", [ve("romaine", 80), ve("cherry_tomato", 70)])
    ]
  }),
  dish({
    id: "chicken_minestrone",
    zh: "意式鸡肉蔬菜汤（minestrone）",
    en: "Chicken and vegetable minestrone",
    sum: "鸡胸肉、番茄、胡萝卜、芹菜、西葫芦加高汤和意式香草煮 30 分钟",
    sumEn: "Chicken breast, tomato, carrot, celery and zucchini simmered 30 minutes in stock with Italian herbs.",
    taste: "清淡的番茄蔬菜汤，意式香草味，芹菜和西葫芦清甜，汤汁多。",
    tasteEn: "A light tomato and vegetable soup with Italian herbs, mildly sweet celery and zucchini, and plenty of broth.",
    c: "italian",
    m: "simmer",
    t: [15, 45],
    i: [pr("chicken_breast", 90), ve("crushed_tomatoes", 130), ve("carrot", 40), ve("celery", 30), ve("zucchini", 40), se("stock_paste", 2), se("italian_seasoning", 1.5)],
    ways: [
      way("意式鸡肉汤配全麦吐司和生菜", "Minestrone with whole-wheat toast and lettuce", "whole_wheat_toast", [ve("romaine", 80)]),
      way("意式鸡肉汤加全麦意面配四季豆", "Minestrone with whole-wheat pasta and green beans", WW_PASTA, [ve("frozen_green_beans", 110)]),
      way("意式鸡肉汤泡饭配菠菜", "Minestrone over rice with spinach", RICE, [ve("frozen_spinach", 90)])
    ]
  }),
  dish({
    id: "chicken_pizzaiola",
    zh: "意式番茄焖鸡胸（pizzaiola）",
    en: "Chicken pizzaiola",
    sum: "鸡胸肉在番茄、洋葱、彩椒酱里加牛至，加盖焖 15 分钟",
    sumEn: "Chicken breast braised 15 minutes under a lid in tomato, onion and pepper sauce with oregano.",
    taste: "番茄加牛至，像比萨酱一样酸香，洋葱和彩椒带甜，鸡胸肉嫩，酱汁多。",
    tasteEn: "Tomato and oregano, tangy like pizza sauce, with sweet onion and pepper; tender breast and plenty of sauce.",
    c: "italian",
    m: "braise",
    eq: ["stove"],
    t: [12, 30],
    i: [pr("chicken_breast", 105), ve("crushed_tomatoes", 130), ve("onion", 30), ve("red_bell_pepper", 40), se("dried_oregano", 1.5), co("olive_oil", 3), se("salt", 0.2)],
    ways: [
      way("番茄焖鸡胸拌意面配生菜", "Pizzaiola with pasta and lettuce", PASTA, [ve("romaine", 150)]),
      way("番茄焖鸡胸配全麦吐司和菠菜", "Pizzaiola on whole-wheat toast with spinach", "whole_wheat_toast", [ve("frozen_spinach", 120)]),
      way("番茄焖鸡胸配小土豆和四季豆", "Pizzaiola with baby potatoes and green beans", BABY_POTATOES, [ve("frozen_green_beans", 130)])
    ]
  }),
  dish({
    id: "herb_braised_pork_tenderloin",
    zh: "香草焖猪里脊",
    en: "Herb-braised pork tenderloin",
    sum: "猪里脊和彩椒、西葫芦拌意式香草，加少许高汤加盖焖 20 分钟",
    sumEn: "Pork tenderloin with pepper and zucchini, Italian herbs and a little stock, braised under a lid 20 minutes.",
    taste: "意式香草和柠檬的清香，猪里脊瘦而嫩，彩椒和西葫芦出汁，汤汁少而淡。",
    tasteEn: "Italian herbs and lemon; lean, tender pork with pepper and zucchini juices, and a small light sauce.",
    c: "italian",
    m: "braise",
    eq: ["stove"],
    t: [10, 30],
    i: [pr("pork_tenderloin", 120), ve("red_bell_pepper", 60), ve("zucchini", 60), ve("red_onion", 30), se("italian_seasoning", 1.5), se("dried_oregano", 0.5), co("olive_oil", 3), se("salt", 0.3), se("lemon", 8), se("stock_paste", 1.25)],
    ways: [
      way("香草猪里脊配小土豆和四季豆", "Herb pork with baby potatoes and green beans", BABY_POTATOES, [ve("frozen_green_beans", 130)]),
      way("香草猪里脊拌全麦意面配小番茄", "Herb pork with whole-wheat pasta and cherry tomatoes", WW_PASTA, [ve("cherry_tomato", 70), ve("romaine", 80)]),
      way("香草猪里脊配藜麦和南瓜", "Herb pork over quinoa with pumpkin", QUINOA, [ve("pumpkin", 100)])
    ]
  }),
  dish({
    id: "italian_lentil_soup",
    zh: "意式扁豆汤",
    en: "Italian lentil soup",
    sum: "扁豆、番茄、胡萝卜、芹菜、洋葱加高汤煮 30 分钟",
    sumEn: "Lentils, tomato, carrot, celery and onion simmered in stock for 30 minutes.",
    taste: "番茄微酸，牛至带草香，扁豆绵软，蔬菜清甜，汤偏稠，味道朴实。",
    tasteEn: "Mildly tart tomato with oregano, soft lentils and sweet vegetables in a rather thick, plain soup.",
    c: "italian",
    m: "simmer",
    t: [12, 45],
    i: [st("lentils_dry", 90), ve("crushed_tomatoes", 130), ve("carrot", 50), ve("celery", 40), ve("onion", 40), se("stock_paste", 2.5), se("dried_oregano", 1)],
    ways: [
      way("意式扁豆汤配全麦吐司和生菜", "Lentil soup with whole-wheat toast and lettuce", "whole_wheat_toast", [ve("romaine", 80), ve("tomato", 80)]),
      way("意式扁豆汤加全麦意面配菠菜", "Lentil soup with whole-wheat pasta and spinach", WW_PASTA, [ve("frozen_spinach", 110)]),
      way("意式扁豆汤配藜麦和小番茄", "Lentil soup with quinoa and cherry tomatoes", QUINOA, [ve("cherry_tomato", 70), ve("cucumber", 40)])
    ]
  }),
  dish({
    id: "chicken_meatball_spinach_soup",
    zh: "鸡肉丸菠菜汤",
    en: "Chicken meatball and spinach soup",
    sum: "鸡腿肉现绞，拌面包糠捏成小丸，下入高汤煮熟，加菠菜",
    sumEn: "Chicken thigh ground fresh, mixed with breadcrumbs into small balls, poached in stock with spinach.",
    taste: "清淡的鸡汤味，意式香草，鸡肉丸软，菠菜和胡萝卜清甜，汤清。",
    tasteEn: "A light chicken broth with Italian herbs, soft chicken meatballs, spinach and sweet carrot; a clear soup.",
    c: "italian",
    m: "simmer",
    t: [18, 40],
    i: [gr("chicken_thigh", 100), se("breadcrumbs", 10), ve("frozen_spinach", 80), ve("carrot", 40), ve("onion", 30), se("stock_paste", 2), se("italian_seasoning", 1), se("salt", 0.3)],
    ways: [
      way("鸡肉丸汤加全麦意面配生菜", "Meatball soup with whole-wheat pasta and lettuce", WW_PASTA, [ve("romaine", 80)]),
      way("鸡肉丸汤配全麦吐司和小番茄", "Meatball soup with whole-wheat toast and cherry tomatoes", "whole_wheat_toast", [ve("cherry_tomato", 70)]),
      way("鸡肉丸汤泡饭配豌豆", "Meatball soup over rice with peas", RICE, [ve("frozen_peas", 60)])
    ]
  }),
  dish({
    id: "shrimp_tomato_mushroom",
    zh: "番茄蘑菇炒虾仁",
    en: "Shrimp with cherry tomatoes and mushrooms",
    sum: "虾仁和小番茄、蘑菇快炒到番茄出汁，撒意式香草",
    sumEn: "Shrimp, cherry tomato and mushroom stir-fried until the tomato breaks down, sprinkled with Italian herbs.",
    taste: "小番茄炒出汁，酸甜，带蒜香和意式香草味，虾弹牙，蘑菇出鲜。",
    tasteEn: "Cherry tomatoes cooked down to sweet-tart juice, with garlic and Italian herbs, springy shrimp and savoury mushrooms.",
    c: "italian",
    m: "stir_fry",
    t: [12, 18],
    staples: [PASTA, WW_PASTA],
    i: [pr("white_shrimp", 115), ve("cherry_tomato", 110), ve("button_mushroom", 60), se("italian_seasoning", 1), co("olive_oil", 4), se("garlic_paste", 2), se("salt", 0.2)]
  }),
  dish({
    id: "lemon_mushroom_chicken",
    zh: "柠檬蘑菇煎鸡胸",
    en: "Lemon chicken with mushrooms and spinach",
    sum: "鸡胸肉煎熟，蘑菇和菠菜同锅炒软，加柠檬汁和少许高汤收汁",
    sumEn: "Chicken breast pan-fried, mushroom and spinach wilted in the pan, finished with lemon and a splash of stock.",
    taste: "柠檬的酸香，蘑菇的鲜，鸡胸肉煎熟，菠菜炒软，汤汁收得少，味道清淡。",
    tasteEn: "Lemony and savoury from mushroom; pan-cooked breast and wilted spinach in a small, light sauce.",
    c: "italian",
    m: "pan_fry",
    t: [12, 18],
    staples: [PASTA, BABY_POTATOES, MICROWAVE_POTATO],
    i: [pr("chicken_breast", 108), ve("button_mushroom", 70), ve("spinach", 130), se("lemon", 12), co("olive_oil", 4), se("salt", 0.4), se("stock_paste", 0.75)]
  }),
  dish({
    id: "italian_tomato_chicken_plate",
    zh: "意式番茄鸡肉拼盘",
    en: "Italian tomato chicken plate",
    sum: "即食鸡胸肉配番茄片和红洋葱，淋橄榄油和柠檬汁，撒意式香草",
    sumEn: "Ready-cooked chicken with sliced tomato and red onion, dressed with oil and lemon, sprinkled with Italian herbs.",
    taste: "番茄片多汁，红洋葱微辛，柠檬汁和意式香草带酸香，即食鸡胸肉味淡，凉着吃。",
    tasteEn: "Juicy tomato slices, a little sharp red onion, lemon and Italian herbs; mild ready-cooked chicken, eaten cold.",
    c: "italian",
    m: "assemble",
    eq: [],
    t: [8, 8],
    staples: ["whole_wheat_toast", QUINOA],
    i: [pr("ready_chicken_breast", 100), ve("tomato", 170), ve("red_onion", 15), se("italian_seasoning", 1), oi("olive_oil", 4), se("lemon", 6)]
  }),
  dish({
    id: "tuna_tomato_spaghetti_sauce",
    zh: "金枪鱼番茄意面酱",
    en: "Tuna and tomato sauce",
    sum: "彩椒和番茄煮成酱，拌入水浸金枪鱼，浇在意面上",
    sumEn: "Red pepper and tomato cooked into a sauce, canned tuna stirred in, served over pasta.",
    taste: "番茄彩椒酱酸甜，金枪鱼咸鲜，有蒜香和牛至味，酱偏稀，浇在意面上。",
    tasteEn: "A sweet-tart tomato and pepper sauce with savoury tuna, garlic and oregano; fairly loose, spooned over pasta.",
    c: "italian",
    m: "stir_fry",
    t: [10, 15],
    staples: [PASTA, WW_PASTA],
    i: [pr("canned_tuna_water", 100), ve("tomato", 150), ve("red_bell_pepper", 80), se("italian_seasoning", 1), co("olive_oil", 3), se("dried_oregano", 0.5), se("garlic_paste", 2)]
  }),
  dish({
    id: "pork_pepper_medallions",
    zh: "彩椒煎猪里脊",
    en: "Pork medallions with peppers and zucchini",
    sum: "猪里脊切厚片煎熟，彩椒和西葫芦同锅煎软，挤柠檬汁",
    sumEn: "Thick pork tenderloin slices pan-fried, pepper and zucchini softened in the same pan, finished with lemon.",
    taste: "猪里脊煎出焦香，彩椒和西葫芦煎软带甜，柠檬汁提酸，味道清淡。",
    tasteEn: "Browned lean pork with pan-softened sweet pepper and zucchini, a squeeze of lemon; lightly seasoned.",
    c: "italian",
    m: "pan_fry",
    t: [12, 18],
    staples: [BABY_POTATOES, QUINOA, WW_PASTA],
    i: [pr("pork_tenderloin", 118), ve("red_bell_pepper", 115), ve("zucchini", 60), co("olive_oil", 4), se("italian_seasoning", 1), se("salt", 0.3), se("lemon", 6)]
  })
];
var CHINESE = [
  dish({
    id: "tomato_braised_beef_shank",
    zh: "番茄炖牛腱",
    en: "Tomato braised beef shank",
    sum: "牛腱切块和番茄、胡萝卜、洋葱一起压力锅炖 35 分钟",
    sumEn: "Beef shank cubes with tomato, carrot and onion, pressure-cooked 35 minutes.",
    taste: "番茄酸甜加酱油咸鲜，带姜蒜香，牛腱软烂，汤汁多，适合拌饭。",
    tasteEn: "Sweet-tart tomato with soy saltiness, ginger and garlic; tender shank and plenty of juices that soak into rice.",
    c: "chinese",
    m: "pressure_cook",
    eq: ["pressure_cooker"],
    t: [15, 60],
    i: [pr("beef_shank_raw", 105), ve("tomato", 220), ve("carrot", 50), ve("onion", 40), se("garlic_paste", 3), se("ginger_paste", 3), se("reduced_salt_soy_sauce", 5), co("canola_oil", 3)],
    ways: [
      way("番茄炖牛腱盖米饭配上海青", "Tomato beef over rice with bok choy", RICE, [ve("bok_choy", 100)]),
      way("番茄炖牛腱拌面配西兰花", "Tomato beef with noodles and broccoli", "fresh_noodles", [ve("frozen_broccoli", 100)]),
      way("番茄炖牛腱配馒头和拍黄瓜", "Tomato beef with a steamed bun and smashed cucumber", "steamed_bun", [ve("cucumber", 80)])
    ]
  }),
  dish({
    id: "shiitake_braised_chicken",
    zh: "香菇黄焖鸡",
    en: "Shiitake braised chicken thighs",
    sum: "鸡腿肉块和香菇、青椒加蚝油、酱油焖 25 分钟",
    sumEn: "Chicken thigh cubes with shiitake and green pepper, braised 25 minutes in oyster and soy sauce.",
    taste: "蚝油和酱油的咸鲜，香菇味浓，鸡腿肉软嫩，彩椒带甜，有姜香，汤汁不多。",
    tasteEn: "Savoury oyster and soy sauce with strong shiitake flavour; soft thigh meat, sweet bell pepper and ginger, with little sauce.",
    c: "chinese",
    m: "stew",
    t: [15, 40],
    i: [pr("chicken_thigh", 120), ve("shiitake", 80), ve("red_bell_pepper", 70), se("oyster_sauce", 5), se("reduced_salt_soy_sauce", 3), se("ginger_paste", 3), co("canola_oil", 3)],
    ways: [
      way("香菇黄焖鸡盖糙米饭配上海青", "Shiitake chicken over brown rice with bok choy", BROWN, [ve("bok_choy", 140)]),
      way("香菇黄焖鸡配糯玉米和四季豆", "Shiitake chicken with waxy corn and green beans", CORN, [ve("frozen_green_beans", 100)]),
      way("香菇黄焖鸡盖杂粮饭配西兰花", "Shiitake chicken over multigrain rice with broccoli", GRAINS, [ve("frozen_broccoli", 140)])
    ]
  }),
  dish({
    id: "yam_wood_ear_chicken",
    zh: "山药木耳炖鸡",
    en: "Chicken stew with yam and wood ear",
    sum: "鸡腿肉块和山药、木耳、香菇加酱油和姜小火炖 30 分钟",
    sumEn: "Chicken thigh cubes with yam, wood ear and shiitake, simmered 30 minutes in soy sauce and ginger.",
    taste: "酱油和姜的清淡咸鲜，山药软糯，木耳滑脆，香菇出鲜。",
    tasteEn: "Lightly salty soy and ginger; soft, starchy yam, crunchy-slippery wood ear and savoury shiitake.",
    c: "chinese",
    m: "stew",
    t: [15, 45],
    i: [pr("chicken_thigh", 115), ve("chinese_yam", 70), ve("wood_ear", 35), ve("shiitake", 30), se("reduced_salt_soy_sauce", 4), se("ginger_paste", 3)],
    ways: [
      way("山药木耳炖鸡盖米饭配上海青", "Yam chicken stew over rice with bok choy", RICE, [ve("bok_choy", 140)]),
      way("山药木耳炖鸡盖小米饭配西兰花", "Yam chicken stew over millet rice with broccoli", MILLET, [ve("frozen_broccoli", 140)]),
      way("山药木耳炖鸡配馒头和菠菜", "Yam chicken stew with a steamed bun and spinach", "steamed_bun", [ve("frozen_spinach", 170)])
    ]
  }),
  dish({
    id: "potato_soy_braised_chicken",
    zh: "土豆烧鸡",
    en: "Soy-braised chicken with potato",
    sum: "鸡腿肉、土豆、胡萝卜加酱油、蚝油和五香粉焖烧 25 分钟",
    sumEn: "Chicken thigh, potato and carrot braised 25 minutes in soy sauce, oyster sauce and five-spice.",
    taste: "酱油蚝油的咸甜，五香粉有淡淡的香料味，土豆吸饱汤汁软糯，鸡腿肉嫩。",
    tasteEn: "Salty-sweet soy and oyster sauce with a faint five-spice note; potato soaks up the sauce and goes soft, with tender thigh meat.",
    c: "chinese",
    m: "braise",
    t: [15, 40],
    i: [pr("chicken_thigh", 115), st("potato", 100), ve("onion", 40), ve("carrot", 50), se("reduced_salt_soy_sauce", 5), se("oyster_sauce", 3), se("five_spice_powder", 0.5), se("ginger_paste", 2)],
    ways: [
      way("土豆烧鸡配上海青", "Potato chicken with bok choy", null, [ve("bok_choy", 140)]),
      way("土豆烧鸡盖米饭配西兰花", "Potato chicken over rice with broccoli", RICE, [ve("frozen_broccoli", 125)])
    ]
  }),
  dish({
    id: "radish_beef_stew",
    zh: "白萝卜炖牛腱",
    en: "Beef shank and white radish stew",
    sum: "牛腱切块和白萝卜、胡萝卜一起压力锅炖 40 分钟",
    sumEn: "Beef shank cubes with white radish and carrot, pressure-cooked 40 minutes.",
    taste: "酱油和五香粉的咸香，白萝卜炖透后带甜、吸满汤汁，牛腱软烂，不辣。",
    tasteEn: "Savoury soy and five-spice; the radish turns sweet and soaks up the broth, with tender shank; not spicy.",
    c: "chinese",
    m: "pressure_cook",
    eq: ["pressure_cooker"],
    t: [15, 60],
    i: [pr("beef_shank_raw", 105), ve("white_radish", 150), ve("carrot", 60), ve("onion", 30), se("reduced_salt_soy_sauce", 5), se("five_spice_powder", 0.5), se("ginger_paste", 3)],
    ways: [
      way("萝卜炖牛腱盖米饭配西兰花", "Radish beef over rice with broccoli", RICE, [ve("frozen_broccoli", 140)]),
      way("萝卜炖牛腱拌面配上海青", "Radish beef with noodles and bok choy", "fresh_noodles", [ve("bok_choy", 140)]),
      way("萝卜炖牛腱配糯玉米和菠菜", "Radish beef with waxy corn and spinach", CORN, [ve("frozen_spinach", 125)])
    ]
  }),
  dish({
    id: "napa_tofu_meatball_stew",
    zh: "白菜豆腐炖肉丸",
    en: "Napa cabbage, tofu and pork meatball stew",
    sum: "猪后腿瘦肉现绞拌姜捏丸，和白菜、豆腐、米粉炖 25 分钟",
    sumEn: "Lean pork leg ground fresh and mixed with ginger into balls, simmered 25 minutes with napa cabbage, tofu and a little rice noodle.",
    taste: "清淡咸鲜，姜香，白菜炖软出甜，豆腐吸汤，肉丸松软，香油提香。",
    tasteEn: "Lightly salty with ginger; napa cabbage turns soft and sweet, tofu soaks up the broth, the meatballs are tender and sesame oil adds aroma.",
    c: "chinese",
    m: "stew",
    t: [18, 45],
    i: [pr("firm_tofu", 145), gr("lean_pork_leg", 50), ve("napa_cabbage", 100), st("rice_noodles_dry", 12), se("reduced_salt_soy_sauce", 4), se("ginger_paste", 3), oi("sesame_oil", 2), se("salt", 0.3)],
    ways: [
      way("白菜豆腐肉丸盖米饭配上海青", "Tofu meatball stew over rice with bok choy", RICE, [ve("bok_choy", 140)]),
      way("白菜豆腐肉丸配馒头和菠菜", "Tofu meatball stew with a steamed bun and spinach", "steamed_bun", [ve("frozen_spinach", 135)]),
      way("白菜豆腐肉丸盖糙米饭配胡萝卜", "Tofu meatball stew over brown rice with carrot", BROWN, [ve("carrot", 110)])
    ]
  }),
  dish({
    id: "northeast_iron_pot_chicken",
    zh: "东北铁锅炖鸡腿",
    en: "Northeastern iron-pot chicken with potato, corn and green beans",
    sum: "鸡腿肉块、土豆、玉米段、四季豆加酱油，铁锅小火炖 35 分钟",
    sumEn: "Chicken thigh pieces, potato, corn on the cob and green beans stewed 35 minutes in a heavy pot with soy sauce.",
    taste: "酱油蚝油的咸香，带点五香粉，土豆吸汤粉糯，玉米和四季豆带甜，鸡腿肉软，汤汁多。",
    tasteEn: "Savoury soy and oyster sauce with a little five-spice; floury potato, sweet corn and green beans, soft thigh meat and plenty of broth.",
    c: "chinese",
    m: "stew",
    t: [15, 50],
    i: [pr("chicken_thigh", 120), st("potato", 80), ve("sweet_corn_cob", 70), ve("green_beans", 90), ve("onion", 30), se("reduced_salt_soy_sauce", 5), se("oyster_sauce", 3), se("five_spice_powder", 0.5), se("ginger_paste", 3), se("stock_paste", 2.5)],
    ways: [
      way("铁锅炖鸡腿配馒头和上海青", "Iron-pot chicken with a steamed bun and bok choy", "steamed_bun", [ve("bok_choy", 125)]),
      way("铁锅炖鸡腿盖米饭配番茄", "Iron-pot chicken over rice with tomato", RICE, [ve("tomato", 140)]),
      way("铁锅炖鸡腿盖杂粮饭配西兰花", "Iron-pot chicken over multigrain rice with broccoli", GRAINS, [ve("frozen_broccoli", 140)])
    ]
  }),
  dish({
    id: "potato_soy_braised_beef",
    zh: "土豆红烧牛腱",
    en: "Soy-braised beef shank with potato",
    sum: "牛腱块、土豆、胡萝卜加酱油、蚝油和五香粉，压力锅炖 40 分钟",
    sumEn: "Beef shank cubes, potato and carrot with soy sauce, oyster sauce and five-spice, pressure-cooked 40 minutes.",
    taste: "酱油蚝油的咸甜，五香粉有淡淡的香料味，土豆粉糯，牛腱炖软。",
    tasteEn: "Salty-sweet soy and oyster sauce with a faint five-spice note; floury potato and soft braised shank.",
    c: "chinese",
    m: "pressure_cook",
    eq: ["pressure_cooker"],
    t: [12, 65],
    i: [pr("beef_shank_raw", 105), st("potato", 100), ve("carrot", 50), ve("onion", 30), se("reduced_salt_soy_sauce", 5), se("oyster_sauce", 3), se("five_spice_powder", 0.5), se("ginger_paste", 3)],
    ways: [
      way("土豆烧牛腱配青椒", "Potato beef with green pepper", null, [ve("green_pepper", 150)]),
      way("土豆烧牛腱盖米饭配上海青", "Potato beef over rice with bok choy", RICE, [ve("bok_choy", 125)]),
      way("土豆烧牛腱配糯玉米和四季豆", "Potato beef with waxy corn and green beans", CORN, [ve("frozen_green_beans", 130)])
    ]
  }),
  dish({
    id: "winter_melon_chicken_meatball_soup",
    zh: "冬瓜鸡肉丸汤",
    en: "Winter melon and chicken meatball soup",
    sum: "鸡腿肉现绞拌姜捏成丸，和冬瓜块、香菇在清汤里煮 20 分钟",
    sumEn: "Chicken thigh ground fresh and mixed with ginger into balls, simmered 20 minutes in a clear broth with winter melon and shiitake.",
    taste: "清淡的汤，姜香，冬瓜软嫩清甜，鸡肉丸嫩，香菇出鲜，香油带一点香味。",
    tasteEn: "A light soup with ginger, soft mildly sweet winter melon, tender chicken meatballs and savoury shiitake, with a little sesame oil.",
    c: "chinese",
    m: "simmer",
    t: [18, 40],
    i: [gr("chicken_thigh", 125), ve("winter_melon", 120), ve("shiitake", 30), se("reduced_salt_soy_sauce", 3), se("ginger_paste", 3), oi("sesame_oil", 2), se("stock_paste", 3.75)],
    ways: [
      way("冬瓜鸡肉丸汤泡饭配上海青", "Winter melon soup over rice with bok choy", RICE, [ve("bok_choy", 160)]),
      way("冬瓜鸡肉丸汤泡杂粮饭配菠菜", "Winter melon soup over multigrain rice with spinach", GRAINS, [ve("frozen_spinach", 160)]),
      way("冬瓜鸡肉丸汤下面条配番茄", "Winter melon soup with noodles and tomato", "fresh_noodles", [ve("tomato", 170)])
    ]
  }),
  dish({
    id: "steamed_chicken_shiitake",
    zh: "香菇滑蒸鸡",
    en: "Silky steamed chicken with shiitake and wood ear",
    sum: "鸡腿肉切薄片，拌酱油、姜蓉和少许淀粉，与香菇、木耳铺盘蒸 10 分钟",
    sumEn: "Chicken thigh sliced thin and coated with soy sauce, ginger paste and a little cornstarch, steamed 10 minutes with shiitake and wood ear.",
    taste: "蒸出来的咸鲜，蚝油酱油加姜，鸡肉薄片滑嫩，香菇和木耳滑脆，汤汁少。",
    tasteEn: "Steamed savoury flavour from oyster sauce, soy and ginger; silky thin chicken slices, slippery shiitake and wood ear, little liquid.",
    c: "chinese",
    m: "steam",
    eq: ["steamer"],
    t: [12, 25],
    i: [pr("chicken_thigh", 120), ve("shiitake", 60), ve("wood_ear", 25), se("oyster_sauce", 4), se("reduced_salt_soy_sauce", 3), se("ginger_paste", 3), se("cornstarch", 3), oi("sesame_oil", 2)],
    ways: [
      way("香菇蒸鸡盖糙米饭配西兰花", "Steamed chicken over brown rice with broccoli", BROWN, [ve("frozen_broccoli", 140)]),
      way("香菇蒸鸡配蒸红薯和上海青", "Steamed chicken on sweet potato with bok choy", SWEET_POTATO, [ve("bok_choy", 140)]),
      way("香菇蒸鸡配馒头和四季豆", "Steamed chicken with a steamed bun and green beans", "steamed_bun", [ve("frozen_green_beans", 130)])
    ]
  }),
  dish({
    id: "beef_mapo_tofu",
    zh: "牛肉丁麻婆豆腐",
    en: "Mapo tofu with diced beef and peppers",
    sum: "牛后腿肉切小丁炒散，加麻婆酱和豆瓣酱，下豆腐、青椒煮 8 分钟",
    sumEn: "Small diced beef round browned, simmered 8 minutes with mapo and chili bean sauce, tofu and green pepper.",
    taste: "麻辣咸香，花椒粉的麻和豆瓣酱的辣都明显，豆腐嫩，牛肉丁和青椒有嚼劲，酱汁稠，适合拌饭。",
    tasteEn: "Numbing, spicy and salty, with clear Sichuan pepper and doubanjiang heat; soft tofu, diced beef and peppers in a thick sauce for rice.",
    c: "chinese",
    m: "stew",
    t: [12, 20],
    i: [pr("firm_tofu", 150), pr("lean_beef", 55), ve("green_pepper", 100), se("mapo_sauce", 12), se("doubanjiang", 3), se("sichuan_pepper_powder", 1)],
    ways: [
      way("麻婆豆腐盖米饭配上海青", "Mapo tofu over rice with bok choy", RICE, [ve("bok_choy", 100)]),
      way("麻婆豆腐盖糙米饭配西兰花", "Mapo tofu over brown rice with broccoli", BROWN, [ve("frozen_broccoli", 140)]),
      way("麻婆豆腐盖杂粮饭配黄瓜", "Mapo tofu over multigrain rice with cucumber", GRAINS, [ve("cucumber", 80)])
    ]
  }),
  dish({
    id: "five_spice_braised_chicken",
    zh: "五香卤鸡胸",
    en: "Five-spice braised chicken breast",
    sum: "鸡胸肉与胡萝卜、洋葱用酱油和五香粉小火卤 25 分钟",
    sumEn: "Chicken breast with carrot and onion, simmered 25 minutes in soy sauce and five-spice.",
    taste: "酱油和五香粉的咸香，姜味，鸡胸肉卤得紧实偏瘦，胡萝卜和洋葱带甜，不辣。",
    tasteEn: "Savoury soy and five-spice with ginger; the breast is firm and lean, carrot and onion add sweetness; not spicy.",
    c: "chinese",
    m: "braise",
    t: [10, 40],
    i: [pr("chicken_breast", 108), ve("carrot", 60), ve("onion", 30), se("reduced_salt_soy_sauce", 5), se("five_spice_powder", 1), se("ginger_paste", 3)],
    ways: [
      way("五香卤鸡胸盖米饭配青椒", "Five-spice chicken over rice with green pepper", RICE, [ve("green_pepper", 120)]),
      way("五香卤鸡胸拌面配上海青", "Five-spice chicken with noodles and bok choy", "fresh_noodles", [ve("bok_choy", 140)]),
      way("手撕五香鸡拌紫甘蓝", "Shredded five-spice chicken with red cabbage", null, [ve("red_cabbage", 100), tp("sesame_seeds", 3)], 5)
    ]
  }),
  dish({
    id: "tomato_tofu_egg_scramble",
    zh: "番茄豆腐滑蛋",
    en: "Tomato tofu and soft scrambled egg",
    sum: "番茄块炒出汁，下切块北豆腐焖 3 分钟，淋入蛋液炒至刚凝固",
    sumEn: "Tomato wedges cooked down, firm tofu simmered 3 minutes in the juice, then beaten egg stirred in until just set.",
    taste: "番茄酸甜，番茄酱再添一点甜，豆腐吸汤软嫩，鸡蛋滑，咸味淡。",
    tasteEn: "Sweet-tart tomato, a little more sweetness from ketchup, soft tofu that soaks up the juices and silky egg; lightly salted.",
    c: "chinese",
    m: "stir_fry",
    t: [10, 15],
    staples: [RICE, BROWN, GRAINS],
    i: [pr("egg", 100), pr("firm_tofu", 140), ve("tomato", 200), se("reduced_salt_soy_sauce", 3), se("ketchup", 5), se("salt", 0.4), co("canola_oil", 5)]
  }),
  dish({
    id: "tomato_shrimp_egg_stirfry",
    zh: "番茄虾仁炒蛋",
    en: "Tomato, shrimp and scrambled eggs",
    sum: "鸡蛋炒到刚凝固盛出，番茄炒出汁，下虾仁和鸡蛋拌匀",
    sumEn: "Eggs scrambled until just set and set aside, tomato cooked down, shrimp and eggs folded back in.",
    taste: "番茄酸甜带鲜，虾仁弹牙，鸡蛋嫩，酱油味淡咸。",
    tasteEn: "Sweet-tart, savoury tomato with springy shrimp and tender egg; lightly salty from soy sauce.",
    c: "chinese",
    m: "stir_fry",
    t: [12, 15],
    staples: [RICE, BROWN, GRAINS],
    i: [pr("egg", 52), pr("white_shrimp", 82), ve("tomato", 185), se("reduced_salt_soy_sauce", 3), co("canola_oil", 5)]
  }),
  dish({
    id: "kung_pao_chicken",
    zh: "宫保鸡丁",
    en: "Kung pao chicken",
    sum: "鸡丁与彩椒、胡萝卜、芹菜大火快炒，加醋、酱油和少许糖，撒花生",
    sumEn: "Chicken cubes stir-fried hot with pepper, carrot and celery, seasoned with vinegar, soy and a little sugar, topped with peanuts.",
    taste: "酸甜微辣，黑醋的酸、少许糖和辣酱，花生脆，鸡丁嫩，彩椒胡萝卜芹菜脆，酱汁收得干，不麻。",
    tasteEn: "Sweet, sour and mildly spicy from black vinegar, a little sugar and chili sauce; crunchy peanuts, tender chicken and crisp vegetables in a dry glaze, without numbing pepper.",
    c: "chinese",
    m: "stir_fry",
    t: [15, 20],
    staples: [RICE, BROWN, MILLET],
    i: [pr("chicken_breast", 105), tp("peanuts", 8), ve("red_bell_pepper", 80), ve("carrot", 70), ve("celery", 50), se("reduced_salt_soy_sauce", 4), se("black_vinegar", 4), se("white_sugar", 3), se("chili_sauce", 3), co("canola_oil", 4)]
  }),
  dish({
    id: "green_pepper_pork_strips",
    zh: "青椒肉丝",
    en: "Pork strips with peppers",
    sum: "猪腿肉切丝滑炒变色，加青椒、彩椒丝用蚝油和酱油炒熟",
    sumEn: "Pork strips stir-fried until pale, then cooked with pepper strips in oyster and soy sauce.",
    taste: "咸鲜带一点蚝油的甜，有蒜香，肉丝滑嫩，青椒和彩椒脆，不辣。",
    tasteEn: "Savoury with a little sweetness from oyster sauce and some garlic; silky pork strips and crisp peppers; not spicy.",
    c: "chinese",
    m: "stir_fry",
    t: [12, 15],
    staples: [RICE, GRAINS, SWEET_POTATO],
    i: [pr("lean_pork_leg", 115), ve("green_pepper", 50), ve("red_bell_pepper", 120), se("reduced_salt_soy_sauce", 3), se("oyster_sauce", 3), se("garlic_paste", 3), co("canola_oil", 5)]
  }),
  dish({
    id: "steamed_cod_shiitake",
    zh: "清蒸鳕鱼香菇",
    en: "Steamed cod with shiitake and bok choy",
    sum: "鳕鱼与香菇铺盘淋酱油，上锅蒸 10 分钟，配焯上海青",
    sumEn: "Cod and shiitake on a plate with soy sauce, steamed 10 minutes, served with blanched bok choy.",
    taste: "清淡咸鲜，酱油和姜的香，香油提味，鳕鱼细嫩，香菇滑，上海青脆。",
    tasteEn: "Light and savoury with soy and ginger and a touch of sesame oil; delicate cod, slippery shiitake and crisp bok choy.",
    c: "chinese",
    m: "steam",
    eq: ["steamer"],
    t: [10, 20],
    staples: [RICE, MILLET, CORN],
    i: [pr("cod", 135), ve("shiitake", 40), ve("bok_choy", 140), se("reduced_salt_soy_sauce", 5), se("ginger_paste", 3), oi("sesame_oil", 3)]
  }),
  dish({
    id: "sesame_chicken_cucumber_salad",
    zh: "麻酱鸡丝拌黄瓜",
    en: "Sesame chicken and cucumber salad",
    sum: "即食鸡胸肉撕丝，和黄瓜、紫甘蓝用芝麻酱、醋和酱油拌匀",
    sumEn: "Ready-cooked chicken shredded and tossed with cucumber and red cabbage in sesame paste, vinegar and soy.",
    taste: "凉拌，芝麻酱浓香，醋带酸、酱油带咸，黄瓜和紫甘蓝脆，鸡丝味淡。",
    tasteEn: "A cold salad with rich sesame paste, a sour edge from vinegar and saltiness from soy; crisp cucumber and cabbage, mild shredded chicken.",
    c: "chinese",
    m: "assemble",
    eq: [],
    t: [10, 10],
    staples: [RICE, "steamed_bun", SWEET_POTATO],
    i: [pr("ready_chicken_breast", 105), ve("cucumber", 80), ve("red_cabbage", 120), oi("sesame_paste", 8), se("reduced_salt_soy_sauce", 3), se("black_vinegar", 4)]
  }),
  dish({
    id: "tomato_tofu_chicken_stew",
    zh: "番茄豆腐炖鸡腿",
    en: "Tomato tofu and chicken thigh stew",
    sum: "鸡腿肉块与番茄、北豆腐加酱油炖 20 分钟，豆腐吸饱汤汁",
    sumEn: "Chicken thigh cubes stewed 20 minutes with tomato, firm tofu and soy sauce until the tofu takes up the broth.",
    taste: "番茄酸甜，豆腐吸饱汤汁，鸡腿肉嫩，有姜香，咸味淡，汤汁多。",
    tasteEn: "Sweet-tart tomato, tofu that soaks up the broth, tender thigh meat and ginger; lightly salted with plenty of broth.",
    c: "chinese",
    m: "stew",
    t: [10, 35],
    i: [pr("firm_tofu", 145), pr("chicken_thigh", 55), ve("tomato", 170), ve("onion", 25), se("reduced_salt_soy_sauce", 4), se("ketchup", 8), se("ginger_paste", 2), oi("sesame_oil", 2), se("salt", 0.3)],
    ways: [
      way("豆腐炖鸡腿盖米饭配上海青", "Tofu chicken stew over rice with bok choy", RICE, [ve("bok_choy", 100)]),
      way("豆腐炖鸡腿盖小米饭配西兰花", "Tofu chicken stew over millet rice with broccoli", MILLET, [ve("frozen_broccoli", 100)]),
      way("豆腐炖鸡腿拌面配菠菜", "Tofu chicken stew with noodles and spinach", "fresh_noodles", [ve("frozen_spinach", 100)])
    ]
  }),
  dish({
    id: "homestyle_tofu_pork_slices",
    zh: "家常豆腐炒肉片",
    en: "Home-style tofu with pork slices",
    sum: "猪大排切片滑炒，下煎黄的北豆腐块，加青椒、胡萝卜、木耳和豆瓣酱炒熟",
    sumEn: "Pork loin slices stir-fried until pale, then pan-browned firm tofu, green pepper, carrot and wood ear with chili bean sauce.",
    taste: "豆瓣酱的咸辣香，豆腐煎黄外韧内嫩，肉片滑，青椒、胡萝卜和木耳口感脆滑，微辣。",
    tasteEn: "Salty, mildly spicy doubanjiang; pan-browned tofu with a firm skin and soft middle, silky pork, and crisp green pepper, carrot and wood ear.",
    c: "chinese",
    m: "stir_fry",
    t: [14, 15],
    staples: [RICE, BROWN, GRAINS],
    i: [pr("firm_tofu", 170), pr("pork_loin", 45), ve("green_pepper", 100), ve("carrot", 45), ve("wood_ear", 25), se("doubanjiang", 3), se("reduced_salt_soy_sauce", 4), se("garlic_paste", 2), co("canola_oil", 4)]
  })
];
var MEXICAN = [
  dish({
    id: "salsa_shredded_chicken",
    zh: "墨西哥番茄手撕鸡",
    en: "Pressure-cooker salsa chicken",
    sum: "鸡胸肉、番茄碎、洋葱、青椒加墨西哥香料，压力锅压 12 分钟后撕散",
    sumEn: "Chicken breast with crushed tomato, onion, pepper and taco spice, pressure-cooked 12 minutes, then shredded.",
    taste: "番茄微酸，墨西哥香料带咸香和微辣，青柠提酸，鸡胸撕成丝，酱汁多，适合包饼或拌饭。",
    tasteEn: "Mildly tart tomato with salty, slightly spicy taco seasoning and a lime lift; shredded breast in plenty of sauce for tortillas or rice.",
    c: "mexican",
    m: "pressure_cook",
    eq: ["pressure_cooker"],
    t: [10, 30],
    i: [pr("chicken_breast", 110), ve("crushed_tomatoes", 130), ve("onion", 40), ve("green_pepper", 40), se("taco_seasoning", 2.5), se("lime", 8)],
    ways: [
      way("番茄手撕鸡卷玉米饼配紫甘蓝", "Salsa chicken in corn tortillas with red cabbage", "corn_tortilla", [ve("red_cabbage", 100), ve("tomato", 70), tp("lime", 8)]),
      way("番茄手撕鸡盖糙米饭配彩椒玉米", "Salsa chicken over brown rice with red pepper and corn", BROWN, [ve("red_bell_pepper", 100), ve("frozen_corn", 60)]),
      way("番茄手撕鸡配土豆和生菜番茄", "Salsa chicken on a microwaved potato with lettuce and tomato", MICROWAVE_POTATO, [ve("romaine", 80), ve("tomato", 80)])
    ]
  }),
  dish({
    id: "orange_carnitas_pork",
    zh: "青柠孜然手撕猪肉（carnitas）",
    en: "Pressure-cooker cumin-lime carnitas-style pork",
    sum: "猪腿肉加洋葱、青柠汁、孜然和牛至，压力锅压 45 分钟后撕散",
    sumEn: "Pork leg with onion, lime juice, cumin and oregano, pressure-cooked 45 minutes, then shredded.",
    taste: "孜然的暖香、青柠的酸和牛至的草香，猪肉撕成丝，软嫩偏干，不辣。",
    tasteEn: "Warm cumin, lime sourness and oregano; shredded pork that is soft and fairly dry, not spicy.",
    c: "mexican",
    m: "pressure_cook",
    eq: ["pressure_cooker"],
    t: [10, 70],
    i: [pr("lean_pork_leg", 120), ve("onion", 50), se("ground_cumin", 1.5), se("dried_oregano", 1), se("lime", 15), se("salt", 0.4), se("stock_paste", 1.25)],
    ways: [
      way("孜然手撕猪肉卷玉米饼配紫甘蓝", "Carnitas in corn tortillas with red cabbage", "corn_tortilla", [ve("red_cabbage", 100), ve("green_pepper", 60), tp("lime", 8)]),
      way("孜然手撕猪肉盖糙米饭配番茄", "Carnitas over brown rice with tomato", BROWN, [ve("tomato", 100), ve("frozen_corn", 60)]),
      way("孜然手撕猪肉生菜包", "Carnitas lettuce wraps", null, [ve("romaine", 100), ve("cherry_tomato", 70)], 5)
    ]
  }),
  dish({
    id: "beef_barbacoa",
    zh: "香料炖牛腱（barbacoa）",
    en: "Beef barbacoa",
    sum: "牛腱块与洋葱、番茄、辣椒粉和孜然一起压力锅炖 50 分钟后撕散",
    sumEn: "Beef shank cubes with onion, tomato, chili powder and cumin, pressure-cooked 50 minutes, then shredded.",
    taste: "辣椒粉和孜然的咸香微辣，番茄微酸，青柠提酸，牛腱炖到撕散，汤汁多。",
    tasteEn: "Savoury and mildly spicy from chili powder and cumin, with a gentle tomato tang and lime; shank braised until it shreds, in plenty of juices.",
    c: "mexican",
    m: "pressure_cook",
    eq: ["pressure_cooker"],
    t: [12, 75],
    i: [pr("beef_shank_raw", 105), ve("onion", 50), ve("crushed_tomatoes", 130), se("chili_powder_blend", 2), se("ground_cumin", 1), se("dried_oregano", 1), se("lime", 8), se("salt", 0.3)],
    ways: [
      way("香料炖牛腱卷玉米饼配紫甘蓝", "Barbacoa in corn tortillas with red cabbage", "corn_tortilla", [ve("red_cabbage", 100), ve("cherry_tomato", 70)]),
      way("香料炖牛腱配蒸红薯和四季豆", "Barbacoa on sweet potato with green beans", SWEET_POTATO, [ve("frozen_green_beans", 150)]),
      way("香料炖牛腱盖糙米饭配玉米生菜", "Barbacoa over brown rice with corn and lettuce", BROWN, [ve("frozen_corn", 60), ve("romaine", 100)])
    ]
  }),
  dish({
    id: "carne_guisada",
    zh: "番茄土豆炖牛肉（carne guisada）",
    en: "Carne guisada beef and potato stew",
    sum: "牛腱块、土豆、番茄碎、青椒加辣椒粉和孜然，小火炖 100 分钟",
    sumEn: "Beef shank cubes, potato, crushed tomato and pepper with chili powder and cumin, simmered 100 minutes.",
    taste: "辣椒粉和孜然的咸香微辣，牛腱炖约 100 分钟很软烂，土豆粉糯吸汤，番茄酱汁偏稠。",
    tasteEn: "Savoury and mildly spicy from chili powder and cumin; shank braised about 100 minutes until very tender, floury potato and a thick tomato sauce.",
    c: "mexican",
    m: "stew",
    t: [15, 120],
    i: [pr("beef_shank_raw", 105), st("potato", 70), ve("crushed_tomatoes", 130), ve("onion", 40), ve("green_pepper", 40), se("chili_powder_blend", 2), se("ground_cumin", 1), se("dried_oregano", 1), se("salt", 0.3)],
    ways: [
      way("番茄炖牛肉卷玉米饼配青椒", "Carne guisada in corn tortillas with green pepper", "corn_tortilla", [ve("green_pepper", 120), tp("lime", 8)]),
      way("番茄炖牛肉盖糙米饭配菠菜", "Carne guisada over brown rice with spinach", BROWN, [ve("frozen_spinach", 150)]),
      way("番茄炖牛肉盖杂粮饭配玉米", "Carne guisada over multigrain rice with corn", GRAINS, [ve("frozen_corn", 60), ve("frozen_broccoli", 130)])
    ]
  }),
  dish({
    id: "chicken_taco_filling",
    zh: "墨西哥香料手撕鸡腿肉",
    en: "Taco-spiced shredded chicken thigh",
    sum: "鸡腿肉块加番茄碎、洋葱、彩椒和墨西哥香料煮 25 分钟，撕散",
    sumEn: "Chicken thigh pieces cooked 25 minutes with crushed tomato, onion, pepper and taco spice, then shredded.",
    taste: "塔可调味料的咸香微辣，番茄微酸，鸡腿肉撕散后嫩，汤汁多。",
    tasteEn: "Salty, mildly spicy taco seasoning with a gentle tomato tang; shredded thigh meat is tender and juicy.",
    c: "mexican",
    m: "stew",
    t: [12, 40],
    i: [pr("chicken_thigh", 125), ve("crushed_tomatoes", 130), ve("onion", 40), ve("red_bell_pepper", 40), se("taco_seasoning", 3)],
    ways: [
      way("塔可鸡腿肉卷玉米饼配生菜番茄", "Taco chicken in corn tortillas with lettuce and tomato", "corn_tortilla", [ve("romaine", 80), ve("tomato", 80)]),
      way("塔可鸡腿肉盖糙米饭配玉米", "Taco chicken over brown rice with corn", BROWN, [ve("frozen_corn", 50), ve("frozen_green_beans", 110)]),
      way("塔可鸡腿肉配土豆和彩椒", "Taco chicken on a microwaved potato with red pepper", MICROWAVE_POTATO, [ve("red_bell_pepper", 120)])
    ]
  }),
  dish({
    id: "chicken_tortilla_soup",
    zh: "墨西哥鸡肉玉米汤",
    en: "Chicken tortilla soup",
    sum: "鸡胸肉、玉米粒、番茄、洋葱加高汤和香料煮 25 分钟，挤青柠",
    sumEn: "Chicken breast, corn, tomato and onion simmered 25 minutes in stock with spice, finished with lime.",
    taste: "番茄清汤打底，墨西哥香料微辣，青柠带酸，玉米粒带甜，鸡肉软。",
    tasteEn: "A light tomato broth with mildly spicy Mexican seasoning, lime sourness, sweet corn and soft chicken.",
    c: "mexican",
    m: "simmer",
    t: [12, 40],
    i: [pr("chicken_breast", 95), st("frozen_corn", 40), ve("crushed_tomatoes", 130), ve("onion", 30), ve("green_pepper", 30), se("stock_paste", 2), se("taco_seasoning", 2), se("lime", 8)],
    ways: [
      way("墨西哥鸡汤配玉米饼条和生菜", "Tortilla soup with tortilla strips and lettuce", "corn_tortilla", [ve("romaine", 140)]),
      way("墨西哥鸡汤泡饭配小番茄紫甘蓝", "Tortilla soup over rice with cherry tomatoes and red cabbage", RICE, [ve("cherry_tomato", 100), ve("red_cabbage", 50)])
    ]
  }),
  dish({
    id: "shrimp_fajita_skillet",
    zh: "墨西哥彩椒炒虾仁（fajita）",
    en: "Shrimp fajita skillet",
    sum: "虾仁与彩椒、青椒、洋葱用烤肉香料大火快炒，挤青柠",
    sumEn: "Shrimp stir-fried hot with peppers and onion in fajita spice, finished with lime.",
    taste: "烤肉香料的咸香微辣带烟熏，彩椒洋葱炒软带甜，虾弹牙，青柠提酸。",
    tasteEn: "Salty, mildly spicy and smoky fajita seasoning; sweet, soft peppers and onion, springy shrimp and a lime lift.",
    c: "mexican",
    m: "stir_fry",
    t: [12, 18],
    staples: ["corn_tortilla", "whole_wheat_tortilla", BROWN],
    i: [pr("white_shrimp", 115), ve("red_bell_pepper", 140), ve("green_pepper", 30), ve("onion", 40), se("fajita_seasoning", 2.5), se("lime", 8), co("canola_oil", 4)]
  }),
  dish({
    id: "fish_tacos_cabbage",
    zh: "墨西哥鱼肉玉米饼卷",
    en: "Fish tacos with red cabbage",
    sum: "罗非鱼片抹香料煎熟撕块，配紫甘蓝丝和番茄卷进玉米饼",
    sumEn: "Tilapia rubbed with spice and pan-fried, flaked and rolled in a tortilla with red cabbage and tomato.",
    taste: "罗非鱼抹香料煎熟，味淡肉嫩，紫甘蓝脆，番茄和青柠清爽，用玉米饼卷着吃。",
    tasteEn: "Lightly spiced, mild and tender tilapia with crisp red cabbage, tomato and lime, rolled in corn tortillas.",
    c: "mexican",
    m: "pan_fry",
    t: [12, 15],
    staples: ["corn_tortilla", BROWN],
    i: [pr("frozen_tilapia_fillet", 135), ve("red_cabbage", 110), ve("tomato", 80), se("lime", 10), se("taco_seasoning", 1.5), co("canola_oil", 3)]
  }),
  dish({
    id: "chicken_burrito_bowl",
    zh: "鸡肉玉米饭碗",
    en: "Chicken and corn burrito bowl",
    sum: "即食鸡胸肉、毛豆、玉米粒、番茄、生菜摆在饭上，挤青柠汁",
    sumEn: "Ready-cooked chicken, edamame, corn, tomato and lettuce over rice, finished with lime.",
    taste: "清爽，青柠带酸，香料味淡，即食鸡肉紧实，毛豆和玉米粒有嚼劲，生菜番茄脆。",
    tasteEn: "Fresh and lime-tart with mild spice; firm ready-cooked chicken, chewy edamame and corn, crisp romaine and tomato.",
    c: "mexican",
    m: "assemble",
    eq: [],
    t: [8, 8],
    staples: [BROWN, RICE, "whole_wheat_tortilla"],
    i: [pr("ready_chicken_breast", 85), ve("frozen_edamame", 45), ve("frozen_corn", 50), ve("tomato", 60), ve("romaine", 60), ve("red_onion", 15), se("lime", 8), se("taco_seasoning", 1)]
  }),
  dish({
    id: "mexican_tofu_black_bean_bowl",
    zh: "墨西哥香料豆腐黑豆碗",
    en: "Mexican-spiced tofu and black bean bowl",
    sum: "北豆腐捏碎与黑豆、毛豆、彩椒加塔可调味粉焖煮 15 分钟",
    sumEn: "Crumbled firm tofu, black beans, edamame and peppers simmered 15 minutes with taco seasoning and lime.",
    taste: "塔可调味料的咸香微辣，青柠带酸，豆腐碎吸足味道，黑豆绵软，毛豆有嚼劲。",
    tasteEn: "Salty, mildly spicy taco seasoning with lime; crumbled tofu that takes up the flavour, soft black beans and chewy edamame.",
    c: "mexican",
    m: "stew",
    t: [10, 25],
    i: [pr("firm_tofu", 130), pr("canned_black_beans", 85), pr("frozen_edamame", 52), ve("red_bell_pepper", 50), ve("green_pepper", 40), ve("onion", 20), se("taco_seasoning", 4), se("lime", 8)],
    ways: [
      way("豆腐黑豆碗盖糙米饭配生菜", "Tofu bean bowl over brown rice with lettuce", BROWN, [ve("romaine", 100)]),
      way("豆腐黑豆碗卷玉米饼配紫甘蓝", "Tofu bean bowl in corn tortillas with red cabbage", "corn_tortilla", [ve("red_cabbage", 80), tp("lime", 8)]),
      way("豆腐黑豆碗配土豆和菠菜", "Tofu bean bowl on a microwaved potato with spinach", MICROWAVE_POTATO, [ve("frozen_spinach", 100)])
    ]
  })
];
var JAPANESE = [
  dish({
    id: "teriyaki_braised_chicken",
    zh: "照烧焖鸡胸",
    en: "Teriyaki braised chicken",
    sum: "鸡胸肉和洋葱加照烧酱，平底锅加盖焖 15 分钟，撒芝麻",
    sumEn: "Chicken breast and onion in teriyaki sauce, braised under a lid in a pan 15 minutes, sprinkled with sesame.",
    taste: "照烧酱的甜咸，洋葱出甜，芝麻带香，鸡胸肉嫩，酱汁稠亮。",
    tasteEn: "Sweet-salty teriyaki with sweet onion and sesame; tender breast in a thick glossy sauce.",
    c: "japanese",
    m: "braise",
    eq: ["stove"],
    t: [10, 25],
    i: [pr("chicken_breast", 108), ve("onion", 40), se("teriyaki_sauce", 12), tp("sesame_seeds", 2)],
    ways: [
      way("照烧鸡胸盖米饭配西兰花", "Teriyaki chicken over rice with broccoli", RICE, [ve("frozen_broccoli", 160)]),
      way("照烧鸡胸拌荞麦面配上海青", "Teriyaki chicken with soba and bok choy", SOBA, [ve("bok_choy", 160)]),
      way("照烧鸡胸盖糙米饭配南瓜毛豆", "Teriyaki chicken over brown rice with pumpkin and edamame", BROWN, [ve("pumpkin", 100), ve("frozen_edamame", 60)])
    ]
  }),
  dish({
    id: "nikujaga",
    zh: "土豆炖牛肉（肉じゃが）",
    en: "Nikujaga beef and potato simmer",
    sum: "牛肉片、土豆、洋葱、胡萝卜用酱油、味醂和高汤煮 25 分钟",
    sumEn: "Beef slices, potato, onion and carrot simmered 25 minutes in soy sauce, mirin and stock.",
    taste: "酱油和味醂的甜咸，味道淡口，土豆吸汤软糯，牛肉嫩，洋葱胡萝卜带甜，汤汁多。",
    tasteEn: "Gently sweet-salty from soy sauce and mirin; potato soaks up the broth, tender beef, sweet onion and carrot, plenty of liquid.",
    c: "japanese",
    m: "simmer",
    t: [15, 40],
    i: [pr("lean_beef", 110), st("potato", 100), ve("onion", 50), ve("carrot", 40), se("reduced_salt_soy_sauce", 4), se("mirin", 5), se("stock_paste", 2.5)],
    ways: [
      way("土豆炖牛肉盖米饭配四季豆", "Nikujaga over rice with green beans", RICE, [ve("frozen_green_beans", 130)]),
      way("土豆炖牛肉配上海青", "Nikujaga with bok choy", null, [ve("bok_choy", 140)]),
      way("土豆炖牛肉盖糙米饭配毛豆", "Nikujaga over brown rice with edamame", BROWN, [ve("frozen_edamame", 35), ve("bok_choy", 120)])
    ]
  }),
  dish({
    id: "gyudon_beef",
    zh: "牛丼（牛肉洋葱）",
    en: "Gyudon beef and onion simmer",
    sum: "牛肉片和洋葱用酱油、味醂和高汤小火煮 15 分钟",
    sumEn: "Beef slices and onion simmered 15 minutes in soy sauce, mirin and stock.",
    taste: "酱油和味醂的甜咸，有姜香，洋葱煮软出甜，牛肉片薄嫩，汤汁适合拌饭。",
    tasteEn: "Sweet-salty soy and mirin with ginger; onion cooked soft and sweet, thin tender beef, and a broth for spooning over rice.",
    c: "japanese",
    m: "simmer",
    t: [10, 25],
    i: [pr("beef_hotpot_slices", 110), ve("onion", 80), se("reduced_salt_soy_sauce", 4), se("mirin", 6), se("stock_paste", 2.5), se("ginger_paste", 2)],
    ways: [
      way("牛丼盖米饭配菠菜", "Gyudon over rice with spinach", RICE, [ve("frozen_spinach", 150)]),
      way("牛丼盖糙米饭配西兰花毛豆", "Gyudon over brown rice with broccoli and edamame", BROWN, [ve("frozen_broccoli", 120), ve("frozen_edamame", 35)]),
      way("牛丼拌荞麦面配胡萝卜", "Gyudon with soba and carrot", SOBA, [ve("carrot", 80), ve("bok_choy", 80)])
    ]
  }),
  dish({
    id: "miso_pork_mushroom_stew",
    zh: "味噌猪肉蘑菇煲",
    en: "Miso pork and mushroom stew",
    sum: "猪腿肉片与白蘑菇、洋葱用味噌、味醂和高汤焖 20 分钟",
    sumEn: "Pork slices with mushroom and onion, braised 20 minutes in miso, mirin and stock.",
    taste: "味噌的咸鲜和发酵香，味醂带一点甜，蘑菇出鲜，猪肉软，汤汁清。",
    tasteEn: "Savoury, fermented miso with a touch of mirin sweetness and mushroom depth; soft pork in a clear broth.",
    c: "japanese",
    m: "braise",
    t: [12, 35],
    i: [pr("lean_pork_leg", 120), ve("button_mushroom", 90), ve("onion", 30), se("miso", 8), se("mirin", 3), se("ginger_paste", 2), se("stock_paste", 2)],
    ways: [
      way("味噌猪肉煲盖米饭配上海青", "Miso pork over rice with bok choy", RICE, [ve("bok_choy", 125)]),
      way("味噌猪肉煲盖糙米饭配西兰花", "Miso pork over brown rice with broccoli", BROWN, [ve("frozen_broccoli", 140)]),
      way("味噌猪肉煲拌荞麦面配四季豆", "Miso pork with soba and green beans", SOBA, [ve("frozen_green_beans", 140)])
    ]
  }),
  dish({
    id: "japanese_chicken_curry",
    zh: "日式咖喱鸡",
    en: "Japanese chicken curry",
    sum: "鸡胸肉块、土豆、胡萝卜、洋葱加高汤煮软，溶入咖喱块",
    sumEn: "Chicken cubes, potato, carrot and onion simmered in stock until soft, then thickened with curry roux.",
    taste: "咖喱块的香料味，偏咸甜，辣度看所用的咖喱块，土豆软粉，鸡胸偏淡，汤汁稠。",
    tasteEn: "Curry roux spice, salty-sweet, with heat depending on the roux; soft floury potato, mild breast and a thick sauce.",
    c: "japanese",
    m: "stew",
    t: [15, 40],
    i: [pr("chicken_breast", 100), st("potato", 60), ve("carrot", 50), ve("onion", 50), se("curry_roux", 8), se("stock_paste", 2)],
    ways: [
      way("咖喱鸡盖米饭配南瓜", "Curry chicken over rice with pumpkin", RICE, [ve("pumpkin", 110)]),
      way("咖喱鸡盖糙米饭配西兰花", "Curry chicken over brown rice with broccoli", BROWN, [ve("frozen_broccoli", 140)]),
      way("咖喱鸡拌荞麦面配上海青", "Curry chicken with soba and bok choy", SOBA, [ve("bok_choy", 125)])
    ]
  }),
  dish({
    id: "soy_mirin_chicken_dice",
    zh: "酱油味醂煮鸡腿丁",
    en: "Soy and mirin simmered chicken thigh",
    sum: "鸡腿肉丁加洋葱、酱油、味醂和姜，煮到收汁",
    sumEn: "Diced chicken thigh with onion, soy sauce, mirin and ginger, cooked down until the liquid is gone.",
    taste: "酱油和味醂的甜咸，有姜香，煮到收汁，鸡腿丁嫩，酱汁浓而少。",
    tasteEn: "Sweet-salty soy and mirin with ginger, cooked down to a glaze; tender thigh dice in a concentrated, small amount of sauce.",
    c: "japanese",
    m: "simmer",
    t: [12, 20],
    i: [pr("chicken_thigh", 140), ve("onion", 30), se("reduced_salt_soy_sauce", 5), se("mirin", 5), se("ginger_paste", 3)],
    ways: [
      way("酱油鸡腿丁盖米饭配西兰花", "Soy chicken over rice with broccoli", RICE, [ve("frozen_broccoli", 160)]),
      way("酱油鸡腿丁盖糙米饭配菠菜毛豆", "Soy chicken over brown rice with spinach and edamame", BROWN, [ve("frozen_spinach", 110), ve("frozen_edamame", 50)]),
      way("酱油鸡腿丁拌荞麦面配上海青", "Soy chicken with soba and bok choy", SOBA, [ve("bok_choy", 160), tp("sesame_seeds", 3)])
    ]
  }),
  dish({
    id: "miso_salmon_spinach",
    zh: "味噌煎三文鱼配菠菜",
    en: "Miso salmon with spinach",
    sum: "三文鱼抹味噌和味醂腌 10 分钟后煎熟，菠菜同锅炒软",
    sumEn: "Salmon marinated 10 minutes in miso and mirin, pan-fried, with spinach wilted in the same pan.",
    taste: "味噌和味醂腌过，咸鲜微甜，煎出焦边，三文鱼油润，菠菜炒软。",
    tasteEn: "Marinated in miso and mirin, salty-savoury and slightly sweet, with browned edges; rich salmon and wilted spinach.",
    c: "japanese",
    m: "pan_fry",
    t: [12, 18],
    staples: [RICE, BROWN, SOBA],
    i: [pr("salmon", 120), se("miso", 8), se("mirin", 3), ve("spinach", 180), co("canola_oil", 2)]
  }),
  dish({
    id: "mackerel_cucumber_rice_bowl",
    zh: "茄汁鲭鱼黄瓜饭碗",
    en: "Tomato mackerel and cucumber rice bowl",
    sum: "罐头茄汁鲭鱼和黄瓜片、紫甘蓝丝摆在饭上，淋醋撒芝麻，不用开火",
    sumEn: "Canned mackerel in tomato sauce over rice with cucumber and red cabbage, rice vinegar and sesame; no cooking.",
    taste: "茄汁鲭鱼酸甜咸鲜，鱼味明显，醋提酸，黄瓜和紫甘蓝脆，芝麻带香，冷着吃。",
    tasteEn: "Tomato-packed mackerel is sweet-tart and salty with a distinct fish flavour, lifted by vinegar; crisp cucumber and cabbage, sesame, eaten cold.",
    c: "japanese",
    m: "assemble",
    eq: [],
    t: [6, 6],
    staples: [RICE, BROWN, MILLET],
    i: [pr("canned_mackerel_tomato", 130), ve("cucumber", 60), ve("red_cabbage", 110), se("rice_vinegar", 4), tp("sesame_seeds", 3)]
  }),
  dish({
    id: "cold_soba_chicken",
    zh: "凉荞麦面鸡丝",
    en: "Cold soba with chicken and cucumber",
    sum: "荞麦面煮熟过凉水，拌鸡丝、毛豆、黄瓜、胡萝卜、紫甘蓝丝和海苔，淋酱油醋汁",
    sumEn: "Soba boiled and rinsed cold, tossed with shredded chicken, edamame, cucumber, carrot, red cabbage and nori in a soy-vinegar dressing.",
    taste: "凉面，酱油醋汁咸酸清爽，荞麦有谷物香，鸡丝、毛豆、黄瓜脆爽，香油和海苔提香。",
    tasteEn: "Cold noodles in a salty-sour soy and vinegar dressing; nutty soba, shredded chicken, edamame and crisp vegetables, with sesame oil and nori.",
    c: "japanese",
    m: "assemble",
    eq: [],
    t: [10, 10],
    staples: [SOBA],
    i: [pr("ready_chicken_breast", 90), ve("frozen_edamame", 50), ve("cucumber", 60), ve("carrot", 60), ve("red_cabbage", 60), ve("nori", 1), tp("sesame_seeds", 3), se("reduced_salt_soy_sauce", 4), se("rice_vinegar", 4), oi("sesame_oil", 2)]
  }),
  dish({
    id: "teriyaki_tofu_chicken_dice",
    zh: "照烧豆腐鸡丁",
    en: "Teriyaki tofu and chicken dice",
    sum: "鸡腿丁与北豆腐块煎上色，加彩椒、胡萝卜和照烧汁收汁，撒芝麻",
    sumEn: "Chicken thigh dice and firm tofu browned, then red pepper, carrot and teriyaki sauce reduced to a glaze, sprinkled with sesame.",
    taste: "照烧汁的甜咸，豆腐煎出略韧的外皮，鸡丁嫩，彩椒带甜，撒芝麻。",
    tasteEn: "Sweet-salty teriyaki; tofu with a browned, slightly firm skin, tender chicken, sweet bell pepper and sesame.",
    c: "japanese",
    m: "pan_fry",
    t: [12, 15],
    staples: [RICE, BROWN, SOBA],
    i: [pr("firm_tofu", 170), pr("chicken_thigh", 45), ve("red_bell_pepper", 125), ve("carrot", 50), se("teriyaki_sauce", 12), tp("sesame_seeds", 2), co("canola_oil", 3)]
  }),
  dish({
    id: "miso_tofu_chicken_pot",
    zh: "日式豆腐味噌鸡肉锅",
    en: "Japanese miso tofu and chicken pot",
    sum: "鸡腿肉块与白萝卜、胡萝卜、香菇煮 15 分钟，下北豆腐，化入味噌",
    sumEn: "Chicken thigh cubes simmered 15 minutes with daikon, carrot and shiitake, then firm tofu, with miso stirred in.",
    taste: "味噌汤一样的咸鲜，有姜香，白萝卜煮软清甜，豆腐嫩，香菇出鲜，汤多。",
    tasteEn: "Savoury like miso soup, with ginger; soft sweet radish, tender tofu and shiitake in plenty of broth.",
    c: "japanese",
    m: "simmer",
    t: [10, 30],
    i: [pr("firm_tofu", 150), pr("chicken_thigh", 50), ve("white_radish", 70), ve("carrot", 40), ve("shiitake", 30), se("miso", 9), se("ginger_paste", 2), oi("sesame_oil", 2)],
    ways: [
      way("味噌豆腐鸡肉锅盖米饭配上海青", "Miso tofu pot over rice with bok choy", RICE, [ve("bok_choy", 110)]),
      way("味噌豆腐鸡肉锅盖糙米饭配菠菜", "Miso tofu pot over brown rice with spinach", BROWN, [ve("frozen_spinach", 110)]),
      way("味噌豆腐鸡肉锅拌荞麦面配南瓜", "Miso tofu pot with soba and pumpkin", SOBA, [ve("pumpkin", 100)])
    ]
  })
];
var SOUTHEAST_ASIAN = [
  dish({
    id: "thai_red_curry_chicken",
    zh: "清汤红咖喱鸡（丛林咖喱）",
    en: "Thai jungle curry chicken",
    sum: "红咖喱酱炒香，加高汤、鸡胸肉块、西葫芦和彩椒煮 15 分钟，挤青柠",
    sumEn: "Red curry paste fried until fragrant, then chicken, zucchini and pepper simmered in stock 15 minutes, finished with lime.",
    taste: "红咖喱的辣和香料味，辣度中等，汤清不加椰奶，青柠带酸，鱼露点咸鲜，四季豆西葫芦脆嫩。",
    tasteEn: "Medium red curry heat and spice in a clear broth without coconut milk, with lime sourness, a little fish sauce and tender-crisp green beans and zucchini.",
    c: "southeast_asian",
    m: "stew",
    t: [12, 30],
    i: [pr("chicken_breast", 105), ve("zucchini", 60), ve("red_bell_pepper", 40), ve("green_beans", 40), se("stock_paste", 2), se("red_curry_paste", 6), se("fish_sauce", 0.5), se("curry_powder", 1), se("lime", 8)],
    ways: [
      way("红咖喱鸡盖米饭配上海青", "Red curry chicken over rice with bok choy", RICE, [ve("bok_choy", 100)]),
      way("红咖喱鸡盖糙米饭配西兰花", "Red curry chicken over brown rice with broccoli", BROWN, [ve("frozen_broccoli", 100)]),
      way("红咖喱鸡拌米粉配南瓜", "Red curry chicken with rice vermicelli and pumpkin", VERMICELLI, [ve("pumpkin", 100)])
    ]
  }),
  dish({
    id: "chicken_adobo",
    zh: "菲律宾酱油醋焖鸡（adobo）",
    en: "Chicken adobo",
    sum: "鸡腿肉与洋葱、酱油、米醋和蒜蓉酱一起焖 25 分钟",
    sumEn: "Chicken thighs with onion, soy sauce, rice vinegar and garlic, braised 25 minutes.",
    taste: "咸酸口，醋焖过后酸味变柔和，蒜香和黑胡椒明显，酱汁偏稀适合拌饭。",
    tasteEn: "Salty and tangy; the vinegar mellows as it braises, with clear garlic and black pepper, and a thin sauce that soaks into rice.",
    c: "southeast_asian",
    m: "braise",
    t: [10, 40],
    i: [pr("chicken_thigh", 120), ve("onion", 40), se("reduced_salt_soy_sauce", 6), se("rice_vinegar", 10), se("garlic_paste", 3), se("ground_black_pepper", 0.5)],
    ways: [
      way("酱油醋焖鸡盖米饭配四季豆", "Adobo over rice with green beans", RICE, [ve("frozen_green_beans", 160)]),
      way("酱油醋焖鸡盖糙米饭配番茄黄瓜", "Adobo over brown rice with tomato and cucumber", BROWN, [ve("tomato", 100), ve("cucumber", 60)]),
      way("酱油醋焖鸡拌米粉配上海青", "Adobo with rice vermicelli and bok choy", VERMICELLI, [ve("bok_choy", 160)])
    ]
  }),
  dish({
    id: "thai_beef_pumpkin_curry",
    zh: "泰式牛肉南瓜咖喱",
    en: "Thai beef and pumpkin curry",
    sum: "牛腱块和南瓜、洋葱加高汤和红咖喱酱，压力锅煮 40 分钟，南瓜压成泥",
    sumEn: "Beef shank cubes with pumpkin and onion in stock and red curry paste, pressure-cooked 40 minutes, the pumpkin mashed in for body.",
    taste: "红咖喱的辣不重，南瓜压成泥让汤汁稠而带甜，鱼露点咸鲜，牛腱软烂。",
    tasteEn: "Mild red curry heat; mashed pumpkin makes the sauce thick and sweet, fish sauce adds savouriness, and the shank is tender.",
    c: "southeast_asian",
    m: "pressure_cook",
    eq: ["pressure_cooker"],
    t: [12, 60],
    i: [pr("beef_shank_raw", 105), ve("pumpkin", 180), ve("onion", 30), se("stock_paste", 2.5), se("red_curry_paste", 5), se("fish_sauce", 1)],
    ways: [
      way("南瓜牛肉咖喱盖米饭配上海青", "Beef curry over rice with bok choy", RICE, [ve("bok_choy", 100)]),
      way("南瓜牛肉咖喱盖糙米饭配四季豆", "Beef curry over brown rice with green beans", BROWN, [ve("frozen_green_beans", 100)]),
      way("南瓜牛肉咖喱拌米粉配黄瓜", "Beef curry with rice vermicelli and cucumber", VERMICELLI, [ve("cucumber", 80)])
    ]
  }),
  dish({
    id: "bo_kho_beef",
    zh: "越南番茄炖牛腱（bò kho）",
    en: "Vietnamese spiced beef and tomato stew (bo kho)",
    sum: "牛腱块、胡萝卜、番茄碎加五香粉和鱼露，压力锅炖 40 分钟",
    sumEn: "Beef shank cubes, carrot and crushed tomato with five-spice and fish sauce, pressure-cooked 40 minutes.",
    taste: "番茄微酸，五香粉带暖香，鱼露咸鲜，牛腱软烂，胡萝卜带甜，汤汁红亮。",
    tasteEn: "A mild tomato tang with warm five-spice, fish-sauce saltiness, tender shank and sweet carrot in a red broth.",
    c: "southeast_asian",
    m: "pressure_cook",
    eq: ["pressure_cooker"],
    t: [12, 65],
    i: [pr("beef_shank_raw", 105), ve("carrot", 70), ve("crushed_tomatoes", 130), ve("onion", 40), se("five_spice_powder", 0.8), se("fish_sauce", 1), se("garlic_paste", 2), se("ginger_paste", 2), se("stock_paste", 2)],
    ways: [
      way("越南炖牛腱拌米粉配上海青", "Bo kho with rice vermicelli and bok choy", VERMICELLI, [ve("bok_choy", 125)]),
      way("越南炖牛腱盖米饭配四季豆", "Bo kho over rice with green beans", RICE, [ve("frozen_green_beans", 120)]),
      way("越南炖牛腱盖糙米饭配西兰花", "Bo kho over brown rice with broccoli", BROWN, [ve("frozen_broccoli", 130), tp("lime", 8)])
    ]
  }),
  dish({
    id: "dry_spice_braised_beef",
    zh: "干香料炖牛肉（rendang 风味）",
    en: "Rendang-style dry-spice braised beef",
    sum: "牛腱块加咖喱粉、肉桂、洋葱和少许高汤，压力锅压 40 分钟，开盖收干",
    sumEn: "Beef shank cubes with curry powder, cinnamon, onion and a little stock, pressure-cooked 40 minutes, then reduced uncovered until nearly dry.",
    taste: "咖喱粉、肉桂和孜然的干香料味，开盖收干后味道浓，酱油咸香，青柠提酸，牛腱软烂偏干。",
    tasteEn: "Dry spice from curry powder, cinnamon and cumin, concentrated by cooking down uncovered; salty soy, a lime lift and tender, fairly dry shank.",
    c: "southeast_asian",
    m: "pressure_cook",
    eq: ["pressure_cooker"],
    t: [12, 65],
    i: [pr("beef_shank_raw", 105), ve("onion", 60), se("stock_paste", 1.5), se("curry_powder", 3), se("ground_cinnamon", 0.3), se("ground_cumin", 1), se("garlic_paste", 2), se("ginger_paste", 2), se("reduced_salt_soy_sauce", 4), se("lime", 8)],
    ways: [
      way("干香料牛肉盖米饭配四季豆", "Dry-spice beef over rice with green beans", RICE, [ve("frozen_green_beans", 160)]),
      way("干香料牛肉盖糙米饭配上海青", "Dry-spice beef over brown rice with bok choy", BROWN, [ve("bok_choy", 160)]),
      way("干香料牛肉配蒸红薯和胡萝卜", "Dry-spice beef on sweet potato with carrot", SWEET_POTATO, [ve("carrot", 150)])
    ]
  }),
  dish({
    id: "tom_yum_chicken_soup",
    zh: "泰式酸辣鸡肉汤（tom yum 风味）",
    en: "Tom yum style chicken soup",
    sum: "鸡胸肉、蘑菇、番茄加高汤和红咖喱酱煮 15 分钟，加鱼露，挤足青柠",
    sumEn: "Chicken breast, mushroom and tomato simmered 15 minutes in a clear stock with red curry paste and fish sauce, finished with plenty of lime.",
    taste: "酸辣汤，青柠的酸明显，红咖喱酱和是拉差带辣，鱼露咸鲜，蘑菇和番茄清爽，汤清。",
    tasteEn: "A hot and sour soup with clear lime sourness, heat from red curry paste and sriracha, salty fish sauce, fresh mushrooms and tomato in a clear broth.",
    c: "southeast_asian",
    m: "simmer",
    t: [12, 30],
    i: [pr("chicken_breast", 100), ve("button_mushroom", 80), ve("tomato", 60), se("stock_paste", 2.5), se("red_curry_paste", 4), se("fish_sauce", 0.5), se("lime", 15), se("sriracha", 1)],
    ways: [
      way("酸辣鸡肉汤配米粉和上海青", "Tom yum soup with rice vermicelli and bok choy", VERMICELLI, [ve("bok_choy", 140)]),
      way("酸辣鸡肉汤泡饭配菠菜", "Tom yum soup over rice with spinach", RICE, [ve("frozen_spinach", 110)]),
      way("酸辣鸡肉汤泡糙米饭配西兰花", "Tom yum soup over brown rice with broccoli", BROWN, [ve("frozen_broccoli", 140)])
    ]
  }),
  dish({
    id: "thai_spicy_chicken_stirfry",
    zh: "泰式辣炒鸡腿丁",
    en: "Thai spicy diced chicken stir-fry",
    sum: "鸡腿肉丁与四季豆、彩椒、毛豆大火快炒，加蚝油、鱼露和是拉差辣酱",
    sumEn: "Diced chicken thigh stir-fried hot with green beans, pepper and edamame, seasoned with oyster sauce, fish sauce and sriracha.",
    taste: "咸辣微甜，蚝油、鱼露和是拉差的味道，鸡腿丁嫩，四季豆和彩椒脆，快炒带锅气。",
    tasteEn: "Salty, spicy and slightly sweet from oyster sauce, fish sauce and sriracha; tender chicken thigh and crisp green beans and pepper, stir-fried hot.",
    c: "southeast_asian",
    m: "stir_fry",
    t: [12, 15],
    staples: [RICE, BROWN, GRAINS],
    i: [pr("chicken_thigh", 120), ve("green_beans", 130), ve("red_bell_pepper", 60), ve("frozen_edamame", 40), se("oyster_sauce", 4), se("fish_sauce", 1.5), se("sriracha", 3), co("canola_oil", 3)]
  }),
  dish({
    id: "shrimp_rice_noodle_stirfry",
    zh: "虾仁毛豆炒米粉",
    en: "Shrimp and edamame rice noodle stir-fry",
    sum: "虾仁和毛豆、胡萝卜、上海青快炒，拌入泡软的米粉和甜辣酱，撒花生",
    sumEn: "Shrimp, edamame, carrot and bok choy stir-fried quickly, tossed with soaked rice noodles and sweet chili sauce, topped with peanuts.",
    taste: "甜辣酱的甜辣，鱼露咸鲜，青柠带酸，米粉软滑，虾弹牙，花生脆。",
    tasteEn: "Sweet and spicy chili sauce with salty fish sauce and lime; soft smooth noodles, springy shrimp and crunchy peanuts.",
    c: "southeast_asian",
    m: "stir_fry",
    t: [14, 18],
    staples: [VERMICELLI],
    i: [pr("white_shrimp", 100), ve("frozen_edamame", 50), ve("carrot", 80), ve("bok_choy", 70), se("sweet_chili_sauce", 8), se("fish_sauce", 1.5), se("lime", 10), tp("peanuts", 5), co("canola_oil", 4)]
  }),
  dish({
    id: "lime_steamed_basa",
    zh: "青柠蒸龙利鱼",
    en: "Lime-steamed basa with napa cabbage",
    sum: "龙利鱼和大白菜、上海青、蘑菇铺盘，淋青柠汁、鱼露和甜辣酱，蒸 10 分钟",
    sumEn: "Basa fillet on napa cabbage, bok choy and mushroom with lime, fish sauce and sweet chili sauce, steamed 10 minutes.",
    taste: "青柠的酸、鱼露的咸鲜和甜辣酱的甜辣，龙利鱼细嫩，白菜、上海青和蘑菇清淡出汁。",
    tasteEn: "Lime sourness, salty fish sauce and sweet-spicy chili sauce; delicate basa with light, juicy cabbage, bok choy and mushrooms.",
    c: "southeast_asian",
    m: "steam",
    eq: ["steamer"],
    t: [10, 20],
    staples: [RICE, BROWN, VERMICELLI],
    i: [pr("basa_fillet", 140), ve("napa_cabbage", 60), ve("button_mushroom", 30), ve("bok_choy", 120), se("lime", 15), se("fish_sauce", 3), se("sweet_chili_sauce", 6)]
  }),
  dish({
    id: "chicken_larb_lettuce",
    zh: "泰式青柠鸡丁生菜包（larb 风味）",
    en: "Larb-style diced chicken in lettuce",
    sum: "鸡胸肉切小丁炒熟，拌红洋葱、小番茄、青柠汁和鱼露，用生菜包着吃",
    sumEn: "Small diced chicken breast cooked through, tossed with red onion, cherry tomato, lime and fish sauce, eaten wrapped in lettuce.",
    taste: "青柠的酸和鱼露的咸鲜，是拉差带辣，鸡丁偏干，红洋葱和小番茄清爽，用生菜包着吃。",
    tasteEn: "Lime sourness and salty fish sauce with sriracha heat; fairly dry chicken, fresh red onion and cherry tomato, wrapped in lettuce.",
    c: "southeast_asian",
    m: "stir_fry",
    t: [12, 15],
    staples: [RICE, BROWN, GRAINS],
    i: [pr("chicken_breast", 120), ve("romaine", 120), ve("cucumber", 40), ve("cherry_tomato", 60), ve("red_onion", 20), se("lime", 15), se("fish_sauce", 2.5), se("sriracha", 3)]
  }),
  dish({
    id: "thai_sweet_chili_tofu_chicken",
    zh: "泰式甜辣豆腐鸡丁",
    en: "Thai sweet chili tofu and chicken",
    sum: "鸡腿丁与北豆腐块煎上色，加四季豆、彩椒，拌甜辣酱和鱼露",
    sumEn: "Chicken thigh dice and firm tofu browned, tossed with green beans and pepper in sweet chili and fish sauce.",
    taste: "甜辣酱的甜辣，鱼露点咸鲜，甜味偏重，豆腐煎出略韧的外皮，鸡丁嫩，四季豆和彩椒脆。",
    tasteEn: "Sweet-spicy chili sauce with a little fish sauce, on the sweet side; pan-browned tofu, tender chicken, crisp green beans and pepper.",
    c: "southeast_asian",
    m: "stir_fry",
    t: [13, 15],
    staples: [RICE, BROWN, VERMICELLI],
    i: [pr("firm_tofu", 170), pr("chicken_thigh", 46), ve("green_beans", 110), ve("red_bell_pepper", 60), se("sweet_chili_sauce", 12), se("fish_sauce", 1.5), co("canola_oil", 3)]
  })
];
var MAINS = [...AMERICAN, ...MEDITERRANEAN, ...ITALIAN, ...CHINESE, ...MEXICAN, ...JAPANESE, ...SOUTHEAST_ASIAN];
var fin = (equipment, minutes, act, actEn, steps, stepsEn) => ({
  equipment,
  minutes,
  act,
  actEn,
  steps,
  stepsEn
});
var WATER_MW = "加一勺水，盖上微波高火";
var FINISH = {
  steamed_broccoli_lemon: [
    fin(["steamer"], 5, "蒸西兰花", "steam the broccoli", ["冷冻西兰花直接上锅大火蒸 5 分钟", "淋柠檬汁和橄榄油，撒一点盐"], ["steam the frozen broccoli over high heat for 5 minutes, no thawing", "dress with lemon juice, olive oil and a pinch of salt"]),
    fin(["microwave"], 4, "微波西兰花", "microwave the broccoli", [`冷冻西兰花${WATER_MW} 4 分钟`, "沥干，淋柠檬汁和橄榄油，撒一点盐"], ["microwave the frozen broccoli with a spoon of water, covered, on high for 4 minutes", "drain and dress with lemon juice, olive oil and a pinch of salt"])
  ],
  garlic_bok_choy: [
    fin(["stove"], 4, "炒上海青", "stir-fry the bok choy", ["上海青洗净切段", "锅里放{oil}，大火炒 3 到 4 分钟", "加蒜蓉酱和一点盐炒匀"], ["wash the bok choy and cut it into pieces", "stir-fry in {oil} over high heat for 3 to 4 minutes", "stir in the garlic paste and a pinch of salt"])
  ],
  oyster_broccoli: [
    fin(["stove"], 3, "焯西兰花", "blanch the broccoli", ["锅里水烧开，冷冻西兰花下锅焯 2 到 3 分钟", "捞出沥干，淋蚝油和香油"], ["blanch the frozen broccoli in boiling water for 2 to 3 minutes", "drain and dress with the oyster sauce and sesame oil"]),
    fin(["microwave"], 4, "微波西兰花", "microwave the broccoli", [`冷冻西兰花${WATER_MW} 4 分钟`, "沥干，淋蚝油和香油"], ["microwave the frozen broccoli with a spoon of water, covered, on high for 4 minutes", "drain and dress with the oyster sauce and sesame oil"])
  ],
  goma_ae_spinach: [
    fin(["microwave"], 3, "微波菠菜", "microwave the spinach", ["冷冻菠菜盖上微波高火 3 分钟", "挤干水，拌芝麻酱和生抽"], ["microwave the frozen spinach, covered, on high for 3 minutes", "squeeze it dry and mix with the sesame paste and soy sauce"]),
    fin(["stove"], 2, "焯菠菜", "blanch the spinach", ["锅里水烧开，冷冻菠菜下锅煮 2 分钟", "捞出挤干水，拌芝麻酱和生抽"], ["cook the frozen spinach in boiling water for 2 minutes", "drain, squeeze it dry and mix with the sesame paste and soy sauce"])
  ],
  greek_cucumber_tomato_salad: [
    fin([], 5, "拌沙拉", "toss the salad", ["黄瓜、番茄切块，红洋葱切细丝", "撒牛至，淋橄榄油和柠檬汁拌匀"], ["cut the cucumber and tomato into chunks and the red onion into thin slices", "sprinkle with oregano and toss with olive oil and lemon juice"])
  ],
  steamed_pumpkin_soy: [
    fin(["steamer"], 10, "蒸南瓜", "steam the pumpkin", ["南瓜切块，上锅大火蒸 10 分钟到筷子能扎透", "拌酱油和香油"], ["cut the pumpkin into chunks and steam over high heat for 10 minutes, until a chopstick goes through", "toss with the soy sauce and sesame oil"]),
    fin(["microwave"], 6, "微波南瓜", "microwave the pumpkin", [`南瓜切块，${WATER_MW} 6 分钟到筷子能扎透`, "拌酱油和香油"], ["cut the pumpkin into chunks and microwave with a spoon of water, covered, on high for 6 minutes, until a chopstick goes through", "toss with the soy sauce and sesame oil"])
  ],
  fresh_salsa_salad: [
    fin([], 5, "切番茄碎", "make the salsa", ["番茄、红洋葱、黄瓜切小丁", "挤青柠汁，加一点盐拌匀"], ["dice the tomato, red onion and cucumber", "squeeze over the lime and mix in a pinch of salt"])
  ],
  sauteed_zucchini_lemon: [
    fin(["stove"], 5, "炒西葫芦", "sauté the zucchini", ["西葫芦切片", "锅里放{oil}，中火炒 4 到 5 分钟到软", "撒意式香草，挤柠檬汁，加一点盐"], ["slice the zucchini", "sauté in {oil} over medium heat for 4 to 5 minutes until soft", "finish with the Italian herbs, a squeeze of lemon and a pinch of salt"])
  ],
  lemon_green_beans_almond: [
    fin(["microwave"], 4, "微波四季豆", "microwave the green beans", [`冷冻四季豆${WATER_MW} 4 分钟，咬一根全软才算熟`, "拌柠檬汁和一点盐，撒杏仁"], ["microwave the frozen green beans with a spoon of water, covered, on high for 4 minutes; they are done when one bites soft all through", "toss with lemon juice and a pinch of salt and scatter the almonds"]),
    fin(["stove"], 5, "煮四季豆", "boil the green beans", ["锅里水烧开，冷冻四季豆煮 5 分钟到全软", "沥干，拌柠檬汁和一点盐，撒杏仁"], ["boil the frozen green beans for 5 minutes until soft all through", "drain, toss with lemon juice and a pinch of salt and scatter the almonds"])
  ],
  microwave_spinach_sesame: [
    fin(["microwave"], 4, "微波菠菜", "microwave the spinach", ["冷冻菠菜盖上微波高火 4 分钟", "挤干水，拌酱油和香油，撒芝麻"], ["microwave the frozen spinach, covered, on high for 4 minutes", "squeeze it dry, mix with the soy sauce and sesame oil and scatter the sesame seeds"]),
    fin(["stove"], 2, "焯菠菜", "blanch the spinach", ["锅里水烧开，冷冻菠菜下锅煮 2 分钟", "捞出挤干水，拌酱油和香油，撒芝麻"], ["cook the frozen spinach in boiling water for 2 minutes", "drain, squeeze it dry, mix with the soy sauce and sesame oil and scatter the sesame seeds"])
  ],
  quick_garlic_spinach: [
    fin(["stove"], 2, "炒菠菜", "stir-fry the spinach", ["菠菜洗净切段", "锅里放{oil}，大火炒 2 分钟到变软", "加蒜蓉酱和一点盐炒匀"], ["wash the spinach and cut it into lengths", "stir-fry in {oil} over high heat for 2 minutes until wilted", "stir in the garlic paste and a pinch of salt"])
  ],
  steamed_carrot_coins: [
    fin(["steamer"], 10, "蒸胡萝卜", "steam the carrot", ["胡萝卜切厚片，上锅蒸 10 分钟到筷子能扎透", "拌橄榄油、一点盐和黑胡椒"], ["cut the carrot into thick coins and steam for 10 minutes, until a chopstick goes through", "toss with olive oil, a pinch of salt and black pepper"]),
    fin(["microwave"], 5, "微波胡萝卜", "microwave the carrot", [`胡萝卜切厚片，${WATER_MW} 5 分钟`, "拌橄榄油、一点盐和黑胡椒"], ["cut the carrot into thick coins and microwave with a spoon of water, covered, on high for 5 minutes", "toss with olive oil, a pinch of salt and black pepper"])
  ],
  soy_green_beans_microwave: [
    fin(["microwave"], 4, "微波四季豆", "microwave the green beans", [`冷冻四季豆${WATER_MW} 4 分钟，咬一根全软才算熟`, "拌酱油和香油"], ["microwave the frozen green beans with a spoon of water, covered, on high for 4 minutes; they are done when one bites soft all through", "toss with the soy sauce and sesame oil"]),
    fin(["stove"], 5, "煮四季豆", "boil the green beans", ["锅里水烧开，冷冻四季豆煮 5 分钟到全软", "沥干，拌酱油和香油"], ["boil the frozen green beans for 5 minutes until soft all through", "drain and toss with the soy sauce and sesame oil"])
  ],
  tomato_cucumber_salad: [
    fin([], 4, "拌番茄黄瓜", "toss the tomato and cucumber", ["番茄和黄瓜切块", "拌橄榄油、米醋和一点盐"], ["cut the tomato and cucumber into chunks", "toss with olive oil, rice vinegar and a pinch of salt"])
  ],
  purple_cabbage_vinegar: [
    fin([], 5, "拌紫甘蓝", "toss the cabbage", ["紫甘蓝和胡萝卜切细丝", "拌米醋、橄榄油和一点盐"], ["shred the purple cabbage and carrot", "toss with rice vinegar, olive oil and a pinch of salt"])
  ],
  romaine_cherry_tomato_salad: [
    fin([], 4, "拌生菜沙拉", "toss the salad", ["生菜撕块，小番茄对半切", "拌橄榄油、柠檬汁和一点盐"], ["tear the lettuce and halve the cherry tomatoes", "toss with olive oil, lemon juice and a pinch of salt"])
  ],
  [RICE]: riceFinish("白米", "white rice", 40, [4, 30], 25),
  [BROWN]: riceFinish("糙米", "brown rice", 60, [22, 45], 50),
  [GRAINS]: riceFinish("杂粮米", "mixed grains", 50, [20, 45], 45),
  [MILLET]: riceFinish("小米", "millet", 35, [10, 30], 25),
  [QUINOA]: [
    fin(["stove"], 15, "煮藜麦", "cook the quinoa", ["藜麦冲洗，加两倍的水煮开", "盖上盖子小火煮 15 分钟到水吸干"], ["rinse the quinoa and bring it to a boil in twice its volume of water", "cover and simmer on low for 15 minutes until the water is absorbed"])
  ],
  [PASTA]: pastaFinish("意面", "pasta"),
  [WW_PASTA]: pastaFinish("全麦意面", "whole-wheat pasta"),
  [SOBA]: [
    fin(["stove"], 6, "煮荞麦面", "boil the soba", ["一锅水烧开，荞麦面下锅煮到软", "捞出过凉水，沥干"], ["bring a pot of water to a boil and cook the soba until tender", "rinse under cold water and drain"])
  ],
  [VERMICELLI]: [
    fin(["kettle"], 10, "泡米粉", "soak the vermicelli", ["烧一壶开水浇在米粉上，泡 10 分钟到软", "沥干"], ["pour boiling water from the kettle over the vermicelli and soak for 10 minutes until soft", "drain"]),
    fin(["stove"], 10, "泡米粉", "soak the vermicelli", ["锅里水烧开后关火，放米粉泡 10 分钟到软", "沥干"], ["bring a pot of water to a boil, take it off the heat and soak the vermicelli for 10 minutes until soft", "drain"])
  ],
  [SWEET_POTATO]: [
    fin(["steamer"], 25, "蒸红薯", "steam the sweet potato", ["红薯洗净，连皮上锅蒸 25 分钟到筷子能扎透"], ["wash the sweet potato and steam it in its skin for 25 minutes, until a chopstick goes through"]),
    fin(["microwave"], 8, "微波红薯", "microwave the sweet potato", ["红薯洗净，用叉子扎几个孔", "微波高火 8 分钟，中途翻一面，到筷子能扎透"], ["wash the sweet potato and prick it a few times with a fork", "microwave on high for 8 minutes, turning it halfway, until a chopstick goes through"])
  ],
  [MICROWAVE_POTATO]: [
    fin(["microwave"], 8, "微波土豆", "microwave the potato", ["土豆洗净，用叉子扎几个孔", "微波高火 8 分钟，中途翻一面，到筷子能扎透"], ["wash the potato and prick it a few times with a fork", "microwave on high for 8 minutes, turning it halfway, until a chopstick goes through"])
  ],
  [BABY_POTATOES]: [
    fin(["steamer"], 20, "蒸小土豆", "steam the baby potatoes", ["小土豆洗净，上锅蒸 20 分钟到筷子能扎透", "拌橄榄油、烟熏红椒粉和一点盐"], ["wash the baby potatoes and steam them for 20 minutes, until a chopstick goes through", "toss with olive oil, smoked paprika and a pinch of salt"]),
    fin(["stove"], 20, "煮小土豆", "boil the baby potatoes", ["小土豆冷水下锅，煮开后再煮 15 分钟到筷子能扎透", "沥干，拌橄榄油、烟熏红椒粉和一点盐"], ["put the baby potatoes in cold water, bring to a boil and simmer 15 minutes, until a chopstick goes through", "drain and toss with olive oil, smoked paprika and a pinch of salt"])
  ],
  [CORN]: [
    fin(["steamer"], 20, "蒸玉米", "steam the corn", ["糯玉米上锅蒸 20 分钟"], ["steam the corn cobs for 20 minutes"]),
    fin(["stove"], 15, "煮玉米", "boil the corn", ["糯玉米放进开水锅里煮 15 分钟"], ["boil the corn cobs for 15 minutes"])
  ]
};
function riceFinish(zh, en, cooker, pressure, stove) {
  return [
    fin(["rice_cooker"], cooker, `煮${zh}`, `cook the ${en}`, [`${zh}淘洗后加水，电饭锅按煮饭键`, "跳到保温后再焖 10 分钟"], [`rinse the ${en}, add water and start the rice cooker`, "leave it 10 minutes after it switches to warm"]),
    fin(["pressure_cooker"], pressure[1], `煮${zh}`, `cook the ${en}`, [`${zh}淘洗后加水，压力锅高压 ${pressure[0]} 分钟`, "自然泄压 10 分钟"], [`rinse the ${en}, add water and cook at high pressure for ${pressure[0]} minutes`, "let the pressure drop on its own for 10 minutes"]),
    fin(["stove"], stove + 10, `煮${zh}`, `cook the ${en}`, [`${zh}淘洗后加水煮开`, `盖上盖子小火煮 ${stove} 分钟，关火焖 10 分钟`], [`rinse the ${en}, add water and bring to a boil`, `cover and simmer on low for ${stove} minutes, then leave covered off the heat for 10 minutes`])
  ];
}
function pastaFinish(zh, en) {
  return [
    fin(["stove"], 10, `煮${zh}`, `boil the ${en}`, ["一锅水烧开，加一点盐", `${zh}下锅煮 10 分钟，捞出沥干`], ["bring a pot of water to a boil with a pinch of salt", `cook the ${en} for 10 minutes and drain`])
  ];
}
var withFinish = (d) => {
  const finish = FINISH[d.id];
  return finish ? { ...d, finish } : d;
};
var SEED_DISHES = [...MAINS, ...SIDES.map(withFinish), ...STAPLES.map(withFinish), ...BREAKFASTS];

// src/cooking/dishes/user-dishes.ts
var DISHES_VERSION = 1;
var SEED_IDS = new Set(SEED_DISHES.map((d) => d.id));
function isDish(raw) {
  return isObject(raw) && typeof raw.id === "string" && typeof raw.name === "string" && typeof raw.nameEn === "string" && DISH_ROLES.includes(raw.role) && Array.isArray(raw.ingredients) && Array.isArray(raw.equipment) && Array.isArray(raw.staples);
}
function dishesPath(root = dataDir()) {
  return join3(cookingDir(root), "dishes.json");
}
function parseUserDishFile(raw) {
  if (!isObject(raw))
    return null;
  const dishes = {};
  if (isObject(raw.dishes)) {
    for (const [id, dish2] of Object.entries(raw.dishes)) {
      if (!isDish(dish2) || dish2.id !== id || SEED_IDS.has(id))
        continue;
      dishes[id] = { ...dish2, origin: "user" };
    }
  }
  return { dishes };
}
function writeUserDish(current, dish2, now) {
  const id = dish2.id.trim();
  if (!id)
    return { ok: false, problems: ["the dish needs an id"] };
  if (SEED_IDS.has(id)) {
    return { ok: false, problems: [`${id} is a seed dish; give the user dish an id of its own`] };
  }
  const stored = { ...dish2, id, origin: "user", createdAt: current[id]?.createdAt ?? now };
  const others = Object.values(current).filter((d) => d.id !== id);
  const stapleDishIds = new Set([...SEED_DISHES, ...others, stored].filter((d) => d.role === "staple").map((d) => d.id));
  const check = checkDish(stored, { stapleDishIds });
  if (!check.ok)
    return { ok: false, problems: check.failures.map((f) => `${id}: ${f.message}`) };
  return { ok: true, dishes: { ...current, [id]: stored }, dish: stored };
}
function removeUserDish(current, id) {
  if (SEED_IDS.has(id)) {
    return { ok: false, problems: [`${id} is a seed dish; only user dishes can be removed`] };
  }
  if (!current[id])
    return { ok: false, problems: [`no user dish with id "${id}"`] };
  const { [id]: _gone, ...rest } = current;
  return { ok: true, dishes: rest };
}
var held = [];
function libraryDishes() {
  return held.length ? [...SEED_DISHES, ...held] : SEED_DISHES;
}
function holdUserDishes(dishes) {
  held = [...dishes];
}
async function loadUserDishes(root = dataDir()) {
  const raw = await readJsonFile(dishesPath(root));
  const parsed = parseUserDishFile(raw) ?? { dishes: {} };
  holdUserDishes(Object.values(parsed.dishes));
  return parsed;
}
async function saveUserDish(dish2, root = dataDir(), now = Date.now()) {
  const current = await loadUserDishes(root);
  const out = writeUserDish(current.dishes, dish2, new Date(now).toISOString());
  if (!out.ok)
    return out;
  await writeJsonAtomic(dishesPath(root), { version: DISHES_VERSION, dishes: out.dishes });
  holdUserDishes(Object.values(out.dishes));
  return out;
}
async function deleteUserDish(id, root = dataDir()) {
  const current = await loadUserDishes(root);
  const out = removeUserDish(current.dishes, id);
  if (!out.ok)
    return out;
  await writeJsonAtomic(dishesPath(root), { version: DISHES_VERSION, dishes: out.dishes });
  holdUserDishes(Object.values(out.dishes));
  return out;
}

// src/cooking/dishes/house-oil.ts
var PRESSED_FROM = {
  peanut_oil: ["peanuts"],
  canola_oil: [],
  olive_oil: []
};
function oilRefused(oil, dislikes) {
  return [oil, ...PRESSED_FROM[oil]].some((id) => {
    const food = foodById(id);
    return !!food && !foodAllowed(food, dislikes);
  });
}
function houseOil(profile) {
  const oil = profile.cookingOil;
  if (!oil || !foodById(oil))
    return null;
  if (profile.unavailable?.includes(oil) || oilRefused(oil, profile.dislikes))
    return null;
  return oil;
}
var lines = (ls, oil) => ls.map((l) => l.cookingOil && l.food !== oil ? { ...l, food: oil } : l);
function withHouseOil(dish2, oil) {
  if (!oil)
    return dish2;
  const touches = (ls) => ls.some((l) => l.cookingOil && l.food !== oil);
  if (!touches(dish2.ingredients) && !(dish2.ways ?? []).some((w) => touches(w.addOns)))
    return dish2;
  return {
    ...dish2,
    ingredients: lines(dish2.ingredients, oil),
    ...dish2.ways ? { ways: dish2.ways.map((w) => ({ ...w, addOns: lines(w.addOns, oil) })) } : {}
  };
}

// src/cooking/dishes/swap.ts
function swapCandidates(foodId) {
  const group = swapGroupById(foodById(foodId)?.swapGroup ?? "");
  if (!group)
    return [];
  const at = group.tiers.findIndex((t2) => t2.includes(foodId));
  const order = [...group.tiers.slice(at), ...group.tiers.slice(0, at)];
  return order.flat().filter((id) => id !== foodId);
}
function basisFor(line2, groupBasis) {
  if (line2.role === "protein")
    return "protein";
  if (line2.role === "staple")
    return "kcal";
  if (line2.role === "veg")
    return "weight";
  return groupBasis;
}
function rescale(grams, from, to, basis) {
  if (basis === "protein" && to.protein > 0)
    return grams * from.protein / to.protein;
  if (basis === "kcal" && to.kcal > 0)
    return grams * from.kcal / to.kcal;
  return grams;
}
function shortZh(food) {
  return food.zh.replace(/（[^）]*）$/, "").replace(/罐头$/, "");
}
function renamed(text, from, to, en) {
  if (en) {
    if (!from.en || !to.en || from.en === to.en)
      return text;
    return text.replace(new RegExp(from.en.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"), to.en);
  }
  for (const name of [shortZh(from), ...from.aliases]) {
    if (name && text.includes(name))
      return text.replace(name, shortZh(to));
  }
  return text;
}
function swapFood(dish2, fromId, toId) {
  const from = foodById(fromId);
  const to = foodById(toId);
  if (!from || !to)
    return dish2;
  const groupBasis = swapGroupById(from.swapGroup ?? "")?.basis ?? "weight";
  const lines2 = (ls) => ls.map((l) => l.food === fromId ? { ...l, food: toId, grams: rescale(l.grams, from, to, basisFor(l, groupBasis)) } : { ...l });
  return {
    ...dish2,
    name: renamed(dish2.name, from, to, false),
    nameEn: renamed(dish2.nameEn, from, to, true),
    staples: dish2.staples.map((s) => s === fromId ? toId : s),
    ingredients: lines2(dish2.ingredients),
    ...dish2.ways ? {
      ways: dish2.ways.map((w) => ({
        ...w,
        name: renamed(w.name, from, to, false),
        nameEn: renamed(w.nameEn, from, to, true),
        staple: w.staple === fromId ? toId : w.staple,
        addOns: lines2(w.addOns)
      }))
    } : {}
  };
}
function dishFoods(dish2) {
  const ids = [
    ...dish2.ingredients.map((l) => l.food),
    ...dish2.staples,
    ...(dish2.ways ?? []).flatMap((w) => [...w.addOns.map((l) => l.food), ...w.staple ? [w.staple] : []])
  ];
  return [...new Set(ids)].filter((id) => foodById(id));
}
function swapUnavailable(dish2, blocked, opts = {}, swapOut = blocked) {
  let current = dish2;
  const swaps = [];
  for (const food of dishFoods(dish2).filter(swapOut)) {
    const candidates = swapCandidates(food).filter((id) => !blocked(id));
    if (!foodById(food)?.swapGroup)
      return { ok: false, food, reason: "no_group" };
    const next = candidates.map((to2) => ({ to: to2, dish: swapFood(current, food, to2) })).find((c) => checkDish(c.dish, opts).ok);
    if (!next)
      return { ok: false, food, reason: "no_member" };
    current = next.dish;
    const to = foodById(next.to);
    swaps.push({ from: food, to: next.to, soak: to?.category === "pantry" && /_dry$/.test(next.to) && to.roles.includes("protein") });
  }
  return { ok: true, dish: current, swaps };
}

// src/cooking/planner/library.ts
var EQUIPMENT_WORDS = [
  ["oven", /(?<!microwave |dutch )oven|烤箱/],
  ["air_fryer", /air ?fryer|空气炸锅|空气锅/],
  ["rice_cooker", /rice ?cooker|电饭煲|电饭锅/],
  ["pressure_cooker", /pressure ?cooker|instant ?pot|multi ?cooker|压力锅|高压锅/],
  ["slow_cooker", /slow ?cooker|crock ?pot|慢炖锅|电炖锅/],
  ["steamer", /steam|蒸/],
  ["microwave", /microwave|微波/],
  ["kettle", /kettle|水壶/],
  ["soy_milk_maker", /soy ?milk|soymilk|豆浆机/],
  ["toaster", /toaster|烤面包机|多士炉/]
];
function equipmentNamed(entry) {
  const text = entry.toLowerCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  if (EQUIPMENT.includes(entry))
    return [entry];
  return EQUIPMENT_WORDS.filter(([, re]) => re.test(text)).map(([id]) => id);
}
function kitchenOf(profile) {
  return new Set([...DEFAULT_KITCHEN, ...profile.kitchen.flatMap(equipmentNamed)]);
}
function fitKitchen(dish2, kitchen) {
  const fits = (eq) => eq.every((e) => kitchen.has(e));
  if (fits(dish2.equipment))
    return dish2;
  const route2 = dish2.routes?.find((r) => fits(r.equipment));
  if (!route2)
    return dish2;
  return {
    ...dish2,
    equipment: [...route2.equipment],
    activeMin: route2.activeMin,
    totalMin: route2.totalMin,
    summary: route2.summary,
    summaryEn: route2.summaryEn
  };
}
function planLibrary(profile, dishes = libraryDishes()) {
  const byId = new Map(dishes.map((d) => [d.id, d]));
  const unavailable = new Set(profile.unavailable ?? []);
  const disliked = (id) => {
    const f = foodById(id);
    return f ? !foodAllowed(f, profile.dislikes) : false;
  };
  const foodBlocked = (id) => unavailable.has(id) || disliked(id);
  const stapleDishIds = new Set(dishes.filter((d) => d.role === "staple").map((d) => d.id));
  const resolved = new Map;
  const oil = houseOil(profile);
  const kitchen = kitchenOf(profile);
  const wayBlock = (w) => {
    const hated = [...w.addOns.map((l) => l.food), ...w.staple ? [w.staple] : []].find(disliked);
    if (hated)
      return { food: hated, reason: "dislike" };
    return w.staple && stapleDishIds.has(w.staple) ? resolve2(w.staple).block : null;
  };
  const resolve2 = (id) => {
    const hit = resolved.get(id);
    if (hit)
      return hit;
    const raw = byId.get(id);
    let out = { block: null, swaps: [], ways: [] };
    if (raw) {
      const stored = withHouseOil(raw, oil);
      const ways = (stored.ways ?? []).map(wayBlock);
      const hated = [...stored.ingredients.map((l) => l.food), ...stored.staples].find(disliked);
      if (hated)
        out = { block: { food: hated, reason: "dislike" }, swaps: [], ways };
      else if (ways.length && ways.every(Boolean))
        out = { block: ways[0] ?? null, swaps: [], ways };
      else {
        const r = swapUnavailable(stored, foodBlocked, { stapleDishIds }, (f) => unavailable.has(f) && !disliked(f));
        out = r.ok ? { dish: fitKitchen(r.dish, kitchen), block: null, swaps: r.swaps, ways } : { block: { food: r.food, reason: "unavailable" }, swaps: [], ways };
      }
    }
    resolved.set(id, out);
    return out;
  };
  return {
    all: () => dishes,
    dish: (id) => resolve2(id).dish,
    stored: (id) => byId.get(id),
    blocked: (id) => resolve2(id).block,
    wayBlocked: (id, way2) => resolve2(id).ways[way2 - 1] ?? null,
    swaps: (id) => resolve2(id).swaps,
    foodBlocked,
    ...oil ? { houseOil: oil } : {},
    kitchen
  };
}

// src/cooking/planner/rice.ts
var SLOT_AT = { lunch: 0.5, dinner: 1.5 };
function stapleOf(draft, lib, day, slot) {
  const main = draftMeal(draft, day, slot)?.main;
  if (!main)
    return null;
  if (!isBatchMain(main))
    return main.staple ?? null;
  const batch = draft.batches.find((b) => b.id === main.batch);
  return lib.dish(batch?.dish ?? "")?.ways?.[main.way - 1]?.staple ?? null;
}
function isRiceStaple(lib, ref) {
  return !!ref && !!lib.stored(ref)?.equipment.includes("rice_cooker");
}
function riceMeals(draft, lib) {
  const out = [];
  for (const { day, slot } of draftMeals(draft)) {
    const staple = stapleOf(draft, lib, day, slot);
    if (isRiceStaple(lib, staple))
      out.push({ meal: { day, slot }, staple });
  }
  return out;
}
function sessionForMeal(sessions, meal) {
  const ordered = sortSessions(sessions);
  let chosen = null;
  for (const s of ordered) {
    const partAt = SESSION_PART_ORDER[s.part] ?? 9;
    if (meal.day > s.day || meal.day === s.day && SLOT_AT[meal.slot] > partAt) {
      chosen = s;
    }
  }
  return chosen;
}
function planRice(draft, lib) {
  const counts = new Map;
  for (const r of riceMeals(draft, lib))
    counts.set(r.staple, (counts.get(r.staple) ?? 0) + 1);
  let best = null;
  for (const [staple, n] of counts)
    if (best === null || n > (counts.get(best) ?? 0))
      best = staple;
  return best;
}
function planRiceBySession(draft, lib) {
  const out = new Map;
  const meals = riceMeals(draft, lib);
  if (!meals.length)
    return out;
  if (draft.sessions.length <= 1) {
    const single = planRice(draft, lib);
    if (single) {
      for (const { meal } of meals) {
        const key = sessionForMeal(draft.sessions, meal)?.id ?? "__pre__";
        if (!out.has(key))
          out.set(key, single);
      }
    }
    return out;
  }
  const countsByKey = new Map;
  for (const { meal, staple } of meals) {
    const key = sessionForMeal(draft.sessions, meal)?.id ?? "__pre__";
    const counts = countsByKey.get(key) ?? new Map;
    counts.set(staple, (counts.get(staple) ?? 0) + 1);
    countsByKey.set(key, counts);
  }
  for (const [key, counts] of countsByKey) {
    let best = null;
    for (const [staple, n] of counts)
      if (best === null || n > (counts.get(best) ?? 0))
        best = staple;
    if (best)
      out.set(key, best);
  }
  return out;
}

// src/cooking/nutrition/solve.ts
var STAPLE_KCAL_CAP = 400;
function rowNutrition(food, grams) {
  const k = grams / 100;
  return { kcal: food.kcal * k, protein: food.protein * k, fat: food.fat * k, carbs: food.carbs * k };
}
function mealCells(slot, target, totals2, produceG) {
  const main = slot !== "snack";
  return {
    protein: totals2.protein >= Math.min(target.protein * 0.9, main ? 20 : 8),
    produce: produceG >= (slot === "lunch" || slot === "dinner" ? 150 : 80),
    carbs: totals2.carbs >= (main ? 30 : 15)
  };
}

// src/cooking/plan/solve-week.ts
function targetsOf(charter, region) {
  if (!charter || charter.profile.consent === "no")
    return null;
  return computeTargets(charter.profile, region);
}
function dayTargetsOn(targets, profile, date) {
  return targetsForWeekday(targets, profile, isoWeekday(date));
}
function mealNumbers(meal, key, day) {
  if (meal.mode !== "make" || !meal.solved?.length)
    return null;
  const rows = [];
  const at = new Map;
  for (const s of meal.solved) {
    const food = foodById(s.foodId);
    if (!food)
      continue;
    const key2 = `${s.foodId}\x00${s.role}`;
    const i = at.get(key2);
    const grams = (i === undefined ? 0 : rows[i].grams) + s.grams;
    const row = { foodId: s.foodId, food, role: s.role, grams, ...rowNutrition(food, grams) };
    if (i === undefined) {
      at.set(key2, rows.length);
      rows.push(row);
    } else
      rows[i] = row;
  }
  const totals2 = sumNutrition(rows);
  const produceG = rows.filter((r) => isProduce(r.food)).reduce((s, r) => s + r.grams, 0);
  const target = day.meals[key];
  return { target, rows, totals: totals2, produceG, cells: mealCells(key, target, totals2, produceG) };
}
function sumNutrition(parts) {
  const out = { kcal: 0, protein: 0, fat: 0, carbs: 0 };
  for (const n of parts) {
    out.kcal += n.kcal;
    out.protein += n.protein;
    out.fat += n.fat;
    out.carbs += n.carbs;
  }
  return out;
}

// src/cooking/planner/solve.ts
var FAT_BUMP_STEP = 5;
var MAX_FAT_ROUNDS = 4;
var FAT_BUMP_FOOD = "olive_oil";
var POT_PACK_SNAP = 0.3;
var FRUIT_PORTION_G = 125;
var DAY_SODIUM_MG = 2000;
var DAY_PROTEIN_FLOOR = 0.9;
var STAPLE_REFERENCE_DAY_KCAL = 2000;
var PACK_TRIM_SHARE = 0.15;
var r12 = (n) => Math.round(n * 10) / 10;
var round5 = (n) => Math.round(n / 5) * 5;
var clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
function fruitPortionG(food) {
  const piece = food.piece?.grams;
  if (!piece)
    return FRUIT_PORTION_G;
  return piece * Math.max(1, Math.ceil(100 / piece));
}
function planDayTargets(targets, profile, startDate, days) {
  return Array.from({ length: days }, (_, i) => dayTargetsOn(targets, profile, addDays(startDate, i)));
}
function prepDayTargets(targets, profile, startDate) {
  return dayTargetsOn(targets, profile, addDays(startDate, -1));
}
function need(lib, id) {
  const d = lib.dish(id);
  if (!d)
    throw new Error(`Dish not in the library: ${id}`);
  return d;
}
var SODIUM_SCALE_STEP = 0.1;
var MAX_SODIUM_ROUNDS = 20;
function scaledMain(lines2, k) {
  const season = Math.sqrt(Math.max(1, k));
  return lines2.map((l) => ({ ...l, grams: l.grams * (l.role === "seasoning" ? season : k) }));
}
var tag = (lines2, source, dish2, k = 1) => lines2.map((l) => ({
  food: l.food,
  grams: r12(l.grams * k),
  role: l.role,
  ...l.ground ? { ground: true } : {},
  ...l.cookingOil ? { cookingOil: true } : {},
  source,
  ...dish2 ? { dish: dish2 } : {}
}));
function maxMainScale(dish2) {
  const ref = referenceServing(dish2);
  if (!ref)
    return 1;
  const caps = ref.ingredients.filter((l) => l.role === "protein" && l.grams > 0).map((l) => (foodById(l.food)?.maxG ?? Number.POSITIVE_INFINITY) / l.grams);
  return Math.max(1, Math.min(Number.POSITIVE_INFINITY, ...caps));
}
function potProteinRefG(dish2) {
  return (referenceServing(dish2)?.ingredients ?? []).filter((l) => l.role === "protein" && l.grams > 0).reduce((s, l) => s + l.grams, 0);
}
function potRawRange(dish2, meals, people = 1) {
  const ref = potProteinRefG(dish2) * meals * people;
  return { min: Math.ceil(ref - 0.000001), max: Math.floor(maxMainScale(dish2) * ref + 0.000001) };
}
function heldScale(dish2, rawG, meals, people) {
  const ref = potProteinRefG(dish2) * Math.max(1, meals) * Math.max(1, people);
  return ref > 0 ? rawG / ref : 1;
}
function mainOf(draft, lib, meal) {
  const main = meal.main;
  if (isBatchMain(main)) {
    const batch = draft.batches.find((b) => b.id === main.batch);
    const dish3 = need(lib, batch?.dish ?? "");
    const way2 = dish3.ways?.[main.way - 1];
    return { dish: dish3, addOns: way2?.addOns ?? [], staple: way2?.staple ?? null, batch: batch?.id };
  }
  const dish2 = need(lib, main.dish);
  return { dish: dish2, addOns: [], staple: main.staple ?? null, batch: undefined };
}
function mealStapleCapG(food, dayKcal) {
  const k = Math.max(1, dayKcal / STAPLE_REFERENCE_DAY_KCAL);
  return Math.max(food.minG, k * Math.min(food.maxG, STAPLE_KCAL_CAP / food.kcal * 100));
}
function stapleLines(lib, ref, kcal, dayKcal, boost = 1) {
  if (!ref)
    return [];
  const food = foodById(ref);
  if (food) {
    const g = clamp(kcal / food.kcal * 100 * boost, food.minG, mealStapleCapG(food, dayKcal));
    return [{ food: ref, grams: round5(g), role: "staple", source: "staple" }];
  }
  const dish2 = lib.dish(ref);
  const serving = dish2 && referenceServing(dish2);
  if (!dish2 || !serving)
    return [];
  const main = serving.ingredients.find((l) => l.role === "staple");
  const mainFood = main && foodById(main.food);
  let k = kcal / REFERENCE_TARGET.staple.value * boost;
  if (main && mainFood && main.grams > 0)
    k = clamp(k, mainFood.minG / main.grams, mealStapleCapG(mainFood, dayKcal) / main.grams);
  return tag(serving.ingredients, "staple", dish2.id, Math.max(0, k));
}
var BREAKFAST_UNITS = {
  low_fat_milk: { grams: 250, label: "杯" },
  whole_milk: { grams: 250, label: "杯" },
  soy_milk_unsweetened: { grams: 250, label: "杯" },
  whole_wheat_toast: { grams: 35, label: "片" },
  wholegrain_toast: { grams: 35, label: "片" },
  steamed_bun: { grams: 50, label: "半个" },
  whole_wheat_pita: { grams: 40, label: "个" },
  corn_tortilla: { grams: 30, label: "张" },
  oats: { grams: 30, label: "袋" }
};
function breakfastUnit(food) {
  return food.unit ?? BREAKFAST_UNITS[food.id] ?? null;
}
function growBreakfast(lines2, target, extraKcal = 0) {
  const out = lines2.map((l) => ({ ...l }));
  const kcalTarget = target.meals.breakfast.kcal + Math.max(0, extraKcal);
  const perKcal = DAY_SODIUM_MG / Math.max(1, target.kcal);
  const sodiumShare = kcalTarget * perKcal;
  const growable = out.map((l, i) => ({ l, i, food: foodById(l.food) })).filter((x) => (x.l.role === "staple" || x.l.role === "protein") && x.food && breakfastUnit(x.food)).sort((a, b) => a.l.role === b.l.role ? a.i - b.i : a.l.role === "staple" ? -1 : 1);
  const now = totals(out);
  let kcal = now.kcal;
  let sodium = now.sodium;
  for (let added = true;added; ) {
    added = false;
    for (const { l, i, food } of growable) {
      const unit = breakfastUnit(food)?.grams ?? 0;
      const step = food.kcal * unit / 100;
      const salt = (food.sodium ?? 0) * unit / 100;
      const cap = Math.min(2 * lines2[i].grams, food.maxG);
      if (l.grams + unit > cap + 0.000001 || Math.abs(kcal + step - kcalTarget) >= Math.abs(kcal - kcalTarget))
        continue;
      if (salt > step * perKcal && sodium + salt > sodiumShare)
        continue;
      l.grams += unit;
      kcal += step;
      sodium += salt;
      added = true;
    }
  }
  return out;
}
var SNACK_UNITS = [
  [
    { food: "low_fat_milk", grams: 250, label: "杯" },
    { food: "greek_yogurt", grams: 150, label: "杯" },
    { food: "plain_yogurt", grams: 150, label: "杯" },
    { food: "whole_milk", grams: 250, label: "杯" }
  ],
  [
    { food: "mixed_nuts", grams: 25, label: "小包" },
    { food: "almonds", grams: 25, label: "小包" },
    { food: "walnuts", grams: 25, label: "小包" },
    { food: "peanuts", grams: 25, label: "小包" }
  ]
];
function snackLines(lib, short, sodium) {
  const out = [];
  let left = short;
  let salt = sodium;
  for (const choices of SNACK_UNITS) {
    const pick = choices.map((c) => ({ ...c, f: foodById(c.food) })).find((c) => c.f && !lib.foodBlocked(c.food) && salt + (c.f.sodium ?? 0) * c.grams / 100 <= DAY_SODIUM_MG);
    if (!pick)
      continue;
    const kcal = pick.f.kcal * pick.grams / 100;
    if (Math.abs(left - kcal) >= Math.abs(left))
      continue;
    out.push({ food: pick.food, grams: pick.grams, role: pick.f.roles.includes("protein") ? "protein" : "topping", source: "snack" });
    left -= kcal;
    salt += (pick.f.sodium ?? 0) * pick.grams / 100;
  }
  return out;
}
var NO_FIT = { scale: new Map, extra: new Map };
var growable = (l) => (l.source === "side" || l.source === "addOn") && l.role === "veg";
function fitLines(fit, lines2, day, slot, mainsDone = true) {
  if (!fit.scale.size && !fit.extra.size)
    return lines2;
  const given = new Set;
  return lines2.map((l) => {
    let grams = l.grams;
    const k = fit.scale.get(l.food);
    if (k && !(mainsDone && l.source === "main"))
      grams = r12(grams * k);
    const extra = fit.extra.get(`${day}:${slot}:${l.food}`);
    if (extra && growable(l) && !given.has(l.food)) {
      given.add(l.food);
      grams = r12(grams + extra);
    }
    return grams === l.grams ? l : { ...l, grams };
  });
}
function packFit(days, prepDinner, draft, people, held2) {
  const fit = { scale: new Map, extra: new Map };
  for (const line2 of packList({ days: [...days], batches: [], ...prepDinner ? { prepDinner } : {} }, draft, people)) {
    const food = foodById(line2.food);
    if (!food || !leftoverChecked(food) || line2.buy.by !== "pack" || held2.has(food.id))
      continue;
    const bought = line2.buy.count * line2.buy.packG;
    if (bought <= line2.grams)
      continue;
    const fewer = bought - line2.buy.packG;
    if (fewer > 0 && line2.grams <= (1 + PACK_TRIM_SHARE) * fewer) {
      fit.scale.set(food.id, fewer / line2.grams);
      continue;
    }
    const spoils = line2.leftover?.spoilsDay ?? Number.POSITIVE_INFINITY;
    const rooms = [];
    for (const d of days) {
      if (d.day >= spoils)
        continue;
      for (const slot of MAIN_SLOTS) {
        const lines2 = d.meals[slot].lines;
        if (!lines2.some((l) => l.food === food.id && growable(l)))
          continue;
        const room = food.maxG - lines2.reduce((s, l) => s + (l.food === food.id ? l.grams : 0), 0);
        if (room > 0)
          rooms.push({ at: `${d.day}:${slot}:${food.id}`, room });
      }
    }
    const total = rooms.reduce((s, r) => s + r.room, 0);
    if (!total)
      continue;
    const give = Math.min((bought - line2.grams) / Math.max(1, people), total);
    for (const r of rooms)
      fit.extra.set(r.at, Math.floor(r.room * give * 10 / total) / 10);
  }
  return fit;
}
function solveDraft(draft, lib, targets, people = 1, prepTarget = targets[0]) {
  let fit = NO_FIT;
  const sides = (ids) => ids.flatMap((id) => {
    const s = referenceServing(need(lib, id));
    return s ? tag(s.ingredients, "side", id) : [];
  });
  const fixed = draft.days.map((d, i) => {
    const breakfast = need(lib, d.breakfast);
    const breakfastLines = growBreakfast(breakfast.ingredients, targets[i]);
    return {
      template: breakfast,
      breakfast: tag(breakfastLines, "breakfast", breakfast.id),
      fruit: d.fruit.flatMap((id) => {
        const f = foodById(id);
        return f ? [{ food: id, grams: fruitPortionG(f), role: "fruit", source: "fruit" }] : [];
      }),
      sides: { lunch: sides(d.lunch.sides), dinner: sides(d.dinner.sides) }
    };
  });
  const mainProtein = fixed.map((f, i) => {
    const around = totals([...f.breakfast, ...f.fruit, ...f.sides.lunch, ...f.sides.dinner]).protein;
    return Math.max(REFERENCE_TARGET.main.value, (targets[i].protein - around) / 2);
  });
  const prepSides = draft.prepDinner ? sides(draft.prepDinner.sides) : [];
  const prepProtein = prepTarget ? Math.max(REFERENCE_TARGET.main.value, prepTarget.meals.dinner.protein - totals(prepSides).protein) : REFERENCE_TARGET.main.value;
  const proteinOf = (day) => day === PREP_DAY ? prepProtein : mainProtein[day - 1];
  const meal = (day, slot) => `${day}:${slot}`;
  const unitOf = new Map;
  const scale = new Map;
  const held2 = new Set;
  const heldFoods = new Set;
  for (const b of draft.batches) {
    const dish2 = need(lib, b.dish);
    if (b.rawG !== undefined) {
      held2.add(b.id);
      scale.set(b.id, heldScale(dish2, b.rawG, b.meals.length, people));
      for (const l of referenceServing(dish2)?.ingredients ?? [])
        if (l.role === "protein")
          heldFoods.add(l.food);
    } else {
      const want = b.meals.reduce((s, m) => s + proteinOf(m.day), 0) / Math.max(1, b.meals.length);
      scale.set(b.id, clamp(want / REFERENCE_TARGET.main.value, 1, maxMainScale(dish2)));
    }
    for (const m of b.meals)
      unitOf.set(meal(m.day, m.slot), b.id);
  }
  const ownUnit = (day, slot, m) => {
    const at = meal(day, slot);
    if (unitOf.has(at))
      return;
    unitOf.set(at, at);
    scale.set(at, clamp(proteinOf(day) / REFERENCE_TARGET.main.value, 1, maxMainScale(mainOf(draft, lib, m).dish)));
  };
  draft.days.forEach((d, i) => {
    for (const slot of MAIN_SLOTS)
      ownUnit(i + 1, slot, d[slot]);
  });
  if (draft.prepDinner)
    ownUnit(PREP_DAY, "dinner", draft.prepDinner);
  const solveAll = () => {
    const mainAt = (day, slot, m) => {
      const main = mainOf(draft, lib, m);
      const serving = referenceServing(main.dish);
      const k = scale.get(unitOf.get(meal(day, slot)) ?? "") ?? 1;
      const lines2 = serving ? fitLines(fit, tag(scaledMain(serving.ingredients, k), "main", main.dish.id), day, slot, false) : [];
      return { ...main, lines: lines2 };
    };
    const mains = draft.days.map((d, i) => Object.fromEntries(MAIN_SLOTS.map((slot) => [slot, mainAt(i + 1, slot, d[slot])])));
    const prepMain = draft.prepDinner ? mainAt(PREP_DAY, "dinner", draft.prepDinner) : null;
    const linesAt2 = (m) => m.day === PREP_DAY ? prepMain?.lines ?? [] : mains[m.day - 1]?.[m.slot].lines ?? [];
    for (const b of draft.batches) {
      if (held2.has(b.id))
        continue;
      const meals = b.meals.map(linesAt2);
      const foods = new Set(meals.flat().filter((l) => l.role === "protein" && foodById(l.food)?.pack).map((l) => l.food));
      for (const food of foods) {
        const total = meals.flat().filter((l) => l.food === food).reduce((s, l) => s + l.grams, 0);
        const pack = foodById(food)?.pack?.grams ?? 0;
        const packs = Math.round(total / pack);
        if (packs < 1 || Math.abs(packs * pack - total) > POT_PACK_SNAP * total)
          continue;
        const ratio = packs * pack / total;
        for (const lines2 of meals)
          for (const l of lines2)
            if (l.food === food)
              l.grams = r12(l.grams * ratio);
      }
    }
    return { linesAt: linesAt2, days: solveDays(mains), prepDinner: prepMain && prepTarget ? solvePrepDinner(prepMain, prepTarget) : undefined };
  };
  const solvePrepDinner = (m, target) => {
    const base = fitLines(fit, [...m.lines, ...tag(m.addOns, "addOn", m.dish.id), ...prepSides], PREP_DAY, "dinner");
    const want = target.meals.dinner.kcal - totals(base).kcal;
    const lines2 = [...base, ...fitLines(fit, stapleLines(lib, m.staple, want, target.kcal), PREP_DAY, "dinner")];
    return { day: PREP_DAY, slot: "dinner", lines: lines2, totals: totals(lines2) };
  };
  const solveDays = (mains) => draft.days.map((_, i) => {
    const target = targets[i];
    const f = fixed[i];
    const solveDay2 = (bump2, boost2) => {
      const day = i + 1;
      const bf = fitLines(fit, f.breakfast, day, "breakfast");
      const left = target.kcal - totals([...bf, ...f.fruit]).kcal;
      const share = target.meals.lunch.kcal / Math.max(1, target.meals.lunch.kcal + target.meals.dinner.kcal);
      const parts = MAIN_SLOTS.map((slot) => {
        const m = mains[i][slot];
        const oil = bump2 > 0 ? [{ food: lib.houseOil ?? FAT_BUMP_FOOD, grams: bump2, role: "oil", source: "oil" }] : [];
        const base = fitLines(fit, [...m.lines, ...tag(m.addOns, "addOn", m.dish.id), ...f.sides[slot], ...oil], day, slot);
        return { slot, staple: m.staple, base, want: (slot === "lunch" ? share : 1 - share) * left - totals(base).kcal };
      });
      for (const p of parts) {
        const other = parts.find((o) => o !== p);
        if (!p.staple && p.want > 0 && other?.staple) {
          other.want += p.want;
          p.want = 0;
        }
      }
      const meals = Object.fromEntries(parts.map((p) => {
        const lines2 = [...p.base, ...fitLines(fit, stapleLines(lib, p.staple, p.want, target.kcal, boost2), day, p.slot)];
        return [p.slot, { day, slot: p.slot, lines: lines2, totals: totals(lines2) }];
      }));
      const rest = [...meals.lunch.lines, ...meals.dinner.lines, ...f.fruit];
      const sum = totals([...bf, ...rest]);
      const snack = snackLines(lib, target.kcal - sum.kcal, sum.sodium);
      let bfLines = bf;
      const now = totals([...bf, ...rest, ...snack]);
      if (now.kcal < target.kcal) {
        const grown = fitLines(fit, tag(growBreakfast(f.template.ingredients, target, target.kcal - now.kcal), "breakfast", f.template.id), day, "breakfast");
        const next = totals([...grown, ...rest, ...snack]);
        if (next.kcal > now.kcal && next.sodium <= Math.max(DAY_SODIUM_MG, now.sodium))
          bfLines = grown;
      }
      const breakfast = { day, slot: "breakfast", lines: bfLines, totals: totals(bfLines) };
      return { meals: { breakfast, ...meals }, snack, totals: totals([...bfLines, ...rest, ...snack]) };
    };
    let bump = 0;
    let boost = 1;
    let out = solveDay2(bump, boost);
    for (let round = 1;round < MAX_FAT_ROUNDS && out.totals.fat < target.fatFloor; round++) {
      bump += FAT_BUMP_STEP;
      out = solveDay2(bump, boost);
    }
    for (let step = 0;step < 10 && out.totals.carbs < target.carbFloor; step++) {
      boost += 0.1;
      out = solveDay2(bump, boost);
    }
    return { day: i + 1, target, meals: out.meals, fruit: f.fruit, snack: out.snack, totals: out.totals, fatBumpG: bump };
  });
  let solved = solveAll();
  const frozen = new Set;
  for (let round = 0;round < MAX_SODIUM_ROUNDS; round++) {
    const units = [...new Set(solved.days.filter((d) => d.totals.sodium > DAY_SODIUM_MG).flatMap((d) => MAIN_SLOTS.map((slot) => unitOf.get(meal(d.day, slot)) ?? "")))].filter((u) => !frozen.has(u) && !held2.has(u) && (scale.get(u) ?? 1) > 1);
    if (!units.length)
      break;
    for (const u of units) {
      const fed = new Set(draft.days.map((_, i) => i + 1).filter((day) => MAIN_SLOTS.some((slot) => unitOf.get(meal(day, slot)) === u)));
      if (!solved.days.some((d) => fed.has(d.day) && d.totals.sodium > DAY_SODIUM_MG))
        continue;
      const was = scale.get(u) ?? 1;
      scale.set(u, Math.max(1, was - SODIUM_SCALE_STEP));
      const trial = solveAll();
      const keeps = trial.days.every((d, i) => !fed.has(d.day) || d.totals.protein >= DAY_PROTEIN_FLOOR * d.target.protein && d.totals.kcal >= Math.min(DAY_KCAL_FLOOR * d.target.kcal, solved.days[i].totals.kcal));
      if (keeps)
        solved = trial;
      else {
        scale.set(u, was);
        frozen.add(u);
      }
    }
  }
  const fitted = packFit(solved.days, solved.prepDinner, draft, people, heldFoods);
  if (fitted.scale.size || fitted.extra.size) {
    fit = fitted;
    solved = solveAll();
  }
  const { linesAt, days, prepDinner } = solved;
  const batches = draft.batches.map((b) => {
    const sum = new Map;
    for (const m of b.meals) {
      for (const l of linesAt(m)) {
        const k = `${l.food}\x00${l.role}`;
        const had = sum.get(k);
        sum.set(k, { food: l.food, role: l.role, grams: r12((had?.grams ?? 0) + l.grams), ...l.ground ? { ground: true } : {} });
      }
    }
    return { id: b.id, dish: b.dish, session: b.session, meals: b.meals.map((m) => ({ ...m })), lines: [...sum.values()] };
  });
  return { days, batches, ...prepDinner ? { prepDinner } : {} };
}

// src/cooking/planner/storage.ts
var BOX_ML = 750;
var RAW_FREEZER_WEEKS = 4;
var PART_AT = SESSION_PART_ORDER;
var SLOT_AT2 = { breakfast: -0.5, lunch: 0.5, dinner: 1.5, prep: 0 };
var OPENED_CHECKED = new Set(["d1-2", "d3-5", "w1"]);
var timeAt = (p) => p.day * 10 + (p.slot ? SLOT_AT2[p.slot] : 0);
var sameTime = (a, b) => a.day === b.day && a.slot === b.slot;
var byTime = (a, b) => timeAt(a) - timeAt(b);
function linesAt(plan, m) {
  return m.day === PREP_DAY ? m.slot === "dinner" ? plan.prepDinner?.lines ?? [] : [] : plan.days[m.day - 1]?.meals[m.slot].lines ?? [];
}
function sessionOf(draft, batchId) {
  const batch = draft.batches.find((b) => b.id === batchId);
  return draft.sessions.find((s) => s.id === batch?.session) ?? null;
}
function prepMeal(draft, batchId) {
  const s = sessionOf(draft, batchId);
  if (!s)
    return null;
  const slot = MAIN_SLOTS.find((m) => SLOT_AT2[m] > (PART_AT[s.part] ?? 9));
  return slot ? { day: s.day, slot } : null;
}
function makeRiceBatch(plan, lib, people, staple, meals, session) {
  const first = meals[0];
  if (!first)
    return null;
  const lines2 = meals.flatMap((m) => linesAt(plan, m).filter((l) => l.source === "staple" && l.role === "staple" && l.dish === staple));
  const food = lines2[0]?.food ?? lib.dish(staple)?.ingredients.find((l) => l.role === "staple")?.food ?? staple;
  const grams = lines2.filter((l) => l.food === food).reduce((sum, l) => sum + l.grams, 0) * people;
  let eatenNow = { ...first };
  if (session) {
    const slot = MAIN_SLOTS.find((m) => SLOT_AT2[m] > (PART_AT[session.part] ?? 9));
    eatenNow = slot && first.day === session.day && first.slot === slot ? { ...first } : null;
  }
  return {
    ...session ? { sessionId: session.id } : {},
    staple,
    food,
    grams: Math.round(grams),
    cookedAt: session ? { day: session.day, slot: "prep" } : { ...first },
    meals: meals.map((m) => ({ ...m })),
    portions: meals.length * people,
    eatenNow
  };
}
function riceBatches(draft, plan, lib, people) {
  const allRice = riceMeals(draft, lib);
  if (!allRice.length)
    return [];
  if (draft.sessions.length === 0) {
    const staple = planRice(draft, lib);
    if (!staple)
      return [];
    const meals = allRice.filter((r) => r.staple === staple).map((r) => r.meal);
    const batch = makeRiceBatch(plan, lib, people, staple, meals, null);
    return batch ? [batch] : [];
  }
  const riceBySession = planRiceBySession(draft, lib);
  const out = [];
  for (const session of sortSessions(draft.sessions)) {
    const staple = riceBySession.get(session.id);
    if (!staple)
      continue;
    const meals = allRice.filter((r) => sessionForMeal(draft.sessions, r.meal)?.id === session.id && r.staple === staple).map((r) => r.meal);
    if (!meals.length)
      continue;
    const batch = makeRiceBatch(plan, lib, people, staple, meals, session);
    if (batch)
      out.push(batch);
  }
  return out;
}
function addOnsOf(draft, lib, day, slot) {
  const main = draftMeal(draft, day, slot)?.main;
  if (!main || !isBatchMain(main))
    return [];
  const batch = draft.batches.find((b) => b.id === main.batch);
  return (lib.dish(batch?.dish ?? "")?.ways?.[main.way - 1]?.addOns ?? []).map((l) => l.food);
}
function usesByFood(draft, plan, rices) {
  const out = new Map;
  const add = (food, at) => {
    const list3 = out.get(food) ?? [];
    if (!list3.some((x) => sameTime(x, at)))
      list3.push(at);
    out.set(food, list3);
  };
  const riceFor = (day, slot) => rices.find((rb) => rb.meals.some((m) => m.day === day && m.slot === slot)) ?? null;
  for (const d of plan.days) {
    for (const slot of ["breakfast", "lunch", "dinner"]) {
      const main = slot === "breakfast" ? null : draft.days[d.day - 1]?.[slot].main;
      const pot = main && isBatchMain(main) ? sessionOf(draft, main.batch) : null;
      const batchRice = slot !== "breakfast" ? riceFor(d.day, slot) : null;
      for (const l of d.meals[slot].lines) {
        if (batchRice && l.source === "staple" && l.dish === batchRice.staple)
          add(l.food, batchRice.cookedAt);
        else
          add(l.food, pot && l.source === "main" ? { day: pot.day, slot: "prep" } : { day: d.day, slot });
      }
    }
    for (const l of d.fruit)
      add(l.food, { day: d.day });
  }
  if (plan.prepDinner && draft.prepDinner) {
    const main = draft.prepDinner.main;
    const pot = isBatchMain(main) ? sessionOf(draft, main.batch) : null;
    const at = { day: PREP_DAY, slot: "dinner" };
    const batchRice = riceFor(PREP_DAY, "dinner");
    for (const l of plan.prepDinner.lines) {
      if (batchRice && l.source === "staple" && l.dish === batchRice.staple)
        add(l.food, batchRice.cookedAt);
      else
        add(l.food, pot && l.source === "main" ? { day: pot.day, slot: "prep" } : at);
    }
  }
  for (const list3 of out.values())
    list3.sort(byTime);
  return out;
}
var isFish = (f) => f.proteinCategory === "seafood";
var isFlesh = (f) => ["meat", "poultry", "seafood"].includes(f.proteinCategory ?? "");
function planStorage(input) {
  const { draft, plan, shopping, profile, library: lib } = input;
  const people = input.people ?? 1;
  const boxed = profile.boxes !== false;
  const n = plan.days.length;
  const allRices = riceBatches(draft, plan, lib, people);
  const rice = allRices[0] ?? null;
  const riceBatchFor = (m) => allRices.find((rb) => rb.meals.some((r) => sameTime(r, m))) ?? null;
  const isRiceKeptIn = (rb, m) => rb.meals.some((r) => sameTime(r, m)) && !(rb.eatenNow && sameTime(rb.eatenNow, m));
  const riceInBoxes = [];
  const boxes = [];
  const fridge = [];
  let potMeals2 = 0;
  let eatenAtPrep = 0;
  const leftPots = [];
  for (const b of draft.batches) {
    const meals = [...b.meals].sort(byTime);
    const last = meals[meals.length - 1];
    if (!last)
      continue;
    const now = prepMeal(draft, b.id);
    const stored = meals.filter((m) => !(now && sameTime(m, now)));
    potMeals2 += meals.length;
    eatenAtPrep += meals.length - stored.length;
    if (!stored.length)
      continue;
    leftPots.push(b.id);
    fridge.push({ kind: "pot", batch: b.id, dish: b.dish, portions: stored.length * people, boxed, eatBy: { ...last } });
    if (!boxed)
      continue;
    for (const m of stored) {
      const staple = stapleOf(draft, lib, m.day, m.slot);
      const owner = riceBatchFor(m);
      const withRice = !!owner && isRiceKeptIn(owner, m) && staple === owner.staple;
      if (withRice)
        riceInBoxes.push(m);
      boxes.push({
        batch: b.id,
        dish: b.dish,
        meal: { day: m.day, slot: m.slot },
        eatBy: { ...last },
        count: people,
        rice: withRice ? staple : null,
        staple: withRice ? null : staple,
        addOns: addOnsOf(draft, lib, m.day, m.slot),
        sides: [...draftMeal(draft, m.day, m.slot)?.sides ?? []]
      });
    }
  }
  boxes.sort((a, b) => byTime(a.meal, b.meal));
  fridge.sort((a, b) => a.kind === "pot" && b.kind === "pot" ? byTime(a.eatBy, b.eatBy) : 0);
  const riceContainers = [];
  for (const rb of allRices) {
    const kept = rb.meals.filter((m) => isRiceKeptIn(rb, m));
    const boxedCount = kept.filter((m) => riceInBoxes.some((x) => sameTime(x, m))).length;
    const inContainer = kept.filter((m) => !riceInBoxes.some((x) => sameTime(x, m)));
    const lastMeal = kept[kept.length - 1];
    if (lastMeal) {
      fridge.push({
        kind: "rice",
        staple: rb.staple,
        inBoxes: boxedCount * people,
        inContainer: inContainer.length * people,
        eatBy: { ...lastMeal }
      });
    }
    if (inContainer.length) {
      riceContainers.push({
        kind: "riceContainer",
        count: 1,
        staple: rb.staple,
        meals: inContainer.map((m) => ({ ...m }))
      });
    }
  }
  const uses = usesByFood(draft, plan, allRices);
  const freezer = [];
  const cupboard = [];
  const bagFoods = [];
  const thaw = [];
  const opened = [];
  const openedBread = [];
  const chilledProduce = [];
  const chilledOther = [];
  const jars = [];
  const frozenOther = [];
  const room = [];
  const pantry2 = [];
  const rawFridge = [];
  const leftovers = [];
  const frozenMeals = [];
  const shop = shopDay(draft);
  for (const line2 of shopping) {
    const food = foodById(line2.food);
    if (!food)
      continue;
    const at = uses.get(line2.food) ?? [];
    if (isRawFlesh(food)) {
      const keeps = rawKeepsUntil(food, shop);
      const cold = at.filter((p) => p.day <= keeps);
      const frozen = at.filter((p) => p.day > keeps);
      if (cold.length)
        rawFridge.push({ kind: "rawForMeal", food: food.id, meals: cold });
      if (frozen.length) {
        frozenMeals.push({ kind: "frozenForMeal", food: food.id, meals: frozen, boughtFrozen: false });
        for (const p of frozen) {
          bagFoods.push(food.id);
          thaw.push({ food: food.id, meal: p, fromFrozen: isFish(food) });
        }
      }
      if (line2.buy.by === "pack") {
        const left = line2.buy.count * line2.buy.packG - line2.grams;
        if (left >= Math.max(LEFTOVER_IGNORE.share * line2.buy.packG, LEFTOVER_IGNORE.grams)) {
          leftovers.push({ kind: "rawLeftover", food: food.id, grams: Math.round(left), weeks: RAW_FREEZER_WEEKS });
          bagFoods.push(food.id);
        }
      }
    } else if (line2.frozen || food.category === "frozen") {
      if (isFlesh(food)) {
        frozenMeals.push({ kind: "frozenForMeal", food: food.id, meals: at, boughtFrozen: true });
        if (isFish(food))
          for (const p of at)
            thaw.push({ food: food.id, meal: p, fromFrozen: true });
      } else
        frozenOther.push(food.id);
    } else if ((keptInCupboard(food) || food.assumedHome || line2.buy.by === "onHand" && (food.keeps === "pantry" || !!food.boughtDry || food.roles.includes("sauce") || food.roles.includes("fat"))) && food.category !== "produce") {
      (CHILL_AFTER_OPENING.has(food.id) ? jars : pantry2).push(food.id);
    } else if (food.pack && line2.buy.by === "pack" && OPENED_CHECKED.has(food.keeps)) {
      const useBy = line2.firstDay + food.pack.openDays;
      if (food.pack.kind === "loaf")
        openedBread.push({ kind: "opened", food: food.id, useBy, how: "bread" });
      else {
        const how = food.proteinCategory === "soy" && food.pack.kind === "block" ? "water" : food.category === "produce" ? "produce" : "lid";
        opened.push({ kind: "opened", food: food.id, useBy, how });
      }
    } else if (food.keeps === "pantry" || food.boughtDry) {
      pantry2.push(food.id);
    } else if (ROOM_TEMPERATURE.has(food.id)) {
      room.push(food.id);
    } else {
      (food.category === "produce" ? chilledProduce : chilledOther).push(food.id);
    }
  }
  fridge.push(...rawFridge, ...opened);
  if (chilledProduce.length)
    fridge.push({ kind: "chilled", foods: chilledProduce, produce: true });
  if (chilledOther.length)
    fridge.push({ kind: "chilled", foods: chilledOther, produce: false });
  if (jars.length)
    fridge.push({ kind: "jars", foods: jars });
  freezer.push(...leftovers, ...frozenMeals);
  if (frozenOther.length)
    freezer.push({ kind: "frozenOther", foods: frozenOther });
  if (room.length)
    cupboard.push({ kind: "room", foods: room });
  cupboard.push(...openedBread);
  if (pantry2.length)
    cupboard.push({ kind: "pantry", foods: pantry2 });
  const containers = [];
  const boxCount = boxes.reduce((s, b) => s + b.count, 0);
  if (boxed && boxCount)
    containers.push({ kind: "box", count: boxCount, potMeals: potMeals2, eatenAtPrep });
  if (!boxed && leftPots.length)
    containers.push({ kind: "potContainer", count: leftPots.length, batches: leftPots });
  containers.push(...riceContainers);
  if (bagFoods.length)
    containers.push({ kind: "freezerBag", count: bagFoods.length, foods: [...new Set(bagFoods)] });
  const nights = [];
  for (let day = shop + 1;day <= n; day++) {
    const items = [];
    const breakfast = lib.dish(draft.days[day - 1]?.breakfast ?? "");
    if (breakfast?.equipment.includes("soy_milk_maker")) {
      const foods = [...new Set(breakfast.ingredients.map((l) => l.food).filter((id) => foodById(id)?.keeps === "pantry"))];
      items.push({ kind: "soyMilk", meal: { day, slot: "breakfast" }, dish: breakfast.id, foods });
    }
    for (const x of thaw.filter((x2) => x2.meal.day === day).sort((a, b) => byTime(a.meal, b.meal))) {
      items.push({ kind: "thaw", food: x.food, meal: x.meal, fromFrozen: x.fromFrozen });
    }
    if (items.length)
      nights.push({ day: day - 1, items });
  }
  return { rice, riceBatches: allRices, containers, boxes, fridge, freezer, cupboard, nights };
}
var zh = () => getLocale() === "zh-CN";
function foodName(id) {
  const f = foodById(id);
  return f ? shownName(f) : id;
}
function keptName(id) {
  const f = foodById(id);
  return f ? boughtName(f) : id;
}
function dishName(d, id) {
  if (!d)
    return id;
  return zh() ? d.name : d.nameEn;
}
function refName(lib, id) {
  const d = lib.dish(id);
  return d ? dishName(d, id) : foodName(id);
}
var list3 = (names) => names.join(t("meals.listJoin"));
function timeText(p) {
  if (p.day === PREP_DAY) {
    if (!p.slot)
      return t("meals.store.prepDay");
    if (p.slot === "prep")
      return t("meals.store.prepDayPrep");
    return t("meals.store.prepDayMeal", { slot: t(`meals.meal.${p.slot}`) });
  }
  if (!p.slot)
    return t("meals.store.day", { day: p.day });
  if (p.slot === "prep")
    return t("meals.store.prep", { day: p.day });
  return t("meals.store.meal", { day: p.day, slot: t(`meals.meal.${p.slot}`) });
}
function rowText(row, lib) {
  switch (row.kind) {
    case "pot": {
      const dish2 = dishName(lib.dish(row.dish), row.dish);
      const until = t("meals.store.eatBy", { meal: timeText(row.eatBy) });
      return row.boxed ? { name: t("meals.store.pot.boxed", { dish: dish2, count: row.portions }), detail: t("meals.store.pot.boxedDo"), until } : { name: t("meals.store.pot.left", { dish: dish2, count: row.portions }), detail: t("meals.store.pot.leftDo"), until };
    }
    case "rice": {
      const rice = refName(lib, row.staple);
      const detail = row.inBoxes && row.inContainer ? t("meals.store.rice.split", { boxes: row.inBoxes, rest: row.inContainer }) : row.inBoxes ? t("meals.store.rice.boxes") : t("meals.store.rice.container");
      return { name: t("meals.store.rice.left", { rice, count: row.inBoxes + row.inContainer }), detail, until: t("meals.store.eatBy", { meal: timeText(row.eatBy) }) };
    }
    case "rawForMeal":
      return {
        name: t("meals.store.raw.name", { food: foodName(row.food) }),
        detail: t("meals.store.raw.do"),
        until: t("meals.store.useOn", { when: list3(row.meals.map(timeText)) })
      };
    case "opened":
      return { name: foodName(row.food), detail: t(`meals.store.opened.${row.how}`), until: t("meals.store.useBy", { day: row.useBy }) };
    case "chilled":
      return { name: list3(row.foods.map(foodName)), detail: t(row.produce ? "meals.store.chilled.produce" : "meals.store.chilled.other"), until: "" };
    case "jars":
      return { name: t("meals.store.jars.name", { foods: list3(row.foods.map(foodName)) }), detail: t("meals.store.jars.do"), until: "" };
    case "rawLeftover":
      return {
        name: t("meals.store.leftover.name", { food: foodName(row.food), grams: Math.max(10, Math.round(row.grams / 10) * 10) }),
        detail: t("meals.store.leftover.do"),
        until: t("meals.store.leftover.until", { count: row.weeks })
      };
    case "frozenForMeal": {
      const food = foodName(row.food);
      const when = list3(row.meals.map(timeText));
      const f = foodById(row.food);
      const detail = !row.boughtFrozen ? t("meals.store.frozen.portion", { meals: when }) : f && isFish(f) ? t("meals.store.frozen.fish") : t("meals.store.frozen.keep");
      return { name: row.boughtFrozen ? food : t("meals.store.raw.name", { food }), detail, until: t("meals.store.useOn", { when }) };
    }
    case "frozenOther":
      return { name: list3(row.foods.map(foodName)), detail: t("meals.store.frozen.other"), until: "" };
    case "room":
      return { name: list3(row.foods.map(foodName)), detail: t("meals.store.room.do"), until: "" };
    case "pantry":
      return { name: list3(row.foods.map(keptName)), detail: t("meals.store.pantry.do"), until: "" };
  }
}
function nightText(item) {
  if (item.kind === "soyMilk")
    return t("meals.store.night.soyMilk", { foods: list3(item.foods.map(foodName)), meal: timeText(item.meal) });
  return t(item.fromFrozen ? "meals.store.night.thawFish" : "meals.store.night.thaw", { food: foodName(item.food), meal: timeText(item.meal) });
}
function storageText(sp, lib) {
  const containers = sp.containers.map((c) => {
    if (c.kind === "box") {
      return {
        name: t("meals.store.box.name"),
        detail: `${t("meals.store.box.spec", { ml: BOX_ML })} · ${t("meals.store.box.split", { total: c.potMeals, now: c.eatenAtPrep, count: c.count })}`,
        count: t("meals.store.count", { count: c.count })
      };
    }
    if (c.kind === "potContainer") {
      return { name: t("meals.store.container.name"), detail: t("meals.store.container.detail"), count: t("meals.store.count", { count: c.count }) };
    }
    if (c.kind === "riceContainer") {
      return {
        name: t("meals.store.riceBox.name"),
        detail: t("meals.store.riceBox.detail", { rice: refName(lib, c.staple), meals: list3(c.meals.map(timeText)) }),
        count: t("meals.store.count", { count: c.count })
      };
    }
    return { name: t("meals.store.bag.name"), detail: t("meals.store.bag.detail", { foods: list3(c.foods.map(foodName)) }), count: t("meals.store.count", { count: c.count }) };
  });
  const boxes = sp.boxes.map((b) => {
    const fresh = [...b.staple ? [refName(lib, b.staple)] : [], ...b.addOns.map(foodName), ...b.sides.map((s) => refName(lib, s))];
    const dish2 = dishName(lib.dish(b.dish), b.dish);
    return {
      meal: timeText(b.meal),
      what: b.rice ? t("meals.store.box.whatRice", { dish: dish2, count: b.count, rice: refName(lib, b.rice) }) : t("meals.store.box.what", { dish: dish2, count: b.count }),
      with: fresh.length ? t("meals.store.box.with", { items: list3(fresh) }) : "",
      keep: t("meals.store.box.keep", { meal: timeText(b.eatBy) })
    };
  });
  const places = ["fridge", "freezer", "cupboard"].map((place) => ({ place, label: t(`meals.store.place.${place}`), rows: sp[place].map((r) => rowText(r, lib)) })).filter((p) => p.rows.length);
  const nights = sp.nights.map((nb) => ({
    title: nb.day === PREP_DAY ? t("meals.store.night.prepDayTitle") : t("meals.store.night.title", { day: nb.day }),
    lines: nb.items.map((i) => nightText(i))
  }));
  const allRices = sp.riceBatches ?? (sp.rice ? [sp.rice] : []);
  const rices = allRices.map((rb) => ({
    ...rb.sessionId ? { sessionId: rb.sessionId } : {},
    name: t("meals.store.rice.cook", { rice: refName(lib, rb.staple), count: rb.portions }),
    detail: t("meals.store.rice.cookDo", { when: timeText(rb.cookedAt), meals: list3(rb.meals.map(timeText)) })
  }));
  const rice = rices[0] ? { name: rices[0].name, detail: rices[0].detail } : null;
  return { rice, rices, containers, boxes, fridgeLede: t("meals.store.fridgeLede"), places, nights };
}

// src/cooking/planner/checks.ts
var WHOLE_GRAIN_SHARE = 0.5;
var DAY_VEG = { realG: 300, deepShare: 0.5 };
var FRUIT_PORTIONS = { min: 2, max: 3 };
var MAX_TOP_UPS = 2;
var QUICK_SIDES = [
  "microwave_spinach_sesame",
  "quick_garlic_spinach",
  "steamed_carrot_coins",
  "soy_green_beans_microwave",
  "tomato_cucumber_salad",
  "purple_cabbage_vinegar",
  "romaine_cherry_tomato_salad"
];
function redMeatCap(days) {
  return Math.ceil(3 * days / 7);
}
function fishMinimum(days) {
  return days >= 6 ? 2 : days >= 3 ? 1 : 0;
}
function sameProteinMaxMeals(days) {
  return days <= 3 ? 3 : days <= 5 ? 4 : 6;
}
function proteinKindsMinimum(days) {
  return days <= 3 ? 2 : 3;
}
function vegKindsMinimum(days) {
  return Math.min(days + 2, 8);
}
function calciumSources(lines2) {
  let n = 0;
  for (const l of lines2) {
    const per = foodById(l.food)?.calciumSourceG;
    if (per)
      n += l.grams / per;
  }
  return n;
}
function hasCalciumSource(lines2) {
  return calciumSources(lines2) >= 1 - 0.000001;
}
var FISH_FOODS = [
  "salmon",
  "cod",
  "frozen_tilapia_fillet",
  "basa_fillet",
  "frozen_shrimp",
  "white_shrimp",
  "canned_tuna_water",
  "canned_salmon",
  "canned_sardine",
  "canned_mackerel_tomato"
];
var PART_AT2 = SESSION_PART_ORDER;
var SLOT_AT3 = { lunch: 0.5, dinner: 1.5 };
var isPulse = (f) => f?.proteinCategory === "soy" || f?.proteinCategory === "legume";
var g = (n) => Math.round(n);
var dayWord = (day) => day === PREP_DAY ? "Day 0 (the prep day)" : `Day ${day}`;
var blockWords = (block) => `${foodById(block.food)?.zh ?? block.food} (${block.food}), ${block.reason === "dislike" ? "which they dislike" : "which they cannot get, and nothing in its swap group fits"}`;
function structureProblems(draft, lib, ctx) {
  const out = [];
  const n = draft.days.length;
  if (n < 1 || n > MAX_PLAN_DAYS) {
    out.push({ rule: "days", message: `The plan has ${n} days; it covers 1 to ${MAX_PLAN_DAYS}. For longer, plan ${MAX_PLAN_DAYS} days and plan again after them.` });
    return out;
  }
  const equipmentSeen = new Set;
  const known = (id, at, day, slot) => {
    const stored = lib.stored(id);
    if (!stored) {
      out.push({ rule: "dish", message: `${at}: there is no dish "${id}" in the library.`, day, slot });
      return null;
    }
    const block = lib.blocked(id);
    if (block) {
      out.push({ rule: "dish_blocked", message: `${at}: ${stored.name} uses ${blockWords(block)}. Pick another dish.`, day, slot, food: block.food });
      return null;
    }
    const dish2 = lib.dish(id) ?? null;
    if (dish2 && !equipmentSeen.has(dish2.id)) {
      equipmentSeen.add(dish2.id);
      const missing = dish2.equipment.filter((e) => !lib.kitchen.has(e));
      if (missing.length)
        out.push({ rule: "equipment", message: `${dish2.name} needs ${missing.join(", ")}, which is not in their kitchen.`, day, slot });
    }
    return dish2;
  };
  const role = (dish2, want, at, day, slot) => {
    if (dish2.role === want)
      return true;
    out.push({ rule: "dish_role", message: `${at}: ${dish2.name} is a ${dish2.role} dish, not a ${want}.`, day, slot });
    return false;
  };
  const stapleRef = (ref, at, day, slot) => {
    if (foodById(ref)?.roles.includes("staple")) {
      if (lib.foodBlocked(ref))
        out.push({ rule: "dish_blocked", message: `${at}: they cannot have the staple ${ref}; pick another.`, day, slot, food: ref });
      return;
    }
    const dish2 = known(ref, at, day, slot);
    if (dish2)
      role(dish2, "staple", at, day, slot);
  };
  const mainDish = new Map;
  const mainMeal = (day, slot, meal) => {
    const at = mealName(day, slot);
    for (const s of meal.sides) {
      const side = known(s, at, day, slot);
      if (side)
        role(side, "side", at, day, slot);
    }
    const main = meal.main;
    if (isBatchMain(main)) {
      const batch = draft.batches.find((x) => x.id === main.batch);
      if (!batch) {
        out.push({ rule: "pot", message: `${at} eats from pot "${main.batch}", which is not in batches.`, day, slot });
        return;
      }
      const dish3 = lib.dish(batch.dish);
      if (!dish3)
        return;
      mainDish.set(`${day}:${slot}`, dish3.id);
      const ways = dish3.ways ?? [];
      const way2 = ways[main.way - 1];
      const wayBlock = way2 ? lib.wayBlocked(dish3.id, main.way) : null;
      if (!way2)
        out.push({ rule: "way", message: `${at}: ${dish3.name} has ways 1 to ${ways.length}; way ${main.way} is not one of them.`, day, slot });
      else if (wayBlock) {
        out.push({
          rule: "dish_blocked",
          message: `${at}: way ${main.way} of ${dish3.name} (${way2.name}) uses ${blockWords(wayBlock)}. Pick another way.`,
          day,
          slot,
          food: wayBlock.food,
          batch: batch.id
        });
      } else if (way2.staple)
        stapleRef(way2.staple, at, day, slot);
      if (!batch.meals.some((m) => m.day === day && m.slot === slot)) {
        out.push({ rule: "pot_link", message: `${at} eats from pot ${batch.id}, but the pot does not list ${at} among its meals.`, day, slot, batch: batch.id });
      }
      return;
    }
    const dish2 = known(main.dish, at, day, slot);
    if (!dish2 || !role(dish2, "main", at, day, slot))
      return;
    mainDish.set(`${day}:${slot}`, dish2.id);
    if (dish2.prep === "batch") {
      out.push({ rule: "pot", message: `${at}: ${dish2.name} is a batch dish; cook it in a pot (batches) and point the meal at the pot.`, day, slot });
      return;
    }
    if (dish2.staples.length && !main.staple) {
      out.push({ rule: "staple", message: `${at}: ${dish2.name} needs one of its staples: ${dish2.staples.join(", ")}.`, day, slot });
    } else if (main.staple && !dish2.staples.includes(main.staple)) {
      out.push({ rule: "staple", message: `${at}: ${dish2.name} goes with ${dish2.staples.join(", ") || "no staple"}; "${main.staple}" is not one of them.`, day, slot });
    } else if (main.staple)
      stapleRef(main.staple, at, day, slot);
  };
  draft.days.forEach((d, i) => {
    const day = i + 1;
    const b = known(d.breakfast, mealName(day, "breakfast"), day, "breakfast");
    if (b)
      role(b, "breakfast", mealName(day, "breakfast"), day, "breakfast");
    for (const id of d.fruit) {
      const f = foodById(id);
      if (!f?.roles.includes("fruit"))
        out.push({ rule: "fruit_food", message: `Day ${day} fruit: "${id}" is not a fruit in the food table.`, day });
      else if (lib.foodBlocked(id))
        out.push({ rule: "dish_blocked", message: `Day ${day} fruit: they cannot have ${f.zh} (${id}).`, day, food: id });
    }
    for (const slot of MAIN_SLOTS)
      mainMeal(day, slot, d[slot]);
    if (mainDish.get(`${day}:lunch`) && mainDish.get(`${day}:lunch`) === mainDish.get(`${day}:dinner`)) {
      const dish2 = lib.stored(mainDish.get(`${day}:lunch`));
      out.push({ rule: "same_day_dish", message: `Day ${day} has ${dish2?.name} at both lunch and dinner.`, day });
    }
  });
  if (draft.prepDinner) {
    const at = mealName(PREP_DAY, "dinner");
    const day0Sessions = sortSessions(draft.sessions.filter((x) => x.day === PREP_DAY));
    const validDay0 = day0Sessions.filter((x) => x.part === "morning" || x.part === "afternoon");
    const s = validDay0[0] ?? day0Sessions[0];
    if (!validDay0.length) {
      const where = s ? `the session is on ${dayWord(s.day)} ${s.part}` : "there is no session on day 0";
      out.push({
        rule: "prep_dinner",
        message: `${at} is eaten only from a session cooked on day 0 in the morning or afternoon; ${where}. Drop prepDinner or move the session.`,
        day: PREP_DAY,
        slot: "dinner"
      });
    } else if (!isBatchMain(draft.prepDinner.main)) {
      out.push({ rule: "prep_dinner", message: `${at} eats from a pot of the prep session ({batch, way}); no fresh main is planned on the prep day.`, day: PREP_DAY, slot: "dinner" });
    } else {
      const batchId = draft.prepDinner.main.batch;
      const batch = draft.batches.find((b) => b.id === batchId);
      if (batch && !validDay0.some((x) => x.id === batch.session)) {
        const expected = validDay0.map((x) => `"${x.id}"`).join(" or ");
        out.push({
          rule: "prep_dinner",
          message: `${at} eats from pot ${batch.id}, which belongs to session "${batch.session}", not the day 0 session ${expected}.`,
          day: PREP_DAY,
          slot: "dinner",
          batch: batch.id
        });
      } else {
        mainMeal(PREP_DAY, "dinner", draft.prepDinner);
      }
    }
  }
  if (draft.sessions.length > MAX_PREP_SESSIONS) {
    out.push({ rule: "sessions", message: `The draft has ${draft.sessions.length} prep sessions; a plan has at most ${MAX_PREP_SESSIONS}.` });
  }
  const sessionIds = new Set;
  const sessionTimes = new Set;
  for (const s of draft.sessions) {
    if (!s.id) {
      out.push({ rule: "session", message: "A prep session must have a non-empty id." });
    } else if (sessionIds.has(s.id)) {
      out.push({ rule: "session", message: `Duplicate prep session id "${s.id}".` });
    } else {
      sessionIds.add(s.id);
    }
    if (!(s.day >= PREP_DAY && s.day <= n) || !(s.part in PART_AT2)) {
      out.push({
        rule: "session",
        message: `Session ${s.id} is on day ${s.day} ${s.part}; it must be on a plan day (1 to ${n}) or day 0, the day before Day 1, and morning, afternoon or evening.`
      });
      continue;
    }
    const timeKey = `${s.day}:${s.part}`;
    if (sessionTimes.has(timeKey)) {
      out.push({
        rule: "sessions",
        message: `Session ${s.id} shares ${dayWord(s.day)} ${s.part} with another prep session; put each session at a different time.`
      });
    } else {
      sessionTimes.add(timeKey);
    }
    const slots = ctx.profile.cookSlots ?? [];
    const weekday = (ctx.startWeekday - 1 + s.day - 1 + 7) % 7 + 1;
    if (slots.length && !slots.some((c) => c.weekday === weekday && c.part === s.part)) {
      out.push({ rule: "cook_slot", message: `Session ${s.id} is on ${dayWord(s.day)} ${s.part}, which is not one of the times they can cook.` });
    }
  }
  const potsByDish = new Map;
  for (const b of draft.batches) {
    const dish2 = known(b.dish, `Pot ${b.id}`, b.meals[0]?.day ?? 1);
    if (!dish2)
      continue;
    const potKey = `${b.session}:${dish2.id}`;
    const entry = potsByDish.get(potKey) ?? { session: b.session, dish: dish2.id, pots: [] };
    entry.pots.push(b.id);
    potsByDish.set(potKey, entry);
    if (dish2.role !== "main" || dish2.prep !== "batch") {
      out.push({ rule: "pot", message: `Pot ${b.id}: ${dish2.name} is made at the meal, never cooked in a pot.`, batch: b.id });
      continue;
    }
    if (dish2.ingredients.some((l) => l.role === "protein" && isFishOrSeafood(foodById(l.food)))) {
      out.push({ rule: "fresh_fish", message: `Pot ${b.id}: ${dish2.name} has fish or seafood, which is made at the meal, never batched.`, batch: b.id });
    }
    if (b.meals.length < POT_MEALS.min || b.meals.length > POT_MEALS.max) {
      out.push({ rule: "pot_meals", message: `Pot ${b.id} (${dish2.name}) feeds ${b.meals.length} meals; a pot feeds ${POT_MEALS.min} to ${POT_MEALS.max}, the cooking meal counted.`, batch: b.id });
    } else if (b.rawG !== undefined) {
      const people = ctx.people ?? 1;
      const range = potRawRange(dish2, b.meals.length, people);
      const who = `${b.meals.length} meals for ${people} ${people === 1 ? "person" : "people"}`;
      if (!(b.rawG > 0)) {
        out.push({ rule: "pot", message: `Pot ${b.id} (${dish2.name}): rawG must be the pot's raw protein in grams for everyone eating, or left out for the program to pick.`, batch: b.id });
      } else if (b.rawG > range.max) {
        out.push({
          rule: "pot",
          message: `Pot ${b.id} (${dish2.name}): ${g(b.rawG)} g of raw protein is more than ${who} can eat of it; at most ${range.max} g. Give the pot another meal, or use the rest elsewhere.`,
          batch: b.id,
          over: b.rawG - range.max
        });
      } else if (b.rawG < range.min) {
        out.push({
          rule: "pot",
          message: `Pot ${b.id} (${dish2.name}): ${g(b.rawG)} g of raw protein is under one reference serving at each of its ${who}; at least ${range.min} g. Feed fewer meals from the pot, or add to it.`,
          batch: b.id,
          over: range.min - b.rawG
        });
      }
    }
    for (const m of b.meals) {
      if (m.day === PREP_DAY && (m.slot !== "dinner" || !draft.prepDinner)) {
        out.push({
          rule: "prep_dinner",
          message: `Pot ${b.id} lists Day 0 ${m.slot}; on the prep day only its dinner eats from a pot, as prepDinner, after a morning or afternoon session.`,
          batch: b.id,
          day: m.day,
          slot: m.slot
        });
        continue;
      }
      const main = draftMeal(draft, m.day, m.slot)?.main;
      if (!main || !isBatchMain(main) || main.batch !== b.id) {
        out.push({ rule: "pot_link", message: `Pot ${b.id} lists ${mealName(m.day, m.slot)}, but that meal does not eat from it.`, batch: b.id });
      }
    }
    const session = draft.sessions.find((s) => s.id === b.session);
    if (!session) {
      out.push({ rule: "session", message: `Pot ${b.id} names session "${b.session}", which is not in sessions.`, batch: b.id });
    } else if (session.part in PART_AT2) {
      const fridgeDays = dishStorage(dish2)?.fridgeDays ?? 0;
      for (const m of b.meals) {
        const after = m.day - session.day;
        if (after < 0 || after === 0 && SLOT_AT3[m.slot] < PART_AT2[session.part]) {
          out.push({ rule: "fridge", message: `Pot ${b.id}: ${mealName(m.day, m.slot)} comes before its prep session (${dayWord(session.day)} ${session.part}).`, batch: b.id, day: m.day, slot: m.slot });
        } else if (after > fridgeDays) {
          out.push({ rule: "fridge", message: `Pot ${b.id} (${dish2.name}): ${mealName(m.day, m.slot)} is ${after} days after it is cooked; it keeps the cooking day and ${fridgeDays} more in the fridge.`, batch: b.id, day: m.day, slot: m.slot });
        }
      }
    }
    const ways = new Set(b.meals.flatMap((m) => {
      const main = draftMeal(draft, m.day, m.slot)?.main;
      return main && isBatchMain(main) && main.batch === b.id ? [main.way] : [];
    }));
    const open = (dish2.ways ?? []).filter((_, i) => !lib.wayBlocked(dish2.id, i + 1)).length;
    const want = Math.min(b.meals.length, dish2.ways ? open : 1);
    if (ways.size < want) {
      out.push({ rule: "ways_vary", message: `Pot ${b.id} (${dish2.name}) is eaten ${b.meals.length} times with ${ways.size} way(s); it has ${open} ways they can eat, so use ${want} different ones.`, batch: b.id });
    }
  }
  for (const { session, dish: id, pots } of potsByDish.values()) {
    if (pots.length > 1) {
      out.push({
        rule: "one_pot_per_dish",
        message: `${lib.stored(id)?.name} is cooked in ${pots.length} pots in session "${session}" (${pots.join(", ")}); a dish is cooked once per session.`
      });
    }
  }
  const riceName = (id) => `${(lib.dish(id)?.nameEn ?? id).toLowerCase()} (${id})`;
  if (draft.sessions.length <= 1) {
    const rice = planRice(draft, lib);
    for (const { meal, staple } of riceMeals(draft, lib)) {
      if (rice && staple !== rice) {
        out.push({
          rule: "one_rice",
          message: `${mealName(meal.day, meal.slot)} uses ${riceName(staple)} but the plan's rice is ${riceName(rice)}; one rice batch per plan, so use the same rice or a non-rice staple (steamed buns, tortillas, pita, noodles, potatoes, bread).`,
          day: meal.day,
          slot: meal.slot
        });
      }
    }
  } else {
    const riceBySession = planRiceBySession(draft, lib);
    for (const { meal, staple } of riceMeals(draft, lib)) {
      const owner = sessionForMeal(draft.sessions, meal);
      const rice = riceBySession.get(owner?.id ?? "__pre__");
      if (rice && staple !== rice) {
        const scope = owner ? `session ${owner.id}'s rice` : "the pre-session rice";
        out.push({
          rule: "one_rice",
          message: `${mealName(meal.day, meal.slot)} uses ${riceName(staple)} but ${scope} is ${riceName(rice)}; one rice batch per prep session, so use the same rice or a non-rice staple (steamed buns, tortillas, pita, noodles, potatoes, bread).`,
          day: meal.day,
          slot: meal.slot
        });
      }
    }
  }
  return out;
}
var mainLines = (day) => [...day.meals.lunch.lines, ...day.meals.dinner.lines];
var dayLines = (day) => [...day.meals.breakfast.lines, ...mainLines(day), ...day.fruit, ...day.snack];
function vegOf(lines2) {
  let real = 0;
  let deep = 0;
  const kinds = new Set;
  for (const l of lines2) {
    const f = foodById(l.food);
    if (l.role !== "veg" || !f || f.aromatic)
      continue;
    real += l.grams;
    if (f.deepColor)
      deep += l.grams;
    kinds.add(l.food);
  }
  return { real, deep, kinds };
}
var vegShort = (v) => v.real < DAY_VEG.realG || v.deep < DAY_VEG.deepShare * v.real;
function topUpVegetables(draft, plan, lib) {
  const notes = [];
  for (const day of plan.days) {
    const d = draft.days[day.day - 1];
    let lunch = vegOf(day.meals.lunch.lines);
    let dinner = vegOf(day.meals.dinner.lines);
    for (let added = 0;added < MAX_TOP_UPS; added++) {
      const v = { real: lunch.real + dinner.real, deep: lunch.deep + dinner.deep };
      if (!vegShort(v))
        break;
      const used = new Set([...d.lunch.sides, ...d.dinner.sides]);
      const side = QUICK_SIDES.map((id) => lib.dish(id)).find((s) => !!s && !used.has(s.id) && s.equipment.every((e) => lib.kitchen.has(e)));
      if (!side)
        break;
      const slot = lunch.real <= dinner.real ? "lunch" : "dinner";
      d[slot].sides.push(side.id);
      const lines2 = (referenceServing(side)?.ingredients ?? []).map((l) => ({ ...l, source: "side" }));
      const sideVeg = vegOf(lines2);
      if (slot === "lunch")
        lunch = { ...lunch, real: lunch.real + sideVeg.real, deep: lunch.deep + sideVeg.deep };
      else
        dinner = { ...dinner, real: dinner.real + sideVeg.real, deep: dinner.deep + sideVeg.deep };
      notes.push(`Added the quick side ${side.name} (${side.id}) to ${mealName(day.day, slot)}: lunch and dinner had ${g(v.real)} g of vegetables, ${g(v.deep)} g deep-coloured (they need ${DAY_VEG.realG} g, half deep).`);
    }
  }
  return notes;
}
function solvedProblems(plan, lib, shopping) {
  const out = [];
  const n = plan.days.length;
  const prep = plan.prepDinner ? [{ day: PREP_DAY, slot: "dinner", lines: plan.prepDinner.lines }] : [];
  const meals = [...prep, ...plan.days.flatMap((d) => PLAN_SLOTS.map((slot) => ({ day: d.day, slot, lines: d.meals[slot].lines })))];
  const mainMeals = meals.filter((m) => m.slot !== "breakfast");
  const red = mainMeals.filter((m) => m.lines.some((l) => l.source === "main" && l.role === "protein" && foodById(l.food)?.proteinCategory === "meat"));
  if (red.length > redMeatCap(n)) {
    out.push({ rule: "red_meat", message: `Red meat (beef, pork, lamb) is in ${red.length} main meals (${red.map((m) => mealName(m.day, m.slot)).join(", ")}); a ${n}-day plan has at most ${redMeatCap(n)}.`, over: red.length - redMeatCap(n) });
  }
  const legumeDay = plan.days.map((d) => dayLines(d).some((l) => (l.role === "protein" || l.role === "staple") && isPulse(foodById(l.food))));
  const span = Math.min(3, n);
  for (let start = 0;start + span <= n; start++) {
    if (!legumeDay.slice(start, start + span).some(Boolean)) {
      const which = span === n ? "the plan" : `Days ${start + 1} to ${start + span}`;
      out.push({ rule: "legumes", message: `No beans, lentils, tofu or soy milk anywhere in ${which}; have them at least once (a soy milk breakfast or a tofu dish counts).`, day: start + 1, over: 1 });
    }
  }
  let servings = 0;
  let whole = 0;
  for (const m of meals) {
    const staples = m.lines.filter((l) => l.role === "staple" && !isPulse(foodById(l.food)));
    const own = staples.filter((l) => l.source !== "staple");
    const picked = staples.find((l) => l.source === "staple");
    for (const l of own) {
      servings++;
      if (foodById(l.food)?.wholeGrain)
        whole++;
    }
    if (picked) {
      servings++;
      if (foodById(picked.food)?.wholeGrain)
        whole++;
    }
  }
  if (servings && whole < WHOLE_GRAIN_SHARE * servings) {
    out.push({ rule: "whole_grain", message: `${whole} of ${servings} staple servings are whole grain; at least half must be (brown rice, mixed grains, oats, whole-wheat bread or pasta, corn, soba).`, over: Math.ceil(WHOLE_GRAIN_SHARE * servings) - whole });
  }
  const allKinds = new Set;
  for (const d of plan.days) {
    const v = vegOf(mainLines(d));
    if (vegShort(v)) {
      out.push({ rule: "vegetables", message: `Day ${d.day} lunch and dinner have ${g(v.real)} g of vegetables, ${g(v.deep)} g deep-coloured, even with quick sides added; they need ${DAY_VEG.realG} g, half deep. Pick mains or ways with more vegetables.`, day: d.day, over: Math.max(0, DAY_VEG.realG - v.real) + Math.max(0, DAY_VEG.deepShare * Math.max(v.real, DAY_VEG.realG) - v.deep) });
    }
    const kinds2 = vegOf(dayLines(d)).kinds;
    for (const k of kinds2)
      allKinds.add(k);
    if (kinds2.size < 2)
      out.push({ rule: "veg_variety", message: `Day ${d.day} has ${kinds2.size} kind(s) of vegetable at its meals; at least 2.`, day: d.day, over: 2 - kinds2.size });
    const fruit = d.fruit.length + d.meals.breakfast.lines.filter((l) => l.role === "fruit").length;
    if (fruit < FRUIT_PORTIONS.min || fruit > FRUIT_PORTIONS.max) {
      out.push({ rule: "fruit", message: `Day ${d.day} has ${fruit} fruit portion(s), breakfast fruit counted; about 2 a day (${FRUIT_PORTIONS.min} to ${FRUIT_PORTIONS.max}): whole fruit that keeps, like apples, bananas, oranges, mandarins, frozen berries.`, day: d.day, over: Math.abs(fruit - 2) });
    }
    if (!hasCalciumSource(dayLines(d))) {
      out.push({ rule: "calcium", message: `Day ${d.day} has no calcium source; every day needs one: a glass of milk or a pot of yogurt, a slice of cheese, firm or dried tofu (soft tofu and soy milk do not count), tinned sardines or salmon with their bones, a spoon of sesame paste, or 100 g of bok choy, pak choi or gai lan.`, day: d.day, over: 1 - calciumSources(dayLines(d)) });
    }
    if (d.totals.sodium > DAY_SODIUM_MG) {
      out.push({ rule: "sodium", message: `Day ${d.day} sodium is ${g(d.totals.sodium)} mg; at most ${DAY_SODIUM_MG}.`, day: d.day, over: d.totals.sodium - DAY_SODIUM_MG });
    }
    if (d.totals.protein < DAY_PROTEIN_FLOOR * d.target.protein) {
      out.push({ rule: "protein", message: `Day ${d.day} protein is ${g(d.totals.protein)} g of ${g(d.target.protein)} g even at the dishes' largest portions; pick mains or a breakfast with more protein.`, day: d.day, over: DAY_PROTEIN_FLOOR * d.target.protein - d.totals.protein });
    }
    if (d.totals.kcal < DAY_KCAL_FLOOR * d.target.kcal) {
      out.push({ rule: "kcal", message: `Day ${d.day} comes to ${g(d.totals.kcal)} kcal of ${g(d.target.kcal)}, under ${DAY_KCAL_FLOOR * 100}%; pick mains with a staple or a fuller breakfast.`, day: d.day, over: DAY_KCAL_FLOOR * d.target.kcal - d.totals.kcal });
    }
  }
  if (allKinds.size < vegKindsMinimum(n)) {
    out.push({ rule: "veg_variety", message: `The plan has ${allKinds.size} kinds of vegetable; a ${n}-day plan needs at least ${vegKindsMinimum(n)}.`, over: vegKindsMinimum(n) - allKinds.size });
  }
  const proteins = meals.flatMap((m) => m.lines.filter((l) => l.role === "protein").map((l) => ({ ...m, food: foodById(l.food) })));
  const kinds = new Set(proteins.map((p) => p.food?.proteinCategory).filter(Boolean));
  if (kinds.size < proteinKindsMinimum(n)) {
    out.push({ rule: "protein_variety", message: `All protein comes from ${[...kinds].join(", ") || "nothing"}; a ${n}-day plan uses at least ${proteinKindsMinimum(n)} kinds (poultry, meat, fish, egg, soy, dairy, beans).`, over: proteinKindsMinimum(n) - kinds.size });
  }
  const perFood = new Map;
  for (const m of mainMeals) {
    for (const l of m.lines) {
      if (l.source !== "main" || l.role !== "protein")
        continue;
      perFood.set(l.food, (perFood.get(l.food) ?? new Set).add(`${m.day}:${m.slot}`));
    }
  }
  const maxPerProtein = sameProteinMaxMeals(n);
  for (const [food, at] of perFood) {
    if (at.size > maxPerProtein) {
      out.push({ rule: "same_protein", message: `${foodById(food)?.zh} (${food}) is the protein of ${at.size} lunches and dinners; at most ${maxPerProtein}.`, food, over: at.size - maxPerProtein });
    }
  }
  const fishWanted = fishMinimum(n);
  const canFish = FISH_FOODS.some((id) => !lib.foodBlocked(id));
  const fish = meals.filter((m) => m.lines.some((l) => l.role === "protein" && isFishOrSeafood(foodById(l.food)))).length;
  if (canFish && fish < fishWanted) {
    out.push({ rule: "fish", message: `No fish or shrimp in the ${n} days; a ${n}-day plan has it at least ${fishWanted === 1 ? "once" : `${fishWanted} times`} (made at the meal).`, over: fishWanted - fish });
  }
  for (const line2 of shopping) {
    if (!leftoverMatters(line2) || !line2.leftover)
      continue;
    const food = foodById(line2.food);
    const bought = line2.buy.by === "pack" ? `${line2.buy.count} ${line2.buy.kind} of ${line2.buy.packG} g` : line2.buy.by === "piece" ? `${line2.buy.count} piece(s)` : "";
    out.push({
      rule: "leftover",
      message: `${food ? shownName(food) : line2.food} (${line2.food}): buying ${bought} leaves ${g(line2.leftover.grams)} g that no meal uses; opened on ${dayWord(line2.firstDay)}, it spoils on Day ${line2.leftover.spoilsDay}. Use it in another meal or pick another dish.`,
      food: line2.food,
      over: line2.leftover.grams
    });
  }
  return out;
}
function cloneDraft(draft) {
  return {
    days: draft.days.map((d) => ({
      breakfast: d.breakfast,
      lunch: { main: { ...d.lunch.main }, sides: [...d.lunch.sides] },
      dinner: { main: { ...d.dinner.main }, sides: [...d.dinner.sides] },
      fruit: [...d.fruit]
    })),
    batches: draft.batches.map((b) => ({ ...b, meals: b.meals.map((m) => ({ ...m })) })),
    sessions: draft.sessions.map((s) => ({ ...s })),
    ...draft.asked ? { asked: { ...draft.asked } } : {},
    ...draft.prepDinner ? { prepDinner: { main: { ...draft.prepDinner.main }, sides: [...draft.prepDinner.sides] } } : {}
  };
}
function checkDraft(input, ctx, opts = {}) {
  const lib = ctx.library ?? planLibrary(ctx.profile);
  const draft = cloneDraft(input);
  const structure = structureProblems(draft, lib, ctx);
  if (structure.length || ctx.targets.length < draft.days.length) {
    return { problems: structure, notes: [], draft, plan: null, shopping: [], storage: null };
  }
  const first = solveDraft(draft, lib, ctx.targets, ctx.people ?? 1, ctx.prepTarget);
  const notes = topUpVegetables(draft, first, lib);
  const plan = notes.length ? solveDraft(draft, lib, ctx.targets, ctx.people ?? 1, ctx.prepTarget) : first;
  for (const day of plan.days) {
    if (!day.snack.length)
      continue;
    const what = day.snack.map((l) => `${foodById(l.food)?.zh ?? l.food} ${g(l.grams)} g`).join(" and ");
    notes.push(`Added a snack of ${what} to Day ${day.day}: lunch and dinner at their largest staples left the day short of kcal.`);
  }
  const shopping = packList(plan, draft, ctx.people ?? 1);
  const used = [
    ...draft.prepDinner?.sides ?? [],
    ...draft.days.flatMap((d) => [
      d.breakfast,
      ...MAIN_SLOTS.flatMap((s) => {
        const main = d[s].main;
        return [...d[s].sides, ...isBatchMain(main) ? [] : [main.dish, main.staple ?? ""]];
      })
    ])
  ];
  for (const id of new Set([...used, ...draft.batches.map((b) => b.dish)])) {
    for (const s of lib.swaps(id)) {
      notes.push(`${lib.dish(id)?.name} uses ${foodById(s.to)?.zh} (${s.to}) in place of ${foodById(s.from)?.zh} (${s.from}), which they cannot get.`);
    }
  }
  const storage = opts.storage === false ? null : planStorage({ draft, plan, shopping, profile: ctx.profile, library: lib, people: ctx.people ?? 1 });
  return { problems: solvedProblems(plan, lib, shopping), notes, draft, plan, shopping, storage };
}

// src/cooking/component/solve.ts
var FAT_BUMP_STEP2 = 5;
var MAX_FAT_ROUNDS2 = 4;
var FAT_BUMP_FOOD2 = "olive_oil";
var TARGET_REAL_VEG_PER_MEAL = 175;
var MIN_PLATE_OIL_G = 5;
var MIN_PAN_SEAR_OIL_G = 3;
var MULTI_PROTEIN_MIN_SHARE2 = 0.5;
var SOFT_SODIUM_TARGET_MG = 1800;
var r13 = (n) => Math.round(n * 10) / 10;
var round52 = (n) => Math.max(5, Math.round(n / 5) * 5);
var clamp2 = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
function roundStoredGrams(foodId, grams) {
  if (!Number.isFinite(grams) || grams <= 0)
    return 0;
  const f = foodById(foodId);
  if (grams < 10 || (f?.sodium ?? 0) >= 1000) {
    return Math.max(0.1, r13(grams));
  }
  return Math.round(grams);
}
function quantizedTotals(lines2) {
  const merged = new Map;
  for (const l of lines2) {
    const mappedRole = l.role === "protein" || l.role === "staple" ? l.role : l.role === "oil" ? "oil" : "topping";
    const key = `${l.food}\x00${mappedRole}`;
    const had = merged.get(key);
    if (had)
      had.grams += l.grams;
    else
      merged.set(key, { food: l.food, role: l.role, grams: l.grams });
  }
  const quantized = [...merged.values()].map((m) => ({
    food: m.food,
    grams: roundStoredGrams(m.food, m.grams),
    role: m.role
  }));
  return totals(quantized);
}
function pickAllowedOil(requested, lib) {
  const candidates = [requested, lib.houseOil, FAT_BUMP_FOOD2, "canola_oil", "peanut_oil", "sesame_oil"];
  for (const id of candidates) {
    if (!id)
      continue;
    const f = foodById(id);
    if (f && f.roles.includes("fat") && !lib.foodBlocked(id))
      return id;
  }
  return null;
}
function roundPortion(food, g2, minG = food.minG) {
  const clamped = clamp2(g2, minG, food.maxG);
  if (food.unit?.grams) {
    const u = food.unit.grams;
    return clamp2(Math.max(1, Math.round(clamped / u)) * u, minG, food.maxG);
  }
  return clamp2(round52(clamped), minG, food.maxG);
}
function componentBatchRawRange(foodId, meals, people = 1, multiProtein = false) {
  const food = foodById(foodId);
  if (!food)
    return null;
  const minOne = food.minG * (multiProtein ? MULTI_PROTEIN_MIN_SHARE2 : 1);
  const count = Math.max(1, meals) * Math.max(1, people);
  return {
    min: Math.ceil(minOne * count - 0.000001),
    max: Math.floor(food.maxG * count + 0.000001)
  };
}
function needBreakfast(lib, id) {
  const d = lib.dish(id);
  if (!d)
    throw new Error(`Breakfast dish not in library: ${id}`);
  return d;
}
function resolveRefFood(draft, ref) {
  if (isBatchRef(ref)) {
    const b = draft.batches.find((x) => x.id === ref.batch);
    return { food: b?.food ?? "", batch: b };
  }
  return { food: ref.food };
}
function componentSnackLines(lib, short, sodium, proteinRoom = Number.POSITIVE_INFINITY) {
  const out = [];
  let left = short;
  let salt = sodium;
  let protLeft = proteinRoom;
  const addChoice = (choices) => {
    const pick = choices.map((c) => ({ ...c, f: foodById(c.food) })).find((c) => {
      if (!c.f || lib.foodBlocked(c.food))
        return false;
      if (salt + (c.f.sodium ?? 0) * c.grams / 100 > DAY_SODIUM_MG)
        return false;
      const pickProtein = c.f.protein * c.grams / 100;
      if (pickProtein > protLeft)
        return false;
      return true;
    });
    if (!pick)
      return false;
    const kcal = pick.f.kcal * pick.grams / 100;
    if (Math.abs(left - kcal) >= Math.abs(left))
      return false;
    const existing = out.find((l) => l.food === pick.food);
    if (existing) {
      if (existing.grams + pick.grams > pick.f.maxG)
        return false;
      existing.grams += pick.grams;
    } else {
      out.push({
        food: pick.food,
        grams: pick.grams,
        role: pick.f.roles.includes("protein") ? "protein" : "topping",
        source: "snack"
      });
    }
    left -= kcal;
    salt += (pick.f.sodium ?? 0) * pick.grams / 100;
    protLeft -= pick.f.protein * pick.grams / 100;
    return true;
  };
  for (const choices of SNACK_UNITS)
    addChoice(choices);
  if (left >= 120 && SNACK_UNITS[0])
    addChoice(SNACK_UNITS[0]);
  if (left >= 150 && SNACK_UNITS[1]) {
    const unusedNuts = SNACK_UNITS[1].filter((c) => !out.some((l) => l.food === c.food));
    if (!addChoice(SNACK_UNITS[1]) && unusedNuts.length)
      addChoice(unusedNuts);
  }
  return out;
}
var NO_FIT2 = { scale: new Map, extra: new Map };
var growableVeg = (l) => l.role === "veg" && (l.source === "addOn" || l.source === "side") && !l.batchId;
function fitLines2(fit, lines2, day, slot) {
  if (!fit.scale.size && !fit.extra.size)
    return lines2;
  const given = new Set;
  return lines2.map((l) => {
    let grams = l.grams;
    const k = fit.scale.get(l.food);
    if (k && !l.batchId)
      grams = r13(grams * k);
    const extra = fit.extra.get(`${day}:${slot}:${l.food}`);
    if (extra && growableVeg(l) && !given.has(l.food)) {
      given.add(l.food);
      grams = r13(grams + extra);
    }
    return grams === l.grams ? l : { ...l, grams };
  });
}
function computeComponentPackFit(days, draft, people, heldFoods) {
  const fit = { scale: new Map, extra: new Map };
  for (const line2 of componentPackList({ days: [...days] }, draft, people)) {
    const food = foodById(line2.food);
    if (!food || !leftoverChecked(food) || line2.buy.by !== "pack" || heldFoods.has(food.id))
      continue;
    const bought = line2.buy.count * line2.buy.packG;
    if (bought <= line2.grams)
      continue;
    const fewer = bought - line2.buy.packG;
    if (fewer > 0 && line2.grams <= (1 + PACK_TRIM_SHARE) * fewer) {
      fit.scale.set(food.id, fewer / line2.grams);
      continue;
    }
    const spoils = line2.leftover?.spoilsDay ?? Number.POSITIVE_INFINITY;
    const rooms = [];
    for (const d of days) {
      if (d.day >= spoils)
        continue;
      for (const slot of ["lunch", "dinner"]) {
        const lines2 = d.meals[slot].lines;
        if (!lines2.some((l) => l.food === food.id && growableVeg(l)))
          continue;
        const room = food.maxG - lines2.reduce((s, l) => s + (l.food === food.id ? l.grams : 0), 0);
        if (room > 0)
          rooms.push({ at: `${d.day}:${slot}:${food.id}`, room });
      }
    }
    const total = rooms.reduce((s, r) => s + r.room, 0);
    if (!total)
      continue;
    const give = Math.min((bought - line2.grams) / Math.max(1, people), total);
    for (const r of rooms)
      fit.extra.set(r.at, Math.floor(r.room * give * 10 / total) / 10);
  }
  return fit;
}
function solveComponentDraft(draft, lib, targets, people = 1) {
  let fit = NO_FIT2;
  const includeBreakfast = draftIncludesMeal(draft, "breakfast");
  const includeSnack = draftIncludesMeal(draft, "snack");
  const fullDayMeals = includeBreakfast && includeSnack;
  const fixed = draft.days.map((d, i) => {
    const template = includeBreakfast ? needBreakfast(lib, d.breakfast) : null;
    const bfLines = template ? growBreakfast(template.ingredients, targets[i]).map((l) => ({
      ...l,
      source: "breakfast",
      dish: template.id
    })) : [];
    const fruit = includeSnack ? d.fruit.flatMap((id) => {
      const f = foodById(id);
      return f ? [{ food: id, grams: fruitPortionG(f), role: "fruit", source: "fruit" }] : [];
    }) : [];
    return { template, breakfast: bfLines, fruit };
  });
  const mainProteinTarget = fixed.map((f, i) => {
    const t2 = targets[i];
    if (!fullDayMeals) {
      return Math.max(18, (t2.meals.lunch.protein + t2.meals.dinner.protein - 10) / 2);
    }
    const around = totals([...f.breakfast, ...f.fruit]).protein;
    return Math.max(18, (t2.protein - around - 14) / 2);
  });
  const heldBatch = new Set;
  const heldFoods = new Set;
  const proteinBatchScale = new Map;
  const freshProteinScale = new Map;
  const sauceSeasonScale = new Map(draft.days.map((_, i) => [i + 1, 1]));
  for (const b of draft.batches) {
    if (b.kind !== "protein")
      continue;
    if (b.rawG !== undefined) {
      heldBatch.add(b.id);
      heldFoods.add(b.food);
    } else {
      proteinBatchScale.set(b.id, 1);
    }
  }
  draft.days.forEach((_, idx) => {
    const day = idx + 1;
    for (const slot of ["lunch", "dinner"]) {
      freshProteinScale.set(`${day}:${slot}`, 1);
    }
  });
  const solveMealProteins = (day, slot, plate) => {
    const targetP = mainProteinTarget[day - 1] ?? 25;
    const refs = plate.proteins;
    if (!refs.length)
      return [];
    const multi = refs.length >= 2;
    const minShare = multi ? MULTI_PROTEIN_MIN_SHARE2 : 1;
    const fixedG = new Map;
    let usedProtein = 0;
    refs.forEach((ref, idx) => {
      const { food: fid, batch } = resolveRefFood(draft, ref);
      const food = foodById(fid);
      if (!food)
        return;
      if (batch && batch.rawG !== undefined) {
        const g2 = r13(batch.rawG / Math.max(1, batch.meals.length * people));
        fixedG.set(idx, g2);
        usedProtein += food.protein * g2 / 100;
      }
    });
    const unheldIdx = refs.map((_, i) => i).filter((i) => !fixedG.has(i));
    const remP = Math.max(8 * unheldIdx.length, targetP - usedProtein);
    const weights = unheldIdx.map((_, pos) => {
      if (unheldIdx.length === 1)
        return 1;
      return pos === 0 ? 0.6 : 0.4;
    });
    const lines2 = [];
    refs.forEach((ref, idx) => {
      const { food: fid, batch } = resolveRefFood(draft, ref);
      const food = foodById(fid);
      if (!food)
        return;
      let grams;
      if (fixedG.has(idx)) {
        grams = fixedG.get(idx);
      } else {
        const wPos = unheldIdx.indexOf(idx);
        const shareP = remP * (weights[wPos] ?? 1 / Math.max(1, unheldIdx.length));
        const scaleMult = batch ? proteinBatchScale.get(batch.id) ?? 1 : freshProteinScale.get(`${day}:${slot}`) ?? 1;
        const rawNeed = food.protein > 0 ? shareP * scaleMult / food.protein * 100 : food.minG * minShare;
        grams = roundPortion(food, rawNeed, food.minG * minShare);
      }
      lines2.push({
        food: fid,
        grams,
        role: "protein",
        source: "main",
        ...batch ? { batchId: batch.id } : {}
      });
    });
    return lines2;
  };
  const solveMealVegs = (plate) => {
    const count = plate.vegs.length;
    if (!count)
      return [];
    const eachTarget = TARGET_REAL_VEG_PER_MEAL / count;
    return plate.vegs.flatMap((ref) => {
      const { food: fid, batch } = resolveRefFood(draft, ref);
      const food = foodById(fid);
      if (!food)
        return [];
      const g2 = clamp2(round52(eachTarget), food.minG, food.maxG);
      return [
        {
          food: fid,
          grams: g2,
          role: "veg",
          source: batch ? "main" : "addOn",
          ...batch ? { batchId: batch.id } : {}
        }
      ];
    });
  };
  const solveMealSauceAndOil = (day, plate, bumpG) => {
    const out = [];
    const sauce = sauceById(plate.sauce);
    const sScale = sauceSeasonScale.get(day) ?? 1;
    const hasPanSear = plate.proteins.some((ref) => {
      if (isBatchRef(ref)) {
        const b = draft.batches.find((x) => x.id === ref.batch);
        return !!b && pickMethodForFood(b.food, "protein", lib.kitchen, b.method).method === "pan_sear";
      }
      return pickMethodForFood(ref.food, "protein", lib.kitchen, ref.method).method === "pan_sear";
    });
    if (sauce) {
      for (const l of sauce.lines) {
        const g2 = isSalinityLine(l) ? Math.max(0.1, r13(l.grams * sScale)) : l.grams;
        if (g2 > 0) {
          out.push({ food: l.food, grams: roundStoredGrams(l.food, g2), role: l.role, source: "main" });
        }
      }
    }
    if (hasPanSear) {
      const baseSaltG = roundStoredGrams("salt", Math.max(0.1, r13(0.3 * sScale)));
      out.push({ food: "salt", grams: baseSaltG, role: "seasoning", source: "main" });
    }
    const baseOil = sauce ? sauceOilGrams(sauce) : 0;
    const autoOil = Math.max(baseOil < MIN_PLATE_OIL_G ? Math.ceil(MIN_PLATE_OIL_G - baseOil) : 0, hasPanSear ? MIN_PAN_SEAR_OIL_G : 0);
    const totalAddedOil = autoOil + bumpG;
    if (totalAddedOil > 0) {
      const oilId = pickAllowedOil(plate.oil, lib);
      if (oilId) {
        out.push({ food: oilId, grams: totalAddedOil, role: "oil", source: "oil" });
      }
    }
    return out;
  };
  const solveAll = () => {
    const rawMeals = draft.days.map((d, dIdx) => ({
      lunch: {
        proteins: solveMealProteins(dIdx + 1, "lunch", d.lunch),
        vegs: solveMealVegs(d.lunch),
        stapleRef: d.lunch.staple,
        plate: d.lunch
      },
      dinner: {
        proteins: solveMealProteins(dIdx + 1, "dinner", d.dinner),
        vegs: solveMealVegs(d.dinner),
        stapleRef: d.dinner.staple,
        plate: d.dinner
      }
    }));
    for (const b of draft.batches) {
      if (b.kind !== "protein" || heldBatch.has(b.id))
        continue;
      const food = foodById(b.food);
      if (!food)
        continue;
      const mealLines = b.meals.flatMap((m) => (rawMeals[m.day - 1]?.[m.slot].proteins ?? []).filter((l) => l.batchId === b.id));
      if (!mealLines.length)
        continue;
      const avg = mealLines.reduce((s, l) => s + l.grams, 0) / mealLines.length;
      let perMeal = roundPortion(food, avg, food.minG);
      if (food.pack) {
        const totalForPeople = perMeal * b.meals.length * people;
        const pack = food.pack.grams;
        const packs = Math.round(totalForPeople / pack);
        if (packs >= 1 && Math.abs(packs * pack - totalForPeople) <= POT_PACK_SNAP * totalForPeople) {
          const snapped = packs * pack / (b.meals.length * people);
          const extraPPerMeal = (snapped - perMeal) * food.protein / 100;
          const minDayTargetP = Math.min(...b.meals.map((m) => targets[m.day - 1]?.protein ?? 100));
          const maxMealsPerDay = Math.max(1, ...[...new Set(b.meals.map((m) => m.day))].map((dayNum) => b.meals.filter((m) => m.day === dayNum).length));
          const upwardOk = extraPPerMeal <= 0 || extraPPerMeal * maxMealsPerDay <= 0.14 * minDayTargetP;
          if (snapped >= food.minG * 0.85 && snapped <= food.maxG && upwardOk) {
            perMeal = r13(snapped);
          }
        }
      }
      for (const l of mealLines)
        l.grams = perMeal;
    }
    rawMeals.forEach((dm, idx) => {
      const day = idx + 1;
      for (const slot of ["lunch", "dinner"]) {
        dm[slot].vegs = fitLines2(fit, dm[slot].vegs, day, slot);
      }
    });
    const days2 = draft.days.map((_, idx) => {
      const day = idx + 1;
      const target = targets[idx];
      const f = fixed[idx];
      const solveDay2 = (bump2, boost2) => {
        const bf = includeBreakfast ? fitLines2(fit, f.breakfast, day, "breakfast") : [];
        const mainKcal = target.meals.lunch.kcal + target.meals.dinner.kcal;
        const left = fullDayMeals ? target.kcal - totals([...bf, ...f.fruit]).kcal : mainKcal;
        const share = target.meals.lunch.kcal / Math.max(1, mainKcal);
        const parts = ["lunch", "dinner"].map((slot) => {
          const rm = rawMeals[idx][slot];
          const sauceOil = solveMealSauceAndOil(day, rm.plate, bump2);
          const base = [...rm.proteins, ...rm.vegs, ...sauceOil];
          return {
            slot,
            stapleRef: rm.stapleRef,
            base,
            want: (slot === "lunch" ? share : 1 - share) * left - totals(base).kcal
          };
        });
        for (const p of parts) {
          const other = parts.find((o) => o !== p);
          if (!p.stapleRef && p.want > 0 && other?.stapleRef) {
            other.want += p.want;
            p.want = 0;
          }
        }
        const meals = Object.fromEntries(parts.map((p) => {
          const sLines = [];
          if (p.stapleRef) {
            const { food: fid, batch } = resolveRefFood(draft, p.stapleRef);
            const sf = foodById(fid);
            if (sf) {
              const baseCap = mealStapleCapG(sf, target.kcal);
              const stapleCap = sf.kcal < 110 ? Math.min(baseCap, Math.max(sf.maxG, 350)) : baseCap;
              const g2 = clamp2(Math.max(0, p.want) / sf.kcal * 100 * boost2, sf.minG, stapleCap);
              sLines.push({
                food: fid,
                grams: round52(g2),
                role: "staple",
                source: "staple",
                ...batch ? { batchId: batch.id } : {}
              });
            }
          }
          const lines2 = [...p.base, ...sLines];
          return [p.slot, { day, slot: p.slot, lines: lines2, totals: quantizedTotals(lines2) }];
        }));
        const rest = [...meals.lunch.lines, ...meals.dinner.lines, ...f.fruit];
        const sum = totals([...bf, ...rest]);
        const maxProteinForDay = Math.max(target.protein * 1.3, (target.proteinCap ?? target.protein * 1.3) + 2);
        const proteinRoom = Math.max(0, maxProteinForDay - sum.protein);
        const snack = includeSnack ? componentSnackLines(lib, target.kcal - sum.kcal, sum.sodium, proteinRoom) : [];
        let bfLines = bf;
        const now = totals([...bf, ...rest, ...snack]);
        if (includeBreakfast && f.template && now.kcal < target.kcal) {
          const grown = fitLines2(fit, growBreakfast(f.template.ingredients, target, target.kcal - now.kcal).map((l) => ({
            ...l,
            source: "breakfast",
            dish: f.template.id
          })), day, "breakfast");
          const next = totals([...grown, ...rest, ...snack]);
          if (next.kcal > now.kcal && next.sodium <= Math.max(DAY_SODIUM_MG, now.sodium) && (next.protein <= maxProteinForDay || next.protein <= now.protein)) {
            bfLines = grown;
          }
        }
        const breakfast = { day, slot: "breakfast", lines: bfLines, totals: quantizedTotals(bfLines) };
        const dayTotals = quantizedTotals([...bfLines, ...rest, ...snack]);
        return { meals: { breakfast, ...meals }, snack, totals: dayTotals };
      };
      const mainKcalTarget = target.meals.lunch.kcal + target.meals.dinner.kcal;
      const expectedKcal = fullDayMeals ? target.kcal : (includeBreakfast ? totals(f.breakfast).kcal : 0) + mainKcalTarget + (includeSnack ? totals(f.fruit).kcal : 0);
      const expectedShare = fullDayMeals ? 1 : expectedKcal / Math.max(1, target.kcal);
      const targetFatFloor = fullDayMeals ? target.fatFloor : target.fatFloor * expectedShare;
      const targetCarbFloor = fullDayMeals ? target.carbFloor : target.carbFloor * expectedShare;
      const targetFatCap = fullDayMeals ? target.fatCap : target.fatCap * expectedShare;
      let bump = 0;
      let boost = 1;
      let out = solveDay2(bump, boost);
      for (let round = 1;round < MAX_FAT_ROUNDS2 && out.totals.fat < targetFatFloor; round++) {
        bump += FAT_BUMP_STEP2;
        out = solveDay2(bump, boost);
      }
      for (let step = 0;step < 10 && out.totals.carbs < targetCarbFloor; step++) {
        boost += 0.1;
        out = solveDay2(bump, boost);
      }
      for (let step = 0;step < 5 && out.totals.kcal < DAY_KCAL_FLOOR * expectedKcal && out.totals.fat + 10 <= targetFatCap; step++) {
        bump += FAT_BUMP_STEP2;
        out = solveDay2(bump, boost);
      }
      return {
        day,
        target,
        meals: out.meals,
        fruit: f.fruit,
        snack: out.snack,
        totals: out.totals,
        fatBumpG: bump
      };
    });
    return days2;
  };
  const expectedDayMacros = (d) => {
    if (fullDayMeals) {
      return { kcal: d.target.kcal, protein: d.target.protein, fatFloor: d.target.fatFloor };
    }
    const kcal = (includeBreakfast ? totals(d.meals.breakfast.lines).kcal : 0) + d.target.meals.lunch.kcal + d.target.meals.dinner.kcal + (includeSnack ? totals(d.fruit).kcal : 0);
    const protein = (includeBreakfast ? totals(d.meals.breakfast.lines).protein : 0) + d.target.meals.lunch.protein + d.target.meals.dinner.protein + (includeSnack ? totals(d.fruit).protein : 0);
    const share = kcal / Math.max(1, d.target.kcal);
    return { kcal, protein, fatFloor: d.target.fatFloor * share };
  };
  let days = solveAll();
  for (let pass = 0;pass < 4; pass++) {
    let anyAdjusted = false;
    for (let i = 0;i < days.length; i++) {
      const d = days[i];
      const exp = expectedDayMacros(d);
      const delta = exp.protein - d.totals.protein;
      if (Math.abs(delta) <= 2.5)
        continue;
      const cur = mainProteinTarget[i];
      const next = clamp2(cur + delta / 2 * 0.65, 14, exp.protein * 0.7);
      if (Math.abs(next - cur) >= 0.4) {
        mainProteinTarget[i] = next;
        anyAdjusted = true;
      }
    }
    if (!anyAdjusted)
      break;
    days = solveAll();
  }
  for (const d of days) {
    if (d.totals.sodium <= DAY_SODIUM_MG)
      continue;
    for (const scale of [0.85, 0.7, 0.55, 0.45, 0.35, 0.25]) {
      sauceSeasonScale.set(d.day, scale);
      days = solveAll();
      if ((days[d.day - 1]?.totals.sodium ?? 0) <= DAY_SODIUM_MG)
        break;
    }
  }
  for (let round = 0;round < 5; round++) {
    const overDays = days.filter((d) => d.totals.sodium > DAY_SODIUM_MG);
    if (!overDays.length)
      break;
    let moved = false;
    for (const d of overDays) {
      const batchCandidates = draft.batches.filter((b) => b.kind === "protein" && !heldBatch.has(b.id) && b.meals.some((m) => m.day === d.day) && (proteinBatchScale.get(b.id) ?? 1) > 0.65).sort((a, b) => (foodById(b.food)?.sodium ?? 0) - (foodById(a.food)?.sodium ?? 0));
      for (const b of batchCandidates) {
        const cur = proteinBatchScale.get(b.id) ?? 1;
        proteinBatchScale.set(b.id, Math.max(0.65, r13(cur - 0.1)));
        const trial = solveAll();
        const okAllDays = b.meals.every((m) => {
          const prevDay = days[m.day - 1];
          const td = trial[m.day - 1];
          const exp = expectedDayMacros(td);
          return td.totals.protein >= DAY_PROTEIN_FLOOR * exp.protein && td.totals.kcal >= Math.min(DAY_KCAL_FLOOR * exp.kcal, prevDay.totals.kcal);
        });
        if (okAllDays) {
          days = trial;
          moved = true;
          if ((days[d.day - 1]?.totals.sodium ?? 0) <= DAY_SODIUM_MG)
            break;
        } else {
          proteinBatchScale.set(b.id, cur);
        }
      }
      if ((days[d.day - 1]?.totals.sodium ?? 0) <= DAY_SODIUM_MG)
        continue;
      for (const slot of ["lunch", "dinner"]) {
        const key = `${d.day}:${slot}`;
        const cur = freshProteinScale.get(key) ?? 1;
        if (cur <= 0.65)
          continue;
        freshProteinScale.set(key, Math.max(0.65, r13(cur - 0.1)));
        const trial = solveAll();
        const td = trial[d.day - 1];
        const exp = expectedDayMacros(td);
        if (td.totals.protein >= DAY_PROTEIN_FLOOR * exp.protein && td.totals.kcal >= Math.min(DAY_KCAL_FLOOR * exp.kcal, d.totals.kcal)) {
          days = trial;
          moved = true;
        } else {
          freshProteinScale.set(key, cur);
        }
      }
    }
    if (!moved)
      break;
  }
  for (const d of days) {
    if (d.totals.sodium <= SOFT_SODIUM_TARGET_MG || d.totals.sodium > DAY_SODIUM_MG)
      continue;
    let curScale = sauceSeasonScale.get(d.day) ?? 1;
    let curSodium = d.totals.sodium;
    for (const scale of [0.85, 0.75, 0.65, 0.55, 0.45, 0.35, 0.25]) {
      if (scale >= curScale)
        continue;
      sauceSeasonScale.set(d.day, scale);
      const trial = solveAll();
      const td = trial[d.day - 1];
      const exp = expectedDayMacros(td);
      if (td.totals.sodium < curSodium && td.totals.protein >= DAY_PROTEIN_FLOOR * exp.protein && td.totals.kcal >= DAY_KCAL_FLOOR * exp.kcal && td.totals.fat >= exp.fatFloor - 1) {
        days = trial;
        curScale = scale;
        curSodium = td.totals.sodium;
        if (td.totals.sodium <= SOFT_SODIUM_TARGET_MG)
          break;
      } else {
        sauceSeasonScale.set(d.day, curScale);
      }
    }
  }
  const fitted = computeComponentPackFit(days, draft, people, heldFoods);
  if (fitted.scale.size || fitted.extra.size) {
    fit = fitted;
    days = solveAll();
  }
  const batches = draft.batches.map((b) => {
    let sum = 0;
    for (const m of b.meals) {
      const lines2 = days[m.day - 1]?.meals[m.slot].lines ?? [];
      for (const l of lines2) {
        if (l.batchId === b.id)
          sum += l.grams;
      }
    }
    const count = Math.max(1, b.meals.length);
    const totalGrams = r13(sum);
    return {
      id: b.id,
      kind: b.kind,
      food: b.food,
      session: b.session,
      meals: b.meals.map((m) => ({ ...m })),
      gramsPerMeal: r13(sum / count),
      totalGrams,
      prepInputGrams: prepMeasureGrams(b.food, totalGrams).prepGrams
    };
  });
  const plates = [];
  draft.days.forEach((d, idx) => {
    const day = idx + 1;
    for (const slot of ["lunch", "dinner"]) {
      const plate = d[slot];
      const lines2 = days[idx].meals[slot].lines ?? [];
      const batchParts = [];
      const freshParts = [];
      const batchIds = new Set;
      for (const l of lines2) {
        if (l.role !== "protein" && l.role !== "staple" && l.role !== "veg")
          continue;
        const kind = l.role === "protein" ? "protein" : l.role === "staple" ? "staple" : "veg";
        if (l.batchId) {
          batchIds.add(l.batchId);
          batchParts.push({ batchId: l.batchId, food: l.food, kind, grams: l.grams });
        } else {
          freshParts.push({ food: l.food, kind, grams: l.grams });
        }
      }
      plates.push({
        day,
        slot,
        batchIds: [...batchIds],
        sauceId: plate.sauce,
        freshParts,
        batchParts
      });
    }
  });
  return { days, batches, plates };
}
function componentPackList(plan, draft, people = 1) {
  const sessionDayById = new Map;
  for (const s of draft.sessions)
    sessionDayById.set(s.id, s.day);
  const batchDay = new Map;
  for (const b of draft.batches) {
    const sDay = sessionDayById.get(b.session);
    if (sDay !== undefined)
      batchDay.set(b.id, sDay);
  }
  const need2 = new Map;
  const add = (food, grams, day, isOilBump = false) => {
    const had = need2.get(food);
    need2.set(food, {
      grams: (had?.grams ?? 0) + grams * people,
      firstDay: Math.min(had?.firstDay ?? day, day),
      lastDay: Math.max(had?.lastDay ?? day, day),
      isOilBump: (had?.isOilBump ?? false) || isOilBump
    });
  };
  for (const d of plan.days) {
    for (const slot of ["breakfast", "lunch", "dinner"]) {
      for (const l of d.meals[slot].lines) {
        const day = l.batchId ? batchDay.get(l.batchId) ?? d.day : d.day;
        add(l.food, l.grams, day, l.source === "oil");
      }
    }
    for (const l of [...d.fruit, ...d.snack]) {
      add(l.food, l.grams, d.day);
    }
  }
  const shop = shopDay(draft);
  const out = [];
  for (const [id, n] of need2) {
    const food = foodById(id);
    if (!food)
      continue;
    const buy = n.isOilBump && food.roles.includes("fat") ? { by: "onHand" } : buyFor(food, n.grams);
    const raw = isRawFlesh(food);
    const freeze = raw && n.lastDay > rawKeepsUntil(food, shop);
    const frozen = isBoughtFrozen(food);
    const checked = leftoverChecked(food) && buy.by === "pack";
    const leftover = checked && buy.by === "pack" ? { grams: Math.max(0, buy.count * buy.packG - n.grams), spoilsDay: n.firstDay + (food.pack?.openDays ?? 0) } : null;
    out.push({ food: id, grams: n.grams, buy, firstDay: n.firstDay, lastDay: n.lastDay, freeze, frozen, leftover });
  }
  return out.sort((a, b) => a.firstDay - b.firstDay || a.food.localeCompare(b.food));
}

// src/cooking/component/storage.ts
var PART_AT3 = { morning: 0, afternoon: 1, evening: 2 };
var SLOT_AT4 = { breakfast: -0.5, lunch: 0.5, dinner: 1.5, prep: 0 };
var OPENED_CHECKED2 = new Set(["d1-2", "d3-5", "w1"]);
var timeAt2 = (p) => p.day * 10 + (p.slot ? SLOT_AT4[p.slot] : 0);
var sameTime2 = (a, b) => a.day === b.day && a.slot === b.slot;
var byTime2 = (a, b) => timeAt2(a) - timeAt2(b);
var isFish2 = (f) => f.proteinCategory === "seafood";
var isFlesh2 = (f) => ["meat", "poultry", "seafood"].includes(f.proteinCategory ?? "");
function prepMealForSession(draft, sessionId) {
  const s = draft.sessions.find((x) => x.id === sessionId);
  if (!s)
    return null;
  const slot = ["lunch", "dinner"].find((m) => SLOT_AT4[m] > (PART_AT3[s.part] ?? 9));
  return slot ? { day: s.day, slot } : null;
}
function unusedInventoryRawWarnings(inventoryGrams, shopping) {
  if (!inventoryGrams)
    return [];
  const zh2 = getLocale() === "zh-CN";
  const plannedByFood = new Map;
  for (const line2 of shopping) {
    plannedByFood.set(line2.food, (plannedByFood.get(line2.food) ?? 0) + line2.grams);
  }
  const out = [];
  for (const [foodId, invG] of Object.entries(inventoryGrams)) {
    if (!Number.isFinite(invG) || invG <= 0)
      continue;
    const food = foodById(foodId);
    if (!food)
      continue;
    const usedGrams = Math.round(plannedByFood.get(foodId) ?? 0);
    const leftoverGrams = Math.round(invG - usedGrams);
    const name = shownName(food);
    if (isRawFlesh(food)) {
      if (leftoverGrams < 30)
        continue;
      const message = zh2 ? `库存${name}剩余约 ${leftoverGrams}g 未排入本次计划（生肉冷藏仅 1–2 天），请压平装袋冷冻（${RAW_FREEZER_WEEKS} 周内用完）。` : `${leftoverGrams}g of raw ${name} in inventory is not scheduled in this plan (raw meat keeps only 1–2 days chilled). Flatten, bag, and freeze it (use within ${RAW_FREEZER_WEEKS} weeks).`;
      out.push({ foodId, invGrams: Math.round(invG), usedGrams, leftoverGrams, message });
    } else if (food.roles.includes("protein") && !food.unit && (food.keeps === "d1-2" || food.keeps === "d3-5")) {
      if (leftoverGrams < 50)
        continue;
      const message = zh2 ? `库存${name}约 ${leftoverGrams}g 未排入本次正餐主蛋白（冷藏保质期短，建议作加餐/配菜或浸水冷藏尽快食用）。` : `Inventory ${name} (~${leftoverGrams}g) is not used as a main protein in this plan (short fridge shelf life; use as a side/snack or store chilled in fresh water soon).`;
      out.push({ foodId, invGrams: Math.round(invG), usedGrams, leftoverGrams, message });
    } else if (food.roles.includes("veg") && food.category === "produce" && (food.keeps === "d1-2" || food.keeps === "d3-5" || food.keeps === "w1")) {
      if (leftoverGrams < 80)
        continue;
      const message = food.keeps === "d1-2" ? zh2 ? `库存${name}剩余约 ${leftoverGrams}g 未排入本次计划（绿叶菜保质期短，建议第 2 天前吃完或焯水冷冻）。` : `Inventory ${name} (~${leftoverGrams}g left unused; leafy greens spoil quickly—eat by Day 2 or blanch and freeze).` : food.keeps === "d3-5" ? zh2 ? `库存${name}剩余约 ${leftoverGrams}g 未排入本次计划（生鲜蔬菜建议第 4–5 天前吃完）。` : `Inventory ${name} (~${leftoverGrams}g left unused; fresh produce—eat by Day 4–5).` : zh2 ? `库存${name}剩余约 ${leftoverGrams}g 未排入本次计划（建议 1 周内放蔬果抽屉用完）。` : `Inventory ${name} (~${leftoverGrams}g left unused; keep in crisper and use within 1 week).`;
      out.push({ foodId, invGrams: Math.round(invG), usedGrams, leftoverGrams, message });
    }
  }
  return out;
}
function planComponentStorage(input) {
  const { draft, plan, shopping, profile, library: lib } = input;
  const people = input.people ?? 1;
  const boxed = profile.boxes !== false;
  const n = plan.days.length;
  const sessionById = new Map(draft.sessions.map((s) => [s.id, s]));
  const fridge = [];
  const boxes = [];
  const leftContainers = [];
  let potMeals2 = 0;
  let eatenAtPrep = 0;
  for (const b of draft.batches) {
    const meals = [...b.meals].sort(byTime2);
    const last = meals[meals.length - 1];
    if (!last)
      continue;
    const now = prepMealForSession(draft, b.session);
    const stored = meals.filter((m) => !(now && sameTime2(m, now)));
    potMeals2 += meals.length;
    eatenAtPrep += meals.length - stored.length;
    if (!stored.length)
      continue;
    if (b.food !== "egg")
      leftContainers.push(b.id);
    fridge.push({ kind: "pot", batch: b.id, dish: b.food, portions: stored.length * people, boxed, eatBy: { ...last } });
  }
  fridge.sort((a, b) => a.kind === "pot" && b.kind === "pot" ? byTime2(a.eatBy, b.eatBy) : 0);
  const batchById = new Map(draft.batches.map((b) => [b.id, b]));
  if (boxed) {
    draft.days.forEach((d, idx) => {
      const day = idx + 1;
      for (const slot of ["lunch", "dinner"]) {
        const plate = d[slot];
        const batchRefs = [
          ...plate.proteins.filter(isBatchRef),
          ...plate.staple && isBatchRef(plate.staple) ? [plate.staple] : [],
          ...plate.vegs.filter(isBatchRef)
        ].filter((r) => batchById.get(r.batch)?.food !== "egg");
        if (!batchRefs.length)
          continue;
        const firstBatch = batchById.get(batchRefs[0].batch);
        const now = firstBatch ? prepMealForSession(draft, firstBatch.session) : null;
        if (now && now.day === day && now.slot === slot)
          continue;
        const batchLabels = batchRefs.map((r) => batchById.get(r.batch)?.food ?? r.batch).filter(Boolean);
        const freshFoods = [
          ...plate.proteins.filter((r) => !isBatchRef(r)).map((r) => r.food),
          ...plate.staple && !isBatchRef(plate.staple) ? [plate.staple.food] : [],
          ...plate.vegs.filter((r) => !isBatchRef(r)).map((r) => r.food)
        ];
        const sauce = sauceById(plate.sauce);
        const lastEat = batchRefs.flatMap((r) => batchById.get(r.batch)?.meals ?? []).sort(byTime2).pop() ?? { day, slot };
        boxes.push({
          batch: batchRefs[0].batch,
          dish: batchLabels.join("+"),
          meal: { day, slot },
          eatBy: lastEat,
          count: people,
          rice: null,
          staple: null,
          addOns: [...freshFoods, ...sauce ? [sauce.id] : []],
          sides: []
        });
      }
    });
  }
  const batchMealSlots = new Map;
  draft.days.forEach((d, idx) => {
    const day = idx + 1;
    for (const slot of ["lunch", "dinner"]) {
      const plate = d[slot];
      const refs = [
        ...plate.proteins.filter(isBatchRef),
        ...plate.staple && isBatchRef(plate.staple) ? [plate.staple] : [],
        ...plate.vegs.filter(isBatchRef)
      ].filter((r) => batchById.get(r.batch)?.food !== "egg");
      if (!refs.length)
        continue;
      const eatenNow = refs.some((r) => {
        const b = batchById.get(r.batch);
        const now = b ? prepMealForSession(draft, b.session) : null;
        return !!now && now.day === day && now.slot === slot;
      });
      batchMealSlots.set(`${day}:${slot}`, eatenNow);
    }
  });
  const uses = new Map;
  const addUse = (food, at) => {
    const arr = uses.get(food) ?? [];
    if (!arr.some((x) => sameTime2(x, at)))
      arr.push(at);
    uses.set(food, arr);
  };
  for (const d of plan.days) {
    for (const slot of ["breakfast", "lunch", "dinner"]) {
      for (const l of d.meals[slot].lines) {
        const b = l.batchId ? draft.batches.find((x) => x.id === l.batchId) : undefined;
        const sess = b ? sessionById.get(b.session) : undefined;
        addUse(l.food, sess ? { day: sess.day, slot: "prep" } : { day: d.day, slot });
      }
    }
    for (const l of d.fruit)
      addUse(l.food, { day: d.day });
  }
  for (const arr of uses.values())
    arr.sort(byTime2);
  const freezer = [];
  const cupboard = [];
  const bagFoods = [];
  const thaw = [];
  const opened = [];
  const openedBread = [];
  const chilledProduce = [];
  const chilledOther = [];
  const jars = [];
  const frozenOther = [];
  const room = [];
  const pantry2 = [];
  const rawFridge = [];
  const leftovers = [];
  const frozenMeals = [];
  const shop = shopDay(draft);
  for (const line2 of shopping) {
    const food = foodById(line2.food);
    if (!food)
      continue;
    const at = uses.get(line2.food) ?? [];
    if (isRawFlesh(food)) {
      const keeps = rawKeepsUntil(food, shop);
      const cold = at.filter((p) => p.day <= keeps);
      const frozen = at.filter((p) => p.day > keeps);
      if (cold.length)
        rawFridge.push({ kind: "rawForMeal", food: food.id, meals: cold });
      if (frozen.length) {
        frozenMeals.push({ kind: "frozenForMeal", food: food.id, meals: frozen, boughtFrozen: false });
        for (const p of frozen) {
          bagFoods.push(food.id);
          thaw.push({ food: food.id, meal: p, fromFrozen: isFish2(food) });
        }
      }
      if (line2.buy.by === "pack") {
        const left = line2.buy.count * line2.buy.packG - line2.grams;
        if (left >= Math.max(LEFTOVER_IGNORE.share * line2.buy.packG, LEFTOVER_IGNORE.grams)) {
          leftovers.push({ kind: "rawLeftover", food: food.id, grams: Math.round(left), weeks: RAW_FREEZER_WEEKS });
          bagFoods.push(food.id);
        }
      }
    } else if (line2.frozen || food.category === "frozen") {
      if (isFlesh2(food)) {
        frozenMeals.push({ kind: "frozenForMeal", food: food.id, meals: at, boughtFrozen: true });
        if (isFish2(food))
          for (const p of at)
            thaw.push({ food: food.id, meal: p, fromFrozen: true });
      } else
        frozenOther.push(food.id);
    } else if ((keptInCupboard(food) || food.assumedHome || line2.buy.by === "onHand" && (food.keeps === "pantry" || !!food.boughtDry || food.roles.includes("sauce") || food.roles.includes("fat"))) && food.category !== "produce") {
      (CHILL_AFTER_OPENING.has(food.id) ? jars : pantry2).push(food.id);
    } else if (food.pack && line2.buy.by === "pack" && OPENED_CHECKED2.has(food.keeps)) {
      const useBy = line2.firstDay + food.pack.openDays;
      if (food.pack.kind === "loaf")
        openedBread.push({ kind: "opened", food: food.id, useBy, how: "bread" });
      else {
        const how = food.proteinCategory === "soy" && food.pack.kind === "block" ? "water" : food.category === "produce" ? "produce" : "lid";
        opened.push({ kind: "opened", food: food.id, useBy, how });
      }
    } else if (food.keeps === "pantry" || food.boughtDry) {
      pantry2.push(food.id);
    } else if (ROOM_TEMPERATURE.has(food.id)) {
      room.push(food.id);
    } else {
      (food.category === "produce" ? chilledProduce : chilledOther).push(food.id);
    }
  }
  fridge.push(...rawFridge, ...opened);
  if (chilledProduce.length)
    fridge.push({ kind: "chilled", foods: chilledProduce, produce: true });
  if (chilledOther.length)
    fridge.push({ kind: "chilled", foods: chilledOther, produce: false });
  if (jars.length)
    fridge.push({ kind: "jars", foods: jars });
  freezer.push(...leftovers, ...frozenMeals);
  for (const warn of unusedInventoryRawWarnings(input.inventoryGrams, shopping)) {
    const f = foodById(warn.foodId);
    if (!f || !isRawFlesh(f))
      continue;
    const existingIdx = freezer.findIndex((r) => r.kind === "rawLeftover" && r.food === warn.foodId);
    if (existingIdx >= 0) {
      const existing = freezer[existingIdx];
      if (warn.leftoverGrams > existing.grams) {
        freezer[existingIdx] = { ...existing, grams: warn.leftoverGrams };
      }
    } else {
      freezer.push({ kind: "rawLeftover", food: warn.foodId, grams: warn.leftoverGrams, weeks: RAW_FREEZER_WEEKS });
      bagFoods.push(warn.foodId);
    }
  }
  if (frozenOther.length)
    freezer.push({ kind: "frozenOther", foods: frozenOther });
  if (room.length)
    cupboard.push({ kind: "room", foods: room });
  cupboard.push(...openedBread);
  if (pantry2.length)
    cupboard.push({ kind: "pantry", foods: pantry2 });
  const containers = [];
  const boxCount = boxes.reduce((s, b) => s + b.count, 0);
  const slotTotal = batchMealSlots.size * people;
  const slotEatenAtPrep = [...batchMealSlots.values()].filter(Boolean).length * people;
  if (boxed && boxCount)
    containers.push({ kind: "box", count: boxCount, potMeals: slotTotal, eatenAtPrep: slotEatenAtPrep });
  if (!boxed && leftContainers.length)
    containers.push({ kind: "potContainer", count: leftContainers.length, batches: leftContainers });
  if (bagFoods.length)
    containers.push({ kind: "freezerBag", count: bagFoods.length, foods: [...new Set(bagFoods)] });
  const includeBreakfast = draftIncludesMeal(draft, "breakfast");
  const nights = [];
  for (let day = shop + 1;day <= n; day++) {
    const items = [];
    if (includeBreakfast) {
      const breakfast = lib.dish(draft.days[day - 1]?.breakfast ?? "");
      if (breakfast?.equipment.includes("soy_milk_maker")) {
        const foods = [...new Set(breakfast.ingredients.map((l) => l.food).filter((id) => foodById(id)?.keeps === "pantry"))];
        items.push({ kind: "soyMilk", meal: { day, slot: "breakfast" }, dish: breakfast.id, foods });
      }
    }
    for (const x of thaw.filter((x2) => x2.meal.day === day).sort((a, b) => byTime2(a.meal, b.meal))) {
      items.push({ kind: "thaw", food: x.food, meal: x.meal, fromFrozen: x.fromFrozen });
    }
    if (items.length)
      nights.push({ day: day - 1, items });
  }
  return { rice: null, containers, boxes, fridge, freezer, cupboard, nights };
}
function scopeComponentStorageToSession(sp, draft, sessionId, isFirstSession, people = 1) {
  const sessionBatchIds = new Set(draft.batches.filter((b) => b.session === sessionId).map((b) => b.id));
  const sessionDay = draft.sessions.find((s) => s.id === sessionId)?.day ?? 0;
  const batchById = new Map(draft.batches.map((b) => [b.id, b]));
  const fridge = isFirstSession ? sp.fridge.filter((r) => r.kind === "pot" ? sessionBatchIds.has(r.batch) : true) : sp.fridge.filter((r) => {
    if (r.kind === "pot")
      return sessionBatchIds.has(r.batch);
    if (r.kind === "rawForMeal") {
      return r.meals.some((m) => m.day >= sessionDay && !(m.day === sessionDay && m.slot === "prep"));
    }
    return false;
  });
  const freezer = isFirstSession ? sp.freezer : sp.freezer.flatMap((r) => {
    if (r.kind !== "frozenForMeal")
      return [];
    const futureMeals = r.meals.filter((m) => m.day > sessionDay);
    return futureMeals.length ? [{ ...r, meals: futureMeals }] : [];
  });
  const cupboard = isFirstSession ? sp.cupboard : [];
  const boxes = sp.boxes.filter((box) => sessionBatchIds.has(box.batch));
  const hadBoxContainer = sp.containers.some((c) => c.kind === "box");
  const hadPotContainer = sp.containers.some((c) => c.kind === "potContainer");
  const scopedMealSlots = new Map;
  draft.days.forEach((d, idx) => {
    const day = idx + 1;
    for (const slot of ["lunch", "dinner"]) {
      const plate = d[slot];
      const refs = [
        ...plate.proteins.filter(isBatchRef),
        ...plate.staple && isBatchRef(plate.staple) ? [plate.staple] : [],
        ...plate.vegs.filter(isBatchRef)
      ].filter((r) => sessionBatchIds.has(r.batch) && batchById.get(r.batch)?.food !== "egg");
      if (!refs.length)
        continue;
      const eatenNow = refs.some((r) => {
        const b = batchById.get(r.batch);
        const now = b ? prepMealForSession(draft, b.session) : null;
        return !!now && now.day === day && now.slot === slot;
      });
      scopedMealSlots.set(`${day}:${slot}`, eatenNow);
    }
  });
  const containers = [];
  const boxCount = boxes.reduce((s, b) => s + b.count, 0);
  const slotTotal = scopedMealSlots.size * people;
  const slotEatenAtPrep = [...scopedMealSlots.values()].filter(Boolean).length * people;
  if (hadBoxContainer && boxCount > 0) {
    containers.push({ kind: "box", count: boxCount, potMeals: slotTotal, eatenAtPrep: slotEatenAtPrep });
  }
  const potBatches = fridge.filter((r) => r.kind === "pot" && r.dish !== "egg").map((r) => r.batch);
  if (hadPotContainer && potBatches.length > 0) {
    containers.push({ kind: "potContainer", count: potBatches.length, batches: potBatches });
  }
  if (isFirstSession) {
    for (const c of sp.containers) {
      if (c.kind === "freezerBag")
        containers.push(c);
    }
  }
  return { ...sp, containers, boxes, fridge, freezer, cupboard };
}
function foodName2(id) {
  const f = foodById(id);
  return f ? shownName(f) : id;
}
function keptName2(id) {
  const f = foodById(id);
  return f ? boughtName(f) : id;
}
function labelForParts(spec) {
  const zh2 = getLocale() === "zh-CN";
  return spec.split("+").map((id) => {
    const s = sauceById(id);
    if (s)
      return zh2 ? s.name : s.nameEn;
    return foodName2(id);
  }).join(" + ");
}
var joinList = (names) => names.join(t("meals.listJoin"));
function rowText2(row) {
  switch (row.kind) {
    case "pot": {
      const until = t("meals.store.eatBy", { meal: timeText(row.eatBy) });
      if (row.dish === "egg") {
        const zh2 = getLocale() === "zh-CN";
        return zh2 ? {
          name: `水煮蛋 · ${row.portions} 份（带壳冷藏）`,
          detail: "煮至全熟后带壳集中放冷藏下层并标明“熟蛋”，吃前现剥（全熟带壳冷藏可保存 3–7 天，勿提前剥壳切开）。",
          until
        } : {
          name: `Hard-boiled eggs · ${row.portions} portions (unpeeled)`,
          detail: "Chill unpeeled in a labeled container and peel just before eating (fully set unpeeled eggs keep 3–7 days chilled; do not peel or slice ahead).",
          until
        };
      }
      const dish2 = foodName2(row.dish);
      return row.boxed ? { name: t("meals.store.pot.boxed", { dish: dish2, count: row.portions }), detail: t("meals.store.pot.boxedDo"), until } : { name: t("meals.store.pot.left", { dish: dish2, count: row.portions }), detail: "Store this prepped component in one lidded fridge container; scoop one portion per meal and reheat.", until };
    }
    case "rice":
      return { name: foodName2(row.staple), detail: t("meals.store.rice.container"), until: t("meals.store.eatBy", { meal: timeText(row.eatBy) }) };
    case "rawForMeal":
      return {
        name: t("meals.store.raw.name", { food: foodName2(row.food) }),
        detail: t("meals.store.raw.do"),
        until: t("meals.store.useOn", { when: joinList(row.meals.map(timeText)) })
      };
    case "opened":
      return { name: foodName2(row.food), detail: t(`meals.store.opened.${row.how}`), until: t("meals.store.useBy", { day: row.useBy }) };
    case "chilled":
      return { name: joinList(row.foods.map(foodName2)), detail: t(row.produce ? "meals.store.chilled.produce" : "meals.store.chilled.other"), until: "" };
    case "jars":
      return { name: t("meals.store.jars.name", { foods: joinList(row.foods.map(foodName2)) }), detail: t("meals.store.jars.do"), until: "" };
    case "rawLeftover":
      return {
        name: t("meals.store.leftover.name", { food: foodName2(row.food), grams: Math.max(10, Math.round(row.grams / 10) * 10) }),
        detail: t("meals.store.leftover.do"),
        until: t("meals.store.leftover.until", { count: row.weeks })
      };
    case "frozenForMeal": {
      const food = foodName2(row.food);
      const when = joinList(row.meals.map(timeText));
      const f = foodById(row.food);
      const detail = !row.boughtFrozen ? t("meals.store.frozen.portion", { meals: when }) : f && isFish2(f) ? t("meals.store.frozen.fish") : t("meals.store.frozen.keep");
      return { name: row.boughtFrozen ? food : t("meals.store.raw.name", { food }), detail, until: t("meals.store.useOn", { when }) };
    }
    case "frozenOther":
      return { name: joinList(row.foods.map(foodName2)), detail: t("meals.store.frozen.other"), until: "" };
    case "room":
      return { name: joinList(row.foods.map(foodName2)), detail: t("meals.store.room.do"), until: "" };
    case "pantry":
      return { name: joinList(row.foods.map(keptName2)), detail: t("meals.store.pantry.do"), until: "" };
  }
}
function nightText2(item) {
  if (item.kind === "soyMilk")
    return t("meals.store.night.soyMilk", { foods: joinList(item.foods.map(foodName2)), meal: timeText(item.meal) });
  return t(item.fromFrozen ? "meals.store.night.thawFish" : "meals.store.night.thaw", { food: foodName2(item.food), meal: timeText(item.meal) });
}
function formatComponentStorageText(sp, _draft, _lib) {
  const containers = sp.containers.map((c) => {
    if (c.kind === "box") {
      return {
        name: t("meals.store.box.name"),
        detail: `${t("meals.store.box.spec", { ml: BOX_ML })} · ${t("meals.store.box.split", { total: c.potMeals, now: c.eatenAtPrep, count: c.count })}`,
        count: t("meals.store.count", { count: c.count })
      };
    }
    if (c.kind === "potContainer") {
      const zh2 = getLocale() === "zh-CN";
      return {
        name: zh2 ? "大保鲜盒" : "Component containers",
        detail: zh2 ? "每种预制组件装 1 个带盖大保鲜盒冷藏，吃时按顿舀出复热" : "1 lidded fridge container per prepped component (protein, staple, root veg)",
        count: t("meals.store.count", { count: c.count })
      };
    }
    if (c.kind === "riceContainer") {
      return {
        name: t("meals.store.riceBox.name"),
        detail: t("meals.store.riceBox.detail", { rice: foodName2(c.staple), meals: joinList(c.meals.map(timeText)) }),
        count: t("meals.store.count", { count: c.count })
      };
    }
    return { name: t("meals.store.bag.name"), detail: t("meals.store.bag.detail", { foods: joinList(c.foods.map(foodName2)) }), count: t("meals.store.count", { count: c.count }) };
  });
  const boxes = sp.boxes.map((b) => {
    const fresh = b.addOns.map(labelForParts);
    const dish2 = labelForParts(b.dish);
    return {
      meal: timeText(b.meal),
      what: t("meals.store.box.what", { dish: dish2, count: b.count }),
      with: fresh.length ? t("meals.store.box.with", { items: joinList(fresh) }) : "",
      keep: t("meals.store.box.keep", { meal: timeText(b.eatBy) })
    };
  });
  const places = ["fridge", "freezer", "cupboard"].map((place) => ({ place, label: t(`meals.store.place.${place}`), rows: sp[place].map((r) => rowText2(r)) })).filter((p) => p.rows.length);
  const nights = sp.nights.map((nb) => ({
    title: nb.day === PREP_DAY ? t("meals.store.night.prepDayTitle") : t("meals.store.night.title", { day: nb.day }),
    lines: nb.items.map((i) => nightText2(i))
  }));
  return { rice: null, containers, boxes, fridgeLede: t("meals.store.fridgeLede"), places, nights };
}
function defaultComponentPrepSteps(draft, solved, devices, people = 1, sessionId, burners = 2) {
  const kitchen = new Set(devices);
  const zh2 = getLocale() === "zh-CN";
  const steps = [];
  let idx = 1;
  const scopedBatches = sessionId ? draft.batches.filter((b) => b.session === sessionId) : draft.batches;
  const measureFor = (b) => {
    const sb = solved.batches.find((x) => x.id === b.id);
    return prepMeasureGrams(b.food, (sb?.totalGrams ?? 0) * people);
  };
  const measuredById = new Map(scopedBatches.map((b) => [b.id, measureFor(b)]));
  const routes = resolveSessionComponentRoutes(scopedBatches.map((b) => ({
    id: b.id,
    food: b.food,
    kind: b.kind,
    method: b.method,
    prepGrams: measuredById.get(b.id).prepGrams
  })), kitchen, burners);
  const sortedBatches = [...scopedBatches].sort((a, b) => {
    const ra = routes.get(a.id);
    const rb = routes.get(b.id);
    return rb.activeMin + rb.waitMin - (ra.activeMin + ra.waitMin);
  });
  const labelFor = (b) => {
    const measured = measuredById.get(b.id);
    const food = foodById(b.food);
    if (b.food === "egg") {
      if (measured.prepGrams > 0) {
        const count = Math.max(1, Math.round(measured.prepGrams / 50));
        return zh2 ? `鸡蛋 (${measured.prepGrams}g，约 ${count} 个)` : `egg (${measured.prepGrams}g, ~${count} eggs)`;
      }
      return zh2 ? "鸡蛋" : "egg";
    }
    const weightNote = measured.prepGrams > 0 ? measured.basis === "dry_for_cooked" ? zh2 ? ` (${measured.prepGrams}g 干米 → 约 ${measured.cookedGrams}g 熟)` : ` (${measured.prepGrams}g dry -> ~${measured.cookedGrams}g cooked)` : ` (${measured.prepGrams}g)` : "";
    return zh2 ? `${foodName2(b.food)}${weightNote}` : food ? `${food.en || b.food}${weightNote}` : b.food;
  };
  const coSteamEntries = sortedBatches.map((batch) => ({
    batch,
    measured: measuredById.get(batch.id),
    route: routes.get(batch.id),
    label: labelFor(batch)
  })).filter((x) => x.route.method === "steam" && (x.batch.kind === "veg" || x.batch.kind === "staple" && !isRiceFood(x.batch.food)));
  const basketGroups = [];
  let curGroup = [];
  let curGrams = 0;
  for (const entry of coSteamEntries) {
    if (curGroup.length > 0 && curGrams + entry.measured.prepGrams > 1200) {
      basketGroups.push(curGroup);
      curGroup = [];
      curGrams = 0;
    }
    curGroup.push(entry);
    curGrams += entry.measured.prepGrams;
  }
  if (curGroup.length > 0)
    basketGroups.push(curGroup);
  const mergedGroupByBatchId = new Map;
  const mergedCutIds = new Map;
  for (const group of basketGroups) {
    if (group.length >= 2) {
      mergedCutIds.set(group, []);
      for (const entry of group)
        mergedGroupByBatchId.set(entry.batch.id, group);
    }
  }
  for (const b of sortedBatches) {
    const label = labelFor(b);
    const route2 = routes.get(b.id);
    const actionText = zh2 ? route2.zh : route2.en;
    const mergedGroup = mergedGroupByBatchId.get(b.id);
    if (mergedGroup) {
      const cutId = String(idx++);
      const cutVerb = zh2 ? "洗净切块" : "Wash and cut";
      steps.push({
        id: cutId,
        text: `${cutVerb} ${label}`,
        device: "counter",
        pot: b.id,
        active: Math.max(1, route2.activeMin),
        wait: 0,
        after: []
      });
      const cutIds = mergedCutIds.get(mergedGroup);
      cutIds.push(cutId);
      if (cutIds.length === mergedGroup.length) {
        const itemsSummary = mergedGroup.map((x) => x.label).join(zh2 ? "、" : ", ");
        const waitMin = Math.max(...mergedGroup.map((x) => x.route.waitMin));
        steps.push({
          id: String(idx++),
          text: zh2 ? `同笼上锅蒸（${itemsSummary}）：分盘或分格码进蒸笼，水开上汽蒸 ${waitMin} 分钟至筷子可轻松扎透` : `Steam together (${itemsSummary}): arrange in steamer basket/tiers and steam ${waitMin} min until fork-tender`,
          device: kitchen.has("steamer") ? "steamer" : "stove",
          pot: null,
          active: 2,
          wait: waitMin,
          after: [...cutIds]
        });
      }
      continue;
    }
    if ((b.food === "beef_shank_raw" || b.food === "lean_beef") && route2.device === "pressure_cooker" && kitchen.has("stove")) {
      const cutId = String(idx++);
      const blanchId = String(idx++);
      const cookId = String(idx++);
      steps.push({
        id: cutId,
        text: zh2 ? `切大块 ${label}` : `Cut into chunks ${label}`,
        device: "counter",
        pot: b.id,
        active: 4,
        wait: 0,
        after: []
      });
      steps.push({
        id: blanchId,
        text: zh2 ? `${label}: 冷水下锅加姜葱料酒焯水去血沫，捞出洗净` : `${label}: blanch in cold water with ginger and scallion, skim and rinse`,
        device: "stove",
        pot: b.id,
        active: 2,
        wait: 5,
        after: [cutId]
      });
      steps.push({
        id: cookId,
        text: zh2 ? `${label}: 转入电压力锅加水与香料压熟（压好后冷藏切片）` : `${label}: transfer to pressure cooker and cook 30 min until tender, chill for slicing`,
        device: "pressure_cooker",
        pot: b.id,
        active: 1,
        wait: 30,
        after: [blanchId]
      });
      continue;
    }
    const prepId = String(idx++);
    if (route2.device === "counter" || route2.waitMin === 0) {
      steps.push({
        id: prepId,
        text: `${label}: ${actionText}`,
        device: route2.device === "counter" ? "counter" : route2.device,
        pot: b.id,
        active: Math.max(1, route2.activeMin),
        wait: 0,
        after: []
      });
    } else {
      const cutId = prepId;
      const cookId = String(idx++);
      const isPanSear = b.kind === "protein" && route2.method === "pan_sear";
      const cutVerb = zh2 ? b.food === "egg" ? "清洗准备" : isRiceFood(b.food) ? "淘洗称重" : isPanSear ? "改刀腌制（去腥入底味）" : b.kind === "protein" ? "改刀分装" : "洗净切块" : b.food === "egg" ? "Rinse and set out" : isRiceFood(b.food) ? "Rinse and measure" : isPanSear ? "Trim & marinate" : b.kind === "protein" ? "Trim/portion" : "Wash and cut";
      steps.push({
        id: cutId,
        text: `${cutVerb} ${label}`,
        device: "counter",
        pot: b.id,
        active: b.food === "egg" ? 1 : Math.max(1, route2.activeMin),
        wait: 0,
        after: []
      });
      steps.push({
        id: cookId,
        text: `${label}: ${actionText}`,
        device: route2.device,
        pot: b.id,
        active: isPanSear ? 4 : 1,
        wait: isPanSear ? Math.max(4, route2.waitMin - 2) : route2.waitMin,
        after: [cutId]
      });
    }
  }
  return steps;
}

// src/cooking/component/checks.ts
function hardComponentProblems(problems) {
  return problems.filter((p) => p.severity !== "warning");
}
var DAY_VEG2 = { realG: 300, deepShare: 0.5 };
var PART_AT4 = { morning: 0, afternoon: 1, evening: 2 };
var SLOT_AT5 = { lunch: 0.5, dinner: 1.5 };
var isPulse2 = (f) => f?.proteinCategory === "soy" || f?.proteinCategory === "legume";
var g2 = (n) => Math.round(n);
var dayWord2 = (day) => day === PREP_DAY ? "Day 0 (the prep day)" : `Day ${day}`;
var mealWord = (day, slot) => `Day ${day} ${slot}`;
function vegOf2(lines2) {
  let real = 0;
  let deep = 0;
  const kinds = new Set;
  for (const l of lines2) {
    const f = foodById(l.food);
    if (l.role !== "veg" || !f || f.aromatic)
      continue;
    real += l.grams;
    if (f.deepColor)
      deep += l.grams;
    kinds.add(l.food);
  }
  return { real, deep, kinds };
}
var vegShort2 = (v) => v.real < DAY_VEG2.realG || v.deep < DAY_VEG2.deepShare * v.real;
function structureProblems2(draft, lib, ctx) {
  const out = [];
  const n = draft.days.length;
  if (n < 1 || n > MAX_PLAN_DAYS) {
    out.push({
      rule: "days",
      message: `The plan has ${n} days; it covers 1 to ${MAX_PLAN_DAYS}.`
    });
    return out;
  }
  if (draft.sessions.length > MAX_PREP_SESSIONS) {
    out.push({
      rule: "sessions",
      message: `The draft has ${draft.sessions.length} prep sessions; at most ${MAX_PREP_SESSIONS} is allowed.`
    });
  }
  const sessionIds = new Set;
  const sessionTimes = new Set;
  for (const s of sortSessions(draft.sessions)) {
    if (!s.id || sessionIds.has(s.id)) {
      out.push({
        rule: "session",
        message: `Duplicate or empty prep session id "${s.id}".`
      });
      continue;
    }
    sessionIds.add(s.id);
    if (!(s.day >= PREP_DAY && s.day <= n) || !(s.part in PART_AT4)) {
      out.push({
        rule: "session",
        message: `Session ${s.id} is on day ${s.day} ${s.part}; it must be day 0..${n} and morning, afternoon, or evening.`
      });
      continue;
    }
    const timeKey = `${s.day}:${s.part}`;
    if (sessionTimes.has(timeKey)) {
      out.push({
        rule: "sessions",
        message: `Session ${s.id} shares ${dayWord2(s.day)} ${s.part} with another prep session; put each session at a different time.`
      });
    } else {
      sessionTimes.add(timeKey);
    }
    const slots = ctx.profile.cookSlots ?? [];
    const weekday = (ctx.startWeekday - 1 + s.day - 1 + 7) % 7 + 1;
    if (slots.length && !slots.some((c) => c.weekday === weekday && c.part === s.part)) {
      out.push({
        rule: "cook_slot",
        message: `Session ${s.id} is on ${dayWord2(s.day)} ${s.part}, outside the profile's cookSlots.`
      });
    }
  }
  const batchById = new Map;
  for (const b of draft.batches) {
    if (!b.id || batchById.has(b.id)) {
      out.push({ rule: "pot", batch: b.id, message: `Duplicate or empty batch id "${b.id}".` });
    } else {
      batchById.set(b.id, b);
    }
  }
  const batchMultiProtein = new Set;
  for (const d of draft.days) {
    for (const slot of ["lunch", "dinner"]) {
      if (d[slot].proteins.length >= 2) {
        for (const ref of d[slot].proteins) {
          if (isBatchRef(ref))
            batchMultiProtein.add(ref.batch);
        }
      }
    }
  }
  for (const b of draft.batches) {
    const food = foodById(b.food);
    if (!food) {
      out.push({ rule: "dish", batch: b.id, food: b.food, message: `Batch ${b.id}: unknown food "${b.food}".` });
      continue;
    }
    if (lib.foodBlocked(b.food)) {
      out.push({
        rule: "dish_blocked",
        batch: b.id,
        food: b.food,
        message: `Batch ${b.id}: ${food.zh} (${b.food}) is blocked by dislikes or unavailable.`
      });
    }
    const batchCheck = canBatchFood(b.food, b.kind);
    if (!batchCheck.ok) {
      const rule = food.proteinCategory === "seafood" || food.tags.includes("fish") || food.tags.includes("seafood") ? "fresh_fish" : "batch_kind";
      out.push({ rule, batch: b.id, food: b.food, message: `Batch ${b.id}: ${batchCheck.reason}` });
    }
    if (b.rawG !== undefined && b.kind !== "protein") {
      out.push({
        rule: "pot",
        batch: b.id,
        food: b.food,
        message: `Batch ${b.id} (${b.food}) is ${b.kind}; rawG overrides are only supported for protein batches.`
      });
    }
    const seenMeals = new Set;
    const validMeals = [];
    for (const m of b.meals) {
      if (!Number.isInteger(m.day) || m.day < 1 || m.day > n || m.slot !== "lunch" && m.slot !== "dinner") {
        out.push({
          rule: "pot_meals",
          batch: b.id,
          message: `Batch ${b.id}: invalid meal reference day=${String(m.day)} slot="${String(m.slot)}" (must be day 1..${n} and lunch or dinner).`
        });
        continue;
      }
      const key = `${m.day}:${m.slot}`;
      if (seenMeals.has(key)) {
        out.push({
          rule: "pot_link",
          batch: b.id,
          day: m.day,
          slot: m.slot,
          message: `Batch ${b.id}: duplicate meal entry ${mealWord(m.day, m.slot)}.`
        });
        continue;
      }
      seenMeals.add(key);
      const plate = draft.days[m.day - 1]?.[m.slot];
      const refs = plate ? [...plate.proteins, ...plate.staple ? [plate.staple] : [], ...plate.vegs] : [];
      if (!refs.some((ref) => isBatchRef(ref) && ref.batch === b.id)) {
        out.push({
          rule: "pot_link",
          batch: b.id,
          day: m.day,
          slot: m.slot,
          message: `Batch ${b.id} lists ${mealWord(m.day, m.slot)}, but that plate does not reference batch ${b.id}.`
        });
      } else {
        validMeals.push(m);
      }
    }
    if (!b.meals.length) {
      out.push({ rule: "pot_meals", batch: b.id, message: `Batch ${b.id} (${b.food}) has no meals assigned.` });
    } else if (b.rawG !== undefined) {
      const people = ctx.people ?? 1;
      const range = componentBatchRawRange(b.food, b.meals.length, people, batchMultiProtein.has(b.id));
      if (!Number.isFinite(b.rawG) || b.rawG <= 0) {
        out.push({ rule: "pot", batch: b.id, message: `Batch ${b.id}: rawG must be positive.` });
      } else if (range && (b.rawG < range.min || b.rawG > range.max)) {
        out.push({
          rule: "pot",
          batch: b.id,
          food: b.food,
          message: `Batch ${b.id} (${b.food}): rawG ${g2(b.rawG)}g is outside ${range.min}–${range.max}g for ${b.meals.length} meals (${people} person(s)).`
        });
      }
    }
    const session = draft.sessions.find((s) => s.id === b.session);
    if (!session) {
      out.push({ rule: "session", batch: b.id, message: `Batch ${b.id} references unknown session "${b.session}".` });
    } else if (session.part in PART_AT4) {
      for (const m of validMeals) {
        const after = m.day - session.day;
        if (after < 0 || after === 0 && SLOT_AT5[m.slot] < PART_AT4[session.part]) {
          out.push({
            rule: "fridge",
            batch: b.id,
            day: m.day,
            slot: m.slot,
            message: `Batch ${b.id}: ${mealWord(m.day, m.slot)} comes before prep session (${dayWord2(session.day)} ${session.part}).`
          });
        } else if (after > FRIDGE_DAYS_AFTER_COOK) {
          out.push({
            rule: "fridge",
            batch: b.id,
            day: m.day,
            slot: m.slot,
            message: `Batch ${b.id} (${b.food}): ${mealWord(m.day, m.slot)} is ${after} days after prep (max ${FRIDGE_DAYS_AFTER_COOK} fridge days).`
          });
        }
      }
    }
  }
  const riceUsed = new Set;
  const riceBySession = new Map;
  const recordRice = (food, day, slot, batchSession) => {
    riceUsed.add(food);
    const owner = batchSession ?? sessionForMeal(draft.sessions, { day, slot })?.id ?? "__pre__";
    const set = riceBySession.get(owner) ?? new Set;
    set.add(food);
    riceBySession.set(owner, set);
  };
  const checkRef = (ref, expectedKind, day, slot) => {
    const at = mealWord(day, slot);
    if (isBatchRef(ref)) {
      const b = batchById.get(ref.batch);
      if (!b) {
        out.push({ rule: "pot", day, slot, message: `${at}: references unknown batch "${ref.batch}".` });
        return;
      }
      if (b.kind !== expectedKind) {
        out.push({ rule: "batch_kind", day, slot, batch: b.id, message: `${at}: batch ${b.id} is ${b.kind}, not ${expectedKind}.` });
      }
      if (!b.meals.some((m) => m.day === day && m.slot === slot)) {
        out.push({ rule: "pot_link", day, slot, batch: b.id, message: `${at} uses batch ${b.id}, but the batch omits ${at}.` });
      }
      if (expectedKind === "staple" && isRiceFood(b.food))
        recordRice(b.food, day, slot, b.session);
      return;
    }
    const f = foodById(ref.food);
    if (!f) {
      out.push({ rule: "dish", day, slot, food: ref.food, message: `${at}: unknown ${expectedKind} food "${ref.food}".` });
      return;
    }
    if (lib.foodBlocked(ref.food)) {
      out.push({ rule: "dish_blocked", day, slot, food: ref.food, message: `${at}: ${f.zh} (${ref.food}) is blocked.` });
    }
    const freshCheck = canUseComponentFood(ref.food, expectedKind, "fresh");
    if (!freshCheck.ok) {
      out.push({
        rule: f.roles.includes(expectedKind === "protein" ? "protein" : expectedKind === "staple" ? "staple" : "veg") ? "batch_kind" : "dish_role",
        day,
        slot,
        food: ref.food,
        message: `${at}: ${freshCheck.reason}`
      });
    }
    if (expectedKind === "staple" && isRiceFood(ref.food))
      recordRice(ref.food, day, slot);
  };
  const refKey2 = (r) => isBatchRef(r) ? `batch:${r.batch}` : `food:${r.food}`;
  const checkPlate = (day, slot, plate) => {
    const at = mealWord(day, slot);
    if (plate.proteins.length < 1 || plate.proteins.length > 2) {
      out.push({ rule: "plate_protein", day, slot, message: `${at}: needs 1 to 2 proteins (got ${plate.proteins.length}).` });
    }
    const pKeys = new Set;
    for (const p of plate.proteins) {
      const k = refKey2(p);
      if (pKeys.has(k)) {
        out.push({ rule: "plate_protein", day, slot, message: `${at}: duplicate protein reference ${k}.` });
      }
      pKeys.add(k);
      checkRef(p, "protein", day, slot);
    }
    if (plate.staple)
      checkRef(plate.staple, "staple", day, slot);
    if (plate.vegs.length < 1 || plate.vegs.length > 3) {
      out.push({ rule: "plate_veg", day, slot, message: `${at}: needs 1 to 3 vegetables (got ${plate.vegs.length}).` });
    }
    const vKeys = new Set;
    for (const v of plate.vegs) {
      const k = refKey2(v);
      if (vKeys.has(k)) {
        out.push({ rule: "plate_veg", day, slot, message: `${at}: duplicate vegetable reference ${k}.` });
      }
      vKeys.add(k);
      checkRef(v, "veg", day, slot);
    }
    const sauce = sauceById(plate.sauce);
    if (!sauce) {
      out.push({ rule: "sauce", day, slot, message: `${at}: unknown dipping sauce "${plate.sauce}".` });
    } else {
      const blocked = sauceBlocked(sauce, lib);
      if (blocked) {
        out.push({
          rule: "sauce_blocked",
          day,
          slot,
          food: blocked,
          message: `${at}: dipping sauce ${sauce.nameEn} (${sauce.id}) uses blocked ingredient ${blocked}.`
        });
      }
    }
    if (plate.oil) {
      const oilFood = foodById(plate.oil);
      if (!oilFood || !oilFood.roles.includes("fat") || !isCookingOil(plate.oil) && plate.oil !== "sesame_oil") {
        out.push({
          rule: "fat",
          day,
          slot,
          food: plate.oil,
          message: `${at}: invalid oil "${plate.oil}". Use a cooking oil (olive_oil, canola_oil, peanut_oil, or sesame_oil).`
        });
      } else if (lib.foodBlocked(plate.oil)) {
        out.push({ rule: "dish_blocked", day, slot, food: plate.oil, message: `${at}: oil ${plate.oil} is blocked.` });
      }
    }
  };
  const includeBreakfast = draftIncludesMeal(draft, "breakfast");
  const includeSnack = draftIncludesMeal(draft, "snack");
  draft.days.forEach((d, idx) => {
    const day = idx + 1;
    if (includeBreakfast) {
      const bf = lib.dish(d.breakfast);
      if (!bf || bf.role !== "breakfast") {
        const block = lib.blocked(d.breakfast);
        out.push({
          rule: block ? "dish_blocked" : "dish",
          day,
          slot: "breakfast",
          ...block ? { food: block.food } : {},
          message: block ? `Day ${day} breakfast (${d.breakfast}) is blocked by ${block.food}.` : `Day ${day}: invalid or missing breakfast "${d.breakfast}".`
        });
      }
    }
    if (includeSnack) {
      for (const fId of d.fruit) {
        const f = foodById(fId);
        if (!f?.roles.includes("fruit")) {
          out.push({ rule: "fruit_food", day, food: fId, message: `Day ${day}: "${fId}" is not a valid fruit.` });
        } else if (lib.foodBlocked(fId)) {
          out.push({ rule: "dish_blocked", day, food: fId, message: `Day ${day}: fruit ${fId} is blocked.` });
        }
      }
    }
    checkPlate(day, "lunch", d.lunch);
    checkPlate(day, "dinner", d.dinner);
  });
  if (draft.sessions.length <= 1) {
    if (riceUsed.size > 1) {
      out.push({
        rule: "one_rice",
        message: `Plan uses ${riceUsed.size} rice varieties (${[...riceUsed].join(", ")}); use at most one rice variety per plan.`
      });
    }
  } else {
    for (const [scope, varieties] of riceBySession) {
      if (varieties.size > 1) {
        const label = scope === "__pre__" ? "before the first session" : `in session "${scope}"`;
        out.push({
          rule: "one_rice",
          message: `Plan uses ${varieties.size} rice varieties ${label} (${[...varieties].join(", ")}); use at most one rice variety per session window.`
        });
      }
    }
  }
  return out;
}
var mainLines2 = (d) => [...d.meals.lunch.lines, ...d.meals.dinner.lines];
var dayLines2 = (d) => [...d.meals.breakfast.lines, ...mainLines2(d), ...d.fruit, ...d.snack];
var SOFT_SODIUM_TARGET_MG2 = 1800;
function solvedProblems2(plan, draft, lib, shopping) {
  const out = [];
  const n = plan.days.length;
  const includeBreakfast = draftIncludesMeal(draft, "breakfast");
  const includeSnack = draftIncludesMeal(draft, "snack");
  const isPartialMeals = !includeBreakfast || !includeSnack;
  const meals = plan.days.flatMap((d) => ["breakfast", "lunch", "dinner"].map((slot) => ({ day: d.day, slot, lines: d.meals[slot].lines })));
  const mainMeals = meals.filter((m) => m.slot !== "breakfast");
  const red = mainMeals.filter((m) => m.lines.some((l) => l.source === "main" && l.role === "protein" && foodById(l.food)?.proteinCategory === "meat"));
  if (red.length > redMeatCap(n)) {
    out.push({
      rule: "red_meat",
      severity: "warning",
      message: `Red meat appears in ${red.length} main meals; a ${n}-day plan allows at most ${redMeatCap(n)}.`,
      over: red.length - redMeatCap(n)
    });
  }
  const legumeDay = plan.days.map((d) => dayLines2(d).some((l) => (l.role === "protein" || l.role === "staple") && isPulse2(foodById(l.food))));
  const span = Math.min(3, n);
  for (let start = 0;start + span <= n; start++) {
    if (!legumeDay.slice(start, start + span).some(Boolean)) {
      out.push({
        rule: "legumes",
        severity: "warning",
        day: start + 1,
        over: 1,
        message: `No beans, tofu, or soy milk in ${span === n ? "the plan" : `Days ${start + 1}..${start + span}`}.`
      });
    }
  }
  let servings = 0;
  let whole = 0;
  for (const m of meals) {
    const staples = m.lines.filter((l) => l.role === "staple" && !isPulse2(foodById(l.food)));
    for (const l of staples) {
      servings++;
      if (foodById(l.food)?.wholeGrain)
        whole++;
    }
  }
  if (servings > 0 && whole < WHOLE_GRAIN_SHARE * servings) {
    out.push({
      rule: "whole_grain",
      severity: "warning",
      over: Math.ceil(WHOLE_GRAIN_SHARE * servings) - whole,
      message: `${whole} of ${servings} staple servings are whole grain; at least half must be.`
    });
  }
  const allVegKinds = new Set;
  for (const d of plan.days) {
    for (const slot of ["breakfast", "lunch", "dinner"]) {
      for (const l of d.meals[slot].lines) {
        const f = foodById(l.food);
        if (!f) {
          out.push({ rule: "dish", day: d.day, slot, food: l.food, message: `${mealWord(d.day, slot)}: solver emitted unknown food "${l.food}".` });
        } else if (lib.foodBlocked(l.food)) {
          out.push({ rule: "dish_blocked", day: d.day, slot, food: l.food, message: `${mealWord(d.day, slot)}: blocked food "${l.food}" cannot appear in solved plan.` });
        }
      }
    }
    for (const l of [...d.fruit, ...d.snack]) {
      const f = foodById(l.food);
      if (!f) {
        out.push({ rule: "dish", day: d.day, food: l.food, message: `Day ${d.day}: solver emitted unknown food "${l.food}".` });
      } else if (lib.foodBlocked(l.food)) {
        out.push({ rule: "dish_blocked", day: d.day, food: l.food, message: `Day ${d.day}: blocked food "${l.food}" cannot appear in snack/fruit.` });
      }
    }
    const v = vegOf2(mainLines2(d));
    if (vegShort2(v)) {
      out.push({
        rule: "vegetables",
        day: d.day,
        over: Math.max(0, DAY_VEG2.realG - v.real) + Math.max(0, DAY_VEG2.deepShare * Math.max(v.real, DAY_VEG2.realG) - v.deep),
        message: `Day ${d.day} has ${g2(v.real)}g real vegetables (${g2(v.deep)}g deep-colored); needs >= ${DAY_VEG2.realG}g and >= 50% deep-colored.`
      });
    }
    const kinds = vegOf2(dayLines2(d)).kinds;
    for (const k of kinds)
      allVegKinds.add(k);
    if (kinds.size < 2) {
      out.push({ rule: "veg_variety", severity: "warning", day: d.day, over: 2 - kinds.size, message: `Day ${d.day} has only ${kinds.size} vegetable kind; needs >= 2.` });
    }
    if (includeSnack) {
      const fruit = d.fruit.length + d.meals.breakfast.lines.filter((l) => l.role === "fruit").length;
      if (fruit < FRUIT_PORTIONS.min || fruit > FRUIT_PORTIONS.max) {
        out.push({ rule: "fruit", severity: "warning", day: d.day, over: Math.abs(fruit - 2), message: `Day ${d.day} has ${fruit} fruit portions (needs ${FRUIT_PORTIONS.min}..${FRUIT_PORTIONS.max}).` });
      }
    }
    if (!hasCalciumSource(dayLines2(d))) {
      out.push({
        rule: "calcium",
        severity: "warning",
        day: d.day,
        over: 1 - calciumSources(dayLines2(d)),
        message: `Day ${d.day} lacks a full calcium source (milk, yogurt, firm/dried tofu, sesame paste, sardines, or bok choy/gai lan).`
      });
    }
    if (d.totals.sodium > DAY_SODIUM_MG) {
      out.push({
        rule: "sodium",
        day: d.day,
        over: d.totals.sodium - DAY_SODIUM_MG,
        message: `Day ${d.day} sodium is ${g2(d.totals.sodium)}mg (max ${DAY_SODIUM_MG}mg).`
      });
    } else if (d.totals.sodium > SOFT_SODIUM_TARGET_MG2) {
      out.push({
        rule: "sodium",
        severity: "warning",
        day: d.day,
        over: d.totals.sodium - SOFT_SODIUM_TARGET_MG2,
        message: `Day ${d.day} sodium is ${g2(d.totals.sodium)}mg (approaching ${DAY_SODIUM_MG}mg limit; soft target ${SOFT_SODIUM_TARGET_MG2}mg).`
      });
    }
    if (isPartialMeals) {
      const includedMeals = ALL_COMPONENT_MEALS.filter((m) => draftIncludesMeal(draft, m));
      const includedProtTarget = includedMeals.reduce((sum, slot) => sum + (d.target.meals[slot]?.protein ?? 0), 0);
      const floor = 0.85 * includedProtTarget;
      if (d.totals.protein < floor) {
        const mealLabels = includedMeals.join(", ");
        out.push({
          rule: "protein",
          severity: "warning",
          day: d.day,
          over: floor - d.totals.protein,
          message: `Day ${d.day} planned meals provide only ${g2(d.totals.protein)}g protein, below the ${g2(Math.round(floor))}g floor for ${mealLabels}.`
        });
      }
    } else if (d.totals.protein < DAY_PROTEIN_FLOOR * d.target.protein) {
      out.push({
        rule: "protein",
        day: d.day,
        over: DAY_PROTEIN_FLOOR * d.target.protein - d.totals.protein,
        message: `Day ${d.day} protein ${g2(d.totals.protein)}g is below 90% of ${g2(d.target.protein)}g.`
      });
    }
    const highProteinThreshold = Math.round(d.target.protein * 1.15);
    if (d.totals.protein > highProteinThreshold) {
      const excess = Math.round(d.totals.protein - d.target.protein);
      out.push({
        rule: "protein_high",
        severity: "warning",
        day: d.day,
        over: excess,
        message: `Day ${d.day} protein ${g2(d.totals.protein)}g is +${excess}g over target ${g2(d.target.protein)}g (>115% threshold ${highProteinThreshold}g).`
      });
    }
    if (!isPartialMeals && d.totals.kcal < DAY_KCAL_FLOOR * d.target.kcal) {
      out.push({
        rule: "kcal",
        day: d.day,
        over: DAY_KCAL_FLOOR * d.target.kcal - d.totals.kcal,
        message: `Day ${d.day} calories ${g2(d.totals.kcal)} kcal are below 90% of ${g2(d.target.kcal)} kcal.`
      });
    }
    if (!isPartialMeals && d.totals.fat < d.target.fatFloor - 1) {
      out.push({
        rule: "fat",
        day: d.day,
        over: d.target.fatFloor - d.totals.fat,
        message: `Day ${d.day} fat ${g2(d.totals.fat)}g is below fat floor ${g2(d.target.fatFloor)}g.`
      });
    }
  }
  if (allVegKinds.size < vegKindsMinimum(n)) {
    out.push({
      rule: "veg_variety",
      severity: "warning",
      over: vegKindsMinimum(n) - allVegKinds.size,
      message: `Plan has ${allVegKinds.size} vegetable kinds; needs >= ${vegKindsMinimum(n)}.`
    });
  }
  const proteins = meals.flatMap((m) => m.lines.filter((l) => l.role === "protein").map((l) => ({ ...m, food: foodById(l.food) })));
  const pKinds = new Set(proteins.map((p) => p.food?.proteinCategory).filter(Boolean));
  if (pKinds.size < proteinKindsMinimum(n)) {
    out.push({
      rule: "protein_variety",
      severity: "warning",
      over: proteinKindsMinimum(n) - pKinds.size,
      message: `Plan uses ${pKinds.size} protein categories; needs >= ${proteinKindsMinimum(n)}.`
    });
  }
  const perFood = new Map;
  for (const m of mainMeals) {
    for (const l of m.lines) {
      if (l.source !== "main" || l.role !== "protein")
        continue;
      perFood.set(l.food, (perFood.get(l.food) ?? new Set).add(`${m.day}:${m.slot}`));
    }
  }
  const maxPerProtein = sameProteinMaxMeals(n);
  for (const [food, at] of perFood) {
    if (at.size > maxPerProtein) {
      out.push({
        rule: "same_protein",
        severity: "warning",
        food,
        over: at.size - maxPerProtein,
        message: `${food} appears in ${at.size} main meals (max ${maxPerProtein}).`
      });
    }
  }
  const fishWanted = fishMinimum(n);
  const canFish = ["salmon", "cod", "frozen_tilapia_fillet", "basa_fillet", "frozen_shrimp", "white_shrimp", "canned_tuna_water", "canned_salmon", "canned_sardine", "canned_mackerel_tomato"].some((id) => !lib.foodBlocked(id));
  const fishCount = meals.filter((m) => m.lines.some((l) => {
    const f = foodById(l.food);
    return l.role === "protein" && f && isFishOrSeafood(f);
  })).length;
  if (canFish && fishCount < fishWanted) {
    out.push({ rule: "fish", severity: "warning", over: fishWanted - fishCount, message: `Plan needs at least ${fishWanted} fish/seafood meal(s).` });
  }
  for (const line2 of shopping) {
    if (!leftoverMatters(line2) || !line2.leftover)
      continue;
    const food = foodById(line2.food);
    out.push({
      rule: "leftover",
      food: line2.food,
      over: line2.leftover.grams,
      message: `${food ? shownName(food) : line2.food} (${line2.food}) leaves ${g2(line2.leftover.grams)}g unused before Day ${line2.leftover.spoilsDay}.`
    });
  }
  return out;
}
function checkComponentDraft(input, ctx, opts = {}) {
  const lib = ctx.library ?? planLibrary(ctx.profile);
  const draft = JSON.parse(JSON.stringify(input));
  const structure = structureProblems2(draft, lib, ctx);
  if (structure.length || ctx.targets.length < draft.days.length) {
    return { problems: structure, notes: [], draft, plan: null, shopping: [], storage: null };
  }
  const people = ctx.people ?? 1;
  const plan = solveComponentDraft(draft, lib, ctx.targets, people);
  const shopping = componentPackList(plan, draft, people);
  const storage = opts.storage === false ? null : planComponentStorage({ draft, plan, shopping, profile: ctx.profile, library: lib, people });
  const notes = [];
  const includeBreakfast = draftIncludesMeal(draft, "breakfast");
  const includeSnack = draftIncludesMeal(draft, "snack");
  if (!includeBreakfast || !includeSnack) {
    const includedLabels = ALL_COMPONENT_MEALS.filter((m) => draftIncludesMeal(draft, m));
    const zh2 = getLocale() === "zh-CN";
    const mealLabels = zh2 ? includedLabels.join("、") : includedLabels.join(", ");
    for (const d of plan.days) {
      const kcalGap = Math.max(0, Math.round(d.target.kcal - d.totals.kcal));
      const proteinGap = Math.max(0, Math.round(d.target.protein - d.totals.protein));
      const fatGap = d.totals.fat < d.target.fatFloor ? Math.round(d.target.fatFloor - d.totals.fat) : 0;
      notes.push(zh2 ? `第 ${d.day} 天（仅${mealLabels}）提供 ${g2(d.totals.kcal)} kcal / ${g2(d.totals.protein)}g 蛋白 / ${g2(d.totals.fat)}g 脂肪，距全天目标还差约 ${kcalGap} kcal / ${proteinGap}g 蛋白${fatGap > 0 ? ` / ${fatGap}g 脂肪` : ""}，可由未排餐次自行补充。` : `Day ${d.day} (${mealLabels} only): ${g2(d.totals.kcal)} kcal / ${g2(d.totals.protein)}g P / ${g2(d.totals.fat)}g F; gap vs full-day target ~${kcalGap} kcal / ${proteinGap}g P${fatGap > 0 ? ` / ${fatGap}g F` : ""} for self-managed meals.`);
    }
  }
  for (const d of plan.days) {
    if (d.snack.length) {
      const what = d.snack.map((l) => `${foodById(l.food)?.zh ?? l.food} ${g2(l.grams)}g`).join(" + ");
      notes.push(getLocale() === "zh-CN" ? `第 ${d.day} 天补充加餐（${what}）以满足热量目标。` : `Added snack (${what}) on Day ${d.day} to meet calorie target.`);
    }
  }
  return {
    problems: solvedProblems2(plan, draft, lib, shopping),
    notes,
    draft,
    plan,
    shopping,
    storage
  };
}

// src/cooking/component/auto.ts
var FRUIT_ORDER = ["apple", "banana", "orange", "mandarin", "pear", "kiwi"];
var DEFAULT_SAUCE_PRIORITY = [
  "chopped_chili_soy",
  "sesame_soy",
  "black_pepper_garlic",
  "lemon_herb_olive",
  "teriyaki_ginger"
];
var PROTEIN_FAMILY = {
  chicken_breast: "chicken_breast",
  chicken_tender: "chicken_breast",
  ready_chicken_breast: "chicken_breast",
  beef_shank_raw: "beef",
  lean_beef: "beef",
  braised_beef_shank: "beef",
  beef_hotpot_slices: "beef",
  lean_pork_leg: "pork",
  pork_tenderloin: "pork",
  frozen_shrimp: "shrimp",
  white_shrimp: "shrimp",
  basa_fillet: "white_fish",
  frozen_tilapia_fillet: "white_fish",
  cod: "white_fish",
  salmon: "salmon",
  canned_salmon: "salmon",
  dried_tofu: "dried_tofu",
  spiced_dried_tofu: "dried_tofu"
};
var FOOD_HINT_ALIASES = {
  白米饭: "rice_cooked",
  米饭: "rice_cooked",
  大米: "rice_cooked",
  "white rice": "rice_cooked",
  糙米饭: "brown_rice_cooked",
  糙米: "brown_rice_cooked",
  杂粮饭: "multigrain_rice_raw"
};
var proteinFamily = (id) => PROTEIN_FAMILY[id] ?? id;
var PRIMARY_PROTEIN_POOL = [
  "chicken_thigh",
  "chicken_breast",
  "chicken_tender",
  "ready_chicken_breast",
  "beef_shank_raw",
  "lean_beef",
  "braised_beef_shank",
  "lean_pork_leg",
  "pork_tenderloin",
  "frozen_shrimp",
  "white_shrimp",
  "salmon",
  "cod",
  "basa_fillet",
  "frozen_tilapia_fillet",
  "canned_tuna_water",
  "canned_salmon"
];
var PRIMARY_PROTEIN_SET = new Set(PRIMARY_PROTEIN_POOL);
var SECONDARY_PROTEIN_POOL = [...new Set([...BATCH_PROTEIN_IDS, ...FRESH_PROTEIN_IDS])].filter((id) => !PRIMARY_PROTEIN_SET.has(id));
var CALCIUM_BREAKFAST_PRIORITY = ["milk_toast_boiled_egg", "yogurt_oats_blueberry_walnut", "yogurt_blueberry_toast_egg", "chicken_wrap_milk"];
var LOW_SODIUM_VEG_TOPUPS = [
  "frozen_broccoli",
  "frozen_spinach",
  "carrot",
  "frozen_green_beans",
  "pumpkin",
  "red_bell_pepper",
  "red_cabbage",
  "tomato",
  "cucumber",
  "zucchini",
  "green_pepper",
  "frozen_cauliflower"
];
var LEAFY_GREEN_IDS = new Set([
  "bok_choy",
  "pak_choi_white",
  "spinach",
  "frozen_spinach",
  "choy_sum",
  "gai_lan",
  "romaine"
]);
var VEG_SHELF_RANK2 = {
  "d1-2": 0,
  "d3-5": 1,
  w1: 2,
  w2plus: 3,
  pantry: 4
};
var vegShelfRank2 = (food) => food.category === "frozen" || food.keeps === "pantry" ? 4 : VEG_SHELF_RANK2[food.keeps] ?? 4;
function cloneDraft2(d) {
  return JSON.parse(JSON.stringify(d));
}
function defaultSessionFor(ctx, days, startOffset = 0) {
  const slots = ctx.profile.cookSlots ?? [];
  const candidates = [];
  if (startOffset > 0) {
    candidates.push({ day: 0, part: "evening" }, { day: 0, part: "afternoon" }, { day: 0, part: "morning" });
  }
  candidates.push({ day: 1, part: "morning" }, { day: 1, part: "afternoon" }, { day: 1, part: "evening" });
  for (let day = 2;day <= days; day++) {
    candidates.push({ day, part: "morning" }, { day, part: "afternoon" }, { day, part: "evening" });
  }
  if (slots.length) {
    for (const c of candidates) {
      const weekday = (ctx.startWeekday - 1 + c.day - 1 + 7) % 7 + 1;
      if (slots.some((s) => s.weekday === weekday && s.part === c.part)) {
        return { id: "s1", day: c.day, part: c.part };
      }
    }
  }
  const first = candidates[0] ?? { day: 1, part: "morning" };
  return { id: "s1", day: first.day, part: first.part };
}
function usableBreakfasts(lib) {
  return lib.all().map((d) => lib.dish(d.id)).filter((d) => !!d && d.role === "breakfast" && d.equipment.every((e) => lib.kitchen.has(e)));
}
function usableFruits(lib) {
  const ok = (f) => f.roles.includes("fruit") && !lib.foodBlocked(f.id) && !(buyFor(f, fruitPortionG(f)).by === "pack" && (f.keeps === "d1-2" || f.keeps === "d3-5"));
  const ordered = FRUIT_ORDER.map((id) => foodById(id)).filter((f) => !!f && ok(f));
  return (ordered.length ? ordered : FOODS.filter(ok)).map((f) => f.id);
}
function breakfastCalcium(d) {
  return calciumSources(d.ingredients);
}
function sessionForBatchMeal(sessions, day, slot) {
  const owner = sessionForMeal(sessions, { day, slot });
  if (!owner)
    return null;
  const diff = day - owner.day;
  return diff >= 0 && diff <= FRIDGE_DAYS_AFTER_COOK ? owner : null;
}
function slotAllowedByProfile(ctx, day, part) {
  const slots = ctx.profile.cookSlots ?? [];
  if (!slots.length)
    return true;
  const weekday = (ctx.startWeekday - 1 + day - 1 + 7) % 7 + 1;
  return slots.some((s) => s.weekday === weekday && s.part === part);
}
function defaultSessionsFor(ctx, days, startOffset, opts) {
  const maxAllowed = days >= 2 ? MAX_PREP_SESSIONS : 1;
  const targetCount = opts.prepDay2 !== undefined && opts.prepPart2 ? Math.min(maxAllowed, 2) : opts.sessions === 1 || opts.sessions === 2 ? Math.min(maxAllowed, opts.sessions) : days >= 4 ? 2 : 1;
  if (targetCount === 1) {
    const s12 = opts.prepDay !== undefined && opts.prepPart ? { id: "s1", day: opts.prepDay, part: opts.prepPart } : defaultSessionFor(ctx, days, startOffset);
    return [s12];
  }
  let s1;
  if (opts.prepDay !== undefined && opts.prepPart) {
    s1 = { id: "s1", day: opts.prepDay, part: opts.prepPart };
  } else {
    const s1Candidates = [];
    if (startOffset > 0) {
      s1Candidates.push({ day: 0, part: "evening" }, { day: 0, part: "afternoon" }, { day: 0, part: "morning" });
    }
    s1Candidates.push({ day: 1, part: "morning" }, { day: 1, part: "afternoon" }, { day: 1, part: "evening" });
    if (days >= 3) {
      s1Candidates.push({ day: 2, part: "morning" }, { day: 2, part: "afternoon" }, { day: 2, part: "evening" });
    }
    const picked = s1Candidates.find((c) => slotAllowedByProfile(ctx, c.day, c.part)) ?? (startOffset > 0 ? { day: 0, part: "evening" } : { day: 1, part: "morning" });
    s1 = { id: "s1", day: picked.day, part: picked.part };
  }
  let s2;
  if (opts.prepDay2 !== undefined && opts.prepPart2) {
    s2 = { id: "s2", day: opts.prepDay2, part: opts.prepPart2 };
  } else {
    const preferredS2 = s1.day === 0 ? { day: Math.min(days, 4), part: "morning" } : { day: days >= 5 ? 4 : Math.min(days, 3), part: days >= 5 ? "evening" : "morning" };
    const s1At = s1.day * 10 + SESSION_PART_ORDER[s1.part];
    const s2Candidates = [preferredS2];
    for (let day = s1.day;day <= days; day++) {
      for (const part of ["morning", "afternoon", "evening"]) {
        const at = day * 10 + SESSION_PART_ORDER[part];
        if (at <= s1At)
          continue;
        if (day === preferredS2.day && part === preferredS2.part)
          continue;
        if (days - day > FRIDGE_DAYS_AFTER_COOK)
          continue;
        if (day - s1.day > FRIDGE_DAYS_AFTER_COOK + 1)
          continue;
        if (day - s1.day === FRIDGE_DAYS_AFTER_COOK + 1 && part !== "morning")
          continue;
        s2Candidates.push({ day, part });
      }
    }
    const coversAll = (c) => {
      const pair = sortSessions([s1, { id: "s2", day: c.day, part: c.part }]);
      for (let d = 1;d <= days; d++) {
        for (const sl of ["lunch", "dinner"]) {
          if (!sessionForBatchMeal(pair, d, sl))
            return false;
        }
      }
      return true;
    };
    const picked = s2Candidates.find((c) => coversAll(c) && slotAllowedByProfile(ctx, c.day, c.part)) ?? s2Candidates.find((c) => slotAllowedByProfile(ctx, c.day, c.part)) ?? preferredS2;
    s2 = { id: "s2", day: picked.day, part: picked.part };
  }
  return sortSessions([s1, s2]);
}
function autoBatchRepeats(draft) {
  if (draft.batches.length > 0 || draft.sessions.length === 0)
    return;
  const counts = new Map;
  draft.days.forEach((d, idx) => {
    const day = idx + 1;
    for (const slot of ["lunch", "dinner"]) {
      const owner = sessionForBatchMeal(draft.sessions, day, slot);
      if (!owner)
        continue;
      const plate = d[slot];
      const add = (kind, ref) => {
        if (isBatchRef(ref))
          return;
        if (!canBatchFood(ref.food, kind).ok)
          return;
        const k = `${owner.id}:${kind}:${ref.food}`;
        const cur = counts.get(k) ?? { sessionId: owner.id, kind, food: ref.food, meals: [] };
        if (!cur.meals.some((m) => m.day === day && m.slot === slot))
          cur.meals.push({ day, slot });
        counts.set(k, cur);
      };
      for (const p of plate.proteins)
        add("protein", p);
      if (plate.staple)
        add("staple", plate.staple);
      for (const v of plate.vegs)
        add("veg", v);
    }
  });
  let bIdx = 1;
  for (const item of counts.values()) {
    if (item.meals.length < 2)
      continue;
    const id = `b${bIdx++}`;
    draft.batches.push({
      id,
      kind: item.kind,
      food: item.food,
      session: item.sessionId,
      meals: item.meals
    });
    for (const m of item.meals) {
      const plate = draft.days[m.day - 1][m.slot];
      if (item.kind === "protein") {
        plate.proteins = plate.proteins.map((r) => !isBatchRef(r) && r.food === item.food ? { batch: id } : r);
      } else if (item.kind === "staple" && plate.staple && !isBatchRef(plate.staple) && plate.staple.food === item.food) {
        plate.staple = { batch: id };
      } else if (item.kind === "veg") {
        plate.vegs = plate.vegs.map((r) => !isBatchRef(r) && r.food === item.food ? { batch: id } : r);
      }
    }
  }
}
function fillComponentDraft(picks, ctx, opts = {}) {
  const lib = ctx.library ?? planLibrary(ctx.profile);
  const draft = cloneDraft2(picks);
  const n = draft.days.length;
  const includeBreakfast = draftIncludesMeal(draft, "breakfast");
  const includeSnack = draftIncludesMeal(draft, "snack");
  const proteinAllowedOnPlate = (fid) => !lib.foodBlocked(fid) && (!opts.allowedMainProteins || opts.allowedMainProteins.has(fid));
  if (draft.batches.length > 0 && draft.sessions.length === 0) {
    draft.sessions.push(defaultSessionFor(ctx, n, opts.startOffset ?? 0));
    for (const b of draft.batches) {
      if (!b.session)
        b.session = draft.sessions[0].id;
    }
  }
  autoBatchRepeats(draft);
  const breakfasts = usableBreakfasts(lib);
  const fruits = usableFruits(lib).slice(0, 3);
  const pinnedBf = new Set(draft.days.flatMap((d, i) => d.breakfast ? [i + 1] : []));
  const bfHasLeftoverRisk = (d) => d.ingredients.some((l) => {
    const f = foodById(l.food);
    return !!f && leftoverChecked(f);
  });
  const bfHasLegume = (bfId) => lib.dish(bfId)?.ingredients.some((l) => ["soy", "legume"].includes(foodById(l.food)?.proteinCategory ?? "")) ?? false;
  const bfSodium = (d, day) => {
    const t2 = ctx.targets[day - 1];
    if (!t2)
      return 9999;
    const grown = growBreakfast(d.ingredients, t2);
    return grown.reduce((s, l) => s + (foodById(l.food)?.sodium ?? 0) * l.grams / 100, 0);
  };
  const bfOverlap = (a, b) => {
    const setA = new Set(a.ingredients.map((l) => l.food));
    let hit = 0;
    for (const l of b.ingredients)
      if (setA.has(l.food))
        hit++;
    return hit;
  };
  const syncFruit = (dayIdx) => {
    if (!includeSnack || !fruits.length)
      return;
    const d = draft.days[dayIdx];
    const bfDish = includeBreakfast ? lib.dish(d.breakfast) : undefined;
    const own = bfDish?.ingredients.filter((l) => l.role === "fruit").length ?? 0;
    const want = Math.max(0, FRUIT_PORTIONS.min - own);
    while (d.fruit.length < want) {
      d.fruit.push(fruits[(2 * dayIdx + d.fruit.length) % fruits.length]);
    }
  };
  const bfPool = [];
  if (includeBreakfast && breakfasts.length) {
    const ranked1 = [...breakfasts].sort((a, b) => {
      const loDiff = (bfHasLeftoverRisk(a) ? 1 : 0) - (bfHasLeftoverRisk(b) ? 1 : 0);
      if (loDiff !== 0)
        return loDiff;
      const caDiff = (breakfastCalcium(b) >= 1 ? 1 : 0) - (breakfastCalcium(a) >= 1 ? 1 : 0);
      if (caDiff !== 0)
        return caDiff;
      return bfSodium(a, 1) - bfSodium(b, 1);
    });
    const bf1 = ranked1[0];
    if (bf1) {
      bfPool.push(bf1);
      if (n >= 3 && breakfasts.length > 1) {
        const ranked2 = breakfasts.filter((b) => b.id !== bf1.id).sort((a, b) => {
          const loDiff = (bfHasLeftoverRisk(a) ? 1 : 0) - (bfHasLeftoverRisk(b) ? 1 : 0);
          if (loDiff !== 0)
            return loDiff;
          const legDiff = (bfHasLegume(b.id) ? 1 : 0) - (bfHasLegume(a.id) ? 1 : 0);
          if (legDiff !== 0)
            return legDiff;
          const ovDiff = bfOverlap(bf1, b) - bfOverlap(bf1, a);
          if (ovDiff !== 0)
            return ovDiff;
          return bfSodium(a, 1) - bfSodium(b, 1);
        });
        if (ranked2[0])
          bfPool.push(ranked2[0]);
      }
    }
  }
  let unpinnedIdx = 0;
  draft.days.forEach((d, idx) => {
    if (includeBreakfast && !d.breakfast && bfPool.length) {
      d.breakfast = bfPool[unpinnedIdx % bfPool.length].id;
      unpinnedIdx++;
    }
    if (includeSnack && !d.fruit.length && fruits.length) {
      syncFruit(idx);
    }
  });
  if (opts.keepUserPlates) {
    return checkComponentDraft(draft, ctx, { storage: true });
  }
  let res = checkComponentDraft(draft, ctx, { storage: false });
  const allowedSauces = allDippingSauces().filter((s) => sauceBlocked(s, lib) === null).sort((a, b) => sauceTotals(a).sodium - sauceTotals(b).sodium);
  const dayHasLegume = (dayNum) => {
    const dy = draft.days[dayNum - 1];
    if (!dy)
      return false;
    if (bfHasLegume(dy.breakfast))
      return true;
    return ["lunch", "dinner"].some((sl) => dy[sl].proteins.some((pr2) => {
      const fid = isBatchRef(pr2) ? draft.batches.find((b) => b.id === pr2.batch)?.food ?? "" : pr2.food;
      return ["soy", "legume"].includes(foodById(fid)?.proteinCategory ?? "");
    }));
  };
  const canDropDayLegume = (dayNum) => {
    const span = Math.min(3, n);
    for (let start = 1;start + span - 1 <= n; start++) {
      const end = start + span - 1;
      if (dayNum < start || dayNum > end)
        continue;
      let hasOther = false;
      for (let k = start;k <= end; k++) {
        if (k !== dayNum && dayHasLegume(k)) {
          hasOther = true;
          break;
        }
      }
      if (!hasOther)
        return false;
    }
    return true;
  };
  const safeBreakfasts = breakfasts.filter((b) => !bfHasLeftoverRisk(b));
  const preferredBreakfasts = safeBreakfasts.length ? safeBreakfasts : breakfasts;
  const hasActiveProblems = (probs) => (opts.respectStaples ? hardComponentProblems(probs) : probs).length > 0;
  const maxRepairSteps = Math.max(16, n * 6);
  for (let step = 0;step < maxRepairSteps && hasActiveProblems(res.problems) && res.plan; step++) {
    let changed = false;
    for (const p of res.problems) {
      if (p.rule === "calcium" && p.day) {
        const d = draft.days[p.day - 1];
        const ses = allowedSauces.find((s) => s.id === "sesame_soy");
        if (ses && d.dinner.sauce !== ses.id && bfHasLegume(d.breakfast) && !canDropDayLegume(p.day)) {
          d.dinner.sauce = ses.id;
          changed = true;
          break;
        }
        if (includeBreakfast && !pinnedBf.has(p.day) && (!bfHasLegume(d.breakfast) || canDropDayLegume(p.day))) {
          const caBf = preferredBreakfasts.find((b) => breakfastCalcium(b) >= 1 && b.id !== d.breakfast) ?? CALCIUM_BREAKFAST_PRIORITY.map((id) => preferredBreakfasts.find((b) => b.id === id)).find(Boolean);
          if (caBf && caBf.id !== d.breakfast) {
            d.breakfast = caBf.id;
            syncFruit(p.day - 1);
            changed = true;
            break;
          }
        }
        if (ses && d.dinner.sauce !== ses.id) {
          d.dinner.sauce = ses.id;
          changed = true;
          break;
        }
        if (!lib.foodBlocked("bok_choy")) {
          if (!d.lunch.vegs.some((v) => !isBatchRef(v) && v.food === "bok_choy") && d.lunch.vegs.length < 3) {
            d.lunch.vegs.push({ food: "bok_choy" });
            changed = true;
          }
          if (!d.dinner.vegs.some((v) => !isBatchRef(v) && v.food === "bok_choy") && d.dinner.vegs.length < 3) {
            d.dinner.vegs.push({ food: "bok_choy" });
            changed = true;
          }
          if (changed)
            break;
        }
      }
      if (p.rule === "legumes" && p.day) {
        const targetDay = Math.min(n, p.day + Math.min(3, n) - 1);
        const d = draft.days[targetDay - 1];
        const soyBf = includeBreakfast ? preferredBreakfasts.find((b) => !pinnedBf.has(targetDay) && b.ingredients.some((l) => ["soy", "legume"].includes(foodById(l.food)?.proteinCategory ?? "")) && b.id !== d.breakfast) : undefined;
        if (soyBf) {
          d.breakfast = soyBf.id;
          syncFruit(targetDay - 1);
          changed = true;
          break;
        }
        const pulseCounts = new Map;
        for (const dy of draft.days) {
          for (const sl of ["lunch", "dinner"]) {
            for (const pr2 of dy[sl].proteins) {
              const fid = isBatchRef(pr2) ? draft.batches.find((b) => b.id === pr2.batch)?.food ?? "" : pr2.food;
              if (["soy", "legume"].includes(foodById(fid)?.proteinCategory ?? "")) {
                pulseCounts.set(fid, (pulseCounts.get(fid) ?? 0) + 1);
              }
            }
          }
        }
        const reusablePulse = [...pulseCounts.entries()].find(([fid, cnt]) => cnt < sameProteinMaxMeals(n) && proteinAllowedOnPlate(fid))?.[0];
        const pantryPulse = reusablePulse ?? ["canned_chickpeas", "canned_black_beans", "canned_kidney_beans"].find((fid) => proteinAllowedOnPlate(fid));
        const isRawOrSeafoodSlot = (sl) => d[sl].proteins.some((pr2) => {
          if (isBatchRef(pr2)) {
            const b = draft.batches.find((x) => x.id === pr2.batch);
            return b?.rawG !== undefined;
          }
          const f = foodById(pr2.food);
          return f?.proteinCategory === "seafood" || !!f?.tags.includes("fish") || !!f?.tags.includes("seafood");
        });
        const openSlots = ["lunch", "dinner"].filter((sl) => d[sl].proteins.length < 2).sort((a, b) => Number(isRawOrSeafoodSlot(a)) - Number(isRawOrSeafoodSlot(b)));
        if (pantryPulse && openSlots.length > 0) {
          d[openSlots[0]].proteins.push({ food: pantryPulse });
          changed = true;
          break;
        }
        if (proteinAllowedOnPlate("firm_tofu") && d.lunch.proteins.length < 2 && d.dinner.proteins.length < 2) {
          d.lunch.proteins.push({ food: "firm_tofu" });
          d.dinner.proteins.push({ food: "firm_tofu" });
          changed = true;
          break;
        }
      }
      if (p.rule === "vegetables" && p.day) {
        const d = draft.days[p.day - 1];
        const slot = d.lunch.vegs.length <= d.dinner.vegs.length ? "lunch" : "dinner";
        if (d[slot].vegs.length < 3) {
          const used = new Set(d[slot].vegs.map((v) => isBatchRef(v) ? draft.batches.find((b) => b.id === v.batch)?.food ?? "" : v.food));
          const hasLeafy = draft.days.some((dy) => [...dy.lunch.vegs, ...dy.dinner.vegs].some((v) => {
            const fid = isBatchRef(v) ? draft.batches.find((b) => b.id === v.batch)?.food ?? "" : v.food;
            return LEAFY_GREEN_IDS.has(fid);
          }));
          const topup = LOW_SODIUM_VEG_TOPUPS.find((fid) => !lib.foodBlocked(fid) && !used.has(fid) && !(hasLeafy && fid === "frozen_spinach"));
          if (topup) {
            d[slot].vegs.push({ food: topup });
            changed = true;
            break;
          }
        }
      }
      if (p.rule === "veg_variety") {
        const allUsed = new Set(draft.days.flatMap((d) => [...d.lunch.vegs, ...d.dinner.vegs]).map((v) => isBatchRef(v) ? draft.batches.find((b) => b.id === v.batch)?.food ?? "" : v.food));
        const hasLeafy = [...allUsed].some((fid) => LEAFY_GREEN_IDS.has(fid));
        const addFood = LOW_SODIUM_VEG_TOPUPS.find((fid) => !lib.foodBlocked(fid) && !allUsed.has(fid) && !(hasLeafy && fid === "frozen_spinach"));
        const preferredDay = p.day ? draft.days[p.day - 1] : undefined;
        const targetDay = preferredDay && (preferredDay.lunch.vegs.length < 3 || preferredDay.dinner.vegs.length < 3) ? preferredDay : draft.days.find((d) => d.lunch.vegs.length < 3 || d.dinner.vegs.length < 3);
        if (addFood && targetDay) {
          const slot = targetDay.lunch.vegs.length < 3 ? "lunch" : "dinner";
          targetDay[slot].vegs.push({ food: addFood });
          changed = true;
          break;
        }
      }
      if (p.rule === "sodium" && p.day) {
        const d = draft.days[p.day - 1];
        const lowSauce = allowedSauces[0];
        if (lowSauce && d.lunch.sauce !== lowSauce.id) {
          d.lunch.sauce = lowSauce.id;
          changed = true;
          break;
        }
        if (lowSauce && d.dinner.sauce !== lowSauce.id) {
          d.dinner.sauce = lowSauce.id;
          changed = true;
          break;
        }
        if (includeBreakfast && !pinnedBf.has(p.day)) {
          const lowerBf = [...preferredBreakfasts].sort((a, b) => bfSodium(a, p.day) - bfSodium(b, p.day))[0];
          if (lowerBf && lowerBf.id !== d.breakfast) {
            d.breakfast = lowerBf.id;
            syncFruit(p.day - 1);
            changed = true;
            break;
          }
        }
      }
      if (p.rule === "leftover" && p.food && includeBreakfast) {
        for (let idx = 0;idx < draft.days.length; idx++) {
          const dayNum = idx + 1;
          if (pinnedBf.has(dayNum))
            continue;
          const bfDish = lib.dish(draft.days[idx].breakfast);
          if (!bfDish?.ingredients.some((l) => l.food === p.food))
            continue;
          const alt = preferredBreakfasts.find((b) => b.id !== bfDish.id && !b.ingredients.some((l) => l.food === p.food));
          if (alt) {
            draft.days[idx].breakfast = alt.id;
            syncFruit(idx);
            changed = true;
            break;
          }
        }
        if (changed)
          break;
      }
      if (p.rule === "kcal" && p.day) {
        const d = draft.days[p.day - 1];
        const stFood = ["brown_rice_cooked", "potato", "whole_wheat_pita"].find((id) => !lib.foodBlocked(id));
        if (stFood) {
          if (!d.lunch.staple) {
            d.lunch.staple = { food: stFood };
            changed = true;
            break;
          }
          if (!d.dinner.staple) {
            d.dinner.staple = { food: stFood };
            changed = true;
            break;
          }
        }
      }
    }
    if (!changed)
      break;
    res = checkComponentDraft(draft, ctx, { storage: false });
  }
  return checkComponentDraft(res.draft, ctx, { storage: true });
}
function resolveFoodHint(query, kind, lib) {
  const q = query.trim();
  if (!q)
    return null;
  const ok = (f) => isCatalogFood(f.id, kind) && canUseComponentFood(f.id, kind, "fresh").ok && !lib.foodBlocked(f.id);
  const exact = foodById(q) ?? foodById(q.toLowerCase().replace(/[\s-]+/g, "_"));
  if (exact && ok(exact))
    return exact.id;
  const aliasId = FOOD_HINT_ALIASES[q] ?? FOOD_HINT_ALIASES[q.toLowerCase()];
  if (aliasId) {
    const aliasFood = foodById(aliasId);
    if (aliasFood && ok(aliasFood))
      return aliasFood.id;
  }
  const candidates = findFoodCandidates(q).filter(ok);
  return candidates[0]?.id ?? null;
}
function resolveSauceHint(query, lib) {
  const q = query.trim().toLowerCase();
  if (!q)
    return null;
  const available = allDippingSauces();
  const direct = available.find((s) => s.id.toLowerCase() === q);
  if (direct) {
    return sauceBlocked(direct, lib) ? null : direct.id;
  }
  const hit = available.find((s) => !sauceBlocked(s, lib) && (s.name.toLowerCase().includes(q) || s.nameEn.toLowerCase().includes(q) || s.id.toLowerCase().includes(q)));
  return hit?.id ?? null;
}
function rotatePick(pool, lib, recent, exclude = new Set) {
  const allowed = pool.filter((id) => !lib.foodBlocked(id) && !exclude.has(id));
  const fresh = allowed.filter((id) => !recent.has(id));
  const used = allowed.filter((id) => recent.has(id));
  return [...fresh, ...used];
}
function emptyFailureResult(draft, messages) {
  return {
    problems: messages.map((m) => ({ rule: "dish_blocked", message: m })),
    notes: [],
    draft,
    plan: null,
    shopping: [],
    storage: null
  };
}
function resolveExcludeTerms(exclude) {
  const terms = [];
  const unresolved = [];
  for (const raw of exclude) {
    const word = raw.trim();
    if (!word)
      continue;
    const tag2 = dislikeTag(word);
    if (tag2) {
      if (!terms.includes(tag2))
        terms.push(tag2);
      continue;
    }
    const candidates = findFoodCandidates(word);
    if (candidates.length) {
      for (const f of candidates) {
        if (!terms.includes(f.id))
          terms.push(f.id);
      }
      continue;
    }
    if (dislikeKnown(word)) {
      if (!terms.includes(word))
        terms.push(word);
    } else {
      unresolved.push(word);
    }
  }
  return { terms, unresolved };
}
function consecutiveRunCount(picks, foodId) {
  let run = 0;
  for (let i = picks.length - 1;i >= 0; i--) {
    if (picks[i].includes(foodId))
      run++;
    else
      break;
  }
  return run;
}
function includedProteinTarget(d, draft) {
  const includeBreakfast = draftIncludesMeal(draft, "breakfast");
  const includeSnack = draftIncludesMeal(draft, "snack");
  if (includeBreakfast && includeSnack)
    return d.target.protein;
  return ALL_COMPONENT_MEALS.filter((slot) => draftIncludesMeal(draft, slot)).reduce((sum, slot) => sum + (d.target.meals[slot]?.protein ?? 0), 0);
}
function includedProteinFloor(d, draft) {
  const includeBreakfast = draftIncludesMeal(draft, "breakfast");
  const includeSnack = draftIncludesMeal(draft, "snack");
  const target = includedProteinTarget(d, draft);
  return includeBreakfast && includeSnack ? 0.9 * target : 0.85 * target;
}
function scoreComponentPlan(res, preferSet, recent) {
  const plan = res.plan;
  if (!plan) {
    return {
      total: -9999,
      macroFit: -9999,
      sodiumHeadroom: -999,
      variety: -999,
      prepSimplicity: -999,
      preferenceFit: 0,
      avgProteinDiffG: 999,
      maxSodiumMg: 9999
    };
  }
  let kcalPen = 0;
  let proteinPen = 0;
  let fatPen = 0;
  let shortDayPen = 0;
  let maxSodiumMg = 0;
  let sumProtDiff = 0;
  for (const d of plan.days) {
    const kErr = Math.abs(d.totals.kcal - d.target.kcal) / Math.max(1, d.target.kcal);
    kcalPen += kErr * 40;
    const pTarget = Math.max(1, includedProteinTarget(d, res.draft));
    const pFloor = 0.85 * pTarget;
    const pDiff = d.totals.protein - pTarget;
    const pErr = Math.abs(pDiff) / pTarget;
    sumProtDiff += pDiff;
    proteinPen += pErr * 50 + (pDiff > 0.12 * pTarget ? (pDiff - 0.12 * pTarget) / 10 * 18 : 0);
    if (d.totals.protein < pFloor)
      shortDayPen += 60;
    const fErr = Math.abs(d.totals.fat - d.target.fat) / Math.max(20, d.target.fat);
    fatPen += fErr * 20;
    if (d.totals.sodium > maxSodiumMg)
      maxSodiumMg = d.totals.sodium;
  }
  const macroFit = Math.round((100 - (kcalPen + proteinPen + fatPen) / Math.max(1, plan.days.length) - shortDayPen) * 10) / 10;
  const sodiumHeadroom = maxSodiumMg <= 1800 ? Math.round((15 + (1800 - maxSodiumMg) / 100) * 10) / 10 : Math.round(-(maxSodiumMg - 1750) / 40 * 10) / 10;
  const mealSeq = [];
  const counts = new Map;
  const sauces = new Set;
  const distinctProteins = new Set;
  let sameDayDupes = 0;
  for (const d of plan.days) {
    const lunchP = new Set(d.meals.lunch.lines.filter((l) => l.role === "protein" && l.source === "main").map((l) => l.food));
    const dinnerP = new Set(d.meals.dinner.lines.filter((l) => l.role === "protein" && l.source === "main").map((l) => l.food));
    for (const f of lunchP) {
      if (dinnerP.has(f))
        sameDayDupes++;
    }
  }
  for (const p of plan.plates) {
    sauces.add(p.sauceId);
    const pFoods = [...p.batchParts, ...p.freshParts].filter((x) => x.kind === "protein").map((x) => x.food);
    mealSeq.push(pFoods);
    for (const f of pFoods) {
      distinctProteins.add(f);
      counts.set(f, (counts.get(f) ?? 0) + 1);
    }
  }
  let consecutivePairs = 0;
  for (let i = 1;i < mealSeq.length; i++) {
    if (mealSeq[i].some((f) => mealSeq[i - 1].includes(f)))
      consecutivePairs++;
  }
  const maxSingle = Math.max(0, ...counts.values());
  let recentOverlap = 0;
  for (const f of distinctProteins)
    if (recent.has(f))
      recentOverlap++;
  const variety = distinctProteins.size * 10 + Math.min(3, sauces.size) * 4 - consecutivePairs * 40 - sameDayDupes * 35 - (maxSingle >= 3 ? (maxSingle - 2) * 20 : 0) - recentOverlap * 6;
  const proteinBatches = res.draft.batches.filter((b) => b.kind === "protein").length;
  const sessionsCount = Math.max(1, res.draft.sessions.length);
  const wastePenalty = res.problems.some((p) => p.rule === "leftover") ? 10 : 0;
  const prepSimplicity = 12 - proteinBatches / sessionsCount * 4 - wastePenalty;
  let preferenceFit = 0;
  for (const f of distinctProteins) {
    if (preferSet.has(f))
      preferenceFit += 12;
  }
  const total = Math.round((macroFit + sodiumHeadroom + variety + prepSimplicity + preferenceFit) * 10) / 10;
  return {
    total,
    macroFit,
    sodiumHeadroom,
    variety,
    prepSimplicity,
    preferenceFit,
    avgProteinDiffG: Math.round(sumProtDiff / Math.max(1, plan.days.length) * 10) / 10,
    maxSodiumMg: Math.round(maxSodiumMg)
  };
}
function autoGenerateComponentDraft(opts, ctx) {
  const days = Math.min(MAX_PLAN_DAYS, Math.max(1, Math.round(opts.days ?? DEFAULT_PLAN_DAYS)));
  const startOffset = opts.startOffset ?? 0;
  const recent = opts.recentFoods ?? new Set;
  const notes = [];
  const sessions = defaultSessionsFor(ctx, days, startOffset, opts);
  const { terms: extraDislikes, unresolved: unresolvedExclude } = resolveExcludeTerms(opts.exclude ?? []);
  if (unresolvedExclude.length) {
    notes.push(`Unrecognized exclude term(s) ignored: ${unresolvedExclude.join(", ")}`);
  }
  const effectiveProfile = {
    ...ctx.profile,
    dislikes: [...new Set([...ctx.profile.dislikes, ...extraDislikes])]
  };
  const lib = planLibrary(effectiveProfile);
  const effectiveCtx = { ...ctx, profile: effectiveProfile, library: lib };
  const resolveStrictProteins = (rawList, label) => {
    const ids = [];
    const conflicts2 = [];
    for (const q of rawList) {
      const fid = resolveFoodHint(q, "protein", lib);
      if (!fid) {
        const rawCandidate = foodById(q) ?? findFoodCandidates(q)[0];
        if (rawCandidate && lib.foodBlocked(rawCandidate.id)) {
          conflicts2.push({
            code: "protein_blocked",
            message: `${label} "${q}" (${rawCandidate.id}) is blocked by profile dislikes/unavailable or --exclude.`
          });
        } else {
          conflicts2.push({
            code: "unknown_protein",
            message: `${label} "${q}" is not in the verified component protein catalog.`
          });
        }
      } else if (!ids.includes(fid)) {
        ids.push(fid);
      }
    }
    return { ids, conflicts: conflicts2 };
  };
  const suggestStaples = (query) => {
    const norm2 = query.trim().toLowerCase();
    const tokens = norm2.split(/[\s_-]+/).filter((t2) => t2.length >= 2);
    const catalog = listCatalogFoods(lib, "staple");
    const scored = catalog.map(({ food }) => {
      const idLow = food.id.toLowerCase();
      const enLow = food.en.toLowerCase();
      const zhLow = food.zh.toLowerCase();
      let score = 0;
      if (idLow.includes(norm2) || norm2.includes(idLow))
        score += 6;
      if (enLow.includes(norm2) || zhLow.includes(norm2))
        score += 5;
      const idTokens = idLow.split("_");
      for (const tok of tokens) {
        if (idTokens.includes(tok))
          score += 4;
        else if (idLow.includes(tok))
          score += 2;
        if (enLow.includes(tok))
          score += 2;
        if (zhLow.includes(tok))
          score += 3;
      }
      return { food, score };
    }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score || a.food.id.localeCompare(b.food.id)).slice(0, 4).map((x) => `${x.food.id} (${x.food.zh})`);
    return scored.length ? scored : catalog.slice(0, 4).map(({ food }) => `${food.id} (${food.zh})`);
  };
  const resolveStapleList = (rawList) => {
    const ids = [];
    const outConflicts = [];
    const outSuggestions = [];
    for (const q of rawList) {
      const trimmed = q.trim();
      if (!trimmed)
        continue;
      const fid = resolveFoodHint(trimmed, "staple", lib);
      if (fid) {
        if (!ids.includes(fid))
          ids.push(fid);
        continue;
      }
      const rawCandidate = foodById(trimmed) ?? foodById(trimmed.toLowerCase().replace(/[\s-]+/g, "_")) ?? findFoodCandidates(trimmed)[0];
      if (rawCandidate && isCatalogFood(rawCandidate.id, "staple") && lib.foodBlocked(rawCandidate.id)) {
        outConflicts.push({
          code: "blocked_staple",
          message: `Staple "${trimmed}" (${rawCandidate.id}) is blocked by profile dislikes/unavailable or --exclude.`
        });
      } else {
        const sug = suggestStaples(trimmed).join(", ");
        outConflicts.push({
          code: "unknown_staple",
          message: `Unknown staple "${trimmed}". Did you mean: ${sug}?`
        });
        outSuggestions.push(`Use a valid staple id such as: ${sug}.`);
      }
    }
    return { ids, conflicts: outConflicts, suggestions: outSuggestions };
  };
  const onlyRes = resolveStrictProteins(opts.onlyProteins ?? [], "--only-proteins");
  const reqRes = resolveStrictProteins(opts.requireProteins ?? [], "--require-proteins");
  const stapleRes = resolveStapleList(opts.staples ?? []);
  const rawPreferQueries = [...opts.preferProteins ?? [], ...opts.proteins ?? []];
  const rawPreferProteins = rawPreferQueries.map((q) => resolveFoodHint(q, "protein", lib)).filter((x) => !!x);
  if (rawPreferQueries.length && rawPreferProteins.length < rawPreferQueries.length) {
    notes.push("Some preferred/requested proteins were unavailable, blocked, or outside the component catalog and were skipped.");
  }
  const conflicts = [...onlyRes.conflicts, ...reqRes.conflicts, ...stapleRes.conflicts];
  const onlySet = onlyRes.ids.length ? new Set(onlyRes.ids) : undefined;
  const hardRequireSet = new Set(reqRes.ids);
  if (onlySet) {
    for (const r of hardRequireSet) {
      if (!onlySet.has(r)) {
        conflicts.push({
          code: "require_not_in_only",
          message: `--require-proteins item "${r}" is excluded by --only-proteins=[${onlyRes.ids.join(", ")}].`
        });
      }
    }
  }
  const hardRawOverrides = new Map;
  for (const [k, g3] of Object.entries(opts.raw ?? {})) {
    const fid = resolveFoodHint(k, "protein", lib) ?? k;
    if (Number.isFinite(g3) && g3 > 0)
      hardRawOverrides.set(fid, g3);
  }
  for (const fid of hardRawOverrides.keys()) {
    if (!onlySet || onlySet.has(fid)) {
      hardRequireSet.add(fid);
    }
  }
  const userRequestedNonMeat = [...onlyRes.ids, ...reqRes.ids, ...hardRawOverrides.keys()].some((id) => {
    const cat = foodById(id)?.proteinCategory;
    return !!cat && !isAnimalMeatOrSeafood(id);
  });
  const preferProteins = userRequestedNonMeat ? rawPreferProteins : rawPreferProteins.filter((fid) => isAnimalMeatOrSeafood(fid));
  const softReqIds = [
    ...new Set((opts.softRequireProteins ?? []).map((q) => resolveFoodHint(q, "protein", lib)).filter((fid) => !!fid && (!onlySet || onlySet.has(fid)) && (userRequestedNonMeat || isAnimalMeatOrSeafood(fid))))
  ];
  const softRawOverrides = new Map;
  for (const [k, g3] of Object.entries(opts.softRaw ?? {})) {
    const fid = resolveFoodHint(k, "protein", lib);
    if (!fid || hardRawOverrides.has(fid))
      continue;
    if (onlySet && !onlySet.has(fid))
      continue;
    if (!userRequestedNonMeat) {
      const f = foodById(fid);
      if (!f || !isAnimalMeatOrSeafood(fid) || !isRawFlesh(f)) {
        notes.push(`Skipped non-meat/non-raw "${fid}" from softRaw (kept out of sole main-meal proteins).`);
        continue;
      }
    }
    if (Number.isFinite(g3) && g3 > 0)
      softRawOverrides.set(fid, g3);
  }
  const softRequireSet = new Set;
  for (const fid of softReqIds) {
    if (!hardRequireSet.has(fid))
      softRequireSet.add(fid);
  }
  for (const fid of softRawOverrides.keys()) {
    if (!hardRequireSet.has(fid))
      softRequireSet.add(fid);
  }
  const inventoryProteins = new Map;
  for (const [k, g3] of Object.entries(opts.inventoryProteins ?? {})) {
    const fid = resolveFoodHint(k, "protein", lib);
    if (fid && Number.isFinite(g3) && g3 > 0 && (userRequestedNonMeat || isAnimalMeatOrSeafood(fid))) {
      inventoryProteins.set(fid, (inventoryProteins.get(fid) ?? 0) + g3);
    }
  }
  const softRawPriority = (foodId) => {
    const f = foodById(foodId);
    if (!f)
      return 3;
    if (isRawFlesh(f))
      return 0;
    if (f.category === "frozen" || f.keeps !== "pantry" && !f.boughtDry && !f.assumedHome)
      return 1;
    return 2;
  };
  const people = ctx.people ?? 1;
  const avgTargetP = ctx.targets.reduce((s, t2) => s + t2.protein, 0) / Math.max(1, ctx.targets.length);
  const buildRawReq = (fid, rawG, hard, idx) => {
    const food = foodById(fid);
    if (!food)
      return null;
    const session = sessions[idx % Math.max(1, sessions.length)];
    if (!session)
      return null;
    const absMin = Math.max(1, Math.ceil(rawG / (food.maxG * people)));
    const absMax = Math.max(absMin, Math.floor(rawG / (food.minG * people)));
    const safeMealMaxG = food.protein > 0 ? Math.min(food.maxG, Math.max(35, avgTargetP * 0.42) / food.protein * 100) : food.maxG;
    const safeMinMeals = Math.min(Math.min(absMax, 4), Math.max(absMin, days >= 2 ? 2 : 1, Math.ceil(rawG / (safeMealMaxG * people))));
    return { food: fid, rawG, sessionId: session.id, absMin, absMax, safeMinMeals, hard };
  };
  const hardRawEntries = [...hardRawOverrides.entries()].filter(([fid]) => canBatchFood(fid, "protein").ok);
  const softRawEntries = [...softRawOverrides.entries()].filter(([fid]) => canBatchFood(fid, "protein").ok).sort(([a], [b]) => softRawPriority(a) - softRawPriority(b) || a.localeCompare(b));
  const hardRawReqs = [];
  const softRawReqs = [];
  let reqIdx = 0;
  for (const [fid, rawG] of hardRawEntries) {
    const req = buildRawReq(fid, rawG, true, reqIdx++);
    if (req)
      hardRawReqs.push(req);
  }
  for (const [fid, rawG] of softRawEntries) {
    const req = buildRawReq(fid, rawG, false, reqIdx++);
    if (req)
      softRawReqs.push(req);
  }
  const allRawReqs = [...hardRawReqs, ...softRawReqs];
  const baseCatalogPool = userRequestedNonMeat ? [...rotatePick(PRIMARY_PROTEIN_POOL, lib, recent), ...rotatePick(SECONDARY_PROTEIN_POOL, lib, recent)] : [...rotatePick(PRIMARY_PROTEIN_POOL, lib, recent)];
  const rawSeedProteins = [
    ...new Set([
      ...reqRes.ids,
      ...hardRawOverrides.keys(),
      ...softRawReqs.map((r) => r.food),
      ...softReqIds,
      ...preferProteins,
      ...softRawOverrides.keys()
    ])
  ];
  const seedProteins = userRequestedNonMeat ? rawSeedProteins : rawSeedProteins.filter((fid) => isAnimalMeatOrSeafood(fid));
  const seenFamilies = new Set(seedProteins.map(proteinFamily));
  const dedupBase = [];
  for (const id of baseCatalogPool) {
    const fam = proteinFamily(id);
    if (seenFamilies.has(fam))
      continue;
    seenFamilies.add(fam);
    dedupBase.push(id);
  }
  const proteinPool = onlyRes.ids.length ? [...onlyRes.ids] : [...seedProteins, ...dedupBase];
  const seafoodIdsInLib = [
    "salmon",
    "cod",
    "frozen_tilapia_fillet",
    "basa_fillet",
    "frozen_shrimp",
    "white_shrimp",
    "canned_tuna_water",
    "canned_salmon",
    "canned_sardine",
    "canned_mackerel_tomato"
  ].filter((id) => !lib.foodBlocked(id));
  const fishWanted = seafoodIdsInLib.length > 0 ? fishMinimum(days) : 0;
  const maxRed = redMeatCap(days);
  const totalSlots = days * 2;
  const planMaxProtein = sameProteinMaxMeals(days);
  if (!onlySet) {
    const estPerCap = Math.min(planMaxProtein, days <= 3 ? 2 : 3);
    const poolCap = (ids) => {
      const nonRed = ids.filter((id) => foodById(id)?.proteinCategory !== "meat").length * estPerCap;
      const hasRed = ids.some((id) => foodById(id)?.proteinCategory === "meat");
      return nonRed + (hasRed ? maxRed : 0);
    };
    if (poolCap(proteinPool) < totalSlots) {
      for (const id of rotatePick(PRIMARY_PROTEIN_POOL, lib, recent)) {
        if (!proteinPool.includes(id))
          proteinPool.push(id);
        if (poolCap(proteinPool) >= totalSlots)
          break;
      }
    }
    if (poolCap(proteinPool) < totalSlots && userRequestedNonMeat) {
      for (const id of rotatePick(SECONDARY_PROTEIN_POOL, lib, recent)) {
        if (!proteinPool.includes(id))
          proteinPool.push(id);
        if (poolCap(proteinPool) >= totalSlots)
          break;
      }
    }
  }
  const maxConsecutive = Math.min(3, Math.max(1, Math.round(opts.maxConsecutive ?? (proteinPool.length >= 2 ? 1 : 2))));
  const rawMaxNeeded = allRawReqs.reduce((m, r) => Math.max(m, r.safeMinMeals), 0);
  const baseMaxPerProtein = Math.min(planMaxProtein, Math.max(1, Math.round(opts.maxPerProtein ?? (days <= 3 ? proteinPool.length >= 3 ? 2 : planMaxProtein : proteinPool.length >= 4 ? 3 : planMaxProtein))));
  const maxPerProtein = Math.min(planMaxProtein, Math.max(baseMaxPerProtein, rawMaxNeeded));
  const maxBatchProteins = Math.min(3, Math.max(1, Math.round(opts.maxBatchProteins ?? 2)));
  const minKinds = proteinKindsMinimum(days);
  const normalizedMeals = opts.meals?.length ? [...new Set(opts.meals)].filter((m) => ALL_COMPONENT_MEALS.includes(m)) : undefined;
  const includeBreakfast = draftIncludesMeal({ meals: normalizedMeals }, "breakfast");
  if (!conflicts.length && onlySet) {
    const capacity = onlyRes.ids.reduce((sum, id) => {
      const cat = foodById(id)?.proteinCategory;
      const cap = cat === "meat" ? Math.min(maxRed, maxPerProtein) : maxPerProtein;
      return sum + cap;
    }, 0);
    if (capacity < totalSlots) {
      conflicts.push({
        code: "insufficient_capacity",
        message: `--only-proteins=[${onlyRes.ids.join(", ")}] can fill at most ${capacity} meal(s) across ${days} day(s) (red meat cap=${maxRed}, max per protein=${maxPerProtein}), but ${totalSlots} main meals are needed.`
      });
    }
    const redCount = onlyRes.ids.filter((id) => foodById(id)?.proteinCategory === "meat").length;
    const nonRedIds = onlyRes.ids.filter((id) => foodById(id)?.proteinCategory !== "meat");
    const nonRedSlotsMin = totalSlots - Math.min(maxRed, redCount * maxPerProtein);
    if (nonRedIds.length === 1 && maxConsecutive === 1 && nonRedSlotsMin > maxRed + 1) {
      conflicts.push({
        code: "consecutive_repeat_impossible",
        message: `With ${days} day(s) (red meat cap=${maxRed}) and --max-consecutive=1, having only one non-red protein (${nonRedIds[0]}) cannot fill ${totalSlots} main meals without consecutive repeats.`
      });
    }
    if (fishWanted > 0 && !onlyRes.ids.some((id) => foodById(id)?.proteinCategory === "seafood")) {
      conflicts.push({
        code: "missing_seafood_in_whitelist",
        message: `A ${days}-day plan requires >= ${fishWanted} fish/seafood meal(s), but --only-proteins=[${onlyRes.ids.join(", ")}] has no seafood.`
      });
    }
    const kindsInOnly = new Set(onlyRes.ids.map((id) => foodById(id)?.proteinCategory).filter(Boolean));
    const bfHasExtraKind = includeBreakfast && usableBreakfasts(lib).some((b) => b.ingredients.some((l) => {
      const cat = foodById(l.food)?.proteinCategory;
      return !!cat && !kindsInOnly.has(cat);
    }));
    if (kindsInOnly.size < minKinds && !bfHasExtraKind) {
      conflicts.push({
        code: "insufficient_protein_categories",
        message: `--only-proteins=[${onlyRes.ids.join(", ")}] provides only ${kindsInOnly.size} protein category (${[...kindsInOnly].join(", ")}); at least ${minKinds} are required.`
      });
    }
  }
  const emptyDraft = { sessions: [], batches: [], days: [] };
  if (conflicts.length) {
    const onlyStapleConflicts = conflicts.every((c) => c.code === "unknown_staple" || c.code === "blocked_staple");
    const suggestions = onlyStapleConflicts ? [...new Set(stapleRes.suggestions)] : [
      ...new Set(stapleRes.suggestions),
      "Add poultry (chicken_thigh / chicken_breast) or seafood (frozen_shrimp / salmon) to --only-proteins.",
      "Use --prefer-proteins instead of --only-proteins so the planner can diversify remaining meals.",
      ...fishWanted > 0 ? ["Pass --exclude seafood if you want a seafood-free plan."] : [],
      ...maxConsecutive === 1 ? ["Pass --max-consecutive 2 if repeating a protein back-to-back is acceptable."] : []
    ];
    return {
      ok: false,
      result: emptyFailureResult(emptyDraft, conflicts.map((c) => c.message)),
      draft: emptyDraft,
      candidates: [],
      conflicts,
      suggestions,
      notes
    };
  }
  const hintedStaples = stapleRes.ids;
  const hintedVegs = (opts.vegs ?? []).map((q) => resolveFoodHint(q, "veg", lib)).filter((x) => !!x);
  const hintedSauces = (opts.sauces ?? []).map((q) => resolveSauceHint(q, lib)).filter((x) => !!x);
  const wgPool = rotatePick(["brown_rice_cooked", "quinoa_cooked", "multigrain_rice_raw", "whole_wheat_pita", "whole_wheat_tortilla"], lib, recent);
  const rootPool = rotatePick(["potato", "sweet_potato", "waxy_corn_cob", "baby_potato"], lib, recent);
  const respectStaples = hintedStaples.length > 0;
  let chosenStaples;
  if (respectStaples) {
    chosenStaples = [...hintedStaples];
  } else {
    const avgTargetKcal = ctx.targets.reduce((s, t2) => s + t2.kcal, 0) / Math.max(1, ctx.targets.length);
    const grain = wgPool[0];
    const root = rootPool.find((id) => id !== grain) ?? wgPool.find((id) => id !== grain && !isRiceFood(id));
    if (grain && root && avgTargetKcal >= 2200) {
      chosenStaples = [grain, grain, root];
    } else {
      chosenStaples = [grain, root].filter((id) => !!id);
    }
  }
  const catalogVegs = listCatalogFoods(lib, "veg");
  const fallbackBatchVegs = catalogVegs.filter((v) => v.batchable && v.food.id !== "kelp_knot").map((v) => v.food.id);
  const fallbackFreshVegs = catalogVegs.filter((v) => !v.batchable && v.food.id !== "frozen_edamame").map((v) => v.food.id);
  const batchVegPool = rotatePick([...new Set(["carrot", "pumpkin", "white_radish", "zucchini", "king_oyster_mushroom", "shiitake", ...fallbackBatchVegs])], lib, recent);
  const freshVegPool = rotatePick([
    ...new Set([
      "frozen_broccoli",
      "frozen_spinach",
      "frozen_green_beans",
      "red_bell_pepper",
      "red_cabbage",
      "tomato",
      "cucumber",
      "green_pepper",
      "frozen_cauliflower",
      "cherry_tomato",
      ...fallbackFreshVegs
    ])
  ], lib, recent);
  const chosenBatchVegs = [
    ...hintedVegs.filter((v) => canBatchFood(v, "veg").ok),
    ...batchVegPool.filter((v) => !hintedVegs.includes(v))
  ].slice(0, days >= 5 ? 3 : 2);
  const chosenFreshVegs = [
    ...hintedVegs.filter((v) => !canBatchFood(v, "veg").ok),
    ...freshVegPool.filter((v) => !hintedVegs.includes(v))
  ].slice(0, days >= 5 ? 5 : 4);
  const invVegMap = new Map;
  for (const [k, g3] of Object.entries(opts.inventoryVegs ?? {})) {
    const fid = resolveFoodHint(k, "veg", lib);
    if (fid && Number.isFinite(g3) && g3 >= 60) {
      invVegMap.set(fid, (invVegMap.get(fid) ?? 0) + g3);
    }
  }
  const invVegEntries = [...invVegMap.entries()].flatMap(([id, grams]) => {
    const food = foodById(id);
    if (!food || lib.foodBlocked(id) || !isCatalogFood(id, "veg"))
      return [];
    return [{ id, grams, rank: vegShelfRank2(food), batchable: canBatchFood(id, "veg").ok }];
  }).sort((a, b) => a.rank - b.rank || b.grams - a.grams || a.id.localeCompare(b.id));
  const unblockedSauces = allDippingSauces().filter((s) => sauceBlocked(s, lib) === null);
  const resolvedPreferSauces = (opts.preferSauces ?? []).map((q) => resolveSauceHint(q, lib)).filter((x) => !!x);
  const prioritizedSauces = DEFAULT_SAUCE_PRIORITY.map((id) => unblockedSauces.find((s) => s.id === id)).filter((s) => !!s);
  const extraSauces = unblockedSauces.filter((s) => !prioritizedSauces.some((p) => p.id === s.id)).sort((a, b) => sauceTotals(a).sodium - sauceTotals(b).sodium);
  const saucesPool = hintedSauces.length ? hintedSauces : [...new Set([...resolvedPreferSauces, ...prioritizedSauces.map((s) => s.id), ...extraSauces.map((s) => s.id)])].slice(0, 3);
  const fallbackSauce = saucesPool[0] ?? "black_pepper_garlic";
  const mealSlots = [];
  for (let day = 1;day <= days; day++) {
    mealSlots.push({ day, slot: "lunch" }, { day, slot: "dinner" });
  }
  const slotSession = mealSlots.map((m) => sessionForBatchMeal(sessions, m.day, m.slot));
  const sessionSlotCounts = new Map;
  for (const s of slotSession) {
    if (s)
      sessionSlotCounts.set(s.id, (sessionSlotCounts.get(s.id) ?? 0) + 1);
  }
  const preferSet = new Set([...preferProteins, ...softReqIds, ...softRawOverrides.keys()]);
  const rawCandidatePool = proteinPool.slice(0, Math.max(16, seedProteins.length));
  const candidatePool = userRequestedNonMeat ? rawCandidatePool : rawCandidatePool.filter((fid) => isAnimalMeatOrSeafood(fid));
  const runBeam = (cfg) => {
    const activeRawReqByFood2 = new Map(cfg.activeRawReqs.map((r) => [r.food, r]));
    const effectiveMaxBatchProteins = Math.max(maxBatchProteins, cfg.activeRawReqs.length);
    const capForActiveProtein = (fid) => {
      const req = activeRawReqByFood2.get(fid);
      return req ? Math.min(planMaxProtein, Math.max(baseMaxPerProtein, req.safeMinMeals)) : baseMaxPerProtein;
    };
    let curBeam = [{ picks: [], counts: {}, sessionCounts: {}, redUsed: 0, fishUsed: 0, batchesUsedBySession: {}, cost: 0 }];
    const BEAM_WIDTH = cfg.activeRawReqs.length ? 28 : 18;
    for (let slotIdx = 0;slotIdx < mealSlots.length; slotIdx++) {
      const owner = slotSession[slotIdx] ?? null;
      const day = mealSlots[slotIdx].day;
      let remainingInSession = 0;
      if (owner) {
        for (let k = slotIdx + 1;k < mealSlots.length; k++) {
          if (slotSession[k]?.id === owner.id)
            remainingInSession++;
        }
      }
      const nextBeam = [];
      for (const node of curBeam) {
        const openBatches = owner ? node.batchesUsedBySession[owner.id] ?? [] : [];
        for (const p of candidatePool) {
          const pf = foodById(p);
          if (!pf)
            continue;
          const pCount = node.counts[p] ?? 0;
          const pCap = cfg.maxPerProteinOverride ?? capForActiveProtein(p);
          if (pCount >= pCap)
            continue;
          const isRed = pf.proteinCategory === "meat";
          if (isRed && node.redUsed >= cfg.maxRed)
            continue;
          if (consecutiveRunCount(node.picks, p) >= cfg.maxConsecutive)
            continue;
          if (!cfg.allowSameDayRepeat && node.picks.some((picked, k) => mealSlots[k].day === day && picked.includes(p))) {
            continue;
          }
          let rawDayPenalty = 0;
          const rawReq = activeRawReqByFood2.get(p);
          if (rawReq) {
            if (owner?.id !== rawReq.sessionId)
              continue;
            if ((node.sessionCounts[`${owner.id}:${p}`] ?? 0) >= rawReq.absMax)
              continue;
            const hasOtherRawOnDay = node.picks.some((picked, k) => mealSlots[k].day === day && picked.some((f) => f !== p && activeRawReqByFood2.has(f)));
            if (hasOtherRawOnDay) {
              if (sessions.length === 1 || cfg.activeRawReqs.length >= sessions.length) {
                rawDayPenalty = 10;
              } else {
                continue;
              }
            }
          }
          const batchable = !!owner && canBatchFood(p, "protein").ok;
          const nextBatchesBySession = { ...node.batchesUsedBySession };
          if (owner && batchable && !openBatches.includes(p)) {
            if (openBatches.length < effectiveMaxBatchProteins) {
              nextBatchesBySession[owner.id] = [...openBatches, p];
            } else if (onlySet && !canUseComponentFood(p, "protein", "fresh").ok) {
              continue;
            }
          }
          const pushChoice = (foods, comboBonus = 0) => {
            const nextCounts = { ...node.counts };
            const nextSessionCounts = owner ? { ...node.sessionCounts } : node.sessionCounts;
            let addRed = 0;
            let addFish = 0;
            for (const fid of foods) {
              nextCounts[fid] = (nextCounts[fid] ?? 0) + 1;
              if (owner) {
                const sk = `${owner.id}:${fid}`;
                nextSessionCounts[sk] = (nextSessionCounts[sk] ?? 0) + 1;
              }
              const ff = foodById(fid);
              if (ff?.proteinCategory === "meat")
                addRed++;
              if (ff?.proteinCategory === "seafood")
                addFish++;
            }
            let stepCost = 0;
            const distinctSoFar = Object.keys(node.counts).length;
            for (const fid of foods) {
              const cnt = node.counts[fid] ?? 0;
              const isBatchOpen = openBatches.includes(fid);
              const cntInSession = owner ? node.sessionCounts[`${owner.id}:${fid}`] ?? 0 : 0;
              const fidRawReq = activeRawReqByFood2.get(fid);
              const invG = inventoryProteins.get(fid);
              const fidFood = foodById(fid);
              const invTargetMeals = invG && invG >= Math.min(fidFood?.minG ?? 80, 80) ? Math.max(1, Math.min(3, Math.ceil(invG / 150))) : 0;
              if (fidRawReq && cntInSession < fidRawReq.safeMinMeals)
                stepCost -= 16;
              else if (invTargetMeals > 0 && cnt < invTargetMeals)
                stepCost -= cnt === 0 ? 18 : 14;
              else if (cnt === 0 && cfg.activeRequireSet.has(fid))
                stepCost -= 14;
              else if (cnt === 0 && preferSet.has(fid))
                stepCost -= 10;
              else if (cnt === 1 && preferSet.has(fid))
                stepCost -= 5;
              else if (isBatchOpen && cntInSession === 1)
                stepCost -= 8;
              else if (isBatchOpen && cntInSession === 2)
                stepCost -= 3;
              else if (cnt === 0)
                stepCost += distinctSoFar >= (days >= 5 ? 5 : 3) ? 18 : distinctSoFar >= (days >= 5 ? 4 : 3) ? 8 : 1;
              else
                stepCost += cnt * 8;
              if (!isBatchOpen && batchable && owner && remainingInSession < 1 && days > 1) {
                stepCost += 6;
              }
              if (!preferSet.has(fid) && !cfg.activeRequireSet.has(fid) && !onlySet?.has(fid)) {
                const f = foodById(fid);
                if (foods.length === 1 && (f?.protein ?? 0) < 14)
                  stepCost += 14;
                if (cnt === 0 && f && leftoverChecked(f))
                  stepCost += 12;
              }
              if (recent.has(fid))
                stepCost += 4;
            }
            nextBeam.push({
              picks: [...node.picks, foods],
              counts: nextCounts,
              sessionCounts: nextSessionCounts,
              redUsed: node.redUsed + addRed,
              fishUsed: node.fishUsed + (addFish > 0 ? 1 : 0),
              batchesUsedBySession: nextBatchesBySession,
              cost: node.cost + stepCost + comboBonus
            });
          };
          pushChoice([p], rawDayPenalty);
        }
      }
      nextBeam.sort((a, b) => a.cost - b.cost);
      const kept = [];
      const seenSig = new Set;
      const tryKeep = (n) => {
        const sig = n.picks.map((x) => x.join("+")).join("|");
        if (seenSig.has(sig))
          return false;
        seenSig.add(sig);
        kept.push(n);
        return true;
      };
      if (cfg.fishWanted > 0) {
        const fishReserve = Math.floor(BEAM_WIDTH / 2);
        let fishKept = 0;
        for (const n of nextBeam) {
          if (n.fishUsed >= cfg.fishWanted && tryKeep(n)) {
            if (++fishKept >= fishReserve)
              break;
          }
        }
        if (fishKept === 0) {
          for (const n of nextBeam) {
            if (n.fishUsed > 0 && tryKeep(n)) {
              if (++fishKept >= Math.floor(fishReserve / 2))
                break;
            }
          }
        }
      }
      for (const n of nextBeam) {
        if (kept.length >= BEAM_WIDTH)
          break;
        tryKeep(n);
      }
      curBeam = kept;
      if (!curBeam.length)
        break;
    }
    const filtered = curBeam.filter((n) => {
      for (const req of cfg.activeRequireSet) {
        if ((n.counts[req] ?? 0) < 1)
          return false;
      }
      if (cfg.fishWanted > 0 && n.fishUsed < cfg.fishWanted)
        return false;
      for (const fid of hardRawOverrides.keys()) {
        if ((n.counts[fid] ?? 0) < 1)
          return false;
      }
      for (const r of cfg.activeRawReqs) {
        const cnt = n.sessionCounts[`${r.sessionId}:${r.food}`] ?? 0;
        if (cnt < r.absMin || cnt > r.absMax)
          return false;
      }
      return true;
    });
    filtered.sort((a, b) => {
      const safeGap = (n) => cfg.activeRawReqs.reduce((gap, r) => gap + Math.max(0, r.safeMinMeals - (n.sessionCounts[`${r.sessionId}:${r.food}`] ?? 0)), 0);
      return safeGap(a) - safeGap(b) || a.cost - b.cost;
    });
    return filtered;
  };
  const fullRequireSet = new Set([...hardRequireSet, ...softRequireSet]);
  let winningRawReqs = allRawReqs;
  let validSchedules = [];
  validSchedules = runBeam({
    maxConsecutive,
    allowSameDayRepeat: false,
    fishWanted,
    maxRed,
    activeRawReqs: allRawReqs,
    activeRequireSet: fullRequireSet
  });
  if (!validSchedules.length && softRequireSet.size > 0) {
    validSchedules = runBeam({
      maxConsecutive,
      allowSameDayRepeat: false,
      fishWanted,
      maxRed,
      activeRawReqs: allRawReqs,
      activeRequireSet: hardRequireSet
    });
  }
  if (!validSchedules.length && softRawReqs.length > 0) {
    for (let dropCount = 1;dropCount <= softRawReqs.length; dropCount++) {
      const keptSoft = softRawReqs.slice(0, softRawReqs.length - dropCount);
      const droppedSoft = softRawReqs.slice(softRawReqs.length - dropCount);
      const stageRawReqs = [...hardRawReqs, ...keptSoft];
      const found = runBeam({
        maxConsecutive,
        allowSameDayRepeat: false,
        fishWanted,
        maxRed,
        activeRawReqs: stageRawReqs,
        activeRequireSet: hardRequireSet
      });
      if (found.length) {
        validSchedules = found;
        winningRawReqs = stageRawReqs;
        const zh2 = getLocale() === "zh-CN";
        for (const d of droppedSoft) {
          const f = foodById(d.food);
          const label = f ? shownName(f) : d.food;
          notes.push(zh2 ? `库存${label}（${d.rawG}g）无法作为整包完全排入这 ${days} 天窗口，剩余克数请冷冻保存或留至下一周期使用。` : `Inventory ${label} (${d.rawG}g) could not fit completely as a whole pack in this ${days}-day window; freeze the remaining grams or use them in the next cycle.`);
        }
        break;
      }
    }
  }
  if (!validSchedules.length) {
    const stage4Configs = [{ fish: fishWanted }];
    if (fishWanted > 0 && !onlySet)
      stage4Configs.push({ fish: 0 });
    outer:
      for (let dropCount = 0;dropCount <= softRawReqs.length; dropCount++) {
        const keptSoft = softRawReqs.slice(0, softRawReqs.length - dropCount);
        const droppedSoft = softRawReqs.slice(softRawReqs.length - dropCount);
        const stageRawReqs = [...hardRawReqs, ...keptSoft];
        for (const sc of stage4Configs) {
          const found = runBeam({
            maxConsecutive: Math.max(maxConsecutive, 2),
            allowSameDayRepeat: true,
            fishWanted: sc.fish,
            maxRed,
            maxPerProteinOverride: planMaxProtein,
            activeRawReqs: stageRawReqs,
            activeRequireSet: hardRequireSet
          });
          if (found.length) {
            validSchedules = found;
            winningRawReqs = stageRawReqs;
            const zh2 = getLocale() === "zh-CN";
            for (const d of droppedSoft) {
              const f = foodById(d.food);
              const label = f ? shownName(f) : d.food;
              notes.push(zh2 ? `库存${label}（${d.rawG}g）无法作为整包完全排入这 ${days} 天窗口，剩余克数请冷冻保存或留至下一周期使用。` : `Inventory ${label} (${d.rawG}g) could not fit completely as a whole pack in this ${days}-day window; freeze the remaining grams or use them in the next cycle.`);
            }
            break outer;
          }
        }
      }
  }
  if (!validSchedules.length) {
    const diagReasons = [];
    const diagSuggestions = [];
    if (maxConsecutive < 2 && runBeam({ maxConsecutive: 2, allowSameDayRepeat: false, fishWanted, maxRed, activeRawReqs: hardRawReqs, activeRequireSet: hardRequireSet }).length > 0) {
      diagReasons.push(`maxConsecutive=${maxConsecutive} blocks valid schedules (relaxing to 2 succeeds).`);
      diagSuggestions.push("Pass --max-consecutive 2 if repeating a protein back-to-back is acceptable.");
    }
    if (fishWanted > 0 && runBeam({ maxConsecutive, allowSameDayRepeat: false, fishWanted: 0, maxRed, activeRawReqs: hardRawReqs, activeRequireSet: hardRequireSet }).length > 0) {
      diagReasons.push(`fish>=${fishWanted} requirement blocks valid schedules (relaxing to 0 succeeds).`);
      diagSuggestions.push("Add seafood (frozen_shrimp/salmon) or pass --exclude seafood for a seafood-free plan.");
    }
    if (maxRed < totalSlots && runBeam({ maxConsecutive, allowSameDayRepeat: false, fishWanted, maxRed: totalSlots, activeRawReqs: hardRawReqs, activeRequireSet: hardRequireSet }).length > 0) {
      diagReasons.push(`redMeatCap=${maxRed} blocks valid schedules (relaxing to ${totalSlots} succeeds).`);
      diagSuggestions.push("Add poultry/seafood options or reduce red meat entries in --only-proteins / --require-proteins.");
    }
    if (!diagReasons.length && runBeam({
      maxConsecutive: 2,
      allowSameDayRepeat: true,
      fishWanted: 0,
      maxRed: totalSlots,
      maxPerProteinOverride: totalSlots,
      activeRawReqs: hardRawReqs,
      activeRequireSet: hardRequireSet
    }).length > 0) {
      diagReasons.push("Combined constraints (maxConsecutive, fish minimum, redMeatCap, and maxPerProtein) leave no valid schedule.");
      diagSuggestions.push("Relax --only-proteins to --prefer-proteins, pass --max-consecutive 2, or increase --days.");
    }
    if (!diagReasons.length && hardRawReqs.length > 0) {
      diagReasons.push(`Raw pack constraints (${hardRawReqs.map((r) => `${r.food}=${r.rawG}g needs ${r.absMin}-${r.absMax} meals`).join(", ")}) cannot fit in the available session(s).`);
      diagSuggestions.push("Increase --days, add a 2nd prep session (--sessions 2), or reduce --raw grams.");
    }
    const failReasons = [
      `Could not find a ${days}-day schedule satisfying all constraints (redMeatCap=${maxRed}, maxConsecutive=${maxConsecutive}, maxPerProtein=${maxPerProtein}${fishWanted > 0 ? `, fish>=${fishWanted}` : ""}).`,
      ...diagReasons
    ];
    const suggestions = diagSuggestions.length ? diagSuggestions : [
      "Relax --only-proteins to --prefer-proteins or include more protein options.",
      ...maxConsecutive === 1 ? ["Try --max-consecutive 2 if adjacent same-protein meals are acceptable."] : []
    ];
    return {
      ok: false,
      result: emptyFailureResult(emptyDraft, failReasons),
      draft: emptyDraft,
      candidates: [],
      conflicts: failReasons.map((m) => ({ code: "schedule_infeasible", message: m })),
      suggestions,
      notes
    };
  }
  const activeRawReqByFood = new Map(winningRawReqs.map((r) => [r.food, r]));
  const buildDraftFromSchedule = (node, variantIdx) => {
    const batches = [];
    const mealProteins = new Map;
    const pMealsBySessionFood = new Map;
    mealSlots.forEach((m, i) => {
      const foods = node.picks[i];
      const owner = slotSession[i] ?? null;
      mealProteins.set(`${m.day}:${m.slot}`, foods.map((fid) => ({ food: fid })));
      if (!owner)
        return;
      for (const fid of foods) {
        const key = `${owner.id}:${fid}`;
        const cur = pMealsBySessionFood.get(key) ?? { sessionId: owner.id, food: fid, meals: [] };
        cur.meals.push(m);
        pMealsBySessionFood.set(key, cur);
      }
    });
    let bNum = 1;
    const appliedRaw = new Set;
    for (const { sessionId, food, meals } of pMealsBySessionFood.values()) {
      if (!canBatchFood(food, "protein").ok)
        continue;
      const rawReq = activeRawReqByFood.get(food);
      const canApplyRaw = rawReq !== undefined && sessionId === rawReq.sessionId && !appliedRaw.has(food) && meals.length >= rawReq.absMin && meals.length <= rawReq.absMax;
      if (meals.length < 2 && !canApplyRaw && days !== 1)
        continue;
      if (meals.length < 1)
        continue;
      const rawG = canApplyRaw ? rawReq.rawG : undefined;
      if (rawG !== undefined)
        appliedRaw.add(food);
      const bid = `p${bNum++}`;
      batches.push({
        id: bid,
        kind: "protein",
        food,
        session: sessionId,
        meals,
        ...rawG !== undefined ? { rawG } : {}
      });
      for (const m of meals) {
        const key = `${m.day}:${m.slot}`;
        mealProteins.set(key, (mealProteins.get(key) ?? []).map((r) => !isBatchRef(r) && r.food === food ? { batch: bid } : r));
      }
    }
    const mealStaple = new Map;
    const sMealsBySessionFood = new Map;
    mealSlots.forEach((m, idx) => {
      const food = chosenStaples[(idx + variantIdx) % chosenStaples.length] ?? chosenStaples[0] ?? "brown_rice_cooked";
      mealStaple.set(`${m.day}:${m.slot}`, { food });
      const owner = slotSession[idx] ?? null;
      if (!owner)
        return;
      const key = `${owner.id}:${food}`;
      const cur = sMealsBySessionFood.get(key) ?? { sessionId: owner.id, food, meals: [] };
      cur.meals.push(m);
      sMealsBySessionFood.set(key, cur);
    });
    for (const { sessionId, food, meals } of sMealsBySessionFood.values()) {
      if (!canBatchFood(food, "staple").ok)
        continue;
      const sessionSlots = sessionSlotCounts.get(sessionId) ?? 0;
      if (meals.length < 2 && !(isRiceFood(food) && meals.length === sessionSlots))
        continue;
      const bid = `s${bNum++}`;
      batches.push({ id: bid, kind: "staple", food, session: sessionId, meals });
      for (const m of meals)
        mealStaple.set(`${m.day}:${m.slot}`, { batch: bid });
    }
    const mealVegs = new Map;
    const vMealsBySessionFood = new Map;
    if (invVegEntries.length > 0) {
      const totalVegMealSlots = mealSlots.length;
      const remaining = new Map(invVegEntries.map((e) => [e.id, Math.max(1, Math.min(totalVegMealSlots, Math.round(e.grams / 85)))]));
      const hintedSet = new Set(hintedVegs);
      const primary = [];
      const secondary = [];
      const hasFreshLeafyInPlan = () => {
        for (const id of primary) {
          if (LEAFY_GREEN_IDS.has(id) && foodById(id)?.category !== "frozen")
            return true;
        }
        for (const id of secondary) {
          if (id && LEAFY_GREEN_IDS.has(id) && foodById(id)?.category !== "frozen")
            return true;
        }
        return false;
      };
      const allowFallbackVeg = (id, excludeId) => {
        if (excludeId && id === excludeId)
          return false;
        if (hasFreshLeafyInPlan() && LEAFY_GREEN_IDS.has(id) && !hintedSet.has(id))
          return false;
        return true;
      };
      const extraHints = hintedVegs.filter((id) => !remaining.has(id));
      let extraHintIdx = 0;
      let fallbackPrimaryIdx = 0;
      for (let idx = 0;idx < mealSlots.length; idx++) {
        let picked;
        if (extraHintIdx < extraHints.length) {
          picked = extraHints[extraHintIdx++];
        } else {
          const nextInv = invVegEntries.find((e) => (remaining.get(e.id) ?? 0) > 0);
          if (nextInv) {
            picked = nextInv.id;
            remaining.set(nextInv.id, (remaining.get(nextInv.id) ?? 1) - 1);
          }
        }
        if (!picked) {
          const pool = [...new Set([...hintedVegs, ...freshVegPool])].filter((id) => allowFallbackVeg(id));
          picked = pool[fallbackPrimaryIdx++ % Math.max(1, pool.length)] ?? "frozen_broccoli";
        }
        primary.push(picked);
      }
      let fallbackSecondaryIdx = 0;
      for (let idx = 0;idx < mealSlots.length; idx++) {
        const owner = slotSession[idx] ?? null;
        const veg1 = primary[idx];
        const availInv = invVegEntries.filter((e) => (remaining.get(e.id) ?? 0) > 0 && e.id !== veg1).sort((a, b) => {
          const aPerish = a.rank <= 2 ? 0 : 1;
          const bPerish = b.rank <= 2 ? 0 : 1;
          if (aPerish !== bPerish)
            return aPerish - bPerish;
          if (owner && a.batchable !== b.batchable)
            return a.batchable ? -1 : 1;
          return a.rank - b.rank || b.grams - a.grams || a.id.localeCompare(b.id);
        });
        let veg2;
        if (availInv.length > 0) {
          veg2 = availInv[0].id;
          remaining.set(veg2, (remaining.get(veg2) ?? 1) - 1);
        } else {
          const pool = [...new Set([...hintedVegs, ...owner ? batchVegPool : [], ...freshVegPool])].filter((id) => allowFallbackVeg(id, veg1));
          if (pool.length > 0) {
            veg2 = pool[fallbackSecondaryIdx++ % pool.length];
          }
        }
        secondary.push(veg2);
      }
      const deepFallback = [...new Set([...hintedVegs, ...freshVegPool])].filter((id) => foodById(id)?.deepColor && !lib.foodBlocked(id));
      for (let day = 1;day <= days; day++) {
        const dayIdxs = mealSlots.flatMap((m, i) => m.day === day ? [i] : []);
        const slotPairs = dayIdxs.flatMap((i) => [primary[i], ...secondary[i] ? [secondary[i]] : []]);
        const deepCount = slotPairs.filter((id) => foodById(id)?.deepColor).length;
        if (deepCount * 2 >= slotPairs.length)
          continue;
        for (const i of dayIdxs) {
          const veg1 = primary[i];
          const veg2 = secondary[i];
          if (foodById(veg1)?.deepColor || veg2 && foodById(veg2)?.deepColor)
            continue;
          const pick = deepFallback.find((id) => allowFallbackVeg(id, veg1));
          if (pick)
            secondary[i] = pick;
        }
      }
      mealSlots.forEach((m, idx) => {
        const owner = slotSession[idx] ?? null;
        const list4 = [{ food: primary[idx] }];
        const veg2 = secondary[idx];
        if (veg2 && veg2 !== primary[idx])
          list4.push({ food: veg2 });
        mealVegs.set(`${m.day}:${m.slot}`, list4);
        if (!owner)
          return;
        for (const ref of list4) {
          if (isBatchRef(ref) || !canBatchFood(ref.food, "veg").ok)
            continue;
          const key = `${owner.id}:${ref.food}`;
          const cur = vMealsBySessionFood.get(key) ?? { sessionId: owner.id, food: ref.food, meals: [] };
          cur.meals.push(m);
          vMealsBySessionFood.set(key, cur);
        }
      });
    } else {
      mealSlots.forEach((m, idx) => {
        const owner = slotSession[idx] ?? null;
        const freshV = chosenFreshVegs[idx % Math.max(1, chosenFreshVegs.length)] ?? "frozen_broccoli";
        const batchV = chosenBatchVegs.length && owner ? chosenBatchVegs[idx % chosenBatchVegs.length] : undefined;
        const list4 = [{ food: freshV }];
        if (batchV && batchV !== freshV && owner) {
          list4.push({ food: batchV });
          const key = `${owner.id}:${batchV}`;
          const cur = vMealsBySessionFood.get(key) ?? { sessionId: owner.id, food: batchV, meals: [] };
          cur.meals.push(m);
          vMealsBySessionFood.set(key, cur);
        } else if (chosenFreshVegs.length > 1) {
          const second = chosenFreshVegs[(idx + 1) % chosenFreshVegs.length];
          if (second !== freshV)
            list4.push({ food: second });
        }
        mealVegs.set(`${m.day}:${m.slot}`, list4);
      });
    }
    for (const { sessionId, food, meals } of vMealsBySessionFood.values()) {
      if (!canBatchFood(food, "veg").ok || meals.length < 2)
        continue;
      const bid = `v${bNum++}`;
      batches.push({ id: bid, kind: "veg", food, session: sessionId, meals });
      for (const m of meals) {
        const key = `${m.day}:${m.slot}`;
        mealVegs.set(key, (mealVegs.get(key) ?? []).map((r) => !isBatchRef(r) && r.food === food ? { batch: bid } : r));
      }
    }
    return {
      sessions: batches.length > 0 ? sessions : [],
      batches,
      ...normalizedMeals && normalizedMeals.length < ALL_COMPONENT_MEALS.length ? { meals: normalizedMeals } : {},
      days: Array.from({ length: days }, (_, idx) => {
        const day = idx + 1;
        const lunchKey = `${day}:lunch`;
        const dinnerKey = `${day}:dinner`;
        const lunchSauce = saucesPool[(idx * 2 + variantIdx) % saucesPool.length] ?? fallbackSauce;
        const dinnerSauce = saucesPool[(idx * 2 + 1 + variantIdx) % saucesPool.length] ?? fallbackSauce;
        return {
          breakfast: "",
          lunch: {
            proteins: mealProteins.get(lunchKey) ?? [{ food: proteinPool[0] ?? "chicken_breast" }],
            staple: mealStaple.get(lunchKey) ?? { food: chosenStaples[0] ?? "brown_rice_cooked" },
            vegs: mealVegs.get(lunchKey) ?? [{ food: "frozen_broccoli" }],
            sauce: lunchSauce
          },
          dinner: {
            proteins: mealProteins.get(dinnerKey) ?? [{ food: proteinPool[0] ?? "chicken_breast" }],
            staple: mealStaple.get(dinnerKey) ?? { food: chosenStaples[0] ?? "brown_rice_cooked" },
            vegs: mealVegs.get(dinnerKey) ?? [{ food: "frozen_spinach" }],
            sauce: dinnerSauce
          },
          fruit: []
        };
      })
    };
  };
  const evaluatedPassingFloor = [];
  const evaluatedBelowFloor = [];
  let bestFailed = null;
  const maxEval = Math.min(10, validSchedules.length);
  for (let i = 0;i < maxEval; i++) {
    const rawDraft = buildDraftFromSchedule(validSchedules[i], i % 2);
    const filled = fillComponentDraft(rawDraft, effectiveCtx, {
      startOffset,
      allowedMainProteins: onlySet,
      respectStaples
    });
    let whitelistOk = true;
    let meatPrimaryOk = true;
    const mainProteins = new Set;
    for (const d of filled.draft.days) {
      for (const slot of ["lunch", "dinner"]) {
        let slotHasAnimal = false;
        for (const ref of d[slot].proteins) {
          const fid = isBatchRef(ref) ? filled.draft.batches.find((b) => b.id === ref.batch)?.food ?? "" : ref.food;
          if (fid) {
            mainProteins.add(fid);
            if (isAnimalMeatOrSeafood(fid))
              slotHasAnimal = true;
          }
          if (onlySet && fid && !onlySet.has(fid))
            whitelistOk = false;
        }
        if (!userRequestedNonMeat && !slotHasAnimal)
          meatPrimaryOk = false;
      }
    }
    for (const req of hardRequireSet) {
      if (!mainProteins.has(req))
        whitelistOk = false;
    }
    const hard = hardComponentProblems(filled.problems);
    if (whitelistOk && meatPrimaryOk && hard.length === 0 && filled.plan) {
      const score = scoreComponentPlan(filled, preferSet, recent);
      const meetsFloor = filled.plan.days.every((d) => d.totals.protein >= includedProteinFloor(d, filled.draft));
      if (meetsFloor)
        evaluatedPassingFloor.push({ draft: filled.draft, result: filled, score });
      else
        evaluatedBelowFloor.push({ draft: filled.draft, result: filled, score });
    } else if (!bestFailed || hard.length < hardComponentProblems(bestFailed.result.problems).length) {
      bestFailed = { draft: filled.draft, result: filled };
    }
  }
  const evaluated = evaluatedPassingFloor.length > 0 ? evaluatedPassingFloor : evaluatedBelowFloor;
  evaluated.sort((a, b) => b.score.total - a.score.total);
  const topK = Math.min(5, Math.max(1, Math.round(opts.top ?? 1)));
  const candidates = evaluated.slice(0, topK);
  if (candidates.length === 0) {
    const fallbackResult = bestFailed?.result ?? emptyFailureResult(emptyDraft, ["No valid candidate plan passed all nutrition rules."]);
    const fallbackDraft = bestFailed?.draft ?? emptyDraft;
    const errMessages = hardComponentProblems(fallbackResult.problems).map((p) => p.message);
    return {
      ok: false,
      result: fallbackResult,
      draft: fallbackDraft,
      candidates: [],
      conflicts: errMessages.map((m) => ({ code: "rule_violation", message: m })),
      suggestions: [
        "Try relaxing --only-proteins or --raw bounds, or use `component propose` for manual layout."
      ],
      notes
    };
  }
  const best = candidates[0];
  return {
    ok: true,
    result: best.result,
    draft: best.draft,
    candidates,
    notes
  };
}

// src/cooking/component/user-sauces.ts
import { createHash } from "node:crypto";
import { join as join4 } from "node:path";
var SAUCES_VERSION = 1;
var BUILT_IN_IDS = new Set(DIPPING_SAUCES.map((s) => s.id));
function saucesPath(root = dataDir()) {
  return join4(cookingDir(root), "sauces.json");
}
function customSauceFoodId(sauceId) {
  return `custom_sauce_${sauceId}`;
}
function toVirtualFood(s) {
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
    source: { kind: "label", note: s.note || "User dipping sauce label" }
  };
}
function toDippingSauce(s) {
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
        flavor: s.per100g.sodium >= 1000 ? "salinity" : "aroma"
      }
    ]
  };
}
function slugifySauceId(name, existingIds = new Set) {
  const ascii = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  const base = ascii ? ascii.startsWith("custom_") ? ascii : `custom_${ascii}` : `custom_dip_${createHash("sha256").update(name.trim()).digest("hex").slice(0, 6)}`;
  const taken = (id) => BUILT_IN_IDS.has(id) || existingIds.has(id);
  if (!taken(base))
    return base;
  let n = 2;
  while (taken(`${base}_${n}`))
    n++;
  return `${base}_${n}`;
}
function finiteNonNeg(v) {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
}
function isCustomDippingSauce(raw) {
  if (!isObject(raw))
    return false;
  if (typeof raw.id !== "string" || !raw.id.trim())
    return false;
  if (typeof raw.name !== "string" || !raw.name.trim())
    return false;
  if (typeof raw.nameEn !== "string" || !raw.nameEn.trim())
    return false;
  if (typeof raw.servingG !== "number" || !Number.isFinite(raw.servingG) || raw.servingG <= 0)
    return false;
  if (!isObject(raw.per100g))
    return false;
  if (finiteNonNeg(raw.per100g.kcal) === null || finiteNonNeg(raw.per100g.protein) === null || finiteNonNeg(raw.per100g.fat) === null || finiteNonNeg(raw.per100g.carbs) === null || finiteNonNeg(raw.per100g.sodium) === null) {
    return false;
  }
  return typeof raw.createdAt === "string";
}
function parseUserSaucesFile(raw) {
  if (!isObject(raw))
    return null;
  const sauces = {};
  if (isObject(raw.sauces)) {
    for (const [id, item] of Object.entries(raw.sauces)) {
      if (!isCustomDippingSauce(item) || item.id !== id || BUILT_IN_IDS.has(id))
        continue;
      const tags = Array.isArray(item.tags) ? item.tags.filter((t2) => typeof t2 === "string" && FOOD_TAGS.includes(t2)) : undefined;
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
          sodium: item.per100g.sodium
        },
        ...typeof item.note === "string" && item.note.trim() ? { note: item.note.trim() } : {},
        ...tags?.length ? { tags } : {},
        createdAt: item.createdAt
      };
    }
  }
  return { sauces };
}
var heldSauces = [];
function holdUserSauces(sauces) {
  heldSauces = [...sauces];
  holdUserFoods(heldSauces.map(toVirtualFood));
  holdCustomDippingSauces(heldSauces.map(toDippingSauce));
}
async function loadUserSauces(root = dataDir()) {
  const raw = await readJsonFile(saucesPath(root));
  const parsed = parseUserSaucesFile(raw) ?? { sauces: {} };
  holdUserSauces(Object.values(parsed.sauces));
  return parsed;
}
async function saveUserSauce(input, root = dataDir(), now = Date.now()) {
  const name = input.name.trim();
  if (!name)
    return { ok: false, problems: ["Sauce name is required."] };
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
  let id;
  if (input.id?.trim()) {
    const rawId = input.id.trim().toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
    if (!rawId)
      return { ok: false, problems: ["Invalid sauce id."] };
    if (BUILT_IN_IDS.has(rawId)) {
      return { ok: false, problems: [`"${rawId}" is a built-in dipping sauce; choose a different id.`] };
    }
    id = rawId;
  } else {
    id = slugifySauceId(name, existingIds);
  }
  const tags = input.tags?.filter((t2) => FOOD_TAGS.includes(t2));
  const sauce = {
    id,
    name,
    nameEn,
    servingG: Math.round(input.servingG * 10) / 10,
    per100g: {
      kcal: Math.round(p.kcal * 10) / 10,
      protein: Math.round(p.protein * 10) / 10,
      fat: Math.round(p.fat * 10) / 10,
      carbs: Math.round(p.carbs * 10) / 10,
      sodium: Math.round(p.sodium * 10) / 10
    },
    ...input.note?.trim() ? { note: input.note.trim() } : {},
    ...tags?.length ? { tags } : {},
    createdAt: current.sauces[id]?.createdAt ?? new Date(now).toISOString()
  };
  const next = { ...current.sauces, [id]: sauce };
  await writeJsonAtomic(saucesPath(root), { version: SAUCES_VERSION, sauces: next });
  holdUserSauces(Object.values(next));
  return { ok: true, sauces: next, sauce };
}
async function deleteUserSauce(idOrName, root = dataDir()) {
  const key = idOrName.trim();
  if (!key)
    return { ok: false, problems: ["Provide a sauce id or name."] };
  if (BUILT_IN_IDS.has(key)) {
    return { ok: false, problems: [`"${key}" is a built-in dipping sauce; only custom sauces can be removed.`] };
  }
  const current = await loadUserSauces(root);
  const low = key.toLowerCase();
  const match = current.sauces[key] ?? Object.values(current.sauces).find((s) => s.id.toLowerCase() === low || customSauceFoodId(s.id).toLowerCase() === low || s.name.toLowerCase() === low || s.nameEn.toLowerCase() === low);
  if (!match) {
    return { ok: false, problems: [`No custom dipping sauce matching "${key}".`] };
  }
  const { [match.id]: _gone, ...rest } = current.sauces;
  await writeJsonAtomic(saucesPath(root), { version: SAUCES_VERSION, sauces: rest });
  holdUserSauces(Object.values(rest));
  return { ok: true, sauces: rest, removed: match };
}

// src/cooking/planner/trip.ts
var about2 = (g3) => Math.max(10, Math.round(g3 / 10) * 10);
function packQty(line2) {
  const b = line2.buy;
  if (b.by === "weight")
    return t("meals.pack.aboutWeight", { grams: about2(line2.grams - (line2.have ?? 0)) });
  const text = buyText(line2);
  const one = b.by === "pack" ? b.packG : b.by === "piece" ? b.pieceG : 0;
  if (!one || b.by === "unit" || b.by === "onHand" || foodById(line2.food)?.boughtDry)
    return text;
  const grams = line2.grams - (line2.have ?? 0);
  if (grams < 10 || foodById(line2.food)?.roles.includes("sauce"))
    return text;
  const spare = b.count * one - grams;
  if (spare < Math.max(LEFTOVER_IGNORE.share * one, LEFTOVER_IGNORE.grams))
    return text;
  return t("meals.pack.needOf", { grams: about2(grams), buy: text });
}
function packItem(line2, start) {
  const food = foodById(line2.food);
  if (!food)
    return null;
  const item = {
    name: boughtName(food),
    en: boughtName(food),
    qty: packQty(line2),
    category: food.category,
    keeps: food.boughtDry ? "pantry" : food.keeps,
    foodId: food.id,
    grams: Math.round(line2.grams),
    freezeOnArrival: line2.freeze,
    neededBy: addDays(start, line2.firstDay - 1)
  };
  const pack = {};
  if (line2.frozen)
    pack.frozen = true;
  if (line2.buy.by === "onHand")
    pack.onHand = true;
  if (line2.have)
    pack.have = Math.round(line2.have);
  if (line2.leftover && leftoverMatters(line2)) {
    pack.leftover = { grams: about2(line2.leftover.grams), useBy: addDays(start, line2.leftover.spoilsDay - 1) };
  }
  return { ...item, pack };
}
function madeOnly(solved, plan, start) {
  const byDate = new Map(plan.days.map((d) => [d.date, d]));
  const prepDay = byDate.get(addDays(start, -1));
  const prep = solved.prepDinner;
  return {
    ...solved,
    ...prep && prepDay && prepDay.dinner.mode !== "make" ? { prepDinner: { ...prep, lines: [] } } : {},
    days: solved.days.map((d) => {
      const stored = byDate.get(addDays(start, d.day - 1));
      if (!stored)
        return d;
      const made = (k) => stored[k].mode === "make";
      return {
        ...d,
        meals: {
          breakfast: made("breakfast") ? d.meals.breakfast : { ...d.meals.breakfast, lines: [] },
          lunch: made("lunch") ? d.meals.lunch : { ...d.meals.lunch, lines: [] },
          dinner: made("dinner") ? d.meals.dinner : { ...d.meals.dinner, lines: [] }
        },
        fruit: stored.snack.mode === "make" ? d.fruit : [],
        snack: stored.snack.mode === "make" ? d.snack : []
      };
    })
  };
}
function plannerShoppingList(solved, draft, plan, people = 1, have = {}) {
  const start = plan.planner?.start ?? plan.startDate;
  const times = Math.max(1, Math.round(people));
  const lines2 = packList(madeOnly(solved, plan, start), draft, times).map((l) => lessHave(l, have[l.food]));
  const items = lines2.flatMap((l) => packItem(l, start) ?? []);
  return items.sort((a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category) || KEEPS_ORDER.indexOf(a.keeps) - KEEPS_ORDER.indexOf(b.keeps) || (a.neededBy < b.neededBy ? -1 : a.neededBy > b.neededBy ? 1 : 0) || a.name.localeCompare(b.name));
}

// src/cooking/component/to-week.ts
var PART_AT5 = { morning: 0, afternoon: 1, evening: 2 };
var SLOT_AT6 = { lunch: 0.5, dinner: 1.5 };
var zh2 = () => getLocale() === "zh-CN";
function role(r) {
  return r === "protein" || r === "staple" ? r : r === "oil" ? "fat" : "fixed";
}
function items(lines2) {
  const out = new Map;
  for (const l of lines2) {
    const r = role(l.role);
    const key = `${l.food}\x00${r}`;
    const had = out.get(key);
    if (had)
      had.grams += l.grams;
    else
      out.set(key, { foodId: l.food, role: r, grams: l.grams });
  }
  return [...out.values()].map((i) => ({ ...i, grams: roundStoredGrams(i.foodId, i.grams) }));
}
function foodShortName(id, isZh) {
  const f = foodById(id);
  if (!f)
    return id;
  return isZh ? f.zh.replace(/（[^）]*）$/, "") : f.en || f.id.replace(/_/g, " ");
}
function isEatenRightAtPrep(draft, sessionId, day, slot) {
  const s = draft.sessions.find((x) => x.id === sessionId);
  if (!s)
    return false;
  const firstAfter = ["lunch", "dinner"].find((m) => SLOT_AT6[m] > (PART_AT5[s.part] ?? 9));
  return !!firstAfter && s.day === day && firstAfter === slot;
}
function plateSummary(draft, day, slot, plate, lib, isZh) {
  const prepNowParts = [];
  const reheatParts = [];
  const freshParts = [];
  const deviceMin = new Map;
  const handleRef = (ref, kind) => {
    if (isBatchRef(ref)) {
      const b = draft.batches.find((x) => x.id === ref.batch);
      if (b) {
        const label = foodShortName(b.food, isZh);
        if (isEatenRightAtPrep(draft, b.session, day, slot))
          prepNowParts.push(label);
        else
          reheatParts.push(label);
      }
    } else {
      const route2 = pickMethodForFood(ref.food, kind, lib.kitchen, ref.method);
      const mins = route2.activeMin + route2.waitMin;
      deviceMin.set(route2.device, (deviceMin.get(route2.device) ?? 0) + mins);
      freshParts.push(freshFinishText(ref.food, kind, lib.kitchen, isZh, ref.method));
    }
  };
  for (const p of plate.proteins)
    handleRef(p, "protein");
  if (plate.staple)
    handleRef(plate.staple, "staple");
  for (const v of plate.vegs)
    handleRef(v, "veg");
  const freshMin = deviceMin.size ? Math.max(...deviceMin.values()) : 0;
  const proteinNames = plate.proteins.map((p) => foodShortName(isBatchRef(p) ? draft.batches.find((b) => b.id === p.batch)?.food ?? "" : p.food, isZh)).join(isZh ? "+" : " & ");
  const proteinEn = plate.proteins.map((p) => foodShortName(isBatchRef(p) ? draft.batches.find((b) => b.id === p.batch)?.food ?? "" : p.food, false)).join(" and ");
  const stRef = plate.staple;
  const stapleName = stRef ? foodShortName(isBatchRef(stRef) ? draft.batches.find((b) => b.id === stRef.batch)?.food ?? "" : stRef.food, isZh) : "";
  const vegNames = plate.vegs.map((v) => foodShortName(isBatchRef(v) ? draft.batches.find((b) => b.id === v.batch)?.food ?? "" : v.food, isZh)).join(isZh ? "·" : " & ");
  const sauce = sauceById(plate.sauce);
  const sauceLabel = sauce ? isZh ? sauce.name : sauce.nameEn : plate.sauce;
  const titleParts = [proteinNames, stapleName, vegNames].filter(Boolean);
  const name = isZh ? `${titleParts.join(" · ")}（${sauceLabel}）` : `${titleParts.join(" · ")} (${sauceLabel})`;
  const methodClauses = [];
  if (prepNowParts.length) {
    methodClauses.push(isZh ? `取刚备好的预制组件（${prepNowParts.join("、")}）直接装盘` : `Plate freshly prepped ${prepNowParts.join(", ")}`);
  }
  if (reheatParts.length) {
    methodClauses.push(isZh ? `冷藏取出预制组件（${reheatParts.join("、")}）复热 3–4 分钟` : `Reheat fridge-prepped ${reheatParts.join(", ")} (3–4 min)`);
  }
  if (freshParts.length) {
    methodClauses.push(isZh ? `现熟：${freshParts.join("；")}` : `Cook fresh: ${freshParts.join("; ")}`);
  }
  const hasPanSear = plate.proteins.some((ref) => {
    if (isBatchRef(ref)) {
      const b = draft.batches.find((x) => x.id === ref.batch);
      return !!b && pickMethodForFood(b.food, "protein", lib.kitchen, b.method).method === "pan_sear";
    }
    return pickMethodForFood(ref.food, "protein", lib.kitchen, ref.method).method === "pan_sear";
  });
  if (hasPanSear) {
    methodClauses.push(isZh ? `已用部分预算油少油煎香；配「${sauceLabel}」拌匀/蘸食` : `Pan-seared with budgeted oil; serve with ${sauceLabel}`);
  } else {
    methodClauses.push(isZh ? `淋油并配「${sauceLabel}」拌匀/蘸食` : `Drizzle oil & serve with ${sauceLabel}`);
  }
  const minutes = Math.max(3, (reheatParts.length ? 4 : 0) + freshMin);
  return {
    name,
    searchName: `${proteinEn} bowl`.toLowerCase(),
    method: methodClauses.join(isZh ? "；" : "; "),
    minutes
  };
}
function dayPlansFromComponentSolved(plan, draft, lib, start) {
  const isZh = zh2();
  const includeBreakfast = draftIncludesMeal(draft, "breakfast");
  const includeSnack = draftIncludesMeal(draft, "snack");
  return plan.days.map((solved, idx) => {
    const d = draft.days[idx];
    const bfDish = includeBreakfast ? lib.dish(d.breakfast) : undefined;
    const bfItems = includeBreakfast ? items(solved.meals.breakfast.lines) : [];
    const breakfast = !includeBreakfast || !d.breakfast && bfItems.length === 0 ? { mode: "skip" } : {
      mode: "make",
      name: bfDish ? isZh ? bfDish.name : bfDish.nameEn : d.breakfast,
      searchName: (bfDish?.nameEn ?? d.breakfast).toLowerCase(),
      method: bfDish ? isZh ? bfDish.summary : bfDish.summaryEn : "",
      minutes: bfDish?.activeMin ?? 5,
      items: bfItems,
      solved: bfItems
    };
    const makePlate = (slot) => {
      const plate = d[slot];
      const meta = plateSummary(draft, idx + 1, slot, plate, lib, isZh);
      const solvedItems = items(solved.meals[slot].lines);
      return {
        mode: "make",
        name: meta.name,
        searchName: meta.searchName,
        method: meta.method,
        minutes: meta.minutes,
        items: solvedItems,
        solved: solvedItems
      };
    };
    const extra = includeSnack ? [...solved.fruit, ...solved.snack] : [];
    const extraNames = [...new Set(extra.map((l) => foodById(l.food)).flatMap((f) => f ? [shownName(f)] : []))];
    const snackItems = items(extra);
    const snack = extra.length ? {
      mode: "make",
      name: extraNames.join(isZh ? "、" : ", "),
      searchName: extraNames.join(" ").toLowerCase(),
      method: "",
      minutes: 0,
      items: snackItems,
      solved: snackItems
    } : { mode: "skip" };
    return {
      date: addDays(start, idx),
      breakfast,
      lunch: makePlate("lunch"),
      dinner: makePlate("dinner"),
      snack
    };
  });
}
function weekFromComponentDraft(input) {
  const { result, previous, start } = input;
  if (!result.plan)
    throw new Error("weekFromComponentDraft needs a solved draft.");
  const fresh = dayPlansFromComponentSolved(result.plan, result.draft, input.lib, start);
  const first = fresh[0]?.date ?? start;
  const cut = first;
  const ran = !!previous?.days.some((d) => d.date >= addDays(cut, -1));
  const kept = ran && previous ? previous.days.filter((d) => d.date < cut) : [];
  const days = [...kept, ...fresh];
  const startDate = days[0]?.date ?? start;
  return {
    id: kept.length && previous ? previous.id : weekId(startDate),
    startDate,
    days,
    createdAt: input.now,
    revision: (previous?.revision ?? 0) + 1,
    planner: {
      mode: "component",
      start,
      draft: result.draft,
      ...input.picks ? { picks: input.picks } : {}
    }
  };
}
function madeOnlyComponentPlan(solved, plan, start) {
  const byDate = new Map(plan.days.map((d) => [d.date, d]));
  const activeBatchIds = new Map;
  const days = solved.days.map((d) => {
    const stored = byDate.get(addDays(start, d.day - 1));
    const made = (k) => !stored || stored[k].mode === "make";
    const lunchLines = made("lunch") ? d.meals.lunch.lines : [];
    const dinnerLines = made("dinner") ? d.meals.dinner.lines : [];
    for (const l of [...lunchLines, ...dinnerLines]) {
      if (l.batchId)
        activeBatchIds.set(l.batchId, (activeBatchIds.get(l.batchId) ?? 0) + l.grams);
    }
    return {
      ...d,
      meals: {
        breakfast: made("breakfast") ? d.meals.breakfast : { ...d.meals.breakfast, lines: [] },
        lunch: made("lunch") ? d.meals.lunch : { ...d.meals.lunch, lines: [] },
        dinner: made("dinner") ? d.meals.dinner : { ...d.meals.dinner, lines: [] }
      },
      fruit: !stored || stored.snack.mode === "make" ? d.fruit : [],
      snack: !stored || stored.snack.mode === "make" ? d.snack : []
    };
  });
  return {
    ...solved,
    days,
    batches: solved.batches.map((b) => {
      const totalGrams = Math.round((activeBatchIds.get(b.id) ?? 0) * 10) / 10;
      const activeMeals = b.meals.filter((m) => {
        const stored = byDate.get(addDays(start, m.day - 1));
        return !stored || stored[m.slot].mode === "make";
      });
      return {
        ...b,
        meals: activeMeals,
        totalGrams,
        gramsPerMeal: activeMeals.length ? Math.round(totalGrams / activeMeals.length * 10) / 10 : 0
      };
    })
  };
}
function madeOnlyComponentDraft(draft, plan, start) {
  const byDate = new Map(plan.days.map((d) => [d.date, d]));
  const batches = draft.batches.map((b) => ({
    ...b,
    meals: b.meals.filter((m) => {
      const stored = byDate.get(addDays(start, m.day - 1));
      return !stored || stored[m.slot].mode === "make";
    })
  })).filter((b) => b.meals.length > 0);
  return { ...draft, batches };
}
function componentShoppingList(solved, draft, plan, people = 1, have = {}) {
  const start = plan.planner?.start ?? plan.startDate;
  const times = Math.max(1, Math.round(people));
  const lines2 = componentPackList(madeOnlyComponentPlan(solved, plan, start), draft, times).map((l) => lessHave(l, have[l.food]));
  const items2 = lines2.flatMap((l) => packItem(l, start) ?? []);
  return items2.sort((a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category) || KEEPS_ORDER.indexOf(a.keeps) - KEEPS_ORDER.indexOf(b.keeps) || (a.neededBy < b.neededBy ? -1 : a.neededBy > b.neededBy ? 1 : 0) || a.name.localeCompare(b.name));
}
function checkComponentRecord(plan, profile, targets) {
  const rec = plan.planner;
  if (!rec || rec.mode !== "component")
    return null;
  const draft = parseComponentDraft(rec.draft);
  const lib = planLibrary(profile);
  const result = checkComponentDraft(draft, {
    profile,
    targets: planDayTargets(targets, profile, rec.start, draft.days.length),
    startWeekday: isoWeekday(rec.start),
    people: profile.people,
    library: lib
  });
  return { draft, lib, result };
}
function overlay(old, next, onlyMade) {
  const keys = next.planned ?? MEAL_KEYS;
  const pick = (k) => keys.includes(k) && (!onlyMade || old[k].mode === "make") ? next[k] : old[k];
  return { ...old, breakfast: pick("breakfast"), lunch: pick("lunch"), dinner: pick("dinner"), snack: pick("snack") };
}
function resolveComponentWeek(plan, profile, targets, again = null) {
  const rec = plan.planner;
  if (!rec || rec.mode !== "component")
    return plan;
  const resolved = again ?? (() => {
    const c = checkComponentRecord(plan, profile, targets);
    return c?.result.plan ? { draft: c.draft, lib: c.lib, solved: c.result.plan } : null;
  })();
  if (!resolved)
    return plan;
  const fresh = dayPlansFromComponentSolved(resolved.solved, resolved.draft, resolved.lib, rec.start);
  const byDate = new Map(fresh.map((d) => [d.date, d]));
  const days = plan.days.map((old) => {
    const next = byDate.get(old.date);
    return next ? overlay(old, next, true) : old;
  });
  return { ...plan, days };
}

// src/cooking/dishes/food-finish.ts
var MW = "加一勺水，盖上微波高火";
var MW_EN = "with a spoon of water, covered, on high for";
var FOOD_FINISH = {
  romaine: [fin([], 2, "洗生菜", "wash the lettuce", ["生菜洗净，撕成块"], ["wash the lettuce and tear it into pieces"])],
  frozen_broccoli: [
    fin(["microwave"], 4, "微波西兰花", "microwave the broccoli", [`冷冻西兰花${MW} 4 分钟`], [`microwave the frozen broccoli ${MW_EN} 4 minutes`]),
    fin(["stove"], 3, "焯西兰花", "blanch the broccoli", ["锅里水烧开，冷冻西兰花焯 3 分钟，捞出沥干"], ["blanch the frozen broccoli in boiling water for 3 minutes and drain"])
  ],
  bok_choy: [
    fin(["stove"], 4, "炒上海青", "stir-fry the bok choy", ["上海青洗净切段", "锅里放{oil}，大火炒 3 到 4 分钟，加一点盐"], ["wash the bok choy and cut it into pieces", "stir-fry in {oil} over high heat for 3 to 4 minutes with a pinch of salt"])
  ],
  frozen_green_beans: [
    fin(["microwave"], 4, "微波四季豆", "microwave the green beans", [`冷冻四季豆${MW} 4 分钟，咬一根全软才算熟`], [`microwave the frozen green beans ${MW_EN} 4 minutes; they are done when one bites soft all through`]),
    fin(["stove"], 5, "煮四季豆", "boil the green beans", ["锅里水烧开，冷冻四季豆煮 5 分钟到全软，沥干"], ["boil the frozen green beans for 5 minutes until soft all through, then drain"])
  ],
  frozen_spinach: [
    fin(["microwave"], 3, "微波菠菜", "microwave the spinach", ["冷冻菠菜盖上微波高火 3 分钟", "挤干水"], ["microwave the frozen spinach, covered, on high for 3 minutes", "squeeze it dry"]),
    fin(["stove"], 2, "焯菠菜", "blanch the spinach", ["锅里水烧开，冷冻菠菜煮 2 分钟", "捞出挤干水"], ["cook the frozen spinach in boiling water for 2 minutes", "drain and squeeze it dry"])
  ],
  tomato: [fin([], 1, "切番茄", "cut the tomato", ["番茄洗净切块"], ["wash the tomato and cut it into chunks"])],
  cherry_tomato: [fin([], 1, "切小番茄", "halve the cherry tomatoes", ["小番茄洗净，对半切"], ["wash the cherry tomatoes and halve them"])],
  cucumber: [fin([], 1, "切黄瓜", "slice the cucumber", ["黄瓜洗净切片"], ["wash the cucumber and slice it"])],
  red_cabbage: [fin([], 2, "切紫甘蓝", "shred the cabbage", ["紫甘蓝切细丝"], ["shred the red cabbage finely"])],
  lime: [fin([], 1, "切青柠", "cut the lime", ["青柠切块，吃时挤汁"], ["cut the lime into wedges to squeeze over"])],
  red_bell_pepper: [
    fin(["stove"], 3, "炒彩椒", "stir-fry the pepper", ["红彩椒切条", "锅里放{oil}，炒 2 到 3 分钟，加一点盐"], ["cut the red pepper into strips", "stir-fry in {oil} for 2 to 3 minutes with a pinch of salt"])
  ],
  green_pepper: [
    fin(["stove"], 3, "炒青椒", "stir-fry the pepper", ["青椒切条", "锅里放{oil}，炒 2 到 3 分钟，加一点盐"], ["cut the green pepper into strips", "stir-fry in {oil} for 2 to 3 minutes with a pinch of salt"])
  ],
  carrot: [
    fin(["microwave"], 5, "微波胡萝卜", "microwave the carrot", [`胡萝卜切片，${MW} 5 分钟`], [`slice the carrot and microwave it ${MW_EN} 5 minutes`]),
    fin(["stove"], 5, "煮胡萝卜", "boil the carrot", ["胡萝卜切片，开水煮 5 分钟到软，沥干"], ["slice the carrot and boil it for 5 minutes until soft, then drain"])
  ],
  frozen_corn: [
    fin(["microwave"], 2, "微波玉米粒", "microwave the corn", [`冷冻玉米粒${MW} 2 分钟`], [`microwave the frozen corn ${MW_EN} 2 minutes`]),
    fin(["stove"], 3, "煮玉米粒", "boil the corn", ["冷冻玉米粒放进开水里煮 3 分钟，沥干"], ["boil the frozen corn for 3 minutes and drain"])
  ],
  pumpkin: [
    fin(["microwave"], 6, "微波南瓜", "microwave the pumpkin", [`南瓜切块，${MW} 6 分钟到筷子能扎透`], [`cut the pumpkin into chunks and microwave ${MW_EN} 6 minutes, until a chopstick goes through`]),
    fin(["stove"], 10, "煮南瓜", "boil the pumpkin", ["南瓜切块，开水煮 10 分钟到筷子能扎透，沥干"], ["cut the pumpkin into chunks and boil for 10 minutes until a chopstick goes through, then drain"])
  ],
  frozen_edamame: [
    fin(["microwave"], 3, "微波毛豆", "microwave the edamame", [`冷冻毛豆仁${MW} 3 分钟`], [`microwave the frozen edamame ${MW_EN} 3 minutes`]),
    fin(["stove"], 4, "煮毛豆", "boil the edamame", ["冷冻毛豆仁放进开水里煮 4 分钟，沥干"], ["boil the frozen edamame for 4 minutes and drain"])
  ],
  frozen_peas: [
    fin(["microwave"], 2, "微波豌豆", "microwave the peas", [`冷冻豌豆${MW} 2 分钟`], [`microwave the frozen peas ${MW_EN} 2 minutes`]),
    fin(["stove"], 3, "煮豌豆", "boil the peas", ["冷冻豌豆放进开水里煮 3 分钟，沥干"], ["boil the frozen peas for 3 minutes and drain"])
  ],
  sesame_seeds: [fin([], 1, "撒芝麻", "scatter the sesame", ["吃时撒上芝麻"], ["scatter the sesame seeds over at the table"])],
  corn_tortilla: tortilla("玉米饼皮", "corn tortillas"),
  whole_wheat_tortilla: tortilla("全麦卷饼皮", "whole-wheat tortillas"),
  whole_wheat_pita: [
    fin(["stove"], 2, "热口袋饼", "warm the pita", ["口袋饼放进不放油的平底锅，每面热 1 分钟", "从边上切开成口袋"], ["warm the pita in a dry frying pan, 1 minute a side", "cut it open along the edge"])
  ],
  whole_wheat_toast: toast("全麦吐司", "whole-wheat bread"),
  white_toast: toast("白吐司", "white bread"),
  fresh_noodles: [
    fin(["stove"], 4, "煮鲜面条", "boil the noodles", ["一锅水烧开，鲜面条下锅煮 3 到 4 分钟到软", "捞出沥干"], ["bring a pot of water to a boil and cook the fresh noodles 3 to 4 minutes until tender", "drain"])
  ],
  steamed_bun: [
    fin(["steamer"], 10, "蒸馒头", "steam the bun", ["馒头上锅蒸 10 分钟到热透"], ["steam the bun for 10 minutes until hot through"]),
    fin(["microwave"], 1, "热馒头", "warm the bun", ["馒头洒一点水，盖上微波高火 1 分钟到热透"], ["sprinkle the bun with water and microwave it, covered, on high for 1 minute until hot through"])
  ]
};
function tortilla(zh3, en) {
  return [
    fin(["stove"], 2, "热饼皮", "warm the tortillas", [`${zh3}放进不放油的平底锅，每面热 30 秒`], [`warm the ${en} in a dry frying pan, 30 seconds a side`]),
    fin(["microwave"], 1, "热饼皮", "warm the tortillas", [`${zh3}用湿厨房纸包住，微波高火 30 秒`], [`wrap the ${en} in a damp paper towel and microwave on high for 30 seconds`])
  ];
}
function toast(zh3, en) {
  return [
    fin(["toaster"], 2, "烤吐司", "toast the bread", [`${zh3}放进烤面包机烤到微黄`], [`toast the ${en} until golden`]),
    fin(["stove"], 2, "煎吐司", "toast the bread", [`${zh3}放进不放油的平底锅，每面煎 1 分钟到微黄`], [`toast the ${en} in a dry frying pan, 1 minute a side until golden`])
  ];
}
var LEAFY = /菜|叶|菠|苋|芥|青$/;
var ROOT = /薯|萝卜|瓜|芋|藕|山药|土豆/;
function fallbackFinish(food, name) {
  const { zh: zh3, en } = name;
  if (food.roles.includes("staple")) {
    return [
      fin(["microwave"], 2, `热${zh3}`, `warm the ${en}`, [`${zh3}洒一点水，盖上微波高火 2 分钟到热透`], [`sprinkle the ${en} with water and microwave it, covered, on high for 2 minutes until hot through`]),
      fin(["stove"], 3, `热${zh3}`, `warm the ${en}`, [`${zh3}放进锅里加一点水，盖上中小火热 3 分钟`], [`warm the ${en} in a covered pan with a splash of water over medium-low for 3 minutes`])
    ];
  }
  if (food.category === "frozen") {
    return [
      fin(["microwave"], 3, `微波${zh3}`, `microwave the ${en}`, [`${zh3}${MW} 3 分钟`], [`microwave the ${en} ${MW_EN} 3 minutes`]),
      fin(["stove"], 4, `煮${zh3}`, `boil the ${en}`, [`${zh3}放进开水里煮 4 分钟，沥干`], [`boil the ${en} for 4 minutes and drain`])
    ];
  }
  if (food.category === "produce" && LEAFY.test(food.zh)) {
    return [fin(["stove"], 3, `炒${zh3}`, `stir-fry the ${en}`, [`${zh3}洗净切段`, "锅里放{oil}，大火炒 2 到 3 分钟，加一点盐"], [`wash the ${en} and cut it into pieces`, "stir-fry in {oil} over high heat for 2 to 3 minutes with a pinch of salt"])];
  }
  if (food.category === "produce" && ROOT.test(food.zh)) {
    return [
      fin(["microwave"], 5, `微波${zh3}`, `microwave the ${en}`, [`${zh3}切块，${MW} 5 分钟到筷子能扎透`], [`cut the ${en} into chunks and microwave ${MW_EN} 5 minutes, until a chopstick goes through`]),
      fin(["stove"], 8, `煮${zh3}`, `boil the ${en}`, [`${zh3}切块，开水煮 8 分钟到筷子能扎透，沥干`], [`cut the ${en} into chunks and boil for 8 minutes until a chopstick goes through, then drain`])
    ];
  }
  return [fin([], 2, `切${zh3}`, `cut the ${en}`, [`${zh3}洗净切好`], [`wash and cut the ${en}`])];
}

// src/cooking/finish/finishing.ts
var REHEAT_MIN = {
  microwave: { meat: 3, stew: 4, rice: 2, together: 4 },
  stove: { meat: 6, stew: 7, rice: 5, together: 7 }
};
var MAX_STEPS = 4;
var STEW_METHODS = ["stew", "braise", "simmer"];
var WRAPS = new Set(["corn_tortilla", "whole_wheat_tortilla", "whole_wheat_pita"]);
var SALT = "salt";
var PEPPER = "ground_black_pepper";
function finishLanguage(language) {
  return language === "zh-CN" ? "zh-CN" : "en";
}
function eatsBox(view) {
  return view.mode === "make" && !!view.pot && !view.pot.cooks && !!view.pot.eat;
}
var upper = (s) => s.charAt(0).toUpperCase() + s.slice(1);
var lower = (s) => s.charAt(0).toLowerCase() + s.slice(1);
function pickFinish(finish, kitchen) {
  const fits = finish.filter((f) => f.equipment.every((e) => kitchen.has(e)));
  const best = fits.reduce((a, f) => a && a.minutes <= f.minutes ? a : f, null);
  return best ?? finish[finish.length - 1] ?? null;
}
function foodWord(food, zh3) {
  if (zh3)
    return food.zh.replace(/（[^）]*）$/, "");
  return food.en || food.aliases.find((a) => /^[\x20-\x7e]+$/.test(a)) || food.id.replace(/_/g, " ");
}
function reheatStep(opts) {
  const lang = finishLanguage(opts.language);
  const how = opts.kitchen.has("microwave") ? "microwave" : "stove";
  const table = REHEAT_MIN[how];
  const minutes = opts.kind ? opts.rice ? table.together : table[opts.kind] : table.rice;
  const water = opts.rice && how === "microwave" ? translate(lang, "meals.finish.riceWater") : "";
  const key = how === "microwave" ? "meals.finish.reheatMicrowave" : "meals.finish.reheatStove";
  const step = translate(lang, key, { what: opts.what, water, min: minutes });
  return { step: upper(step), line: translate(lang, "meals.finish.lineHeat", { what: opts.what, min: minutes }), minutes };
}
var foodName3 = foodWord;
function dishOf(lib, id) {
  return lib.dish(id) ?? lib.stored(id);
}
function nameOf(ctx, id) {
  const d = dishOf(ctx.lib, id);
  if (d)
    return ctx.zh ? d.name : lower(d.nameEn);
  const f = foodById(id);
  return f ? foodName3(f, ctx.zh) : id;
}
var isHome = (id) => id === SALT || id === PEPPER;
function foodPart(ctx, id) {
  const food = foodById(id);
  if (!food)
    return null;
  const finish = pickFinish(FOOD_FINISH[id] ?? fallbackFinish(food, { zh: foodName3(food, true), en: foodName3(food, false) }), ctx.kitchen);
  return finish ? { finish, foods: [id], home: [], oil: null } : null;
}
function dishPart(ctx, id) {
  const d = dishOf(ctx.lib, id);
  if (!d)
    return foodPart(ctx, id);
  const main = d.ingredients.find((l) => l.role === "veg" || l.role === "staple");
  const own = d.finish ? pickFinish(d.finish, ctx.kitchen) : null;
  const finish = own ?? (main ? foodPart(ctx, main.food)?.finish : null);
  if (!finish)
    return null;
  const foods = d.ingredients.filter((l) => !l.cookingOil && !isHome(l.food)).map((l) => l.food);
  const home = d.ingredients.filter((l) => isHome(l.food)).map((l) => l.food);
  return { finish, foods, home, oil: d.ingredients.find((l) => l.cookingOil)?.food ?? null };
}
function sentence(ctx, f, oil) {
  const clauses = (ctx.zh ? f.steps : f.stepsEn).map((s) => s.replace(/\{oil\}/g, oil).replace(/[。.，,；;\s]+$/, ""));
  return ctx.zh ? `${clauses.join("，")}。` : `${upper(clauses.join(", "))}.`;
}
function merge(ctx, a, b) {
  const head = a.replace(/[。.]$/, "");
  return ctx.zh ? `${head}；${b}` : `${head}; ${lower(b)}`;
}
function finishingFor(view, profile, language) {
  if (!eatsBox(view) || !view.pot)
    return null;
  const portion = view.pot;
  const lang = finishLanguage(language);
  const zh3 = lang === "zh-CN";
  const tr = (key, params) => translate(lang, `meals.finish.${key}`, params);
  const lib = planLibrary(profile);
  const ctx = { lang, zh: zh3, lib, kitchen: kitchenOf(profile) };
  const eat = portion.eat;
  const count = Math.max(1, Math.round(profile.people ?? 1));
  const meatFood = foodById(portion.pot.foodId);
  const meat = meatFood ? foodName3(meatFood, zh3) : portion.pot.name;
  const potDish = eat ? lib.stored(eat.dish) : undefined;
  const kind = potDish && STEW_METHODS.includes(potDish.method) ? "stew" : "meat";
  const staple = eat?.staple ?? null;
  const hotRice = !!eat?.hot && !eat.rice && isRiceStaple(lib, staple);
  const riceName = staple && (eat?.rice || hotRice) ? nameOf(ctx, staple) : null;
  const parts = [];
  if (eat && staple && !riceName) {
    const p = dishOf(lib, staple) ? dishPart(ctx, staple) : foodPart(ctx, staple);
    if (p)
      parts.push(p);
  }
  const way2 = eat ? (dishOf(lib, eat.dish)?.ways ?? [])[eat.way - 1] : undefined;
  for (const a of way2?.addOns ?? []) {
    const p = foodPart(ctx, a.food);
    if (p)
      parts.push(p);
  }
  for (const id of eat?.sides ?? []) {
    const p = dishPart(ctx, id);
    if (p)
      parts.push(p);
  }
  const oilId = houseOil(profile) ?? parts.find((p) => p.oil)?.oil ?? null;
  const oilFood = oilId ? foodById(oilId) : undefined;
  const oil = oilFood ? foodName3(oilFood, zh3) : tr("oil");
  const and = (a, b) => tr("and", { a, b });
  const need2 = [];
  let what;
  let heat = null;
  if (eat?.hot) {
    what = riceName ? and(tr("portion", { name: meat }), tr("portion", { name: riceName })) : tr("portion", { name: meat });
    need2.push(tr("needPot", { name: meat }), ...riceName ? [tr("needPot", { name: riceName })] : []);
  } else {
    const inBox = eat?.rice === "box" && riceName ? and(meat, riceName) : meat;
    const boxed = eat?.boxed !== false;
    const held2 = boxed ? tr("box", { name: inBox }) : tr("portion", { name: meat });
    what = eat?.rice === "container" && riceName ? and(held2, tr("portion", { name: riceName })) : held2;
    if (boxed)
      need2.push(count > 1 ? tr("needBoxes", { name: inBox, count }) : tr("needBox", { name: inBox }));
    else
      need2.push(tr("needContainer", { name: meat }));
    if (eat?.rice === "container" && riceName)
      need2.push(tr("needRice", { name: riceName }));
    heat = reheatStep({ what, kind, rice: !!riceName, kitchen: ctx.kitchen, language: lang });
  }
  const cooked = parts.filter((p) => p.finish.equipment.length > 0).sort((a, b) => b.finish.minutes - a.finish.minutes);
  const raw = parts.filter((p) => p.finish.equipment.length === 0);
  const fresh = cooked.map((p) => sentence(ctx, p.finish, oil));
  if (raw.length) {
    const clauses = raw.flatMap((p) => (zh3 ? p.finish.steps : p.finish.stepsEn).map((s) => s.replace(/\{oil\}/g, oil)));
    fresh.push(sentence(ctx, { ...raw[0].finish, steps: clauses, stepsEn: clauses }, oil));
  }
  const box = heat ? heat.step : upper(tr("ladle", { what }));
  const wrap = staple && WRAPS.has(staple) ? upper(tr("wrap", { what: meat, staple: nameOf(ctx, staple) })) : null;
  const plate = wrap ?? (parts.length ? tr("plate") : null);
  while (fresh.length + 1 + (wrap ? 1 : 0) > MAX_STEPS && fresh.length >= 2) {
    const last = fresh.pop();
    fresh.push(merge(ctx, fresh.pop(), last));
  }
  const steps = [...fresh, box];
  if (plate && steps.length < MAX_STEPS)
    steps.push(plate);
  const act = (p) => tr("lineAct", { act: zh3 ? p.finish.act : p.finish.actEn, min: p.finish.minutes });
  const lead = heat ? heat.line : tr("lineLadle", { what });
  const top = [...cooked, ...raw].slice(0, 2).map(act);
  const line2 = upper([lead, ...top].join(tr("lineJoin")));
  const freshFoods = [...new Set(parts.flatMap((p) => p.foods))].filter((id) => !isHome(id));
  for (const id of freshFoods)
    need2.push(nameOf(ctx, id));
  const text = parts.map((p) => p.finish.steps.join(" ")).join(" ");
  const home = [];
  if (text.includes("{oil}"))
    home.push(oil);
  const carries = (id) => parts.some((p) => p.home.includes(id));
  if (text.includes("盐") || carries(SALT))
    home.push(nameOf(ctx, SALT));
  if (text.includes("黑胡椒") || carries(PEPPER))
    home.push(nameOf(ctx, PEPPER));
  const seen = new Set;
  const needOut = [...need2, ...home].map((n) => zh3 ? n : upper(n)).filter((n) => !seen.has(n) && !!seen.add(n));
  return { line: line2, need: needOut, steps };
}

// src/cooking/planner/to-week.ts
var zh3 = () => getLocale() === "zh-CN";
function role2(r) {
  return r === "protein" || r === "staple" ? r : r === "oil" ? "fat" : "fixed";
}
function items2(lines2) {
  const out = new Map;
  for (const l of lines2) {
    const r = role2(l.role);
    const key = `${l.food}\x00${r}`;
    const had = out.get(key);
    if (had)
      had.grams += l.grams;
    else
      out.set(key, { foodId: l.food, role: r, grams: l.grams });
  }
  return [...out.values()].map((i) => {
    const f = foodById(i.foodId);
    const grams = i.grams > 0 && (f?.sodium ?? 0) >= 1000 && i.grams < 10 ? Math.max(0.1, Math.round(i.grams * 10) / 10) : Math.round(i.grams);
    return { ...i, grams };
  });
}
function made(name, searchName, method, minutes, lines2) {
  const solved = items2(lines2);
  return { mode: "make", name, searchName: searchName.toLowerCase(), method, minutes, items: solved, solved };
}
function dishMeal(d, id, minutes, lines2, name) {
  const n = name ?? (d ? { zh: d.name, en: d.nameEn } : { zh: id, en: id });
  return made(zh3() ? n.zh : n.en, n.en, d ? zh3() ? d.summary : d.summaryEn : "", minutes, lines2);
}
function dayPlansFromSolved(plan, draft, lib, start) {
  const main = (m, lines2) => {
    if (!m)
      return { mode: "skip" };
    if (isBatchMain(m)) {
      const batch = draft.batches.find((x) => x.id === m.batch);
      const dish3 = batch ? lib.dish(batch.dish) : undefined;
      const way2 = dish3?.ways?.[m.way - 1];
      return dishMeal(dish3, batch?.dish ?? m.batch, way2?.activeMin ?? 5, lines2, way2 ? { zh: way2.name, en: way2.nameEn } : undefined);
    }
    const dish2 = lib.dish(m.dish);
    return dishMeal(dish2, m.dish, dish2?.activeMin ?? 0, lines2);
  };
  const days = plan.days.map((solved, i) => {
    const d = draft.days[i];
    const b = d ? lib.dish(d.breakfast) : undefined;
    const extra = [...solved.fruit, ...solved.snack];
    const names = [...new Set(extra.map((l) => foodById(l.food)).flatMap((f) => f ? [shownName(f)] : []))];
    return {
      date: addDays(start, i),
      breakfast: dishMeal(b, d?.breakfast ?? "", b?.activeMin ?? 0, solved.meals.breakfast.lines),
      lunch: main(d?.lunch.main, solved.meals.lunch.lines),
      dinner: main(d?.dinner.main, solved.meals.dinner.lines),
      snack: extra.length ? made(names.join(zh3() ? "、" : ", "), names.join(" "), "", 0, extra) : { mode: "skip" }
    };
  });
  if (!plan.prepDinner || !draft.prepDinner)
    return days;
  const prep = {
    date: addDays(start, -1),
    breakfast: { mode: "skip" },
    lunch: { mode: "skip" },
    dinner: main(draft.prepDinner.main, plan.prepDinner.lines),
    snack: { mode: "skip" },
    planned: ["dinner"]
  };
  return [prep, ...days];
}
function overlay2(old, next, onlyMade) {
  const keys = next.planned ?? MEAL_KEYS;
  const pick = (k) => keys.includes(k) && (!onlyMade || old[k].mode === "make") ? next[k] : old[k];
  return { ...old, breakfast: pick("breakfast"), lunch: pick("lunch"), dinner: pick("dinner"), snack: pick("snack") };
}
function weekFromDraft(input) {
  const { result, previous, start, today } = input;
  if (!result.plan)
    throw new Error("weekFromDraft needs a solved draft.");
  const fresh = dayPlansFromSolved(result.plan, result.draft, input.lib, start);
  const first = fresh[0]?.date ?? start;
  const cut = today < first ? today : first;
  const ran = !!previous?.days.some((d) => d.date >= addDays(cut, -1));
  const kept = ran && previous ? previous.days.filter((d) => d.date < cut) : [];
  const days = [...kept, ...fresh];
  const startDate = days[0]?.date ?? start;
  return {
    id: kept.length && previous ? previous.id : weekId(startDate),
    startDate,
    days,
    createdAt: input.now,
    revision: (previous?.revision ?? 0) + 1,
    planner: { start, draft: result.draft, ...input.picks ? { picks: input.picks } : {} }
  };
}
function checkPlannerRecord(plan, profile, targets) {
  const rec = plan.planner;
  if (!rec || rec.mode === "component")
    return null;
  const draft = parseDraft(rec.draft);
  const lib = planLibrary(profile);
  const result = checkDraft(draft, {
    profile,
    targets: planDayTargets(targets, profile, rec.start, draft.days.length),
    prepTarget: prepDayTargets(targets, profile, rec.start),
    startWeekday: isoWeekday(rec.start),
    people: profile.people,
    library: lib
  });
  return { draft, lib, result };
}
function plannerSolveOf(check) {
  return check?.result.plan ? { draft: check.draft, lib: check.lib, solved: check.result.plan } : null;
}
function solvePlannerRecord(plan, profile, targets) {
  return plannerSolveOf(checkPlannerRecord(plan, profile, targets));
}
function resolvePlannerWeek(plan, profile, targets, again = solvePlannerRecord(plan, profile, targets)) {
  const rec = plan.planner;
  if (!rec || !again)
    return plan;
  const { draft, lib } = again;
  const fresh = dayPlansFromSolved(again.solved, draft, lib, rec.start);
  const byDate = new Map(fresh.map((d) => [d.date, d]));
  const days = plan.days.map((old) => {
    const next = byDate.get(old.date);
    return next ? overlay2(old, next, true) : old;
  });
  return { ...plan, days };
}
function batchPortions(plan, profile, targets) {
  const out = new Map;
  const rec = plan.planner;
  const check = rec ? checkPlannerRecord(plan, profile, targets) : null;
  const solve = plannerSolveOf(check);
  if (!rec || !solve)
    return out;
  const people = profile.people ?? 1;
  const rices = check?.result.storage?.riceBatches ?? (check?.result.storage?.rice ? [check.result.storage.rice] : []);
  const boxed = profile.boxes !== false;
  const refOf = (m) => ({ date: addDays(rec.start, m.day - 1), meal: m.slot });
  const sameAt = (a, b) => !!a && a.day === b.day && a.slot === b.slot;
  const eatOf = (dish2, batch, m) => {
    const meal = draftMeal(solve.draft, m.day, m.slot);
    const staple = stapleOf(solve.draft, solve.lib, m.day, m.slot);
    const kept = rices.some((rb) => staple === rb.staple && rb.meals.some((r) => sameAt(r, m)) && !sameAt(rb.eatenNow, m));
    return {
      dish: dish2,
      way: meal && isBatchMain(meal.main) ? meal.main.way : 1,
      sides: [...meal?.sides ?? []],
      staple,
      rice: kept ? boxed ? "box" : "container" : null,
      hot: sameAt(prepMeal(solve.draft, batch), m),
      boxed
    };
  };
  for (const b of solve.solved.batches) {
    const dish2 = solve.lib.dish(b.dish);
    const session = solve.draft.sessions.find((s) => s.id === b.session);
    const protein = b.lines.filter((l) => l.role === "protein").sort((x, y) => y.grams - x.grams)[0];
    if (!dish2 || !session || !protein)
      continue;
    const cookDate = addDays(rec.start, session.day - 1);
    const storage = (ref) => ref.date === cookDate ? "fresh" : "fridge";
    const rawG = Math.round(protein.grams * people);
    const refs = b.meals.map(refOf).sort(compareRefs);
    const eats = new Map(b.meals.map((m) => [refKey(refOf(m)), eatOf(b.dish, b.id, m)]));
    const eatAt = (key) => {
      const eat = eats.get(key);
      return eat ? { eat } : {};
    };
    const pot = {
      id: b.id,
      foodId: protein.food,
      rawG,
      cook: { date: cookDate, meal: "dinner" },
      name: zh3() ? dish2.name : dish2.nameEn,
      method: zh3() ? dish2.summary : dish2.summaryEn
    };
    const boxes = refs.map((ref) => ({ ref, storage: storage(ref) }));
    refs.forEach((ref, i) => {
      out.set(refKey(ref), {
        pot,
        ref,
        index: i + 1,
        count: refs.length,
        shareG: potShareG(rawG, refs.length),
        storage: storage(ref),
        cooks: false,
        boxes,
        batch: b.id,
        ...eatAt(refKey(ref))
      });
    });
  }
  return out;
}

// src/cooking/finish/tonight.ts
function tonightNotes(state, today, language, region = "other") {
  const plan = state.plan;
  const profile = state.charter?.profile;
  const rec = plan?.planner;
  if (!plan || !profile || !rec)
    return [];
  const targets = targetsOf(state.charter, region);
  const between = daysBetween(rec.start, today);
  if (!targets || between === null)
    return [];
  const people = profile.people ?? 1;
  const have = state.shopping?.have ?? {};
  let storage = null;
  if (rec.mode === "component") {
    const c = checkComponentRecord(plan, profile, targets);
    if (c?.result.plan) {
      const activePlan = madeOnlyComponentPlan(c.result.plan, plan, rec.start);
      const shopping = componentPackList(activePlan, c.draft, people).map((line2) => lessHave(line2, have[line2.food]));
      storage = planComponentStorage({ draft: c.draft, plan: activePlan, shopping, profile, library: c.lib, people });
    }
  } else {
    const c = checkPlannerRecord(plan, profile, targets);
    if (c?.result.plan) {
      const shopping = packList(c.result.plan, c.draft, people).map((line2) => lessHave(line2, have[line2.food]));
      storage = planStorage({ draft: c.draft, plan: c.result.plan, shopping, profile, library: c.lib, people });
    }
  }
  if (!storage)
    return [];
  const lang = finishLanguage(language);
  const zh4 = lang === "zh-CN";
  const tomorrow = plan.days.find((d) => d.date === addDays(today, 1));
  const items3 = storage.nights.filter((n) => n.day === between + 1).flatMap((n) => n.items);
  const name = (id) => {
    const f = foodById(id);
    return f ? foodWord(f, zh4) : id;
  };
  const out = [];
  for (const item of items3) {
    if (item.kind === "soyMilk") {
      if (tomorrow?.breakfast.mode !== "make")
        continue;
      const foods = item.foods.map(name).join(translate(lang, "meals.listJoin"));
      out.push(translate(lang, "meals.finish.tonightSoyMilk", { foods }));
      continue;
    }
    const slot = item.meal.slot;
    if (slot && slot !== "prep" && tomorrow && tomorrow[slot].mode !== "make")
      continue;
    const meal = slot === "prep" ? translate(lang, "meals.finish.prepSession") : slot ? translate(lang, `meals.meal.${slot}`) : "";
    out.push(translate(lang, "meals.finish.tonightThaw", { food: name(item.food), meal: zh4 ? meal : meal.toLowerCase() }));
  }
  return out;
}

// src/cooking/nutrition/food-overrides.ts
import { join as join5 } from "node:path";
var OVERRIDES_VERSION = 1;
var NUTRIENT_KEYS = ["kcal", "protein", "fat", "carbs", "sodium"];
function foodOverridesPath(root = dataDir()) {
  return join5(cookingDir(root), "food-overrides.json");
}
function kjToKcal(kj) {
  return Math.round(kj / 4.184 * 10) / 10;
}
function finiteNonNeg2(v) {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
}
function round1(v) {
  return Math.round(v * 10) / 10;
}
function parseFoodOverridesFile(raw) {
  if (!isObject(raw))
    return null;
  const overrides = {};
  if (isObject(raw.overrides)) {
    for (const [key, item] of Object.entries(raw.overrides)) {
      if (!isObject(item))
        continue;
      const foodId = typeof item.foodId === "string" && item.foodId.trim() ? item.foodId.trim() : key;
      if (foodId !== key || !builtInFoodById(foodId))
        continue;
      if (typeof item.updatedAt !== "string")
        continue;
      const parsed = {
        foodId,
        updatedAt: item.updatedAt,
        ...typeof item.note === "string" && item.note.trim() ? { note: item.note.trim() } : {}
      };
      let valid = true;
      for (const k of NUTRIENT_KEYS) {
        if (item[k] === undefined)
          continue;
        const n = finiteNonNeg2(item[k]);
        if (n === null) {
          valid = false;
          break;
        }
        parsed[k] = n;
      }
      if (!valid)
        continue;
      overrides[foodId] = parsed;
    }
  }
  return { version: OVERRIDES_VERSION, overrides };
}
function applyOverrides(overrides) {
  const map = new Map;
  for (const [id, ov] of Object.entries(overrides)) {
    const base = builtInFoodById(id);
    if (!base)
      continue;
    const merged = {
      ...base,
      ...ov.kcal !== undefined ? { kcal: ov.kcal } : {},
      ...ov.protein !== undefined ? { protein: ov.protein } : {},
      ...ov.fat !== undefined ? { fat: ov.fat } : {},
      ...ov.carbs !== undefined ? { carbs: ov.carbs } : {},
      ...ov.sodium !== undefined ? { sodium: ov.sodium } : {},
      source: { kind: "label", note: ov.note || "User package label override" }
    };
    if (ov.sodium !== undefined) {
      delete merged.sodiumSource;
    }
    map.set(id, merged);
  }
  holdFoodOverrides(map);
}
var heldOverrides = {};
function holdFoodLabelOverrides(record) {
  heldOverrides = { ...record };
  applyOverrides(heldOverrides);
}
async function loadFoodOverrides(root = dataDir()) {
  const raw = await readJsonFile(foodOverridesPath(root));
  const parsed = parseFoodOverridesFile(raw) ?? { version: OVERRIDES_VERSION, overrides: {} };
  holdFoodLabelOverrides(parsed.overrides);
  return parsed;
}
async function saveFoodOverride(foodId, patch, root = dataDir(), now = Date.now()) {
  const id = foodId.trim();
  if (!id || !builtInFoodById(id)) {
    return { ok: false, problems: [`Unknown built-in food "${foodId}".`] };
  }
  const problems = [];
  const nutrientPatch = {};
  for (const k of NUTRIENT_KEYS) {
    const val = patch[k];
    if (val === undefined)
      continue;
    if (finiteNonNeg2(val) === null) {
      problems.push(`${k} must be a non-negative finite number.`);
    } else {
      nutrientPatch[k] = round1(val);
    }
  }
  if (problems.length)
    return { ok: false, problems };
  const current = await loadFoodOverrides(root);
  const prev = current.overrides[id];
  const note = patch.note !== undefined ? patch.note.trim() || undefined : prev?.note;
  const override = {
    foodId: id,
    ...prev ? {
      ...prev.kcal !== undefined ? { kcal: prev.kcal } : {},
      ...prev.protein !== undefined ? { protein: prev.protein } : {},
      ...prev.fat !== undefined ? { fat: prev.fat } : {},
      ...prev.carbs !== undefined ? { carbs: prev.carbs } : {},
      ...prev.sodium !== undefined ? { sodium: prev.sodium } : {}
    } : {},
    ...nutrientPatch,
    ...note ? { note } : {},
    updatedAt: new Date(now).toISOString()
  };
  const next = { ...current.overrides, [id]: override };
  await writeJsonAtomic(foodOverridesPath(root), { version: OVERRIDES_VERSION, overrides: next });
  holdFoodLabelOverrides(next);
  return { ok: true, overrides: next, override };
}
async function deleteFoodOverride(foodId, root = dataDir()) {
  const id = foodId.trim();
  if (!id)
    return { ok: false, problems: ["Provide a food id."] };
  const current = await loadFoodOverrides(root);
  const removed = current.overrides[id];
  if (!removed) {
    return { ok: false, problems: [`No food label override for "${id}".`] };
  }
  const { [id]: _gone, ...rest } = current.overrides;
  await writeJsonAtomic(foodOverridesPath(root), { version: OVERRIDES_VERSION, overrides: rest });
  holdFoodLabelOverrides(rest);
  return { ok: true, overrides: rest, removed };
}

// src/cooking/planner/portions.ts
var median = (xs) => {
  if (!xs.length)
    return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? 0;
};
var clamp3 = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
function readerPortions(lib, dishes, target) {
  const usable = dishes.map((d) => lib.dish(d.id)).filter((d) => !!d);
  const breakfasts = usable.filter((d) => d.role === "breakfast").map((d) => totals(growBreakfast(d.ingredients, target)));
  const apple = foodById("apple");
  const fruit = apple ? totals([{ food: "apple", grams: 2 * fruitPortionG(apple), role: "fruit" }]) : { kcal: 0, protein: 0 };
  const bfProtein = median(breakfasts.map((b) => b.protein));
  const bfKcal = median(breakfasts.map((b) => b.kcal));
  const mainProtein = Math.max(REFERENCE_TARGET.main.value, (target.protein - bfProtein - fruit.protein) / 2);
  const mainLines3 = (dish2) => {
    const serving = referenceServing(dish2);
    if (!serving)
      return [];
    const k = clamp3(mainProtein / REFERENCE_TARGET.main.value, 1, maxMainScale(dish2));
    return scaledMain(serving.ingredients, k);
  };
  const mainKcal = median(usable.filter((d) => d.role === "main").map((d) => totals(mainLines3(d)).kcal));
  const stapleKcal = (target.kcal - bfKcal - fruit.kcal) / 2 - mainKcal;
  return {
    main: (dish2, way2) => {
      const addOns = way2 ? dish2.ways?.[way2 - 1]?.addOns ?? [] : [];
      return [...mainLines3(dish2), ...addOns.map((l) => ({ ...l }))];
    },
    staple: (ref) => stapleLines(lib, ref, stapleKcal, target.kcal).map(({ food, grams, role: role3 }) => ({ food, grams, role: role3 })),
    breakfast: (dish2) => growBreakfast(dish2.ingredients, target),
    side: (dish2) => (referenceServing(dish2)?.ingredients ?? []).map((l) => ({ ...l }))
  };
}
function sodiumOf(lines2) {
  return Math.round(totals(lines2).sodium / 10) * 10;
}
function mainsUsing(p, mains, food, lib) {
  const out = [];
  for (const d of mains) {
    if (d.role !== "main")
      continue;
    if (d.ways?.length) {
      const per = d.ways.map((w, i) => Math.round(gramsOf([...p.main(d, i + 1), ...w.staple ? p.staple(w.staple) : []], food)));
      if (per.every((g4) => g4 === 0))
        continue;
      const same2 = per.every((g4) => g4 === per[0]);
      out.push({ id: d.id, grams: same2 ? `${per[0]} g` : per.map((g4, i) => g4 ? `way ${i + 1} ${g4} g` : "").filter(Boolean).join(", ") });
      continue;
    }
    const own = Math.round(gramsOf(p.main(d), food));
    const staple = d.staples.find((s) => lib.dish(s)?.ingredients.some((l) => l.food === food) || s === food);
    const g3 = own || (staple ? Math.round(gramsOf(p.staple(staple), food)) : 0);
    if (g3)
      out.push({ id: d.id, grams: `${g3} g${!own && staple ? ` with ${staple}` : ""}` });
  }
  return out;
}
function gramsOf(lines2, food) {
  return lines2.reduce((s, l) => s + (l.food === food ? l.grams : 0), 0);
}

// src/cooking/planner/fill.ts
var MAX_FILL_DEPTH = 6;
var MAX_JUDGED = 400;
var SAME_PROBLEMS_EXPANDED = 2;
var MAX_SIDES = 2;
var FRUIT_ORDER2 = ["apple", "banana", "orange", "mandarin", "pear", "kiwi"];
var PROBLEM = 1000;
var OVER_WEIGHT = {
  sodium: 1,
  leftover: 1,
  vegetables: 1,
  kcal: 1,
  protein: 20,
  whole_grain: 200
};
var SIDE_COST = 40;
var CHANGE_COST = 150;
var REPEAT_COST = 30;
function menuOf(lib) {
  const usable = lib.all().map((d) => lib.dish(d.id)).filter((d) => !!d && d.equipment.every((e) => lib.kitchen.has(e)));
  const fruitOk = (f) => f.roles.includes("fruit") && !lib.foodBlocked(f.id) && !(buyFor(f, fruitPortionG(f)).by === "pack" && (f.keeps === "d1-2" || f.keeps === "d3-5"));
  const ordered = FRUIT_ORDER2.map((id) => foodById(id)).filter((f) => !!f && fruitOk(f));
  return {
    breakfasts: usable.filter((d) => d.role === "breakfast"),
    sides: usable.filter((d) => d.role === "side"),
    mains: usable.filter((d) => d.role === "main"),
    fruit: (ordered.length ? ordered : FOODS.filter(fruitOk)).map((f) => f.id)
  };
}
function clone(d) {
  return {
    days: d.days.map((x) => ({
      breakfast: x.breakfast,
      lunch: { main: { ...x.lunch.main }, sides: [...x.lunch.sides] },
      dinner: { main: { ...x.dinner.main }, sides: [...x.dinner.sides] },
      fruit: [...x.fruit]
    })),
    batches: d.batches.map((b) => ({ ...b, meals: b.meals.map((m) => ({ ...m })) })),
    sessions: d.sessions.map((s) => ({ ...s })),
    ...d.asked ? { asked: { ...d.asked } } : {},
    ...d.prepDinner ? { prepDinner: { main: { ...d.prepDinner.main }, sides: [...d.prepDinner.sides] } } : {}
  };
}
var problemKey = (p) => `${p.rule}:${p.day ?? ""}:${p.food ?? ""}`;
function clears(before, after) {
  const left = new Set(after.problems.map(problemKey));
  return before.problems.some((p) => !left.has(problemKey(p)));
}
var shape = (d) => JSON.stringify(d.days.map((x) => [x.breakfast, x.lunch, x.dinner]));
var key = (day, slot) => `${day}:${slot}`;
function wholeGrainStaple(lib, ref) {
  const food = foodById(ref);
  if (food)
    return !!food.wholeGrain;
  const line2 = lib.dish(ref)?.ingredients.find((l) => l.role === "staple");
  return !!(line2 && foodById(line2.food)?.wholeGrain);
}
function stapleUses(lib, ref, food) {
  if (!ref)
    return false;
  if (ref === food)
    return true;
  return !!lib.dish(ref)?.ingredients.some((l) => l.food === food);
}
var wholeGrainBreakfast = (d) => !!d?.ingredients.some((l) => l.role === "staple" && foodById(l.food)?.wholeGrain);
var dishUses = (dish2, food) => !!dish2?.ingredients.some((l) => l.food === food);
function servingCalcium(dish2, way2) {
  const lines2 = dish2 ? referenceServing(dish2)?.ingredients ?? [] : [];
  return calciumSources([...lines2, ...way2 ? dish2?.ways?.[way2 - 1]?.addOns ?? [] : []]);
}
function mainsCalcium(d, day, lib) {
  return MAIN_SLOTS.reduce((sum, slot) => {
    const m = draftMeal(d, day, slot)?.main;
    if (!m)
      return sum;
    if (isBatchMain(m))
      return sum + servingCalcium(lib.dish(d.batches.find((b) => b.id === m.batch)?.dish ?? ""), m.way);
    return sum + servingCalcium(lib.dish(m.dish));
  }, 0);
}
function fillDraft(picks, ctx) {
  const lib = ctx.library ?? planLibrary(ctx.profile);
  const context = { ...ctx, library: lib };
  const menu = menuOf(lib);
  const asked = picks.asked ?? {};
  const first = clone(picks);
  first.days.forEach((d) => {
    if (!d.breakfast && asked.breakfast)
      d.breakfast = asked.breakfast;
    for (const slot of MAIN_SLOTS) {
      const m = d[slot].main;
      if (!isBatchMain(m) && !m.staple && asked.staple && lib.dish(m.dish)?.staples.includes(asked.staple))
        m.staple = asked.staple;
    }
  });
  const pinned = new Set(first.days.flatMap((d, i) => d.breakfast ? [i + 1] : []));
  const pickedWay = new Map;
  const pickedStaple = new Map;
  first.days.forEach((d, i) => {
    for (const slot of MAIN_SLOTS) {
      const m = d[slot].main;
      if (isBatchMain(m))
        pickedWay.set(key(i + 1, slot), { ...m });
      else if (m.staple)
        pickedStaple.set(key(i + 1, slot), m.staple);
    }
  });
  const reasons = new Map;
  for (const d of first.days) {
    d.lunch.sides = [];
    d.dinner.sides = [];
  }
  for (const b of first.batches) {
    const open2 = Array.from({ length: lib.dish(b.dish)?.ways?.length ?? 0 }, (_, i) => i + 1).filter((w) => !lib.wayBlocked(b.dish, w));
    const seen2 = new Set;
    const meals = [...b.meals].sort((x, y) => x.day - y.day || (x.slot === y.slot ? 0 : x.slot === "lunch" ? -1 : 1));
    for (const m of meals) {
      const main = draftMeal(first, m.day, m.slot)?.main;
      if (!main || !isBatchMain(main) || main.batch !== b.id)
        continue;
      const block = main.way >= 1 && lib.wayBlocked(b.dish, main.way) || null;
      if (block || seen2.has(main.way)) {
        const unused = open2.find((w) => !seen2.has(w) && !meals.some((o) => o !== m && wayOf(first, o.day, o.slot) === w));
        const free = unused ?? (block ? open2.find((w) => !seen2.has(w)) ?? open2[0] : undefined);
        if (free) {
          main.way = free;
          const food = block ? foodById(block.food)?.zh ?? block.food : "";
          reasons.set(key(m.day, m.slot), [block ? `${food}, which they ${block.reason === "dislike" ? "dislike" : "cannot get"}` : "ways_vary"]);
        }
      }
      seen2.add(main.way);
    }
  }
  const riceFor = (day, slot) => {
    if (first.sessions.length >= 2) {
      const owner = sessionForMeal(first.sessions, { day, slot });
      return planRiceBySession(first, lib).get(owner?.id ?? "__pre__") ?? null;
    }
    return planRice(first, lib);
  };
  first.days.forEach((d, i) => {
    for (const slot of MAIN_SLOTS) {
      const m = d[slot].main;
      if (isBatchMain(m))
        continue;
      const dish2 = lib.dish(m.dish);
      if (!dish2)
        continue;
      const ok = (s) => dish2.staples.includes(s) && !lib.foodBlocked(s) && (!!foodById(s) || !!lib.dish(s));
      if (!dish2.staples.length) {
        delete m.staple;
        continue;
      }
      if (m.staple && ok(m.staple))
        continue;
      const plan = riceFor(i + 1, slot);
      const choices = dish2.staples.filter(ok).filter((s) => !isRiceStaple(lib, s) || !plan || s === plan);
      const pick = choices.find((s) => wholeGrainStaple(lib, s)) ?? choices[0] ?? dish2.staples.find(ok);
      if (pick)
        m.staple = pick;
      if (pickedStaple.has(key(i + 1, slot)))
        reasons.set(key(i + 1, slot), ["staple"]);
    }
  });
  const grown = new Map;
  const bfTotals = (id, day) => {
    const k = `${id}:${day}`;
    let t2 = grown.get(k);
    if (!t2) {
      const b = lib.dish(id ?? "");
      const target = ctx.targets[day - 1];
      t2 = b && target ? totals(growBreakfast(b.ingredients, target)) : totals([]);
      grown.set(k, t2);
    }
    return t2;
  };
  const bfSodium = (id, day) => lib.dish(id) && ctx.targets[day - 1] ? bfTotals(id, day).sodium : Number.POSITIVE_INFINITY;
  first.days.forEach((d, i) => {
    if (pinned.has(i + 1))
      return;
    const taken = new Set(first.days.map((x) => x.breakfast).filter(Boolean));
    const wantCalcium = mainsCalcium(first, i + 1, lib) < 1;
    const lacks = (b) => wantCalcium && servingCalcium(b) < 1 ? 1 : 0;
    const ranked = [...menu.breakfasts].sort((a, b) => lacks(a) - lacks(b) || bfSodium(a.id, i + 1) - bfSodium(b.id, i + 1));
    d.breakfast = (ranked.find((b) => !taken.has(b.id)) ?? ranked[0])?.id ?? "";
  });
  const withFruit = (d) => {
    d.days.forEach((day, i) => {
      const own = lib.dish(day.breakfast)?.ingredients.filter((l) => l.role === "fruit").length ?? 0;
      const want = Math.max(0, FRUIT_PORTIONS.min - own);
      const list4 = menu.fruit;
      day.fruit = list4.length ? Array.from({ length: want }, (_, k) => list4[(2 * i + k) % list4.length]) : [];
    });
    return d;
  };
  const evaluate = (d) => checkDraft(withFruit(d), context, { storage: false });
  const changes = (d) => {
    let c = 0;
    d.days.forEach((day, i) => {
      for (const slot of MAIN_SLOTS) {
        const m = day[slot].main;
        const was = pickedWay.get(key(i + 1, slot));
        if (was && isBatchMain(m) && m.way !== was.way)
          c++;
        const staple = pickedStaple.get(key(i + 1, slot));
        if (staple && !isBatchMain(m) && m.staple !== staple)
          c++;
      }
    });
    return c;
  };
  const score = (r) => {
    if (!r.plan)
      return 1e9 + r.problems.length * PROBLEM;
    let s = 0;
    for (const p of r.problems)
      s += PROBLEM + Math.min(PROBLEM - 1, Math.max(0, (p.over ?? 1) * (OVER_WEIGHT[p.rule] ?? 300)));
    const d = r.draft;
    const sides = d.days.reduce((t2, x) => t2 + x.lunch.sides.length + x.dinner.sides.length, 0);
    const bfs = d.days.map((x) => x.breakfast);
    return s + sides * SIDE_COST + changes(d) * CHANGE_COST + (bfs.length - new Set(bfs).size) * REPEAT_COST;
  };
  const root = evaluate(first);
  let best = { draft: root.draft, r: root, s: score(root), reasons, depth: 0 };
  const open = [best];
  const seen = new Set([shape(first)]);
  const judge = (from, d, meal) => {
    const r = evaluate(d);
    let why2 = from.reasons;
    if (meal) {
      const fixed = [...new Set(from.r.problems.map((p) => p.rule))].filter((rule) => !r.problems.some((p) => p.rule === rule));
      why2 = new Map(why2).set(meal, fixed.length ? fixed : ["the plan rules"]);
    }
    return { draft: r.draft, r, s: score(r), reasons: why2, depth: from.depth + 1 };
  };
  const maxDepth = first.days.length <= 3 ? MAX_FILL_DEPTH : 10;
  const maxJudged = first.days.length <= 3 ? MAX_JUDGED : 800;
  let judged = 0;
  const expanded = new Map;
  while (open.length && best.r.problems.length && judged < maxJudged) {
    const node = open.shift();
    if (node.depth >= maxDepth)
      continue;
    const sig = node.r.problems.map(problemKey).sort().join("|");
    const times = expanded.get(sig) ?? 0;
    if (times >= SAME_PROBLEMS_EXPANDED)
      continue;
    expanded.set(sig, times + 1);
    for (const edit of candidates(node.draft, node.r, lib, menu, pinned, bfTotals)) {
      if (judged >= maxJudged)
        break;
      const d = clone(node.draft);
      edit.apply(d);
      const k = shape(d);
      if (seen.has(k))
        continue;
      seen.add(k);
      const child = judge(node, d, edit.meal);
      judged++;
      if (child.s < best.s)
        best = child;
      if (child.s >= node.s && !clears(node.r, child.r))
        continue;
      let at = open.length;
      while (at > 0 && open[at - 1].s > child.s)
        at--;
      open.splice(at, 0, child);
    }
  }
  for (let pass = 0;pass < 2; pass++) {
    let kept = false;
    for (const undo of undos(best.draft, pickedWay, pickedStaple)) {
      const d = clone(best.draft);
      undo.apply(d);
      const child = judge(best, d);
      if (child.s > best.s)
        continue;
      if (undo.meal) {
        child.reasons = new Map(child.reasons);
        child.reasons.delete(undo.meal);
      }
      best = child;
      kept = true;
    }
    if (!kept)
      break;
  }
  const state = best.draft;
  const why = new Map(best.reasons);
  reasons.clear();
  for (const [at, w] of why)
    reasons.set(at, w);
  const result = checkDraft(clone(state), context);
  const changed = [];
  result.draft.days.forEach((day, i) => {
    for (const slot of MAIN_SLOTS) {
      const at = key(i + 1, slot);
      const m = day[slot].main;
      const why2 = (reasons.get(at) ?? ["the plan rules"]).join(", ");
      const was = pickedWay.get(at);
      if (was && isBatchMain(m) && m.way !== was.way) {
        const batch = result.draft.batches.find((b) => b.id === m.batch);
        const ways = lib.dish(batch?.dish ?? "")?.ways ?? [];
        changed.push(`${mealName(i + 1, slot)} eats pot ${m.batch} as way ${m.way} (${ways[m.way - 1]?.nameEn ?? ""}) in place of way ${was.way}, for ${why2}.`);
      }
      const staple = pickedStaple.get(at);
      if (staple && !isBatchMain(m) && m.staple !== staple) {
        changed.push(`${mealName(i + 1, slot)} has ${m.staple ?? "no staple"} in place of ${staple}, for ${why2}.`);
      }
    }
  });
  const unfilled = result.problems.length ? explain(result, lib, menu, ctx, pinned) : [];
  return { result, changed, unfilled };
}
function wayOf(d, day, slot) {
  const m = draftMeal(d, day, slot)?.main;
  return m && isBatchMain(m) ? m.way : null;
}
function candidates(state, r, lib, menu, pinned, bf) {
  const n = state.days.length;
  const all = Array.from({ length: n }, (_, i) => i + 1);
  const out = new Map;
  const add = (id, e) => {
    if (!out.has(id))
      out.set(id, e);
  };
  const breakfasts = (days, keep = () => true) => {
    for (const day of days) {
      if (pinned.has(day))
        continue;
      const now = lib.dish(state.days[day - 1]?.breakfast ?? "");
      for (const b of menu.breakfasts) {
        if (b.id === now?.id || !keep(b, now, day))
          continue;
        add(`bf:${day}:${b.id}`, { apply: (d) => void (d.days[day - 1].breakfast = b.id) });
      }
    }
  };
  const staples = (days, keep = () => true) => {
    for (const day of days) {
      for (const slot of MAIN_SLOTS) {
        const m = state.days[day - 1]?.[slot].main;
        if (!m || isBatchMain(m))
          continue;
        const dish2 = lib.dish(m.dish);
        for (const s of dish2?.staples ?? []) {
          if (s === m.staple || lib.foodBlocked(s) || !foodById(s) && !lib.dish(s) || !keep(s, m.staple))
            continue;
          add(`st:${day}:${slot}:${s}`, { meal: key(day, slot), apply: (d) => void ((d.days[day - 1]?.[slot].main).staple = s) });
        }
      }
    }
  };
  const ways = (days, keep = () => true) => {
    for (const day of days) {
      for (const slot of MAIN_SLOTS) {
        const m = state.days[day - 1]?.[slot].main;
        if (!m || !isBatchMain(m))
          continue;
        const dish2 = lib.dish(state.batches.find((b) => b.id === m.batch)?.dish ?? "");
        if (!dish2)
          continue;
        (dish2.ways ?? []).forEach((_, i) => {
          const w = i + 1;
          if (w === m.way || lib.wayBlocked(dish2.id, w) || !keep(w, dish2, m.way))
            return;
          add(`way:${day}:${slot}:${w}`, { meal: key(day, slot), apply: (d) => void ((d.days[day - 1]?.[slot].main).way = w) });
        });
      }
    }
  };
  const sides = (days, opts) => {
    for (const day of days) {
      for (const slot of MAIN_SLOTS) {
        const now = state.days[day - 1]?.[slot].sides ?? [];
        const other = state.days[day - 1]?.[slot === "lunch" ? "dinner" : "lunch"].sides ?? [];
        const fresh = (s) => !now.includes(s.id) && !other.includes(s.id);
        if (opts.add && now.length < MAX_SIDES) {
          for (const s of menu.sides) {
            if (!fresh(s) || !opts.add(s))
              continue;
            add(`add:${day}:${slot}:${s.id}`, { apply: (d) => void d.days[day - 1]?.[slot].sides.push(s.id) });
          }
        }
        for (const id of now) {
          const side = lib.dish(id);
          if (!side)
            continue;
          if (opts.drop?.(side))
            add(`drop:${day}:${slot}:${id}`, { apply: (d) => remove(d.days[day - 1]?.[slot].sides, id) });
          if (!opts.swapTo)
            continue;
          for (const s of menu.sides) {
            if (!fresh(s) || !opts.swapTo(s))
              continue;
            add(`swap:${day}:${slot}:${id}:${s.id}`, {
              apply: (d) => {
                const list4 = d.days[day - 1]?.[slot].sides;
                const at = list4?.indexOf(id) ?? -1;
                if (list4 && at >= 0)
                  list4[at] = s.id;
              }
            });
          }
        }
      }
    }
  };
  const any = () => true;
  const pulse = (d) => d.ingredients.some((l) => ["soy", "legume"].includes(foodById(l.food)?.proteinCategory ?? ""));
  const protein = (d) => d.ingredients.some((l) => l.role === "protein");
  const shopping = new Map(r.shopping.map((l) => [l.food, l]));
  for (const p of r.problems) {
    const days = p.day ? [p.day] : all;
    switch (p.rule) {
      case "sodium":
        breakfasts(days, (b, now, day) => bf(b.id, day).sodium < bf(now?.id, day).sodium);
        staples(days);
        ways(days);
        sides(days, { drop: any, swapTo: any });
        break;
      case "protein":
      case "kcal":
        breakfasts(days, (b, now, day) => bf(b.id, day)[p.rule === "kcal" ? "kcal" : "protein"] > bf(now?.id, day)[p.rule === "kcal" ? "kcal" : "protein"]);
        staples(days);
        ways(days);
        sides(days, { add: protein, swapTo: protein });
        break;
      case "vegetables":
      case "veg_variety":
        sides(days, { add: any, swapTo: any });
        ways(days);
        break;
      case "legumes": {
        const window = p.day ? all.slice(p.day - 1, p.day - 1 + Math.min(3, n)) : all;
        breakfasts(window, pulse);
        sides(window, { add: pulse, swapTo: pulse });
        staples(window);
        break;
      }
      case "calcium": {
        breakfasts(days, (b, now) => servingCalcium(b) > servingCalcium(now));
        sides(days, { add: (s) => servingCalcium(s) > 0, swapTo: (s) => servingCalcium(s) > 0 });
        ways(days, (w, dish2, now) => servingCalcium(dish2, w) > servingCalcium(dish2, now));
        break;
      }
      case "one_rice":
        staples(all);
        ways(all);
        break;
      case "whole_grain":
        breakfasts(all, (b, now) => wholeGrainBreakfast(b) && !wholeGrainBreakfast(now));
        staples(all, (s) => wholeGrainStaple(lib, s));
        ways(all, (w, dish2) => !!dish2.ways?.[w - 1]?.staple && wholeGrainStaple(lib, dish2.ways[w - 1]?.staple));
        break;
      case "protein_variety":
        breakfasts(all);
        sides(all, { add: protein, swapTo: protein });
        break;
      case "leftover": {
        const food = p.food ?? "";
        const line2 = shopping.get(food);
        const until = line2?.leftover ? Math.min(n, line2.leftover.spoilsDay - 1) : n;
        const open = all.filter((d) => d <= until);
        const uses = (d) => dishUses(d, food);
        breakfasts(all, (b, now) => uses(b) !== uses(now));
        staples(all, (s, now) => stapleUses(lib, s, food) !== stapleUses(lib, now, food));
        ways(all, (w, dish2, now) => {
          const at = (x) => dish2.ways?.[x - 1];
          const has = (x) => !!at(x)?.addOns.some((l) => l.food === food) || stapleUses(lib, at(x)?.staple, food);
          return has(w) !== has(now);
        });
        sides(open, { add: uses, drop: uses, swapTo: uses });
        sides(all, { drop: uses, swapTo: (s) => !uses(s) });
        break;
      }
      default:
        break;
    }
  }
  return [...out.values()];
}
function undos(state, pickedWay, pickedStaple) {
  const out = [];
  const drops = [];
  state.days.forEach((day, i) => {
    for (const slot of MAIN_SLOTS) {
      const at = key(i + 1, slot);
      const m = day[slot].main;
      const way2 = pickedWay.get(at)?.way;
      if (way2 !== undefined && isBatchMain(m) && m.way !== way2) {
        out.push({ meal: at, apply: (d) => void ((d.days[i]?.[slot].main).way = way2) });
      }
      const staple = pickedStaple.get(at);
      if (staple && !isBatchMain(m) && m.staple !== staple) {
        out.push({ meal: at, apply: (d) => void ((d.days[i]?.[slot].main).staple = staple) });
      }
      for (const id of day[slot].sides)
        drops.push({ apply: (d) => remove(d.days[i]?.[slot].sides, id) });
    }
  });
  return [...out, ...drops];
}
function remove(list4, id) {
  if (!list4)
    return;
  const at = list4.indexOf(id);
  if (at >= 0)
    list4.splice(at, 1);
}
var NAMED2 = 6;
function explain(r, lib, menu, ctx, pinned) {
  const plan = r.plan;
  if (!plan)
    return r.problems.map((p) => p.message);
  const draft = r.draft;
  const target = ctx.targets[0];
  const portions = target ? readerPortions(lib, menu.mains, target) : null;
  const inPlan = new Set;
  draft.days.forEach((d) => {
    for (const slot of MAIN_SLOTS) {
      const m = d[slot].main;
      inPlan.add(isBatchMain(m) ? draft.batches.find((b) => b.id === m.batch)?.dish ?? "" : m.dish);
    }
  });
  const others = menu.mains.filter((d) => !inPlan.has(d.id));
  const pickName = (day, slot) => {
    const m = draftMeal(draft, day, slot)?.main;
    if (!m)
      return mealName(day, slot);
    if (isBatchMain(m)) {
      const dish2 = draft.batches.find((b) => b.id === m.batch)?.dish ?? "";
      return `${mealName(day, slot)} ${dish2} (pot ${m.batch}, way ${m.way})`;
    }
    return `${mealName(day, slot)} ${m.dish}`;
  };
  const mainLinesAt = (day, slot) => (plan.days[day - 1]?.meals[slot].lines ?? []).filter((l) => l.source === "main" || l.source === "addOn");
  const mainsOf = (day) => MAIN_SLOTS.map((slot) => ({ slot, lines: mainLinesAt(day, slot) }));
  const list4 = (xs) => xs.slice(0, NAMED2).join(", ");
  return r.problems.map((p) => {
    switch (p.rule) {
      case "sodium": {
        const day = p.day ?? 1;
        const at = plan.days[day - 1];
        const bf = `breakfast ${draft.days[day - 1]?.breakfast} ${sodiumOf(at?.meals.breakfast.lines ?? [])} mg`;
        const meals = MAIN_SLOTS.map((slot) => {
          const lines2 = at?.meals[slot].lines ?? [];
          const main = sodiumOf(lines2.filter((l) => l.source === "main" || l.source === "addOn"));
          const staple = stapleOf(draft, lib, day, slot);
          const st2 = sodiumOf(lines2.filter((l) => l.source === "staple"));
          const sides = sodiumOf(lines2.filter((l) => l.source === "side"));
          return `${pickName(day, slot)} ${main} mg${staple ? `, its staple ${staple} ${st2} mg` : ""}${sides ? `, sides ${sides} mg` : ""}`;
        });
        const low = portions ? others.map((d) => ({ d, na: sodiumOf(portions.main(d)) })).sort((a, b) => a.na - b.na).map((x) => `${x.d.id} ${x.na} mg`) : [];
        return `${p.message} With the breakfast, staples and sides the program found: ${bf}; ${meals.join("; ")}. Change one of that day's picks: a way with a staple other than bread or noodles, or a main with less salt (a meal's main before its staple: ${list4(low)}).`;
      }
      case "leftover": {
        const food = p.food ?? "";
        const f = foodById(food);
        const line2 = r.shopping.find((l) => l.food === food);
        const uses = [];
        plan.days.forEach((d) => {
          for (const slot of MAIN_SLOTS) {
            const g3 = gramsOf(d.meals[slot].lines.filter((l) => l.source === "main" || l.source === "addOn" || l.source === "staple"), food);
            if (g3 > 0)
              uses.push(`${pickName(d.day, slot)} ${Math.round(g3)} g`);
          }
        });
        const pack = line2?.buy.by === "pack" ? `${line2.buy.count} × ${line2.buy.packG} g` : "";
        const takers = portions ? mainsUsing(portions, others, food, lib).map((t2) => `${t2.id} ${t2.grams}`) : [];
        const name = f ? `${shownName(f)} (${food})` : food;
        return `${name}: bought as ${pack}, ${Math.round(p.over ?? 0)} g left that no breakfast, staple or side the program can add uses up${uses.length ? `; the picks using it: ${uses.join(", ")}` : ""}. Change those picks${takers.length ? `, or pick another main that uses the rest (a meal's share: ${list4(takers)})` : ""}.`;
      }
      case "whole_grain": {
        const refined = [];
        draft.days.forEach((d, i) => {
          for (const slot of MAIN_SLOTS) {
            const m = d[slot].main;
            const staple = isBatchMain(m) ? lib.dish(draft.batches.find((b) => b.id === m.batch)?.dish ?? "")?.ways?.[m.way - 1]?.staple : m.staple ?? lib.dish(m.dish)?.ingredients.find((l) => l.role === "staple")?.food;
            if (staple && !wholeGrainStaple(lib, staple))
              refined.push(`${pickName(i + 1, slot)} (${staple})`);
          }
        });
        const whole = others.filter((d) => d.staples.some((s) => wholeGrainStaple(lib, s)) || d.ways?.some((w) => w.staple && wholeGrainStaple(lib, w.staple))).map((d) => d.id);
        return `${p.message} The program chose whole-grain breakfasts and staples wherever the picks allow; these picks come only with a refined staple: ${refined.join(", ") || "none"}. Change one of them to a main with a whole-grain staple (${list4(whole)}).`;
      }
      case "kcal": {
        const day = p.day ?? 1;
        const by = MAIN_SLOTS.map((slot) => {
          const lines2 = (plan.days[day - 1]?.meals[slot].lines ?? []).filter((l) => l.source === "main" || l.source === "addOn" || l.source === "staple");
          const staple = lines2.some((l) => l.source === "staple") ? " with its staple" : ", no staple";
          return `${pickName(day, slot)} ${Math.round(totals(lines2).kcal)} kcal${staple}`;
        });
        const fuller = portions ? others.map((d) => ({ d, kcal: totals(portions.main(d)).kcal })).sort((a, b) => b.kcal - a.kcal).map((x) => `${x.d.id} ${Math.round(x.kcal)} kcal`) : [];
        return `${p.message.split(";")[0]}, after the breakfast, staples, sides and snack the program could add. The meals: ${by.join(", ")}. Change one of them to a way with a staple or a fuller main (a meal's main before its staple: ${list4(fuller)}).`;
      }
      case "protein": {
        const day = p.day ?? 1;
        const by = mainsOf(day).map((m) => `${pickName(day, m.slot)} ${Math.round(totals(m.lines).protein)} g protein`);
        const strong = others.map((d) => {
          const ref = referenceServing(d);
          return { d, protein: ref ? totals(scaledMain(ref.ingredients, maxMainScale(d))).protein : 0 };
        }).sort((a, b) => b.protein - a.protein).map((x) => x.d.id);
        return `${p.message} The mains are at their largest portions: ${by.join(", ")}. Change one of them to a main with more protein (${list4(strong)}).`;
      }
      case "vegetables":
      case "veg_variety": {
        const veggy = others.map((d) => ({ d, g: d.ingredients.filter((l) => l.role === "veg").reduce((s, l) => s + l.grams, 0) })).sort((a, b) => b.g - a.g).map((x) => x.d.id);
        return `${p.message} That is with sides added; change a main to one with more vegetables (${list4(veggy)}).`;
      }
      case "calcium": {
        const day = p.day ?? 1;
        const rich = others.filter((d) => servingCalcium(d) >= 1 || (d.ways ?? []).some((_, w) => servingCalcium(d, w + 1) >= 1)).map((d) => d.id);
        const breakfast = pinned.has(day) ? `, or the breakfast they asked for (${draft.days[day - 1]?.breakfast}) to one with milk or yogurt` : "";
        return `${p.message} No breakfast, side or way the program can pick brings one in; change one of Day ${day}'s mains to one that has it (${list4(rich)})${breakfast}.`;
      }
      case "legumes": {
        const soy = others.filter((d) => d.ingredients.some((l) => ["soy", "legume"].includes(foodById(l.food)?.proteinCategory ?? ""))).map((d) => d.id);
        return `${p.message} No breakfast or side they can have brings them in; pick a bean or tofu main (${list4(soy)}).`;
      }
      default:
        return p.message;
    }
  });
}

// src/cooking/planner/listing.ts
function foodWord2(id) {
  const f = foodById(id);
  return f ? `${id} ${f.zh}` : id;
}
function stapleWord(lib, id) {
  const d = lib.dish(id);
  return d ? `${id} ${d.name}` : foodWord2(id);
}
function proteinWords(d) {
  const cats = new Set;
  for (const line2 of d.ingredients) {
    if (line2.role !== "protein")
      continue;
    const cat = foodById(line2.food)?.proteinCategory;
    if (cat)
      cats.add(cat);
  }
  return [...cats].join("+") || "-";
}
function head(d) {
  return `${d.id} ${d.name} / ${d.nameEn} [${d.cuisine}; ${d.equipment.join(",")}]`;
}
function libraryListing(lib, dishes = lib.all(), portions) {
  const usable = dishes.map((d) => lib.dish(d.id)).filter((d) => !!d && d.equipment.every((e) => lib.kitchen.has(e)));
  const of = (pred) => usable.filter(pred);
  const out = [];
  const mg = (n) => portions ? ` ${n} mg` : "";
  if (portions) {
    const breakfasts2 = of((d) => d.role === "breakfast").map((d) => sodiumOf(portions.breakfast(d)));
    const typical = breakfasts2.sort((a, b) => a - b)[Math.floor(breakfasts2.length / 4)] ?? 0;
    out.push(`Sodium: a day holds at most ${DAY_SODIUM_MG} mg. A breakfast comes to about ${typical} mg, so one day's lunch and`, `dinner together have about ${DAY_SODIUM_MG - typical} mg. The mg after each way and fresh main is one meal of it at their`, "portions (a way with its staple; a fresh main before the staple the program picks, which adds 0 to 400 mg).", "");
  }
  const batchMains = of((d) => d.role === "main" && d.prep === "batch");
  if (batchMains.length) {
    out.push("BATCH MAINS (cooked in the prep session; `ways` are numbered from 1, each with its staple)");
    for (const d of batchMains) {
      const ways = (d.ways ?? []).flatMap((w, i) => {
        if (lib.wayBlocked(d.id, i + 1))
          return [];
        const na = portions ? sodiumOf([...portions.main(d, i + 1), ...w.staple ? portions.staple(w.staple) : []]) : 0;
        return [`${i + 1} ${w.name}${w.staple ? ` (${stapleWord(lib, w.staple)})` : ""}${mg(na)}`];
      }).join("; ");
      out.push(`- ${head(d)} protein ${proteinWords(d)}, hands-on ${d.activeMin} / total ${d.totalMin} min. ways: ${ways}`);
    }
  }
  const freshMains = of((d) => d.role === "main" && d.prep === "fresh");
  if (freshMains.length) {
    if (out.length)
      out.push("");
    out.push("FRESH MAINS (made at the meal; the program picks the staple unless they asked for one of these)");
    for (const d of freshMains) {
      const staples = d.staples.length ? d.staples.map((s) => stapleWord(lib, s)).join(", ") : "carries its own";
      out.push(`- ${head(d)} protein ${proteinWords(d)}, ${d.activeMin} min.${mg(portions ? sodiumOf(portions.main(d)) : 0)} staples: ${staples}`);
    }
  }
  const breakfasts = of((d) => d.role === "breakfast");
  if (breakfasts.length) {
    if (out.length)
      out.push("");
    out.push("BREAKFASTS (the program picks them; name one only when they asked for it)");
    for (const d of breakfasts)
      out.push(`- ${d.id} ${d.name} / ${d.nameEn}`);
  }
  if (portions) {
    const absorbers = of((d) => d.role === "side" || d.role === "breakfast");
    const mains = of((d) => d.role === "main");
    const packs = [];
    const seen = new Set;
    for (const d of mains) {
      const ways = (d.ways ?? []).filter((_, i) => !lib.wayBlocked(d.id, i + 1));
      const foods = [...d.ingredients, ...ways.flatMap((w) => w.addOns)].map((l) => l.food);
      for (const w of ways)
        if (w.staple)
          foods.push(w.staple, ...lib.dish(w.staple)?.ingredients.map((l) => l.food) ?? []);
      for (const id of foods) {
        if (seen.has(id))
          continue;
        seen.add(id);
        const food = foodById(id);
        if (!food?.pack || !leftoverChecked(food) || absorbers.some((a) => a.ingredients.some((l) => l.food === id)))
          continue;
        const ok = Math.max(LEFTOVER_IGNORE.share * food.pack.grams, LEFTOVER_IGNORE.grams);
        const users = mainsUsing(portions, mains, id, lib).map((u) => `${u.id} ${u.grams}`);
        packs.push(`- ${foodWord2(id)}: ${food.pack.grams} g a ${food.pack.kind}, under ${Math.round(ok)} g left is fine. ${users.join(", ")}`);
      }
    }
    if (packs.length) {
      out.push("", "PACKS ONLY MAINS USE UP (no side or breakfast uses these fresh foods, so the mains you pick use up every pack", "they open; a pot uses its share at each meal it feeds. One meal's share at their portions follows each pack.)", ...packs);
    }
  }
  return out;
}

// src/cooking/timeline/steps.ts
var COUNTER = "counter";
var RICE_POT = "rice";
var PACK_STEP_ID = "pack";
var PACK_MIN = 10;
var MAX_STEP_MIN = 240;
var MAX_PREP_STEPS = 40;
var isRecord = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
var LEADING_NUMBER = /^\s*(?:step\s*\d+\s*[:.：]|第\s*\d+\s*步\s*[:：]?|\d+\s*[.)、:：])\s*/i;
function idOf(raw) {
  if (typeof raw === "number" && Number.isFinite(raw))
    return String(raw);
  if (typeof raw === "string" && raw.trim())
    return raw.trim();
  return null;
}
function minutesOf(raw) {
  const n = typeof raw === "string" && raw.trim() ? Number(raw) : raw;
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > MAX_STEP_MIN)
    return null;
  return Math.round(n);
}
function acyclic(steps) {
  const byId = new Map(steps.map((s) => [s.id, s]));
  const state = new Map;
  const visit = (id) => {
    const seen = state.get(id);
    if (seen === 2)
      return true;
    if (seen === 1)
      return false;
    state.set(id, 1);
    for (const p of byId.get(id)?.after ?? [])
      if (!visit(p))
        return false;
    state.set(id, 2);
    return true;
  };
  return steps.every((s) => visit(s.id));
}
function readPrepSteps(raw, ctx) {
  if (!isRecord(raw))
    return { ok: false, error: "reply is not an object" };
  const list4 = raw.steps;
  if (!Array.isArray(list4) || list4.length === 0)
    return { ok: false, error: "no steps in reply" };
  if (list4.length > MAX_PREP_STEPS)
    return { ok: false, error: `more than ${MAX_PREP_STEPS} steps` };
  const steps = [];
  const ids = new Set;
  for (const [i, item] of list4.entries()) {
    const at = `step ${i + 1}`;
    if (!isRecord(item))
      return { ok: false, error: `${at} is not an object` };
    const id = idOf(item.id);
    if (!id)
      return { ok: false, error: `${at} has no id` };
    if (id === PACK_STEP_ID || ids.has(id))
      return { ok: false, error: `${at} repeats the id ${id}` };
    ids.add(id);
    const text = typeof item.text === "string" ? item.text.trim().replace(LEADING_NUMBER, "").trim() : "";
    if (!text)
      return { ok: false, error: `${at} has no text` };
    const device = typeof item.device === "string" ? item.device.trim().toLowerCase() : "";
    if (device !== COUNTER && !ctx.devices.has(device))
      return { ok: false, error: `${at} uses ${device || "no device"}, not in the kitchen` };
    const pot = item.pot === null || item.pot === undefined || item.pot === "" ? null : idOf(item.pot);
    if (pot !== null && !ctx.pots.has(pot))
      return { ok: false, error: `${at} names pot ${pot}, not one of this session's` };
    const active = minutesOf(item.active ?? 0);
    const wait = minutesOf(item.wait ?? 0);
    if (active === null || wait === null)
      return { ok: false, error: `${at} has minutes out of 0..${MAX_STEP_MIN}` };
    if (active + wait === 0)
      return { ok: false, error: `${at} takes no time` };
    const afterRaw = item.after ?? [];
    if (!Array.isArray(afterRaw))
      return { ok: false, error: `${at} has an after that is not a list` };
    const after = afterRaw.map(idOf);
    if (after.some((a) => a === null))
      return { ok: false, error: `${at} has an after entry that is not an id` };
    steps.push({ id, text, device, pot, active, wait, after: [...new Set(after)] });
  }
  for (const s of steps) {
    const bad = s.after.find((a) => a === s.id || !ids.has(a));
    if (bad)
      return { ok: false, error: `step ${s.id} waits for ${bad}, which is not another step` };
  }
  if (!acyclic(steps))
    return { ok: false, error: "the steps wait for each other in a circle" };
  const missing = [...ctx.pots].filter((p) => !steps.some((s) => s.pot === p));
  if (missing.length)
    return { ok: false, error: `no step for pot ${missing.join(", ")}` };
  return { ok: true, value: steps };
}
function renumber(steps, order) {
  const next = new Map(order.map((id, i) => [id, String(i + 1)]));
  const byId = new Map(steps.map((s) => [s.id, s]));
  return order.flatMap((id) => {
    const s = byId.get(id);
    return s ? [{ ...s, id: next.get(id), after: s.after.map((a) => next.get(a) ?? a) }] : [];
  });
}
function packStep(steps) {
  return { id: PACK_STEP_ID, text: "", device: COUNTER, pot: null, active: PACK_MIN, wait: 0, after: steps.map((s) => s.id) };
}
function withPackStep(steps) {
  const own = steps.filter((s) => s.id !== PACK_STEP_ID);
  return [...own, packStep(own)];
}
function isStepList(raw) {
  if (!Array.isArray(raw) || raw.length === 0)
    return false;
  const devices = new Set([...EQUIPMENT, COUNTER]);
  const ok = raw.every((s) => isRecord(s) && typeof s.id === "string" && typeof s.text === "string" && typeof s.device === "string" && devices.has(s.device) && (s.pot === null || typeof s.pot === "string") && typeof s.active === "number" && typeof s.wait === "number" && s.active >= 0 && s.wait >= 0 && Array.isArray(s.after) && s.after.every((a) => typeof a === "string"));
  if (!ok)
    return false;
  const steps = raw;
  const ids = new Set(steps.map((s) => s.id));
  return ids.size === steps.length && steps.every((s) => s.after.every((a) => ids.has(a) && a !== s.id)) && acyclic(steps);
}

// src/cooking/timeline/schedule.ts
var DEFAULT_BURNERS = 2;
function kitchenFor(profile) {
  const b = profile?.burners;
  return { burners: typeof b === "number" && Number.isFinite(b) && b >= 1 ? Math.floor(b) : DEFAULT_BURNERS };
}
function resourceOf(device) {
  return device === "steamer" ? "stove" : device;
}
function capacity(resource, kitchen) {
  if (resource === COUNTER)
    return Number.POSITIVE_INFINITY;
  if (resource === "stove")
    return Math.max(1, kitchen.burners);
  return 1;
}
var overlaps = (list4, a, b) => list4.some((iv) => iv.start < b && a < iv.end);
function chainLengths(steps) {
  const ids = new Set(steps.map((s) => s.id));
  const next = new Map;
  for (const s of steps)
    for (const a of s.after)
      if (ids.has(a))
        next.set(a, [...next.get(a) ?? [], s.id]);
  const byId = new Map(steps.map((s) => [s.id, s]));
  const memo = new Map;
  const visiting = new Set;
  const chain = (id) => {
    const known = memo.get(id);
    if (known !== undefined)
      return known;
    if (visiting.has(id))
      return 0;
    visiting.add(id);
    const s = byId.get(id);
    const tail = Math.max(0, ...(next.get(id) ?? []).map(chain));
    visiting.delete(id);
    const n = s.active + s.wait + tail;
    memo.set(id, n);
    return n;
  };
  for (const s of steps)
    chain(s.id);
  return memo;
}
var LANE_ORDER = [COUNTER, ...EQUIPMENT];
function schedule(steps, kitchen, opts = {}) {
  const pins = opts.pins ?? new Map;
  const floor = opts.floor ?? 0;
  const index = new Map(steps.map((s, i) => [s.id, i]));
  const ids = new Set(steps.map((s) => s.id));
  const chain = chainLengths(steps);
  const slots = new Map;
  const hands = [];
  const placed = new Map;
  const slotList = (r) => {
    let list4 = slots.get(r);
    if (!list4)
      slots.set(r, list4 = []);
    return list4;
  };
  const freeSlot = (r, a, b) => {
    const list4 = slotList(r);
    for (let i = 0;i < list4.length; i++)
      if (!overlaps(list4[i], a, b))
        return i;
    return list4.length < capacity(r, kitchen) ? list4.length : null;
  };
  const take = (s, start, handsEnd, end) => {
    const r = resourceOf(s.device);
    const slot = freeSlot(r, start, end) ?? 0;
    const list4 = slotList(r);
    while (list4.length <= slot)
      list4.push([]);
    if (end > start)
      list4[slot].push({ start, end });
    if (handsEnd > start)
      hands.push({ start, end: handsEnd });
    placed.set(s.id, { step: s.id, start, handsEnd, end, lane: `${r}:${slot + 1}` });
  };
  const pinned = steps.filter((s) => pins.has(s.id)).sort((a, b) => pins.get(a.id).start - pins.get(b.id).start || index.get(a.id) - index.get(b.id));
  for (const s of pinned) {
    const p = pins.get(s.id);
    take(s, p.start, p.handsEnd, p.end);
  }
  const floorOf = (s) => s.active > 0 ? floor : 0;
  const predsEnd = (s) => {
    let end = 0;
    for (const a of s.after) {
      if (!ids.has(a))
        continue;
      const p = placed.get(a);
      if (!p)
        return null;
      end = Math.max(end, p.end);
    }
    return end;
  };
  let remaining = steps.filter((s) => !pins.has(s.id));
  let t2 = 0;
  while (remaining.length) {
    const ready = remaining.filter((s) => {
      const e = predsEnd(s);
      return e !== null && e <= t2 && floorOf(s) <= t2;
    }).sort((a, b) => chain.get(b.id) - chain.get(a.id) || index.get(a.id) - index.get(b.id));
    for (const s of ready) {
      if (s.active > 0 && overlaps(hands, t2, t2 + s.active))
        continue;
      if (freeSlot(resourceOf(s.device), t2, t2 + s.active + s.wait) === null)
        continue;
      take(s, t2, t2 + s.active, t2 + s.active + s.wait);
    }
    remaining = remaining.filter((s) => !placed.has(s.id));
    if (!remaining.length)
      break;
    let next = Number.POSITIVE_INFINITY;
    const consider = (n) => {
      if (n > t2 && n < next)
        next = n;
    };
    consider(floor);
    for (const iv of hands)
      consider(iv.end);
    for (const lists of slots.values())
      for (const list4 of lists)
        for (const iv of list4)
          consider(iv.end);
    for (const p of placed.values())
      consider(p.end);
    if (next === Number.POSITIVE_INFINITY) {
      let at = Math.max(t2, floor, ...[...placed.values()].map((p) => p.end));
      for (const s of remaining) {
        take(s, at, at + s.active, at + s.active + s.wait);
        at += s.active + s.wait;
      }
      break;
    }
    t2 = next;
  }
  const placements = Object.fromEntries(placed);
  const order = steps.map((s) => s.id).sort((a, b) => placed.get(a).start - placed.get(b).start || index.get(a) - index.get(b));
  const laneMap = new Map;
  for (const id of order) {
    const p = placed.get(id);
    const [device, slot] = p.lane.split(":");
    let lane = laneMap.get(p.lane);
    if (!lane)
      laneMap.set(p.lane, lane = { id: p.lane, device, slot: Number(slot), segments: [] });
    if (p.handsEnd > p.start)
      lane.segments.push({ step: id, kind: "active", start: p.start, end: p.handsEnd });
    if (p.end > p.handsEnd)
      lane.segments.push({ step: id, kind: "wait", start: p.handsEnd, end: p.end });
  }
  const lanes = [...laneMap.values()].sort((a, b) => LANE_ORDER.indexOf(a.device) - LANE_ORDER.indexOf(b.device) || a.slot - b.slot);
  const all = [...placed.values()];
  return {
    placements,
    order,
    lanes,
    totalMin: Math.max(0, ...all.map((p) => p.end)),
    activeMin: all.reduce((sum, p) => sum + Math.max(0, p.handsEnd - p.start), 0)
  };
}
var APPLIANCES = ["pressure_cooker", "rice_cooker", "slow_cooker", "oven", "air_fryer", "microwave", "soy_milk_maker", "kettle", "toaster"];
function dishDevice(equipment) {
  const eq = equipment ?? ["stove"];
  return APPLIANCES.find((e) => eq.includes(e)) ?? (eq.includes("steamer") ? "steamer" : eq.includes("stove") ? "stove" : COUNTER);
}
function dishSteps(dishes) {
  return dishes.map((d, i) => ({
    id: String(i + 1),
    text: "",
    device: dishDevice(d.equipment),
    pot: null,
    active: d.activeMin,
    wait: Math.max(0, d.totalMin - d.activeMin),
    after: []
  }));
}
function estimateMinutes(dishes, kitchen = { burners: DEFAULT_BURNERS }) {
  const t2 = schedule(dishSteps(dishes), kitchen);
  return { activeMin: t2.activeMin, totalMin: t2.totalMin };
}

// src/cooking/planner/prep.ts
function prepMinutes(dishes, kitchen) {
  return estimateMinutes(dishes, kitchen);
}

// src/cooking/planner/redraft.ts
function draftContext(profile, targets, start, days, library = planLibrary(profile)) {
  return {
    profile,
    targets: planDayTargets(targets, profile, start, days),
    prepTarget: prepDayTargets(targets, profile, start),
    startWeekday: isoWeekday(start),
    people: profile.people,
    library
  };
}
function revisionPicks(draft, asked) {
  const main = (m, was) => {
    if (isBatchMain(m))
      return { batch: m.batch, way: m.way };
    const staple = was && !isBatchMain(was) && was.dish === m.dish ? was.staple : undefined;
    return staple ? { dish: m.dish, staple } : { dish: m.dish };
  };
  return {
    days: draft.days.map((d, i) => {
      const was = asked?.days[i];
      return {
        ...was?.breakfast ? { breakfast: was.breakfast } : {},
        lunch: { main: main(d.lunch.main, was?.lunch.main) },
        dinner: { main: main(d.dinner.main, was?.dinner.main) }
      };
    }),
    batches: draft.batches,
    sessions: draft.sessions,
    ...draft.prepDinner ? { prepDinner: { main: main(draft.prepDinner.main, undefined) } } : {},
    ...asked?.asked ? { asked: asked.asked } : {}
  };
}
function editedPicks(before, after, picks) {
  const base = picks ?? parseDraft(revisionPicks(before, undefined));
  const same2 = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const copyMain = (m) => ({ ...m });
  const days = after.days.map((d, i) => {
    const was = before.days[i];
    const had = base.days[i];
    const main = (slot) => {
      const kept = had?.[slot];
      if (kept && was && same2(was[slot].main, d[slot].main))
        return { main: copyMain(kept.main), sides: [...kept.sides] };
      return { main: copyMain(d[slot].main), sides: [...kept?.sides ?? []] };
    };
    return {
      breakfast: was && was.breakfast === d.breakfast ? had?.breakfast ?? "" : d.breakfast,
      lunch: main("lunch"),
      dinner: main("dinner"),
      fruit: [...had?.fruit ?? []]
    };
  });
  const prepDinner = after.prepDinner ? before.prepDinner && base.prepDinner && same2(before.prepDinner.main, after.prepDinner.main) ? { main: copyMain(base.prepDinner.main), sides: [...base.prepDinner.sides] } : { main: copyMain(after.prepDinner.main), sides: [...base.prepDinner?.sides ?? []] } : undefined;
  return {
    days,
    batches: after.batches.map((b) => ({ ...b, meals: b.meals.map((m) => ({ ...m })) })),
    sessions: after.sessions.map((s) => ({ ...s })),
    ...base.asked ? { asked: { ...base.asked } } : {},
    ...prepDinner ? { prepDinner } : {}
  };
}
var SLOT_ORDER = { breakfast: 0, lunch: 1, dinner: 2, fruit: 3 };
var byMeal = (a, b) => a.day - b.day || SLOT_ORDER[a.slot] - SLOT_ORDER[b.slot];
var shortName = (name) => name.replace(/（[^）]*）$/, "");
function refName2(lib, id) {
  const d = lib.dish(id) ?? lib.stored(id);
  if (d)
    return shortName(d.name);
  const f = foodById(id);
  return f ? shortName(f.zh) : id;
}
function potDish(draft, main) {
  return draft.batches.find((b) => b.id === main.batch)?.dish ?? "";
}
function mainName(draft, lib, main) {
  if (!isBatchMain(main))
    return refName2(lib, main.dish);
  const id = potDish(draft, main);
  const way2 = (lib.dish(id) ?? lib.stored(id))?.ways?.[main.way - 1];
  return way2 ? way2.name : refName2(lib, id);
}
function refBlock(lib, ref) {
  if (foodById(ref))
    return lib.foodBlocked(ref) ? { food: ref, reason: "dislike" } : null;
  return lib.blocked(ref);
}
function heldMeals(draft, lib) {
  const out = [];
  const add = (day, slot, name, block) => {
    if (block)
      out.push({ day, slot, name, food: block.food });
  };
  draft.days.forEach((d, i) => {
    if (d.breakfast)
      add(i + 1, "breakfast", refName2(lib, d.breakfast), lib.blocked(d.breakfast));
    for (const f of d.fruit)
      add(i + 1, "fruit", refName2(lib, f), refBlock(lib, f));
  });
  for (const { day, slot, meal } of draftMeals(draft)) {
    const m = meal.main;
    if (isBatchMain(m)) {
      const id = potDish(draft, m);
      add(day, slot, mainName(draft, lib, m), lib.blocked(id) ?? lib.wayBlocked(id, m.way));
    } else {
      add(day, slot, mainName(draft, lib, m), lib.blocked(m.dish) ?? (m.staple ? refBlock(lib, m.staple) : null));
    }
    for (const s of meal.sides)
      add(day, slot, refName2(lib, s), lib.blocked(s));
  }
  return out.sort(byMeal);
}
function mealWords(draft, lib, day, slot) {
  if (slot === "breakfast")
    return draft.days[day - 1]?.breakfast ? refName2(lib, draft.days[day - 1]?.breakfast) : "";
  if (slot === "fruit")
    return (draft.days[day - 1]?.fruit ?? []).map((f) => refName2(lib, f)).join("、");
  const meal = draftMeal(draft, day, slot);
  if (!meal)
    return "";
  const main = meal.main;
  const staple = !isBatchMain(main) && main.staple ? [refName2(lib, main.staple)] : [];
  return [mainName(draft, lib, main), ...staple, ...meal.sides.map((s) => refName2(lib, s))].join(" + ");
}
function draftChanges(before, beforeLib, after, afterLib) {
  const out = [];
  const at = [];
  if (before.prepDinner || after.prepDinner)
    at.push({ day: PREP_DAY, slot: "dinner" });
  const days = Math.max(before.days.length, after.days.length);
  for (let day = 1;day <= days; day++) {
    for (const slot of ["breakfast", "lunch", "dinner", "fruit"])
      at.push({ day, slot });
  }
  for (const { day, slot } of at) {
    const was = mealWords(before, beforeLib, day, slot);
    const now = mealWords(after, afterLib, day, slot);
    if (was !== now)
      out.push({ day, slot, before: was, after: now });
  }
  return out;
}
function redraft(draft, asked, ctx, before) {
  const lib = ctx.library;
  const held2 = heldMeals(draft, lib);
  if (!held2.length)
    return { kind: "kept" };
  const picks = parseDraft(revisionPicks(draft, asked));
  const filled = fillDraft(picks, ctx);
  if (!filled.result.problems.length && filled.result.plan) {
    return { kind: "redrafted", result: filled.result, picks, changes: draftChanges(draft, before, filled.result.draft, lib) };
  }
  const left = heldMeals(filled.result.draft, lib);
  return left.length ? { kind: "stuck", held: left, unfilled: [] } : { kind: "stuck", held: held2, unfilled: filled.unfilled };
}

// src/cooking/state.ts
import { join as join6 } from "node:path";

// src/cooking/region.ts
var CN_ZONES = new Set([
  "Asia/Shanghai",
  "Asia/Chongqing",
  "Asia/Chungking",
  "Asia/Harbin",
  "Asia/Urumqi",
  "Asia/Kashgar",
  "PRC"
]);
function regionForTimeZone(timeZone) {
  return timeZone && CN_ZONES.has(timeZone) ? "CN" : "other";
}
function hostRegion() {
  let timeZone;
  try {
    timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    timeZone = undefined;
  }
  return regionForTimeZone(timeZone);
}

// src/cooking/state.ts
function prefsPath(root = dataDir()) {
  return join6(cookingDir(root), "prefs.json");
}
function planPath(root = dataDir()) {
  return join6(cookingDir(root), "plan.json");
}
function draftPath(root = dataDir()) {
  return join6(cookingDir(root), "draft.json");
}
function historyPath(root = dataDir()) {
  return join6(cookingDir(root), "history.json");
}
function inventoryPath(root = dataDir()) {
  return join6(cookingDir(root), "inventory.json");
}
function defaultPrefs() {
  return {
    people: 1,
    kitchen: [...DEFAULT_KITCHEN],
    burners: 2,
    boxes: true,
    cookSlots: [],
    dislikes: [],
    unavailable: [],
    effort: "simple",
    shops: [],
    region: hostRegion(),
    updatedAt: new Date().toISOString()
  };
}
function parseCookingPrefs(raw) {
  const base = defaultPrefs();
  if (!isObject(raw))
    return base;
  const slots = Array.isArray(raw.cookSlots) ? raw.cookSlots.flatMap((item) => {
    if (!isObject(item))
      return [];
    const w = Number(item.weekday);
    const p = item.part;
    if (Number.isInteger(w) && w >= 1 && w <= 7 && COOK_PARTS.includes(p)) {
      return [{ weekday: w, part: p }];
    }
    return [];
  }) : base.cookSlots;
  const strList = (v, fallback) => Array.isArray(v) ? v.filter((x) => typeof x === "string" && x.trim().length > 0) : fallback;
  const preferredStaples = strList(raw.preferredStaples, []);
  return {
    people: typeof raw.people === "number" && raw.people >= 1 ? Math.round(raw.people) : base.people,
    kitchen: strList(raw.kitchen, base.kitchen),
    burners: typeof raw.burners === "number" && raw.burners >= 1 ? Math.round(raw.burners) : base.burners,
    boxes: typeof raw.boxes === "boolean" ? raw.boxes : base.boxes,
    cookSlots: slots,
    dislikes: strList(raw.dislikes, []),
    unavailable: strList(raw.unavailable, []),
    ...isCookingOil(raw.cookingOil) ? { cookingOil: raw.cookingOil } : {},
    effort: raw.effort === "homestyle" ? "homestyle" : "simple",
    shops: strList(raw.shops, []),
    region: raw.region === "CN" ? "CN" : raw.region === "other" ? "other" : base.region,
    ...preferredStaples.length ? { preferredStaples } : {},
    ...typeof raw.notes === "string" ? { notes: raw.notes } : {},
    ...typeof raw.consentedAt === "string" ? { consentedAt: raw.consentedAt } : {},
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : base.updatedAt
  };
}
async function loadCookingPrefs(root = dataDir()) {
  const raw = await readJsonFile(prefsPath(root));
  return parseCookingPrefs(raw);
}
async function saveCookingPrefs(prefs, root = dataDir()) {
  await writeJsonAtomic(prefsPath(root), { ...prefs, updatedAt: new Date().toISOString() });
}
function mapGoal(goal) {
  return goal === "maintain" ? "steady" : goal;
}
function mapWork(work) {
  if (work === "sedentary")
    return "sit";
  if (work === "standing")
    return "stand";
  return "labor";
}
function mapTrainTime(time) {
  return time === "none" ? "morning" : time;
}
function toLegacyProfile(health, prefs) {
  return {
    consent: "health",
    sex: health.sex,
    age: health.age,
    heightCm: health.heightCm,
    weightKg: health.weightKg,
    ...health.bodyFatPct !== undefined ? { bodyFatPct: health.bodyFatPct } : {},
    ...health.waistCm !== undefined ? { waistCm: health.waistCm } : {},
    goal: mapGoal(health.goal),
    trainingDays: health.trainingDays,
    trainTime: mapTrainTime(health.trainingTime),
    work: mapWork(health.work),
    effort: prefs.effort,
    people: prefs.people,
    dislikes: prefs.dislikes,
    unavailable: prefs.unavailable,
    ...prefs.cookingOil ? { cookingOil: prefs.cookingOil } : {},
    shops: prefs.shops,
    kitchen: prefs.kitchen,
    boxes: prefs.boxes,
    burners: prefs.burners,
    cookSlots: prefs.cookSlots
  };
}
function toCharter(health, prefs) {
  return {
    profile: toLegacyProfile(health, prefs),
    text: prefs.notes ?? "",
    updatedAt: Date.parse(prefs.updatedAt) || Date.now()
  };
}
function validatePlan(raw) {
  if (!isObject(raw))
    return null;
  if (typeof raw.id !== "string" || typeof raw.startDate !== "string")
    return null;
  if (typeof raw.revision !== "number" || !Array.isArray(raw.days))
    return null;
  const dayOk = (d) => isObject(d) && typeof d.date === "string" && MEAL_KEYS.every((k) => isObject(d[k]) && typeof d[k].mode === "string");
  if (!raw.days.every(dayOk))
    return null;
  return raw;
}
function validateShopping(raw) {
  if (!isObject(raw))
    return { ...EMPTY_SHOPPING };
  return {
    items: Array.isArray(raw.items) ? raw.items : [],
    reader: Array.isArray(raw.reader) ? raw.reader : [],
    dropped: isObject(raw.dropped) ? raw.dropped : {},
    replaced: isObject(raw.replaced) ? raw.replaced : {},
    checked: isObject(raw.checked) ? raw.checked : {},
    doneOn: typeof raw.doneOn === "string" ? raw.doneOn : null,
    have: isObject(raw.have) ? raw.have : {}
  };
}
async function loadPlanFile(root = dataDir()) {
  const raw = await readJsonFile(planPath(root));
  if (!isObject(raw)) {
    return {
      version: 1,
      plan: null,
      shopping: { ...EMPTY_SHOPPING },
      deviations: [],
      prepSteps: {},
      updatedAt: new Date().toISOString()
    };
  }
  const prepSteps = {};
  if (isObject(raw.prepSteps)) {
    for (const [k, v] of Object.entries(raw.prepSteps)) {
      if (isStepList(v))
        prepSteps[k] = v;
    }
  }
  return {
    version: 1,
    plan: validatePlan(raw.plan),
    shopping: validateShopping(raw.shopping),
    deviations: Array.isArray(raw.deviations) ? raw.deviations : [],
    prepSteps,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date().toISOString()
  };
}
async function savePlanFile(file, root = dataDir(), snapshotTag) {
  if (snapshotTag) {
    const existing = await readJsonFile(planPath(root));
    if (existing !== null)
      await saveSnapshot(snapshotTag, existing, root);
  }
  const next = {
    version: 1,
    plan: file.plan,
    shopping: file.shopping,
    deviations: file.deviations,
    prepSteps: file.prepSteps,
    updatedAt: new Date().toISOString()
  };
  await writeJsonAtomic(planPath(root), next);
}
async function undoLastPlanSnapshot(root = dataDir()) {
  const popped = await popLastSnapshot(root);
  if (!popped)
    return null;
  await writeJsonAtomic(planPath(root), popped.payload);
  const restored = await loadPlanFile(root);
  return { file: popped.file, restored };
}
function parseDraftFile(raw) {
  if (!isObject(raw))
    return null;
  if (typeof raw.draftId !== "string" || typeof raw.startDate !== "string")
    return null;
  if (typeof raw.version !== "number" || typeof raw.updatedAt !== "number")
    return null;
  if (raw.phase !== "proposed" && raw.phase !== "applied")
    return null;
  if (!isObject(raw.draft) || !Array.isArray(raw.draft.days))
    return null;
  if (raw.mode === "component") {
    return {
      mode: "component",
      draftId: raw.draftId,
      version: raw.version,
      startDate: raw.startDate,
      draft: parseComponentDraft(raw.draft),
      ...isObject(raw.picks) && Array.isArray(raw.picks.days) ? { picks: parseComponentDraft(raw.picks) } : {},
      ...isObject(raw.previous) && Array.isArray(raw.previous.days) ? { previous: parseComponentDraft(raw.previous) } : {},
      updatedAt: raw.updatedAt,
      phase: raw.phase
    };
  }
  return {
    draftId: raw.draftId,
    version: raw.version,
    startDate: raw.startDate,
    draft: parseDraft(raw.draft),
    ...isObject(raw.picks) && Array.isArray(raw.picks.days) ? { picks: parseDraft(raw.picks) } : {},
    ...isObject(raw.previous) && Array.isArray(raw.previous.days) ? { previous: parseDraft(raw.previous) } : {},
    updatedAt: raw.updatedAt,
    phase: raw.phase
  };
}
async function loadDraftFile(root = dataDir()) {
  const raw = await readJsonFile(draftPath(root));
  return parseDraftFile(raw);
}
async function saveDraftFile(file, root = dataDir()) {
  await writeJsonAtomic(draftPath(root), file);
}
async function loadHistory(root = dataDir()) {
  const raw = await readJsonFile(historyPath(root));
  if (!isObject(raw))
    return { ratings: {}, recent: [] };
  const ratings = {};
  if (isObject(raw.ratings)) {
    for (const [id, v] of Object.entries(raw.ratings)) {
      if (isObject(v) && (v.vote === "up" || v.vote === "down") && typeof v.updatedAt === "string") {
        ratings[id] = {
          vote: v.vote,
          updatedAt: v.updatedAt,
          ...typeof v.note === "string" ? { note: v.note } : {}
        };
      }
    }
  }
  const recent = [];
  if (Array.isArray(raw.recent)) {
    for (const item of raw.recent) {
      if (isObject(item) && typeof item.date === "string" && typeof item.dishId === "string" && typeof item.meal === "string") {
        recent.push({ date: item.date, dishId: item.dishId, meal: item.meal });
      }
    }
  }
  return { ratings, recent };
}
async function saveHistory(history, root = dataDir()) {
  await writeJsonAtomic(historyPath(root), {
    ratings: history.ratings,
    recent: history.recent.slice(-200)
  });
}
async function loadInventory(root = dataDir()) {
  const raw = await readJsonFile(inventoryPath(root));
  return parseInventory(raw);
}
async function saveInventory(inv, root = dataDir()) {
  await writeJsonAtomic(inventoryPath(root), {
    items: inv.items,
    updatedAt: new Date().toISOString()
  });
}
var localeOverride = null;
function localeForRegion(region) {
  return region === "CN" ? "zh-CN" : "en";
}
function setLocaleOverride(locale) {
  localeOverride = locale;
  if (locale !== null)
    setLocale(locale);
}
function applyRegionLocale(region) {
  setLocale(localeOverride ?? localeForRegion(region));
}
async function loadContext(root = dataDir(), now = Date.now()) {
  await loadUserDishes(root);
  await loadUserSauces(root);
  await loadFoodOverrides(root);
  const [health, prefs, planFile, draft, history, inventory] = await Promise.all([
    loadHealthProfile(root),
    loadCookingPrefs(root),
    loadPlanFile(root),
    loadDraftFile(root),
    loadHistory(root),
    loadInventory(root)
  ]);
  applyRegionLocale(prefs.region);
  const charter = health ? toCharter(health, prefs) : null;
  const targets = targetsOf(charter, prefs.region);
  const state = {
    charter,
    plan: planFile.plan,
    shopping: planFile.shopping,
    deviations: planFile.deviations
  };
  return {
    root,
    today: localDate(now),
    now,
    health,
    prefs,
    charter,
    targets,
    planFile,
    state,
    draft,
    history,
    inventory
  };
}
async function saveProfilePair(health, prefs, root = dataDir()) {
  await Promise.all([saveHealthProfile(health, root), saveCookingPrefs(prefs, root)]);
}

// src/cooking/timeline/run.ts
var MORE_DEFAULT_MIN = 5;
function startRun(key2, at) {
  return { key: key2, startedAt: at, steps: {} };
}
function runMinute(run, nowMs) {
  return Math.max(0, Math.floor((nowMs - run.startedAt) / 60000));
}
function pinsAt(steps, run, now) {
  const pins = new Map;
  for (const s of steps) {
    const r = run.steps[s.id];
    if (r?.started === undefined)
      continue;
    const start = r.started;
    const handsEnd = r.handsDone ?? (s.active === 0 ? start : Math.max(r.handsUntil ?? start + s.active, now));
    const end = r.done ?? Math.max(handsEnd, r.waitUntil ?? handsEnd + s.wait);
    pins.set(s.id, { start, handsEnd: Math.max(start, handsEnd), end: Math.max(handsEnd, end) });
  }
  return pins;
}
function planRun(steps, kitchen, run, now) {
  if (!run)
    return schedule(steps, kitchen);
  return schedule(steps, kitchen, { pins: pinsAt(steps, run, now), floor: now });
}
var handsOpen = (s, r) => s.active > 0 && r?.started !== undefined && r.handsDone === undefined;
function statusesAt(steps, run, timeline, now) {
  const out = {};
  if (!run) {
    for (const s of steps)
      out[s.id] = "todo";
    return out;
  }
  const someOpen = steps.some((s) => handsOpen(s, run.steps[s.id]));
  for (const s of steps) {
    const r = run.steps[s.id];
    const p = timeline.placements[s.id];
    if (r?.done !== undefined)
      out[s.id] = "done";
    else if (handsOpen(s, r))
      out[s.id] = "doing";
    else if (!p || p.start > now)
      out[s.id] = "todo";
    else if (s.active > 0 && r?.started === undefined)
      out[s.id] = someOpen ? "todo" : "doing";
    else if (p.end <= now)
      out[s.id] = "done";
    else
      out[s.id] = p.handsEnd > now ? "doing" : "waiting";
  }
  return out;
}
function ancestors(steps, id) {
  const byId = new Map(steps.map((s) => [s.id, s]));
  const seen = new Set;
  const walk = (x) => {
    for (const a of byId.get(x)?.after ?? []) {
      if (seen.has(a) || !byId.has(a))
        continue;
      seen.add(a);
      walk(a);
    }
  };
  walk(id);
  return [...seen];
}
function reschedule(steps, kitchen, run, event, at) {
  const byId = new Map(steps.map((s) => [s.id, s]));
  const step = byId.get(event.step);
  const before = planRun(steps, kitchen, run, at);
  const status = statusesAt(steps, run, before, at);
  const unchanged = () => ({ run, timeline: before, applied: false });
  if (!step || run.steps[step.id]?.done !== undefined)
    return unchanged();
  if (event.event !== "more" && status[step.id] === "done")
    return unchanged();
  const runs = Object.fromEntries(Object.entries(run.steps).map(([k, v]) => [k, { ...v }]));
  const rec = (id) => runs[id] ??= {};
  const placed = (id) => before.placements[id];
  const closeFully = (id) => {
    const r2 = rec(id);
    if (r2.done !== undefined)
      return;
    const p = placed(id);
    r2.started ??= Math.min(p.start, at);
    r2.handsDone ??= Math.max(r2.started, Math.min(p.handsEnd, at));
    r2.done = Math.max(r2.handsDone, Math.min(p.end, at));
  };
  const impliedStart = (s) => {
    const ready = Math.max(0, ...s.after.map((a) => runs[a]?.done ?? placed(a).end));
    const free = Math.max(0, ...Object.values(runs).flatMap((r2) => r2.handsDone !== undefined && r2.handsDone <= at ? [r2.handsDone] : []));
    return Math.min(at, Math.max(ready, free));
  };
  for (const a of ancestors(steps, step.id))
    closeFully(a);
  const r = rec(step.id);
  switch (event.event) {
    case "started": {
      if (r.started !== undefined)
        break;
      if (step.active > 0) {
        for (const other of steps) {
          const o = runs[other.id];
          if (other.id === step.id || !handsOpen(other, o))
            continue;
          o.handsDone = at;
          if (other.wait === 0)
            o.done = at;
        }
      }
      r.started = at;
      break;
    }
    case "done": {
      r.started ??= step.active > 0 ? impliedStart(step) : Math.min(placed(step.id).start, at);
      if (step.active > 0 && r.handsDone === undefined) {
        r.handsDone = Math.max(r.started, at);
        delete r.handsUntil;
        if (step.wait === 0)
          r.done = r.handsDone;
      } else {
        r.handsDone ??= r.started;
        r.done = Math.max(r.handsDone, at);
      }
      break;
    }
    case "more": {
      const m = typeof event.minutes === "number" && Number.isFinite(event.minutes) && event.minutes > 0 ? Math.min(Math.round(event.minutes), MAX_STEP_MIN) : MORE_DEFAULT_MIN;
      if (step.active > 0 && r.handsDone === undefined) {
        r.started ??= impliedStart(step);
        r.handsUntil = at + m;
      } else {
        const p = placed(step.id);
        r.started ??= Math.min(p.start, at);
        r.handsDone ??= Math.min(p.handsEnd, at);
        r.waitUntil = at + m;
      }
      break;
    }
  }
  const next = { ...run, steps: runs };
  return { run: next, timeline: planRun(steps, kitchen, next, at), applied: true };
}

// src/cooking/timeline/numbers.ts
var NO_RAIL = "";
function stepRails(steps) {
  const byId = new Map(steps.map((s) => [s.id, s]));
  const order = new Map(steps.map((s, i) => [s.id, i]));
  const children = new Map;
  for (const s of steps)
    for (const a of s.after)
      if (byId.has(a))
        children.set(a, [...children.get(a) ?? [], s]);
  const find = (s, seen) => {
    if (s.pot)
      return s.pot;
    if (seen.has(s.id))
      return null;
    seen.add(s.id);
    if (s.program) {
      const preds = s.after.flatMap((a) => byId.has(a) ? [byId.get(a)] : []).filter((p) => !p.program).sort((a, b) => b.end - a.end || order.get(b.id) - order.get(a.id));
      for (const p of preds) {
        const r = find(p, seen);
        if (r)
          return r;
      }
      return null;
    }
    for (const c of (children.get(s.id) ?? []).filter((c2) => !c2.program)) {
      const r = find(c, seen);
      if (r)
        return r;
    }
    for (const a of s.after) {
      const p = byId.get(a);
      const r = p ? find(p, seen) : null;
      if (r)
        return r;
    }
    return null;
  };
  return new Map(steps.map((s) => [s.id, find(s, new Set) ?? NO_RAIL]));
}
function stepNumbers(steps) {
  const byId = new Map(steps.map((s) => [s.id, s]));
  const rail = stepRails(steps);
  const rootOf = (s) => {
    let cur = s;
    for (let guard = 0;cur && cur.activeMin === 0 && guard < steps.length; guard++) {
      const here = cur;
      const prev = here.after.find((a) => byId.has(a) && rail.get(a) === rail.get(here.id)) ?? here.after.find((a) => byId.has(a));
      cur = prev ? byId.get(prev) : undefined;
    }
    return cur && cur.activeMin > 0 ? cur : null;
  };
  const out = new Map;
  let n = 0;
  for (const s of steps) {
    const root = s.activeMin > 0 ? null : rootOf(s);
    out.set(s.id, root ? { n: null, under: root.id } : { n: ++n, under: null });
  }
  return out;
}

// src/cooking/timeline/view.ts
function deviceLabel(device) {
  return device === COUNTER ? t("meals.timeline.counter") : t(`meals.equipment.${device}`);
}
function timelineMinutes(steps, kitchen) {
  const plan = planRun(withPackStep(steps), kitchen, null, 0);
  return { activeMin: plan.activeMin, totalMin: plan.totalMin };
}
function runFor(run, key2) {
  return run && run.key === key2 ? run : null;
}
function timelineView(input) {
  const steps = withPackStep(input.steps);
  const run = input.run;
  const minute = run ? runMinute(run, input.now) : 0;
  const plan = planRun(steps, input.kitchen, run, minute);
  const status = statusesAt(steps, run, plan, minute);
  const clock = (m) => run ? run.startedAt + m * 60000 : null;
  const byId = new Map(steps.map((s) => [s.id, s]));
  const numbers = stepNumbers(plan.order.map((id) => {
    const s = byId.get(id);
    return { id, pot: s.pot, after: s.after, activeMin: s.active, end: plan.placements[id].end, program: id === PACK_STEP_ID };
  }));
  const list4 = plan.order.map((id) => {
    const s = byId.get(id);
    const p = plan.placements[id];
    const program = id === PACK_STEP_ID;
    return {
      id,
      ...numbers.get(id),
      text: program ? t(input.boxes ? "meals.timeline.packBoxes" : "meals.timeline.packPots") : s.text,
      device: s.device,
      deviceLabel: deviceLabel(s.device),
      pot: s.pot,
      after: s.after,
      activeMin: s.active,
      waitMin: s.wait,
      status: status[id],
      start: p.start,
      handsEnd: p.handsEnd,
      end: p.end,
      startAt: clock(p.start),
      endAt: clock(p.end),
      program
    };
  });
  const doing = list4.filter((s) => s.status === "doing" && s.activeMin > 0);
  const todo = list4.filter((s) => s.status === "todo");
  const handsLeftMin = Object.values(plan.placements).reduce((sum, p) => sum + Math.max(0, p.handsEnd - Math.max(p.start, minute)), 0);
  return {
    started: !!run,
    startedAt: run?.startedAt ?? null,
    minute,
    activeMin: plan.activeMin,
    totalMin: plan.totalMin,
    leftMin: Math.max(0, plan.totalMin - minute),
    handsLeftMin,
    endsAt: clock(plan.totalMin),
    steps: list4,
    current: doing[0]?.id ?? null,
    next: (todo.find((s) => s.activeMin > 0) ?? todo[0])?.id ?? null
  };
}
var minutesWord = (count) => t("meals.timeline.minutes", { count: Math.max(1, Math.round(count)) });
var clockWord = (ms) => formatDateTime(new Date(ms), { hour: "numeric", minute: "2-digit" });
var stepOf = (v, id) => id ? v.steps.find((s) => s.id === id) ?? null : null;
var allDone = (v) => v.steps.every((s) => s.status === "done");
function sayNext(v) {
  if (allDone(v))
    return t("meals.timeline.sayDone");
  const next = stepOf(v, v.next);
  if (!next)
    return t("meals.timeline.sayLast");
  if (next.start <= v.minute)
    return t("meals.timeline.sayNext", { step: next.text });
  return t("meals.timeline.sayNextIn", { step: next.text, minutes: minutesWord(next.start - v.minute) });
}
function sayNow(v) {
  if (allDone(v))
    return t("meals.timeline.sayDone");
  const current = stepOf(v, v.current);
  if (current)
    return t("meals.timeline.sayNow", { step: current.text });
  const waiting = v.steps.filter((s) => s.status === "waiting").sort((a, b) => a.end - b.end)[0];
  if (!waiting)
    return sayNext(v);
  const wait = t("meals.timeline.sayWaiting", { device: waiting.deviceLabel, minutes: minutesWord(waiting.end - v.minute) });
  return `${wait} ${sayNext(v)}`;
}
function sayLeft(v) {
  if (allDone(v))
    return t("meals.timeline.sayDone");
  if (v.endsAt === null)
    return t("meals.timeline.sayLeftBefore", { minutes: minutesWord(v.totalMin), hands: minutesWord(v.activeMin) });
  return t("meals.timeline.sayLeft", { minutes: minutesWord(v.leftMin), hands: minutesWord(v.handsLeftMin), time: clockWord(v.endsAt) });
}

// src/cooking/view.ts
function modeWord(mode) {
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
function mealLabel(meal) {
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
function flavourLabel(flavour) {
  if (!flavour)
    return "";
  const known = FLAVOURS.some((f) => f.id === flavour);
  return known ? translate(getLocale(), `meals.flavour.${flavour}`) : "";
}
function goalLabel(goal) {
  return goal === "cut" ? t("meals.goal.cut") : goal === "gain" ? t("meals.goal.gain") : t("meals.goal.steady");
}
function keepsLabel(keeps) {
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
function categoryLabel(category) {
  return translate(getLocale(), `meals.category.${category}`);
}
function weekdayName(date) {
  const wd = isoWeekday(date);
  if (!wd)
    return "";
  return formatDateTime(new Date(`${date}T00:00:00Z`), { weekday: "long", timeZone: "UTC" });
}
function dayWord3(date, today) {
  if (date === today)
    return t("meals.today");
  if (date === addDays(today, 1))
    return t("meals.tomorrow");
  return weekdayName(date);
}
function targetsSummary(targets, profile) {
  const col = (kind, d) => ({
    kind,
    label: kind === "training" ? t("meals.trainingDay") : t("meals.restDay"),
    kcal: d.kcal,
    protein: d.protein,
    fat: d.fat,
    carbs: d.carbs
  });
  const columns = [];
  if (targets.trainingDaysPerWeek > 0)
    columns.push(col("training", targets.training));
  if (targets.trainingDaysPerWeek < 7)
    columns.push(col("rest", targets.rest));
  const avg = Math.round(targets.weekAverageKcal);
  const gap = Math.round(Math.abs(targets.tdeeAverage - targets.weekAverageKcal));
  const line2 = profile.goal === "cut" ? t("meals.targetsLine.cut", {
    avg,
    gap,
    kg: Math.abs(targets.weightChangeKgPerWeek).toFixed(2)
  }) : profile.goal === "gain" ? t("meals.targetsLine.gain", { avg, gap }) : t("meals.targetsLine.steady", { avg });
  const warning = profile.goal === "gain" && targets.bmi >= targets.bmiCuts.overweight ? t("meals.overweightWarning", { bmi: targets.bmi.toFixed(1) }) : null;
  return { goal: goalLabel(profile.goal), columns, line: line2, warning };
}
function potLabel(portion) {
  return t("meals.pot.label", { name: portion.pot.name, count: portion.count });
}
function boxName(ref) {
  return t("meals.pot.box", { weekday: weekdayName(ref.date), meal: mealLabel(ref.meal) });
}
function thawLine(entry) {
  return t("meals.pot.thaw", { box: boxName(entry.ref), name: entry.pot.name });
}
function ingredientRows(meal, key2, dayT, portion) {
  const numbers = dayT ? mealNumbers(meal, key2, dayT) : null;
  if (!numbers)
    return { rows: [], totals: null, cells: null };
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
    protein: r.protein
  }));
  return { rows, totals: numbers.totals, cells: numbers.cells };
}
function mealView(meal, key2, dayT, portion = null) {
  const made2 = meal.mode === "make";
  const pot = made2 ? portion : null;
  const { rows, totals: totals2, cells } = made2 ? ingredientRows(meal, key2, dayT, pot) : { rows: [], totals: null, cells: null };
  return {
    key: key2,
    label: mealLabel(key2),
    mode: meal.mode,
    word: modeWord(meal.mode),
    name: (made2 ? meal.name : meal.place) ?? "",
    flavour: made2 ? meal.flavour ?? null : null,
    flavourLabel: made2 ? flavourLabel(meal.flavour) : "",
    minutes: made2 ? meal.minutes ?? null : null,
    method: made2 ? meal.method ?? "" : "",
    searchName: made2 ? meal.searchName ?? "" : "",
    postWorkout: dayT?.postWorkout === key2,
    target: dayT ? dayT.meals[key2] : null,
    totals: totals2,
    cells,
    rows,
    note: meal.note ?? "",
    pot,
    meal
  };
}
function mealPortions(plan, profile, targets) {
  if (!plan)
    return new Map;
  const out = potPortions(plan);
  if (!plan.planner || !profile || !targets)
    return out;
  for (const [key2, portion] of batchPortions(plan, profile, targets))
    if (!out.has(key2))
      out.set(key2, portion);
  return out;
}
function dayView(day, today, targets, profile, plan = null, portions = mealPortions(plan, profile, targets)) {
  const dayT = targets && profile ? dayTargetsOn(targets, profile, day.date) : null;
  const order = (dayT?.order ?? MEAL_KEYS).filter((k) => !day.planned || day.planned.includes(k));
  const meals = order.map((k) => mealView(day[k], k, dayT, portions.get(refKey({ date: day.date, meal: k })) ?? null));
  const training = dayT?.kind === "training";
  return {
    date: day.date,
    word: dayWord3(day.date, today),
    weekday: weekdayName(day.date),
    training,
    kindLabel: training ? t("meals.trainingDay") : t("meals.restDay"),
    targets: day.planned ? null : dayT,
    totals: sumNutrition(meals.flatMap((m) => m.totals ? [m.totals] : [])),
    meals,
    arrangement: training ? t("meals.arrangementTraining") : t("meals.arrangementRest"),
    thaw: plan ? thawTonight(plan, day.date).map(thawLine) : [],
    day
  };
}
function weekSummary(plan, days) {
  const counted = days.filter((d) => !d.day.planned && d.meals.some((m) => m.totals));
  const avg = (f) => counted.length ? counted.reduce((s, d) => s + f(d.totals), 0) / counted.length : 0;
  return {
    averageKcal: avg((n) => n.kcal),
    averageProtein: avg((n) => n.protein),
    fishMeals: fishMeals(plan),
    madeMeals: plan.days.reduce((s, d) => s + MEAL_KEYS.filter((k) => d[k].mode === "make").length, 0)
  };
}
function mealsView(state, today, region) {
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
    exhausted: planExhausted(plan, today)
  };
}
function shoppingNote(item) {
  if (item.pack)
    return packNote(item, item.pack);
  return item.freezeOnArrival ? t("meals.shoppingNoteFreeze", { keeps: keepsLabel(item.keeps) }) : keepsLabel(item.keeps);
}
function packNote(item, pack) {
  const head2 = pack.frozen ? t("meals.pack.keepFrozen") : item.freezeOnArrival ? t("meals.pack.freeze") : keepsLabel(pack.onHand && pack.have === undefined ? "pantry" : item.keeps);
  if (!pack.leftover)
    return head2;
  return `${head2} · ${t("meals.pack.leftover", { grams: pack.leftover.grams, weekday: weekdayName(pack.leftover.useBy) })}`;
}

// src/cooking/ops.ts
var ok = (data, text) => ({ ok: true, data, text });
var fail = (data, text) => ({ ok: false, data, text });
function isSessionPrepped(rec, sessionId, isFirst) {
  return Boolean(rec.preppedBySession?.[sessionId] ?? (isFirst ? rec.preppedAt : undefined));
}
function getSessionPrepRun(rec, sessionId, isFirst) {
  if (!rec)
    return;
  return rec.prepRuns?.[sessionId] ?? (isFirst ? rec.prepRun : undefined);
}
function libraryContextProfile(ctx) {
  if (ctx.health)
    return toLegacyProfile(ctx.health, ctx.prefs);
  return {
    kitchen: ctx.prefs.kitchen.length ? ctx.prefs.kitchen : [...DEFAULT_KITCHEN],
    dislikes: ctx.prefs.dislikes,
    unavailable: ctx.prefs.unavailable,
    ...ctx.prefs.cookingOil ? { cookingOil: ctx.prefs.cookingOil } : {}
  };
}
var isZh = () => getLocale() === "zh-CN";
var foodLabel = (id) => {
  const f = foodById(id);
  return f ? shownName(f) : id;
};
var dishLabel = (d, fallback) => d ? isZh() ? d.name : d.nameEn : fallback;
var sauceLabel = (id) => {
  const s = sauceById(id);
  return s ? isZh() ? s.name : s.nameEn : id;
};
var partLabel = (part) => isZh() ? translate(getLocale(), `meals.draft.part.${part}`) : part;
var goalLabelText = (goal) => isZh() ? goal === "cut" ? "减脂" : goal === "gain" ? "增肌" : "维持" : goal;
var workLabelText = (work) => isZh() ? work === "sedentary" ? "久坐" : work === "standing" ? "站立" : "体力劳动" : work;
var trainTimeLabelText = (time) => isZh() ? time === "morning" ? "早晨" : time === "midday" ? "中午" : time === "evening" ? "晚上" : "无" : time;
var inventoryPlaceLabel = (place) => isZh() ? place === "freezer" ? "冷冻" : place === "fridge" ? "冷藏" : "常温干货与调味" : place === "freezer" ? "Freezer" : place === "fridge" ? "Fridge" : "Pantry";
var effortLabelText = (effort) => isZh() ? effort === "simple" ? "简易" : "家常" : effort;
var formatWeightLogZh = (log) => {
  if (log.length === 0)
    return null;
  const latest = log[log.length - 1];
  if (log.length === 1)
    return `${latest.kg.toFixed(1)} kg（${latest.date}）`;
  const recent = log.slice(-7);
  const avg = recent.reduce((s, e) => s + e.kg, 0) / recent.length;
  const diff = latest.kg - avg;
  const sign = diff >= 0 ? "+" : "";
  return `${latest.kg.toFixed(1)} kg（${latest.date}，近 ${recent.length} 次均值 ${avg.toFixed(1)} kg，${sign}${diff.toFixed(1)} kg）`;
};
var equipLabel = (eq) => {
  if (!isZh())
    return eq;
  if (eq === "thermometer")
    return "温度计";
  const tr = translate(getLocale(), `meals.equipment.${eq}`);
  return tr.startsWith("meals.equipment.") ? eq : tr;
};
function targetsArithmetic(targets) {
  const bmr = Math.round(targets.bmr);
  const tdee = Math.round(targets.tdeeAverage);
  const week = Math.round(targets.weekAverageKcal);
  const method = targets.bmrFormula === "cunningham" ? "Cunningham" : "Mifflin-St Jeor";
  const pFloor = Math.round(0.9 * targets.protein);
  const pCap = Number.isFinite(targets.proteinCap) ? Math.round(targets.proteinCap) : Math.round(targets.protein * 1.32);
  const trFatFloor = Math.round(targets.training.fatFloor);
  const trCarbFloor = Math.round(targets.training.carbFloor);
  const rsFatFloor = Math.round(targets.rest.fatFloor);
  const rsCarbFloor = Math.round(targets.rest.carbFloor);
  if (isZh()) {
    return `基础代谢 ${bmr}（${method}）→ TDEE ${tdee} → 日均目标 ${week} kcal
` + `  训练日：${targets.training.kcal} kcal | 蛋白质 ${targets.training.protein}g（下限 ${pFloor}g，上限 ${pCap}g）| 脂肪参考 ${targets.training.fat}g（下限 ${trFatFloor}g）| 碳水参考 ${targets.training.carbs}g（下限 ${trCarbFloor}g）
` + `  休息日：${targets.rest.kcal} kcal | 蛋白质 ${targets.rest.protein}g（下限 ${pFloor}g，上限 ${pCap}g）| 脂肪参考 ${targets.rest.fat}g（下限 ${rsFatFloor}g）| 碳水参考 ${targets.rest.carbs}g（下限 ${rsCarbFloor}g）
` + `  钠上限：≤ 2000 mg/天（软目标 ≤ 1800 mg）`;
  }
  return `BMR ${bmr} (${method}) -> TDEE ${tdee} -> target ${week} kcal/day avg
` + `  Training: ${targets.training.kcal} kcal | P ${targets.training.protein}g (floor ${pFloor}g, cap ${pCap}g) | F guide ${targets.training.fat}g (floor ${trFatFloor}g) | C guide ${targets.training.carbs}g (floor ${trCarbFloor}g)
` + `  Rest: ${targets.rest.kcal} kcal | P ${targets.rest.protein}g (floor ${pFloor}g, cap ${pCap}g) | F guide ${targets.rest.fat}g (floor ${rsFatFloor}g) | C guide ${targets.rest.carbs}g (floor ${rsCarbFloor}g)
` + `  Sodium limit: <= 2000 mg/day (soft target <= 1800 mg)`;
}
async function showProfile(root = dataDir()) {
  const ctx = await loadContext(root);
  if (!ctx.health) {
    return ok({ profile: null, prefs: ctx.prefs, targets: null, sodiumMaxMg: 2000 }, isZh() ? "尚未设置健康档案。请先设置性别、年龄、身高、体重、活动量、训练日、训练时间与目标。" : "No health profile set yet. Set sex, age, heightCm, weightKg, work, trainingDays, trainingTime, and goal first.");
  }
  const legacy = toLegacyProfile(ctx.health, ctx.prefs);
  const summary = ctx.targets ? targetsSummary(ctx.targets, legacy) : null;
  const trend = isZh() ? formatWeightLogZh(ctx.health.weightLog) : weightTrendText(ctx.health.weightLog);
  const lines2 = isZh() ? [
    `档案：${ctx.health.sex === "m" ? "男" : "女"}，${ctx.health.age}岁，${ctx.health.heightCm}cm，${ctx.health.weightKg}kg` + (ctx.health.bodyFatPct !== undefined ? `，体脂 ${ctx.health.bodyFatPct}%` : "") + (ctx.health.waistCm !== undefined ? `，腰围 ${ctx.health.waistCm}cm` : ""),
    `目标：${goalLabelText(ctx.health.goal)} | 活动：${workLabelText(ctx.health.work)} | 训练日：${ctx.health.trainingDays.length ? ctx.health.trainingDays.join(",") : "无"}（${trainTimeLabelText(ctx.health.trainingTime)}）`,
    ...trend ? [`体重记录：${trend}`] : [],
    `烹饪：${ctx.prefs.people} 人，难度=${effortLabelText(ctx.prefs.effort)}，餐盒=${ctx.prefs.boxes ? "是" : "否"}，灶眼=${ctx.prefs.burners}，地区=${ctx.prefs.region}`,
    `厨具：${ctx.prefs.kitchen.map(equipLabel).join("、")}`,
    ...ctx.prefs.cookingOil ? [`烹饪油：${foodLabel(ctx.prefs.cookingOil)}`] : [],
    ...ctx.prefs.preferredStaples?.length ? [`偏好主食：${ctx.prefs.preferredStaples.join("、")}`] : [],
    ...ctx.prefs.dislikes.length ? [`忌口：${ctx.prefs.dislikes.join("、")}`] : [],
    ...ctx.prefs.unavailable.length ? [`买不到：${ctx.prefs.unavailable.join("、")}`] : [],
    ...ctx.prefs.cookSlots.length ? [`备餐时段：${ctx.prefs.cookSlots.map((s) => `第${s.weekday}天 ${partLabel(s.part)}`).join("，")}`] : [],
    ...ctx.targets ? [`营养目标：${targetsArithmetic(ctx.targets)}`] : [],
    ...summary?.warning ? [`提示：${summary.warning}`] : []
  ] : [
    `Profile: ${ctx.health.sex === "m" ? "Male" : "Female"}, ${ctx.health.age}y, ${ctx.health.heightCm}cm, ${ctx.health.weightKg}kg` + (ctx.health.bodyFatPct !== undefined ? `, ${ctx.health.bodyFatPct}% BF` : "") + (ctx.health.waistCm !== undefined ? `, waist ${ctx.health.waistCm}cm` : ""),
    `Goal: ${ctx.health.goal} | Work: ${ctx.health.work} | Training days: ${ctx.health.trainingDays.length ? ctx.health.trainingDays.join(",") : "none"} (${ctx.health.trainingTime})`,
    ...trend ? [`Weight log: ${trend}`] : [],
    `Cooking: ${ctx.prefs.people} ${ctx.prefs.people === 1 ? "person" : "people"}, effort=${ctx.prefs.effort}, boxes=${ctx.prefs.boxes}, burners=${ctx.prefs.burners}, region=${ctx.prefs.region}`,
    `Kitchen: ${ctx.prefs.kitchen.join(", ")}`,
    ...ctx.prefs.cookingOil ? [`Cooking oil: ${ctx.prefs.cookingOil}`] : [],
    ...ctx.prefs.preferredStaples?.length ? [`Preferred staples: ${ctx.prefs.preferredStaples.join(", ")}`] : [],
    ...ctx.prefs.dislikes.length ? [`Dislikes: ${ctx.prefs.dislikes.join(", ")}`] : [],
    ...ctx.prefs.unavailable.length ? [`Unavailable: ${ctx.prefs.unavailable.join(", ")}`] : [],
    ...ctx.prefs.cookSlots.length ? [`Cook slots: ${ctx.prefs.cookSlots.map((s) => `day${s.weekday} ${s.part}`).join(", ")}`] : [],
    ...ctx.targets ? [`Targets: ${targetsArithmetic(ctx.targets)}`] : [],
    ...summary?.warning ? [`Note: ${summary.warning}`] : []
  ];
  return ok({ health: ctx.health, prefs: ctx.prefs, targets: ctx.targets, summary, sodiumMaxMg: 2000 }, lines2.join(`
`));
}
function normalizeWork(raw) {
  if (raw === "sedentary" || raw === "sit")
    return "sedentary";
  if (raw === "standing" || raw === "stand")
    return "standing";
  if (raw === "physical" || raw === "labor")
    return "physical";
  return;
}
function normalizeGoal(raw) {
  if (raw === "cut" || raw === "gain")
    return raw;
  if (raw === "maintain" || raw === "steady")
    return "maintain";
  return;
}
function readCookingOilInput(raw) {
  const w = String(raw ?? "").trim();
  if (!w)
    return null;
  if (/^(none|default)$/i.test(w))
    return "none";
  const f = foodById(w) ?? findFood(w);
  return f && isCookingOil(f.id) ? f.id : null;
}
function resolveKitchenList(items3) {
  const out = [];
  const unknown = [];
  const validEquip = new Set([
    "stove",
    "microwave",
    "rice_cooker",
    "pressure_cooker",
    "steamer",
    "soy_milk_maker",
    "oven",
    "air_fryer",
    "slow_cooker",
    "kettle",
    "toaster",
    "thermometer"
  ]);
  for (const raw of items3) {
    const trimmed = raw.trim();
    if (!trimmed)
      continue;
    if (validEquip.has(trimmed)) {
      if (!out.includes(trimmed))
        out.push(trimmed);
      continue;
    }
    const mapped = equipmentNamed(trimmed);
    if (mapped.length > 0) {
      for (const m of mapped)
        if (!out.includes(m))
          out.push(m);
    } else if (/thermometer/i.test(trimmed)) {
      if (!out.includes("thermometer"))
        out.push("thermometer");
    } else {
      unknown.push(trimmed);
    }
  }
  return { kitchen: out, unknown };
}
async function updateProfile(patch, root = dataDir(), now = Date.now()) {
  const ctx = await loadContext(root, now);
  const warnings = [];
  const prevHealth = ctx.health ?? {
    sex: "m",
    age: 30,
    heightCm: 175,
    weightKg: 70,
    work: "sedentary",
    trainingDays: [1, 3, 5],
    trainingTime: "evening",
    goal: "maintain",
    weightLog: [],
    updatedAt: new Date(now).toISOString()
  };
  let healthTouched = false;
  const nextHealth = { ...prevHealth, updatedAt: new Date(now).toISOString() };
  if (patch.sex === "m" || patch.sex === "f") {
    nextHealth.sex = patch.sex;
    healthTouched = true;
  }
  if (typeof patch.age === "number" && patch.age >= 18 && patch.age <= 100) {
    nextHealth.age = Math.round(patch.age);
    healthTouched = true;
  } else if (typeof patch.age === "number" && patch.age < 18) {
    return fail({ error: "under_18" }, "Users under 18 should consult a physician or registered dietitian rather than using automated calorie targets.");
  }
  if (typeof patch.heightCm === "number" && patch.heightCm > 80 && patch.heightCm < 260) {
    nextHealth.heightCm = patch.heightCm;
    healthTouched = true;
  }
  if (typeof patch.weightKg === "number" && patch.weightKg > 25 && patch.weightKg < 400) {
    nextHealth.weightKg = patch.weightKg;
    nextHealth.weightLog = appendWeightEntry(prevHealth.weightLog, patch.weightKg, ctx.today);
    healthTouched = true;
  }
  if (typeof patch.bodyFatPct === "number" && patch.bodyFatPct > 2 && patch.bodyFatPct < 70) {
    nextHealth.bodyFatPct = patch.bodyFatPct;
    healthTouched = true;
  }
  if (typeof patch.waistCm === "number" && patch.waistCm > 40 && patch.waistCm < 250) {
    nextHealth.waistCm = patch.waistCm;
    healthTouched = true;
  }
  const w = normalizeWork(patch.work);
  if (w) {
    nextHealth.work = w;
    healthTouched = true;
  }
  const g3 = normalizeGoal(patch.goal);
  if (g3) {
    nextHealth.goal = g3;
    healthTouched = true;
  }
  if (Array.isArray(patch.trainingDays)) {
    nextHealth.trainingDays = [...new Set(patch.trainingDays.map((d) => Math.round(Number(d))))].filter((d) => d >= 1 && d <= 7).sort((a, b) => a - b);
    healthTouched = true;
  }
  if (patch.trainingTime === "morning" || patch.trainingTime === "midday" || patch.trainingTime === "evening" || patch.trainingTime === "none") {
    nextHealth.trainingTime = patch.trainingTime;
    healthTouched = true;
  }
  const nextPrefs = { ...ctx.prefs, updatedAt: new Date(now).toISOString() };
  if (typeof patch.people === "number" && patch.people >= 1 && patch.people <= 20) {
    nextPrefs.people = Math.round(patch.people);
  }
  if (typeof patch.burners === "number" && patch.burners >= 1 && patch.burners <= 10) {
    nextPrefs.burners = Math.round(patch.burners);
  }
  if (typeof patch.boxes === "boolean") {
    nextPrefs.boxes = patch.boxes;
  }
  if (patch.effort === "simple" || patch.effort === "homestyle") {
    nextPrefs.effort = patch.effort;
  }
  if (patch.region === "CN" || patch.region === "other") {
    nextPrefs.region = patch.region;
  }
  if (typeof patch.notes === "string") {
    nextPrefs.notes = patch.notes;
  }
  if (Array.isArray(patch.shops)) {
    nextPrefs.shops = patch.shops.map((s) => s.trim()).filter(Boolean);
  }
  if (Array.isArray(patch.kitchen)) {
    const resolved = resolveKitchenList(patch.kitchen);
    nextPrefs.kitchen = resolved.kitchen.length ? resolved.kitchen : ["stove", "microwave"];
    if (resolved.unknown.length)
      warnings.push(`Unrecognized equipment ignored: ${resolved.unknown.join(", ")}`);
  }
  if (Array.isArray(patch.cookSlots)) {
    nextPrefs.cookSlots = patch.cookSlots.filter((s) => Number.isInteger(s.weekday) && s.weekday >= 1 && s.weekday <= 7 && COOK_PARTS.includes(s.part));
  }
  if (Array.isArray(patch.dislikes)) {
    const kept = [];
    const unknown = [];
    for (const raw of patch.dislikes) {
      const word = raw.trim();
      if (!word || kept.includes(word))
        continue;
      if (dislikeKnown(word) || ctx.prefs.dislikes.includes(word))
        kept.push(word);
      else
        unknown.push(word);
    }
    nextPrefs.dislikes = kept;
    if (unknown.length)
      warnings.push(`Unknown dislikes not matched to any food/tag: ${unknown.join(", ")}`);
  }
  if (Array.isArray(patch.unavailable)) {
    const ids = [];
    const unknown = [];
    for (const raw of patch.unavailable) {
      const word = raw.trim();
      if (!word)
        continue;
      const f = foodById(word) ?? findFood(word);
      if (!f)
        unknown.push(word);
      else if (!ids.includes(f.id))
        ids.push(f.id);
    }
    nextPrefs.unavailable = ids;
    if (unknown.length)
      warnings.push(`Unknown unavailable foods ignored: ${unknown.join(", ")}`);
  }
  if (patch.cookingOil !== undefined) {
    const oil = readCookingOilInput(patch.cookingOil);
    if (oil === null) {
      warnings.push(`Unknown cooking oil "${patch.cookingOil}". Known: ${COOKING_OILS.join(", ")}, or "none".`);
    } else if (oil === "none") {
      delete nextPrefs.cookingOil;
    } else if (oilRefused(oil, nextPrefs.dislikes)) {
      warnings.push(`${oil} refused because dislikes exclude it or its source.`);
    } else {
      nextPrefs.cookingOil = oil;
    }
  }
  if (nextPrefs.cookingOil && oilRefused(nextPrefs.cookingOil, nextPrefs.dislikes)) {
    warnings.push(`Cleared cooking oil ${nextPrefs.cookingOil} due to updated dislikes.`);
    delete nextPrefs.cookingOil;
  }
  if (Array.isArray(patch.preferredStaples)) {
    const cleaned = [];
    for (const raw of patch.preferredStaples) {
      const w2 = raw.trim();
      if (!w2 || /^(none|clear|default)$/i.test(w2))
        continue;
      if (!cleaned.includes(w2))
        cleaned.push(w2);
    }
    if (cleaned.length)
      nextPrefs.preferredStaples = cleaned;
    else
      delete nextPrefs.preferredStaples;
  }
  if (!nextPrefs.consentedAt)
    nextPrefs.consentedAt = new Date(now).toISOString();
  applyRegionLocale(nextPrefs.region);
  if (!ctx.health && !healthTouched) {
    await saveCookingPrefs(nextPrefs, root);
    const lines3 = [
      isZh() ? "已保存烹饪偏好（尚未建立健康档案；请提供性别、年龄、身高、体重以计算营养目标）。" : "Saved cooking preferences (no health profile on file yet; provide sex, age, height, weight to set nutrition targets).",
      ...warnings
    ];
    return ok({ health: null, prefs: nextPrefs, targets: null, notes: warnings }, lines3.join(`
`));
  }
  if (healthTouched) {
    await saveProfilePair(nextHealth, nextPrefs, root);
  } else {
    await saveCookingPrefs(nextPrefs, root);
  }
  const charter = toCharter(nextHealth, nextPrefs);
  const targets = targetsOf(charter, nextPrefs.region);
  const legacy = charter.profile;
  const notes = [...warnings];
  if (ctx.draft && ctx.draft.phase === "proposed" && targets) {
    const beforeLib = planLibrary(ctx.charter?.profile ?? legacy);
    const nextLib = planLibrary(legacy);
    if (ctx.draft.mode === "component") {
      const filled = fillComponentDraft(ctx.draft.draft, {
        profile: legacy,
        targets: planDayTargets(targets, legacy, ctx.draft.startDate, ctx.draft.draft.days.length),
        startWeekday: isoWeekday(ctx.draft.startDate),
        people: legacy.people,
        library: nextLib
      });
      if (!filled.problems.length && filled.plan) {
        await saveDraftFile({
          ...ctx.draft,
          version: ctx.draft.version + 1,
          previous: ctx.draft.draft,
          draft: filled.draft,
          updatedAt: now
        }, root);
        notes.push(isZh() ? `待确认组件草稿已更新为 v${ctx.draft.version + 1}。` : `Pending component draft updated to v${ctx.draft.version + 1}.`);
      } else {
        notes.push(isZh() ? `待确认组件草稿在新档案下存在问题：${filled.problems.map((p) => p.message).join("；")}` : `Pending component draft has issues under new profile: ${filled.problems.map((p) => p.message).join("; ")}`);
      }
    } else {
      const r = redraft(ctx.draft.draft, ctx.draft.picks, draftContext(legacy, targets, ctx.draft.startDate, ctx.draft.draft.days.length, nextLib), beforeLib);
      if (r.kind === "redrafted") {
        await saveDraftFile({
          ...ctx.draft,
          version: ctx.draft.version + 1,
          previous: ctx.draft.draft,
          draft: r.result.draft,
          updatedAt: now
        }, root);
        notes.push(isZh() ? `待确认草稿已更新为 v${ctx.draft.version + 1}（调整了 ${r.changes.length} 餐）。` : `Pending draft updated to v${ctx.draft.version + 1} (${r.changes.length} meal change(s)).`);
      } else if (r.kind === "stuck") {
        notes.push(isZh() ? `待确认草稿保持不变；仍受影响的餐次：${r.held.map((h) => `第 ${h.day} 天 ${h.slot}（${h.food}）`).join("、")}。` : `Pending draft kept unchanged; meals still affected: ${r.held.map((h) => `day ${h.day} ${h.slot} (${h.food})`).join(", ")}.`);
      }
    }
  }
  if (ctx.planFile.plan && targets) {
    const plan = ctx.planFile.plan;
    const beforeLib = planLibrary(ctx.charter?.profile ?? legacy);
    const nextLib = planLibrary(legacy);
    let updatedPlan = null;
    let updatedShopping = null;
    if (plan.planner?.mode === "component") {
      const rec = plan.planner;
      const filled = fillComponentDraft(parseComponentDraft(rec.draft), {
        profile: legacy,
        targets: planDayTargets(targets, legacy, rec.start, parseComponentDraft(rec.draft).days.length),
        startWeekday: isoWeekday(rec.start),
        people: legacy.people,
        library: nextLib
      });
      if (!hardComponentProblems(filled.problems).length && filled.plan) {
        const solved = filled.plan;
        const devices = [...kitchenOf(legacy)].sort();
        const burners = kitchenFor(legacy).burners;
        const people = legacy.people ?? 1;
        const nextPrepSteps = { ...ctx.planFile.prepSteps };
        const sortedSessions = sortSessions(filled.draft.sessions);
        const nextKeyBySession = {};
        if (sortedSessions.length && filled.draft.batches.length) {
          for (let i = 0;i < sortedSessions.length; i++) {
            const session = sortedSessions[i];
            const isFirst = i === 0;
            const sessionPrepped = isSessionPrepped(rec, session.id, isFirst);
            const activeSolved = sessionPrepped ? solved : madeOnlyComponentPlan(solved, plan, rec.start);
            const activeDraft = sessionPrepped ? filled.draft : madeOnlyComponentDraft(filled.draft, plan, rec.start);
            if (!activeDraft.batches.some((b) => b.session === session.id))
              continue;
            const sKey = computeComponentPrepKey(activeSolved, activeDraft, session.id, devices, burners, people);
            nextKeyBySession[session.id] = sKey;
            const rawSteps = defaultComponentPrepSteps(activeDraft, activeSolved, devices, people, session.id, burners);
            if (rawSteps.length) {
              const scheduled = schedule(rawSteps, { burners });
              nextPrepSteps[sKey] = renumber(rawSteps, scheduled.order);
            }
          }
        }
        const firstSessionId = sortedSessions[0]?.id;
        const nextPrepRuns = {};
        for (const [sid, run] of Object.entries(rec.prepRuns ?? {})) {
          if (nextKeyBySession[sid] && run.key === nextKeyBySession[sid])
            nextPrepRuns[sid] = run;
        }
        if (rec.prepRun && firstSessionId && !nextPrepRuns[firstSessionId] && nextKeyBySession[firstSessionId] && rec.prepRun.key === nextKeyBySession[firstSessionId]) {
          nextPrepRuns[firstSessionId] = rec.prepRun;
        }
        const keepLegacyRun = Boolean(rec.prepRun && firstSessionId && nextKeyBySession[firstSessionId] && rec.prepRun.key === nextKeyBySession[firstSessionId]);
        updatedPlan = {
          ...resolveComponentWeek(plan, legacy, targets, { draft: filled.draft, lib: nextLib, solved }),
          planner: {
            mode: "component",
            start: rec.start,
            draft: filled.draft,
            picks: rec.picks,
            ...rec.preppedAt ? { preppedAt: rec.preppedAt } : {},
            ...rec.preppedBySession && Object.keys(rec.preppedBySession).length ? { preppedBySession: { ...rec.preppedBySession } } : {},
            ...keepLegacyRun ? { prepRun: rec.prepRun } : {},
            ...Object.keys(nextPrepRuns).length ? { prepRuns: nextPrepRuns } : {}
          },
          revision: plan.revision + 1
        };
        updatedShopping = reconcileShoppingList(ctx.planFile.shopping, componentShoppingList(solved, filled.draft, updatedPlan, people, ctx.planFile.shopping.have));
        await savePlanFile({ ...ctx.planFile, plan: updatedPlan, shopping: updatedShopping, prepSteps: nextPrepSteps }, root, "profile-update");
        updatedPlan = null;
        updatedShopping = null;
        notes.push(isZh() ? "当前组件计划已按新档案自动更新并重算。" : "Active component plan updated and re-solved for updated profile.");
      } else {
        notes.push(isZh() ? `当前组件计划无法自动更新：${filled.problems.map((p) => p.message).join("；")}` : `Active component plan could not auto-update: ${filled.problems.map((p) => p.message).join("; ")}`);
      }
    } else if (plan.planner) {
      const rec = plan.planner;
      const draft = parseDraft(rec.draft);
      const r = redraft(draft, rec.picks ? parseDraft(rec.picks) : undefined, draftContext(legacy, targets, rec.start, draft.days.length, nextLib), beforeLib);
      if (r.kind === "redrafted" && r.result.plan) {
        const solved = r.result.plan;
        const days = resolvePlannerWeek(plan, legacy, targets, { draft: r.result.draft, lib: nextLib, solved });
        updatedPlan = {
          ...days,
          planner: { start: rec.start, draft: r.result.draft, picks: rec.picks },
          revision: plan.revision + 1
        };
        updatedShopping = reconcileShoppingList(ctx.planFile.shopping, plannerShoppingList(solved, r.result.draft, updatedPlan, legacy.people, ctx.planFile.shopping.have));
        notes.push(isZh() ? `当前计划已按新约束自动重拟（调整了 ${r.changes.length} 处）。` : `Active plan re-drafted for updated constraints (${r.changes.length} change(s)).`);
      } else if (r.kind === "stuck") {
        notes.push(isZh() ? `当前计划无法自动替换：${r.held.map((h) => `${addDays(rec.start, h.day - 1)} ${h.slot}（${h.food}）`).join("、")}。` : `Active plan could not auto-replace: ${r.held.map((h) => `${addDays(rec.start, h.day - 1)} ${h.slot} (${h.food})`).join(", ")}.`);
      } else {
        const checked = checkPlannerRecord(plan, legacy, targets);
        const again = plannerSolveOf(checked);
        if (again) {
          updatedPlan = { ...resolvePlannerWeek(plan, legacy, targets, again), revision: plan.revision + 1 };
          updatedShopping = reconcileShoppingList(ctx.planFile.shopping, plannerShoppingList(again.solved, again.draft, updatedPlan, legacy.people, ctx.planFile.shopping.have));
          notes.push(isZh() ? "当前计划份量与采买清单已按新目标重新计算。" : "Active plan portions and shopping list re-solved against new targets.");
        }
      }
    }
    if (updatedPlan && updatedShopping) {
      await savePlanFile({ ...ctx.planFile, plan: updatedPlan, shopping: updatedShopping }, root, "profile-update");
    }
  }
  const lines2 = isZh() ? [
    `已保存档案（${nextHealth.sex === "m" ? "男" : "女"}，${nextHealth.age}岁，${nextHealth.heightCm}cm，${nextHealth.weightKg}kg，目标=${goalLabelText(nextHealth.goal)}）。`,
    ...targets ? [`营养目标：${targetsArithmetic(targets)}`] : [],
    ...notes
  ] : [
    `Saved profile (${nextHealth.sex === "m" ? "Male" : "Female"}, ${nextHealth.age}y, ${nextHealth.heightCm}cm, ${nextHealth.weightKg}kg, goal=${nextHealth.goal}).`,
    ...targets ? [`Targets: ${targetsArithmetic(targets)}`] : [],
    ...notes
  ];
  return ok({ health: nextHealth, prefs: nextPrefs, targets, notes }, lines2.join(`
`));
}
async function logWeight(kg, note, root = dataDir(), now = Date.now()) {
  if (!Number.isFinite(kg) || kg <= 25 || kg >= 400) {
    return fail({ error: "invalid_weight" }, "Weight must be between 25 and 400 kg.");
  }
  const ctx = await loadContext(root, now);
  if (!ctx.health) {
    return fail({ error: "no_profile" }, "Set your baseline profile first with `health-partner profile set`.");
  }
  const nextHealth = {
    ...ctx.health,
    weightKg: kg,
    weightLog: appendWeightEntry(ctx.health.weightLog, kg, ctx.today, note),
    updatedAt: new Date(now).toISOString()
  };
  await saveHealthProfile(nextHealth, root);
  const res = await updateProfile({ weightKg: kg }, root, now);
  const trend = weightTrendText(nextHealth.weightLog);
  return ok({ ...res.data, trend }, `Logged weight: ${trend ?? `${kg} kg`}.
${res.text}`);
}
function inventoryGramsMap(inv) {
  const out = {};
  for (const item of Object.values(inv.items)) {
    if (item.grams > 0)
      out[item.foodId] = item.grams;
  }
  return out;
}
function estimatedInventoryNote(inv, foodIds) {
  const est = Object.values(inv.items).filter((item) => item.grams > 0 && item.source === "estimated" && (!foodIds || foodIds.has(item.foodId)));
  if (!est.length)
    return null;
  const zh4 = isZh();
  const names = est.map((i) => `${foodLabel(i.foodId)}（~${i.grams}g）`);
  const namesEn = est.map((i) => `${foodLabel(i.foodId)} (~${i.grams}g)`);
  return zh4 ? `估算库存提示：以下食材克数为估算值（建议按实称重更新）：${names.join("、")}。` : `Estimated inventory note: quantities below are estimated (update with measured grams if known): ${namesEn.join(", ")}.`;
}
async function searchFoods(query, root = dataDir()) {
  const ctx = await loadContext(root);
  const q = query.trim().toLowerCase();
  const dislikes = ctx.prefs.dislikes;
  const matches = FOODS.filter((f) => {
    if (!q)
      return true;
    return f.id.toLowerCase().includes(q) || f.en.toLowerCase().includes(q) || f.zh.toLowerCase().includes(q) || f.aliases.some((a) => a.toLowerCase().includes(q)) || f.tags.some((tag2) => tag2.toLowerCase().includes(q));
  }).slice(0, 40);
  const lines2 = matches.map((f) => {
    const allowed = foodAllowed(f, dislikes) ? "" : " [DISLIKED]";
    const pack = f.pack ? ` pack=${f.pack.grams}g (${f.pack.kind}, open ${f.pack.openDays}d)` : "";
    const swap = f.swapGroup ? ` swap=${f.swapGroup}` : "";
    return `${f.id} | ${f.en} (${f.zh}) | ${f.kcal} kcal, P ${f.protein}g, Na ${f.sodium ?? 0}mg /100g${pack}${swap}${allowed}`;
  });
  return ok({ count: matches.length, foods: matches }, matches.length ? lines2.join(`
`) : `No built-in foods matched "${query}". Try \`cooking usda search "${query}"\` for the full USDA corpus.`);
}
function resolveBuiltInFood(query) {
  const q = query.trim();
  if (!q)
    return null;
  const exact = builtInFoodById(q) ?? builtInFoodById(q.toLowerCase().replace(/[\s-]+/g, "_"));
  if (exact)
    return exact;
  const candidates2 = findFoodCandidates(q).filter((c) => Boolean(builtInFoodById(c.id)));
  return candidates2[0] ? builtInFoodById(candidates2[0].id) ?? null : null;
}
async function overrideFoodNutrition(query, patch, root = dataDir(), now = Date.now()) {
  await loadContext(root, now);
  const zh4 = isZh();
  const food = resolveBuiltInFood(query);
  if (!food) {
    return fail({ error: "unknown_food" }, zh4 ? `无法将“${query}”匹配到内置食材。` : `Could not match "${query}" to a built-in food.`);
  }
  const numericChecks = [
    ["kcal", patch.kcal],
    ["kj", patch.kj],
    ["protein", patch.protein],
    ["fat", patch.fat],
    ["carbs", patch.carbs],
    ["sodium", patch.sodium]
  ];
  for (const [field, val] of numericChecks) {
    if (val !== undefined && (!Number.isFinite(val) || val < 0)) {
      return fail({ error: "invalid_nutrition", field }, zh4 ? `${field} 必须是非负数字。` : `${field} must be a non-negative number.`);
    }
  }
  const convertedFromKj = patch.kcal === undefined && patch.kj !== undefined;
  const resolvedKcal = convertedFromKj ? kjToKcal(patch.kj) : patch.kcal;
  const savePatch = {
    ...resolvedKcal !== undefined ? { kcal: resolvedKcal } : {},
    ...patch.protein !== undefined ? { protein: patch.protein } : {},
    ...patch.fat !== undefined ? { fat: patch.fat } : {},
    ...patch.carbs !== undefined ? { carbs: patch.carbs } : {},
    ...patch.sodium !== undefined ? { sodium: patch.sodium } : {},
    ...patch.note !== undefined ? { note: patch.note } : {}
  };
  if (Object.keys(savePatch).length === 0) {
    return fail({ error: "empty_patch" }, zh4 ? "请至少提供一项营养参数（--kcal/--kj/--protein/--fat/--carbs/--sodium/--note）。" : "Provide at least one nutrition field (--kcal/--kj/--protein/--fat/--carbs/--sodium/--note).");
  }
  const res = await saveFoodOverride(food.id, savePatch, root, now);
  if (!res.ok) {
    return fail({ error: "save_failed", problems: res.problems }, res.problems.join(`
`));
  }
  const ov = res.override;
  const parts = [];
  if (ov.kcal !== undefined)
    parts.push(`${ov.kcal} kcal${convertedFromKj ? ` (from ${patch.kj} kJ)` : ""}`);
  if (ov.protein !== undefined)
    parts.push(`P ${ov.protein}g`);
  if (ov.fat !== undefined)
    parts.push(`F ${ov.fat}g`);
  if (ov.carbs !== undefined)
    parts.push(`C ${ov.carbs}g`);
  if (ov.sodium !== undefined)
    parts.push(`Na ${ov.sodium}mg`);
  if (ov.note)
    parts.push(ov.note);
  const label = shownName(food);
  const text = zh4 ? `已覆盖食材营养标签（每 100g）：${label} (${food.id}) — ${parts.join("，")}` : `Saved food label override (per 100g): ${label} (${food.id}) — ${parts.join(", ")}`;
  return ok({ foodId: food.id, override: ov, convertedFromKj }, text);
}
async function listFoodOverrides(root = dataDir()) {
  await loadContext(root);
  const zh4 = isZh();
  const file = await loadFoodOverrides(root);
  const entries = Object.values(file.overrides).sort((a, b) => a.foodId.localeCompare(b.foodId));
  if (!entries.length) {
    return ok({ count: 0, overrides: file.overrides }, zh4 ? "当前没有自定义食材营养标签覆盖。" : "No food label overrides on file.");
  }
  const lines2 = entries.map((ov) => {
    const food = builtInFoodById(ov.foodId);
    const label = food ? shownName(food) : ov.foodId;
    const parts = [];
    if (ov.kcal !== undefined)
      parts.push(`${ov.kcal} kcal`);
    if (ov.protein !== undefined)
      parts.push(`P ${ov.protein}g`);
    if (ov.fat !== undefined)
      parts.push(`F ${ov.fat}g`);
    if (ov.carbs !== undefined)
      parts.push(`C ${ov.carbs}g`);
    if (ov.sodium !== undefined)
      parts.push(`Na ${ov.sodium}mg`);
    const note = ov.note ? ` [${ov.note}]` : "";
    return `- ${ov.foodId} (${label}): ${parts.join(", ") || "(note only)"}${note}`;
  });
  return ok({ count: entries.length, overrides: file.overrides }, lines2.join(`
`));
}
async function clearFoodOverride(query, root = dataDir()) {
  await loadContext(root);
  const zh4 = isZh();
  const resolved = resolveBuiltInFood(query);
  const foodId = resolved?.id ?? query.trim();
  const res = await deleteFoodOverride(foodId, root);
  if (!res.ok) {
    return fail({ error: "not_found", problems: res.problems }, res.problems.join(`
`));
  }
  return ok({ foodId, removed: res.removed }, zh4 ? `已清除食材营养标签覆盖：${foodLabel(foodId)} (${foodId})。` : `Cleared food label override: ${foodLabel(foodId)} (${foodId}).`);
}
function historyBadge(dishId, history, today) {
  const badges = [];
  const rating = history.ratings[dishId];
  if (rating)
    badges.push(rating.vote === "up" ? "liked" : "avoid");
  const last = [...history.recent].reverse().find((e) => e.dishId === dishId);
  if (last) {
    const ago = daysBetween(last.date, today);
    if (ago !== null && ago >= 0 && ago <= 14) {
      badges.push(ago === 0 ? "eaten today" : `eaten ${ago}d ago`);
    }
  }
  return badges.length ? ` {${badges.join(", ")}}` : "";
}
async function listDishes(opts = {}, root = dataDir()) {
  const ctx = await loadContext(root);
  const lib = planLibrary(libraryContextProfile(ctx));
  const q = opts.query?.trim().toLowerCase() ?? "";
  const dishes = lib.all().filter((d) => {
    if (!opts.all && !d.equipment.every((e) => lib.kitchen.has(e)))
      return false;
    if (opts.role && d.role !== opts.role)
      return false;
    if (opts.cuisine && d.cuisine.toLowerCase() !== opts.cuisine.toLowerCase())
      return false;
    if (q) {
      const hay = `${d.id} ${d.nameEn} ${d.name} ${d.cuisine} ${d.summaryEn}`.toLowerCase();
      if (!hay.includes(q))
        return false;
    }
    return true;
  });
  const lines2 = libraryListing(lib, dishes);
  const byLine = lines2.map((line2) => {
    const id = line2.startsWith("- ") ? line2.slice(2).split(" ")[0] ?? "" : "";
    const badge = id ? historyBadge(id, ctx.history, ctx.today) : "";
    return badge ? `${line2}${badge}` : line2;
  });
  return ok({
    count: dishes.length,
    dishes: dishes.map((d) => ({
      id: d.id,
      nameEn: d.nameEn,
      name: d.name,
      role: d.role,
      prep: d.prep,
      cuisine: d.cuisine,
      equipment: d.equipment,
      activeMin: d.activeMin,
      ways: d.ways?.map((w, i) => ({ way: i + 1, nameEn: w.nameEn, staple: w.staple })),
      rating: ctx.history.ratings[d.id] ?? null
    }))
  }, byLine.length ? byLine.join(`
`) : "No dishes matched those filters for your current kitchen and dislikes.");
}
async function showDish(id, root = dataDir()) {
  const ctx = await loadContext(root);
  const lib = planLibrary(libraryContextProfile(ctx));
  const dish2 = lib.dish(id);
  if (!dish2) {
    return fail({ error: "not_found" }, `No dish "${id}" in the library (or it is blocked by your current kitchen/dislikes).`);
  }
  const lines2 = [
    `${dish2.id}: ${dish2.nameEn} (${dish2.name}) [${dish2.role}, ${dish2.prep}, ${dish2.cuisine}]`,
    `Method: ${dish2.method} | Equipment: ${dish2.equipment.join(", ")} | Active: ${dish2.activeMin}m | Total: ${dish2.totalMin}m`,
    `Summary: ${dish2.summaryEn}`,
    "Ingredients (reference portion):",
    ...dish2.ingredients.map((i) => `  - ${i.food}: ${i.grams}g (${i.role}${i.ground ? ", ground fresh" : ""})`),
    ...dish2.ways?.length ? [
      "Ways:",
      ...dish2.ways.map((w, idx) => `  ${idx + 1}. ${w.nameEn} (staple: ${w.staple ?? "none"}, +${w.activeMin}m, addOns: ${w.addOns.map((a) => `${a.food} ${a.grams}g`).join(", ") || "none"})`)
    ] : [],
    ...dish2.staples.length ? [`Suggested staples: ${dish2.staples.join(", ")}`] : []
  ];
  return ok({ dish: dish2 }, lines2.join(`
`));
}
async function addUserDish(raw, root = dataDir(), now = Date.now()) {
  if (!isObject(raw))
    return fail({ error: "invalid_json" }, "Expected a JSON Dish object.");
  await loadContext(root, now);
  const res = await saveUserDish(raw, root, now);
  if (!res.ok) {
    return fail({ problems: res.problems }, `Dish rejected by intake check:
${res.problems.map((p) => `- ${p}`).join(`
`)}`);
  }
  return ok({ dish: res.dish }, `Saved custom dish "${res.dish.id}" (${res.dish.nameEn}).`);
}
async function removeUserDishById(id, root = dataDir()) {
  await loadContext(root);
  const res = await deleteUserDish(id, root);
  if (!res.ok)
    return fail({ problems: res.problems }, res.problems.join(`
`));
  return ok({ id }, `Removed custom dish "${id}".`);
}
async function rateDish(dishId, vote, note, root = dataDir(), now = Date.now()) {
  const ctx = await loadContext(root, now);
  const lib = planLibrary(libraryContextProfile(ctx));
  const dish2 = lib.stored(dishId);
  if (!dish2)
    return fail({ error: "not_found" }, `Unknown dish id "${dishId}".`);
  const next = {
    ...ctx.history,
    ratings: {
      ...ctx.history.ratings,
      [dishId]: {
        vote,
        updatedAt: new Date(now).toISOString(),
        ...note ? { note } : {}
      }
    }
  };
  await saveHistory(next, root);
  return ok({ dishId, rating: next.ratings[dishId] }, `Recorded ${vote === "up" ? "thumbs up" : "thumbs down"} for ${dish2.nameEn} (${dishId}).`);
}
function formatDraftText(draftFile, result, lib, changed) {
  const zh4 = isZh();
  const lines2 = [
    zh4 ? `草稿 v${draftFile.version}（${draftFile.phase === "applied" ? "已应用" : "待确认"}），${draftFile.startDate} 起（共 ${draftFile.draft.days.length} 天）：` : `Draft v${draftFile.version} (${draftFile.phase}) starting ${draftFile.startDate} (${draftFile.draft.days.length} day(s)):`
  ];
  const d = draftFile.draft;
  if (d.sessions.length) {
    for (const s of d.sessions) {
      const date = addDays(draftFile.startDate, s.day - 1);
      const pots = d.batches.filter((b) => b.session === s.id);
      const dishes = pots.flatMap((b) => lib.dish(b.dish) ?? []);
      const est = dishes.length ? prepMinutes(dishes) : { activeMin: 0, totalMin: 0 };
      if (zh4) {
        lines2.push(`备餐（${s.day === PREP_DAY ? `${date}，第 1 天前一天` : `第 ${s.day} 天（${date}）`}，${partLabel(s.part)}，动手约 ${est.activeMin} 分钟 / 总计约 ${est.totalMin} 分钟）：${pots.map((b) => `${b.id}=${dishLabel(lib.dish(b.dish), b.dish)}（${b.meals.length} 顿）`).join("；")}`);
      } else {
        lines2.push(`Prep (${s.day === PREP_DAY ? `${date}, day before Day 1` : `Day ${s.day} (${date})`}, ${s.part}, ~${est.activeMin}m active / ${est.totalMin}m total): ${pots.map((b) => `${b.id}=${lib.dish(b.dish)?.nameEn ?? b.dish} (${b.meals.length} meals)`).join("; ")}`);
      }
    }
  }
  if (d.prepDinner) {
    const m = d.prepDinner.main;
    const label = isBatchMain(m) ? (() => {
      const dish2 = lib.dish(d.batches.find((b) => b.id === m.batch)?.dish ?? "");
      const way2 = dish2?.ways?.[m.way - 1];
      return (way2 ? zh4 ? way2.name : way2.nameEn : undefined) ?? m.batch;
    })() : dishLabel(lib.dish(m.dish), m.dish);
    lines2.push(zh4 ? `备餐日晚餐（${addDays(draftFile.startDate, -1)}）：${label}` : `Prep-day dinner (${addDays(draftFile.startDate, -1)}): ${label}`);
  }
  d.days.forEach((day, idx) => {
    const date = addDays(draftFile.startDate, idx);
    const bf = dishLabel(lib.dish(day.breakfast), day.breakfast);
    const mealStr = (m) => {
      const main = m.main;
      const mainName2 = isBatchMain(main) ? (() => {
        const dish2 = lib.dish(d.batches.find((b) => b.id === main.batch)?.dish ?? "");
        const way2 = dish2?.ways?.[main.way - 1];
        return (way2 ? zh4 ? way2.name : way2.nameEn : undefined) ?? main.batch;
      })() : `${dishLabel(lib.dish(main.dish), main.dish)}${main.staple ? ` + ${foodById(main.staple) ? foodLabel(main.staple) : dishLabel(lib.dish(main.staple), main.staple)}` : ""}`;
      const sides = m.sides.map((sid) => dishLabel(lib.dish(sid), sid));
      return sides.length ? `${mainName2} + ${sides.join(zh4 ? "、" : ", ")}` : mainName2;
    };
    const fruit = day.fruit.map((f) => foodLabel(f)).join(zh4 ? "、" : ", ");
    const solvedDay = result.plan?.days[idx];
    const totals2 = solvedDay ? ` (${Math.round(solvedDay.totals.kcal)} kcal, ${Math.round(solvedDay.totals.protein)}g P, ${Math.round(solvedDay.totals.sodium)}mg Na)` : "";
    lines2.push(zh4 ? `第 ${idx + 1} 天（${date}）${totals2}：` : `Day ${idx + 1} (${date})${totals2}:`);
    lines2.push(zh4 ? `  早餐：${bf}` : `  Breakfast: ${bf}`);
    lines2.push(zh4 ? `  午餐：${mealStr(day.lunch)}` : `  Lunch: ${mealStr(day.lunch)}`);
    lines2.push(zh4 ? `  晚餐：${mealStr(day.dinner)}` : `  Dinner: ${mealStr(day.dinner)}`);
    if (fruit)
      lines2.push(zh4 ? `  水果：${fruit}` : `  Fruit: ${fruit}`);
  });
  if (changed.length)
    lines2.push(zh4 ? `自动调整：${changed.join("；")}` : `Auto-adjusted: ${changed.join("; ")}`);
  if (result.notes.length)
    lines2.push(zh4 ? `备注：${result.notes.join("；")}` : `Notes: ${result.notes.join("; ")}`);
  return lines2.join(`
`);
}
async function proposeDraft(raw, root = dataDir(), now = Date.now()) {
  const ctx = await loadContext(root, now);
  if (!ctx.health || !ctx.targets || !ctx.charter) {
    return fail({ error: "no_profile" }, "Set your health profile first before proposing a meal plan.");
  }
  if (!isObject(raw))
    return fail({ error: "invalid_json" }, "Draft payload must be a JSON object.");
  const offset = Math.min(6, Math.max(0, Math.round(Number(raw.start ?? 0)) || 0));
  const startDate = addDays(ctx.today, offset);
  const picks = parseDraft(raw);
  if (offset === 0 && picks.sessions.some((s) => s.day === PREP_DAY)) {
    return fail({ error: "prep_day_in_past" }, "Session is on day 0 (the day before Day 1), but start=0 means Day 1 is today. Pass start=1 to prep today and start eating tomorrow, or schedule the session on Day 1+.");
  }
  const profile = ctx.charter.profile;
  const lib = planLibrary(profile);
  const filled = fillDraft(picks, {
    profile,
    targets: planDayTargets(ctx.targets, profile, startDate, Math.min(MAX_PLAN_DAYS, Math.max(1, picks.days.length))),
    prepTarget: prepDayTargets(ctx.targets, profile, startDate),
    startWeekday: isoWeekday(startDate),
    people: profile.people,
    library: lib
  });
  if (filled.result.problems.length || !filled.result.plan) {
    return fail({ problems: filled.unfilled, maxDraftRounds: MAX_DRAFT_ROUNDS }, `Draft failed rules:
${filled.unfilled.map((u) => `- ${u}`).join(`
`)}`);
  }
  const waiting = ctx.draft && ctx.draft.phase === "proposed" && ctx.draft.mode !== "component" ? ctx.draft : null;
  const file = {
    mode: "dish",
    draftId: waiting?.draftId ?? String(now),
    version: waiting ? waiting.version + 1 : 1,
    startDate,
    draft: filled.result.draft,
    picks,
    ...waiting ? { previous: waiting.draft } : {},
    updatedAt: now,
    phase: "proposed"
  };
  await saveDraftFile(file, root);
  return ok({
    draft: file,
    revisionPicks: revisionPicks(file.draft, file.picks),
    changed: filled.changed,
    notes: filled.result.notes,
    totals: filled.result.plan.days.map((d) => d.totals)
  }, formatDraftText(file, filled.result, lib, filled.changed));
}
function formatComponentDraftText(draftFile, result, lib, extra) {
  const zh4 = isZh();
  const d = draftFile.draft;
  const includeBreakfast = draftIncludesMeal(d, "breakfast");
  const includeLunch = draftIncludesMeal(d, "lunch");
  const includeDinner = draftIncludesMeal(d, "dinner");
  const includeSnack = draftIncludesMeal(d, "snack");
  const isPartial = !includeBreakfast || !includeLunch || !includeDinner || !includeSnack;
  const kindLabel = (k) => k === "protein" ? "蛋白" : k === "staple" ? "主食" : "蔬菜";
  const lines2 = [
    zh4 ? `组件草稿 v${draftFile.version}（${draftFile.phase === "applied" ? "已应用" : "待确认"}），${draftFile.startDate} 起（共 ${d.days.length} 天）：` : `Component Draft v${draftFile.version} (${draftFile.phase}) starting ${draftFile.startDate} (${d.days.length} day(s)):`
  ];
  if (isPartial) {
    const includedLabels = ALL_COMPONENT_MEALS.filter((m) => draftIncludesMeal(d, m));
    lines2.push(zh4 ? `餐次范围：仅规划 ${includedLabels.join("、")}（不含未选餐次）` : `Meal scope: ${includedLabels.join(", ")} only (excluded slots omitted)`);
  }
  if (d.sessions.length) {
    for (const s of d.sessions) {
      const date = addDays(draftFile.startDate, s.day - 1);
      const bs = d.batches.filter((b) => b.session === s.id);
      if (zh4) {
        lines2.push(`备餐（${s.day === PREP_DAY ? `${date}，第 1 天前一天` : `第 ${s.day} 天（${date}）`}，${partLabel(s.part)}）：${bs.map((b) => `${b.id}=${foodLabel(b.food)} [${kindLabel(b.kind)}]（${b.meals.length} 顿）`).join("；")}`);
      } else {
        lines2.push(`Prep (${s.day === PREP_DAY ? `${date}, day before Day 1` : `Day ${s.day} (${date})`}, ${s.part}): ${bs.map((b) => `${b.id}=${foodById(b.food)?.en ?? b.food} [${b.kind}] (${b.meals.length} meals)`).join("; ")}`);
      }
    }
  }
  const refLabel = (ref) => {
    if (isBatchRef(ref)) {
      const b = d.batches.find((x) => x.id === ref.batch);
      return `[${ref.batch}] ${foodLabel(b?.food ?? ref.batch)}`;
    }
    return zh4 ? `${foodLabel(ref.food)}（现做）` : `${foodById(ref.food)?.en ?? ref.food} (fresh)`;
  };
  d.days.forEach((day, idx) => {
    const date = addDays(draftFile.startDate, idx);
    const bf = dishLabel(lib.dish(day.breakfast), day.breakfast);
    const plateStr = (p) => {
      const ps = p.proteins.map(refLabel).join(" + ");
      const st2 = p.staple ? refLabel(p.staple) : zh4 ? "无主食" : "no staple";
      const vs = p.vegs.map(refLabel).join(" + ");
      const sauce = sauceLabel(p.sauce);
      return zh4 ? `${ps} | ${st2} | ${vs} | 蘸汁：${sauce}` : `${ps} | ${st2} | ${vs} | dip: ${sauce}`;
    };
    const fruit = day.fruit.map((f) => foodLabel(f)).join(zh4 ? "、" : ", ");
    const solvedDay = result.plan?.days[idx];
    const totals2 = solvedDay ? ` (${Math.round(solvedDay.totals.kcal)} kcal, ${Math.round(solvedDay.totals.protein)}g P, ${Math.round(solvedDay.totals.fat)}g F, ${Math.round(solvedDay.totals.sodium)}mg Na)` : "";
    lines2.push(zh4 ? `第 ${idx + 1} 天（${date}）${totals2}：` : `Day ${idx + 1} (${date})${totals2}:`);
    if (includeBreakfast && day.breakfast) {
      lines2.push(zh4 ? `  早餐：${bf}` : `  Breakfast: ${bf}`);
    }
    if (includeLunch) {
      lines2.push(zh4 ? `  午餐：${plateStr(day.lunch)}` : `  Lunch: ${plateStr(day.lunch)}`);
    }
    if (includeDinner) {
      lines2.push(zh4 ? `  晚餐：${plateStr(day.dinner)}` : `  Dinner: ${plateStr(day.dinner)}`);
    }
    if (includeSnack && fruit) {
      lines2.push(zh4 ? `  水果：${fruit}` : `  Fruit: ${fruit}`);
    }
  });
  const allNotes = [...extra?.extraNotes ?? [], ...result.notes];
  if (allNotes.length) {
    lines2.push(zh4 ? `${isPartial ? "营养缺口/提示" : "备注"}：${allNotes.join("；")}` : `${isPartial ? "Gap / Notes" : "Notes"}: ${allNotes.join("; ")}`);
  }
  const advisoryWarnings = result.problems.filter((p) => p.severity === "warning").map((p) => p.message);
  if (advisoryWarnings.length) {
    lines2.push(zh4 ? `参考警告：${advisoryWarnings.join("；")}` : `Advisory warnings: ${advisoryWarnings.join("; ")}`);
  }
  if (extra?.rawWarnings?.length) {
    lines2.push(zh4 ? `库存保鲜提醒：${extra.rawWarnings.map((w) => w.message).join("；")}` : `Perishable inventory reminders: ${extra.rawWarnings.map((w) => w.message).join("; ")}`);
  }
  if (extra?.estimatedNote) {
    lines2.push(extra.estimatedNote);
  }
  return lines2.join(`
`);
}
async function listComponentSauces(root = dataDir()) {
  const ctx = await loadContext(root);
  const zh4 = isZh();
  const lib = planLibrary(libraryContextProfile(ctx));
  const sauces = allDippingSauces().map((s) => {
    const blocked = sauceBlocked(s, lib);
    const t2 = sauceTotals(s);
    const servingG = Math.round(s.lines.reduce((sum, l) => sum + l.grams, 0) * 10) / 10;
    return {
      id: s.id,
      name: s.name,
      nameEn: s.nameEn,
      note: s.note,
      noteEn: s.noteEn,
      custom: Boolean(s.custom),
      servingG,
      blocked,
      kcal: Math.round(t2.kcal),
      addedFatG: Math.round(t2.addedFat * 10) / 10,
      sodiumMg: Math.round(t2.sodium),
      lines: s.lines
    };
  });
  const allowed = sauces.filter((s) => !s.blocked);
  const lines2 = allowed.map((s) => {
    const tag2 = s.custom ? zh4 ? " [自建/外购]" : " [custom]" : "";
    return zh4 ? `- ${s.id}${tag2}: ${s.name} (${s.nameEn}) — 每份 ${s.servingG}g，${s.kcal} kcal，脂肪 ${s.addedFatG}g，钠 ${s.sodiumMg}mg | ${s.note}` : `- ${s.id}${tag2}: ${s.nameEn} (${s.name}) — ${s.servingG}g/serving, ${s.kcal} kcal, ${s.addedFatG}g fat, ${s.sodiumMg}mg Na | ${s.noteEn}`;
  });
  return ok({ sauces: allowed, all: sauces }, lines2.length ? lines2.join(`
`) : zh4 ? "没有与当前忌口兼容的蘸料。" : "No dipping sauces compatible with dislikes.");
}
async function addComponentSauce(input, root = dataDir(), now = Date.now()) {
  await loadContext(root, now);
  const zh4 = isZh();
  const name = input.name.trim();
  if (!name) {
    return fail({ error: "invalid_name" }, zh4 ? "蘸料名称不能为空。" : "Sauce name is required.");
  }
  const servingG = input.servingG ?? 15;
  if (!Number.isFinite(servingG) || servingG <= 0) {
    return fail({ error: "invalid_serving" }, zh4 ? "每份克数必须大于 0。" : "Serving size (g) must be > 0.");
  }
  const kcalRaw = input.kcal;
  const proteinRaw = input.protein ?? 0;
  const fatRaw = input.fat ?? 0;
  const carbsRaw = input.carbs ?? 0;
  const sodiumRaw = input.sodium;
  for (const [k, v] of Object.entries({ kcal: kcalRaw, protein: proteinRaw, fat: fatRaw, carbs: carbsRaw, sodium: sodiumRaw })) {
    if (!Number.isFinite(v) || v < 0) {
      return fail({ error: "invalid_nutrition", field: k }, zh4 ? `${k} 必须是非负数字。` : `${k} must be a non-negative number.`);
    }
  }
  const mult = input.perServing ? 100 / servingG : 1;
  const saved = await saveUserSauce({
    name,
    ...input.nameEn?.trim() ? { nameEn: input.nameEn.trim() } : {},
    ...input.id?.trim() ? { id: input.id.trim() } : {},
    servingG,
    per100g: {
      kcal: kcalRaw * mult,
      protein: proteinRaw * mult,
      fat: fatRaw * mult,
      carbs: carbsRaw * mult,
      sodium: sodiumRaw * mult
    },
    ...input.note?.trim() ? { note: input.note.trim() } : {}
  }, root, now);
  if (!saved.ok) {
    return fail({ error: "save_failed", problems: saved.problems }, saved.problems.join(`
`));
  }
  const sauce = saved.sauce;
  const foodId = customSauceFoodId(sauce.id);
  let inventoryGrams;
  if (input.haveGrams !== undefined && input.haveGrams !== false) {
    const g3 = typeof input.haveGrams === "number" && Number.isFinite(input.haveGrams) && input.haveGrams > 0 ? Math.round(input.haveGrams) : Math.max(100, Math.round(sauce.servingG * 10));
    await setInventoryItem(foodId, g3, { where: "pantry" }, root, now);
    inventoryGrams = g3;
  }
  const perServingKcal = Math.round(sauce.per100g.kcal * sauce.servingG / 100);
  const perServingFat = Math.round(sauce.per100g.fat * sauce.servingG / 100 * 10) / 10;
  const perServingSodium = Math.round(sauce.per100g.sodium * sauce.servingG / 100);
  const highSodium = perServingSodium > 600;
  const warning = highSodium ? zh4 ? "提示：这款蘸料含钠偏高，排餐时求解器会自动控量确保全天 ≤ 2000mg。" : "Heads-up: this dip is high in sodium; the solver will automatically scale it down to keep daily sodium <= 2000mg." : null;
  const lines2 = zh4 ? [
    `已保存自建/外购蘸料：${sauce.name}（id=${sauce.id}）`,
    `  每份 ${sauce.servingG}g：约 ${perServingKcal} kcal，脂肪 ${perServingFat}g，钠 ${perServingSodium}mg`,
    ...inventoryGrams !== undefined ? [`  已同步记入家庭库存：${inventoryGrams}g（常温干货与调味）`] : [],
    ...warning ? [`  ${warning}`] : []
  ] : [
    `Saved custom dipping sauce: ${sauce.nameEn} (id=${sauce.id})`,
    `  Per serving (${sauce.servingG}g): ~${perServingKcal} kcal, ${perServingFat}g fat, ${perServingSodium}mg Na`,
    ...inventoryGrams !== undefined ? [`  Recorded in home inventory: ${inventoryGrams}g (Pantry)`] : [],
    ...warning ? [`  ${warning}`] : []
  ];
  return ok({
    sauce,
    foodId,
    perServing: {
      servingG: sauce.servingG,
      kcal: perServingKcal,
      fat: perServingFat,
      sodiumMg: perServingSodium
    },
    ...inventoryGrams !== undefined ? { inventoryGrams } : {},
    ...warning ? { warning } : {}
  }, lines2.join(`
`));
}
async function removeComponentSauce(idOrName, root = dataDir()) {
  await loadContext(root);
  const zh4 = isZh();
  const res = await deleteUserSauce(idOrName, root);
  if (!res.ok) {
    return fail({ error: "not_found", problems: res.problems }, res.problems.join(`
`));
  }
  return ok({ removed: res.removed }, zh4 ? `已删除自建/外购蘸料：${res.removed.name}（${res.removed.id}）。` : `Removed custom dipping sauce: ${res.removed.nameEn} (${res.removed.id}).`);
}
async function listComponentFoods(opts = {}, root = dataDir()) {
  const ctx = await loadContext(root);
  const lib = planLibrary(libraryContextProfile(ctx));
  const kind = opts.kind === "protein" || opts.kind === "staple" || opts.kind === "veg" ? opts.kind : undefined;
  const rows = listCatalogFoods(lib, kind).filter((r) => opts.batchable === undefined ? true : r.batchable === opts.batchable);
  const items3 = rows.map((r) => {
    const route2 = pickMethodForFood(r.food.id, r.kind, lib.kitchen);
    return {
      id: r.food.id,
      kind: r.kind,
      batchable: r.batchable,
      estMinutes: route2.activeMin + route2.waitMin,
      zh: r.food.zh,
      en: r.food.en,
      kcal: r.food.kcal,
      protein: r.food.protein,
      wholeGrain: !!r.food.wholeGrain,
      deepColor: !!r.food.deepColor
    };
  });
  const lines2 = items3.map((i) => `- [${i.kind}][${i.batchable ? "batch" : `fresh ~${i.estMinutes}m`}] ${i.id}: ${i.en || i.id} (${i.zh}) — ${i.kcal} kcal/100g, ${i.protein}g P`);
  return ok({ count: items3.length, foods: items3 }, lines2.length ? lines2.join(`
`) : "No matching component foods.");
}
function staleDraftNote(draft) {
  if (!draft || draft.phase !== "proposed")
    return null;
  return `Note: your previous pending ${draft.mode ?? "dish"} draft (draftId=${draft.draftId}, v${draft.version}) remains unchanged on file.`;
}
function formatCandidateListText(candidates2, lib, startDate, extra) {
  const zh4 = isZh();
  const lines2 = [
    zh4 ? `已生成 ${candidates2.length} 组候选组件计划（${startDate} 起，仅预览未保存）：` : `Generated ${candidates2.length} candidate component plan(s) starting ${startDate} (dry-run preview, not saved):`
  ];
  candidates2.forEach((cand, idx) => {
    const sc = cand.score;
    const summaryDays = cand.result.plan?.days ?? [];
    const avgP = summaryDays.length ? Math.round(summaryDays.reduce((s, d) => s + d.totals.protein, 0) / summaryDays.length) : 0;
    const avgK = summaryDays.length ? Math.round(summaryDays.reduce((s, d) => s + d.totals.kcal, 0) / summaryDays.length) : 0;
    const seq = cand.draft.days.map((d) => {
      const mealNames = ["lunch", "dinner"].map((sl) => d[sl].proteins.map((r) => {
        const fid = isBatchRef(r) ? cand.draft.batches.find((b) => b.id === r.batch)?.food ?? "" : r.food;
        return foodLabel(fid);
      }).join("+"));
      return `D${cand.draft.days.indexOf(d) + 1}: ${mealNames.join(" / ")}`;
    }).join(" | ");
    lines2.push(zh4 ? `
#${idx + 1} [评分=${sc.total}] 日均 ${avgK} kcal，蛋白质 ${avgP}g（差值 ${sc.avgProteinDiffG >= 0 ? "+" : ""}${sc.avgProteinDiffG}g），最高钠 ${sc.maxSodiumMg}mg` : `
#${idx + 1} [score=${sc.total}] avg ${avgK} kcal, ${avgP}g P (diff ${sc.avgProteinDiffG >= 0 ? "+" : ""}${sc.avgProteinDiffG}g), max Na ${sc.maxSodiumMg}mg`);
    lines2.push(zh4 ? `  蛋白：${seq}` : `  Proteins: ${seq}`);
    const dummyFile = {
      mode: "component",
      draftId: "preview",
      version: idx + 1,
      startDate,
      draft: cand.draft,
      updatedAt: 0,
      phase: "proposed"
    };
    const rawWarnings = extra?.inventoryGrams ? unusedInventoryRawWarnings(extra.inventoryGrams, cand.result.shopping) : [];
    const estimatedNote = extra?.estimatedNoteFor ? extra.estimatedNoteFor(new Set(cand.result.shopping.map((l) => l.food))) : null;
    const detailLines = formatComponentDraftText(dummyFile, cand.result, lib, {
      rawWarnings,
      estimatedNote,
      extraNotes: extra?.extraNotes
    }).split(`
`).slice(1);
    for (const dl of detailLines)
      lines2.push(`  ${dl}`);
  });
  return lines2.join(`
`);
}
async function proposeComponentDraft(raw, root = dataDir(), now = Date.now()) {
  const ctx = await loadContext(root, now);
  if (!ctx.health || !ctx.targets || !ctx.charter) {
    return fail({ error: "no_profile" }, "Set your health profile first before proposing a component plan.");
  }
  if (!isObject(raw))
    return fail({ error: "invalid_json" }, "Component draft payload must be a JSON object.");
  const offset = Math.min(6, Math.max(0, Math.round(Number(raw.start ?? 0)) || 0));
  const startDate = addDays(ctx.today, offset);
  const picks = parseComponentDraft(raw);
  if (offset === 0 && picks.sessions.some((s) => s.day === PREP_DAY)) {
    return fail({ error: "prep_day_in_past" }, "Session is on day 0 (the day before Day 1), but start=0 means Day 1 is today. Pass start=1 to prep today and start eating tomorrow, or schedule the session on Day 1+.");
  }
  const profile = ctx.charter.profile;
  const lib = planLibrary(profile);
  const filled = fillComponentDraft(picks, {
    profile,
    targets: planDayTargets(ctx.targets, profile, startDate, Math.min(MAX_PLAN_DAYS, Math.max(1, picks.days.length))),
    startWeekday: isoWeekday(startDate),
    people: profile.people,
    library: lib
  }, { startOffset: offset, respectStaples: true, keepUserPlates: true });
  const hard = hardComponentProblems(filled.problems);
  if (hard.length || !filled.plan) {
    const stale = staleDraftNote(ctx.draft);
    return fail({
      problems: filled.problems.map((p) => p.message),
      ...stale ? { existingDraft: { mode: ctx.draft.mode ?? "dish", draftId: ctx.draft.draftId, version: ctx.draft.version } } : {}
    }, `Component draft failed rules:
${filled.problems.map((p) => `- ${p.message}`).join(`
`)}${stale ? `
${stale}` : ""}`);
  }
  const waiting = ctx.draft && ctx.draft.phase === "proposed" ? ctx.draft : null;
  const file = {
    mode: "component",
    draftId: waiting?.draftId ?? String(now),
    version: waiting ? waiting.version + 1 : 1,
    startDate,
    draft: filled.draft,
    picks,
    ...waiting?.mode === "component" ? { previous: waiting.draft } : {},
    updatedAt: now,
    phase: "proposed"
  };
  await saveDraftFile(file, root);
  const warnings = filled.problems.filter((p) => p.severity === "warning").map((p) => p.message);
  const rawWarnings = unusedInventoryRawWarnings(inventoryGramsMap(ctx.inventory), filled.shopping);
  const planFoodIds = new Set(filled.shopping.map((l) => l.food));
  const estimatedNote = estimatedInventoryNote(ctx.inventory, planFoodIds);
  return ok({
    mode: "component",
    draftId: file.draftId,
    draft: file,
    notes: filled.notes,
    warnings,
    rawWarnings,
    totals: filled.plan.days.map((d) => d.totals)
  }, formatComponentDraftText(file, filled, lib, { rawWarnings, estimatedNote }));
}
async function autoComponentDraft(opts = {}, root = dataDir(), now = Date.now()) {
  const ctx = await loadContext(root, now);
  if (!ctx.health || !ctx.targets || !ctx.charter) {
    return fail({ error: "no_profile" }, "Set your health profile first before generating a component plan.");
  }
  if (opts.dryRun && opts.apply) {
    return fail({ error: "invalid_flags" }, "Cannot combine --dry-run with --apply.");
  }
  const offset = Math.min(6, Math.max(0, Math.round(Number(opts.start ?? 0)) || 0));
  const startDate = addDays(ctx.today, offset);
  const days = Math.min(MAX_PLAN_DAYS, Math.max(1, Math.round(opts.days ?? DEFAULT_PLAN_DAYS)));
  if (offset === 0 && (opts.prepDay === PREP_DAY || opts.prepDay2 === PREP_DAY)) {
    return fail({ error: "prep_day_in_past" }, "Session is on day 0 (the day before Day 1), but start=0 means Day 1 is today. Pass start=1 or schedule the session on Day 1+.");
  }
  const recentFoods = new Set;
  for (const d of ctx.planFile.plan?.days ?? []) {
    for (const slot of ["lunch", "dinner"]) {
      for (const it of d[slot].items ?? []) {
        if (it.role === "protein")
          recentFoods.add(it.foodId);
      }
    }
  }
  const profile = ctx.charter.profile;
  const lib = planLibrary(profile);
  const hints = opts.useInventory !== false ? inventoryToAutoHints(ctx.inventory, lib) : null;
  const onlyIdSet = new Set;
  if (opts.onlyProteins?.length) {
    for (const q of opts.onlyProteins) {
      const exact = foodById(q) ?? foodById(q.toLowerCase().replace(/[\s-]+/g, "_"));
      if (exact)
        onlyIdSet.add(exact.id);
      for (const c of findFoodCandidates(q))
        onlyIdSet.add(c.id);
    }
  }
  const excludedIdSet = new Set;
  if (opts.exclude?.length) {
    for (const q of opts.exclude) {
      const exact = foodById(q) ?? foodById(q.toLowerCase().replace(/[\s-]+/g, "_"));
      if (exact)
        excludedIdSet.add(exact.id);
      for (const c of findFoodCandidates(q))
        excludedIdSet.add(c.id);
    }
  }
  const hintAllowedProtein = (id) => {
    if (opts.onlyProteins?.length && !onlyIdSet.has(id))
      return false;
    if (excludedIdSet.has(id))
      return false;
    if (opts.exclude?.length) {
      const f = foodById(id);
      if (f && !foodAllowed(f, opts.exclude))
        return false;
    }
    return true;
  };
  const hintAllowedOther = (id) => {
    if (excludedIdSet.has(id))
      return false;
    if (opts.exclude?.length) {
      const f = foodById(id);
      if (f && !foodAllowed(f, opts.exclude))
        return false;
    }
    return true;
  };
  const explicitRequireIds = new Set;
  for (const q of opts.requireProteins ?? []) {
    const exact = foodById(q) ?? foodById(q.toLowerCase().replace(/[\s-]+/g, "_"));
    if (exact)
      explicitRequireIds.add(exact.id);
    for (const c of findFoodCandidates(q))
      explicitRequireIds.add(c.id);
  }
  const mergedPreferProteins = hints ? [
    ...new Set([
      ...opts.preferProteins ?? [],
      ...hints.preferProteins.filter(hintAllowedProtein),
      ...hints.requireProteins.filter(hintAllowedProtein)
    ])
  ] : opts.preferProteins;
  const softRequireProteins = hints ? hints.requireProteins.filter((id) => hintAllowedProtein(id) && !explicitRequireIds.has(id)) : [];
  const explicitRawIds = new Set;
  for (const k of Object.keys(opts.raw ?? {})) {
    const exact = foodById(k) ?? foodById(k.toLowerCase().replace(/[\s-]+/g, "_"));
    if (exact)
      explicitRawIds.add(exact.id);
    for (const c of findFoodCandidates(k))
      explicitRawIds.add(c.id);
  }
  const inventoryRaw = {};
  if (hints) {
    const people = profile.people ?? 1;
    for (const [id, g3] of Object.entries(hints.raw)) {
      if (!hintAllowedProtein(id) || explicitRawIds.has(id))
        continue;
      const f = foodById(id);
      if (!f || !isRawFlesh(f) || f.unit || g3 < 180)
        continue;
      const range = componentBatchRawRange(id, 3, people, false);
      if (range && g3 > range.max)
        continue;
      inventoryRaw[id] = g3;
    }
    for (const item of Object.values(ctx.inventory.items)) {
      if (item.excludeFromMain)
        continue;
      if (item.grams < 180)
        continue;
      if (item.where !== "fridge" && item.where !== "freezer")
        continue;
      const id = item.foodId;
      if (id in inventoryRaw || explicitRawIds.has(id) || !hintAllowedProtein(id))
        continue;
      const f = foodById(id);
      if (!f || !isRawFlesh(f) || f.unit || lib.foodBlocked(id))
        continue;
      if (!canBatchFood(id, "protein").ok)
        continue;
      const range = componentBatchRawRange(id, 3, people, false);
      if (range && item.grams > range.max)
        continue;
      inventoryRaw[id] = item.grams;
    }
  }
  const mergedInventoryProteins = {};
  if (hints) {
    for (const [id, g3] of Object.entries(hints.inventoryProteins)) {
      if (hintAllowedProtein(id))
        mergedInventoryProteins[id] = g3;
    }
  }
  if (opts.inventoryProteins) {
    for (const [k, g3] of Object.entries(opts.inventoryProteins))
      mergedInventoryProteins[k] = g3;
  }
  const mergedInventoryVegs = {};
  if (hints) {
    for (const [id, g3] of Object.entries(hints.inventoryVegs)) {
      if (hintAllowedOther(id))
        mergedInventoryVegs[id] = g3;
    }
  }
  if (opts.inventoryVegs) {
    for (const [k, g3] of Object.entries(opts.inventoryVegs))
      mergedInventoryVegs[k] = g3;
  }
  const hintStaples = hints ? hints.staples.filter(hintAllowedOther) : [];
  const effectiveStaples = opts.staples?.length ? opts.staples : ctx.prefs.preferredStaples?.length ? ctx.prefs.preferredStaples : hintStaples.length ? hintStaples : undefined;
  const mergedPreferSauces = hints?.preferSauces.length ? [...new Set([...opts.preferSauces ?? [], ...hints.preferSauces])] : opts.preferSauces;
  const generated = autoGenerateComponentDraft({
    ...opts,
    ...mergedPreferProteins?.length ? { preferProteins: mergedPreferProteins } : {},
    ...opts.requireProteins?.length ? { requireProteins: opts.requireProteins } : {},
    ...softRequireProteins.length ? { softRequireProteins } : {},
    ...opts.raw && Object.keys(opts.raw).length ? { raw: opts.raw } : {},
    ...Object.keys(inventoryRaw).length ? { softRaw: inventoryRaw } : {},
    ...Object.keys(mergedInventoryProteins).length ? { inventoryProteins: mergedInventoryProteins } : {},
    ...Object.keys(mergedInventoryVegs).length ? { inventoryVegs: mergedInventoryVegs } : {},
    ...effectiveStaples ? { staples: effectiveStaples } : {},
    ...mergedPreferSauces?.length ? { preferSauces: mergedPreferSauces } : {},
    days,
    startOffset: offset,
    recentFoods
  }, {
    profile,
    targets: planDayTargets(ctx.targets, profile, startDate, days),
    startWeekday: isoWeekday(startDate),
    people: profile.people,
    library: lib
  });
  const hard = hardComponentProblems(generated.result.problems);
  if (!generated.ok || hard.length || !generated.result.plan) {
    const stale = staleDraftNote(ctx.draft);
    const conflictLines = generated.conflicts?.map((c) => `- [${c.code}] ${c.message}`) ?? [];
    const problemLines = generated.result.problems.map((p) => `- ${p.message}`);
    const detailLines = conflictLines.length ? conflictLines : problemLines;
    const suggestionLines = generated.suggestions?.length ? [`${isZh() ? "建议：" : "Suggestions:"}
${generated.suggestions.map((s) => `  * ${s}`).join(`
`)}`] : [];
    return fail({
      error: "infeasible",
      conflicts: generated.conflicts ?? [],
      suggestions: generated.suggestions ?? [],
      problems: generated.result.problems.map((p) => p.message),
      ...stale ? { existingDraft: { mode: ctx.draft.mode ?? "dish", draftId: ctx.draft.draftId, version: ctx.draft.version } } : {}
    }, `${isZh() ? "自动生成组件计划失败：" : "Auto component plan failed:"}
${detailLines.join(`
`)}${suggestionLines.length ? `
${suggestionLines.join(`
`)}` : ""}${stale ? `
${stale}` : ""}`);
  }
  const isPreviewOnly = Boolean(opts.dryRun) || (opts.top ?? 1) > 1;
  if (isPreviewOnly) {
    const invGrams = opts.useInventory !== false ? inventoryGramsMap(ctx.inventory) : undefined;
    const rawWarnings2 = invGrams ? unusedInventoryRawWarnings(invGrams, generated.result.shopping) : [];
    return ok({
      mode: "component",
      dryRun: true,
      saved: false,
      startDate,
      candidates: generated.candidates.map((c, idx) => ({
        rank: idx + 1,
        score: c.score,
        draft: c.draft,
        totals: c.result.plan?.days.map((d) => d.totals) ?? [],
        rawWarnings: invGrams ? unusedInventoryRawWarnings(invGrams, c.result.shopping) : [],
        notes: [...generated.notes, ...c.result.notes]
      })),
      rawWarnings: rawWarnings2,
      notes: [...generated.notes, ...generated.result.notes]
    }, formatCandidateListText(generated.candidates, lib, startDate, {
      ...invGrams ? { inventoryGrams: invGrams } : {},
      ...generated.notes.length ? { extraNotes: generated.notes } : {},
      ...opts.useInventory !== false ? { estimatedNoteFor: (planFoodIds2) => estimatedInventoryNote(ctx.inventory, planFoodIds2) } : {}
    }));
  }
  const waiting = ctx.draft && ctx.draft.phase === "proposed" ? ctx.draft : null;
  const file = {
    mode: "component",
    draftId: waiting?.draftId ?? String(now),
    version: waiting ? waiting.version + 1 : 1,
    startDate,
    draft: generated.draft,
    picks: generated.draft,
    ...waiting?.mode === "component" ? { previous: waiting.draft } : {},
    updatedAt: now,
    phase: "proposed"
  };
  await saveDraftFile(file, root);
  const rawWarnings = opts.useInventory !== false ? unusedInventoryRawWarnings(inventoryGramsMap(ctx.inventory), generated.result.shopping) : [];
  const planFoodIds = new Set(generated.result.shopping.map((l) => l.food));
  const estimatedNote = opts.useInventory !== false ? estimatedInventoryNote(ctx.inventory, planFoodIds) : null;
  const summary = formatComponentDraftText(file, generated.result, lib, {
    rawWarnings,
    estimatedNote,
    ...generated.notes.length ? { extraNotes: generated.notes } : {}
  });
  if (opts.apply) {
    const applied = await applyDraft(root, now, { expectedMode: "component", draftId: file.draftId });
    if (!applied.ok)
      return applied;
    return ok({
      mode: "component",
      draftId: file.draftId,
      draft: file,
      applied: applied.data,
      score: generated.candidates[0]?.score,
      rawWarnings,
      totals: generated.result.plan.days.map((d) => d.totals)
    }, `${summary}

${applied.text}`);
  }
  return ok({
    mode: "component",
    draftId: file.draftId,
    draft: file,
    score: generated.candidates[0]?.score,
    notes: [...generated.notes, ...generated.result.notes],
    rawWarnings,
    totals: generated.result.plan.days.map((d) => d.totals)
  }, summary);
}
async function showDraft(root = dataDir()) {
  const ctx = await loadContext(root);
  if (!ctx.draft)
    return ok({ draft: null }, "No draft on file.");
  if (!ctx.charter || !ctx.targets) {
    return ok({ draft: ctx.draft }, `Draft v${ctx.draft.version} (${ctx.draft.phase}), start=${ctx.draft.startDate}.`);
  }
  const lib = planLibrary(ctx.charter.profile);
  if (ctx.draft.mode === "component") {
    const result2 = checkComponentDraft(ctx.draft.draft, {
      profile: ctx.charter.profile,
      targets: planDayTargets(ctx.targets, ctx.charter.profile, ctx.draft.startDate, ctx.draft.draft.days.length),
      startWeekday: isoWeekday(ctx.draft.startDate),
      people: ctx.charter.profile.people,
      library: lib
    });
    return ok({ mode: "component", draft: ctx.draft, problems: result2.problems }, formatComponentDraftText(ctx.draft, result2, lib));
  }
  const result = checkDraft(ctx.draft.draft, {
    profile: ctx.charter.profile,
    targets: planDayTargets(ctx.targets, ctx.charter.profile, ctx.draft.startDate, ctx.draft.draft.days.length),
    prepTarget: prepDayTargets(ctx.targets, ctx.charter.profile, ctx.draft.startDate),
    startWeekday: isoWeekday(ctx.draft.startDate),
    people: ctx.charter.profile.people,
    library: lib
  });
  return ok({ draft: ctx.draft, revisionPicks: revisionPicks(ctx.draft.draft, ctx.draft.picks), problems: result.problems }, formatDraftText(ctx.draft, result, lib, []));
}
async function applyDraft(root = dataDir(), now = Date.now(), opts = {}) {
  const ctx = await loadContext(root, now);
  if (!ctx.draft || ctx.draft.phase !== "proposed") {
    return fail({ error: "no_pending_draft" }, "No pending draft to apply. Propose a draft first.");
  }
  const actualMode = ctx.draft.mode === "component" ? "component" : "dish";
  if (opts.expectedMode && actualMode !== opts.expectedMode) {
    return fail({ error: "draft_mode_mismatch", expectedMode: opts.expectedMode, actualMode }, `Pending draft is mode "${actualMode}", not "${opts.expectedMode}". Use \`cooking ${actualMode === "component" ? "component" : "draft"} apply\` instead.`);
  }
  if (opts.draftId && ctx.draft.draftId !== opts.draftId) {
    return fail({ error: "draft_id_mismatch", expectedDraftId: opts.draftId, actualDraftId: ctx.draft.draftId }, `Pending draftId is "${ctx.draft.draftId}", which does not match --draft-id "${opts.draftId}".`);
  }
  if (!ctx.charter || !ctx.targets) {
    return fail({ error: "no_profile" }, "Profile with targets is required before applying a draft.");
  }
  const profile = ctx.charter.profile;
  const lib = planLibrary(profile);
  if (ctx.draft.mode === "component") {
    const result2 = checkComponentDraft(ctx.draft.draft, {
      profile,
      targets: planDayTargets(ctx.targets, profile, ctx.draft.startDate, ctx.draft.draft.days.length),
      startWeekday: isoWeekday(ctx.draft.startDate),
      people: profile.people,
      library: lib
    });
    const hard = hardComponentProblems(result2.problems);
    if (!result2.plan || hard.length > 0) {
      return fail({ error: "draft_failed_checks", problems: hard.map((p) => p.message) }, `Component draft failed nutrition/safety checks and cannot be applied:
${hard.map((p) => `- ${p.message}`).join(`
`)}`);
    }
    const plan2 = weekFromComponentDraft({
      result: result2,
      lib,
      start: ctx.draft.startDate,
      now,
      today: ctx.today,
      previous: ctx.planFile.plan,
      picks: ctx.draft.picks
    });
    const have2 = Object.keys(ctx.inventory.items).length > 0 ? inventoryToHaveMap(ctx.inventory) : {};
    const shopping2 = freshShoppingList(ctx.planFile.shopping, componentShoppingList(result2.plan, result2.draft, plan2, profile.people, have2), have2);
    const nextPrepSteps = { ...ctx.planFile.prepSteps };
    if (result2.draft.sessions.length && result2.draft.batches.length) {
      const devices = [...kitchenOf(profile)].sort();
      const burners = kitchenFor(profile).burners;
      const people = profile.people ?? 1;
      for (const session of sortSessions(result2.draft.sessions)) {
        if (!result2.draft.batches.some((b) => b.session === session.id))
          continue;
        const key2 = computeComponentPrepKey(result2.plan, result2.draft, session.id, devices, burners, people);
        const rawSteps = defaultComponentPrepSteps(result2.draft, result2.plan, devices, people, session.id, burners);
        if (rawSteps.length) {
          const scheduled = schedule(rawSteps, { burners });
          nextPrepSteps[key2] = renumber(rawSteps, scheduled.order);
        }
      }
    }
    await savePlanFile({ ...ctx.planFile, plan: plan2, shopping: shopping2, prepSteps: nextPrepSteps }, root, "apply-component-draft");
    await saveDraftFile({ ...ctx.draft, phase: "applied", updatedAt: now }, root);
    const toBuy2 = currentList(shopping2).filter((i) => !isOnHand(i));
    const freeze2 = toBuy2.filter((i) => i.freezeOnArrival).length;
    const warnings2 = result2.problems.filter((p) => p.severity === "warning").map((p) => p.message);
    const rawWarnings = unusedInventoryRawWarnings(inventoryGramsMap(ctx.inventory), result2.shopping);
    const lines3 = isZh() ? [
      `已应用 ${ctx.draft.draft.days.length} 天组件计划（${ctx.draft.startDate} 起）。`,
      `采买清单已生成：待采买 ${toBuy2.length} 项${freeze2 ? `（${freeze2} 项买回当天分装冷冻）` : ""}。`,
      ...result2.notes.length ? [`提示：${result2.notes.join("；")}`] : [],
      ...warnings2.length ? [`参考警告：${warnings2.join("；")}`] : [],
      ...rawWarnings.length ? [`库存保鲜提醒：${rawWarnings.map((w) => w.message).join("；")}`] : []
    ] : [
      `Applied ${ctx.draft.draft.days.length}-day component plan starting ${ctx.draft.startDate}.`,
      `Shopping list ready: ${toBuy2.length} item(s) to buy${freeze2 ? ` (${freeze2} freeze on arrival)` : ""}.`,
      ...result2.notes.length ? [`Notes: ${result2.notes.join("; ")}`] : [],
      ...warnings2.length ? [`Advisory warnings: ${warnings2.join("; ")}`] : [],
      ...rawWarnings.length ? [`Perishable inventory reminders: ${rawWarnings.map((w) => w.message).join("; ")}`] : []
    ];
    return ok({
      mode: "component",
      draftId: ctx.draft.draftId,
      plan: plan2,
      shoppingCount: toBuy2.length,
      freezeCount: freeze2,
      notes: result2.notes,
      warnings: warnings2,
      rawWarnings
    }, lines3.join(`
`));
  }
  const result = checkDraft(ctx.draft.draft, {
    profile,
    targets: planDayTargets(ctx.targets, profile, ctx.draft.startDate, ctx.draft.draft.days.length),
    prepTarget: prepDayTargets(ctx.targets, profile, ctx.draft.startDate),
    startWeekday: isoWeekday(ctx.draft.startDate),
    people: profile.people,
    library: lib
  });
  if (!result.plan || result.problems.length > 0) {
    return fail({ error: "draft_failed_checks", problems: result.problems.map((p) => p.message) }, `Draft failed checks under your current profile and cannot be applied:
${result.problems.map((p) => `- ${p.message}`).join(`
`)}`);
  }
  const plan = weekFromDraft({
    result,
    lib,
    start: ctx.draft.startDate,
    now,
    today: ctx.today,
    previous: ctx.planFile.plan,
    picks: ctx.draft.picks
  });
  const have = Object.keys(ctx.inventory.items).length > 0 ? inventoryToHaveMap(ctx.inventory) : {};
  const shopping = freshShoppingList(ctx.planFile.shopping, plannerShoppingList(result.plan, result.draft, plan, profile.people, have), have);
  await savePlanFile({ ...ctx.planFile, plan, shopping }, root, "apply-draft");
  await saveDraftFile({ ...ctx.draft, phase: "applied", updatedAt: now }, root);
  const recentEntries = [];
  result.draft.days.forEach((d, idx) => {
    const date = addDays(ctx.draft.startDate, idx);
    recentEntries.push({ date, dishId: d.breakfast, meal: "breakfast" });
    for (const slot of ["lunch", "dinner"]) {
      const m = d[slot].main;
      const dishId = isBatchMain(m) ? result.draft.batches.find((b) => b.id === m.batch)?.dish : m.dish;
      if (dishId)
        recentEntries.push({ date, dishId, meal: slot });
    }
  });
  await saveHistory({ ...ctx.history, recent: [...ctx.history.recent, ...recentEntries] }, root);
  const toBuy = currentList(shopping).filter((i) => !isOnHand(i));
  const freeze = toBuy.filter((i) => i.freezeOnArrival).length;
  const warnings = result.problems.map((p) => p.message);
  const lines2 = isZh() ? [
    `已应用 ${ctx.draft.draft.days.length} 天计划（${ctx.draft.startDate} 起）。`,
    `采买清单已生成：待采买 ${toBuy.length} 项${freeze ? `（${freeze} 项买回当天分装冷冻）` : ""}。`,
    ...result.notes.length ? [`提示：${result.notes.join("；")}`] : [],
    ...warnings.length ? [`参考警告：${warnings.join("；")}`] : []
  ] : [
    `Applied ${ctx.draft.draft.days.length}-day plan starting ${ctx.draft.startDate}.`,
    `Shopping list ready: ${toBuy.length} item(s) to buy${freeze ? ` (${freeze} freeze on arrival)` : ""}.`,
    ...result.notes.length ? [`Notes: ${result.notes.join("; ")}`] : [],
    ...warnings.length ? [`Advisory warnings: ${warnings.join("; ")}`] : []
  ];
  return ok({ plan, shoppingCount: toBuy.length, freezeCount: freeze, warnings }, lines2.join(`
`));
}
async function showPlan(opts = {}, root = dataDir()) {
  const ctx = await loadContext(root);
  const zh4 = isZh();
  const locale = getLocale();
  if (!ctx.planFile.plan) {
    return ok({ plan: null }, zh4 ? "当前没有生效的饮食计划。请先生成并应用草稿。" : "No active meal plan. Propose and apply a draft first.");
  }
  const view = mealsView(ctx.state, ctx.today, ctx.prefs.region);
  const profile = ctx.charter?.profile ?? null;
  const days = opts.day ? view.week.filter((d) => d.date === opts.day) : view.week;
  if (opts.day && days.length === 0) {
    return fail({ error: "date_not_in_plan" }, zh4 ? `日期 ${opts.day} 不在当前计划中。` : `Date ${opts.day} is not in the current plan.`);
  }
  const lines2 = [];
  for (const day of days) {
    const headerTarget = day.targets ? ` / ${day.targets.kcal} kcal · P ${Math.round(day.totals.protein)}/${day.targets.protein}g` : "";
    lines2.push(`${day.date} (${day.weekday}, ${day.kindLabel}): ${Math.round(day.totals.kcal)} kcal${headerTarget}`);
    for (const meal of day.meals) {
      if (meal.mode !== "make") {
        lines2.push(`  - ${meal.label}: ${meal.word}${meal.name ? ` (${meal.name})` : ""}${meal.note ? ` [${meal.note}]` : ""}`);
        continue;
      }
      const fin2 = profile ? finishingFor(meal, profile, locale) : null;
      const kcal = meal.totals ? `${Math.round(meal.totals.kcal)} kcal, ${Math.round(meal.totals.protein)}g P` : "";
      const min = meal.minutes ? zh4 ? `${meal.minutes} 分钟` : `${meal.minutes}m` : "";
      const meta = [kcal, min].filter(Boolean).join(", ");
      lines2.push(`  - ${meal.label}: ${meal.name}${meta ? ` (${meta})` : ""}${meal.postWorkout ? zh4 ? " [练后]" : " [post-workout]" : ""}`);
      if (fin2) {
        lines2.push(zh4 ? `    完成方式：${fin2.line}` : `    Finish: ${fin2.line}`);
      } else if (meal.method) {
        lines2.push(zh4 ? `    做法：${meal.method}` : `    How: ${meal.method}`);
      }
      if (meal.rows.length) {
        const ing = meal.rows.map((r) => `${zh4 ? r.name.replace(/（[^）]*）$/, "") : r.en || r.name} ${r.amount}g${r.units ? ` (${r.units})` : ""}`).join(zh4 ? "、" : ", ");
        lines2.push(zh4 ? `    食材：${ing}` : `    Ingredients: ${ing}`);
      }
    }
  }
  const tonight = tonightNotes(ctx.state, ctx.today, locale, ctx.prefs.region);
  if (tonight.length) {
    lines2.push(zh4 ? "今晚提醒：" : "Tonight reminders:");
    for (const note of tonight)
      lines2.push(`  - ${note}`);
  }
  return ok({ days, tonight }, lines2.join(`
`));
}
async function tonightReminders(root = dataDir()) {
  const ctx = await loadContext(root);
  const zh4 = isZh();
  if (!ctx.planFile.plan)
    return ok({ notes: [] }, zh4 ? "当前没有生效的饮食计划。" : "No active meal plan.");
  const notes = tonightNotes(ctx.state, ctx.today, getLocale(), ctx.prefs.region);
  return ok({ date: ctx.today, notes }, notes.length ? `${zh4 ? `今晚提醒（${ctx.today}）：` : `Tonight (${ctx.today}):`}
${notes.map((n) => `- ${n}`).join(`
`)}` : zh4 ? "今晚无需为明天提前准备。" : "Nothing to prep tonight for tomorrow.");
}
async function setBatchRaw(batchId, rawG, opts = {}, root = dataDir(), now = Date.now()) {
  const ctx = await loadContext(root, now);
  const plan = ctx.planFile.plan;
  if (!plan?.planner || !ctx.charter || !ctx.targets) {
    return fail({ error: "no_planner_plan" }, "No active planner-backed meal plan to update.");
  }
  if (!Number.isFinite(rawG) || rawG <= 0) {
    return fail({ error: "invalid_raw_g" }, "rawG must be a positive number in grams.");
  }
  if (plan.planner.mode === "component") {
    const profile2 = ctx.charter.profile;
    const beforeDraft2 = parseComponentDraft(plan.planner.draft);
    const targetBatch2 = beforeDraft2.batches.find((b) => b.id === batchId);
    if (!targetBatch2) {
      return fail({ error: "unknown_batch", batches: beforeDraft2.batches.map((b) => b.id) }, `Unknown batch "${batchId}". Active batches: ${beforeDraft2.batches.map((b) => `${b.id} (${b.food})`).join(", ") || "none"}.`);
    }
    if (targetBatch2.kind !== "protein") {
      return fail({ error: "set_raw_non_protein", batchId, kind: targetBatch2.kind }, `Batch "${batchId}" (${targetBatch2.food}) has kind "${targetBatch2.kind}". \`plan set-raw\` is only supported on protein batches.`);
    }
    const people2 = profile2.people ?? 1;
    const multiProtein = beforeDraft2.days.some((d) => ["lunch", "dinner"].some((slot) => d[slot].proteins.length >= 2 && d[slot].proteins.some((p) => isBatchRef(p) && p.batch === batchId)));
    const range = componentBatchRawRange(targetBatch2.food, targetBatch2.meals.length, people2, multiProtein);
    if (range && (rawG < range.min || rawG > range.max)) {
      return fail({ error: "pot_raw_out_of_range", range, rawG, people: people2 }, `Total rawG=${rawG}g for ${targetBatch2.food} (${targetBatch2.meals.length} meals, ${people2} person(s)) is outside allowed range ${range.min}–${range.max}g.`);
    }
    const nextBatches2 = beforeDraft2.batches.map((b) => b.id === batchId ? { ...b, rawG } : b);
    const nextDraft2 = { ...beforeDraft2, batches: nextBatches2 };
    const candidate2 = {
      ...plan,
      planner: { ...plan.planner, draft: nextDraft2 }
    };
    const checked2 = checkComponentRecord(candidate2, profile2, ctx.targets);
    const hard = checked2 ? hardComponentProblems(checked2.result.problems) : [];
    if (!checked2 || !checked2.result.plan || hard.length > 0) {
      const problems = hard.length ? hard.map((p) => p.message) : checked2 ? checked2.result.problems.map((p) => p.message) : ["could not solve"];
      return fail({ error: "set_raw_failed_checks", problems }, `Could not update raw weight:
${problems.map((p) => `- ${p}`).join(`
`)}`);
    }
    const nextPlan2 = {
      ...resolveComponentWeek(candidate2, profile2, ctx.targets, {
        draft: checked2.draft,
        lib: checked2.lib,
        solved: checked2.result.plan
      }),
      revision: plan.revision + 1
    };
    const nextHave2 = { ...ctx.planFile.shopping.have };
    if (opts.setHave)
      nextHave2[targetBatch2.food] = rawG;
    const nextShopping2 = reconcileShoppingList({ ...ctx.planFile.shopping, have: nextHave2 }, componentShoppingList(checked2.result.plan, checked2.draft, nextPlan2, people2, nextHave2));
    const nextPrepSteps = { ...ctx.planFile.prepSteps };
    if (checked2.draft.sessions.length && checked2.draft.batches.length) {
      const devices = [...kitchenOf(profile2)].sort();
      const burners = kitchenFor(profile2).burners;
      for (const session of sortSessions(checked2.draft.sessions)) {
        if (!checked2.draft.batches.some((b) => b.session === session.id))
          continue;
        const key2 = computeComponentPrepKey(checked2.result.plan, checked2.draft, session.id, devices, burners, people2);
        const rawSteps = defaultComponentPrepSteps(checked2.draft, checked2.result.plan, devices, people2, session.id, burners);
        if (rawSteps.length) {
          const scheduled = schedule(rawSteps, { burners });
          nextPrepSteps[key2] = renumber(rawSteps, scheduled.order);
        }
      }
    }
    await savePlanFile({ ...ctx.planFile, plan: nextPlan2, shopping: nextShopping2, prepSteps: nextPrepSteps }, root, `set-raw-${batchId}`);
    return ok({ batchId, rawG, plan: nextPlan2, shopping: nextShopping2 }, `Updated component batch ${batchId} (${foodById(targetBatch2.food)?.en ?? targetBatch2.food}) to ${rawG}g total raw weight${opts.setHave ? " and deducted from shopping list" : ""}. Re-solved portions and shopping list.`);
  }
  const profile = ctx.charter.profile;
  const lib = planLibrary(profile);
  const beforeDraft = parseDraft(plan.planner.draft);
  const targetBatch = beforeDraft.batches.find((b) => b.id === batchId);
  if (!targetBatch) {
    return fail({ error: "unknown_batch", batches: beforeDraft.batches.map((b) => b.id) }, `Unknown batch "${batchId}". Active batches: ${beforeDraft.batches.map((b) => `${b.id} (${b.dish})`).join(", ") || "none"}.`);
  }
  const dish2 = lib.dish(targetBatch.dish);
  const people = profile.people ?? 1;
  const perPerson = rawG / people;
  if (dish2) {
    const range = potRawRange(dish2, targetBatch.meals.length);
    if (range && (perPerson < range.min || perPerson > range.max)) {
      return fail({ error: "pot_raw_out_of_range", range, perPerson, people }, `Total rawG=${rawG}g (${Math.round(perPerson)}g per person) for ${dish2.nameEn} (${targetBatch.meals.length} meals) is outside allowed range ${Math.round(range.min * people)}–${Math.round(range.max * people)}g total.`);
    }
  }
  const nextBatches = beforeDraft.batches.map((b) => b.id === batchId ? { ...b, rawG } : b);
  const nextDraft = { ...beforeDraft, batches: nextBatches };
  const picks = editedPicks(beforeDraft, nextDraft, plan.planner.picks ? parseDraft(plan.planner.picks) : undefined);
  const candidate = {
    ...plan,
    planner: { ...plan.planner, draft: nextDraft, picks }
  };
  const checked = checkPlannerRecord(candidate, profile, ctx.targets);
  const again = plannerSolveOf(checked);
  if (!checked || !again) {
    const problems = checked ? checked.result.problems.map((p) => p.message) : ["could not solve"];
    return fail({ problems }, `Could not update raw weight:
${problems.map((p) => `- ${p}`).join(`
`)}`);
  }
  const nextPlan = {
    ...resolvePlannerWeek(candidate, profile, ctx.targets, again),
    revision: plan.revision + 1
  };
  const nextHave = { ...ctx.planFile.shopping.have };
  if (opts.setHave && dish2) {
    const proteinLine = dish2.ingredients.find((l) => l.role === "protein");
    if (proteinLine)
      nextHave[proteinLine.food] = rawG;
  }
  const nextShopping = reconcileShoppingList({ ...ctx.planFile.shopping, have: nextHave }, plannerShoppingList(again.solved, again.draft, nextPlan, people, nextHave));
  await savePlanFile({ ...ctx.planFile, plan: nextPlan, shopping: nextShopping }, root, `set-raw-${batchId}`);
  return ok({ batchId, rawG, plan: nextPlan, shopping: nextShopping }, `Updated batch ${batchId} (${dish2?.nameEn ?? targetBatch.dish}) to ${rawG}g total raw weight${opts.setHave ? " and deducted from shopping list" : ""}. Re-solved portions and shopping list.`);
}
function resolveDeviationDate(raw, startDate, today) {
  const word = raw.trim().toLowerCase();
  if (word === "today")
    return today;
  if (word === "yesterday")
    return addDays(today, -1);
  if (word === "tomorrow")
    return addDays(today, 1);
  if (/^\d{4}-\d{2}-\d{2}$/.test(word))
    return word;
  const n = Number(word);
  if (Number.isFinite(n) && n >= 1 && n <= 7)
    return addDays(startDate, Math.round(n) - 1);
  return null;
}
async function recordDeviation(input, root = dataDir(), now = Date.now()) {
  const ctx = await loadContext(root, now);
  const plan = ctx.planFile.plan;
  if (!plan)
    return fail({ error: "no_plan" }, "No active meal plan to record a deviation against.");
  const date = resolveDeviationDate(input.day, plan.startDate, ctx.today);
  if (!date || !plan.days.some((d) => d.date === date)) {
    return fail({ error: "invalid_day" }, `Day "${input.day}" is not in the active plan.`);
  }
  const meal = input.meal.trim().toLowerCase();
  if (!MEAL_KEYS.includes(meal)) {
    return fail({ error: "invalid_meal" }, `Meal must be one of: ${MEAL_KEYS.join(", ")}.`);
  }
  const mode = input.became.trim().toLowerCase();
  if (!MEAL_MODES.includes(mode) || mode === "make") {
    return fail({ error: "invalid_mode" }, `became must be one of: ${MEAL_MODES.filter((m) => m !== "make").join(", ")}.`);
  }
  const said = input.said.trim() || `${mode}${input.place ? ` at ${input.place}` : ""}`;
  const deviation = {
    date,
    meal,
    became: mode,
    ...input.place?.trim() ? { place: input.place.trim() } : {},
    said,
    changed: "",
    at: now
  };
  const moved = applyDeviation(plan, deviation, ctx.charter?.profile ?? null, ctx.today);
  let nextPlan = moved.plan;
  let nextShopping = ctx.planFile.shopping;
  let nextPrepSteps = ctx.planFile.prepSteps;
  if (nextPlan.planner && ctx.charter && ctx.targets) {
    if (nextPlan.planner.mode === "component") {
      const checked = checkComponentRecord(nextPlan, ctx.charter.profile, ctx.targets);
      if (checked?.result.plan) {
        nextPlan = resolveComponentWeek(nextPlan, ctx.charter.profile, ctx.targets, {
          draft: checked.draft,
          lib: checked.lib,
          solved: checked.result.plan
        });
        nextShopping = reconcileShoppingList(nextShopping, componentShoppingList(checked.result.plan, checked.draft, nextPlan, ctx.charter.profile.people, nextShopping.have));
        const rec = nextPlan.planner;
        if (rec) {
          const sortedSessions = sortSessions(checked.draft.sessions);
          const devices = [...kitchenOf(ctx.charter.profile)].sort();
          const burners = kitchenFor(ctx.charter.profile).burners;
          const people = ctx.charter.profile.people ?? 1;
          for (let i = 0;i < sortedSessions.length; i++) {
            const session = sortedSessions[i];
            const isFirst = i === 0;
            if (isSessionPrepped(rec, session.id, isFirst))
              continue;
            const activePlan = madeOnlyComponentPlan(checked.result.plan, nextPlan, rec.start);
            const activeDraft = madeOnlyComponentDraft(checked.draft, nextPlan, rec.start);
            if (!activeDraft.batches.some((b) => b.session === session.id))
              continue;
            const key2 = computeComponentPrepKey(activePlan, activeDraft, session.id, devices, burners, people);
            const rawSteps = defaultComponentPrepSteps(activeDraft, activePlan, devices, people, session.id, burners);
            if (rawSteps.length) {
              const scheduled = schedule(rawSteps, { burners });
              nextPrepSteps = { ...nextPrepSteps, [key2]: renumber(rawSteps, scheduled.order) };
            }
          }
        }
      }
    } else {
      const checked = checkPlannerRecord(nextPlan, ctx.charter.profile, ctx.targets);
      const again = plannerSolveOf(checked);
      if (again) {
        nextPlan = resolvePlannerWeek(nextPlan, ctx.charter.profile, ctx.targets, again);
        nextShopping = reconcileShoppingList(nextShopping, plannerShoppingList(again.solved, again.draft, nextPlan, ctx.charter.profile.people, nextShopping.have));
      }
    }
  }
  nextPlan = { ...nextPlan, revision: nextPlan.revision + 1 };
  const storedDev = {
    ...deviation,
    changed: moved.attention.length ? `${moved.attention.map((r) => `${r.date} ${r.meal}`).join(", ")} needs another look.` : "Nothing else moved."
  };
  await savePlanFile({
    ...ctx.planFile,
    plan: nextPlan,
    shopping: nextShopping,
    prepSteps: nextPrepSteps,
    deviations: [...ctx.planFile.deviations, storedDev]
  }, root, "deviation");
  return ok({ deviation: storedDev, attention: moved.attention }, `Recorded deviation on ${date} ${meal} (${mode}). ${storedDev.changed}`);
}
async function undoPlan(root = dataDir()) {
  const res = await undoLastPlanSnapshot(root);
  if (!res)
    return fail({ error: "no_snapshot" }, "Nothing to undo.");
  return ok({ restoredFrom: res.file, revision: res.restored.plan?.revision ?? null }, `Restored previous state from ${res.file}.`);
}
async function showInventory(root = dataDir()) {
  const ctx = await loadContext(root);
  const zh4 = isZh();
  const entries = Object.values(ctx.inventory.items).filter((i) => i.grams > 0);
  if (entries.length === 0) {
    return ok({ inventory: ctx.inventory, count: 0, places: { freezer: [], fridge: [], pantry: [] } }, zh4 ? "家庭库存为空。可用 `health-partner cooking inventory set <食材> [克数]` 录入家里已有食材。" : "Home inventory is empty. Use `health-partner cooking inventory set <food> [grams]` to record items on hand.");
  }
  const places = { freezer: [], fridge: [], pantry: [] };
  for (const item of entries) {
    places[item.where].push(item);
  }
  const order = ["freezer", "fridge", "pantry"];
  const lines2 = [zh4 ? `家庭库存（共 ${entries.length} 项）：` : `Home inventory (${entries.length} item(s)):`];
  for (const place of order) {
    const rows = places[place].sort((a, b) => a.foodId.localeCompare(b.foodId));
    if (!rows.length)
      continue;
    lines2.push(`  [${inventoryPlaceLabel(place)}]`);
    for (const r of rows) {
      const f = foodById(r.foodId);
      const label = f ? shownName(f) : r.foodId;
      const noMain = r.excludeFromMain ? zh4 ? "（不作正餐蛋白）" : " (excluded from main protein)" : "";
      const note = r.note ? zh4 ? `（${r.note}）` : ` (${r.note})` : "";
      if (r.source === "sufficient") {
        lines2.push(zh4 ? `    - ${label}：够用（按每餐用量与钠核算）${noMain}${note}` : `    - ${label}: sufficient (tracked per meal for sodium & oil)${noMain}${note}`);
      } else if (r.source === "estimated") {
        lines2.push(zh4 ? `    - ${label}：约 ${r.grams}g（估算）${noMain}${note}` : `    - ${label}: ~${r.grams}g (estimated)${noMain}${note}`);
      } else if (r.source === "measured") {
        lines2.push(zh4 ? `    - ${label}：${r.grams}g（实测）${noMain}${note}` : `    - ${label}: ${r.grams}g (measured)${noMain}${note}`);
      } else {
        lines2.push(zh4 ? `    - ${label}：${r.grams}g${noMain}${note}` : `    - ${label}: ${r.grams}g${noMain}${note}`);
      }
    }
  }
  return ok({ inventory: ctx.inventory, count: entries.length, places }, lines2.join(`
`));
}
async function setInventoryItem(query, grams, opts = {}, root = dataDir(), now = Date.now()) {
  const ctx = await loadContext(root, now);
  const zh4 = isZh();
  if (grams !== undefined && (!Number.isFinite(grams) || grams < 0)) {
    return fail({ error: "invalid_grams" }, zh4 ? "克数必须是非负数字。" : "Grams must be a non-negative number.");
  }
  const candidates2 = findFoodCandidates(query);
  if (candidates2.length === 0) {
    return fail({ error: "unknown_food" }, zh4 ? `无法将“${query}”匹配到内置食材。` : `Could not match "${query}" to a built-in food.`);
  }
  const targets = isGenericCategoryQuery(query) ? candidates2 : [candidates2[0]];
  const nextItems = { ...ctx.inventory.items };
  const updatedAt = new Date(now).toISOString();
  const changed = [];
  if (grams === 0) {
    for (const f of targets) {
      delete nextItems[f.id];
      changed.push({ foodId: f.id, name: shownName(f), grams: 0, where: defaultPlaceForFood(f) });
    }
    const nextInv2 = { items: nextItems, updatedAt };
    await saveInventory(nextInv2, root);
    const labelList = changed.map((c) => c.name).join(zh4 ? "、" : ", ");
    return ok({ inventory: nextInv2, items: changed }, zh4 ? `已从家庭库存清除：${labelList}。` : `Cleared from home inventory: ${labelList}.`);
  }
  for (const f of targets) {
    const amount = grams === undefined ? defaultGramsForFood(f) : Math.round(grams);
    const where = opts.where ?? defaultPlaceForFood(f);
    const source = grams !== undefined ? "measured" : isCondimentOrOil(f) ? "sufficient" : "estimated";
    const note = opts.note?.trim();
    nextItems[f.id] = {
      foodId: f.id,
      grams: amount,
      where,
      source,
      ...opts.excludeFromMain ? { excludeFromMain: true } : {},
      updatedAt,
      ...note ? { note } : {}
    };
    changed.push({ foodId: f.id, name: shownName(f), grams: amount, where, source });
  }
  const nextInv = { items: nextItems, updatedAt };
  await saveInventory(nextInv, root);
  const summary = changed.map((c) => {
    if (c.source === "sufficient") {
      return zh4 ? `${c.name} 够用（${inventoryPlaceLabel(c.where)}）` : `${c.name} sufficient (${inventoryPlaceLabel(c.where)})`;
    }
    if (c.source === "estimated") {
      return zh4 ? `${c.name} 约 ${c.grams}g（估算，${inventoryPlaceLabel(c.where)}）` : `${c.name} ~${c.grams}g (estimated, ${inventoryPlaceLabel(c.where)})`;
    }
    return zh4 ? `${c.name} ${c.grams}g（${inventoryPlaceLabel(c.where)}）` : `${c.name} ${c.grams}g (${inventoryPlaceLabel(c.where)})`;
  }).join(zh4 ? "、" : ", ");
  return ok({ inventory: nextInv, items: changed }, zh4 ? `已记录家庭库存：${summary}。` : `Recorded in home inventory: ${summary}.`);
}
async function removeInventoryItem(query, root = dataDir(), now = Date.now()) {
  const ctx = await loadContext(root, now);
  const zh4 = isZh();
  const candidates2 = findFoodCandidates(query);
  const nextItems = { ...ctx.inventory.items };
  const removed = [];
  if (candidates2.length > 0) {
    const matchedIds = isGenericCategoryQuery(query) ? candidates2.map((c) => c.id).filter((id) => (id in nextItems)) : candidates2.map((c) => c.id).filter((id) => (id in nextItems)).slice(0, 1);
    for (const id of matchedIds) {
      delete nextItems[id];
      removed.push(id);
    }
  } else if (query.trim() in nextItems) {
    const key2 = query.trim();
    delete nextItems[key2];
    removed.push(key2);
  }
  if (removed.length === 0) {
    return fail({ error: "not_found" }, zh4 ? `家庭库存中未找到“${query}”。` : `No item matching "${query}" in home inventory.`);
  }
  const nextInv = { items: nextItems, updatedAt: new Date(now).toISOString() };
  await saveInventory(nextInv, root);
  const names = removed.map((id) => foodLabel(id)).join(zh4 ? "、" : ", ");
  return ok({ inventory: nextInv, removed }, zh4 ? `已从家庭库存移除：${names}。` : `Removed from home inventory: ${names}.`);
}
async function clearInventory(root = dataDir(), now = Date.now()) {
  const ctx = await loadContext(root, now);
  const zh4 = isZh();
  const nextInv = { items: {}, updatedAt: new Date(now).toISOString() };
  await saveInventory(nextInv, root);
  return ok({ inventory: nextInv, clearedCount: Object.keys(ctx.inventory.items).length }, zh4 ? "已清空家庭库存。" : "Cleared home inventory.");
}
async function showShopping(root = dataDir()) {
  const ctx = await loadContext(root);
  const zh4 = isZh();
  const list4 = currentList(ctx.planFile.shopping);
  if (list4.length === 0) {
    return ok({ items: [], doneOn: ctx.planFile.shopping.doneOn }, zh4 ? "采买清单为空。" : "Shopping list is empty.");
  }
  const toBuy = list4.filter((i) => !isOnHand(i));
  const onHand = list4.filter((i) => isOnHand(i));
  const byCat = new Map;
  for (const item of toBuy) {
    const arr = byCat.get(item.category) ?? [];
    arr.push(item);
    byCat.set(item.category, arr);
  }
  const lines2 = [];
  if (ctx.planFile.shopping.doneOn) {
    lines2.push(zh4 ? `本次主采买已于 ${ctx.planFile.shopping.doneOn} 标记完成。` : `Main trip marked done on ${ctx.planFile.shopping.doneOn}.`);
  }
  lines2.push(zh4 ? `待采买（${toBuy.length} 项）：` : `To buy (${toBuy.length} items):`);
  for (const cat of CATEGORY_ORDER) {
    const rows = byCat.get(cat);
    if (!rows?.length)
      continue;
    lines2.push(`  [${categoryLabel(cat)}]`);
    for (const r of rows) {
      const note = shoppingNote(r);
      const after = r.afterDone ? zh4 ? "（补买）" : " (extra trip)" : "";
      const label = zh4 ? r.name : r.en || r.name;
      lines2.push(zh4 ? `    - ${label}：${r.qty} — ${note}（需在 ${r.neededBy} 前备齐）${after}` : `    - ${label}: ${r.qty} — ${note} (needed by ${r.neededBy})${after}`);
    }
  }
  if (onHand.length) {
    lines2.push(zh4 ? `家里已有 / 常备（${onHand.length} 项）：` : `Already at home / pantry (${onHand.length}):`);
    for (const r of onHand) {
      const label = zh4 ? r.name : r.en || r.name;
      lines2.push(zh4 ? `  - ${label}：${shoppingNote(r)}` : `  - ${label}: ${shoppingNote(r)}`);
    }
  }
  let rawWarnings = [];
  if (ctx.planFile.plan?.planner?.mode === "component" && ctx.charter && ctx.targets) {
    const checked = checkComponentRecord(ctx.planFile.plan, ctx.charter.profile, ctx.targets);
    if (checked) {
      rawWarnings = unusedInventoryRawWarnings(inventoryGramsMap(ctx.inventory), checked.result.shopping);
      if (rawWarnings.length) {
        lines2.push(zh4 ? "库存保鲜提醒：" : "Perishable inventory reminders:");
        for (const w of rawWarnings)
          lines2.push(`  - ${w.message}`);
      }
    }
  }
  const onHandIds = new Set(onHand.map((i) => i.foodId).filter((x) => Boolean(x)));
  const estNote = estimatedInventoryNote(ctx.inventory, onHandIds);
  if (estNote)
    lines2.push(estNote);
  return ok({ toBuy, onHand, doneOn: ctx.planFile.shopping.doneOn, ...rawWarnings.length ? { rawWarnings } : {} }, lines2.join(`
`));
}
async function setHave(foodQuery, grams, root = dataDir(), now = Date.now()) {
  const ctx = await loadContext(root, now);
  const zh4 = isZh();
  if (!ctx.planFile.plan) {
    return fail({ error: "no_plan" }, zh4 ? "当前没有生效的饮食计划。" : "No active meal plan.");
  }
  if (!Number.isFinite(grams) || grams < 0) {
    return fail({ error: "invalid_grams" }, zh4 ? "克数必须是非负数字。" : "Grams must be >= 0.");
  }
  const activeIds = new Set(currentList(ctx.planFile.shopping).map((i) => i.foodId).filter((x) => Boolean(x)));
  const candidates2 = findFoodCandidates(foodQuery);
  if (candidates2.length === 0) {
    return fail({ error: "unknown_food" }, zh4 ? `无法将“${foodQuery}”匹配到内置食材。` : `Could not match "${foodQuery}" to a built-in food.`);
  }
  const targets = isGenericCategoryQuery(foodQuery) ? (() => {
    const onList = candidates2.filter((c) => activeIds.has(c.id));
    return onList.length > 0 ? onList : [candidates2[0]];
  })() : [candidates2.find((c) => activeIds.has(c.id)) ?? candidates2[0]];
  const nextHave = { ...ctx.planFile.shopping.have };
  const nextInvItems = { ...ctx.inventory.items };
  const updatedAt = new Date(now).toISOString();
  const plannedById = {};
  for (const f of targets) {
    if (grams === 0) {
      delete nextHave[f.id];
      plannedById[f.id] = 0;
    } else {
      const plannedGrams = dryToPlannedGrams(f.id, grams);
      nextHave[f.id] = plannedGrams;
      plannedById[f.id] = plannedGrams;
      nextInvItems[f.id] = {
        foodId: f.id,
        grams: Math.round(grams),
        where: nextInvItems[f.id]?.where ?? defaultPlaceForFood(f),
        updatedAt
      };
    }
  }
  let nextShopping = { ...ctx.planFile.shopping, have: nextHave };
  if (ctx.planFile.plan.planner && ctx.charter && ctx.targets) {
    if (ctx.planFile.plan.planner.mode === "component") {
      const checked = checkComponentRecord(ctx.planFile.plan, ctx.charter.profile, ctx.targets);
      if (checked?.result.plan) {
        nextShopping = reconcileShoppingList(nextShopping, componentShoppingList(checked.result.plan, checked.draft, ctx.planFile.plan, ctx.charter.profile.people, nextHave));
      }
    } else {
      const checked = checkPlannerRecord(ctx.planFile.plan, ctx.charter.profile, ctx.targets);
      const again = plannerSolveOf(checked);
      if (again) {
        nextShopping = reconcileShoppingList(nextShopping, plannerShoppingList(again.solved, again.draft, ctx.planFile.plan, ctx.charter.profile.people, nextHave));
      }
    }
  }
  await savePlanFile({ ...ctx.planFile, shopping: nextShopping }, root, "shopping-have");
  if (grams > 0) {
    await saveInventory({ items: nextInvItems, updatedAt }, root);
  }
  const currentItems = currentList(nextShopping);
  const updatedItems = targets.map((f) => currentItems.find((i) => i.foodId === f.id) ?? null);
  const first = targets[0];
  const firstItem = updatedItems[0] ?? null;
  let text;
  if (grams === 0) {
    const names = targets.map((f) => zh4 ? shownName(f) : `${f.en} (${f.id})`).join(zh4 ? "、" : ", ");
    text = zh4 ? `已清除 ${names} 的家里已有数量。` : `Cleared on-hand quantity for ${names}.`;
  } else {
    const parts = targets.map((f, idx) => {
      const item = updatedItems[idx];
      const planned = plannedById[f.id] ?? Math.round(grams);
      const dryNote = planned !== Math.round(grams) ? zh4 ? `（折合熟重/泡发 ${planned}g）` : ` (~${planned}g cooked/soaked)` : "";
      if (zh4) {
        return `${shownName(f)} ${Math.round(grams)}g${dryNote}${item ? ` → ${item.qty}（${shoppingNote(item)}）` : ""}`;
      }
      return `${Math.round(grams)}g of ${f.en} (${f.id}) on hand${dryNote}${item ? ` -> ${item.qty} (${shoppingNote(item)})` : ""}`;
    });
    text = zh4 ? `已记录家里已有：${parts.join("；")}。` : targets.length === 1 ? `Recorded ${parts[0]}.` : `Recorded on hand: ${parts.join("; ")}.`;
  }
  return ok({
    foodId: first.id,
    foodIds: targets.map((f) => f.id),
    grams,
    plannedGrams: plannedById[first.id] ?? 0,
    item: firstItem,
    items: updatedItems
  }, text);
}
async function addShoppingItem(input, root = dataDir()) {
  const ctx = await loadContext(root);
  const doneOn = ctx.planFile.shopping.doneOn;
  if (doneOn && !input.today) {
    return fail({ error: "trip_done", doneOn }, `This trip was marked done on ${doneOn}. Pass --today if you are stopping by a store today.`);
  }
  const cat = CATEGORY_ORDER.includes(input.category) ? input.category : "other";
  const keeps = KEEPS_ORDER.includes(input.keeps) ? input.keeps : "w1";
  const item = {
    name: input.name.trim(),
    en: input.name.trim().toLowerCase(),
    qty: input.qty?.trim() ?? "",
    category: cat,
    keeps,
    neededBy: ctx.today,
    freezeOnArrival: false,
    ...doneOn && input.today ? { afterDone: true } : {}
  };
  const nextShopping = addReaderItem(ctx.planFile.shopping, item);
  if (nextShopping === ctx.planFile.shopping) {
    return ok({ added: false }, `"${item.name}" is already on the shopping list.`);
  }
  await savePlanFile({ ...ctx.planFile, shopping: nextShopping }, root, "shopping-add");
  return ok({ added: true, item }, `Added "${item.name}"${item.qty ? ` (${item.qty})` : ""} to shopping list.`);
}
async function removeShoppingItem2(name, root = dataDir()) {
  const ctx = await loadContext(root);
  const hit = removeShoppingItem(ctx.planFile.shopping, name.trim());
  if (!hit)
    return fail({ error: "not_found" }, `No item matching "${name}" on the shopping list.`);
  await savePlanFile({ ...ctx.planFile, shopping: hit.state }, root, "shopping-remove");
  return ok({ removed: hit.removed }, `Removed "${hit.removed.en || hit.removed.name}" from the shopping list.`);
}
async function replaceShoppingItem2(from, to, qty = "", root = dataDir()) {
  const ctx = await loadContext(root);
  const hit = replaceShoppingItem(ctx.planFile.shopping, from.trim(), {
    name: to.trim(),
    en: to.trim().toLowerCase(),
    qty: qty.trim()
  });
  if (!hit)
    return fail({ error: "not_found" }, `No item matching "${from}" on the shopping list.`);
  await savePlanFile({ ...ctx.planFile, shopping: hit.state }, root, "shopping-replace");
  return ok({ replaced: hit.line }, `Replaced "${from}" with "${hit.line.name}".`);
}
async function markShoppingDone2(root = dataDir(), now = Date.now()) {
  const ctx = await loadContext(root, now);
  const zh4 = isZh();
  const nextShopping = markShoppingDone(ctx.planFile.shopping, ctx.today);
  await savePlanFile({ ...ctx.planFile, shopping: nextShopping }, root, "shopping-done");
  let storage = null;
  if (ctx.planFile.plan?.planner && ctx.charter && ctx.targets) {
    const profile = ctx.charter.profile;
    const people = profile.people ?? 1;
    const have = ctx.planFile.shopping.have;
    if (ctx.planFile.plan.planner.mode === "component") {
      const checked = checkComponentRecord(ctx.planFile.plan, profile, ctx.targets);
      if (checked?.result.plan) {
        storage = planComponentStorage({
          draft: checked.draft,
          plan: checked.result.plan,
          shopping: componentPackList(checked.result.plan, checked.draft, people).map((line2) => lessHave(line2, have[line2.food])),
          profile,
          library: checked.lib,
          people,
          inventoryGrams: inventoryGramsMap(ctx.inventory)
        });
      }
    } else {
      const checked = checkPlannerRecord(ctx.planFile.plan, profile, ctx.targets);
      if (checked?.result.plan) {
        storage = planStorage({
          draft: checked.draft,
          plan: checked.result.plan,
          shopping: packList(checked.result.plan, checked.draft, people).map((line2) => lessHave(line2, have[line2.food])),
          profile,
          library: checked.lib,
          people
        });
      }
    }
  }
  const carried = carryoverFromStorage(ctx.inventory, storage, currentList(ctx.planFile.shopping), now);
  if (carried.added.length > 0) {
    await saveInventory(carried.inventory, root);
  }
  const base = zh4 ? `已标记本次采买完成（${ctx.today}）。` : `Marked shopping trip done on ${ctx.today}.`;
  const carriedLine = carried.added.length ? zh4 ? `
已自动结转到家庭库存：${carried.added.map((a) => `${foodLabel(a.foodId)} ${a.grams}g（${inventoryPlaceLabel(a.where)}）`).join("、")}。` : `
Carried over to home inventory: ${carried.added.map((a) => `${foodLabel(a.foodId)} ${a.grams}g (${inventoryPlaceLabel(a.where)})`).join(", ")}.` : "";
  return ok({ doneOn: ctx.today, carriedOver: carried.added }, `${base}${carriedLine}`);
}
function computeComponentPrepKey(solved, draft, sessionId, devices, burners, people) {
  const pots = solved.batches.filter((b) => b.session === sessionId).map((b) => ({
    id: b.id,
    food: b.food,
    portions: b.meals.length * people,
    grams: Math.round(b.totalGrams * people)
  }));
  const raw = JSON.stringify({
    v: 3,
    mode: "component",
    pots,
    devices: [...devices].sort(),
    burners,
    batches: draft.batches.filter((b) => b.session === sessionId).map((b) => [b.id, b.rawG ?? null])
  });
  return createHash2("sha256").update(raw).digest("hex").slice(0, 16);
}
function computePrepKey(solved, draft, sessionId, devices, burners, people) {
  const pots = solved.batches.filter((b) => b.session === sessionId).map((b) => ({
    id: b.id,
    dish: b.dish,
    portions: b.meals.length * people,
    rows: b.lines.map((l) => `${l.food}:${Math.round(l.grams * people)}`).sort()
  }));
  const raw = JSON.stringify({
    v: 1,
    pots,
    devices: [...devices].sort(),
    burners,
    batches: draft.batches.filter((b) => b.session === sessionId).map((b) => [b.id, b.rawG ?? null])
  });
  return createHash2("sha256").update(raw).digest("hex").slice(0, 16);
}
function selectSession(rec, rawSessions, requestedSessionId) {
  const sorted = sortSessions(rawSessions);
  if (!sorted.length) {
    return { ok: false, error: "no_prep", message: "No batch-prep session in the active meal plan." };
  }
  const summaries = sorted.map((s, idx) => ({
    id: s.id,
    day: s.day,
    date: addDays(rec.start, s.day - 1),
    part: s.part,
    prepped: isSessionPrepped(rec, s.id, idx === 0)
  }));
  if (requestedSessionId !== undefined && requestedSessionId.trim() !== "") {
    const target = requestedSessionId.trim();
    const idx = sorted.findIndex((s) => s.id === target);
    if (idx === -1) {
      const ids = sorted.map((s) => s.id);
      return {
        ok: false,
        error: "unknown_session",
        message: `Unknown prep session "${target}". Available session(s): ${ids.join(", ")}.`,
        availableSessions: ids
      };
    }
    return { ok: true, session: sorted[idx], isFirst: idx === 0, summaries };
  }
  const nextPendingIdx = summaries.findIndex((s) => !s.prepped);
  const pickIdx = nextPendingIdx !== -1 ? nextPendingIdx : sorted.length - 1;
  return { ok: true, session: sorted[pickIdx], isFirst: pickIdx === 0, summaries };
}
function resolvePrepContext(ctx, requestedSessionId) {
  const plan = ctx.planFile.plan;
  if (!plan?.planner || !ctx.charter || !ctx.targets) {
    return { ok: false, error: "no_prep", message: "No batch-prep session in the active meal plan." };
  }
  const profile = ctx.charter.profile;
  const devices = [...kitchenOf(profile)].sort();
  const burners = kitchenFor(profile).burners;
  const people = profile.people ?? 1;
  const have = ctx.planFile.shopping.have;
  if (plan.planner.mode === "component") {
    const checked2 = checkComponentRecord(plan, profile, ctx.targets);
    const baseSolved = checked2?.result.plan;
    const baseDraft = checked2?.draft;
    if (!checked2 || !baseSolved || !baseDraft) {
      return { ok: false, error: "no_prep", message: "No batch-prep session in the active meal plan." };
    }
    const sel2 = selectSession(plan.planner, baseDraft.sessions, requestedSessionId);
    if (!sel2.ok)
      return sel2;
    const session2 = sel2.session;
    const sessionPrepped = isSessionPrepped(plan.planner, session2.id, sel2.isFirst);
    const solved2 = sessionPrepped ? baseSolved : madeOnlyComponentPlan(baseSolved, plan, plan.planner.start);
    const draft2 = sessionPrepped ? baseDraft : madeOnlyComponentDraft(baseDraft, plan, plan.planner.start);
    const packLines = componentPackList(solved2, draft2, people).map((line2) => lessHave(line2, have[line2.food]));
    const invGrams = inventoryGramsMap(ctx.inventory);
    const sp2 = planComponentStorage({
      draft: draft2,
      plan: solved2,
      shopping: packLines,
      profile,
      library: checked2.lib,
      people,
      inventoryGrams: invGrams
    });
    const rawWarnings = unusedInventoryRawWarnings(invGrams, packLines);
    const sessionBatches2 = draft2.batches.filter((b) => b.session === session2.id);
    const measuredById = new Map(sessionBatches2.map((b) => {
      const sb = solved2.batches.find((x) => x.id === b.id);
      return [b.id, prepMeasureGrams(b.food, (sb?.totalGrams ?? 0) * people)];
    }));
    const routes = resolveSessionComponentRoutes(sessionBatches2.map((b) => ({
      id: b.id,
      food: b.food,
      kind: b.kind,
      method: b.method,
      prepGrams: measuredById.get(b.id).prepGrams
    })), checked2.lib.kitchen, burners);
    const zh5 = isZh();
    const pots2 = sessionBatches2.map((b) => {
      const food = foodById(b.food);
      const measured = measuredById.get(b.id);
      const route2 = routes.get(b.id);
      const name = food ? shownName(food) : b.food;
      return {
        id: b.id,
        dish: b.food,
        name,
        method: zh5 ? route2.zh : route2.en,
        equipment: route2.device === "counter" ? [] : [route2.device],
        portions: b.meals.length * people,
        rows: [
          {
            food: b.food,
            name,
            grams: measured.prepGrams,
            ...measured.basis === "dry_for_cooked" ? { weightBasis: measured.basis, cookedGrams: measured.cookedGrams } : {}
          }
        ]
      };
    });
    const scopedSp = scopeComponentStorageToSession(sp2, draft2, session2.id, sel2.isFirst, people);
    const rawDefaultSteps = defaultComponentPrepSteps(draft2, solved2, devices, people, session2.id, burners);
    const defaultSteps = rawDefaultSteps.length ? renumber(rawDefaultSteps, schedule(rawDefaultSteps, { burners }).order) : undefined;
    const sortedSessions = sortSessions(draft2.sessions);
    const flavorIds = [];
    const seenFlavorIds = new Set;
    const addFlavor = (sauceId) => {
      if (!sauceId || seenFlavorIds.has(sauceId))
        return;
      seenFlavorIds.add(sauceId);
      flavorIds.push(sauceId);
    };
    for (const b of sessionBatches2) {
      for (const m of b.meals) {
        const plate = draft2.days[m.day - 1]?.[m.slot];
        if (plate?.sauce)
          addFlavor(plate.sauce);
      }
    }
    if (!flavorIds.length) {
      draft2.days.forEach((d, idx) => {
        const day = idx + 1;
        for (const slot of ["lunch", "dinner"]) {
          if (sessionForMeal(sortedSessions, { day, slot })?.id === session2.id) {
            addFlavor(d[slot].sauce);
          }
        }
      });
    }
    const flavors = flavorIds.flatMap((fid) => {
      const s = sauceById(fid);
      if (!s)
        return [];
      const t2 = sauceTotals(s);
      const servingG = Math.round(s.lines.reduce((sum, l) => sum + l.grams, 0) * 10) / 10;
      const ingredients = s.custom ? zh5 ? "外购/自建蘸料（按营养标签计）" : "Store-bought/custom dip (label nutrition)" : s.lines.map((l) => `${foodLabel(l.food)} ${l.grams}g`).join(zh5 ? "、" : ", ");
      return [
        {
          id: s.id,
          name: zh5 ? s.name : s.nameEn,
          custom: Boolean(s.custom),
          servingG,
          kcal: Math.round(t2.kcal),
          fat: Math.round(t2.addedFat * 10) / 10,
          sodiumMg: Math.round(t2.sodium),
          ingredients,
          note: zh5 ? s.note : s.noteEn
        }
      ];
    });
    return {
      ok: true,
      prep: {
        mode: "component",
        plan,
        profile,
        lib: checked2.lib,
        batchIds: sessionBatches2.map((b) => b.id),
        pots: pots2,
        ...flavors.length ? { flavors } : {},
        sessionId: session2.id,
        sessionDate: addDays(plan.planner.start, session2.day - 1),
        sessionPart: session2.part,
        isFirstSession: sel2.isFirst,
        sessions: sel2.summaries,
        devices,
        burners,
        key: computeComponentPrepKey(solved2, draft2, session2.id, devices, burners, people),
        storage: formatComponentStorageText(scopedSp, draft2, checked2.lib),
        ...defaultSteps ? { defaultSteps } : {},
        ...rawWarnings.length ? { rawWarnings } : {}
      }
    };
  }
  const checked = checkPlannerRecord(plan, profile, ctx.targets);
  const solved = checked?.result.plan;
  const draft = checked?.draft;
  if (!checked || !solved || !draft) {
    return { ok: false, error: "no_prep", message: "No batch-prep session in the active meal plan." };
  }
  const sel = selectSession(plan.planner, draft.sessions, requestedSessionId);
  if (!sel.ok)
    return sel;
  const session = sel.session;
  const sp = checked.result.storage && Object.keys(have).length === 0 ? checked.result.storage : planStorage({
    draft,
    plan: solved,
    shopping: packList(solved, draft, people).map((line2) => lessHave(line2, have[line2.food])),
    profile,
    library: checked.lib,
    people
  });
  const formatted = storageText(sp, checked.lib);
  const hasRiceBatches = (sp.riceBatches?.length ?? 0) > 0 || (formatted.rices?.length ?? 0) > 0;
  const sessionRice = formatted.rices?.find((r) => r.sessionId === session.id) ?? null;
  const storage = hasRiceBatches ? { ...formatted, rice: sessionRice ? { name: sessionRice.name, detail: sessionRice.detail } : null } : formatted;
  const sessionBatches = draft.batches.filter((b) => b.session === session.id);
  const zh4 = isZh();
  const pots = sessionBatches.map((b) => {
    const dish2 = checked.lib.dish(b.dish);
    const solvedBatch = solved.batches.find((sb) => sb.id === b.id);
    return {
      id: b.id,
      dish: b.dish,
      name: dishLabel(dish2, b.dish),
      method: dish2 ? zh4 ? dish2.summary : dish2.summaryEn : "",
      equipment: dish2?.equipment ?? [],
      portions: b.meals.length * people,
      rows: (solvedBatch?.lines ?? []).map((l) => ({
        food: l.food,
        name: foodLabel(l.food),
        grams: Math.round(l.grams * people)
      }))
    };
  });
  return {
    ok: true,
    prep: {
      mode: "dish",
      plan,
      profile,
      lib: checked.lib,
      batchIds: sessionBatches.map((b) => b.id),
      pots,
      sessionId: session.id,
      sessionDate: addDays(plan.planner.start, session.day - 1),
      sessionPart: session.part,
      isFirstSession: sel.isFirst,
      sessions: sel.summaries,
      devices,
      burners,
      key: computePrepKey(solved, draft, session.id, devices, burners, people),
      storage
    }
  };
}
function stepByNumOrId(view, raw) {
  const s = String(raw).trim();
  const n = Number(s);
  if (Number.isInteger(n) && n >= 1) {
    const numbered = view.steps.find((st2) => st2.n === n);
    if (!numbered)
      return null;
    const waits = view.steps.filter((w) => w.under === numbered.id);
    if (numbered.status === "done") {
      const openWait = waits.find((w) => w.status !== "done");
      if (openWait)
        return openWait.id;
    }
    return numbered.id;
  }
  return view.steps.find((st2) => st2.id === s)?.id ?? null;
}
function nextWaitDue(view, nowMin) {
  const waiting = view.steps.filter((s) => s.status === "waiting" && s.end > nowMin).sort((a, b) => a.end - b.end);
  const first = waiting[0];
  if (!first)
    return null;
  return { stepId: first.id, text: first.text, inMin: Math.max(0, first.end - nowMin) };
}
function formatTimelineLines(view) {
  const zh4 = isZh();
  const statusLabel = (st2) => {
    if (!zh4)
      return st2;
    if (st2 === "done")
      return "已完成";
    if (st2 === "waiting")
      return "等待中";
    if (st2 === "doing")
      return "进行中";
    return "待开始";
  };
  const lines2 = [];
  for (const s of view.steps) {
    const tag2 = s.n !== null ? `${s.n}.` : zh4 ? "   随后：" : "   after:";
    const dur = zh4 ? `${s.activeMin ? `动手 ${s.activeMin} 分钟` : ""}${s.activeMin && s.waitMin ? " + " : ""}${s.waitMin ? `等待 ${s.waitMin} 分钟` : ""}` : `${s.activeMin ? `${s.activeMin}m active` : ""}${s.activeMin && s.waitMin ? " + " : ""}${s.waitMin ? `${s.waitMin}m wait` : ""}`;
    const timing = view.started ? `t+${s.start}..${s.end}m` : zh4 ? `第 ${s.start}..${s.end} 分钟` : `min ${s.start}..${s.end}`;
    lines2.push(`${tag2} [${statusLabel(s.status)}] ${s.text} (${s.deviceLabel}, ${dur || (zh4 ? "0 分钟" : "0m")}, ${timing})`);
  }
  return lines2;
}
async function showPrep(root = dataDir(), now = Date.now(), sessionId) {
  const ctx = await loadContext(root, now);
  const zh4 = isZh();
  const resolved = resolvePrepContext(ctx, sessionId);
  if (!resolved.ok) {
    if (resolved.error === "unknown_session") {
      return fail({ error: resolved.error, sessionId, sessions: resolved.availableSessions }, resolved.message);
    }
    return ok({ prep: null }, resolved.message);
  }
  const prep = resolved.prep;
  const pots = prep.pots;
  const steps = ctx.planFile.prepSteps[prep.key] ?? prep.defaultSteps ?? null;
  const run = runFor(getSessionPrepRun(prep.plan.planner, prep.sessionId, prep.isFirstSession), prep.key);
  const view = steps ? timelineView({
    steps: withPackStep(steps),
    kitchen: { burners: prep.burners },
    boxes: prep.profile.boxes !== false,
    run,
    now
  }) : null;
  const sessionIdx = prep.sessions.findIndex((s) => s.id === prep.sessionId) + 1;
  const sessionHeader = zh4 ? prep.sessions.length > 1 ? `备餐场次 ${prep.sessionId}（${sessionIdx}/${prep.sessions.length}）：${prep.sessionDate}（${weekdayName(prep.sessionDate)}，${partLabel(prep.sessionPart)}）| key=${prep.key}` : `备餐场次 ${prep.sessionId}：${prep.sessionDate}（${weekdayName(prep.sessionDate)}，${partLabel(prep.sessionPart)}）| key=${prep.key}` : prep.sessions.length > 1 ? `Prep session ${prep.sessionId} (${sessionIdx}/${prep.sessions.length}): ${prep.sessionDate} (${weekdayName(prep.sessionDate)}, ${prep.sessionPart}) | key=${prep.key}` : `Prep session ${prep.sessionId}: ${prep.sessionDate} (${weekdayName(prep.sessionDate)}, ${prep.sessionPart}) | key=${prep.key}`;
  const lines2 = zh4 ? [
    sessionHeader,
    ...prep.sessions.length > 1 ? [
      `场次：${prep.sessions.map((s) => `${s.id}（${s.date} ${partLabel(s.part)}，${s.prepped ? "已完成" : "待办"}）`).join("，")}`
    ] : [],
    `厨具：${prep.devices.map(equipLabel).join("、")}（${prep.burners} 个灶眼）| 分装餐盒：${prep.profile.boxes !== false ? "是" : "否"}`,
    "本轮备餐：",
    ...pots.map((p) => `  - [${p.id}] ${p.name}（${p.portions} 份）：${p.method}
    食材：${p.rows.map((r) => r.weightBasis === "dry_for_cooked" && r.cookedGrams ? `${r.name} ${r.grams}g 干米 → 约 ${r.cookedGrams}g 熟` : `${r.name} ${r.grams}g`).join("、")}`),
    ...prep.storage.rice ? [`米饭：${prep.storage.rice.detail}`] : [],
    ...prep.flavors?.length ? [
      "本轮搭配蘸料/风味：",
      ...prep.flavors.map((fl) => `  - ${fl.name}${fl.custom ? " [自建/外购]" : ""}（${fl.servingG}g，约 ${fl.kcal} kcal / ${fl.sodiumMg}mg 钠）：${fl.ingredients}`)
    ] : [],
    "容器：",
    ...prep.storage.containers.map((c) => `  - ${c.name}：${c.count}`),
    "收纳方式：",
    ...prep.storage.places.flatMap((pl) => [
      `  [${pl.label}]`,
      ...pl.rows.map((r) => `    - ${r.name}：${r.detail}${r.until ? `（${r.until}）` : ""}`)
    ]),
    ...prep.rawWarnings?.length ? [
      "库存保鲜提醒：",
      ...prep.rawWarnings.map((w) => `  - ${w.message}`)
    ] : [],
    ...view ? ["并行时间线：", ...formatTimelineLines(view)] : ["并行时间线：尚未上传备餐步骤。开始前请先生成 PrepStep[] 并调用 `health-partner cooking prep set-steps`。"]
  ] : [
    sessionHeader,
    ...prep.sessions.length > 1 ? [
      `Sessions: ${prep.sessions.map((s) => `${s.id} (${s.date} ${s.part}, ${s.prepped ? "done" : "pending"})`).join(", ")}`
    ] : [],
    `Kitchen: ${prep.devices.join(", ")} (${prep.burners} burners) | Boxes: ${prep.profile.boxes !== false}`,
    "Pots:",
    ...pots.map((p) => `  - [${p.id}] ${p.name} (${p.portions} portions): ${p.method}
    Ingredients: ${p.rows.map((r) => r.weightBasis === "dry_for_cooked" && r.cookedGrams ? `${r.name} ${r.grams}g dry (~${r.cookedGrams}g cooked)` : `${r.name} ${r.grams}g`).join(", ")}`),
    ...prep.storage.rice ? [`Rice: ${prep.storage.rice.detail}`] : [],
    ...prep.flavors?.length ? [
      "Paired dips / flavors:",
      ...prep.flavors.map((fl) => `  - ${fl.name}${fl.custom ? " [custom]" : ""} (${fl.servingG}g, ~${fl.kcal} kcal / ${fl.sodiumMg}mg Na): ${fl.ingredients}`)
    ] : [],
    "Containers:",
    ...prep.storage.containers.map((c) => `  - ${c.name}: ${c.count}`),
    "Storage:",
    ...prep.storage.places.flatMap((pl) => [
      `  [${pl.label}]`,
      ...pl.rows.map((r) => `    - ${r.name}: ${r.detail} (${r.until})`)
    ]),
    ...prep.rawWarnings?.length ? [
      "Perishable inventory reminders:",
      ...prep.rawWarnings.map((w) => `  - ${w.message}`)
    ] : [],
    ...view ? ["Timeline:", ...formatTimelineLines(view)] : ["Timeline: No prep steps uploaded yet. Generate PrepStep[] and call `health-partner cooking prep set-steps` before starting."]
  ];
  return ok({
    key: prep.key,
    sessionId: prep.sessionId,
    sessions: prep.sessions,
    date: prep.sessionDate,
    part: prep.sessionPart,
    pots,
    ...prep.flavors?.length ? { flavors: prep.flavors } : {},
    storage: prep.storage,
    ...prep.rawWarnings?.length ? { rawWarnings: prep.rawWarnings } : {},
    devices: prep.devices,
    burners: prep.burners,
    steps: steps ?? null,
    view
  }, lines2.join(`
`));
}
async function setPrepSteps(raw, root = dataDir(), now = Date.now(), sessionId) {
  const ctx = await loadContext(root, now);
  const resolved = resolvePrepContext(ctx, sessionId);
  if (!resolved.ok) {
    return fail({ error: resolved.error, ...resolved.availableSessions ? { sessions: resolved.availableSessions } : {} }, resolved.message);
  }
  const prep = resolved.prep;
  const potIds = new Set(prep.batchIds);
  if (prep.storage.rice)
    potIds.add(RICE_POT);
  const payload = Array.isArray(raw) ? { steps: raw } : raw;
  const parsed = readPrepSteps(payload, {
    pots: potIds,
    devices: new Set(prep.devices)
  });
  if (!parsed.ok) {
    return fail({ error: parsed.error }, `Prep steps rejected: ${parsed.error}`);
  }
  const kitchen = { burners: prep.burners };
  const initial = schedule(parsed.value, kitchen);
  const ordered = renumber(parsed.value, initial.order);
  const nextSteps = { ...ctx.planFile.prepSteps, [prep.key]: ordered };
  await savePlanFile({ ...ctx.planFile, prepSteps: nextSteps }, root, "prep-steps");
  const withPack = withPackStep(ordered);
  const view = timelineView({
    steps: withPack,
    kitchen,
    boxes: prep.profile.boxes !== false,
    run: null,
    now
  });
  const mins = timelineMinutes(ordered, kitchen);
  return ok({ key: prep.key, sessionId: prep.sessionId, ...mins, view }, `Saved ${ordered.length} prep steps for session ${prep.sessionId} (~${mins.activeMin}m active, ~${mins.totalMin}m total):
${formatTimelineLines(view).join(`
`)}`);
}
async function startPrep(root = dataDir(), now = Date.now(), sessionId) {
  const ctx = await loadContext(root, now);
  const resolved = resolvePrepContext(ctx, sessionId);
  if (!resolved.ok) {
    return fail({ error: resolved.error, ...resolved.availableSessions ? { sessions: resolved.availableSessions } : {} }, resolved.message);
  }
  const prep = resolved.prep;
  const steps = ctx.planFile.prepSteps[prep.key] ?? prep.defaultSteps;
  if (!steps)
    return fail({ error: "no_steps" }, `Upload prep steps for session ${prep.sessionId} with \`cooking prep set-steps\` before starting.`);
  const existing = runFor(getSessionPrepRun(prep.plan.planner, prep.sessionId, prep.isFirstSession), prep.key);
  const run = existing ?? startRun(prep.key, now);
  if (!existing && prep.plan.planner) {
    const nextPlan = {
      ...prep.plan,
      planner: {
        ...prep.plan.planner,
        prepRun: run,
        prepRuns: { ...prep.plan.planner.prepRuns ?? {}, [prep.sessionId]: run }
      }
    };
    await savePlanFile({ ...ctx.planFile, plan: nextPlan }, root);
  }
  const view = timelineView({
    steps: withPackStep(steps),
    kitchen: { burners: prep.burners },
    boxes: prep.profile.boxes !== false,
    run,
    now
  });
  const nowLine = sayNow(view);
  const nextLine = sayNext(view);
  const leftLine = sayLeft(view);
  const due = nextWaitDue(view, runMinute(run, now));
  return ok({
    key: prep.key,
    sessionId: prep.sessionId,
    startedAt: run.startedAt,
    now: nowLine,
    next: nextLine,
    left: leftLine,
    nextWaitDue: due,
    view
  }, `${nowLine}
${nextLine}
${leftLine}`);
}
async function prepEvent(stepRef, eventKind, minutes, root = dataDir(), now = Date.now(), sessionId) {
  const ctx = await loadContext(root, now);
  const resolved = resolvePrepContext(ctx, sessionId);
  if (!resolved.ok) {
    return fail({ error: resolved.error, ...resolved.availableSessions ? { sessions: resolved.availableSessions } : {} }, resolved.message);
  }
  const prep = resolved.prep;
  const steps = ctx.planFile.prepSteps[prep.key] ?? prep.defaultSteps;
  if (!steps)
    return fail({ error: "no_steps" }, `No prep steps stored for session ${prep.sessionId}.`);
  const run = runFor(getSessionPrepRun(prep.plan.planner, prep.sessionId, prep.isFirstSession), prep.key);
  if (!run)
    return fail({ error: "not_started" }, `Prep session ${prep.sessionId} has not started yet. Call \`cooking prep start\` first.`);
  const allSteps = withPackStep(steps);
  const kitchen = { burners: prep.burners };
  const beforeView = timelineView({
    steps: allSteps,
    kitchen,
    boxes: prep.profile.boxes !== false,
    run,
    now
  });
  const stepId = stepByNumOrId(beforeView, stepRef);
  if (!stepId) {
    return fail({ error: "unknown_step" }, `No step matching "${stepRef}".`);
  }
  const nowMin = runMinute(run, now);
  const res = reschedule(allSteps, kitchen, run, {
    step: stepId,
    event: eventKind,
    ...eventKind === "more" ? { minutes: minutes ?? MORE_DEFAULT_MIN } : {}
  }, nowMin);
  if (!res.applied) {
    return fail({ error: "not_applied", stepId }, `Step "${stepRef}" could not be updated (already done or unknown).`);
  }
  if (prep.plan.planner) {
    const nextPlan = {
      ...prep.plan,
      planner: {
        ...prep.plan.planner,
        prepRun: res.run,
        prepRuns: { ...prep.plan.planner.prepRuns ?? {}, [prep.sessionId]: res.run }
      }
    };
    await savePlanFile({ ...ctx.planFile, plan: nextPlan }, root);
  }
  const afterView = timelineView({
    steps: allSteps,
    kitchen,
    boxes: prep.profile.boxes !== false,
    run: res.run,
    now
  });
  const nowLine = sayNow(afterView);
  const nextLine = sayNext(afterView);
  const leftLine = sayLeft(afterView);
  const due = nextWaitDue(afterView, nowMin);
  const finished = afterView.steps.every((s) => s.status === "done");
  return ok({ applied: true, sessionId: prep.sessionId, stepId, finished, now: nowLine, next: nextLine, left: leftLine, nextWaitDue: due, view: afterView }, `${nowLine}
${nextLine}
${leftLine}`);
}
async function prepStatus(root = dataDir(), now = Date.now(), sessionId) {
  const ctx = await loadContext(root, now);
  const resolved = resolvePrepContext(ctx, sessionId);
  if (!resolved.ok) {
    return fail({ error: resolved.error, ...resolved.availableSessions ? { sessions: resolved.availableSessions } : {} }, resolved.message);
  }
  const prep = resolved.prep;
  const steps = ctx.planFile.prepSteps[prep.key] ?? prep.defaultSteps;
  if (!steps)
    return fail({ error: "no_steps" }, `No prep steps stored for session ${prep.sessionId}.`);
  const run = runFor(getSessionPrepRun(prep.plan.planner, prep.sessionId, prep.isFirstSession), prep.key);
  const view = timelineView({
    steps: withPackStep(steps),
    kitchen: { burners: prep.burners },
    boxes: prep.profile.boxes !== false,
    run,
    now
  });
  const nowLine = sayNow(view);
  const nextLine = sayNext(view);
  const leftLine = sayLeft(view);
  const nowMin = run ? runMinute(run, now) : 0;
  const due = run ? nextWaitDue(view, nowMin) : null;
  const finished = view.steps.every((s) => s.status === "done");
  const lines2 = [
    nowLine,
    nextLine,
    leftLine,
    ...due ? [`Next timer due: ${due.text} in ${due.inMin} min`] : [],
    ...formatTimelineLines(view)
  ];
  return ok({
    sessionId: prep.sessionId,
    sessions: prep.sessions,
    started: view.started,
    finished,
    now: nowLine,
    next: nextLine,
    left: leftLine,
    nextWaitDue: due,
    view
  }, lines2.join(`
`));
}
async function finishPrep(root = dataDir(), now = Date.now(), sessionId) {
  const ctx = await loadContext(root, now);
  const zh4 = isZh();
  const plan = ctx.planFile.plan;
  if (!plan?.planner)
    return fail({ error: "no_prep" }, zh4 ? "当前没有可标记完成的备餐计划。" : "No planner meal plan to mark prepped.");
  const resolved = resolvePrepContext(ctx, sessionId);
  if (!resolved.ok) {
    if (resolved.error === "unknown_session") {
      return fail({ error: resolved.error, sessionId, sessions: resolved.availableSessions }, resolved.message);
    }
    if (sessionId) {
      return fail({ error: resolved.error }, resolved.message);
    }
    const nextPlan2 = {
      ...plan,
      planner: { ...plan.planner, preppedAt: now },
      revision: plan.revision + 1
    };
    await savePlanFile({ ...ctx.planFile, plan: nextPlan2 }, root, "prep-done");
    return ok({ preppedAt: now }, zh4 ? "已标记备餐完成。" : "Batch prep marked complete.");
  }
  const prep = resolved.prep;
  const nextPreppedBySession = {
    ...plan.planner.preppedBySession ?? {},
    [prep.sessionId]: now
  };
  const updatedSessions = prep.sessions.map((s, idx) => ({
    ...s,
    prepped: Boolean(nextPreppedBySession[s.id] ?? (idx === 0 ? plan.planner.preppedAt : undefined))
  }));
  const allDone2 = updatedSessions.every((s) => s.prepped);
  const nextPending = updatedSessions.find((s) => !s.prepped) ?? null;
  const nextPlan = {
    ...plan,
    planner: {
      ...plan.planner,
      preppedBySession: nextPreppedBySession,
      ...allDone2 ? { preppedAt: now } : {}
    },
    revision: plan.revision + 1
  };
  await savePlanFile({ ...ctx.planFile, plan: nextPlan }, root, "prep-done");
  const msg = zh4 ? updatedSessions.length > 1 ? nextPending ? `已标记备餐场次 ${prep.sessionId} 完成。下一待办场次：${nextPending.id}（${nextPending.date}，${partLabel(nextPending.part)}）。` : `已标记备餐场次 ${prep.sessionId} 完成。全部 ${updatedSessions.length} 场备餐均已完成。` : `已标记备餐场次 ${prep.sessionId} 完成。` : updatedSessions.length > 1 ? nextPending ? `Batch prep session ${prep.sessionId} marked complete. Next pending session: ${nextPending.id} (${nextPending.date}, ${nextPending.part}).` : `Batch prep session ${prep.sessionId} marked complete. All ${updatedSessions.length} prep sessions are complete.` : `Batch prep session ${prep.sessionId} marked complete.`;
  return ok({
    sessionId: prep.sessionId,
    preppedAt: allDone2 ? now : plan.planner.preppedAt ?? null,
    preppedBySession: nextPreppedBySession,
    allDone: allDone2,
    nextPending,
    sessions: updatedSessions
  }, msg);
}

// src/cooking/usda.ts
import { execFileSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { dirname as dirname2, join as join7, resolve as resolve2 } from "node:path";
import { fileURLToPath } from "node:url";
function findScriptPath() {
  const selfPath = (() => {
    const raw = fileURLToPath(import.meta.url);
    try {
      return realpathSync(raw);
    } catch {
      return raw;
    }
  })();
  const here = dirname2(selfPath);
  const candidates2 = [
    resolve2(here, "../../skills/cooking/scripts/nutrition.py"),
    resolve2(here, "../skills/cooking/scripts/nutrition.py"),
    join7(process.cwd(), "skills/cooking/scripts/nutrition.py")
  ];
  for (const p of candidates2) {
    if (existsSync(p))
      return p;
  }
  throw new Error(`USDA nutrition script not found (checked ${candidates2.join(", ")})`);
}
function runUsdaCommand(args, stdinText) {
  let scriptPath;
  try {
    scriptPath = findScriptPath();
  } catch (err) {
    return { ok: false, output: "", error: err instanceof Error ? err.message : String(err) };
  }
  try {
    const out = execFileSync("python3", [scriptPath, ...args], {
      input: stdinText,
      encoding: "utf8",
      maxBuffer: 4 * 1024 * 1024
    });
    return { ok: true, output: out.trimEnd() };
  } catch (err) {
    const e = err;
    if (e.code === "ENOENT") {
      return {
        ok: false,
        output: "",
        error: "python3 is not installed on this machine; USDA offline database commands require Python 3.8+."
      };
    }
    const detail = (e.stderr || e.stdout || e.message || "USDA script failed").trim();
    return { ok: false, output: "", error: detail };
  }
}

// src/cooking/cli.ts
function parseLang(raw) {
  const v = raw.trim().toLowerCase();
  if (v === "zh" || v === "zh-cn" || v === "zh_cn" || v === "cn")
    return "zh-CN";
  if (v === "en" || v === "en-us" || v === "en_us")
    return "en";
  return null;
}
var BOOLEAN_FLAGS = new Set([
  "json",
  "all",
  "apply",
  "dry-run",
  "dryRun",
  "have",
  "today",
  "batch",
  "fresh",
  "inventory",
  "main",
  "no-main",
  "noMain",
  "per-serving",
  "perServing",
  "help"
]);
function parseCliArgs(argv) {
  const positional = [];
  const flags = {};
  let json = false;
  let dir = dataDir();
  let lang;
  for (let i = 0;i < argv.length; i++) {
    const tok = argv[i];
    if (tok === "--json") {
      json = true;
      continue;
    }
    if (tok === "--dir" && i + 1 < argv.length) {
      dir = argv[++i];
      continue;
    }
    if (tok === "--lang" && i + 1 < argv.length) {
      const raw = argv[++i];
      const parsed = parseLang(raw);
      if (parsed)
        lang = parsed;
      else
        flags.lang = raw;
      continue;
    }
    if (tok.startsWith("--no-")) {
      const k = tok.slice(5);
      if (k === "json")
        json = false;
      else if (k)
        flags[k] = false;
      continue;
    }
    if (tok.startsWith("--")) {
      const eq = tok.indexOf("=");
      if (eq !== -1) {
        const k = tok.slice(2, eq);
        const v = tok.slice(eq + 1);
        if (k === "json")
          json = v !== "false" && v !== "0";
        else if (k === "dir")
          dir = v;
        else if (k === "lang") {
          const parsed = parseLang(v);
          if (parsed)
            lang = parsed;
          else
            flags.lang = v;
        } else
          flags[k] = v;
      } else {
        const k = tok.slice(2);
        const next = argv[i + 1];
        if (BOOLEAN_FLAGS.has(k)) {
          if (next === "true" || next === "false") {
            flags[k] = next;
            i++;
          } else {
            flags[k] = true;
          }
        } else if (next !== undefined && !next.startsWith("--")) {
          flags[k] = next;
          i++;
        } else {
          flags[k] = true;
        }
      }
      continue;
    }
    positional.push(tok);
  }
  return { positional, flags, json, dir, ...lang ? { lang } : {} };
}
function boolFlag(flags, name) {
  const v = flags[name];
  if (v === undefined)
    return { present: false, value: false };
  if (v === true || v === "true" || v === "1" || v === "yes")
    return { present: true, value: true };
  if (v === false || v === "false" || v === "0" || v === "no")
    return { present: true, value: false };
  return { present: true, value: false, invalid: `Invalid boolean value "${String(v)}" for --${name} (expected true or false).` };
}
function rejectUnknownFlags(flags, allowed, json, cmdLabel) {
  const allowSet = new Set(allowed);
  const unknown = Object.keys(flags).filter((k) => !allowSet.has(k));
  if (unknown.length) {
    failOutput(json, `Unknown flag(s) for \`${cmdLabel}\`: ${unknown.map((k) => `--${k}`).join(", ")}. Allowed: ${allowed.map((k) => `--${k}`).join(", ") || "none"}.`, { error: "unknown_flags", unknown, allowed });
    return true;
  }
  return false;
}
function readInputText(flags, inlineArg) {
  if (typeof flags.file === "string") {
    return flags.file === "-" ? readFileSync(0, "utf8") : readFileSync(flags.file, "utf8");
  }
  if (inlineArg === "-")
    return readFileSync(0, "utf8");
  if (inlineArg)
    return inlineArg;
  if (!process.stdin.isTTY)
    return readFileSync(0, "utf8");
  throw new Error("Expected --file <path>, inline JSON, or stdin (-).");
}
function readJsonPayload(flags, inlineArg) {
  const raw = readInputText(flags, inlineArg);
  return JSON.parse(raw);
}
function numFlag(flags, name) {
  const v = flags[name];
  if (v === undefined || v === true)
    return;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}
function strFlag(flags, name) {
  const v = flags[name];
  return typeof v === "string" ? v : undefined;
}
function listFlag(flags, name) {
  const v = strFlag(flags, name);
  if (v === undefined)
    return;
  return v.split(",").map((s) => s.trim()).filter(Boolean);
}
function parseCookSlots(raw) {
  if (raw === undefined)
    return;
  const trimmed = raw.trim();
  if (!trimmed)
    return [];
  if (trimmed.startsWith("["))
    return JSON.parse(trimmed);
  return trimmed.split(",").flatMap((tok) => {
    const [d, p] = tok.trim().split(/[:\s]+/);
    const weekday = Number(d);
    if (Number.isInteger(weekday) && weekday >= 1 && weekday <= 7 && (p === "morning" || p === "afternoon" || p === "evening")) {
      return [{ weekday, part: p }];
    }
    return [];
  });
}
function buildProfilePatchFromFlags(flags) {
  const patch = {};
  const sex = strFlag(flags, "sex");
  if (sex === "m" || sex === "f")
    patch.sex = sex;
  const age = numFlag(flags, "age");
  if (age !== undefined)
    patch.age = age;
  const height = numFlag(flags, "height") ?? numFlag(flags, "heightCm");
  if (height !== undefined)
    patch.heightCm = height;
  const weight = numFlag(flags, "weight") ?? numFlag(flags, "weightKg");
  if (weight !== undefined)
    patch.weightKg = weight;
  const bf = numFlag(flags, "bf") ?? numFlag(flags, "bodyFatPct");
  if (bf !== undefined)
    patch.bodyFatPct = bf;
  const waist = numFlag(flags, "waist") ?? numFlag(flags, "waistCm");
  if (waist !== undefined)
    patch.waistCm = waist;
  const work = strFlag(flags, "work");
  if (work)
    patch.work = work;
  const goal = strFlag(flags, "goal");
  if (goal)
    patch.goal = goal;
  const trainDays = listFlag(flags, "training-days") ?? listFlag(flags, "trainingDays");
  if (trainDays)
    patch.trainingDays = trainDays.map(Number).filter((n) => Number.isFinite(n));
  const trainTime = strFlag(flags, "training-time") ?? strFlag(flags, "trainingTime");
  if (trainTime)
    patch.trainingTime = trainTime;
  const people = numFlag(flags, "people");
  if (people !== undefined)
    patch.people = people;
  const burners = numFlag(flags, "burners");
  if (burners !== undefined)
    patch.burners = burners;
  if (flags.boxes === "true" || flags.boxes === true)
    patch.boxes = true;
  if (flags.boxes === "false")
    patch.boxes = false;
  const effort = strFlag(flags, "effort");
  if (effort === "simple" || effort === "homestyle")
    patch.effort = effort;
  const region = strFlag(flags, "region");
  if (region === "CN" || region === "other")
    patch.region = region;
  const oil = strFlag(flags, "oil") ?? strFlag(flags, "cookingOil");
  if (oil !== undefined)
    patch.cookingOil = oil;
  const kitchen = listFlag(flags, "kitchen");
  if (kitchen)
    patch.kitchen = kitchen;
  const dislikes = listFlag(flags, "dislikes");
  if (dislikes)
    patch.dislikes = dislikes;
  const unavailable = listFlag(flags, "unavailable");
  if (unavailable)
    patch.unavailable = unavailable;
  const shops = listFlag(flags, "shops");
  if (shops)
    patch.shops = shops;
  const staples = listFlag(flags, "staples") ?? listFlag(flags, "preferred-staples") ?? listFlag(flags, "preferredStaples");
  if (staples !== undefined)
    patch.preferredStaples = staples;
  const slots = parseCookSlots(strFlag(flags, "cook-slots") ?? strFlag(flags, "cookSlots"));
  if (slots)
    patch.cookSlots = slots;
  const notes = strFlag(flags, "notes");
  if (notes !== undefined)
    patch.notes = notes;
  return patch;
}
function emit(res, json) {
  if (!res.ok)
    failOutput(json, res.text, res.data);
  printOutput(json, res.data, res.text);
}
var PROFILE_HELP = `Profile flags (\`health-partner profile set\` or \`health-partner cooking profile set\`):
  --sex m|f
  --age <years>
  --height <cm>
  --weight <kg>
  --bf <bodyFatPct>
  --waist <cm>
  --work sedentary|standing|physical
  --goal cut|gain|maintain
  --training-days <1..7 comma list, Mon=1>
  --training-time morning|midday|evening|none
  --people <count>
  --kitchen <comma list: stove,microwave,rice_cooker,pressure_cooker,steamer,soy_milk_maker,oven,air_fryer,slow_cooker,kettle,toaster,thermometer>
  --burners <count>
  --boxes true|false
  --cook-slots "7:evening,4:afternoon"   (Mon=1..Sun=7)
  --dislikes <comma list>
  --unavailable <comma list>
  --oil <cooking oil foodId or none>
  --staples <comma list, e.g. rice_cooked or 白米饭, or none to clear>
  --effort simple|homestyle
  --region CN|other
  --lang zh|zh-CN|en   (global output language override)
  --file <profile.json> | -
`;
var COOKING_HELP = `Cooking commands (under \`health-partner cooking\`, global \`--lang zh|en\`):
  profile show | set [--file <json> | --people N --kitchen ... --dislikes ... --unavailable ... --oil ... --staples ... --boxes true|false --burners N --cook-slots "7:evening"]
  foods search <query>
  foods override <food> [--kcal <n>] [--kj <n>] [--protein <g>] [--fat <g>] [--carbs <g>] [--sodium <mg>] [--note <text>]
  foods overrides
  foods override-clear <food>
  dishes list [--role main|breakfast|staple|side] [--cuisine <name>] [--query <text>] [--all]
  dishes show <dishId>
  dishes add --file <dish.json> | -
  dishes remove <dishId>
  dishes rate <dishId> up|down [--note "..."]
  draft propose --file <draft.json> | -
  draft show
  draft apply [--draft-id <id>]
  component auto [--days 1..7 (default 7, twice-a-week)] [--meals breakfast,lunch,dinner,snack] [--start 0|1] [--sessions 1|2] [--prep-day N] [--prep-part morning|afternoon|evening] [--prep-day-2 N] [--prep-part-2 morning|afternoon|evening] [--proteins ... (strict whitelist alias for --only-proteins)] [--only-proteins ...] [--prefer-proteins ...] [--require-proteins ...] [--exclude ...] [--max-consecutive N] [--max-per-protein N] [--max-batch-proteins N] [--top 1..5] [--dry-run] [--staples ...] [--vegs ...] [--sauces ...] [--raw "food:grams,..."] [--no-inventory] [--apply]
  component propose --file <component-draft.json> | -
  component apply [--draft-id <id>]
  component sauces
  component sauce-add <name> --kcal <n> --sodium <mg> [--fat <g>] [--carbs <g>] [--protein <g>] [--serving <g>] [--per-serving] [--id <id>] [--note <text>] [--have [grams]]
  component sauce-remove <id-or-name>
  component foods [--kind protein|staple|veg] [--batch|--fresh]
  inventory show
  inventory set <food> [grams] [--where fridge|freezer|pantry] [--no-main] [--note "..."]
  inventory add <food> [grams] [--where fridge|freezer|pantry] [--no-main] [--note "..."]
  inventory remove <food>
  inventory clear
  plan show [--day YYYY-MM-DD]
  plan tonight
  plan set-raw <batchId> <grams> [--have]
  plan deviate --day today|yesterday|1..7 --meal breakfast|lunch|dinner|snack --became out|delivery|bought|skip [--place "..."] --said "..."
  plan undo
  shopping show
  shopping have <foodIdOrName> <grams>
  shopping add <name> [--qty "..."] [--category produce|protein|dairy|frozen|grains|pantry|other] [--keeps d1-2|d3-5|w1|w2plus|pantry] [--today]
  shopping remove <name>
  shopping replace <from> <to> [--qty "..."]
  shopping done
  prep show [--session <id>]
  prep set-steps [--session <id>] --file <steps.json> | -
  prep start [--session <id>]
  prep event <stepNumOrId> started|done|more [minutes] [--session <id>]
  prep status [--session <id>]
  prep done [--session <id>]
  usda search|portions|analyze|day|shop|targets ... (offline USDA FoodData Central engine; pass --help after subcommand)
`;
var PROFILE_SET_FLAGS = [
  "sex",
  "age",
  "height",
  "heightCm",
  "weight",
  "weightKg",
  "bf",
  "bodyFatPct",
  "waist",
  "waistCm",
  "work",
  "goal",
  "training-days",
  "trainingDays",
  "training-time",
  "trainingTime",
  "people",
  "burners",
  "boxes",
  "effort",
  "region",
  "oil",
  "cookingOil",
  "kitchen",
  "dislikes",
  "unavailable",
  "shops",
  "staples",
  "preferred-staples",
  "preferredStaples",
  "cook-slots",
  "cookSlots",
  "notes",
  "file",
  "help"
];
var COMPONENT_AUTO_FLAGS = [
  "days",
  "meals",
  "start",
  "sessions",
  "prep-day",
  "prepDay",
  "prep-part",
  "prepPart",
  "prep-day-2",
  "prepDay2",
  "prep-part-2",
  "prepPart2",
  "proteins",
  "exclude",
  "only-proteins",
  "onlyProteins",
  "prefer-proteins",
  "preferProteins",
  "require-proteins",
  "requireProteins",
  "max-consecutive",
  "maxConsecutive",
  "max-per-protein",
  "maxPerProtein",
  "max-batch-proteins",
  "maxBatchProteins",
  "top",
  "dry-run",
  "dryRun",
  "staples",
  "vegs",
  "sauces",
  "raw",
  "apply",
  "inventory",
  "help"
];
async function runProfileCommand(args) {
  setLocaleOverride(args.lang ?? null);
  try {
    const [sub, ...rest] = args.positional;
    if (args.flags.help || sub === "help") {
      printOutput(args.json, { help: PROFILE_HELP }, PROFILE_HELP);
      return;
    }
    if (!sub || sub === "show") {
      if (rejectUnknownFlags(args.flags, ["help"], args.json, "profile show"))
        return;
      emit(await showProfile(args.dir), args.json);
      return;
    }
    if (sub === "set") {
      if (rejectUnknownFlags(args.flags, PROFILE_SET_FLAGS, args.json, "profile set"))
        return;
      const hasJsonInput = Boolean(args.flags.file || rest[0] === "-");
      const patch = hasJsonInput ? readJsonPayload(args.flags, rest[0]) : buildProfilePatchFromFlags(args.flags);
      if (!hasJsonInput && Object.keys(patch).length === 0) {
        return failOutput(args.json, `No profile fields provided.

${PROFILE_HELP}`);
      }
      emit(await updateProfile(patch, args.dir), args.json);
      return;
    }
    if (sub === "weight") {
      if (rejectUnknownFlags(args.flags, ["kg", "note", "help"], args.json, "profile weight"))
        return;
      const kg = Number(rest[0] ?? numFlag(args.flags, "kg"));
      const note = strFlag(args.flags, "note");
      emit(await logWeight(kg, note, args.dir), args.json);
      return;
    }
    failOutput(args.json, `Unknown profile subcommand "${sub}". Use: show, set, weight.`);
  } finally {
    setLocaleOverride(null);
  }
}
async function runCookingCommand(args) {
  setLocaleOverride(args.lang ?? null);
  try {
    await runCookingCommandInner(args);
  } finally {
    setLocaleOverride(null);
  }
}
async function runCookingCommandInner(args) {
  const [group, sub, ...rest] = args.positional;
  if (!group || group === "--help" || group === "help" || args.flags.help && group !== "usda" && group !== "profile") {
    printOutput(args.json, { help: COOKING_HELP }, COOKING_HELP);
    return;
  }
  switch (group) {
    case "profile": {
      if (args.flags.help || sub === "help") {
        printOutput(args.json, { help: PROFILE_HELP }, PROFILE_HELP);
        return;
      }
      if (!sub || sub === "show") {
        if (rejectUnknownFlags(args.flags, ["help"], args.json, "cooking profile show"))
          return;
        return emit(await showProfile(args.dir), args.json);
      }
      if (sub === "set") {
        if (rejectUnknownFlags(args.flags, PROFILE_SET_FLAGS, args.json, "cooking profile set"))
          return;
        const hasJsonInput = Boolean(args.flags.file || rest[0] === "-");
        const patch = hasJsonInput ? readJsonPayload(args.flags, rest[0]) : buildProfilePatchFromFlags(args.flags);
        if (!hasJsonInput && Object.keys(patch).length === 0) {
          return failOutput(args.json, `No profile fields provided.

${PROFILE_HELP}`);
        }
        return emit(await updateProfile(patch, args.dir), args.json);
      }
      return failOutput(args.json, `Unknown cooking profile subcommand "${sub}".`);
    }
    case "foods": {
      if (sub === "search") {
        if (rejectUnknownFlags(args.flags, ["help"], args.json, "cooking foods search"))
          return;
        return emit(await searchFoods(rest.join(" "), args.dir), args.json);
      }
      if (sub === "override") {
        if (rejectUnknownFlags(args.flags, ["kcal", "kj", "protein", "fat", "carbs", "sodium", "note", "help"], args.json, "cooking foods override")) {
          return;
        }
        const foodQuery = rest.join(" ").trim();
        if (!foodQuery) {
          return failOutput(args.json, "Usage: cooking foods override <food> [--kcal <n>] [--kj <n>] [--protein <g>] [--fat <g>] [--carbs <g>] [--sodium <mg>] [--note <text>]");
        }
        return emit(await overrideFoodNutrition(foodQuery, {
          kcal: numFlag(args.flags, "kcal"),
          kj: numFlag(args.flags, "kj"),
          protein: numFlag(args.flags, "protein"),
          fat: numFlag(args.flags, "fat"),
          carbs: numFlag(args.flags, "carbs"),
          sodium: numFlag(args.flags, "sodium"),
          note: strFlag(args.flags, "note")
        }, args.dir), args.json);
      }
      if (sub === "overrides") {
        if (rejectUnknownFlags(args.flags, ["help"], args.json, "cooking foods overrides"))
          return;
        return emit(await listFoodOverrides(args.dir), args.json);
      }
      if (sub === "override-clear") {
        if (rejectUnknownFlags(args.flags, ["help"], args.json, "cooking foods override-clear"))
          return;
        const foodQuery = rest.join(" ").trim();
        if (!foodQuery) {
          return failOutput(args.json, "Usage: cooking foods override-clear <food>");
        }
        return emit(await clearFoodOverride(foodQuery, args.dir), args.json);
      }
      return failOutput(args.json, `Unknown foods subcommand "${sub}". Use: search, override, overrides, override-clear.`);
    }
    case "dishes": {
      if (!sub || sub === "list") {
        if (rejectUnknownFlags(args.flags, ["role", "cuisine", "query", "all", "help"], args.json, "cooking dishes list"))
          return;
        const allFlag = boolFlag(args.flags, "all");
        if (allFlag.invalid)
          return failOutput(args.json, allFlag.invalid);
        return emit(await listDishes({
          role: strFlag(args.flags, "role"),
          cuisine: strFlag(args.flags, "cuisine"),
          query: strFlag(args.flags, "query"),
          all: allFlag.value
        }, args.dir), args.json);
      }
      if (sub === "show") {
        if (rejectUnknownFlags(args.flags, ["help"], args.json, "cooking dishes show"))
          return;
        if (!rest[0])
          return failOutput(args.json, "Usage: cooking dishes show <dishId>");
        return emit(await showDish(rest[0], args.dir), args.json);
      }
      if (sub === "add") {
        if (rejectUnknownFlags(args.flags, ["file", "help"], args.json, "cooking dishes add"))
          return;
        return emit(await addUserDish(readJsonPayload(args.flags, rest[0]), args.dir), args.json);
      }
      if (sub === "remove") {
        if (rejectUnknownFlags(args.flags, ["help"], args.json, "cooking dishes remove"))
          return;
        if (!rest[0])
          return failOutput(args.json, "Usage: cooking dishes remove <dishId>");
        return emit(await removeUserDishById(rest[0], args.dir), args.json);
      }
      if (sub === "rate") {
        if (rejectUnknownFlags(args.flags, ["note", "help"], args.json, "cooking dishes rate"))
          return;
        const [dishId, vote] = rest;
        if (!dishId || vote !== "up" && vote !== "down") {
          return failOutput(args.json, 'Usage: cooking dishes rate <dishId> up|down [--note "..."]');
        }
        return emit(await rateDish(dishId, vote, strFlag(args.flags, "note"), args.dir), args.json);
      }
      return failOutput(args.json, `Unknown dishes subcommand "${sub}".`);
    }
    case "draft": {
      if (sub === "propose") {
        if (rejectUnknownFlags(args.flags, ["file", "help"], args.json, "cooking draft propose"))
          return;
        return emit(await proposeDraft(readJsonPayload(args.flags, rest[0]), args.dir), args.json);
      }
      if (!sub || sub === "show") {
        if (rejectUnknownFlags(args.flags, ["help"], args.json, "cooking draft show"))
          return;
        return emit(await showDraft(args.dir), args.json);
      }
      if (sub === "apply") {
        if (rejectUnknownFlags(args.flags, ["draft-id", "draftId", "help"], args.json, "cooking draft apply"))
          return;
        return emit(await applyDraft(args.dir, Date.now(), {
          expectedMode: "dish",
          draftId: strFlag(args.flags, "draft-id") ?? strFlag(args.flags, "draftId")
        }), args.json);
      }
      return failOutput(args.json, `Unknown draft subcommand "${sub}".`);
    }
    case "plan": {
      if (!sub || sub === "show") {
        if (rejectUnknownFlags(args.flags, ["day", "help"], args.json, "cooking plan show"))
          return;
        return emit(await showPlan({ day: strFlag(args.flags, "day") }, args.dir), args.json);
      }
      if (sub === "tonight") {
        if (rejectUnknownFlags(args.flags, ["help"], args.json, "cooking plan tonight"))
          return;
        return emit(await tonightReminders(args.dir), args.json);
      }
      if (sub === "set-raw") {
        if (rejectUnknownFlags(args.flags, ["have", "help"], args.json, "cooking plan set-raw"))
          return;
        const haveFlag = boolFlag(args.flags, "have");
        if (haveFlag.invalid)
          return failOutput(args.json, haveFlag.invalid);
        const [batchId, gramsStr] = rest;
        if (!batchId || !gramsStr)
          return failOutput(args.json, "Usage: cooking plan set-raw <batchId> <grams> [--have]");
        return emit(await setBatchRaw(batchId, Number(gramsStr), { setHave: haveFlag.value }, args.dir), args.json);
      }
      if (sub === "deviate") {
        if (rejectUnknownFlags(args.flags, ["day", "meal", "became", "place", "said", "help"], args.json, "cooking plan deviate"))
          return;
        const day = strFlag(args.flags, "day") ?? rest[0] ?? "";
        const meal = strFlag(args.flags, "meal") ?? rest[1] ?? "";
        const became = strFlag(args.flags, "became") ?? rest[2] ?? "";
        const place = strFlag(args.flags, "place");
        const said = strFlag(args.flags, "said") ?? "";
        return emit(await recordDeviation({ day, meal, became, place, said }, args.dir), args.json);
      }
      if (sub === "undo") {
        if (rejectUnknownFlags(args.flags, ["help"], args.json, "cooking plan undo"))
          return;
        return emit(await undoPlan(args.dir), args.json);
      }
      return failOutput(args.json, `Unknown plan subcommand "${sub}".`);
    }
    case "inventory": {
      if (!sub || sub === "show") {
        if (rejectUnknownFlags(args.flags, ["help"], args.json, "cooking inventory show"))
          return;
        return emit(await showInventory(args.dir), args.json);
      }
      if (sub === "set" || sub === "add") {
        if (rejectUnknownFlags(args.flags, ["where", "note", "main", "no-main", "noMain", "help"], args.json, `cooking inventory ${sub}`))
          return;
        const [food, gramsStr] = rest;
        if (!food) {
          return failOutput(args.json, `Usage: cooking inventory ${sub} <food> [grams] [--where fridge|freezer|pantry] [--no-main] [--note "..."]`);
        }
        const grams = gramsStr !== undefined ? Number(gramsStr) : undefined;
        const whereRaw = strFlag(args.flags, "where");
        if (whereRaw !== undefined && whereRaw !== "fridge" && whereRaw !== "freezer" && whereRaw !== "pantry") {
          return failOutput(args.json, `Invalid --where "${whereRaw}". Use: fridge, freezer, or pantry.`);
        }
        const noMainExplicit = args.flags["no-main"] !== undefined ? boolFlag(args.flags, "no-main") : args.flags.noMain !== undefined ? boolFlag(args.flags, "noMain") : null;
        if (noMainExplicit?.invalid)
          return failOutput(args.json, noMainExplicit.invalid);
        const excludeFromMain = noMainExplicit?.present ? noMainExplicit.value : args.flags.main === false ? true : args.flags.main === true ? false : undefined;
        return emit(await setInventoryItem(food, grams, {
          ...whereRaw ? { where: whereRaw } : {},
          ...excludeFromMain !== undefined ? { excludeFromMain } : {},
          ...strFlag(args.flags, "note") !== undefined ? { note: strFlag(args.flags, "note") } : {}
        }, args.dir), args.json);
      }
      if (sub === "remove") {
        if (rejectUnknownFlags(args.flags, ["help"], args.json, "cooking inventory remove"))
          return;
        const food = rest.join(" ");
        if (!food)
          return failOutput(args.json, "Usage: cooking inventory remove <food>");
        return emit(await removeInventoryItem(food, args.dir), args.json);
      }
      if (sub === "clear") {
        if (rejectUnknownFlags(args.flags, ["help"], args.json, "cooking inventory clear"))
          return;
        return emit(await clearInventory(args.dir), args.json);
      }
      return failOutput(args.json, `Unknown inventory subcommand "${sub}". Use: show, set, add, remove, clear.`);
    }
    case "shopping": {
      if (!sub || sub === "show") {
        if (rejectUnknownFlags(args.flags, ["help"], args.json, "cooking shopping show"))
          return;
        return emit(await showShopping(args.dir), args.json);
      }
      if (sub === "have") {
        if (rejectUnknownFlags(args.flags, ["help"], args.json, "cooking shopping have"))
          return;
        const [food, grams] = rest;
        if (!food || grams === undefined)
          return failOutput(args.json, "Usage: cooking shopping have <foodIdOrName> <grams>");
        return emit(await setHave(food, Number(grams), args.dir), args.json);
      }
      if (sub === "add") {
        if (rejectUnknownFlags(args.flags, ["name", "qty", "category", "keeps", "today", "help"], args.json, "cooking shopping add"))
          return;
        const todayFlag = boolFlag(args.flags, "today");
        if (todayFlag.invalid)
          return failOutput(args.json, todayFlag.invalid);
        const name = rest.join(" ") || strFlag(args.flags, "name") || "";
        if (!name)
          return failOutput(args.json, "Usage: cooking shopping add <name> [--qty ...] [--category ...] [--keeps ...] [--today]");
        return emit(await addShoppingItem({
          name,
          qty: strFlag(args.flags, "qty"),
          category: strFlag(args.flags, "category"),
          keeps: strFlag(args.flags, "keeps"),
          today: todayFlag.value
        }, args.dir), args.json);
      }
      if (sub === "remove") {
        if (rejectUnknownFlags(args.flags, ["help"], args.json, "cooking shopping remove"))
          return;
        const name = rest.join(" ");
        if (!name)
          return failOutput(args.json, "Usage: cooking shopping remove <name>");
        return emit(await removeShoppingItem2(name, args.dir), args.json);
      }
      if (sub === "replace") {
        if (rejectUnknownFlags(args.flags, ["qty", "help"], args.json, "cooking shopping replace"))
          return;
        const [from, to] = rest;
        if (!from || !to)
          return failOutput(args.json, "Usage: cooking shopping replace <from> <to> [--qty ...]");
        return emit(await replaceShoppingItem2(from, to, strFlag(args.flags, "qty") ?? "", args.dir), args.json);
      }
      if (sub === "done") {
        if (rejectUnknownFlags(args.flags, ["help"], args.json, "cooking shopping done"))
          return;
        return emit(await markShoppingDone2(args.dir), args.json);
      }
      return failOutput(args.json, `Unknown shopping subcommand "${sub}".`);
    }
    case "prep": {
      if (!sub || sub === "show") {
        if (rejectUnknownFlags(args.flags, ["session", "help"], args.json, "cooking prep show"))
          return;
        return emit(await showPrep(args.dir, Date.now(), strFlag(args.flags, "session")), args.json);
      }
      if (sub === "set-steps") {
        if (rejectUnknownFlags(args.flags, ["file", "session", "help"], args.json, "cooking prep set-steps"))
          return;
        return emit(await setPrepSteps(readJsonPayload(args.flags, rest[0]), args.dir, Date.now(), strFlag(args.flags, "session")), args.json);
      }
      if (sub === "start") {
        if (rejectUnknownFlags(args.flags, ["session", "help"], args.json, "cooking prep start"))
          return;
        return emit(await startPrep(args.dir, Date.now(), strFlag(args.flags, "session")), args.json);
      }
      if (sub === "event") {
        if (rejectUnknownFlags(args.flags, ["session", "help"], args.json, "cooking prep event"))
          return;
        const [stepRef, kind, mins] = rest;
        if (!stepRef || kind !== "started" && kind !== "done" && kind !== "more") {
          return failOutput(args.json, "Usage: cooking prep event <stepNumOrId> started|done|more [minutes] [--session <id>]");
        }
        return emit(await prepEvent(stepRef, kind, mins !== undefined ? Number(mins) : undefined, args.dir, Date.now(), strFlag(args.flags, "session")), args.json);
      }
      if (sub === "status") {
        if (rejectUnknownFlags(args.flags, ["session", "help"], args.json, "cooking prep status"))
          return;
        return emit(await prepStatus(args.dir, Date.now(), strFlag(args.flags, "session")), args.json);
      }
      if (sub === "done") {
        if (rejectUnknownFlags(args.flags, ["session", "help"], args.json, "cooking prep done"))
          return;
        return emit(await finishPrep(args.dir, Date.now(), strFlag(args.flags, "session")), args.json);
      }
      return failOutput(args.json, `Unknown prep subcommand "${sub}".`);
    }
    case "component": {
      if (sub === "sauces") {
        if (rejectUnknownFlags(args.flags, ["help"], args.json, "cooking component sauces"))
          return;
        return emit(await listComponentSauces(args.dir), args.json);
      }
      if (sub === "sauce-add") {
        if (rejectUnknownFlags(args.flags, [
          "kcal",
          "sodium",
          "fat",
          "carbs",
          "protein",
          "serving",
          "per-serving",
          "perServing",
          "id",
          "note",
          "name-en",
          "nameEn",
          "have",
          "help"
        ], args.json, "cooking component sauce-add")) {
          return;
        }
        const name = rest[0]?.trim();
        const kcal = numFlag(args.flags, "kcal");
        const sodium = numFlag(args.flags, "sodium");
        if (!name || kcal === undefined || sodium === undefined) {
          return failOutput(args.json, "Usage: cooking component sauce-add <name> --kcal <n> --sodium <mg> [--fat <g>] [--carbs <g>] [--protein <g>] [--serving <g>] [--per-serving] [--id <id>] [--note <text>] [--have [grams]]");
        }
        const perServingFlag = args.flags["per-serving"] !== undefined ? boolFlag(args.flags, "per-serving") : boolFlag(args.flags, "perServing");
        if (perServingFlag.invalid)
          return failOutput(args.json, perServingFlag.invalid);
        let haveGrams;
        const rawHave = args.flags.have;
        if (rawHave === true) {
          if (rest[1] !== undefined && /^\d+(\.\d+)?$/.test(rest[1])) {
            haveGrams = Number(rest[1]);
          } else {
            haveGrams = true;
          }
        } else if (typeof rawHave === "string") {
          if (rawHave === "true")
            haveGrams = true;
          else if (rawHave === "false")
            haveGrams = false;
          else {
            const parsed = Number(rawHave);
            if (!Number.isFinite(parsed) || parsed < 0) {
              return failOutput(args.json, `Invalid --have value "${rawHave}". Expected grams >= 0.`);
            }
            haveGrams = parsed > 0 ? parsed : false;
          }
        }
        return emit(await addComponentSauce({
          name,
          ...strFlag(args.flags, "name-en") ?? strFlag(args.flags, "nameEn") ? { nameEn: strFlag(args.flags, "name-en") ?? strFlag(args.flags, "nameEn") } : {},
          ...strFlag(args.flags, "id") ? { id: strFlag(args.flags, "id") } : {},
          servingG: numFlag(args.flags, "serving"),
          perServing: perServingFlag.value,
          kcal,
          protein: numFlag(args.flags, "protein"),
          fat: numFlag(args.flags, "fat"),
          carbs: numFlag(args.flags, "carbs"),
          sodium,
          ...strFlag(args.flags, "note") ? { note: strFlag(args.flags, "note") } : {},
          ...haveGrams !== undefined ? { haveGrams } : {}
        }, args.dir), args.json);
      }
      if (sub === "sauce-remove") {
        if (rejectUnknownFlags(args.flags, ["help"], args.json, "cooking component sauce-remove"))
          return;
        const idOrName = rest.join(" ").trim();
        if (!idOrName) {
          return failOutput(args.json, "Usage: cooking component sauce-remove <id-or-name>");
        }
        return emit(await removeComponentSauce(idOrName, args.dir), args.json);
      }
      if (sub === "foods") {
        if (rejectUnknownFlags(args.flags, ["kind", "batch", "fresh", "help"], args.json, "cooking component foods"))
          return;
        const bFlag = boolFlag(args.flags, "batch");
        const fFlag = boolFlag(args.flags, "fresh");
        if (bFlag.invalid)
          return failOutput(args.json, bFlag.invalid);
        if (fFlag.invalid)
          return failOutput(args.json, fFlag.invalid);
        const batchable = bFlag.value ? true : fFlag.value ? false : undefined;
        return emit(await listComponentFoods({ kind: strFlag(args.flags, "kind"), batchable }, args.dir), args.json);
      }
      if (sub === "propose") {
        if (rejectUnknownFlags(args.flags, ["file", "help"], args.json, "cooking component propose"))
          return;
        return emit(await proposeComponentDraft(readJsonPayload(args.flags, rest[0]), args.dir), args.json);
      }
      if (sub === "apply") {
        if (rejectUnknownFlags(args.flags, ["draft-id", "draftId", "help"], args.json, "cooking component apply"))
          return;
        return emit(await applyDraft(args.dir, Date.now(), {
          expectedMode: "component",
          draftId: strFlag(args.flags, "draft-id") ?? strFlag(args.flags, "draftId")
        }), args.json);
      }
      if (!sub || sub === "auto") {
        if (rejectUnknownFlags(args.flags, COMPONENT_AUTO_FLAGS, args.json, "cooking component auto"))
          return;
        const applyFlag = boolFlag(args.flags, "apply");
        const dryRunFlag = args.flags["dry-run"] !== undefined ? boolFlag(args.flags, "dry-run") : boolFlag(args.flags, "dryRun");
        if (applyFlag.invalid)
          return failOutput(args.json, applyFlag.invalid);
        if (dryRunFlag.invalid)
          return failOutput(args.json, dryRunFlag.invalid);
        const rawPairs = listFlag(args.flags, "raw");
        const raw = {};
        for (const pair of rawPairs ?? []) {
          const [food, gStr] = pair.split(/[:=]/);
          const g3 = Number(gStr);
          if (food?.trim() && Number.isFinite(g3) && g3 > 0)
            raw[food.trim()] = g3;
        }
        const rawMeals = listFlag(args.flags, "meals");
        let meals;
        if (rawMeals !== undefined) {
          const validSet = new Set(ALL_COMPONENT_MEALS);
          const invalid = rawMeals.filter((m) => !validSet.has(m));
          if (rawMeals.length === 0 || invalid.length > 0) {
            return failOutput(args.json, `Invalid --meals value${invalid.length ? ` (${invalid.join(", ")})` : ""}. Allowed: ${ALL_COMPONENT_MEALS.join(", ")}.`);
          }
          meals = [...new Set(rawMeals)];
        }
        const proteinsFlag = listFlag(args.flags, "proteins");
        const onlyProteinsFlag = listFlag(args.flags, "only-proteins") ?? listFlag(args.flags, "onlyProteins");
        const mergedOnlyProteins = proteinsFlag || onlyProteinsFlag ? [...new Set([...onlyProteinsFlag ?? [], ...proteinsFlag ?? []])] : undefined;
        const prepPart = strFlag(args.flags, "prep-part") ?? strFlag(args.flags, "prepPart");
        const prepPart2 = strFlag(args.flags, "prep-part-2") ?? strFlag(args.flags, "prepPart2");
        return emit(await autoComponentDraft({
          days: numFlag(args.flags, "days"),
          ...meals ? { meals } : {},
          start: numFlag(args.flags, "start"),
          sessions: numFlag(args.flags, "sessions"),
          prepDay: numFlag(args.flags, "prep-day") ?? numFlag(args.flags, "prepDay"),
          ...prepPart === "morning" || prepPart === "afternoon" || prepPart === "evening" ? { prepPart } : {},
          prepDay2: numFlag(args.flags, "prep-day-2") ?? numFlag(args.flags, "prepDay2"),
          ...prepPart2 === "morning" || prepPart2 === "afternoon" || prepPart2 === "evening" ? { prepPart2 } : {},
          exclude: listFlag(args.flags, "exclude"),
          ...mergedOnlyProteins ? { onlyProteins: mergedOnlyProteins } : {},
          preferProteins: listFlag(args.flags, "prefer-proteins") ?? listFlag(args.flags, "preferProteins"),
          requireProteins: listFlag(args.flags, "require-proteins") ?? listFlag(args.flags, "requireProteins"),
          maxConsecutive: numFlag(args.flags, "max-consecutive") ?? numFlag(args.flags, "maxConsecutive"),
          maxPerProtein: numFlag(args.flags, "max-per-protein") ?? numFlag(args.flags, "maxPerProtein"),
          maxBatchProteins: numFlag(args.flags, "max-batch-proteins") ?? numFlag(args.flags, "maxBatchProteins"),
          top: numFlag(args.flags, "top"),
          dryRun: dryRunFlag.value,
          staples: listFlag(args.flags, "staples"),
          vegs: listFlag(args.flags, "vegs"),
          sauces: listFlag(args.flags, "sauces"),
          ...Object.keys(raw).length ? { raw } : {},
          useInventory: args.flags.inventory !== false,
          apply: applyFlag.value
        }, args.dir), args.json);
      }
      return failOutput(args.json, `Unknown component subcommand "${sub}". Use: auto, propose, apply, sauces, sauce-add, sauce-remove, foods.`);
    }
    case "usda": {
      if (!sub) {
        if (args.flags.help) {
          const res2 = runUsdaCommand(["--help"]);
          if (!res2.ok)
            return failOutput(args.json, res2.error || "USDA command failed");
          return printOutput(args.json, { output: res2.output }, res2.output);
        }
        return failOutput(args.json, "Usage: cooking usda search|portions|analyze|day|shop|targets ...");
      }
      const rawArgs = [sub, ...rest];
      for (const [k, v] of Object.entries(args.flags)) {
        if (k === "file")
          continue;
        if (v === true)
          rawArgs.push(`--${k}`);
        else
          rawArgs.push(`--${k}`, String(v));
      }
      let stdinText;
      if (!args.flags.help && (args.flags.file || rest[0] === "-")) {
        stdinText = readInputText(args.flags, rest[0]);
        if (sub === "analyze" && args.flags.file && rest[0] !== "-")
          rawArgs.push("-");
      }
      const res = runUsdaCommand(rawArgs, stdinText);
      if (!res.ok)
        return failOutput(args.json, res.error || "USDA command failed");
      return printOutput(args.json, { output: res.output }, res.output);
    }
    default:
      return failOutput(args.json, `Unknown cooking command "${group}". Run \`health-partner cooking help\`.`);
  }
}

// src/cli.ts
var ROOT_HELP = `health-partner — Deterministic personal health and cooking harness

Usage:
  health-partner [--json] [--dir <dataDir>] <area> <command> ...

Areas:
  profile   Shared personal biometrics, goals, training days, and weight log
  cooking   Meal planning, batch prep voice scheduler, shopping, and USDA nutrition

${COOKING_HELP}`;
async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const [area, ...rest] = args.positional;
  if (!area || area === "help" || args.flags.help && area !== "profile" && area !== "cooking") {
    printOutput(args.json, { help: ROOT_HELP }, ROOT_HELP);
    return;
  }
  const subArgs = { ...args, positional: rest };
  if (area === "profile") {
    await runProfileCommand(subArgs);
    return;
  }
  if (area === "cooking") {
    await runCookingCommand(subArgs);
    return;
  }
  failOutput(args.json, `Unknown area "${area}". Available: profile, cooking.`);
}
main().catch((err) => {
  const msg = err instanceof Error ? err.message : String(err);
  process.stderr.write(`Error: ${msg}
`);
  process.exit(1);
});

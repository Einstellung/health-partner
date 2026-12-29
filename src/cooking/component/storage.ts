import type { Equipment } from "../dishes/types";
import { CHILL_AFTER_OPENING, ROOM_TEMPERATURE } from "../nutrition/food-columns";
import { foodById, type Food } from "../nutrition/foods";
import type { Profile } from "../nutrition/targets";
import { PREP_DAY, type MealAt } from "../planner/draft";
import type { PlanLibrary } from "../planner/library";
import { boughtName, isRawFlesh, keptInCupboard, LEFTOVER_IGNORE, rawKeepsUntil, shopDay, shownName, type PackLine } from "../planner/packs";
import {
  BOX_ML,
  RAW_FREEZER_WEEKS,
  timeText,
  type Container,
  type FoodBox,
  type NightBefore,
  type NightItem,
  type PlanTime,
  type StoragePlan,
  type StorageText,
  type StorageTextRow,
  type StoreRow,
} from "../planner/storage";
import { getLocale, t } from "../messages";
import type { PrepStep } from "../timeline/steps";
import { isRiceFood, prepMeasureGrams, resolveSessionComponentRoutes } from "./catalog";
import { sauceById } from "./sauces";
import type { ComponentPlanLine, SolvedComponentPlan } from "./solve";
import { draftIncludesMeal, isBatchRef, type ComponentCookMethod, type ComponentDraft } from "./types";

const PART_AT = { morning: 0, afternoon: 1, evening: 2 } as const;
const SLOT_AT = { breakfast: -0.5, lunch: 0.5, dinner: 1.5, prep: 0 } as const;
const OPENED_CHECKED: ReadonlySet<string> = new Set(["d1-2", "d3-5", "w1"]);

const timeAt = (p: PlanTime) => p.day * 10 + (p.slot ? SLOT_AT[p.slot] : 0);
const sameTime = (a: PlanTime, b: PlanTime) => a.day === b.day && a.slot === b.slot;
const byTime = (a: PlanTime, b: PlanTime) => timeAt(a) - timeAt(b);

const isFish = (f: Food) => f.proteinCategory === "seafood";
const isFlesh = (f: Food) => ["meat", "poultry", "seafood"].includes(f.proteinCategory ?? "");

function prepMealForSession(draft: ComponentDraft, sessionId: string): MealAt | null {
  const s = draft.sessions.find((x) => x.id === sessionId);
  if (!s) return null;
  const slot = (["lunch", "dinner"] as const).find((m) => SLOT_AT[m] > (PART_AT[s.part] ?? 9));
  return slot ? { day: s.day, slot } : null;
}

export interface ComponentStorageInput {
  draft: ComponentDraft;
  plan: SolvedComponentPlan;
  shopping: readonly PackLine[];
  profile: Pick<Profile, "boxes">;
  library: PlanLibrary;
  people?: number;
  inventoryGrams?: Readonly<Record<string, number>>;
}

export function unusedInventoryRawWarnings(
  inventoryGrams: Readonly<Record<string, number>> | undefined,
  shopping: readonly PackLine[],
): { foodId: string; invGrams: number; usedGrams: number; leftoverGrams: number; message: string }[] {
  if (!inventoryGrams) return [];
  const zh = getLocale() === "zh-CN";
  const plannedByFood = new Map<string, number>();
  for (const line of shopping) {
    plannedByFood.set(line.food, (plannedByFood.get(line.food) ?? 0) + line.grams);
  }
  const out: { foodId: string; invGrams: number; usedGrams: number; leftoverGrams: number; message: string }[] = [];
  for (const [foodId, invG] of Object.entries(inventoryGrams)) {
    if (!Number.isFinite(invG) || invG <= 0) continue;
    const food = foodById(foodId);
    if (!food) continue;
    const usedGrams = Math.round(plannedByFood.get(foodId) ?? 0);
    const leftoverGrams = Math.round(invG - usedGrams);
    const name = shownName(food);
    if (isRawFlesh(food)) {
      if (leftoverGrams < 30) continue;
      const message = zh
        ? `库存${name}剩余约 ${leftoverGrams}g 未排入本次计划（生肉冷藏仅 1–2 天），请压平装袋冷冻（${RAW_FREEZER_WEEKS} 周内用完）。`
        : `${leftoverGrams}g of raw ${name} in inventory is not scheduled in this plan (raw meat keeps only 1–2 days chilled). Flatten, bag, and freeze it (use within ${RAW_FREEZER_WEEKS} weeks).`;
      out.push({ foodId, invGrams: Math.round(invG), usedGrams, leftoverGrams, message });
    } else if (food.roles.includes("protein") && !food.unit && (food.keeps === "d1-2" || food.keeps === "d3-5")) {
      if (leftoverGrams < 50) continue;
      const message = zh
        ? `库存${name}约 ${leftoverGrams}g 未排入本次正餐主蛋白（冷藏保质期短，建议作加餐/配菜或浸水冷藏尽快食用）。`
        : `Inventory ${name} (~${leftoverGrams}g) is not used as a main protein in this plan (short fridge shelf life; use as a side/snack or store chilled in fresh water soon).`;
      out.push({ foodId, invGrams: Math.round(invG), usedGrams, leftoverGrams, message });
    } else if (
      food.roles.includes("veg") &&
      food.category === "produce" &&
      (food.keeps === "d1-2" || food.keeps === "d3-5" || food.keeps === "w1")
    ) {
      if (leftoverGrams < 80) continue;
      const message =
        food.keeps === "d1-2"
          ? zh
            ? `库存${name}剩余约 ${leftoverGrams}g 未排入本次计划（绿叶菜保质期短，建议第 2 天前吃完或焯水冷冻）。`
            : `Inventory ${name} (~${leftoverGrams}g left unused; leafy greens spoil quickly—eat by Day 2 or blanch and freeze).`
          : food.keeps === "d3-5"
            ? zh
              ? `库存${name}剩余约 ${leftoverGrams}g 未排入本次计划（生鲜蔬菜建议第 4–5 天前吃完）。`
              : `Inventory ${name} (~${leftoverGrams}g left unused; fresh produce—eat by Day 4–5).`
            : zh
              ? `库存${name}剩余约 ${leftoverGrams}g 未排入本次计划（建议 1 周内放蔬果抽屉用完）。`
              : `Inventory ${name} (~${leftoverGrams}g left unused; keep in crisper and use within 1 week).`;
      out.push({ foodId, invGrams: Math.round(invG), usedGrams, leftoverGrams, message });
    }
  }
  return out;
}

export function planComponentStorage(input: ComponentStorageInput): StoragePlan {
  const { draft, plan, shopping, profile, library: lib } = input;
  const people = input.people ?? 1;
  const boxed = profile.boxes !== false;
  const n = plan.days.length;

  const sessionById = new Map(draft.sessions.map((s) => [s.id, s]));
  const fridge: StoreRow[] = [];
  const boxes: FoodBox[] = [];
  const leftContainers: string[] = [];
  let potMeals = 0;
  let eatenAtPrep = 0;

  for (const b of draft.batches) {
    const meals = [...b.meals].sort(byTime);
    const last = meals[meals.length - 1];
    if (!last) continue;
    const now = prepMealForSession(draft, b.session);
    const stored = meals.filter((m) => !(now && sameTime(m, now)));
    potMeals += meals.length;
    eatenAtPrep += meals.length - stored.length;
    if (!stored.length) continue;
    if (b.food !== "egg") leftContainers.push(b.id);
    fridge.push({ kind: "pot", batch: b.id, dish: b.food, portions: stored.length * people, boxed, eatBy: { ...last } });
  }
  fridge.sort((a, b) => (a.kind === "pot" && b.kind === "pot" ? byTime(a.eatBy, b.eatBy) : 0));

  const batchById = new Map(draft.batches.map((b) => [b.id, b]));

  if (boxed) {
    draft.days.forEach((d, idx) => {
      const day = idx + 1;
      for (const slot of ["lunch", "dinner"] as const) {
        const plate = d[slot];
        const batchRefs = [
          ...plate.proteins.filter(isBatchRef),
          ...(plate.staple && isBatchRef(plate.staple) ? [plate.staple] : []),
          ...plate.vegs.filter(isBatchRef),
        ].filter((r) => batchById.get(r.batch)?.food !== "egg");
        if (!batchRefs.length) continue;
        const firstBatch = batchById.get(batchRefs[0]!.batch);
        const now = firstBatch ? prepMealForSession(draft, firstBatch.session) : null;
        if (now && now.day === day && now.slot === slot) continue;
        const batchLabels = batchRefs
          .map((r) => batchById.get(r.batch)?.food ?? r.batch)
          .filter(Boolean);
        const freshFoods = [
          ...plate.proteins
            .filter((r): r is { food: string; method?: ComponentCookMethod } => !isBatchRef(r))
            .map((r) => r.food),
          ...(plate.staple && !isBatchRef(plate.staple) ? [plate.staple.food] : []),
          ...plate.vegs
            .filter((r): r is { food: string; method?: ComponentCookMethod } => !isBatchRef(r))
            .map((r) => r.food),
        ];
        const sauce = sauceById(plate.sauce);
        const lastEat = batchRefs
          .flatMap((r) => batchById.get(r.batch)?.meals ?? [])
          .sort(byTime)
          .pop() ?? { day, slot };
        boxes.push({
          batch: batchRefs[0]!.batch,
          dish: batchLabels.join("+"),
          meal: { day, slot },
          eatBy: lastEat,
          count: people,
          rice: null,
          staple: null,
          addOns: [...freshFoods, ...(sauce ? [sauce.id] : [])],
          sides: [],
        });
      }
    });
  }

  // Track unique batch-backed meal slots for accurate box stats regardless of `boxes` setting.
  const batchMealSlots = new Map<string, boolean>();
  draft.days.forEach((d, idx) => {
    const day = idx + 1;
    for (const slot of ["lunch", "dinner"] as const) {
      const plate = d[slot];
      const refs = [
        ...plate.proteins.filter(isBatchRef),
        ...(plate.staple && isBatchRef(plate.staple) ? [plate.staple] : []),
        ...plate.vegs.filter(isBatchRef),
      ].filter((r) => batchById.get(r.batch)?.food !== "egg");
      if (!refs.length) continue;
      const eatenNow = refs.some((r) => {
        const b = batchById.get(r.batch);
        const now = b ? prepMealForSession(draft, b.session) : null;
        return !!now && now.day === day && now.slot === slot;
      });
      batchMealSlots.set(`${day}:${slot}`, eatenNow);
    }
  });

  // Track uses for raw/frozen shopping placement.
  const uses = new Map<string, PlanTime[]>();
  const addUse = (food: string, at: PlanTime) => {
    const arr = uses.get(food) ?? [];
    if (!arr.some((x) => sameTime(x, at))) arr.push(at);
    uses.set(food, arr);
  };
  for (const d of plan.days) {
    for (const slot of ["breakfast", "lunch", "dinner"] as const) {
      for (const l of d.meals[slot].lines as ComponentPlanLine[]) {
        const b = l.batchId ? draft.batches.find((x) => x.id === l.batchId) : undefined;
        const sess = b ? sessionById.get(b.session) : undefined;
        addUse(l.food, sess ? { day: sess.day, slot: "prep" } : { day: d.day, slot });
      }
    }
    for (const l of d.fruit) addUse(l.food, { day: d.day });
  }
  for (const arr of uses.values()) arr.sort(byTime);

  const freezer: StoreRow[] = [];
  const cupboard: StoreRow[] = [];
  const bagFoods: string[] = [];
  const thaw: { food: string; meal: PlanTime; fromFrozen: boolean }[] = [];
  const opened: StoreRow[] = [];
  const openedBread: StoreRow[] = [];
  const chilledProduce: string[] = [];
  const chilledOther: string[] = [];
  const jars: string[] = [];
  const frozenOther: string[] = [];
  const room: string[] = [];
  const pantry: string[] = [];
  const rawFridge: StoreRow[] = [];
  const leftovers: StoreRow[] = [];
  const frozenMeals: StoreRow[] = [];

  const shop = shopDay(draft);
  for (const line of shopping) {
    const food = foodById(line.food);
    if (!food) continue;
    const at = uses.get(line.food) ?? [];
    if (isRawFlesh(food)) {
      const keeps = rawKeepsUntil(food, shop);
      const cold = at.filter((p) => p.day <= keeps);
      const frozen = at.filter((p) => p.day > keeps);
      if (cold.length) rawFridge.push({ kind: "rawForMeal", food: food.id, meals: cold });
      if (frozen.length) {
        frozenMeals.push({ kind: "frozenForMeal", food: food.id, meals: frozen, boughtFrozen: false });
        for (const p of frozen) {
          bagFoods.push(food.id);
          thaw.push({ food: food.id, meal: p, fromFrozen: isFish(food) });
        }
      }
      if (line.buy.by === "pack") {
        const left = line.buy.count * line.buy.packG - line.grams;
        if (left >= Math.max(LEFTOVER_IGNORE.share * line.buy.packG, LEFTOVER_IGNORE.grams)) {
          leftovers.push({ kind: "rawLeftover", food: food.id, grams: Math.round(left), weeks: RAW_FREEZER_WEEKS });
          bagFoods.push(food.id);
        }
      }
    } else if (line.frozen || food.category === "frozen") {
      if (isFlesh(food)) {
        frozenMeals.push({ kind: "frozenForMeal", food: food.id, meals: at, boughtFrozen: true });
        if (isFish(food)) for (const p of at) thaw.push({ food: food.id, meal: p, fromFrozen: true });
      } else frozenOther.push(food.id);
    } else if (
      (keptInCupboard(food) ||
        food.assumedHome ||
        (line.buy.by === "onHand" &&
          (food.keeps === "pantry" || !!food.boughtDry || food.roles.includes("sauce") || food.roles.includes("fat")))) &&
      food.category !== "produce"
    ) {
      (CHILL_AFTER_OPENING.has(food.id) ? jars : pantry).push(food.id);
    } else if (food.pack && line.buy.by === "pack" && OPENED_CHECKED.has(food.keeps)) {
      const useBy = line.firstDay + food.pack.openDays;
      if (food.pack.kind === "loaf") openedBread.push({ kind: "opened", food: food.id, useBy, how: "bread" });
      else {
        const how = food.proteinCategory === "soy" && food.pack.kind === "block" ? "water" : food.category === "produce" ? "produce" : "lid";
        opened.push({ kind: "opened", food: food.id, useBy, how });
      }
    } else if (food.keeps === "pantry" || food.boughtDry) {
      pantry.push(food.id);
    } else if (ROOM_TEMPERATURE.has(food.id)) {
      room.push(food.id);
    } else {
      (food.category === "produce" ? chilledProduce : chilledOther).push(food.id);
    }
  }

  fridge.push(...rawFridge, ...opened);
  if (chilledProduce.length) fridge.push({ kind: "chilled", foods: chilledProduce, produce: true });
  if (chilledOther.length) fridge.push({ kind: "chilled", foods: chilledOther, produce: false });
  if (jars.length) fridge.push({ kind: "jars", foods: jars });
  freezer.push(...leftovers, ...frozenMeals);
  for (const warn of unusedInventoryRawWarnings(input.inventoryGrams, shopping)) {
    const f = foodById(warn.foodId);
    if (!f || !isRawFlesh(f)) continue;
    const existingIdx = freezer.findIndex((r) => r.kind === "rawLeftover" && r.food === warn.foodId);
    if (existingIdx >= 0) {
      const existing = freezer[existingIdx] as Extract<StoreRow, { kind: "rawLeftover" }>;
      if (warn.leftoverGrams > existing.grams) {
        freezer[existingIdx] = { ...existing, grams: warn.leftoverGrams };
      }
    } else {
      freezer.push({ kind: "rawLeftover", food: warn.foodId, grams: warn.leftoverGrams, weeks: RAW_FREEZER_WEEKS });
      bagFoods.push(warn.foodId);
    }
  }
  if (frozenOther.length) freezer.push({ kind: "frozenOther", foods: frozenOther });
  if (room.length) cupboard.push({ kind: "room", foods: room });
  cupboard.push(...openedBread);
  if (pantry.length) cupboard.push({ kind: "pantry", foods: pantry });

  const containers: Container[] = [];
  const boxCount = boxes.reduce((s, b) => s + b.count, 0);
  const slotTotal = batchMealSlots.size * people;
  const slotEatenAtPrep = [...batchMealSlots.values()].filter(Boolean).length * people;
  if (boxed && boxCount) containers.push({ kind: "box", count: boxCount, potMeals: slotTotal, eatenAtPrep: slotEatenAtPrep });
  if (!boxed && leftContainers.length) containers.push({ kind: "potContainer", count: leftContainers.length, batches: leftContainers });
  if (bagFoods.length) containers.push({ kind: "freezerBag", count: bagFoods.length, foods: [...new Set(bagFoods)] });

  const includeBreakfast = draftIncludesMeal(draft, "breakfast");
  const nights: NightBefore[] = [];
  for (let day = shop + 1; day <= n; day++) {
    const items: NightItem[] = [];
    if (includeBreakfast) {
      const breakfast = lib.dish(draft.days[day - 1]?.breakfast ?? "");
      if (breakfast?.equipment.includes("soy_milk_maker")) {
        const foods = [...new Set(breakfast.ingredients.map((l) => l.food).filter((id) => foodById(id)?.keeps === "pantry"))];
        items.push({ kind: "soyMilk", meal: { day, slot: "breakfast" }, dish: breakfast.id, foods });
      }
    }
    for (const x of thaw.filter((x) => x.meal.day === day).sort((a, b) => byTime(a.meal, b.meal))) {
      items.push({ kind: "thaw", food: x.food, meal: x.meal, fromFrozen: x.fromFrozen });
    }
    if (items.length) nights.push({ day: day - 1, items });
  }

  return { rice: null, containers, boxes, fridge, freezer, cupboard, nights };
}

export function scopeComponentStorageToSession(
  sp: StoragePlan,
  draft: ComponentDraft,
  sessionId: string,
  isFirstSession: boolean,
  people = 1,
): StoragePlan {
  const sessionBatchIds = new Set(draft.batches.filter((b) => b.session === sessionId).map((b) => b.id));
  const sessionDay = draft.sessions.find((s) => s.id === sessionId)?.day ?? 0;
  const batchById = new Map(draft.batches.map((b) => [b.id, b]));

  const fridge: StoreRow[] = isFirstSession
    ? sp.fridge.filter((r) => (r.kind === "pot" ? sessionBatchIds.has(r.batch) : true))
    : sp.fridge.filter((r) => {
        if (r.kind === "pot") return sessionBatchIds.has(r.batch);
        if (r.kind === "rawForMeal") {
          return r.meals.some((m) => m.day >= sessionDay && !(m.day === sessionDay && m.slot === "prep"));
        }
        return false;
      });

  const freezer: StoreRow[] = isFirstSession
    ? sp.freezer
    : sp.freezer.flatMap((r) => {
        if (r.kind !== "frozenForMeal") return [];
        const futureMeals = r.meals.filter((m) => m.day > sessionDay);
        return futureMeals.length ? [{ ...r, meals: futureMeals }] : [];
      });

  const cupboard: StoreRow[] = isFirstSession ? sp.cupboard : [];
  const boxes: FoodBox[] = sp.boxes.filter((box) => sessionBatchIds.has(box.batch));

  const hadBoxContainer = sp.containers.some((c) => c.kind === "box");
  const hadPotContainer = sp.containers.some((c) => c.kind === "potContainer");

  const scopedMealSlots = new Map<string, boolean>();
  draft.days.forEach((d, idx) => {
    const day = idx + 1;
    for (const slot of ["lunch", "dinner"] as const) {
      const plate = d[slot];
      const refs = [
        ...plate.proteins.filter(isBatchRef),
        ...(plate.staple && isBatchRef(plate.staple) ? [plate.staple] : []),
        ...plate.vegs.filter(isBatchRef),
      ].filter((r) => sessionBatchIds.has(r.batch) && batchById.get(r.batch)?.food !== "egg");
      if (!refs.length) continue;
      const eatenNow = refs.some((r) => {
        const b = batchById.get(r.batch);
        const now = b ? prepMealForSession(draft, b.session) : null;
        return !!now && now.day === day && now.slot === slot;
      });
      scopedMealSlots.set(`${day}:${slot}`, eatenNow);
    }
  });

  const containers: Container[] = [];
  const boxCount = boxes.reduce((s, b) => s + b.count, 0);
  const slotTotal = scopedMealSlots.size * people;
  const slotEatenAtPrep = [...scopedMealSlots.values()].filter(Boolean).length * people;
  if (hadBoxContainer && boxCount > 0) {
    containers.push({ kind: "box", count: boxCount, potMeals: slotTotal, eatenAtPrep: slotEatenAtPrep });
  }
  const potBatches = fridge
    .filter((r): r is Extract<StoreRow, { kind: "pot" }> => r.kind === "pot" && r.dish !== "egg")
    .map((r) => r.batch);
  if (hadPotContainer && potBatches.length > 0) {
    containers.push({ kind: "potContainer", count: potBatches.length, batches: potBatches });
  }
  if (isFirstSession) {
    for (const c of sp.containers) {
      if (c.kind === "freezerBag") containers.push(c);
    }
  }

  return { ...sp, containers, boxes, fridge, freezer, cupboard };
}

function foodName(id: string): string {
  const f = foodById(id);
  return f ? shownName(f) : id;
}

function keptName(id: string): string {
  const f = foodById(id);
  return f ? boughtName(f) : id;
}

function labelForParts(spec: string): string {
  const zh = getLocale() === "zh-CN";
  return spec
    .split("+")
    .map((id) => {
      const s = sauceById(id);
      if (s) return zh ? s.name : s.nameEn;
      return foodName(id);
    })
    .join(" + ");
}

const joinList = (names: string[]) => names.join(t("meals.listJoin"));

function rowText(row: StoreRow): StorageTextRow {
  switch (row.kind) {
    case "pot": {
      const until = t("meals.store.eatBy", { meal: timeText(row.eatBy) });
      if (row.dish === "egg") {
        const zh = getLocale() === "zh-CN";
        return zh
          ? {
              name: `水煮蛋 · ${row.portions} 份（带壳冷藏）`,
              detail: "煮至全熟后带壳集中放冷藏下层并标明“熟蛋”，吃前现剥（全熟带壳冷藏可保存 3–7 天，勿提前剥壳切开）。",
              until,
            }
          : {
              name: `Hard-boiled eggs · ${row.portions} portions (unpeeled)`,
              detail: "Chill unpeeled in a labeled container and peel just before eating (fully set unpeeled eggs keep 3–7 days chilled; do not peel or slice ahead).",
              until,
            };
      }
      const dish = foodName(row.dish);
      return row.boxed
        ? { name: t("meals.store.pot.boxed", { dish, count: row.portions }), detail: t("meals.store.pot.boxedDo"), until }
        : { name: t("meals.store.pot.left", { dish, count: row.portions }), detail: "Store this prepped component in one lidded fridge container; scoop one portion per meal and reheat.", until };
    }
    case "rice":
      return { name: foodName(row.staple), detail: t("meals.store.rice.container"), until: t("meals.store.eatBy", { meal: timeText(row.eatBy) }) };
    case "rawForMeal":
      return {
        name: t("meals.store.raw.name", { food: foodName(row.food) }),
        detail: t("meals.store.raw.do"),
        until: t("meals.store.useOn", { when: joinList(row.meals.map(timeText)) }),
      };
    case "opened":
      return { name: foodName(row.food), detail: t(`meals.store.opened.${row.how}`), until: t("meals.store.useBy", { day: row.useBy }) };
    case "chilled":
      return { name: joinList(row.foods.map(foodName)), detail: t(row.produce ? "meals.store.chilled.produce" : "meals.store.chilled.other"), until: "" };
    case "jars":
      return { name: t("meals.store.jars.name", { foods: joinList(row.foods.map(foodName)) }), detail: t("meals.store.jars.do"), until: "" };
    case "rawLeftover":
      return {
        name: t("meals.store.leftover.name", { food: foodName(row.food), grams: Math.max(10, Math.round(row.grams / 10) * 10) }),
        detail: t("meals.store.leftover.do"),
        until: t("meals.store.leftover.until", { count: row.weeks }),
      };
    case "frozenForMeal": {
      const food = foodName(row.food);
      const when = joinList(row.meals.map(timeText));
      const f = foodById(row.food);
      const detail = !row.boughtFrozen
        ? t("meals.store.frozen.portion", { meals: when })
        : f && isFish(f)
          ? t("meals.store.frozen.fish")
          : t("meals.store.frozen.keep");
      return { name: row.boughtFrozen ? food : t("meals.store.raw.name", { food }), detail, until: t("meals.store.useOn", { when }) };
    }
    case "frozenOther":
      return { name: joinList(row.foods.map(foodName)), detail: t("meals.store.frozen.other"), until: "" };
    case "room":
      return { name: joinList(row.foods.map(foodName)), detail: t("meals.store.room.do"), until: "" };
    case "pantry":
      return { name: joinList(row.foods.map(keptName)), detail: t("meals.store.pantry.do"), until: "" };
  }
}

function nightText(item: NightItem): string {
  if (item.kind === "soyMilk") return t("meals.store.night.soyMilk", { foods: joinList(item.foods.map(foodName)), meal: timeText(item.meal) });
  return t(item.fromFrozen ? "meals.store.night.thawFish" : "meals.store.night.thaw", { food: foodName(item.food), meal: timeText(item.meal) });
}

export function formatComponentStorageText(sp: StoragePlan, _draft: ComponentDraft, _lib: PlanLibrary): StorageText {
  const containers = sp.containers.map((c) => {
    if (c.kind === "box") {
      return {
        name: t("meals.store.box.name"),
        detail: `${t("meals.store.box.spec", { ml: BOX_ML })} · ${t("meals.store.box.split", { total: c.potMeals, now: c.eatenAtPrep, count: c.count })}`,
        count: t("meals.store.count", { count: c.count }),
      };
    }
    if (c.kind === "potContainer") {
      const zh = getLocale() === "zh-CN";
      return {
        name: zh ? "大保鲜盒" : "Component containers",
        detail: zh
          ? "每种预制组件装 1 个带盖大保鲜盒冷藏，吃时按顿舀出复热"
          : "1 lidded fridge container per prepped component (protein, staple, root veg)",
        count: t("meals.store.count", { count: c.count }),
      };
    }
    if (c.kind === "riceContainer") {
      return {
        name: t("meals.store.riceBox.name"),
        detail: t("meals.store.riceBox.detail", { rice: foodName(c.staple), meals: joinList(c.meals.map(timeText)) }),
        count: t("meals.store.count", { count: c.count }),
      };
    }
    return { name: t("meals.store.bag.name"), detail: t("meals.store.bag.detail", { foods: joinList(c.foods.map(foodName)) }), count: t("meals.store.count", { count: c.count }) };
  });
  const boxes = sp.boxes.map((b) => {
    const fresh = b.addOns.map(labelForParts);
    const dish = labelForParts(b.dish);
    return {
      meal: timeText(b.meal),
      what: t("meals.store.box.what", { dish, count: b.count }),
      with: fresh.length ? t("meals.store.box.with", { items: joinList(fresh) }) : "",
      keep: t("meals.store.box.keep", { meal: timeText(b.eatBy) }),
    };
  });
  const places = (["fridge", "freezer", "cupboard"] as const)
    .map((place) => ({ place, label: t(`meals.store.place.${place}`), rows: sp[place].map((r) => rowText(r)) }))
    .filter((p) => p.rows.length);
  const nights = sp.nights.map((nb) => ({
    title: nb.day === PREP_DAY ? t("meals.store.night.prepDayTitle") : t("meals.store.night.title", { day: nb.day }),
    lines: nb.items.map((i) => nightText(i)),
  }));
  return { rice: null, containers, boxes, fridgeLede: t("meals.store.fridgeLede"), places, nights };
}

/**
 * Generates deterministic, parallelizable PrepStep[] for a component batch-prep session
 * covering every ComponentBatch in `draft.batches` using only available `devices` (plus `"counter"`).
 */
export function defaultComponentPrepSteps(
  draft: ComponentDraft,
  solved: SolvedComponentPlan,
  devices: readonly Equipment[],
  people = 1,
  sessionId?: string,
  burners = 2,
): PrepStep[] {
  const kitchen = new Set<Equipment>(devices);
  const zh = getLocale() === "zh-CN";
  const steps: PrepStep[] = [];
  let idx = 1;
  const scopedBatches = sessionId ? draft.batches.filter((b) => b.session === sessionId) : draft.batches;
  const measureFor = (b: ComponentDraft["batches"][number]) => {
    const sb = solved.batches.find((x) => x.id === b.id);
    return prepMeasureGrams(b.food, (sb?.totalGrams ?? 0) * people);
  };
  const measuredById = new Map(scopedBatches.map((b) => [b.id, measureFor(b)]));
  const routes = resolveSessionComponentRoutes(
    scopedBatches.map((b) => ({
      id: b.id,
      food: b.food,
      kind: b.kind,
      method: b.method,
      prepGrams: measuredById.get(b.id)!.prepGrams,
    })),
    kitchen,
    burners,
  );
  const sortedBatches = [...scopedBatches].sort((a, b) => {
    const ra = routes.get(a.id)!;
    const rb = routes.get(b.id)!;
    return rb.activeMin + rb.waitMin - (ra.activeMin + ra.waitMin);
  });

  const labelFor = (b: ComponentDraft["batches"][number]) => {
    const measured = measuredById.get(b.id)!;
    const food = foodById(b.food);
    if (b.food === "egg") {
      if (measured.prepGrams > 0) {
        const count = Math.max(1, Math.round(measured.prepGrams / 50));
        return zh
          ? `鸡蛋 (${measured.prepGrams}g，约 ${count} 个)`
          : `egg (${measured.prepGrams}g, ~${count} eggs)`;
      }
      return zh ? "鸡蛋" : "egg";
    }
    const weightNote =
      measured.prepGrams > 0
        ? measured.basis === "dry_for_cooked"
          ? zh
            ? ` (${measured.prepGrams}g 干米 → 约 ${measured.cookedGrams}g 熟)`
            : ` (${measured.prepGrams}g dry -> ~${measured.cookedGrams}g cooked)`
          : ` (${measured.prepGrams}g)`
        : "";
    return zh
      ? `${foodName(b.food)}${weightNote}`
      : food
        ? `${food.en || b.food}${weightNote}`
        : b.food;
  };

  // Partition co-steamable veg & non-rice root staples into baskets <= 1200g.
  type CoSteamEntry = {
    batch: ComponentDraft["batches"][number];
    measured: ReturnType<typeof measureFor>;
    route: NonNullable<ReturnType<typeof routes.get>>;
    label: string;
  };
  const coSteamEntries: CoSteamEntry[] = sortedBatches
    .map((batch) => ({
      batch,
      measured: measuredById.get(batch.id)!,
      route: routes.get(batch.id)!,
      label: labelFor(batch),
    }))
    .filter(
      (x) =>
        x.route.method === "steam" &&
        (x.batch.kind === "veg" || (x.batch.kind === "staple" && !isRiceFood(x.batch.food))),
    );

  const basketGroups: CoSteamEntry[][] = [];
  let curGroup: CoSteamEntry[] = [];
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
  if (curGroup.length > 0) basketGroups.push(curGroup);

  const mergedGroupByBatchId = new Map<string, CoSteamEntry[]>();
  const mergedCutIds = new Map<CoSteamEntry[], string[]>();
  for (const group of basketGroups) {
    if (group.length >= 2) {
      mergedCutIds.set(group, []);
      for (const entry of group) mergedGroupByBatchId.set(entry.batch.id, group);
    }
  }

  for (const b of sortedBatches) {
    const label = labelFor(b);
    const route = routes.get(b.id)!;
    const actionText = zh ? route.zh : route.en;

    const mergedGroup = mergedGroupByBatchId.get(b.id);
    if (mergedGroup) {
      const cutId = String(idx++);
      const cutVerb = zh ? "洗净切块" : "Wash and cut";
      steps.push({
        id: cutId,
        text: `${cutVerb} ${label}`,
        device: "counter",
        pot: b.id,
        active: Math.max(1, route.activeMin),
        wait: 0,
        after: [],
      });
      const cutIds = mergedCutIds.get(mergedGroup)!;
      cutIds.push(cutId);
      if (cutIds.length === mergedGroup.length) {
        const itemsSummary = mergedGroup.map((x) => x.label).join(zh ? "、" : ", ");
        const waitMin = Math.max(...mergedGroup.map((x) => x.route.waitMin));
        steps.push({
          id: String(idx++),
          text: zh
            ? `同笼上锅蒸（${itemsSummary}）：分盘或分格码进蒸笼，水开上汽蒸 ${waitMin} 分钟至筷子可轻松扎透`
            : `Steam together (${itemsSummary}): arrange in steamer basket/tiers and steam ${waitMin} min until fork-tender`,
          device: kitchen.has("steamer") ? "steamer" : "stove",
          pot: null,
          active: 2,
          wait: waitMin,
          after: [...cutIds],
        });
      }
      continue;
    }

    if ((b.food === "beef_shank_raw" || b.food === "lean_beef") && route.device === "pressure_cooker" && kitchen.has("stove")) {
      const cutId = String(idx++);
      const blanchId = String(idx++);
      const cookId = String(idx++);
      steps.push({
        id: cutId,
        text: zh ? `切大块 ${label}` : `Cut into chunks ${label}`,
        device: "counter",
        pot: b.id,
        active: 4,
        wait: 0,
        after: [],
      });
      steps.push({
        id: blanchId,
        text: zh
          ? `${label}: 冷水下锅加姜葱料酒焯水去血沫，捞出洗净`
          : `${label}: blanch in cold water with ginger and scallion, skim and rinse`,
        device: "stove",
        pot: b.id,
        active: 2,
        wait: 5,
        after: [cutId],
      });
      steps.push({
        id: cookId,
        text: zh
          ? `${label}: 转入电压力锅加水与香料压熟（压好后冷藏切片）`
          : `${label}: transfer to pressure cooker and cook 30 min until tender, chill for slicing`,
        device: "pressure_cooker",
        pot: b.id,
        active: 1,
        wait: 30,
        after: [blanchId],
      });
      continue;
    }

    const prepId = String(idx++);
    if (route.device === "counter" || route.waitMin === 0) {
      steps.push({
        id: prepId,
        text: `${label}: ${actionText}`,
        device: route.device === "counter" ? "counter" : route.device,
        pot: b.id,
        active: Math.max(1, route.activeMin),
        wait: 0,
        after: [],
      });
    } else {
      const cutId = prepId;
      const cookId = String(idx++);
      const isPanSear = b.kind === "protein" && route.method === "pan_sear";
      const cutVerb = zh
        ? b.food === "egg"
          ? "清洗准备"
          : isRiceFood(b.food)
            ? "淘洗称重"
            : isPanSear
              ? "改刀腌制（去腥入底味）"
              : b.kind === "protein"
                ? "改刀分装"
                : "洗净切块"
        : b.food === "egg"
          ? "Rinse and set out"
          : isRiceFood(b.food)
            ? "Rinse and measure"
            : isPanSear
              ? "Trim & marinate"
              : b.kind === "protein"
                ? "Trim/portion"
                : "Wash and cut";
      steps.push({
        id: cutId,
        text: `${cutVerb} ${label}`,
        device: "counter",
        pot: b.id,
        active: b.food === "egg" ? 1 : Math.max(1, route.activeMin),
        wait: 0,
        after: [],
      });
      steps.push({
        id: cookId,
        text: `${label}: ${actionText}`,
        device: route.device,
        pot: b.id,
        active: isPanSear ? 4 : 1,
        wait: isPanSear ? Math.max(4, route.waitMin - 2) : route.waitMin,
        after: [cutId],
      });
    }
  }
  return steps;
}

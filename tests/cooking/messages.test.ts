import { afterEach, describe, expect, test } from "bun:test";
import { formatDateTime, getLocale, setLocale, t, translate, type Locale } from "../../src/cooking/messages";
import mealsEn from "../../src/cooking/messages-en";
import mealsZh from "../../src/cooking/messages-zh";

const PLACEHOLDER_RE = /\{(\w+)\}/g;

type Message = string | { readonly other: string; readonly one?: string; readonly zero?: string };

function placeholdersOf(msg: Message): string[] {
  const forms = typeof msg === "string" ? [msg] : [msg.other, msg.one, msg.zero].filter((v): v is string => typeof v === "string");
  const names = new Set<string>();
  for (const form of forms) {
    for (const match of form.matchAll(PLACEHOLDER_RE)) {
      if (match[1]) names.add(match[1]);
    }
  }
  return [...names].sort();
}

const initialLocale: Locale = getLocale();
afterEach(() => {
  setLocale(initialLocale);
});

describe("messages locale switching", () => {
  test("setLocale and getLocale toggle cleanly between en and zh-CN", () => {
    setLocale("en");
    expect(getLocale()).toBe("en");
    expect(t("meals.pack.onHand")).toBe("on hand");

    setLocale("zh-CN");
    expect(getLocale()).toBe("zh-CN");
    expect(t("meals.pack.onHand")).toBe("家里常备");

    setLocale("en");
    expect(getLocale()).toBe("en");
    expect(t("meals.pack.onHand")).toBe("on hand");
  });

  test("translate falls back to English for keys absent from messages-zh", () => {
    expect(translate("zh-CN", "meals.methodTitle")).toBe(mealsEn.methodTitle);
    expect(translate("zh-CN", "meals.nonexistent.key")).toBe("meals.nonexistent.key");
  });

  test("formatDateTime uses zh-CN when active and en-US otherwise", () => {
    const sample = new Date("2026-01-05T00:00:00Z"); // Monday
    setLocale("en");
    expect(formatDateTime(sample, { weekday: "long", timeZone: "UTC" })).toBe("Monday");
    setLocale("zh-CN");
    expect(formatDateTime(sample, { weekday: "long", timeZone: "UTC" })).toBe("星期一");
  });
});

describe("messages-zh catalog integrity", () => {
  const enCatalog = mealsEn as unknown as Readonly<Record<string, Message>>;
  const zhCatalog = mealsZh as unknown as Readonly<Record<string, Message>>;

  test("every key in messages-zh exists in messages-en with identical placeholders", () => {
    const keys = Object.keys(zhCatalog);
    expect(keys.length).toBeGreaterThan(150);
    for (const key of keys) {
      expect(Object.prototype.hasOwnProperty.call(enCatalog, key), `unexpected key: ${key}`).toBe(true);
      const enPlaceholders = placeholdersOf(enCatalog[key]!);
      const zhPlaceholders = placeholdersOf(zhCatalog[key]!);
      expect(zhPlaceholders, `placeholder mismatch for ${key}`).toEqual(enPlaceholders);
    }
  });

  test("required CLI-facing namespaces are fully translated", () => {
    const prefixes = [
      "mode.",
      "meal.",
      "goal.",
      "keeps.",
      "category.",
      "applied.",
      "pack.",
      "store.",
      "draft.part.",
      "equipment.",
      "cuisine.",
      "timeline.",
      "finish.",
    ];
    for (const key of Object.keys(enCatalog)) {
      if (prefixes.some((p) => key.startsWith(p))) {
        expect(Object.prototype.hasOwnProperty.call(zhCatalog, key), `missing zh key: ${key}`).toBe(true);
      }
    }
  });
});

describe("shopping, storage, timeline, and finish rendering", () => {
  test("renders shopping/pack lines in Chinese under zh-CN and English under en", () => {
    setLocale("zh-CN");
    expect(t("meals.listJoin")).toBe("、");
    expect(t("meals.pack.box", { count: 2 })).toBe("2 盒");
    expect(t("meals.pack.bag", { count: 1 })).toBe("1 袋");
    expect(t("meals.pack.block", { count: 3 })).toBe("3 块");
    expect(t("meals.pack.carton", { count: 1 })).toBe("1 盒");
    expect(t("meals.pack.head", { count: 2 })).toBe("2 颗");
    expect(t("meals.pack.bunch", { count: 1 })).toBe("1 把");
    expect(t("meals.pack.loaf", { count: 1 })).toBe("1 袋");
    expect(t("meals.pack.can", { count: 2 })).toBe("2 罐");
    expect(t("meals.pack.bottle", { count: 1 })).toBe("1 瓶");
    expect(t("meals.pack.jar", { count: 1 })).toBe("1 罐");
    expect(t("meals.pack.piece", { count: 4 })).toBe("4 个");
    expect(t("meals.pack.about", { qty: "1 袋", grams: 450 })).toBe("1 袋（约 450 g）");
    expect(t("meals.pack.aboutWeight", { grams: 300 })).toBe("约 300 g");
    expect(t("meals.pack.needOf", { grams: 130, buy: "1 罐（约 400 g）" })).toBe("需约 130 g · 买 1 罐（约 400 g）");
    expect(t("meals.pack.have", { grams: 200 })).toBe("家里已有 200 g");
    expect(t("meals.pack.freeze")).toBe("买回当天分装冷冻");
    expect(t("meals.pack.keepFrozen")).toBe("买冷冻装，直接冷冻");
    expect(t("meals.pack.leftover", { grams: 150, weekday: "周四" })).toBe("开封后约剩 150 g，周四前用完");
    expect(t("meals.pack.pot", { count: 3 })).toBe("一锅分 3 顿");

    setLocale("en");
    expect(t("meals.listJoin")).toBe(", ");
    expect(t("meals.pack.bag", { count: 2 })).toBe("2 bags");
    expect(t("meals.pack.can", { count: 1 })).toBe("1 can");
    expect(t("meals.pack.about", { qty: "1 bag", grams: 450 })).toBe("1 bag (about 450 g)");
    expect(t("meals.pack.pot", { count: 3 })).toBe("1 pot, 3 meals");
  });

  test("renders storage, timeline, and finish lines in both locales", () => {
    setLocale("zh-CN");
    expect(t("meals.store.place.fridge")).toBe("冷藏");
    expect(t("meals.store.place.freezer")).toBe("冷冻");
    expect(t("meals.store.place.cupboard")).toBe("常温");
    expect(t("meals.store.meal", { day: 2, slot: t("meals.meal.lunch") })).toBe("第 2 天午餐");
    expect(t("meals.store.night.thaw", { food: "鸡腿肉", meal: "第 4 天备餐" })).toBe(
      "把分装好的鸡腿肉从冷冻挪到冷藏（第 4 天备餐）",
    );
    expect(t("meals.timeline.sayLeft", { minutes: t("meals.timeline.minutes", { count: 25 }), hands: t("meals.timeline.minutes", { count: 10 }), time: "19:30" })).toBe(
      "大约还要 25 分钟，其中动手 10 分钟，预计 19:30 完成。",
    );
    expect(t("meals.finish.tonightThaw", { food: "牛腱", meal: "备餐" })).toBe(
      "今晚把明天备餐要用的牛腱从冷冻挪到冷藏。",
    );
    expect(t("meals.finish.reheatMicrowave", { what: "鸡肉餐盒", water: t("meals.finish.riceWater"), min: 3 })).toBe(
      "把鸡肉餐盒盖子留条缝放进微波炉，米饭上淋一点水，高火 3 分钟，中间拌一次，热透到中心无凉意。",
    );

    setLocale("en");
    expect(t("meals.store.place.fridge")).toBe("Fridge");
    expect(t("meals.store.meal", { day: 2, slot: t("meals.meal.lunch") })).toBe("Day 2 Lunch");
    expect(t("meals.finish.tonightThaw", { food: "beef shank", meal: "prep session" })).toBe(
      "Move the beef shank for tomorrow's prep session from the freezer to the fridge tonight.",
    );
  });
});

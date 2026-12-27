import mealsEn from "./messages-en";
import mealsZh from "./messages-zh";

export type Locale = "en" | "zh-CN" | "ja" | "de" | "es" | "fr" | "ko" | "pt" | "ru";

type Plural = { readonly other: string; readonly one?: string; readonly zero?: string };
type Message = string | Plural;

const CATALOG_EN = mealsEn as unknown as Readonly<Record<string, Message>>;
const CATALOG_ZH = mealsZh as unknown as Readonly<Record<string, Message>>;
const PLACEHOLDER = /\{(\w+)\}/g;
const rulesEn = new Intl.PluralRules("en");
const rulesZh = new Intl.PluralRules("zh-CN");

let currentLocale: Locale = "en";

function formatMessage(
  msg: Message,
  rules: Intl.PluralRules,
  params?: Readonly<Record<string, string | number>>,
): string {
  const raw =
    typeof msg === "string"
      ? msg
      : typeof params?.count === "number"
        ? (msg[rules.select(params.count) as keyof Plural] ?? msg.other)
        : msg.other;
  if (!params) return raw;
  return raw.replace(PLACEHOLDER, (whole, name: string) =>
    name in params ? String(params[name]) : whole,
  );
}

export function getLocale(): Locale {
  return currentLocale;
}

export function setLocale(locale: Locale): void {
  currentLocale = locale;
}

export function translate(
  locale: Locale,
  key: string,
  params?: Readonly<Record<string, string | number>>,
): string {
  const name = key.startsWith("meals.") ? key.slice("meals.".length) : key;
  const isZh = locale === "zh-CN";
  const fromZh = isZh ? CATALOG_ZH[name] : undefined;
  const msg = fromZh ?? CATALOG_EN[name];
  return msg === undefined ? key : formatMessage(msg, fromZh !== undefined ? rulesZh : rulesEn, params);
}

export function t(key: string, params?: Readonly<Record<string, string | number>>): string {
  return translate(currentLocale, key, params);
}

export function formatDateTime(value: Date | number, options?: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(currentLocale === "zh-CN" ? "zh-CN" : "en-US", options).format(value);
}

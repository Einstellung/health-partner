import mealsEn from "./messages-en";

export type Locale = "en" | "zh-CN" | "ja" | "de" | "es" | "fr" | "ko" | "pt" | "ru";

type Plural = { readonly other: string; readonly one?: string; readonly zero?: string };
type Message = string | Plural;

const CATALOG = mealsEn as unknown as Readonly<Record<string, Message>>;
const PLACEHOLDER = /\{(\w+)\}/g;
const rules = new Intl.PluralRules("en");

function formatMessage(msg: Message, params?: Readonly<Record<string, string | number>>): string {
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
  return "en";
}

export function setLocale(_locale: Locale): void {}

export function translate(
  _locale: Locale,
  key: string,
  params?: Readonly<Record<string, string | number>>,
): string {
  const name = key.startsWith("meals.") ? key.slice("meals.".length) : key;
  const msg = CATALOG[name];
  return msg === undefined ? key : formatMessage(msg, params);
}

export function t(key: string, params?: Readonly<Record<string, string | number>>): string {
  return translate("en", key, params);
}

export function formatDateTime(value: Date | number, options?: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat("en-US", options).format(value);
}

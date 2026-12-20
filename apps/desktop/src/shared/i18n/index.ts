import { z } from "zod";
import { en } from "./en";
import { ko } from "./ko";
import { LOCALES } from "./locales";
import type { Locale } from "./locales";
import type {
  AreaName,
  CatalogTranslation,
  Message,
  MessageArgs,
  TranslatedPlural,
} from "./types";
import { zhCN } from "./zh-CN";

type English = typeof en;

const ENGLISH: Readonly<Record<string, Readonly<Record<string, Message>>>> = en;

const TRANSLATIONS: Readonly<
  Record<Exclude<Locale, "en">, Readonly<Record<string, AreaEntries>>>
> = { "zh-CN": zhCN, ko } satisfies Record<
  Exclude<Locale, "en">,
  CatalogTranslation
>;

type AreaEntries = Readonly<
  Record<string, string | TranslatedPlural | undefined>
>;

/** The preload bridge hands each window its language before any module reads a message. */
const BridgeLocale = z.object({
  pond: z.object({ interfaceLocale: z.enum(LOCALES) }),
});

let active: Locale | undefined;

export function getLocale(): Locale {
  active ??=
    BridgeLocale.safeParse(globalThis).data?.pond.interfaceLocale ?? "en";
  return active;
}

export function setLocale(locale: Locale): void {
  active = locale;
}

const pluralRules = new Map<Locale, Intl.PluralRules>();

function pluralCategory(locale: Locale, count: number): Intl.LDMLPluralRule {
  let rules = pluralRules.get(locale);
  if (!rules) {
    rules = new Intl.PluralRules(locale);
    pluralRules.set(locale, rules);
  }
  return rules.select(count);
}

function isText(entry: string | TranslatedPlural): entry is string {
  return typeof entry === "string";
}

function isNumber<Part>(value: Part | string | number): value is number {
  return typeof value === "number";
}

function pickTemplate(
  entry: string | TranslatedPlural,
  locale: Locale,
  count: number | undefined,
): string {
  if (isText(entry)) return entry;
  return entry[pluralCategory(locale, count ?? 0)] ?? entry.other;
}

function template(
  area: string,
  key: string,
  count: number | undefined,
): string {
  const locale = getLocale();
  const english = ENGLISH[area]?.[key];
  if (english === undefined) return key;
  const translated =
    locale === "en" ? undefined : TRANSLATIONS[locale][area]?.[key];
  if (translated !== undefined) return pickTemplate(translated, locale, count);
  return pickTemplate(english, "en", count);
}

const PLACEHOLDER = /\{(\w+)\}/g;

function fill(
  text: string,
  values: Readonly<Record<string, string | number>> | undefined,
): string {
  if (!values) return text;
  return text.replaceAll(PLACEHOLDER, (match, name: string) => {
    const value = values[name];
    return value === undefined ? match : String(value);
  });
}

/** Splits a message around its placeholders so a caller can put elements, such as a link, in them. */
function split<Part>(
  text: string,
  values: Readonly<Record<string, Part | string | number>>,
): Array<Part | string> {
  const parts: Array<Part | string> = [];
  let last = 0;
  for (const match of text.matchAll(PLACEHOLDER)) {
    const name = match[1] ?? "";
    if (!Object.hasOwn(values, name)) continue;
    if (match.index > last) parts.push(text.slice(last, match.index));
    const value = values[name];
    if (value !== undefined)
      parts.push(isNumber(value) ? String(value) : value);
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

function countOf<Part>(
  values: Readonly<Record<string, Part | string | number>> | undefined,
): number | undefined {
  const count = values?.count;
  return count !== undefined && isNumber(count) ? count : undefined;
}

export interface Translator<Area extends AreaName> {
  <Key extends keyof English[Area] & string>(
    key: Key,
    ...args: MessageArgs<English[Area][Key]>
  ): string;
  /** The message as parts, with each placeholder replaced by the value given for it. */
  parts<Key extends keyof English[Area] & string, Part>(
    key: Key,
    ...args: MessageArgs<English[Area][Key], Part | string | number>
  ): Array<Part | string>;
}

/**
 * Returns the reader for one area's messages. It reads the active language on every call, so
 * main-process menus built after a language change come out in the new language.
 */
export function messages<Area extends AreaName>(area: Area): Translator<Area> {
  const translate = (
    key: string,
    values?: Readonly<Record<string, string | number>>,
  ): string => fill(template(area, key, countOf(values)), values);
  return Object.assign(translate, {
    parts: <Part>(
      key: string,
      values?: Readonly<Record<string, Part | string | number>>,
    ): Array<Part | string> => {
      const text = template(area, key, countOf(values));
      return values ? split(text, values) : [text];
    },
  });
}

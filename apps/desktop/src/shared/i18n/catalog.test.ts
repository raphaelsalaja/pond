import { describe, expect, it } from "vitest";
import { en } from "./en";
import { ko } from "./ko";
import type { Message, TranslatedPlural } from "./types";
import { zhCN } from "./zh-CN";

type Entry = Message | TranslatedPlural;

const ENGLISH: Readonly<Record<string, Readonly<Record<string, Message>>>> = en;
const CHINESE: Readonly<
  Record<string, Readonly<Record<string, Entry | undefined>>>
> = zhCN;
const KOREAN: Readonly<
  Record<string, Readonly<Record<string, Entry | undefined>>>
> = ko;

function isText(entry: Entry): entry is string {
  return typeof entry === "string";
}

const PLURAL_FORMS = ["zero", "one", "two", "few", "many", "other"] as const;

function forms(entry: Entry): Array<string> {
  if (isText(entry)) return [entry];
  const plural: TranslatedPlural = entry;
  return PLURAL_FORMS.flatMap((form) => plural[form] ?? []);
}

function placeholders(entry: Entry): Array<string> {
  const names = new Set<string>();
  for (const form of forms(entry)) {
    for (const match of form.matchAll(/\{(\w+)\}/g)) names.add(match[1] ?? "");
  }
  return [...names].toSorted();
}

function englishEntries(): Array<[string, Message]> {
  return Object.entries(ENGLISH).flatMap(([area, entries]) =>
    Object.entries(entries).map(([key, message]): [string, Message] => [
      `${area}.${key}`,
      message,
    ]),
  );
}

function catalogEntries(
  catalog: Readonly<
    Record<string, Readonly<Record<string, Entry | undefined>>>
  >,
): Array<[string, Entry, Message | undefined]> {
  return Object.entries(catalog).flatMap(([area, entries]) =>
    Object.entries(entries).flatMap(([key, entry]) =>
      entry === undefined
        ? []
        : [
            [`${area}.${key}`, entry, ENGLISH[area]?.[key]] satisfies [
              string,
              Entry,
              Message | undefined,
            ],
          ],
    ),
  );
}

function chineseEntries(): Array<[string, Entry, Message | undefined]> {
  return catalogEntries(CHINESE);
}

function koreanEntries(): Array<[string, Entry, Message | undefined]> {
  return catalogEntries(KOREAN);
}

const MINOR_WORDS = new Set([
  "a",
  "an",
  "and",
  "as",
  "at",
  "by",
  "for",
  "from",
  "in",
  "into",
  "of",
  "on",
  "or",
  "per",
  "the",
  "to",
  "via",
  "with",
]);

/** Product names that keep their own lowercase spelling inside a title. */
const LOWERCASE_NAMES = new Set(["mymind", "dotLottie"]);

function isTitleCase(text: string): boolean {
  return text
    .replaceAll(/\{\w+\}/g, "X")
    .split(/[\s ]+/)
    .slice(1)
    .map((word) => word.replaceAll(/^[("'“]+|[)"',.:;?!…”]+$/g, ""))
    .every(
      (word) =>
        !/^[a-z]/.test(word) ||
        MINOR_WORDS.has(word) ||
        LOWERCASE_NAMES.has(word),
    );
}

describe("English catalog", () => {
  it("writes every Title and Label message in Title Case", () => {
    const offenders = englishEntries()
      .filter(([key]) => /(?:Title|Label)$/.test(key))
      .flatMap(([key, message]) =>
        forms(message)
          .filter((form) => !isTitleCase(form))
          .map((form) => `${key}: ${form}`),
      );
    expect(offenders).toEqual([]);
  });

  it("gives every plural message a singular and a plural form", () => {
    const offenders = englishEntries()
      .filter(([, message]) => !isText(message))
      .filter(([, message]) => forms(message).some((form) => !form.trim()))
      .map(([key]) => key);
    expect(offenders).toEqual([]);
  });
});

const HAN = String.raw`\p{Script=Han}`;
const ASCII_PUNCTUATION_BY_HAN = new RegExp(
  `${HAN}[,.:;!?]|[,.:;!?]${HAN}`,
  "u",
);
/** Placeholders are left to the translator: a name reads best in “” and a Chinese word needs no space. */
const NO_SPACE_BY_LATIN = new RegExp(
  `${HAN}[A-Za-z0-9]|[A-Za-z0-9]${HAN}`,
  "u",
);

describe("简体中文 catalog", () => {
  /** A missing key shows in English inside a Chinese window, so a new English message needs its translation in the same change. */
  it("translates every English message", () => {
    const missing = englishEntries()
      .map(([key]) => key)
      .filter((key) => {
        const [area = "", name = ""] = key.split(/\.(.*)/);
        return CHINESE[area]?.[name] === undefined;
      });
    expect(missing).toEqual([]);
  });

  it("translates only keys English has, in the same kind of message", () => {
    const offenders = chineseEntries()
      .filter(
        ([, entry, english]) =>
          english === undefined || isText(english) !== isText(entry),
      )
      .map(([key]) => key);
    expect(offenders).toEqual([]);
  });

  it("keeps every placeholder English uses", () => {
    const offenders = chineseEntries()
      .filter(
        ([, entry, english]) =>
          english !== undefined &&
          placeholders(entry).join() !== placeholders(english).join(),
      )
      .map(([key]) => key);
    expect(offenders).toEqual([]);
  });

  it("gives every plural an `other` form", () => {
    const offenders = chineseEntries()
      .filter(([, entry]) => !isText(entry) && !entry.other.trim())
      .map(([key]) => key);
    expect(offenders).toEqual([]);
  });

  it("uses full-width punctuation next to Chinese text", () => {
    const offenders = chineseEntries().flatMap(([key, entry]) =>
      forms(entry)
        .filter((form) => ASCII_PUNCTUATION_BY_HAN.test(form))
        .map((form) => `${key}: ${form}`),
    );
    expect(offenders).toEqual([]);
  });

  it("spaces Chinese text from Latin letters and digits", () => {
    const offenders = chineseEntries().flatMap(([key, entry]) =>
      forms(entry)
        .filter((form) => NO_SPACE_BY_LATIN.test(form))
        .map((form) => `${key}: ${form}`),
    );
    expect(offenders).toEqual([]);
  });

  it("addresses the reader as 你", () => {
    const offenders = chineseEntries().flatMap(([key, entry]) =>
      forms(entry)
        .filter((form) => form.includes("您"))
        .map((form) => `${key}: ${form}`),
    );
    expect(offenders).toEqual([]);
  });

  it("ends titles and labels without punctuation", () => {
    const offenders = chineseEntries()
      .filter(([key]) => /(?:Title|Label)$/.test(key))
      .flatMap(([key, entry]) =>
        forms(entry)
          .filter((form) => /[。，；：！]$/u.test(form))
          .map((form) => `${key}: ${form}`),
      );
    expect(offenders).toEqual([]);
  });
});

describe("한국어 catalog", () => {
  /** A missing key shows in English inside a Korean window, so a new English message needs its translation in the same change. */
  it("translates every English message", () => {
    const missing = englishEntries()
      .map(([key]) => key)
      .filter((key) => {
        const [area = "", name = ""] = key.split(/\.(.*)/);
        return KOREAN[area]?.[name] === undefined;
      });
    expect(missing).toEqual([]);
  });

  it("translates only keys English has, in the same kind of message", () => {
    const offenders = koreanEntries()
      .filter(
        ([, entry, english]) =>
          english === undefined || isText(english) !== isText(entry),
      )
      .map(([key]) => key);
    expect(offenders).toEqual([]);
  });

  it("keeps every placeholder English uses", () => {
    const offenders = koreanEntries()
      .filter(
        ([, entry, english]) =>
          english !== undefined &&
          placeholders(entry).join() !== placeholders(english).join(),
      )
      .map(([key]) => key);
    expect(offenders).toEqual([]);
  });

  it("gives every plural an `other` form", () => {
    const offenders = koreanEntries()
      .filter(([, entry]) => !isText(entry) && !entry.other.trim())
      .map(([key]) => key);
    expect(offenders).toEqual([]);
  });

  it("tells the date comparisons apart", () => {
    const labels = [
      ko.libraryMenus.filterDateSince,
      ko.libraryMenus.filterDateAfter,
      ko.libraryMenus.filterDateUntil,
      ko.libraryMenus.filterDateBefore,
    ];
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("uses standard half-width punctuation", () => {
    const offenders = koreanEntries().flatMap(([key, entry]) =>
      forms(entry)
        .filter((form) => /[。，；：！？（）]/u.test(form))
        .map((form) => `${key}: ${form}`),
    );
    expect(offenders).toEqual([]);
  });

  it("ends titles and labels without punctuation", () => {
    const offenders = koreanEntries()
      .filter(([key]) => /(?:Title|Label)$/.test(key))
      .flatMap(([key, entry]) =>
        forms(entry)
          .filter((form) => /[.,;:!?]$/u.test(form))
          .map((form) => `${key}: ${form}`),
      );
    expect(offenders).toEqual([]);
  });
});

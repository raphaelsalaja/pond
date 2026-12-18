import type { en } from "./en";

/** A message picked by `count`: English gives a singular and a plural form. */
export interface PluralMessage {
  one: string;
  other: string;
}

export type Message = string | PluralMessage;

/** One area's English messages, keyed by a name that says what the text is for. */
export type MessageArea = Readonly<Record<string, Message>>;

/** Languages pick plural forms by their own rules; Chinese has only `other`. */
export interface TranslatedPlural {
  zero?: string;
  one?: string;
  two?: string;
  few?: string;
  many?: string;
  other: string;
}

/** A translation of one area may leave keys out, which then show in English, but never adds one. */
export type AreaTranslation<Area extends MessageArea> = {
  readonly [Key in keyof Area]?: Area[Key] extends string
    ? string
    : TranslatedPlural;
};

type English = typeof en;

export type AreaName = keyof English;

export type CatalogTranslation = {
  readonly [Area in AreaName]?: AreaTranslation<English[Area]>;
};

type PlaceholderNames<Text> =
  Text extends `${string}{${infer Name}}${infer Rest}`
    ? Name | PlaceholderNames<Rest>
    : never;

type MessageNames<Entry> = Entry extends string
  ? PlaceholderNames<Entry>
  : Entry extends PluralMessage
    ? PlaceholderNames<Entry["one"]> | PlaceholderNames<Entry["other"]>
    : never;

type MessageValues<Entry, Value> = Entry extends PluralMessage
  ? Readonly<Record<Exclude<MessageNames<Entry>, "count">, Value>> & {
      readonly count: number;
    }
  : Readonly<Record<MessageNames<Entry>, Value>>;

/** A plural message always takes `count`; any other message takes exactly the placeholders it names. */
export type MessageArgs<
  Entry,
  Value = string | number,
> = Entry extends PluralMessage
  ? [values: MessageValues<Entry, Value>]
  : [MessageNames<Entry>] extends [never]
    ? []
    : [values: MessageValues<Entry, Value>];

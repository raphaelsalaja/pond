import { domainFromUrl } from "@pond/schema/domain";
import type { RuleChoice } from "./types";

const HOST_LIKE = /^[^\s/]+\.[^\s/.]+(?:[/?#]|$)/;

/**
 * What a typed or pasted Source value stores: a URL or host becomes the same identity the Library filter
 * uses (`https://www.instagram.com/p/…` → `instagram.com`); anything else stays as typed, lowercased.
 */
export function sourceQueryValue(text: string): string {
  const typed = text.trim().toLowerCase();
  if (!typed) return "";
  if (typed.includes("://")) return domainFromUrl(typed) ?? typed;
  if (HOST_LIKE.test(typed)) return domainFromUrl(`https://${typed}`) ?? typed;
  return typed;
}

function score(choice: RuleChoice, query: string, identity: string): number {
  const label = choice.label.toLowerCase();
  const value = choice.value.toLowerCase();
  if (label === query || value === identity) return 0;
  if (label.startsWith(query) || value.startsWith(identity)) return 1;
  if (label.includes(query) || value.includes(identity)) return 2;
  return -1;
}

/** Choices whose name or domain matches the query, the closest first, otherwise in the order given. */
export function rankSourceChoices(
  choices: ReadonlyArray<RuleChoice>,
  text: string,
): Array<RuleChoice> {
  const query = text.trim().toLowerCase();
  if (!query) return [...choices];
  const identity = sourceQueryValue(text);
  return choices
    .flatMap((choice, index) => {
      const rank = score(choice, query, identity);
      return rank >= 0 ? [{ choice, index, rank }] : [];
    })
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((entry) => entry.choice);
}

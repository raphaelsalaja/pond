import { isHTMLElement } from "@pond/ui/dom";
import type { ProfileCardData } from "@shared/profile-card";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it } from "vitest";
import { ProfileCard } from "./index";
import "@pond/theme/theme.css";

const RENDER_WIDTH = 550;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  host = document.createElement("div");
  host.style.width = `${RENDER_WIDTH}px`;
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

function render(data: ProfileCardData): HTMLElement {
  act(() => {
    root.render(<ProfileCard data={data} scheme="light" />);
  });
  const card = host.firstElementChild;
  if (!card || !isHTMLElement(card)) throw new Error("card did not render");
  return card;
}

const full: ProfileCardData = {
  platform: "GitHub",
  source: "github",
  name: "Raphael Salaja",
  handle: "raphaelsalaja",
  avatarUrl: "data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=",
  verified: true,
  followers: 653,
  following: 127,
  posts: 42,
};

it("renders at a 4:3 aspect", () => {
  const card = render(full);
  const rect = card.getBoundingClientRect();
  expect(rect.width).toBe(RENDER_WIDTH);
  expect(rect.height / rect.width).toBeCloseTo(3 / 4, 2);
});

it("keeps every element inside the card when all fields are present", () => {
  const card = render(full);
  expect(card.scrollHeight).toBeLessThanOrEqual(card.clientHeight + 1);
  expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth + 1);
});

it("lays the avatar left of the identity stack and centers the row vertically", () => {
  const card = render(full);
  const body = card.children[1];
  const avatar = body?.firstElementChild;
  const identity = body?.lastElementChild;
  if (!body || !avatar || !identity) throw new Error("horizontal row missing");
  const bodyBox = body.getBoundingClientRect();
  const avatarBox = avatar.getBoundingClientRect();
  const identityBox = identity.getBoundingClientRect();
  expect(avatarBox.right).toBeLessThan(identityBox.left);
  expect(avatarBox.top).toBeGreaterThanOrEqual(bodyBox.top);
  expect(avatarBox.bottom).toBeLessThanOrEqual(bodyBox.bottom + 1);
  expect(
    Math.abs(
      avatarBox.top + avatarBox.height / 2 - (bodyBox.top + bodyBox.height / 2),
    ),
  ).toBeLessThanOrEqual(1);
});

it("truncates a long display name instead of overflowing the card", () => {
  const card = render({
    ...full,
    name: "A very long display name that cannot possibly fit on one line",
  });
  expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth + 1);
  expect(card.scrollHeight).toBeLessThanOrEqual(card.clientHeight + 1);
  const name = card.querySelector("p");
  if (!name) throw new Error("name missing");
  expect(name.scrollWidth).toBeGreaterThan(name.clientWidth);
});

it("keeps the stats row on a single line when all three counts are present", () => {
  const card = render({ ...full, followers: 12_300_000, posts: 999_999 });
  const row = statsRow(card);
  const lineHeight = Number.parseFloat(getComputedStyle(row).lineHeight);
  expect(row.getBoundingClientRect().height).toBeLessThanOrEqual(
    lineHeight * 1.5,
  );
  expect(visibleSegments(row).length).toBeGreaterThanOrEqual(2);
});

function statsRow(card: HTMLElement): HTMLElement {
  const row = [...card.querySelectorAll("p")].find((p) =>
    p.className.includes("stats"),
  );
  if (!row || !isHTMLElement(row)) throw new Error("stats row missing");
  return row;
}

function segments(row: HTMLElement): Array<HTMLElement> {
  return [...row.querySelectorAll("span")].filter(isHTMLElement);
}

function visibleSegments(row: HTMLElement): Array<HTMLElement> {
  const rowBox = row.getBoundingClientRect();
  return segments(row).filter(
    (segment) => segment.getBoundingClientRect().top < rowBox.bottom - 1,
  );
}

function expectWholeSegments(card: HTMLElement): Array<string> {
  const row = statsRow(card);
  const all = segments(row);
  const visible = visibleSegments(row);
  expect(all.length).toBeGreaterThan(0);
  expect(visible.length).toBeGreaterThan(0);
  for (const segment of visible) {
    expect(segment.scrollWidth).toBeLessThanOrEqual(segment.clientWidth + 1);
    expect(segment.getBoundingClientRect().right).toBeLessThanOrEqual(
      row.getBoundingClientRect().right + 1,
    );
  }
  const visibleTexts = visible.map((segment) => segment.textContent ?? "");
  expect(visibleTexts).toEqual(
    all.slice(0, visible.length).map((segment) => segment.textContent ?? ""),
  );
  expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth + 1);
  const lineHeight = Number.parseFloat(getComputedStyle(row).lineHeight);
  expect(row.getBoundingClientRect().height).toBeLessThanOrEqual(
    lineHeight * 1.5,
  );
  return visibleTexts;
}

const instagram: ProfileCardData = {
  platform: "Instagram",
  source: "instagram",
  name: "NASA",
  handle: "nasa",
  verified: true,
  followers: 104_000_000,
  following: 95,
  posts: 5037,
};

it("drops trailing stats whole instead of clipping mid-item at worst-case counts", () => {
  const card = render(instagram);
  const visibleTexts = expectWholeSegments(card);
  expect(visibleTexts[0]).toContain("Followers");
  expect(visibleTexts.length).toBeLessThan(3);
});

it("orders stats by audience value so the primary signal survives longest", () => {
  const card = render(instagram);
  const texts = segments(statsRow(card)).map((segment) => segment.textContent);
  expect(texts).toEqual(["104M Followers", "5K Posts", "95 Following"]);
});

it("keeps both stats whole for a two-stat profile when they fit", () => {
  const card = render({
    ...full,
    followers: 1,
    following: 1,
    posts: undefined,
  });
  const visibleTexts = expectWholeSegments(card);
  expect(visibleTexts).toEqual(["1 Follower", "1 Following"]);
});

it("drops small-count stats whole too when the row still overflows", () => {
  const card = render({
    ...instagram,
    followers: 82,
    following: 310,
    posts: 45,
  });
  const visibleTexts = expectWholeSegments(card);
  expect(visibleTexts).toEqual(["82 Followers", "45 Posts"]);
});

it("renders a single-stat profile without clipping", () => {
  const card = render({ ...full, following: undefined, posts: undefined });
  const visibleTexts = expectWholeSegments(card);
  expect(visibleTexts).toEqual(["653 Followers"]);
});

it("keeps singular labels whole for single-count stats", () => {
  const card = render({
    ...instagram,
    followers: 1,
    following: 1,
    posts: 1,
  });
  const visibleTexts = expectWholeSegments(card);
  expect(visibleTexts[0]).toBe("1 Follower");
});

it("never clips a stat even for the largest compact counts", () => {
  const card = render({
    ...instagram,
    followers: 999_000_000,
    following: 999_999,
    posts: 999_999,
  });
  expectWholeSegments(card);
});

it("ellipsizes a long handle as one continuous string", () => {
  const card = render({
    ...full,
    handle: "averylonghandlethatcannotpossiblyfitinthecardwidth",
  });
  expect(card.scrollWidth).toBeLessThanOrEqual(card.clientWidth + 1);
  const handle = [...card.querySelectorAll("p")].find((p) =>
    p.textContent?.startsWith("@"),
  );
  if (!handle) throw new Error("handle missing");
  expect(handle.scrollWidth).toBeGreaterThan(handle.clientWidth);
});

it("sizes the verified badge against the display name", () => {
  const card = render(full);
  const badge = card.querySelector('svg[class*="verified"]');
  if (!badge) throw new Error("badge missing");
  const box = badge.getBoundingClientRect();
  expect(box.width).toBeGreaterThanOrEqual(20);
  expect(box.width).toBeLessThanOrEqual(32);
});

it("centers a large monogram when the profile has no avatar", () => {
  const card = render({ platform: "GitHub", name: "Raphael Salaja" });
  const monogram = [...card.querySelectorAll("div")].find(
    (el) => el.textContent === "RS",
  );
  if (!monogram) throw new Error("monogram missing");
  const box = monogram.getBoundingClientRect();
  expect(box.width).toBeGreaterThanOrEqual(170);
  expect(box.width).toBe(box.height);
  expect(card.scrollHeight).toBeLessThanOrEqual(card.clientHeight + 1);
});

it("shows the source brand tile next to the platform label", () => {
  const card = render(full);
  const platform = card.firstElementChild;
  if (!platform) throw new Error("platform row missing");
  const icon = platform.querySelector("svg");
  if (!icon) throw new Error("platform icon missing");
  expect(platform.textContent).toContain("GitHub");
});

it("lets the label stand alone when the profile has no platform icon", () => {
  const card = render({ ...full, source: undefined });
  const platform = card.firstElementChild;
  if (!platform) throw new Error("platform row missing");
  expect(platform.querySelector("svg")).toBeNull();
  expect(platform.textContent).toContain("GitHub");
});

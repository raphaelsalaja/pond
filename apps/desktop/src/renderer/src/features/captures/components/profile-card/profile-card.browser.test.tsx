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
  iconUrl: "https://www.google.com/s2/favicons?domain=github.com&sz=128",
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

it("compresses all three audience counts onto a single line", () => {
  const card = render({ ...full, followers: 12_300_000, posts: 999_999 });
  const stats = [...card.querySelectorAll("p")].find((p) =>
    p.textContent?.includes("Followers"),
  );
  if (!stats) throw new Error("stats missing");
  const lineHeight = Number.parseFloat(getComputedStyle(stats).lineHeight);
  expect(stats.getBoundingClientRect().height).toBeLessThanOrEqual(
    lineHeight * 1.5,
  );
  expect(stats.textContent).toContain("·");
});

it("sizes the verified badge against the display name", () => {
  const card = render(full);
  const badge = card.querySelector("svg");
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
  const icon = platform.querySelector("img");
  if (!icon) throw new Error("platform icon missing");
  expect(icon.getAttribute("src")).toBe(full.iconUrl);
  expect(platform.textContent).toContain("GitHub");
});

it("lets the label stand alone when the profile has no platform icon", () => {
  const card = render({ ...full, iconUrl: undefined });
  const platform = card.firstElementChild;
  if (!platform) throw new Error("platform row missing");
  expect(platform.querySelector("img")).toBeNull();
  expect(platform.textContent).toContain("GitHub");
});

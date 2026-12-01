import { describe, expect, it } from "vitest";
import { profileCardFromSave } from "./profile-card";

const url = "https://www.instagram.com/nasa/";

describe("profileCardFromSave", () => {
  it("reads profile identity and audience counts from a capture", () => {
    expect(
      profileCardFromSave({
        url,
        rawJson: {
          capture: {
            id: url,
            source: "instagram",
            url,
            media: [],
            author: {
              name: "NASA",
              handle: "nasa",
              avatarUrl: "https://cdn.example/nasa.jpg",
              verified: true,
            },
            extras: {
              publisher: "Instagram",
              profile: { followers: 81_000_000, following: 72, posts: 4599 },
            },
          },
          extractorId: "instagram",
          extractedAt: "2026-11-22T00:00:00.000Z",
        },
      }),
    ).toEqual({
      platform: "Instagram",
      iconUrl:
        "https://www.google.com/s2/favicons?domain=www.instagram.com&sz=128",
      name: "NASA",
      handle: "nasa",
      avatarUrl: "https://cdn.example/nasa.jpg",
      verified: true,
      followers: 81_000_000,
      following: 72,
      posts: 4599,
    });
  });

  it("uses the source label when a legacy web profile has no publisher", () => {
    expect(
      profileCardFromSave({
        url,
        rawJson: {
          capture: {
            id: url,
            source: "instagram",
            url,
            media: [],
            author: { handle: "nasa" },
            extras: { profile: {} },
          },
          extractorId: "instagram",
          extractedAt: "2026-11-22T00:00:00.000Z",
        },
      }),
    ).toMatchObject({ platform: "Instagram", handle: "nasa" });
  });

  it("returns null when the capture is not a profile or has no identity", () => {
    expect(profileCardFromSave({ url, rawJson: null })).toBeNull();
    expect(
      profileCardFromSave({
        url,
        rawJson: {
          capture: {
            id: url,
            source: "instagram",
            url,
            media: [],
            author: { name: "NASA" },
            extras: {},
          },
          extractorId: "instagram",
          extractedAt: "2026-11-22T00:00:00.000Z",
        },
      }),
    ).toBeNull();
    expect(
      profileCardFromSave({
        url,
        rawJson: {
          capture: {
            id: url,
            source: "instagram",
            url,
            media: [],
            extras: { profile: { followers: 12 } },
          },
          extractorId: "instagram",
          extractedAt: "2026-11-22T00:00:00.000Z",
        },
      }),
    ).toBeNull();
  });
});

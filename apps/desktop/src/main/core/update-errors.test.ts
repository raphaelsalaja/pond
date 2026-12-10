import { describe, expect, it } from "vitest";
import { describeUpdateError } from "./update-errors";

describe("describeUpdateError", () => {
  it("says the update server was out of reach when Pond is offline", () => {
    const offline = new Error("net::ERR_INTERNET_DISCONNECTED");
    expect(describeUpdateError(offline, "check")).toBe(
      "Pond couldn't reach the update server. Check your internet connection and try again.",
    );
    expect(describeUpdateError(offline, "download")).toBe(
      "Pond couldn't reach the update server. Check your internet connection and try again.",
    );
  });

  it("reads Node socket codes", () => {
    const error = Object.assign(new Error("getaddrinfo failed github.com"), {
      code: "ENOTFOUND",
    });
    expect(describeUpdateError(error, "check")).toContain(
      "couldn't reach the update server",
    );
  });

  it("says when the disk is full", () => {
    const error = Object.assign(new Error("write failed"), { code: "ENOSPC" });
    expect(describeUpdateError(error, "download")).toBe(
      "There isn't enough disk space for the update. Free up some space and try again.",
    );
  });

  it("hides raw HTTP dumps behind plain copy for each step", () => {
    const http = new Error(
      'HttpError: 404 \n"method: GET url: https://github.com/raphaelsalaja/pond/releases.atom\n\nHeaders: {"server":"github.com"}',
    );
    expect(describeUpdateError(http, "check")).toBe(
      "Couldn't check for updates. Try again.",
    );
    expect(describeUpdateError(http, "download")).toBe(
      "Couldn't download the update. Try again.",
    );
    expect(describeUpdateError(new Error("boom"), "install")).toBe(
      "Couldn't install the update. Try again.",
    );
  });
});

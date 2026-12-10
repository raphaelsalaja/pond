import { describe, expect, it, vi } from "vitest";
import { createBitmapCache } from "./bitmap-cache";

function bitmap(width: number, height = width): ImageBitmap {
  return {
    width,
    height,
    close: vi.fn(),
  };
}

describe("Explore bitmap cache", () => {
  it("keeps a released bitmap alive while it is inside the budget", () => {
    const cache = createBitmapCache({ maxBytes: 1024 });
    const image = bitmap(8);
    cache.put("small", image);
    const lease = cache.get("small");
    lease?.release();

    expect(image.close).not.toHaveBeenCalled();
    expect(cache.stats()).toEqual({ entries: 1, bytes: 256 });
  });

  it("evicts the least recently used bitmap once the budget overflows", () => {
    const cache = createBitmapCache({ maxBytes: 512 });
    const first = bitmap(8);
    const second = bitmap(8);
    cache.put("first", first);
    cache.put("second", second);
    expect(cache.get("first")).not.toBeNull();
    const third = bitmap(8);

    cache.put("third", third);

    expect(first.close).not.toHaveBeenCalled();
    expect(second.close).toHaveBeenCalledTimes(1);
    expect(cache.stats().entries).toBe(2);
  });

  it("closes an evicted bitmap only after its last lease is released", () => {
    const cache = createBitmapCache({ maxBytes: 256 });
    const first = bitmap(8);
    cache.put("first", first);
    const lease = cache.get("first");
    const second = bitmap(8);

    cache.put("second", second);
    expect(first.close).not.toHaveBeenCalled();

    lease?.release();
    expect(first.close).toHaveBeenCalledTimes(1);
  });

  it("keeps a writer's lease alive when a later write evicts its key", () => {
    const cache = createBitmapCache({ maxBytes: 256 });
    const first = bitmap(8);
    const lease = cache.putLeased("first", first);

    cache.put("second", bitmap(8));

    expect(cache.get("first")).toBeNull();
    expect(first.close).not.toHaveBeenCalled();
    lease.release();
    expect(first.close).toHaveBeenCalledTimes(1);
  });

  it("keeps the original bitmap for a duplicate key", () => {
    const cache = createBitmapCache({ maxBytes: 1024 });
    const original = bitmap(8);
    const duplicate = bitmap(8);
    cache.put("same", original);

    cache.put("same", duplicate);

    expect(duplicate.close).toHaveBeenCalledTimes(1);
    expect(cache.get("same")?.image).toBe(original);
  });

  it("clears idle bitmaps so Explore does not hold them for the whole app session", () => {
    vi.useFakeTimers();
    try {
      const cache = createBitmapCache({ maxBytes: 1024, idleMs: 10 });
      const image = bitmap(8);
      cache.put("small", image);

      vi.advanceTimersByTime(10);

      expect(cache.get("small")).toBeNull();
      expect(image.close).toHaveBeenCalledTimes(1);
      expect(cache.stats()).toEqual({ entries: 0, bytes: 0 });
    } finally {
      vi.useRealTimers();
    }
  });
});

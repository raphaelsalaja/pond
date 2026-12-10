/**
 * A bounded, least-recently-used cache of decoded bitmaps. Entries are leased to a scene while it uploads them; an
 * evicted entry only closes once the last lease is back, so the cache can bound memory without ever pulling a bitmap
 * from under a texture upload.
 */
export interface BitmapLease {
  image: ImageBitmap;
  release(): void;
}

interface Entry {
  image: ImageBitmap;
  bytes: number;
  refs: number;
  evicted: boolean;
  closed: boolean;
}

export function createBitmapCache({
  maxBytes,
  idleMs,
}: {
  maxBytes: number;
  /** Clear the cache this long after its last use, so Explore doesn't hold decoded memory for the whole app session. */
  idleMs?: number;
}) {
  const entries = new Map<string, Entry>();
  let bytes = 0;
  let idle: ReturnType<typeof setTimeout> | null = null;

  function close(entry: Entry): void {
    if (entry.closed) return;
    entry.closed = true;
    entry.image.close();
  }

  function evict(key: string, entry: Entry): void {
    if (entry.evicted) return;
    entry.evicted = true;
    entries.delete(key);
    bytes -= entry.bytes;
    if (entry.refs === 0) close(entry);
  }

  /** Keeps `protect` in the map even when it is the oldest entry: a just-written bitmap still needs its first lease. */
  function trim(protect?: string): void {
    for (const [key, entry] of entries) {
      if (bytes <= maxBytes) break;
      if (key === protect) continue;
      evict(key, entry);
    }
  }

  function scheduleIdleClear(): void {
    if (!idleMs) return;
    if (idle) clearTimeout(idle);
    idle = setTimeout(() => {
      for (const [key, entry] of entries) evict(key, entry);
    }, idleMs);
  }

  function touch(key: string, entry: Entry): void {
    entries.delete(key);
    entries.set(key, entry);
  }

  function lease(key: string, entry: Entry): BitmapLease {
    entry.refs++;
    touch(key, entry);
    scheduleIdleClear();
    let released = false;
    return {
      image: entry.image,
      release() {
        if (released) return;
        released = true;
        entry.refs = Math.max(0, entry.refs - 1);
        if (entry.evicted && entry.refs === 0) close(entry);
      },
    };
  }

  function store(key: string, image: ImageBitmap): Entry {
    const existing = entries.get(key);
    if (existing) {
      touch(key, existing);
      image.close();
      scheduleIdleClear();
      return existing;
    }
    const entry: Entry = {
      image,
      bytes: image.width * image.height * 4,
      refs: 0,
      evicted: false,
      closed: false,
    };
    entries.set(key, entry);
    bytes += entry.bytes;
    trim(key);
    scheduleIdleClear();
    return entry;
  }

  return {
    /** The image for `key`, or null on a miss. The caller owns the returned lease. */
    get(key: string): BitmapLease | null {
      const entry = entries.get(key);
      if (!entry) return null;
      return lease(key, entry);
    },
    /**
     * Stores `image` without taking a lease. The next `get` is guaranteed to see it even if the write itself makes the
     * cache exceed its budget; older entries carry the eviction cost. A duplicate key keeps the original image.
     */
    put(key: string, image: ImageBitmap): void {
      store(key, image);
    },
    /** Stores `image` and returns its first lease, so the writer can upload it even if later writes evict the key. */
    putLeased(key: string, image: ImageBitmap): BitmapLease {
      return lease(key, store(key, image));
    },
    clear(): void {
      for (const [key, entry] of entries) evict(key, entry);
    },
    stats() {
      return { entries: entries.size, bytes };
    },
  };
}

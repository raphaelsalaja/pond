import { createHash } from "node:crypto";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mulberry32 } from "../core/explore/layout-math";
import { prepareManualOrder } from "../lib/folder-order";
import { registerPondFunctions } from "./pond-schema";

type Input = string | number | null | Buffer;

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const TEAL = "#0f766e";
const blob = Buffer.from('["#0f766e"]');

const colors: Array<[palette: Input, hex: Input, tolerance: Input, 0 | 1]> = [
  ['["#0f766e"]', TEAL, 0, 1],
  ['["#0F766E"]', TEAL, 0, 1],
  ['["0f766e"]', TEAL, 0, 1],
  ['["#ffffff","0f766e"]', TEAL, 0, 1],
  ['["#0f766e"]', "0F766E", 0, 1],
  ['["#0f766e"]', ` ${TEAL} `, 0, 1],
  ['[" #0f766e "]', TEAL, 0, 1],
  [String.raw`["\u00230f766e"]`, TEAL, 0, 1],
  [' [ "#ffffff" , "#0f766e" ]\n', TEAL, 0, 1],
  ['["#0f7670"]', TEAL, 2, 1],
  ['["#0f7670"]', TEAL, -2, 1],
  ['["#0f7670"]', TEAL, 1.9, 0],
  ['["teal","#0f766e"]', TEAL, 0, 1],
  ['["#fff","##0f766e","#0f766e0"]', "#ffffff", 0, 0],
  ['["#0f766g"]', TEAL, 441, 0],
  ["[]", TEAL, 441, 0],
  ['["#0f766e",1]', TEAL, 0, 0],
  ['["#0f766e",null]', TEAL, 0, 0],
  ['["#0f766e",]', TEAL, 0, 0],
  ['["#0f766e"', TEAL, 0, 0],
  ['["#0f766e"]]', TEAL, 0, 0],
  ['["#0f766e""#0f766e"]', TEAL, 0, 0],
  ['"#0f766e"', TEAL, 0, 0],
  ['{"0":"#0f766e"}', TEAL, 0, 0],
  ["null", TEAL, 0, 0],
  ["", TEAL, 0, 0],
  [null, TEAL, 0, 0],
  [7, TEAL, 0, 0],
  [blob, TEAL, 0, 0],
  ['["#0f766e"]', "#0f7", 441, 0],
  ['["#0f766e"]', "teal", 441, 0],
  ['["#0f766e"]', null, 441, 0],
  ['["#0f766e"]', TEAL, null, 0],
  ['["#0f766e"]', TEAL, "60", 0],
  ['["#0f766e"]', TEAL, Number.NaN, 0],
  ['["#0f766e"]', TEAL, Number.POSITIVE_INFINITY, 0],
];

const sources: Array<
  [siteName: Input, source: Input, url: Input, expected: string]
> = [
  ["twitter.com", "web", null, "x.com"],
  [" WWW.YouTu.be ", "web", null, "youtube.com"],
  ["m.youtube.com", null, null, "youtube.com"],
  ["example.com", "twitter", "https://x.com/a", "example.com"],
  ["", "local", "https://x.com/a", "local"],
  [null, "web", "https://www.instagram.com/p/a", "instagram.com"],
  [7, "Web", "not a url", "web"],
  [blob, blob, blob, ""],
  [null, null, null, ""],
];

const extensions: Array<[path: Input, expected: string | null]> = [
  ["items/a.info/original.JPG", "jpg"],
  [String.raw`a\b.tar.gz?size=1#top`, "gz"],
  ["items/.hidden", null],
  ["items/name.", null],
  ["", null],
  [null, null],
  [7, null],
  [blob, null],
];

const orderKeys: Array<[id: Input, seed: Input, expected: number]> = [
  ["01JD0000000000ABCDEFGHJKMN", "pond", 1_664_953_667],
  ["", "", 91_794_203],
  ["😀-é", "🌊", 3_446_699_144],
  [null, "pond", 0],
  ["a", null, 0],
  [7, "pond", 0],
  [blob, "pond", 0],
];

function digest(values: ReadonlyArray<string>): string {
  return createHash("sha256").update(values.join("\n")).digest("hex");
}

describe.skipIf(!nativeSqliteAvailable())("Library SQL functions", () => {
  let db: Database.Database;

  beforeEach(() => {
    db = new Database(":memory:");
    registerPondFunctions(db);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    db.close();
  });

  const call = (name: string, ...inputs: Array<Input>) =>
    db
      .prepare(`select ${name}(${inputs.map(() => "?").join(", ")})`)
      .pluck()
      .get(...inputs);

  it.each(colors)("matches palette %j near %j within %j", (...row) => {
    const [palette, hex, tolerance, expected] = row;
    expect(call("pond_color_near", palette, hex, tolerance)).toBe(expected);
  });

  it("reads a palette of any length", () => {
    const palette = JSON.stringify([
      ...Array.from({ length: 200_000 }, () => "#000000"),
      TEAL,
    ]);
    expect(call("pond_color_near", palette, TEAL, 0)).toBe(1);
  });

  it.each(sources)("names the source of %j, %j, %j", (...row) => {
    const [siteName, source, url, expected] = row;
    expect(call("pond_source_identity", siteName, source, url)).toBe(expected);
  });

  it.each(extensions)("reads the extension of %j", (path, expected) => {
    expect(call("pond_file_extension", path)).toBe(expected);
  });

  it.each(orderKeys)("places %j for seed %j", (id, seed, expected) => {
    expect(call("pond_order_key", id, seed)).toBe(expected);
  });

  it("ranks only arranged Saves", () => {
    const key = prepareManualOrder(["b", "a"]);
    expect(call("pond_manual_rank", key, "b")).toBe(0);
    expect(call("pond_manual_rank", key, "a")).toBe(1);
    expect(call("pond_manual_rank", key, "c")).toBeNull();
    expect(call("pond_manual_rank", "gone", "a")).toBeNull();
    expect(call("pond_manual_rank", null, "a")).toBeNull();
    expect(call("pond_manual_rank", key, 7)).toBeNull();
    expect(call("pond_manual_rank", key, blob)).toBeNull();
  });

  /** The digests came from the decoding these functions replaced, so a Random order or color match can't drift. */
  it("answers 4,000 generated inputs as before", () => {
    const random = mulberry32(7);
    const below = (limit: number) => Math.floor(random() * limit);
    const text = (alphabet: ReadonlyArray<string>, length: number) =>
      Array.from({ length }, () => alphabet[below(alphabet.length)]).join("");
    const hex = "0123456789abcdefABCDEF".split("");
    const noise = [...String.raw`"[],# \afg09`.split(""), "😀", "é"];
    const near: Array<string> = [];
    const keys: Array<string> = [];
    for (let index = 0; index < 4000; index += 1) {
      const color = () =>
        `${below(3) ? "#" : ""}${text(hex, below(20) ? 6 : below(9))}`;
      const palette = JSON.stringify(Array.from({ length: below(6) }, color));
      const at = below(palette.length);
      const input = below(5)
        ? palette
        : palette.slice(0, at) + text(noise, 1) + palette.slice(at + below(2));
      near.push(String(call("pond_color_near", input, color(), below(300))));
      keys.push(
        String(call("pond_order_key", text(noise, below(30)), text(hex, 8))),
      );
    }
    expect(near.filter((value) => value === "1")).toHaveLength(1627);
    expect([digest(near), digest(keys)]).toEqual([
      "e2ed367e5c7d4cee5a216edf3f5d82510b5319aad508ae7b8a6117e4788e328e",
      "ac44b3e051dcbcda1f279c31b158e57fe459bb4f124e7b622e65f2baf8399a26",
    ]);
  });

  it("decodes nothing for each row it visits", () => {
    const order = prepareManualOrder(["1", "2"]);
    db.exec(
      `create table saves as
        with recursive n(id) as (select 1 union all select id + 1 from n where id < 500)
        select cast(id as text) as id, '["#0f766e","#ffffff"]' as palette from n`,
    );
    const scan = db.prepare(
      `select sum(pond_color_near(palette, '#0f766e', 60)), count(pond_order_key(id, 'pond')),
        count(pond_manual_rank('${order}', id)), count(pond_source_identity(id, id, id)),
        count(pond_file_extension(id || '.jpg')) from saves`,
    );
    const parse = vi.spyOn(JSON, "parse");
    /** Zod defines properties on every schema it builds, so this counts schemas built per row. */
    const define = vi.spyOn(Object, "defineProperty");
    const row = scan.raw().get();
    const calls = {
      define: define.mock.calls.length,
      parse: parse.mock.calls.length,
    };
    vi.restoreAllMocks();
    expect(row).toEqual([500, 500, 2, 500, 500]);
    expect(calls).toEqual({ define: 0, parse: 0 });
  });
});

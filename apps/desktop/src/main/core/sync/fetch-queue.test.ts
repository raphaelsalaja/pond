import { DEFAULT_PREFS } from "@pond/schema/db";
import { expect, it } from "vitest";
import { runFetchQueue } from ".";
import { cancelAllSyncs } from "./sync-status";

it("stops queued scheduled fetches when switched off and still runs manual sync", async () => {
  const rows = [{ id: "first" }, { id: "second" }];
  let enabled = true;
  const readPrefs = async () => ({
    ...DEFAULT_PREFS,
    system: { ...DEFAULT_PREFS.system, fetchOnThisDevice: enabled },
  });
  const fetched: Array<string> = [];
  const run = async (id: string) => {
    fetched.push(id);
    enabled = false;
  };
  await runFetchQueue(rows, { trigger: "cron" }, run, readPrefs);
  expect(fetched).toEqual(["first"]);
  await runFetchQueue(rows, { trigger: "launch" }, run, readPrefs);
  await runFetchQueue(rows, { trigger: "cron" }, run, readPrefs);
  expect(fetched).toEqual(["first"]);
  await runFetchQueue(rows, { trigger: "manual" }, run, readPrefs);
  expect(fetched).toEqual(["first", "first", "second"]);
});

it("stops queued fetches once every fetch is cancelled, and runs them again when asked", async () => {
  const rows = [{ id: "first" }, { id: "second" }, { id: "third" }];
  const fetched: Array<string> = [];
  /** The Library closes while the first Account is fetched. */
  const closing = async (id: string) => {
    fetched.push(id);
    cancelAllSyncs();
  };

  await runFetchQueue(rows, { trigger: "manual" }, closing);
  expect(fetched).toEqual(["first"]);

  await runFetchQueue(rows, { trigger: "manual" }, async (id) => {
    fetched.push(id);
  });
  expect(fetched).toEqual(["first", "first", "second", "third"]);
});

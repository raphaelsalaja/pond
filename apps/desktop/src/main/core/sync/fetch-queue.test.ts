import { DEFAULT_PREFS } from "@pond/schema/db";
import { expect, it } from "vitest";
import { runFetchQueue } from ".";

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

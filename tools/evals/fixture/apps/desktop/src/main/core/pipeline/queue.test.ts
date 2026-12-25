import assert from "node:assert/strict";
import { test } from "node:test";
import { claimDueTasks, failTask, type Task } from "./queue.ts";

const task = (over: Partial<Task> = {}): Task => ({
  id: "a",
  attempts: 0,
  dueAt: 0,
  state: "waiting",
  ...over,
});

test("claims due tasks, oldest first", () => {
  const due = claimDueTasks([task({ id: "b", dueAt: 2 }), task({ dueAt: 1 }), task({ id: "c", dueAt: 9 })], 5);
  assert.deepEqual(due.map((item) => item.id), ["a", "b"]);
});

test("waits longer after each failure", () => {
  assert.equal(failTask(task(), 0).dueAt, 2000);
  assert.equal(failTask(task({ attempts: 1 }), 0).dueAt, 4000);
});

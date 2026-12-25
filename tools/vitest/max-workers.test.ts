import assert from "node:assert/strict";
import test from "node:test";
import { localMaxWorkers } from "./max-workers.ts";

void test("an idle machine gives a local run half its cores", () => {
  assert.equal(localMaxWorkers({ ci: false, cores: 16, load: 0 }), 8);
});

void test("a busy machine gives a local run only the cores left", () => {
  assert.equal(localMaxWorkers({ ci: false, cores: 16, load: 11.4 }), 4);
});

void test("an overloaded machine still gets two workers", () => {
  assert.equal(localMaxWorkers({ ci: false, cores: 16, load: 270 }), 2);
  assert.equal(localMaxWorkers({ ci: false, cores: 2, load: 0 }), 2);
});

void test("CI keeps Vitest's own default", () => {
  assert.equal(localMaxWorkers({ ci: true, cores: 4, load: 0 }), undefined);
});

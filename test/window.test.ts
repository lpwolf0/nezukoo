import { test } from "node:test";
import assert from "node:assert/strict";
import { dateWindow } from "../src/window.js";

const now = Date.parse("2026-12-24T10:00:00Z");

test("window covers whole local days and rejects bad ranges", () => {
  const w = dateWindow("2026-12-26", "2026-12-27", 60, now);
  assert.equal(new Date(w.start).toISOString(), "2026-12-25T23:00:00.000Z");
  assert.equal(new Date(w.end).toISOString(), "2026-12-27T23:00:00.000Z");
  assert.throws(() => dateWindow("2026-12-27", "2026-12-26", 60, now), RangeError);
  assert.throws(() => dateWindow("2026-02-30", "", 60, now), RangeError);
});

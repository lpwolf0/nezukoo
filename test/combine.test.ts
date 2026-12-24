import { test } from "node:test";
import assert from "node:assert/strict";
import { bestSlip } from "../src/combine.js";

const leg = (eventId: string, odds: number, chance = 0.9 / odds) => ({ eventId, odds, chance });

test("hits the target with one leg per match", () => {
  const slip = bestSlip([leg("a", 1.5), leg("a", 2), leg("b", 2), leg("c", 1.7)], 3)!;
  assert.equal(new Set(slip.map((l) => l.eventId)).size, slip.length);
  const odds = slip.reduce((t, l) => t * l.odds, 1);
  assert.ok(odds >= 2.7 && odds <= 3.3);
});

test("returns null when there are not enough matches", () => {
  assert.equal(bestSlip([leg("a", 1.5), leg("b", 1.5)], 10), null);
});

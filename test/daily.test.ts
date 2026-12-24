import { test } from "node:test";
import assert from "node:assert/strict";
import { bestCombination } from "../src/daily.js";

const leg = (eventId: string, odds: number, chance: number, verified = true) => ({ eventId, odds, chance, verified, verdict: "keep" });

test("daily: picks the likeliest verified slip near 3.00, one pick per match", () => {
  const best = bestCombination([leg("a", 1.5, 0.66), leg("a", 1.6, 0.6), leg("b", 1.45, 0.68), leg("c", 1.4, 0.7), leg("d", 1.7, 0.9, false)])!;
  assert.deepEqual(best.legs.map((l) => l.eventId), ["a", "b", "c"]);
  assert.ok(best.odds >= 2.7 && best.odds <= 3.4);
  assert.equal(bestCombination([leg("a", 1.3, 0.7)]), null);
});

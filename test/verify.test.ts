import { test } from "node:test";
import assert from "node:assert/strict";
import { settle, verifyPick } from "../src/verify.js";
import type { SlipPick } from "../src/slip.js";

const pick = (market: string, choice: string, specifier: string | null = null) => ({ sport: "Football", market, pick: choice, specifier }) as SlipPick;
const game = (current: string) => ({ date: "2026-10-01", homeTeam: { id: 1 }, state: { score: { current } } });
const games = [game("2 - 0"), game("3 - 1"), game("1 - 0")];
const goals = { played: 10, scored: 1.5, conceded: 1 };
const ev = { homeId: 1, awayId: 2, home: goals, away: goals, homeLast: games, awayLast: games, h2h: games };

test("verify: settles readable markets only", () => {
  assert.equal(settle(pick("1X2", "Home"), 2, 1), "won");
  assert.equal(settle(pick("Double Chance", "Draw or Away"), 2, 1), "lost");
  assert.equal(settle(pick("Draw No Bet", "Home"), 1, 1), "void");
  assert.equal(settle(pick("Over/Under", "Under 2.5", "total=2.5"), 1, 1), "won");
  assert.equal(settle(pick("Corners - Over/Under", "Over 9.5", "total=9.5"), 1, 1), null);
});

test("verify: no percentage until head-to-head is checked, and evidence is capped", () => {
  const home = pick("1X2", "Home");
  assert.equal(verifyPick(home, 0.5, { ...ev, h2h: null }, Date.parse("2026-12-01")).chance, null);
  const out = verifyPick(home, 0.5, ev, Date.parse("2026-12-01"));
  assert.equal(out.verified, true);
  assert.ok(out.chance! > 0.38 && out.chance! <= 0.62);
});

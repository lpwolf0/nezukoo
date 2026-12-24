import { test } from "node:test";
import assert from "node:assert/strict";
import { concerns, findMatch, formString, verdictFor, type TeamStats } from "../src/analysis.js";
import type { SlipPick } from "../src/slip.js";

const team = (name: string, over: Partial<TeamStats> = {}): TeamStats => ({ id: 1, name, position: 5, played: 10, scored: 1.5, conceded: 1, form: "WWDLW", ...over });
const pick = (market: string, choice: string, specifier: string | null = null) => ({ market, pick: choice, specifier }) as SlipPick;
const match = (home: string, away: string) => ({ homeTeam: { id: 1, name: home }, awayTeam: { id: 2, name: away }, league: { id: 3, season: 2026 } });

test("analysis: price sets the verdict and stats against it move it down", () => {
  assert.equal(verdictFor(0.8, 0).verdict, "keep");
  assert.equal(verdictFor(0.8, 1).verdict, "review");
  assert.equal(verdictFor(0.55, 0).verdict, "review");
  assert.equal(verdictFor(0.55, 1).verdict, "remove");
  assert.equal(verdictFor(0.3, 0).verdict, "remove");
  assert.equal(verdictFor(null, 0).verdict, "review");
});

test("analysis: flags stats that point against a pick", () => {
  const low = team("Low", { scored: 0.6, conceded: 0.6, position: 18, form: "LLLDL" });
  const top = team("Top", { position: 1, form: "WWWWW" });
  assert.equal(concerns(pick("Over/Under", "Over 2.5", "total=2.5"), low, low).length, 1);
  assert.equal(concerns(pick("Over/Under", "Under 2.5", "total=2.5"), low, low).length, 0);
  assert.equal(concerns(pick("1X2", "Home"), low, top).length, 2);
  assert.equal(concerns(pick("1X2", "Away"), low, top).length, 0);
  assert.equal(concerns(pick("Corners - Over/Under", "Over 9.5", "total=9.5"), low, low).length, 0);
});

test("analysis: match finding never guesses", () => {
  assert.ok(findMatch([match("Kilmarnock", "Rangers")], "Kilmarnock FC", "Rangers"));
  assert.equal(findMatch([match("Kilmarnock", "Rangers W")], "Kilmarnock FC", "Rangers"), null);
  assert.equal(findMatch([match("Manchester City", "Leeds"), match("Manchester United", "Leeds")], "Manchester", "Leeds"), null);
});

test("analysis: form is newest first from the team's side", () => {
  const game = (date: string, homeId: number, current: string) => ({ date, homeTeam: { id: homeId }, state: { score: { current } } });
  assert.equal(formString([game("2026-01-01", 1, "2 - 0"), game("2026-02-01", 9, "2 - 0"), game("2026-03-01", 1, "1 - 1")], 1), "DLW");
});

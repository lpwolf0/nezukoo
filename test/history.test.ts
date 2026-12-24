import { test } from "node:test";
import assert from "node:assert/strict";
import { findTeam, formFor, parseGames } from "../src/history.js";

const raw = (day: number, home: [number, string], away: [number, string], current: string, description = "Finished") => ({
  date: `2026-12-0${day}T18:00:00.000Z`,
  homeTeam: { id: home[0], name: home[1] },
  awayTeam: { id: away[0], name: away[1] },
  country: { name: "Spain" },
  state: { description, score: { current, q1: `${19 + day} - 18`, q2: "22 - 21", q3: "19 - 20", ...(day === 1 ? { q4: "21 - 15" } : {}) } },
});

const games = parseGames([
  raw(1, [1, "Real Madrid"], [2, "Zalgiris Kaunas"], "90 - 80"),
  raw(2, [2, "Zalgiris Kaunas"], [1, "Real Madrid"], "70 - 100"),
  raw(3, [1, "Real Madrid"], [2, "Zalgiris Kaunas"], "10 - 8", "Second quarter"),
  raw(4, [3, "Real Madrid W"], [4, "Valencia W"], "60 - 50"),
]);

test("form is from the team's side, finished games only", () => {
  const f = formFor(1, games)!;
  assert.equal(f.games, 2);
  assert.equal(f.scores, "100-70 | 90-80");
  assert.deepEqual([f.avgScored, f.avgConceded, f.avgTotal, f.avgHtTotal], [95, 75, 170, 81.5]);
  // quarters: Q1 38 and 39, Q2 43, Q3 39, Q4 only reported for one of the two games
  assert.deepEqual(f.avgQ, [38.5, 43, 39, 36]);
  assert.deepEqual(f.lowest, { ft: 170, ht: 81, q: [38, 43, 39, 36] });
  // lowest-scoring quarter per game needs all four quarters: only game 1 qualifies (min of 38, 43, 39, 36)
  assert.deepEqual(f.lsq, { avg: 36, min: 36, max: 36, last: "36" });
});

test("name matching tolerates club prefixes but not a different squad", () => {
  assert.equal(findTeam("BC Zalgiris Kaunas", "Intl", games), 2);
  assert.equal(findTeam("Real Madrid", "Intl", games), 1);
  assert.equal(findTeam("Real Madrid (Women)", "Intl", games), 3);
  assert.equal(findTeam("Unknown Team", "Intl", games), null);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { drawLeagues, fixtureToFootballRow, toFootballTable } from "../src/football.js";
import { DrawIndex, parsePastGames } from "../src/drawHistory.js";
import type { SportyBetFixture, SportyBetMarket } from "../src/types.js";

const out = (id: string, name: string, odds: number) => ({ outcomeId: id, outcomeName: name, odds, rawOdds: String(odds), isActive: true });
const mk = (id: string, name: string, spec: string | null, outcomes: ReturnType<typeof out>[]): SportyBetMarket => ({
  eventId: "e", marketId: id, marketName: name, specifier: spec, status: 0, outcomes,
});

function fx(home: string, league: string, category: string, draw: number | null, extra: SportyBetMarket[] = []): SportyBetFixture {
  return {
    eventId: "sr:match:" + home, league, leagueId: "1", category, categoryId: "1", homeTeam: home, awayTeam: "Away " + home,
    startTime: new Date(Date.UTC(2026, 11, 15, 17, 0)).toISOString(), startTimeMs: Date.UTC(2026, 11, 15, 17, 0),
    matchStatus: "Not start", sport: "sr:sport:1",
    markets: [
      ...(draw === null ? [] : [mk("1", "1X2", null, [out("1", "Home", 2.1), out("2", "Draw", draw), out("3", "Away", 3.4)])]),
      ...extra,
    ],
  };
}

const full = [
  mk("10", "Double Chance", null, [out("9", "Home or Draw", 1.25), out("10", "Home or Away", 1.3), out("11", "Draw or Away", 1.7)]),
  mk("18", "Over/Under", "total=1.5", [out("12", "Over 1.5", 1.2), out("13", "Under 1.5", 4.1)]),
  mk("18", "Over/Under", "total=2.5", [out("12", "Over 2.5", 1.9), out("13", "Under 2.5", 1.85)]),
  mk("29", "GG/NG", null, [out("74", "Yes", 1.8), out("76", "No", 1.95)]),
];

test("football row picks 1X2, double chance, the 2.5 line and GG/NG", () => {
  const r = fixtureToFootballRow(fx("A", "Premier League", "England", 3.3, full));
  assert.deepEqual([r.home, r.draw, r.away], [2.1, 3.3, 3.4]);
  assert.deepEqual([r.dc1x, r.dc12, r.dcx2], [1.25, 1.3, 1.7]);
  assert.deepEqual([r.over25, r.under25], [1.9, 1.85]);
  assert.deepEqual([r.gg, r.ng], [1.8, 1.95]);
  const bare = fixtureToFootballRow(fx("B", "L", "C", null));
  assert.deepEqual([bare.home, bare.over25, bare.gg], [null, null, null]);
});

test("table is in kickoff order with S/N and WAT time", () => {
  const t = toFootballTable([fixtureToFootballRow(fx("A", "PL", "England", 3.3, full))], 60);
  assert.equal(t[0]!.kickoff, "18:00");
  assert.equal(t[0]!.sn, 1);
  assert.equal(t[0]!.d, 3.3);
});

test("draw leagues group by league and rank by lowest average draw odds", () => {
  const rows = [
    fx("A", "Serie B", "Italy", 3.0), fx("B", "Serie B", "Italy", 3.2),
    fx("C", "Premier League", "England", 4.2), fx("D", "Ligue 2", "France", null),
  ].map(fixtureToFootballRow);
  const l = drawLeagues(rows, (c) => (c === "Italy" ? { games: 20, draws: 7 } : c === "England" ? { games: 4, draws: 3 } : null), 10, 60);
  assert.deepEqual(l.map((x) => x.league), ["Serie B", "Premier League", "Ligue 2"]);
  assert.deepEqual([l[0]!.matches, l[0]!.avgDrawOdds, l[0]!.lowestDrawOdds], [2, 3.1, 3]);
  assert.equal(l[0]!.drawRate, 35);
  assert.equal(l[1]!.drawRate, null); // only 4 past games: too few to quote a rate
  assert.equal(l[1]!.pastGames, 4);
  assert.equal(l[2]!.avgDrawOdds, null);
  assert.equal(l[0]!.teams, "18:00 A v Away A (X 3.00) | 18:00 B v Away B (X 3.20)");
  assert.equal(l[2]!.teams, "18:00 D v Away D");
});

const g = (desc: string, score: string, league = "Serie B", country = "Italy") =>
  ({ state: { description: desc, score: { current: score } }, league: { name: league }, country: { name: country } });

test("past games: only finished normal-time games count, draws flagged", () => {
  const p = parsePastGames([
    g("Finished", "1 - 1"), g("Finished", "2 - 0"), g("Second half", "1 - 1"),
    g("Finished after penalties", "1 - 1"), g("Finished after extra time", "2 - 2"), { state: {} },
  ]);
  assert.deepEqual(p, [["Italy", "Serie B", 1], ["Italy", "Serie B", 0]]);
});

test("league lookup needs same country and squad type, and never guesses between tiers", () => {
  const idx = new DrawIndex();
  idx.add([["Italy", "Serie B", 1], ["Italy", "Serie B", 0], ["Italy", "Serie A", 0], ["Italy", "Serie A Women", 1],
    ["England", "Premier League", 0], ["Spain", "La Liga", 1], ["Spain", "La Liga 2", 0], ["USA", "MLS", 1]]);
  assert.deepEqual(idx.lookup("Italy", "Serie B"), { games: 2, draws: 1 });
  assert.deepEqual(idx.lookup("Italy", "Serie A Women"), { games: 1, draws: 1 });
  assert.deepEqual(idx.lookup("Italy", "Serie A"), { games: 1, draws: 0 });
  assert.equal(idx.lookup("France", "Serie B"), null);
  assert.deepEqual(idx.lookup("Spain", "LaLiga"), { games: 1, draws: 1 });
  assert.deepEqual(idx.lookup("United States", "MLS"), { games: 1, draws: 1 }); // same country as "USA"
  assert.deepEqual(idx.lookup("USA", "MLS"), { games: 1, draws: 1 });
});

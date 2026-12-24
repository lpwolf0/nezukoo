import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  classifyTotalMarket,
  fixtureToRow,
  rowsToCsv,
} from "../src/basketball.js";
import { sportybetBasketballTotals } from "../src/tools.js";
import type { SportyBetFixture, SportyBetMarket } from "../src/types.js";

function market(id: string, name: string, spec: string, over: number, under: number): SportyBetMarket {
  return {
    eventId: "e",
    marketId: id,
    marketName: name,
    specifier: spec,
    status: 0,
    outcomes: [
      { outcomeId: "12", outcomeName: `Over ${spec.split("=")[1]}`, odds: over, rawOdds: String(over), isActive: true },
      { outcomeId: "13", outcomeName: `Under ${spec.split("=")[1]}`, odds: under, rawOdds: String(under), isActive: true },
    ],
  };
}

// 2026-08-20 19:00 WAT == 18:00 UTC
const START = Date.UTC(2026, 7, 20, 18, 0);

function fixture(eventId: string, home: string, markets: SportyBetMarket[], league = "NBA"): SportyBetFixture {
  return {
    eventId,
    league,
    leagueId: "1",
    category: "USA",
    categoryId: "1",
    homeTeam: home,
    awayTeam: "Away " + home,
    startTime: new Date(START).toISOString(),
    startTimeMs: START,
    matchStatus: "Not start",
    sport: "Basketball",
    markets,
  };
}

test("classifies FT and HT totals, rejects team totals, quarters, handicaps and 2nd half", () => {
  assert.equal(classifyTotalMarket(market("225", "Over/Under (incl. overtime)", "total=220.5", 1.9, 1.9)), "ft");
  assert.equal(classifyTotalMarket(market("68", "1st Half - Over/Under", "total=110.5", 1.9, 1.9)), "ht");
  assert.equal(classifyTotalMarket(market("1", "Home Team Over/Under", "total=110.5", 1.9, 1.9)), null);
  assert.equal(classifyTotalMarket(market("2", "1st Quarter - Over/Under", "total=55.5", 1.9, 1.9)), "q1");
  assert.equal(classifyTotalMarket(market("2", "4th quarter - Over/Under", "total=55.5|quarternr=4", 1.9, 1.9)), "q4");
  assert.equal(classifyTotalMarket(market("2", "Quarter 3 - Over/Under", "total=55.5", 1.9, 1.9)), "q3");
  assert.equal(classifyTotalMarket(market("2", "1st quarter - Maccabi Tel-Aviv Over/Under", "total=25.5", 1.9, 1.9)), null);
  assert.equal(classifyTotalMarket(market("2", "Lowest scoring quarter - Over/Under", "total=34.5", 1.9, 1.9)), "lsq");
  assert.equal(classifyTotalMarket(market("2", "Lowest scoring quarter - Over/Under 34.5", "total=34.5", 1.9, 1.9)), "lsq");
  assert.equal(classifyTotalMarket(market("2", "Highest scoring quarter - Over/Under", "total=40.5", 1.9, 1.9)), null);
  assert.equal(classifyTotalMarket(market("2", "2nd quarter - Total", "total=55.5", 1.9, 1.9)), "q2");
  assert.equal(classifyTotalMarket(market("2", "1st quarter - Handicap", "total=5.5", 1.9, 1.9)), null);
  assert.equal(classifyTotalMarket(market("3", "2nd Half - Over/Under", "total=110.5", 1.9, 1.9)), null);
  assert.equal(classifyTotalMarket(market("4", "Handicap", "hcp=-3.5", 1.9, 1.9)), null);
  assert.equal(classifyTotalMarket(market("5", "Over/Under", "hcp=3", 1.9, 1.9)), null);
});

test("each match reports its highest and lowest HT and FT line with Over odds", () => {
  const row = fixtureToRow(
    fixture("sr:match:1", "A", [
      market("225", "Over/Under (incl. overtime)", "total=215.5", 1.9, 1.9),
      market("225", "Over/Under (incl. overtime)", "total=200.5", 1.2, 4.0),
      market("225", "Over/Under (incl. overtime)", "total=230.5", 3.1, 1.3),
      market("18", "Over/Under", "total=260.5", 9, 1.01), // ignored: match has market 225
      market("68", "1st Half - Over/Under", "total=107.5", 1.85, 1.95),
      market("68", "1st Half - Over/Under", "total=95.5", 1.15, 4.8),
    ]),
  );
  assert.deepEqual([row.ft.highest?.line, row.ft.highest?.overOdds], [230.5, 3.1]);
  assert.deepEqual([row.ft.lowest?.line, row.ft.lowest?.overOdds], [200.5, 1.2]);
  assert.deepEqual([row.ht.highest?.line, row.ht.lowest?.line], [107.5, 95.5]);
  assert.deepEqual(row.ft.others.map((l) => l.line), [215.5]);
  assert.equal(row.q.q1.highest, null);
  assert.deepEqual(row.ht.others, []);

  const fallback = fixtureToRow(fixture("sr:match:2", "B", [market("18", "Over/Under", "total=180.5", 1.9, 1.9)]));
  assert.equal(fallback.ft.highest?.line, 180.5);
  assert.equal(fallback.ht.highest, null);
});

test("quarter totals are grouped per quarter, and only where listed", () => {
  const row = fixtureToRow(
    fixture("sr:match:5", "Q", [
      market("310", "1st quarter - Over/Under", "total=52.5|quarternr=1", 1.5, 2.4),
      market("310", "1st quarter - Over/Under", "total=56.5|quarternr=1", 2.3, 1.55),
      market("310", "1st quarter - Over/Under", "total=54.5|quarternr=1", 1.9, 1.9),
      market("312", "3rd quarter - Over/Under", "total=50.5|quarternr=3", 1.9, 1.9),
    ]),
  );
  assert.deepEqual([row.q.q1.highest?.line, row.q.q1.lowest?.line, row.q.q1.others.map((l) => l.line)], [56.5, 52.5, [54.5]]);
  assert.equal(row.q.q3.highest?.line, 50.5);
  assert.equal(row.q.q2.highest, null);
  assert.equal(row.q.q4.highest, null);
});

test("lowest scoring quarter lines are grouped like the other periods", () => {
  const row = fixtureToRow(
    fixture("sr:match:6", "L", [
      market("320", "Lowest scoring quarter - Over/Under", "total=31.5", 1.3, 3.2),
      market("320", "Lowest scoring quarter - Over/Under", "total=36.5", 2.6, 1.4),
      market("320", "Lowest scoring quarter - Over/Under", "total=34.5", 1.9, 1.9),
    ]),
  );
  assert.deepEqual([row.lsq.highest?.line, row.lsq.highest?.overOdds], [36.5, 2.6]);
  assert.deepEqual([row.lsq.lowest?.line, row.lsq.lowest?.overOdds], [31.5, 1.3]);
  assert.deepEqual(row.lsq.others.map((l) => l.line), [34.5]);
  assert.equal(row.ft.highest, null);
});

test("CSV has the requested columns, WAT kickoff, and escapes commas/quotes", () => {
  const f = fixture(
    "sr:match:9",
    'Team, "Quoted"',
    [
      market("225", "Over/Under", "total=220.5", 1.88, 1.92),
      market("68", "1st Half - Over/Under", "total=110.5", 1.85, 1.95),
    ],
    "Euro, League",
  );
  const [header, line] = rowsToCsv([fixtureToRow(f)], 60).trim().split("\n");
  assert.equal(
    header,
    "S/N,DATE,KICKOFF TIME,LEAGUE,HOME,AWAY,HOME GAMES,HOME AVG SCORED,HOME AVG CONCEDED,HOME AVG FT TOTAL,HOME AVG HT TOTAL,HOME LAST SCORES,HOME AVG Q1 TOTAL,HOME AVG Q2 TOTAL,HOME AVG Q3 TOTAL,HOME AVG Q4 TOTAL,HOME LOWEST FT TOTAL,HOME LOWEST HT TOTAL,HOME LOWEST Q1 TOTAL,HOME LOWEST Q2 TOTAL,HOME LOWEST Q3 TOTAL,HOME LOWEST Q4 TOTAL,HOME AVG LOWEST-QTR TOTAL,HOME LOWEST-QTR MIN,HOME LOWEST-QTR LAST,AWAY GAMES,AWAY AVG SCORED,AWAY AVG CONCEDED,AWAY AVG FT TOTAL,AWAY AVG HT TOTAL,AWAY LAST SCORES,AWAY AVG Q1 TOTAL,AWAY AVG Q2 TOTAL,AWAY AVG Q3 TOTAL,AWAY AVG Q4 TOTAL,AWAY LOWEST FT TOTAL,AWAY LOWEST HT TOTAL,AWAY LOWEST Q1 TOTAL,AWAY LOWEST Q2 TOTAL,AWAY LOWEST Q3 TOTAL,AWAY LOWEST Q4 TOTAL,AWAY AVG LOWEST-QTR TOTAL,AWAY LOWEST-QTR MIN,AWAY LOWEST-QTR LAST,HT HIGHEST,HT HIGHEST ODDS,HT LOWEST,HT LOWEST ODDS,HT OTHER LINES,FT HIGHEST,FT HIGHEST ODDS,FT LOWEST,FT LOWEST ODDS,FT OTHER LINES,LSQ HIGHEST,LSQ HIGHEST ODDS,LSQ LOWEST,LSQ LOWEST ODDS,LSQ OTHER LINES," +
      ["Q1", "Q2", "Q3", "Q4"].map((q) => `,${q} HIGHEST,${q} HIGHEST ODDS,${q} LOWEST,${q} LOWEST ODDS,${q} OTHER LINES`).join("").slice(1),
  );
  assert.equal(
    line,
    '1,2026-08-20,19:00,"Euro, League","Team, ""Quoted""","Away Team, ""Quoted""",,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,110.5,1.85,110.5,1.85,,220.5,1.88,220.5,1.88,,,,,,,,,,,,,,,,,,,,,,,,,,',
  );
});

test("tool lists every match on the date, including ones without totals", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sbexp-"));
  process.env.SPORTYBET_EXPORT_DIR = dir;
  const matches = Array.from({ length: 30 }, (_, i) =>
    fixture(`in${i}`, `In${i}`, i === 0 ? [] : [market("225", "Over/Under", `total=${150 + i}.5`, 1.9, 1.9)]),
  );
  const other = { ...fixture("late", "Late", []), startTimeMs: START + 3 * 86_400_000 };
  const stub = { getFixtures: async () => [...matches, other] };

  const res = await sportybetBasketballTotals(stub as never, { date: "2026-08-20" }, 60);
  assert.equal(res.isError, undefined);
  const body = JSON.parse(res.content[0]!.text);
  assert.equal(body.fixtures.length, 30);
  assert.equal(body.fixturesWithTotals, 29);
  const csv = readFileSync(body.csvPath, "utf8").trim().split("\n");
  assert.equal(csv.length, 31);
});

test("tool handler reports NO_TOTALS_FOUND with guidance when nothing classifies", async () => {
  const stub = { getFixtures: async () => [fixture("x", "X", [market("1", "Handicap", "hcp=-3.5", 1.9, 1.9)])] };
  const res = await sportybetBasketballTotals(stub as never, { date: "2026-08-20" }, 60);
  assert.equal(res.isError, true);
  assert.match(res.content[0]!.text, /NO_TOTALS_FOUND/);
});

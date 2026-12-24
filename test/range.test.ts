import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sportybetDrawLeagues, sportybetFootballPicks } from "../src/tools.js";
import { resolveBasketballMarketIds, resetQuarterScan } from "../src/basketballMarkets.js";
import type { SportyBetFixture, SportyBetMarket } from "../src/types.js";

const DAY = 86_400_000;
const out = (id: string, name: string, odds: number) => ({ outcomeId: id, outcomeName: name, odds, rawOdds: String(odds), isActive: true });
const mk = (id: string, name: string, spec: string | null, outcomes = [out("12", "Over", 1.9), out("13", "Under", 1.9)]): SportyBetMarket => ({
  eventId: "e", marketId: id, marketName: name, specifier: spec, status: 0, outcomes,
});
// 2026-12-18 12:00 WAT, plus the next two days
const at = (d: number) => Date.UTC(2026, 11, 18 + d, 11, 0);
function fx(id: string, league: string, ms: number, markets: SportyBetMarket[] = []): SportyBetFixture {
  return {
    eventId: id, league, leagueId: "1", category: "England", categoryId: "1", homeTeam: "H" + id, awayTeam: "A" + id,
    startTime: new Date(ms).toISOString(), startTimeMs: ms, matchStatus: "Not start", sport: "sr:sport:1",
    markets: [mk("1", "1X2", null, [out("1", "Home", 2), out("2", "Draw", 3.3), out("3", "Away", 3)]), ...markets],
  };
}
const all = [fx("a", "PL", at(0)), fx("b", "PL", at(1)), fx("c", "Championship", at(2)), fx("d", "PL", at(3))];
const stub = { getFixtures: async () => all, lastStaleSeconds: null } as never;

test("a date range includes every day from start to stop, inclusive", async () => {
  const one = JSON.parse((await sportybetFootballPicks(stub, { date: "2026-12-18" }, 60)).content[0]!.text);
  assert.equal(one.matches, 1);
  const three = JSON.parse((await sportybetFootballPicks(stub, { date: "2026-12-18", dateTo: "2026-12-20" }, 60)).content[0]!.text);
  assert.equal(three.matches, 3);
  assert.equal(three.dateTo, "2026-12-20");
  assert.deepEqual(three.fixtures.map((f: { date: string }) => f.date), ["2026-12-18", "2026-12-19", "2026-12-20"]);
});

test("bad ranges are refused with a clear reason", async () => {
  const back = await sportybetFootballPicks(stub, { date: "2026-12-20", dateTo: "2026-12-18" }, 60);
  assert.equal(back.isError, true);
  assert.match(back.content[0]!.text, /BAD_RANGE/);
  const long = await sportybetFootballPicks(stub, { date: "2026-12-18", dateTo: "2026-12-25" }, 60);
  assert.match(long.content[0]!.text, /at most 4 days/);
});

test("draw leagues list the teams playing, dated when the range spans several days", async () => {
  const res = JSON.parse((await sportybetDrawLeagues(stub, { date: "2026-12-18", dateTo: "2026-12-19" }, 60)).content[0]!.text);
  const pl = res.leagues.find((l: { league: string }) => l.league === "PL");
  assert.equal(pl.teams, "12-18 12:00 Ha v Aa (X 3.30) | 12-19 12:00 Hb v Ab (X 3.30)");
  const single = JSON.parse((await sportybetDrawLeagues(stub, { date: "2026-12-18" }, 60)).content[0]!.text);
  assert.equal(single.leagues[0].teams, "12:00 Ha v Aa (X 3.30)");
});

beforeEach(() => {
  resetQuarterScan();
  process.env.SPORTYBET_EXPORT_DIR = mkdtempSync(join(tmpdir(), "sbq-"));
  delete process.env.SPORTYBET_BASKETBALL_QUARTER_MARKET_IDS;
});

test("quarter total ids are found by market name and added to the request", async () => {
  const calls: string[][] = [];
  const client = {
    getFixtures: async (r: { marketIds: string[] }) => {
      calls.push(r.marketIds);
      return r.marketIds.includes("310") || r.marketIds.includes("311")
        ? [fx("q", "NBA", at(0), [mk("310", "1st quarter - Over/Under", "total=55.5|quarternr=1"), mk("310", "3rd quarter - Over/Under", "total=50.5|quarternr=3"), mk("311", "Lowest scoring quarter - Over/Under", "total=34.5"), mk("303", "4th quarter - handicap", "hcp=-1.5|quarternr=4")])]
        : [];
    },
  };
  const r = await resolveBasketballMarketIds(client as never, ["225", "18", "68"]);
  assert.deepEqual(r.ids, ["225", "18", "68", "310", "311"]);
  assert.equal(r.quarterNote, "");
  assert.ok(calls.every((c) => c.length <= 6), "scan must use small batches");
  const n = calls.length;
  await resolveBasketballMarketIds(client as never, ["225"]);
  assert.equal(calls.length, n, "second call reuses the saved scan");
});

test("when no quarter totals exist, the note lists the quarter markets that do", async () => {
  const client = { getFixtures: async (r: { marketIds: string[] }) => (r.marketIds.includes("303") ? [fx("q", "NBA", at(0), [mk("303", "4th quarter - handicap", "hcp=-1.5|quarternr=4"), mk("304", "1st quarter - odd/even", "quarternr=1")])] : []) };
  const r = await resolveBasketballMarketIds(client as never, ["225"]);
  assert.deepEqual(r.ids, ["225"]);
  assert.match(r.quarterNote, /No quarter total \(1st-4th\) or lowest scoring quarter Over\/Under market found/);
  assert.match(r.quarterNote, /303 quarter - handicap; 304 quarter - odd\/even/);
});

test("environment override skips the scan", async () => {
  process.env.SPORTYBET_BASKETBALL_QUARTER_MARKET_IDS = "310,311";
  const client = { getFixtures: async () => { throw new Error("must not be called"); } };
  const r = await resolveBasketballMarketIds(client as never, ["225"]);
  assert.deepEqual(r.ids, ["225", "310", "311"]);
});

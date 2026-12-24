/**
 * Football "main picks" table and draw-league ranking. Pure helpers, no network.
 *
 * Main markets (the ones this MCP already requests): 1X2, Double Chance,
 * Over/Under 2.5 and GG/NG. A match missing a market just has blank cells.
 */
import type { SportyBetFixture, SportyBetMarket } from "./types.js";

export interface FootballRow {
  eventId: string;
  category: string;
  league: string;
  homeTeam: string;
  awayTeam: string;
  startTime: string;
  home: number | null;
  draw: number | null;
  away: number | null;
  dc1x: number | null;
  dc12: number | null;
  dcx2: number | null;
  over25: number | null;
  under25: number | null;
  gg: number | null;
  ng: number | null;
}

function oddsOf(m: SportyBetMarket | undefined, match: (id: string, name: string) => boolean): number | null {
  if (!m) return null;
  const o = m.outcomes.find((x) => x.isActive && match(x.outcomeId, x.outcomeName));
  return o && Number.isFinite(o.odds) && o.odds > 0 ? o.odds : null;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");

export function fixtureToFootballRow(f: SportyBetFixture): FootballRow {
  const byId = (id: string) => f.markets.find((m) => m.marketId === id);
  const x12 = byId("1");
  const dc = byId("10");
  const gg = byId("29");
  // Several Over/Under lines are listed; only the 2.5 line is reported.
  const ou = f.markets.find((m) => m.marketId === "18" && /total=2\.5(\||$)/.test(m.specifier ?? ""));
  return {
    eventId: f.eventId,
    category: f.category,
    league: f.league,
    homeTeam: f.homeTeam,
    awayTeam: f.awayTeam,
    startTime: f.startTime,
    home: oddsOf(x12, (id, n) => id === "1" || norm(n) === "home"),
    draw: oddsOf(x12, (id, n) => id === "2" || norm(n) === "draw"),
    away: oddsOf(x12, (id, n) => id === "3" || norm(n) === "away"),
    dc1x: oddsOf(dc, (_i, n) => /^(1x|homeordraw)$/.test(norm(n))),
    dc12: oddsOf(dc, (_i, n) => /^(12|homeoraway)$/.test(norm(n))),
    dcx2: oddsOf(dc, (_i, n) => /^(x2|draworaway)$/.test(norm(n))),
    over25: oddsOf(ou, (id, n) => id === "12" || /^over/.test(norm(n))),
    under25: oddsOf(ou, (id, n) => id === "13" || /^under/.test(norm(n))),
    gg: oddsOf(gg, (_i, n) => /^(gg|yes)/.test(norm(n))),
    ng: oddsOf(gg, (_i, n) => /^(ng|no)/.test(norm(n))),
  };
}

function watParts(iso: string, tzOffsetMinutes: number): { date: string; time: string } {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return { date: "", time: "" };
  const local = new Date(ms + tzOffsetMinutes * 60_000).toISOString();
  return { date: local.slice(0, 10), time: local.slice(11, 16) };
}

/** One flat row per match in kickoff order. Key order = CSV column order on the page. */
export function toFootballTable(rows: FootballRow[], tzOffsetMinutes: number) {
  const sorted = [...rows].sort(
    (a, b) =>
      a.startTime.localeCompare(b.startTime) ||
      a.category.localeCompare(b.category) ||
      a.league.localeCompare(b.league) ||
      a.homeTeam.localeCompare(b.homeTeam),
  );
  return sorted.map((r, i) => {
    const { date, time } = watParts(r.startTime, tzOffsetMinutes);
    return {
      sn: i + 1,
      date,
      kickoff: time,
      country: r.category,
      league: r.league,
      home: r.homeTeam,
      away: r.awayTeam,
      h: r.home,
      d: r.draw,
      a: r.away,
      dc1x: r.dc1x,
      dc12: r.dc12,
      dcx2: r.dcx2,
      over25: r.over25,
      under25: r.under25,
      gg: r.gg,
      ng: r.ng,
    };
  });
}

export interface PastDraws {
  games: number;
  draws: number;
}

export interface DrawLeagueRow {
  country: string;
  league: string;
  /** "17:00 Home v Away (X 3.20) | ..." in kickoff order; dated when the range spans several days. */
  teams: string;
  matches: number;
  avgDrawOdds: number | null;
  lowestDrawOdds: number | null;
  pastGames: number | null;
  pastDraws: number | null;
  /** Percent of recent finished games that ended level. */
  drawRate: number | null;
}

const round = (n: number, d: number) => Math.round(n * 10 ** d) / 10 ** d;

/**
 * One row per league playing on the day. `past` maps "country|league" to draw
 * counts from finished games; a league with no match in it stays blank.
 */
export function drawLeagues(
  rows: FootballRow[],
  pastFor: (country: string, league: string) => PastDraws | null,
  minPastGames = 10,
  tzOffsetMinutes = 60,
): DrawLeagueRow[] {
  const severalDays = new Set(rows.map((r) => watParts(r.startTime, tzOffsetMinutes).date)).size > 1;
  const groups = new Map<string, FootballRow[]>();
  for (const r of rows) {
    const k = `${r.category}|${r.league}`;
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(r);
  }
  const out: DrawLeagueRow[] = [];
  for (const g of groups.values()) {
    const draws = g.flatMap((r) => (r.draw === null ? [] : [r.draw]));
    const past = pastFor(g[0]!.category, g[0]!.league);
    const enough = past && past.games >= minPastGames;
    out.push({
      country: g[0]!.category,
      league: g[0]!.league,
      teams: [...g]
        .sort((a, b) => a.startTime.localeCompare(b.startTime) || a.homeTeam.localeCompare(b.homeTeam))
        .map((r) => {
          const w = watParts(r.startTime, tzOffsetMinutes);
          const when = severalDays ? `${w.date.slice(5)} ${w.time}` : w.time;
          return `${when} ${r.homeTeam} v ${r.awayTeam}${r.draw === null ? "" : ` (X ${r.draw.toFixed(2)})`}`;
        })
        .join(" | "),
      matches: g.length,
      avgDrawOdds: draws.length ? round(draws.reduce((a, b) => a + b, 0) / draws.length, 2) : null,
      lowestDrawOdds: draws.length ? Math.min(...draws) : null,
      pastGames: past ? past.games : null,
      pastDraws: past ? past.draws : null,
      drawRate: enough ? round((past!.draws / past!.games) * 100, 1) : null,
    });
  }
  return out.sort(
    (a, b) =>
      (a.avgDrawOdds ?? Infinity) - (b.avgDrawOdds ?? Infinity) ||
      a.country.localeCompare(b.country) ||
      a.league.localeCompare(b.league),
  );
}

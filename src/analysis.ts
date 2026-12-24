/**
 * Keep / review / remove for every pick in a booking code.
 *
 * Price: the chance SportyBet attaches to the pick (or one worked out from the odds).
 * Stats: table position, goals and last five games from Highlightly's football API
 * (needs HIGHLIGHTLY_API_KEY). Without them the verdict rests on the price alone.
 *
 * Quota: the free plan allows 100 requests a day. Answers are kept on disk, tables
 * are asked for first (one table covers a whole league), then form and
 * head-to-head match by match. A percentage is only given once they are checked
 * (see verify.ts).
 */
import { readJson, writeJson } from "./cache.js";
import { homedir } from "node:os";
import { join } from "node:path";
import type { SportyBetClient } from "./client.js";
import { teamKey } from "./history.js";
import { fetchSlip, slipPicks, type SlipPick } from "./slip.js";
import { verifyPick, type Check } from "./verify.js";

export type Verdict = "keep" | "review" | "remove";

export interface TeamStats {
  id: number;
  name: string;
  position: number | null;
  played: number | null;
  scored: number | null;
  conceded: number | null;
  /** Newest first, e.g. "WWDLW". */
  form: string;
}

export interface TableRow {
  position: number;
  team: string;
  played: number;
  goalDiff: number;
  points: number;
  mine: boolean;
}

export interface Chances {
  home: number;
  draw: number;
  away: number;
}

export interface AnalysedPick extends SlipPick {
  verdict: Verdict;
  risk: "low" | "moderate" | "high";
  why: string;
  watch: string[];
  homeStats: TeamStats | null;
  awayStats: TeamStats | null;
  table: TableRow[];
  fullTime: Chances | null;
  halfTime: Chances | null;
  verified: boolean;
  checks: Check[];
}

// ---------------------------------------------------------------- Highlightly

const HOUR = 3_600_000;

export function statsSource(now = Date.now()) {
  const key = process.env.HIGHLIGHTLY_API_KEY?.trim();
  const base = process.env.HIGHLIGHTLY_FOOTBALL_BASE_URL?.trim() || "https://soccer.highlightly.net";
  const dir = join(process.env.SPORTYBET_EXPORT_DIR?.trim() || join(homedir(), "sportybet-exports"), "history");
  let budget = Number(process.env.HIGHLIGHTLY_MAX_REQUESTS) || 90;
  let problem = key ? "" : "add HIGHLIGHTLY_API_KEY to .env";

  async function get(path: string, params: Record<string, string>, ttl = 12 * HOUR): Promise<any> {
    const query = new URLSearchParams(params).toString();
    const file = join(dir, `analysis_${path}_${query.replace(/[^a-zA-Z0-9-]+/g, "_")}.json`);
    let saved: { at: number; body: unknown } | null = null;
    try {
      saved = await readJson(file);
    } catch {
      saved = null;
    }
    if (saved && now - saved.at < ttl) return saved.body;
    if (problem || !key) return saved?.body ?? null;
    if (budget-- <= 0) {
      problem = "request limit for this run reached";
      return saved?.body ?? null;
    }
    try {
      const res = await fetch(`${base}/${path}?${query}`, { headers: { "x-rapidapi-key": key }, signal: AbortSignal.timeout(15_000) });
      if (res.status === 429) problem = "daily free limit reached";
      else if (res.status === 401 || res.status === 403) problem = `Highlightly refused the key (HTTP ${res.status})`;
      if (!res.ok) return saved?.body ?? null;
      const body = await res.json();
      try {
        await writeJson(file, { at: now, body });
      } catch {
        // The cache only saves quota; carry on without it.
      }
      return body;
    } catch {
      problem = "Highlightly could not be reached";
      return saved?.body ?? null;
    }
  }

  return { get, problem: () => problem };
}

type Source = ReturnType<typeof statsSource>;

interface FoundMatch {
  homeId: number;
  awayId: number;
  leagueId: number;
  season: number;
}

function sameTeam(a: string, b: string): boolean {
  const x = teamKey(a);
  const y = teamKey(b);
  if (x.squad !== y.squad || !x.words.length || !y.words.length) return false;
  const [short, long] = x.words.length < y.words.length ? [x.words, y.words] : [y.words, x.words];
  return short.every((w) => long.includes(w));
}

/** The one match with both team names, else null. Never guesses between two. */
export function findMatch(matches: any[], home: string, away: string): FoundMatch | null {
  const hits = matches.filter((m) => sameTeam(home, String(m?.homeTeam?.name ?? "")) && sameTeam(away, String(m?.awayTeam?.name ?? "")));
  if (hits.length !== 1) return null;
  const m = hits[0];
  return { homeId: Number(m.homeTeam.id), awayId: Number(m.awayTeam.id), leagueId: Number(m.league?.id), season: Number(m.league?.season) };
}

async function matchesOn(source: Source, date: string): Promise<any[]> {
  const all: any[] = [];
  for (let offset = 0; offset < 2000; offset += 100) {
    const body = await source.get("matches", { date, limit: "100", offset: String(offset) });
    const page: any[] = body?.data ?? [];
    all.push(...page);
    if (!page.length || offset + 100 >= (body?.pagination?.totalCount ?? 0)) break;
  }
  return all;
}

/** "WWDLW" for one team from its last finished games, newest first. */
export function formString(matches: any, teamId: number): string {
  return (Array.isArray(matches) ? [...matches] : [])
    .sort((a, b) => String(b.date).localeCompare(String(a.date)))
    .flatMap((m) => {
      const s = /^\s*(\d+)\s*-\s*(\d+)\s*$/.exec(String(m?.state?.score?.current ?? ""));
      if (!s) return [];
      const atHome = Number(m.homeTeam?.id) === teamId;
      const diff = (Number(s[1]) - Number(s[2])) * (atHome ? 1 : -1);
      return [diff > 0 ? "W" : diff < 0 ? "L" : "D"];
    })
    .slice(0, 5)
    .join("");
}

const formPercent = (form: string) => Math.round(([...form].reduce((t, r) => t + (r === "W" ? 3 : r === "D" ? 1 : 0), 0) / (form.length * 3)) * 100);

function teamFromTable(standings: any, id: number, name: string): { stats: TeamStats; table: TableRow[] } {
  const group = (standings?.groups ?? []).find((g: any) => (g.standings ?? []).some((r: any) => Number(r.team?.id) === id));
  const row = group?.standings.find((r: any) => Number(r.team?.id) === id);
  const games = Number(row?.total?.games) || 0;
  const per = (n: unknown) => (games ? Math.round((Number(n) / games) * 100) / 100 : null);
  return {
    stats: { id, name, position: row ? Number(row.position) : null, played: row ? games : null, scored: per(row?.total?.scoredGoals), conceded: per(row?.total?.receivedGoals), form: "" },
    table: (group?.standings ?? []).map((r: any) => ({
      position: Number(r.position),
      team: String(r.team?.name ?? ""),
      played: Number(r.total?.games) || 0,
      goalDiff: (Number(r.total?.scoredGoals) || 0) - (Number(r.total?.receivedGoals) || 0),
      points: Number(r.points) || 0,
      mine: false,
    })),
  };
}

// ---------------------------------------------------------------- Verdict

/** What the stats say against this pick. Only markets we can read are checked. */
export function concerns(pick: SlipPick, home: TeamStats | null, away: TeamStats | null): string[] {
  if (!home || !away) return [];
  const out: string[] = [];
  const market = pick.market.toLowerCase();
  const choice = pick.pick.toLowerCase();
  // Corners, cards, halves and team totals cannot be judged from full-match goals.
  if (/corner|card|booking|half|team|&/.test(market) || (pick.specifier ?? "").includes("hcp")) return out;

  const goals = [home.scored, home.conceded, away.scored, away.conceded];
  const haveGoals = goals.every((g) => g != null) && (home.played ?? 0) >= 5 && (away.played ?? 0) >= 5;

  const total = /(?:^|\|)total=(\d+(?:\.\d+)?)/.exec(pick.specifier ?? "");
  if (market.startsWith("over/under") && total && haveGoals) {
    const expected = Math.round(((home.scored! + away.conceded! + away.scored! + home.conceded!) / 2) * 10) / 10;
    const line = Number(total[1]);
    if (choice.startsWith("over") && expected < line + 0.5) out.push(`Season averages point to about ${expected} goals, close to or under the ${line} line`);
    if (choice.startsWith("under") && expected > line - 0.5) out.push(`Season averages point to about ${expected} goals, close to or over the ${line} line`);
  } else if (market.startsWith("gg/ng") && haveGoals) {
    for (const t of [home, away]) if (choice === "yes" && t.scored! < 1) out.push(`${t.name} score only ${t.scored} goals per game`);
    if (choice === "no" && home.scored! >= 1.5 && away.scored! >= 1.5) out.push("Both teams score 1.5 or more goals per game");
  } else if (/^(1x2|double chance|draw no bet)/.test(market)) {
    const backed = choice.startsWith("home") && !choice.includes("away") ? home : choice.includes("away") && !choice.includes("home") ? away : null;
    if (!backed) return out;
    const other = backed === home ? away : home;
    if (backed.position != null && other.position != null && backed.position - other.position >= 5) {
      out.push(`${backed.name} are ${backed.position - other.position} places below ${other.name}`);
    }
    if (backed.form.length === 5 && other.form.length === 5 && formPercent(other.form) - formPercent(backed.form) >= 25) {
      out.push(`${backed.name} are in worse form (${formPercent(backed.form)}% against ${formPercent(other.form)}%)`);
    }
  }
  return out;
}

/** Price sets the starting verdict; stats pointing the other way move it down one step. */
export function verdictFor(chance: number | null, against: number): { verdict: Verdict; risk: "low" | "moderate" | "high" } {
  if (chance == null) return { verdict: "review", risk: "moderate" };
  const risk = chance >= 0.7 ? "low" : chance >= 0.5 ? "moderate" : "high";
  let verdict: Verdict = chance >= 0.65 ? "keep" : chance >= 0.45 ? "review" : "remove";
  if (against > 0) verdict = verdict === "keep" ? "review" : "remove";
  return { verdict, risk };
}

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;

function explain(pick: SlipPick, chance: number | null, home: TeamStats | null, away: TeamStats | null): string {
  const lines: string[] = [];
  if (home?.position != null && away?.position != null) lines.push(`${home.name} are ${ordinal(home.position)} and ${away.name} are ${ordinal(away.position)} in the table.`);
  for (const t of [home, away]) {
    if (t?.form) lines.push(`${t.name} last ${t.form.length}: ${[...t.form].join(" ")} (${formPercent(t.form)}% of the points).`);
  }
  for (const t of [home, away]) {
    if (t?.scored != null) lines.push(`${t.name} average ${t.scored} scored and ${t.conceded} conceded.`);
  }
  if (chance != null) lines.push(`${pick.market}: ${pick.pick} is priced at ${pick.odds ?? "-"}, about a ${Math.round(chance * 100)}% chance.`);
  if (!home && !away) lines.push("No team stats for this match, so the verdict rests on the price alone.");
  return lines.join(" ");
}

// ---------------------------------------------------------------- Slip

/** Home/draw/away chances for full time and half time, keyed by event. Best effort. */
async function winChances(client: SportyBetClient, picks: SlipPick[], now: number) {
  const out = new Map<string, { fullTime: Chances | null; halfTime: Chances | null }>();
  const football = picks.filter((p) => p.open && p.sport === "Football");
  if (!football.length) return out;
  const latest = Math.max(...football.map((p) => p.startTimeMs));
  try {
    const fixtures = await client.getFixtures({ marketIds: ["1", "60"], timelineHours: Math.ceil((latest - now) / HOUR) + 1, maxPages: 20 });
    const wanted = new Set(football.map((p) => p.eventId));
    for (const f of fixtures) {
      if (!wanted.has(f.eventId)) continue;
      const read = (id: string): Chances | null => {
        const market = f.markets.find((m) => m.marketId === id);
        const raw = ["1", "2", "3"].map((o) => {
          const x = market?.outcomes.find((y) => y.outcomeId === o);
          return x ? (x.probability ?? 1 / x.odds) : NaN;
        });
        const sum = raw.reduce((a, b) => a + b, 0);
        if (!Number.isFinite(sum) || sum <= 0) return null;
        const [home, draw, away] = raw.map((v) => Math.round((v / sum) * 100)) as [number, number, number];
        return { home, draw, away };
      };
      out.set(f.eventId, { fullTime: read("1"), halfTime: read("60") });
    }
  } catch {
    // The bars are extra information; the analysis works without them.
  }
  return out;
}

export async function analyseSlip(client: SportyBetClient, code: string, tzOffsetMinutes: number, now = Date.now()) {
  const data = await fetchSlip(client, code);
  const picks = slipPicks(data, tzOffsetMinutes, now);
  const { analysed, problem } = await analysePicks(client, picks, now);

  const football = analysed.filter((p) => p.open && p.sport === "Football");
  const withStats = football.filter((p) => p.homeStats).length;
  return {
    success: true,
    bookingCode: String(data.shareCode),
    picks: analysed,
    note: `Team stats found for ${withStats} of ${football.length} open football picks.` + (problem ? ` Stats stopped: ${problem}.` : ""),
  };
}

export async function analysePicks(client: SportyBetClient, picks: SlipPick[], now = Date.now()) {
  const chances = await winChances(client, picks, now);
  const source = statsSource(now);

  // 1. Find each match, 2. its league table, 3. each team's form.
  const found = new Map<string, FoundMatch>();
  for (const p of picks.filter((x) => x.open && x.sport === "Football")) {
    const match = findMatch(await matchesOn(source, new Date(p.startTimeMs).toISOString().slice(0, 10)), p.home, p.away);
    if (match) found.set(p.eventId, match);
  }
  const tables = new Map<string, unknown>();
  for (const m of found.values()) {
    const k = `${m.leagueId}|${m.season}`;
    if (m.leagueId && m.season && !tables.has(k)) tables.set(k, await source.get("standings", { leagueId: String(m.leagueId), season: String(m.season) }));
  }
  const forms = new Map<number, string>();
  const lastFive = new Map<number, unknown>();
  const meetings = new Map<string, unknown>();
  for (const [eventId, m] of found) {
    if (meetings.has(eventId)) continue;
    for (const id of [m.homeId, m.awayId]) {
      if (forms.has(id)) continue;
      const games = await source.get("last-five-games", { teamId: String(id) });
      lastFive.set(id, games);
      forms.set(id, formString(games, id));
    }
    meetings.set(eventId, await source.get("head-2-head", { teamIdOne: String(m.homeId), teamIdTwo: String(m.awayId) }, 24 * HOUR));
  }

  const analysed: AnalysedPick[] = picks.map((p) => {
    const m = found.get(p.eventId);
    let homeStats: TeamStats | null = null;
    let awayStats: TeamStats | null = null;
    let table: TableRow[] = [];
    if (m) {
      const standings = tables.get(`${m.leagueId}|${m.season}`);
      const h = teamFromTable(standings, m.homeId, p.home);
      const a = teamFromTable(standings, m.awayId, p.away);
      homeStats = { ...h.stats, form: forms.get(m.homeId) ?? "" };
      awayStats = { ...a.stats, form: forms.get(m.awayId) ?? "" };
      table = h.table.map((r) => ({ ...r, mine: r.position === h.stats.position || r.position === a.stats.position }));
      // Nothing usable came back for this match.
      if (h.stats.position == null && a.stats.position == null && !homeStats.form && !awayStats.form) homeStats = awayStats = null;
    }
    const chance = p.chance ?? (p.odds ? Math.min(0.99, 0.94 / p.odds) : null);
    const watch = concerns(p, homeStats, awayStats);
    const check = verifyPick(
      p,
      chance,
      m ? { homeId: m.homeId, awayId: m.awayId, home: homeStats, away: awayStats, homeLast: lastFive.get(m.homeId), awayLast: lastFive.get(m.awayId), h2h: meetings.get(p.eventId) ?? null } : null,
      now,
    );
    let { verdict, risk } = p.open ? verdictFor(check.chance ?? chance, watch.length) : { verdict: "remove" as const, risk: "high" as const };
    // An unchecked pick is never marked keep.
    if (!check.verified && verdict === "keep") verdict = "review";
    if (!check.verified && p.open) watch.push(`Not verified: ${check.reason}`);
    return {
      ...p,
      chance: check.chance,
      verified: check.verified,
      checks: check.checks,
      verdict,
      risk,
      why: p.open ? explain(p, chance, homeStats, awayStats) : `${p.status}. It cannot go into a new code.`,
      watch,
      homeStats,
      awayStats,
      table,
      fullTime: chances.get(p.eventId)?.fullTime ?? null,
      halfTime: chances.get(p.eventId)?.halfTime ?? null,
    };
  });

  return { analysed, problem: source.problem() };
}

export async function headToHead(one: number, two: number) {
  if (!(one > 0) || !(two > 0)) return { success: true, matches: [], note: "No team ids for this match." };
  const source = statsSource();
  const body = await source.get("head-2-head", { teamIdOne: String(one), teamIdTwo: String(two) }, 24 * HOUR);
  const matches = (Array.isArray(body) ? body : [])
    .filter((m: any) => m?.state?.score?.current)
    .sort((a: any, b: any) => String(b.date).localeCompare(String(a.date)))
    .map((m: any) => ({ date: String(m.date ?? "").slice(0, 10), home: String(m.homeTeam?.name ?? ""), score: String(m.state.score.current), away: String(m.awayTeam?.name ?? "") }));
  return { success: true, matches, note: matches.length ? "" : source.problem() ? `Not available: ${source.problem()}.` : "No past meetings found." };
}

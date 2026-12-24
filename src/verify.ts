/**
 * Tests a pick against evidence (season goals, recent games, head-to-head)
 * before a percentage is shown. SportyBet's price is the starting point; the
 * evidence can move it by at most 12 points. The weights are a judgement call
 * and have not been back-tested.
 */
import type { SlipPick } from "./slip.js";

export interface Check {
  name: string;
  /** What this evidence alone suggests (0-1), or null when it cannot say. */
  chance: number | null;
  detail: string;
}

type Outcome = "won" | "lost" | "void";

/** Would the pick have won on this score (current home team first)? Null when the market cannot be read. */
export function settle(pick: SlipPick, h: number, a: number): Outcome | null {
  const market = pick.market.toLowerCase().trim();
  const choice = pick.pick.toLowerCase().trim();
  const specifier = pick.specifier ?? "";
  if (/corner|card|booking|half|team|&|1st|2nd|minute|handicap/.test(market) || specifier.includes("hcp")) return null;
  const result = (won: boolean): Outcome => (won ? "won" : "lost");
  const winner = h > a ? "home" : h < a ? "away" : "draw";
  if (market.startsWith("over/under")) {
    const line = Number(/(?:^|\|)total=(\d+(?:\.\d+)?)/.exec(specifier)?.[1] ?? NaN);
    const side = choice.startsWith("over") ? 1 : choice.startsWith("under") ? -1 : 0;
    if (!side || !Number.isFinite(line)) return null;
    return h + a === line ? "void" : result((h + a - line) * side > 0);
  }
  if (market.startsWith("gg/ng")) {
    if (choice !== "yes" && choice !== "no") return null;
    return result((h > 0 && a > 0) === (choice === "yes"));
  }
  const sides = choice.split(/\s+or\s+/);
  if (!sides.every((s) => s === "home" || s === "draw" || s === "away")) return null;
  if (market === "1x2" && sides.length === 1) return result(sides[0] === winner);
  if (market.startsWith("double chance") && sides.length === 2) return result(sides.includes(winner));
  if (market.startsWith("draw no bet") && sides.length === 1 && choice !== "draw") return winner === "draw" ? "void" : result(choice === winner);
  return null;
}

interface Past {
  home: number;
  homeGoals: number;
  awayGoals: number;
}

/** Finished games with a readable score, newest first. */
function played(matches: unknown, limit: number, since = 0): Past[] {
  return (Array.isArray(matches) ? [...matches] : [])
    .sort((a: any, b: any) => String(b.date).localeCompare(String(a.date)))
    .flatMap((m: any) => {
      const s = /^\s*(\d+)\s*-\s*(\d+)\s*$/.exec(String(m?.state?.score?.current ?? ""));
      if (!s || (since && !(Date.parse(m.date) >= since))) return [];
      return [{ home: Number(m.homeTeam?.id), homeGoals: Number(s[1]), awayGoals: Number(s[2]) }];
    })
    .slice(0, limit);
}

/** Scoreline from one team's side, placed in the slot it has in this fixture. */
function replay(pick: SlipPick, g: Past, teamId: number, isHome: boolean): Outcome | null {
  const [own, other] = g.home === teamId ? [g.homeGoals, g.awayGoals] : [g.awayGoals, g.homeGoals];
  return isHome ? settle(pick, own, other) : settle(pick, other, own);
}

interface Goals {
  played: number | null;
  scored: number | null;
  conceded: number | null;
}

/** Poisson scorelines from both teams' season averages. */
function seasonChance(pick: SlipPick, home: Goals, away: Goals): number | null {
  if ((home.played ?? 0) < 5 || (away.played ?? 0) < 5) return null;
  if (home.scored == null || home.conceded == null || away.scored == null || away.conceded == null) return null;
  const poisson = (mean: number) => {
    let p = Math.exp(-mean);
    return Array.from({ length: 11 }, (_, k) => (k ? (p *= mean / k) : p));
  };
  const hs = poisson((home.scored + away.conceded) / 2);
  const as = poisson((away.scored + home.conceded) / 2);
  let won = 0;
  let lost = 0;
  hs.forEach((ph, h) =>
    as.forEach((pa, a) => {
      const r = settle(pick, h, a);
      if (r === "won") won += ph * pa;
      if (r === "lost") lost += ph * pa;
    }),
  );
  return won + lost > 0 ? won / (won + lost) : null;
}

export interface Evidence {
  homeId: number;
  awayId: number;
  home: Goals | null;
  away: Goals | null;
  homeLast: unknown;
  awayLast: unknown;
  /** Raw head-to-head list, or null when it could not be fetched. */
  h2h: unknown;
}

export function verifyPick(pick: SlipPick, price: number | null, ev: Evidence | null, now = Date.now()) {
  const fail = (reason: string, checks: Check[] = []) => ({ verified: false, chance: null, checks, reason });
  if (pick.sport !== "Football") return fail("Only football can be checked.");
  if (settle(pick, 1, 0) === null) return fail("This market cannot be checked against past scores.");
  if (price == null) return fail("SportyBet gave no price.");
  if (!ev) return fail("No team stats found for this match.");

  let total = price * 6;
  let weight = 6;
  const checks: Check[] = [];
  const add = (name: string, chance: number | null, w: number, detail: string) => {
    checks.push({ name, chance, detail });
    if (chance != null) {
      total += chance * w;
      weight += w;
    }
  };
  // Small samples are pulled towards the price so 3 from 3 does not read as certain.
  const rate = (results: (Outcome | null)[]) => {
    const settled = results.filter((r) => r === "won" || r === "lost");
    const won = settled.filter((r) => r === "won").length;
    return { n: settled.length, won, chance: (won + 2 * price) / (settled.length + 2) };
  };

  const season = ev.home && ev.away ? seasonChance(pick, ev.home, ev.away) : null;
  add("Season goals", season, 2, season == null ? "Not enough season data" : "Based on goals scored and conceded");

  const h = played(ev.homeLast, 5).map((g) => replay(pick, g, ev.homeId, true));
  const a = played(ev.awayLast, 5).map((g) => replay(pick, g, ev.awayId, false));
  const form = rate([...h, ...a]);
  const hasForm = rate(h).n >= 3 && rate(a).n >= 3;
  add("Recent games", hasForm ? form.chance : null, (form.n / 10) * 2, hasForm ? `Would have won in ${form.won} of ${form.n}` : "Not enough recent games");

  if (ev.h2h == null) {
    add("Head to head", null, 0, "Could not be fetched");
    return fail("Head-to-head could not be checked.", checks);
  }
  const meet = rate(played(ev.h2h, 6, now - 5 * 365 * 86_400_000).map((g) => replay(pick, g, ev.homeId, true)));
  add("Head to head", meet.n >= 3 ? meet.chance : null, (meet.n / 6) * 1.5, meet.n ? `Would have won in ${meet.won} of ${meet.n} meetings${meet.n < 3 ? " (too few to count)" : ""}` : "No meetings in the last 5 years");

  if (season == null && !hasForm) return fail("Not enough past results to confirm the price.", checks);
  const blended = Math.min(price + 0.12, Math.max(price - 0.12, total / weight));
  return { verified: true, chance: Math.min(0.97, Math.max(0.01, blended)), checks, reason: "" };
}

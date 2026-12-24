/** Daily "3 odds": verified football picks between two dates, combined to about 3.00. */
import { analysePicks, type AnalysedPick } from "./analysis.js";
import type { SportyBetClient } from "./client.js";
import { isRemote, readJson, writeJson } from "./cache.js";
import type { SlipPick } from "./slip.js";
import type { SportyBetFixture } from "./types.js";
import { dateWindow, type Window } from "./window.js";

const MATCHES_TO_CHECK = 12; // about 4 stats requests each

export function candidates(fixtures: SportyBetFixture[], tzOffsetMinutes: number, window: Pick<Window, "start" | "end">): SlipPick[] {
  const matches = fixtures
    .filter((f) => f.startTimeMs >= window.start && f.startTimeMs < window.end)
    .filter((f) => !/\bsrl\b|simulated|virtual/i.test(`${f.category} ${f.league} ${f.homeTeam}`))
    .map((f) => {
      const local = new Date(f.startTimeMs + tzOffsetMinutes * 60_000).toISOString();
      const picks: SlipPick[] = f.markets
        .filter((m) => m.status === 0)
        .flatMap((m) =>
          m.outcomes
            .filter((o) => o.isActive && o.odds >= 1.2 && o.odds <= 1.8)
            .map((o) => ({
              key: `${f.eventId}|${m.marketId}|${m.specifier ?? ""}|${o.outcomeId}`,
              eventId: f.eventId, marketId: m.marketId, specifier: m.specifier, outcomeId: o.outcomeId,
              date: local.slice(0, 10), kickoff: local.slice(11, 16), sport: "Football",
              league: `${f.category} - ${f.league}`, home: f.homeTeam, away: f.awayTeam,
              market: m.marketName, pick: o.outcomeName, odds: o.odds, chance: o.probability || null,
              startTimeMs: f.startTimeMs, open: true, status: "Open",
            })),
        );
      // Bigger leagues list more markets and are more likely to have stats.
      return { picks, depth: f.markets.length };
    })
    .filter((m) => m.picks.length);
  return matches.sort((a, b) => b.depth - a.depth).slice(0, MATCHES_TO_CHECK).flatMap((m) => m.picks);
}

/** The likeliest set of 2-5 verified picks, one per match, with total odds of 2.7-3.4. */
export function bestCombination<T extends { eventId: string; odds: number | null; chance: number | null; verified: boolean; verdict: string }>(picks: T[]) {
  const byMatch = new Map<string, T[]>();
  for (const p of picks) {
    if (!p.verified || p.verdict === "remove" || !p.odds || p.chance == null) continue;
    byMatch.set(p.eventId, [...(byMatch.get(p.eventId) ?? []), p]);
  }
  const groups = [...byMatch.values()];
  let best: { legs: T[]; odds: number; chance: number } | null = null;
  const walk = (from: number, legs: T[], odds: number, chance: number) => {
    if (legs.length >= 2 && odds >= 2.7 && odds <= 3.4 && (!best || chance > best.chance)) best = { legs, odds, chance };
    if (legs.length === 5) return;
    for (let i = from; i < groups.length; i++) {
      for (const p of groups[i]!) if (odds * p.odds! <= 3.4) walk(i + 1, [...legs, p], odds * p.odds!, chance * p.chance!);
    }
  };
  walk(0, [], 1, 1);
  return best as { legs: T[]; odds: number; chance: number } | null;
}

let saved: { day: string; body: Awaited<ReturnType<typeof build>> } | null = null;

async function build(client: SportyBetClient, tzOffsetMinutes: number, now: number, window: Window) {
  const fixtures = await client.getFixtures({ marketIds: ["1", "10", "18", "29"], timelineHours: window.timelineHours, maxPages: 20 });
  const { analysed, problem } = await analysePicks(client, candidates(fixtures, tzOffsetMinutes, window), now);
  const best = bestCombination<AnalysedPick>(analysed);
  let bookingCode = "";
  if (best) {
    try {
      bookingCode = String((await client.createShare(best.legs.map(({ eventId, marketId, specifier, outcomeId }) => ({ eventId, marketId, specifier, outcomeId })))).shareCode);
    } catch {
      // The picks still stand; only the code is missing.
    }
  }
  const note = best
    ? ""
    : `There are not enough matches from ${window.from} to ${window.to} for a verified 3-odds slip.${problem ? ` Stats stopped: ${problem}.` : " Not enough picks passed the checks."}`;
  return { success: true, legs: best?.legs ?? [], totalOdds: best?.odds ?? null, chance: best?.chance ?? null, bookingCode, note };
}

export async function dailyOdds(client: SportyBetClient, tzOffsetMinutes: number, from = "", to = "", now = Date.now()) {
  const window = dateWindow(from, to, tzOffsetMinutes, now);
  const day = `${new Date(now + tzOffsetMinutes * 60_000).toISOString().slice(0, 10)}|${window.from}|${window.to}`;
  // One slip per day and date range, until its first match kicks off.
  if (!saved && isRemote()) saved = await readJson("daily-slip.json");
  if (saved?.day === day && saved.body.legs.every((l) => l.startTimeMs > now)) return saved.body;
  const body = await build(client, tzOffsetMinutes, now, window);
  if (body.legs.length) {
    saved = { day, body };
    if (isRemote()) await writeJson("daily-slip.json", saved);
  }
  return body;
}

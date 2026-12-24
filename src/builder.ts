/** Build a slip for the odds and time window the user asks for. Never places a bet. */
import { reviewLegs } from "./ai.js";
import { analysePicks, type AnalysedPick } from "./analysis.js";
import type { SportyBetClient } from "./client.js";
import { bestSlip } from "./combine.js";
import { chosenOptions, optionFor } from "./pickOptions.js";
import type { SlipPick } from "./slip.js";
import { dateWindow } from "./window.js";

type Ready = AnalysedPick & { odds: number; chance: number };

export async function buildSlip(client: SportyBetClient, target: number, from: string, to: string, tz: number, now = Date.now(), wanted: readonly string[] = []) {
  if (!(target >= 1.2 && target <= 1000)) throw new Error("Odds must be between 1.2 and 1000.");
  const window = dateWindow(from, to, tz, now);
  const range = `from ${window.from} to ${window.to}`;
  const options = chosenOptions(wanted);
  const keys = new Set<string>(options.map((o) => o.key));
  const fixtures = await client.getFixtures({ marketIds: [...new Set(options.map((o) => o.marketId))], timelineHours: window.timelineHours, maxPages: 20 });
  const matches = fixtures
    .filter((f) => f.startTimeMs >= window.start && f.startTimeMs < window.end)
    .filter((f) => !/\bsrl\b|simulated|virtual/i.test(`${f.category} ${f.league} ${f.homeTeam}`))
    .sort((a, b) => b.markets.length - a.markets.length) // bigger leagues first
    .slice(0, 40);
  const found = new Set<string>();
  const picks: SlipPick[] = matches.flatMap((f) => {
    const local = new Date(f.startTimeMs + tz * 60_000).toISOString();
    return f.markets.filter((m) => m.status === 0).flatMap((m) =>
      m.outcomes.filter((o) => {
        const option = optionFor(m.marketId, o.outcomeName);
        if (!option || !keys.has(option.key) || !o.isActive) return false;
        found.add(option.key);
        // HT and away prices often sit above 2, so the ceiling leaves room for them.
        return o.odds >= 1.15 && o.odds <= 3.5;
      }).map((o) => ({
        key: `${f.eventId}|${m.marketId}|${m.specifier ?? ""}|${o.outcomeId}`,
        eventId: f.eventId, marketId: m.marketId, specifier: m.specifier, outcomeId: o.outcomeId,
        date: local.slice(0, 10), kickoff: local.slice(11, 16), sport: "Football",
        league: `${f.category} - ${f.league}`, home: f.homeTeam, away: f.awayTeam,
        market: m.marketName, pick: o.outcomeName, odds: o.odds, chance: o.probability || null,
        startTimeMs: f.startTimeMs, open: true, status: "Open",
      })));
  });
  const missing = options.filter((o) => !found.has(o.key)).map((o) => o.label);
  const missingNote = missing.length ? `No open odds found for: ${missing.join(", ")}.` : "";
  const price = new Map(picks.map((p) => [p.key, p.chance ?? 0.94 / p.odds!]));
  const { analysed, problem } = await analysePicks(client, picks, now);
  // Stats can veto a pick. Unchecked picks stay, but at a discount, and are labelled.
  let pool = analysed
    .filter((p) => !(p.verified && p.verdict === "remove"))
    .map((p) => ({ ...p, odds: p.odds!, chance: p.verified && p.chance != null ? p.chance : price.get(p.key)! * 0.97 })) as Ready[];

  const useAi = !!process.env.GEMINI_API_KEY?.trim();
  const reviewed = new Set<string>();
  const rejected: { match: string; pick: string; reason: string }[] = [];
  let aiNote = useAi ? "" : "AI check off: add GEMINI_API_KEY to your environment variables.";
  let legs = bestSlip(pool, target);
  // Start no new AI round after 150s, so the request stays under the host's 300s limit.
  const aiStart = Date.now();
  for (let round = 0; useAi && legs && round < 3 && Date.now() - aiStart < 150_000; round++) {
    const fresh = legs.filter((l) => !reviewed.has(l.key));
    if (!fresh.length) break;
    try {
      const no = await reviewLegs(fresh);
      for (const l of fresh) {
        reviewed.add(l.key);
        if (no.has(l.key)) rejected.push({ match: `${l.home} vs ${l.away}`, pick: `${l.market}: ${l.pick}`, reason: no.get(l.key)! });
      }
      pool = pool.filter((p) => !no.has(p.key));
      legs = bestSlip(pool, target);
    } catch (err) {
      aiNote = `AI check skipped: ${err instanceof Error ? err.message : String(err)}.`;
      break;
    }
  }

  const base = { target, from: window.from, to: window.to, matchesFound: matches.length, rejected };
  if (!legs) {
    return { ...base, success: false, legs: [], totalOdds: null, chance: null, bookingCode: "",
      message: `There are not enough matches ${range} to reach ${target} odds.${rejected.length ? " Some picks were rejected by the AI check." : ""}${missingNote ? ` ${missingNote}` : ""}` };
  }
  let bookingCode = "";
  try {
    const share = await client.createShare(legs.map(({ eventId, marketId, specifier, outcomeId }) => ({ eventId, marketId, specifier, outcomeId })));
    if (!share.unavailableOutcomes?.length) bookingCode = String(share.shareCode);
  } catch {
    // The picks still stand; only the code is missing.
  }
  const unchecked = legs.filter((l) => !l.verified).length;
  const unreviewed = useAi ? legs.filter((l) => !reviewed.has(l.key)).length : 0;
  return {
    ...base, success: true, bookingCode,
    legs: legs.map((l) => ({ match: `${l.home} vs ${l.away}`, league: l.league, kickoff: `${l.date} ${l.kickoff}`, pick: `${l.market}: ${l.pick}`, odds: l.odds, chance: l.chance, statsChecked: l.verified, aiChecked: reviewed.has(l.key) })),
    totalOdds: Math.round(legs.reduce((a, l) => a * l.odds, 1) * 100) / 100,
    chance: legs.reduce((a, l) => a * l.chance, 1),
    message: [unchecked ? `${unchecked} of ${legs.length} legs have no stats check${problem ? ` (${problem})` : ""}.` : "",
      unreviewed ? `${unreviewed} legs were not AI checked.` : "", aiNote, missingNote, bookingCode ? "" : "No booking code: refresh and try again.", "Estimate only, no slip is guaranteed."].filter(Boolean).join(" "),
  };
}

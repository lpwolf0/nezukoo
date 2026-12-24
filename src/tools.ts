/**
 * MCP tool handlers. Each returns a CallToolResult-shaped object.
 * All responses are normalized JSON — never raw SportyBet payloads.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { SportyBetClient } from "./client.js";
import {
  BASKETBALL_SPORT_ID,
  DEFAULT_BASKETBALL_MARKET_IDS,
  fixtureToRow,
  rowsToCsv,
  toTable,
} from "./basketball.js";
import { loadRecentForm } from "./history.js";
import { drawLeagues, fixtureToFootballRow, toFootballTable } from "./football.js";
import { loadDrawHistory } from "./drawHistory.js";
import { resolveBasketballMarketIds } from "./basketballMarkets.js";
import type { SportyBetFixture, SportyBetSelection } from "./types.js";
import { calcCombinedOdds, OddsError } from "./odds.js";
import { validateSelections } from "./validation.js";
import { logger } from "./logger.js";
import { DEFAULT_MARKET_IDS } from "./marketCatalogue.js";

export interface ToolResult {
  content: { type: "text"; text: string }[];
  isError?: boolean;
  [key: string]: unknown;
}

const HOUR_MS = 3_600_000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_LIMIT = 500;

export function ok(data: unknown): ToolResult {
  return { content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
}

export function fail(code: string, message: string, action?: string): ToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify({ success: false, error: { code, message, action } }, null, 2) }],
    isError: true,
  };
}

function clampLimit(limit: number | undefined, fallback = 50): number {
  const n = Math.floor(limit ?? fallback);
  return Math.min(Math.max(n, 1), MAX_LIMIT);
}

/** Day bounds in the configured timezone offset (default West Africa Time, UTC+1). */
function dayBounds(date: string, tzOffsetMinutes: number): { start: number; end: number } | null {
  if (!DATE_RE.test(date)) return null;
  const [y, m, d] = date.split("-").map(Number);
  const utcStart = Date.UTC(y!, m! - 1, d!);
  return {
    start: utcStart - tzOffsetMinutes * 60_000,
    end: utcStart - tzOffsetMinutes * 60_000 + 24 * HOUR_MS,
  };
}

/** Start of the first day to end of the last day (WAT), or an error result. */
function rangeBounds(
  from: string,
  to: string | undefined,
  tz: number,
  maxDays: number,
): { start: number; end: number; to: string; label: string } | { error: ToolResult } {
  const last = to || from;
  const a = dayBounds(from, tz);
  const b = dayBounds(last, tz);
  if (!a) return { error: fail("BAD_DATE", `"${from}" is not a valid date.`, "Use YYYY-MM-DD (West Africa Time).") };
  if (!b) return { error: fail("BAD_DATE", `"${last}" is not a valid date.`, "Use YYYY-MM-DD (West Africa Time).") };
  if (b.start < a.start) return { error: fail("BAD_RANGE", `The stop date ${last} is before the start date ${from}.`, "Pick a stop date on or after the start date.") };
  const days = Math.round((b.end - a.start) / (24 * HOUR_MS));
  if (days > maxDays) {
    return { error: fail("BAD_RANGE", `${days} days is too many at once.`, `Pick at most ${maxDays} days at a time. A bigger range means many more requests to SportyBet, which then rate-limits this server.`) };
  }
  return { start: a.start, end: b.end, to: last, label: last === from ? from : `${from} to ${last}` };
}

function timelineForDate(date: string | undefined, tzOffsetMinutes: number, now = Date.now()): number {
  if (!date) return 168;
  const bounds = dayBounds(date, tzOffsetMinutes);
  if (!bounds) return 168;
  const hours = Math.ceil((bounds.end - now) / HOUR_MS);
  return Math.min(Math.max(hours, 12), 720);
}

function fixtureProjection(f: SportyBetFixture) {
  return {
    eventId: f.eventId,
    league: f.league,
    leagueId: f.leagueId,
    category: f.category,
    homeTeam: f.homeTeam,
    awayTeam: f.awayTeam,
    startTime: f.startTime,
    matchStatus: f.matchStatus,
    marketCount: f.markets.length,
  };
}

export async function sportybetGetFixtures(
  client: SportyBetClient,
  args: { date?: string; league?: string; limit?: number },
  cfgTzOffsetMinutes: number,
): Promise<ToolResult> {
  const limit = clampLimit(args.limit);
  const timeline = timelineForDate(args.date, cfgTzOffsetMinutes);
  const fixtures = await client.getFixtures({ timelineHours: timeline, maxPages: Math.ceil(limit / 100) + 1 });

  let filtered = fixtures;
  const bounds = args.date ? dayBounds(args.date, cfgTzOffsetMinutes) : null;
  if (bounds) {
    filtered = filtered.filter((f) => f.startTimeMs >= bounds!.start && f.startTimeMs < bounds!.end);
  }
  if (args.league) {
    const q = args.league.toLowerCase();
    filtered = filtered.filter(
      (f) => f.league.toLowerCase().includes(q) || f.category.toLowerCase().includes(q),
    );
  }

  const result = {
    success: true,
    fetchedAt: new Date().toISOString(),
    date: args.date ?? null,
    league: args.league ?? null,
    count: Math.min(filtered.length, limit),
    fixtures: filtered.slice(0, limit).map(fixtureProjection),
  };
  logger.info({ tool: "sportybet_get_fixtures", success: true, count: result.count });
  return ok(result);
}

export async function sportybetGetMarkets(
  client: SportyBetClient,
  args: { eventId: string },
): Promise<ToolResult> {
  const fixture = await client.findEvent(args.eventId, DEFAULT_MARKET_IDS);
  if (!fixture) {
    return fail(
      "EVENT_NOT_FOUND",
      `Event ${args.eventId} was not found in SportyBet's upcoming list.`,
      "Refresh the fixtures; the event may have started or been removed.",
    );
  }
  const result = {
    success: true,
    fetchedAt: new Date().toISOString(),
    eventId: fixture.eventId,
    event: `${fixture.homeTeam} vs ${fixture.awayTeam}`,
    league: fixture.league,
    startTime: fixture.startTime,
    markets: fixture.markets.map((m) => ({
      marketId: m.marketId,
      marketName: m.marketName,
      specifier: m.specifier,
      status: m.status,
      lastOddsChangeTime: m.lastOddsChangeTime ?? null,
      outcomes: m.outcomes.map((o) => ({
        outcomeId: o.outcomeId,
        outcomeName: o.outcomeName,
        odds: o.odds,
        isActive: o.isActive,
      })),
    })),
  };
  logger.info({ tool: "sportybet_get_markets", success: true, eventId: args.eventId, markets: result.markets.length });
  return ok(result);
}

export async function sportybetGetOdds(
  client: SportyBetClient,
  args: { eventIds: string[] },
): Promise<ToolResult> {
  const ids = [...new Set(args.eventIds.slice(0, 50))];
  if (!ids.length) return fail("NO_EVENT_IDS", "Provide at least one eventId.", "Call sportybet_get_fixtures first.");
  const fixtures = await client.getFixtures();
  const byId = new Map(fixtures.map((f) => [f.eventId, f]));
  const found = ids.filter((id) => byId.has(id)).map((id) => byId.get(id)!);
  const missing = ids.filter((id) => !byId.has(id));

  const timestamp = new Date().toISOString();
  const oddsLines = found.flatMap((f) =>
    f.markets.flatMap((m) =>
      m.outcomes
        .filter((o) => Number.isFinite(o.odds) && o.odds > 0)
        .map((o) => ({
          eventId: f.eventId,
          event: `${f.homeTeam} vs ${f.awayTeam}`,
          league: f.league,
          startTime: f.startTime,
          marketId: m.marketId,
          market: m.marketName,
          specifier: m.specifier,
          outcomeId: o.outcomeId,
          outcome: o.outcomeName,
          odds: o.odds,
        })),
    ),
  );

  const result = {
    success: true,
    fetchedAt: timestamp,
    oddsTimestamp: timestamp,
    count: oddsLines.length,
    odds: oddsLines,
    missingEvents: missing,
    note: "Odds change frequently. Treat every value as a snapshot taken at oddsTimestamp.",
  };
  logger.info({ tool: "sportybet_get_odds", success: true, events: found.length, lines: oddsLines.length });
  return ok(result);
}

export async function sportybetSearchFixtures(
  client: SportyBetClient,
  args: { query: string; date?: string; limit?: number },
  cfgTzOffsetMinutes: number,
): Promise<ToolResult> {
  const limit = clampLimit(args.limit);
  const query = args.query.trim().toLowerCase();
  if (!query) return fail("EMPTY_QUERY", "Provide a search query.", "Search by team name, league, or country.");
  const timeline = timelineForDate(args.date, cfgTzOffsetMinutes);
  const fixtures = await client.getFixtures({ timelineHours: timeline });

  const bounds = args.date ? dayBounds(args.date, cfgTzOffsetMinutes) : null;
  const matches = fixtures
    .filter((f) => {
      if (bounds && (f.startTimeMs < bounds!.start || f.startTimeMs >= bounds!.end)) return false;
      const haystack = `${f.homeTeam} ${f.awayTeam} ${f.league} ${f.category}`.toLowerCase();
      return haystack.includes(query);
    })
    .slice(0, limit);

  const result = {
    success: true,
    fetchedAt: new Date().toISOString(),
    query: args.query,
    date: args.date ?? null,
    count: matches.length,
    fixtures: matches.map(fixtureProjection),
  };
  logger.info({ tool: "sportybet_search_fixtures", success: true, query: args.query, count: matches.length });
  return ok(result);
}

export function sportybetCalculateCombinedOdds(args: { selections: { odds: number }[] }): ToolResult {
  const odds = args.selections.map((s) => s.odds);
  try {
    const combined = calcCombinedOdds(odds);
    const result = {
      success: true,
      combinedOdds: combined,
      selectionCount: odds.length,
      note: "Combined odds are decimal odds multiplied together. This is not a probability estimate and does not guarantee any payout.",
    };
    logger.info({ tool: "sportybet_calculate_combined_odds", success: true, count: odds.length });
    return ok(result);
  } catch (err) {
    if (err instanceof OddsError) return fail("INVALID_ODDS", err.message, "Provide finite positive decimal odds for every selection.");
    throw err;
  }
}

export async function sportybetBookBet(
  client: SportyBetClient,
  args: { selections: SportyBetSelection[] },
): Promise<ToolResult> {
  const selections = args.selections;
  if (!selections.length) {
    return fail("EMPTY_SELECTION", "No selections provided.", "Provide at least one selection with eventId, marketId and outcomeId.");
  }
  if (selections.length > 20) {
    return fail("TOO_MANY_SELECTIONS", "Maximum 20 selections per betslip.", "Reduce the number of selections.");
  }

  const marketIds = [...new Set([...selections.map((s) => s.marketId), ...DEFAULT_MARKET_IDS])];
  const fixtures = await client.getFixtures({ marketIds, maxPages: 20 });

  const validation = validateSelections(selections, fixtures);
  if (!validation.valid) {
    const detail = validation.results
      .map((r, i) => ({
        selection: i + 1,
        eventId: r.selection.eventId,
        problems: r.errors,
      }))
      .filter((d) => d.problems.length);
    logger.warn({ tool: "sportybet_book_bet", success: false, errorCode: "VALIDATION_FAILED", problems: validation.errors.length });
    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(
            {
              success: false,
              error: {
                code: "VALIDATION_FAILED",
                message: `${validation.errors.length} validation problem(s) found. Booking was NOT created.`,
                action: "Refresh the odds and rebuild the selection.",
                details: detail,
              },
            },
            null,
            2,
          ),
        },
      ],
      isError: true,
    };
  }

  const resolved = validation.results.map((r) => ({
    selection: r.selection,
    event: r.event!,
    market: r.market!,
    outcome: r.outcome!,
  }));

  const booking = await client.createBooking(selections);

  const liveOdds = booking.legs.map((l) => l.outcome.odds).filter((o) => Number.isFinite(o) && o > 0);
  const combined = liveOdds.length === booking.legs.length ? calcCombinedOdds(liveOdds) : null;

  const priceMoved = validation.warnings
    .map((w) => w)
    .filter((w) => w.startsWith("Odds for"));
  const dropped = (booking.unavailableOutcomes ?? []).length;

  const result = {
    success: true,
    bookingCode: booking.shareCode,
    shareURL: booking.shareURL,
    selectionCount: booking.legs.length,
    combinedOdds: combined,
    expiresAt: booking.expiresAt,
    betType: booking.betType ?? "Multiple",
    message: "Betslip prepared. No wager was placed.",
    warnings: [...validation.warnings, ...(dropped ? [`${dropped} selection(s) were unavailable and excluded from the code.`] : [])],
    legs: booking.legs.map((l) => ({
      eventId: l.eventId,
      event: `${l.homeTeam} vs ${l.awayTeam}`,
      startTime: l.startTime,
      market: l.market.marketName,
      marketId: l.market.marketId,
      specifier: l.market.specifier,
      outcome: l.outcome.outcomeName,
      outcomeId: l.outcome.outcomeId,
      odds: l.outcome.odds,
    })),
  };
  logger.info({ tool: "sportybet_book_bet", success: true, bookingCode: booking.shareCode, legs: booking.legs.length });
  return ok(result);
}

export async function sportybetGetBookingStatus(
  client: SportyBetClient,
  args: { bookingCode: string },
): Promise<ToolResult> {
  const booking = await client.getBooking(args.bookingCode);
  const result = {
    success: true,
    bookingCode: booking.shareCode,
    shareURL: booking.shareURL,
    expiresAt: booking.expiresAt,
    betType: booking.betType ?? "Multiple",
    selectionCount: booking.legs.length,
    status: "prepared",
    note: "This booking code was prepared but never staked. Checking it does not place or modify any wager.",
    legs: booking.legs.map((l) => ({
      eventId: l.eventId,
      event: `${l.homeTeam} vs ${l.awayTeam}`,
      startTime: l.startTime,
      matchStatus: l.matchStatus,
      market: l.market.marketName,
      outcome: l.outcome.outcomeName,
      odds: l.outcome.odds,
    })),
  };
  logger.info({ tool: "sportybet_get_booking_status", success: true, bookingCode: args.bookingCode });
  return ok(result);
}
/** Where CSV exports are written. Override with SPORTYBET_EXPORT_DIR. */
function exportDir(): string {
  return process.env.SPORTYBET_EXPORT_DIR?.trim() || join(homedir(), "sportybet-exports");
}

function basketballMarketIds(): string[] {
  const env = process.env.SPORTYBET_BASKETBALL_MARKET_IDS?.split(",").map((x) => x.trim()).filter(Boolean);
  return env?.length ? env : DEFAULT_BASKETBALL_MARKET_IDS;
}

export async function sportybetBasketballTotals(
  client: SportyBetClient,
  args: { date: string; dateTo?: string; league?: string; includeCsv?: boolean; includeRows?: boolean; saveToDisk?: boolean },
  cfgTzOffsetMinutes: number,
): Promise<ToolResult> {
  const bounds = rangeBounds(args.date, args.dateTo, cfgTzOffsetMinutes, 7);
  if ("error" in bounds) return bounds.error;

  const timeline = timelineForDate(bounds.to, cfgTzOffsetMinutes);
  const markets = await resolveBasketballMarketIds(client, basketballMarketIds());
  const fixtures = await client.getFixtures({
    sportId: BASKETBALL_SPORT_ID,
    marketIds: markets.ids,
    timelineHours: timeline,
    maxPages: 20,
  });

  let day = fixtures.filter((f) => f.startTimeMs >= bounds.start && f.startTimeMs < bounds.end);
  if (args.league) {
    const q = args.league.toLowerCase();
    day = day.filter((f) => f.league.toLowerCase().includes(q) || f.category.toLowerCase().includes(q));
  }

  if (!day.length) {
    return fail(
      "NO_FIXTURES",
      `SportyBet returned no upcoming basketball matches for ${bounds.label}${args.league ? ` matching "${args.league}"` : ""}.`,
      "Matches that have already started are not listed. Try a later date or clear the league filter.",
    );
  }

  // Every match is listed; a match without a market just has blank cells.
  const rows = day.map(fixtureToRow);
  const withTotals = rows.filter((r) => r.ft.highest || r.ht.highest).length;
  if (!withTotals) {
    return fail(
      "NO_TOTALS_FOUND",
      `Found ${day.length} basketball fixture(s) on ${bounds.label} but none with a recognisable FT/HT total market.`,
      "Check SPORTYBET_BASKETBALL_MARKET_IDS (expected 225,18,68 plus the quarter ids from npm run discover:basketball).",
    );
  }

  const history = await loadRecentForm(
    rows.flatMap((r) => [
      { name: r.homeTeam, country: r.category },
      { name: r.awayTeam, country: r.category },
    ]),
  );
  const csv = rowsToCsv(rows, cfgTzOffsetMinutes, history.forms);
  const shouldSave = args.saveToDisk ?? process.env.SPORTYBET_SAVE_CSV !== "false";
  let savedTo: string | null = null;
  let saveError: string | null = null;
  if (shouldSave) {
    const dir = exportDir();
    try {
      mkdirSync(dir, { recursive: true });
      savedTo = join(dir, `basketball_${args.date}${bounds.to === args.date ? "" : "_" + bounds.to}.csv`);
      writeFileSync(savedTo, "\uFEFF" + csv, "utf8");
    } catch (err) {
      savedTo = null;
      saveError = err instanceof Error ? err.message : String(err);
    }
  }
  const base = process.env.PUBLIC_BASE_URL?.trim().replace(/\/+$/, "");
  const q = new URLSearchParams({ date: args.date });
  if (bounds.to !== args.date) q.set("to", bounds.to);
  if (args.league) q.set("league", args.league);
  if (process.env.MCP_AUTH_TOKEN) q.set("token", process.env.MCP_AUTH_TOKEN);
  const downloadUrl = base ? `${base}/basketball.csv?${q.toString()}` : null;

  const result = {
    success: true,
    fetchedAt: new Date().toISOString(),
    date: args.date,
    dateTo: bounds.to,
    quarterNote: markets.quarterNote,
    fixturesOnDate: rows.length,
    fixturesWithTotals: withTotals,
    fixturesWithoutHtLine: rows.filter((r) => !r.ht.highest).length,
    ...(args.includeRows === false ? {} : { fixtures: toTable(rows, cfgTzOffsetMinutes, history.forms) }),
    historyNote: history.note,
    ...staleNote(client),
    csvPath: savedTo,
    downloadUrl,
    csvSaveError: saveError,
    ...(args.includeCsv || (saveError && !downloadUrl) ? { csv } : {}),
    note: "Odds are snapshots and change quickly. Data only — nothing is staked.",
  };
  logger.info({ tool: "sportybet_basketball_totals", success: true, fixtures: rows.length });
  return ok(result);
}

/** Present when SportyBet rate-limited us and saved data was reused. */
function staleNote(client: SportyBetClient): { staleNote?: string } {
  const s = client.lastStaleSeconds;
  if (!s) return {};
  const age = s >= 120 ? `${Math.round(s / 60)} minutes` : `${s} seconds`;
  return { staleNote: `SportyBet is rate-limiting this server, so these odds are about ${age} old. Wait a few minutes, then fetch once.` };
}

/** Football fixtures on one day, filtered by league/country text. Shared by the two football tools. */
async function footballDay(client: SportyBetClient, args: { date: string; dateTo?: string; league?: string }, tz: number) {
  const bounds = rangeBounds(args.date, args.dateTo, tz, 4);
  if ("error" in bounds) return { error: bounds.error };
  const fixtures = await client.getFixtures({ timelineHours: timelineForDate(bounds.to, tz), maxPages: 20 });
  let day = fixtures.filter((f) => f.startTimeMs >= bounds.start && f.startTimeMs < bounds.end);
  if (args.league) {
    const q = args.league.toLowerCase();
    day = day.filter((f) => f.league.toLowerCase().includes(q) || f.category.toLowerCase().includes(q));
  }
  if (!day.length) {
    return {
      error: fail(
        "NO_FIXTURES",
        `SportyBet returned no upcoming football matches for ${bounds.label}${args.league ? ` matching "${args.league}"` : ""}.`,
        "Matches that have already started are not listed. Try a later date or clear the league filter.",
      ),
    };
  }
  return { rows: day.map(fixtureToFootballRow), to: bounds.to };
}

export async function sportybetFootballPicks(
  client: SportyBetClient,
  args: { date: string; dateTo?: string; league?: string },
  tz: number,
): Promise<ToolResult> {
  const day = await footballDay(client, args, tz);
  if (day.error) return day.error;
  const result = {
    success: true,
    fetchedAt: new Date().toISOString(),
    date: args.date,
    dateTo: day.to,
    matches: day.rows.length,
    fixtures: toFootballTable(day.rows, tz),
    ...staleNote(client),
    note: "Odds are snapshots and change quickly. Data only — nothing is staked.",
  };
  logger.info({ tool: "sportybet_football_picks", success: true, matches: day.rows.length });
  return ok(result);
}

export async function sportybetDrawLeagues(
  client: SportyBetClient,
  args: { date: string; dateTo?: string; league?: string },
  tz: number,
): Promise<ToolResult> {
  const day = await footballDay(client, args, tz);
  if (day.error) return day.error;
  const history = await loadDrawHistory();
  const leagues = drawLeagues(day.rows, (c, l) => history.index.lookup(c, l), 10, tz);
  const result = {
    success: true,
    fetchedAt: new Date().toISOString(),
    date: args.date,
    dateTo: day.to,
    matches: day.rows.length,
    leagues,
    historyNote: history.note,
    ...staleNote(client),
    note: "Draw odds include the bookmaker margin. Past draw rate = share of finished normal-time games that ended level. Data only — nothing is staked.",
  };
  logger.info({ tool: "sportybet_draw_leagues", success: true, leagues: leagues.length });
  return ok(result);
}

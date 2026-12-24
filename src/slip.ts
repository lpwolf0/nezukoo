/**
 * "Edit a booking code": list every pick inside a code, then create a new code
 * from the picks the user keeps. Uses only the read and share (non-staking)
 * calls of SportyBetClient.
 *
 * The kept picks are not checked against the upcoming fixtures list: a code can
 * hold any sport, and SportyBet's own reply already says what is still open.
 */
import { SportyBetError, type SportyBetClient } from "./client.js";
import { toNumber } from "./normalizers.js";
import type { RawBookingData, RawBookingLeg, RawBookingLegMarket, RawOutcome } from "./rawTypes.js";
import type { SportyBetSelection } from "./types.js";

export interface SlipPick {
  /** Identifies the pick inside a code: event, market, line and outcome. */
  key: string;
  eventId: string;
  marketId: string;
  specifier: string | null;
  outcomeId: string;
  date: string;
  kickoff: string;
  sport: string;
  league: string;
  home: string;
  away: string;
  market: string;
  pick: string;
  odds: number | null;
  /** SportyBet's own chance for this pick (0-1), when it sends one. */
  chance: number | null;
  startTimeMs: number;
  /** False when SportyBet will not take this pick any more. */
  open: boolean;
  status: string;
}

const keyOf = (s: SportyBetSelection) => `${s.eventId}|${s.marketId}|${s.specifier ?? ""}|${s.outcomeId}`;

/** The picks a code holds. `ticket.selections` is the full list; `outcomes` carries the names and odds. */
function selectionsOf(data: RawBookingData): SportyBetSelection[] {
  const listed = data.ticket?.selections ?? [];
  const all: SportyBetSelection[] = listed.length
    ? listed.map((s) => ({ eventId: s.eventId, marketId: String(s.marketId), specifier: s.specifier || null, outcomeId: String(s.outcomeId) }))
    : (data.outcomes ?? []).flatMap((e) =>
        (e.markets ?? []).flatMap((m) =>
          (m.outcomes ?? []).map((o) => ({ eventId: String(e.eventId), marketId: String(m.id), specifier: m.specifier || null, outcomeId: String(o.id) })),
        ),
      );
  return [...new Map(all.map((s) => [keyOf(s), s])).values()];
}

function findDetail(data: RawBookingData, s: SportyBetSelection) {
  let event: RawBookingLeg | undefined;
  let market: RawBookingLegMarket | undefined;
  let outcome: RawOutcome | undefined;
  for (const e of data.outcomes ?? []) {
    if (e.eventId !== s.eventId) continue;
    event ??= e;
    for (const m of e.markets ?? []) {
      if (String(m.id) !== s.marketId || (m.specifier || null) !== (s.specifier ?? null)) continue;
      const o = (m.outcomes ?? []).find((x) => String(x.id) === s.outcomeId);
      if (o) return { event: e, market: m, outcome: o };
      market = m;
    }
  }
  return { event, market, outcome };
}

const MAX_CODES = 5;

/** Reads one code, or several separated by commas, as a single slip. */
export async function fetchSlip(client: SportyBetClient, input: string): Promise<RawBookingData> {
  const codes = [...new Set(input.split(",").map((c) => c.trim().toUpperCase()).filter(Boolean))];
  if (codes.length > MAX_CODES) {
    throw new SportyBetError("TOO_MANY_CODES", `${codes.length} codes is too many at once.`, `Use at most ${MAX_CODES}.`);
  }
  if (codes.length <= 1) return client.getBookingData(codes[0] ?? "");
  const all: RawBookingData[] = [];
  for (const code of codes) all.push(await client.getBookingData(code));
  return {
    shareCode: all.map((d) => d.shareCode).join(", "),
    ticket: { selections: all.flatMap(selectionsOf).map((s) => ({ ...s, specifier: s.specifier ?? undefined })) },
    outcomes: all.flatMap((d) => d.outcomes ?? []),
  };
}

export function slipPicks(data: RawBookingData, tzOffsetMinutes: number, now = Date.now()): SlipPick[] {
  return selectionsOf(data).map((s) => {
    const { event, market, outcome } = findDetail(data, s);
    const start = toNumber(event?.estimateStartTime);
    const local = start > 0 ? new Date(start + tzOffsetMinutes * 60_000).toISOString() : "";
    const odds = toNumber(outcome?.odds);
    const matchStatus = event?.matchStatus ?? "";

    let status = "Open";
    if (!event || !market || !outcome) status = "No longer available";
    else if ((matchStatus && matchStatus !== "Not start") || (start > 0 && start <= now)) {
      status = matchStatus && matchStatus !== "Not start" ? `Started or finished (${matchStatus})` : "Started or finished";
    } else if ((market.status ?? 0) !== 0 || (outcome.isActive ?? 1) !== 1) status = "Suspended or closed";

    return {
      key: keyOf(s),
      eventId: s.eventId,
      marketId: s.marketId,
      specifier: s.specifier ?? null,
      outcomeId: s.outcomeId,
      date: local.slice(0, 10),
      kickoff: local.slice(11, 16),
      sport: event?.sport?.name ?? "",
      league: [event?.sport?.category?.name, event?.sport?.category?.tournament?.name].filter(Boolean).join(" - "),
      home: event?.homeTeamName ?? "",
      away: event?.awayTeamName ?? "",
      market: market?.desc || market?.name || `Market ${s.marketId}`,
      pick: outcome?.desc ?? `Outcome ${s.outcomeId}`,
      odds: odds > 0 ? odds : null,
      chance: toNumber(outcome?.probability) > 0 ? toNumber(outcome?.probability) : null,
      startTimeMs: start > 0 ? start : 0,
      open: status === "Open",
      status,
    };
  });
}

export async function loadSlip(client: SportyBetClient, code: string, tzOffsetMinutes: number) {
  const data = await fetchSlip(client, code);
  return { success: true, bookingCode: String(data.shareCode), picks: slipPicks(data, tzOffsetMinutes) };
}

export async function rebookSlip(client: SportyBetClient, code: string, keep: string[], tzOffsetMinutes: number) {
  if (!keep.length) {
    throw new SportyBetError("EMPTY_SELECTION", "No picks are ticked.", "Keep at least one pick.");
  }
  // Read the code again so matches that kicked off since it was loaded are caught.
  const current = slipPicks(await fetchSlip(client, code), tzOffsetMinutes);
  const byKey = new Map(current.map((p) => [p.key, p]));
  const wanted = [...new Set(keep)];
  const closed = wanted.filter((k) => !byKey.get(k)?.open);
  if (closed.length) {
    const names = closed.map((k) => {
      const p = byKey.get(k);
      return p?.home ? `${p.home} vs ${p.away}` : "a pick that is not in this code";
    });
    throw new SportyBetError("PICKS_CLOSED", `Closed since you loaded the code: ${names.join(", ")}.`, "Press Start over and analyse the code again. No new code was created.");
  }

  const kept = wanted.map((k) => byKey.get(k)!);
  const data = await client.createShare(kept.map(({ eventId, marketId, specifier, outcomeId }) => ({ eventId, marketId, specifier, outcomeId })));

  const picks = slipPicks(data, tzOffsetMinutes);
  const inNewCode = new Set(picks.map((p) => p.key));
  const missing = kept.filter((p) => !inNewCode.has(p.key));
  const warnings = missing.map((p) => `SportyBet left out ${p.home} vs ${p.away} (${p.market}: ${p.pick}).`);
  if (!missing.length && data.unavailableOutcomes?.length) {
    warnings.push(`SportyBet reports ${data.unavailableOutcomes.length} unavailable pick(s). Check the code before using it.`);
  }
  const priced = picks.filter((p) => p.odds != null);
  const totalOdds = picks.length && priced.length === picks.length ? priced.reduce((t, p) => t * p.odds!, 1) : null;

  return {
    success: true,
    bookingCode: String(data.shareCode),
    shareURL: String(data.shareURL ?? ""),
    selectionCount: picks.length,
    totalOdds,
    warnings,
  };
}

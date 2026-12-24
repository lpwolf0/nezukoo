/**
 * Basketball totals (point lines) — pure helpers, no network.
 *
 * SportyBet lists several alternative "Over/Under" lines per match. For each
 * match we report the HIGHEST and LOWEST line, for the first half (HT) and for
 * full time (FT) and each quarter (Q1-Q4, where listed), each with its Over odds.
 *
 * Markets are classified by NAME and specifier (`total=167.5`).
 */
import type { Form } from "./history.js";
import type { SportyBetFixture, SportyBetMarket } from "./types.js";

export const BASKETBALL_SPORT_ID = "sr:sport:2";

/** Request-side hints: which market ids to ask the endpoint for. Override via env. */
export const DEFAULT_BASKETBALL_MARKET_IDS = ["225", "18", "68"];

// Anchored on purpose: team totals are named after the team ("Maccabi Tel-Aviv
// Over/Under ..."), so only exact game-total names are accepted.
//   FT: "Over/Under", "Over/Under (incl. overtime)", optionally followed by the line
//   HT: "1st Half - Over/Under" (any case), optionally followed by the line
const FT_NAME_RE = /^\s*over\s*\/?\s*under(\s*\(\s*incl\.?\s*overtime\s*\))?(\s+\d+(\.\d+)?)?\s*$/i;
// Quarter totals: "1st quarter - Over/Under" (also "Quarter 1 - ..."). Team totals carry a team name, so they do not match.
const Q_WORDS: Record<string, number> = { "1st": 1, first: 1, "2nd": 2, second: 2, "3rd": 3, third: 3, "4th": 4, fourth: 4 };
const Q_NAME_RE = /^\s*(?:(1st|2nd|3rd|4th|first|second|third|fourth)\s*quarter|quarter\s*([1-4]))\s*-?\s*(?:over\s*\/?\s*under|totals?)(\s+\d+(\.\d+)?)?\s*$/i;
// "Lowest scoring quarter - Over/Under": the total points of the match's lowest-scoring quarter.
const LSQ_NAME_RE = /^\s*lowest\s*scoring\s*quarter\s*-?\s*(?:over\s*\/?\s*under|totals?)(\s+\d+(\.\d+)?)?\s*$/i;
const HT_NAME_RE = /^\s*(1st|first)\s*half\s*-?\s*over\s*\/?\s*under(\s+\d+(\.\d+)?)?\s*$/i;
/** FT market preferred when present: total points including overtime. */
const PREFERRED_FT_MARKET_ID = "225";

export interface TotalLine {
  line: number;
  overOdds: number | null;
  underOdds: number | null;
  marketId: string;
  marketName: string;
}

export interface BasketballRow {
  eventId: string;
  league: string;
  category: string;
  homeTeam: string;
  awayTeam: string;
  startTime: string;
  ht: LineRange;
  ft: LineRange;
  /** Lowest scoring quarter Over/Under lines, only where SportyBet lists the market. */
  lsq: LineRange;
  /** Quarter totals, only for matches where SportyBet lists them. */
  q: Record<Quarter, LineRange>;
}

export type Quarter = "q1" | "q2" | "q3" | "q4";
export const QUARTERS: Quarter[] = ["q1", "q2", "q3", "q4"];

export interface LineRange {
  highest: TotalLine | null;
  lowest: TotalLine | null;
  /** Every line between the two, lowest first. */
  others: TotalLine[];
}

export type Period = "ft" | "ht" | "lsq" | Quarter;

export function parseTotalSpecifier(specifier: string | null | undefined): number | null {
  const m = /total=(\d+(?:\.\d+)?)/.exec(specifier ?? "");
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

/** Which period a market belongs to, or null if it is not a plain game/half total. */
export function classifyTotalMarket(market: SportyBetMarket): Period | null {
  if (parseTotalSpecifier(market.specifier) === null) return null;
  const name = market.marketName ?? "";
  if (LSQ_NAME_RE.test(name)) return "lsq";
  const q = Q_NAME_RE.exec(name);
  if (q) {
    const n = q[2] ? Number(q[2]) : Q_WORDS[q[1]!.toLowerCase()]!;
    return `q${n}` as Quarter;
  }
  if (HT_NAME_RE.test(name)) return "ht";
  if (FT_NAME_RE.test(name)) return "ft";
  return null;
}

function toTotalLine(market: SportyBetMarket): TotalLine | null {
  const line = parseTotalSpecifier(market.specifier);
  if (line === null) return null;
  const pick = (id: string, re: RegExp): number | null => {
    const o = market.outcomes.find((x) => x.isActive && (x.outcomeId === id || re.test(x.outcomeName)));
    return o && Number.isFinite(o.odds) && o.odds > 0 ? o.odds : null;
  };
  const overOdds = pick("12", /^over/i);
  const underOdds = pick("13", /^under/i);
  if (overOdds === null && underOdds === null) return null;
  return { line, overOdds, underOdds, marketId: market.marketId, marketName: market.marketName };
}

/** Highest, lowest and in-between lines that currently have an Over price. */
export function lineRange(lines: TotalLine[]): LineRange {
  const priced = lines.filter((l) => l.overOdds !== null).sort((a, b) => a.line - b.line);
  return { highest: priced[priced.length - 1] ?? null, lowest: priced[0] ?? null, others: priced.slice(1, -1) };
}

export function fixtureToRow(f: SportyBetFixture): BasketballRow {
  const byPeriod: Record<Period, TotalLine[]> = { ft: [], ht: [], lsq: [], q1: [], q2: [], q3: [], q4: [] };
  for (const m of f.markets) {
    const period = classifyTotalMarket(m);
    const line = period ? toTotalLine(m) : null;
    if (period && line) byPeriod[period].push(line);
  }
  // Use the incl.-overtime market when the match has it; never mix it with the plain one.
  const preferred = byPeriod.ft.filter((l) => l.marketId === PREFERRED_FT_MARKET_ID && l.overOdds !== null);
  return {
    eventId: f.eventId,
    league: f.league,
    category: f.category,
    homeTeam: f.homeTeam,
    awayTeam: f.awayTeam,
    startTime: f.startTime,
    ht: lineRange(byPeriod.ht),
    ft: lineRange(preferred.length ? preferred : byPeriod.ft),
    lsq: lineRange(byPeriod.lsq),
    q: { q1: lineRange(byPeriod.q1), q2: lineRange(byPeriod.q2), q3: lineRange(byPeriod.q3), q4: lineRange(byPeriod.q4) },
  };
}

export const CSV_HEADER: string[] = [
  "S/N",
  "DATE",
  "KICKOFF TIME",
  "LEAGUE",
  "HOME",
  "AWAY",
  "HOME GAMES",
  "HOME AVG SCORED",
  "HOME AVG CONCEDED",
  "HOME AVG FT TOTAL",
  "HOME AVG HT TOTAL",
  "HOME LAST SCORES",
  "HOME AVG Q1 TOTAL",
  "HOME AVG Q2 TOTAL",
  "HOME AVG Q3 TOTAL",
  "HOME AVG Q4 TOTAL",
  "HOME LOWEST FT TOTAL",
  "HOME LOWEST HT TOTAL",
  "HOME LOWEST Q1 TOTAL",
  "HOME LOWEST Q2 TOTAL",
  "HOME LOWEST Q3 TOTAL",
  "HOME LOWEST Q4 TOTAL",
  "HOME AVG LOWEST-QTR TOTAL",
  "HOME LOWEST-QTR MIN",
  "HOME LOWEST-QTR LAST",
  "AWAY GAMES",
  "AWAY AVG SCORED",
  "AWAY AVG CONCEDED",
  "AWAY AVG FT TOTAL",
  "AWAY AVG HT TOTAL",
  "AWAY LAST SCORES",
  "AWAY AVG Q1 TOTAL",
  "AWAY AVG Q2 TOTAL",
  "AWAY AVG Q3 TOTAL",
  "AWAY AVG Q4 TOTAL",
  "AWAY LOWEST FT TOTAL",
  "AWAY LOWEST HT TOTAL",
  "AWAY LOWEST Q1 TOTAL",
  "AWAY LOWEST Q2 TOTAL",
  "AWAY LOWEST Q3 TOTAL",
  "AWAY LOWEST Q4 TOTAL",
  "AWAY AVG LOWEST-QTR TOTAL",
  "AWAY LOWEST-QTR MIN",
  "AWAY LOWEST-QTR LAST",
  "HT HIGHEST",
  "HT HIGHEST ODDS",
  "HT LOWEST",
  "HT LOWEST ODDS",
  "HT OTHER LINES",
  "FT HIGHEST",
  "FT HIGHEST ODDS",
  "FT LOWEST",
  "FT LOWEST ODDS",
  "FT OTHER LINES",
  "LSQ HIGHEST",
  "LSQ HIGHEST ODDS",
  "LSQ LOWEST",
  "LSQ LOWEST ODDS",
  "LSQ OTHER LINES",
  ...QUARTERS.flatMap((q) => {
    const n = q.toUpperCase();
    return [`${n} HIGHEST`, `${n} HIGHEST ODDS`, `${n} LOWEST`, `${n} LOWEST ODDS`, `${n} OTHER LINES`];
  }),
];

function csvCell(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return "";
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function watParts(iso: string, tzOffsetMinutes: number): { date: string; time: string } {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return { date: "", time: "" };
  const local = new Date(ms + tzOffsetMinutes * 60_000).toISOString();
  return { date: local.slice(0, 10), time: local.slice(11, 16) };
}

/** "150.5@1.25 | 151.5@1.32": line @ Over odds. */
function listLines(lines: TotalLine[]): string {
  return lines.map((l) => `${l.line}@${l.overOdds!.toFixed(2)}`).join(" | ");
}

function quarterColumns(r: BasketballRow) {
  const out: Record<string, number | string | null> = {};
  for (const q of QUARTERS) {
    const x = r.q[q];
    out[`${q}High`] = x.highest?.line ?? null;
    out[`${q}HighOdds`] = x.highest?.overOdds ?? null;
    out[`${q}Low`] = x.lowest?.line ?? null;
    out[`${q}LowOdds`] = x.lowest?.overOdds ?? null;
    out[`${q}Others`] = listLines(x.others);
  }
  return out;
}

function formColumns<P extends "home" | "away">(side: P, f: Form | undefined) {
  return {
    [`${side}Games`]: f?.games ?? null,
    [`${side}Scored`]: f?.avgScored ?? null,
    [`${side}Conceded`]: f?.avgConceded ?? null,
    [`${side}Total`]: f?.avgTotal ?? null,
    [`${side}HtTotal`]: f?.avgHtTotal ?? null,
    [`${side}Scores`]: f?.scores ?? "",
    [`${side}AvgQ1`]: f?.avgQ[0] ?? null,
    [`${side}AvgQ2`]: f?.avgQ[1] ?? null,
    [`${side}AvgQ3`]: f?.avgQ[2] ?? null,
    [`${side}AvgQ4`]: f?.avgQ[3] ?? null,
    [`${side}LowFt`]: f?.lowest.ft ?? null,
    [`${side}LowHt`]: f?.lowest.ht ?? null,
    [`${side}LowQ1`]: f?.lowest.q[0] ?? null,
    [`${side}LowQ2`]: f?.lowest.q[1] ?? null,
    [`${side}LowQ3`]: f?.lowest.q[2] ?? null,
    [`${side}LowQ4`]: f?.lowest.q[3] ?? null,
    [`${side}LsqAvg`]: f?.lsq.avg ?? null,
    [`${side}LsqMin`]: f?.lsq.min ?? null,
    [`${side}LsqLast`]: f?.lsq.last ?? "",
  };
}

export type TableRow = ReturnType<typeof toTable>[number];

/** One flat row per match, in kickoff order. Shared by the web page, CSV and MCP tool. */
export function toTable(rows: BasketballRow[], tzOffsetMinutes: number, forms: Map<string, Form> = new Map()) {
  const sorted = [...rows].sort(
    (a, b) =>
      a.startTime.localeCompare(b.startTime) ||
      a.league.localeCompare(b.league) ||
      a.homeTeam.localeCompare(b.homeTeam),
  );
  return sorted.map((r, i) => {
    const { date, time } = watParts(r.startTime, tzOffsetMinutes);
    return {
      sn: i + 1,
      date,
      kickoff: time,
      league: r.league,
      home: r.homeTeam,
      away: r.awayTeam,
      ...formColumns("home", forms.get(r.homeTeam)),
      ...formColumns("away", forms.get(r.awayTeam)),
      htHigh: r.ht.highest?.line ?? null,
      htHighOdds: r.ht.highest?.overOdds ?? null,
      htLow: r.ht.lowest?.line ?? null,
      htLowOdds: r.ht.lowest?.overOdds ?? null,
      htOthers: listLines(r.ht.others),
      ftHigh: r.ft.highest?.line ?? null,
      ftHighOdds: r.ft.highest?.overOdds ?? null,
      ftLow: r.ft.lowest?.line ?? null,
      ftLowOdds: r.ft.lowest?.overOdds ?? null,
      ftOthers: listLines(r.ft.others),
      lsqHigh: r.lsq.highest?.line ?? null,
      lsqHighOdds: r.lsq.highest?.overOdds ?? null,
      lsqLow: r.lsq.lowest?.line ?? null,
      lsqLowOdds: r.lsq.lowest?.overOdds ?? null,
      lsqOthers: listLines(r.lsq.others),
      ...quarterColumns(r),
    };
  });
}

export function rowsToCsv(rows: BasketballRow[], tzOffsetMinutes: number, forms?: Map<string, Form>): string {
  // Object key order in toTable() matches CSV_HEADER.
  const lines = toTable(rows, tzOffsetMinutes, forms).map((r) => Object.values(r).map(csvCell).join(","));
  return [CSV_HEADER.join(","), ...lines].join("\n") + "\n";
}

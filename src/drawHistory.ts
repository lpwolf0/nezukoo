/**
 * Past draw rate per league, from Highlightly's football API (own key needed).
 *
 * Same quota strategy as history.ts: one request per page of a whole day's
 * games, newest day first, finished days kept on disk so later runs only add
 * the days still missing.
 */
import { readJson, writeJson } from "./cache.js";
import { homedir } from "node:os";
import { join } from "node:path";
import type { PastDraws } from "./football.js";

/** [country, league, 1 if it ended level after normal time, else 0] */
export type PastGame = [string, string, 0 | 1];

const PAGE = 100;
const DAY_MS = 86_400_000;
const FRESH_MS = 3 * 3_600_000;

/** Finished games decided in normal time only (extra time / penalties are skipped). */
export function parsePastGames(data: unknown): PastGame[] {
  const out: PastGame[] = [];
  for (const m of Array.isArray(data) ? (data as any[]) : []) {
    const desc = String(m?.state?.description ?? "");
    if (!/finish|ended|full/i.test(desc) || /penalt|extra|aet/i.test(desc)) continue;
    const s = /^\s*(\d+)\s*-\s*(\d+)\s*$/.exec(String(m?.state?.score?.current ?? ""));
    const league = m?.league?.name;
    const country = m?.country?.name;
    if (!s || !league || !country) continue;
    out.push([String(country), String(league), s[1] === s[2] ? 1 : 0]);
  }
  return out;
}

const ALIASES: Record<string, string> = { usa: "unitedstates", us: "unitedstates", uk: "england" };
const condense = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "");
const country = (s: string) => ALIASES[condense(s)] ?? condense(s);
/** Women / youth / reserve markers must be identical on both sides. */
function squad(s: string): string {
  const w = s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().split(/[^a-z0-9]+/);
  return w.filter((x) => /^(w|women|womens|u\d\d|youth|reserves|ii|b)$/.test(x)).map((x) => (/^women/.test(x) ? "w" : x)).sort().join(" ");
}
const leagueCore = (s: string) => condense(s.replace(/\b(women'?s?|w|u\d\d|youth|reserves)\b/gi, ""));

export class DrawIndex {
  private readonly tally = new Map<string, PastDraws & { country: string; league: string }>();

  add(games: PastGame[]): void {
    for (const [c, l, d] of games) {
      const k = `${country(c)}|${condense(l)}|${squad(l)}`;
      const t = this.tally.get(k) ?? { games: 0, draws: 0, country: c, league: l };
      t.games++;
      t.draws += d;
      this.tally.set(k, t);
    }
  }

  /** Same country, same squad type, league name equal or one containing the other (unique), else null. */
  lookup(cat: string, league: string): PastDraws | null {
    const c = country(cat);
    const sq = squad(league);
    const core = leagueCore(league);
    if (!core) return null;
    const mine = [...this.tally.entries()].filter(([k]) => k.startsWith(`${c}|`) && k.endsWith(`|${sq}`));
    const exact = mine.filter(([, t]) => leagueCore(t.league) === core);
    const near = exact.length
      ? exact
      : mine.filter(([, t]) => {
          const o = leagueCore(t.league);
          return o.length >= 5 && core.length >= 5 && (o.includes(core) || core.includes(o));
        });
    if (near.length === 0) return null;
    // Several same-named hits (e.g. two tiers) cannot be told apart: do not guess.
    if (exact.length > 1 || (!exact.length && near.length > 1)) return null;
    const t = near[0]![1];
    return { games: t.games, draws: t.draws };
  }
}

export interface DrawHistory {
  index: DrawIndex;
  note: string;
}

export async function loadDrawHistory(now = Date.now()): Promise<DrawHistory> {
  const index = new DrawIndex();
  const key = process.env.HIGHLIGHTLY_API_KEY?.trim();
  if (!key) return { index, note: "Past draw rates are off: add HIGHLIGHTLY_API_KEY to .env." };

  const base = process.env.HIGHLIGHTLY_FOOTBALL_BASE_URL?.trim() || "https://soccer.highlightly.net";
  const days = Number(process.env.DRAW_DAYS) || 30;
  const dir = join(process.env.SPORTYBET_EXPORT_DIR?.trim() || join(homedir(), "sportybet-exports"), "history");
  let budget = Number(process.env.HIGHLIGHTLY_MAX_REQUESTS) || 90;
  let problem = "";
  let covered = 0;
  let total = 0;

  async function fetchDay(date: string): Promise<PastGame[]> {
    const all: PastGame[] = [];
    for (let offset = 0; ; offset += PAGE) {
      if (budget-- <= 0) throw new Error("request limit for this run reached");
      const res = await fetch(`${base}/matches?date=${date}&limit=${PAGE}&offset=${offset}`, {
        headers: { "x-rapidapi-key": key! },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) throw new Error(res.status === 429 ? "daily free limit reached" : `Highlightly returned HTTP ${res.status}`);
      const body = (await res.json()) as { data?: unknown[]; pagination?: { totalCount?: number } };
      all.push(...parsePastGames(body.data));
      if (!body.data?.length || offset + PAGE >= (body.pagination?.totalCount ?? 0)) return all;
    }
  }

  // Yesterday backwards: today's games are not finished yet.
  for (let back = 1; back <= days; back++) {
    const date = new Date(now - back * DAY_MS).toISOString().slice(0, 10);
    const file = join(dir, `football_${date}.json`);
    let saved: { at: number; games: PastGame[] } | null = null;
    try {
      saved = await readJson(file);
    } catch {
      saved = null;
    }
    const final = saved && saved.at - Date.parse(date) >= 2 * DAY_MS;
    let day = saved && (final || now - saved.at < FRESH_MS) ? saved.games : null;
    if (!day && !problem) {
      try {
        day = await fetchDay(date);
        try {
          await writeJson(file, { at: now, games: day });
        } catch {
          // The cache only saves quota; carry on without it.
        }
      } catch (err) {
        problem = err instanceof Error ? err.message : String(err);
      }
    }
    day ??= saved?.games ?? null;
    if (!day) continue;
    covered++;
    total += day.length;
    index.add(day);
  }
  const note =
    `Past draw rates use ${total} finished games from ${covered} of the last ${days} days.` +
    (covered < days ? " Fetch again later to fill in the missing days." : "") +
    (problem ? ` Stopped early: ${problem}.` : "");
  return { index, note };
}

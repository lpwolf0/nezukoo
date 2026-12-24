/**
 * Recent team scoring from Highlightly (https://highlightly.net/basketball-api/).
 * SportyBet's feed has no past results, so this needs the user's own API key.
 *
 * Quota: the free plan allows 100 requests a day. So instead of asking once per
 * team, we ask for ALL games on each past day, newest first, and keep finished
 * days on disk. Later runs only need the newest few days.
 */
import { readJson, writeJson } from "./cache.js";
import { homedir } from "node:os";
import { join } from "node:path";

export interface Game {
  date: string;
  homeId: number;
  home: string;
  awayId: number;
  away: string;
  country: string;
  homePts: number;
  awayPts: number;
  /** Combined first-half points (q1 + q2), when quarters are reported. */
  htTotal: number | null;
  /** Combined points in each quarter (home + away), null when not reported. Absent in old cache files. */
  q?: (number | null)[];
}

export interface Form {
  games: number;
  avgScored: number;
  avgConceded: number;
  avgTotal: number;
  avgHtTotal: number | null;
  /** Average combined points per quarter Q1-Q4. */
  avgQ: (number | null)[];
  /** Lowest combined total seen in these games: full time, first half and each quarter. */
  lowest: { ft: number; ht: number | null; q: (number | null)[] };
  /**
   * Total points of the lowest-scoring quarter in each game (the "Lowest scoring
   * quarter" market). Only games with all four quarters reported count.
   */
  lsq: { avg: number | null; min: number | null; max: number | null; last: string };
  /** Newest first, "team-opponent". */
  scores: string;
}

const GAMES_WANTED = 10;
const PAGE = 100;
const DAY_MS = 86_400_000;
const FRESH_MS = 3 * 3_600_000; // how long a still-changing day is reused

function score(s: unknown): [number, number] | null {
  const m = /^\s*(\d+)\s*-\s*(\d+)\s*$/.exec(String(s ?? ""));
  return m ? [Number(m[1]), Number(m[2])] : null;
}

/** Finished games only; anything unreadable is skipped. */
export function parseGames(data: unknown): Game[] {
  const out: Game[] = [];
  for (const m of Array.isArray(data) ? (data as any[]) : []) {
    const final = score(m?.state?.score?.current);
    if (!final || !/finish|ended|after over/i.test(String(m?.state?.description ?? ""))) continue;
    if (!m.homeTeam?.name || !m.awayTeam?.name) continue;
    const q1 = score(m.state.score.q1);
    const q2 = score(m.state.score.q2);
    const quarters = [1, 2, 3, 4].map((n) => {
      const s = score(m.state.score[`q${n}`]);
      return s ? s[0] + s[1] : null;
    });
    out.push({
      date: String(m.date ?? ""),
      homeId: Number(m.homeTeam.id),
      home: String(m.homeTeam.name),
      awayId: Number(m.awayTeam.id),
      away: String(m.awayTeam.name),
      country: String(m.country?.name ?? ""),
      homePts: final[0],
      awayPts: final[1],
      htTotal: q1 && q2 ? q1[0] + q1[1] + q2[0] + q2[1] : null,
      q: quarters,
    });
  }
  return out;
}

// Club prefixes/suffixes that one source writes and the other drops.
const FILLER = new Set(["bc", "bk", "kk", "cb", "sc", "fc", "club", "basket", "basketball"]);

/** Name words plus a squad marker (women / youth / reserves must match exactly). */
export function teamKey(name: string): { words: string[]; squad: string } {
  const raw = name.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ");
  const isSquad = (w: string) => /^(w|women|ii|b|u\d\d|reserves)$/.test(w);
  const squad = raw.filter(isSquad).map((w) => (w === "women" ? "w" : w)).sort().join(" ");
  const words = raw.filter((w) => !isSquad(w) && !FILLER.has(w));
  return { words, squad };
}

/**
 * The one team id that matches a SportyBet name, or null. Exact words win, then
 * "one name contains the other". Ambiguity returns null rather than a guess.
 */
export function findTeam(name: string, country: string, games: Game[]): number | null {
  const want = teamKey(name);
  if (!want.words.length) return null;
  const exact = new Map<number, string>();
  const partial = new Map<number, string>();
  for (const g of games) {
    for (const [id, n] of [[g.homeId, g.home], [g.awayId, g.away]] as const) {
      const have = teamKey(n);
      if (have.squad !== want.squad || !have.words.length) continue;
      const [short, long] = have.words.length < want.words.length ? [have.words, want.words] : [want.words, have.words];
      if (!short.every((w) => long.includes(w))) continue;
      (short.length === long.length ? exact : partial).set(id, g.country);
    }
  }
  const found = exact.size ? exact : partial;
  if (found.size === 1) return [...found.keys()][0]!;
  const sameCountry = [...found].filter(([, c]) => c.toLowerCase() === country.toLowerCase());
  return sameCountry.length === 1 ? sameCountry[0]![0] : null;
}

export function formFor(id: number, games: Game[]): Form | null {
  const last = games
    .filter((g) => g.homeId === id || g.awayId === id)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, GAMES_WANTED);
  if (!last.length) return null;
  const pts = last.map((g) => (g.homeId === id ? [g.homePts, g.awayPts] : [g.awayPts, g.homePts]) as [number, number]);
  const avg = (xs: number[]) => Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10;
  const ht = last.flatMap((g) => (g.htTotal === null ? [] : [g.htTotal]));
  const perQuarter = [0, 1, 2, 3].map((i) => last.flatMap((g) => (g.q?.[i] == null ? [] : [g.q[i]!])));
  const lsqValues = last.flatMap((g) =>
    g.q && g.q.length === 4 && g.q.every((x) => x !== null) ? [Math.min(...(g.q as number[]))] : [],
  );
  return {
    games: last.length,
    avgScored: avg(pts.map((p) => p[0])),
    avgConceded: avg(pts.map((p) => p[1])),
    avgTotal: avg(pts.map((p) => p[0] + p[1])),
    avgHtTotal: ht.length ? avg(ht) : null,
    avgQ: perQuarter.map((xs) => (xs.length ? avg(xs) : null)),
    lowest: {
      ft: Math.min(...pts.map((p) => p[0] + p[1])),
      ht: ht.length ? Math.min(...ht) : null,
      q: perQuarter.map((xs) => (xs.length ? Math.min(...xs) : null)),
    },
    lsq: {
      avg: lsqValues.length ? avg(lsqValues) : null,
      min: lsqValues.length ? Math.min(...lsqValues) : null,
      max: lsqValues.length ? Math.max(...lsqValues) : null,
      last: lsqValues.join(", "),
    },
    scores: pts.map((p) => `${p[0]}-${p[1]}`).join(" | "),
  };
}

export interface TeamRef {
  name: string;
  country: string;
}

export interface History {
  forms: Map<string, Form>;
  note: string;
}

export async function loadRecentForm(teams: TeamRef[], now = Date.now()): Promise<History> {
  const key = process.env.HIGHLIGHTLY_API_KEY?.trim();
  const forms = new Map<string, Form>();
  if (!key) return { forms, note: "Recent scores are off: add HIGHLIGHTLY_API_KEY to .env." };

  const base = process.env.HIGHLIGHTLY_BASE_URL?.trim() || "https://basketball.highlightly.net";
  const days = Number(process.env.RECENT_DAYS) || 35;
  const dir = join(process.env.SPORTYBET_EXPORT_DIR?.trim() || join(homedir(), "sportybet-exports"), "history");
  let budget = Number(process.env.HIGHLIGHTLY_MAX_REQUESTS) || 90;
  let problem = "";
  let scanned = 0;
  const games: Game[] = [];

  async function fetchDay(date: string): Promise<Game[]> {
    const all: Game[] = [];
    for (let offset = 0; ; offset += PAGE) {
      if (budget-- <= 0) throw new Error("request limit for this run reached");
      const res = await fetch(`${base}/matches?date=${date}&limit=${PAGE}&offset=${offset}`, {
        headers: { "x-rapidapi-key": key! },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) throw new Error(res.status === 429 ? "daily free limit reached" : `Highlightly returned HTTP ${res.status}`);
      const body = (await res.json()) as { data?: unknown[]; pagination?: { totalCount?: number } };
      all.push(...parseGames(body.data));
      if (!body.data?.length || offset + PAGE >= (body.pagination?.totalCount ?? 0)) return all;
    }
  }

  for (let back = 0; back < days; back++) {
    const date = new Date(now - back * DAY_MS).toISOString().slice(0, 10);
    const file = join(dir, `${date}.json`);
    let saved: { v?: number; at: number; games: Game[] } | null = null;
    try {
      saved = await readJson(file);
      // Files from before quarter stats lack quarter data: fetch those days again.
      if (saved?.v !== 2) saved = null;
    } catch {
      saved = null;
    }
    // A day is final once it was fetched two or more days after it.
    const final = saved && saved.at - Date.parse(date) >= 2 * DAY_MS;
    let day = saved && (final || now - saved.at < FRESH_MS) ? saved.games : null;
    if (!day && !problem) {
      try {
        day = await fetchDay(date);
        try {
          await writeJson(file, { v: 2, at: now, games: day });
        } catch {
          // Cache is only a quota saver; carry on without it.
        }
      } catch (err) {
        problem = err instanceof Error ? err.message : String(err);
      }
    }
    day ??= saved?.games ?? null;
    if (!day) continue;
    scanned++;
    games.push(...day);
    // Stop early once every team already has enough games.
    const done = teams.every((t) => {
      const id = findTeam(t.name, t.country, games);
      return id !== null && (formFor(id, games)?.games ?? 0) >= GAMES_WANTED;
    });
    if (done) break;
  }

  for (const t of teams) {
    const id = findTeam(t.name, t.country, games);
    const form = id === null ? null : formFor(id, games);
    if (form) forms.set(t.name, form);
  }
  const wanted = new Set(teams.map((t) => t.name)).size;
  const note =
    `Recent scores found for ${forms.size} of ${wanted} teams (${scanned} days checked).` +
    (problem ? ` Stopped early: ${problem}.` : "");
  return { forms, note };
}

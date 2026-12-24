/**
 * Finds SportyBet's basketball quarter-total and "Lowest scoring quarter" market ids by itself.
 *
 * The ids are not documented, so on the first basketball fetch we ask SportyBet
 * for candidate ids in small batches (big requests make it answer 504), keep the
 * ones whose market NAME is a quarter total, and remember the answer. Set
 * SPORTYBET_BASKETBALL_QUARTER_MARKET_IDS to skip the scan.
 */
import { readJson, writeJson } from "./cache.js";
import { homedir } from "node:os";
import { join } from "node:path";
import { SportyBetError, type SportyBetClient } from "./client.js";
import { BASKETBALL_SPORT_ID, classifyTotalMarket } from "./basketball.js";
import { logger } from "./logger.js";

const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => String(a + i));
// Known quarter markets (handicap 303, odd/even 304) sit in the 300s; older numbering is in the 230s.
const CANDIDATES = [...range(76, 100), ...range(235, 262), ...range(300, 380)];
const BATCH = 6;
const FOUND_KEEP_MS = 24 * 3_600_000;
const EMPTY_KEEP_MS = 60 * 60_000;

export interface QuarterScan {
  /** Ids of quarter totals (1st-4th) and of "Lowest scoring quarter" Over/Under. */
  quarterIds: string[];
  /** Which kinds were found: "q" quarter totals, "lsq" lowest scoring quarter. */
  kinds?: string[];
  /** Quarter markets SportyBet offers that are not totals, e.g. "303 handicap". */
  otherQuarterMarkets: string[];
  at: number;
}

let memory: QuarterScan | null = null;

/** For tests. */
export function resetQuarterScan(): void {
  memory = null;
}

function cacheFile(): string {
  return join(process.env.SPORTYBET_EXPORT_DIR?.trim() || join(homedir(), "sportybet-exports"), "basketball-quarter-ids.json");
}

function fresh(s: QuarterScan | null): s is QuarterScan {
  // Saved scans from before "lowest scoring quarter" support have no kinds: scan again.
  return !!s && Array.isArray(s.kinds) && Date.now() - s.at < (s.quarterIds.length ? FOUND_KEEP_MS : EMPTY_KEEP_MS);
}

async function scan(client: SportyBetClient): Promise<QuarterScan> {
  const quarterIds = new Set<string>();
  const kinds = new Set<string>();
  const others = new Map<string, string>();
  for (let i = 0; i < CANDIDATES.length; i += BATCH) {
    try {
      const fixtures = await client.getFixtures({
        sportId: BASKETBALL_SPORT_ID,
        marketIds: CANDIDATES.slice(i, i + BATCH),
        pageSize: 100,
        maxPages: 1,
        timelineHours: 168,
      });
      for (const f of fixtures) {
        for (const m of f.markets) {
          if (!/quarter/i.test(m.marketName)) continue;
          const p = classifyTotalMarket(m);
          if (p && (p === "lsq" || p.startsWith("q"))) {
            quarterIds.add(m.marketId);
            kinds.add(p === "lsq" ? "lsq" : "q");
          }
          else others.set(m.marketId, m.marketName.replace(/^\s*(1st|2nd|3rd|4th|first|second|third|fourth)\s*/i, "").replace(/\s+-?\d+(\.\d+)?\s*$/, ""));
        }
      }
    } catch (err) {
      // Rate limit: stop asking at once. Anything else: skip this batch.
      if (err instanceof SportyBetError && err.code === "RATE_LIMITED") throw err;
      logger.warn({ message: `quarter scan batch failed: ${err instanceof Error ? err.message : String(err)}` });
    }
  }
  return {
    quarterIds: [...quarterIds].sort((a, b) => Number(a) - Number(b)),
    kinds: [...kinds],
    otherQuarterMarkets: [...others].map(([id, n]) => `${id} ${n}`),
    at: Date.now(),
  };
}

export interface ResolvedMarkets {
  ids: string[];
  quarterNote: string;
}

export async function resolveBasketballMarketIds(client: SportyBetClient, baseIds: string[]): Promise<ResolvedMarkets> {
  const fromEnv = process.env.SPORTYBET_BASKETBALL_QUARTER_MARKET_IDS?.split(",").map((s) => s.trim()).filter(Boolean);
  if (fromEnv?.length) return { ids: [...new Set([...baseIds, ...fromEnv])], quarterNote: "" };

  let s = fresh(memory) ? memory : null;
  if (!s) {
    try {
      const saved = await readJson(cacheFile()) as QuarterScan;
      if (fresh(saved)) s = memory = saved;
    } catch {
      // no saved scan
    }
  }
  if (!s) {
    s = await scan(client);
    memory = s;
    try {
      await writeJson(cacheFile(), s);
    } catch {
      // disk is only a shortcut
    }
    logger.info({ message: `quarter scan: total ids [${s.quarterIds.join(",")}]` });
  }
  const missing = [
    ...(s.kinds?.includes("q") ? [] : ["quarter total (1st-4th)"]),
    ...(s.kinds?.includes("lsq") ? [] : ["lowest scoring quarter"]),
  ];
  const quarterNote = missing.length
    ? `No ${missing.join(" or ")} Over/Under market found on SportyBet for upcoming basketball matches.` +
      (s.otherQuarterMarkets.length ? ` Quarter markets it does list: ${s.otherQuarterMarkets.join("; ")}.` : " It lists no other quarter markets either.")
    : "";
  return { ids: [...new Set([...baseIds, ...s.quarterIds])], quarterNote };
}

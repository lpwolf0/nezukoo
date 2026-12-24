/**
 * Discovery helper for BASKETBALL (sr:sport:2).
 *
 * 1) Connectivity check with a tiny football request (known-good shape).
 * 2) Asks for basketball markets in SMALL batches (big requests make SportyBet
 *    return 504), keeps whatever works, and prints which markets came back.
 *
 * Then set SPORTYBET_BASKETBALL_MARKET_IDS=<ids it suggests>.
 * Read-only: no booking, no staking.
 */
import { loadConfig } from "../src/config.js";
import { SportyBetClient } from "../src/client.js";
import { BASKETBALL_SPORT_ID, classifyTotalMarket } from "../src/basketball.js";
import type { SportyBetMarket } from "../src/types.js";

const cfg = loadConfig({ ...process.env, SPORTYBET_MAX_RETRIES: "1", SPORTYBET_MIN_INTERVAL_MS: "400" });
const client = new SportyBetClient(cfg);

const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => String(a + i));
const CANDIDATES = [...range(16, 19), ...range(60, 75), ...range(219, 232), ...range(300, 345)];
const BATCH = 6;
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

// 1) connectivity
try {
  const f = await client.getFixtures({ pageSize: 3, maxPages: 1, timelineHours: 48 });
  console.log(`[1/2] Connection OK (football test returned ${f.length} fixtures).`);
} catch (e) {
  console.log(`[1/2] Connection FAILED: ${msg(e)}`);
  console.log("SportyBet is unreachable or blocking this connection. Fix that first.");
  process.exit(1);
}

// 2) basketball in small batches
console.log(`[2/2] Asking for basketball markets in batches of ${BATCH}...`);
const markets = new Map<string, SportyBetMarket>();
const counts = new Map<string, number>();
let events = 0;
for (let i = 0; i < CANDIDATES.length; i += BATCH) {
  const ids = CANDIDATES.slice(i, i + BATCH);
  try {
    const fx = await client.getFixtures({
      sportId: BASKETBALL_SPORT_ID,
      marketIds: ids,
      pageSize: 20,
      maxPages: 1,
      timelineHours: 72,
    });
    events = Math.max(events, fx.length);
    for (const f of fx) {
      for (const m of f.markets) {
        if (!markets.has(m.marketId)) markets.set(m.marketId, m);
        counts.set(m.marketId, (counts.get(m.marketId) ?? 0) + 1);
      }
    }
    console.log(`  ids ${ids.join(",")}: ${fx.length} events`);
  } catch (e) {
    console.log(`  ids ${ids.join(",")}: failed (${msg(e)})`);
  }
}

if (!markets.size) {
  console.log("\nNo basketball markets came back. Paste this whole output to Claude.");
  process.exit(0);
}

console.log(`\nBasketball events seen: ${events}`);
console.log("\nmarketId | name | seen | example specifier | classified as");
for (const [id, m] of [...markets.entries()].sort((a, b) => Number(a[0]) - Number(b[0]))) {
  console.log(`${id} | ${m.marketName} | ${counts.get(id)} | ${m.specifier ?? ""} | ${classifyTotalMarket(m) ?? "-"}`);
}
const pick = (p: "ft" | "ht" | "q1" | "q2" | "q3" | "q4") => [...markets.values()].filter((m) => classifyTotalMarket(m) === p).map((m) => m.marketId);
const ft = [...new Set(pick("ft"))];
const ht = [...new Set(pick("ht"))];
console.log(`\nDetected FT total market ids: ${ft.join(",") || "none"}`);
console.log(`Detected HT total market ids: ${ht.join(",") || "none"}`);
const qs = [...new Set((["q1", "q2", "q3", "q4"] as const).flatMap(pick))];
console.log(`Detected quarter total market ids: ${qs.join(",") || "none (quarter columns will stay empty)"}`);
console.log(`Suggested: SPORTYBET_BASKETBALL_MARKET_IDS=${[...new Set([...ft, ...ht, ...qs])].join(",")}`);

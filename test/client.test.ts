import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { SportyBetClient, SportyBetError } from "../src/client.js";
import { loadConfig } from "../src/config.js";

const fixtureFile = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, "fixtures", name), "utf8"));

function testClient() {
  return new SportyBetClient(
    loadConfig({
      SPORTYBET_MIN_INTERVAL_MS: "0",
      SPORTYBET_MAX_CONCURRENCY: "10",
      SPORTYBET_MAX_RETRIES: "2",
      SPORTYBET_CACHE_TTL_MS: "0",
      SPORTYBET_TIMEOUT_MS: "500",
    }),
  );
}

type FetchCall = { url: string; init?: RequestInit };
const calls: FetchCall[] = [];

function mockFetch(handler: (call: FetchCall) => { status: number; body: unknown }) {
  calls.length = 0;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const call = { url: String(url), init };
    calls.push(call);
    const { status, body } = handler(call);
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => (body === undefined ? "" : typeof body === "string" ? body : JSON.stringify(body)),
    } as unknown as Response;
  }) as typeof fetch;
}

test("successful fixture fetch normalizes and caches-free returns data", async () => {
  mockFetch(() => ({ status: 200, body: fixtureFile("fixtures.json") }));
  const client = testClient();
  const fixtures = await client.getFixtures();
  assert.ok(fixtures.length > 0);
  assert.ok(calls.some((c) => c.url.includes("pcUpcomingEvents")));
});

test("HTTP 429 is not retried and pauses further calls (cooldown)", async () => {
  let count = 0;
  mockFetch((c) => {
    if (c.url.includes("pcUpcomingEvents")) {
      count++;
      return { status: 429, body: { message: "slow down" } };
    }
    return { status: 200, body: {} };
  });
  const client = testClient();
  await assert.rejects(client.getFixtures(), (e: SportyBetError) => e.code === "RATE_LIMITED");
  assert.equal(count, 1, "must not hammer SportyBet after a rate limit");
  await assert.rejects(client.getFixtures(), (e: SportyBetError) => e.code === "RATE_LIMITED" && /not calling it again/.test(e.message));
  assert.equal(count, 1, "cooldown must stop new requests");
});

test("rate-limit text inside a normal response is treated as RATE_LIMITED, with stale data reused", async () => {
  let limited = false;
  let count = 0;
  mockFetch((c) => {
    if (!c.url.includes("pcUpcomingEvents")) return { status: 200, body: {} };
    count++;
    return limited
      ? { status: 200, body: { bizCode: 11000, message: "Rate limit exceeded. Please try again later." } }
      : { status: 200, body: fixtureFile("fixtures.json") };
  });
  const client = new SportyBetClient(
    loadConfig({ SPORTYBET_MIN_INTERVAL_MS: "0", SPORTYBET_CACHE_TTL_MS: "5", SPORTYBET_RATE_COOLDOWN_MS: "60000" }),
  );
  const first = await client.getFixtures();
  assert.equal(client.lastStaleSeconds, null);
  limited = true;
  await new Promise((r) => setTimeout(r, 30));
  const again = await client.getFixtures(); // cache is "expired" (ttl 5ms) but saved copy is reused
  assert.equal(again.length, first.length);
  assert.notEqual(client.lastStaleSeconds, null);
  const callsSoFar = count;
  await client.getFixtures();
  assert.equal(count, callsSoFar, "no new upstream call during cooldown");
  // a different request with nothing saved fails clearly
  await assert.rejects(client.getFixtures({ marketIds: ["999"] }), (e: SportyBetError) => e.code === "RATE_LIMITED");
});

test("persistent HTTP 500 maps to SERVER_ERROR with useful message", async () => {
  mockFetch(() => ({ status: 500, body: { message: "upstream exploded" } }));
  const client = testClient();
  await assert.rejects(
    () => client.getFixtures(),
    (err: SportyBetError) => {
      assert.equal(err.code, "SERVER_ERROR");
      assert.match(err.message, /upstream exploded|500/);
      assert.ok(err.action && err.action.length > 0);
      return true;
    },
  );
});

test("HTTP 400 maps to BAD_REQUEST", async () => {
  mockFetch(() => ({ status: 400, body: { message: "bad params" } }));
  const client = testClient();
  await assert.rejects(
    () => client.getFixtures(),
    (err: SportyBetError) => err.code === "BAD_REQUEST",
  );
});

test("HTTP 401 / 403 / 404 map to dedicated codes", async () => {
  for (const [status, code] of [[401, "UNAUTHORIZED"], [403, "FORBIDDEN"], [404, "NOT_FOUND"]] as const) {
    mockFetch(() => ({ status, body: {} }));
    const client = testClient();
    await assert.rejects(() => client.getFixtures(), (err: SportyBetError) => err.code === code);
  }
});

test("timeout maps to TIMEOUT after retries", async () => {
  globalThis.fetch = (async () => {
    throw Object.assign(new Error("This operation was aborted"), { name: "AbortError" });
  }) as typeof fetch;
  const client = testClient();
  await assert.rejects(() => client.getFixtures(), (err: SportyBetError) => err.code === "TIMEOUT");
});

test("network error maps to NETWORK", async () => {
  globalThis.fetch = (async () => {
    throw new TypeError("fetch failed");
  }) as typeof fetch;
  const client = testClient();
  await assert.rejects(() => client.getFixtures(), (err: SportyBetError) => err.code === "NETWORK");
});

test("malformed JSON response maps to MALFORMED_RESPONSE", async () => {
  mockFetch(() => ({ status: 200, body: "<html>not json</html>" }));
  const client = testClient();
  await assert.rejects(
    () => client.getFixtures(),
    (err: SportyBetError) => err.code === "MALFORMED_RESPONSE",
  );
});

test("upstream bizCode rejection surfaces as UPSTREAM error", async () => {
  mockFetch(() => ({ status: 200, body: { bizCode: 5001, message: "event not open" } }));
  const client = testClient();
  await assert.rejects(
    () => client.getFixtures(),
    (err: SportyBetError) => err.code === "UPSTREAM" && err.message.includes("event not open"),
  );
});

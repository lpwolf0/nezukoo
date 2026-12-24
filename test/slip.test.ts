import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { SportyBetClient } from "../src/client.js";
import { loadConfig } from "../src/config.js";
import type { RawBookingData } from "../src/rawTypes.js";
import { loadSlip, rebookSlip, slipPicks } from "../src/slip.js";

const sample = (): RawBookingData =>
  JSON.parse(readFileSync(resolve(import.meta.dirname, "fixtures", "bookingStatus.json"), "utf8")).data;

/** Two matches, three picks: two on the first match, one on a match already under way. */
function threePicks(): RawBookingData {
  const later = Date.now() + 86_400_000;
  const event = (eventId: string, matchStatus: string, markets: object[]) => ({
    eventId, matchStatus, estimateStartTime: later, homeTeamName: `${eventId} home`, awayTeamName: `${eventId} away`, markets,
  });
  const market = (id: string, outcomeId: string, specifier?: string) => ({
    id, specifier, desc: `m${id}`, status: 0, outcomes: [{ id: outcomeId, desc: `o${outcomeId}`, odds: "2.00", isActive: 1 }],
  });
  return {
    shareCode: "OLD123",
    ticket: {
      selections: [
        { eventId: "a", marketId: "1", outcomeId: "1" },
        { eventId: "a", marketId: "18", specifier: "total=2.5", outcomeId: "12" },
        { eventId: "b", marketId: "1", outcomeId: "3" },
      ],
    },
    outcomes: [
      event("a", "Not start", [market("1", "1"), market("18", "12", "total=2.5")]),
      event("b", "H1", [market("1", "3")]),
    ],
  };
}

function mockClient(posted: object[][]) {
  globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    let data = threePicks();
    if (init?.method === "POST") {
      const { selections } = JSON.parse(String(init.body));
      posted.push(selections);
      data = { ...data, shareCode: "NEW456", ticket: { selections } };
    }
    return { ok: true, status: 200, text: async () => JSON.stringify({ bizCode: 10000, data }) } as unknown as Response;
  }) as typeof fetch;
  return new SportyBetClient(loadConfig({ SPORTYBET_MIN_INTERVAL_MS: "0" }));
}

test("slip: reads a captured SportyBet reply", () => {
  const [pick, ...rest] = slipPicks(sample(), 60, 0);
  assert.equal(rest.length, 0);
  assert.equal(pick!.home, "KFUM Oslo");
  assert.equal(pick!.league, "Norway - Eliteserien");
  assert.equal(pick!.odds, 2.96);
  assert.equal(pick!.open, true);
});

test("slip: keeps every pick, including two on one match, and marks closed ones", async () => {
  const { picks } = await loadSlip(mockClient([]), "OLD123", 60);
  assert.deepEqual(picks.map((p) => [p.eventId, p.marketId, p.open]), [["a", "1", true], ["a", "18", true], ["b", "1", false]]);
});

test("slip: several codes are read as one slip without repeating picks", async () => {
  const client = mockClient([]);
  const { picks } = await loadSlip(client, "OLD123, OTHER1", 60);
  assert.equal(picks.length, 3);
  await assert.rejects(loadSlip(client, "A111,B111,C111,D111,E111,F111", 60), /too many/);
});

test("slip: new code contains only the kept picks", async () => {
  const posted: object[][] = [];
  const client = mockClient(posted);
  const { picks } = await loadSlip(client, "OLD123", 60);
  const result = await rebookSlip(client, "OLD123", [picks[1]!.key], 60);
  assert.deepEqual(posted, [[{ eventId: "a", marketId: "18", specifier: "total=2.5", outcomeId: "12" }]]);
  assert.equal(result.bookingCode, "NEW456");
  assert.equal(result.selectionCount, 1);
  assert.equal(result.totalOdds, 2);
  assert.deepEqual(result.warnings, []);
});

test("slip: refuses closed, unknown or empty picks without creating a code", async () => {
  const posted: object[][] = [];
  const client = mockClient(posted);
  const { picks } = await loadSlip(client, "OLD123", 60);
  await assert.rejects(rebookSlip(client, "OLD123", [picks[2]!.key], 60), /Closed since you loaded/);
  await assert.rejects(rebookSlip(client, "OLD123", ["nope"], 60), /not in this code/);
  await assert.rejects(rebookSlip(client, "OLD123", [], 60), /No picks are ticked/);
  assert.equal(posted.length, 0);
});

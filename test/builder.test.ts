import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSlip } from "../src/builder.js";
import { optionFor } from "../src/pickOptions.js";
import { INDEX_HTML } from "../src/ui.js";

const now = Date.parse("2026-12-24T08:00:00Z");
const outcome = (outcomeId: string, outcomeName: string, odds: number) => ({ outcomeId, outcomeName, odds, rawOdds: String(odds), isActive: true });
const market = (marketId: string, marketName: string, outcomes: ReturnType<typeof outcome>[], specifier: string | null = null) => ({ eventId: "e", marketId, marketName, specifier, status: 0, outcomes });

test("builder: only the chosen pick types are requested and used", async () => {
  delete process.env.HIGHLIGHTLY_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  let asked: string[] = [];
  const fixtures = [1, 2].map((n) => ({
    eventId: `e${n}`, homeTeam: `H${n}`, awayTeam: `A${n}`, league: "L", category: "C", startTimeMs: now + 3_600_000,
    markets: [
      market("68", "1st Half - Over/Under", [outcome("12", "Over 0.5", 1.5), outcome("13", "Under 0.5", 1.2)], "total=0.5"),
      market("29", "GG/NG", [outcome("74", "Yes", 1.5)]),
    ],
  }));
  const client = {
    getFixtures: async (req: { marketIds: string[] }) => { if (!req.marketIds.includes("1")) asked = req.marketIds; return fixtures; },
    createShare: async () => ({ shareCode: "ABC123" }),
  } as never;
  const slip = await buildSlip(client, 2.25, "2026-12-24", "2026-12-24", 60, now, ["htover"]);
  assert.deepEqual(asked, ["68"]);
  assert.equal(slip.success, true);
  assert.ok(slip.legs.every((l) => l.pick === "1st Half - Over/Under: Over 0.5"));
  await assert.rejects(buildSlip(client, 2, "", "", 60, now, ["ggng"]), RangeError);
});

test("builder: outcome names map to the right option", () => {
  assert.equal(optionFor("60200", "Away")?.key, "away1up");
  assert.equal(optionFor("1", "Draw"), undefined);
  assert.equal(optionFor("60", "Draw")?.key, "htdraw");
  assert.equal(optionFor("68", "Under 1.5"), undefined);
});

test("builder: the tab is on the main page and its script parses", () => {
  assert.match(INDEX_HTML, /id="t-g">Bet builder/);
  assert.equal(INDEX_HTML.match(/name="g-pick"/g)?.length, 15);
  new Function(INDEX_HTML.split("<script>")[1]!.split("</script>")[0]!);
});

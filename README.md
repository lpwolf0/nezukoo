# SportyBet MCP Server

A local **Model Context Protocol (MCP)** server for **OpenCode** that exposes
SportyBet (Nigeria) football fixtures, markets, odds and **non-staking
booking-code preparation** to AI agents.

The AI agent can analyze fixtures, select markets, validate selections, and
obtain a SportyBet **booking code** — but **this system cannot and does not
place, submit, or stake any wager**. The human always performs the final
betting action manually.

---

## 1. What it does

| Capability | Tool | Live |
| --- | --- | --- |
| Upcoming football fixtures | `sportybet_get_fixtures` | ✔ verified |
| Markets + outcomes + IDs for an event | `sportybet_get_markets` | ✔ verified |
| Timestamped odds for many events | `sportybet_get_odds` | ✔ verified |
| Search fixtures by team/league/date | `sportybet_search_fixtures` | ✔ verified |
| Combined odds math (pure, no prediction) | `sportybet_calculate_combined_odds` | ✔ verified |
| Validate selections + create booking code | `sportybet_book_bet` | ✔ verified |
| Read an existing booking code | `sportybet_get_booking_status` | ✔ verified |

All seven tools were verified live against SportyBet on 2026-08-14
(a real booking code was created and read back). Nothing is fabricated.

## 2. Architecture

```
opencode (AI agent)  <--stdio MCP-->  src/index.ts  (McpServer, zod schemas)
                                        ├── src/tools.ts        (7 tool handlers)
                                        ├── src/validation.ts   (pre-booking checks)
                                        ├── src/client.ts       (HTTP, rate limit, retry, cache)
                                        ├── src/normalizers.ts  (raw → typed, internal only)
                                        ├── src/odds.ts         (combined odds math)
                                        └── src/config.ts, logger.ts, marketCatalogue.ts
```

- **Node.js 24+ / TypeScript / `@modelcontextprotocol/sdk` / zod / native fetch**
- MCP runs over **stdio**; logs go to stderr as structured JSON
- Every external response is normalized into internal types
  (`SportyBetFixture`, `SportyBetMarket`, `SportyBetOutcome`,
  `SportyBetSelection`, `SportyBetOdds`, `SportyBetBooking`) before reaching
  the agent
- Provider is behind a single class (`SportyBetClient`) so a different
  verified provider can be substituted without touching the tools

## 3. API source — IMPORTANT

SportyBet has **no official public developer API**. This server uses
SportyBet's **own web API** (the endpoints the sportybet.com website and
mobile apps use). These endpoints are **undocumented, unauthenticated and
subject to change**. They are *not* an officially supported integration.

Endpoints used (region `ng`):

| Purpose | Endpoint | Method |
| --- | --- | --- |
| Upcoming fixtures + markets + odds | `/api/{region}/factsCenter/pcUpcomingEvents` | GET |
| Create booking code (anonymous, non-staking) | `/api/{region}/orders/share` | POST |
| Read booking code | `/api/{region}/orders/share/{code}` | GET |

Documented details:

- **Base URL**: `https://www.sportybet.com` (env `SPORTYBET_API_BASE_URL`)
- **Headers**: `Accept: application/json`, `Content-Type: application/json`,
  `Current-Country: NG` (region-scoped; uppercase region code)
- **Fixtures params**: `sportId=sr:sport:1` (football), `marketId` (comma
  list, e.g. `1,18,10,29,11,26,36,14,60100`), `pageSize` (max 100),
  `pageNum`, `todayGames=false`, `timeline` (hours ahead, max 720),
  `_t` (cache-busting epoch ms)
- **Fixture payload**: `bizCode` (10000 = success), `data.totalNum`,
  `data.tournaments[]` → `{ id, name, categoryName, events[] }`; each event:
  `eventId` (e.g. `sr:match:67015328`), `homeTeamName`, `awayTeamName`,
  `estimateStartTime` (epoch ms), `matchStatus`, `markets[]` → `{ id, desc,
  specifier?, status, outcomes[] }`; each outcome: `{ id, desc, odds
  (string!), isActive }`
- **Booking payload**: `{ selections: [{ eventId, marketId, specifier,
  outcomeId }] }` → response `data.shareCode`, `data.shareURL`,
  `data.deadline` (expiry epoch ms), `data.outcomes[]` (legs with live odds),
  `data.unavailableOutcomes`
- **Booking is anonymous**: no login, no API key, no credentials
- **1X2 outcome ids**: 1 = Home, 2 = Draw, 3 = Away
- **Rate limits**: none published. This server self-limits: min 250 ms between
  requests, max 4 concurrent, short 90 s cache, exponential backoff on
  429/5xx (max 3 retries), 15 s timeout. The booking POST is **never**
  auto-retried.

Verified reference implementations (for cross-checking, not bundled):
- https://github.com/mosesaye1-jael/sportybet-booking (region-scoped endpoints, booking flow)

## 4. Safety boundary

- The only write operation is `POST /api/ng/orders/share`, which creates a
  shareable booking code and **stakes nothing**.
- There is **no code path** that places, submits, confirms, or stakes a
  wager, and no code that requests passwords, OTPs, PINs, or payment
  credentials.
- `sportybet_book_bet` validates every selection (event exists, not started,
  market exists, outcome active, specifier correct, no duplicates) against
  live data **before** calling the booking endpoint; validation failure ⇒ no
  booking.
- Booking codes are only ever values returned by SportyBet — never
  fabricated.

## 5. Installation

```bash
cd C:\Users\user\Desktop\sportybet-mcp
npm install
npm run build      # compiles TypeScript to dist/
npm test           # 33 unit tests (offline, mocked HTTP)
npm run dev        # run server in dev mode (tsx)
npm run smoke      # end-to-end check against live SportyBet (tools + booking)
```

Requirements: Node.js 24+.

## 6. Environment variables

Copy `.env.example` to `.env` (optional — everything has a working default):

| Variable | Default | Purpose |
| --- | --- | --- |
| `SPORTYBET_REGION` | `ng` | Country code used in the API path + `Current-Country` header |
| `SPORTYBET_API_BASE_URL` | `https://www.sportybet.com` | Base URL of the SportyBet web API |
| `SPORTYBET_TIMEOUT_MS` | `15000` | Per-request timeout |
| `SPORTYBET_API_KEY` | *(empty)* | Reserved for a future third-party provider that requires one. The current service needs no key. |
| `SPORTYBET_MIN_INTERVAL_MS` | `250` | Minimum spacing between requests |
| `SPORTYBET_MAX_CONCURRENCY` | `4` | Max parallel requests |
| `SPORTYBET_MAX_RETRIES` | `3` | Retries for GET requests (never for booking POST) |
| `SPORTYBET_CACHE_TTL_MS` | `90000` | Fixture cache lifetime |
| `SPORTYBET_TZ_OFFSET_MIN` | `60` | Local timezone offset (WAT) used for date filtering |
| `GEMINI_API_KEY` | *(empty)* | Optional Gemini API key for search-grounded AI pick review; create one in Google AI Studio |
| `GEMINI_MODEL` | `gemini-3.8-flash` | Gemini model used by the AI reviewer |

`.env` is git-ignored. No credentials are required or hard-coded. The Gemini reviewer is optional and only runs when `GEMINI_API_KEY` is set. In this version, the bet-slip builder wires AI review into football picks. The shared reviewer also exposes `reviewBasketballLegs()` for a basketball prediction builder; the current basketball feature fetches totals and exports CSVs, but does not yet generate basketball picks/slips to review.

## 7. OpenCode configuration

Added to the global config `~/.config/opencode/opencode.jsonc` (OpenCode
1.18.18) **without touching the existing Supabase / Vercel / Resend servers**:

```jsonc
"mcp": {
  "supabase": { "type": "remote", "url": "https://mcp.supabase.com/mcp?project_ref=..." },
  "vercel":   { "type": "remote", "url": "https://mcp.vercel.com" },
  "resend":   { "type": "remote", "url": "https://mcp.resend.com" },
  "sportybet": {
    "type": "local",
    "command": ["node", "C:/Users/user/Desktop/sportybet-mcp/dist/index.js"],
    "enabled": true
  }
}
```

The command runs the compiled server so it works from any working directory.
After changing `src/`, run `npm run build` again.

Verify:

```bash
opencode mcp list
# sportybet should appear as connected
```

Restart OpenCode after config changes.

## 8. Agent

A purpose-built agent is installed globally:

```
~/.config/opencode/agent/sportybet.md
```

It encodes the workflow and the hard safety rules (PREPARE = allowed, BOOK =
allowed, PLACE BET = never). Select it with `/agent` or start opencode and
use it for sportybet sessions.

## 9. Example prompts

```
Analyze tomorrow's football fixtures and find 5 conservative selections.
```

```
Target combined odds between 5 and 10.
```

```
Find today's SportyBet games, analyze them, and give me your top 5 selections.
```

```
Prepare the betslip and return the SportyBet booking code.
```

The agent will refuse (politely) if you ask it to:
`place the bet` / `stake ₦5,000` / `confirm the wager` / `bet now` —
it only prepares betslips and booking codes.

## 10. MCP tools

| Tool | Input | Output highlights |
| --- | --- | --- |
| `sportybet_get_fixtures` | `{ date?, league?, limit }` | `fixtures[]` with `eventId`, `league`, `homeTeam`, `awayTeam`, `startTime`, `matchStatus` |
| `sportybet_get_markets` | `{ eventId }` | `markets[]` with `marketId`, `marketName`, `specifier`, `outcomes[]` (`outcomeId`, `outcomeName`, `odds`, `isActive`) |
| `sportybet_get_odds` | `{ eventIds[] }` | timestamped `odds[]` lines (`event`, `market`, `outcome`, `odds`, ids) |
| `sportybet_search_fixtures` | `{ query, date?, limit }` | matching `fixtures[]` |
| `sportybet_calculate_combined_odds` | `{ selections: [{odds}] }` | `combinedOdds`, `selectionCount` (math only, no guarantee) |
| `sportybet_book_bet` | `{ selections: [{eventId, marketId, outcomeId, specifier?, odds?}] }` | `bookingCode`, `shareURL`, `expiresAt`, `combinedOdds`, per-leg odds, warnings; validation failure ⇒ error, no booking |
| `sportybet_get_booking_status` | `{ bookingCode }` | legs, odds, expiry (read-only) |

## 11. Error handling

Errors are returned as structured JSON with `code`, `message`, `action`:

| Code | Meaning | Action |
| --- | --- | --- |
| `VALIDATION_FAILED` | Selections don't map to live, available outcomes | Refresh odds, rebuild selection |
| `EVENT_NOT_FOUND` | Event not in upcoming list (started/removed) | Refresh fixtures |
| `TIMEOUT` / `NETWORK` | Upstream unreachable | Retry later |
| `RATE_LIMITED` (429) | Backed off, still limited | Wait and reduce volume |
| `BAD_REQUEST`/`UNAUTHORIZED`/`FORBIDDEN`/`NOT_FOUND`/`SERVER_ERROR` | HTTP status mapping | See message |
| `MALFORMED_RESPONSE` | Unparseable payload | Retry later |
| `UPSTREAM` | SportyBet rejected the request (`bizCode` ≠ 10000) | Verify inputs |
| `NO_BOOKING_CODE` | Share endpoint returned no code | Refresh and rebuild |
| `INVALID_BOOKING_CODE` / `BOOKING_NOT_FOUND` | Status lookup problems | Check the code |

Dangerous operations are never silently retried: the booking POST is
single-attempt only.

## 12. Testing

```bash
npm test     # 33 offline tests: normalization, odds math, validation,
             # error mapping, booking parsing, and the NO-STAKE guarantee
```

The no-stake guarantee tests assert:

1. `src/client.ts` contains no wagering endpoint, payload key, or credential
   handling (`/orders/place|bet|stake|confirm`, `stakeAmount`, `amount:`,
   `wallet`, `password`, `otp`, …).
2. The booking flow's only POST goes to `/orders/share`, and no payload
   contains `amount`/`stake`/`wager`/`currency`/`payment`.
3. The booking POST is never retried.
4. Booking-status lookup issues GET requests only.

Fixtures for tests are captured live SportyBet responses under `test/fixtures/`.

## 13. Security considerations

- Zod-validated inputs on every tool; strict limits on counts/sizes.
- Secrets are never logged; the server stores no credentials at all
  (`SPORTYBET_API_KEY` is only forwarded if a future provider needs it).
- Structured logs (stderr only — stdout is reserved for MCP protocol) contain
  tool name, request id, timestamp, success/failure and latency; never
  tokens, OTPs, or account data.
- Polite rate limiting + caching instead of hammering; no anti-bot evasion.
- This project has no mechanism to place a wager. Even a compromised agent
  cannot stake money through it.

## 14. Disclaimer

Sports betting involves financial risk. This software provides data and
prepares betslips only; it performs no wagering, makes no guarantees, and its
combined-odds math is arithmetic, not prediction. Use at your own risk and
bet responsibly.

## 15. Basketball totals + CSV export (added)

Extra tool: **`sportybet_basketball_totals`** — for a date (`YYYY-MM-DD`, WAT) it
pulls SportyBet basketball fixtures (`sportId=sr:sport:2`) and lists **every**
match with its highest and lowest **half-time (HT)** and **full-time (FT)** total
point lines, plus every line in between, each with the Over odds. Quarter totals
(Q1 to Q4) and the **Lowest scoring quarter - Over/Under** market (LSQ columns) are added for matches that
have them. Team stats also show each team's recent lowest-scoring-quarter totals. The same table is saved to a CSV.

| Input | Default | Meaning |
| --- | --- | --- |
| `date` | required | Local date, West Africa Time |
| `league` | none | League/country substring filter |
| `includeCsv` | false | Also return CSV text in the response |

CSV columns: `S/N, DATE, KICKOFF TIME, LEAGUE, HOME, AWAY, HT HIGHEST,
HT HIGHEST ODDS, HT LOWEST, HT LOWEST ODDS, FT HIGHEST, FT HIGHEST ODDS,
FT LOWEST, FT LOWEST ODDS`, with `HT OTHER LINES` and `FT OTHER LINES` after each
period. Saved to `~/sportybet-exports/basketball_<date>.csv`
(override with `SPORTYBET_EXPORT_DIR`). Matches are in kickoff order; a match
with no market for a period has blank cells. Full time uses the incl.-overtime
market (225), falling back to market 18. First half uses market 68.

Set `SPORTYBET_BASKETBALL_MARKET_IDS=225,18,68` plus the quarter-total ids that `npm run discover:basketball` reports. Only upcoming matches are listed.

### Recent team scores

Set `HIGHLIGHTLY_API_KEY` in `.env` to add each team's last 10 games (within
`RECENT_DAYS`, default 35): games found, average points scored, conceded, full-time
total, first-half total, average total per quarter (Q1-Q4), the LOWEST combined total seen
in those games for FT, HT and each quarter, and the scores. Quarter figures use only games
where Highlightly reports that quarter. Past days are cached in
`~/sportybet-exports/history/`. A team whose name can't be matched stays blank.

### Date range and quarters

Every tab has **From** and **To** dates (the same day for one day). Limits: 7 days for
basketball, 4 for football and draw leagues, because bigger ranges mean many more requests and
SportyBet then rate-limits the server. Basketball quarter totals (Q1-Q4) are found automatically
on the first fetch (a one-off scan of candidate market ids, remembered for a day). To skip the
scan set `SPORTYBET_BASKETBALL_QUARTER_MARKET_IDS`. If none exist, the status line says which
quarter markets SportyBet does list.

### Football picks and draw leagues (web page tabs)

- **Football picks**: every football match on a date with 1X2, Double Chance, Over/Under 2.5
  and GG/NG odds (MCP tool `sportybet_football_picks`).
- **Draw leagues**: leagues playing that day ranked by average and lowest Draw odds. With
  `HIGHLIGHTLY_API_KEY` set it also shows each league's recent draw rate (share of finished
  normal-time games that ended level; leagues with under 10 past games show no rate). Past
  days are cached in `~/sportybet-exports/history/`, so a first run may cover only part of
  `DRAW_DAYS` (default 30) and later runs fill in the rest (MCP tool `sportybet_draw_leagues`).

## 16. Hosting online (added)

`npm run start:http` (or the included `Dockerfile`) runs the server over HTTP:

| Route | Purpose |
| --- | --- |
| `/` | Web app: pick a date, see every match with its HT/FT highest and lowest lines, sortable table, CSV button |
| `/api/basketball?date=YYYY-MM-DD` | JSON behind the web app (`league`) |
| `/mcp` | MCP over Streamable HTTP (stateless) |
| `/basketball.csv?date=YYYY-MM-DD` | CSV download (also `league`) |
| `/health` | Liveness probe, no auth |

Environment: `MCP_AUTH_TOKEN` (optional; if unset the server is open to anyone with the URL),
`PUBLIC_BASE_URL` (so the tool can return a download link), `SPORTYBET_BASKETBALL_MARKET_IDS`.
If a token is set, open the web app as `https://YOUR-APP/?token=YOUR_TOKEN` (or send `Authorization: Bearer`).

Connect a client, e.g. Claude Desktop via `mcp-remote`:

```json
{ "mcpServers": { "sportybet": {
  "command": "npx",
  "args": ["-y", "mcp-remote", "https://YOUR-APP/mcp", "--header", "Authorization: Bearer YOUR_TOKEN"]
} } }
```

**Check first:** SportyBet may block cloud/datacenter IPs or non-Nigerian regions.
After deploying, open `/basketball.csv?date=<tomorrow>&token=...`. A 502 with
`FORBIDDEN` or `TIMEOUT` means the host is blocked; run it from a Nigerian
connection instead (home PC + Cloudflare Tunnel).


## 17. Bet analysis (web page tab)

Paste a booking code or share link (up to 5, separated by commas). Every pick comes back as **keep**, **review** or
**remove**, with a short reason, win chances, league table and head to head. **New code**
creates a code from the picks on the page. A removed pick disappears (**Undo remove** brings
it back), and unavailable matches are not shown.

How the verdict is decided (`src/analysis.ts`, change the numbers there):

- Chance (SportyBet's own, else from the odds): 65% or more = keep, 45-64% = review, under 45% = remove.
- If table position, form or goal averages point against the pick, it drops one step. This is
  checked for full-match 1X2, Double Chance, Draw No Bet, Over/Under and GG/NG only.

Team stats need `HIGHLIGHTLY_API_KEY` (football API). The free plan allows 100 requests a day,
so a long slip can use most of a day's allowance; answers are saved on disk and reused.

| Route | Purpose |
| --- | --- |
| `GET /api/code/analyse?code=XXXX` | Verdict and stats for each pick |
| `GET /api/h2h?one=ID&two=ID` | Past meetings |
| `POST /api/code/rebook` | `{ code, keep: [pick keys] }` → new code |

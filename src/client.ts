/**
 * SportyBetClient — HTTP layer for the SportyBet web API.
 *
 * Source: SportyBet's own public web API (the same endpoints the sportybet.com
 * website and mobile apps use). NOT an official developer API — undocumented
 * and subject to change. See README "API source".
 *
 * Safety:
 *  - Only reads fixtures/markets/odds.
 *  - Only creates shareable booking codes via POST /orders/share, which is an
 *    anonymous, non-staking operation. This class has NO code path that
 *    places, submits, or stakes a wager.
 *  - Polite rate limiting (min interval + concurrency cap), exponential
 *    backoff for GET retries, request timeouts, short TTL caching.
 *  - Never auto-retries the booking POST.
 */
import { loadConfig, type AppConfig } from "./config.js";
import { logger } from "./logger.js";
import { flattenFixtures, normalizeBooking } from "./normalizers.js";
import type { RawBookingData, RawBookingResponse, RawUpcomingResponse } from "./rawTypes.js";
import type { SportyBetBooking, SportyBetFixture, SportyBetSelection } from "./types.js";
import { DEFAULT_MARKET_IDS } from "./marketCatalogue.js";

const RATE_LIMIT_RE = /rate.?limit|too many requests|try again later/i;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export class SportyBetError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly action?: string,
    public readonly retryable = false,
  ) {
    super(message);
    this.name = "SportyBetError";
  }
}

export interface FixturesRequest {
  /** Sportradar sport id. Defaults to football (sr:sport:1); basketball is sr:sport:2. */
  sportId?: string;
  marketIds?: string[];
  timelineHours?: number;
  pageSize?: number;
  maxPages?: number;
}

const SPORT_ID = "sr:sport:1";
const MAX_PAGE_SIZE = 100;
const MAX_PAGES = 5;
const DEFAULT_TIMELINE_HOURS = 720;
const STALE_KEEP_MS = 2 * 3_600_000;

export class SportyBetClient {
  private lastRequestAt = 0;
  /** While now < this, SportyBet has just told us to slow down: do not call it. */
  private cooldownUntil = 0;
  private readonly pending = new Map<string, Promise<SportyBetFixture[]>>();
  /** Set when the last getFixtures() had to reuse old data; seconds old, else null. */
  lastStaleSeconds: number | null = null;
  private inflight = 0;
  private readonly cache = new Map<string, { at: number; fixtures: SportyBetFixture[]; total: number }>();

  constructor(private readonly cfg: AppConfig = loadConfig()) {}

  private get baseUrl(): string {
    return `${this.cfg.apiBaseUrl}/api/${this.cfg.region}`;
  }

  private headers(): Record<string, string> {
    const h: Record<string, string> = {
      Accept: "application/json",
      "Content-Type": "application/json",
      "Current-Country": this.cfg.region.toUpperCase(),
    };
    return h;
  }

  /** Token-bucket style pacing: min interval between requests + concurrency cap. */
  private async acquireSlot(): Promise<void> {
    for (;;) {
      const wait = this.lastRequestAt + this.cfg.minRequestIntervalMs - Date.now();
      if (this.inflight < this.cfg.maxConcurrentRequests && wait <= 0) {
        this.lastRequestAt = Date.now();
        this.inflight++;
        return;
      }
      await sleep(Math.max(wait, 25));
    }
  }

  private releaseSlot(): void {
    this.inflight--;
  }

  private async request<T>(
    path: string,
    init: RequestInit & { retry?: boolean } = {},
  ): Promise<T> {
    const { retry = true, ...rest } = init;
    const url = `${this.baseUrl}${path}`;
    const timeoutMs = this.cfg.timeoutMs;
    let attempts = 0;
    const maxAttempts = retry ? Math.max(1, this.cfg.maxRetries + 1) : 1;

    for (;;) {
      this.checkCooldown();
      attempts++;
      await this.acquireSlot();
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const started = Date.now();
      try {
        const res = await fetch(url, { ...rest, headers: this.headers(), signal: controller.signal });
        const text = await res.text();
        const latencyMs = Date.now() - started;

        let body: unknown = null;
        try {
          body = text ? JSON.parse(text) : null;
        } catch {
          body = null;
        }

        if (!res.ok) {
          const status = res.status;
          logger.warn({
            request: rest.method ?? "GET",
            status,
            latencyMs,
            retry: attempts < maxAttempts,
          });
          // A 429 is never retried: SportyBet says hammering it lengthens the ban.
          const retryable = status >= 500;
          if (retryable && attempts < maxAttempts) {
            await this.backoff(attempts, status);
            continue;
          }
          throw this.httpError(status, body);
        }

        logger.debug({ request: rest.method ?? "GET", status: res.status, latencyMs });
        if (body === null) {
          const errMsg = `SportyBet returned an empty or unparseable response (HTTP ${res.status}).`;
          if (retry && attempts < maxAttempts) {
            logger.warn({ message: errMsg, retry: true, latencyMs });
            await this.backoff(attempts, res.status);
            continue;
          }
          throw new SportyBetError("MALFORMED_RESPONSE", errMsg, "Try again later; the upstream API may be misbehaving.", true);
        }
        return body as T;
      } catch (err) {
        const latencyMs = Date.now() - started;
        if (err instanceof SportyBetError) throw err;
        if (err instanceof Error && err.name === "AbortError") {
          if (attempts < maxAttempts) {
            logger.warn({ message: `request timed out after ${timeoutMs}ms`, retry: true, latencyMs });
            await this.backoff(attempts, 0);
            continue;
          }
          throw new SportyBetError(
            "TIMEOUT",
            `SportyBet request timed out after ${timeoutMs}ms.`,
            "Check your network connection and try again.",
            true,
          );
        }
        const networkError = err instanceof Error ? err.message : String(err);
        if (attempts < maxAttempts) {
          logger.warn({ message: `network error: ${networkError}`, retry: true, latencyMs });
          await this.backoff(attempts, 0);
          continue;
        }
        throw new SportyBetError(
          "NETWORK",
          `Could not reach SportyBet: ${networkError}`,
          "Check your network connection and try again.",
          true,
        );
      } finally {
        clearTimeout(timer);
        this.releaseSlot();
      }
    }
  }

  private async backoff(attempt: number, status: number): Promise<void> {
    const base = 500 * 2 ** (attempt - 1);
    const jitter = Math.floor(Math.random() * 200);
    const wait = status === 429 ? base * 2 : base;
    logger.debug({ message: `backing off ${wait + jitter}ms (attempt ${attempt})` });
    await sleep(wait + jitter);
  }

  private rateLimited(message?: string | null): SportyBetError {
    this.cooldownUntil = Date.now() + this.cfg.rateCooldownMs;
    const mins = Math.ceil(this.cfg.rateCooldownMs / 60_000);
    return new SportyBetError(
      "RATE_LIMITED",
      `SportyBet is rate-limiting this server${message ? ` ("${message}")` : ""}.`,
      `Paused for about ${mins} minute${mins === 1 ? "" : "s"} so the limit can clear. Wait, then press Fetch once. Pressing it repeatedly makes SportyBet's timeout longer.`,
      true,
    );
  }

  private checkCooldown(): void {
    const left = this.cooldownUntil - Date.now();
    if (left > 0) {
      const secs = Math.ceil(left / 1000);
      throw new SportyBetError(
        "RATE_LIMITED",
        `SportyBet recently rate-limited this server; not calling it again for ${secs}s.`,
        `Wait about ${secs} seconds, then press Fetch once.`,
        true,
      );
    }
  }

  private httpError(status: number, body: unknown): SportyBetError {
    const message = this.messageFrom(body);
    switch (status) {
      case 400:
        if (message && RATE_LIMIT_RE.test(message)) return this.rateLimited(message);
        return new SportyBetError("BAD_REQUEST", message ?? "SportyBet rejected the request (HTTP 400).", "Check the request parameters and retry.");
      case 401:
        return new SportyBetError("UNAUTHORIZED", message ?? "SportyBet requires authentication (HTTP 401).", "No credentials are configured for this server; check whether the endpoint now requires a key.");
      case 403:
        return new SportyBetError("FORBIDDEN", message ?? "SportyBet refused the request (HTTP 403).", "The endpoint may have changed or the region is blocked.");
      case 404:
        return new SportyBetError("NOT_FOUND", message ?? "SportyBet endpoint not found (HTTP 404).", "The API path may have changed; see README 'API source'.");
      case 429:
        return this.rateLimited(message);
      default:
        return new SportyBetError("SERVER_ERROR", message ?? `SportyBet returned HTTP ${status}.`, "Retry later; if it persists the upstream API may be down.", true);
    }
  }

  private messageFrom(body: unknown): string | null {
    if (body && typeof body === "object") {
      const b = body as Record<string, unknown>;
      if (typeof b.message === "string") return b.message;
      if (typeof b.error === "string") return b.error;
    }
    return null;
  }

  private bizError(body: unknown): SportyBetError | null {
    if (body && typeof body === "object") {
      const b = body as Record<string, unknown>;
      const bizCode = Number(b.bizCode);
      if (bizCode && bizCode !== 10000) {
        const msg = typeof b.message === "string" ? b.message : `bizCode ${bizCode}`;
        if (RATE_LIMIT_RE.test(msg)) return this.rateLimited(msg);
        return new SportyBetError("UPSTREAM", `SportyBet rejected the request: ${msg}`, "The request may be malformed or the fixture/market may no longer exist.");
      }
    }
    return null;
  }

  private cacheKey(sportId: string, marketIds: string[], page: number, timelineHours: number): string {
    return `${sportId}:${marketIds.join(",")}:${timelineHours}:${page}`;
  }

  private cacheGet(key: string, allowStale = false): { at: number; fixtures: SportyBetFixture[]; total: number } | null {
    const hit = this.cache.get(key);
    if (!hit) return null;
    const age = Date.now() - hit.at;
    if (age > STALE_KEEP_MS) {
      this.cache.delete(key);
      return null;
    }
    // Old entries are kept (not served) so a rate-limit can fall back to them.
    return allowStale || age <= this.cfg.cacheTtlMs ? hit : null;
  }

  private cacheSet(key: string, fixtures: SportyBetFixture[], total: number): void {
    this.cache.set(key, { at: Date.now(), fixtures, total });
  }

  /**
   * Fetch upcoming football fixtures, walking pages until the limit.
   * timelineHours controls how far ahead the catalogue reaches (hours).
   */
  async getFixtures(req: FixturesRequest = {}): Promise<SportyBetFixture[]> {
    const sportId = req.sportId ?? SPORT_ID;
    const marketIds = req.marketIds?.length ? [...new Set(req.marketIds)] : DEFAULT_MARKET_IDS;
    // Round the horizon up to 12h steps so the cache key does not change every hour.
    const wanted = Math.max(12, Math.min(req.timelineHours ?? DEFAULT_TIMELINE_HOURS, 720));
    const timelineHours = Math.min(Math.ceil(wanted / 12) * 12, 720);
    const pageSize = Math.min(Math.max(req.pageSize ?? MAX_PAGE_SIZE, 1), MAX_PAGE_SIZE);
    const maxPages = Math.min(req.maxPages ?? MAX_PAGES, 20);
    // Two tabs asking for the same thing at once share one walk of SportyBet's pages.
    const flightKey = `${sportId}|${marketIds.join(",")}|${timelineHours}|${pageSize}|${maxPages}`;
    const running = this.pending.get(flightKey);
    if (running) return running;
    const job = this.walkFixtures(sportId, marketIds, timelineHours, pageSize, maxPages).finally(() =>
      this.pending.delete(flightKey),
    );
    this.pending.set(flightKey, job);
    return job;
  }

  private async walkFixtures(
    sportId: string,
    marketIds: string[],
    timelineHours: number,
    pageSize: number,
    maxPages: number,
  ): Promise<SportyBetFixture[]> {
    this.lastStaleSeconds = null;
    const all = new Map<string, SportyBetFixture>();

    for (let page = 1; page <= maxPages; page++) {
      const key = this.cacheKey(sportId, marketIds, page, timelineHours);
      let hit: { fixtures: SportyBetFixture[]; total: number } | null = this.cacheGet(key);
      if (!hit) {
       try {
        const params = new URLSearchParams({
          sportId,
          marketId: marketIds.join(","),
          pageSize: String(pageSize),
          pageNum: String(page),
          todayGames: "false",
          timeline: String(timelineHours),
          _t: String(Date.now()),
        });
        const raw = await this.request<RawUpcomingResponse>(
          `/factsCenter/pcUpcomingEvents?${params.toString()}`,
        );
        const bizError = this.bizError(raw);
        if (bizError) throw bizError;
        hit = { fixtures: flattenFixtures(raw.data?.tournaments), total: Number(raw.data?.totalNum) || 0 };
        this.cacheSet(key, hit.fixtures, hit.total);
       } catch (err) {
        // Rate-limited: reuse the last saved copy of this page (flagged as old) rather than fail.
        const old = err instanceof SportyBetError && err.code === "RATE_LIMITED" ? this.cacheGet(key, true) : null;
        if (!old) throw err;
        hit = old;
        this.lastStaleSeconds = Math.max(this.lastStaleSeconds ?? 0, Math.round((Date.now() - old.at) / 1000));
       }
      }
      const before = all.size;
      for (const f of hit.fixtures) all.set(f.eventId, f);
      if (all.size === before) break; // empty or repeated page
      // A short page only ends the walk if SportyBet does not report more matches.
      if (hit.fixtures.length < pageSize && all.size >= hit.total) break;
    }
    return [...all.values()];
  }

  /** Find a specific event by id. Returns null when the event is not in the upcoming catalogue. */
  async findEvent(eventId: string, marketIds?: string[]): Promise<SportyBetFixture | null> {
    const all = await this.getFixtures({ marketIds });
    return all.find((f) => f.eventId === eventId) ?? null;
  }

  /**
   * Create a shareable SportyBet booking code for the given selections.
   * This is an anonymous, NON-STAKING operation: it returns a share code but
   * does not place, submit, or stake any wager. POST is never auto-retried.
   */
  async createBooking(selections: SportyBetSelection[]): Promise<SportyBetBooking> {
    return normalizeBooking(await this.createShare(selections));
  }

  /** Same as createBooking, but returns SportyBet's full reply (every pick in the code). */
  async createShare(selections: SportyBetSelection[]): Promise<RawBookingData> {
    if (!selections.length) {
      throw new SportyBetError("EMPTY_SELECTION", "No selections provided.", "Provide at least one selection.");
    }
    const payload = {
      selections: selections.map((s) => ({
        eventId: s.eventId,
        marketId: s.marketId,
        specifier: s.specifier ?? null,
        outcomeId: s.outcomeId,
      })),
    };
    const raw = await this.request<RawBookingResponse>("/orders/share", {
      method: "POST",
      body: JSON.stringify(payload),
      retry: false,
    });
    const bizError = this.bizError(raw);
    if (bizError) throw bizError;
    if (!raw.data?.shareCode) {
      throw new SportyBetError(
        "NO_BOOKING_CODE",
        "SportyBet did not return a booking code.",
        "The selections may have changed (odds moved or market closed). Refresh and rebuild.",
      );
    }
    return raw.data;
  }

  /** Read an existing booking code. Read-only — never modifies a wager. */
  async getBooking(code: string): Promise<SportyBetBooking> {
    return normalizeBooking(await this.getBookingData(code));
  }

  /** Same as getBooking, but returns SportyBet's full reply (every pick in the code). */
  async getBookingData(code: string): Promise<RawBookingData> {
    const clean = code.trim().toUpperCase();
    if (!/^[A-Z0-9]{4,12}$/.test(clean)) {
      throw new SportyBetError("INVALID_BOOKING_CODE", `"${code}" does not look like a SportyBet booking code.`, "Booking codes are 4-12 uppercase letters/digits.");
    }
    const raw = await this.request<RawBookingResponse>(`/orders/share/${encodeURIComponent(clean)}`);
    const bizError = this.bizError(raw);
    if (bizError) throw bizError;
    if (!raw.data?.shareCode) {
      throw new SportyBetError("BOOKING_NOT_FOUND", `Booking code ${clean} was not found or has expired.`, "Re-create the booking code or check the code spelling.");
    }
    return raw.data;
  }
}
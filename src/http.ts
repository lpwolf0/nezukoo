/**
 * Hosted (HTTP) entry point.
 *
 *   POST/GET/DELETE /mcp            MCP over Streamable HTTP (stateless)
 *   GET /basketball.csv?date=...    CSV download (same auth)
 *   GET /api/code?code=...          picks inside a booking code
 *   GET /api/code/analyse?code=...  keep / review / remove for each pick
 *   GET /api/h2h?one=..&two=..      past meetings of two teams
 *   POST /api/code/rebook           new booking code from the kept picks
 *   GET /health                     liveness probe (no auth)
 *
 * Auth is OPTIONAL. If MCP_AUTH_TOKEN is set, send it as `Authorization: Bearer <token>`
 * or `?token=<token>`. If unset, the server is open to anyone with the URL.
 *
 * Safety boundary is unchanged: nothing here can place or stake a wager.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { loadConfig } from "./config.js";
import { SportyBetClient, SportyBetError } from "./client.js";
import { logger } from "./logger.js";
import { createMcpServer } from "./server.js";
import { sportybetBasketballTotals, sportybetDrawLeagues, sportybetFootballPicks } from "./tools.js";
import { analyseSlip, headToHead } from "./analysis.js";
import { dailyOdds } from "./daily.js";
import { buildSlip } from "./builder.js";
import { loadSlip, rebookSlip } from "./slip.js";
import { INDEX_HTML } from "./ui.js";
import { hasSession, loginRequired, signIn, signOut } from "./auth.js";
import { LOGIN_HTML } from "./loginPage.js";

process.env.SPORTYBET_SAVE_CSV ??= "false"; // hosted disks are ephemeral; serve CSV over HTTP instead

const config = loadConfig();
const client = new SportyBetClient(config);
const PORT = Number(process.env.PORT ?? 3000);
const TOKEN = process.env.MCP_AUTH_TOKEN?.trim() || "";

if (!TOKEN && !loginRequired()) {
  logger.warn({ message: "MCP_AUTH_TOKEN not set: server is OPEN to anyone who has the URL." });
}

function safeEqual(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function authorised(req: IncomingMessage, url: URL): boolean {
  if (!TOKEN) return !loginRequired();
  const header = req.headers.authorization ?? "";
  const bearer = header.startsWith("Bearer ") ? header.slice(7) : "";
  const q = url.searchParams.get("token") ?? "";
  return (bearer !== "" && safeEqual(bearer, TOKEN)) || (q !== "" && safeEqual(q, TOKEN));
}

function send(res: ServerResponse, status: number, body: string, type = "application/json"): void {
  res.writeHead(status, { "Content-Type": type });
  res.end(body);
}

async function readBody(req: IncomingMessage, limit = 1_000_000): Promise<unknown> {
  // Vercel may have read and parsed the body already.
  const ready = (req as { body?: unknown }).body;
  if (ready !== undefined) return typeof ready === "string" || Buffer.isBuffer(ready) ? JSON.parse(String(ready)) : ready;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > limit) throw new Error("Request body too large");
    chunks.push(c as Buffer);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? JSON.parse(text) : undefined;
}

export async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", "http://localhost");
  try {
    if (url.pathname === "/health") return send(res, 200, JSON.stringify({ ok: true }));

    res.setHeader("Cache-Control", "private, no-store");
    if (url.pathname === "/login" && req.method === "GET") return send(res, 200, LOGIN_HTML, "text/html; charset=utf-8");
    if (url.pathname === "/api/login" && req.method === "POST") {
      const b = (await readBody(req)) as { email?: unknown; password?: unknown } | undefined;
      const ok = await signIn(res, String(b?.email ?? ""), String(b?.password ?? ""));
      return send(res, ok ? 200 : 401, JSON.stringify({ ok }));
    }
    if (url.pathname === "/logout") {
      signOut(res);
      res.writeHead(302, { Location: "/login" });
      return void res.end();
    }

    // Browser sessions cover the pages and API; /mcp accepts only the token.
    const session = loginRequired() && url.pathname !== "/mcp" && !authorised(req, url) && (await hasSession(req, res));
    if (!session && !authorised(req, url)) {
      if (loginRequired() && url.pathname === "/") {
        res.writeHead(302, { Location: "/login" });
        return void res.end();
      }
      return send(res, 401, JSON.stringify({ error: "Unauthorized" }));
    }

    if ((url.pathname === "/" || url.pathname === "/builder") && req.method === "GET") return send(res, 200, INDEX_HTML, "text/html; charset=utf-8");

    if (url.pathname === "/api/basketball" && req.method === "GET") {
      const result = await sportybetBasketballTotals(
        client,
        {
          date: url.searchParams.get("date") ?? "",
          dateTo: url.searchParams.get("to") || undefined,
          league: url.searchParams.get("league") || undefined,
          saveToDisk: false,
        },
        config.tzOffsetMinutes,
      );
      return send(res, result.isError ? 422 : 200, result.content[0]!.text);
    }

    if ((url.pathname === "/api/football" || url.pathname === "/api/draws") && req.method === "GET") {
      const run = url.pathname === "/api/football" ? sportybetFootballPicks : sportybetDrawLeagues;
      const result = await run(
        client,
        { date: url.searchParams.get("date") ?? "", dateTo: url.searchParams.get("to") || undefined, league: url.searchParams.get("league") || undefined },
        config.tzOffsetMinutes,
      );
      return send(res, result.isError ? 422 : 200, result.content[0]!.text);
    }

    if (url.pathname === "/api/code" && req.method === "GET") {
      const slip = await loadSlip(client, url.searchParams.get("code") ?? "", config.tzOffsetMinutes);
      return send(res, 200, JSON.stringify(slip));
    }

    if (url.pathname === "/api/code/analyse" && req.method === "GET") {
      const slip = await analyseSlip(client, url.searchParams.get("code") ?? "", config.tzOffsetMinutes);
      return send(res, 200, JSON.stringify(slip));
    }

    if (url.pathname === "/api/daily" && req.method === "GET") {
      try {
        return send(res, 200, JSON.stringify(await dailyOdds(client, config.tzOffsetMinutes, url.searchParams.get("from") ?? "", url.searchParams.get("to") ?? "")));
      } catch (err) {
        if (!(err instanceof RangeError)) throw err;
        return send(res, 422, JSON.stringify({ error: { message: err.message } }));
      }
    }

    if (url.pathname === "/api/build" && req.method === "GET") {
      const odds = Number(url.searchParams.get("odds"));
      if (!(odds >= 1.2 && odds <= 1000)) return send(res, 422, JSON.stringify({ error: "Odds must be 1.2-1000." }));
      try {
        return send(res, 200, JSON.stringify(await buildSlip(client, odds, url.searchParams.get("from") ?? "", url.searchParams.get("to") ?? "", config.tzOffsetMinutes, Date.now(), url.searchParams.get("picks")?.split(",").filter(Boolean))));
      } catch (err) {
        if (!(err instanceof RangeError)) throw err;
        return send(res, 422, JSON.stringify({ error: err.message }));
      }
    }

    if (url.pathname === "/api/h2h" && req.method === "GET") {
      const result = await headToHead(Number(url.searchParams.get("one")), Number(url.searchParams.get("two")));
      return send(res, 200, JSON.stringify(result));
    }

    if (url.pathname === "/api/code/rebook" && req.method === "POST") {
      const body = (await readBody(req)) as { code?: unknown; keep?: unknown } | undefined;
      const keep = Array.isArray(body?.keep) ? body.keep.filter((k): k is string => typeof k === "string") : [];
      const slip = await rebookSlip(client, String(body?.code ?? ""), keep, config.tzOffsetMinutes);
      return send(res, 200, JSON.stringify(slip));
    }

    if (url.pathname === "/basketball.csv" && req.method === "GET") {
      const date = url.searchParams.get("date") ?? "";
      const result = await sportybetBasketballTotals(
        client,
        {
          date,
          dateTo: url.searchParams.get("to") || undefined,
          league: url.searchParams.get("league") ?? undefined,
          includeCsv: true,
          saveToDisk: false,
        },
        config.tzOffsetMinutes,
      );
      const body = JSON.parse(result.content[0]!.text) as { csv?: string };
      if (result.isError || !body.csv) return send(res, 422, result.content[0]!.text);
      res.writeHead(200, {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="basketball_${date}${url.searchParams.get("to") && url.searchParams.get("to") !== date ? "_" + url.searchParams.get("to") : ""}.csv"`,
      });
      return void res.end("\uFEFF" + body.csv); // BOM so Excel reads accented names
    }

    if (url.pathname === "/mcp") {
      // Stateless: a fresh server + transport per request, shared client (and cache).
      const server = createMcpServer(client, config);
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
      res.on("close", () => {
        void transport.close();
        void server.close();
      });
      await server.connect(transport);
      const parsed = req.method === "POST" ? await readBody(req) : undefined;
      return await transport.handleRequest(req, res, parsed);
    }

    return send(res, 404, JSON.stringify({ error: "Not found" }));
  } catch (err) {
    logger.error({ message: err instanceof Error ? err.message : String(err), path: url.pathname });
    if (res.headersSent) return;
    if (err instanceof SportyBetError) {
      return send(res, 502, JSON.stringify({ error: { code: err.code, message: err.message, action: err.action } }));
    }
    send(res, 500, JSON.stringify({ error: "Internal error" }));
  }
}

if (!process.env.VERCEL) {
  createServer(handler).listen(PORT, () => {
    logger.info({ message: `sportybet-mcp HTTP listening on :${PORT} (region=${config.region})` });
  });
}

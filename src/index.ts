/**
 * SportyBet MCP Server — entry point.
 *
 * Exposes SportyBet football fixtures, markets, odds, combined-odds math,
 * and NON-STAKING booking-code preparation to AI agents over MCP stdio.
 *
 * Safety boundary: this server can ONLY prepare betslips and create shareable
 * booking codes. It has no code path that places, submits, or stakes a wager,
 * and it never requests credentials.
 * Yup
 */
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { loadConfig } from "./config.js";
import { SportyBetClient } from "./client.js";
import { logger } from "./logger.js";
import { createMcpServer } from "./server.js";

const config = loadConfig();
const client = new SportyBetClient(config);
const server = createMcpServer(client, config);

const transport = new StdioServerTransport();
await server.connect(transport);

logger.info({ message: `sportybet-mcp ready (region=${config.region})` });
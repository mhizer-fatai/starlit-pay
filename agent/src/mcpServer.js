// The Starlit agent as an MCP server (stdio). The agent key stays in this
// process: the model only sees tools and their results, never the key.
// stdout carries the protocol, so nothing else may be printed there.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

import { LimitError } from "./limits.js";

const text = (value) => ({ content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }] });
const failure = (err) => ({ ...text(err instanceof LimitError ? `Refused by the owner's limits: ${err.message}` : `Failed: ${err.message}`), isError: true });

export function createMcpServer({ payer, limits, wallet, ledger, version }) {
  const server = new McpServer({ name: "starlit-pay", version });

  server.registerTool(
    "starlit_fetch_paid",
    {
      title: "Fetch a paid URL",
      description:
        "Fetches a URL. If the service asks for payment (HTTP 402, x402 on Stellar), pays it in USDC from this agent's private Starlit budget, " +
        "but only within the owner's limits. Returns the service's response and, if it paid, the amount and transaction.",
      inputSchema: {
        url: z.string().url().describe("The URL to fetch"),
        method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).optional().describe("HTTP method, GET by default"),
        body: z.string().max(100_000).optional().describe("Request body, for POST/PUT/PATCH"),
        contentType: z.string().max(100).optional().describe("Content-Type of the body, application/json by default"),
      },
    },
    async ({ url, method = "GET", body, contentType }) => {
      try {
        const init = { method };
        if (body !== undefined) {
          init.body = body;
          init.headers = { "content-type": contentType ?? "application/json" };
        }
        return text(await payer.fetchPaid(url, init));
      } catch (err) {
        return failure(err);
      }
    }
  );

  server.registerTool(
    "starlit_get_limits",
    {
      title: "Spending limits",
      description: "The owner's spending limits for this agent and how much is left today.",
      inputSchema: {},
    },
    async () => {
      try {
        return text(await limits.describe());
      } catch (err) {
        return failure(err);
      }
    }
  );

  server.registerTool(
    "starlit_get_balance",
    {
      title: "Budget balance",
      description: "How much USDC is left in this agent's budget.",
      inputSchema: {},
    },
    async () => {
      try {
        return text(await wallet.balance());
      } catch (err) {
        return failure(err);
      }
    }
  );

  server.registerTool(
    "starlit_spending_report",
    {
      title: "Spending report",
      description: "What this agent has paid for: the payments it made (service, amount, transaction), newest first.",
      inputSchema: { limit: z.number().int().min(1).max(100).optional().describe("How many payments, 20 by default") },
    },
    async ({ limit = 20 }) => {
      try {
        const payments = (await ledger.all()).slice(-limit).reverse();
        return text({ payments, onChain: await wallet.history(limit) });
      } catch (err) {
        return failure(err);
      }
    }
  );

  return server;
}

export async function runMcpServer(deps) {
  const server = createMcpServer(deps);
  await server.connect(new StdioServerTransport());
  console.error(`Starlit agent MCP server running for ${deps.address}`);
}

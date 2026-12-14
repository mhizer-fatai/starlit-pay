// The Starlit agent as an MCP server (stdio). The agent key stays in this
// process: the model only sees tools and their results, never the key.
// stdout carries the protocol, so nothing else may be printed there.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

import { LimitError } from "./limits.js";

const text = (value) => ({ content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }] });
const failure = (err) => ({ ...text(err instanceof LimitError ? `Refused by the owner's limits: ${err.message}` : `Failed: ${err.message}`), isError: true });

export function createMcpServer({ limits, ledger, version }) {
  const server = new McpServer({ name: "starlit-pay", version });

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
    "starlit_spending_report",
    {
      title: "Spending report",
      description: "What this agent has paid for: the payments it made (service, amount, transaction), newest first.",
      inputSchema: { limit: z.number().int().min(1).max(100).optional().describe("How many payments, 20 by default") },
    },
    async ({ limit = 20 }) => {
      try {
        const payments = (await ledger.all()).slice(-limit).reverse();
        return text({ payments });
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

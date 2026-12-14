#!/usr/bin/env node
// starlit-agent: private payments for AI agents with Starlit Pay.
//
//   starlit-agent mcp                 run as an MCP server (stdio) for Claude and other agents
//   starlit-agent limits | report
//
// Settings come from the environment, or a .env file in the current folder
// (the AI agents page in Starlit Pay writes both).

import { existsSync } from "node:fs";
import { createRequire } from "node:module";

import { ConfigError, loadConfig } from "../src/config.js";
import { createLedger } from "../src/ledger.js";
import { createLimits, LimitError } from "../src/limits.js";
import { runMcpServer } from "../src/mcpServer.js";

const { version } = createRequire(import.meta.url)("../package.json");
const USAGE = `starlit-agent ${version}

  starlit-agent mcp                        Run as an MCP server (stdio)
  starlit-agent limits                     The owner's limits and what's left today
  starlit-agent report                     What the agent has paid for
`;

function loadDotEnv() {
  if (!process.env.STARLIT_AGENT_SECRET && existsSync(".env")) process.loadEnvFile(".env");
}

const print = (value) => console.log(typeof value === "string" ? value : JSON.stringify(value, null, 2));

async function main([command]) {
  if (!command || command === "help" || command === "--help") return print(USAGE);
  if (command === "--version") return print(version);

  loadDotEnv();
  const config = loadConfig();
  const ledger = createLedger(config.ledgerPath);
  const limits = createLimits(config, ledger);

  switch (command) {
    case "mcp":
      return runMcpServer({ limits, ledger, version, address: config.address });
    case "limits":
      return print(await limits.describe());
    case "report":
      return print({ payments: (await ledger.all()).reverse() });
    default:
      throw new ConfigError(`Unknown command "${command}".\n\n${USAGE}`);
  }
}

main(process.argv.slice(2)).catch((err) => {
  const known = err instanceof ConfigError || err instanceof LimitError;
  console.error(known ? err.message : `Error: ${err.stack ?? err.message}`);
  process.exitCode = 1;
});

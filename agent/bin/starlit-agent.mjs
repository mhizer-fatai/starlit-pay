#!/usr/bin/env node
// starlit-agent: private payments for AI agents with Starlit Pay.
//
//   starlit-agent mcp                 run as an MCP server (stdio) for Claude and other agents
//   starlit-agent pay <url> [--method POST] [--data '{"a":1}']
//   starlit-agent balance | limits | report
//
// Settings come from the environment, or a .env file in the current folder
// (the AI agents page in Starlit Pay writes both).

import { existsSync } from "node:fs";
import { createRequire } from "node:module";

import { ConfigError, loadConfig } from "../src/config.js";
import { createLedger } from "../src/ledger.js";
import { createLimits, LimitError } from "../src/limits.js";
import { runMcpServer } from "../src/mcpServer.js";
import { createPayer } from "../src/payer.js";
import { createWalletView } from "../src/wallet.js";

const { version } = createRequire(import.meta.url)("../package.json");
const USAGE = `starlit-agent ${version}

  starlit-agent mcp                        Run as an MCP server (stdio)
  starlit-agent pay <url> [--method M] [--data BODY]
                                           Fetch a URL, paying with x402 within the limits
  starlit-agent balance                    USDC left in the budget
  starlit-agent limits                     The owner's limits and what's left today
  starlit-agent report                     What the agent has paid for
`;

function option(args, name) {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
}

function loadDotEnv() {
  if (!process.env.STARLIT_AGENT_SECRET && existsSync(".env")) process.loadEnvFile(".env");
}

const print = (value) => console.log(typeof value === "string" ? value : JSON.stringify(value, null, 2));

async function main([command, ...args]) {
  if (!command || command === "help" || command === "--help") return print(USAGE);
  if (command === "--version") return print(version);

  loadDotEnv();
  const config = loadConfig();
  const ledger = createLedger(config.ledgerPath);
  const limits = createLimits(config, ledger);
  const wallet = createWalletView(config);
  const payer = createPayer(config, limits, ledger);

  switch (command) {
    case "mcp":
      return runMcpServer({ payer, limits, wallet, ledger, version, address: config.address });
    case "pay": {
      const url = args[0];
      if (!url) throw new ConfigError("Usage: starlit-agent pay <url> [--method M] [--data BODY]");
      const data = option(args, "--data");
      const init = { method: option(args, "--method") ?? (data ? "POST" : "GET") };
      if (data) {
        init.body = data;
        init.headers = { "content-type": "application/json" };
      }
      return print(await payer.fetchPaid(url, init));
    }
    case "balance":
      return print(await wallet.balance());
    case "limits":
      return print(await limits.describe());
    case "report":
      return print({ payments: (await ledger.all()).reverse(), onChain: await wallet.history() });
    default:
      throw new ConfigError(`Unknown command "${command}".\n\n${USAGE}`);
  }
}

main(process.argv.slice(2)).catch((err) => {
  const known = err instanceof ConfigError || err instanceof LimitError;
  console.error(known ? err.message : `Error: ${err.stack ?? err.message}`);
  process.exitCode = 1;
});

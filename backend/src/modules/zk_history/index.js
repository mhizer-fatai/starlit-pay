import { Router } from "express";
import { RPC_URL, supabase } from "../../config.js";
import { createDaemonState } from "../../daemon_state.js";
import { asyncHandler } from "../../http/errors.js";
import { logger } from "../../http/logger.js";
import { createZkHistoryIngest, createRpcCall, ZK_HISTORY_STATE } from "./ingest.js";
import { createZkHistoryRepository } from "./repository.js";
import { createZkHistoryRpc } from "./rpc.js";

// History of the private pools (real ZK) for the SPP SDK: the contracts its
// indexer reads (enabled pools, allowlist, key registry), from the first
// deployment (post-quantum pools, SPP circuits-v0.8, 5 Dec 2026). Testnet values; ZK_HISTORY_CONTRACTS overrides.
const DEFAULT_CONTRACTS = [
  "CCTL7DLL2FUQOYHJNWLKBAOFD6WI5J3XBCXJNW4443JZVU65VULF4S3G", // XLM pool
  "CBSEEL3TH2JOVTGE27BAIELRLOPYW7EAVRICESCOSF4BXDI7RJYSINQY", // USDC pool
  "CDDHSDDUDMAQC3Y2EV4GR4BZ2R4K6UBRHJCWUWFCSOCERVLYCIDNIWCF", // allowlist
  "CBSC6EH7OL4U264GXSTKKM5LZ5KCK7GEGA66RUD7RHMNYM243JHX66ZK", // key registry
];
const contracts = (process.env.ZK_HISTORY_CONTRACTS ?? DEFAULT_CONTRACTS.join(",")).split(",").map((id) => id.trim()).filter(Boolean);
const START_LEDGER = Number(process.env.ZK_HISTORY_START_LEDGER || 6093760);
// Hand off to Stellar RPC 5 days behind the tip (5-second ledgers), like the SPP bootnode.
const CUTOFF_LEDGERS = Number(process.env.ZK_HISTORY_CUTOFF_LEDGERS || (5 * 24 * 60 * 60) / 5);
const POLL_INTERVAL_MS = 15_000;

// One saved position per deployment: new pools start archiving from their own
// deployment ledger instead of carrying on from the old pools' position.
export const STATE_KEY = `${ZK_HISTORY_STATE}:${contracts[0]}`;

const rpcCall = createRpcCall(RPC_URL);
const state = createDaemonState(supabase);
const repository = createZkHistoryRepository(supabase);

const handle = createZkHistoryRpc({
  repository,
  contracts,
  minDeploymentLedger: START_LEDGER,
  state: async () => (await state.get(STATE_KEY)) ?? {},
  cutoffLedgers: CUTOFF_LEDGERS,
  upstreamLatestLedger: () => rpcCall("getLatestLedger", {}),
});

// Public chain data, no sign-in: the SDK calls it like any Stellar RPC.
export const zkHistoryRouter = Router();
zkHistoryRouter.post(
  "/api/zk/history",
  asyncHandler(async (req, res) => {
    res.status(200).json(await handle(req.body, logger));
  })
);

export function startZkHistory() {
  logger.info("ZK history archive started.");
  const ingest = createZkHistoryIngest({ rpcCall, repository, state, contracts, startLedger: START_LEDGER, logger, stateKey: STATE_KEY });
  ingest();
  setInterval(ingest, POLL_INTERVAL_MS);
}

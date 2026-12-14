import * as StellarSdk from "@stellar/stellar-sdk";
import rateLimit from "express-rate-limit";
import { horizon, NETWORK_PASSPHRASE, relayerKeypair } from "../../config.js";
import { authLayer } from "../../auth_layer/mount.js";
import { requireAuth } from "../../http/auth.js";
import { logger } from "../../http/logger.js";
import { createPaymentApproval } from "../../payment_approval.js";
import { USDC_ISSUER } from "../../tokens.js";
import { ZK_POOLS } from "../../zk_pools.js";
import { createAgentWallets } from "./service.js";
import { createAgentWalletsRouter } from "./routes.js";

// AGENT_PAYMENTS_ENABLED=true switches the agent budget routes on.
const enabled = process.env.AGENT_PAYMENTS_ENABLED === "true";
const maxWallets = Math.max(1, parseInt(process.env.AGENT_WALLETS_MAX || "200", 10) || 200);
// XLM each agent wallet starts with for the fees of its own private payments (returned on close).
const startingXlm = /^\d{1,3}(\.\d{1,7})?$/.test(process.env.AGENT_STARTING_XLM || "") ? process.env.AGENT_STARTING_XLM : "2";

// Limits are per signed-in user (the routes run after requireAuth).
const perUser = (windowMs, max, error) =>
  rateLimit({ windowMs, max, keyGenerator: (req) => `user:${req.user.id}`, standardHeaders: true, legacyHeaders: false, message: { error } });

export const agentWalletsRouter = createAgentWalletsRouter({
  wallets: createAgentWallets({
    sponsorKeypair: relayerKeypair,
    horizon,
    networkPassphrase: NETWORK_PASSPHRASE,
    usdc: new StellarSdk.Asset("USDC", USDC_ISSUER),
    usdcPool: ZK_POOLS.USDC,
    maxWallets,
    startingXlm,
    logger,
  }),
  enabled,
  requireAuth,
  requirePaymentApproval: createPaymentApproval({ sessions: authLayer.sessions }),
  openLimiter: perUser(24 * 60 * 60 * 1000, 5, "You've opened the most agent budgets allowed today. Try again tomorrow."),
  feeLimiter: perUser(60 * 60 * 1000, 20, "Too many agent wallet requests. Try again later."),
});

if (enabled) logger.info(`Agent payments are on (up to ${maxWallets} agent wallets).`);

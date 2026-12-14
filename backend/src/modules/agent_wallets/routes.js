import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../../http/errors.js";
import { validateBody } from "../../http/validate.js";

const xdr = z.string().min(1).max(32_768).regex(/^[A-Za-z0-9+/=]+$/, "expected base64 XDR");
const openRequest = z.object({ publicKey: z.string().length(56) });
const signedRequest = z.object({ xdr });

/**
 * Agent budgets (see service.js). Opening needs a recent unlock, like a
 * payment; sweeping and closing are signed by the agent wallet itself.
 * Every route sits behind the feature flag: with it off, none exist.
 */
export function createAgentWalletsRouter({ wallets, enabled, requireAuth, requirePaymentApproval, openLimiter, feeLimiter }) {
  const router = Router();
  if (!enabled) return router;

  router.post(
    "/api/agent-wallets/open/prepare",
    requirePaymentApproval,
    openLimiter,
    validateBody(openRequest),
    asyncHandler(async (req, res) => {
      res.json(await wallets.prepareOpen(req.body.publicKey));
    })
  );

  router.post(
    "/api/agent-wallets/open/submit",
    requireAuth,
    validateBody(signedRequest),
    asyncHandler(async (req, res) => {
      res.json(await wallets.submitOpen(req.body.xdr));
    })
  );

  router.post(
    "/api/agent-wallets/sweep",
    requireAuth,
    feeLimiter,
    validateBody(signedRequest),
    asyncHandler(async (req, res) => {
      res.json(await wallets.sweep(req.body.xdr));
    })
  );

  router.post(
    "/api/agent-wallets/close",
    requireAuth,
    feeLimiter,
    validateBody(signedRequest),
    asyncHandler(async (req, res) => {
      res.json(await wallets.close(req.body.xdr));
    })
  );

  return router;
}

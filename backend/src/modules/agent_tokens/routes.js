import { Router } from "express";
import { z } from "zod";
import { asyncHandler } from "../../http/errors.js";
import { validateBody } from "../../http/validate.js";

const createRequest = z.object({ label: z.string().min(1).max(40) });

/**
 * The owner manages their agents' tokens. Creating one needs a recent
 * passkey/PIN confirmation, like a payment: the token lets an agent spend
 * the private balance it is given.
 */
export function createAgentTokensRouter({ tokens, enabled, requireAuth, requirePaymentApproval }) {
  const router = Router();
  if (!enabled) return router;

  router.get(
    "/api/agent-tokens",
    requireAuth,
    asyncHandler(async (req, res) => {
      res.json({ agents: await tokens.list(req.user.id) });
    })
  );

  router.post(
    "/api/agent-tokens",
    requirePaymentApproval,
    validateBody(createRequest),
    asyncHandler(async (req, res) => {
      res.status(201).json(await tokens.create(req.user.id, req.body.label));
    })
  );

  router.delete(
    "/api/agent-tokens/:id",
    requireAuth,
    asyncHandler(async (req, res) => {
      if (!z.string().uuid().safeParse(req.params.id).success) return res.status(404).json({ error: "No such active agent." });
      await tokens.revoke(req.user.id, req.params.id);
      res.json({ revoked: true });
    })
  );

  return router;
}

/**
 * For the relayer's routes: an agent with a valid token gets through as its
 * owner (req.agent marks it); anyone else goes through `fallback`, the usual
 * signed-in check.
 */
export function allowAgents({ tokens, enabled, fallback, agentBearer }) {
  return async function agentOrFallback(req, res, next) {
    const token = enabled ? agentBearer(req) : null;
    if (!token) return fallback(req, res, next);
    try {
      const agent = await tokens.authenticate(token);
      if (!agent) return res.status(401).json({ error: "This agent's token is not valid or was removed.", code: "invalid_agent_token" });
      req.user = { id: agent.userId };
      req.agent = { tokenId: agent.tokenId };
      next();
    } catch (err) {
      next(err);
    }
  };
}

import { supabase } from "../../config.js";
import { authLayer } from "../../auth_layer/mount.js";
import { requireAuth } from "../../http/auth.js";
import { createPaymentApproval } from "../../payment_approval.js";
import { createAgentTokensRepository } from "./repository.js";
import { agentBearer, createAgentTokensService } from "./service.js";
import { allowAgents, createAgentTokensRouter } from "./routes.js";

// AGENT_PAYMENTS_ENABLED=true switches agent tokens on (sql/schema_agents.sql must be applied).
export const agentPaymentsEnabled = process.env.AGENT_PAYMENTS_ENABLED === "true";

export const agentTokens = createAgentTokensService({ repository: createAgentTokensRepository(supabase) });

export const agentTokensRouter = createAgentTokensRouter({
  tokens: agentTokens,
  enabled: agentPaymentsEnabled,
  requireAuth,
  requirePaymentApproval: createPaymentApproval({ sessions: authLayer.sessions }),
});

/** Wraps a relayer guard so agents with a valid token pass too. */
export const orAgent = (fallback) => allowAgents({ tokens: agentTokens, enabled: agentPaymentsEnabled, fallback, agentBearer });

// The limits last given to each agent, kept on this device only so the setup
// can be shown again with the same values. The agent enforces the copy in its
// own environment; this is just a convenience.

import { DEFAULT_LIMITS, type AgentLimits } from "@/lib/agents/agentSetup";

const key = (address: string) => `starlit_agent_limits_${address}`;

export function readLimits(address: string): AgentLimits {
  try {
    const saved = JSON.parse(localStorage.getItem(key(address)) ?? "null") as Partial<AgentLimits> | null;
    return { ...DEFAULT_LIMITS, ...(saved ?? {}) };
  } catch {
    return DEFAULT_LIMITS;
  }
}

export function saveLimits(address: string, limits: AgentLimits) {
  try {
    localStorage.setItem(key(address), JSON.stringify(limits));
  } catch {
    /* storage unavailable: the defaults show next time */
  }
}

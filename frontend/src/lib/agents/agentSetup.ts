// What the owner copies into their agent's environment: the agent key and the
// spending limits the Starlit agent (agent/ in the repo) enforces before it
// signs anything. With no limits it refuses to pay at all.

export interface AgentLimits {
  /** Most USDC one payment may cost. */
  maxPaymentUsdc: string;
  /** Most USDC paid in any 24 hours. */
  maxDailyUsdc: string;
  /** Sites the agent may pay (host names); empty means any. */
  allowedHosts: string[];
  /** ISO date after which the agent refuses to pay; empty means no expiry. */
  expiresAt: string;
}

export const DEFAULT_LIMITS: AgentLimits = { maxPaymentUsdc: "0.10", maxDailyUsdc: "1.00", allowedHosts: [], expiresAt: "" };

const USDC_AMOUNT = /^\d{1,6}(\.\d{1,7})?$/;
const HOST = /^(?=.{1,253}$)([a-z0-9-]+\.)*[a-z0-9-]+$/i;

/** A reason the limits can't be used, or null when they are fine. */
export function limitsProblem(limits: AgentLimits): string | null {
  if (!USDC_AMOUNT.test(limits.maxPaymentUsdc) || Number(limits.maxPaymentUsdc) <= 0) return "Set a per-payment limit above 0.";
  if (!USDC_AMOUNT.test(limits.maxDailyUsdc) || Number(limits.maxDailyUsdc) <= 0) return "Set a daily limit above 0.";
  if (Number(limits.maxPaymentUsdc) > Number(limits.maxDailyUsdc)) return "The per-payment limit can't be more than the daily limit.";
  const badHost = limits.allowedHosts.find((host) => !HOST.test(host));
  if (badHost) return `"${badHost}" isn't a site name, like api.example.com.`;
  if (limits.expiresAt && Number.isNaN(Date.parse(limits.expiresAt))) return "The expiry date isn't valid.";
  return null;
}

/** Splits "a.com, b.com" or one per line into host names. */
export function parseHosts(text: string): string[] {
  return text
    .split(/[\s,]+/)
    .map((host) => host.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, ""))
    .filter(Boolean);
}

export function agentEnv(secret: string, limits: AgentLimits): Record<string, string> {
  const env: Record<string, string> = {
    STARLIT_AGENT_SECRET: secret,
    STELLAR_NETWORK: "stellar:testnet",
    MAX_PAYMENT_USDC: limits.maxPaymentUsdc,
    MAX_DAILY_USDC: limits.maxDailyUsdc,
  };
  if (limits.allowedHosts.length) env.ALLOWED_HOSTS = limits.allowedHosts.join(",");
  if (limits.expiresAt) env.EXPIRES_AT = new Date(limits.expiresAt).toISOString();
  return env;
}

/** A .env file for the Starlit agent. */
export function agentEnvFile(secret: string, limits: AgentLimits): string {
  return `${Object.entries(agentEnv(secret, limits))
    .map(([key, value]) => `${key}=${value}`)
    .join("\n")}\n`;
}

/** The MCP server entry for Claude and other MCP clients (path to the repo's agent/ folder). */
export function mcpConfig(secret: string, limits: AgentLimits): string {
  return JSON.stringify(
    { mcpServers: { "starlit-pay": { command: "node", args: ["/path/to/starlit-pay/agent/bin/starlit-agent.mjs", "mcp"], env: agentEnv(secret, limits) } } },
    null,
    2
  );
}

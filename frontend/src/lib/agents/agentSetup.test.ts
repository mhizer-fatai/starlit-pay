import { describe, expect, test } from "vitest";

import { agentEnvFile, DEFAULT_LIMITS, limitsProblem, mcpConfig, parseHosts } from "./agentSetup";

describe("agent setup", () => {
  test("default limits are usable", () => {
    expect(limitsProblem(DEFAULT_LIMITS)).toBeNull();
  });

  test("refuses missing, zero or inverted limits and bad hosts", () => {
    expect(limitsProblem({ ...DEFAULT_LIMITS, maxPaymentUsdc: "" })).toMatch(/per-payment/);
    expect(limitsProblem({ ...DEFAULT_LIMITS, maxDailyUsdc: "0" })).toMatch(/daily/);
    expect(limitsProblem({ ...DEFAULT_LIMITS, maxPaymentUsdc: "5", maxDailyUsdc: "1" })).toMatch(/can't be more/);
    expect(limitsProblem({ ...DEFAULT_LIMITS, allowedHosts: ["not a host"] })).toMatch(/isn't a site name/);
    expect(limitsProblem({ ...DEFAULT_LIMITS, expiresAt: "soon" })).toMatch(/expiry/);
  });

  test("parses sites from commas, lines and full URLs", () => {
    expect(parseHosts("https://Api.Example.com/x, stellar.org\nfoo.dev")).toEqual(["api.example.com", "stellar.org", "foo.dev"]);
  });

  test("writes the env file and MCP config with the limits", () => {
    const limits = { ...DEFAULT_LIMITS, allowedHosts: ["stellar.org"], expiresAt: "2026-12-31" };
    const env = agentEnvFile("SSECRET", limits);
    expect(env).toContain("STARLIT_AGENT_SECRET=SSECRET\n");
    expect(env).toContain("MAX_PAYMENT_USDC=0.10\n");
    expect(env).toContain("ALLOWED_HOSTS=stellar.org\n");
    expect(env).toContain("EXPIRES_AT=2026-12-31T00:00:00.000Z\n");
    const config = JSON.parse(mcpConfig("SSECRET", limits));
    expect(config.mcpServers["starlit-pay"].env.MAX_DAILY_USDC).toBe("1.00");
  });
});

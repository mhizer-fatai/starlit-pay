import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Keypair } from "@stellar/stellar-sdk";

import { ConfigError, fromStroops, loadConfig, NETWORKS, toStroops } from "../src/config.js";
import { createLedger } from "../src/ledger.js";
import { createLimits, LimitError } from "../src/limits.js";
import { createPayer } from "../src/payer.js";

const secret = Keypair.random().secret();
const USDC = NETWORKS["stellar:testnet"].usdcContract;
const baseEnv = { STARLIT_AGENT_SECRET: secret, MAX_PAYMENT_USDC: "0.05", MAX_DAILY_USDC: "0.10" };
const fakeLedger = (spent = 0n) => ({ spentToday: async () => spent, record: async () => {}, all: async () => [] });
const request = (overrides = {}) => ({ url: "https://api.example.com/data", network: "stellar:testnet", asset: USDC, amount: "100000", payTo: "GPAYEE", ...overrides });

test("amounts convert to and from stroops exactly", () => {
  assert.equal(toStroops("0.05"), 500_000n);
  assert.equal(toStroops("12"), 120_000_000n);
  assert.equal(fromStroops(500_000n), "0.05");
  assert.equal(fromStroops(120_000_000n), "12");
  assert.throws(() => toStroops("1e3"), ConfigError);
  assert.throws(() => toStroops("0.12345678"), ConfigError);
});

test("config refuses to run without a key or without both limits", () => {
  assert.throws(() => loadConfig({ ...baseEnv, STARLIT_AGENT_SECRET: "nope" }), /STARLIT_AGENT_SECRET/);
  assert.throws(() => loadConfig({ ...baseEnv, MAX_DAILY_USDC: "" }), /Without limits/);
  assert.throws(() => loadConfig({ ...baseEnv, MAX_PAYMENT_USDC: "1" }), /can't be more/);
  assert.throws(() => loadConfig({ ...baseEnv, STELLAR_NETWORK: "stellar:pubnet" }), /Unsupported/);
  const config = loadConfig({ ...baseEnv, ALLOWED_HOSTS: "Stellar.org, api.example.com" });
  assert.deepEqual(config.allowedHosts, ["stellar.org", "api.example.com"]);
  assert.equal(config.maxPayment, 500_000n);
});

test("limits allow a payment within every limit", async () => {
  const limits = createLimits(loadConfig(baseEnv), fakeLedger());
  assert.equal(await limits.checkPayment(request()), 100_000n);
});

test("limits refuse over the per-payment or daily limit", async () => {
  const limits = createLimits(loadConfig(baseEnv), fakeLedger(900_000n));
  await assert.rejects(limits.checkPayment(request({ amount: "600000" })), /per-payment limit/);
  await assert.rejects(limits.checkPayment(request({ amount: "200000" })), /daily limit/);
});

test("limits refuse other sites, recipients, tokens, networks and expired budgets", async () => {
  const config = loadConfig({ ...baseEnv, ALLOWED_HOSTS: "example.com", ALLOWED_PAYTO: "GPAYEE", EXPIRES_AT: "2026-12-31" });
  const limits = createLimits(config, fakeLedger(), { now: () => Date.parse("2026-12-15") });
  await limits.checkPayment(request()); // a subdomain of an allowed site is fine
  await assert.rejects(limits.checkPayment(request({ url: "https://evil.com/x" })), LimitError);
  await assert.rejects(limits.checkPayment(request({ url: "https://notexample.com/x" })), LimitError);
  await assert.rejects(limits.checkPayment(request({ payTo: "GOTHER" })), LimitError);
  await assert.rejects(limits.checkPayment(request({ asset: "CSOMEOTHERTOKEN" })), /other than USDC/);
  await assert.rejects(limits.checkPayment(request({ network: "stellar:pubnet" })), /pays on/);

  const expired = createLimits(config, fakeLedger(), { now: () => Date.parse("2027-01-02") });
  await assert.rejects(expired.checkPayment(request()), /expired/);
});

test("the ledger keeps payments and totals the last 24 hours", async () => {
  const path = join(await mkdtemp(join(tmpdir(), "starlit-agent-")), "ledger.json");
  let now = Date.parse("2026-12-14T10:00:00Z");
  const ledger = createLedger(path, { now: () => now });
  await ledger.record({ amount: 100_000n, url: "https://a", payTo: "G1", scheme: "exact", transaction: "t1" });
  now += 23 * 60 * 60 * 1000;
  await ledger.record({ amount: 50_000n, url: "https://b", payTo: "G2", scheme: "exact", transaction: "t2" });
  assert.equal(await ledger.spentToday(), 150_000n);
  now += 2 * 60 * 60 * 1000; // the first payment is now over 24 hours old
  assert.equal(await ledger.spentToday(), 50_000n);
  assert.equal((await ledger.all()).length, 2);
});

test("the payer refuses an over-limit 402 before signing anything", async () => {
  const config = loadConfig(baseEnv);
  let calls = 0;
  const paymentRequired = {
    x402Version: 2,
    resource: { url: "https://api.example.com/data" },
    accepts: [{ scheme: "exact", network: "stellar:testnet", asset: USDC, amount: "9000000", payTo: Keypair.random().publicKey(), maxTimeoutSeconds: 60, extra: { areFeesSponsored: true } }],
  };
  const fakeFetch = async () => {
    calls++;
    return new Response(JSON.stringify({}), {
      status: 402,
      headers: { "content-type": "application/json", "payment-required": Buffer.from(JSON.stringify(paymentRequired)).toString("base64") },
    });
  };
  let recorded = false;
  const ledger = { ...fakeLedger(), record: async () => (recorded = true) };
  const payer = createPayer(config, createLimits(config, ledger), ledger, { fetchImpl: fakeFetch });
  await assert.rejects(payer.fetchPaid("https://api.example.com/data"), LimitError);
  assert.equal(calls, 1, "no paid retry was sent");
  assert.equal(recorded, false);
});

test("our own limits refuse what the library's cap would allow (daily limit)", async () => {
  const config = loadConfig(baseEnv);
  const paymentRequired = {
    x402Version: 2,
    resource: { url: "https://api.example.com/data" },
    accepts: [{ scheme: "exact", network: "stellar:testnet", asset: USDC, amount: "100000", payTo: Keypair.random().publicKey(), maxTimeoutSeconds: 60, extra: { areFeesSponsored: true } }],
  };
  const fakeFetch = async () =>
    new Response("{}", { status: 402, headers: { "payment-required": Buffer.from(JSON.stringify(paymentRequired)).toString("base64") } });
  const ledger = fakeLedger(950_000n);
  const payer = createPayer(config, createLimits(config, ledger), ledger, { fetchImpl: fakeFetch });
  await assert.rejects(payer.fetchPaid("https://api.example.com/data"), /daily limit/);
});

test("the payer refuses a site outside the allowed list without contacting it", async () => {
  const config = loadConfig({ ...baseEnv, ALLOWED_HOSTS: "stellar.org" });
  let calls = 0;
  const payer = createPayer(config, createLimits(config, fakeLedger()), fakeLedger(), { fetchImpl: async () => (calls++, new Response("")) });
  await assert.rejects(payer.fetchPaid("https://elsewhere.com/"), LimitError);
  assert.equal(calls, 0);
});

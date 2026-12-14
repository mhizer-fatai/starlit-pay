// The agent's settings, from its environment (the Starlit app writes them).
// With no per-payment or daily limit the agent refuses to pay at all.

import { homedir } from "node:os";
import { join } from "node:path";
import { Keypair, StrKey } from "@stellar/stellar-sdk";

export const NETWORKS = {
  "stellar:testnet": {
    horizonUrl: "https://horizon-testnet.stellar.org",
    usdcIssuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
    usdcContract: "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA",
  },
};

/** USDC has 7 decimals on Stellar. */
const STROOPS = 10_000_000n;
const AMOUNT = /^(\d{1,9})(?:\.(\d{1,7}))?$/;

export class ConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = "ConfigError";
  }
}

/** "0.05" -> 500000n */
export function toStroops(amount) {
  const match = AMOUNT.exec(String(amount ?? "").trim());
  if (!match) throw new ConfigError(`Not a USDC amount: "${amount}"`);
  return BigInt(match[1]) * STROOPS + BigInt((match[2] ?? "").padEnd(7, "0"));
}

/** 500000n -> "0.05" */
export function fromStroops(stroops) {
  const value = BigInt(stroops);
  const sign = value < 0n ? "-" : "";
  const abs = value < 0n ? -value : value;
  const fraction = String(abs % STROOPS).padStart(7, "0").replace(/0+$/, "");
  return `${sign}${abs / STROOPS}${fraction ? `.${fraction}` : ""}`;
}

const list = (value) =>
  String(value ?? "")
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);

export function loadConfig(env = process.env) {
  const secret = env.STARLIT_AGENT_SECRET?.trim();
  if (!secret || !StrKey.isValidEd25519SecretSeed(secret)) {
    throw new ConfigError("STARLIT_AGENT_SECRET is missing or invalid. Copy the agent setup from the AI agents page in Starlit Pay.");
  }
  const network = env.STELLAR_NETWORK?.trim() || "stellar:testnet";
  if (!NETWORKS[network]) throw new ConfigError(`Unsupported STELLAR_NETWORK "${network}". Supported: ${Object.keys(NETWORKS).join(", ")}.`);

  if (!env.MAX_PAYMENT_USDC || !env.MAX_DAILY_USDC) {
    throw new ConfigError("Set MAX_PAYMENT_USDC and MAX_DAILY_USDC. Without limits the agent won't pay anything.");
  }
  const maxPayment = toStroops(env.MAX_PAYMENT_USDC);
  const maxDaily = toStroops(env.MAX_DAILY_USDC);
  if (maxPayment <= 0n || maxDaily <= 0n) throw new ConfigError("Limits must be above 0.");
  if (maxPayment > maxDaily) throw new ConfigError("MAX_PAYMENT_USDC can't be more than MAX_DAILY_USDC.");

  let expiresAt = null;
  if (env.EXPIRES_AT) {
    expiresAt = Date.parse(env.EXPIRES_AT);
    if (Number.isNaN(expiresAt)) throw new ConfigError(`EXPIRES_AT "${env.EXPIRES_AT}" is not a date.`);
  }

  const keypair = Keypair.fromSecret(secret);
  return {
    keypair,
    secret,
    address: keypair.publicKey(),
    network,
    ...NETWORKS[network],
    maxPayment,
    maxDaily,
    allowedHosts: list(env.ALLOWED_HOSTS),
    allowedPayTo: String(env.ALLOWED_PAYTO ?? "")
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean),
    expiresAt,
    ledgerPath: env.STARLIT_AGENT_LEDGER || join(homedir(), ".starlit-agent", `${keypair.publicKey()}.json`),
  };
}

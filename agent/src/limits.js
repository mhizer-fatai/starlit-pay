// The owner's spending limits, checked before the agent signs anything. They
// stop a confused or manipulated agent from overspending; they can't stop
// someone who has stolen the agent key itself (the budget caps that).

import { fromStroops } from "./config.js";

export class LimitError extends Error {
  constructor(message) {
    super(message);
    this.name = "LimitError";
  }
}

function hostOf(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    throw new LimitError(`Not a valid URL: ${url}`);
  }
}

const hostAllowed = (host, allowed) => allowed.length === 0 || allowed.some((entry) => host === entry || host.endsWith(`.${entry}`));

export function createLimits(config, ledger, { now = () => Date.now() } = {}) {
  /** Checks a site before any request is made. */
  function checkSite(url) {
    if (config.expiresAt && now() > config.expiresAt) throw new LimitError("This agent budget's limits have expired. Ask the owner for new ones.");
    const host = hostOf(url);
    if (!hostAllowed(host, config.allowedHosts)) throw new LimitError(`Paying ${host} isn't allowed. Allowed sites: ${config.allowedHosts.join(", ")}.`);
  }

  /** Checks a service's payment request before the agent signs it. */
  async function checkPayment({ url, network, asset, amount, payTo }) {
    checkSite(url);
    if (network !== config.network) throw new LimitError(`The service asked for payment on ${network}; this agent pays on ${config.network}.`);
    if (asset !== config.usdcContract) throw new LimitError("The service asked for a token other than USDC.");
    if (config.allowedPayTo.length && !config.allowedPayTo.includes(payTo)) throw new LimitError(`Paying ${payTo} isn't allowed.`);

    const value = BigInt(amount);
    if (value <= 0n) throw new LimitError("The service asked for an invalid amount.");
    if (value > config.maxPayment) {
      throw new LimitError(`The service asked for ${fromStroops(value)} USDC, above the ${fromStroops(config.maxPayment)} USDC per-payment limit.`);
    }
    const spent = await ledger.spentToday();
    if (spent + value > config.maxDaily) {
      throw new LimitError(
        `Paying ${fromStroops(value)} USDC would pass the daily limit: ${fromStroops(spent)} of ${fromStroops(config.maxDaily)} USDC already spent in the last 24 hours.`
      );
    }
    return value;
  }

  async function describe() {
    const spent = await ledger.spentToday();
    return {
      network: config.network,
      maxPaymentUsdc: fromStroops(config.maxPayment),
      maxDailyUsdc: fromStroops(config.maxDaily),
      spentLast24hUsdc: fromStroops(spent),
      leftTodayUsdc: fromStroops(config.maxDaily > spent ? config.maxDaily - spent : 0n),
      allowedSites: config.allowedHosts.length ? config.allowedHosts : "any",
      allowedRecipients: config.allowedPayTo.length ? config.allowedPayTo : "any",
      expiresAt: config.expiresAt ? new Date(config.expiresAt).toISOString() : null,
    };
  }

  return { checkSite, checkPayment, describe };
}

// Pays x402 services from the agent wallet. The owner's limits are checked in
// the x402 client's hook that runs before a payment is created, so nothing is
// signed unless the service's request passes them. Payments run one at a time
// so two can't both squeeze under the daily limit.

import { decodePaymentResponseHeader, wrapFetchWithPayment, x402Client } from "@x402/fetch";
import { createEd25519Signer } from "@x402/stellar";
import { ExactStellarScheme } from "@x402/stellar/exact/client";

import { fromStroops } from "./config.js";
import { LimitError } from "./limits.js";

const MAX_BODY_CHARS = 20_000;

function settlementOf(response) {
  const header = response.headers.get("payment-response") ?? response.headers.get("x-payment-response");
  if (!header) return null;
  try {
    return decodePaymentResponseHeader(header);
  } catch {
    return null;
  }
}

export function createPayer(config, limits, ledger, { fetchImpl = fetch } = {}) {
  const signer = createEd25519Signer(config.secret, config.network);
  let queue = Promise.resolve();

  async function payOnce(url, init) {
    limits.checkSite(url);
    let approved = null;
    let refusal = null;

    const client = x402Client.fromConfig({
      schemes: [{ network: config.network, client: new ExactStellarScheme(signer) }],
      // The library's own cap, kept as a second line behind ours.
      spendControls: { maxAmountPerPayment: `$${fromStroops(config.maxPayment)}` },
    });
    client.onBeforePaymentCreation(async ({ selectedRequirements: req }) => {
      try {
        const amount = await limits.checkPayment({ url, network: req.network, asset: req.asset, amount: req.amount, payTo: req.payTo });
        approved = { amount, payTo: req.payTo, scheme: req.scheme };
      } catch (err) {
        refusal = err;
        return { abort: true, reason: err.message };
      }
    });

    let response;
    try {
      response = await wrapFetchWithPayment(fetchImpl, client)(url, init);
    } catch (err) {
      if (refusal) throw refusal;
      // The library's cap refused it before our hook ran: still nothing signed.
      if (/spendControls/.test(err.message)) {
        throw new LimitError(`The service's price is above the ${fromStroops(config.maxPayment)} USDC per-payment limit, or not in USDC.`);
      }
      throw err;
    }
    if (refusal) throw refusal;

    const settlement = settlementOf(response);
    const paid = Boolean(approved && settlement?.success);
    if (paid) {
      await ledger.record({ amount: approved.amount, url, payTo: approved.payTo, scheme: approved.scheme, transaction: settlement.transaction });
    }
    const text = await response.text();
    return {
      status: response.status,
      contentType: response.headers.get("content-type"),
      body: text.length > MAX_BODY_CHARS ? `${text.slice(0, MAX_BODY_CHARS)}\n[truncated]` : text,
      payment: paid ? { amountUsdc: fromStroops(approved.amount), payTo: approved.payTo, transaction: settlement.transaction, network: config.network } : null,
    };
  }

  return {
    /** Fetches `url`, paying with x402 if the service asks and the limits allow. */
    fetchPaid(url, init) {
      const run = queue.then(
        () => payOnce(url, init),
        () => payOnce(url, init)
      );
      queue = run.catch(() => undefined);
      return run;
    },
  };
}

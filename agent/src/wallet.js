// What the agent wallet holds and has paid, read from the public chain.

import { Horizon } from "@stellar/stellar-sdk";

const isMissing = (err) => err?.response?.status === 404;

export function createWalletView(config, { horizon = new Horizon.Server(config.horizonUrl) } = {}) {
  return {
    async balance() {
      try {
        const account = await horizon.loadAccount(config.address);
        const usdc = account.balances.find((b) => b.asset_code === "USDC" && b.asset_issuer === config.usdcIssuer);
        return { address: config.address, open: true, usdc: usdc?.balance ?? "0", xlm: account.balances.find((b) => b.asset_type === "native")?.balance ?? "0" };
      } catch (err) {
        if (isMissing(err)) return { address: config.address, open: false, usdc: "0", xlm: "0" };
        throw err;
      }
    },

    /** USDC the wallet paid out or received, newest first. */
    async history(limit = 20) {
      let records;
      try {
        records = (await horizon.payments().forAccount(config.address).order("desc").limit(limit).call()).records;
      } catch (err) {
        if (isMissing(err)) return [];
        throw err;
      }
      const rows = [];
      for (const record of records) {
        const changes =
          record.type === "payment"
            ? [{ asset_code: record.asset_code, asset_issuer: record.asset_issuer, from: record.from, to: record.to, amount: record.amount }]
            : (record.asset_balance_changes ?? []);
        for (const change of changes) {
          if (change.asset_code !== "USDC" || change.asset_issuer !== config.usdcIssuer) continue;
          const out = change.from === config.address;
          if (!out && change.to !== config.address) continue;
          rows.push({ at: record.created_at, direction: out ? "paid" : "received", amountUsdc: change.amount, transaction: record.transaction_hash });
        }
      }
      return rows;
    },
  };
}

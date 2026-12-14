// A small local record of what the agent paid, kept next to the agent (not on
// any server): it gives the rolling 24-hour total the daily limit is checked
// against, and the spending report.

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const DAY_MS = 24 * 60 * 60 * 1000;

export function createLedger(path, { now = () => Date.now() } = {}) {
  async function read() {
    try {
      const data = JSON.parse(await readFile(path, "utf8"));
      return Array.isArray(data.payments) ? data.payments : [];
    } catch (err) {
      if (err.code === "ENOENT") return [];
      throw new Error(`Can't read the spending ledger at ${path}: ${err.message}`);
    }
  }

  async function write(payments) {
    await mkdir(dirname(path), { recursive: true });
    const temp = `${path}.tmp`;
    await writeFile(temp, JSON.stringify({ payments }, null, 2));
    await rename(temp, path);
  }

  return {
    /** Every recorded payment, oldest first. Amounts are stroop strings. */
    all: read,

    /** USDC (stroops) paid in the last 24 hours. */
    async spentToday() {
      const since = now() - DAY_MS;
      return (await read()).filter((p) => Date.parse(p.at) > since).reduce((sum, p) => sum + BigInt(p.amount), 0n);
    },

    async record({ amount, url, payTo, scheme, transaction }) {
      const payments = await read();
      payments.push({ at: new Date(now()).toISOString(), amount: String(amount), url, payTo, scheme, transaction });
      await write(payments);
    },
  };
}

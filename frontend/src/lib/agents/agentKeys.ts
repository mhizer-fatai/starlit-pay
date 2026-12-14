// Agent keys, derived from the vault's master seed like the wallet keys: the
// n-th agent budget always gets the same key, so any device that unlocks the
// vault finds the user's agent budgets again and nothing is stored anywhere.
//
// FROZEN: changing the label moves every agent budget to new addresses.

import { Buffer } from "buffer";
import * as StellarSdk from "@stellar/stellar-sdk";

import { hkdf, wipe } from "@/lib/vault/crypto";

/** How many agent budgets one account can ever open. */
export const MAX_AGENT_BUDGETS = 50;

export async function deriveAgentKeypair(seed: Uint8Array, index: number): Promise<StellarSdk.Keypair> {
  if (!Number.isInteger(index) || index < 0 || index >= MAX_AGENT_BUDGETS) throw new Error("Invalid agent budget number.");
  const raw = await hkdf(seed, `agent:${index}`);
  try {
    return StellarSdk.Keypair.fromRawEd25519Seed(Buffer.from(raw));
  } finally {
    wipe(raw);
  }
}

export interface AgentKey {
  index: number;
  keypair: StellarSdk.Keypair;
}

/**
 * The agent keys this account has used (their address has on-chain history,
 * even once closed) and the next unused one, which a new budget gets. A
 * closed budget's address is never reused, so budgets can't be linked.
 */
export async function discoverAgentKeys(
  seed: Uint8Array,
  hasHistory: (address: string) => Promise<boolean>
): Promise<{ used: AgentKey[]; next: AgentKey | null }> {
  const used: AgentKey[] = [];
  for (let index = 0; index < MAX_AGENT_BUDGETS; index++) {
    const keypair = await deriveAgentKeypair(seed, index);
    if (!(await hasHistory(keypair.publicKey()))) return { used, next: { index, keypair } };
    used.push({ index, keypair });
  }
  return { used, next: null };
}

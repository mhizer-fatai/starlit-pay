// Agent budgets: what the /agents page does. Each budget is an agent wallet
// (agentWallet.ts) whose key comes from the vault (agentKeys.ts). Funding and
// emptying it go through the owner's private balance, so on-chain the agent's
// money comes from the shared pool, never from the owner.

import type * as StellarSdk from "@stellar/stellar-sdk";

import { getVaultSecrets } from "@/lib/auth";
import { sendZkPayment } from "@/lib/privateWallet";
import { deriveAgentKeypair, discoverAgentKeys } from "@/lib/agents/agentKeys";
import {
  closeAgentWalletOnChain,
  hasHistory,
  loadAgentWallet,
  MIN_SWEEP_USDC,
  openAgentWallet,
  sweepToPrivateBalance,
  type AgentWalletState,
} from "@/lib/agents/agentWallet";

export interface AgentBudget extends AgentWalletState {
  index: number;
}

function vaultSeed(): Uint8Array {
  const secrets = getVaultSecrets();
  if (!secrets) throw new Error("Your wallet is locked. Unlock it first.");
  return secrets.seed;
}

/** Every budget this account has opened, newest first, closed ones included. */
export async function listAgentBudgets(): Promise<AgentBudget[]> {
  const { used } = await discoverAgentKeys(vaultSeed(), hasHistory);
  const budgets = await Promise.all(used.map(async ({ index, keypair }) => ({ index, ...(await loadAgentWallet(keypair.publicKey())) })));
  return budgets.reverse();
}

/** The agent key for one budget, to show the owner once for their agent's setup. */
export async function agentKeypair(index: number): Promise<StellarSdk.Keypair> {
  return deriveAgentKeypair(vaultSeed(), index);
}

/**
 * Opens a new budget and funds it with `amountUsdc` from the private balance.
 * The caller confirms the payment (passkey/PIN) first. If funding fails the
 * budget stays open and empty, and can be topped up.
 */
export async function createAgentBudget(amountUsdc: string, onStatus: (message: string) => void): Promise<{ index: number; funded: boolean; error?: string }> {
  const { next } = await discoverAgentKeys(vaultSeed(), hasHistory);
  if (!next) throw new Error("You've used every agent budget this account can open.");
  onStatus("Opening your agent's wallet…");
  await openAgentWallet(next.keypair);
  try {
    await topUp(next.keypair.publicKey(), amountUsdc, onStatus);
    return { index: next.index, funded: true };
  } catch (err) {
    return { index: next.index, funded: false, error: (err as Error).message };
  }
}

export async function topUpAgentBudget(index: number, amountUsdc: string, onStatus: (message: string) => void): Promise<void> {
  const keypair = await deriveAgentKeypair(vaultSeed(), index);
  await topUp(keypair.publicKey(), amountUsdc, onStatus);
}

function topUp(address: string, amountUsdc: string, onStatus: (message: string) => void) {
  onStatus("Moving funds from your private balance…");
  return sendZkPayment({ asset: "USDC", amount: amountUsdc, to: { kind: "address", address } }, onStatus);
}

/**
 * Closes a budget: what's left goes back into the private balance (amounts
 * below the pool's minimum are returned to the issuer instead), then the
 * wallet is closed and its reserve returns to Starlit.
 */
export async function closeAgentBudget(index: number, onStatus: (message: string) => void): Promise<{ swept: string | null }> {
  const keypair = await deriveAgentKeypair(vaultSeed(), index);
  const state = await loadAgentWallet(keypair.publicKey());
  if (!state.open) return { swept: null };

  let swept: string | null = null;
  if (Number(state.usdc) >= MIN_SWEEP_USDC) {
    onStatus("Moving what's left back into your private balance…");
    await sweepToPrivateBalance(keypair, state.usdc, onStatus);
    swept = state.usdc;
  }
  onStatus("Closing the agent's wallet…");
  await closeAgentWalletOnChain(keypair);
  return { swept };
}

// One agent budget's wallet on Stellar: opened with reserves sponsored by
// Starlit's relayer, funded from the owner's private balance, and closed by
// moving what's left back into that private balance.

import * as StellarSdk from "@stellar/stellar-sdk";

import { closeAgentWallet, feeBumpAgentSweep, getZkRelayer, prepareAgentWallet, submitAgentWallet } from "@/lib/backend";
import { depositFromAccount } from "@/lib/privateWallet";
import { CLASSIC_TOKENS, horizon, NETWORK_PASSPHRASE } from "@/lib/stellar";

const USDC_ISSUER = CLASSIC_TOKENS.USDC;

const USDC = new StellarSdk.Asset("USDC", USDC_ISSUER);
/** The pool takes at least 0.1 USDC per deposit, plus its fee: less than this can't go back privately. */
export const MIN_SWEEP_USDC = 0.11;
const SIGNED_VALIDITY_SECONDS = 300;

const isMissing = (err: unknown) => (err as { response?: { status?: number } })?.response?.status === 404;

/** Whether this address was ever used on-chain (a closed wallet keeps its history). */
export async function hasHistory(address: string): Promise<boolean> {
  try {
    const page = await horizon.operations().forAccount(address).limit(1).call();
    return page.records.length > 0;
  } catch (err) {
    if (isMissing(err)) return false;
    throw err;
  }
}

export interface AgentWalletState {
  address: string;
  open: boolean;
  usdc: string;
  xlm: string;
}

export async function loadAgentWallet(address: string): Promise<AgentWalletState> {
  try {
    const account = await horizon.loadAccount(address);
    const usdc = account.balances.find((b) => "asset_code" in b && b.asset_code === "USDC" && b.asset_issuer === USDC_ISSUER);
    const xlm = account.balances.find((b) => b.asset_type === "native");
    return { address, open: true, usdc: usdc?.balance ?? "0", xlm: xlm?.balance ?? "0" };
  } catch (err) {
    if (isMissing(err)) return { address, open: false, usdc: "0", xlm: "0" };
    throw err;
  }
}

export interface AgentPayment {
  hash: string;
  at: string;
  /** Positive: USDC into the agent wallet; negative: USDC the agent paid out. */
  amount: number;
}

/** The agent wallet's USDC movements, newest first: classic payments and x402 contract transfers. */
export async function loadAgentPayments(address: string, limit = 30): Promise<AgentPayment[]> {
  let records: StellarSdk.Horizon.ServerApi.PaymentOperationRecord[] | unknown[];
  try {
    records = (await horizon.payments().forAccount(address).order("desc").limit(limit).call()).records;
  } catch (err) {
    if (isMissing(err)) return [];
    throw err;
  }
  const payments: AgentPayment[] = [];
  for (const record of records as Array<Record<string, unknown>>) {
    const at = String(record.created_at);
    const hash = String(record.transaction_hash);
    if (record.type === "payment" && record.asset_code === "USDC" && record.asset_issuer === USDC_ISSUER) {
      payments.push({ hash, at, amount: (record.to === address ? 1 : -1) * Number(record.amount) });
      continue;
    }
    // x402 settles with a contract transfer: Horizon lists it with its balance changes.
    const changes = (record.asset_balance_changes as Array<Record<string, string>> | undefined) ?? [];
    for (const change of changes) {
      if (change.asset_code !== "USDC" || change.asset_issuer !== USDC_ISSUER) continue;
      if (change.from === address) payments.push({ hash, at, amount: -Number(change.amount) });
      else if (change.to === address) payments.push({ hash, at, amount: Number(change.amount) });
    }
  }
  return payments;
}

/** Opens the wallet: the relayer prepares and signs, the agent key co-signs, the relayer submits. */
export async function openAgentWallet(agent: StellarSdk.Keypair): Promise<string> {
  const { xdr } = await prepareAgentWallet(agent.publicKey());
  const tx = StellarSdk.TransactionBuilder.fromXDR(xdr, NETWORK_PASSPHRASE) as StellarSdk.Transaction;
  if (tx.operations[0]?.type !== "beginSponsoringFutureReserves" || (tx.operations[0] as { sponsoredId?: string }).sponsoredId !== agent.publicKey()) {
    throw new Error("Unexpected agent wallet transaction.");
  }
  tx.sign(agent);
  return (await submitAgentWallet(tx.toXDR())).hash;
}

/** The SDK builds pool transactions without an expiry; the relayer only fee-bumps ones that expire soon. */
function withExpiry(xdr: string): StellarSdk.Transaction {
  const tx = StellarSdk.TransactionBuilder.fromXDR(xdr, NETWORK_PASSPHRASE) as StellarSdk.Transaction;
  if (tx.timeBounds && Number(tx.timeBounds.maxTime) !== 0) return tx;
  const envelope = tx.toEnvelope();
  const maxTime = Math.floor(Date.now() / 1000) + SIGNED_VALIDITY_SECONDS;
  envelope.v1().tx().cond(
    StellarSdk.xdr.Preconditions.precondTime(
      new StellarSdk.xdr.TimeBounds({ minTime: StellarSdk.xdr.Uint64.fromString("0"), maxTime: StellarSdk.xdr.Uint64.fromString(String(maxTime)) })
    )
  );
  return new StellarSdk.Transaction(envelope, NETWORK_PASSPHRASE);
}

/** Moves the agent wallet's USDC back into the owner's private balance; the relayer pays the fee. */
export function sweepToPrivateBalance(agent: StellarSdk.Keypair, usdc: string, onProgress?: (message: string) => void) {
  const signer = {
    address: async () => agent.publicKey(),
    async sign(xdr: string) {
      const tx = withExpiry(xdr);
      tx.sign(agent);
      return { signedTxXdr: (await feeBumpAgentSweep(tx.toXDR())).xdr };
    },
  };
  return depositFromAccount(signer, usdc, onProgress);
}

/** Closes the wallet: dust returned to the issuer, trustline removed, account merged into the relayer. */
export async function closeAgentWalletOnChain(agent: StellarSdk.Keypair): Promise<string> {
  const [{ address: relayer }, account] = await Promise.all([getZkRelayer(), horizon.loadAccount(agent.publicKey())]);
  const usdc = account.balances.find((b) => "asset_code" in b && b.asset_code === "USDC" && b.asset_issuer === USDC_ISSUER);
  const builder = new StellarSdk.TransactionBuilder(account, { fee: "1000", networkPassphrase: NETWORK_PASSPHRASE });
  if (usdc && Number(usdc.balance) > 0) {
    builder.addOperation(StellarSdk.Operation.payment({ destination: USDC_ISSUER, asset: USDC, amount: usdc.balance }));
  }
  const tx = builder
    .addOperation(StellarSdk.Operation.changeTrust({ asset: USDC, limit: "0" }))
    .addOperation(StellarSdk.Operation.accountMerge({ destination: relayer }))
    .setTimeout(SIGNED_VALIDITY_SECONDS)
    .build();
  tx.sign(agent);
  return (await closeAgentWallet(tx.toXDR())).hash;
}

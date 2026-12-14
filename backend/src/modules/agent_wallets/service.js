import * as StellarSdk from "@stellar/stellar-sdk";
import { HttpError } from "../../http/errors.js";
import { inspectPoolTransaction } from "../zk_relayer/pool_tx.js";

// Agent wallets: a fresh Stellar account per agent budget, paid for by the
// relayer so the agent never holds XLM and is never funded from its owner's
// public wallet. The owner's browser makes the agent key and funds the wallet
// from their private balance; the agent pays x402 services from it.
//
// The relayer only ever:
//  - opens a wallet: sponsors its account and USDC trustline reserves;
//  - pays the fee (a fee bump) for two things the agent wallet itself signs:
//    sweeping leftover USDC back into the private pool, and closing the
//    wallet, which returns the sponsored reserve to the relayer.
//
// Privacy: nothing here records which user owns which agent wallet. A wallet
// counts as an agent wallet because its reserves are sponsored by the relayer,
// which anyone can read on-chain. Logs never pair a user with an address.

const OPEN_VALIDITY_SECONDS = 120;
const MAX_VALIDITY_SECONDS = 600;
const MAX_INNER_FEE_STROOPS = 50_000_000; // 5 XLM, the same cap as the pool relayer
const FEE_BUMP_BASE_FEE = 10_000;

const refuse = (reason) => {
  throw new HttpError(403, `This agent wallet transaction can't be paid for: ${reason}.`, "AGENT_WALLET_REFUSED");
};

function parse(xdr, networkPassphrase) {
  try {
    return StellarSdk.TransactionBuilder.fromXDR(xdr, networkPassphrase);
  } catch {
    throw new HttpError(400, "Invalid transaction.", "validation_error");
  }
}

function signedBy(tx, address) {
  const keypair = StellarSdk.Keypair.fromPublicKey(address);
  const hint = keypair.signatureHint();
  return tx.signatures.some((sig) => sig.hint().equals(hint) && keypair.verify(tx.hash(), sig.signature()));
}

function requireExpiry(tx, now) {
  const maxTime = Number(tx.timeBounds?.maxTime ?? 0);
  if (!maxTime) refuse("the transaction must have an expiry");
  if (maxTime * 1000 > now() + MAX_VALIDITY_SECONDS * 1000) refuse("the transaction must expire within 10 minutes");
}

const isMissing = (err) => err?.response?.status === 404 || err?.name === "NotFoundError";

/**
 * startingXlm: spendable XLM the agent wallet starts with, for the fees of the
 * private payments it submits itself (Nethermind's `spp` CLI). Closing the
 * wallet merges whatever is left back into the relayer.
 */
export function createAgentWallets({
  sponsorKeypair,
  horizon,
  networkPassphrase,
  usdc,
  usdcPool,
  maxWallets = 200,
  startingXlm = "2",
  logger,
  now = () => Date.now(),
}) {
  const sponsor = sponsorKeypair?.publicKey() ?? null;

  function requireConfigured() {
    if (!sponsor) throw new HttpError(503, "Agent payments are not configured.");
  }

  /** The account, or null when it doesn't exist. */
  async function loadAccount(address) {
    try {
      return await horizon.loadAccount(address);
    } catch (err) {
      if (isMissing(err)) return null;
      throw err;
    }
  }

  /** An agent wallet is an account whose reserves the relayer sponsors. */
  async function requireAgentWallet(address) {
    const account = await loadAccount(address);
    if (!account || account.sponsor !== sponsor) refuse("it is not a Starlit agent wallet");
    return account;
  }

  async function submit(tx) {
    try {
      const result = await horizon.submitTransaction(tx);
      return result.hash;
    } catch (err) {
      const codes = err?.response?.data?.extras?.result_codes;
      if (codes?.transaction === "tx_bad_seq") throw new HttpError(409, "Busy right now. Please try again.", "AGENT_WALLET_RETRY");
      logger.warn("agent wallet transaction failed", { codes });
      throw new HttpError(502, "The network refused the transaction. Please try again.", "AGENT_WALLET_FAILED");
    }
  }

  function feeBumped(inner) {
    // The bump's per-operation fee must be at least the inner one's; the network charges only what is used.
    const innerPerOp = Math.ceil(Number(inner.fee) / Math.max(1, inner.operations.length));
    const baseFee = String(Math.max(FEE_BUMP_BASE_FEE, innerPerOp));
    const bump = StellarSdk.TransactionBuilder.buildFeeBumpTransaction(sponsorKeypair, baseFee, inner, networkPassphrase);
    bump.sign(sponsorKeypair);
    return bump;
  }

  /** Checks a transaction the agent wallet signed, before the relayer pays its fee. */
  async function checkInner(xdr) {
    const tx = parse(xdr, networkPassphrase);
    if (tx instanceof StellarSdk.FeeBumpTransaction) refuse("fee bumps are not accepted");
    if (Number(tx.fee) > MAX_INNER_FEE_STROOPS) refuse("the fee is too high");
    requireExpiry(tx, now);
    const account = await requireAgentWallet(tx.source);
    if (!signedBy(tx, tx.source)) refuse("the agent wallet must sign it");
    return { tx, account };
  }

  return {
    sponsor,

    /** Step 1 of opening: the relayer builds and signs; the browser adds the agent's signature. */
    async prepareOpen(agentAddress) {
      requireConfigured();
      if (!StellarSdk.StrKey.isValidEd25519PublicKey(agentAddress)) throw new HttpError(400, "Invalid agent address.", "validation_error");
      if (agentAddress === sponsor) refuse("the relayer can't be an agent wallet");
      if (await loadAccount(agentAddress)) throw new HttpError(409, "This agent wallet already exists.", "AGENT_WALLET_EXISTS");

      const open = await horizon.accounts().sponsor(sponsor).limit(maxWallets).call();
      if (open.records.length >= maxWallets) throw new HttpError(503, "Agent budgets are full right now. Please try again later.", "AGENT_WALLETS_FULL");

      const tx = new StellarSdk.TransactionBuilder(await horizon.loadAccount(sponsor), { fee: "1000", networkPassphrase })
        .addOperation(StellarSdk.Operation.beginSponsoringFutureReserves({ sponsoredId: agentAddress }))
        .addOperation(StellarSdk.Operation.createAccount({ destination: agentAddress, startingBalance: startingXlm }))
        .addOperation(StellarSdk.Operation.changeTrust({ asset: usdc, source: agentAddress }))
        .addOperation(StellarSdk.Operation.endSponsoringFutureReserves({ source: agentAddress }))
        .setTimeout(OPEN_VALIDITY_SECONDS)
        .build();
      tx.sign(sponsorKeypair);
      return { xdr: tx.toXDR() };
    },

    /** Step 2 of opening: submits the transaction from prepareOpen once the agent has signed it too. */
    async submitOpen(xdr) {
      requireConfigured();
      const tx = parse(xdr, networkPassphrase);
      if (tx instanceof StellarSdk.FeeBumpTransaction || tx.source !== sponsor) refuse("it is not an agent wallet opening");
      const ops = tx.operations;
      const shape = ops.map((op) => op.type).join(",");
      if (shape !== "beginSponsoringFutureReserves,createAccount,changeTrust,endSponsoringFutureReserves") refuse("it is not an agent wallet opening");
      const agent = ops[0].sponsoredId;
      if (ops[1].destination !== agent || ops[2].source !== agent || ops[3].source !== agent) refuse("it is not an agent wallet opening");
      // The relayer's own signature proves it built this exact transaction.
      if (!signedBy(tx, sponsor)) refuse("it was not prepared by Starlit");
      if (!signedBy(tx, agent)) refuse("the agent wallet must sign it");

      const hash = await submit(tx);
      logger.info("agent wallet opened", { hash });
      return { address: agent, hash };
    },

    /** Leftover USDC back into the private pool: the relayer pays the fee of the agent's pool deposit. */
    async sweep(xdr) {
      requireConfigured();
      const { tx } = await checkInner(xdr);
      const details = inspectPoolTransaction(xdr, { signer: tx.source, pools: [usdcPool], networkPassphrase, refuse, now });
      if (details.extAmount <= 0n) refuse("only a deposit into the private pool is allowed");
      logger.info("agent wallet sweep fee-bumped", { pool: details.pool });
      return { xdr: feeBumped(tx).toXDR() };
    },

    /**
     * Closes an agent wallet: trustline removed, account merged into the
     * relayer. USDC left below the pool's minimum deposit can't be swept back
     * privately, so closing may first return it to the issuer (which burns it).
     */
    async close(xdr) {
      requireConfigured();
      const { tx } = await checkInner(xdr);
      const ops = [...tx.operations];
      const burnsDust =
        ops[0]?.type === "payment" &&
        ops[0].destination === usdc.getIssuer() &&
        ops[0].asset.getCode() === usdc.getCode() &&
        ops[0].asset.getIssuer() === usdc.getIssuer() &&
        (!ops[0].source || ops[0].source === tx.source);
      if (burnsDust) ops.shift();
      const [removeTrust, merge, ...rest] = ops;
      const removesUsdc =
        removeTrust?.type === "changeTrust" &&
        removeTrust.line?.getCode?.() === usdc.getCode() &&
        removeTrust.line?.getIssuer?.() === usdc.getIssuer() &&
        Number(removeTrust.limit) === 0 &&
        (!removeTrust.source || removeTrust.source === tx.source);
      const mergesIntoRelayer = merge?.type === "accountMerge" && merge.destination === sponsor && (!merge.source || merge.source === tx.source);
      if (!removesUsdc || !mergesIntoRelayer || rest.length) {
        refuse("closing may only return leftover USDC to its issuer, remove the USDC trustline and merge into Starlit");
      }

      const hash = await submit(feeBumped(tx));
      logger.info("agent wallet closed", { hash });
      return { hash };
    },
  };
}

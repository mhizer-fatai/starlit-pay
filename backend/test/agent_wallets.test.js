import { test } from "node:test";
import assert from "node:assert/strict";
import * as S from "@stellar/stellar-sdk";
import { createAgentWallets } from "../src/modules/agent_wallets/service.js";
import { createAgentWalletsRouter } from "../src/modules/agent_wallets/routes.js";

const NP = S.Networks.TESTNET;
const USDC = new S.Asset("USDC", "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");
const POOL = "CBPXO3XY6DVA4K6MU3K2JFYUOLUBFOMP2ACFFNVUP5LQZUZXFSTABPUX";
const OTHER_POOL = "CBRXBWOEVQRNP7ZLGUTKG5UQBEFSOLLVHV4UEEVBKRPECB763YGHANLY";
const silent = { info() {}, warn() {}, error() {} };

function fakeHorizon({ accounts = {}, sponsoredCount = 0 } = {}) {
  const submitted = [];
  return {
    submitted,
    async loadAccount(address) {
      const entry = accounts[address];
      if (!entry) throw Object.assign(new Error("Not Found"), { response: { status: 404 } });
      const account = new S.Account(address, "100");
      account.sponsor = entry.sponsor;
      return account;
    },
    accounts: () => ({ sponsor: () => ({ limit: () => ({ call: async () => ({ records: Array(sponsoredCount).fill({}) }) }) }) }),
    async submitTransaction(tx) {
      submitted.push(tx);
      return { hash: tx.hash().toString("hex") };
    },
  };
}

function setup({ agentSponsor = "relayer", sponsoredCount = 0, agentExists = true } = {}) {
  const relayer = S.Keypair.random();
  const agent = S.Keypair.random();
  const accounts = { [relayer.publicKey()]: {} };
  if (agentExists) accounts[agent.publicKey()] = { sponsor: agentSponsor === "relayer" ? relayer.publicKey() : S.Keypair.random().publicKey() };
  const horizon = fakeHorizon({ accounts, sponsoredCount });
  const wallets = createAgentWallets({ sponsorKeypair: relayer, horizon, networkPassphrase: NP, usdc: USDC, usdcPool: POOL, maxWallets: 3, logger: silent });
  return { relayer, agent, horizon, wallets };
}

const refused = (promise, status = 403) => assert.rejects(promise, (err) => err.status === status);

function deposit({ agent, pool = POOL, amount = 5_000_000n, timeout = 300, sign = true }) {
  const extData = S.nativeToScVal(
    { encrypted_output0: Buffer.alloc(8, 1), encrypted_output1: Buffer.alloc(8, 2), ext_amount: amount, recipient: S.Address.fromString(agent.publicKey()) },
    { type: { encrypted_output0: ["symbol", "bytes"], encrypted_output1: ["symbol", "bytes"], ext_amount: ["symbol", "i256"], recipient: ["symbol", "address"] } }
  );
  const builder = new S.TransactionBuilder(new S.Account(agent.publicKey(), "7"), { fee: "1000000", networkPassphrase: NP }).addOperation(
    new S.Contract(pool).call("transact", S.nativeToScVal(Buffer.alloc(4)), extData, S.Address.fromString(agent.publicKey()).toScVal())
  );
  const tx = (timeout ? builder.setTimeout(timeout) : builder.setTimeout(S.TimeoutInfinite)).build();
  if (sign) tx.sign(agent);
  return tx.toXDR();
}

function closing({ agent, mergeTo, extra = false, dustTo = null }) {
  const builder = new S.TransactionBuilder(new S.Account(agent.publicKey(), "7"), { fee: "1000", networkPassphrase: NP });
  if (dustTo) builder.addOperation(S.Operation.payment({ destination: dustTo, asset: USDC, amount: "0.05" }));
  builder
    .addOperation(S.Operation.changeTrust({ asset: USDC, limit: "0" }))
    .addOperation(S.Operation.accountMerge({ destination: mergeTo }));
  if (extra) builder.addOperation(S.Operation.payment({ destination: mergeTo, asset: USDC, amount: "1" }));
  const tx = builder.setTimeout(300).build();
  tx.sign(agent);
  return tx.toXDR();
}

test("opening: the relayer builds a sponsored account + USDC trustline and signs it", async () => {
  const { relayer, agent, wallets } = setup({ agentExists: false });
  const tx = S.TransactionBuilder.fromXDR((await wallets.prepareOpen(agent.publicKey())).xdr, NP);
  assert.equal(tx.source, relayer.publicKey());
  assert.deepEqual(
    tx.operations.map((op) => op.type),
    ["beginSponsoringFutureReserves", "createAccount", "changeTrust", "endSponsoringFutureReserves"]
  );
  assert.equal(tx.operations[1].startingBalance, "2.0000000");
  assert.equal(tx.operations[2].source, agent.publicKey());
  assert.ok(relayer.verify(tx.hash(), tx.signatures[0].signature()));
});

test("opening refuses a bad address, an existing account, or a full set of agent wallets", async () => {
  await refused(setup({ agentExists: false }).wallets.prepareOpen("not-a-key"), 400);
  const existing = setup();
  await refused(existing.wallets.prepareOpen(existing.agent.publicKey()), 409);
  const full = setup({ agentExists: false, sponsoredCount: 3 });
  await refused(full.wallets.prepareOpen(full.agent.publicKey()), 503);
});

test("submitting an opening needs both the relayer's and the agent's signatures", async () => {
  const { agent, horizon, wallets } = setup({ agentExists: false });
  const { xdr } = await wallets.prepareOpen(agent.publicKey());

  await refused(wallets.submitOpen(xdr)); // the agent hasn't signed
  const tx = S.TransactionBuilder.fromXDR(xdr, NP);
  tx.sign(agent);
  const result = await wallets.submitOpen(tx.toXDR());
  assert.equal(result.address, agent.publicKey());
  assert.equal(horizon.submitted.length, 1);
});

test("submitting refuses an opening Starlit didn't prepare", async () => {
  const { relayer, agent, wallets } = setup({ agentExists: false });
  const forged = new S.TransactionBuilder(new S.Account(relayer.publicKey(), "5"), { fee: "1000", networkPassphrase: NP })
    .addOperation(S.Operation.beginSponsoringFutureReserves({ sponsoredId: agent.publicKey() }))
    .addOperation(S.Operation.createAccount({ destination: agent.publicKey(), startingBalance: "0" }))
    .addOperation(S.Operation.changeTrust({ asset: USDC, source: agent.publicKey() }))
    .addOperation(S.Operation.endSponsoringFutureReserves({ source: agent.publicKey() }))
    .setTimeout(60)
    .build();
  forged.sign(agent);
  await refused(wallets.submitOpen(forged.toXDR()));
});

test("sweep: fee-bumps the agent's own deposit into the USDC pool", async () => {
  const { relayer, agent, wallets } = setup();
  const bump = S.TransactionBuilder.fromXDR((await wallets.sweep(deposit({ agent }))).xdr, NP);
  assert.ok(bump instanceof S.FeeBumpTransaction);
  assert.equal(bump.feeSource, relayer.publicKey());
  assert.equal(bump.innerTransaction.source, agent.publicKey());
  assert.ok(relayer.verify(bump.hash(), bump.signatures[0].signature()));
});

test("sweep refuses withdrawals, other pools, missing expiry or signature, and non-agent wallets", async () => {
  const { agent, wallets } = setup();
  await refused(wallets.sweep(deposit({ agent, amount: -5_000_000n })));
  await refused(wallets.sweep(deposit({ agent, pool: OTHER_POOL })));
  await refused(wallets.sweep(deposit({ agent, timeout: 0 })));
  await refused(wallets.sweep(deposit({ agent, sign: false })));

  const stranger = setup({ agentSponsor: "someone else" });
  await refused(stranger.wallets.sweep(deposit({ agent: stranger.agent })));
});

test("close: removes the trustline, merges into the relayer, and the relayer pays the fee", async () => {
  const { relayer, agent, horizon, wallets } = setup();
  await wallets.close(closing({ agent, mergeTo: relayer.publicKey() }));
  const [sent] = horizon.submitted;
  assert.ok(sent instanceof S.FeeBumpTransaction);
  assert.equal(sent.feeSource, relayer.publicKey());
});

test("close may first return leftover USDC to its issuer", async () => {
  const { relayer, agent, horizon, wallets } = setup();
  await wallets.close(closing({ agent, mergeTo: relayer.publicKey(), dustTo: USDC.getIssuer() }));
  assert.equal(horizon.submitted.length, 1);
});

test("close refuses merging anywhere else, paying anyone but the issuer, or doing anything more", async () => {
  const { relayer, agent, wallets } = setup();
  await refused(wallets.close(closing({ agent, mergeTo: S.Keypair.random().publicKey() })));
  await refused(wallets.close(closing({ agent, mergeTo: relayer.publicKey(), extra: true })));
  await refused(wallets.close(closing({ agent, mergeTo: relayer.publicKey(), dustTo: S.Keypair.random().publicKey() })));
});

test("with the feature flag off, no agent wallet routes exist", () => {
  const pass = (_req, _res, next) => next();
  const router = (enabled) =>
    createAgentWalletsRouter({ wallets: {}, enabled, requireAuth: pass, requirePaymentApproval: pass, openLimiter: pass, feeLimiter: pass });
  assert.equal(router(false).stack.length, 0);
  assert.equal(router(true).stack.length, 4);
});

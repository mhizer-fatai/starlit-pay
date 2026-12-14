# Starlit Product Roadmap

Starlit is a privacy-first payment suite on the Stellar network. The roadmap is structured in two distinct phases:

1. **Phase 1 (Current Focus): Starlit Pay** — Consumer P2P payments with full anonymity using a Soroban Shielded Pool.
2. **Phase 2 (Future Expansion): Starlit Business** — Corporate and enterprise private payments using OpenZeppelin Confidential Tokens, Auditor View Keys, and compliance policy engines.

---

## 🚀 Phase 1: Starlit Pay (Current Focus)

**Goal:** Deliver a seamless, gasless, self-custodial, and fully anonymous peer-to-peer (P2P) payment application on Stellar Testnet and Mainnet.

```mermaid
graph LR
    A[Phase 1.1: Core Protocol & Contracts] --> B[Phase 1.2: Client Cryptography & Key Management]
    B --> C[Phase 1.3: Gasless Relayer & Gateway]
    C --> D[Phase 1.4: Frontend UI & Polish]
    D --> E[Phase 1.5: Nethermind SPP & ZK Proofs]
    E --> F[Phase 1.6: Private Asset Swaps & Mainnet Launch]
    E --> G[Phase 1.7: Private Agent Payments]
```

### Milestone 1.1: Core Protocol & Contracts (Completed)
- [x] Soroban Shielded Pool smart contract (`contracts/src/pool.rs`).
- [x] Fixed depth-20 Merkle tree (up to 1,048,576 commitments).
- [x] On-chain nullifier tracking (double-spend prevention requires real proof verification; see Milestone 1.5).
- [x] Unit test suite for `deposit`, `transfer`, and `withdraw` entry points.

### Milestone 1.2: Client Cryptography & Key Management (Completed)
- [x] Seed derivation from email + 6-digit PIN (`crypto.js`).
- [x] Spending key, ZK viewing key, and Stellar gas keypair generation.
- [x] Client-side note encryption via NaCl Box (`tweetnacl`).
- [x] One-way database identity commitment (`sha256(spendingKey)`).

### Milestone 1.3: Gasless Relayer & Gateway (Completed)
- [x] Express backend relayer to sponsor Stellar transaction gas fees.
- [x] Deposit gateway for converting public SEP-41 assets into shielded commitments.
- [x] Block indexer listening to contract events to maintain Supabase cache.

### Milestone 1.4: Frontend Experience & UI (Completed)
- [x] React/Vite web application with modern responsive layout.
- [x] Real-time decrypted balance display and shielded note management.
- [x] Universal pop-up action modals for Send, Receive, and Withdraw.
- [x] Smart receipts with live Stellar.expert explorer integration.
- [x] Desktop Activities navigation tab and transaction feed.

### Milestone 1.5: Nethermind SPP Integration & Production ZK Proofs (IMMEDIATE ACTIVE FOCUS)
- [ ] Adopt and deploy Nethermind's **Stellar Private Payments (SPP)** contract suite:
  - Deploy dedicated on-chain **Circom Groth16 Verifier** contract.
  - Deploy modular **Shielded Pool Contract** with optimized Soroban storage & TTL management.
  - Deploy **ASP (Association Set Provider)** contracts for KYC membership & Sparse Merkle Tree (SMT) exclusion safeguards.
- [ ] Integrate Nethermind's `@stellar-private-payments` JS/TS SDK and Circom WASM artifacts into frontend (`frontend/src/utils/zk.js`).
- [ ] Bridge Starlit's Web2-style Email & PIN key derivation with SPP's note commitment, nullifier, and proof inputs.
- [ ] Update backend relayer and gateway to submit and sponsor transactions to the new modular SPP contracts.
- [ ] Replace the placeholder prover (`frontend/src/lib/zk.ts`) and the stub verifier (`contracts/src/verifier.rs`, currently returns `Ok(true)`) with real Groth16 / BN254 proving and verification (Protocol 25 host functions).
- [ ] Unify hashing (Poseidon) across circuit, frontend, indexer, and on-chain Merkle tree.
- [ ] Bind both nullifiers, all output commitments, and external data (recipient, fee, encrypted notes) into the proof.
- [ ] Negative tests: tampered proof, wrong recipient, reused nullifier, unknown root, inflated amount.
- [ ] Verify complete end-to-end deposit, transfer, and withdrawal flow with on-chain ZK verification on Stellar Testnet.

### Milestone 1.6: Private Asset Swaps & Mainnet Launch (Upcoming)
- [ ] Private asset swap interface (`Swap.jsx`) for XLM ↔ USDC exchange.
- [ ] Real-time price calculation and slippage tolerance controls.
- [ ] Direct liquidity execution via Stellar DEX / Soroban AMM pools while preserving note privacy.
- [ ] Smart contract security audit and stress testing on Stellar Mainnet.

### Milestone 1.7: Private Agent Payments (In Progress)
AI agents can pay for services with x402 from a private budget, so nobody watching the chain can tie what the agent buys back to its owner.
- [ ] Agent budgets: a fresh agent wallet per budget, funded from the owner's private balance, with its account reserves sponsored by the relayer (the agent holds no XLM).
- [ ] Owner controls: per-payment and daily limits, allowed sites and recipients, expiry. No limits set means no spending.
- [ ] Starlit agent MCP server and CLI: pay x402 services, check limits and balance, spending report. The key never enters the model's context.
- [ ] Close a budget: leftover funds go back into the owner's private balance and the reserve returns to the relayer.
- [ ] Next: a `starlit-pool` x402 scheme where the pool pays the seller directly, so even the agent's wallet never appears on-chain.

---

## 💼 Phase 2: Starlit Business (Future Expansion)

**Goal:** Provide an enterprise-grade private payment platform for corporate payroll, B2B invoicing, and vendor payouts on Stellar.

```mermaid
graph LR
    F[Phase 2.1: Confidential Token Integration] --> G[Phase 2.2: Auditor View Keys]
    G --> H[Phase 2.3: Enterprise Suite & Payroll]
    H --> I[Phase 2.4: Compliance & Policy Engine]
```

### Milestone 2.1: Stellar Confidential Token Standard Integration
- Adapt Starlit architecture to interface with the **OpenZeppelin Confidential Token Contract Suite**.
- Encrypt corporate balances and payment amounts using **Pedersen commitments**.
- Integrate **UltraHonk / Barretenberg ZK verifiers** on Soroban for transaction validation without exposing balance sheets.

### Milestone 2.2: Compliance & Auditor View Keys
- Implement **Auditor View Keys** so businesses can grant read-only decryption access to internal compliance officers and tax auditors.
- Build a **Selective Disclosure Portal** enabling businesses to generate verifiable proof of single transactions for tax reporting.

### Milestone 2.3: Enterprise Feature Suite
- **Confidential Payroll:** Batch salary payouts where employee compensation amounts are hidden from public view and coworkers.
- **B2B Invoicing & Vendor Payouts:** Private settlement of supply chain contracts to protect sensitive commercial pricing.
- **Multi-Sig & Role-Based Access Control (RBAC):** Enterprise team permissioning for treasury approvals.

### Milestone 2.4: Identity Registries & Policy Engines (Nethermind ASP Model)
- Pluggable Association Set Providers (ASPs) enforcing KYC/AML allowlists via Merkle membership trees.
- Real-time address sanctions and freeze lists via Sparse Merkle Trees (SMTs).
- Automated tax documentation export and regulatory compliance logging.

---

## 🎯 Summary Comparison

| Metric | Starlit Pay (Phase 1) | Starlit Business (Phase 2) |
| :--- | :--- | :--- |
| **Primary Audience** | Individual Consumers / P2P | Enterprises, Startups, B2B |
| **Privacy Scope** | **Confidential & Anonymous P2P** (Sender, Receiver, Amount hidden) | **Confidential Enterprise** (Amount hidden, Identities verified) |
| **Underlying Cryptography** | Nethermind SPP Modular Pool (Circom + Groth16) | OpenZeppelin Confidential Tokens / Nethermind ASPs |
| **Compliance & Controls** | Personal viewing keys & non-membership proof | Institutional ASP allowlists, Auditor View Keys, & SMT freeze |
| **Status** | **Active Development** | **Planned Future Horizon** |

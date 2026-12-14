import { useEffect, useState } from "react";
import { Bot, ExternalLink } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AgentSetupPanel } from "@/components/agents/AgentSetupPanel";
import { LimitsForm } from "@/components/agents/LimitsForm";
import { PaymentConfirm } from "@/components/agents/PaymentConfirm";
import { agentKeypair, closeAgentBudget, topUpAgentBudget, type AgentBudget } from "@/lib/agents/agentBudgets";
import { limitsProblem, type AgentLimits } from "@/lib/agents/agentSetup";
import { loadAgentPayments, type AgentPayment } from "@/lib/agents/agentWallet";
import { readLimits, saveLimits } from "@/lib/agents/savedLimits";
import { friendlyAuthError } from "@/lib/passkeyAccount";

const explorer = (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`;
const short = (address: string) => `${address.slice(0, 6)}…${address.slice(-6)}`;
const usdc = (value: string | number) => `${Number(value).toLocaleString(undefined, { maximumFractionDigits: 7 })} USDC`;

type Panel = "none" | "topup" | "setup" | "close";

export function AgentBudgetCard({ budget, onChanged }: { budget: AgentBudget; onChanged: () => void }) {
  const [payments, setPayments] = useState<AgentPayment[]>([]);
  const [panel, setPanel] = useState<Panel>("none");
  const [amount, setAmount] = useState("1");
  const [limits, setLimits] = useState<AgentLimits>(() => readLimits(budget.address));
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let cancelled = false;
    void loadAgentPayments(budget.address).then((rows) => !cancelled && setPayments(rows), () => undefined);
    return () => {
      cancelled = true;
    };
  }, [budget.address, budget.usdc]);

  async function run(action: () => Promise<string>) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      setNotice(await action());
      setPanel("none");
      onChanged();
    } catch (err) {
      setError(friendlyAuthError(err));
    } finally {
      setBusy(false);
      setStatus("");
    }
  }

  const topUp = () =>
    run(async () => {
      await topUpAgentBudget(budget.index, amount, setStatus);
      return `Added ${usdc(amount)}.`;
    });

  const close = () =>
    run(async () => {
      const { swept } = await closeAgentBudget(budget.index, setStatus);
      return swept ? `Closed. ${usdc(swept)} went back into your private balance.` : "Closed.";
    });

  async function showSetup() {
    if (limitsProblem(limits)) return setError(limitsProblem(limits) ?? "");
    saveLimits(budget.address, limits);
    setSecret((await agentKeypair(budget.index)).secret());
  }

  const spent = payments.filter((p) => p.amount < 0);

  return (
    <section className="dash-card" style={{ height: "auto", minHeight: 0 }} aria-label={`Agent budget ${budget.index + 1}`}>
      <div className="card-title-row">
        <span className="flex items-center gap-2">
          <Bot className="size-4 text-primary" aria-hidden="true" /> Agent budget {budget.index + 1}
        </span>
        <span className="text-sm text-muted-foreground">{budget.open ? usdc(budget.usdc) : "Closed"}</span>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        Wallet {short(budget.address)} ·{" "}
        <a className="underline" href={`https://stellar.expert/explorer/testnet/account/${budget.address}`} target="_blank" rel="noreferrer">
          view on-chain <ExternalLink className="inline size-3" />
        </a>
      </p>

      {spent.length > 0 && (
        <ul className="mt-3 grid gap-1 text-sm">
          {spent.slice(0, 8).map((p) => (
            <li key={`${p.hash}-${p.amount}`} className="flex justify-between gap-2">
              <span className="text-muted-foreground">{new Date(p.at).toLocaleString()}</span>
              <a className="underline" href={explorer(p.hash)} target="_blank" rel="noreferrer">
                paid {usdc(-p.amount)}
              </a>
            </li>
          ))}
        </ul>
      )}
      {budget.open && spent.length === 0 && <p className="mt-3 text-sm text-muted-foreground">Your agent hasn't paid for anything yet.</p>}

      {budget.open && panel === "none" && !secret && (
        <div className="mt-4 flex flex-wrap gap-2">
          <Button type="button" variant="secondary" onClick={() => setPanel("topup")} disabled={busy}>
            Top up
          </Button>
          <Button type="button" variant="secondary" onClick={() => setPanel("setup")} disabled={busy}>
            Agent setup
          </Button>
          <Button type="button" variant="ghost" onClick={() => setPanel("close")} disabled={busy}>
            Close budget
          </Button>
        </div>
      )}

      {panel === "topup" && (
        <div className="mt-4">
          <label className="grid gap-1 text-sm">
            Add (USDC, from your private balance)
            <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.trim())} disabled={busy} className="max-w-48" />
          </label>
          <PaymentConfirm label="Add to budget" disabled={busy || !(Number(amount) >= 0.1)} onConfirmed={topUp} />
          <Button type="button" variant="ghost" className="mt-2" onClick={() => setPanel("none")} disabled={busy}>
            Cancel
          </Button>
        </div>
      )}

      {panel === "setup" && !secret && (
        <div className="mt-4 grid gap-3">
          <LimitsForm limits={limits} onChange={setLimits} />
          <div className="flex gap-2">
            <Button type="button" onClick={showSetup}>
              Show agent setup
            </Button>
            <Button type="button" variant="ghost" onClick={() => setPanel("none")}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      {secret && (
        <div className="mt-4">
          <AgentSetupPanel
            secret={secret}
            limits={limits}
            onDone={() => {
              setSecret("");
              setPanel("none");
            }}
          />
        </div>
      )}

      {panel === "close" && (
        <div className="mt-4">
          <p className="text-sm text-muted-foreground">
            What's left goes back into your private balance (under 0.11 USDC is too little to move privately and is let go). Your agent can't
            pay with this budget again.
          </p>
          <PaymentConfirm label="Close budget" disabled={busy} onConfirmed={close} />
          <Button type="button" variant="ghost" className="mt-2" onClick={() => setPanel("none")} disabled={busy}>
            Cancel
          </Button>
        </div>
      )}

      {busy && status && (
        <p className="mt-3 text-sm text-muted-foreground" role="status">
          {status}
        </p>
      )}
      {notice && !error && (
        <p className="mt-3 text-sm text-foreground" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="mt-3 text-sm text-red-500" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

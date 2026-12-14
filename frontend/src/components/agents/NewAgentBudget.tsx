import { useState } from "react";

import { Input } from "@/components/ui/input";
import { AgentSetupPanel } from "@/components/agents/AgentSetupPanel";
import { LimitsForm } from "@/components/agents/LimitsForm";
import { PaymentConfirm } from "@/components/agents/PaymentConfirm";
import { agentKeypair, createAgentBudget } from "@/lib/agents/agentBudgets";
import { DEFAULT_LIMITS, limitsProblem, type AgentLimits } from "@/lib/agents/agentSetup";
import { saveLimits } from "@/lib/agents/savedLimits";
import { friendlyAuthError } from "@/lib/passkeyAccount";

const AMOUNT = /^\d{1,6}(\.\d{1,7})?$/;

/** Opens and funds a new agent budget, then shows the agent's setup once. */
export function NewAgentBudget({ onCreated }: { onCreated: () => void }) {
  const [amount, setAmount] = useState("1");
  const [limits, setLimits] = useState<AgentLimits>(DEFAULT_LIMITS);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [setup, setSetup] = useState<{ secret: string; limits: AgentLimits; note?: string } | null>(null);

  const problem = !AMOUNT.test(amount) || Number(amount) < 0.1 ? "Fund the budget with at least 0.1 USDC." : limitsProblem(limits);

  async function create() {
    setBusy(true);
    setError("");
    try {
      const result = await createAgentBudget(amount, setStatus);
      const keypair = await agentKeypair(result.index);
      saveLimits(keypair.publicKey(), limits);
      setSetup({
        secret: keypair.secret(),
        limits,
        note: result.funded ? undefined : `The budget is open but funding it didn't go through (${result.error}). Top it up from its card.`,
      });
      onCreated();
    } catch (err) {
      setError(friendlyAuthError(err));
    } finally {
      setBusy(false);
      setStatus("");
    }
  }

  if (setup) {
    return (
      <div>
        {setup.note && <p className="mb-3 text-sm text-amber-600">{setup.note}</p>}
        <AgentSetupPanel secret={setup.secret} limits={setup.limits} onDone={() => setSetup(null)} />
      </div>
    );
  }

  return (
    <div className="grid gap-3">
      <label className="grid gap-1 text-sm">
        Budget (USDC, from your private balance)
        <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.trim())} disabled={busy} className="max-w-48" />
      </label>
      <LimitsForm limits={limits} onChange={setLimits} disabled={busy} />
      {problem && <p className="text-sm text-muted-foreground">{problem}</p>}
      <PaymentConfirm label="Create agent budget" disabled={busy || Boolean(problem)} onConfirmed={create} />
      {busy && status && (
        <p className="text-sm text-muted-foreground" role="status">
          {status}
        </p>
      )}
      {error && (
        <p className="text-sm text-red-500" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

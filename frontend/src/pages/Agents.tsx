import { useCallback, useEffect, useState } from "react";
import { Bot, Plus, X } from "lucide-react";

import { AppTopbar } from "@/components/AppTopbar";
import { DashboardSidebar } from "@/components/DashboardSidebar";
import { PageTransition } from "@/components/PageTransition";
import { Button } from "@/components/ui/button";
import { AgentBudgetCard } from "@/components/agents/AgentBudgetCard";
import { NewAgentBudget } from "@/components/agents/NewAgentBudget";
import { listAgentBudgets, type AgentBudget } from "@/lib/agents/agentBudgets";
import { friendlyAuthError } from "@/lib/passkeyAccount";
import { useSidebar } from "@/lib/sidebar";

/** Private budgets for the owner's AI agents. */
function AgentsPage() {
  const { collapsed, toggleCollapsed, mobileOpen, setMobileOpen } = useSidebar();
  const [budgets, setBudgets] = useState<AgentBudget[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [showClosed, setShowClosed] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setBudgets(await listAgentBudgets());
      setError("");
    } catch (err) {
      setError(friendlyAuthError(err));
      setBudgets((current) => current ?? []);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const open = budgets?.filter((b) => b.open) ?? [];
  const closed = budgets?.filter((b) => !b.open) ?? [];

  return (
    <div className="dashboard-frame">
      <DashboardSidebar open={mobileOpen} collapsed={collapsed} onToggle={toggleCollapsed} onClose={() => setMobileOpen(false)} />
      {mobileOpen && <button className="sidebar-backdrop" onClick={() => setMobileOpen(false)} aria-label="Close navigation" />}
      <div className="dashboard-main">
        <AppTopbar />
        <PageTransition>
          <main className="dashboard-content grid gap-4">
            <section className="dash-card" style={{ height: "auto", minHeight: 0 }}>
              <div className="card-title-row">
                <span className="flex items-center gap-2">
                  <Bot className="size-4 text-primary" aria-hidden="true" /> AI agents
                </span>
                <Button variant="ghost" className="export-btn" onClick={() => setCreating((c) => !c)}>
                  {creating ? <X /> : <Plus />}
                  {creating ? "Cancel" : "New budget"}
                </Button>
              </div>
              <p className="mt-1 text-sm text-muted-foreground">
                Give your AI agent its own private budget. It pays for services on its own, within the limits you set, and nobody can
                link what it buys back to you. The services it pays still see each payment.
              </p>
              {creating && (
                <div className="mt-4">
                  <NewAgentBudget onCreated={() => void load()} />
                </div>
              )}
            </section>

            {budgets === null && <p className="text-sm text-muted-foreground">Loading your agent budgets…</p>}
            {error && (
              <p className="text-sm text-red-500" role="alert">
                {error}
              </p>
            )}
            {budgets !== null && open.length === 0 && !creating && (
              <p className="text-sm text-muted-foreground">No agent budgets yet. Create one to get your agent paying privately.</p>
            )}
            {open.map((budget) => (
              <AgentBudgetCard key={budget.address} budget={budget} onChanged={() => void load()} />
            ))}

            {closed.length > 0 && (
              <Button type="button" variant="ghost" className="justify-self-start" onClick={() => setShowClosed((s) => !s)}>
                {showClosed ? "Hide" : "Show"} closed budgets ({closed.length})
              </Button>
            )}
            {showClosed && closed.map((budget) => <AgentBudgetCard key={budget.address} budget={budget} onChanged={() => void load()} />)}
          </main>
        </PageTransition>
      </div>
    </div>
  );
}

export default AgentsPage;

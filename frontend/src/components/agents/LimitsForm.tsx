import { Input } from "@/components/ui/input";
import { parseHosts, type AgentLimits } from "@/lib/agents/agentSetup";

/** The spending limits the agent enforces before it signs any payment. */
export function LimitsForm({ limits, onChange, disabled }: { limits: AgentLimits; onChange: (limits: AgentLimits) => void; disabled?: boolean }) {
  const set = (patch: Partial<AgentLimits>) => onChange({ ...limits, ...patch });
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="grid gap-1 text-sm">
        Most per payment (USDC)
        <Input inputMode="decimal" value={limits.maxPaymentUsdc} onChange={(e) => set({ maxPaymentUsdc: e.target.value.trim() })} disabled={disabled} />
      </label>
      <label className="grid gap-1 text-sm">
        Most per day (USDC)
        <Input inputMode="decimal" value={limits.maxDailyUsdc} onChange={(e) => set({ maxDailyUsdc: e.target.value.trim() })} disabled={disabled} />
      </label>
      <label className="grid gap-1 text-sm sm:col-span-2">
        Only these sites (optional, comma-separated)
        <Input
          placeholder="e.g. api.example.com, stellar.org"
          defaultValue={limits.allowedHosts.join(", ")}
          onBlur={(e) => set({ allowedHosts: parseHosts(e.target.value) })}
          disabled={disabled}
        />
      </label>
      <label className="grid gap-1 text-sm">
        Stop paying after (optional)
        <Input type="date" value={limits.expiresAt} onChange={(e) => set({ expiresAt: e.target.value })} disabled={disabled} />
      </label>
    </div>
  );
}

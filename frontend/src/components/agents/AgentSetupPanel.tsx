import { useState } from "react";
import { Check, Copy } from "lucide-react";

import { Button } from "@/components/ui/button";
import { agentEnvFile, mcpConfig, type AgentLimits } from "@/lib/agents/agentSetup";

function CopyBlock({ label, text }: { label: string; text: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked: the text is selectable */
    }
  }
  return (
    <div className="mt-3">
      <div className="flex items-center justify-between">
        <b className="text-sm">{label}</b>
        <Button type="button" variant="ghost" size="sm" onClick={copy}>
          {copied ? <Check /> : <Copy />} {copied ? "Copied" : "Copy"}
        </Button>
      </div>
      <pre className="mt-1 max-h-64 overflow-auto rounded-md border border-border bg-muted p-3 text-xs" style={{ whiteSpace: "pre-wrap", wordBreak: "break-all" }}>
        {text}
      </pre>
    </div>
  );
}

/** The agent's key and limits, for the agent's environment. Shown on request; the key can spend the budget. */
export function AgentSetupPanel({ secret, limits, onDone }: { secret: string; limits: AgentLimits; onDone: () => void }) {
  return (
    <div className="rounded-lg border border-border p-4">
      <p className="text-sm text-muted-foreground">
        Give these to your agent. The key can spend this budget, so keep it as safe as a password. Your agent refuses any payment
        above these limits.
      </p>
      <CopyBlock label="For Claude and other MCP apps" text={mcpConfig(secret, limits)} />
      <CopyBlock label="Or as a .env file" text={agentEnvFile(secret, limits)} />
      <Button type="button" className="mt-4" onClick={onDone}>
        Done
      </Button>
    </div>
  );
}

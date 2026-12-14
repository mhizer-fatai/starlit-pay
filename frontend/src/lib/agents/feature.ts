/** Agent budgets are switched on per build with VITE_AGENT_PAYMENTS=true (the backend needs AGENT_PAYMENTS_ENABLED too). */
export const AGENT_PAYMENTS_ENABLED = import.meta.env.VITE_AGENT_PAYMENTS === "true";

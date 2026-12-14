-- Starlit Pay: AI agent tokens.
--
-- An owner gives each of their AI agents a token. With it the agent may ask
-- Starlit's relayer to submit its private payments (pool withdrawals and
-- transfers it proves itself), and nothing else. Only a hash of the token is
-- kept; the owner can revoke it at any time.
--
-- Safe to re-run.

CREATE TABLE IF NOT EXISTS public.agent_tokens (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id       UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    token_hash    TEXT NOT NULL UNIQUE,
    label         TEXT NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_used_at  TIMESTAMPTZ,
    revoked_at    TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS agent_tokens_user_idx ON public.agent_tokens (user_id, created_at);

-- Only the backend (service role) reads or writes this table.
ALTER TABLE public.agent_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.agent_tokens FROM anon, authenticated;

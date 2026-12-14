// Agent token storage (sql/schema_agents.sql). Only token hashes are stored.

const FIELDS = "id, user_id, label, created_at, last_used_at, revoked_at";

export function createAgentTokensRepository(supabase) {
  const tokens = () => supabase.from("agent_tokens");

  return {
    async insert({ userId, tokenHash, label }) {
      const { data, error } = await tokens().insert([{ user_id: userId, token_hash: tokenHash, label }]).select(FIELDS).single();
      if (error) throw error;
      return data;
    },

    async listByUser(userId) {
      const { data, error } = await tokens().select(FIELDS).eq("user_id", userId).order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },

    async countActive(userId) {
      const { count, error } = await tokens().select("id", { count: "exact", head: true }).eq("user_id", userId).is("revoked_at", null);
      if (error) throw error;
      return count ?? 0;
    },

    /** The active token with this hash, or null. */
    async findActiveByHash(tokenHash) {
      const { data, error } = await tokens().select(FIELDS).eq("token_hash", tokenHash).is("revoked_at", null).maybeSingle();
      if (error) throw error;
      return data;
    },

    /** True if this user's active token was revoked by this call. */
    async revoke(id, userId, at) {
      const { data, error } = await tokens().update({ revoked_at: at }).eq("id", id).eq("user_id", userId).is("revoked_at", null).select("id");
      if (error) throw error;
      return data.length === 1;
    },

    async touch(id, at) {
      const { error } = await tokens().update({ last_used_at: at }).eq("id", id);
      if (error) throw error;
    },
  };
}

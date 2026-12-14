import { createHash, randomBytes } from "node:crypto";
import { HttpError } from "../../http/errors.js";

// Agent tokens: how an owner's AI agent asks Starlit's relayer to submit its
// private payments. The token is shown once; only its SHA-256 is stored, so a
// database leak doesn't hand out working tokens. A token only ever unlocks the
// relayer (pool withdrawals and transfers the agent proves itself), never the
// owner's account.

const PREFIX = "sat_";
const MAX_ACTIVE = 10;
const LABEL = /^[\p{L}\p{N} ._'()-]{1,40}$/u;
// Recording last use on every request would be a write per payment; once a minute is plenty.
const TOUCH_EVERY_MS = 60_000;

export const hashToken = (token) => createHash("sha256").update(token).digest("hex");

export function createAgentTokensService({ repository, now = () => Date.now() }) {
  const lastTouched = new Map();

  return {
    /** Creates a token; returns it once, in full, with its public details. */
    async create(userId, label) {
      const name = String(label ?? "").trim();
      if (!LABEL.test(name)) throw new HttpError(400, "Give the agent a name of up to 40 letters or numbers.", "validation_error");
      if ((await repository.countActive(userId)) >= MAX_ACTIVE) {
        throw new HttpError(409, `You can have up to ${MAX_ACTIVE} active agents. Remove one first.`, "AGENT_TOKENS_FULL");
      }
      const token = `${PREFIX}${randomBytes(32).toString("base64url")}`;
      const row = await repository.insert({ userId, tokenHash: hashToken(token), label: name });
      return { token, agent: publicView(row) };
    },

    async list(userId) {
      return (await repository.listByUser(userId)).map(publicView);
    },

    async revoke(userId, id) {
      if (!(await repository.revoke(id, userId, new Date(now()).toISOString()))) throw new HttpError(404, "No such active agent.", "not_found");
    },

    /** The owner and token for an agent's bearer token, or null. */
    async authenticate(token) {
      if (typeof token !== "string" || !token.startsWith(PREFIX) || token.length > 100) return null;
      const row = await repository.findActiveByHash(hashToken(token));
      if (!row) return null;
      const at = now();
      if ((lastTouched.get(row.id) ?? 0) + TOUCH_EVERY_MS < at) {
        lastTouched.set(row.id, at);
        await repository.touch(row.id, new Date(at).toISOString()).catch(() => undefined);
      }
      return { tokenId: row.id, userId: row.user_id };
    },
  };
}

const publicView = (row) => ({ id: row.id, label: row.label, createdAt: row.created_at, lastUsedAt: row.last_used_at, revokedAt: row.revoked_at });

/** The bearer token on a request if it is an agent token, else null. */
export function agentBearer(req) {
  const header = req.get?.("authorization") ?? req.headers?.authorization ?? "";
  const match = /^Bearer\s+(sat_\S+)$/.exec(header);
  return match ? match[1] : null;
}

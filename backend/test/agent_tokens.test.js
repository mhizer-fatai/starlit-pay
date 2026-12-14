import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { agentBearer, createAgentTokensService, hashToken } from "../src/modules/agent_tokens/service.js";
import { allowAgents, createAgentTokensRouter } from "../src/modules/agent_tokens/routes.js";

function memoryRepo() {
  const rows = [];
  return {
    rows,
    async insert({ userId, tokenHash, label }) {
      const row = { id: randomUUID(), user_id: userId, token_hash: tokenHash, label, created_at: new Date().toISOString(), last_used_at: null, revoked_at: null };
      rows.push(row);
      return row;
    },
    async listByUser(userId) {
      return rows.filter((r) => r.user_id === userId);
    },
    async countActive(userId) {
      return rows.filter((r) => r.user_id === userId && !r.revoked_at).length;
    },
    async findActiveByHash(hash) {
      return rows.find((r) => r.token_hash === hash && !r.revoked_at) ?? null;
    },
    async revoke(id, userId, at) {
      const row = rows.find((r) => r.id === id && r.user_id === userId && !r.revoked_at);
      if (row) row.revoked_at = at;
      return Boolean(row);
    },
    async touch(id, at) {
      rows.find((r) => r.id === id).last_used_at = at;
    },
  };
}

const refused = (promise, status) => assert.rejects(promise, (err) => err.status === status);

test("a new token is shown once; only its hash is stored", async () => {
  const repo = memoryRepo();
  const tokens = createAgentTokensService({ repository: repo });
  const { token, agent } = await tokens.create("owner-1", "Research bot");
  assert.match(token, /^sat_[A-Za-z0-9_-]{43}$/);
  assert.equal(agent.label, "Research bot");
  assert.equal(repo.rows[0].token_hash, hashToken(token));
  assert.ok(!JSON.stringify(repo.rows).includes(token));
  assert.equal("token_hash" in (await tokens.list("owner-1"))[0], false);
});

test("a token authenticates as its owner until revoked", async () => {
  const tokens = createAgentTokensService({ repository: memoryRepo() });
  const { token, agent } = await tokens.create("owner-1", "Bot");
  assert.deepEqual(await tokens.authenticate(token), { tokenId: agent.id, userId: "owner-1" });
  await refused(tokens.revoke("someone-else", agent.id), 404);
  await tokens.revoke("owner-1", agent.id);
  assert.equal(await tokens.authenticate(token), null);
  assert.equal(await tokens.authenticate("sat_made-up"), null);
  assert.equal(await tokens.authenticate("not-a-token"), null);
});

test("names are checked and active tokens are capped", async () => {
  const tokens = createAgentTokensService({ repository: memoryRepo() });
  await refused(tokens.create("owner-1", ""), 400);
  await refused(tokens.create("owner-1", "<script>"), 400);
  for (let i = 0; i < 10; i++) await tokens.create("owner-1", `Bot ${i}`);
  await refused(tokens.create("owner-1", "One too many"), 409);
});

test("bearer parsing only picks up agent tokens", () => {
  const req = (authorization) => ({ headers: { authorization } });
  assert.equal(agentBearer(req("Bearer sat_abc")), "sat_abc");
  assert.equal(agentBearer(req("Bearer eyJhbGciOi")), null);
  assert.equal(agentBearer(req(undefined)), null);
});

function run(middleware, authorization) {
  const req = { headers: authorization ? { authorization } : {} };
  return new Promise((resolve) => {
    const res = {
      status(code) {
        return { json: (body) => resolve({ status: code, body, req }) };
      },
    };
    middleware(req, res, () => resolve({ next: true, req }));
  });
}

test("relayer guard: a valid agent token passes as its owner, marked as an agent", async () => {
  const tokens = createAgentTokensService({ repository: memoryRepo() });
  const { token, agent } = await tokens.create("owner-1", "Bot");
  const fallback = (_req, res) => res.status(401).json({ error: "sign in" });
  const guard = allowAgents({ tokens, enabled: true, fallback, agentBearer });

  const ok = await run(guard, `Bearer ${token}`);
  assert.equal(ok.next, true);
  assert.deepEqual(ok.req.user, { id: "owner-1" });
  assert.deepEqual(ok.req.agent, { tokenId: agent.id });

  assert.equal((await run(guard, "Bearer sat_wrong")).status, 401);
  assert.equal((await run(guard)).status, 401, "no token: the normal sign-in check applies");
});

test("with agent payments off, agent tokens are ignored and the routes don't exist", async () => {
  const tokens = createAgentTokensService({ repository: memoryRepo() });
  const { token } = await tokens.create("owner-1", "Bot");
  const fallback = (_req, res) => res.status(401).json({ error: "sign in" });
  const guard = allowAgents({ tokens, enabled: false, fallback, agentBearer });
  assert.equal((await run(guard, `Bearer ${token}`)).status, 401);

  const pass = (_req, _res, next) => next();
  const router = (enabled) => createAgentTokensRouter({ tokens, enabled, requireAuth: pass, requirePaymentApproval: pass });
  assert.equal(router(false).stack.length, 0);
  assert.equal(router(true).stack.length, 3);
});

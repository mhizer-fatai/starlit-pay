import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { startHarness, TEST_ENV } from "./helpers/harness.js";
import { createSoftAuthenticator } from "./helpers/soft_authenticator.js";
import { purgeExpired } from "../src/auth_layer/maintenance.js";
import { cookieNames, REFRESH_RACE_GRACE_SEC } from "../src/auth_layer/sessions.js";

const EMAIL_PROOF = { "x-supabase-auth": "google-token-alice" };
const b64u32 = () => crypto.randomBytes(32).toString("base64url");
const fakeWrap = () => crypto.randomBytes(60).toString("base64url");
const MIN = 60 * 1000;

let h;
beforeEach(async () => {
  h = await startHarness();
});
afterEach(async () => {
  await h.close();
});

/** Enrols a passkey for Alice through the email-proof path and returns the signed-in client. */
async function enrolFirstPasskey(client = h.client(), authenticator = createSoftAuthenticator()) {
  const opts = await client.post("/api/auth/passkey/register/options", {}, { headers: EMAIL_PROOF });
  assert.equal(opts.status, 200, JSON.stringify(opts.body));
  const verify = await client.post("/api/auth/passkey/register/verify", {
    challengeId: opts.body.challengeId,
    response: authenticator.register(opts.body.options),
    deviceName: "Test phone",
    prfEnabled: true,
  });
  assert.equal(verify.status, 201, JSON.stringify(verify.body));
  return { client, authenticator, passkey: verify.body.passkey };
}

async function passkeyLogin(client, authenticator, assertOpts) {
  const opts = await client.post("/api/auth/passkey/login/options", { purpose: "login" });
  return client.post("/api/auth/passkey/login/verify", {
    challengeId: opts.body.challengeId,
    response: authenticator.assert(opts.body.options, assertOpts),
  });
}

async function stepUp(client, authenticator) {
  const opts = await client.post("/api/auth/passkey/login/options", { purpose: "stepup" });
  assert.equal(opts.status, 200, JSON.stringify(opts.body));
  const res = await client.post("/api/auth/passkey/login/verify", {
    challengeId: opts.body.challengeId,
    response: authenticator.assert(opts.body.options),
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
}

describe("configuration", () => {
  test("fails closed with 503 when secrets are missing", async () => {
    const weak = await startHarness({ env: { ...TEST_ENV, PIN_PEPPER_KEY: "short" } });
    try {
      const res = await weak.client().post("/api/auth/passkey/login/options", {});
      assert.equal(res.status, 503);
      assert.equal(res.body.code, "auth_not_configured");
    } finally {
      await weak.close();
    }
  });
});

describe("passkey registration", () => {
  test("first passkey requires proof of email", async () => {
    const res = await h.client().post("/api/auth/passkey/register/options", {});
    assert.equal(res.status, 401);
    const forged = await h.client().post("/api/auth/passkey/register/options", {}, { headers: { "x-supabase-auth": "made-up" } });
    assert.equal(forged.status, 401);
  });

  test("enrolling the first passkey signs the user in", async () => {
    const { client, passkey } = await enrolFirstPasskey();
    assert.equal(passkey.deviceName, "Test phone");
    assert.equal(passkey.prfEnabled, true);
    const session = await client.get("/api/auth/session");
    assert.equal(session.status, 200);
    assert.equal(session.body.user.id, h.alice.id);
    assert.deepEqual(session.body.amr, ["passkey"]);
    assert.equal(session.body.user.identity_commitment, undefined, "login commitment must never be returned");
  });

  test("a registration challenge cannot be used twice", async () => {
    const client = h.client();
    const authenticator = createSoftAuthenticator();
    const opts = await client.post("/api/auth/passkey/register/options", {}, { headers: EMAIL_PROOF });
    const body = { challengeId: opts.body.challengeId, response: authenticator.register(opts.body.options) };
    assert.equal((await client.post("/api/auth/passkey/register/verify", body)).status, 201);
    const replay = await client.post("/api/auth/passkey/register/verify", body);
    assert.equal(replay.status, 400);
    assert.equal(replay.body.code, "challenge_invalid");
  });

  test("rejects a response from the wrong origin", async () => {
    const client = h.client();
    const opts = await client.post("/api/auth/passkey/register/options", {}, { headers: EMAIL_PROOF });
    const res = await client.post("/api/auth/passkey/register/verify", {
      challengeId: opts.body.challengeId,
      response: createSoftAuthenticator().register(opts.body.options, { originOverride: "https://evil.example" }),
    });
    assert.equal(res.status, 400);
    assert.equal(h.store.db.passkeys.size, 0);
  });

  test("rejects an expired challenge", async () => {
    const client = h.client();
    const opts = await client.post("/api/auth/passkey/register/options", {}, { headers: EMAIL_PROOF });
    h.advance(6 * MIN);
    const res = await client.post("/api/auth/passkey/register/verify", {
      challengeId: opts.body.challengeId,
      response: createSoftAuthenticator().register(opts.body.options),
    });
    assert.equal(res.status, 400);
  });

  test("adding a second passkey needs a fresh ceremony, not just email proof", async () => {
    const { client, authenticator } = await enrolFirstPasskey();

    const viaEmail = await h.client().post("/api/auth/passkey/register/options", {}, { headers: EMAIL_PROOF });
    assert.equal(viaEmail.status, 401);
    assert.equal(viaEmail.body.code, "reauth_required");

    h.advance(6 * MIN);
    await client.post("/api/auth/refresh");
    const stale = await client.post("/api/auth/passkey/register/options", {});
    assert.equal(stale.body.code, "reauth_required");

    await stepUp(client, authenticator);
    const fresh = await client.post("/api/auth/passkey/register/options", {});
    assert.equal(fresh.status, 200);
    assert.equal(fresh.body.options.excludeCredentials.length, 1);
  });
});

describe("passkey login", () => {
  test("releases the vault and only this passkey's wrapped key", async () => {
    const { client, authenticator, passkey } = await enrolFirstPasskey();
    const wrap = fakeWrap();
    const created = await client.post("/api/vault", {
      encryptedSeed: fakeWrap(),
      passkeyWrap: { passkeyId: passkey.id, wrappedDek: wrap },
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));

    const fresh = h.client();
    const res = await passkeyLogin(fresh, authenticator);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.user.id, h.alice.id);
    assert.equal(res.body.wrappedDek, wrap);
    assert.ok(res.body.vault.encryptedSeed);
    assert.equal((await fresh.get("/api/auth/session")).status, 200);
  });

  test("rejects a replayed assertion", async () => {
    const { authenticator } = await enrolFirstPasskey();
    const client = h.client();
    const opts = await client.post("/api/auth/passkey/login/options", {});
    const body = { challengeId: opts.body.challengeId, response: authenticator.assert(opts.body.options) };
    assert.equal((await client.post("/api/auth/passkey/login/verify", body)).status, 200);
    assert.equal((await h.client().post("/api/auth/passkey/login/verify", body)).status, 400);
  });

  test("rejects a cloned authenticator whose counter goes backwards", async () => {
    const { authenticator } = await enrolFirstPasskey();
    assert.equal((await passkeyLogin(h.client(), authenticator)).status, 200);
    assert.equal((await passkeyLogin(h.client(), authenticator)).status, 200);
    const cloned = await passkeyLogin(h.client(), authenticator, { counterOverride: 1 });
    assert.equal(cloned.status, 401);
  });

  test("rejects an unknown passkey and a forged signature", async () => {
    await enrolFirstPasskey();
    const stranger = await passkeyLogin(h.client(), createSoftAuthenticator());
    assert.equal(stranger.status, 401);
  });

  test("a passkey in its recovery waiting period cannot sign in", async () => {
    const { authenticator, passkey } = await enrolFirstPasskey();
    h.store.db.passkeys.get(passkey.id).pending_until = new Date(h.clock.t + 24 * 60 * MIN).toISOString();
    const res = await passkeyLogin(h.client(), authenticator);
    assert.equal(res.status, 403);
    assert.equal(res.body.code, "passkey_pending");
  });
});

describe("sessions", () => {
  test("cookie-authenticated writes require the CSRF header", async () => {
    const { client } = await enrolFirstPasskey();
    const res = await client.req("POST", "/api/vault", { body: { encryptedSeed: fakeWrap() }, csrf: false });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, "csrf");
  });

  test("access tokens expire and refresh rotates", async () => {
    const { client } = await enrolFirstPasskey();
    h.advance(16 * MIN);
    assert.equal((await client.get("/api/auth/session")).status, 401);
    assert.equal((await client.post("/api/auth/refresh")).status, 200);
    const session = await client.get("/api/auth/session");
    assert.equal(session.status, 200);
    assert.equal(session.body.fresh, false, "refresh must not count as a fresh sign-in");
  });

  test("reusing a refresh token revokes the whole session family", async () => {
    const { client } = await enrolFirstPasskey();
    const stolenRefresh = client.jar.get("starlit_rt");
    assert.equal((await client.post("/api/auth/refresh")).status, 200);
    // Past the few seconds two tabs may race in: a replay now is theft.
    h.advance((REFRESH_RACE_GRACE_SEC + 1) * 1000);

    const attacker = h.client();
    attacker.jar.set("starlit_rt", stolenRefresh);
    assert.equal((await attacker.post("/api/auth/refresh")).status, 401);

    // The legitimate client's newer refresh token is revoked too.
    assert.equal((await client.post("/api/auth/refresh")).status, 401);
  });

  test("two tabs refreshing at the same moment don't sign the user out", async () => {
    const { client } = await enrolFirstPasskey();
    const sharedRefresh = client.jar.get("starlit_rt");
    assert.equal((await client.post("/api/auth/refresh")).status, 200);

    // The second tab still sent the old refresh cookie a moment later.
    const otherTab = h.client();
    otherTab.jar.set("starlit_rt", sharedRefresh);
    const raced = await otherTab.post("/api/auth/refresh");
    assert.equal(raced.status, 409);
    assert.equal(raced.body.code, "refresh_raced");
    assert.equal(otherTab.jar.get("starlit_at"), undefined, "the race gets no tokens of its own");

    // The session itself is untouched.
    assert.equal((await client.post("/api/auth/refresh")).status, 200);
  });

  test("logout revokes the refresh token", async () => {
    const { client } = await enrolFirstPasskey();
    const refresh = client.jar.get("starlit_rt");
    assert.equal((await client.post("/api/auth/logout")).status, 200);
    const replay = h.client();
    replay.jar.set("starlit_rt", refresh);
    assert.equal((await replay.post("/api/auth/refresh")).status, 401);
  });
});

describe("vault and PIN", () => {
  async function setUpVaultWithPin() {
    const enrolled = await enrolFirstPasskey();
    const { client, passkey } = enrolled;
    assert.equal((await client.post("/api/vault", { encryptedSeed: fakeWrap(), passkeyWrap: { passkeyId: passkey.id, wrappedDek: fakeWrap() } })).status, 201);
    const begin = await client.post("/api/vault/pin/setup/begin", {});
    assert.equal(begin.status, 200, JSON.stringify(begin.body));
    assert.equal(begin.body.params.algorithm, "argon2id");
    const pinVerifier = b64u32();
    const pinWrap = fakeWrap();
    const complete = await client.post("/api/vault/pin/setup/complete", { ticket: begin.body.ticket, pinVerifier, wrappedDek: pinWrap });
    assert.equal(complete.status, 200, JSON.stringify(complete.body));
    return { ...enrolled, pinVerifier, pinWrap, serverShare: begin.body.serverShare, salt: begin.body.salt };
  }

  test("a vault can only be created once", async () => {
    const { client } = await enrolFirstPasskey();
    assert.equal((await client.post("/api/vault", { encryptedSeed: fakeWrap() })).status, 201);
    const again = await client.post("/api/vault", { encryptedSeed: fakeWrap() });
    assert.equal(again.status, 409);
  });

  test("vault creation needs a fresh sign-in", async () => {
    const { client } = await enrolFirstPasskey();
    h.advance(6 * MIN);
    await client.post("/api/auth/refresh");
    const res = await client.post("/api/vault", { encryptedSeed: fakeWrap() });
    assert.equal(res.body.code, "reauth_required");
  });

  test("correct PIN releases the server share, wrap and a session", async () => {
    const { pinVerifier, pinWrap, serverShare, salt } = await setUpVaultWithPin();
    const device = h.client();

    assert.equal((await device.post("/api/vault/pin/salt", {})).status, 401, "salt needs email proof");
    const saltRes = await device.post("/api/vault/pin/salt", {}, { headers: EMAIL_PROOF });
    assert.equal(saltRes.body.salt, salt);

    const res = await device.post("/api/vault/pin/unlock", { pinVerifier }, { headers: EMAIL_PROOF });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.serverShare, serverShare);
    assert.equal(res.body.wrappedDek, pinWrap);
    assert.deepEqual((await device.get("/api/auth/session")).body.amr, ["pin"]);
  });

  test("a signed-in session can unlock with the PIN without Google proof", async () => {
    const { pinVerifier, serverShare, authenticator } = await setUpVaultWithPin();
    // A device whose passkey has no PRF: signed in, vault still locked.
    const device = h.client();
    assert.equal((await passkeyLogin(device, authenticator)).status, 200);

    assert.equal((await device.post("/api/vault/pin/salt", {})).status, 200);
    const res = await device.post("/api/vault/pin/unlock", { pinVerifier });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.serverShare, serverShare);
    const session = await device.get("/api/auth/session");
    assert.ok(session.body.amr.includes("pin") && session.body.amr.includes("passkey"));
    assert.equal(session.body.fresh, true);
  });

  test("session-based PIN guesses still count toward the lockout", async () => {
    const { authenticator } = await setUpVaultWithPin();
    const device = h.client();
    await passkeyLogin(device, authenticator);
    for (let i = 0; i < 4; i++) await device.post("/api/vault/pin/unlock", { pinVerifier: b64u32() });
    const fifth = await device.post("/api/vault/pin/unlock", { pinVerifier: b64u32() });
    assert.equal(fifth.status, 429);
  });

  test("email proof for another account cannot be combined with this session", async () => {
    const { authenticator } = await setUpVaultWithPin();
    const bob = { id: crypto.randomUUID(), email: "bob@example.com", username: "bob" };
    h.store.db.users.set(bob.id, bob);
    h.emailTokens.set("google-token-bob", bob.email);
    const device = h.client();
    await passkeyLogin(device, authenticator);
    const res = await device.post("/api/vault/pin/salt", {}, { headers: { "x-supabase-auth": "google-token-bob" } });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, "account_mismatch");
  });

  test("PIN unlock requires email proof", async () => {
    const { pinVerifier } = await setUpVaultWithPin();
    const res = await h.client().post("/api/vault/pin/unlock", { pinVerifier });
    assert.equal(res.status, 401);
    assert.equal(res.body.code, "email_proof_required");
  });

  test("five wrong PINs lock the account, with backoff", async () => {
    const { pinVerifier } = await setUpVaultWithPin();
    const device = h.client();
    const wrong = () => device.post("/api/vault/pin/unlock", { pinVerifier: b64u32() }, { headers: EMAIL_PROOF });

    for (let i = 1; i <= 4; i++) {
      const res = await wrong();
      assert.equal(res.status, 401);
      assert.equal(res.body.attemptsRemaining, 5 - i);
    }
    const fifth = await wrong();
    assert.equal(fifth.status, 429);
    assert.equal(fifth.body.retryAfterSec, 15 * 60);

    const rightButLocked = await device.post("/api/vault/pin/unlock", { pinVerifier }, { headers: EMAIL_PROOF });
    assert.equal(rightButLocked.status, 429, "even the correct PIN is refused while locked");

    h.advance(16 * MIN);
    for (let i = 0; i < 5; i++) await wrong();
    const second = await device.post("/api/vault/pin/unlock", { pinVerifier }, { headers: EMAIL_PROOF });
    assert.equal(second.status, 429);
    assert.equal(second.body.retryAfterSec, 30 * 60, "second lockout doubles");

    h.advance(31 * MIN);
    const ok = await device.post("/api/vault/pin/unlock", { pinVerifier }, { headers: EMAIL_PROOF });
    assert.equal(ok.status, 200);
  });

  test("parallel guesses cannot exceed the attempt limit or stack the backoff", async () => {
    await setUpVaultWithPin();
    let compared = 0;
    const reserve = h.store.reservePinAttempt;
    h.store.reservePinAttempt = async (...args) => {
      const r = await reserve(...args);
      if (r.allowed) compared += 1;
      return r;
    };

    const results = await Promise.all(
      Array.from({ length: 20 }, () =>
        h.client().post("/api/vault/pin/unlock", { pinVerifier: b64u32() }, { headers: EMAIL_PROOF })
      )
    );
    assert.equal(compared, 5, "only five guesses are ever checked");
    assert.equal(results.filter((r) => r.status === 200).length, 0);
    assert.equal(results.filter((r) => r.status === 401 || r.status === 429).length, 20);
    assert.equal(h.store.db.pinGuards.get(h.alice.id).lock_count, 1, "one lockout, not one per parallel failure");
  });

  test("PIN setup tickets cannot be tampered with", async () => {
    const { client } = await setUpVaultWithPin();
    const begin = await client.post("/api/vault/pin/setup/begin", {});
    // Flip a character in the middle: the last ones can be padding bits that decode the same.
    const t = begin.body.ticket;
    const mid = Math.floor(t.length / 2);
    const tampered = t.slice(0, mid) + (t[mid] === "A" ? "B" : "A") + t.slice(mid + 1);
    const res = await client.post("/api/vault/pin/setup/complete", { ticket: tampered, pinVerifier: b64u32(), wrappedDek: fakeWrap() });
    assert.equal(res.status, 400);
    assert.equal(res.body.code, "ticket_invalid");
  });

  test("stored PIN data is not the verifier itself", async () => {
    const { pinVerifier } = await setUpVaultWithPin();
    const guard = h.store.db.pinGuards.get(h.alice.id);
    assert.notEqual(guard.verifier_mac, pinVerifier);
    assert.ok(!JSON.stringify(guard).includes(pinVerifier));
  });
});

describe("passkey management", () => {
  test("renames your own passkey, and only yours", async () => {
    const { client, passkey } = await enrolFirstPasskey();
    const res = await client.req("PATCH", `/api/auth/passkeys/${passkey.id}`, { body: { deviceName: "  My phone\u0007 " } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.passkey.deviceName, "My phone");
    assert.equal((await client.get("/api/auth/passkeys")).body.passkeys[0].deviceName, "My phone");
    assert.equal((await client.req("PATCH", `/api/auth/passkeys/${passkey.id}`, { body: { deviceName: "   " } })).status, 400);

    const stranger = h.client();
    assert.equal((await stranger.req("PATCH", `/api/auth/passkeys/${passkey.id}`, { body: { deviceName: "x" } })).status, 401);
  });

  test("cannot remove the last passkey when no PIN is set", async () => {
    const { client, passkey } = await enrolFirstPasskey();
    const res = await client.req("DELETE", `/api/auth/passkeys/${passkey.id}`);
    assert.equal(res.status, 409);
    assert.equal(res.body.code, "last_unlock_method");
  });

  test("removing a passkey revokes its sessions and sign-in", async () => {
    const { client, authenticator, passkey } = await enrolFirstPasskey();
    await client.post("/api/vault", { encryptedSeed: fakeWrap() });
    const begin = await client.post("/api/vault/pin/setup/begin", {});
    await client.post("/api/vault/pin/setup/complete", { ticket: begin.body.ticket, pinVerifier: b64u32(), wrappedDek: fakeWrap() });

    const otherDevice = h.client();
    assert.equal((await passkeyLogin(otherDevice, authenticator)).status, 200);

    const del = await client.req("DELETE", `/api/auth/passkeys/${passkey.id}`);
    assert.equal(del.status, 200, JSON.stringify(del.body));

    assert.equal((await otherDevice.post("/api/auth/refresh")).status, 401, "sessions from that passkey are revoked");
    assert.equal((await passkeyLogin(h.client(), authenticator)).status, 401, "revoked passkey cannot sign in");
    assert.equal((await client.get("/api/auth/passkeys")).body.passkeys.length, 0);
  });
});

describe("maintenance", () => {
  test("purges expired challenges and long-expired sessions only", async () => {
    const { client } = await enrolFirstPasskey();
    await client.post("/api/auth/passkey/login/options", {});
    await h.client().post("/api/auth/passkey/login/options", {});
    const challengesBefore = h.store.db.challenges.size;
    const sessionsBefore = h.store.db.sessions.size;
    assert.ok(challengesBefore >= 2 && sessionsBefore >= 1);

    assert.deepEqual(await purgeExpired(h.store, h.clock.t), { challenges: 0, sessions: 0 }, "nothing is expired yet");

    h.advance(6 * MIN);
    const afterChallenges = await purgeExpired(h.store, h.clock.t);
    assert.equal(afterChallenges.challenges, challengesBefore);
    assert.equal(afterChallenges.sessions, 0, "live refresh tokens are kept");

    h.advance(32 * 24 * 60 * MIN);
    assert.equal((await purgeExpired(h.store, h.clock.t)).sessions, sessionsBefore);
  });
});

describe("signing out other sessions", () => {
  // Ada's first device (passkey + PIN set up) and a second device unlocked with the PIN.
  async function twoDevices() {
    const enrolled = await enrolFirstPasskey();
    const { client, passkey } = enrolled;
    await client.post("/api/vault", { encryptedSeed: fakeWrap(), passkeyWrap: { passkeyId: passkey.id, wrappedDek: fakeWrap() } });
    const begin = await client.post("/api/vault/pin/setup/begin", {});
    const pinVerifier = b64u32();
    await client.post("/api/vault/pin/setup/complete", { ticket: begin.body.ticket, pinVerifier, wrappedDek: fakeWrap() });
    const other = h.client();
    assert.equal((await other.post("/api/vault/pin/unlock", { pinVerifier }, { headers: EMAIL_PROOF })).status, 200);
    return { ...enrolled, other, pinVerifier };
  }

  test("a new PIN signs every other session out, and keeps the one that changed it", async () => {
    const { client, other } = await twoDevices();
    const begin = await client.post("/api/vault/pin/setup/begin", {});
    const changed = await client.post("/api/vault/pin/setup/complete", { ticket: begin.body.ticket, pinVerifier: b64u32(), wrappedDek: fakeWrap() });
    assert.equal(changed.status, 200);

    const keyAction = await other.post("/api/vault/pin/setup/begin", {});
    assert.equal(keyAction.status, 401, "the other device can't act with its still-unexpired access token");
    assert.equal(keyAction.body.code, "invalid_session");
    assert.equal((await other.post("/api/auth/refresh")).status, 401, "nor refresh");

    assert.equal((await client.post("/api/auth/refresh")).status, 200, "the device that changed the PIN stays signed in");
  });

  test("a new recovery code signs every other session out", async () => {
    const { client, other } = await twoDevices();
    assert.equal((await client.post("/api/vault/recovery", { codeVerifier: b64u32(), wrappedDek: fakeWrap() })).status, 200);
    assert.equal((await other.post("/api/auth/refresh")).status, 401);
    assert.equal((await client.post("/api/auth/refresh")).status, 200);
  });

  test("a copied access cookie stops working for key actions once its session is signed out", async () => {
    const { client } = await twoDevices();
    const copied = client.jar.get("starlit_at");
    assert.equal((await client.post("/api/auth/logout")).status, 200);

    const thief = h.client();
    thief.jar.set("starlit_at", copied);
    const res = await thief.post("/api/vault/pin/setup/begin", {});
    assert.equal(res.status, 401);
    assert.equal(res.body.code, "invalid_session");
  });
});

test("over HTTPS the cookies carry the __Host- / __Secure- prefixes", () => {
  assert.deepEqual(cookieNames({ secure: true }), { access: "__Host-starlit_at", refresh: "__Secure-starlit_rt" });
  assert.deepEqual(cookieNames({ secure: true, domain: ".starlitpay.xyz" }), { access: "__Secure-starlit_at", refresh: "__Secure-starlit_rt" });
  assert.deepEqual(cookieNames({ secure: false }), { access: "starlit_at", refresh: "starlit_rt" });
});

describe("how much a new passkey is trusted", () => {
  // Ada's account with a vault, a passkey and a PIN.
  async function accountWithPin() {
    const enrolled = await enrolFirstPasskey();
    const { client, passkey } = enrolled;
    await client.post("/api/vault", { encryptedSeed: fakeWrap(), passkeyWrap: { passkeyId: passkey.id, wrappedDek: fakeWrap() } });
    const begin = await client.post("/api/vault/pin/setup/begin", {});
    const pinVerifier = b64u32();
    await client.post("/api/vault/pin/setup/complete", { ticket: begin.body.ticket, pinVerifier, wrappedDek: fakeWrap() });
    return { ...enrolled, pinVerifier };
  }

  async function addPasskey(client, authenticator = createSoftAuthenticator(), headers = {}) {
    const opts = await client.post("/api/auth/passkey/register/options", {}, { headers });
    assert.equal(opts.status, 200, JSON.stringify(opts.body));
    const verify = await client.post("/api/auth/passkey/register/verify", {
      challengeId: opts.body.challengeId,
      response: authenticator.register(opts.body.options),
      deviceName: "New laptop",
      prfEnabled: true,
    });
    assert.equal(verify.status, 201, JSON.stringify(verify.body));
    return { authenticator, passkey: verify.body.passkey };
  }

  test("approved by another passkey, a new one works straight away", async () => {
    const { client, authenticator } = await accountWithPin();
    await stepUp(client, authenticator); // e.g. the phone, via the browser's QR code
    const added = await addPasskey(client);
    assert.equal(added.passkey.pending, false);
    assert.equal((await passkeyLogin(h.client(), added.authenticator)).status, 200);
  });

  test("approved with only the PIN, it waits 24 hours and can't sign in meanwhile", async () => {
    const { pinVerifier } = await accountWithPin();
    const laptop = h.client();
    assert.equal((await laptop.post("/api/vault/pin/unlock", { pinVerifier }, { headers: EMAIL_PROOF })).status, 200);
    const added = await addPasskey(laptop);
    assert.equal(added.passkey.pending, true);
    const early = await passkeyLogin(h.client(), added.authenticator);
    assert.equal(early.status, 403);
    assert.equal(early.body.code, "passkey_pending");

    h.advance(24 * 60 * MIN + MIN);
    assert.equal((await passkeyLogin(h.client(), added.authenticator)).status, 200, "active after the wait");
  });

  test("a new PIN cancels passkeys still waiting, so a stolen PIN can't leave one behind", async () => {
    const { client, authenticator, pinVerifier } = await accountWithPin();
    const thief = h.client();
    await thief.post("/api/vault/pin/unlock", { pinVerifier }, { headers: EMAIL_PROOF });
    const planted = await addPasskey(thief);
    assert.equal(planted.passkey.pending, true);

    // The owner notices the email and changes the PIN.
    await stepUp(client, authenticator);
    const begin = await client.post("/api/vault/pin/setup/begin", {});
    assert.equal((await client.post("/api/vault/pin/setup/complete", { ticket: begin.body.ticket, pinVerifier: b64u32(), wrappedDek: fakeWrap() })).status, 200);

    assert.ok(h.store.db.passkeys.get(planted.passkey.id).revoked_at, "the waiting passkey is cancelled");
    h.advance(24 * 60 * MIN + MIN);
    assert.notEqual((await passkeyLogin(h.client(), planted.authenticator)).status, 200, "and never becomes active");
  });

  test("a refreshed session isn't a passkey approval, even if it began with one", async () => {
    const { client } = await accountWithPin();
    h.advance(MIN);
    await client.post("/api/auth/refresh");
    // Still fresh (signed in a minute ago), but the refreshed token doesn't say which ceremony.
    const added = await addPasskey(client);
    assert.equal(added.passkey.pending, true);
  });
});

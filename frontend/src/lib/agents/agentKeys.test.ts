import { describe, expect, test } from "vitest";

import { deriveAgentKeypair, discoverAgentKeys } from "./agentKeys";

const seed = new Uint8Array(32).fill(7);

describe("agent keys", () => {
  test("each budget number always gets the same, distinct key", async () => {
    const [a, again, b] = await Promise.all([deriveAgentKeypair(seed, 0), deriveAgentKeypair(seed, 0), deriveAgentKeypair(seed, 1)]);
    expect(again.publicKey()).toBe(a.publicKey());
    expect(b.publicKey()).not.toBe(a.publicKey());
  });

  test("refuses budget numbers out of range", async () => {
    await expect(deriveAgentKeypair(seed, -1)).rejects.toThrow();
    await expect(deriveAgentKeypair(seed, 50)).rejects.toThrow();
  });

  test("discovery lists used keys and offers the first never-used one", async () => {
    const used = new Set([(await deriveAgentKeypair(seed, 0)).publicKey(), (await deriveAgentKeypair(seed, 1)).publicKey()]);
    const found = await discoverAgentKeys(seed, async (address) => used.has(address));
    expect(found.used.map((k) => k.index)).toEqual([0, 1]);
    expect(found.next?.index).toBe(2);
  });
});

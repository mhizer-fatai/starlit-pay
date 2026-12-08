// "Use this device": one step that gives a device its own passkey, for
// unlocking the wallet and, when Stellar can verify it, for the public wallet.
//
// How much the new passkey is trusted depends on what approved it (the server
// decides, see backend auth_layer/passkeys.js):
//  - another of the user's passkeys (on this device, or a phone through the
//    browser's QR code): it works straight away;
//  - only the PIN: it waits 24 hours, and the owner is emailed. Changing the
//    PIN cancels it, so a stolen PIN can't leave a lasting passkey behind.
//
// Once a passkey is active it is connected to the public wallet with the
// vault's recovery key, one of the wallet's own signers, so there is no second
// step. Passkeys still waiting are never connected (the server doesn't list them).

import { getUnlockedKeys, getVaultSecrets } from "@/lib/auth";
import { confirmPaymentWithPin } from "@/lib/passkeyAccount";
import { addPasskeyToWallet, loadSmartWallet, readWalletSigners } from "@/lib/smartWallet";
import { authApi, getEmailProof, passkeyFlows } from "@/lib/vault/client";
import { guessDeviceName, passkeysSupported } from "@/lib/vault/webauthn";

const dismissedKey = (userId: string) => `starlit_device_setup_dismissed_${userId}`;

/** Offer it when this device unlocked without a passkey (so it likely has none) and the user hasn't said "not now". */
export async function shouldOfferDeviceSetup(userId: string): Promise<boolean> {
  if (!userId || !passkeysSupported() || !getVaultSecrets()) return false;
  try {
    if (localStorage.getItem(dismissedKey(userId)) === "1") return false;
  } catch {
    /* storage unavailable: offer it */
  }
  const session = await authApi.getSession().catch(() => null);
  return Boolean(session && !session.amr.includes("passkey"));
}

export function dismissDeviceSetup(userId: string) {
  try {
    localStorage.setItem(dismissedKey(userId), "1");
  } catch {
    /* storage unavailable: it asks again next time */
  }
}

export type DeviceApproval = { with: "passkey" } | { with: "pin"; pin: string };

export interface DeviceSetupResult {
  /** True when only the PIN approved it: it starts working in 24 hours. */
  pending: boolean;
  /** Whether this passkey can open the wallet on this device (some can only sign in). */
  canUnlock: boolean;
  /** Whether it was also connected to the public wallet. */
  connectedToWallet: boolean;
}

export async function addThisDevice(approval: DeviceApproval, onStatus: (message: string) => void = () => {}): Promise<DeviceSetupResult> {
  const secrets = getVaultSecrets();
  if (!secrets) throw new Error("Your wallet is locked. Unlock it first.");

  if (approval.with === "passkey") {
    onStatus("Approve with a passkey you already have. To use your phone, pick it in the browser's list or scan the QR code…");
    await passkeyFlows.stepUp();
  } else {
    const session = await authApi.getSession();
    // A fresh PIN unlock counts; otherwise confirm the PIN now.
    if (!session.fresh || !session.amr.includes("pin")) {
      onStatus("Checking your PIN…");
      await confirmPaymentWithPin(approval.pin);
    }
  }

  onStatus("Create this device's passkey with your fingerprint, face or screen lock…");
  const { passkey, canUnlock } = await passkeyFlows.addPasskey(secrets, guessDeviceName(), { emailProof: await getEmailProof() });

  let connectedToWallet = false;
  if (!passkey.pending) {
    onStatus("Connecting it to your public wallet…");
    connectedToWallet = (await connectActivePasskeysToWallet()) > 0;
  }
  return { pending: passkey.pending, canUnlock, connectedToWallet };
}

/**
 * Connects every active passkey the public wallet doesn't know yet (e.g. one
 * that just finished its 24 hours), approved by the vault's recovery key.
 * Returns how many it connected; does nothing without a wallet or that key.
 */
export async function connectActivePasskeysToWallet(): Promise<number> {
  if (!getUnlockedKeys()) return 0;
  const info = await loadSmartWallet();
  if (!info.address) return 0;
  const signers = await readWalletSigners(info);
  if (!signers.hasRecoveryKey) return 0;
  let connected = 0;
  for (const passkey of info.passkeys) {
    if (signers.passkeyCredentialIds.includes(passkey.credentialId)) continue;
    try {
      await addPasskeyToWallet(passkey.credentialId, { useRecoveryKey: true });
      connected++;
    } catch (err) {
      console.warn("Could not connect a passkey to the public wallet:", err);
    }
  }
  return connected;
}

import { useEffect, useState } from "react";
import { Fingerprint, Smartphone, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { addThisDevice, connectActivePasskeysToWallet, dismissDeviceSetup, shouldOfferDeviceSetup, type DeviceSetupResult } from "@/lib/deviceSetup";
import { isValidPin } from "@/lib/keys";
import { friendlyAuthError } from "@/lib/passkeyAccount";

/**
 * Offered once on a device that unlocked without a passkey: "use your
 * fingerprint or face here next time". Approving with another passkey makes it
 * work at once; approving with only the PIN makes it wait 24 hours.
 */
export function DeviceSetupPrompt({ userId }: { userId: string }) {
  const [show, setShow] = useState(false);
  const [usePin, setUsePin] = useState(false);
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState<DeviceSetupResult | null>(null);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    void shouldOfferDeviceSetup(userId).then((offer) => !cancelled && setShow(offer));
    // A passkey that finished its waiting period joins the public wallet now.
    void connectActivePasskeysToWallet().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [userId]);

  if (!show) return null;

  async function setUp(approval: Parameters<typeof addThisDevice>[0]) {
    setBusy(true);
    setError("");
    try {
      const result = await addThisDevice(approval, setStatus);
      setDone(result);
      dismissDeviceSetup(userId);
    } catch (err) {
      setError(friendlyAuthError(err));
    } finally {
      setBusy(false);
      setStatus("");
      setPin("");
    }
  }

  function notNow() {
    dismissDeviceSetup(userId);
    setShow(false);
  }

  return (
    <section className="dash-card" style={{ height: "auto", minHeight: 0 }} aria-label="Use this device">
      <div className="card-title-row">
        <span className="flex items-center gap-2">
          <Fingerprint className="size-4 text-primary" aria-hidden="true" /> Use this device
        </span>
        {!busy && (
          <button type="button" onClick={done ? () => setShow(false) : notNow} aria-label="Close" className="rounded p-1 hover:bg-muted">
            <X className="size-4" />
          </button>
        )}
      </div>

      {done ? (
        <p className="mt-2 text-sm text-foreground" role="status">
          {done.pending
            ? "Passkey added. Because you approved it with your PIN, it starts working in 24 hours, and we've emailed you about it. Until then, unlock with your PIN here."
            : done.canUnlock
              ? `Done. Next time, unlock here with your fingerprint or face.${done.connectedToWallet ? " It also works for your public wallet." : ""}`
              : "Passkey added for signing in. This device can't unlock the wallet with it, so you'll still enter your PIN here."}
        </p>
      ) : (
        <>
          <p className="mt-1 text-sm text-muted-foreground">
            Unlock here with your fingerprint, face or screen lock next time, instead of your PIN.
          </p>

          {!usePin ? (
            <div className="mt-4 flex flex-wrap gap-2">
              <Button type="button" disabled={busy} onClick={() => setUp({ with: "passkey" })}>
                <Smartphone /> {busy ? status || "Working…" : "Approve with my other device"}
              </Button>
              <Button type="button" variant="secondary" disabled={busy} onClick={() => setUsePin(true)}>
                I don't have it here
              </Button>
            </div>
          ) : (
            <form
              className="mt-4 grid gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (!isValidPin(pin)) return setError("PIN must be exactly 6 digits.");
                void setUp({ with: "pin", pin });
              }}
            >
              <p className="text-sm text-muted-foreground">
                Approving with only your PIN is fine, but for your safety the new passkey starts working in 24 hours,
                and we'll email you. If it wasn't you, changing your PIN cancels it.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  type="password"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={6}
                  placeholder="6-digit PIN"
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
                  className="w-40"
                  disabled={busy}
                />
                <Button type="submit" disabled={busy}>
                  {busy ? status || "Working…" : "Add with PIN"}
                </Button>
                <Button type="button" variant="ghost" disabled={busy} onClick={() => setUsePin(false)}>
                  Back
                </Button>
              </div>
            </form>
          )}

          {busy && status && <p className="mt-3 text-sm text-muted-foreground" role="status">{status}</p>}
          {error && (
            <p className="mt-3 text-sm text-red-500" role="alert">
              {error}
            </p>
          )}
        </>
      )}
    </section>
  );
}

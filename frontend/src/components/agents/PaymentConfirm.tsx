import { useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isValidPin } from "@/lib/keys";
import { confirmPaymentWithPasskey, confirmPaymentWithPin, friendlyAuthError } from "@/lib/passkeyAccount";

/**
 * Confirms a payment from the private balance, like the Send page: a passkey
 * first, the PIN as a fallback. Calls onConfirmed once confirmed.
 */
export function PaymentConfirm({ label, disabled, onConfirmed }: { label: string; disabled?: boolean; onConfirmed: () => void }) {
  const [usePin, setUsePin] = useState(false);
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function withPasskey() {
    setBusy(true);
    setError("");
    try {
      await confirmPaymentWithPasskey();
      onConfirmed();
    } catch (err) {
      setError(`${friendlyAuthError(err)} You can confirm with your PIN instead.`);
      setUsePin(true);
    } finally {
      setBusy(false);
    }
  }

  async function withPin(event: FormEvent) {
    event.preventDefault();
    if (!isValidPin(pin)) return setError("PIN must be exactly 6 digits.");
    setBusy(true);
    setError("");
    try {
      await confirmPaymentWithPin(pin);
      onConfirmed();
    } catch (err) {
      setError(friendlyAuthError(err));
    } finally {
      setBusy(false);
      setPin("");
    }
  }

  return (
    <div className="mt-3">
      {!usePin ? (
        <Button type="button" disabled={disabled || busy} onClick={withPasskey}>
          {busy ? "Confirm with your passkey…" : label}
        </Button>
      ) : (
        <form className="flex flex-wrap items-center gap-2" onSubmit={withPin}>
          <Input
            type="password"
            inputMode="numeric"
            autoComplete="off"
            maxLength={6}
            placeholder="6-digit PIN"
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
            className="w-40"
            disabled={disabled || busy}
          />
          <Button type="submit" disabled={disabled || busy}>
            {busy ? "Checking…" : label}
          </Button>
        </form>
      )}
      {error && (
        <p className="mt-2 text-sm text-red-500" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

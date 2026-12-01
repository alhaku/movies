import { useEffect, useState, type FormEvent } from "react";
import { ShieldCheck, KeyRound } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Props = {
  hasVerifiedMfa: boolean;
  onVerified: () => Promise<void> | void;
  title?: string;
  description?: string;
};

export function AdminMfaGate({
  hasVerifiedMfa,
  onVerified,
  title = "Admin Verification Required",
  description,
}: Props) {
  const [mode, setMode] = useState<"challenge" | "enroll">(hasVerifiedMfa ? "challenge" : "enroll");
  const [factorId, setFactorId] = useState<string | null>(null);
  const [qrCode, setQrCode] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function init() {
      setError(null);
      if (mode === "challenge") {
        const res = await supabase.auth.mfa.listFactors();
        const verifiedTotp = res.data?.totp?.find((f) => f.status === "verified");
        if (!active) return;
        if (verifiedTotp) {
          setFactorId(verifiedTotp.id);
        } else {
          setMode("enroll");
        }
        return;
      }

      const enrollRes = await supabase.auth.mfa.enroll({
        factorType: "totp",
        friendlyName: "MovieStream Admin Authenticator",
      });
      if (!active) return;
      if (enrollRes.error || !enrollRes.data) {
        setError(enrollRes.error?.message ?? "Unable to start authenticator enrollment.");
        return;
      }
      setFactorId(enrollRes.data.id);
      setQrCode(enrollRes.data.totp.qr_code);
      setSecret(enrollRes.data.totp.secret);
    }
    void init();
    return () => {
      active = false;
    };
  }, [mode]);

  async function handleVerify(e: FormEvent) {
    e.preventDefault();
    const cleanCode = code.replace(/\s+/g, "");
    if (!factorId || cleanCode.length !== 6) {
      setError("Enter the 6-digit code from your authenticator app.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const accessToken = sessionData.session?.access_token;
      if (accessToken) {
        const guardRes = await fetch("/api/auth", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${accessToken}`,
          },
          body: JSON.stringify({ action: "mfa-verify-check" }),
        });
        if (guardRes.status === 429) {
          const guardJson = (await guardRes.json().catch(() => ({}))) as {
            error?: string;
            retryAfterSeconds?: number;
          };
          const mins = guardJson.retryAfterSeconds ? Math.ceil(guardJson.retryAfterSeconds / 60) : null;
          throw new Error(
            (guardJson.error || "Too many verification attempts. Please try again later.") +
              (mins ? ` Try again in ${mins} minute${mins === 1 ? "" : "s"}.` : ""),
          );
        }
      }

      const challengeRes = await supabase.auth.mfa.challenge({ factorId });
      if (challengeRes.error || !challengeRes.data) {
        throw new Error(challengeRes.error?.message ?? "Could not start verification challenge.");
      }
      const verifyRes = await supabase.auth.mfa.verify({
        factorId,
        challengeId: challengeRes.data.id,
        code: cleanCode,
      });
      if (verifyRes.error) {
        if (accessToken) {
          void fetch("/api/auth", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${accessToken}`,
            },
            body: JSON.stringify({ action: "mfa-verify-check", failed: true }),
          }).catch(() => {});
        }
        throw new Error(verifyRes.error.message || "Invalid verification code.");
      }
      // Refresh session so the newly elevated AAL2 JWT is sent on subsequent server function calls
      await supabase.auth.refreshSession();
      toast.success("Admin two-factor verification complete.");
      await onVerified();
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Verification failed.";
      setError(msg);
      toast.error(msg);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto my-10 max-w-md rounded-2xl border border-border bg-surface p-6 shadow-lg">
      <div className="mb-4 flex items-center gap-3">
        <div className="flex size-10 items-center justify-center rounded-xl bg-primary/15 text-primary">
          {mode === "challenge" ? <KeyRound className="size-5" /> : <ShieldCheck className="size-5" />}
        </div>
        <div>
          <h2 className="text-xl font-semibold">{title}</h2>
          <p className="text-xs text-muted-foreground">
            {description ??
              (mode === "challenge"
                ? "Enter the 6-digit code from your authenticator app to unlock admin access."
                : "Scan the QR code with Google Authenticator, 1Password, or Authy, then enter the 6-digit code.")}
          </p>
        </div>
      </div>

      {mode === "enroll" && qrCode && (
        <div className="mb-4 flex flex-col items-center gap-3 rounded-xl border border-border bg-background p-4">
          <img src={qrCode} alt="Admin Authenticator QR code" className="size-44 rounded-lg bg-white p-2" />
          {secret && (
            <div className="w-full text-center">
              <p className="text-[11px] uppercase tracking-wider text-muted-foreground">Manual setup key</p>
              <p className="mt-1 select-all break-all font-mono text-xs text-foreground">{secret}</p>
            </div>
          )}
        </div>
      )}

      <form onSubmit={handleVerify} className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="admin-mfa-code">6-digit authentication code</Label>
          <Input
            id="admin-mfa-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="000000"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, ""))}
            className="h-11 bg-background text-center font-mono text-lg tracking-[0.35em]"
          />
        </div>
        {error && <p className="text-xs text-destructive">{error}</p>}
        <Button type="submit" variant="hero" className="w-full" disabled={busy || !factorId}>
          {busy ? "Verifying…" : mode === "enroll" ? "Enable 2FA & Continue" : "Verify & Continue"}
        </Button>
      </form>
    </div>
  );
}

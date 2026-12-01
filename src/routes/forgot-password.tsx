import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { AuthShell } from "@/components/ms/AuthShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export const Route = createFileRoute("/forgot-password")({
  head: () => ({
    meta: [
      { title: "Forgot Password — MovieStream" },
      { name: "description", content: "Reset your MovieStream password." },
      { property: "og:title", content: "Forgot Password — MovieStream" },
      { property: "og:description", content: "Reset your MovieStream password." },
    ],
  }),
  component: Forgot,
});

function Forgot() {
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [rateLimitError, setRateLimitError] = useState<string | null>(null);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get("email") ?? "").trim().toLowerCase();
    if (!email || !email.includes("@")) {
      toast.error("Enter a valid email address");
      return;
    }
    setBusy(true);
    setRateLimitError(null);
    try {
      const res = await fetch("/api/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "forgot-password", email }),
      });
      if (res.status === 429) {
        const json = (await res.json().catch(() => ({}))) as {
          error?: string;
          retryAfterSeconds?: number;
        };
        const waitMin = json.retryAfterSeconds ? Math.ceil(json.retryAfterSeconds / 60) : null;
        const msg =
          json.error ||
          "Too many password reset requests. Please try again later.";
        const fullMsg = waitMin ? `${msg} Try again in about ${waitMin} minute${waitMin === 1 ? "" : "s"}.` : msg;
        setRateLimitError(fullMsg);
        toast.error(fullMsg);
        return;
      }
      setSent(true);
    } catch {
      // Suppress provider errors to prevent account enumeration
      setSent(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell>
      {sent ? (
        <div className="space-y-3 text-center">
          <h1 className="text-4xl">Check your email</h1>
          <p className="text-muted-foreground">If an account exists for that address, a reset link is on its way.</p>
          <Link to="/auth" className="text-sm text-primary hover:underline">Back to login</Link>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4" suppressHydrationWarning>
          <h1 className="text-center text-4xl">Forgot password</h1>
          <p className="text-center text-sm text-muted-foreground">Enter your email and we'll send you a reset link.</p>
          {rateLimitError && (
            <div role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
              {rateLimitError}
            </div>
          )}
          <div className="space-y-1.5"><Label htmlFor="email">Email address</Label><Input id="email" name="email" type="email" required className="h-11 bg-background" /></div>
          <Button type="submit" variant="hero" size="xl" className="w-full" disabled={busy}>
            {busy ? "Sending…" : "Send reset link"}
          </Button>
          <p className="text-center text-sm"><Link to="/auth" className="text-muted-foreground hover:text-foreground">Back to login</Link></p>
        </form>
      )}
    </AuthShell>
  );
}

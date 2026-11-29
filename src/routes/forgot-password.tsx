import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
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
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get("email") ?? "").trim().toLowerCase();
    if (!email || !email.includes("@")) {
      toast.error("Enter a valid email address");
      return;
    }
    setBusy(true);
    try {
      await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/reset-password`,
      });
    } catch {
      // Suppress provider errors to prevent account enumeration
    } finally {
      setBusy(false);
    }
    setSent(true);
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
          <div className="space-y-1.5"><Label htmlFor="email">Email address</Label><Input id="email" name="email" type="email" required className="h-11 bg-background" /></div>
          <Button type="submit" variant="hero" size="xl" className="w-full" disabled={busy}>Send reset link</Button>
          <p className="text-center text-sm"><Link to="/auth" className="text-muted-foreground hover:text-foreground">Back to login</Link></p>
        </form>
      )}
    </AuthShell>
  );
}

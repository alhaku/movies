import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { AuthShell } from "@/components/ms/AuthShell";
import { PasswordInput } from "@/components/ms/PasswordInput";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";

export const Route = createFileRoute("/reset-password")({
  head: () => ({
    meta: [
      { title: "Set a New Password — MovieStream" },
      { name: "description", content: "Choose a new password for your MovieStream account." },
      { property: "og:title", content: "Set a New Password — MovieStream" },
      { property: "og:description", content: "Choose a new password." },
    ],
  }),
  component: Reset,
});

function Reset() {
  const navigate = useNavigate();
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const isRecovery = window.location.hash.includes("type=recovery");
    const { data } = supabase.auth.onAuthStateChange((ev) => { if (ev === "PASSWORD_RECOVERY" || ev === "SIGNED_IN") setReady(true); });
    supabase.auth.getSession().then(({ data: s }) => { if (s.session || isRecovery) setReady(true); });
    return () => data.subscription.unsubscribe();
  }, []);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const password = String(f.get("password"));
    if (password.length < 8) { toast.error("Password must be at least 8 characters"); return; }
    if (password !== String(f.get("confirm"))) { toast.error("Passwords don't match"); return; }
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (error) { toast.error(error.message); return; }
    toast.success("Password updated");
    navigate({ to: "/account" });
  }
  return (
    <AuthShell>
      <form onSubmit={submit} className="space-y-4">
        <h1 className="text-center text-4xl">New password</h1>
        {!ready && <p className="text-center text-sm text-muted-foreground">Open this page from the link in your reset email.</p>}
        <div className="space-y-1.5"><Label htmlFor="p">New password</Label><PasswordInput id="p" name="password" required minLength={8} /></div>
        <div className="space-y-1.5"><Label htmlFor="c">Confirm password</Label><PasswordInput id="c" name="confirm" required minLength={8} /></div>
        <Button type="submit" variant="hero" size="xl" className="w-full" disabled={!ready || busy}>Update password</Button>
      </form>
    </AuthShell>
  );
}

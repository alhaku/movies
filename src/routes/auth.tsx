import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { AuthShell } from "@/components/ms/AuthShell";
import { PasswordInput } from "@/components/ms/PasswordInput";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/hooks/use-auth";
import { normaliseUgPhone } from "@/lib/subscription-rules";

function safeRedirect(r: unknown) {
  if (typeof r !== "string") return undefined;
  try {
    const u = new URL(r, "http://x");
    if (r.startsWith("//") || (u.origin !== "http://x" && !r.startsWith("/"))) return undefined;
    return u.pathname + u.search;
  } catch { return undefined; }
}

export const Route = createFileRoute("/auth")({
  validateSearch: (s: Record<string, unknown>): { redirect?: string | undefined; mode?: string | undefined } => ({
    redirect: safeRedirect(s["redirect"]),
    mode: s["mode"] === "register" ? "register" : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Login or Register — MovieStream" },
      { name: "description", content: "Sign in to MovieStream or create your free account to start watching." },
      { property: "og:title", content: "Login or Register — MovieStream" },
      { property: "og:description", content: "Sign in or create your MovieStream account." },
    ],
  }),
  component: AuthPage,
});

function AuthPage() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const { user, loading } = useAuth();
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const dest = search.redirect ?? "/";

  useEffect(() => {
    if (!loading && user) navigate({ to: dest, replace: true });
  }, [user, loading, dest, navigate]);

  async function onLogin(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    const { error } = await supabase.auth.signInWithPassword({ email: String(f.get("email")), password: String(f.get("password")) });
    setBusy(false);
    if (error) { toast.error(error.message === "Invalid login credentials" ? "Wrong email or password" : error.message); return; }
    toast.success("Welcome back!");
  }

  async function onRegister(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const full_name = String(f.get("name")).trim();
    const email = String(f.get("email")).trim();
    const phone = normaliseUgPhone(String(f.get("phone")));
    const password = String(f.get("password"));
    const fail = (m: string) => { toast.error(m); };
    if (full_name.length < 2) return fail("Please enter your full name");
    if (!phone) return fail("Enter a valid Ugandan phone number, e.g. 0772 123456");
    if (password.length < 8) return fail("Password must be at least 8 characters");
    if (password !== String(f.get("confirm"))) return fail("Passwords don't match");
    setBusy(true);
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: { emailRedirectTo: window.location.origin + dest, data: { full_name, phone } },
    });
    setBusy(false);
    if (error) return fail(error.message);
    if (!data.session) setSentTo(email);
  }

  if (sentTo)
    return (
      <AuthShell>
        <div className="space-y-3 text-center">
          <h1 className="text-4xl">Check your email</h1>
          <p className="text-muted-foreground">We sent a confirmation link to <span className="text-foreground">{sentTo}</span>. Click it to activate your account.</p>
          <Button variant="ghost" onClick={() => setSentTo(null)}>Back to login</Button>
        </div>
      </AuthShell>
    );

  return (
    <AuthShell>
      <Tabs defaultValue={search.mode === "register" ? "register" : "login"}>
        <TabsList className="mb-6 grid w-full grid-cols-2">
          <TabsTrigger value="login">Login</TabsTrigger>
          <TabsTrigger value="register">Register</TabsTrigger>
        </TabsList>
        <TabsContent value="login">
          <form onSubmit={onLogin} className="space-y-4">
            <div className="space-y-1.5"><Label htmlFor="l-email">Email address</Label><Input id="l-email" name="email" type="email" required autoComplete="email" className="h-11 bg-background" /></div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="l-pass">Password</Label>
                <Link to="/forgot-password" className="text-xs text-primary hover:underline">Forgot password?</Link>
              </div>
              <PasswordInput id="l-pass" name="password" required autoComplete="current-password" />
            </div>
            <Button type="submit" variant="hero" size="xl" className="w-full" disabled={busy}>{busy ? "Signing in…" : "Login"}</Button>
          </form>
        </TabsContent>
        <TabsContent value="register">
          <form onSubmit={onRegister} className="space-y-4">
            <div className="space-y-1.5"><Label htmlFor="r-name">Full name</Label><Input id="r-name" name="name" required autoComplete="name" className="h-11 bg-background" /></div>
            <div className="space-y-1.5"><Label htmlFor="r-email">Email address</Label><Input id="r-email" name="email" type="email" required autoComplete="email" className="h-11 bg-background" /></div>
            <div className="space-y-1.5"><Label htmlFor="r-phone">Phone number</Label><Input id="r-phone" name="phone" type="tel" required placeholder="0772 123456" autoComplete="tel" className="h-11 bg-background" /></div>
            <div className="space-y-1.5"><Label htmlFor="r-pass">Password</Label><PasswordInput id="r-pass" name="password" required minLength={8} autoComplete="new-password" /></div>
            <div className="space-y-1.5"><Label htmlFor="r-confirm">Confirm password</Label><PasswordInput id="r-confirm" name="confirm" required minLength={8} autoComplete="new-password" /></div>
            <Button type="submit" variant="hero" size="xl" className="w-full" disabled={busy}>{busy ? "Creating account…" : "Create account"}</Button>
          </form>
        </TabsContent>
      </Tabs>
    </AuthShell>
  );
}

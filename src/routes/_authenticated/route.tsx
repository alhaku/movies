import {
  createFileRoute,
  Link,
  Outlet,
  redirect,
  useRouter,
  type ErrorComponentProps,
} from "@tanstack/react-router";
import { Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  buildAuthRedirectSearch,
  sanitizeAuthRedirect,
  savePendingAuthIntent,
  verifyAuthenticatedSession,
} from "@/lib/auth-guard";

function AuthGuardPending() {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex min-h-[100dvh] flex-col items-center justify-center gap-4 bg-background px-4 text-center"
    >
      <Loader2 className="size-8 animate-spin text-primary" />
      <div className="space-y-1">
        <p className="text-sm font-medium text-foreground">Checking your session…</p>
        <p className="text-xs text-muted-foreground">Redirecting you right away</p>
      </div>
      <Link to="/" className="mt-2 text-xs text-muted-foreground underline hover:text-foreground">
        Back to home
      </Link>
    </div>
  );
}

function AuthGuardError({ reset }: ErrorComponentProps) {
  const router = useRouter();
  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-4 bg-background px-4 text-center">
      <h1 className="font-display text-3xl text-foreground">Session check interrupted</h1>
      <p className="max-w-md text-sm text-muted-foreground">
        We couldn&apos;t verify your sign-in status right now. Please try again or sign in.
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        <Button
          type="button"
          variant="hero"
          onClick={() => {
            router.invalidate();
            reset();
          }}
        >
          <RefreshCw className="size-4" /> Try again
        </Button>
        <Button asChild variant="secondary">
          <Link to="/auth">Go to Login</Link>
        </Button>
        <Button asChild variant="ghost">
          <Link to="/">Back to Home</Link>
        </Button>
      </div>
    </div>
  );
}

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async ({ location }) => {
    // Centralized, deduplicated, timeout-bounded session check.
    // Never calls getUser() or signOut() for guests with no session, eliminating Watch Now freezes.
    const result = await verifyAuthenticatedSession();
    if (!result.authenticated) {
      const target = sanitizeAuthRedirect(location.href) ?? "/";
      savePendingAuthIntent({ redirect: target });
      throw redirect({
        to: "/auth",
        search: buildAuthRedirectSearch({ redirect: target }),
        replace: true,
      });
    }
    return { userId: result.userId };
  },
  pendingComponent: AuthGuardPending,
  errorComponent: AuthGuardError,
  component: () => <Outlet />,
});

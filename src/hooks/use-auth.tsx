import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Session, User } from "@supabase/supabase-js";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { verifyDeviceSessionFn } from "@/lib/devices.functions";
import { claimReferralAtSignupFn } from "@/lib/referrals.functions";
import {
  getSafeSessionSnapshot,
  isSessionUsable,
  verifyAuthenticatedSession,
} from "@/lib/auth-guard";
import {
  getOrCreateWebDeviceId,
  readPendingReferralCode,
  savePendingReferralCode,
} from "@/lib/web-device-id";

export type AuthStatus = "loading" | "authenticated" | "unauthenticated";

type AuthCtx = {
  session: Session | null;
  user: User | null;
  loading: boolean;
  status: AuthStatus;
  error: string | null;
  isAdmin: boolean;
  refreshAuth: () => Promise<boolean>;
};

const Ctx = createContext<AuthCtx>({
  session: null,
  user: null,
  loading: true,
  status: "loading",
  error: null,
  isAdmin: false,
  refreshAuth: async () => false,
});

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const verifyDeviceFn = useServerFn(verifyDeviceSessionFn);
  const claimRefFn = useServerFn(claimReferralAtSignupFn);
  const lastVerifiedUserRef = useRef<string | null>(null);

  const refreshAuth = useCallback(async (): Promise<boolean> => {
    try {
      const result = await verifyAuthenticatedSession();
      if (result.authenticated) {
        setSession(result.session);
        setError(null);
        setLoading(false);
        return true;
      }
      setSession(null);
      setError(null);
      setLoading(false);
      return false;
    } catch {
      setSession(null);
      setError("Could not verify your session.");
      setLoading(false);
      return false;
    }
  }, []);

  useEffect(() => {
    let active = true;

    const { data: sub } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!active) return;
      if (nextSession && isSessionUsable(nextSession)) {
        setSession(nextSession);
        setError(null);
      } else if (!nextSession) {
        setSession(null);
      } else {
        // Expired session emitted from storage — verify/refresh asynchronously without exposing stale user
        setSession(null);
        void verifyAuthenticatedSession().then((res) => {
          if (!active) return;
          setSession(res.authenticated ? res.session : null);
        });
      }
      setLoading(false);
    });

    // Always resolve initial auth state within a bounded timeout so UI never stays stuck loading
    void getSafeSessionSnapshot(3500)
      .then(async (initialSession) => {
        if (!active) return;
        if (!initialSession) {
          setSession(null);
          setLoading(false);
          return;
        }
        if (isSessionUsable(initialSession)) {
          setSession(initialSession);
          setLoading(false);
          return;
        }
        // Stored session is expired — attempt a single clean refresh or silent local cleanup
        const verified = await verifyAuthenticatedSession();
        if (!active) return;
        setSession(verified.authenticated ? verified.session : null);
        setLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setSession(null);
        setLoading(false);
      });

    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, []);

  const usableSession = isSessionUsable(session) ? session : null;
  const user = usableSession?.user ?? null;
  const userId = user?.id ?? null;
  const userRef = useRef<User | null>(user);
  userRef.current = user;

  // Claim any pending referral code right after email confirmation & enforce remote device logout/block.
  useEffect(() => {
    if (!userId || typeof window === "undefined") {
      lastVerifiedUserRef.current = null;
      return;
    }

    let cancelled = false;
    const currentUser = userRef.current;

    const pendingRef = readPendingReferralCode();
    if (pendingRef) {
      savePendingReferralCode(null);
      claimRefFn({
        data: {
          referralCode: pendingRef,
          phone:
            typeof currentUser?.user_metadata?.["phone"] === "string"
              ? currentUser.user_metadata["phone"]
              : undefined,
        },
      }).catch(() => {});
    }

    // Do not auto-kick while user is actively resolving the 3-device limit screen on /auth
    if (window.location.pathname === "/auth") return;

    const checkSession = async () => {
      try {
        const deviceId = await getOrCreateWebDeviceId();
        const res = await verifyDeviceFn({ data: { deviceId } });
        if (cancelled) return;
        if (!res.valid && (res.reason === "revoked" || res.reason === "blocked")) {
          toast.error(res.message || "This device was logged out. Please sign in again.");
          await supabase.auth.signOut({ scope: "local" }).catch(() => {});
        }
      } catch {
        // ignore transient network errors
      }
    };

    if (lastVerifiedUserRef.current !== userId) {
      lastVerifiedUserRef.current = userId;
      void checkSession();
    }

    const interval = window.setInterval(checkSession, 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [userId, verifyDeviceFn, claimRefFn]);

  const { data: isAdmin = false } = useQuery({
    queryKey: ["is-admin", userId],
    enabled: !!userId,
    staleTime: 1000 * 60 * 5,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const { data } = await supabase.rpc("has_role", { _user_id: userId!, _role: "admin" });
      return !!data;
    },
  });

  const status: AuthStatus = loading
    ? "loading"
    : user
      ? "authenticated"
      : "unauthenticated";

  const value = useMemo<AuthCtx>(
    () => ({
      session: usableSession,
      user,
      loading,
      status,
      error,
      isAdmin: !!user && isAdmin,
      refreshAuth,
    }),
    [usableSession, user, loading, status, error, isAdmin, refreshAuth],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);

/** Current user's latest subscription (active or not). */
export function useSubscription() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["subscription", user?.id],
    enabled: !!user,
    staleTime: 1000 * 60 * 2,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("subscriptions")
        .select("*, subscription_plans(name, code)")
        .eq("user_id", user!.id)
        .order("expires_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) {
        const msg = (error.message ?? "").toLowerCase();
        if (
          error.code === "42P01" ||
          error.code === "PGRST205" ||
          msg.includes("schema cache") ||
          msg.includes("does not exist")
        ) {
          return null;
        }
        throw error;
      }
      return data;
    },
  });
}

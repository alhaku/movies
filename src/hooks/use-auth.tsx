import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { Session, User } from "@supabase/supabase-js";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

type AuthCtx = {
  session: Session | null;
  user: User | null;
  loading: boolean;
  isAdmin: boolean;
};

const Ctx = createContext<AuthCtx>({ session: null, user: null, loading: true, isAdmin: false });

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setLoading(false);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  const user = session?.user ?? null;
  const { data: isAdmin = false } = useQuery({
    queryKey: ["is-admin", user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data } = await supabase.rpc("has_role", { _user_id: user!.id, _role: "admin" });
      return !!data;
    },
  });

  return <Ctx.Provider value={{ session, user, loading, isAdmin: !!user && isAdmin }}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);

/** Current user's latest subscription (active or not). */
export function useSubscription() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["subscription", user?.id],
    enabled: !!user,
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
        if (error.code === "42P01" || error.code === "PGRST205" || msg.includes("schema cache") || msg.includes("does not exist")) {
          return null;
        }
        throw error;
      }
      return data;
    },
  });
}

import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async ({ location }) => {
    // Fast path (~1ms): read active local session only when unexpired.
    // Every protected server function independently verifies the Bearer JWT on the server.
    const { data: sessionData } = await supabase.auth.getSession();
    const session = sessionData.session;
    const nowSec = Math.floor(Date.now() / 1000);
    if (session?.user && (!session.expires_at || session.expires_at > nowSec + 10)) {
      return { userId: session.user.id };
    }
    const { data } = await supabase.auth.getUser();
    if (!data.user) {
      await supabase.auth.signOut().catch(() => {});
      throw redirect({ to: "/auth", search: { redirect: location.href } });
    }
    return { userId: data.user.id };
  },
  component: () => <Outlet />,
});

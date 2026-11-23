import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async ({ location }) => {
    // Fast path (~1ms): read active local session immediately instead of blocking every
    // navigation to /watch/* on a 300-1200ms live Supabase Auth network round-trip.
    // Every protected server function independently verifies the Bearer JWT on the server.
    const { data: sessionData } = await supabase.auth.getSession();
    if (sessionData.session?.user) {
      return { userId: sessionData.session.user.id };
    }
    const { data } = await supabase.auth.getUser();
    if (!data.user) throw redirect({ to: "/auth", search: { redirect: location.href } });
    return { userId: data.user.id };
  },
  component: () => <Outlet />,
});

import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/** Marks the user's current subscriptions cancelled. Access continues until expiry; repeat calls change nothing. */
export const cancelSubscription = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await supabaseAdmin.from("subscriptions")
      .update({ cancelled_at: new Date().toISOString() })
      .eq("user_id", context.userId)
      .gt("expires_at", new Date().toISOString())
      .is("cancelled_at", null);
    if (error) throw new Error("Couldn't cancel. Please try again.");
    return { ok: true };
  });

// Authenticated TanStack Start server functions for reading and updating a user's Dual API Catalogue preference.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { ContentPreference } from "./content-preference";

const SetPreferenceInput = z
  .object({
    preference: z.enum(["translated", "non_translated"]),
  })
  .strict();

export const getMyContentPreferenceFn = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ preference: ContentPreference | null }> => {
    const { getUserContentPreference } = await import("./content-preference.server");
    const preference = await getUserContentPreference(context.userId);
    return { preference };
  });

export const setMyContentPreferenceFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => SetPreferenceInput.parse(d))
  .handler(
    async ({
      context,
      data,
    }): Promise<{ ok: true; preference: ContentPreference; updatedAt: string }> => {
      const { setUserContentPreference } = await import("./content-preference.server");
      const result = await setUserContentPreference(context.userId, data.preference);
      return { ok: true, ...result };
    },
  );

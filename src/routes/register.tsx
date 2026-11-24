import { createFileRoute, redirect } from "@tanstack/react-router";
import { normalizeReferralCode } from "@/lib/referral-rules";

/**
 * Public referral registration entry route:
 * e.g. `https://moviestream.uk/register?ref=YUSY2026`
 * Captures the referral code and routes cleanly to `/auth?mode=register&ref=...`.
 */
export const Route = createFileRoute("/register")({
  validateSearch: (s: Record<string, unknown>): { ref?: string | undefined } => {
    const raw = typeof s["ref"] === "string" ? normalizeReferralCode(s["ref"]) : "";
    return { ref: raw || undefined };
  },
  beforeLoad: ({ search }) => {
    throw redirect({
      to: "/auth",
      search: {
        mode: "register",
        ...(search.ref ? { ref: search.ref } : {}),
      },
      replace: true,
    });
  },
  component: () => null,
});

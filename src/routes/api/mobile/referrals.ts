import { createFileRoute } from "@tanstack/react-router";
import {
  getMobileRequestOrigin,
  mobileJson,
  mobileOptions,
  resolveMobileBearerUser,
} from "@/lib/mobile-auth.server";
import {
  getUserReferralDashboard,
  requestReferralWithdrawalServer,
  validateReferralCodePublic,
} from "@/lib/referrals.server";

type MobileReferralPostBody = {
  action?: "withdraw" | "validate-code";
  amount?: number;
  paymentNetwork?: string;
  phoneNumber?: string;
  code?: string;
};

export const Route = createFileRoute("/api/mobile/referrals")({
  server: {
    handlers: {
      OPTIONS: async ({ request }) => mobileOptions(request),

      /** GET /api/mobile/referrals -> Authenticated user's Refer & Earn dashboard. */
      GET: async ({ request }) => {
        const authUser = await resolveMobileBearerUser(request);
        if (!authUser) {
          return mobileJson({ error: "Authentication required" }, 401, request);
        }
        try {
          const origin = getMobileRequestOrigin(request);
          const dashboard = await getUserReferralDashboard(authUser.userId, origin);
          return mobileJson(dashboard, 200, request);
        } catch (err) {
          return mobileJson(
            { error: err instanceof Error ? err.message : "Could not load referral dashboard" },
            500,
            request,
          );
        }
      },

      /** POST /api/mobile/referrals -> Submit withdrawal request or validate a referral code. */
      POST: async ({ request }) => {
        let body: MobileReferralPostBody = {};
        try {
          body = (await request.json()) as MobileReferralPostBody;
        } catch {
          return mobileJson({ error: "Invalid JSON request body" }, 400, request);
        }

        if (body.action === "validate-code") {
          const result = await validateReferralCodePublic(body.code ?? "");
          return mobileJson(result, 200, request);
        }

        const authUser = await resolveMobileBearerUser(request);
        if (!authUser) {
          return mobileJson({ error: "Authentication required" }, 401, request);
        }

        if (body.action === "withdraw") {
          try {
            const result = await requestReferralWithdrawalServer({
              userId: authUser.userId,
              amount: Number(body.amount ?? 0),
              paymentNetwork: String(body.paymentNetwork ?? ""),
              phoneNumber: String(body.phoneNumber ?? ""),
            });
            return mobileJson({ ok: true, ...result }, 200, request);
          } catch (err) {
            return mobileJson(
              { error: err instanceof Error ? err.message : "Withdrawal request failed" },
              400,
              request,
            );
          }
        }

        return mobileJson({ error: "Unsupported referral action" }, 400, request);
      },
    },
  },
});

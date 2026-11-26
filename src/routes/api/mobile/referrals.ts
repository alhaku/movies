import { createFileRoute } from "@tanstack/react-router";
import { buildStrictCorsHeaders } from "@/lib/http-security.server";
import {
  getMobileRequestOrigin,
  mobileJson,
  mobileOptions,
  resolveMobileBearerUser,
} from "@/lib/mobile-auth.server";
import {
  buildRateLimitedResponse,
  checkRateLimit,
  getClientIpAddress,
} from "@/lib/rate-limit.server";
import {
  getUserReferralDashboard,
  requestReferralWithdrawalServer,
  validateReferralCodePublic,
} from "@/lib/referrals.server";
import { MobileReferralsBodySchema, parseStrictJsonBody } from "@/lib/validation.server";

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
        } catch {
          return mobileJson({ error: "Could not load referral dashboard." }, 500, request);
        }
      },

      /** POST /api/mobile/referrals -> Submit withdrawal request or validate a referral code. */
      POST: async ({ request }) => {
        const parsed = await parseStrictJsonBody(request, MobileReferralsBodySchema);
        if (!parsed.ok) return parsed.response;
        const body = parsed.data;

        if (body.action === "validate-code") {
          const result = await validateReferralCodePublic(body.code);
          return mobileJson(result, 200, request);
        }

        const authUser = await resolveMobileBearerUser(request);
        if (!authUser) {
          return mobileJson({ error: "Authentication required" }, 401, request);
        }

        if (body.action === "withdraw") {
          const clientIp = getClientIpAddress(request);
          const rl = await checkRateLimit("referral_withdraw", `${clientIp}:${authUser.userId}`);
          if (!rl.allowed) {
            return buildRateLimitedResponse(
              rl,
              buildStrictCorsHeaders(request, ["GET", "POST", "OPTIONS"]),
              "Too many withdrawal requests. Please wait before trying again.",
            );
          }

          try {
            const result = await requestReferralWithdrawalServer({
              userId: authUser.userId,
              amount: body.amount,
              paymentNetwork: body.paymentNetwork,
              phoneNumber: body.phoneNumber,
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

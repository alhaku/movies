import { createFileRoute } from "@tanstack/react-router";
import { verifyActiveSubscription } from "@/lib/access.server";
import {
  mobileJson,
  mobileOptions,
  resolveMobileBearerUser,
  verifyMobileDeviceHeader,
} from "@/lib/mobile-auth.server";
import {
  getAxisSportsEvent,
  getAxisSportsLeagues,
  getAxisSportsLiveAll,
  getAxisSportsMedia,
  getAxisSportsSchedule,
  type AxisSportsMatch,
} from "@/lib/yocinema-axis.server";

/**
 * Strips any liveStream.url from list responses (per guide: list endpoints never expose live URLs;
 * only GET /api/sports/events/:id returns liveStream.url).
 */
function stripListLiveUrl(match: AxisSportsMatch): AxisSportsMatch {
  return {
    ...match,
    liveStream: {
      available: Boolean(match.liveStream?.available),
      ...(match.liveStream?.format ? { format: match.liveStream.format } : {}),
      url: null,
    },
  };
}

function parseBoundedInt(raw: string | null, fallback: number, min: number, max: number): number {
  const n = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function sanitizeParam(raw: string | null, maxLen = 64): string | undefined {
  const trimmed = (raw ?? "").trim();
  if (!trimmed || trimmed.length > maxLen) return undefined;
  if (!/^[a-zA-Z0-9._:-]+$/.test(trimmed)) return undefined;
  return trimmed;
}

function sanitizeDateParam(raw: string | null): string | undefined {
  const trimmed = (raw ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return undefined;
  return trimmed;
}

export const Route = createFileRoute("/api/mobile/sports")({
  server: {
    handlers: {
      OPTIONS: async ({ request }) => mobileOptions(request),

      /**
       * GET /api/mobile/sports — Secure MovieStream gateway for Android Mobile & TV Sports.
       * Keeps upstream API key strictly server-side while delivering:
       *  - action=feed (default): leagues + live (all pages) + fixtures (status == scheduled) + replays + highlights
       *  - action=leagues | live | schedule | media
       *  - action=event&id=<matchId>[&live=1&refresh=1]: single match details + liveStream.url for active members
       */
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const action = (url.searchParams.get("action") ?? "feed").trim().toLowerCase();
        const leagueId = sanitizeParam(url.searchParams.get("leagueId"));
        const sport = sanitizeParam(url.searchParams.get("sport"));
        const date = sanitizeDateParam(url.searchParams.get("date"));
        const from = sanitizeDateParam(url.searchParams.get("from"));
        const to = sanitizeDateParam(url.searchParams.get("to"));
        const cursor = sanitizeParam(url.searchParams.get("cursor"), 128);
        const days = parseBoundedInt(url.searchParams.get("days"), 3, 1, 14);
        const limit = parseBoundedInt(url.searchParams.get("limit"), 40, 1, 100);

        try {
          if (action === "leagues") {
            const leagues = await getAxisSportsLeagues();
            return mobileJson({ ok: true, leagues }, 200, request);
          }

          if (action === "live") {
            const live = (await getAxisSportsLiveAll({ leagueId, sport })).map(stripListLiveUrl);
            return mobileJson({ ok: true, items: live, count: live.length }, 200, request);
          }

          if (action === "schedule") {
            const items = (
              await getAxisSportsSchedule({
                leagueId,
                sport,
                date,
                from,
                to,
                cursor,
                limit: parseBoundedInt(url.searchParams.get("limit"), 60, 1, 100),
              })
            ).map(stripListLiveUrl);
            return mobileJson({ ok: true, items, count: items.length }, 200, request);
          }

          if (action === "media") {
            const mediaItems = (await getAxisSportsMedia({ days, limit })).map(stripListLiveUrl);
            const replays = mediaItems.filter(
              (m) => m.status === "finished" && m.replay.length > 0,
            );
            const replayIds = new Set(replays.map((m) => m.id));
            const highlights = mediaItems.filter(
              (m) => m.highlights.length > 0 && !replayIds.has(m.id),
            );
            return mobileJson(
              { ok: true, items: mediaItems, replays, highlights, count: mediaItems.length },
              200,
              request,
            );
          }

          if (action === "event") {
            const matchId = sanitizeParam(url.searchParams.get("id"), 96);
            if (!matchId) {
              return mobileJson({ ok: false, error: "Match id is required." }, 400, request);
            }
            const wantsLiveStream = url.searchParams.get("live") === "1";
            const forceRefresh = url.searchParams.get("refresh") === "1";

            // Verify member entitlement before exposing a live relay stream URL
            let canReceiveLiveUrl = false;
            if (wantsLiveStream) {
              const authUser = await resolveMobileBearerUser(request);
              if (!authUser) {
                return mobileJson({ ok: false, error: "Authentication required" }, 401, request);
              }
              const deviceDenied = await verifyMobileDeviceHeader(request, authUser.userId);
              if (deviceDenied) return deviceDenied;

              const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
              const access = await verifyActiveSubscription(supabaseAdmin, authUser.userId);
              if (!access.hasUnlimitedAccess) {
                const isPromoExpired = access.reason === "promo-expired";
                return mobileJson(
                  {
                    ok: false,
                    reason: isPromoExpired ? "promo-expired" : "premium-required",
                    message: isPromoExpired
                      ? "Your promotional access has expired. Subscribe to watch live sports."
                      : "Subscribe to watch live sports streams.",
                  },
                  402,
                  request,
                );
              }
              canReceiveLiveUrl = true;
            }

            const event = await getAxisSportsEvent(matchId, {
              forceRefresh,
              liveRefresh: wantsLiveStream,
            });
            if (!event) {
              return mobileJson({ ok: false, error: "Match not found." }, 404, request);
            }

            return mobileJson(
              {
                ok: true,
                item: canReceiveLiveUrl ? event : stripListLiveUrl(event),
                refreshIntervalSec: 30,
              },
              200,
              request,
            );
          }

          // Default: action=feed — 3 parallel requests + leagues (per official app flow)
          const [leagues, liveRaw, scheduleRaw, mediaRaw] = await Promise.all([
            getAxisSportsLeagues().catch(() => []),
            getAxisSportsLiveAll({ leagueId, sport }).catch(() => []),
            getAxisSportsSchedule({ leagueId, sport, limit: 60 }).catch(() => []),
            getAxisSportsMedia({ days, limit: 40 }).catch(() => []),
          ]);

          const live = liveRaw.map(stripListLiveUrl);
          const fixtures = scheduleRaw
            .filter((m) => m.status === "scheduled")
            .sort((a, b) => new Date(a.startTime).getTime() - new Date(b.startTime).getTime())
            .map(stripListLiveUrl);

          const mediaFiltered = leagueId
            ? mediaRaw.filter((m) => m.leagueId === leagueId)
            : mediaRaw;
          const replays = mediaFiltered
            .filter((m) => m.status === "finished" && m.replay.length > 0)
            .map(stripListLiveUrl);
          const replayIds = new Set(replays.map((m) => m.id));
          const highlights = mediaFiltered
            .filter((m) => m.highlights.length > 0 && !replayIds.has(m.id))
            .map(stripListLiveUrl);

          return mobileJson(
            {
              ok: true,
              leagues,
              live,
              fixtures,
              replays,
              highlights,
              pollIntervalSec: live.length > 0 ? 30 : 0,
            },
            200,
            request,
          );
        } catch {
          return mobileJson(
            { ok: false, error: "Sports feed is temporarily unavailable. Please try again." },
            502,
            request,
          );
        }
      },
    },
  },
});

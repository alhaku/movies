// Server-only download authorization, ticket signing, and media source resolution.
// SECURITY: Always re-verifies active premium access on the server and never exposes provider API keys.
import crypto from "node:crypto";
import { verifyActiveSubscription } from "./access.server";
import { isAbortError } from "./error-capture";
import {
  buildDownloadUrl,
  buildEpisodeDownloadUrl,
  buildEpisodePlayUrl,
  buildPlayUrl,
  fetchYocinemaAsset,
  yocinemaConfigured,
} from "./yocinema.server";

type Admin = (typeof import("@/integrations/supabase/client.server"))["supabaseAdmin"];

export type DownloadTarget = { movieId: string } | { episodeId: string };

export type DownloadTicketPayload = {
  userId: string;
  movieId?: string;
  episodeId?: string;
  filename: string;
  exp: number;
};

export type ResolvedDownloadSource =
  | {
      ok: true;
      provider: "yocinema" | "storage" | "bunny" | "direct";
      filename: string;
      sizeBytes: number | null;
      upstreamUrl: string;
      canDirectRedirect: boolean;
      requiresYocinemaKey: boolean;
      contentType: string;
    }
  | {
      ok: false;
      reason: "premium-required" | "not-available" | "source-unavailable";
      message?: string;
    };

function getDownloadTicketSecret(): string {
  return (
    process.env["DOWNLOAD_TICKET_SECRET"] ||
    process.env["YOCINEMA_TICKET_SECRET"] ||
    process.env["YOCINEMA_API_KEY"] ||
    process.env["SUPABASE_SERVICE_ROLE_KEY"] ||
    "moviestream-download-ticket"
  );
}

export function signDownloadTicket(payload: DownloadTicketPayload): string {
  const data = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto
    .createHmac("sha256", getDownloadTicketSecret())
    .update(data)
    .digest("base64url");
  return `${data}.${sig}`;
}

export function verifyDownloadTicket(ticket: string): DownloadTicketPayload | null {
  const parts = ticket.split(".");
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  if (!data || !sig) return null;
  const expected = crypto
    .createHmac("sha256", getDownloadTicketSecret())
    .update(data)
    .digest("base64url");
  try {
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const parsed = JSON.parse(Buffer.from(data, "base64url").toString("utf8")) as DownloadTicketPayload;
    if (
      !parsed?.userId ||
      (!parsed.movieId && !parsed.episodeId) ||
      !parsed.exp ||
      parsed.exp < Math.floor(Date.now() / 1000)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function sanitizeDownloadFilename(raw?: string | null, fallback = "moviestream-video"): string {
  const cleaned = (raw ?? "")
    .replace(/[\r\n\t\0]/g, " ")
    .replace(/[\\/:*?"<>|]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  const base = cleaned || fallback;
  return /\.(mp4|mkv|webm|mov)$/i.test(base) ? base : `${base}.mp4`;
}

export function buildContentDisposition(filename: string): string {
  const safeAscii = filename.replace(/[^\x20-\x7E]/g, "_").replace(/"/g, "'");
  return `attachment; filename="${safeAscii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

export function parseTotalBytesFromHeaders(headers: Headers): number | null {
  const range = headers.get("content-range");
  if (range) {
    const m = /\/(\d+)\s*$/i.exec(range);
    if (m?.[1]) {
      const total = Number(m[1]);
      if (Number.isFinite(total) && total > 0) return total;
    }
  }
  const len = Number(headers.get("content-length") ?? "0");
  if (Number.isFinite(len) && len > 0) return len;
  return null;
}

function isVideoLikeContentType(contentType: string | null): boolean {
  if (!contentType) return true;
  const ct = contentType.toLowerCase();
  if (
    ct.includes("application/json") ||
    ct.includes("application/xml") ||
    ct.includes("text/xml") ||
    ct.includes("text/html") ||
    ct.includes("text/plain")
  ) {
    return false;
  }
  return true;
}

async function probeYocinemaCandidate(
  candidateUrl: string,
  signal?: AbortSignal,
): Promise<{
  ok: boolean;
  finalUrl: string;
  canDirectRedirect: boolean;
  requiresYocinemaKey: boolean;
  sizeBytes: number | null;
  contentType: string;
}> {
  const timeoutSignal = AbortSignal.timeout(8000);
  const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

  // Step 1: Call YOCINEMA API with X-API-Key (redirect: manual so key is never sent to CDN).
  const first = await fetchYocinemaApiHop(candidateUrl, combinedSignal);
  if (first.status >= 300 && first.status < 400) {
    const loc = first.headers.get("location");
    await first.body?.cancel().catch(() => {});
    if (!loc) {
      return {
        ok: false,
        finalUrl: candidateUrl,
        canDirectRedirect: false,
        requiresYocinemaKey: true,
        sizeBytes: null,
        contentType: "video/mp4",
      };
    }
    const resolved = new URL(loc, candidateUrl).toString();
    const second = await fetch(resolved, {
      headers: { Range: "bytes=0-0" },
      redirect: "follow",
      signal: combinedSignal,
    });
    const ct = second.headers.get("content-type") || "video/mp4";
    const cd = second.headers.get("content-disposition") || "";
    const ok = (second.ok || second.status === 206) && isVideoLikeContentType(ct);
    const sizeBytes = ok ? parseTotalBytesFromHeaders(second.headers) : null;
    await second.body?.cancel().catch(() => {});
    return {
      ok,
      finalUrl: resolved,
      canDirectRedirect: ok && /\battachment\b/i.test(cd),
      requiresYocinemaKey: false,
      sizeBytes,
      contentType: ct,
    };
  }

  const ct = first.headers.get("content-type") || "video/mp4";
  const ok = (first.ok || first.status === 206) && isVideoLikeContentType(ct);
  const sizeBytes = ok ? parseTotalBytesFromHeaders(first.headers) : null;
  await first.body?.cancel().catch(() => {});
  return {
    ok,
    finalUrl: candidateUrl,
    canDirectRedirect: false,
    requiresYocinemaKey: true,
    sizeBytes,
    contentType: ct,
  };
}

async function fetchYocinemaApiHop(url: string, signal?: AbortSignal): Promise<Response> {
  // Reuse fetchYocinemaAsset? No, we want manual redirect here so we can inspect the CDN redirect URL.
  // Read key via yocinemaConfigured + fetchYocinemaAsset fallback; avoid duplicating key logic by
  // reading YOCINEMA_API_KEY only when calling the YOCINEMA origin.
  const { getYocinemaApiKeyForServer } = await import("./yocinema.server");
  const apiKey = getYocinemaApiKeyForServer();
  const headers: Record<string, string> = { Range: "bytes=0-0" };
  if (apiKey) headers["X-API-Key"] = apiKey;
  return fetch(url, {
    headers,
    redirect: "manual",
    ...(signal ? { signal } : {}),
  });
}

export async function resolveDownloadSource(
  admin: Admin,
  userId: string,
  target: DownloadTarget,
  options: { probeUpstream?: boolean; signal?: AbortSignal } = {},
): Promise<ResolvedDownloadSource> {
  const { probeUpstream = true, signal } = options;

  const access = await verifyActiveSubscription(admin, userId);
  if (!access.hasUnlimitedAccess) {
    return { ok: false, reason: "premium-required" };
  }

  const q = admin.from("media_sources").select("*");
  const { data: src } = await (
    "movieId" in target ? q.eq("movie_id", target.movieId) : q.eq("episode_id", target.episodeId)
  ).maybeSingle();

  let filename = "moviestream-video.mp4";
  let yocinemaId = src?.yocinema_movie_id ?? null;
  let yocinemaSeason = src?.yocinema_season ?? null;
  let yocinemaEpisode = src?.yocinema_episode ?? null;

  if ("movieId" in target) {
    const { data: m } = await admin
      .from("movies")
      .select("title, slug, yocinema_id")
      .eq("id", target.movieId)
      .maybeSingle();
    if (m) {
      filename = sanitizeDownloadFilename(m.title || m.slug, "moviestream-movie");
      if (!yocinemaId && m.yocinema_id) yocinemaId = m.yocinema_id;
    }
  } else {
    const { data: ep } = await admin
      .from("episodes")
      .select("title, season_number, episode_number, series_id")
      .eq("id", target.episodeId)
      .maybeSingle();
    if (ep) {
      const sNum = ep.season_number ?? yocinemaSeason ?? 1;
      const eNum = ep.episode_number ?? yocinemaEpisode ?? 1;
      const pad = (n: number) => String(n).padStart(2, "0");
      let seriesTitle = "";
      if (ep.series_id) {
        const { data: s } = await admin
          .from("series")
          .select("title, slug, yocinema_id")
          .eq("id", ep.series_id)
          .maybeSingle();
        if (s) {
          seriesTitle = s.title || s.slug || "";
          if (!yocinemaId && s.yocinema_id) yocinemaId = s.yocinema_id;
        }
      }
      if (yocinemaSeason == null) yocinemaSeason = sNum;
      if (yocinemaEpisode == null) yocinemaEpisode = eNum;
      const rawName = seriesTitle
        ? `${seriesTitle} S${pad(sNum)}E${pad(eNum)}`
        : ep.title
          ? `${ep.title} S${pad(sNum)}E${pad(eNum)}`
          : `episode-s${pad(sNum)}e${pad(eNum)}`;
      filename = sanitizeDownloadFilename(rawName, `episode-s${pad(sNum)}e${pad(eNum)}`);
    } else if (yocinemaSeason != null && yocinemaEpisode != null) {
      filename = sanitizeDownloadFilename(`episode-s${yocinemaSeason}e${yocinemaEpisode}`);
    }
  }

  // 1. YOCINEMA source
  if (yocinemaId && yocinemaConfigured()) {
    const isEpisode = yocinemaSeason != null && yocinemaEpisode != null;
    const candidates = isEpisode
      ? [
          buildEpisodeDownloadUrl(yocinemaId, yocinemaSeason!, yocinemaEpisode!, "translated"),
          buildEpisodeDownloadUrl(yocinemaId, yocinemaSeason!, yocinemaEpisode!, "original"),
          buildEpisodePlayUrl(yocinemaId, yocinemaSeason!, yocinemaEpisode!, "translated"),
          buildEpisodePlayUrl(yocinemaId, yocinemaSeason!, yocinemaEpisode!, "original"),
        ]
      : [
          buildDownloadUrl(yocinemaId, "translated"),
          buildDownloadUrl(yocinemaId, "original"),
          buildPlayUrl(yocinemaId, "translated"),
          buildPlayUrl(yocinemaId, "original"),
        ];

    if (!probeUpstream) {
      return {
        ok: true,
        provider: "yocinema",
        filename,
        sizeBytes: null,
        upstreamUrl: candidates[0]!,
        canDirectRedirect: false,
        requiresYocinemaKey: true,
        contentType: "video/mp4",
      };
    }

    for (const candidate of candidates) {
      try {
        const probe = await probeYocinemaCandidate(candidate, signal);
        if (probe.ok) {
          return {
            ok: true,
            provider: "yocinema",
            filename,
            sizeBytes: probe.sizeBytes,
            upstreamUrl: probe.finalUrl,
            canDirectRedirect: probe.canDirectRedirect,
            requiresYocinemaKey: probe.requiresYocinemaKey,
            contentType: probe.contentType,
          };
        }
      } catch (err) {
        if (isAbortError(err)) throw err;
        // Try next candidate
      }
    }

    // If YOCINEMA failed and there is no secondary local/storage/bunny source, report clearly
    if (!src?.video_path && !src?.bunny_video_id && (!src?.video_url || /\.m3u8($|\?)/i.test(src.video_url))) {
      return {
        ok: false,
        reason: "source-unavailable",
        message: "The video file for this title is currently unavailable from the media server.",
      };
    }
  }

  // 2. Supabase Storage uploaded file
  if (src?.video_path) {
    const { data: signed } = await admin.storage
      .from("videos")
      .createSignedUrl(src.video_path, 60 * 10, { download: filename });
    if (signed?.signedUrl) {
      return {
        ok: true,
        provider: "storage",
        filename,
        sizeBytes: null,
        upstreamUrl: signed.signedUrl,
        canDirectRedirect: true,
        requiresYocinemaKey: false,
        contentType: "video/mp4",
      };
    }
  }

  // 3. Bunny Stream MP4 fallback
  const cdn = process.env["BUNNY_STREAM_CDN_HOSTNAME"]?.replace(/^https?:\/\//, "").replace(/\/$/, "");
  if (src?.bunny_video_id && cdn) {
    const bunnyCandidates = [
      `https://${cdn}/${src.bunny_video_id}/play_720p.mp4`,
      `https://${cdn}/${src.bunny_video_id}/play_480p.mp4`,
      `https://${cdn}/${src.bunny_video_id}/play_360p.mp4`,
    ];
    if (!probeUpstream) {
      return {
        ok: true,
        provider: "bunny",
        filename,
        sizeBytes: null,
        upstreamUrl: bunnyCandidates[0]!,
        canDirectRedirect: false,
        requiresYocinemaKey: false,
        contentType: "video/mp4",
      };
    }
    for (const url of bunnyCandidates) {
      try {
        const res = await fetch(url, {
          headers: { Range: "bytes=0-0" },
          signal: AbortSignal.timeout(5000),
        });
        const ct = res.headers.get("content-type") || "video/mp4";
        const ok = (res.ok || res.status === 206) && isVideoLikeContentType(ct);
        const sizeBytes = ok ? parseTotalBytesFromHeaders(res.headers) : null;
        await res.body?.cancel().catch(() => {});
        if (ok) {
          return {
            ok: true,
            provider: "bunny",
            filename,
            sizeBytes,
            upstreamUrl: url,
            canDirectRedirect: false,
            requiresYocinemaKey: false,
            contentType: ct,
          };
        }
      } catch {
        // Try next resolution
      }
    }
  }

  // 4. Direct MP4 URL (exclude HLS playlists)
  if (src?.video_url && !/\.m3u8($|\?)/i.test(src.video_url)) {
    return {
      ok: true,
      provider: "direct",
      filename,
      sizeBytes: null,
      upstreamUrl: src.video_url,
      canDirectRedirect: false,
      requiresYocinemaKey: false,
      contentType: "video/mp4",
    };
  }

  return { ok: false, reason: "not-available" };
}

export async function serveDownloadRequest(
  request: Request,
  admin: Admin,
  userId: string,
  target: DownloadTarget,
  overrideFilename?: string,
): Promise<Response> {
  const resolved = await resolveDownloadSource(admin, userId, target, {
    probeUpstream: true,
    signal: request.signal,
  });

  if (!resolved.ok) {
    if (resolved.reason === "premium-required") {
      return new Response(
        JSON.stringify({ error: "Active premium subscription required for downloads" }),
        { status: 403, headers: { "content-type": "application/json", "cache-control": "no-store" } },
      );
    }
    return new Response(
      JSON.stringify({ error: resolved.message || "Download source not found" }),
      { status: 404, headers: { "content-type": "application/json", "cache-control": "no-store" } },
    );
  }

  const filename = overrideFilename ? sanitizeDownloadFilename(overrideFilename) : resolved.filename;
  const isCorsFetch = request.headers.get("sec-fetch-mode") === "cors";
  const hasRange = Boolean(request.headers.get("range"));

  // Fast path: redirect native browser / OS download manager straight to signed CDN or Storage
  // attachment URL so 1–2.5 GB movies download directly to disk with full pause/resume and 0 server RAM.
  if (resolved.canDirectRedirect && !isCorsFetch && !hasRange) {
    return new Response(null, {
      status: 302,
      headers: {
        Location: resolved.upstreamUrl,
        "Cache-Control": "no-store",
      },
    });
  }

  // Proxy stream path (used for Bunny/Direct MP4s, Range requests, or sources without attachment headers)
  const extraHeaders: Record<string, string> = {};
  const range = request.headers.get("range");
  if (range) extraHeaders["Range"] = range;

  try {
    const upstream = resolved.requiresYocinemaKey
      ? await fetchYocinemaAsset(resolved.upstreamUrl, extraHeaders, request.signal)
      : await fetch(resolved.upstreamUrl, {
          method: request.method === "HEAD" ? "HEAD" : "GET",
          headers: extraHeaders,
          redirect: "follow",
          signal: request.signal,
        });

    if (!upstream.ok && upstream.status !== 206) {
      await upstream.body?.cancel().catch(() => {});
      return new Response(JSON.stringify({ error: `Upstream download error (${upstream.status})` }), {
        status: upstream.status,
        headers: { "content-type": "application/json", "cache-control": "no-store" },
      });
    }

    const headers = new Headers();
    headers.set("Content-Type", upstream.headers.get("content-type") || resolved.contentType || "video/mp4");
    headers.set("Content-Disposition", buildContentDisposition(filename));
    headers.set("Accept-Ranges", "bytes");
    headers.set("Cache-Control", "no-store");
    for (const key of ["content-length", "content-range"]) {
      const val = upstream.headers.get(key);
      if (val) headers.set(key, val);
    }

    return new Response(request.method === "HEAD" ? null : upstream.body, {
      status: upstream.status,
      headers,
    });
  } catch (err) {
    if (isAbortError(err, request)) {
      return new Response(null, { status: 499 });
    }
    console.error("[Download] stream error:", err);
    return new Response(JSON.stringify({ error: "Download connection interrupted" }), {
      status: 502,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    });
  }
}

// Server-only VidSrc Movie Download Resolver, Sealed Ticket Signer & Streaming Proxy.
//
// Responsibilities:
// 1. Enforces authenticated active premium subscription (or admin) on every download resolve
//    and on every byte-streaming ticket redemption.
// 2. Respects the VidSrc provider config (`enabled`, `movieEnabled`, `downloadsEnabled`).
// 3. Resolves real, downloadable MP4 files for VidSrc movies by TMDB/IMDb ID and title across:
//    - MovieStream Supabase catalog (`movies` + `media_sources` via `/api/download`),
//    - YoCinema Axis Non-Translated HD API (original English multi-quality MP4s),
//    - SoftWatch / MunoWatch catalog mirror fallback (when no English MP4 source matches).
// 4. Seals resolved upstream MP4 URLs inside short-lived AES-256-GCM authenticated tickets so
//    upstream URLs are never exposed or tamperable in query strings, and validates every upstream
//    and redirect hop against private/loopback/link-local hosts.
//
// SECURITY: Never import this module in client/browser code.

import crypto from "node:crypto";
import { verifyActiveSubscription } from "./access.server";
import {
  buildContentDisposition,
  parseTotalBytesFromHeaders,
  resolveDownloadSource,
  sanitizeDownloadFilename,
  signDownloadTicket,
} from "./download.server";
import { getServerEnv } from "./env.server";
import { buildStrictCorsHeaders } from "./http-security.server";
import { resolveSoftwatchBackupPlayUrlByTitle } from "./softwatch-backup.server";
import {
  fetchVidSrcContentInfo,
  getVidSrcConfig,
  parseVidSrcMediaId,
} from "./vidsrc.server";
import {
  getAxisStream,
  isYocinemaAxisConfigured,
  pickPlayableQualities,
  searchAxis,
} from "./yocinema-axis.server";

export type VidSrcDownloadSourceKind = "catalog" | "axis" | "backup";

export type VidSrcDownloadQualityOption = {
  resolution: number;
  label: string;
  sizeMb: number | null;
  downloadUrl: string;
  filename: string;
  source: VidSrcDownloadSourceKind;
};

export type VidSrcDownloadResolveSuccess = {
  ok: true;
  provider: "vidsrc";
  source: VidSrcDownloadSourceKind;
  title: string;
  year: number | null;
  tmdbId: number | null;
  imdbId: string | null;
  filename: string;
  downloadUrl: string;
  sizeBytes: number | null;
  quality: string | null;
  qualities: VidSrcDownloadQualityOption[];
  expiresAt: number;
};

export type VidSrcDownloadResolveError = {
  ok: false;
  provider: "vidsrc";
  code:
    | "UNAUTHORIZED"
    | "PREMIUM_REQUIRED"
    | "PROVIDER_DISABLED"
    | "DOWNLOADS_DISABLED"
    | "VALIDATION_ERROR"
    | "RATE_LIMITED"
    | "NOT_AVAILABLE";
  error: string;
  status: number;
};

export type VidSrcDownloadResolveResult =
  | VidSrcDownloadResolveSuccess
  | VidSrcDownloadResolveError;

export type SealedVidSrcDownloadTicketPayload = {
  v: 1;
  userId: string;
  upstreamUrl: string;
  filename: string;
  source: Exclude<VidSrcDownloadSourceKind, "catalog">;
  qualityLabel?: string | undefined;
  tmdbId?: number | null | undefined;
  imdbId?: string | null | undefined;
  exp: number;
};

const VIDSRC_TICKET_TTL_SECONDS = 15 * 60; // 15 minutes (re-verifies subscription on redemption)
const MAX_REDIRECT_HOPS = 4;

const globalVidSrcSecret = globalThis as unknown as {
  __msEphemeralVidSrcDownloadSecret?: string;
};

function getVidSrcDownloadKeyMaterial(): string {
  const configured =
    getServerEnv("DOWNLOAD_TICKET_SECRET") ||
    getServerEnv("PLAYBACK_TICKET_SECRET") ||
    getServerEnv("MUNOWATCH_TICKET_SECRET") ||
    getServerEnv("SUPABASE_SERVICE_ROLE_KEY") ||
    getServerEnv("YOCINEMA_AXIS_API_KEY") ||
    getServerEnv("YOCINEMA_API_KEY") ||
    getServerEnv("MUNOWATCH_API_KEY");
  if (configured) return configured;

  if (!globalVidSrcSecret.__msEphemeralVidSrcDownloadSecret) {
    globalVidSrcSecret.__msEphemeralVidSrcDownloadSecret = crypto.randomBytes(32).toString("hex");
  }
  return globalVidSrcSecret.__msEphemeralVidSrcDownloadSecret;
}

function deriveTicketAesKey(): Buffer {
  return crypto
    .createHmac("sha256", getVidSrcDownloadKeyMaterial())
    .update("moviestream:vidsrc-download-ticket:v1")
    .digest();
}

function isBlockedPrivateHost(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!h || !h.includes(".") && !h.includes(":")) return true;
  if (
    h === "localhost" ||
    h === "127.0.0.1" ||
    h === "::1" ||
    h === "0.0.0.0" ||
    h === "::" ||
    h.endsWith(".localhost") ||
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    h.endsWith(".home.arpa")
  ) {
    return true;
  }

  // IPv4 literal checks (loopback, RFC1918, link-local, CGNAT, metadata)
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    const c = Number(ipv4Match[3]);
    const d = Number(ipv4Match[4]);
    if ([a, b, c, d].some((n) => n < 0 || n > 255)) return true;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
  }

  // IPv6 private / link-local / loopback / IPv4-mapped checks
  if (h.includes(":")) {
    if (
      h === "::1" ||
      h === "::" ||
      h.startsWith("fe80:") ||
      h.startsWith("fc") ||
      h.startsWith("fd") ||
      h.startsWith("::ffff:127.") ||
      h.startsWith("::ffff:10.") ||
      h.startsWith("::ffff:192.168.") ||
      h.startsWith("::ffff:169.254.") ||
      /^::ffff:172\.(1[6-9]|2\d|3[01])\./.test(h)
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Strictly validates that a download upstream URL is public HTTPS, has no embedded credentials,
 * points to a non-private host, and is not an HLS/DASH manifest.
 */
export function isSafePublicHttpsMediaUrl(raw: string | null | undefined): boolean {
  if (!raw || typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2_048) return false;
  if (/\.(?:m3u8|mpd)(?:$|\?)/i.test(trimmed)) return false;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password) return false;
    if (parsed.port && parsed.port !== "443") return false;
    if (isBlockedPrivateHost(parsed.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

export function sealVidSrcDownloadTicket(
  payload: Omit<SealedVidSrcDownloadTicketPayload, "v">,
): string {
  const key = deriveTicketAesKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const plaintext = Buffer.from(
    JSON.stringify({ v: 1, ...payload } satisfies SealedVidSrcDownloadTicketPayload),
    "utf8",
  );
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${tag.toString("base64url")}.${encrypted.toString("base64url")}`;
}

export function unsealVidSrcDownloadTicket(
  ticket: string,
): SealedVidSrcDownloadTicketPayload | null {
  if (!ticket || typeof ticket !== "string" || ticket.length > 4_096) return null;
  const parts = ticket.split(".");
  if (parts.length !== 3) return null;
  const [ivB64, tagB64, dataB64] = parts;
  if (!ivB64 || !tagB64 || !dataB64) return null;

  try {
    const iv = Buffer.from(ivB64, "base64url");
    const tag = Buffer.from(tagB64, "base64url");
    const ciphertext = Buffer.from(dataB64, "base64url");
    if (iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) return null;

    const decipher = crypto.createDecipheriv("aes-256-gcm", deriveTicketAesKey(), iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString(
      "utf8",
    );
    const parsed = JSON.parse(decrypted) as SealedVidSrcDownloadTicketPayload;
    if (
      parsed.v !== 1 ||
      typeof parsed.userId !== "string" ||
      !parsed.userId.trim() ||
      typeof parsed.upstreamUrl !== "string" ||
      !isSafePublicHttpsMediaUrl(parsed.upstreamUrl) ||
      typeof parsed.filename !== "string" ||
      !parsed.filename.trim() ||
      typeof parsed.exp !== "number" ||
      parsed.exp < Math.floor(Date.now() / 1000)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function normalizeMovieTitleForMatch(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\s*[([]\s*(?:19|20)\d{2}\s*[)\]]\s*/g, " ")
    .replace(/\b(?:4k|uhd|1080p|720p|480p|hd|cam|hdrip|webrip|bluray)\b/gi, " ")
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractReleaseYear(raw: string | number | null | undefined): number | null {
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 1888 && raw <= 2100) {
    return raw;
  }
  if (typeof raw === "string") {
    const match = /\b(19\d{2}|20\d{2})\b/.exec(raw);
    if (match?.[1]) {
      const y = Number(match[1]);
      if (y >= 1888 && y <= 2100) return y;
    }
  }
  return null;
}

function formatQualityLabel(resolution: number): string {
  if (resolution >= 2160) return `${resolution}p 4K`;
  if (resolution >= 720) return `${resolution}p HD`;
  if (resolution > 0) return `${resolution}p`;
  return "HD";
}

function buildMovieFilename(title: string, year: number | null, qualityLabel?: string | null): string {
  const yearSuffix = year ? ` (${year})` : "";
  const qualitySuffix = qualityLabel ? ` [${qualityLabel.replace(/\s+/g, " ")}]` : "";
  return sanitizeDownloadFilename(`${title}${yearSuffix}${qualitySuffix}`, "vidsrc-movie");
}

function buildSealedDownloadPath(ticket: string): string {
  return `/api/vidsrc/download?ticket=${encodeURIComponent(ticket)}&attachment=1`;
}

function isVideoDownloadContentType(contentType: string | null): boolean {
  if (!contentType) return true;
  const ct = contentType.toLowerCase();
  if (
    ct.includes("text/html") ||
    ct.includes("application/json") ||
    ct.includes("application/xml") ||
    ct.includes("text/xml") ||
    ct.includes("text/plain") ||
    ct.includes("mpegurl") ||
    ct.includes("dash+xml")
  ) {
    return false;
  }
  return true;
}

export async function resolveVidSrcMovieDownload(params: {
  userId: string;
  id?: string | number | null | undefined;
  tmdbId?: number | string | null | undefined;
  imdbId?: string | null | undefined;
  title?: string | null | undefined;
  year?: number | null | undefined;
  preferredResolution?: number | undefined;
}): Promise<VidSrcDownloadResolveResult> {
  const cfg = await getVidSrcConfig();
  if (!cfg.enabled || !cfg.movieEnabled) {
    return {
      ok: false,
      provider: "vidsrc",
      code: "PROVIDER_DISABLED",
      error: "VidSrc movie downloads are currently disabled.",
      status: 403,
    };
  }
  if (!cfg.downloadsEnabled) {
    return {
      ok: false,
      provider: "vidsrc",
      code: "DOWNLOADS_DISABLED",
      error: "VidSrc movie downloads are paused by the administrator.",
      status: 403,
    };
  }

  const parsedTmdb = parseVidSrcMediaId(params.tmdbId);
  const parsedImdb = parseVidSrcMediaId(params.imdbId);
  const parsedGeneric = parseVidSrcMediaId(params.id);
  const resolvedTmdbId = parsedTmdb?.tmdbId ?? parsedGeneric?.tmdbId ?? null;
  const resolvedImdbId = parsedImdb?.imdbId ?? parsedGeneric?.imdbId ?? null;
  const parsedId = parsedGeneric ?? parsedImdb ?? parsedTmdb ?? null;

  let title = typeof params.title === "string" ? params.title.trim().slice(0, 140) : "";
  let year = extractReleaseYear(params.year);

  if (!parsedId && !title) {
    return {
      ok: false,
      provider: "vidsrc",
      code: "VALIDATION_ERROR",
      error: "A valid movie TMDB ID, IMDb ID, or title is required.",
      status: 400,
    };
  }

  // Enforce active premium subscription (or admin) strictly on the server
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const verification = await verifyActiveSubscription(supabaseAdmin, params.userId);
  if (!verification.hasUnlimitedAccess) {
    return {
      ok: false,
      provider: "vidsrc",
      code: "PREMIUM_REQUIRED",
      error: "Active MovieStream premium subscription required to download VidSrc movies.",
      status: 403,
    };
  }

  // Enrich missing title/year from VidSrc content info when opened via raw TMDB/IMDb ID
  if ((!title || /^movie\s+(?:tt)?\d+$/i.test(title)) && parsedId) {
    try {
      const info = await fetchVidSrcContentInfo(
        { type: "movie", id: parsedId.id },
        { baseUrl: cfg.baseUrl, timeoutMs: 4_000 },
      );
      if (info.success && info.available) {
        if (info.title) title = info.title.trim().slice(0, 140);
        if (!year && info.year) year = info.year;
      }
    } catch {
      // Non-blocking metadata enrichment
    }
  }

  const effectiveTitle = title || (parsedId ? `Movie ${parsedId.id}` : "MovieStream Movie");
  const normTargetTitle = normalizeMovieTitleForMatch(effectiveTitle);
  const exp = Math.floor(Date.now() / 1000) + VIDSRC_TICKET_TTL_SECONDS;

  // --------------------------------------------------------------------------
  // Priority 1: MovieStream Supabase Catalog (`movies` matched by `tmdb_id` or exact title)
  // --------------------------------------------------------------------------
  try {
    let matchedMovieId: string | null = null;

    if (resolvedTmdbId) {
      const { data: byTmdb } = await supabaseAdmin
        .from("movies")
        .select("id, title, release_year")
        .eq("tmdb_id", resolvedTmdbId)
        .limit(1)
        .maybeSingle();
      if (byTmdb?.id) {
        matchedMovieId = byTmdb.id;
      }
    }

    if (!matchedMovieId && normTargetTitle.length >= 2) {
      const safeLike = effectiveTitle.replace(/[%_\\]/g, "").trim();
      if (safeLike.length >= 2) {
        const { data: byTitle } = await supabaseAdmin
          .from("movies")
          .select("id, title, release_year")
          .ilike("title", safeLike)
          .limit(5);
        if (Array.isArray(byTitle) && byTitle.length > 0) {
          const exact =
            byTitle.find(
              (m) =>
                normalizeMovieTitleForMatch(String(m.title ?? "")) === normTargetTitle &&
                (!year ||
                  !m.release_year ||
                  Math.abs(Number(m.release_year) - year) <= 1),
            ) ??
            byTitle.find(
              (m) => normalizeMovieTitleForMatch(String(m.title ?? "")) === normTargetTitle,
            );
          if (exact?.id) {
            matchedMovieId = exact.id;
          }
        }
      }
    }

    if (matchedMovieId) {
      const resolved = await resolveDownloadSource(
        supabaseAdmin,
        params.userId,
        { movieId: matchedMovieId },
        { probeUpstream: true },
      );
      if (resolved.ok) {
        const filename = buildMovieFilename(effectiveTitle, year, "HD");
        const ticket = signDownloadTicket({
          userId: params.userId,
          movieId: matchedMovieId,
          filename,
          ...(resolved.yocinemaAudioType ? { audioType: resolved.yocinemaAudioType } : {}),
          ...(resolved.yocinemaEndpoint ? { endpoint: resolved.yocinemaEndpoint } : {}),
          ...(resolved.munowatchId ? { munowatchId: resolved.munowatchId } : {}),
          exp,
        });
        const downloadUrl = `/api/download?ticket=${encodeURIComponent(ticket)}&attachment=1`;
        const sizeMb =
          resolved.sizeBytes && resolved.sizeBytes > 0
            ? Math.round((resolved.sizeBytes / (1024 * 1024)) * 10) / 10
            : null;
        return {
          ok: true,
          provider: "vidsrc",
          source: "catalog",
          title: effectiveTitle,
          year,
          tmdbId: resolvedTmdbId,
          imdbId: resolvedImdbId,
          filename,
          downloadUrl,
          sizeBytes: resolved.sizeBytes,
          quality: "HD",
          qualities: [
            {
              resolution: 1080,
              label: "HD MP4",
              sizeMb,
              downloadUrl,
              filename,
              source: "catalog",
            },
          ],
          expiresAt: exp * 1000,
        };
      }
    }
  } catch {
    // Fall through cleanly to next download source
  }

  // --------------------------------------------------------------------------
  // Priority 2: YoCinema Axis Non-Translated HD API (Original Audio Multi-Quality MP4s)
  // --------------------------------------------------------------------------
  if (normTargetTitle.length >= 2 && isYocinemaAxisConfigured()) {
    try {
      const searchRes = await searchAxis({ q: effectiveTitle, limit: 10 });
      const movieCandidates = searchRes.results.filter(
        (item) => item.type === "movie" && item.hasResource !== false,
      );

      const exactTitleMatches = movieCandidates.filter(
        (item) => normalizeMovieTitleForMatch(item.title) === normTargetTitle,
      );

      const bestMatch =
        (year
          ? exactTitleMatches.find((item) => {
              const itemYear = extractReleaseYear(item.releaseDate);
              return itemYear !== null && Math.abs(itemYear - year) <= 1;
            })
          : null) ??
        exactTitleMatches[0] ??
        null;

      if (bestMatch?.detailPath) {
        const stream = await getAxisStream({
          detailPath: bestMatch.detailPath,
          type: "movie",
        });
        const { qualities } = pickPlayableQualities(stream);
        const safeQualities = qualities
          .map((q) => {
            const candidateUrl =
              (q.downloadUrl && isSafePublicHttpsMediaUrl(q.downloadUrl) ? q.downloadUrl : null) ??
              (q.url && isSafePublicHttpsMediaUrl(q.url) ? q.url : null);
            if (!candidateUrl) return null;
            const label = formatQualityLabel(q.resolution);
            const filename = buildMovieFilename(effectiveTitle, year, label);
            const ticket = sealVidSrcDownloadTicket({
              userId: params.userId,
              upstreamUrl: candidateUrl,
              filename,
              source: "axis",
              qualityLabel: label,
              tmdbId: parsedId?.tmdbId ?? null,
              imdbId: parsedId?.imdbId ?? null,
              exp,
            });
            return {
              resolution: q.resolution,
              label,
              sizeMb: q.size_mb,
              downloadUrl: buildSealedDownloadPath(ticket),
              filename,
              source: "axis" as const,
            };
          })
          .filter((q): q is VidSrcDownloadQualityOption => q !== null)
          .sort((a, b) => b.resolution - a.resolution);

        if (safeQualities.length > 0) {
          const chosen =
            (params.preferredResolution
              ? safeQualities.find((q) => q.resolution === params.preferredResolution)
              : null) ?? safeQualities[0]!;

          return {
            ok: true,
            provider: "vidsrc",
            source: "axis",
            title: effectiveTitle,
            year,
            tmdbId: resolvedTmdbId,
            imdbId: resolvedImdbId,
            filename: chosen.filename,
            downloadUrl: chosen.downloadUrl,
            sizeBytes: chosen.sizeMb ? Math.round(chosen.sizeMb * 1024 * 1024) : null,
            quality: chosen.label,
            qualities: safeQualities,
            expiresAt: exp * 1000,
          };
        }
      }
    } catch {
      // Fall through cleanly to backup mirror
    }
  }

  // --------------------------------------------------------------------------
  // Priority 3: SoftWatch / MunoWatch Backup Direct MP4 Mirror Match
  // --------------------------------------------------------------------------
  if (normTargetTitle.length >= 2) {
    try {
      const backup = await resolveSoftwatchBackupPlayUrlByTitle({
        title: effectiveTitle,
        mediaType: "movie",
        validateUrl: isSafePublicHttpsMediaUrl,
      });

      if (backup?.resolvedUrl && isSafePublicHttpsMediaUrl(backup.resolvedUrl)) {
        const qualityLabel = backup.quality?.trim() || "HD";
        const filename = buildMovieFilename(effectiveTitle, year, qualityLabel);
        const ticket = sealVidSrcDownloadTicket({
          userId: params.userId,
          upstreamUrl: backup.resolvedUrl,
          filename,
          source: "backup",
          qualityLabel,
          tmdbId: resolvedTmdbId,
          imdbId: resolvedImdbId,
          exp,
        });
        const downloadUrl = buildSealedDownloadPath(ticket);
        return {
          ok: true,
          provider: "vidsrc",
          source: "backup",
          title: effectiveTitle,
          year,
          tmdbId: resolvedTmdbId,
          imdbId: resolvedImdbId,
          filename,
          downloadUrl,
          sizeBytes: null,
          quality: qualityLabel,
          qualities: [
            {
              resolution: /1080/i.test(qualityLabel) ? 1080 : 720,
              label: qualityLabel,
              sizeMb: null,
              downloadUrl,
              filename,
              source: "backup",
            },
          ],
          expiresAt: exp * 1000,
        };
      }
    } catch {
      // Fall through to unavailable response
    }
  }

  return {
    ok: false,
    provider: "vidsrc",
    code: "NOT_AVAILABLE",
    error:
      "A direct MP4 download file is not available for this movie yet. You can still stream it directly in the VidSrc player.",
    status: 404,
  };
}

/**
 * Fetches an upstream HTTPS media URL while manually validating every redirect hop against SSRF.
 */
async function fetchSafeUpstreamMedia(
  startUrl: string,
  method: "GET" | "HEAD",
  headers: Record<string, string>,
  signal: AbortSignal,
): Promise<Response | null> {
  let currentUrl = startUrl;
  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    if (!isSafePublicHttpsMediaUrl(currentUrl)) return null;
    const res = await fetch(currentUrl, {
      method,
      headers,
      redirect: "manual",
      signal,
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      await res.body?.cancel().catch(() => {});
      if (!loc) return null;
      try {
        currentUrl = new URL(loc, currentUrl).toString();
      } catch {
        return null;
      }
      continue;
    }
    return res;
  }
  return null;
}

/**
 * Streams a sealed VidSrc download ticket directly to the client with full Range support and
 * `Content-Disposition: attachment`, after re-verifying ticket integrity and active subscription.
 */
export async function streamVidSrcDownloadTicket(
  request: Request,
  rawTicket: string,
): Promise<Response> {
  const corsHeaders = buildStrictCorsHeaders(request, ["GET", "HEAD", "POST", "OPTIONS"]);
  const jsonErr = (status: number, code: string, error: string) =>
    new Response(JSON.stringify({ ok: false, provider: "vidsrc", code, error }), {
      status,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        ...corsHeaders,
      },
    });

  const payload = unsealVidSrcDownloadTicket(rawTicket);
  if (!payload) {
    return jsonErr(401, "INVALID_TICKET", "Download link is invalid or has expired.");
  }

  const cfg = await getVidSrcConfig();
  if (!cfg.enabled || !cfg.movieEnabled || !cfg.downloadsEnabled) {
    return jsonErr(403, "DOWNLOADS_DISABLED", "VidSrc movie downloads are currently disabled.");
  }

  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const verification = await verifyActiveSubscription(supabaseAdmin, payload.userId);
  if (!verification.hasUnlimitedAccess) {
    return jsonErr(
      403,
      "PREMIUM_REQUIRED",
      "An active premium subscription is required to download VidSrc movies.",
    );
  }

  const upstreamHeaders: Record<string, string> = {
    "Accept-Encoding": "identity",
    "User-Agent": "MovieStream-Download/1.0",
  };
  const range = request.headers.get("range");
  if (range && /^bytes=\d*-\d*(?:,\s*\d*-\d*)*$/i.test(range.trim())) {
    upstreamHeaders["Range"] = range.trim();
  }
  const ifRange = request.headers.get("if-range");
  if (ifRange && ifRange.length <= 128) {
    upstreamHeaders["If-Range"] = ifRange;
  }

  const method: "GET" | "HEAD" = request.method === "HEAD" ? "HEAD" : "GET";
  const timeoutSignal = AbortSignal.timeout(30_000);
  const signal = request.signal
    ? AbortSignal.any([request.signal, timeoutSignal])
    : timeoutSignal;

  let upstreamRes: Response | null = null;
  try {
    upstreamRes = await fetchSafeUpstreamMedia(
      payload.upstreamUrl,
      method,
      upstreamHeaders,
      signal,
    );
  } catch {
    return jsonErr(502, "UPSTREAM_ERROR", "Could not reach the media server for download.");
  }

  if (!upstreamRes) {
    return jsonErr(502, "UPSTREAM_BLOCKED", "Download media target could not be verified.");
  }

  const upstreamContentType = upstreamRes.headers.get("content-type");
  if (
    (!upstreamRes.ok && upstreamRes.status !== 206 && upstreamRes.status !== 416) ||
    (upstreamRes.status !== 416 && !isVideoDownloadContentType(upstreamContentType))
  ) {
    await upstreamRes.body?.cancel().catch(() => {});
    return jsonErr(
      502,
      "UPSTREAM_UNAVAILABLE",
      "The video file is temporarily unavailable for download. Please try again.",
    );
  }

  const safeFilename = sanitizeDownloadFilename(payload.filename, "vidsrc-movie");
  const outHeaders = new Headers({
    "Content-Type":
      upstreamContentType && upstreamContentType.toLowerCase().startsWith("video/")
        ? upstreamContentType
        : "video/mp4",
    "Content-Disposition": buildContentDisposition(safeFilename),
    "Accept-Ranges": upstreamRes.headers.get("accept-ranges") || "bytes",
    "Cache-Control": "private, no-store, no-cache, must-revalidate",
    "X-Content-Type-Options": "nosniff",
    ...corsHeaders,
  });

  const passthroughHeaders = ["content-length", "content-range", "etag", "last-modified"] as const;
  for (const key of passthroughHeaders) {
    const val = upstreamRes.headers.get(key);
    if (val) outHeaders.set(key, val);
  }

  // Expose total file size hint for browser progress bars when available
  const totalBytes = parseTotalBytesFromHeaders(upstreamRes.headers);
  if (totalBytes && !outHeaders.has("content-length") && upstreamRes.status === 200) {
    outHeaders.set("Content-Length", String(totalBytes));
  }

  return new Response(method === "HEAD" ? null : upstreamRes.body, {
    status: upstreamRes.status,
    headers: outHeaders,
  });
}

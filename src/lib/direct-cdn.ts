// Pure TypeScript Direct CDN Streaming parser, URL classifier, SSRF guard,
// duplicate & title-mismatch detector, non-overwrite updater, and backoff utilities.
// Shared cleanly across server modules, tests, and admin UI.

export type StreamingUrlKind =
  | "direct_mp4"
  | "hls"
  | "storageshare"
  | "firebase_storage"
  | "supported_media"
  | "preview_only"
  | "missing"
  | "invalid";

export type StreamingVerificationStatus =
  | "unverified"
  | "valid"
  | "expired"
  | "invalid"
  | "unavailable"
  | "missing"
  | "preview_only";

export type ParsedMovieLinkRecord = {
  lineNumber: number;
  externalMovieId: string;
  title: string;
  vjName: string;
  category: string;
  rawUrl: string;
  playbackUrl: string | null;
  alternativeUrls: string[];
  urlKind: StreamingUrlKind;
  cdnDomain: string | null;
  isPlayableDirect: boolean;
  isDuplicateId: boolean;
  duplicateLines: number[];
  invalidReason: string | null;
};

export type DomainDistributionEntry = {
  domain: string;
  count: number;
  percent: number;
  playableCount: number;
};

export type MalformedLineEntry = {
  lineNumber: number;
  raw: string;
  reason: string;
};

export type DuplicateRecordEntry = {
  externalMovieId: string;
  title: string;
  lines: number[];
  urls: string[];
};

export type DuplicateUrlEntry = {
  url: string;
  externalMovieIds: string[];
  titles: string[];
};

export type ParsedMoviesLinksSummary = {
  totalLines: number;
  parsedRecords: number;
  uniqueRecords: number;
  validDirectCount: number;
  directMp4Count: number;
  hlsCount: number;
  storageshareCount: number;
  firebaseStorageCount: number;
  supportedMediaCount: number;
  missingUrlCount: number;
  previewPageCount: number;
  invalidUrlCount: number;
  duplicateIdCount: number;
  duplicateUrlCount: number;
  malformedLineCount: number;
  records: ParsedMovieLinkRecord[];
  byExternalId: Map<string, ParsedMovieLinkRecord>;
  duplicates: DuplicateRecordEntry[];
  duplicateUrls: DuplicateUrlEntry[];
  malformedLines: MalformedLineEntry[];
  domainDistribution: DomainDistributionEntry[];
};

export type UrlClassification = {
  kind: StreamingUrlKind;
  isPlayableDirect: boolean;
  normalizedUrl: string | null;
  cdnDomain: string | null;
  reason: string | null;
};

const PRIVATE_OR_LOCAL_IPV4_RE =
  /^(?:127\.|10\.|0\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[0-1])\.|100\.(?:6[4-9]|[7-9]\d|1[0-1]\d|12[0-7])\.)/;

const DISALLOWED_HOST_EXTENSIONS = new Set([
  "mp4",
  "mkv",
  "webm",
  "mov",
  "m4v",
  "avi",
  "m3u8",
  "ts",
  "local",
  "internal",
  "localhost",
  "lan",
  "home",
  "arpa",
]);

const PREVIEW_PAGE_PATH_RE =
  /(?:^|\/)(?:twolekede|preview|watch|embed|player\.php|view|movie|video)(?:\/|$)/i;

const DIRECT_MP4_EXT_RE = /\.mp4(?:$|[?#])/i;
const HLS_EXT_RE = /\.m3u8(?:$|[?#])/i;
const SUPPORTED_MEDIA_EXT_RE = /\.(?:webm|m4v|mov|mkv)(?:$|[?#])/i;
const STORAGESHARE_DOWNLOAD_RE = /^\/s\/[a-zA-Z0-9_-]+\/download(?:\/|$)/i;
const DOWNLOAD_MP4_QUERY_RE = /downloadmp4\.php/i;

/**
 * Strictly validates that a URL uses http/https on a public, non-private host with valid TLD.
 * Blocks SSRF targets (loopback, RFC1918, link-local, metadata IPs, IPv6 ULA/link-local)
 * and dangerous schemes (javascript:, data:, file:, blob:).
 */
export function isSafePublicStreamUrl(rawUrl: string): {
  safe: boolean;
  parsed: URL | null;
  reason: string | null;
} {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { safe: false, parsed: null, reason: "Empty URL" };
  }
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return { safe: false, parsed: null, reason: "Control characters in URL" };
    }
  }
  if (/^(?:javascript|data|vbscript|file|blob|ftp):/i.test(trimmed)) {
    return { safe: false, parsed: null, reason: "Disallowed URL scheme" };
  }
  if (/^https?:\/\/\.{2,}/i.test(trimmed) || /\.{4,}/.test(trimmed)) {
    return { safe: false, parsed: null, reason: "Masked or placeholder URL" };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { safe: false, parsed: null, reason: "Malformed URL syntax" };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { safe: false, parsed: null, reason: `Unsupported protocol ${parsed.protocol}` };
  }

  if (parsed.username || parsed.password) {
    return { safe: false, parsed: null, reason: "Embedded credentials in URL are disallowed" };
  }

  const host = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (!host || !host.includes(".")) {
    return { safe: false, parsed: null, reason: "Hostname lacks a public domain" };
  }

  // Block IPv6 literals, localhost, private IPv4, link-local / cloud metadata IPs
  if (
    host === "localhost" ||
    host === "0.0.0.0" ||
    host.startsWith("[") ||
    host.includes(":") ||
    PRIVATE_OR_LOCAL_IPV4_RE.test(host) ||
    /^\d+$/.test(host) ||
    /^0x[0-9a-f]+$/i.test(host)
  ) {
    return { safe: false, parsed: null, reason: "Private or non-public host blocked" };
  }

  // Block raw IPv4 addresses (public streaming CDNs use domain names; raw IPs risk SSRF)
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
    return { safe: false, parsed: null, reason: "Raw IP literal URLs are not supported" };
  }

  const labels = host.split(".");
  const tld = labels[labels.length - 1] ?? "";
  if (tld.length < 2 || !/^[a-z]{2,24}$/i.test(tld) || DISALLOWED_HOST_EXTENSIONS.has(tld)) {
    return { safe: false, parsed: null, reason: `Invalid domain suffix .${tld}` };
  }

  return { safe: true, parsed, reason: null };
}

/**
 * Classifies a streaming URL from movieslinks.txt or admin input.
 * Never treats NO_STREAM_URL, preview pages (e.g. munowatch.com/twolekede),
 * or malformed hosts (e.g. https://larceny.mp4/) as direct playable streams.
 * Preserves original URL without modifying query params or path encoding.
 */
export function classifyStreamingUrl(rawInput: string | null | undefined): UrlClassification {
  const raw = (rawInput ?? "").trim();
  if (
    !raw ||
    /^NO_STREAM_URL$/i.test(raw) ||
    /^(?:null|none|n\/a|undefined|-)$/i.test(raw) ||
    raw.startsWith("munowatch://")
  ) {
    return {
      kind: "missing",
      isPlayableDirect: false,
      normalizedUrl: null,
      cdnDomain: null,
      reason: raw ? `Placeholder value: ${raw}` : "Missing stream URL",
    };
  }

  const safety = isSafePublicStreamUrl(raw);
  if (!safety.safe || !safety.parsed) {
    return {
      kind: "invalid",
      isPlayableDirect: false,
      normalizedUrl: null,
      cdnDomain: null,
      reason: safety.reason ?? "Invalid URL",
    };
  }

  const parsed = safety.parsed;
  const host = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname || "/";
  const fullPathAndQuery = `${pathname}${parsed.search}`;

  // Explicit preview-page detection (e.g. https://munowatch.com/twolekede?v=12345)
  if (
    (host === "munowatch.com" || host === "www.munowatch.com") &&
    PREVIEW_PAGE_PATH_RE.test(pathname) &&
    !DIRECT_MP4_EXT_RE.test(pathname) &&
    !HLS_EXT_RE.test(pathname)
  ) {
    return {
      kind: "preview_only",
      isPlayableDirect: false,
      normalizedUrl: null,
      cdnDomain: host,
      reason: "Preview webpage URL (not a direct video stream)",
    };
  }

  // HLS master/media playlist
  if (HLS_EXT_RE.test(pathname) || HLS_EXT_RE.test(fullPathAndQuery)) {
    return {
      kind: "hls",
      isPlayableDirect: true,
      normalizedUrl: raw,
      cdnDomain: host,
      reason: null,
    };
  }

  // Firebase / Google Cloud Storage direct MP4
  if (host === "storage.googleapis.com" && DIRECT_MP4_EXT_RE.test(pathname)) {
    return {
      kind: "firebase_storage",
      isPlayableDirect: true,
      normalizedUrl: raw,
      cdnDomain: host,
      reason: null,
    };
  }

  // Direct MP4 URL (path ends with .mp4 or explicitly supported downloadmp4.php?file=...mp4)
  if (
    DIRECT_MP4_EXT_RE.test(pathname) ||
    (DOWNLOAD_MP4_QUERY_RE.test(pathname) && /\.mp4(?:$|&)/i.test(parsed.search))
  ) {
    return {
      kind: "direct_mp4",
      isPlayableDirect: true,
      normalizedUrl: raw,
      cdnDomain: host,
      reason: null,
    };
  }

  // Hetzner StorageShare direct download links (https://*.your-storageshare.de/s/<token>/download)
  if (host.endsWith(".your-storageshare.de") && STORAGESHARE_DOWNLOAD_RE.test(pathname)) {
    return {
      kind: "storageshare",
      isPlayableDirect: true,
      normalizedUrl: raw,
      cdnDomain: host,
      reason: null,
    };
  }

  // Other explicitly supported container formats on valid public CDN hosts
  if (SUPPORTED_MEDIA_EXT_RE.test(pathname)) {
    return {
      kind: "supported_media",
      isPlayableDirect: true,
      normalizedUrl: raw,
      cdnDomain: host,
      reason: null,
    };
  }

  // Generic web page / preview link without media file path
  if (
    PREVIEW_PAGE_PATH_RE.test(pathname) ||
    pathname === "/" ||
    /\.html?(?:$|[?#])/i.test(pathname)
  ) {
    return {
      kind: "preview_only",
      isPlayableDirect: false,
      normalizedUrl: null,
      cdnDomain: host,
      reason: "Webpage or preview URL without a direct media source",
    };
  }

  return {
    kind: "invalid",
    isPlayableDirect: false,
    normalizedUrl: null,
    cdnDomain: host,
    reason: "Unsupported stream format (not direct MP4, HLS, or supported CDN provider)",
  };
}

/**
 * Extracts a stable numeric external movie ID from a movie record (external_movie_id, munowatch_id, or -mw-<id> slug).
 */
export function extractStableExternalMovieId(row: {
  external_movie_id?: string | null | undefined;
  munowatch_id?: string | null | undefined;
  slug?: string | null | undefined;
}): string | null {
  const direct = row.external_movie_id?.trim() || row.munowatch_id?.trim();
  if (direct && /^[a-zA-Z0-9_-]{1,64}$/.test(direct)) {
    return direct;
  }
  const slug = row.slug?.trim();
  if (slug) {
    const m = /-mw-(\d+)$/i.exec(slug);
    if (m?.[1]) return m[1];
  }
  return null;
}

const TITLE_STOPWORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "into",
  "part",
  "vol",
  "season",
  "episode",
  "movie",
  "film",
]);

function normalizeTitleTokens(raw: string): string[] {
  return raw
    .toLowerCase()
    .replace(/\b(?:19|20)\d{2}\b/g, " ")
    .replace(/\b(?:hd|cam|ts|dvd|webrip|bluray|720p|1080p|4k|luganda|translated|vj)\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !TITLE_STOPWORDS.has(t));
}

/**
 * Detects whether a database movie title and a movieslinks.txt title represent a genuine mismatch
 * while ignoring trivial punctuation, casing, year suffixes, or spacing differences.
 * Never allows short titles (e.g. "It", "Up", "Saw") to falsely match unrelated longer titles via substring.
 */
export function detectTitleMismatch(
  dbTitle: string | null | undefined,
  fileTitle: string | null | undefined,
): { mismatch: boolean; similarity: number } {
  const a = (dbTitle ?? "").trim();
  const b = (fileTitle ?? "").trim();
  if (!a || !b) return { mismatch: false, similarity: 1 };

  const cleanA = a.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const cleanB = b.toLowerCase().replace(/[^a-z0-9]+/g, "");
  if (cleanA === cleanB) {
    return { mismatch: false, similarity: 1 };
  }

  // Only allow substring containment when the shorter string is substantial (>= 6 chars)
  // AND represents at least 65% of the longer string (e.g. "Mafia Wars" vs "Mafia Wars 2024")
  const minLen = Math.min(cleanA.length, cleanB.length);
  const maxLen = Math.max(cleanA.length, cleanB.length);
  if (
    minLen >= 6 &&
    minLen / maxLen >= 0.65 &&
    (cleanA.includes(cleanB) || cleanB.includes(cleanA))
  ) {
    return { mismatch: false, similarity: Number((minLen / maxLen).toFixed(2)) };
  }

  const tokensA = new Set(normalizeTitleTokens(a));
  const tokensB = new Set(normalizeTitleTokens(b));
  if (tokensA.size === 0 || tokensB.size === 0) {
    return { mismatch: cleanA !== cleanB, similarity: cleanA === cleanB ? 1 : 0 };
  }

  let intersection = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) intersection++;
  }
  const union = new Set([...tokensA, ...tokensB]).size;
  const jaccard = union > 0 ? intersection / union : 0;
  const minOverlap = Math.min(tokensA.size, tokensB.size) > 0
    ? intersection / Math.min(tokensA.size, tokensB.size)
    : 0;
  const score = Math.min(minOverlap, jaccard >= 0.45 ? minOverlap : jaccard);
  return {
    mismatch: score < 0.5,
    similarity: Number(score.toFixed(2)),
  };
}

const GENERIC_VJ_LABELS = new Set([
  "",
  "unknown",
  "other",
  "others",
  "non",
  "none",
  "n/a",
  "na",
  "hd",
  "luganda",
  "lugandadubbed",
  "dubbed",
  "translated",
  "original",
  "english",
]);

/**
 * Normalizes a VJ name for canonical identity comparisons (strips leading "VJ " and punctuation).
 */
export function normalizeVjForIntegrity(raw: string | null | undefined): string {
  const cleaned = (raw ?? "")
    .trim()
    .replace(/^vj[\s._-]+/i, "")
    .replace(/[^a-z0-9]+/gi, "")
    .toLowerCase();
  if (GENERIC_VJ_LABELS.has(cleaned)) return "";
  return cleaned;
}

/**
 * Returns true when two records specify concrete, contradicting VJ names (e.g. "Emmy" vs "Eddy").
 */
export function hasConflictingVj(
  vjA: string | null | undefined,
  vjB: string | null | undefined,
): boolean {
  const a = normalizeVjForIntegrity(vjA);
  const b = normalizeVjForIntegrity(vjB);
  if (!a || !b) return false;
  if (a === b) return false;
  if (a.length >= 3 && b.length >= 3 && (a.includes(b) || b.includes(a))) return false;
  return true;
}

/**
 * Verifies that a Supabase DB movie row and a movieslinks.txt record genuinely refer to the
 * SAME movie before allowing ID-based linking, deduplication, or stream URL inheritance.
 * Prevents cross-namespace numeric ID collisions (e.g. DB "Saw X" #43166 vs file "The Master's Sun 11" #43166).
 */
export function doesDirectRecordMatchMovie(
  movie: {
    title?: string | null | undefined;
    vj_name?: string | null | undefined;
    external_movie_id?: string | null | undefined;
    munowatch_id?: string | null | undefined;
    slug?: string | null | undefined;
  },
  record: Pick<ParsedMovieLinkRecord, "externalMovieId" | "title" | "vjName">,
): boolean {
  const extId = extractStableExternalMovieId(movie);
  if (!extId || extId !== record.externalMovieId) return false;
  if (!movie.title?.trim() || !record.title?.trim()) return false;
  if (detectTitleMismatch(movie.title, record.title).mismatch) return false;
  if (hasConflictingVj(movie.vj_name, record.vjName)) return false;
  return true;
}

const FILENAME_NOISE_WORDS = new Set([
  "the",
  "and",
  "for",
  "with",
  "from",
  "part",
  "movie",
  "full",
  "new",
  "hd",
  "mp4",
  "mkv",
  "webm",
  "mov",
  "translated",
  "luganda",
  "dubbed",
  "episode",
  "season",
  "series",
  "action",
  "sci",
  "drama",
  "comedy",
  "horror",
  "thriller",
  "romance",
  "animation",
  "webrip",
  "bluray",
  "brrip",
  "hdrip",
  "x264",
  "x265",
  "1080p",
  "720p",
  "480p",
  "aac",
  "rarbg",
  "lama",
  "yts",
  "mx",
  "ep",
  "final",
  "copy",
  "draft",
  "munowatch",
  "xclusive",
  "exclusive",
]);

const FILENAME_NON_VJ_WORDS = new Set([
  "hd",
  "mp4",
  "new",
  "full",
  "luganda",
  "translated",
  "the",
  "movie",
  "part",
  "part1",
  "part2",
  "final",
  "copy",
  "dub",
  "dubbed",
  "x264",
  "x265",
  "1080p",
  "720p",
  "webrip",
  "bluray",
  "series",
  "season",
  "episode",
  "official",
]);

function extractMeaningfulContentTokens(raw: string): string[] {
  return raw
    .toLowerCase()
    .replace(/\b(?:19|20)\d{2}\b/g, " ")
    .replace(/\b(?:s\d{1,2}e\d{1,3}|ep\.?\s*\d{1,3})\b/gi, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !/^\d+$/.test(w) && !FILENAME_NOISE_WORDS.has(w));
}

export type DirectRecordIntegrityAssessment = {
  ok: boolean;
  reason: string | null;
  kind: "valid" | "placeholder_title" | "title_url_mismatch" | "vj_url_mismatch";
};

/**
 * Audits an individual movieslinks.txt record for self-contradicting metadata where the
 * title or VJ column clearly belongs to a completely different film than the MP4 filename
 * (e.g. "Are You The One 51717 | VJ Little T" pointing to "LOGAN LUCKY HD 2024 VJ-ULIO.mp4").
 * Opaque hash filenames (e.g. "0ff44~16.mp4", "download") are treated as valid (never falsely flagged).
 */
export function assessDirectRecordIntegrity(
  record: Pick<ParsedMovieLinkRecord, "title" | "vjName" | "playbackUrl">,
): DirectRecordIntegrityAssessment {
  const title = (record.title ?? "").trim();
  const url = (record.playbackUrl ?? "").trim();
  if (!title || !url) return { ok: true, reason: null, kind: "valid" };

  // 1. Detect bogus synthetic 4-5 digit suffix appended to placeholder series titles
  //    (e.g. "Are You The One 51717", "Lovers Of The Red Sky 33493"), excluding valid years 1950-2030.
  const bogusNumMatch = /\s(\d{4,6})$/.exec(title);
  if (bogusNumMatch?.[1]) {
    const n = Number.parseInt(bogusNumMatch[1], 10);
    if (n < 1950 || n > 2030) {
      return {
        ok: false,
        reason: `Corrupted placeholder title suffix "${bogusNumMatch[1]}"`,
        kind: "placeholder_title",
      };
    }
  }

  let filename = "";
  try {
    const parsed = new URL(url);
    const lastSegment = parsed.pathname.split("/").pop() ?? "";
    filename = decodeURIComponent(lastSegment);
  } catch {
    filename = url.split("/").pop() ?? "";
  }
  const stem = filename.replace(/\.(?:mp4|m3u8|mkv|webm|mov|m4v)$/i, "").trim();
  if (!stem || /^download$/i.test(stem) || /^[a-f0-9~_-]{4,18}$/i.test(stem)) {
    // Opaque storage download path or random short hash filename — cannot contradict metadata
    return { ok: true, reason: null, kind: "valid" };
  }

  // 2. Check explicit "VJ <name>" tag inside filename vs record VJ column
  const fnVjMatch = /\bvj[\s._-]+([a-z]{3,14})\b/i.exec(stem);
  if (fnVjMatch?.[1] && record.vjName) {
    const fnVj = fnVjMatch[1].toLowerCase();
    if (!FILENAME_NON_VJ_WORDS.has(fnVj) && hasConflictingVj(record.vjName, fnVj)) {
      return {
        ok: false,
        reason: `VJ mismatch: record says "${record.vjName}" but file is "${filename}"`,
        kind: "vj_url_mismatch",
      };
    }
  }

  // 3. Check title tokens vs human-readable filename tokens
  const titleTokens = extractMeaningfulContentTokens(title);
  // Strip any trailing "VJ <name>" from filename before comparing title words
  const stemWithoutVj = stem.replace(/\bvj[\s._-]+[a-z0-9._-]+/gi, " ");
  const fileTokens = extractMeaningfulContentTokens(stemWithoutVj);

  if (titleTokens.length >= 2 && fileTokens.length >= 2) {
    const overlap = titleTokens.filter((t) =>
      fileTokens.some((f) => f === t || (t.length >= 4 && f.includes(t)) || (f.length >= 4 && t.includes(f))),
    );
    if (overlap.length === 0) {
      return {
        ok: false,
        reason: `Title "${title}" does not match media file "${filename}"`,
        kind: "title_url_mismatch",
      };
    }
  }

  return { ok: true, reason: null, kind: "valid" };
}

export type UrlUpdateDecision =
  | { action: "update"; reason: string }
  | { action: "keep_existing"; reason: string }
  | { action: "skip_invalid_incoming"; reason: string };

/**
 * Enforces the critical rule:
 * "Never overwrite a valid existing URL without verification."
 */
export function decideUrlUpdate(params: {
  existingUrl: string | null | undefined;
  existingStatus?: string | null | undefined;
  existingVerifiedAt?: string | null | undefined;
  incomingUrl: string | null | undefined;
  forceOverwrite?: boolean | undefined;
}): UrlUpdateDecision {
  const incoming = classifyStreamingUrl(params.incomingUrl);
  if (!incoming.isPlayableDirect || !incoming.normalizedUrl) {
    return {
      action: "skip_invalid_incoming",
      reason: incoming.reason ?? "Incoming URL is not a direct playable stream",
    };
  }

  const existing = classifyStreamingUrl(params.existingUrl);
  if (!existing.isPlayableDirect || !existing.normalizedUrl) {
    return {
      action: "update",
      reason: "Existing movie has no valid direct playback URL",
    };
  }

  if (existing.normalizedUrl === incoming.normalizedUrl) {
    return {
      action: "keep_existing",
      reason: "Existing URL already matches incoming URL",
    };
  }

  const existingBroken =
    params.existingStatus === "expired" ||
    params.existingStatus === "invalid" ||
    params.existingStatus === "unavailable";

  if (existingBroken) {
    return {
      action: "update",
      reason: `Existing URL was verified ${params.existingStatus}; replacing with valid incoming URL`,
    };
  }

  if (params.forceOverwrite) {
    return {
      action: "update",
      reason: "Administrator explicitly requested verified overwrite",
    };
  }

  return {
    action: "keep_existing",
    reason: "Preserved valid existing playback URL (requires verification before overwrite)",
  };
}

/**
 * Controlled exponential backoff schedule for automatic playback retries:
 * attempt 1 -> 1000ms, attempt 2 -> 2000ms, attempt 3 -> 4000ms, capped at 8000ms.
 */
export function computeRetryBackoffMs(attempt: number): number {
  const safeAttempt = Math.max(1, Math.min(6, Math.floor(attempt)));
  return Math.min(8_000, 1_000 * 2 ** (safeAttempt - 1));
}

/**
 * Parses a movieslinks.txt database file with format:
 *   <movieId> | <title> | <vj> | <category> | <streamUrl>
 * Detects duplicates (both duplicate IDs and duplicate URLs), missing URLs,
 * preview-page URLs, invalid/malformed lines, and CDN domain distribution.
 */
export function parseMoviesLinksText(rawText: string): ParsedMoviesLinksSummary {
  const lines = rawText.split(/\r?\n/);
  const byExternalId = new Map<string, ParsedMovieLinkRecord>();
  const duplicateMap = new Map<string, DuplicateRecordEntry>();
  const urlToRecords = new Map<string, { ids: Set<string>; titles: string[] }>();
  const malformedLines: MalformedLineEntry[] = [];
  const domainCounts = new Map<string, { count: number; playableCount: number }>();

  let parsedRecords = 0;
  let directMp4Count = 0;
  let hlsCount = 0;
  let storageshareCount = 0;
  let firebaseStorageCount = 0;
  let supportedMediaCount = 0;
  let missingUrlCount = 0;
  let previewPageCount = 0;
  let invalidUrlCount = 0;

  for (let i = 0; i < lines.length; i++) {
    const lineNumber = i + 1;
    const rawLine = (lines[i] ?? "").trim();
    if (!rawLine) continue;

    const parts = rawLine.split("|").map((p) => p.trim());
    if (parts.length < 5) {
      malformedLines.push({
        lineNumber,
        raw: rawLine.slice(0, 200),
        reason: `Expected 5 pipe-delimited columns, found ${parts.length}`,
      });
      continue;
    }

    const externalMovieId = parts[0] ?? "";
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(externalMovieId)) {
      malformedLines.push({
        lineNumber,
        raw: rawLine.slice(0, 200),
        reason: "Invalid movie ID format",
      });
      continue;
    }

    const title = parts[1] ?? "";
    const vjName = parts[2] ?? "";
    const category = parts[3] ?? "";
    // Join remaining segments in case a URL itself contains a literal '|'
    const rawUrl = parts.slice(4).join("|").trim();
    const classified = classifyStreamingUrl(rawUrl);

    parsedRecords++;

    if (classified.cdnDomain) {
      const prev = domainCounts.get(classified.cdnDomain) ?? { count: 0, playableCount: 0 };
      prev.count += 1;
      if (classified.isPlayableDirect) prev.playableCount += 1;
      domainCounts.set(classified.cdnDomain, prev);
    }

    if (classified.isPlayableDirect && classified.normalizedUrl) {
      const bucket = urlToRecords.get(classified.normalizedUrl) ?? { ids: new Set<string>(), titles: [] };
      if (!bucket.ids.has(externalMovieId)) {
        bucket.ids.add(externalMovieId);
        if (bucket.titles.length < 5) bucket.titles.push(title);
      }
      urlToRecords.set(classified.normalizedUrl, bucket);
    }

    const existing = byExternalId.get(externalMovieId);
    if (existing) {
      existing.isDuplicateId = true;
      existing.duplicateLines.push(lineNumber);

      const dupEntry = duplicateMap.get(externalMovieId) ?? {
        externalMovieId,
        title: existing.title,
        lines: [existing.lineNumber],
        urls: [existing.rawUrl],
      };
      dupEntry.lines.push(lineNumber);
      if (rawUrl && !dupEntry.urls.includes(rawUrl)) {
        dupEntry.urls.push(rawUrl);
      }
      duplicateMap.set(externalMovieId, dupEntry);

      // If existing record had no playable URL and duplicate has a valid one, promote it;
      // otherwise record distinct valid CDN URLs as deterministic authorized fallback sources.
      if (!existing.isPlayableDirect && classified.isPlayableDirect && classified.normalizedUrl) {
        existing.rawUrl = rawUrl;
        existing.playbackUrl = classified.normalizedUrl;
        existing.urlKind = classified.kind;
        existing.cdnDomain = classified.cdnDomain;
        existing.isPlayableDirect = true;
        existing.invalidReason = null;
      } else if (
        classified.isPlayableDirect &&
        classified.normalizedUrl &&
        classified.normalizedUrl !== existing.playbackUrl &&
        !existing.alternativeUrls.includes(classified.normalizedUrl)
      ) {
        existing.alternativeUrls.push(classified.normalizedUrl);
      }
      continue;
    }

    const record: ParsedMovieLinkRecord = {
      lineNumber,
      externalMovieId,
      title,
      vjName,
      category,
      rawUrl,
      playbackUrl: classified.normalizedUrl,
      alternativeUrls: [],
      urlKind: classified.kind,
      cdnDomain: classified.cdnDomain,
      isPlayableDirect: classified.isPlayableDirect,
      isDuplicateId: false,
      duplicateLines: [],
      invalidReason: classified.reason,
    };
    byExternalId.set(externalMovieId, record);
  }

  const records = Array.from(byExternalId.values());
  for (const rec of records) {
    switch (rec.urlKind) {
      case "direct_mp4":
        directMp4Count++;
        break;
      case "hls":
        hlsCount++;
        break;
      case "storageshare":
        storageshareCount++;
        break;
      case "firebase_storage":
        firebaseStorageCount++;
        break;
      case "supported_media":
        supportedMediaCount++;
        break;
      case "missing":
        missingUrlCount++;
        break;
      case "preview_only":
        previewPageCount++;
        break;
      case "invalid":
        invalidUrlCount++;
        break;
    }
  }

  const validDirectCount =
    directMp4Count + hlsCount + storageshareCount + firebaseStorageCount + supportedMediaCount;

  const duplicateUrls: DuplicateUrlEntry[] = [];
  for (const [url, bucket] of urlToRecords.entries()) {
    if (bucket.ids.size > 1) {
      duplicateUrls.push({
        url,
        externalMovieIds: Array.from(bucket.ids),
        titles: bucket.titles,
      });
    }
  }

  const totalDomainLinks = Array.from(domainCounts.values()).reduce((acc, v) => acc + v.count, 0);
  const domainDistribution: DomainDistributionEntry[] = Array.from(domainCounts.entries())
    .map(([domain, stats]) => ({
      domain,
      count: stats.count,
      playableCount: stats.playableCount,
      percent: totalDomainLinks > 0 ? Number(((stats.count / totalDomainLinks) * 100).toFixed(2)) : 0,
    }))
    .sort((a, b) => b.count - a.count);

  return {
    totalLines: lines.length,
    parsedRecords,
    uniqueRecords: records.length,
    validDirectCount,
    directMp4Count,
    hlsCount,
    storageshareCount,
    firebaseStorageCount,
    supportedMediaCount,
    missingUrlCount,
    previewPageCount,
    invalidUrlCount,
    duplicateIdCount: duplicateMap.size,
    duplicateUrlCount: duplicateUrls.length,
    malformedLineCount: malformedLines.length,
    records,
    byExternalId,
    duplicates: Array.from(duplicateMap.values()),
    duplicateUrls,
    malformedLines,
    domainDistribution,
  };
}

// Real-User Core Web Vitals ingestion, validation, storage, and aggregation engine.
// Supports Upstash Redis persistence (when UPSTASH_REDIS_REST_URL + TOKEN are configured)
// with an automatic bounded in-memory ring buffer fallback for dev and single-node deployments.
// Never stores PII, auth tokens, query strings, or sensitive user identifiers.

import { z } from "zod";
import { getServerEnv } from "./env.server";
import {
  getStreamLinkCacheAdminMetrics,
  type StreamLinkCacheAdminSnapshot,
} from "./stream-link-cache.server";

export const WEB_VITAL_NAMES = ["LCP", "CLS", "INP", "FCP", "TTFB"] as const;
export type WebVitalName = (typeof WEB_VITAL_NAMES)[number];

export const WEB_VITAL_RATINGS = ["good", "needs-improvement", "poor"] as const;
export type WebVitalRating = (typeof WEB_VITAL_RATINGS)[number];

export const DEVICE_TYPES = ["mobile", "tablet", "desktop"] as const;
export type DeviceType = (typeof DEVICE_TYPES)[number];

export const CONNECTION_TYPES = ["4g", "3g", "2g", "slow-2g", "unknown"] as const;
export type ConnectionType = (typeof CONNECTION_TYPES)[number];

export const NAVIGATION_TYPES = [
  "navigate",
  "reload",
  "back-forward",
  "back-forward-cache",
  "prerender",
  "restore",
  "unknown",
] as const;
export type NavigationType = (typeof NAVIGATION_TYPES)[number];

export const WEB_VITAL_THRESHOLDS: Record<
  WebVitalName,
  { good: number; poor: number; unit: "ms" | "score"; label: string; description: string }
> = {
  LCP: {
    good: 2500,
    poor: 4000,
    unit: "ms",
    label: "Largest Contentful Paint",
    description: "Measures loading speed of the main hero or cover visual.",
  },
  CLS: {
    good: 0.1,
    poor: 0.25,
    unit: "score",
    label: "Cumulative Layout Shift",
    description: "Measures unexpected visual instability and layout jumps.",
  },
  INP: {
    good: 200,
    poor: 500,
    unit: "ms",
    label: "Interaction to Next Paint",
    description: "Measures click, tap, and keyboard responsiveness latency.",
  },
  FCP: {
    good: 1800,
    poor: 3000,
    unit: "ms",
    label: "First Contentful Paint",
    description: "Time until the browser paints the first visible content.",
  },
  TTFB: {
    good: 800,
    poor: 1800,
    unit: "ms",
    label: "Time to First Byte",
    description: "Server and CDN edge response latency for the document.",
  },
};

export function computeWebVitalRating(name: WebVitalName, value: number): WebVitalRating {
  const t = WEB_VITAL_THRESHOLDS[name];
  if (value <= t.good) return "good";
  if (value <= t.poor) return "needs-improvement";
  return "poor";
}

const UUID_SEGMENT_RE =
  /\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?=\/|$)/gi;
const SENSITIVE_TEXT_RE =
  /(?:Bearer\s+[A-Za-z0-9._~+/-]+=*|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}|[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/gi;

export function sanitizeVitalPath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "/";
  let pathname = trimmed;
  try {
    if (/^https?:\/\//i.test(trimmed)) {
      pathname = new URL(trimmed).pathname;
    } else {
      pathname = trimmed.split(/[?#]/, 1)[0] ?? "/";
    }
  } catch {
    pathname = trimmed.split(/[?#]/, 1)[0] ?? "/";
  }
  if (!pathname.startsWith("/")) {
    pathname = `/${pathname}`;
  }
  // Collapse multiple slashes, normalize UUID segments, strip unsafe characters
  const cleaned = pathname
    .replace(/\/{2,}/g, "/")
    .replace(UUID_SEGMENT_RE, "/:id")
    .replace(/[^a-zA-Z0-9/_.:-]/g, "")
    .slice(0, 120);
  return cleaned || "/";
}

export function sanitizeAttributionText(raw: string | null | undefined, maxLen = 160): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(SENSITIVE_TEXT_RE, "[redacted]")
    .replace(/\?[^\s)]+/g, "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, maxLen);
  return cleaned || null;
}

export const PLAYBACK_EVENT_KINDS = [
  "startup",
  "rebuffer",
  "error",
  "stream-fail",
  "summary",
] as const;
export type PlaybackEventKind = (typeof PLAYBACK_EVENT_KINDS)[number];

export const PLAYBACK_PROVIDERS = [
  "munowatch",
  "yocinema",
  "axis",
  "bunny",
  "storage",
  "direct",
  "live",
  "unknown",
] as const;
export type PlaybackProvider = (typeof PLAYBACK_PROVIDERS)[number];

export const PLAYBACK_FORMATS = ["hls", "mp4", "unknown"] as const;
export type PlaybackFormat = (typeof PLAYBACK_FORMATS)[number];

const SingleWebVitalSchema = z
  .object({
    name: z.enum(WEB_VITAL_NAMES),
    value: z.number().finite().min(0).max(120_000),
    rating: z.enum(WEB_VITAL_RATINGS).optional(),
    path: z.string().min(1).max(300),
    attributionTarget: z.string().max(240).nullable().optional(),
    attributionDetail: z.string().max(240).nullable().optional(),
    deviceType: z.enum(DEVICE_TYPES).optional().default("desktop"),
    connectionType: z.enum(CONNECTION_TYPES).optional().default("unknown"),
    navigationType: z.enum(NAVIGATION_TYPES).optional().default("unknown"),
    viewportWidth: z.number().int().min(0).max(10_000).optional().default(0),
    timestamp: z.number().int().positive().optional(),
  })
  .strict();

export const SinglePlaybackEventSchema = z
  .object({
    kind: z.enum(PLAYBACK_EVENT_KINDS),
    path: z.string().min(1).max(300),
    provider: z.enum(PLAYBACK_PROVIDERS).optional().default("unknown"),
    format: z.enum(PLAYBACK_FORMATS).optional().default("unknown"),
    streamFetchMs: z.number().finite().min(0).max(180_000).optional(),
    playerInitMs: z.number().finite().min(0).max(180_000).optional(),
    timeToFirstFrameMs: z.number().finite().min(0).max(180_000).optional(),
    rebufferCount: z.number().int().min(0).max(500).optional(),
    rebufferDurationMs: z.number().finite().min(0).max(180_000).optional(),
    resolution: z.number().int().min(0).max(4320).optional(),
    errorCode: z.string().max(120).optional(),
    deviceType: z.enum(DEVICE_TYPES).optional().default("desktop"),
    connectionType: z.enum(CONNECTION_TYPES).optional().default("unknown"),
    timestamp: z.number().int().positive().optional(),
  })
  .strict();

export const WebVitalsIngestSchema = z.union([
  z
    .object({
      metrics: z.array(SingleWebVitalSchema).min(1).max(25),
    })
    .strict(),
  z
    .object({
      playbackEvents: z.array(SinglePlaybackEventSchema).min(1).max(20),
    })
    .strict(),
  SingleWebVitalSchema,
]);

export type StoredPlaybackEvent = {
  id: string;
  kind: PlaybackEventKind;
  path: string;
  provider: PlaybackProvider;
  format: PlaybackFormat;
  streamFetchMs: number | null;
  playerInitMs: number | null;
  timeToFirstFrameMs: number | null;
  rebufferCount: number;
  rebufferDurationMs: number;
  resolution: number | null;
  errorCode: string | null;
  deviceType: DeviceType;
  connectionType: ConnectionType;
  timestamp: number;
};

export type StreamingProviderRow = {
  provider: PlaybackProvider;
  startups: number;
  streamFetchP75Ms: number | null;
  playerInitP75Ms: number | null;
  ttffP75Ms: number | null;
  rebuffers: number;
  rebufferDurationMs: number;
  errors: number;
};

export type StreamingPerformanceSummary = {
  totalEvents: number;
  totalStartups: number;
  streamFetchP50Ms: number | null;
  streamFetchP75Ms: number | null;
  playerInitAvgMs: number | null;
  playerInitP50Ms: number | null;
  playerInitP75Ms: number | null;
  ttffAvgMs: number | null;
  ttffP50Ms: number | null;
  ttffP75Ms: number | null;
  ttffP95Ms: number | null;
  totalRebuffers: number;
  totalRebufferDurationMs: number;
  totalErrors: number;
  totalStreamFails: number;
  errorRatePct: number;
  byProvider: StreamingProviderRow[];
  recentEvents: StoredPlaybackEvent[];
};

export type StoredWebVitalSample = {
  id: string;
  name: WebVitalName;
  value: number;
  rating: WebVitalRating;
  path: string;
  attributionTarget: string | null;
  attributionDetail: string | null;
  deviceType: DeviceType;
  connectionType: ConnectionType;
  navigationType: NavigationType;
  viewportWidth: number;
  timestamp: number;
};

export type MetricAggregate = {
  name: WebVitalName;
  label: string;
  unit: "ms" | "score";
  goodThreshold: number;
  poorThreshold: number;
  count: number;
  p50: number | null;
  p75: number | null;
  p95: number | null;
  avg: number | null;
  goodCount: number;
  needsImprovementCount: number;
  poorCount: number;
  goodPct: number;
  needsImprovementPct: number;
  poorPct: number;
  status: WebVitalRating | "no-data";
};

export type RoutePerformanceRow = {
  path: string;
  samples: number;
  lcpP75: number | null;
  clsP75: number | null;
  inpP75: number | null;
  fcpP75: number | null;
  ttfbP75: number | null;
  poorCount: number;
  status: WebVitalRating;
};

export type PerformanceCulprit = {
  metric: WebVitalName;
  path: string;
  target: string;
  detail: string | null;
  occurrences: number;
  p75Value: number;
  maxValue: number;
  rating: WebVitalRating;
  hint: string;
  lastSeenAt: number;
};

export type TimeSeriesBucket = {
  label: string;
  timestamp: number;
  lcpP75: number | null;
  clsP75: number | null;
  inpP75: number | null;
  samples: number;
};

export type WebVitalsDashboardFilter = {
  windowHours?: number | undefined;
  deviceType?: DeviceType | "all" | undefined;
  routeQuery?: string | undefined;
};

export type WebVitalsDashboardSummary = {
  totalSamples: number;
  uniqueRoutes: number;
  storageBackend: "upstash" | "memory";
  generatedAt: number;
  metrics: Record<WebVitalName, MetricAggregate>;
  routes: RoutePerformanceRow[];
  culprits: PerformanceCulprit[];
  timeline: TimeSeriesBucket[];
  deviceBreakdown: Array<{ device: DeviceType; count: number; pct: number }>;
  recentSamples: StoredWebVitalSample[];
  streaming: StreamingPerformanceSummary;
  streamLinkCache: StreamLinkCacheAdminSnapshot;
};

const MAX_BUFFER_SAMPLES = 2500;
const MAX_PLAYBACK_EVENTS = 500;
const REDIS_VITALS_KEY = "ms:vitals:v1:samples";
const REDIS_PLAYBACK_KEY = "ms:vitals:v1:playback";

const globalVitals = globalThis as unknown as {
  __msWebVitalsBuffer?: StoredWebVitalSample[];
  __msPlaybackBuffer?: StoredPlaybackEvent[];
};

function getMemoryBuffer(): StoredWebVitalSample[] {
  return (globalVitals.__msWebVitalsBuffer ??= []);
}

function getPlaybackMemoryBuffer(): StoredPlaybackEvent[] {
  return (globalVitals.__msPlaybackBuffer ??= []);
}

type UpstashConfig = { url: string; token: string };

function resolveUpstashConfig(
  env: Record<string, string | undefined> = process.env,
): UpstashConfig | null {
  const rawUrl = getServerEnv("UPSTASH_REDIS_REST_URL", env);
  const token = getServerEnv("UPSTASH_REDIS_REST_TOKEN", env);
  if (!rawUrl || !token) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") return null;
    return { url: parsed.origin + parsed.pathname.replace(/\/$/, ""), token };
  } catch {
    return null;
  }
}

async function upstashPipeline(
  cfg: UpstashConfig,
  commands: Array<Array<string | number>>,
): Promise<Array<{ result?: unknown; error?: string }> | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1200);
  try {
    const res = await fetch(`${cfg.url}/pipeline`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(commands),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Array<{ result?: unknown; error?: string }>;
    return Array.isArray(data) ? data : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function normalizeSample(
  raw: z.infer<typeof SingleWebVitalSchema>,
  nowMs: number,
): StoredWebVitalSample {
  const value =
    raw.name === "CLS"
      ? Number(Math.min(raw.value, 20).toFixed(4))
      : Math.round(Math.min(raw.value, 120_000));
  const rating = computeWebVitalRating(raw.name, value);
  const ts =
    typeof raw.timestamp === "number" &&
    raw.timestamp > nowMs - 7 * 86400_000 &&
    raw.timestamp <= nowMs + 60_000
      ? raw.timestamp
      : nowMs;

  return {
    id: `${ts}-${Math.random().toString(36).slice(2, 8)}`,
    name: raw.name,
    value,
    rating,
    path: sanitizeVitalPath(raw.path),
    attributionTarget: sanitizeAttributionText(raw.attributionTarget, 160),
    attributionDetail: sanitizeAttributionText(raw.attributionDetail, 180),
    deviceType: raw.deviceType,
    connectionType: raw.connectionType,
    navigationType: raw.navigationType,
    viewportWidth: raw.viewportWidth,
    timestamp: ts,
  };
}

function normalizePlaybackEvent(
  raw: z.infer<typeof SinglePlaybackEventSchema>,
  nowMs: number,
): StoredPlaybackEvent {
  const ts =
    typeof raw.timestamp === "number" &&
    raw.timestamp > nowMs - 7 * 86400_000 &&
    raw.timestamp <= nowMs + 60_000
      ? raw.timestamp
      : nowMs;

  return {
    id: `${ts}-${Math.random().toString(36).slice(2, 8)}`,
    kind: raw.kind,
    path: sanitizeVitalPath(raw.path),
    provider: raw.provider,
    format: raw.format,
    streamFetchMs: typeof raw.streamFetchMs === "number" ? Math.round(raw.streamFetchMs) : null,
    playerInitMs: typeof raw.playerInitMs === "number" ? Math.round(raw.playerInitMs) : null,
    timeToFirstFrameMs:
      typeof raw.timeToFirstFrameMs === "number" ? Math.round(raw.timeToFirstFrameMs) : null,
    rebufferCount: typeof raw.rebufferCount === "number" ? Math.round(raw.rebufferCount) : 0,
    rebufferDurationMs:
      typeof raw.rebufferDurationMs === "number" ? Math.round(raw.rebufferDurationMs) : 0,
    resolution: typeof raw.resolution === "number" && raw.resolution > 0 ? raw.resolution : null,
    errorCode: sanitizeAttributionText(raw.errorCode, 64),
    deviceType: raw.deviceType,
    connectionType: raw.connectionType,
    timestamp: ts,
  };
}

export async function recordWebVitalsPayload(
  payload: z.infer<typeof WebVitalsIngestSchema>,
): Promise<{ accepted: number; backend: "upstash" | "memory" }> {
  const nowMs = Date.now();
  const upstash = resolveUpstashConfig();

  if ("playbackEvents" in payload) {
    const events = payload.playbackEvents.map((ev) => normalizePlaybackEvent(ev, nowMs));
    const pBuf = getPlaybackMemoryBuffer();
    for (const ev of events) {
      pBuf.push(ev);
    }
    if (pBuf.length > MAX_PLAYBACK_EVENTS) {
      pBuf.splice(0, pBuf.length - MAX_PLAYBACK_EVENTS);
    }

    if (upstash && events.length > 0) {
      const serialized = events.map((e) => JSON.stringify(e));
      const res = await upstashPipeline(upstash, [
        ["LPUSH", REDIS_PLAYBACK_KEY, ...serialized],
        ["LTRIM", REDIS_PLAYBACK_KEY, 0, MAX_PLAYBACK_EVENTS - 1],
      ]);
      if (res && !res[0]?.error) {
        return { accepted: events.length, backend: "upstash" };
      }
    }

    return { accepted: events.length, backend: "memory" };
  }

  const list = "metrics" in payload ? payload.metrics : [payload];
  const samples = list.map((item) => normalizeSample(item, nowMs));

  const buf = getMemoryBuffer();
  for (const s of samples) {
    buf.push(s);
  }
  if (buf.length > MAX_BUFFER_SAMPLES) {
    buf.splice(0, buf.length - MAX_BUFFER_SAMPLES);
  }

  if (upstash && samples.length > 0) {
    const serialized = samples.map((s) => JSON.stringify(s));
    const res = await upstashPipeline(upstash, [
      ["LPUSH", REDIS_VITALS_KEY, ...serialized],
      ["LTRIM", REDIS_VITALS_KEY, 0, MAX_BUFFER_SAMPLES - 1],
    ]);
    if (res && !res[0]?.error) {
      return { accepted: samples.length, backend: "upstash" };
    }
  }

  return { accepted: samples.length, backend: "memory" };
}

async function loadAllSamples(): Promise<{
  samples: StoredWebVitalSample[];
  backend: "upstash" | "memory";
}> {
  const upstash = resolveUpstashConfig();
  if (upstash) {
    const res = await upstashPipeline(upstash, [
      ["LRANGE", REDIS_VITALS_KEY, 0, MAX_BUFFER_SAMPLES - 1],
    ]);
    const rawItems = res?.[0]?.result;
    if (Array.isArray(rawItems) && rawItems.length > 0) {
      const parsed: StoredWebVitalSample[] = [];
      for (const entry of rawItems) {
        if (typeof entry !== "string") continue;
        try {
          const item = JSON.parse(entry) as StoredWebVitalSample;
          if (item && typeof item.name === "string" && typeof item.value === "number") {
            parsed.push(item);
          }
        } catch {
          // Ignore corrupted entry
        }
      }
      if (parsed.length > 0) {
        return { samples: parsed, backend: "upstash" };
      }
    }
  }
  return { samples: [...getMemoryBuffer()], backend: "memory" };
}

async function loadAllPlaybackEvents(): Promise<StoredPlaybackEvent[]> {
  const upstash = resolveUpstashConfig();
  if (upstash) {
    const res = await upstashPipeline(upstash, [
      ["LRANGE", REDIS_PLAYBACK_KEY, 0, MAX_PLAYBACK_EVENTS - 1],
    ]);
    const rawItems = res?.[0]?.result;
    if (Array.isArray(rawItems) && rawItems.length > 0) {
      const parsed: StoredPlaybackEvent[] = [];
      for (const entry of rawItems) {
        if (typeof entry !== "string") continue;
        try {
          const item = JSON.parse(entry) as StoredPlaybackEvent;
          if (item && typeof item.kind === "string" && typeof item.provider === "string") {
            parsed.push(item);
          }
        } catch {
          // Ignore corrupted entry
        }
      }
      if (parsed.length > 0) {
        return parsed;
      }
    }
  }
  return [...getPlaybackMemoryBuffer()];
}

export async function clearWebVitalsSamples(): Promise<{ cleared: boolean }> {
  const buf = getMemoryBuffer();
  buf.length = 0;
  const pBuf = getPlaybackMemoryBuffer();
  pBuf.length = 0;

  const upstash = resolveUpstashConfig();
  if (upstash) {
    await upstashPipeline(upstash, [["DEL", REDIS_VITALS_KEY, REDIS_PLAYBACK_KEY]]);
  }
  return { cleared: true };
}

function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx] ?? null;
}

function roundMetricValue(name: WebVitalName, value: number | null): number | null {
  if (value === null) return null;
  return name === "CLS" ? Number(value.toFixed(4)) : Math.round(value);
}

function getOptimizationHint(metric: WebVitalName, target: string): string {
  switch (metric) {
    case "CLS":
      if (/img|picture|poster|cover|hero/i.test(target)) {
        return "Add explicit width/height and aspect-ratio classes so images reserve layout space before decoding.";
      }
      if (/font|h1|h2|text|title/i.test(target)) {
        return "Use font-display: swap with matched fallback metrics to prevent text reflow on webfont load.";
      }
      return "Reserve fixed container dimensions or skeleton height to stop late-injected content from pushing layout.";
    case "LCP":
      if (/img|hero|poster|backdrop/i.test(target)) {
        return "Serve responsive AVIF/WebP via Cloudflare Image Resizing with fetchPriority='high' and eager loading.";
      }
      return "Preload critical above-the-fold resources and minimize render-blocking scripts before first paint.";
    case "INP":
      return "Break up synchronous click/input handlers, memoize heavy child trees, and defer secondary updates with startTransition.";
    case "FCP":
      return "Inline critical CSS and leverage Cloudflare edge SWR caching for public HTML pages.";
    case "TTFB":
      return "Enable Cloudflare edge caching for public catalog routes and keep server loaders parallelized.";
  }
}

export function aggregateStreamingPerformance(
  allEvents: StoredPlaybackEvent[],
  filter: WebVitalsDashboardFilter = {},
): StreamingPerformanceSummary {
  const nowMs = Date.now();
  const windowHours = filter.windowHours ?? 24;
  const minTs = windowHours > 0 ? nowMs - windowHours * 3600_000 : 0;
  const deviceFilter = filter.deviceType && filter.deviceType !== "all" ? filter.deviceType : null;
  const routeQuery = filter.routeQuery?.trim().toLowerCase() ?? "";

  const events = allEvents.filter((e) => {
    if (minTs > 0 && e.timestamp < minTs) return false;
    if (deviceFilter && e.deviceType !== deviceFilter) return false;
    if (routeQuery && !e.path.toLowerCase().includes(routeQuery)) return false;
    return true;
  });

  const sortedNum = (vals: Array<number | null | undefined>) =>
    vals.filter((v): v is number => typeof v === "number" && Number.isFinite(v)).sort((a, b) => a - b);

  const startups = events.filter((e) => e.kind === "startup");
  const streamFetches = sortedNum(events.map((e) => e.streamFetchMs));
  const playerInits = sortedNum(startups.map((e) => e.playerInitMs));
  const ttffs = sortedNum(startups.map((e) => e.timeToFirstFrameMs));

  let totalRebuffers = 0;
  let totalRebufferDurationMs = 0;
  let totalErrors = 0;
  let totalStreamFails = 0;

  for (const e of events) {
    if (e.kind === "rebuffer") {
      totalRebuffers += Math.max(1, e.rebufferCount);
      totalRebufferDurationMs += e.rebufferDurationMs;
    } else if (e.kind === "error") {
      totalErrors += 1;
    } else if (e.kind === "stream-fail") {
      totalStreamFails += 1;
    }
  }

  const totalAttempts = startups.length + totalErrors + totalStreamFails;
  const errorRatePct =
    totalAttempts > 0
      ? Number((((totalErrors + totalStreamFails) / totalAttempts) * 100).toFixed(1))
      : 0;

  const byProviderMap = new Map<PlaybackProvider, StoredPlaybackEvent[]>();
  for (const e of events) {
    const list = byProviderMap.get(e.provider) ?? [];
    list.push(e);
    byProviderMap.set(e.provider, list);
  }

  const byProvider: StreamingProviderRow[] = [];
  for (const [provider, list] of byProviderMap.entries()) {
    const pStartups = list.filter((x) => x.kind === "startup");
    const pFetch = sortedNum(list.map((x) => x.streamFetchMs));
    const pInit = sortedNum(pStartups.map((x) => x.playerInitMs));
    const pTtff = sortedNum(pStartups.map((x) => x.timeToFirstFrameMs));
    const pRebuffers = list
      .filter((x) => x.kind === "rebuffer")
      .reduce((acc, x) => acc + Math.max(1, x.rebufferCount), 0);
    const pRebufferDur = list
      .filter((x) => x.kind === "rebuffer")
      .reduce((acc, x) => acc + x.rebufferDurationMs, 0);
    const pErrors = list.filter((x) => x.kind === "error" || x.kind === "stream-fail").length;

    byProvider.push({
      provider,
      startups: pStartups.length,
      streamFetchP75Ms: percentile(pFetch, 75),
      playerInitP75Ms: percentile(pInit, 75),
      ttffP75Ms: percentile(pTtff, 75),
      rebuffers: pRebuffers,
      rebufferDurationMs: pRebufferDur,
      errors: pErrors,
    });
  }

  byProvider.sort((a, b) => b.startups - a.startups || b.errors - a.errors);

  const recentEvents = [...events].sort((a, b) => b.timestamp - a.timestamp).slice(0, 25);
  const avgNum = (vals: number[]): number | null =>
    vals.length > 0 ? Math.round(vals.reduce((acc, v) => acc + v, 0) / vals.length) : null;

  return {
    totalEvents: events.length,
    totalStartups: startups.length,
    streamFetchP50Ms: percentile(streamFetches, 50),
    streamFetchP75Ms: percentile(streamFetches, 75),
    playerInitAvgMs: avgNum(playerInits),
    playerInitP50Ms: percentile(playerInits, 50),
    playerInitP75Ms: percentile(playerInits, 75),
    ttffAvgMs: avgNum(ttffs),
    ttffP50Ms: percentile(ttffs, 50),
    ttffP75Ms: percentile(ttffs, 75),
    ttffP95Ms: percentile(ttffs, 95),
    totalRebuffers,
    totalRebufferDurationMs,
    totalErrors,
    totalStreamFails,
    errorRatePct,
    byProvider,
    recentEvents,
  };
}

export function aggregateWebVitals(
  allSamples: StoredWebVitalSample[],
  filter: WebVitalsDashboardFilter = {},
  backend: "upstash" | "memory" = "memory",
  allPlaybackEvents: StoredPlaybackEvent[] = [],
): WebVitalsDashboardSummary {
  const nowMs = Date.now();
  const windowHours = filter.windowHours ?? 24;
  const minTs = windowHours > 0 ? nowMs - windowHours * 3600_000 : 0;
  const deviceFilter = filter.deviceType && filter.deviceType !== "all" ? filter.deviceType : null;
  const routeQuery = filter.routeQuery?.trim().toLowerCase() ?? "";

  const samples = allSamples.filter((s) => {
    if (minTs > 0 && s.timestamp < minTs) return false;
    if (deviceFilter && s.deviceType !== deviceFilter) return false;
    if (routeQuery && !s.path.toLowerCase().includes(routeQuery)) return false;
    return true;
  });

  // 1. Per-metric summary
  const metrics = {} as Record<WebVitalName, MetricAggregate>;
  for (const name of WEB_VITAL_NAMES) {
    const meta = WEB_VITAL_THRESHOLDS[name];
    const items = samples.filter((s) => s.name === name);
    const values = items.map((s) => s.value).sort((a, b) => a - b);
    const count = items.length;
    const goodCount = items.filter((s) => s.rating === "good").length;
    const needsImprovementCount = items.filter((s) => s.rating === "needs-improvement").length;
    const poorCount = items.filter((s) => s.rating === "poor").length;
    const p75 = roundMetricValue(name, percentile(values, 75));
    const avg =
      count > 0
        ? roundMetricValue(name, values.reduce((acc, v) => acc + v, 0) / count)
        : null;

    metrics[name] = {
      name,
      label: meta.label,
      unit: meta.unit,
      goodThreshold: meta.good,
      poorThreshold: meta.poor,
      count,
      p50: roundMetricValue(name, percentile(values, 50)),
      p75,
      p95: roundMetricValue(name, percentile(values, 95)),
      avg,
      goodCount,
      needsImprovementCount,
      poorCount,
      goodPct: count > 0 ? Math.round((goodCount / count) * 100) : 0,
      needsImprovementPct: count > 0 ? Math.round((needsImprovementCount / count) * 100) : 0,
      poorPct: count > 0 ? Math.round((poorCount / count) * 100) : 0,
      status: p75 === null ? "no-data" : computeWebVitalRating(name, p75),
    };
  }

  // 2. Per-route breakdown
  const byRoute = new Map<string, StoredWebVitalSample[]>();
  for (const s of samples) {
    const bucket = byRoute.get(s.path) ?? [];
    bucket.push(s);
    byRoute.set(s.path, bucket);
  }

  const routes: RoutePerformanceRow[] = [];
  for (const [routePath, items] of byRoute.entries()) {
    const p75Of = (name: WebVitalName): number | null => {
      const vals = items
        .filter((x) => x.name === name)
        .map((x) => x.value)
        .sort((a, b) => a - b);
      return roundMetricValue(name, percentile(vals, 75));
    };
    const lcpP75 = p75Of("LCP");
    const clsP75 = p75Of("CLS");
    const inpP75 = p75Of("INP");
    const fcpP75 = p75Of("FCP");
    const ttfbP75 = p75Of("TTFB");

    const ratings: WebVitalRating[] = [];
    if (lcpP75 !== null) ratings.push(computeWebVitalRating("LCP", lcpP75));
    if (clsP75 !== null) ratings.push(computeWebVitalRating("CLS", clsP75));
    if (inpP75 !== null) ratings.push(computeWebVitalRating("INP", inpP75));

    const status: WebVitalRating = ratings.includes("poor")
      ? "poor"
      : ratings.includes("needs-improvement")
        ? "needs-improvement"
        : "good";

    routes.push({
      path: routePath,
      samples: items.length,
      lcpP75,
      clsP75,
      inpP75,
      fcpP75,
      ttfbP75,
      poorCount: items.filter((x) => x.rating === "poor").length,
      status,
    });
  }

  const statusRank: Record<WebVitalRating, number> = {
    poor: 0,
    "needs-improvement": 1,
    good: 2,
  };
  routes.sort(
    (a, b) =>
      statusRank[a.status] - statusRank[b.status] ||
      b.poorCount - a.poorCount ||
      b.samples - a.samples,
  );

  // 3. Layout shift (CLS), LCP, and lag (INP) culprits grouped by (metric, path, attributionTarget)
  const culpritMap = new Map<string, StoredWebVitalSample[]>();
  for (const s of samples) {
    if (s.name !== "CLS" && s.name !== "LCP" && s.name !== "INP") continue;
    if (!s.attributionTarget && s.rating === "good") continue;
    const target = s.attributionTarget ?? "(document root)";
    const key = `${s.name}||${s.path}||${target}`;
    const list = culpritMap.get(key) ?? [];
    list.push(s);
    culpritMap.set(key, list);
  }

  const culprits: PerformanceCulprit[] = [];
  for (const items of culpritMap.values()) {
    const first = items[0]!;
    const vals = items.map((i) => i.value).sort((a, b) => a - b);
    const p75Val = roundMetricValue(first.name, percentile(vals, 75)) ?? 0;
    const maxVal = roundMetricValue(first.name, vals[vals.length - 1] ?? 0) ?? 0;
    const target = first.attributionTarget ?? "(document root)";
    const rating = computeWebVitalRating(first.name, p75Val);
    const latest = items.reduce((a, b) => (b.timestamp > a.timestamp ? b : a), first);

    culprits.push({
      metric: first.name,
      path: first.path,
      target,
      detail: latest.attributionDetail,
      occurrences: items.length,
      p75Value: p75Val,
      maxValue: maxVal,
      rating,
      hint: getOptimizationHint(first.name, target),
      lastSeenAt: latest.timestamp,
    });
  }

  culprits.sort(
    (a, b) =>
      statusRank[a.rating] - statusRank[b.rating] ||
      b.occurrences - a.occurrences ||
      b.p75Value - a.p75Value,
  );

  // 4. Time-series buckets (12 evenly spaced buckets across window)
  const effectiveWindowMs =
    windowHours > 0
      ? windowHours * 3600_000
      : Math.max(
          3600_000,
          samples.length > 0
            ? nowMs - Math.min(...samples.map((s) => s.timestamp))
            : 24 * 3600_000,
        );
  const bucketCount = 12;
  const bucketMs = Math.max(60_000, Math.ceil(effectiveWindowMs / bucketCount));
  const startMs = nowMs - bucketMs * bucketCount;

  const timeline: TimeSeriesBucket[] = [];
  for (let i = 0; i < bucketCount; i++) {
    const bStart = startMs + i * bucketMs;
    const bEnd = bStart + bucketMs;
    const bItems = samples.filter((s) => s.timestamp >= bStart && s.timestamp < bEnd);
    const p75Bucket = (name: WebVitalName) => {
      const vals = bItems
        .filter((s) => s.name === name)
        .map((s) => s.value)
        .sort((a, b) => a - b);
      return roundMetricValue(name, percentile(vals, 75));
    };
    const d = new Date(bEnd);
    const label =
      effectiveWindowMs > 48 * 3600_000
        ? `${d.getUTCMonth() + 1}/${d.getUTCDate()}`
        : `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;

    timeline.push({
      label,
      timestamp: bEnd,
      lcpP75: p75Bucket("LCP"),
      clsP75: p75Bucket("CLS"),
      inpP75: p75Bucket("INP"),
      samples: bItems.length,
    });
  }

  // 5. Device breakdown
  const deviceBreakdown = DEVICE_TYPES.map((device) => {
    const count = samples.filter((s) => s.deviceType === device).length;
    return {
      device,
      count,
      pct: samples.length > 0 ? Math.round((count / samples.length) * 100) : 0,
    };
  });

  const recentSamples = [...samples]
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, 40);

  return {
    totalSamples: samples.length,
    uniqueRoutes: byRoute.size,
    storageBackend: backend,
    generatedAt: nowMs,
    metrics,
    routes: routes.slice(0, 30),
    culprits: culprits.slice(0, 30),
    timeline,
    deviceBreakdown,
    recentSamples,
    streaming: aggregateStreamingPerformance(allPlaybackEvents, filter),
    streamLinkCache: getStreamLinkCacheAdminMetrics(nowMs),
  };
}

export async function getWebVitalsDashboardSummary(
  filter: WebVitalsDashboardFilter = {},
): Promise<WebVitalsDashboardSummary> {
  const [{ samples, backend }, playbackEvents] = await Promise.all([
    loadAllSamples(),
    loadAllPlaybackEvents(),
  ]);
  return aggregateWebVitals(samples, filter, backend, playbackEvents);
}

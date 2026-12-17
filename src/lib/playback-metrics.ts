// Client-side video playback quality selection & performance telemetry collector.
// Measures: stream info fetch time, player init time, time to first frame, buffering frequency/duration,
// and playback/stream errors. Sends zero PII, tokens, or signed URLs.

export type PlaybackFormat = "hls" | "mp4" | "unknown";
export type PlaybackProvider =
  | "munowatch"
  | "yocinema"
  | "axis"
  | "bunny"
  | "storage"
  | "direct"
  | "live"
  | "unknown";
export type PlaybackEventKind = "startup" | "rebuffer" | "error" | "stream-fail" | "summary";

export type NetworkHint = {
  saveData?: boolean | undefined;
  effectiveType?: string | undefined;
  downlink?: number | undefined;
  isMobile?: boolean | undefined;
};

export type QualityCandidate = {
  resolution: number;
  url: string;
  sizeMb?: number | null | undefined;
};

export type PlaybackTelemetryContext = {
  provider?: PlaybackProvider | undefined;
  mediaType?: "movie" | "episode" | "axis" | "live" | undefined;
  streamFetchMs?: number | undefined;
  clickStartedAt?: number | undefined;
};

export type PlaybackMetricPayload = {
  kind: PlaybackEventKind;
  path: string;
  provider: PlaybackProvider;
  format: PlaybackFormat;
  streamFetchMs?: number | undefined;
  playerInitMs?: number | undefined;
  timeToFirstFrameMs?: number | undefined;
  rebufferCount?: number | undefined;
  rebufferDurationMs?: number | undefined;
  resolution?: number | undefined;
  errorCode?: string | undefined;
  deviceType: "mobile" | "tablet" | "desktop";
  connectionType: "4g" | "3g" | "2g" | "slow-2g" | "unknown";
  timestamp: number;
};

/** Reads browser Network Information hints safely (graceful fallback on Safari/Firefox). */
export function readNetworkHint(): NetworkHint {
  const isMobile = typeof window !== "undefined" ? window.innerWidth < 768 : undefined;
  if (typeof navigator === "undefined") {
    return isMobile !== undefined ? { isMobile } : {};
  }
  const conn = (navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string; downlink?: number };
  }).connection;
  if (!conn) {
    return isMobile !== undefined ? { isMobile } : {};
  }
  return {
    saveData: Boolean(conn.saveData),
    effectiveType: typeof conn.effectiveType === "string" ? conn.effectiveType : undefined,
    downlink: typeof conn.downlink === "number" && Number.isFinite(conn.downlink) ? conn.downlink : undefined,
    isMobile,
  };
}

/**
 * Selects an optimal starting MP4 quality based on available network bandwidth and device class.
 * Starts slower/mobile connections (and oversized multi-hundred-MB MP4s) on lighter 360p/480p
 * renditions for rapid playback startup; users can always manually switch higher in Settings.
 */
export function selectAdaptiveMp4Quality<T extends QualityCandidate>(
  qualities: T[],
  hint: NetworkHint = readNetworkHint(),
  maxAutoResolution = 1080,
): T | null {
  if (!qualities.length) return null;
  const sortedDesc = [...qualities].sort((a, b) => (b.resolution || 0) - (a.resolution || 0));

  let maxRes = Math.min(1080, Math.max(360, maxAutoResolution));
  const eff = (hint.effectiveType ?? "").toLowerCase();
  const dl = hint.downlink;
  const isCappedDirectMp4 = maxAutoResolution <= 720;

  if (
    hint.saveData ||
    eff === "slow-2g" ||
    eff === "2g" ||
    (isCappedDirectMp4 && typeof dl === "number" && dl > 0 && dl < 1.5)
  ) {
    maxRes = Math.min(maxRes, 360);
  } else if (
    eff === "3g" ||
    (typeof dl === "number" && dl > 0 && dl < (isCappedDirectMp4 ? 5 : 1.8)) ||
    (isCappedDirectMp4 && hint.isMobile && !(typeof dl === "number" && dl >= 6))
  ) {
    maxRes = Math.min(maxRes, 480);
  } else if (typeof dl === "number" && dl > 0 && dl < 5) {
    maxRes = Math.min(maxRes, 720);
  }

  let preferred = sortedDesc.find((q) => q.resolution > 0 && q.resolution <= maxRes);
  // If an auto-picked 720p direct MP4 is heavy (> 500 MB) and connection speed isn't confirmed fast (>= 8 Mbps),
  // start on 480p instead so first-frame startup stays snappy across mobile and home Wi-Fi.
  if (
    isCappedDirectMp4 &&
    preferred &&
    preferred.resolution >= 720 &&
    typeof preferred.sizeMb === "number" &&
    preferred.sizeMb > 500 &&
    !(typeof dl === "number" && dl >= 8)
  ) {
    const lighter = sortedDesc.find((q) => q.resolution > 0 && q.resolution <= 480);
    if (lighter) preferred = lighter;
  }
  if (preferred) return preferred;
  // If every rendition exceeds maxRes, pick the lightest rendition available.
  return sortedDesc[sortedDesc.length - 1] ?? sortedDesc[0] ?? null;
}

function detectDeviceType(): "mobile" | "tablet" | "desktop" {
  if (typeof window === "undefined") return "desktop";
  const w = window.innerWidth;
  if (w < 640) return "mobile";
  if (w < 1024) return "tablet";
  return "desktop";
}

function detectConnectionType(): "4g" | "3g" | "2g" | "slow-2g" | "unknown" {
  const eff = (readNetworkHint().effectiveType ?? "").toLowerCase();
  if (eff === "4g" || eff === "3g" || eff === "2g" || eff === "slow-2g") {
    return eff;
  }
  return "unknown";
}

function safeCurrentPath(): string {
  if (typeof window === "undefined") return "/watch";
  return window.location.pathname || "/watch";
}

function clampMs(val: number | undefined): number | undefined {
  if (typeof val !== "number" || !Number.isFinite(val) || val < 0) return undefined;
  return Math.min(180_000, Math.round(val));
}

/** Sends a playback performance event asynchronously to /api/vitals without blocking playback. */
export function reportPlaybackMetric(
  input: Omit<PlaybackMetricPayload, "path" | "deviceType" | "connectionType" | "timestamp"> & {
    path?: string | undefined;
  },
): void {
  if (typeof window === "undefined") return;

  const streamFetchMs = clampMs(input.streamFetchMs);
  const playerInitMs = clampMs(input.playerInitMs);
  const timeToFirstFrameMs = clampMs(input.timeToFirstFrameMs);
  const rebufferDurationMs = clampMs(input.rebufferDurationMs);

  const event: PlaybackMetricPayload = {
    kind: input.kind,
    path: input.path ?? safeCurrentPath(),
    provider: input.provider,
    format: input.format,
    ...(streamFetchMs !== undefined ? { streamFetchMs } : {}),
    ...(playerInitMs !== undefined ? { playerInitMs } : {}),
    ...(timeToFirstFrameMs !== undefined ? { timeToFirstFrameMs } : {}),
    ...(typeof input.rebufferCount === "number" && input.rebufferCount >= 0
      ? { rebufferCount: Math.min(500, Math.round(input.rebufferCount)) }
      : {}),
    ...(rebufferDurationMs !== undefined ? { rebufferDurationMs } : {}),
    ...(typeof input.resolution === "number" && input.resolution > 0
      ? { resolution: Math.min(4320, Math.round(input.resolution)) }
      : {}),
    ...(input.errorCode ? { errorCode: input.errorCode.slice(0, 64) } : {}),
    deviceType: detectDeviceType(),
    connectionType: detectConnectionType(),
    timestamp: Date.now(),
  };

  if (import.meta.env.DEV) {
    console.info("[PlaybackPerf]", event);
  }

  const body = JSON.stringify({ playbackEvents: [event] });
  try {
    if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      const blob = new Blob([body], { type: "application/json" });
      if (navigator.sendBeacon("/api/vitals", blob)) return;
    }
    void fetch("/api/vitals", {
      method: "POST",
      keepalive: true,
      headers: { "Content-Type": "application/json" },
      body,
    }).catch(() => {});
  } catch {
    // Telemetry must never interfere with video playback
  }
}

// Real-User Core Web Vitals collector powered by `web-vitals/attribution`.
// Tracks LCP, CLS, INP, FCP, and TTFB along with exact offending DOM elements (attribution targets)
// causing layout shifts or interaction lag, and flushes batched beacons to /api/vitals.
// Strictly zero-UI on public pages — metrics are only visualized inside /admin/performance.

import type {
  CLSMetricWithAttribution,
  FCPMetricWithAttribution,
  INPMetricWithAttribution,
  LCPMetricWithAttribution,
  TTFBMetricWithAttribution,
} from "web-vitals/attribution";

export type PerfAttributionEntry = {
  value: number;
  rating: "good" | "needs-improvement" | "poor";
  target: string | null;
  detail: string | null;
  path: string;
  updatedAt: number;
};

export type PerfMetricsSnapshot = {
  ttfbMs: number | null;
  fcpMs: number | null;
  lcpMs: number | null;
  cls: number;
  inpMs: number | null;
  attribution?: Partial<Record<"LCP" | "CLS" | "INP" | "FCP" | "TTFB", PerfAttributionEntry>>;
  lastUpdatedAt?: number;
};

declare global {
  interface Window {
    __MOVIESTREAM_PERF__?: PerfMetricsSnapshot;
  }
}

type OutgoingVitalMetric = {
  name: "LCP" | "CLS" | "INP" | "FCP" | "TTFB";
  value: number;
  rating: "good" | "needs-improvement" | "poor";
  path: string;
  attributionTarget: string | null;
  attributionDetail: string | null;
  deviceType: "mobile" | "tablet" | "desktop";
  connectionType: "4g" | "3g" | "2g" | "slow-2g" | "unknown";
  navigationType:
    | "navigate"
    | "reload"
    | "back-forward"
    | "back-forward-cache"
    | "prerender"
    | "restore"
    | "unknown";
  viewportWidth: number;
  timestamp: number;
};

let started = false;
const pendingQueue: OutgoingVitalMetric[] = [];
const sentSignatureSet = new Set<string>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;

function detectDeviceType(): "mobile" | "tablet" | "desktop" {
  if (typeof window === "undefined") return "desktop";
  const width = window.innerWidth || 1280;
  if (width < 640) return "mobile";
  if (width < 1024) return "tablet";
  return "desktop";
}

function detectConnectionType(): "4g" | "3g" | "2g" | "slow-2g" | "unknown" {
  if (typeof navigator === "undefined") return "unknown";
  const conn = (navigator as Navigator & { connection?: { effectiveType?: string } }).connection;
  const eff = conn?.effectiveType;
  if (eff === "4g" || eff === "3g" || eff === "2g" || eff === "slow-2g") {
    return eff;
  }
  return "unknown";
}

function normalizeNavType(raw: string | undefined): OutgoingVitalMetric["navigationType"] {
  if (
    raw === "navigate" ||
    raw === "reload" ||
    raw === "back-forward" ||
    raw === "back-forward-cache" ||
    raw === "prerender" ||
    raw === "restore"
  ) {
    return raw;
  }
  return "unknown";
}

function currentCleanPath(): string {
  if (typeof window === "undefined") return "/";
  return window.location.pathname || "/";
}

function trimClean(val: string | null | undefined, max = 160): string | null {
  if (!val) return null;
  const clean = val.replace(/\?[^\s]+/g, "").trim();
  return clean ? clean.slice(0, max) : null;
}

export function flushPerformanceMetrics(useBeacon = false): void {
  if (typeof window === "undefined" || pendingQueue.length === 0) return;

  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }

  const batch = pendingQueue.splice(0, 25);
  const body = JSON.stringify({ metrics: batch });

  try {
    if (useBeacon && typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      const blob = new Blob([body], { type: "application/json" });
      if (navigator.sendBeacon("/api/vitals", blob)) {
        return;
      }
    }
  } catch {
    // Fall through to keepalive fetch
  }

  try {
    void fetch("/api/vitals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      keepalive: true,
      credentials: "same-origin",
    }).catch(() => {});
  } catch {
    // Never interrupt app UX for telemetry failures
  }
}

function enqueueMetric(metric: OutgoingVitalMetric): void {
  const sig = `${metric.name}:${metric.path}:${metric.value}:${metric.attributionTarget ?? ""}`;
  if (sentSignatureSet.has(sig)) return;
  sentSignatureSet.add(sig);
  if (sentSignatureSet.size > 200) {
    sentSignatureSet.clear();
  }

  pendingQueue.push(metric);
  if (pendingQueue.length >= 8) {
    flushPerformanceMetrics(false);
    return;
  }
  if (!flushTimer) {
    flushTimer = setTimeout(() => {
      flushTimer = null;
      flushPerformanceMetrics(false);
    }, 3500);
  }
}

export function getLocalPerformanceSnapshot(): PerfMetricsSnapshot | null {
  if (typeof window === "undefined") return null;
  return window.__MOVIESTREAM_PERF__ ?? null;
}

export function initPerformanceMonitor(): void {
  if (started || typeof window === "undefined") {
    return;
  }
  started = true;

  const snapshot: PerfMetricsSnapshot = {
    ttfbMs: null,
    fcpMs: null,
    lcpMs: null,
    cls: 0,
    inpMs: null,
    attribution: {},
    lastUpdatedAt: Date.now(),
  };
  window.__MOVIESTREAM_PERF__ = snapshot;

  const record = (
    name: OutgoingVitalMetric["name"],
    value: number,
    rating: OutgoingVitalMetric["rating"],
    navigationType: string | undefined,
    target: string | null,
    detail: string | null,
  ) => {
    const cleanValue = name === "CLS" ? Number(value.toFixed(4)) : Math.round(value);
    const path = currentCleanPath();
    const now = Date.now();

    if (name === "LCP") snapshot.lcpMs = cleanValue;
    else if (name === "CLS") snapshot.cls = cleanValue;
    else if (name === "INP") snapshot.inpMs = cleanValue;
    else if (name === "FCP") snapshot.fcpMs = cleanValue;
    else if (name === "TTFB") snapshot.ttfbMs = cleanValue;

    snapshot.lastUpdatedAt = now;
    snapshot.attribution = {
      ...snapshot.attribution,
      [name]: {
        value: cleanValue,
        rating,
        target,
        detail,
        path,
        updatedAt: now,
      },
    };

    enqueueMetric({
      name,
      value: cleanValue,
      rating,
      path,
      attributionTarget: target,
      attributionDetail: detail,
      deviceType: detectDeviceType(),
      connectionType: detectConnectionType(),
      navigationType: normalizeNavType(navigationType),
      viewportWidth: window.innerWidth || 0,
      timestamp: now,
    });
  };

  void import("web-vitals/attribution")
    .then(({ onLCP, onCLS, onINP, onFCP, onTTFB }) => {
      onLCP((metric: LCPMetricWithAttribution) => {
        const attr = metric.attribution;
        const target = trimClean(attr?.target || attr?.url);
        const detail = attr?.url
          ? trimClean(
              `resource: ${attr.url} (load ${Math.round(attr.resourceLoadDuration ?? 0)}ms, render ${Math.round(attr.elementRenderDelay ?? 0)}ms)`,
              180,
            )
          : trimClean(`renderDelay: ${Math.round(attr?.elementRenderDelay ?? 0)}ms`, 180);
        record("LCP", metric.value, metric.rating, metric.navigationType, target, detail);
      });

      onCLS((metric: CLSMetricWithAttribution) => {
        const attr = metric.attribution;
        const target = trimClean(attr?.largestShiftTarget);
        const detail =
          typeof attr?.largestShiftValue === "number"
            ? `largest-shift: ${attr.largestShiftValue.toFixed(4)} @ ${Math.round(attr.largestShiftTime ?? 0)}ms`
            : null;
        record("CLS", metric.value, metric.rating, metric.navigationType, target, detail);
      });

      onINP((metric: INPMetricWithAttribution) => {
        const attr = metric.attribution;
        const target = trimClean(attr?.interactionTarget);
        const detail = attr?.interactionType
          ? `${attr.interactionType} (inputDelay ${Math.round(attr.inputDelay ?? 0)}ms, processing ${Math.round(attr.processingDuration ?? 0)}ms, paint ${Math.round(attr.presentationDelay ?? 0)}ms)`
          : null;
        record("INP", metric.value, metric.rating, metric.navigationType, target, detail);
      });

      onFCP((metric: FCPMetricWithAttribution) => {
        const attr = metric.attribution;
        const detail =
          typeof attr?.timeToFirstByte === "number"
            ? `ttfb ${Math.round(attr.timeToFirstByte)}ms + firstByteToFcp ${Math.round(attr.firstByteToFCP ?? 0)}ms`
            : null;
        record("FCP", metric.value, metric.rating, metric.navigationType, null, detail);
      });

      onTTFB((metric: TTFBMetricWithAttribution) => {
        const attr = metric.attribution;
        const detail =
          typeof attr?.requestDuration === "number"
            ? `dns ${Math.round(attr.dnsDuration ?? 0)}ms · conn ${Math.round(attr.connectionDuration ?? 0)}ms · req ${Math.round(attr.requestDuration)}ms`
            : null;
        record("TTFB", metric.value, metric.rating, metric.navigationType, null, detail);
      });
    })
    .catch(() => {
      // Graceful fallback if web-vitals chunk cannot load
    });

  // Flush queued metrics reliably when navigating away or backgrounding the tab
  const onHidden = () => {
    if (document.visibilityState === "hidden") {
      flushPerformanceMetrics(true);
    }
  };
  document.addEventListener("visibilitychange", onHidden);
  window.addEventListener("pagehide", () => flushPerformanceMetrics(true));
}

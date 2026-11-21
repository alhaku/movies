// Lightweight, zero-UI Core Web Vitals & navigation timing collector.
// Records metrics to window.__MOVIESTREAM_PERF__ (and dev console only) without rendering any UI.

export type PerfMetricsSnapshot = {
  ttfbMs: number | null;
  fcpMs: number | null;
  lcpMs: number | null;
  cls: number;
  inpMs: number | null;
};

declare global {
  interface Window {
    __MOVIESTREAM_PERF__?: PerfMetricsSnapshot;
  }
}

let started = false;

export function initPerformanceMonitor() {
  if (started || typeof window === "undefined" || typeof PerformanceObserver === "undefined") {
    return;
  }
  started = true;

  const snapshot: PerfMetricsSnapshot = {
    ttfbMs: null,
    fcpMs: null,
    lcpMs: null,
    cls: 0,
    inpMs: null,
  };
  window.__MOVIESTREAM_PERF__ = snapshot;

  try {
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    if (nav) {
      snapshot.ttfbMs = Math.round(nav.responseStart - nav.requestStart);
    }
  } catch {
    // Ignore unsupported navigation timing APIs
  }

  const observe = (type: string, cb: (entries: PerformanceEntryList) => void) => {
    try {
      const po = new PerformanceObserver((list) => cb(list.getEntries()));
      po.observe({ type, buffered: true } as PerformanceObserverInit);
    } catch {
      // Entry type not supported in this browser
    }
  };

  observe("paint", (entries) => {
    for (const entry of entries) {
      if (entry.name === "first-contentful-paint") {
        snapshot.fcpMs = Math.round(entry.startTime);
      }
    }
  });

  observe("largest-contentful-paint", (entries) => {
    const last = entries[entries.length - 1];
    if (last) snapshot.lcpMs = Math.round(last.startTime);
  });

  observe("layout-shift", (entries) => {
    for (const entry of entries) {
      const shift = entry as PerformanceEntry & { hadRecentInput?: boolean; value?: number };
      if (!shift.hadRecentInput && typeof shift.value === "number") {
        snapshot.cls = Number((snapshot.cls + shift.value).toFixed(4));
      }
    }
  });

  observe("event", (entries) => {
    for (const entry of entries) {
      const dur = Math.round(entry.duration);
      if (dur > 0 && (snapshot.inpMs === null || dur > snapshot.inpMs)) {
        snapshot.inpMs = dur;
      }
    }
  });
}

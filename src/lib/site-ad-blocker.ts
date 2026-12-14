// Two-layer client-side protection for MovieStream's VidSrc player:
// 1. `installParentNavigationGuard`: protects the host page against popups, external _blank/_top
//    clicks/form submits, and unexpected top-level redirects while the player is active.
// 2. `installSiteAdBlocker`: origin-level blocker mounted at app root to intercept known ad,
//    popunder, and tracker URLs on fetch/sendBeacon/XHR and injected DOM nodes.

import { isApprovedVidSrcHostname } from "./vidsrc-player";

const AD_HOST_PATTERNS: readonly RegExp[] = [
  /(?:^|\.)doubleclick\.net$/i,
  /(?:^|\.)googlesyndication\.com$/i,
  /(?:^|\.)histats\.com$/i,
  /(?:^|\.)popads\.net$/i,
  /(?:^|\.)popcash\.net$/i,
  /(?:^|\.)propellerads\.com$/i,
  /(?:^|\.)propu\.sh$/i,
  /(?:^|\.)onclickalgo\.com$/i,
  /(?:^|\.)acscdn\.com$/i,
  /(?:^|\.)adsterra\.com$/i,
  /(?:^|\.)highcpmgate\.com$/i,
  /(?:^|\.)exoclick\.com$/i,
  /(?:^|\.)adnxs\.com$/i,
  /(?:^|\.)taboola\.com$/i,
  /(?:^|\.)outbrain\.com$/i,
  /(?:^|\.)mgid\.com$/i,
  /(?:^|\.)clickadu\.com$/i,
  /(?:^|\.)hilltopads\.net$/i,
  /(?:^|\.)monetag\.com$/i,
  /(?:^|\.)admaven\.com$/i,
];

const AD_PATH_PATTERNS: readonly RegExp[] = [
  /\/pagead\//i,
  /\/popunder(?:[/?._-]|$)/i,
  /\/ad_slot(?:[/?._-]|$)/i,
  /\/ads\.js(?:[?#]|$)/i,
  /\/prebid(?:\.min)?\.js(?:[?#]|$)/i,
];

const EXPLICITLY_ALLOWED_HOSTS: ReadonlySet<string> = new Set([
  "api.themoviedb.org",
  "image.tmdb.org",
  "fonts.googleapis.com",
  "fonts.gstatic.com",
]);

type RestoreFn = () => void;

/**
 * Safely defines a replacement method on an object even when the property is a getter-only
 * accessor on a prototype (e.g. `window.fetch` or `navigator.sendBeacon` in Chromium/sandboxes).
 * Tracks the prior own descriptor so cleanup restores the original descriptor or deletes the
 * shadow property cleanly.
 */
function tryDefineMethod<T extends object, K extends PropertyKey>(
  target: T,
  key: K,
  replacement: unknown,
): RestoreFn {
  let hadOwn = false;
  let prevDescriptor: PropertyDescriptor | undefined;

  try {
    hadOwn = Object.prototype.hasOwnProperty.call(target, key);
    prevDescriptor = hadOwn ? Object.getOwnPropertyDescriptor(target, key) : undefined;
    Object.defineProperty(target, key, {
      configurable: true,
      writable: true,
      value: replacement,
    });
  } catch {
    try {
      (target as Record<PropertyKey, unknown>)[key] = replacement;
    } catch {
      return () => {};
    }
  }

  return () => {
    try {
      if (hadOwn && prevDescriptor) {
        Object.defineProperty(target, key, prevDescriptor);
      } else {
        delete (target as Record<PropertyKey, unknown>)[key];
      }
    } catch {
      // Ignore cleanup errors in locked environments
    }
  };
}

function isSameOriginUrl(rawUrl: string | URL | undefined): boolean {
  if (typeof window === "undefined" || !rawUrl) return false;
  try {
    const resolved = new URL(String(rawUrl), window.location.href);
    return resolved.origin === window.location.origin;
  } catch {
    return false;
  }
}

export function isAllowlistedUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim();
  if (!trimmed) return true;
  if (/^(?:blob:|data:|about:|javascript:)/i.test(trimmed)) return true;

  try {
    const base = typeof window !== "undefined" ? window.location.href : "https://localhost";
    const parsed = new URL(trimmed, base);
    const host = parsed.hostname.toLowerCase();

    if (isApprovedVidSrcHostname(host)) return true;
    if (EXPLICITLY_ALLOWED_HOSTS.has(host)) return true;

    if (typeof window !== "undefined" && parsed.origin === window.location.origin) {
      if (parsed.pathname.startsWith("/api/") || parsed.pathname.startsWith("/_serverFn")) {
        return true;
      }
    }
  } catch {
    return false;
  }

  return false;
}

export function isBlockedAdOrTrackerUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  if (isAllowlistedUrl(trimmed)) return false;

  try {
    const base = typeof window !== "undefined" ? window.location.href : "https://localhost";
    const parsed = new URL(trimmed, base);
    const host = parsed.hostname.toLowerCase();

    if (AD_HOST_PATTERNS.some((re) => re.test(host))) {
      return true;
    }
    if (AD_PATH_PATTERNS.some((re) => re.test(parsed.pathname))) {
      return true;
    }
  } catch {
    return false;
  }

  return false;
}

function createClosedPopupStub(): Window {
  const stub = {
    closed: true,
    opener: null,
    focus: () => {},
    blur: () => {},
    close: () => {},
    postMessage: () => {},
    location: { href: "about:blank" },
  };
  return stub as unknown as Window;
}

/**
 * Layer 1: Parent-window popup, external link/form, and top-navigation redirect guard.
 * Active while the VidSrc player is open and Ad Shield is enabled.
 */
export function installParentNavigationGuard(
  getIframe: () => HTMLIFrameElement | null,
  isPlaying: () => boolean,
  onBlockedAttempt?: () => void,
): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }

  const originalWindowOpen =
    typeof window.open === "function" ? window.open.bind(window) : null;
  let lastNotifyAt = 0;
  let iframeRecentlyFocusedAt = 0;

  const notifyBlocked = () => {
    const now = Date.now();
    if (now - lastNotifyAt < 250) return;
    lastNotifyAt = now;
    onBlockedAttempt?.();
  };

  // 1. Override window.open safely via Object.defineProperty returning a closed no-op stub
  const guardedOpen: typeof window.open = (url, target, features) => {
    if (url && isSameOriginUrl(url) && target !== "_blank") {
      return originalWindowOpen ? originalWindowOpen(url, target, features) : null;
    }
    notifyBlocked();
    return createClosedPopupStub();
  };
  const restoreWindowOpen = tryDefineMethod(window, "open", guardedOpen);

  // 2. Capture-phase click listener blocking external _blank/_top anchors
  const handleDocumentClick = (event: MouseEvent) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const anchor = target.closest("a[href]") as HTMLAnchorElement | null;
    if (!anchor) return;
    const href = anchor.getAttribute("href");
    if (!href) return;
    const isExternal = !isSameOriginUrl(href);
    const targetAttr = (anchor.getAttribute("target") || "").toLowerCase();
    if (isExternal && (targetAttr === "_blank" || targetAttr === "_top")) {
      event.preventDefault();
      event.stopPropagation();
      notifyBlocked();
    }
  };

  // 3. Capture-phase submit listener blocking external _blank/_top form submissions
  const handleDocumentSubmit = (event: SubmitEvent) => {
    const target = event.target;
    if (!(target instanceof HTMLFormElement)) return;
    const action = target.getAttribute("action") || "";
    const targetAttr = (target.getAttribute("target") || "").toLowerCase();
    const isExternal = action ? !isSameOriginUrl(action) : false;
    if (isExternal && (targetAttr === "_blank" || targetAttr === "_top")) {
      event.preventDefault();
      event.stopPropagation();
      notifyBlocked();
    }
  };

  // 4. Track iframe focus blur & playback to arm a beforeunload guard against unexpected redirects
  const handleWindowBlur = () => {
    const iframe = getIframe();
    if (!iframe) return;
    if (document.activeElement === iframe) {
      iframeRecentlyFocusedAt = Date.now();
    }
  };

  const handleBeforeUnload = (event: BeforeUnloadEvent) => {
    const interactedRecently = Date.now() - iframeRecentlyFocusedAt < 5_000;
    if (isPlaying() || interactedRecently) {
      notifyBlocked();
      event.preventDefault();
      event.returnValue = "";
    }
  };

  document.addEventListener("click", handleDocumentClick, true);
  document.addEventListener("submit", handleDocumentSubmit, true);
  window.addEventListener("blur", handleWindowBlur);
  window.addEventListener("beforeunload", handleBeforeUnload);

  return () => {
    restoreWindowOpen();
    document.removeEventListener("click", handleDocumentClick, true);
    document.removeEventListener("submit", handleDocumentSubmit, true);
    window.removeEventListener("blur", handleWindowBlur);
    window.removeEventListener("beforeunload", handleBeforeUnload);
  };
}

function extractFetchUrl(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  if (typeof Request !== "undefined" && input instanceof Request) return input.url;
  if (input && typeof input === "object" && "url" in input && typeof input.url === "string") {
    return input.url;
  }
  return "";
}

function inspectAndPruneAdNode(node: Node, onBlocked: () => void): void {
  if (!(node instanceof Element)) return;
  const tag = node.tagName.toUpperCase();

  const checkElement = (el: Element) => {
    const elTag = el.tagName.toUpperCase();
    if (elTag !== "SCRIPT" && elTag !== "IFRAME" && elTag !== "IMG" && elTag !== "LINK") {
      return;
    }
    const candidateUrl =
      el.getAttribute("src") || el.getAttribute("href") || el.getAttribute("data-src") || "";
    if (candidateUrl && isBlockedAdOrTrackerUrl(candidateUrl)) {
      el.remove();
      onBlocked();
    }
  };

  if (tag === "SCRIPT" || tag === "IFRAME" || tag === "IMG" || tag === "LINK") {
    checkElement(node);
  }
  if (node.childElementCount > 0) {
    node.querySelectorAll("script, iframe, img, link").forEach(checkElement);
  }
}

/**
 * Layer 2: Origin-level ad, popunder & tracker blocker mounted at app root.
 * Intercepts known ad/tracker URLs on `window.fetch`, `navigator.sendBeacon`,
 * `XMLHttpRequest.prototype.open`, and host-document DOM mutations without
 * blocking VidSrc playback, TMDB images/API, Google Fonts, or same-origin `/api/*`.
 */
export function installSiteAdBlocker(onBlockedAttempt?: () => void): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }

  const notifyBlocked = () => {
    onBlockedAttempt?.();
  };

  const cleanups: RestoreFn[] = [];

  // 1. Wrap window.fetch using tryDefineMethod (handles getter-only accessors safely)
  if (typeof window.fetch === "function") {
    const originalFetch = window.fetch.bind(window);
    const guardedFetch: typeof window.fetch = (input, init) => {
      const url = extractFetchUrl(input);
      if (isBlockedAdOrTrackerUrl(url)) {
        notifyBlocked();
        // CRITICAL: Fetch spec forbids any non-null body with HTTP 204
        return Promise.resolve(new Response(null, { status: 204, statusText: "Blocked" }));
      }
      return originalFetch(input, init);
    };
    cleanups.push(tryDefineMethod(window, "fetch", guardedFetch));
  }

  // 2. Wrap navigator.sendBeacon safely
  if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
    const originalSendBeacon = navigator.sendBeacon.bind(navigator);
    const guardedSendBeacon: typeof navigator.sendBeacon = (url, data) => {
      const urlStr = typeof url === "string" ? url : url.toString();
      if (isBlockedAdOrTrackerUrl(urlStr)) {
        notifyBlocked();
        return true;
      }
      return originalSendBeacon(url, data);
    };
    cleanups.push(tryDefineMethod(navigator, "sendBeacon", guardedSendBeacon));
  }

  // 3. Wrap XMLHttpRequest.prototype.open safely
  if (typeof XMLHttpRequest !== "undefined" && XMLHttpRequest.prototype) {
    const originalXhrOpen = XMLHttpRequest.prototype.open;
    const originalXhrSend = XMLHttpRequest.prototype.send;
    const blockedXhrs = new WeakSet<XMLHttpRequest>();

    const guardedOpen = function (
      this: XMLHttpRequest,
      method: string,
      url: string | URL,
      async?: boolean,
      username?: string | null,
      password?: string | null,
    ) {
      const urlStr = typeof url === "string" ? url : url.toString();
      if (isBlockedAdOrTrackerUrl(urlStr)) {
        blockedXhrs.add(this);
        notifyBlocked();
        return;
      }
      blockedXhrs.delete(this);
      return originalXhrOpen.call(
        this,
        method,
        url,
        async !== undefined ? async : true,
        username ?? null,
        password ?? null,
      );
    };

    const guardedSend = function (
      this: XMLHttpRequest,
      body?: Document | XMLHttpRequestBodyInit | null,
    ) {
      if (blockedXhrs.has(this)) {
        blockedXhrs.delete(this);
        return;
      }
      return originalXhrSend.call(this, body);
    };

    cleanups.push(tryDefineMethod(XMLHttpRequest.prototype, "open", guardedOpen));
    cleanups.push(tryDefineMethod(XMLHttpRequest.prototype, "send", guardedSend));
  }

  // 4. Guarded MutationObserver to prune injected ad/tracker nodes on host document
  let observer: MutationObserver | null = null;
  if (typeof MutationObserver !== "undefined" && typeof document !== "undefined" && document.documentElement) {
    observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        mutation.addedNodes.forEach((added) => {
          inspectAndPruneAdNode(added, notifyBlocked);
        });
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  return () => {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    for (let i = cleanups.length - 1; i >= 0; i -= 1) {
      cleanups[i]?.();
    }
  };
}

// Parent-window navigation & popup guard for MovieStream's in-app VidSrc player.
// Prevents third-party embed popups or accidental external tab opens from pulling
// users outside MovieStream while the VidSrc player is active.

function isSameOriginUrl(rawUrl: string | URL | undefined): boolean {
  if (typeof window === "undefined") return false;
  if (!rawUrl) return false;
  try {
    const resolved = new URL(String(rawUrl), window.location.href);
    return resolved.origin === window.location.origin;
  } catch {
    return false;
  }
}

export function installParentNavigationGuard(
  getIframe: () => HTMLIFrameElement | null,
  isPlaying: () => boolean,
  onBlockedAttempt?: () => void,
): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }

  const originalWindowOpen = window.open.bind(window);
  let lastNotifyAt = 0;

  const notifyBlocked = () => {
    const now = Date.now();
    if (now - lastNotifyAt < 750) return;
    lastNotifyAt = now;
    onBlockedAttempt?.();
  };

  // 1. Block non-MovieStream window.open popups while the VidSrc player is mounted
  const guardedOpen: typeof window.open = (url, target, features) => {
    if (isSameOriginUrl(url)) {
      return originalWindowOpen(url, target, features);
    }
    notifyBlocked();
    return null;
  };

  try {
    window.open = guardedOpen;
  } catch {
    // Ignore environments where window.open is read-only
  }

  // 2. Intercept external _blank / cross-origin anchor clicks on the parent document
  const handleDocumentClick = (event: MouseEvent) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const anchor = target.closest("a[href]") as HTMLAnchorElement | null;
    if (!anchor) return;
    const href = anchor.getAttribute("href");
    if (!href) return;
    const isExternal = !isSameOriginUrl(href);
    const opensOutside = anchor.target === "_blank" || anchor.target === "_top";
    if (isExternal && opensOutside) {
      event.preventDefault();
      event.stopPropagation();
      notifyBlocked();
    }
  };

  // 3. Detect unexpected focus loss while the iframe is active during playback
  const handleWindowBlur = () => {
    const iframe = getIframe();
    if (!iframe) return;
    if (document.activeElement === iframe && isPlaying()) {
      // Keep MovieStream focused when external tab hijack attempts blur the player
      window.setTimeout(() => {
        if (document.visibilityState === "visible") {
          window.focus();
        }
      }, 150);
    }
  };

  document.addEventListener("click", handleDocumentClick, true);
  window.addEventListener("blur", handleWindowBlur);

  return () => {
    try {
      window.open = originalWindowOpen;
    } catch {
      // Ignore restore errors
    }
    document.removeEventListener("click", handleDocumentClick, true);
    window.removeEventListener("blur", handleWindowBlur);
  };
}

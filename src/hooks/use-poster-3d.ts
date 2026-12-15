import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type PointerEvent,
  type RefObject,
} from "react";

export interface PosterTiltOptions {
  /** Max vertical tilt in degrees (pointer near top/bottom edge). */
  maxRotateX?: number | undefined;
  /** Max horizontal tilt in degrees (pointer near left/right edge). */
  maxRotateY?: number | undefined;
  /** Max counter-direction inner artwork parallax shift in pixels. */
  maxParallax?: number | undefined;
  /** Disable interactive tilt (e.g., inside reduced-motion or static contexts). */
  disabled?: boolean | undefined;
}

export interface PosterTiltHandlers<T extends HTMLElement = HTMLElement> {
  onPointerEnter: (e: PointerEvent<T>) => void;
  onPointerMove: (e: PointerEvent<T>) => void;
  onPointerLeave: (e: PointerEvent<T>) => void;
  onPointerDown: (e: PointerEvent<T>) => void;
  onPointerUp: (e: PointerEvent<T>) => void;
  onPointerCancel: (e: PointerEvent<T>) => void;
}

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function isFineHoverPointer(e: PointerEvent<HTMLElement>): boolean {
  if (e.pointerType !== "mouse" && e.pointerType !== "pen") return false;
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return true;
  return window.matchMedia("(hover: hover) and (pointer: fine)").matches;
}

function resetTiltStyles(el: HTMLElement): void {
  el.style.removeProperty("--p-rx");
  el.style.removeProperty("--p-ry");
  el.style.removeProperty("--p-px");
  el.style.removeProperty("--p-py");
  el.style.removeProperty("--p-glare-x");
  el.style.removeProperty("--p-glare-y");
  el.style.removeProperty("--p-glare-o");
  delete el.dataset.tilting;
}

/**
 * Zero-re-render, GPU-composited 3D perspective tilt, inner artwork parallax,
 * and specular lighting sheen hook for MovieStream poster cards.
 *
 * - Desktop (`hover: hover` + `pointer: fine`): rAF-coalesced CSS custom properties
 *   (`--p-rx`, `--p-ry`, `--p-px`, `--p-py`, `--p-glare-x`, `--p-glare-y`, `--p-glare-o`).
 * - Mobile / touch: lightweight `data-touch-pressed` feedback with zero pointermove work.
 * - Reduced motion: completely skipped.
 */
export function usePosterTilt<T extends HTMLElement = HTMLElement>(
  options?: PosterTiltOptions,
): PosterTiltHandlers<T> {
  const maxRotateX = options?.maxRotateX ?? 6;
  const maxRotateY = options?.maxRotateY ?? 7.5;
  const maxParallax = options?.maxParallax ?? 4.5;
  const disabled = options?.disabled ?? false;

  const rafRef = useRef<number | null>(null);
  const rectRef = useRef<DOMRect | null>(null);
  const activeElRef = useRef<T | null>(null);
  const pendingCoordsRef = useRef<{ x: number; y: number } | null>(null);

  const cancelFrame = useCallback(() => {
    if (rafRef.current !== null && typeof cancelAnimationFrame === "function") {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    pendingCoordsRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
      cancelFrame();
      if (activeElRef.current) {
        resetTiltStyles(activeElRef.current);
        delete activeElRef.current.dataset.touchPressed;
        activeElRef.current = null;
      }
    };
  }, [cancelFrame]);

  const flushTilt = useCallback(() => {
    rafRef.current = null;
    const el = activeElRef.current;
    const coords = pendingCoordsRef.current;
    if (!el || !coords) return;

    const rect = rectRef.current ?? el.getBoundingClientRect();
    rectRef.current = rect;
    if (rect.width <= 0 || rect.height <= 0) return;

    const nx = Math.max(-1, Math.min(1, ((coords.x - rect.left) / rect.width) * 2 - 1));
    const ny = Math.max(-1, Math.min(1, ((coords.y - rect.top) / rect.height) * 2 - 1));

    const rx = (-ny * maxRotateX).toFixed(2);
    const ry = (nx * maxRotateY).toFixed(2);
    const px = (-nx * maxParallax).toFixed(2);
    const py = (-ny * maxParallax).toFixed(2);
    const gx = (((nx + 1) * 0.5) * 100).toFixed(1);
    const gy = (((ny + 1) * 0.5) * 100).toFixed(1);

    el.style.setProperty("--p-rx", `${rx}deg`);
    el.style.setProperty("--p-ry", `${ry}deg`);
    el.style.setProperty("--p-px", `${px}px`);
    el.style.setProperty("--p-py", `${py}px`);
    el.style.setProperty("--p-glare-x", `${gx}%`);
    el.style.setProperty("--p-glare-y", `${gy}%`);
    el.style.setProperty("--p-glare-o", "0.95");
  }, [maxParallax, maxRotateX, maxRotateY]);

  const onPointerEnter = useCallback(
    (e: PointerEvent<T>) => {
      if (disabled || prefersReducedMotion() || !isFineHoverPointer(e)) return;
      const el = e.currentTarget;
      activeElRef.current = el;
      rectRef.current = el.getBoundingClientRect();
      el.dataset.tilting = "true";
    },
    [disabled],
  );

  const onPointerMove = useCallback(
    (e: PointerEvent<T>) => {
      if (disabled || prefersReducedMotion() || !isFineHoverPointer(e)) return;
      const el = e.currentTarget;
      if (activeElRef.current !== el) {
        activeElRef.current = el;
        rectRef.current = el.getBoundingClientRect();
        el.dataset.tilting = "true";
      }
      pendingCoordsRef.current = { x: e.clientX, y: e.clientY };
      if (rafRef.current === null && typeof requestAnimationFrame === "function") {
        rafRef.current = requestAnimationFrame(flushTilt);
      }
    },
    [disabled, flushTilt],
  );

  const onPointerLeave = useCallback(
    (e: PointerEvent<T>) => {
      cancelFrame();
      rectRef.current = null;
      const el = e.currentTarget;
      resetTiltStyles(el);
      delete el.dataset.touchPressed;
      if (activeElRef.current === el) {
        activeElRef.current = null;
      }
    },
    [cancelFrame],
  );

  const onPointerDown = useCallback(
    (e: PointerEvent<T>) => {
      if (disabled || prefersReducedMotion()) return;
      if (e.pointerType === "touch") {
        e.currentTarget.dataset.touchPressed = "true";
      }
    },
    [disabled],
  );

  const onPointerUp = useCallback((e: PointerEvent<T>) => {
    delete e.currentTarget.dataset.touchPressed;
  }, []);

  const onPointerCancel = useCallback(
    (e: PointerEvent<T>) => {
      cancelFrame();
      rectRef.current = null;
      resetTiltStyles(e.currentTarget);
      delete e.currentTarget.dataset.touchPressed;
      if (activeElRef.current === e.currentTarget) {
        activeElRef.current = null;
      }
    },
    [cancelFrame],
  );

  return useMemo(
    () => ({
      onPointerEnter,
      onPointerMove,
      onPointerLeave,
      onPointerDown,
      onPointerUp,
      onPointerCancel,
    }),
    [onPointerEnter, onPointerMove, onPointerLeave, onPointerDown, onPointerUp, onPointerCancel],
  );
}

export interface CoverflowCarouselOptions {
  enabled?: boolean | undefined;
  /** Maximum Y-axis Coverflow angle in degrees at viewport edges. */
  maxAngle?: number | undefined;
  /** Minimum scale for peripheral cards at viewport edges. */
  minScale?: number | undefined;
  /** Maximum Z-depth recession in pixels at viewport edges. */
  maxDepth?: number | undefined;
  /** Minimum opacity for peripheral cards at viewport edges. */
  minOpacity?: number | undefined;
}

/**
 * IntersectionObserver-gated, zero-re-render Coverflow 3D depth controller for
 * horizontal MovieStream poster carousels (`MovieRow`, `AxisSubjectRail`, etc.).
 *
 * Reads item geometry in a single batch and writes GPU-composited CSS custom
 * properties (`--p-cf-ry`, `--p-cf-tz`, `--p-cf-sc`, `--p-cf-op`) + `data-coverflow-focus`
 * so active/center posters subtly rise in prominence while neighbouring posters angle
 * gently into depth without clipping or layout shifts.
 */
export function useCoverflowCarousel(
  scrollerRef: RefObject<HTMLElement | null>,
  itemCount: number,
  options?: CoverflowCarouselOptions,
): void {
  const enabled = options?.enabled ?? true;
  const maxAngle = options?.maxAngle ?? 10.5;
  const minScale = options?.minScale ?? 0.94;
  const maxDepth = options?.maxDepth ?? 34;
  const minOpacity = options?.minOpacity ?? 0.84;

  useEffect(() => {
    if (!enabled || itemCount <= 0) return;
    if (typeof window === "undefined" || prefersReducedMotion()) return;

    const scroller = scrollerRef.current;
    if (!scroller) return;

    let isVisible = true;
    let rafId: number | null = null;
    let items: HTMLElement[] = [];

    const refreshItems = () => {
      items = Array.from(scroller.querySelectorAll<HTMLElement>("[data-coverflow-item]"));
    };

    const resetAll = () => {
      for (const item of items) {
        delete item.dataset.coverflowFocus;
        const card = item.querySelector<HTMLElement>(".ms-poster-card");
        if (!card) continue;
        card.style.removeProperty("--p-cf-ry");
        card.style.removeProperty("--p-cf-tz");
        card.style.removeProperty("--p-cf-sc");
        card.style.removeProperty("--p-cf-op");
      }
    };

    const compute = () => {
      rafId = null;
      if (!isVisible || items.length === 0) return;

      const scrollerWidth = scroller.clientWidth;
      if (scrollerWidth <= 0) return;

      const scrollLeft = scroller.scrollLeft;
      const maxScroll = Math.max(0, scroller.scrollWidth - scrollerWidth);
      const viewportCenter = scrollLeft + scrollerWidth * 0.5;
      const halfSpan = Math.max(scrollerWidth * 0.55, 220);

      // Subtle mobile attenuation to keep touch scrolling ultra-clean on low-end phones
      const isCompact = scrollerWidth < 640;
      const effectiveAngle = isCompact ? maxAngle * 0.72 : maxAngle;
      const effectiveDepth = isCompact ? maxDepth * 0.65 : maxDepth;
      const effectiveMinScale = isCompact ? Math.max(minScale, 0.955) : minScale;

      // Batch DOM reads first to avoid layout thrashing
      const measurements: Array<{
        item: HTMLElement;
        card: HTMLElement | null;
        center: number;
        width: number;
      }> = [];

      for (const item of items) {
        const left = item.offsetLeft;
        const width = item.offsetWidth;
        const right = left + width;
        // Skip items far outside the horizontal scroll viewport
        if (right < scrollLeft - scrollerWidth * 0.5 || left > scrollLeft + scrollerWidth * 1.5) {
          continue;
        }
        measurements.push({
          item,
          card: item.querySelector<HTMLElement>(".ms-poster-card"),
          center: left + width * 0.5,
          width,
        });
      }

      if (measurements.length === 0) return;

      // Determine focal index: near start/end edges bias softly toward leading/trailing cards
      let focalCenter = viewportCenter;
      if (maxScroll > 0 && scrollLeft < 24) {
        focalCenter = scrollLeft + Math.min(scrollerWidth * 0.32, (measurements[0]?.width ?? 180) * 1.35);
      } else if (maxScroll > 0 && maxScroll - scrollLeft < 24) {
        focalCenter = scrollLeft + scrollerWidth - Math.min(scrollerWidth * 0.32, (measurements[0]?.width ?? 180) * 1.35);
      }

      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < measurements.length; i++) {
        const d = Math.abs(measurements[i]!.center - focalCenter);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }

      // Batch DOM writes
      for (let i = 0; i < measurements.length; i++) {
        const entry = measurements[i]!;
        const card = entry.card;
        if (!card) continue;

        const signedNorm = Math.max(-1, Math.min(1, (entry.center - focalCenter) / halfSpan));
        const absNorm = Math.abs(signedNorm);
        // Smooth ease-in curve so center cards stay nearly flat and edge cards curve softly
        const curve = absNorm * absNorm;

        const angle = (-signedNorm * effectiveAngle * (0.35 + 0.65 * absNorm)).toFixed(2);
        const depth = (-curve * effectiveDepth).toFixed(1);
        const scale = (1 - curve * (1 - effectiveMinScale)).toFixed(4);
        const opacity = (1 - curve * (1 - minOpacity)).toFixed(3);

        card.style.setProperty("--p-cf-ry", `${angle}deg`);
        card.style.setProperty("--p-cf-tz", `${depth}px`);
        card.style.setProperty("--p-cf-sc", scale);
        card.style.setProperty("--p-cf-op", opacity);

        if (i === bestIdx && absNorm < 0.38) {
          entry.item.dataset.coverflowFocus = "true";
        } else {
          delete entry.item.dataset.coverflowFocus;
        }
      }
    };

    const schedule = () => {
      if (!isVisible || rafId !== null) return;
      rafId = requestAnimationFrame(compute);
    };

    refreshItems();
    schedule();

    const onScroll = () => schedule();
    scroller.addEventListener("scroll", onScroll, { passive: true });

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => {
        refreshItems();
        schedule();
      });
      resizeObserver.observe(scroller);
    }

    let intersectionObserver: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== "undefined") {
      intersectionObserver = new IntersectionObserver(
        (entries) => {
          const nowVisible = entries.some((entry) => entry.isIntersecting);
          isVisible = nowVisible;
          if (nowVisible) {
            refreshItems();
            schedule();
          }
        },
        { rootMargin: "200px 0px" },
      );
      intersectionObserver.observe(scroller);
    }

    const motionQuery =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;
    const onMotionChange = () => {
      if (motionQuery?.matches) {
        resetAll();
      } else {
        schedule();
      }
    };
    motionQuery?.addEventListener?.("change", onMotionChange);

    return () => {
      scroller.removeEventListener("scroll", onScroll);
      resizeObserver?.disconnect();
      intersectionObserver?.disconnect();
      motionQuery?.removeEventListener?.("change", onMotionChange);
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
      resetAll();
    };
  }, [enabled, itemCount, maxAngle, maxDepth, minOpacity, minScale, scrollerRef]);
}

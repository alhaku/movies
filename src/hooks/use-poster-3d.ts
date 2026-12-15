import { useCallback, useEffect, useRef, type PointerEvent, type RefObject } from "react";

let cachedReducedMotionQuery: MediaQueryList | null | undefined;
let cachedFinePointerQuery: MediaQueryList | null | undefined;

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  if (cachedReducedMotionQuery === undefined) {
    cachedReducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  }
  return Boolean(cachedReducedMotionQuery?.matches);
}

function supportsFineHoverPointer(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  if (cachedFinePointerQuery === undefined) {
    cachedFinePointerQuery = window.matchMedia("(hover: hover) and (pointer: fine)");
  }
  return Boolean(cachedFinePointerQuery?.matches);
}

export interface PosterTiltOptions {
  /** Maximum rotateX tilt in degrees (vertical axis). Default: 6.5 */
  maxRotateX?: number;
  /** Maximum rotateY tilt in degrees (horizontal axis). Default: 8 */
  maxRotateY?: number;
  /** Maximum inner artwork parallax shift in px. Default: 5 */
  maxParallax?: number;
  /** Disable interactive tilt (e.g. static skeleton). */
  disabled?: boolean;
}

/**
 * Zero-re-render 3D perspective tilt, inner parallax, and specular sheen hook.
 * Mutates GPU-composited CSS custom properties directly inside a coalesced rAF.
 * On touch devices, skips pointer tilt and uses lightweight CSS active/tap depth.
 */
export function usePosterTilt<T extends HTMLElement = HTMLElement>(
  options: PosterTiltOptions = {},
) {
  const { maxRotateX = 6.5, maxRotateY = 8, maxParallax = 5, disabled = false } = options;
  const rafRef = useRef<number | null>(null);
  const activeElRef = useRef<T | null>(null);
  const pendingCoordsRef = useRef<{ x: number; y: number } | null>(null);

  const resetElement = useCallback((el: T | null) => {
    if (!el) return;
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    pendingCoordsRef.current = null;
    el.removeAttribute("data-tilting");
    el.removeAttribute("data-touch-pressed");
    el.style.setProperty("--p-rx", "0deg");
    el.style.setProperty("--p-ry", "0deg");
    el.style.setProperty("--p-px", "0px");
    el.style.setProperty("--p-py", "0px");
    el.style.setProperty("--p-glare-o", "0");
  }, []);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null && typeof window !== "undefined") {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      activeElRef.current = null;
    };
  }, []);

  const onPointerMove = useCallback(
    (e: PointerEvent<T>) => {
      if (disabled || e.pointerType !== "mouse" || prefersReducedMotion() || !supportsFineHoverPointer()) {
        return;
      }
      const el = e.currentTarget;
      activeElRef.current = el;
      pendingCoordsRef.current = { x: e.clientX, y: e.clientY };

      if (rafRef.current !== null) return;
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        const target = activeElRef.current;
        const coords = pendingCoordsRef.current;
        if (!target || !coords) return;

        const rect = target.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;

        // Normalized position in [-0.5, 0.5]
        const nx = Math.max(-0.5, Math.min(0.5, (coords.x - rect.left) / rect.width - 0.5));
        const ny = Math.max(-0.5, Math.min(0.5, (coords.y - rect.top) / rect.height - 0.5));

        const rotateY = (nx * 2 * maxRotateY).toFixed(2);
        const rotateX = (-ny * 2 * maxRotateX).toFixed(2);
        const parallaxX = (-nx * 2 * maxParallax).toFixed(2);
        const parallaxY = (-ny * 2 * maxParallax).toFixed(2);
        const glareX = ((nx + 0.5) * 100).toFixed(1);
        const glareY = ((ny + 0.5) * 100).toFixed(1);

        target.setAttribute("data-tilting", "true");
        target.style.setProperty("--p-rx", `${rotateX}deg`);
        target.style.setProperty("--p-ry", `${rotateY}deg`);
        target.style.setProperty("--p-px", `${parallaxX}px`);
        target.style.setProperty("--p-py", `${parallaxY}px`);
        target.style.setProperty("--p-glare-x", `${glareX}%`);
        target.style.setProperty("--p-glare-y", `${glareY}%`);
        target.style.setProperty("--p-glare-o", "1");
      });
    },
    [disabled, maxRotateX, maxRotateY, maxParallax],
  );

  const onPointerLeave = useCallback(
    (e: PointerEvent<T>) => {
      resetElement(e.currentTarget);
    },
    [resetElement],
  );

  const onPointerDown = useCallback(
    (e: PointerEvent<T>) => {
      if (disabled || prefersReducedMotion()) return;
      if (e.pointerType !== "mouse") {
        e.currentTarget.setAttribute("data-touch-pressed", "true");
      }
    },
    [disabled],
  );

  const onPointerUp = useCallback((e: PointerEvent<T>) => {
    e.currentTarget.removeAttribute("data-touch-pressed");
  }, []);

  const onPointerCancel = useCallback(
    (e: PointerEvent<T>) => {
      resetElement(e.currentTarget);
    },
    [resetElement],
  );

  return {
    onPointerMove,
    onPointerLeave,
    onPointerDown,
    onPointerUp,
    onPointerCancel,
  };
}

/**
 * Zero-re-render 3D Coverflow depth engine for horizontal poster carousels.
 * Only runs while the carousel row is near the viewport (IntersectionObserver-gated).
 * Smoothly tilts flanking posters inward, elevates center focal posters, and skips
 * completely when `prefers-reduced-motion: reduce` is enabled.
 */
export function useCoverflowCarousel(
  scrollerRef: RefObject<HTMLDivElement | null>,
  itemCount: number,
  options: { enabled?: boolean } = {},
) {
  const { enabled = true } = options;

  useEffect(() => {
    const scroller = scrollerRef.current;
    if (!enabled || !scroller || itemCount === 0 || typeof window === "undefined") return;

    const clearCoverflowStyles = () => {
      const stages = scroller.querySelectorAll<HTMLElement>("[data-coverflow-item]");
      for (const stage of stages) {
        stage.removeAttribute("data-coverflow-focus");
        const card = stage.querySelector<HTMLElement>(".ms-poster-card");
        if (!card) continue;
        card.style.removeProperty("--p-cf-ry");
        card.style.removeProperty("--p-cf-tz");
        card.style.removeProperty("--p-cf-sc");
        card.style.removeProperty("--p-cf-op");
      }
    };

    if (prefersReducedMotion()) {
      clearCoverflowStyles();
      return;
    }

    let rafId: number | null = null;
    let isNearViewport = true;

    const updateCoverflow = () => {
      rafId = null;
      if (!isNearViewport || prefersReducedMotion()) return;

      const containerRect = scroller.getBoundingClientRect();
      const viewportWidth = containerRect.width;
      if (viewportWidth <= 0) return;

      const centerX = containerRect.left + viewportWidth * 0.5;
      const halfSpan = Math.max(220, viewportWidth * 0.55);
      const isCompactViewport = viewportWidth < 640;
      const maxAngle = isCompactViewport ? 6.5 : 10.5;
      const maxScaleDrop = isCompactViewport ? 0.05 : 0.068;
      const maxOpacityDrop = isCompactViewport ? 0.1 : 0.14;

      const stages = scroller.querySelectorAll<HTMLElement>("[data-coverflow-item]");
      if (stages.length === 0) return;

      // Batch DOM reads first to prevent layout thrashing
      const measurements: Array<{
        stage: HTMLElement;
        card: HTMLElement;
        normDist: number;
        visible: boolean;
      }> = [];

      for (const stage of stages) {
        const card = stage.querySelector<HTMLElement>(".ms-poster-card");
        if (!card) continue;
        const rect = stage.getBoundingClientRect();
        const visible = rect.right >= containerRect.left - 160 && rect.left <= containerRect.right + 160;
        const itemCenterX = rect.left + rect.width * 0.5;
        const normDist = Math.max(-1.25, Math.min(1.25, (itemCenterX - centerX) / halfSpan));
        measurements.push({ stage, card, normDist, visible });
      }

      // Batch DOM writes
      for (const { stage, card, normDist, visible } of measurements) {
        if (!visible) continue;
        const absD = Math.min(1, Math.abs(normDist));
        // Gentle dead-zone near center so featured center cards sit flat & crisp
        const curvedD = absD < 0.14 ? 0 : Math.sign(normDist) * ((absD - 0.14) / 0.86);
        const rotateY = (-curvedD * maxAngle).toFixed(2);
        const scale = (1 - Math.abs(curvedD) * maxScaleDrop).toFixed(4);
        const translateZ = ((1 - absD) * 14 - 6).toFixed(1);
        const opacity = (1 - Math.abs(curvedD) * maxOpacityDrop).toFixed(3);

        if (absD < 0.28) {
          stage.setAttribute("data-coverflow-focus", "true");
        } else {
          stage.removeAttribute("data-coverflow-focus");
        }

        card.style.setProperty("--p-cf-ry", `${rotateY}deg`);
        card.style.setProperty("--p-cf-tz", `${translateZ}px`);
        card.style.setProperty("--p-cf-sc", scale);
        card.style.setProperty("--p-cf-op", opacity);
      }
    };

    const scheduleUpdate = () => {
      if (rafId !== null || !isNearViewport) return;
      rafId = window.requestAnimationFrame(updateCoverflow);
    };

    let io: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== "undefined") {
      io = new IntersectionObserver(
        (entries) => {
          const nextVisible = entries.some((entry) => entry.isIntersecting);
          isNearViewport = nextVisible;
          if (nextVisible) scheduleUpdate();
        },
        { rootMargin: "200px 0px" },
      );
      io.observe(scroller);
    }

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(scheduleUpdate);
      ro.observe(scroller);
    }

    scroller.addEventListener("scroll", scheduleUpdate, { passive: true });
    // Initial pass after paint
    scheduleUpdate();

    return () => {
      scroller.removeEventListener("scroll", scheduleUpdate);
      io?.disconnect();
      ro?.disconnect();
      if (rafId !== null) window.cancelAnimationFrame(rafId);
    };
  }, [scrollerRef, itemCount, enabled]);
}

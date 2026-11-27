import { useCallback, useEffect, useState } from "react";
import { useLocation } from "@tanstack/react-router";
import { ExternalLink, X } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import {
  getEffectiveWhatsAppStatus,
  recordWhatsAppInviteAction,
  setWhatsAppModalOpen,
  subscribeWhatsAppStatusUpdates,
  WHATSAPP_COMMUNITY_URL,
  WHATSAPP_GROUP_NAME,
  type WhatsAppInviteStatus,
} from "@/lib/whatsapp-community";

/** Official WhatsApp emblem vector icon. */
function WhatsAppIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="currentColor"
      aria-hidden="true"
      className={className}
    >
      <path d="M16.002 3.2C8.943 3.2 3.2 8.943 3.2 16.002c0 2.26.59 4.466 1.711 6.412L3.1 29.02l6.774-1.776a12.75 12.75 0 0 0 6.128 1.56c7.058 0 12.8-5.743 12.8-12.802 0-7.059-5.742-12.802-12.8-12.802Zm0 23.437a10.6 10.6 0 0 1-5.409-1.482l-.388-.23-4.02 1.054 1.073-3.92-.252-.402a10.576 10.576 0 0 1-1.622-5.655c0-5.862 4.77-10.633 10.635-10.633 2.84 0 5.51 1.107 7.516 3.116a10.562 10.562 0 0 1 3.112 7.517c0 5.864-4.771 10.635-10.645 10.635Zm5.834-7.963c-.32-.16-1.89-.932-2.183-1.04-.293-.106-.507-.16-.72.16-.214.32-.826 1.04-1.013 1.253-.187.213-.374.24-.694.08-.32-.16-1.35-.498-2.573-1.588-.951-.848-1.594-1.896-1.78-2.216-.187-.32-.02-.493.14-.652.144-.143.32-.373.48-.56.16-.186.213-.32.32-.533.106-.213.053-.4-.027-.56-.08-.16-.72-1.734-.987-2.374-.26-.624-.524-.54-.72-.55l-.613-.01c-.213 0-.56.08-.853.4-.293.32-1.12 1.094-1.12 2.668 0 1.573 1.147 3.094 1.307 3.307.16.213 2.257 3.446 5.468 4.832.764.33 1.36.527 1.825.675.767.244 1.465.21 2.017.127.615-.092 1.89-.773 2.157-1.52.266-.747.266-1.387.186-1.52-.08-.133-.293-.213-.613-.373Z" />
    </svg>
  );
}

/**
 * Post-signup WhatsApp Community invitation popup.
 *
 * Behaviour:
 * - Triggered ONLY after a user successfully completes account registration.
 * - Never shown on /auth, /register, or /admin routes so it cannot interfere with auth flows.
 * - Persists user choice ("joined" or "dismissed") to localStorage & Supabase user_metadata
 *   so it never reappears repeatedly on page navigation or future visits.
 * - Uses WhatsApp's official Universal Link (`https://chat.whatsapp.com/...`) so Android/iOS
 *   launch the installed WhatsApp app natively and seamlessly fall back to browser otherwise.
 */
export function WhatsAppCommunityPopup() {
  const { user, loading } = useAuth();
  const { pathname } = useLocation();
  const [status, setStatus] = useState<WhatsAppInviteStatus | null>(null);

  const hiddenRoute =
    pathname.startsWith("/auth") ||
    pathname.startsWith("/register") ||
    pathname.startsWith("/forgot-password") ||
    pathname.startsWith("/reset-password") ||
    pathname.startsWith("/admin");

  useEffect(() => {
    if (loading || !user?.id) {
      setStatus(null);
      return;
    }
    setStatus(getEffectiveWhatsAppStatus(user));
  }, [user, loading]);

  useEffect(() => {
    if (!user?.id) return;
    return subscribeWhatsAppStatusUpdates((detail) => {
      if (detail.userId === user.id) {
        setStatus(detail.status);
      }
    });
  }, [user?.id]);

  const isOpen = Boolean(!loading && user?.id && !hiddenRoute && status === "pending");

  // Broadcast modal visibility so other post-signup dialogs wait cleanly without stacking
  useEffect(() => {
    setWhatsAppModalOpen(isOpen);
    return () => {
      setWhatsAppModalOpen(false);
    };
  }, [isOpen]);

  const handleDismiss = useCallback(() => {
    if (!user?.id) return;
    setStatus("dismissed");
    recordWhatsAppInviteAction(user.id, "dismissed");
  }, [user?.id]);

  const handleJoinClick = useCallback(() => {
    if (!user?.id) return;
    setStatus("joined");
    recordWhatsAppInviteAction(user.id, "joined");
  }, [user?.id]);

  // Close cleanly on Escape key and lock background scroll while open
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        handleDismiss();
      }
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isOpen, handleDismiss]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4 backdrop-blur-md animate-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="whatsapp-community-title"
      aria-describedby="whatsapp-community-description"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleDismiss();
      }}
    >
      <div className="relative w-full max-w-[420px] max-h-[90dvh] overflow-y-auto rounded-2xl border border-white/10 bg-surface p-6 shadow-card animate-modal-pop sm:rounded-3xl sm:p-7">
        {/* Subtle top atmospheric WhatsApp emerald glow */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-20 left-1/2 h-40 w-64 -translate-x-1/2 rounded-full bg-[#25D366]/18 blur-3xl"
        />

        {/* Accessible 44x44 touch-target close button */}
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Close WhatsApp invitation"
          className="absolute right-3 top-3 inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-xl text-muted-foreground transition-colors duration-150 hover:bg-white/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#25D366]"
        >
          <X className="size-4" />
        </button>

        <div className="relative flex flex-col items-center text-center">
          {/* WhatsApp emblem */}
          <div className="mb-4 flex size-14 items-center justify-center rounded-2xl bg-[#25D366] text-[#042311] shadow-[0_12px_28px_-8px_rgba(37,211,102,0.55)]">
            <WhatsAppIcon className="size-8" />
          </div>

          {/* Subtitle */}
          <p className="text-sm font-medium tracking-wide text-foreground/85">
            Welcome to Moviestream Uganda 🎬
          </p>

          {/* Title */}
          <h2
            id="whatsapp-community-title"
            className="mt-1.5 font-display text-3xl leading-[1.05] tracking-wide text-foreground [text-wrap:balance] sm:text-4xl"
          >
            Join Our WhatsApp Community!
          </h2>

          {/* Description */}
          <p
            id="whatsapp-community-description"
            className="mt-3 max-w-[36ch] text-sm leading-relaxed text-muted-foreground sm:text-[15px]"
          >
            Become part of our community! Join our official WhatsApp group to receive movie updates,
            announcements, new releases and important notifications.
          </p>

          {/* Group identity hairline row */}
          <div className="mt-5 flex w-full items-center justify-between gap-3 border-y border-border/80 py-3.5 text-left">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[#25D366]/15 text-[#25D366]">
                <WhatsAppIcon className="size-5" />
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-foreground">
                  {WHATSAPP_GROUP_NAME}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  Official WhatsApp Group · New Releases &amp; Updates
                </p>
              </div>
            </div>
          </div>

          {/* Actions */}
          <div className="mt-6 flex w-full flex-col gap-2.5">
            <a
              href={WHATSAPP_COMMUNITY_URL}
              target="_blank"
              rel="noopener noreferrer"
              onClick={handleJoinClick}
              className="inline-flex min-h-[48px] w-full items-center justify-center gap-2.5 whitespace-nowrap rounded-xl bg-[#25D366] px-6 py-3 text-sm font-bold tracking-wide text-[#042311] shadow-[0_12px_30px_-10px_rgba(37,211,102,0.6)] transition-all duration-150 hover:bg-[#20BD5A] active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#25D366] focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
            >
              <WhatsAppIcon className="size-5 shrink-0" />
              <span>JOIN WHATSAPP GROUP</span>
              <ExternalLink className="size-4 shrink-0 opacity-75" aria-hidden="true" />
            </a>

            <button
              type="button"
              onClick={handleDismiss}
              className="inline-flex min-h-[44px] w-full cursor-pointer items-center justify-center whitespace-nowrap rounded-xl px-4 py-2.5 text-sm font-medium text-muted-foreground transition-colors duration-150 hover:bg-white/5 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Maybe later
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

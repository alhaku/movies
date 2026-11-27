// State & persistence helper for the post-signup WhatsApp Community invitation popup.
// Tracks per-user status in both localStorage (instant, navigation-safe) and
// Supabase user_metadata (cross-device persistence for returning users) without
// requiring any database schema changes or blocking auth/navigation.

import type { User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

export const WHATSAPP_COMMUNITY_URL =
  "https://chat.whatsapp.com/GmBH0zqsJCB2NbxaGmEunf?s=cl&p=i&iam=2";

export const WHATSAPP_GROUP_NAME = "Moviestream Uganda";

export type WhatsAppInviteStatus = "pending" | "joined" | "dismissed";

const STORAGE_PREFIX = "ms:whatsapp-invite:";
const QUEUED_EVENT = "ms:whatsapp-invite-updated";

type StoredRecord = {
  status: WhatsAppInviteStatus;
  updatedAt: number;
};

let modalOpenState = false;
const visibilityListeners = new Set<(open: boolean) => void>();

export function isWhatsAppModalOpen(): boolean {
  return modalOpenState;
}

export function setWhatsAppModalOpen(open: boolean): void {
  if (modalOpenState === open) return;
  modalOpenState = open;
  for (const listener of visibilityListeners) {
    try {
      listener(open);
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function subscribeWhatsAppModalVisibility(
  listener: (open: boolean) => void,
): () => void {
  visibilityListeners.add(listener);
  return () => {
    visibilityListeners.delete(listener);
  };
}

function isValidStatus(value: unknown): value is WhatsAppInviteStatus {
  return value === "pending" || value === "joined" || value === "dismissed";
}

export function readLocalWhatsAppStatus(userId: string): WhatsAppInviteStatus | null {
  if (typeof window === "undefined" || !userId) return null;
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${userId}`);
    if (!raw) return null;
    if (isValidStatus(raw)) return raw;
    const parsed = JSON.parse(raw) as Partial<StoredRecord>;
    return isValidStatus(parsed?.status) ? parsed.status : null;
  } catch {
    return null;
  }
}

export function writeLocalWhatsAppStatus(userId: string, status: WhatsAppInviteStatus): void {
  if (typeof window === "undefined" || !userId) return;
  try {
    const payload: StoredRecord = { status, updatedAt: Date.now() };
    window.localStorage.setItem(`${STORAGE_PREFIX}${userId}`, JSON.stringify(payload));
  } catch {
    // Private browsing or quota errors — fall back cleanly to in-memory / metadata state
  }
  try {
    window.dispatchEvent(new CustomEvent(QUEUED_EVENT, { detail: { userId, status } }));
  } catch {
    // Ignore CustomEvent errors in restricted environments
  }
}

export function subscribeWhatsAppStatusUpdates(
  listener: (detail: { userId: string; status: WhatsAppInviteStatus }) => void,
): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = (event: Event) => {
    const detail = (event as CustomEvent<{ userId?: string; status?: WhatsAppInviteStatus }>)
      .detail;
    if (detail?.userId && isValidStatus(detail.status)) {
      listener({ userId: detail.userId, status: detail.status });
    }
  };
  window.addEventListener(QUEUED_EVENT, handler);
  return () => window.removeEventListener(QUEUED_EVENT, handler);
}

/**
 * Resolves the effective invitation status for an authenticated user.
 * - Completed actions ("joined" or "dismissed") in either localStorage or Supabase
 *   user_metadata always win so the popup never reappears repeatedly.
 * - "pending" is only set during a fresh signup flow (never for existing login users).
 */
export function getEffectiveWhatsAppStatus(
  user: Pick<User, "id" | "user_metadata"> | null | undefined,
): WhatsAppInviteStatus | null {
  if (!user?.id) return null;

  const localStatus = readLocalWhatsAppStatus(user.id);
  const metaRaw = (user.user_metadata as Record<string, unknown> | undefined)?.[
    "whatsapp_invite_status"
  ];
  const metaStatus: WhatsAppInviteStatus | null = isValidStatus(metaRaw) ? metaRaw : null;

  if (localStatus === "joined" || localStatus === "dismissed") {
    return localStatus;
  }
  if (metaStatus === "joined" || metaStatus === "dismissed") {
    writeLocalWhatsAppStatus(user.id, metaStatus);
    return metaStatus;
  }
  if (localStatus === "pending" || metaStatus === "pending") {
    return "pending";
  }
  return null;
}

/**
 * Marks a newly registered user as eligible to see the WhatsApp invitation popup
 * immediately after their signup finishes and navigation lands.
 */
export function queueWhatsAppInviteAfterSignup(userId: string | null | undefined): void {
  if (!userId) return;
  const existing = readLocalWhatsAppStatus(userId);
  if (existing === "joined" || existing === "dismissed") return;
  writeLocalWhatsAppStatus(userId, "pending");
}

/**
 * Records that the user clicked "JOIN WHATSAPP GROUP" ("joined") or
 * dismissed the invitation ("dismissed"), updating localStorage synchronously
 * and syncing to Supabase user_metadata in the background.
 */
export function recordWhatsAppInviteAction(
  userId: string | null | undefined,
  action: "joined" | "dismissed",
): void {
  if (!userId) return;
  writeLocalWhatsAppStatus(userId, action);

  // Persist cross-device status in Supabase auth user_metadata without blocking UI or auth
  if (typeof supabase?.auth?.updateUser === "function") {
    void supabase.auth
      .updateUser({
        data: {
          whatsapp_invite_status: action,
          whatsapp_invite_updated_at: new Date().toISOString(),
        },
      })
      .catch(() => {
        // Local storage already persists the user's choice if offline
      });
  }
}

/** Test-only helper to reset module-level modal visibility state. */
export function _resetWhatsAppCommunityForTests(): void {
  modalOpenState = false;
  visibilityListeners.clear();
}

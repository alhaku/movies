// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { User } from "@supabase/supabase-js";

const mockUpdateUser = vi.fn().mockResolvedValue({ data: { user: null }, error: null });

const mockLocation = { pathname: "/" };
const mockAuthState: {
  user: Partial<User> | null;
  loading: boolean;
} = {
  user: null,
  loading: false,
};

vi.mock("@tanstack/react-router", () => ({
  useLocation: () => mockLocation,
}));

vi.mock("@/hooks/use-auth", () => ({
  useAuth: () => mockAuthState,
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      updateUser: (...args: unknown[]) => mockUpdateUser(...args),
    },
  },
}));

import { WhatsAppCommunityPopup } from "@/components/ms/WhatsAppCommunityPopup";
import {
  _resetWhatsAppCommunityForTests,
  isWhatsAppModalOpen,
  queueWhatsAppInviteAfterSignup,
  readLocalWhatsAppStatus,
  WHATSAPP_COMMUNITY_URL,
} from "@/lib/whatsapp-community";

function makeUser(id: string, userMetadata: Record<string, unknown> = {}): Partial<User> {
  return {
    id,
    email: `${id}@moviestream.ug`,
    user_metadata: userMetadata,
  };
}

describe("WhatsAppCommunityPopup post-signup flow", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    _resetWhatsAppCommunityForTests();
    mockLocation.pathname = "/";
    mockAuthState.user = null;
    mockAuthState.loading = false;
  });

  afterEach(() => {
    cleanup();
    window.localStorage.clear();
    _resetWhatsAppCommunityForTests();
  });

  it("does not display for unauthenticated guests", () => {
    render(<WhatsAppCommunityPopup />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(isWhatsAppModalOpen()).toBe(false);
  });

  it("does not display for returning users who have no pending invitation status", () => {
    mockAuthState.user = makeUser("returning-user-1");
    render(<WhatsAppCommunityPopup />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("does not display while still on /auth or /register before registration completes", () => {
    mockLocation.pathname = "/auth";
    mockAuthState.user = makeUser("new-user-auth", { whatsapp_invite_status: "pending" });
    render(<WhatsAppCommunityPopup />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("displays immediately after successful signup with exact copy, group name, and official WhatsApp URL", async () => {
    queueWhatsAppInviteAfterSignup("new-user-1");
    mockAuthState.user = makeUser("new-user-1", { whatsapp_invite_status: "pending" });

    render(<WhatsAppCommunityPopup />);

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toBeTruthy();
    expect(isWhatsAppModalOpen()).toBe(true);
    expect(screen.getByText("Join Our WhatsApp Community!")).toBeTruthy();
    expect(screen.getByText("Welcome to Moviestream Uganda 🎬")).toBeTruthy();
    expect(
      screen.getByText(
        "Become part of our community! Join our official WhatsApp group to receive movie updates, announcements, new releases and important notifications.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("Moviestream Uganda")).toBeTruthy();

    const joinLink = screen.getByRole("link", { name: /join whatsapp group/i });
    expect(joinLink.getAttribute("href")).toBe(WHATSAPP_COMMUNITY_URL);
    expect(joinLink.getAttribute("target")).toBe("_blank");
    expect(joinLink.getAttribute("rel")).toBe("noopener noreferrer");

    expect(screen.getByRole("button", { name: /maybe later/i })).toBeTruthy();
  });

  it("records 'joined', closes popup, and does not reappear on subsequent navigations", async () => {
    queueWhatsAppInviteAfterSignup("new-user-join");
    mockAuthState.user = makeUser("new-user-join", { whatsapp_invite_status: "pending" });

    const { rerender } = render(<WhatsAppCommunityPopup />);
    const joinLink = await screen.findByRole("link", { name: /join whatsapp group/i });

    fireEvent.click(joinLink);

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(isWhatsAppModalOpen()).toBe(false);
    expect(readLocalWhatsAppStatus("new-user-join")).toBe("joined");
    expect(mockUpdateUser).toHaveBeenCalledWith({
      data: expect.objectContaining({ whatsapp_invite_status: "joined" }),
    });

    // Simulate navigating to another page — must not reappear
    mockLocation.pathname = "/movies";
    rerender(<WhatsAppCommunityPopup />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("records 'dismissed' when clicking 'Maybe later' and never shows again on future visits", async () => {
    queueWhatsAppInviteAfterSignup("new-user-later");
    mockAuthState.user = makeUser("new-user-later", { whatsapp_invite_status: "pending" });

    render(<WhatsAppCommunityPopup />);
    const laterBtn = await screen.findByRole("button", { name: /maybe later/i });

    fireEvent.click(laterBtn);

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(readLocalWhatsAppStatus("new-user-later")).toBe("dismissed");
    expect(mockUpdateUser).toHaveBeenCalledWith({
      data: expect.objectContaining({ whatsapp_invite_status: "dismissed" }),
    });

    // Remounting as returning user never re-opens the popup
    cleanup();
    render(<WhatsAppCommunityPopup />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("dismisses cleanly when pressing Escape", async () => {
    mockAuthState.user = makeUser("new-user-esc", { whatsapp_invite_status: "pending" });

    render(<WhatsAppCommunityPopup />);
    await screen.findByRole("dialog");

    fireEvent.keyDown(window, { key: "Escape" });

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).toBeNull();
    });
    expect(readLocalWhatsAppStatus("new-user-esc")).toBe("dismissed");
  });

  it("respects cross-device returning user metadata when already joined or dismissed", () => {
    mockAuthState.user = makeUser("returning-joined", { whatsapp_invite_status: "joined" });
    render(<WhatsAppCommunityPopup />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(readLocalWhatsAppStatus("returning-joined")).toBe("joined");

    cleanup();
    mockAuthState.user = makeUser("returning-dismissed", { whatsapp_invite_status: "dismissed" });
    render(<WhatsAppCommunityPopup />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(readLocalWhatsAppStatus("returning-dismissed")).toBe("dismissed");
  });
});

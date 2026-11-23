import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { BunnyStreamPlayer } from "@/components/ms/BunnyStreamPlayer";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, ...props }: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a {...props}>{children}</a>
  ),
  useRouter: () => ({ navigate: vi.fn() }),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
    },
  },
}));

vi.mock("@/components/ms/Premium", () => ({
  DownloadButton: () => <button type="button">Download</button>,
}));

vi.mock("@/components/ms/WatchGate", () => ({
  SubscriptionRequiredModal: ({ open, title }: { open: boolean; title: string }) =>
    open ? <div data-testid="subscription-modal">Subscribe to continue {title}</div> : null,
}));

const VALID_EMBED =
  "https://player.mediadelivery.net/embed/312456/8c7e1a2b-4f9d-4c11-9a22-1234567890ab?autoplay=true&responsive=true";

describe("BunnyStreamPlayer", () => {
  it("renders official Bunny Stream iframe with fullscreen support and processes trusted Player.js messages only", () => {
    const onProgress = vi.fn();
    render(
      <BunnyStreamPlayer
        embedUrl={VALID_EMBED}
        title="Big Buck Bunny"
        subtitle="2008 · PG"
        onProgress={onProgress}
      />,
    );

    const iframe = screen.getByTestId("bunny-stream-iframe") as HTMLIFrameElement;
    expect(iframe.src).toBe(VALID_EMBED);
    expect(iframe.getAttribute("allow")).toContain("fullscreen");

    // Untrusted origin messages must be ignored completely
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "https://evil.example.com",
          data: JSON.stringify({ event: "timeupdate", value: { seconds: 999, duration: 1200 } }),
        }),
      );
    });
    expect(onProgress).not.toHaveBeenCalled();

    // Trusted Bunny origin timeupdate saves progress
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "https://player.mediadelivery.net",
          data: JSON.stringify({ event: "timeupdate", value: { seconds: 45, duration: 600 } }),
        }),
      );
    });
    expect(onProgress).toHaveBeenCalledWith(45, 600);
  });

  it("rejects non-Bunny embed URLs without mounting an iframe", () => {
    render(
      <BunnyStreamPlayer
        embedUrl="https://untrusted.example.com/embed/1/2"
        title="Invalid Movie"
      />,
    );

    expect(screen.queryByTestId("bunny-stream-iframe")).toBeNull();
    expect(screen.getByText("Unable to play video")).toBeInTheDocument();
  });

  it("enforces the server 2-minute free preview gate by tearing down the iframe and opening the subscribe modal", async () => {
    const beat = vi.fn().mockResolvedValue({ remaining: 0, unlimited: false });
    render(
      <BunnyStreamPlayer
        embedUrl={VALID_EMBED}
        title="Preview Movie"
        preview={{ remaining: 10, beat }}
      />,
    );

    expect(screen.getByTestId("bunny-preview-countdown")).toBeInTheDocument();

    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "https://player.mediadelivery.net",
          data: JSON.stringify({ event: "play" }),
        }),
      );
      await Promise.resolve();
    });

    expect(beat).toHaveBeenCalledWith("start");
    expect(screen.queryByTestId("bunny-stream-iframe")).toBeNull();
    expect(screen.getByTestId("subscription-modal")).toHaveTextContent("Subscribe to continue Preview Movie");
  });

  it("surfaces a recoverable error state with Retry on player error events", () => {
    render(
      <BunnyStreamPlayer
        embedUrl={VALID_EMBED}
        title="Error Recovery Movie"
      />,
    );

    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "https://player.mediadelivery.net",
          data: JSON.stringify({ event: "error" }),
        }),
      );
    });

    expect(screen.getByText("Unable to play video")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    expect(screen.queryByText("Unable to play video")).toBeNull();
  });
});

import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { VidSrcPlayer } from "@/components/ms/VidSrcPlayer";

const mockNavigate = vi.fn();

vi.mock("@tanstack/react-router", () => ({
  useRouter: () => ({ navigate: mockNavigate }),
  Link: ({ children, to, ...rest }: Record<string, unknown>) => (
    <a href={String(to ?? "#")} {...rest}>
      {children as React.ReactNode}
    </a>
  ),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: vi.fn(async () => ({ data: { session: null } })),
    },
  },
}));

describe("VidSrcPlayer (native VidSrc embed inside MovieStream)", () => {
  beforeEach(() => {
    mockNavigate.mockReset();
  });

  it("renders VidSrc's own embed player inside MovieStream without MovieStream transport bar, source selector, or external links", () => {
    render(
      <VidSrcPlayer
        mediaType="movie"
        sourceId="tt1300854"
        title="Iron Man 3"
        settings={{ domain: "https://vidsrc.sh", autoplay: false, autonext: false }}
      />,
    );

    const iframe = screen.getByTestId("vidsrc-embed-iframe") as HTMLIFrameElement;
    expect(iframe.src).toBe("https://vidsrc.sh/embed/movie/tt1300854");
    expect(screen.queryByTestId("vidsrc-transport-bar")).toBeNull();
    expect(screen.queryByTestId("playback-source-selector")).toBeNull();
    expect(document.querySelector('a[target="_blank"]')).toBeNull();
  });

  it("blocks external window.open popups while mounted and reports blocked attempts", () => {
    const onBlockedAttempt = vi.fn();
    const { unmount } = render(
      <VidSrcPlayer
        mediaType="movie"
        sourceId="tt1300854"
        title="Iron Man 3"
        settings={{ domain: "https://vidsrc.sh", autoplay: false, autonext: false }}
        onBlockedAttempt={onBlockedAttempt}
      />,
    );

    let popup: Window | null = null;
    act(() => {
      popup = window.open("https://ads.external.example/popup", "_blank");
    });
    expect(popup).toBeNull();
    expect(onBlockedAttempt).toHaveBeenCalledTimes(1);

    unmount();
  });

  it("handles VidSrc PLAYER_EVENT progress saving and TV autonext while ignoring untrusted origins", async () => {
    const onProgress = vi.fn();
    const onEpisodeChange = vi.fn();

    render(
      <VidSrcPlayer
        mediaType="tv"
        sourceId="1399"
        title="Game of Thrones"
        initialSeason={1}
        initialEpisode={1}
        seasons={[{ season: 1, episodes: 10 }]}
        settings={{ domain: "https://vidsrc.sh", autoplay: false, autonext: true }}
        onProgress={onProgress}
        onEpisodeChange={onEpisodeChange}
      />,
    );

    const iframe = screen.getByTestId("vidsrc-embed-iframe") as HTMLIFrameElement;
    const postMessageSpy = vi.fn();
    Object.defineProperty(iframe, "contentWindow", {
      value: { postMessage: postMessageSpy },
      configurable: true,
    });

    // Untrusted origin is ignored
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "https://evil.example",
          source: iframe.contentWindow as unknown as MessageEventSource,
          data: {
            type: "PLAYER_EVENT",
            data: { player_status: "playing", player_progress: 99, player_duration: 1200 },
          },
        }),
      );
    });
    expect(onProgress).not.toHaveBeenCalled();

    // Valid VidSrc origin updates progress and auto-advances episode on completion
    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "https://vidsrc.sh",
          source: iframe.contentWindow as unknown as MessageEventSource,
          data: JSON.stringify({
            type: "PLAYER_EVENT",
            data: {
              player_status: "completed",
              player_progress: 3000,
              player_duration: 3000,
              player_info: { season: 1, episode: 1 },
            },
          }),
        }),
      );
    });

    await waitFor(() => {
      expect(onProgress).toHaveBeenCalledWith(0, 3000, 1, 1);
      expect(onEpisodeChange).toHaveBeenCalledWith(1, 2);
    });
  });
});

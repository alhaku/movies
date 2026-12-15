import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TheaterPlayer } from "@/components/ms/TheaterPlayer";
import { VidSrcPlayer } from "@/components/ms/VidSrcPlayer";
import { setAdShieldEnabled } from "@/lib/ad-shield-store";
import {
  installParentNavigationGuard,
  installSiteAdBlocker,
  isAllowlistedUrl,
  isBlockedAdOrTrackerUrl,
} from "@/lib/site-ad-blocker";
import {
  APPROVED_VIDSRC_DOMAINS,
  buildVidSrcEmbedUrl,
  DEFAULT_VIDSRC_DOMAIN,
  getCompatibleIframeSandbox,
  isApprovedEmbedUrl,
  parseApprovedVidSrcDomain,
  resolveVidSrcSourceId,
  sanitizeWorkingVidSrcDomain,
} from "@/lib/vidsrc-player";
import { loadWatchProgress, saveWatchProgress } from "@/lib/vidsrc-service";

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

describe("vidsrc-player allowlist, URL builder & iframe sandbox compatibility", () => {
  it("parses approved domains and rejects lookalikes, credentials, and non-default ports", () => {
    expect(APPROVED_VIDSRC_DOMAINS).toHaveLength(13);
    expect(parseApprovedVidSrcDomain("vidsrc.me")).toBe("vidsrc.me");
    expect(parseApprovedVidSrcDomain("https://vidsrcme.su/embed/movie/123")).toBe("vidsrcme.su");

    // Reject lookalikes, credentials, non-default ports, and invalid schemes
    expect(parseApprovedVidSrcDomain("https://vidsrc.sh.evil.com")).toBe(DEFAULT_VIDSRC_DOMAIN);
    expect(parseApprovedVidSrcDomain("https://user:pass@vidsrc.me")).toBe(DEFAULT_VIDSRC_DOMAIN);
    expect(parseApprovedVidSrcDomain("https://vidsrc.me:8443")).toBe(DEFAULT_VIDSRC_DOMAIN);
    expect(parseApprovedVidSrcDomain("javascript:alert(1)")).toBe(DEFAULT_VIDSRC_DOMAIN);

    // Unavailable mirrors (vidsrc.cc SAMEORIGIN + 502 mirrors) fall back to vidsrc.sh
    for (const badMirror of [
      "vidsrc.cc",
      "vidsrc.in",
      "vidsrc.xyz",
      "vidsrc.vip",
      "vidsrc.pro",
      "vidsrc.icu",
    ]) {
      expect(sanitizeWorkingVidSrcDomain(badMirror)).toBe("vidsrc.sh");
    }
    expect(sanitizeWorkingVidSrcDomain("vidsrc.to")).toBe("vidsrc.to");
  });

  it("prefers valid IMDb ID over TMDB ID and rejects malformed IDs", () => {
    expect(resolveVidSrcSourceId({ imdbId: "tt1300854", tmdbId: 68721 })).toBe("tt1300854");
    expect(resolveVidSrcSourceId({ imdbId: "bad-id", tmdbId: 68721 })).toBe("68721");
    expect(resolveVidSrcSourceId({ imdbId: "tt12", tmdbId: "abc" })).toBeNull();
  });

  it("builds validated movie, TV episode, and TV picker embed URLs with safe params", () => {
    const movieUrl = buildVidSrcEmbedUrl({
      domain: "vidsrc.to",
      mediaType: "movie",
      imdbId: "tt1300854",
      startAt: 124.9,
      settings: {
        autoplay: true,
        dsLang: "en",
        subUrl: "https://cdn.example.com/captions.vtt",
        subLabel: "English",
        subLang: "en",
      },
    });
    expect(movieUrl).toBe(
      "https://vidsrc.to/embed/movie/tt1300854?autoplay=1&startAt=124&ds_lang=en&sub_url=https%3A%2F%2Fcdn.example.com%2Fcaptions.vtt&sub_label=English&sub_lang=en",
    );
    expect(isApprovedEmbedUrl(movieUrl)).toBe(true);

    // Non-HTTPS subtitle URL must be dropped
    const movieHttpSub = buildVidSrcEmbedUrl({
      domain: "vidsrc.sh",
      mediaType: "movie",
      tmdbId: 927085,
      startAt: 4, // <= 5s must be omitted
      settings: {
        subUrl: "http://insecure.example.com/sub.vtt",
        subLabel: "Bad",
      },
    });
    expect(movieHttpSub).toBe("https://vidsrc.sh/embed/movie/927085");

    // TV episode mode vs TV Series Picker mode
    const tvEp = buildVidSrcEmbedUrl({
      domain: "vidsrc.sh",
      mediaType: "tv",
      tmdbId: 1399,
      season: 2,
      episode: 5,
      startAt: 90,
      settings: { autonext: true },
    });
    expect(tvEp).toBe("https://vidsrc.sh/embed/tv/1399/2/5?autonext=1&startAt=90");

    const tvPicker = buildVidSrcEmbedUrl({
      domain: "vidsrc.sh",
      mediaType: "tv",
      tmdbId: 1399,
      season: 2,
      episode: 5,
      useTvPicker: true,
      startAt: 90, // omitted in picker mode
      settings: { autonext: true },
    });
    expect(tvPicker).toBe("https://vidsrc.sh/embed/tv/1399?autonext=1");

    // Reject spoofed URLs
    expect(isApprovedEmbedUrl("http://vidsrc.sh/embed/movie/tt1300854")).toBe(false);
    expect(isApprovedEmbedUrl("https://vidsrc.sh.evil.com/embed/movie/tt1300854")).toBe(false);
    expect(isApprovedEmbedUrl("https://vidsrc.sh/other/path")).toBe(false);
  });

  it("omits sandbox attribute for vidsrc.* / vidsrcme.* hosts and returns restrictive sandbox for other hosts", () => {
    for (const domain of APPROVED_VIDSRC_DOMAINS) {
      expect(getCompatibleIframeSandbox(domain)).toBeUndefined();
    }
    expect(getCompatibleIframeSandbox("https://sub.vidsrc.sh")).toBeUndefined();
    expect(getCompatibleIframeSandbox("https://player.custom-host.example")).toBe(
      "allow-scripts allow-same-origin allow-forms allow-presentation allow-orientation-lock",
    );
  });
});

describe("site-ad-blocker (parent navigation guard & origin ad/tracker blocker)", () => {
  it("classifies ad/tracker URLs while allowlisting VidSrc, TMDB, Google Fonts, blob/data, and /api/*", () => {
    expect(isBlockedAdOrTrackerUrl("https://pagead2.googlesyndication.com/pagead/js/ads.js")).toBe(
      true,
    );
    expect(isBlockedAdOrTrackerUrl("https://cdn.popads.net/pop.js")).toBe(true);
    expect(isBlockedAdOrTrackerUrl("https://example.org/scripts/prebid.min.js")).toBe(true);

    expect(isAllowlistedUrl("https://vidsrc.sh/info/movie/tt1300854.json")).toBe(true);
    expect(isAllowlistedUrl("https://image.tmdb.org/t/p/w500/poster.jpg")).toBe(true);
    expect(isAllowlistedUrl("https://fonts.googleapis.com/css2?family=Inter")).toBe(true);
    expect(isAllowlistedUrl("blob:https://localhost/1234")).toBe(true);
    expect(isBlockedAdOrTrackerUrl("/api/vidsrc/catalog")).toBe(false);
  });

  it("blocks window.open with a closed stub and intercepts external _blank links cleanly", () => {
    const onBlocked = vi.fn();
    const cleanup = installParentNavigationGuard(
      () => null,
      () => true,
      onBlocked,
    );

    const stub = window.open("https://ads.external.example/popunder", "_blank");
    expect(stub).not.toBeNull();
    expect(stub?.closed).toBe(true);
    expect(onBlocked).toHaveBeenCalledTimes(1);

    const anchor = document.createElement("a");
    anchor.href = "https://pop.external.example/redirect";
    anchor.target = "_blank";
    document.body.appendChild(anchor);
    const clickEvent = new MouseEvent("click", { bubbles: true, cancelable: true });
    anchor.dispatchEvent(clickEvent);
    expect(clickEvent.defaultPrevented).toBe(true);
    anchor.remove();

    cleanup();
  });

  it("safely overrides getter-only window.fetch, returns 204 with null body for ad hosts, and restores cleanly", async () => {
    const originalDescriptor = Object.getOwnPropertyDescriptor(window, "fetch");
    const spyFetch = vi.fn(async () => new Response("ok", { status: 200 }));

    // Simulate Chromium/sandbox getter-only window.fetch
    Object.defineProperty(window, "fetch", {
      configurable: true,
      get: () => spyFetch,
    });

    const onBlocked = vi.fn();
    const cleanup = installSiteAdBlocker(onBlocked);

    // Blocked ad host -> 204 response with null body (never throws on Response constructor)
    const blockedRes = await window.fetch("https://googleads.g.doubleclick.net/pagead/id");
    expect(blockedRes.status).toBe(204);
    expect(blockedRes.body).toBeNull();
    expect(onBlocked).toHaveBeenCalledTimes(1);
    expect(spyFetch).not.toHaveBeenCalled();

    // Allowlisted VidSrc host -> passes through to original fetch
    const allowedRes = await window.fetch("https://vidsrc.sh/info/movie/tt1300854.json");
    expect(allowedRes.status).toBe(200);
    expect(spyFetch).toHaveBeenCalledTimes(1);

    // MutationObserver prunes injected ad script on host document
    const badScript = document.createElement("script");
    badScript.src = "https://cdn.popcash.net/pop.js";
    document.body.appendChild(badScript);
    await waitFor(() => {
      expect(badScript.isConnected).toBe(false);
    });

    cleanup();
    // Restored descriptor points back to spyFetch
    expect(window.fetch).toBe(spyFetch);

    if (originalDescriptor) {
      Object.defineProperty(window, "fetch", originalDescriptor);
    }
  });
});

describe("TheaterPlayer (inline VidSrc theater player)", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    window.localStorage.clear();
    setAdShieldEnabled(true);
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/info/tv/1399/1/1.json")) {
        return new Response(
          JSON.stringify({
            title: "Game of Thrones",
            year: 2011,
            quality: "HD",
            seasons: [
              { season: 1, episodes: 10 },
              { season: 2, episodes: 10 },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (url.includes("/info/tv/1399.json")) {
        return new Response(
          JSON.stringify({
            title: "Game of Thrones",
            year: 2011,
            quality: "HD",
            seasons: [
              { season: 1, episodes: 10 },
              { season: 2, episodes: 10 },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          title: "Iron Man 3",
          year: 2013,
          quality: "1080p",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("renders inline without sandbox on vidsrc.sh, verifies /info metadata, sends postMessage controls, and closes on Escape", async () => {
    const onClose = vi.fn();

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <TheaterPlayer
          mediaType="movie"
          imdbId="tt1300854"
          title="Iron Man 3"
          onClose={onClose}
        />
      </QueryClientProvider>,
    );

    const iframe = screen.getByTestId("vidsrc-embed-iframe") as HTMLIFrameElement;
    expect(iframe.src).toContain("https://vidsrc.sh/embed/movie/tt1300854");
    expect(iframe.getAttribute("sandbox")).toBeNull();
    expect(iframe.getAttribute("referrerpolicy")).toBe("origin");

    // Metadata hydrated
    await waitFor(() => {
      expect(screen.getByText("1080p")).toBeTruthy();
    });

    // Bottom transport bar is removed; Click-Shield play button & keyboard shortcuts send postMessage controls
    expect(screen.queryByTestId("vidsrc-transport-bar")).toBeNull();
    const postMessageSpy = vi.fn();
    Object.defineProperty(iframe, "contentWindow", {
      value: { postMessage: postMessageSpy },
      configurable: true,
    });

    fireEvent.click(screen.getByRole("button", { name: "Play video" }));
    expect(postMessageSpy).toHaveBeenCalledWith(
      { player: true, action: "play" },
      "https://vidsrc.sh",
    );

    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(postMessageSpy).toHaveBeenCalledWith(
      { player: true, action: "seek+10" },
      "https://vidsrc.sh",
    );

    // Ad-blocker settings and removed player chrome controls are not rendered
    expect(screen.queryByTestId("ad-shield-toggle-btn")).toBeNull();
    expect(screen.queryByTestId("ad-shield-panel")).toBeNull();
    expect(screen.queryByTestId("player-options-toggle-btn")).toBeNull();
    expect(screen.queryByTestId("theater-width-toggle-btn")).toBeNull();
    expect(screen.queryByText("vidsrc.sh")).toBeNull();

    // Escape closes TheaterPlayer
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows resume banner for saved progress > 15s, hydrates TV seasons, persists PLAYER_EVENT progress, and auto-advances episodes", async () => {
    saveWatchProgress({
      mediaType: "tv",
      sourceId: "1399",
      title: "Game of Thrones",
      season: 1,
      episode: 1,
      progress: 420,
      duration: 3000,
    });

    const onEpisodeChange = vi.fn();

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <TheaterPlayer
          mediaType="tv"
          tmdbId={1399}
          title="Game of Thrones"
          initialSeason={1}
          initialEpisode={1}
          onClose={() => {}}
          onEpisodeChange={onEpisodeChange}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByTestId("vidsrc-resume-banner").textContent).toContain("7:00");
    const iframe = screen.getByTestId("vidsrc-embed-iframe") as HTMLIFrameElement;
    expect(iframe.src).toContain("startAt=420");

    // Dynamic seasons populated from /info JSON and Episode/Series mode toggle removed
    await waitFor(() => {
      const seasonSelect = screen.getByLabelText("Season") as HTMLSelectElement;
      expect(seasonSelect.options).toHaveLength(2);
    });
    expect(screen.queryByRole("button", { name: "Episode Selector" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Series Picker" })).toBeNull();

    // Attach mock contentWindow and emit PLAYER_EVENT completed
    const frameWindow = { postMessage: vi.fn() };
    Object.defineProperty(iframe, "contentWindow", {
      value: frameWindow,
      configurable: true,
    });

    act(() => {
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "https://vidsrc.sh",
          source: frameWindow as unknown as MessageEventSource,
          data: {
            type: "PLAYER_EVENT",
            data: {
              player_status: "completed",
              player_progress: 3000,
              player_duration: 3000,
              player_info: { season: 1, episode: 1 },
            },
          },
        }),
      );
    });

    await waitFor(() => {
      expect(onEpisodeChange).toHaveBeenCalledWith(1, 2);
    });

    // Completed episode progress resets to 0
    const savedAfterComplete = loadWatchProgress({
      mediaType: "tv",
      sourceId: "1399",
      season: 1,
      episode: 1,
    });
    expect(savedAfterComplete?.progress).toBe(0);
  });
});

describe("VidSrcPlayer (fullscreen watch route compatibility)", () => {
  beforeEach(() => {
    mockNavigate.mockReset();
  });

  it("renders VidSrc embed inside MovieStream and guards popups with a closed stub", () => {
    const onBlockedAttempt = vi.fn();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { unmount } = render(
      <QueryClientProvider client={qc}>
        <VidSrcPlayer
          mediaType="movie"
          sourceId="tt1300854"
          title="Iron Man 3"
          settings={{ domain: "vidsrc.sh", autoplay: false, autonext: false }}
          onBlockedAttempt={onBlockedAttempt}
        />
      </QueryClientProvider>,
    );

    const iframe = screen.getByTestId("vidsrc-embed-iframe") as HTMLIFrameElement;
    expect(iframe.src).toBe("https://vidsrc.sh/embed/movie/tt1300854");
    expect(iframe.getAttribute("sandbox")).toBeNull();

    let popup: Window | null = null;
    act(() => {
      popup = window.open("https://ads.external.example/popup", "_blank");
    });
    expect(popup?.closed).toBe(true);
    expect(onBlockedAttempt).toHaveBeenCalledTimes(1);

    unmount();
  });
});

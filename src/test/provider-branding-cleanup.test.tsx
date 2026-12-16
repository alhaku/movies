import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  buildAvailablePlaybackSources,
  getPrimaryProviderLabel,
} from "@/components/ms/PlaybackSourceSelector";
import { RiveStreamEmbedPlayer } from "@/components/ms/RiveStreamEmbedPlayer";
import { VidSrcPlayer } from "@/components/ms/VidSrcPlayer";
import { TheaterPlayer } from "@/components/ms/TheaterPlayer";
import { AdBlockerPanel } from "@/components/ms/AdBlockerPanel";
import { CATALOGUE_PROVIDERS } from "@/lib/content-preference";
import { DEFAULT_PLAYER_SETTINGS } from "@/lib/vidsrc-player";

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

vi.mock("@/components/ms/WatchGate", () => ({
  SubscriptionRequiredModal: ({ title }: { title?: string }) => (
    <div data-testid="subscription-modal">Subscribe to continue {title}</div>
  ),
}));

const FORBIDDEN_PROVIDER_REGEX =
  /\b(rivestream|vidsrc|munowatch|yocinema|softwatch|bunny\s*stream|axis\s*hd)\b/i;

describe("MovieStream UI provider branding cleanup", () => {
  it("maps every primary playback provider to neutral MovieStream labels", () => {
    const rawProviders = [
      "bunny",
      "axis",
      "yocinema",
      "munowatch",
      "storage",
      "direct",
      null,
      undefined,
    ] as const;

    for (const raw of rawProviders) {
      const label = getPrimaryProviderLabel(raw);
      expect(label).toMatch(/moviestream/i);
      expect(label).not.toMatch(FORBIDDEN_PROVIDER_REGEX);
    }
  });

  it("builds neutral server labels while keeping backend playback source IDs intact", () => {
    const sources = buildAvailablePlaybackSources({
      primaryLabel: getPrimaryProviderLabel("bunny"),
      hasPrimarySource: true,
      contentType: "movie",
      tmdbId: 533535,
      riveConfig: {
        provider: "rivestream",
        enabled: true,
        defaultMode: "standard",
        supportedContentTypes: ["movie", "tv"],
        movieEnabled: true,
        tvEnabled: true,
        downloadsEnabled: false,
        allowedOrigin: "https://www.rivestream.app",
        modes: ["standard", "aggregator", "torrent"],
      },
      vidsrcConfig: {
        provider: "vidsrc",
        enabled: true,
        domain: "vidsrc.sh",
        movieEnabled: true,
        tvEnabled: true,
        downloadsEnabled: false,
      },
    });

    expect(sources.map((s) => s.id)).toEqual([
      "primary",
      "rivestream:standard",
      "rivestream:aggregator",
      "rivestream:torrent",
      "vidsrc",
    ]);

    for (const source of sources) {
      expect(source.label).not.toMatch(FORBIDDEN_PROVIDER_REGEX);
      expect(source.description).not.toMatch(FORBIDDEN_PROVIDER_REGEX);
    }
  });

  it("exposes neutral catalogue preference labels and descriptions", () => {
    for (const meta of Object.values(CATALOGUE_PROVIDERS)) {
      expect(meta.title).not.toMatch(FORBIDDEN_PROVIDER_REGEX);
      expect(meta.shortLabel).not.toMatch(FORBIDDEN_PROVIDER_REGEX);
      expect(meta.providerName).not.toMatch(FORBIDDEN_PROVIDER_REGEX);
      expect(meta.providerLine).not.toMatch(FORBIDDEN_PROVIDER_REGEX);
      expect(meta.description).not.toMatch(FORBIDDEN_PROVIDER_REGEX);
      for (const highlight of meta.highlights) {
        expect(highlight).not.toMatch(FORBIDDEN_PROVIDER_REGEX);
      }
    }
  });

  it("renders RiveStreamEmbedPlayer with MovieStream branding and no third-party provider text", () => {
    const { container } = render(
      <RiveStreamEmbedPlayer
        embedUrl="https://www.rivestream.app/embed?type=movie&id=533535"
        title="Sample Film"
        primaryLabel={getPrimaryProviderLabel("bunny")}
      />,
    );

    expect(container.textContent ?? "").not.toMatch(FORBIDDEN_PROVIDER_REGEX);
    expect(screen.getByTestId("rivestream-embed-iframe")).toBeInTheDocument();
  });

  it("renders VidSrcPlayer and TheaterPlayer with neutral MovieStream player copy", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    const vidsrcRender = render(
      <QueryClientProvider client={queryClient}>
        <VidSrcPlayer
          mediaType="movie"
          sourceId="533535"
          tmdbId={533535}
          title="Sample Cinema Title"
          settings={DEFAULT_PLAYER_SETTINGS}
        />
      </QueryClientProvider>,
    );
    expect(vidsrcRender.container.textContent ?? "").not.toMatch(FORBIDDEN_PROVIDER_REGEX);
    vidsrcRender.unmount();

    const theaterRender = render(
      <QueryClientProvider client={queryClient}>
        <TheaterPlayer
          mediaType="movie"
          tmdbId={533535}
          title="Sample Cinema Title"
          settings={DEFAULT_PLAYER_SETTINGS}
          onClose={vi.fn()}
        />
      </QueryClientProvider>,
    );
    expect(theaterRender.container.textContent ?? "").not.toMatch(FORBIDDEN_PROVIDER_REGEX);
    theaterRender.unmount();
  });

  it("renders AdBlockerPanel with MovieStream Click-Shield branding instead of third-party names", () => {
    const { container } = render(<AdBlockerPanel />);
    const text = container.textContent ?? "";
    expect(text).toContain("MovieStream Click-Shield");
    expect(text).not.toMatch(FORBIDDEN_PROVIDER_REGEX);
  });
});

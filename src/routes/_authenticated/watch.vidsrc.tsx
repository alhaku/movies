import { useCallback, useEffect, useMemo } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { VidSrcPlayer } from "@/components/ms/VidSrcPlayer";
import { useVidSrcConfig, useVidSrcPlayback } from "@/components/ms/PlaybackSourceSelector";
import { Paywall } from "@/components/ms/WatchGate";
import { previewHeartbeat } from "@/lib/stream.functions";
import type { MediaType, PlayerSettings } from "@/lib/vidsrc-player";

type VidSrcWatchSearch = {
  type: MediaType;
  id?: string;
  tmdbId?: number;
  imdbId?: string;
  season?: number;
  episode?: number;
  seasonsCount?: number;
  title?: string;
  year?: number;
  poster?: string;
};

function parsePositiveIntParam(raw: unknown, max: number): number | undefined {
  const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw.trim()) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > max) return undefined;
  return n;
}

function parseImdbIdParam(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim().toLowerCase();
  return /^tt\d{5,10}$/.test(trimmed) ? trimmed : undefined;
}

function parseGenericIdParam(raw: unknown): string | undefined {
  if (typeof raw === "number" && Number.isInteger(raw) && raw > 0) return String(raw);
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (/^tt\d{5,10}$/i.test(trimmed)) return trimmed.toLowerCase();
  if (/^\d{1,10}$/.test(trimmed) && Number(trimmed) > 0) return trimmed;
  return undefined;
}

function parseSafePosterParam(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith("/") || trimmed.startsWith("https://")) return trimmed;
  return undefined;
}

export const Route = createFileRoute("/_authenticated/watch/vidsrc")({
  validateSearch: (raw: Record<string, unknown>): VidSrcWatchSearch => {
    const type: MediaType = raw["type"] === "tv" ? "tv" : "movie";
    const tmdbId = parsePositiveIntParam(raw["tmdbId"], 999_999_999);
    const imdbId = parseImdbIdParam(raw["imdbId"]);
    const id = parseGenericIdParam(raw["id"]) ?? imdbId ?? (tmdbId ? String(tmdbId) : undefined);
    const season = type === "tv" ? parsePositiveIntParam(raw["season"], 200) ?? 1 : undefined;
    const episode = type === "tv" ? parsePositiveIntParam(raw["episode"], 5_000) ?? 1 : undefined;
    const seasonsCount =
      type === "tv" ? parsePositiveIntParam(raw["seasonsCount"], 50) ?? 5 : undefined;
    const title =
      typeof raw["title"] === "string" && raw["title"].trim().length > 0
        ? raw["title"].trim().slice(0, 140)
        : undefined;
    const year = parsePositiveIntParam(raw["year"], 2100);
    const poster = parseSafePosterParam(raw["poster"]);

    return {
      type,
      ...(id ? { id } : {}),
      ...(tmdbId ? { tmdbId } : {}),
      ...(imdbId ? { imdbId } : {}),
      ...(season ? { season } : {}),
      ...(episode ? { episode } : {}),
      ...(seasonsCount ? { seasonsCount } : {}),
      ...(title ? { title } : {}),
      ...(year ? { year } : {}),
      ...(poster ? { poster } : {}),
    };
  },
  head: () => ({
    meta: [
      { title: "VidSrc Player — MovieStream" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: WatchVidSrcPage,
});

function WatchVidSrcPage() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const beat = useServerFn(previewHeartbeat);
  const vidsrcConfigQuery = useVidSrcConfig();

  const sourceId =
    search.id ?? search.imdbId ?? (search.tmdbId && search.tmdbId > 0 ? String(search.tmdbId) : "");
  const season = search.type === "tv" ? search.season ?? 1 : undefined;
  const episode = search.type === "tv" ? search.episode ?? 1 : undefined;

  const progressStorageKey = useMemo(() => {
    if (!sourceId) return null;
    const seasonPart = search.type === "tv" && season ? `_s${season}` : "";
    const epPart = search.type === "tv" && episode ? `_e${episode}` : "";
    return `ms_vidsrc_progress_${search.type}_${sourceId}${seasonPart}${epPart}`;
  }, [episode, search.type, season, sourceId]);

  const savedStartAt = useMemo(() => {
    if (typeof window === "undefined" || !progressStorageKey) return undefined;
    try {
      const raw = window.localStorage.getItem(progressStorageKey);
      const parsed = raw ? Number(raw) : NaN;
      return Number.isFinite(parsed) && parsed > 5 ? Math.floor(parsed) : undefined;
    } catch {
      return undefined;
    }
  }, [progressStorageKey]);

  const playerSettings = useMemo<PlayerSettings>(
    () => ({
      domain: vidsrcConfigQuery.data?.allowedOrigin || "https://vidsrc.sh",
      urlFormat: vidsrcConfigQuery.data?.urlFormat ?? "path",
      autoplay: Boolean(vidsrcConfigQuery.data?.isCustomDomain),
      autonext: search.type === "tv",
      dsLang: "en",
    }),
    [
      search.type,
      vidsrcConfigQuery.data?.allowedOrigin,
      vidsrcConfigQuery.data?.isCustomDomain,
      vidsrcConfigQuery.data?.urlFormat,
    ],
  );

  const playbackQuery = useVidSrcPlayback({
    enabled: Boolean(sourceId),
    type: search.type,
    id: sourceId || undefined,
    tmdbId: search.tmdbId ?? null,
    imdbId: search.imdbId ?? null,
    season,
    episode,
    autoplay: playerSettings.autoplay ? true : undefined,
    autonext: playerSettings.autonext ? true : undefined,
    startAt: savedStartAt,
    dsLang: playerSettings.dsLang,
  });

  const handleEpisodeChange = useCallback(
    (nextSeason: number, nextEpisode: number) => {
      void navigate({
        to: "/watch/vidsrc",
        search: {
          ...search,
          season: nextSeason,
          episode: nextEpisode,
        },
        replace: true,
      });
    },
    [navigate, search],
  );

  const handleProgress = useCallback(
    (progressSec: number, _durationSec: number, epSeason?: number, epNumber?: number) => {
      if (typeof window === "undefined" || !sourceId) return;
      try {
        const sPart = search.type === "tv" && epSeason ? `_s${epSeason}` : "";
        const ePart = search.type === "tv" && epNumber ? `_e${epNumber}` : "";
        const key = `ms_vidsrc_progress_${search.type}_${sourceId}${sPart}${ePart}`;
        if (progressSec <= 0) {
          window.localStorage.removeItem(key);
        } else {
          window.localStorage.setItem(key, String(Math.floor(progressSec)));
        }
      } catch {
        // Ignore storage quota errors
      }
    },
    [search.type, sourceId],
  );

  const displayTitle =
    search.title || (search.type === "tv" ? `TV Series ${sourceId}` : `Movie ${sourceId}`);
  const displaySubtitle =
    search.type === "tv"
      ? `Season ${season} · Episode ${episode}${search.year ? ` · ${search.year}` : ""} · VidSrc`
      : `${search.year ? `${search.year} · ` : ""}VidSrc`;

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.title = `${displayTitle} — VidSrc · MovieStream`;
    }
  }, [displayTitle]);

  if (!sourceId) {
    return (
      <div className="mx-auto flex min-h-[75vh] max-w-md flex-col items-center justify-center px-6 text-center">
        <h1 className="font-display text-3xl text-foreground">Title Not Found</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Choose a movie or TV show from the VidSrc tab to start watching inside MovieStream.
        </p>
        <Button asChild variant="hero" className="mt-6">
          <Link to="/vidsrc">Browse VidSrc</Link>
        </Button>
      </div>
    );
  }

  const playbackData = playbackQuery.data;

  if (
    playbackData &&
    !playbackData.success &&
    (playbackData.code === "PREVIEW_USED" || playbackData.code === "PROMO_EXPIRED")
  ) {
    return (
      <Paywall
        title={displayTitle}
        {...(search.poster ? { backdrop: search.poster } : {})}
        backTo="/vidsrc"
        variant={playbackData.code === "PROMO_EXPIRED" ? "promo-expired" : "preview-ended"}
      />
    );
  }

  const previewConfig =
    playbackData?.success && playbackData.previewRemaining !== null
      ? {
          remaining: playbackData.previewRemaining,
          beat: (action: "start" | "tick" | "pause") => beat({ data: { action } }),
        }
      : undefined;

  return (
    <VidSrcPlayer
      mediaType={search.type}
      sourceId={sourceId}
      tmdbId={search.tmdbId}
      imdbId={search.imdbId}
      year={search.year}
      downloadsEnabled={vidsrcConfigQuery.data?.downloadsEnabled !== false}
      title={displayTitle}
      subtitle={displaySubtitle}
      poster={search.poster}
      backTo="/vidsrc"
      initialSeason={season ?? 1}
      initialEpisode={episode ?? 1}
      seasonsCount={search.seasonsCount ?? 5}
      settings={playerSettings}
      savedStartAt={savedStartAt}
      authorizedEmbedUrl={playbackData?.success ? playbackData.embedUrl : null}
      isResolving={playbackQuery.isLoading || playbackQuery.isFetching}
      resolveError={
        playbackData && !playbackData.success
          ? playbackData.error
          : playbackQuery.isError
            ? "Could not connect to the VidSrc playback service. Please try again."
            : null
      }
      onEpisodeChange={search.type === "tv" ? handleEpisodeChange : undefined}
      onProgress={handleProgress}
      preview={previewConfig}
    />
  );
}

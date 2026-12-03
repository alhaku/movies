import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import {
  buildAuthRedirectSearch,
  isUnauthorizedAuthError,
  savePendingAuthIntent,
} from "@/lib/auth-guard";
import { previewHeartbeat } from "@/lib/stream.functions";
import {
  getAxisCaptionsFn,
  getAxisPlaybackStreamFn,
} from "@/lib/yocinema-axis.functions";
import { VideoPlayer } from "@/components/ms/VideoPlayer";
import { Paywall, PlayerLoading } from "@/components/ms/WatchGate";

type WatchTitleSearch = {
  type?: "movie" | "tv" | undefined;
  season?: number | undefined;
  episode?: number | undefined;
  maxEp?: number | undefined;
  back?: string | undefined;
  title?: string | undefined;
};

export const Route = createFileRoute("/_authenticated/watch/title/$detailPath")({
  validateSearch: (s: Record<string, unknown>): WatchTitleSearch => {
    const seasonNum = Number(s["season"]);
    const episodeNum = Number(s["episode"]);
    const maxEpNum = Number(s["maxEp"]);
    return {
      type: s["type"] === "tv" ? "tv" : "movie",
      season: Number.isFinite(seasonNum) && seasonNum >= 1 ? Math.floor(seasonNum) : undefined,
      episode: Number.isFinite(episodeNum) && episodeNum >= 1 ? Math.floor(episodeNum) : undefined,
      maxEp: Number.isFinite(maxEpNum) && maxEpNum >= 1 ? Math.floor(maxEpNum) : undefined,
      back: typeof s["back"] === "string" && s["back"].trim() ? s["back"].trim() : undefined,
      title: typeof s["title"] === "string" && s["title"].trim() ? s["title"].trim() : undefined,
    };
  },
  head: () => ({
    meta: [{ title: "Now playing — MovieStream" }, { name: "robots", content: "noindex" }],
  }),
  component: WatchAxisTitlePage,
});

function buildDownloadFilename(
  title: string,
  type: "movie" | "tv",
  season?: number,
  episode?: number,
  resolution?: number,
): string {
  const safe = title
    .replace(/[^a-zA-Z0-9\s._-]/g, "")
    .trim()
    .replace(/\s+/g, "_")
    .slice(0, 72) || "MovieStream";
  const epTag = type === "tv" && season && episode ? `_S${season}E${episode}` : "";
  const resTag = resolution && resolution > 0 ? `_${resolution}P` : "";
  return `${safe}${epTag}${resTag}.mp4`;
}

function WatchAxisTitlePage() {
  const { detailPath } = Route.useParams();
  const search = Route.useSearch();
  const navigate = useNavigate();
  const fetchStream = useServerFn(getAxisPlaybackStreamFn);
  const fetchCaptions = useServerFn(getAxisCaptionsFn);
  const beat = useServerFn(previewHeartbeat);

  const authRedirectedRef = useRef(false);
  const [refreshNonce, setRefreshNonce] = useState(0);

  const isTv = search.type === "tv";
  const season = isTv ? search.season ?? 1 : undefined;
  const episode = isTv ? search.episode ?? 1 : undefined;
  const backDetailPath = search.back || detailPath;
  const backTo = `/title/${encodeURIComponent(backDetailPath)}`;

  // 1. Request stream first (/api/movie or /api/tv)
  const streamQuery = useQuery({
    queryKey: ["axis-stream", detailPath, isTv ? "tv" : "movie", season ?? 0, episode ?? 0, refreshNonce],
    staleTime: 0,
    gcTime: 0,
    retry: (failureCount, error) => !isUnauthorizedAuthError(error) && failureCount < 1,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: () =>
      fetchStream({
        data: {
          detailPath,
          type: isTv ? "tv" : "movie",
          ...(isTv ? { season, episode } : {}),
          forceRefresh: refreshNonce > 0,
        },
      }),
  });

  // 2. Load captions in parallel AFTER the stream call returns — never blocks playback
  const captionsQuery = useQuery({
    queryKey: ["axis-captions", detailPath, season ?? 0, episode ?? 0],
    enabled: Boolean(streamQuery.data?.ok),
    staleTime: 1000 * 60 * 30,
    refetchOnWindowFocus: false,
    queryFn: () =>
      fetchCaptions({
        data: {
          detailPath,
          ...(isTv ? { season, episode } : {}),
        },
      }),
  });

  const isAuthErr = isUnauthorizedAuthError(streamQuery.error);

  useEffect(() => {
    if (!isAuthErr || authRedirectedRef.current) return;
    authRedirectedRef.current = true;
    const qs = new URLSearchParams();
    if (isTv) {
      qs.set("type", "tv");
      qs.set("season", String(season ?? 1));
      qs.set("episode", String(episode ?? 1));
    }
    const destination = `/watch/title/${encodeURIComponent(detailPath)}${qs.toString() ? `?${qs.toString()}` : ""}`;
    savePendingAuthIntent({ redirect: destination, title: search.title });
    void supabase.auth.signOut({ scope: "local" }).catch(() => null);
    void navigate({
      to: "/auth",
      search: buildAuthRedirectSearch({ redirect: destination, title: search.title }),
      replace: true,
    });
  }, [isAuthErr, detailPath, isTv, season, episode, search.title, navigate]);

  const handleSourceExpired = useCallback(() => {
    setRefreshNonce((n) => n + 1);
  }, []);

  const subtitleTracks = useMemo(
    () =>
      (captionsQuery.data?.captions ?? []).map((c) => ({
        id: c.id,
        label: c.lanName,
        srclang: c.lan,
        src: c.vttUrl,
        default: c.isDefault,
      })),
    [captionsQuery.data],
  );

  if (isAuthErr) {
    return (
      <PlayerLoading
        title={search.title}
        backTo={backTo}
        stage="Session expired — redirecting to sign in…"
      />
    );
  }

  if (streamQuery.isLoading) {
    return (
      <PlayerLoading
        title={search.title}
        subtitle={isTv ? `Season ${season} · Episode ${episode}` : undefined}
        backTo={backTo}
        stage="Resolving HD video stream…"
      />
    );
  }

  const s = streamQuery.data;
  if (streamQuery.error || !s) {
    return (
      <div className="mx-auto flex min-h-[70vh] max-w-md flex-col items-center justify-center px-6 text-center">
        <p className="text-base font-medium text-foreground">Couldn&apos;t start playback.</p>
        <p className="mt-1.5 text-sm text-muted-foreground">
          Please check your connection and try again.
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
          <Button
            variant="hero"
            disabled={streamQuery.isFetching}
            onClick={() => setRefreshNonce((n) => n + 1)}
          >
            <RefreshCw className={`size-4 ${streamQuery.isFetching ? "animate-spin" : ""}`} />
            Try again
          </Button>
          <Button asChild variant="glass">
            <Link to="/title/$detailPath" params={{ detailPath: backDetailPath }}>
              Back to title
            </Link>
          </Button>
        </div>
      </div>
    );
  }

  if (!s.ok && (s.reason === "preview-used" || s.reason === "promo-expired")) {
    return (
      <Paywall
        title={search.title || detailPath}
        backTo={backTo}
        variant={s.reason === "promo-expired" ? "promo-expired" : "preview-ended"}
      />
    );
  }

  if (!s.ok) {
    return (
      <div className="mx-auto flex min-h-[70vh] max-w-md flex-col items-center justify-center px-6 text-center">
        <p className="text-base font-medium text-foreground">Playback unavailable</p>
        <p className="mt-1.5 text-sm text-muted-foreground">{s.message}</p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
          <Button variant="hero" onClick={() => setRefreshNonce((n) => n + 1)}>
            <RefreshCw className="mr-1.5 size-4" /> Retry
          </Button>
          <Button asChild variant="glass">
            <Link to="/title/$detailPath" params={{ detailPath: backDetailPath }}>
              Back to title
            </Link>
          </Button>
        </div>
      </div>
    );
  }

  const displayTitle = search.title || s.title;
  const bestQuality = s.qualities[0];
  const directDownload =
    s.isPremium && bestQuality?.downloadUrl
      ? {
          url: bestQuality.downloadUrl,
          filename: buildDownloadFilename(
            displayTitle,
            s.type,
            season,
            episode,
            bestQuality.resolution,
          ),
        }
      : undefined;

  const previewConfig =
    s.previewRemaining === null
      ? undefined
      : {
          remaining: s.previewRemaining,
          beat: (action: "start" | "tick" | "pause") => beat({ data: { action } }),
        };

  const hasNextEpisode = isTv && episode != null && search.maxEp != null && episode < search.maxEp;
  const nextHref = hasNextEpisode
    ? {
        label: `Season ${season} · Episode ${episode! + 1}`,
        href: `/watch/title/${encodeURIComponent(detailPath)}?type=tv&season=${season}&episode=${episode! + 1}&maxEp=${search.maxEp}&back=${encodeURIComponent(backDetailPath)}&title=${encodeURIComponent(displayTitle)}`,
      }
    : undefined;

  return (
    <VideoPlayer
      src={s.url}
      qualitySources={s.qualities}
      subtitleTracks={subtitleTracks}
      title={displayTitle}
      subtitle={isTv ? `Season ${season} · Episode ${episode}` : "Original Audio"}
      backTo={backTo}
      directDownload={directDownload}
      nextHref={nextHref}
      preview={previewConfig}
      onSourceExpired={handleSourceExpired}
    />
  );
}

import { useEffect, useRef } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { toCdnAssetUrl } from "@/lib/cdn";
import { getStream, previewHeartbeat } from "@/lib/stream.functions";
import {
  buildAuthRedirectSearch,
  isUnauthorizedAuthError,
  savePendingAuthIntent,
} from "@/lib/auth-guard";
import { VideoPlayer } from "@/components/ms/VideoPlayer";
import { BunnyStreamPlayer } from "@/components/ms/BunnyStreamPlayer";
import { Paywall, PlayerLoading } from "@/components/ms/WatchGate";
import { useSaveProgress } from "@/hooks/use-progress";
import { isVisiblePublicCatalogRecord } from "@/lib/catalog";
import { fetchCatalogEpisodeById } from "@/lib/catalog.functions";

const episodeDetailQuery = (id: string) =>
  queryOptions({
    queryKey: ["episode", id],
    staleTime: 1000 * 60 * 2,
    gcTime: 1000 * 60 * 15,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      const serverEp = await fetchCatalogEpisodeById({ data: { id } }).catch(() => null);
      if (serverEp) return serverEp;
      const { data, error } = await supabase
        .from("episodes")
        .select("*, series(*, episodes(id, season_number, episode_number, title))")
        .eq("id", id)
        .maybeSingle();
      if (error || !data) return null;
      const parentSeries = data.series as { yocinema_id?: string | null } | null | undefined;
      if (!isVisiblePublicCatalogRecord(parentSeries)) return null;
      return data;
    },
  });

export const Route = createFileRoute("/_authenticated/watch/episode/$id")({
  loader: ({ context, params }) => {
    void context.queryClient.prefetchQuery(episodeDetailQuery(params.id));
  },
  head: () => ({ meta: [{ title: "Now playing — MovieStream" }, { name: "robots", content: "noindex" }] }),
  component: WatchEpisode,
});

function WatchEpisode() {
  const { id } = Route.useParams();
  const { userId } = Route.useRouteContext();
  const navigate = useNavigate();
  const fetchStream = useServerFn(getStream);
  const beat = useServerFn(previewHeartbeat);
  const authRedirectedRef = useRef(false);
  const ep = useQuery(episodeDetailQuery(id));
  const stream = useQuery({
    queryKey: ["stream-ep", id],
    staleTime: 0,
    gcTime: 0,
    retry: (failureCount, error) => !isUnauthorizedAuthError(error) && failureCount < 1,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    queryFn: async () => fetchStream({ data: { episodeId: id } }),
  });
  const save = useSaveProgress(userId, { episodeId: id });

  const isAuthErr = isUnauthorizedAuthError(stream.error);

  useEffect(() => {
    if (!isAuthErr || authRedirectedRef.current) return;
    authRedirectedRef.current = true;
    const destination = `/watch/episode/${encodeURIComponent(id)}`;
    const title = ep.data?.series?.title;
    savePendingAuthIntent({
      redirect: destination,
      movieId: id,
      title,
    });
    void supabase.auth.signOut({ scope: "local" }).catch(() => null);
    void navigate({
      to: "/auth",
      search: buildAuthRedirectSearch({
        redirect: destination,
        movieId: id,
        title,
      }),
      replace: true,
    });
  }, [isAuthErr, id, ep.data?.series?.title, navigate]);

  if (isAuthErr) {
    return (
      <PlayerLoading
        backdrop={ep.data?.thumbnail_url || ep.data?.series?.backdrop_url || ep.data?.series?.poster_url}
        title={ep.data?.series?.title}
        subtitle={ep.data ? `S${ep.data.season_number} E${ep.data.episode_number} · ${ep.data.title}` : undefined}
        backTo={ep.data?.series?.slug ? `/series/${ep.data.series.slug}` : "/series"}
        stage="Session expired — redirecting to sign in…"
      />
    );
  }

  if ((!ep.data && ep.isLoading) || stream.isLoading) {
    return (
      <PlayerLoading
        backdrop={ep.data?.thumbnail_url || ep.data?.series?.backdrop_url || ep.data?.series?.poster_url}
        title={ep.data?.series?.title}
        subtitle={ep.data ? `S${ep.data.season_number} E${ep.data.episode_number} · ${ep.data.title}` : undefined}
        backTo={ep.data?.series?.slug ? `/series/${ep.data.series.slug}` : "/series"}
        stage={stream.isLoading ? "Resolving episode stream…" : "Loading episode details…"}
      />
    );
  }
  const e = ep.data;
  if (!e || !e.series) return <div className="p-20 text-center">Episode not found. <Link to="/series" className="text-primary">Browse series</Link></div>;
  const s = stream.data;
  if (!s || stream.error) {
    return (
      <div className="mx-auto flex min-h-[70vh] max-w-md flex-col items-center justify-center px-6 text-center">
        <p className="text-base font-medium text-foreground">Couldn&apos;t start playback.</p>
        <p className="mt-1.5 text-sm text-muted-foreground">
          Please check your connection and try again.
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
          <Button
            variant="hero"
            disabled={stream.isFetching}
            onClick={() => void stream.refetch()}
          >
            <RefreshCw className={`size-4 ${stream.isFetching ? "animate-spin" : ""}`} />
            {stream.isFetching ? "Retrying…" : "Try again"}
          </Button>
          <Button asChild variant="glass">
            <Link to="/series/$slug" params={{ slug: e.series.slug }}>
              Back to series
            </Link>
          </Button>
        </div>
      </div>
    );
  }
  if (!s.ok && (s.reason === "preview-used" || s.reason === "promo-expired")) {
    return (
      <Paywall
        title={e.series.title}
        backdrop={e.series.backdrop_url}
        backTo={`/series/${e.series.slug}`}
        variant={s.reason === "promo-expired" ? "promo-expired" : "preview-ended"}
      />
    );
  }
  if (!s.ok && s.reason === "provider-error") return <div className="p-20 text-center text-muted-foreground">{s.message || "Streaming provider error."}</div>;
  if (!s.ok) return <div className="p-20 text-center">This episode isn't available to stream yet.</div>;

  const list = [...(e.series.episodes ?? [])].sort((a, b) => a.season_number - b.season_number || a.episode_number - b.episode_number);
  const idx = list.findIndex((x) => x.id === e.id);
  const nextEp = idx >= 0 ? list[idx + 1] : undefined;

  const previewConfig =
    s.previewRemaining === null
      ? undefined
      : {
          remaining: s.previewRemaining,
          beat: (action: "start" | "tick" | "pause") => beat({ data: { episodeId: id, action } }),
        };

  if (s.embedUrl) {
    return (
      <BunnyStreamPlayer
        key={id}
        embedUrl={s.embedUrl}
        title={e.series.title}
        subtitle={`S${e.season_number} E${e.episode_number} · ${e.title}`}
        poster={toCdnAssetUrl(e.thumbnail_url || e.series.backdrop_url)}
        startAt={s.resumePosition ?? 0}
        onProgress={save}
        backTo={`/series/${e.series.slug}`}
        downloadTarget={{ episodeId: id }}
        preview={previewConfig}
        next={nextEp ? { label: `E${nextEp.episode_number} · ${nextEp.title}`, episodeId: nextEp.id } : undefined}
      />
    );
  }

  return (
    <VideoPlayer
      key={id}
      src={s.url}
      fallbackUrl={s.fallbackUrl}
      alternateAudioSources={s.alternateAudioSources}
      title={e.series.title}
      subtitle={`S${e.season_number} E${e.episode_number} · ${e.title}`}
      poster={toCdnAssetUrl(e.thumbnail_url || e.series.backdrop_url)}
      startAt={s.resumePosition ?? 0}
      subtitleUrl={s.subtitleUrl}
      subtitleLabel={s.subtitleLabel}
      onProgress={save}
      backTo={`/series/${e.series.slug}`}
      downloadTarget={{ episodeId: id }}
      preview={previewConfig}
      next={nextEp ? { label: `E${nextEp.episode_number} · ${nextEp.title}`, episodeId: nextEp.id } : undefined}
    />
  );
}

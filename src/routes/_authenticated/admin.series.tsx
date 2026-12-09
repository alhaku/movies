import { createFileRoute } from "@tanstack/react-router";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { lazy, Suspense, useCallback, useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  deleteAdminEpisodeFn,
  deleteAdminSeriesFn,
  getAdminSeriesEpisodesFn,
  getAdminSeriesFn,
  saveAdminEpisodeFn,
  saveAdminSeriesFn,
} from "@/lib/admin.functions";
import { invalidateCatalogClientAndServer } from "@/lib/catalog";
import { slugify } from "@/lib/admin-upload";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  buildMediaSourcePayload,
  hydrateVideoValueFromMediaSource,
  type VideoValue,
} from "@/lib/bunny-admin-helpers";
import { Spinner } from "@/components/ms/PageHeader";
import { AdminPagination } from "@/components/ms/admin/AdminPagination";
import { useDebouncedValue } from "@/hooks/use-debounced-value";

const LazyArtworkField = lazy(() =>
  import("@/components/ms/admin/UploadField").then((m) => ({ default: m.ArtworkField })),
);
const LazyVideoFields = lazy(() =>
  import("@/components/ms/admin/UploadField").then((m) => ({ default: m.VideoFields })),
);

export const Route = createFileRoute("/_authenticated/admin/series")({ component: AdminSeries });

type SForm = {
  id?: string;
  title: string;
  description: string;
  release_year: number;
  age_rating: string;
  rating: number;
  genre: string;
  cast: string;
  poster_url: string;
  backdrop_url: string;
  trailer_url: string;
  is_featured: boolean;
};

type EForm = {
  id?: string;
  series_id: string;
  season_number: number;
  episode_number: number;
  title: string;
  description: string;
  duration_minutes: number;
  thumbnail_url: string;
  video: VideoValue;
  bunnyStatus?: string | undefined;
  bunnyThumb?: string | null | undefined;
  bunnyDuration?: number | undefined;
};

const emptyEpisodeVideo: VideoValue = {
  provider: "bunny",
  bunny_library_id: "",
  bunny_video_id: "",
  yocinema_movie_id: "",
  video_url: "",
  video_path: "",
  subtitle_url: "",
};

function AdminSeries() {
  const qc = useQueryClient();
  const fetchSeries = useServerFn(getAdminSeriesFn);
  const fetchEpisodes = useServerFn(getAdminSeriesEpisodesFn);
  const saveSeriesServer = useServerFn(saveAdminSeriesFn);
  const deleteSeriesServer = useServerFn(deleteAdminSeriesFn);
  const saveEpisodeServer = useServerFn(saveAdminEpisodeFn);
  const deleteEpisodeServer = useServerFn(deleteAdminEpisodeFn);

  const [q, setQ] = useState("");
  const debouncedQ = useDebouncedValue(q, 250);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  const seriesRes = useQuery({
    queryKey: ["admin-series", page, pageSize, debouncedQ],
    queryFn: () =>
      fetchSeries({
        data: {
          page,
          pageSize,
          search: debouncedQ || undefined,
        },
      }),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });

  const list = seriesRes.data?.items ?? [];
  const [sel, setSel] = useState<string | null>(null);
  const [sf, setSf] = useState<SForm | null>(null);
  const [ef, setEf] = useState<EForm | null>(null);

  const episodes = useQuery({
    queryKey: ["admin-episodes", sel],
    enabled: !!sel,
    queryFn: () => fetchEpisodes({ data: { seriesId: sel! } }),
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });

  const refresh = useCallback(() => {
    void qc.invalidateQueries({ queryKey: ["admin-series"] });
    void qc.invalidateQueries({ queryKey: ["admin-episodes"] });
    void invalidateCatalogClientAndServer(qc);
  }, [qc]);

  const saveSeries = useMutation({
    mutationFn: async (f: SForm) => {
      const row = {
        title: f.title,
        slug: slugify(f.title),
        description: f.description,
        release_year: f.release_year,
        age_rating: f.age_rating,
        rating: f.rating,
        genre: f.genre,
        cast_members: f.cast
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        poster_url: f.poster_url,
        backdrop_url: f.backdrop_url || f.poster_url,
        trailer_url: f.trailer_url,
        is_featured: f.is_featured,
      };
      await saveSeriesServer({ data: { ...(f.id ? { id: f.id } : {}), row } });
    },
    onSuccess: () => {
      toast.success("Series saved");
      setSf(null);
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const delSeries = useMutation({
    mutationFn: async (id: string) => {
      await deleteSeriesServer({ data: { id } });
    },
    onSuccess: () => {
      toast.success("Series deleted");
      setSel(null);
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const saveEp = useMutation({
    mutationFn: async (f: EForm) => {
      if (f.video.provider === "bunny" && f.video.bunny_video_id.trim() && !f.video.bunny_library_id.trim()) {
        throw new Error("Enter the Bunny Library ID for this episode");
      }
      const row = {
        series_id: f.series_id,
        season_number: f.season_number,
        episode_number: f.episode_number,
        title: f.title,
        description: f.description,
        duration_minutes: f.duration_minutes,
        thumbnail_url: f.thumbnail_url,
      };
      const src = buildMediaSourcePayload(f.video, {
        bunnyStatus: f.bunnyStatus ?? null,
        bunnyThumb: f.bunnyThumb ?? null,
        bunnyDuration: f.bunnyDuration ?? null,
      });
      await saveEpisodeServer({
        data: {
          ...(f.id ? { id: f.id } : {}),
          row,
          mediaSource: src as Record<string, unknown>,
        },
      });
    },
    onSuccess: () => {
      toast.success("Episode saved");
      setEf(null);
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const delEp = useMutation({
    mutationFn: async (id: string) => {
      await deleteEpisodeServer({ data: { id } });
    },
    onSuccess: () => {
      toast.success("Episode deleted");
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const [pendingDelete, setPendingDelete] = useState<
    | { kind: "series"; id: string; title: string }
    | { kind: "episode"; id: string; title: string }
    | null
  >(null);

  const selected = list.find((s) => s.id === sel);

  function editEp(e: NonNullable<typeof episodes.data>[number]) {
    const src = e.mediaSource;
    setEf({
      id: e.id,
      series_id: e.series_id,
      season_number: e.season_number,
      episode_number: e.episode_number,
      title: e.title,
      description: e.description ?? "",
      duration_minutes: e.duration_minutes,
      thumbnail_url: e.thumbnail_url ?? "",
      video: hydrateVideoValueFromMediaSource(src, null),
      bunnyStatus: src?.bunny_status ?? undefined,
      bunnyThumb: src?.bunny_thumbnail_url ?? null,
      bunnyDuration: src?.bunny_duration_seconds ?? undefined,
    });
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl sm:text-5xl">Series</h1>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            placeholder="Search series…"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
            className="w-full bg-surface sm:w-52"
          />
          <Button
            variant="hero"
            onClick={() =>
              setSf({
                title: "",
                description: "",
                release_year: new Date().getFullYear(),
                age_rating: "PG-13",
                rating: 7,
                genre: "Drama",
                cast: "",
                poster_url: "",
                backdrop_url: "",
                trailer_url: "",
                is_featured: false,
              })
            }
          >
            <Plus /> Add series
          </Button>
        </div>
      </div>

      {seriesRes.isLoading ? (
        <Spinner />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[340px_1fr]">
          <div className="min-w-0 space-y-2">
            {list.map((s) => (
              <button
                key={s.id}
                onClick={() => setSel(s.id)}
                className={`flex w-full items-center gap-3 rounded-xl border p-2 text-left ${
                  sel === s.id ? "border-primary bg-accent" : "border-border bg-surface"
                }`}
              >
                {s.poster_url ? (
                  <img
                    src={s.poster_url}
                    alt=""
                    width={40}
                    height={56}
                    loading="lazy"
                    decoding="async"
                    className="h-14 w-10 shrink-0 rounded bg-muted object-cover"
                  />
                ) : (
                  <div className="h-14 w-10 shrink-0 rounded bg-muted" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{s.title}</p>
                  <p className="text-xs text-muted-foreground">{s.episode_count} episodes</p>
                </div>
              </button>
            ))}
            {list.length === 0 && <p className="text-sm text-muted-foreground">No series found.</p>}
            {(seriesRes.data?.total ?? 0) > 0 && (
              <div className="overflow-hidden rounded-xl border border-border">
                <AdminPagination
                  page={seriesRes.data?.page ?? page}
                  pageSize={pageSize}
                  total={seriesRes.data?.total ?? 0}
                  totalPages={seriesRes.data?.totalPages ?? 1}
                  isFetching={seriesRes.isFetching}
                  onPageChange={setPage}
                  onPageSizeChange={(n) => {
                    setPageSize(n);
                    setPage(1);
                  }}
                  pageSizeOptions={[10, 20, 50]}
                  itemLabel="series"
                />
              </div>
            )}
          </div>
          <div className="min-w-0">
            {!selected ? (
              <p className="rounded-xl border border-dashed border-border p-8 text-center text-muted-foreground sm:p-10">
                Select a series to manage its episodes.
              </p>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="mr-auto text-2xl sm:text-3xl">{selected.title}</h2>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      setSf({
                        id: selected.id,
                        title: selected.title,
                        description: selected.description ?? "",
                        release_year: selected.release_year,
                        age_rating: selected.age_rating,
                        rating: Number(selected.rating),
                        genre: selected.genre,
                        cast: (selected.cast_members ?? []).join(", "),
                        poster_url: selected.poster_url ?? "",
                        backdrop_url: selected.backdrop_url ?? "",
                        trailer_url: selected.trailer_url ?? "",
                        is_featured: Boolean(selected.is_featured),
                      })
                    }
                  >
                    <Pencil /> Edit series
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Delete series"
                    onClick={() => setPendingDelete({ kind: "series", id: selected.id, title: selected.title })}
                  >
                    <Trash2 className="text-destructive" />
                  </Button>
                  <Button
                    variant="hero"
                    size="sm"
                    onClick={() =>
                      setEf({
                        series_id: selected.id,
                        season_number: 1,
                        episode_number: (episodes.data?.length ?? 0) + 1,
                        title: "",
                        description: "",
                        duration_minutes: 45,
                        thumbnail_url: "",
                        video: { ...emptyEpisodeVideo },
                      })
                    }
                  >
                    <Plus /> Add episode
                  </Button>
                </div>
                {episodes.isLoading ? (
                  <Spinner />
                ) : (
                  <div className="divide-y divide-border rounded-xl border border-border">
                    {(episodes.data ?? []).map((e) => (
                      <div key={e.id} className="flex flex-wrap items-center gap-2 p-3 text-sm sm:flex-nowrap sm:gap-3">
                        <span className="shrink-0 font-mono text-xs text-muted-foreground sm:w-16 sm:text-sm">
                          S{e.season_number} E{e.episode_number}
                        </span>
                        <span className="min-w-0 flex-1 truncate font-semibold">{e.title}</span>
                        <span className="shrink-0 text-xs text-muted-foreground sm:text-sm">{e.duration_minutes}m</span>
                        <div className="flex shrink-0 items-center">
                          <Button size="icon" variant="ghost" onClick={() => editEp(e)} aria-label="Edit episode">
                            <Pencil />
                          </Button>
                          <Button
                            size="icon"
                            variant="ghost"
                            onClick={() => setPendingDelete({ kind: "episode", id: e.id, title: e.title })}
                            aria-label="Delete episode"
                          >
                            <Trash2 className="text-destructive" />
                          </Button>
                        </div>
                      </div>
                    ))}
                    {episodes.data?.length === 0 && (
                      <p className="p-6 text-center text-muted-foreground">No episodes yet.</p>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      <AlertDialog open={!!pendingDelete} onOpenChange={(o) => !o && setPendingDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {pendingDelete?.kind === "series" ? `Delete ${pendingDelete.title}?` : "Delete episode?"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {pendingDelete?.kind === "series"
                ? "This will permanently delete this series and all of its episodes."
                : `This will permanently delete "${pendingDelete?.title ?? "this episode"}".`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (!pendingDelete) return;
                if (pendingDelete.kind === "series") {
                  delSeries.mutate(pendingDelete.id);
                } else {
                  delEp.mutate(pendingDelete.id);
                }
                setPendingDelete(null);
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {sf && (
        <Dialog open={!!sf} onOpenChange={(o) => !o && setSf(null)}>
          <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="font-display text-3xl">{sf?.id ? "Edit series" : "Add series"}</DialogTitle>
            </DialogHeader>
            <Suspense fallback={<Spinner />}>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  saveSeries.mutate(sf);
                }}
                className="grid gap-3 md:grid-cols-2"
              >
                <div className="space-y-1.5 md:col-span-2">
                  <Label>Title</Label>
                  <Input required value={sf.title} onChange={(e) => setSf({ ...sf, title: e.target.value })} className="bg-background" />
                </div>
                <div className="space-y-1.5 md:col-span-2">
                  <Label>Description</Label>
                  <Textarea value={sf.description} onChange={(e) => setSf({ ...sf, description: e.target.value })} className="bg-background" />
                </div>
                <div className="space-y-1.5">
                  <Label>Year</Label>
                  <Input type="number" value={sf.release_year} onChange={(e) => setSf({ ...sf, release_year: +e.target.value })} className="bg-background" />
                </div>
                <div className="space-y-1.5">
                  <Label>Genre</Label>
                  <Input value={sf.genre} onChange={(e) => setSf({ ...sf, genre: e.target.value })} className="bg-background" />
                </div>
                <div className="space-y-1.5">
                  <Label>Age rating</Label>
                  <Input value={sf.age_rating} onChange={(e) => setSf({ ...sf, age_rating: e.target.value })} className="bg-background" />
                </div>
                <div className="space-y-1.5">
                  <Label>Rating</Label>
                  <Input type="number" step="0.1" value={sf.rating} onChange={(e) => setSf({ ...sf, rating: +e.target.value })} className="bg-background" />
                </div>
                <div className="space-y-1.5 md:col-span-2">
                  <Label>Cast (comma separated)</Label>
                  <Input value={sf.cast} onChange={(e) => setSf({ ...sf, cast: e.target.value })} className="bg-background" />
                </div>
                <LazyArtworkField label="Poster" value={sf.poster_url} onChange={(v) => setSf({ ...sf, poster_url: v })} />
                <LazyArtworkField label="Background" value={sf.backdrop_url} onChange={(v) => setSf({ ...sf, backdrop_url: v })} />
                <div className="space-y-1.5 md:col-span-2">
                  <Label>Trailer URL</Label>
                  <Input value={sf.trailer_url} onChange={(e) => setSf({ ...sf, trailer_url: e.target.value })} className="bg-background" />
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <Switch checked={sf.is_featured} onCheckedChange={(v) => setSf({ ...sf, is_featured: v })} /> Featured
                </label>
                <div className="flex justify-end gap-2 md:col-span-2">
                  <Button type="button" variant="ghost" onClick={() => setSf(null)}>
                    Cancel
                  </Button>
                  <Button type="submit" variant="hero">
                    Save
                  </Button>
                </div>
              </form>
            </Suspense>
          </DialogContent>
        </Dialog>
      )}

      {ef && (
        <Dialog open={!!ef} onOpenChange={(o) => !o && setEf(null)}>
          <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="font-display text-3xl">{ef?.id ? "Edit episode" : "Add episode"}</DialogTitle>
            </DialogHeader>
            <Suspense fallback={<Spinner />}>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  saveEp.mutate(ef);
                }}
                className="grid gap-3 md:grid-cols-3"
              >
                <div className="space-y-1.5">
                  <Label>Season</Label>
                  <Input type="number" min={1} value={ef.season_number} onChange={(e) => setEf({ ...ef, season_number: +e.target.value })} className="bg-background" />
                </div>
                <div className="space-y-1.5">
                  <Label>Episode</Label>
                  <Input type="number" min={1} value={ef.episode_number} onChange={(e) => setEf({ ...ef, episode_number: +e.target.value })} className="bg-background" />
                </div>
                <div className="space-y-1.5">
                  <Label>Duration (min)</Label>
                  <Input type="number" value={ef.duration_minutes} onChange={(e) => setEf({ ...ef, duration_minutes: +e.target.value })} className="bg-background" />
                </div>
                <div className="space-y-1.5 md:col-span-3">
                  <Label>Title</Label>
                  <Input required value={ef.title} onChange={(e) => setEf({ ...ef, title: e.target.value })} className="bg-background" />
                </div>
                <div className="space-y-1.5 md:col-span-3">
                  <Label>Description</Label>
                  <Textarea value={ef.description} onChange={(e) => setEf({ ...ef, description: e.target.value })} className="bg-background" />
                </div>
                <div className="md:col-span-3">
                  <LazyArtworkField label="Thumbnail" value={ef.thumbnail_url} onChange={(v) => setEf({ ...ef, thumbnail_url: v })} />
                </div>
                <div className="md:col-span-3">
                  <LazyVideoFields
                    value={ef.video}
                    title={selected ? `${selected.title} S${ef.season_number}E${ef.episode_number} ${ef.title}` : ef.title}
                    onChange={(v) => setEf({ ...ef, video: v })}
                    onBunnyReady={(s) =>
                      setEf(
                        (p) =>
                          p && {
                            ...p,
                            bunnyStatus: s.status,
                            bunnyThumb: s.thumbnailUrl,
                            bunnyDuration: s.durationSeconds,
                            duration_minutes: s.durationSeconds
                              ? Math.max(1, Math.round(s.durationSeconds / 60))
                              : p.duration_minutes,
                            thumbnail_url: p.thumbnail_url || s.thumbnailUrl || "",
                          },
                      )
                    }
                  />
                </div>
                <div className="flex justify-end gap-2 md:col-span-3">
                  <Button type="button" variant="ghost" onClick={() => setEf(null)}>
                    Cancel
                  </Button>
                  <Button type="submit" variant="hero" disabled={saveEp.isPending}>
                    {saveEp.isPending ? "Saving…" : "Save episode"}
                  </Button>
                </div>
              </form>
            </Suspense>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

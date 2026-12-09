import { createFileRoute } from "@tanstack/react-router";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { lazy, memo, Suspense, useCallback, useMemo, useState } from "react";
import { Pencil, Plus, Star, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  deleteAdminMovieFn,
  getAdminMoviesFn,
  purgeAllCatalogMoviesAndSeriesFn,
  saveAdminMovieFn,
  toggleAdminMovieFlagFn,
} from "@/lib/admin.functions";
import { categoriesQuery, genresQuery, invalidateCatalogClientAndServer } from "@/lib/catalog";
import { slugify } from "@/lib/admin-upload";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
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

const LazyBulkImport = lazy(() =>
  import("@/components/ms/admin/BulkImport").then((m) => ({ default: m.BulkImport })),
);
const LazyArtworkField = lazy(() =>
  import("@/components/ms/admin/UploadField").then((m) => ({ default: m.ArtworkField })),
);
const LazyVideoFields = lazy(() =>
  import("@/components/ms/admin/UploadField").then((m) => ({ default: m.VideoFields })),
);

export const Route = createFileRoute("/_authenticated/admin/movies")({ component: AdminMovies });

type AdminMovieRow = Awaited<ReturnType<typeof getAdminMoviesFn>>["items"][number];

type Form = {
  id?: string;
  title: string;
  slug: string;
  description: string;
  release_year: number;
  duration_minutes: number;
  age_rating: string;
  rating: number;
  cast: string;
  director: string;
  poster_url: string;
  backdrop_url: string;
  trailer_url: string;
  qualities: string[];
  is_featured: boolean;
  published: boolean;
  genreIds: string[];
  categoryIds: string[];
  video: VideoValue;
  bunnyStatus?: string | undefined;
  bunnyThumb?: string | null | undefined;
  bunnyDuration?: number | undefined;
};

const empty: Form = {
  title: "",
  slug: "",
  description: "",
  release_year: new Date().getFullYear(),
  duration_minutes: 90,
  age_rating: "PG-13",
  rating: 7,
  cast: "",
  director: "",
  poster_url: "",
  backdrop_url: "",
  trailer_url: "",
  qualities: ["480p", "720p"],
  is_featured: false,
  published: true,
  genreIds: [],
  categoryIds: [],
  video: {
    provider: "bunny",
    bunny_library_id: "",
    bunny_video_id: "",
    yocinema_movie_id: "",
    video_url: "",
    video_path: "",
    subtitle_url: "",
  },
};

function getProviderLabel(m: AdminMovieRow): { label: string; tone: string } {
  const src = m.mediaSource;
  if (
    src?.bunny_video_id ||
    (src?.video_url &&
      /(?:mediadelivery\.net\/(?:embed|play)\/|\.b-cdn\.net\/)/i.test(src.video_url))
  ) {
    return { label: "Bunny Stream", tone: "border-primary/40 bg-primary/15 text-primary" };
  }
  if (src?.yocinema_movie_id) {
    return { label: "YoCinema (Fallback)", tone: "border-border bg-secondary text-muted-foreground" };
  }
  if (src?.video_url || src?.video_path) {
    return { label: "Direct", tone: "border-border bg-secondary text-muted-foreground" };
  }
  return { label: "No video", tone: "border-amber-500/30 bg-amber-500/10 text-amber-300" };
}

const MovieTableRow = memo(function MovieTableRow({
  m,
  genreNames,
  onTogglePublished,
  onToggleFeatured,
  onEdit,
  onDelete,
}: {
  m: AdminMovieRow;
  genreNames: string;
  onTogglePublished: (m: AdminMovieRow) => void;
  onToggleFeatured: (m: AdminMovieRow) => void;
  onEdit: (m: AdminMovieRow) => void;
  onDelete: (m: AdminMovieRow) => void;
}) {
  const providerBadge = getProviderLabel(m);
  return (
    <tr className="border-t border-border">
      <td className="p-3">
        <div className="flex items-center gap-3">
          {m.poster_url ? (
            <img
              src={m.poster_url}
              alt=""
              width={32}
              height={48}
              loading="lazy"
              decoding="async"
              className="h-12 w-8 shrink-0 rounded bg-muted object-cover"
            />
          ) : (
            <div className="h-12 w-8 shrink-0 rounded bg-muted" />
          )}
          <span className="font-semibold">{m.title}</span>
        </div>
      </td>
      <td className="p-3">
        <span className={`inline-flex rounded-md border px-2 py-0.5 text-xs font-medium ${providerBadge.tone}`}>
          {providerBadge.label}
        </span>
      </td>
      <td className="p-3">{m.release_year}</td>
      <td className="p-3 text-muted-foreground">{genreNames || "—"}</td>
      <td className="p-3">
        <label className="inline-flex cursor-pointer items-center gap-2 text-xs">
          <Switch
            checked={m.published}
            onCheckedChange={() => onTogglePublished(m)}
            aria-label={`Publish ${m.title}`}
          />
          <span className={m.published ? "text-foreground" : "text-warning"}>
            {m.published ? "Published" : "Draft"}
          </span>
        </label>
      </td>
      <td className="p-3">{m.view_count.toLocaleString()}</td>
      <td className="p-3">
        <button
          onClick={() => onToggleFeatured(m)}
          aria-label="Toggle featured"
          className="inline-flex size-9 items-center justify-center rounded-md hover:bg-accent"
        >
          <Star className={m.is_featured ? "size-5 fill-gold text-gold" : "size-5 text-muted-foreground"} />
        </button>
      </td>
      <td className="p-3 whitespace-nowrap text-right">
        <Button size="icon" variant="ghost" onClick={() => onEdit(m)} aria-label="Edit">
          <Pencil />
        </Button>
        <Button size="icon" variant="ghost" onClick={() => onDelete(m)} aria-label="Delete">
          <Trash2 className="text-destructive" />
        </Button>
      </td>
    </tr>
  );
});

function AdminMovies() {
  const qc = useQueryClient();
  const fetchAdminMovies = useServerFn(getAdminMoviesFn);
  const saveMovieServer = useServerFn(saveAdminMovieFn);
  const deleteMovieServer = useServerFn(deleteAdminMovieFn);
  const toggleFlagServer = useServerFn(toggleAdminMovieFlagFn);
  const purgeAllServer = useServerFn(purgeAllCatalogMoviesAndSeriesFn);

  const [q, setQ] = useState("");
  const debouncedQ = useDebouncedValue(q, 250);
  const [status, setStatus] = useState<"all" | "published" | "draft" | "featured">("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const moviesRes = useQuery({
    queryKey: ["admin-movies", page, pageSize, debouncedQ, status],
    queryFn: () =>
      fetchAdminMovies({
        data: {
          page,
          pageSize,
          search: debouncedQ || undefined,
          status,
        },
      }),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });

  const { data: genres = [] } = useQuery({
    ...genresQuery(),
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });
  const { data: categories = [] } = useQuery({
    ...categoriesQuery(),
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  });

  const genreNameMap = useMemo(() => new Map(genres.map((g) => [g.id, g.name])), [genres]);

  const [form, setForm] = useState<Form | null>(null);
  const [del, setDel] = useState<AdminMovieRow | null>(null);
  const [confirmPurgeAll, setConfirmPurgeAll] = useState(false);

  const edit = useCallback((m: AdminMovieRow) => {
    const src = m.mediaSource;
    setForm({
      id: m.id,
      title: m.title,
      slug: m.slug,
      description: m.description,
      release_year: m.release_year,
      duration_minutes: m.duration_minutes,
      age_rating: m.age_rating,
      rating: m.rating,
      cast: m.cast_members.join(", "),
      director: m.director,
      poster_url: m.poster_url,
      backdrop_url: m.backdrop_url,
      trailer_url: m.trailer_url,
      qualities: m.qualities,
      is_featured: m.is_featured,
      published: m.published,
      genreIds: m.genreIds,
      categoryIds: m.categoryIds,
      video: hydrateVideoValueFromMediaSource(src, src?.yocinema_movie_id ?? null),
      bunnyStatus: src?.bunny_status ?? undefined,
      bunnyThumb: src?.bunny_thumbnail_url ?? null,
      bunnyDuration: src?.bunny_duration_seconds ?? undefined,
    });
  }, []);

  const refreshMovies = useCallback(() => {
    void qc.invalidateQueries({ queryKey: ["admin-movies"] });
    void invalidateCatalogClientAndServer(qc);
  }, [qc]);

  const save = useMutation({
    mutationFn: async (f: Form) => {
      if (!f.title.trim()) throw new Error("Title is required");
      if (f.video.provider === "bunny" && f.video.bunny_video_id.trim() && !f.video.bunny_library_id.trim()) {
        throw new Error("Enter the Bunny Library ID for this Bunny Stream video");
      }
      const row = {
        title: f.title.trim(),
        slug: f.slug || slugify(f.title),
        description: f.description,
        release_year: f.release_year,
        duration_minutes: f.duration_minutes,
        age_rating: f.age_rating,
        rating: f.rating,
        cast_members: f.cast
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
        director: f.director,
        poster_url: f.poster_url,
        backdrop_url: f.backdrop_url || f.poster_url,
        trailer_url: f.trailer_url,
        qualities: f.qualities,
        is_featured: f.is_featured,
        published: f.published,
      };
      const src = buildMediaSourcePayload(f.video, {
        bunnyStatus: f.bunnyStatus ?? null,
        bunnyThumb: f.bunnyThumb ?? null,
        bunnyDuration: f.bunnyDuration ?? null,
      });
      await saveMovieServer({
        data: {
          ...(f.id ? { id: f.id } : {}),
          row,
          genreIds: f.genreIds,
          categoryIds: f.categoryIds,
          mediaSource: src as Record<string, unknown>,
        },
      });
    },
    onSuccess: () => {
      toast.success("Movie saved");
      setForm(null);
      refreshMovies();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      await deleteMovieServer({ data: { id } });
    },
    onSuccess: () => {
      toast.success("Movie deleted");
      setDel(null);
      refreshMovies();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const toggleFeatured = useMutation({
    mutationFn: async (m: AdminMovieRow) => {
      await toggleFlagServer({ data: { id: m.id, field: "is_featured", value: !m.is_featured } });
    },
    onSuccess: () => {
      refreshMovies();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const togglePublished = useMutation({
    mutationFn: async (m: AdminMovieRow) => {
      const nextState = !m.published;
      await toggleFlagServer({ data: { id: m.id, field: "published", value: nextState } });
      return nextState;
    },
    onSuccess: (nextState) => {
      toast.success(nextState ? "Movie published" : "Movie unpublished");
      refreshMovies();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const purgeAllCatalog = useMutation({
    mutationFn: () => purgeAllServer(),
    onSuccess: (res) => {
      setConfirmPurgeAll(false);
      toast.success(
        `Deleted ${res.deletedMovies} movies and ${res.deletedSeries} series from the database.`,
      );
      setPage(1);
      refreshMovies();
    },
    onError: (e: Error) => {
      setConfirmPurgeAll(false);
      toast.error(e.message);
    },
  });

  const handleTogglePublished = useCallback((m: AdminMovieRow) => togglePublished.mutate(m), [togglePublished]);
  const handleToggleFeatured = useCallback((m: AdminMovieRow) => toggleFeatured.mutate(m), [toggleFeatured]);
  const handleDelete = useCallback((m: AdminMovieRow) => setDel(m), []);

  const list = moviesRes.data?.items ?? [];
  const f = form;
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((p) => (p ? { ...p, [k]: v } : p));
  const toggleIn = (k: "genreIds" | "categoryIds", id: string) =>
    f && set(k, f[k].includes(id) ? f[k].filter((x) => x !== id) : [...f[k], id]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl sm:text-5xl">Movies</h1>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <Input
            placeholder="Search movies…"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
            className="w-full bg-surface sm:w-48"
          />
          <Select
            value={status}
            onValueChange={(v) => {
              setStatus(v as "all" | "published" | "draft" | "featured");
              setPage(1);
            }}
          >
            <SelectTrigger className="w-36 bg-surface">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All status</SelectItem>
              <SelectItem value="published">Published</SelectItem>
              <SelectItem value="draft">Draft</SelectItem>
              <SelectItem value="featured">Featured</SelectItem>
            </SelectContent>
          </Select>
          <Suspense fallback={null}>
            <LazyBulkImport genres={genres} categories={categories} />
          </Suspense>
          <Button
            variant="destructive"
            disabled={purgeAllCatalog.isPending}
            onClick={() => setConfirmPurgeAll(true)}
          >
            <Trash2 />
            {purgeAllCatalog.isPending ? "Deleting…" : "Delete All Movies & Series"}
          </Button>
          <Button
            variant="hero"
            className="flex-1 sm:flex-initial"
            onClick={() => setForm({ ...empty, video: { ...empty.video } })}
          >
            <Plus /> Add movie
          </Button>
        </div>
      </div>

      {moviesRes.isLoading ? (
        <Spinner />
      ) : (
        <div className="overflow-hidden rounded-xl border border-border">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="bg-surface text-left text-muted-foreground">
                <tr>
                  <th className="p-3">Title</th>
                  <th className="p-3">Provider</th>
                  <th className="p-3">Year</th>
                  <th className="p-3">Genres</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Views</th>
                  <th className="p-3">Featured</th>
                  <th className="p-3"></th>
                </tr>
              </thead>
              <tbody>
                {list.map((m) => (
                  <MovieTableRow
                    key={m.id}
                    m={m}
                    genreNames={m.genreIds
                      .map((id) => genreNameMap.get(id))
                      .filter(Boolean)
                      .join(", ")}
                    onTogglePublished={handleTogglePublished}
                    onToggleFeatured={handleToggleFeatured}
                    onEdit={edit}
                    onDelete={handleDelete}
                  />
                ))}
                {list.length === 0 && (
                  <tr>
                    <td colSpan={8} className="p-10 text-center text-muted-foreground">
                      No movies found.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <AdminPagination
            page={moviesRes.data?.page ?? page}
            pageSize={pageSize}
            total={moviesRes.data?.total ?? 0}
            totalPages={moviesRes.data?.totalPages ?? 1}
            isFetching={moviesRes.isFetching}
            onPageChange={setPage}
            onPageSizeChange={(n) => {
              setPageSize(n);
              setPage(1);
            }}
            itemLabel="movies"
          />
        </div>
      )}

      {form && (
        <Dialog open={!!form} onOpenChange={(o) => !o && setForm(null)}>
          <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
            <DialogHeader>
              <DialogTitle className="font-display text-3xl">{f?.id ? "Edit movie" : "Add movie"}</DialogTitle>
            </DialogHeader>
            {f && (
              <Suspense fallback={<Spinner />}>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    save.mutate(f);
                  }}
                  className="grid gap-4 md:grid-cols-2"
                >
                  <div className="space-y-1.5">
                    <Label>Title</Label>
                    <Input required value={f.title} onChange={(e) => set("title", e.target.value)} className="bg-background" />
                  </div>
                  <div className="space-y-1.5">
                    <Label>URL slug</Label>
                    <Input value={f.slug} placeholder={slugify(f.title)} onChange={(e) => set("slug", slugify(e.target.value))} className="bg-background" />
                  </div>
                  <div className="space-y-1.5 md:col-span-2">
                    <Label>Description</Label>
                    <Textarea rows={3} value={f.description} onChange={(e) => set("description", e.target.value)} className="bg-background" />
                  </div>
                  <div className="grid grid-cols-2 gap-3 md:col-span-2 md:grid-cols-4">
                    <div className="space-y-1.5">
                      <Label>Year</Label>
                      <Input type="number" value={f.release_year} onChange={(e) => set("release_year", +e.target.value)} className="bg-background" />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Duration (min)</Label>
                      <Input type="number" value={f.duration_minutes} onChange={(e) => set("duration_minutes", +e.target.value)} className="bg-background" />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Age rating</Label>
                      <Input value={f.age_rating} onChange={(e) => set("age_rating", e.target.value)} className="bg-background" />
                    </div>
                    <div className="space-y-1.5">
                      <Label>Rating (0–10)</Label>
                      <Input type="number" step="0.1" min={0} max={10} value={f.rating} onChange={(e) => set("rating", +e.target.value)} className="bg-background" />
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <Label>Cast (comma separated)</Label>
                    <Input value={f.cast} onChange={(e) => set("cast", e.target.value)} className="bg-background" />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Director</Label>
                    <Input value={f.director} onChange={(e) => set("director", e.target.value)} className="bg-background" />
                  </div>
                  <LazyArtworkField label="Poster" value={f.poster_url} onChange={(v) => set("poster_url", v)} />
                  <LazyArtworkField label="Background artwork" value={f.backdrop_url} onChange={(v) => set("backdrop_url", v)} />
                  <div className="space-y-1.5 md:col-span-2">
                    <Label>Trailer URL (public)</Label>
                    <Input value={f.trailer_url} onChange={(e) => set("trailer_url", e.target.value)} className="bg-background" />
                  </div>
                  <div className="md:col-span-2">
                    <LazyVideoFields
                      value={f.video}
                      title={f.title}
                      onChange={(v) => set("video", v)}
                      onBunnyReady={(s) =>
                        setForm(
                          (p) =>
                            p && {
                              ...p,
                              bunnyStatus: s.status,
                              bunnyThumb: s.thumbnailUrl,
                              bunnyDuration: s.durationSeconds,
                              duration_minutes: s.durationSeconds
                                ? Math.max(1, Math.round(s.durationSeconds / 60))
                                : p.duration_minutes,
                              poster_url: p.poster_url || s.thumbnailUrl || "",
                              backdrop_url: p.backdrop_url || s.thumbnailUrl || "",
                            },
                        )
                      }
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Genres</Label>
                    <div className="flex flex-wrap gap-3">
                      {genres.map((g) => (
                        <label key={g.id} className="flex items-center gap-1.5 text-sm">
                          <Checkbox checked={f.genreIds.includes(g.id)} onCheckedChange={() => toggleIn("genreIds", g.id)} />
                          {g.name}
                        </label>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label>Categories</Label>
                    <div className="flex flex-wrap gap-3">
                      {categories.map((c) => (
                        <label key={c.id} className="flex items-center gap-1.5 text-sm">
                          <Checkbox checked={f.categoryIds.includes(c.id)} onCheckedChange={() => toggleIn("categoryIds", c.id)} />
                          {c.name}
                        </label>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-2">
                    <Label>Video quality</Label>
                    <div className="flex flex-wrap gap-3">
                      {["480p", "720p", "1080p"].map((qv) => (
                        <label key={qv} className="flex items-center gap-1.5 text-sm">
                          <Checkbox
                            checked={f.qualities.includes(qv)}
                            onCheckedChange={() =>
                              set(
                                "qualities",
                                f.qualities.includes(qv)
                                  ? f.qualities.filter((x) => x !== qv)
                                  : [...f.qualities, qv],
                              )
                            }
                          />
                          {qv}
                        </label>
                      ))}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-4 sm:gap-6">
                    <label className="flex items-center gap-2 text-sm">
                      <Switch checked={f.is_featured} onCheckedChange={(v) => set("is_featured", v)} /> Featured on homepage
                    </label>
                    <label className="flex items-center gap-2 text-sm">
                      <Switch checked={f.published} onCheckedChange={(v) => set("published", v)} /> Published
                    </label>
                  </div>
                  <div className="flex justify-end gap-2 md:col-span-2">
                    <Button type="button" variant="ghost" onClick={() => setForm(null)}>
                      Cancel
                    </Button>
                    <Button type="submit" variant="hero" disabled={save.isPending}>
                      {save.isPending ? "Saving…" : "Save movie"}
                    </Button>
                  </div>
                </form>
              </Suspense>
            )}
          </DialogContent>
        </Dialog>
      )}

      <AlertDialog open={!!del} onOpenChange={(o) => !o && setDel(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete “{del?.title}”?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes the movie, its watch history and watchlist entries. This can't be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => del && remove.mutate(del.id)}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={confirmPurgeAll} onOpenChange={setConfirmPurgeAll}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Permanently delete all movies and series?</AlertDialogTitle>
            <AlertDialogDescription>
              This permanently removes every movie, series, episode, media source, sync log, watch
              history, and watchlist entry from the database. External movie APIs are disconnected
              and will not re-sync. User accounts, subscriptions, and payments are preserved.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={purgeAllCatalog.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={purgeAllCatalog.isPending}
              onClick={(e) => {
                e.preventDefault();
                purgeAllCatalog.mutate();
              }}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {purgeAllCatalog.isPending ? "Deleting…" : "Delete All Movies & Series"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

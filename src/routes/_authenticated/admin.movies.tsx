import { createFileRoute } from "@tanstack/react-router";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { lazy, memo, Suspense, useCallback, useMemo, useState } from "react";
import {
  CheckSquare,
  Database,
  Eye,
  EyeOff,
  Film,
  Globe,
  Pencil,
  Plus,
  Star,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import {
  bulkSetDbMoviesPublishedFn,
  deleteAdminMovieFn,
  getAdminLiveMoviesFn,
  getAdminMoviesFn,
  purgeAllCatalogMoviesAndSeriesFn,
  saveAdminMovieFn,
  setExternalMoviesPublishedFn,
  toggleAdminMovieFlagFn,
  type AdminLiveCatalogMovieRow,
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
import { cn } from "@/lib/utils";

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
type CatalogTab = "live" | "axis" | "database";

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
  selected,
  onToggleSelect,
  onTogglePublished,
  onToggleFeatured,
  onEdit,
  onDelete,
}: {
  m: AdminMovieRow;
  genreNames: string;
  selected: boolean;
  onToggleSelect: (id: string) => void;
  onTogglePublished: (m: AdminMovieRow) => void;
  onToggleFeatured: (m: AdminMovieRow) => void;
  onEdit: (m: AdminMovieRow) => void;
  onDelete: (m: AdminMovieRow) => void;
}) {
  const providerBadge = getProviderLabel(m);
  return (
    <tr className={cn("border-t border-border", !m.published && "bg-destructive/5")}>
      <td className="w-10 p-3">
        <Checkbox
          checked={selected}
          onCheckedChange={() => onToggleSelect(m.id)}
          aria-label={`Select ${m.title}`}
        />
      </td>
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
              referrerPolicy="no-referrer"
              className="h-12 w-8 shrink-0 rounded bg-muted object-cover"
            />
          ) : (
            <div className="h-12 w-8 shrink-0 rounded bg-muted" />
          )}
          <div className="min-w-0">
            <div className="truncate font-semibold">{m.title}</div>
            <div className="truncate text-xs text-muted-foreground">{m.slug}</div>
          </div>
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
          <span className={m.published ? "text-foreground" : "font-medium text-destructive"}>
            {m.published ? "Published" : "Unpublished"}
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
        <div className="inline-flex items-center gap-1">
          <Button
            size="sm"
            variant={m.published ? "outline" : "secondary"}
            onClick={() => onTogglePublished(m)}
            className={
              m.published
                ? "h-8 border-destructive/30 px-2.5 text-xs text-destructive hover:bg-destructive/15 hover:text-destructive"
                : "h-8 px-2.5 text-xs"
            }
          >
            {m.published ? (
              <>
                <EyeOff className="mr-1 size-3.5" /> Unpublish
              </>
            ) : (
              <>
                <Eye className="mr-1 size-3.5" /> Republish
              </>
            )}
          </Button>
          <Button size="icon" variant="ghost" onClick={() => onEdit(m)} aria-label="Edit">
            <Pencil />
          </Button>
          <Button size="icon" variant="ghost" onClick={() => onDelete(m)} aria-label="Delete">
            <Trash2 className="text-destructive" />
          </Button>
        </div>
      </td>
    </tr>
  );
});

const LiveMovieTableRow = memo(function LiveMovieTableRow({
  m,
  selected,
  isPending,
  onToggleSelect,
  onTogglePublished,
}: {
  m: AdminLiveCatalogMovieRow;
  selected: boolean;
  isPending: boolean;
  onToggleSelect: (key: string) => void;
  onTogglePublished: (m: AdminLiveCatalogMovieRow) => void;
}) {
  return (
    <tr className={cn("border-t border-border", !m.published && "bg-destructive/5")}>
      <td className="w-10 p-3">
        <Checkbox
          checked={selected}
          onCheckedChange={() => onToggleSelect(m.itemKey)}
          aria-label={`Select ${m.title}`}
        />
      </td>
      <td className="p-3">
        <div className="flex items-center gap-3">
          {m.posterUrl ? (
            <img
              src={m.posterUrl}
              alt=""
              width={32}
              height={48}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              className="h-12 w-8 shrink-0 rounded bg-muted object-cover"
            />
          ) : (
            <div className="flex h-12 w-8 shrink-0 items-center justify-center rounded bg-muted text-muted-foreground">
              <Film className="size-4" />
            </div>
          )}
          <div className="min-w-0">
            <div className="truncate font-semibold">{m.title}</div>
            <div className="truncate text-xs text-muted-foreground">
              {m.slug || m.detailPath || m.munowatchId || m.itemKey}
            </div>
            {!m.published && m.unpublishedReason && (
              <div className="mt-0.5 truncate text-xs text-destructive/80">
                Reason: {m.unpublishedReason}
              </div>
            )}
          </div>
        </div>
      </td>
      <td className="p-3">
        <span
          className={cn(
            "inline-flex rounded-md border px-2 py-0.5 text-xs font-medium",
            m.source === "live"
              ? "border-primary/40 bg-primary/15 text-primary"
              : "border-sky-500/40 bg-sky-500/15 text-sky-300",
          )}
        >
          {m.source === "live" ? "Live Translated" : "Non-Translated"}
        </span>
      </td>
      <td className="p-3 text-muted-foreground">
        {m.vjName ? (m.source === "live" ? `VJ ${m.vjName}` : m.vjName) : "—"}
      </td>
      <td className="p-3">{m.releaseYear ?? "—"}</td>
      <td className="p-3 text-muted-foreground">
        {m.genres.length > 0 ? m.genres.slice(0, 3).join(", ") : "—"}
      </td>
      <td className="p-3">
        <label className="inline-flex cursor-pointer items-center gap-2 text-xs">
          <Switch
            checked={m.published}
            disabled={isPending}
            onCheckedChange={() => onTogglePublished(m)}
            aria-label={`Publish ${m.title}`}
          />
          <span className={m.published ? "text-foreground" : "font-medium text-destructive"}>
            {m.published ? "Published" : "Unpublished"}
          </span>
        </label>
      </td>
      <td className="p-3 whitespace-nowrap text-right">
        <Button
          size="sm"
          variant={m.published ? "outline" : "secondary"}
          disabled={isPending}
          onClick={() => onTogglePublished(m)}
          className={
            m.published
              ? "h-8 border-destructive/30 px-2.5 text-xs text-destructive hover:bg-destructive/15 hover:text-destructive"
              : "h-8 px-2.5 text-xs"
          }
        >
          {m.published ? (
            <>
              <EyeOff className="mr-1 size-3.5" /> Unpublish
            </>
          ) : (
            <>
              <Eye className="mr-1 size-3.5" /> Republish
            </>
          )}
        </Button>
      </td>
    </tr>
  );
});

function AdminMovies() {
  const qc = useQueryClient();
  const fetchAdminMovies = useServerFn(getAdminMoviesFn);
  const fetchAdminLiveMovies = useServerFn(getAdminLiveMoviesFn);
  const saveMovieServer = useServerFn(saveAdminMovieFn);
  const deleteMovieServer = useServerFn(deleteAdminMovieFn);
  const toggleFlagServer = useServerFn(toggleAdminMovieFlagFn);
  const bulkSetDbPublishedServer = useServerFn(bulkSetDbMoviesPublishedFn);
  const setExternalPublishedServer = useServerFn(setExternalMoviesPublishedFn);
  const purgeAllServer = useServerFn(purgeAllCatalogMoviesAndSeriesFn);

  const [tab, setTab] = useState<CatalogTab>("live");

  const [q, setQ] = useState("");
  const debouncedQ = useDebouncedValue(q, 250);
  const [dbStatus, setDbStatus] = useState<"all" | "published" | "draft" | "featured">("all");
  const [dbPage, setDbPage] = useState(1);
  const [dbPageSize, setDbPageSize] = useState(25);
  const [selectedDbIds, setSelectedDbIds] = useState<Set<string>>(() => new Set());

  const [liveQ, setLiveQ] = useState("");
  const debouncedLiveQ = useDebouncedValue(liveQ, 300);
  const [liveStatus, setLiveStatus] = useState<"all" | "published" | "unpublished">("all");
  const [livePage, setLivePage] = useState(1);
  const [livePageSize, setLivePageSize] = useState(25);
  const [selectedLiveKeys, setSelectedLiveKeys] = useState<Set<string>>(() => new Set());

  const moviesRes = useQuery({
    queryKey: ["admin-movies", dbPage, dbPageSize, debouncedQ, dbStatus],
    enabled: tab === "database",
    queryFn: () =>
      fetchAdminMovies({
        data: {
          page: dbPage,
          pageSize: dbPageSize,
          search: debouncedQ || undefined,
          status: dbStatus,
        },
      }),
    placeholderData: keepPreviousData,
    staleTime: 30_000,
    refetchOnWindowFocus: false,
  });

  const liveSource: "live" | "axis" = tab === "axis" ? "axis" : "live";
  const liveMoviesRes = useQuery({
    queryKey: ["admin-live-movies", liveSource, livePage, livePageSize, debouncedLiveQ, liveStatus],
    enabled: tab !== "database",
    queryFn: () =>
      fetchAdminLiveMovies({
        data: {
          source: liveSource,
          page: livePage,
          pageSize: livePageSize,
          search: debouncedLiveQ || undefined,
          status: liveStatus,
        },
      }),
    placeholderData: keepPreviousData,
    staleTime: 20_000,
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
    void qc.invalidateQueries({ queryKey: ["admin-live-movies"] });
    void qc.invalidateQueries({ queryKey: ["axis-home"] });
    void qc.invalidateQueries({ queryKey: ["axis-browse"] });
    void qc.invalidateQueries({ queryKey: ["axis-search"] });
    void qc.invalidateQueries({ queryKey: ["axis-details"] });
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

  const bulkDbPublished = useMutation({
    mutationFn: async ({ ids, published }: { ids: string[]; published: boolean }) => {
      return bulkSetDbPublishedServer({ data: { ids, published } });
    },
    onSuccess: (res) => {
      setSelectedDbIds(new Set());
      toast.success(
        res.published
          ? `Published ${res.count} movie${res.count === 1 ? "" : "s"}.`
          : `Unpublished ${res.count} movie${res.count === 1 ? "" : "s"}.`,
      );
      refreshMovies();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const setExternalPublished = useMutation({
    mutationFn: async ({
      items,
      published,
    }: {
      items: AdminLiveCatalogMovieRow[];
      published: boolean;
    }) => {
      return setExternalPublishedServer({
        data: {
          published,
          items: items.map((m) => ({
            source: m.source,
            itemKey: m.itemKey,
            munowatchId: m.munowatchId,
            detailPath: m.detailPath,
            slug: m.slug,
            title: m.title,
            posterUrl: m.posterUrl,
            vjName: m.vjName,
            releaseYear: m.releaseYear,
          })),
        },
      });
    },
    onSuccess: (res) => {
      setSelectedLiveKeys(new Set());
      toast.success(
        res.published
          ? `Republished ${res.count} movie${res.count === 1 ? "" : "s"} — visible to users again.`
          : `Unpublished ${res.count} movie${res.count === 1 ? "" : "s"} — hidden from users.`,
      );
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
      setDbPage(1);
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
  const handleToggleLivePublished = useCallback(
    (m: AdminLiveCatalogMovieRow) => {
      setExternalPublished.mutate({ items: [m], published: !m.published });
    },
    [setExternalPublished],
  );

  const handleToggleSelectDb = useCallback((id: string) => {
    setSelectedDbIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleToggleSelectLive = useCallback((key: string) => {
    setSelectedLiveKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const dbList = moviesRes.data?.items ?? [];
  const liveList = useMemo(() => liveMoviesRes.data?.items ?? [], [liveMoviesRes.data?.items]);
  const liveSummary = liveMoviesRes.data?.summary;

  const allDbSelectedOnPage = dbList.length > 0 && dbList.every((m) => selectedDbIds.has(m.id));
  const allLiveSelectedOnPage =
    liveList.length > 0 && liveList.every((m) => selectedLiveKeys.has(m.itemKey));

  const selectedLiveRows = useMemo(
    () => liveList.filter((m) => selectedLiveKeys.has(m.itemKey)),
    [liveList, selectedLiveKeys],
  );

  const f = form;
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm((p) => (p ? { ...p, [k]: v } : p));
  const toggleIn = (k: "genreIds" | "categoryIds", id: string) =>
    f && set(k, f[k].includes(id) ? f[k].filter((x) => x !== id) : [...f[k], id]);

  const switchTab = (next: CatalogTab) => {
    setTab(next);
    setSelectedDbIds(new Set());
    setSelectedLiveKeys(new Set());
    setLivePage(1);
    setDbPage(1);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-3xl sm:text-5xl">Movies</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Unpublish unwanted movies from the Live Translated, Non-Translated, or Database catalogs
            to hide them immediately for all users.
          </p>
        </div>
        {tab === "database" && (
          <div className="flex flex-wrap items-center gap-2">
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
              onClick={() => setForm({ ...empty, video: { ...empty.video } })}
            >
              <Plus /> Add movie
            </Button>
          </div>
        )}
      </div>

      {/* Catalog Source Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
        <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Movie catalog sources">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "live"}
            onClick={() => switchTab("live")}
            className={cn(
              "inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-medium transition-colors",
              tab === "live"
                ? "border-primary bg-primary/15 text-foreground"
                : "border-border bg-surface text-muted-foreground hover:text-foreground",
            )}
          >
            <Film className="size-4" />
            Live Translated
            {liveSummary && liveSummary.totalLiveUnpublished > 0 && (
              <span className="rounded bg-destructive/20 px-1.5 py-0.5 text-[11px] font-semibold text-destructive">
                {liveSummary.totalLiveUnpublished} hidden
              </span>
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "axis"}
            onClick={() => switchTab("axis")}
            className={cn(
              "inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-medium transition-colors",
              tab === "axis"
                ? "border-primary bg-primary/15 text-foreground"
                : "border-border bg-surface text-muted-foreground hover:text-foreground",
            )}
          >
            <Globe className="size-4" />
            Non-Translated (Axis)
            {liveSummary && liveSummary.totalAxisUnpublished > 0 && (
              <span className="rounded bg-destructive/20 px-1.5 py-0.5 text-[11px] font-semibold text-destructive">
                {liveSummary.totalAxisUnpublished} hidden
              </span>
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "database"}
            onClick={() => switchTab("database")}
            className={cn(
              "inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-sm font-medium transition-colors",
              tab === "database"
                ? "border-primary bg-primary/15 text-foreground"
                : "border-border bg-surface text-muted-foreground hover:text-foreground",
            )}
          >
            <Database className="size-4" />
            Database Movies
          </button>
        </div>

        {/* Search & Status filter */}
        {tab !== "database" ? (
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <Input
              placeholder={
                tab === "axis"
                  ? "Search Axis / Nollywood movies…"
                  : "Search title, VJ, genre, ID…"
              }
              value={liveQ}
              onChange={(e) => {
                setLiveQ(e.target.value);
                setLivePage(1);
                setSelectedLiveKeys(new Set());
              }}
              className="w-full bg-surface sm:w-64"
            />
            <Select
              value={liveStatus}
              onValueChange={(v) => {
                setLiveStatus(v as "all" | "published" | "unpublished");
                setLivePage(1);
                setSelectedLiveKeys(new Set());
              }}
            >
              <SelectTrigger className="w-40 bg-surface">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All status</SelectItem>
                <SelectItem value="published">Published only</SelectItem>
                <SelectItem value="unpublished">Unpublished only</SelectItem>
              </SelectContent>
            </Select>
          </div>
        ) : (
          <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
            <Input
              placeholder="Search database movies…"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setDbPage(1);
                setSelectedDbIds(new Set());
              }}
              className="w-full bg-surface sm:w-56"
            />
            <Select
              value={dbStatus}
              onValueChange={(v) => {
                setDbStatus(v as "all" | "published" | "draft" | "featured");
                setDbPage(1);
                setSelectedDbIds(new Set());
              }}
            >
              <SelectTrigger className="w-40 bg-surface">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All status</SelectItem>
                <SelectItem value="published">Published</SelectItem>
                <SelectItem value="draft">Unpublished</SelectItem>
                <SelectItem value="featured">Featured</SelectItem>
              </SelectContent>
            </Select>
          </div>
        )}
      </div>

      {/* Live Translated & Axis Catalog Moderation View */}
      {tab !== "database" && (
        <>
          {selectedLiveRows.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary/10 px-4 py-2.5 text-sm">
              <div className="flex items-center gap-2 font-medium">
                <CheckSquare className="size-4 text-primary" />
                <span>
                  {selectedLiveRows.length} movie{selectedLiveRows.length === 1 ? "" : "s"} selected
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={setExternalPublished.isPending}
                  onClick={() =>
                    setExternalPublished.mutate({ items: selectedLiveRows, published: false })
                  }
                >
                  <EyeOff className="mr-1.5 size-3.5" />
                  Unpublish selected
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={setExternalPublished.isPending}
                  onClick={() =>
                    setExternalPublished.mutate({ items: selectedLiveRows, published: true })
                  }
                >
                  <Eye className="mr-1.5 size-3.5" />
                  Republish selected
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setSelectedLiveKeys(new Set())}
                >
                  Clear
                </Button>
              </div>
            </div>
          )}

          {liveMoviesRes.isLoading ? (
            <Spinner />
          ) : (
            <div className="overflow-hidden rounded-xl border border-border">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[780px] text-sm">
                  <thead className="bg-surface text-left text-muted-foreground">
                    <tr>
                      <th className="w-10 p-3">
                        <Checkbox
                          checked={allLiveSelectedOnPage}
                          onCheckedChange={(checked) => {
                            if (checked) {
                              setSelectedLiveKeys(new Set(liveList.map((m) => m.itemKey)));
                            } else {
                              setSelectedLiveKeys(new Set());
                            }
                          }}
                          aria-label="Select all movies on page"
                        />
                      </th>
                      <th className="p-3">Title</th>
                      <th className="p-3">Catalog</th>
                      <th className="p-3">{tab === "axis" ? "Country" : "VJ"}</th>
                      <th className="p-3">Year</th>
                      <th className="p-3">Genres</th>
                      <th className="p-3">Status</th>
                      <th className="p-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {liveList.map((m) => (
                      <LiveMovieTableRow
                        key={m.itemKey}
                        m={m}
                        selected={selectedLiveKeys.has(m.itemKey)}
                        isPending={setExternalPublished.isPending}
                        onToggleSelect={handleToggleSelectLive}
                        onTogglePublished={handleToggleLivePublished}
                      />
                    ))}
                    {liveList.length === 0 && (
                      <tr>
                        <td colSpan={8} className="p-10 text-center text-muted-foreground">
                          {liveStatus === "unpublished"
                            ? "No unpublished movies in this catalog."
                            : tab === "axis" && !debouncedLiveQ
                              ? "No trending Axis titles loaded yet. Use the search box above to find any movie to unpublish."
                              : "No matching movies found."}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <AdminPagination
                page={liveMoviesRes.data?.page ?? livePage}
                pageSize={livePageSize}
                total={liveMoviesRes.data?.total ?? 0}
                totalPages={liveMoviesRes.data?.totalPages ?? 1}
                isFetching={liveMoviesRes.isFetching}
                onPageChange={(nextPage) => {
                  setLivePage(nextPage);
                  setSelectedLiveKeys(new Set());
                }}
                onPageSizeChange={(n) => {
                  setLivePageSize(n);
                  setLivePage(1);
                  setSelectedLiveKeys(new Set());
                }}
                itemLabel="movies"
              />
            </div>
          )}
        </>
      )}

      {/* Database Movies Table */}
      {tab === "database" && (
        <>
          {selectedDbIds.size > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary/10 px-4 py-2.5 text-sm">
              <div className="flex items-center gap-2 font-medium">
                <CheckSquare className="size-4 text-primary" />
                <span>
                  {selectedDbIds.size} movie{selectedDbIds.size === 1 ? "" : "s"} selected
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={bulkDbPublished.isPending}
                  onClick={() =>
                    bulkDbPublished.mutate({ ids: [...selectedDbIds], published: false })
                  }
                >
                  <EyeOff className="mr-1.5 size-3.5" />
                  Unpublish selected
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={bulkDbPublished.isPending}
                  onClick={() =>
                    bulkDbPublished.mutate({ ids: [...selectedDbIds], published: true })
                  }
                >
                  <Eye className="mr-1.5 size-3.5" />
                  Publish selected
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setSelectedDbIds(new Set())}>
                  Clear
                </Button>
              </div>
            </div>
          )}

          {moviesRes.isLoading ? (
            <Spinner />
          ) : (
            <div className="overflow-hidden rounded-xl border border-border">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] text-sm">
                  <thead className="bg-surface text-left text-muted-foreground">
                    <tr>
                      <th className="w-10 p-3">
                        <Checkbox
                          checked={allDbSelectedOnPage}
                          onCheckedChange={(checked) => {
                            if (checked) {
                              setSelectedDbIds(new Set(dbList.map((m) => m.id)));
                            } else {
                              setSelectedDbIds(new Set());
                            }
                          }}
                          aria-label="Select all database movies on page"
                        />
                      </th>
                      <th className="p-3">Title</th>
                      <th className="p-3">Provider</th>
                      <th className="p-3">Year</th>
                      <th className="p-3">Genres</th>
                      <th className="p-3">Status</th>
                      <th className="p-3">Views</th>
                      <th className="p-3">Featured</th>
                      <th className="p-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dbList.map((m) => (
                      <MovieTableRow
                        key={m.id}
                        m={m}
                        genreNames={m.genreIds
                          .map((id) => genreNameMap.get(id))
                          .filter(Boolean)
                          .join(", ")}
                        selected={selectedDbIds.has(m.id)}
                        onToggleSelect={handleToggleSelectDb}
                        onTogglePublished={handleTogglePublished}
                        onToggleFeatured={handleToggleFeatured}
                        onEdit={edit}
                        onDelete={handleDelete}
                      />
                    ))}
                    {dbList.length === 0 && (
                      <tr>
                        <td colSpan={9} className="p-10 text-center text-muted-foreground">
                          No database movies found.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
              <AdminPagination
                page={moviesRes.data?.page ?? dbPage}
                pageSize={dbPageSize}
                total={moviesRes.data?.total ?? 0}
                totalPages={moviesRes.data?.totalPages ?? 1}
                isFetching={moviesRes.isFetching}
                onPageChange={(nextPage) => {
                  setDbPage(nextPage);
                  setSelectedDbIds(new Set());
                }}
                onPageSizeChange={(n) => {
                  setDbPageSize(n);
                  setDbPage(1);
                  setSelectedDbIds(new Set());
                }}
                itemLabel="movies"
              />
            </div>
          )}
        </>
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

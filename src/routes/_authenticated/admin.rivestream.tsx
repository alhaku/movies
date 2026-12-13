import { useEffect, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  CheckCircle2,
  CloudUpload,
  Database,
  DownloadCloud,
  Film,
  FlaskConical,
  HardDrive,
  RefreshCw,
  Save,
  Search,
  ShieldCheck,
  Sparkles,
  Square,
  Tv,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { isAllowedRiveStreamClientUrl } from "@/components/ms/RiveStreamEmbedPlayer";
import {
  getAdminRiveStreamDashboardFn,
  importAdminRiveStreamCatalogFn,
  manualAssignAdminTmdbIdFn,
  resolveAdminTmdbReviewFn,
  runAdminTmdbBatchMatchFn,
  searchAdminCatalogForTmdbFn,
  syncAdminRiveStreamToBackblazeFn,
  testAdminBackblazeConnectionFn,
  testAdminRiveStreamIntegrationFn,
  updateAdminRiveStreamConfigFn,
  type BackblazeB2ConnectionTestResult,
  type BackblazeRiveStreamSyncSummary,
  type RiveStreamAuthorizedPlaybackResult,
  type RiveStreamContentType,
  type RiveStreamPlaybackMode,
} from "@/lib/rivestream.functions";

export const Route = createFileRoute("/_authenticated/admin/rivestream")({
  head: () => ({
    meta: [{ title: "RiveStream Provider — Admin — MovieStream" }],
  }),
  component: AdminRiveStreamPage,
});

function AdminRiveStreamPage() {
  const queryClient = useQueryClient();
  const fetchDashboard = useServerFn(getAdminRiveStreamDashboardFn);
  const saveConfig = useServerFn(updateAdminRiveStreamConfigFn);
  const runTest = useServerFn(testAdminRiveStreamIntegrationFn);
  const runBatchMatch = useServerFn(runAdminTmdbBatchMatchFn);
  const importCatalog = useServerFn(importAdminRiveStreamCatalogFn);
  const resolveReview = useServerFn(resolveAdminTmdbReviewFn);
  const assignManual = useServerFn(manualAssignAdminTmdbIdFn);
  const searchCatalog = useServerFn(searchAdminCatalogForTmdbFn);
  const testBackblaze = useServerFn(testAdminBackblazeConnectionFn);
  const syncBackblaze = useServerFn(syncAdminRiveStreamToBackblazeFn);

  const dashboard = useQuery({
    queryKey: ["admin-rivestream-dashboard"],
    queryFn: () => fetchDashboard(),
    staleTime: 15_000,
    refetchOnWindowFocus: false,
  });

  // Editable provider settings state
  const [enabled, setEnabled] = useState(false);
  const [defaultMode, setDefaultMode] = useState<RiveStreamPlaybackMode>("standard");
  const [movieEnabled, setMovieEnabled] = useState(true);
  const [tvEnabled, setTvEnabled] = useState(true);

  // Live integration tester state
  const [testType, setTestType] = useState<RiveStreamContentType>("movie");
  const [testTmdbId, setTestTmdbId] = useState("533535");
  const [testMode, setTestMode] = useState<RiveStreamPlaybackMode>("standard");
  const [testSeason, setTestSeason] = useState("1");
  const [testEpisode, setTestEpisode] = useState("1");
  const [testResult, setTestResult] = useState<RiveStreamAuthorizedPlaybackResult | null>(null);
  const [showLivePreview, setShowLivePreview] = useState(false);

  // Manual TMDB lookup/assignment state
  const [catalogType, setCatalogType] = useState<RiveStreamContentType>("movie");
  const [catalogQuery, setCatalogQuery] = useState("");
  const [onlyMissing, setOnlyMissing] = useState(true);
  const [catalogResults, setCatalogResults] = useState<
    Array<{ id: string; title: string; release_year: number; tmdb_id: number | null }>
  >([]);
  const [manualTmdbInputs, setManualTmdbInputs] = useState<Record<string, string>>({});

  // Continuous auto-match runner state
  const autoRunStopRef = useRef(false);
  const [autoRunActive, setAutoRunActive] = useState<RiveStreamContentType | null>(null);
  const [autoRunProgress, setAutoRunProgress] = useState<{
    scanned: number;
    matched: number;
    queued: number;
  }>({ scanned: 0, matched: 0, queued: 0 });

  // Backblaze B2 storage sync state
  const b2StopRef = useRef(false);
  const [b2UploadImages, setB2UploadImages] = useState(true);
  const [b2SyncDb, setB2SyncDb] = useState(true);
  const [b2TestResult, setB2TestResult] = useState<BackblazeB2ConnectionTestResult | null>(null);
  const [b2LastSummary, setB2LastSummary] = useState<BackblazeRiveStreamSyncSummary | null>(null);
  const [b2ContinuousActive, setB2ContinuousActive] = useState(false);
  const [b2ContinuousTotals, setB2ContinuousTotals] = useState({
    movies: 0,
    series: 0,
    metadataFiles: 0,
    images: 0,
    processed: 0,
    totalAvailable: 0,
  });

  useEffect(() => {
    return () => {
      autoRunStopRef.current = true;
      b2StopRef.current = true;
    };
  }, []);

  useEffect(() => {
    const cfg = dashboard.data?.config;
    if (!cfg) return;
    setEnabled(cfg.enabled);
    setDefaultMode(cfg.defaultMode);
    setMovieEnabled(cfg.movieEnabled);
    setTvEnabled(cfg.tvEnabled);
  }, [dashboard.data?.config]);

  const saveMutation = useMutation({
    mutationFn: () =>
      saveConfig({
        data: {
          enabled,
          defaultMode,
          movieEnabled,
          tvEnabled,
        },
      }),
    onSuccess: (updated) => {
      toast.success(
        updated.enabled
          ? `RiveStream enabled (default: ${updated.defaultMode})`
          : "RiveStream provider disabled",
      );
      void queryClient.invalidateQueries({ queryKey: ["admin-rivestream-dashboard"] });
      void queryClient.invalidateQueries({ queryKey: ["rivestream-config"] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Failed to save RiveStream settings.");
    },
  });

  const testMutation = useMutation({
    mutationFn: async () => {
      const parsedId = Number(testTmdbId.trim());
      if (!Number.isInteger(parsedId) || parsedId <= 0) {
        throw new Error("Enter a valid positive numeric TMDB ID.");
      }
      const parsedSeason = testType === "tv" ? Number(testSeason.trim()) : undefined;
      const parsedEpisode = testType === "tv" ? Number(testEpisode.trim()) : undefined;
      if (
        testType === "tv" &&
        (!Number.isInteger(parsedSeason) ||
          (parsedSeason ?? 0) <= 0 ||
          !Number.isInteger(parsedEpisode) ||
          (parsedEpisode ?? 0) <= 0)
      ) {
        throw new Error("TV tests require positive integer season and episode numbers.");
      }
      return runTest({
        data: {
          type: testType,
          tmdbId: parsedId,
          mode: testMode,
          ...(testType === "tv" ? { season: parsedSeason, episode: parsedEpisode } : {}),
        },
      });
    },
    onSuccess: (res) => {
      setTestResult(res);
      if (res.success) {
        toast.success(`Resolved ${res.type.toUpperCase()} embed URL (${res.mode})`);
      } else {
        toast.error(res.error);
      }
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Integration test failed.");
    },
  });

  const batchMatchMutation = useMutation({
    mutationFn: (mediaType: RiveStreamContentType) =>
      runBatchMatch({ data: { mediaType, limit: 20 } }),
    onSuccess: (summary, mediaType) => {
      toast.success(
        `${mediaType === "tv" ? "Series" : "Movies"} scanned: ${summary.scanned} · Auto-matched: ${summary.autoMatched} · Queued for review: ${summary.queuedForReview}`,
      );
      void queryClient.invalidateQueries({ queryKey: ["admin-rivestream-dashboard"] });
      void queryClient.invalidateQueries({ queryKey: ["rivestream-catalog"] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "TMDB batch matching failed.");
    },
  });

  const importCatalogMutation = useMutation({
    mutationFn: () => importCatalog({ data: { includeMovies: true, includeSeries: true } }),
    onSuccess: (summary) => {
      toast.success(
        `Imported ${summary.importedMovies} movies & ${summary.importedSeries} TV series (linked/updated ${summary.updatedMovies + summary.updatedSeries}). Zero Bunny Stream uploads triggered.`,
      );
      void queryClient.invalidateQueries({ queryKey: ["admin-rivestream-dashboard"] });
      void queryClient.invalidateQueries({ queryKey: ["rivestream-catalog"] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Failed to import movies & TV series.");
    },
  });

  const testBackblazeMutation = useMutation({
    mutationFn: () => testBackblaze(),
    onSuccess: (res) => {
      setB2TestResult(res);
      if (res.ok) {
        toast.success(
          `Connected to Backblaze B2 bucket "${res.bucketName}" (${res.latencyMs}ms)`,
        );
      } else {
        toast.error(res.error || "Backblaze B2 connection test failed.");
      }
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Backblaze B2 test failed.");
    },
  });

  const syncBackblazeBatchMutation = useMutation({
    mutationFn: (opts?: { offset?: number; maxItems?: number }) =>
      syncBackblaze({
        data: {
          includeMovies: true,
          includeSeries: true,
          maxItems: opts?.maxItems ?? 25,
          offset: opts?.offset ?? 0,
          uploadImages: b2UploadImages,
          syncToDatabase: b2SyncDb,
        },
      }),
    onSuccess: (summary) => {
      setB2LastSummary(summary);
      toast.success(
        `Synced ${summary.moviesSynced} movies & ${summary.seriesSynced} TV shows (${summary.metadataFilesUploaded} JSON metadata files, ${summary.imagesUploaded} images) to Backblaze B2.`,
      );
      void queryClient.invalidateQueries({ queryKey: ["admin-rivestream-dashboard"] });
      void queryClient.invalidateQueries({ queryKey: ["rivestream-catalog"] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Backblaze B2 sync failed.");
    },
  });

  async function startContinuousBackblazeSync() {
    if (b2ContinuousActive) return;
    b2StopRef.current = false;
    setB2ContinuousActive(true);
    let offset = 0;
    let movies = 0;
    let series = 0;
    let metadataFiles = 0;
    let images = 0;
    let processed = 0;
    let totalAvailable = 0;

    setB2ContinuousTotals({
      movies: 0,
      series: 0,
      metadataFiles: 0,
      images: 0,
      processed: 0,
      totalAvailable: 0,
    });

    try {
      for (let round = 0; round < 20; round += 1) {
        if (b2StopRef.current) break;
        const summary = await syncBackblaze({
          data: {
            includeMovies: true,
            includeSeries: true,
            maxItems: 25,
            offset,
            uploadImages: b2UploadImages,
            syncToDatabase: b2SyncDb,
          },
        });
        setB2LastSummary(summary);
        movies += summary.moviesSynced;
        series += summary.seriesSynced;
        metadataFiles += summary.metadataFilesUploaded;
        images += summary.imagesUploaded;
        processed += summary.batchProcessed;
        totalAvailable = summary.totalAvailable;
        setB2ContinuousTotals({
          movies,
          series,
          metadataFiles,
          images,
          processed,
          totalAvailable,
        });
        void queryClient.invalidateQueries({ queryKey: ["admin-rivestream-dashboard"] });
        void queryClient.invalidateQueries({ queryKey: ["rivestream-catalog"] });
        if (!summary.hasMore || summary.batchProcessed === 0) break;
        offset = summary.nextOffset;
      }
      toast.success(
        `Backblaze B2 sync complete: ${movies} movies & ${series} TV shows (${metadataFiles} metadata files, ${images} images).`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Backblaze B2 sync interrupted.");
    } finally {
      setB2ContinuousActive(false);
    }
  }

  async function startContinuousAutoMatch(mediaType: RiveStreamContentType) {
    if (autoRunActive) return;
    autoRunStopRef.current = false;
    setAutoRunActive(mediaType);
    setAutoRunProgress({ scanned: 0, matched: 0, queued: 0 });
    let offset = 0;
    let totalScanned = 0;
    let totalMatched = 0;
    let totalQueued = 0;

    try {
      // Run up to 25 consecutive batches of 20 (500 records per run) cleanly without timing out
      for (let round = 0; round < 25; round += 1) {
        if (autoRunStopRef.current) break;
        const summary = await runBatchMatch({
          data: { mediaType, limit: 20, offset },
        });
        totalScanned += summary.scanned;
        totalMatched += summary.autoMatched;
        totalQueued += summary.queuedForReview;
        setAutoRunProgress({
          scanned: totalScanned,
          matched: totalMatched,
          queued: totalQueued,
        });
        void queryClient.invalidateQueries({ queryKey: ["admin-rivestream-dashboard"] });

        if (summary.scanned === 0) break;
        // Advance past unmatched rows that remain tmdb_id IS NULL
        offset += summary.unmatched;
      }
      toast.success(
        `Continuous ${mediaType === "tv" ? "TV series" : "movie"} matching finished: ${totalMatched} auto-matched, ${totalQueued} queued for review (${totalScanned} scanned).`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Continuous matching interrupted.");
    } finally {
      setAutoRunActive(null);
      void queryClient.invalidateQueries({ queryKey: ["admin-rivestream-dashboard"] });
      void queryClient.invalidateQueries({ queryKey: ["rivestream-catalog"] });
    }
  }

  const reviewMutation = useMutation({
    mutationFn: (payload: { reviewId: string; action: "approve" | "reject"; tmdbId?: number }) =>
      resolveReview({ data: payload }),
    onSuccess: (res, vars) => {
      if (res.ok) {
        toast.success(vars.action === "approve" ? "TMDB ID approved and saved" : "Match rejected");
        void queryClient.invalidateQueries({ queryKey: ["admin-rivestream-dashboard"] });
      } else {
        toast.error(res.error || "Could not process review.");
      }
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Review update failed.");
    },
  });

  const searchCatalogMutation = useMutation({
    mutationFn: () =>
      searchCatalog({
        data: {
          mediaType: catalogType,
          query: catalogQuery,
          onlyMissing,
        },
      }),
    onSuccess: (rows) => {
      setCatalogResults(rows);
    },
    onError: () => {
      toast.error("Failed to search catalog.");
    },
  });

  const manualAssignMutation = useMutation({
    mutationFn: (payload: {
      mediaType: RiveStreamContentType;
      recordId: string;
      tmdbId: number;
      allowOverwrite: boolean;
    }) => assignManual({ data: payload }),
    onSuccess: (res) => {
      if (res.ok) {
        toast.success(`Saved TMDB ID ${res.tmdbId}`);
        void queryClient.invalidateQueries({ queryKey: ["admin-rivestream-dashboard"] });
        void searchCatalogMutation.mutate();
      } else {
        toast.error(res.error);
      }
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Failed to save TMDB ID.");
    },
  });

  const stats = dashboard.data?.stats;
  const reviews = dashboard.data?.pendingReviews ?? [];
  const displayedCatalogRows =
    catalogResults.length > 0
      ? catalogResults
      : catalogType === "tv"
        ? dashboard.data?.unmatchedSeries ?? []
        : dashboard.data?.unmatchedMovies ?? [];

  const testEmbedValid = Boolean(
    testResult?.success &&
      isAllowedRiveStreamClientUrl(
        testResult.embedUrl,
        dashboard.data?.config.baseUrl ?? "https://www.rivestream.app",
      ),
  );

  return (
    <div className="mx-auto max-w-6xl space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <Tv className="size-6 text-primary" />
            <h1 className="font-display text-2xl tracking-wide sm:text-3xl">
              RiveStream Playback Provider
            </h1>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage RiveStream as an additional playback source alongside Bunny Stream, YoCinema, and
            MunoWatch. Existing providers and subscriptions stay untouched.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={dashboard.isFetching}
          onClick={() => void dashboard.refetch()}
        >
          <RefreshCw className={`mr-1.5 size-4 ${dashboard.isFetching ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </div>

      {/* Summary metrics */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Provider Status</CardDescription>
            <CardTitle className="flex items-center gap-2 text-lg">
              <Badge variant={dashboard.data?.config.enabled ? "default" : "secondary"}>
                {dashboard.data?.config.enabled ? "Enabled" : "Disabled"}
              </Badge>
              <span className="text-xs font-normal text-muted-foreground">
                Default: {dashboard.data?.config.defaultMode ?? "standard"}
              </span>
            </CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Movies with TMDB ID</CardDescription>
            <CardTitle className="text-2xl">
              {stats?.moviesWithTmdb ?? 0}{" "}
              <span className="text-sm font-normal text-muted-foreground">
                / {stats?.moviesTotal ?? 0}
              </span>
            </CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>TV Series with TMDB ID</CardDescription>
            <CardTitle className="text-2xl">
              {stats?.seriesWithTmdb ?? 0}{" "}
              <span className="text-sm font-normal text-muted-foreground">
                / {stats?.seriesTotal ?? 0}
              </span>
            </CardTitle>
          </CardHeader>
        </Card>
        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Pending TMDB Reviews</CardDescription>
            <CardTitle className="text-2xl">{stats?.pendingReviews ?? 0}</CardTitle>
          </CardHeader>
        </Card>
      </div>

      {/* 1. Provider Settings */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <ShieldCheck className="size-5 text-primary" />
            Provider Configuration
          </CardTitle>
          <CardDescription>
            Stored in <code className="text-foreground">public.playback_provider_settings</code>{" "}
            with admin-only write access. All playback requests verify MovieStream auth and
            subscription limits on the backend.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid gap-5 md:grid-cols-2">
            <div className="flex items-center justify-between rounded-lg border border-border p-4">
              <div className="space-y-0.5 pr-4">
                <Label htmlFor="rs-enabled" className="text-sm font-medium">
                  Enable RiveStream Provider
                </Label>
                <p className="text-xs text-muted-foreground">
                  Show RiveStream in the watch page source selector when a title has a verified TMDB
                  ID.
                </p>
              </div>
              <Switch id="rs-enabled" checked={enabled} onCheckedChange={setEnabled} />
            </div>

            <div className="space-y-2 rounded-lg border border-border p-4">
              <Label htmlFor="rs-default-mode" className="text-sm font-medium">
                Default Playback Mode
              </Label>
              <Select
                value={defaultMode}
                onValueChange={(val) => setDefaultMode(val as RiveStreamPlaybackMode)}
              >
                <SelectTrigger id="rs-default-mode">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="standard">Standard (/embed)</SelectItem>
                  <SelectItem value="aggregator">Aggregator (/embed/agg)</SelectItem>
                  <SelectItem value="torrent">Torrent (/embed/torrent)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-center justify-between rounded-lg border border-border p-4">
              <div className="space-y-0.5 pr-4">
                <Label htmlFor="rs-movies" className="text-sm font-medium">
                  Enable Movie Playback
                </Label>
                <p className="text-xs text-muted-foreground">
                  Allow RiveStream playback options on MovieStream movie pages.
                </p>
              </div>
              <Switch
                id="rs-movies"
                checked={movieEnabled}
                onCheckedChange={setMovieEnabled}
              />
            </div>

            <div className="flex items-center justify-between rounded-lg border border-border p-4">
              <div className="space-y-0.5 pr-4">
                <Label htmlFor="rs-tv" className="text-sm font-medium">
                  Enable TV Show Playback
                </Label>
                <p className="text-xs text-muted-foreground">
                  Allow RiveStream playback on TV episode pages using the TMDB series ID, season,
                  and episode.
                </p>
              </div>
              <Switch id="rs-tv" checked={tvEnabled} onCheckedChange={setTvEnabled} />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            <p className="text-xs text-muted-foreground">
              Allowed embed origin:{" "}
              <code className="text-foreground">
                {dashboard.data?.config.baseUrl ?? "https://www.rivestream.app"}
              </code>{" "}
              · Third-party RiveStream downloads remain disabled unless rights &amp; terms permit.
            </p>
            <Button
              disabled={saveMutation.isPending}
              onClick={() => saveMutation.mutate()}
            >
              <Save className="mr-1.5 size-4" />
              {saveMutation.isPending ? "Saving…" : "Save Configuration"}
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* 2. Live Integration Tester */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <FlaskConical className="size-5 text-primary" />
            Test RiveStream Integration
          </CardTitle>
          <CardDescription>
            Verify backend URL validation, structured JSON responses, and responsive iframe
            embedding across Standard, Aggregator, and Torrent modes.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                setTestType("movie");
                setTestTmdbId("533535");
                setTestMode("standard");
              }}
            >
              <Film className="mr-1.5 size-3.5" />
              Preset: Movie TMDB 533535
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                setTestType("tv");
                setTestTmdbId("1396");
                setTestSeason("1");
                setTestEpisode("1");
                setTestMode("standard");
              }}
            >
              <Tv className="mr-1.5 size-3.5" />
              Preset: TV TMDB 1396 (S1 E1)
            </Button>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="space-y-1.5">
              <Label>Type</Label>
              <Select
                value={testType}
                onValueChange={(v) => setTestType(v as RiveStreamContentType)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="movie">Movie</SelectItem>
                  <SelectItem value="tv">TV Show</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>TMDB ID</Label>
              <Input
                value={testTmdbId}
                onChange={(e) => setTestTmdbId(e.target.value)}
                placeholder="533535"
              />
            </div>
            <div className="space-y-1.5">
              <Label>Playback Mode</Label>
              <Select
                value={testMode}
                onValueChange={(v) => setTestMode(v as RiveStreamPlaybackMode)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="standard">Standard</SelectItem>
                  <SelectItem value="aggregator">Aggregator</SelectItem>
                  <SelectItem value="torrent">Torrent</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {testType === "tv" && (
              <>
                <div className="space-y-1.5">
                  <Label>Season</Label>
                  <Input
                    value={testSeason}
                    onChange={(e) => setTestSeason(e.target.value)}
                    placeholder="1"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Episode</Label>
                  <Input
                    value={testEpisode}
                    onChange={(e) => setTestEpisode(e.target.value)}
                    placeholder="1"
                  />
                </div>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <Button disabled={testMutation.isPending} onClick={() => testMutation.mutate()}>
              <FlaskConical className="mr-1.5 size-4" />
              {testMutation.isPending ? "Testing…" : "Run Backend Test"}
            </Button>
            {testEmbedValid && (
              <Button
                type="button"
                variant="outline"
                onClick={() => setShowLivePreview((prev) => !prev)}
              >
                {showLivePreview ? "Hide Iframe Preview" : "Load Iframe Preview"}
              </Button>
            )}
          </div>

          {testResult && (
            <div className="space-y-3 rounded-lg border border-border bg-muted/30 p-3">
              <p className="text-xs font-medium text-muted-foreground">
                Structured Backend Response
              </p>
              <pre className="overflow-x-auto rounded bg-black/70 p-3 text-xs text-emerald-300">
                {JSON.stringify(testResult, null, 2)}
              </pre>
              {showLivePreview && testEmbedValid && testResult.success && (
                <div className="aspect-video w-full overflow-hidden rounded-lg border border-border bg-black">
                  <iframe
                    src={testResult.embedUrl}
                    title="RiveStream Admin Test Embed"
                    allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
                    allowFullScreen
                    referrerPolicy="strict-origin-when-cross-origin"
                    className="h-full w-full border-0"
                  />
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* 2b. Backblaze B2 Storage Archive & Sync */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <HardDrive className="size-5 text-primary" />
            Backblaze B2 Storage Bucket Sync
          </CardTitle>
          <CardDescription>
            Fetches RiveStream movies and TV shows with all attached data (descriptions, genres,
            ratings, cast, directors, trailers, TV seasons &amp; episodes, plus official posters and
            backdrops) directly into your Backblaze B2 bucket. Zero Bunny Stream uploads.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {(() => {
            const b2 = dashboard.data?.backblazeStatus;
            return (
              <div className="space-y-3 rounded-lg border border-border p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
                      <span>Bucket Connection:</span>
                      <Badge variant={b2?.configured ? "default" : "secondary"}>
                        {b2?.configured ? "Server Env Configured" : "Awaiting Backblaze Values"}
                      </Badge>
                      {b2?.bucketName && (
                        <code className="rounded bg-muted px-2 py-0.5 text-xs">
                          {b2.bucketName}
                        </code>
                      )}
                      {b2?.endpointHost && (
                        <span className="text-xs text-muted-foreground">{b2.endpointHost}</span>
                      )}
                      {b2?.configured && (
                        <Badge variant="outline" className="text-[11px]">
                          {b2.transport === "native-b2" ? "Native B2 API" : "S3-Compatible API"}
                        </Badge>
                      )}
                    </div>
                    {b2?.credentialWarning && (
                      <p className="text-xs font-medium text-amber-400">
                        {b2.credentialWarning}
                      </p>
                    )}
                    {b2?.configured ? (
                      <p className="text-xs text-muted-foreground">
                        Objects stored under{" "}
                        <code className="text-foreground">
                          {b2.prefix}/movies/&lt;tmdbId&gt;/
                        </code>
                        ,{" "}
                        <code className="text-foreground">
                          {b2.prefix}/tv/&lt;tmdbId&gt;/
                        </code>{" "}
                        and{" "}
                        <code className="text-foreground">
                          {b2.prefix}/catalog/index.json
                        </code>
                        .
                      </p>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        Set server environment variables{" "}
                        <code className="text-foreground">B2_KEY_ID</code>,{" "}
                        <code className="text-foreground">B2_APPLICATION_KEY</code>,{" "}
                        <code className="text-foreground">B2_BUCKET_NAME</code> (and optionally{" "}
                        <code className="text-foreground">B2_ENDPOINT</code> /{" "}
                        <code className="text-foreground">B2_PUBLIC_URL</code>) in Secrets to
                        enable syncing.
                      </p>
                    )}
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={testBackblazeMutation.isPending || b2ContinuousActive}
                    onClick={() => testBackblazeMutation.mutate()}
                  >
                    <Database className="mr-1.5 size-4" />
                    {testBackblazeMutation.isPending ? "Testing…" : "Test Bucket Connection"}
                  </Button>
                </div>

                <div className="flex flex-wrap items-center gap-6 border-t border-border pt-3 text-xs">
                  <label className="flex items-center gap-2 text-muted-foreground">
                    <Switch checked={b2UploadImages} onCheckedChange={setB2UploadImages} />
                    Upload Posters &amp; Backdrops to Backblaze B2
                  </label>
                  <label className="flex items-center gap-2 text-muted-foreground">
                    <Switch checked={b2SyncDb} onCheckedChange={setB2SyncDb} />
                    Also Publish to MovieStream RiveStream Tab (No Bunny)
                  </label>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      disabled={
                        !b2?.configured ||
                        syncBackblazeBatchMutation.isPending ||
                        b2ContinuousActive
                      }
                      onClick={() => syncBackblazeBatchMutation.mutate({ offset: 0, maxItems: 25 })}
                    >
                      <CloudUpload className="mr-1.5 size-4" />
                      {syncBackblazeBatchMutation.isPending
                        ? "Syncing Batch…"
                        : "Fetch & Sync Batch (25 Titles)"}
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled={
                        !b2?.configured ||
                        syncBackblazeBatchMutation.isPending ||
                        b2ContinuousActive
                      }
                      onClick={() => void startContinuousBackblazeSync()}
                    >
                      <CloudUpload className="mr-1.5 size-4" />
                      Continuous Full Sync to Backblaze B2
                    </Button>
                  </div>

                  {b2ContinuousActive && (
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <span>
                        Synced{" "}
                        <strong className="text-foreground">
                          {b2ContinuousTotals.processed}
                          {b2ContinuousTotals.totalAvailable > 0
                            ? ` / ${b2ContinuousTotals.totalAvailable}`
                            : ""}
                        </strong>{" "}
                        · Movies{" "}
                        <strong className="text-emerald-400">{b2ContinuousTotals.movies}</strong> ·
                        TV <strong className="text-emerald-400">{b2ContinuousTotals.series}</strong>{" "}
                        · Images <strong className="text-sky-400">{b2ContinuousTotals.images}</strong>
                      </span>
                      <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        onClick={() => {
                          b2StopRef.current = true;
                        }}
                      >
                        <Square className="mr-1 size-3 fill-current" />
                        Stop
                      </Button>
                    </div>
                  )}
                </div>

                {b2TestResult && (
                  <div className="rounded-md border border-border bg-muted/30 p-3 text-xs">
                    <p className="font-medium">
                      {b2TestResult.ok ? (
                        <span className="text-emerald-400">
                          Bucket verified ({b2TestResult.bucketName} · {b2TestResult.region} ·{" "}
                          {b2TestResult.latencyMs}ms · {b2TestResult.objectCountSample} sample
                          objects)
                        </span>
                      ) : (
                        <span className="text-destructive">
                          Connection failed: {b2TestResult.error}
                        </span>
                      )}
                    </p>
                    {b2TestResult.sampleKeys.length > 0 && (
                      <p className="mt-1 truncate text-muted-foreground">
                        Sample keys: {b2TestResult.sampleKeys.slice(0, 4).join(", ")}
                      </p>
                    )}
                  </div>
                )}

                {b2LastSummary && (
                  <div className="rounded-md border border-border bg-muted/30 p-3 text-xs space-y-1">
                    <p className="font-medium text-emerald-400">
                      Last Backblaze B2 Sync: {b2LastSummary.moviesSynced} movies &amp;{" "}
                      {b2LastSummary.seriesSynced} TV shows archived ({b2LastSummary.metadataFilesUploaded}{" "}
                      metadata JSONs · {b2LastSummary.imagesUploaded} images uploaded ·{" "}
                      {b2LastSummary.imagesSkippedExisting} images already cached ·{" "}
                      {b2LastSummary.totalIndexedInBucket} total indexed in{" "}
                      <code>{b2LastSummary.indexKey}</code>)
                    </p>
                    <p className="text-muted-foreground">
                      MovieStream catalog synced: +{b2LastSummary.dbImported} imported ·{" "}
                      {b2LastSummary.dbUpdated} updated · Bunny Stream uploads: 0
                    </p>
                  </div>
                )}
              </div>
            );
          })()}
        </CardContent>
      </Card>

      {/* 3. Safe TMDB Matching & Manual Review */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg">
            <Sparkles className="size-5 text-primary" />
            Safe TMDB ID Matching &amp; Manual Review
          </CardTitle>
          <CardDescription>
            Matches movies and TV series missing a <code className="text-foreground">tmdb_id</code>{" "}
            by title, release year, and content type. Existing TMDB IDs and metadata are never
            overwritten; ambiguous matches are held below for manual approval.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <div className="space-y-4 rounded-lg border border-border p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <p className="text-sm font-medium">
                  TMDB Resolver Status:{" "}
                  <Badge variant="default">
                    {dashboard.data?.tmdbLookupSource === "tmdb-api"
                      ? "Connected (TMDB API)"
                      : "Ready (Built-in Public Catalog)"}
                  </Badge>
                </p>
                <p className="text-xs text-muted-foreground">
                  Fetch popular Movies &amp; TV Series with official posters and verified TMDB IDs
                  directly into MovieStream&apos;s database, or auto-match existing titles below.
                  Nothing is uploaded or stored in Bunny Stream.
                </p>
              </div>
              <Button
                variant="default"
                size="sm"
                disabled={importCatalogMutation.isPending || Boolean(autoRunActive)}
                onClick={() => importCatalogMutation.mutate()}
              >
                <DownloadCloud className="mr-1.5 size-4" />
                {importCatalogMutation.isPending
                  ? "Fetching & Importing…"
                  : "Fetch & Import Movies & TV (No Bunny)"}
              </Button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={batchMatchMutation.isPending || Boolean(autoRunActive)}
                  onClick={() => batchMatchMutation.mutate("movie")}
                >
                  Auto-Match Movies (20)
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={batchMatchMutation.isPending || Boolean(autoRunActive)}
                  onClick={() => batchMatchMutation.mutate("tv")}
                >
                  Auto-Match TV Series (20)
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={batchMatchMutation.isPending || Boolean(autoRunActive)}
                  onClick={() => void startContinuousAutoMatch("movie")}
                >
                  Continuous Match Movies
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={batchMatchMutation.isPending || Boolean(autoRunActive)}
                  onClick={() => void startContinuousAutoMatch("tv")}
                >
                  Continuous Match TV Series
                </Button>
              </div>
              {autoRunActive && (
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span>
                    Matching {autoRunActive === "tv" ? "TV series" : "movies"}: scanned{" "}
                    <strong className="text-foreground">{autoRunProgress.scanned}</strong> · matched{" "}
                    <strong className="text-emerald-400">{autoRunProgress.matched}</strong> · review{" "}
                    <strong className="text-amber-400">{autoRunProgress.queued}</strong>
                  </span>
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={() => {
                      autoRunStopRef.current = true;
                    }}
                  >
                    <Square className="mr-1 size-3 fill-current" />
                    Stop
                  </Button>
                </div>
              )}
            </div>
          </div>

          {/* Pending ambiguous match reviews */}
          {reviews.length > 0 && (
            <div className="space-y-3">
              <h3 className="text-sm font-semibold">
                Ambiguous Matches Pending Review ({reviews.length})
              </h3>
              <div className="space-y-3">
                {reviews.map((rev) => (
                  <div
                    key={rev.id}
                    className="space-y-2.5 rounded-lg border border-border bg-muted/20 p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold">
                          {rev.recordTitle}{" "}
                          {rev.recordYear ? (
                            <span className="font-normal text-muted-foreground">
                              ({rev.recordYear})
                            </span>
                          ) : null}
                        </p>
                        <p className="text-xs text-muted-foreground uppercase">
                          {rev.mediaType === "tv" ? "TV Series" : "Movie"}
                        </p>
                      </div>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={reviewMutation.isPending}
                        onClick={() =>
                          reviewMutation.mutate({ reviewId: rev.id, action: "reject" })
                        }
                      >
                        <XCircle className="mr-1 size-4" />
                        Reject
                      </Button>
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {rev.candidates.map((cand) => (
                        <div
                          key={cand.tmdbId}
                          className="flex items-start justify-between gap-3 rounded-md border border-border bg-background/70 p-2.5"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold">
                              {cand.title} {cand.year ? `(${cand.year})` : ""}
                            </p>
                            <p className="text-[11px] text-muted-foreground">
                              TMDB #{cand.tmdbId} · Confidence {Math.round(cand.score * 100)}%
                            </p>
                            {cand.overview && (
                              <p className="mt-1 line-clamp-2 text-[11px] text-muted-foreground">
                                {cand.overview}
                              </p>
                            )}
                          </div>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={reviewMutation.isPending}
                            onClick={() =>
                              reviewMutation.mutate({
                                reviewId: rev.id,
                                action: "approve",
                                tmdbId: cand.tmdbId,
                              })
                            }
                          >
                            <CheckCircle2 className="mr-1 size-3.5" />
                            Approve
                          </Button>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Manual TMDB ID Assignment */}
          <div className="space-y-3 border-t border-border pt-4">
            <h3 className="text-sm font-semibold">Manual TMDB ID Assignment</h3>
            <div className="flex flex-wrap items-center gap-2">
              <Select
                value={catalogType}
                onValueChange={(v) => {
                  setCatalogType(v as RiveStreamContentType);
                  setCatalogResults([]);
                }}
              >
                <SelectTrigger className="w-36">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="movie">Movies</SelectItem>
                  <SelectItem value="tv">TV Series</SelectItem>
                </SelectContent>
              </Select>
              <Input
                className="max-w-xs"
                value={catalogQuery}
                onChange={(e) => setCatalogQuery(e.target.value)}
                placeholder="Search title…"
              />
              <label className="flex items-center gap-2 text-xs text-muted-foreground">
                <Switch checked={onlyMissing} onCheckedChange={setOnlyMissing} />
                Missing TMDB only
              </label>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={searchCatalogMutation.isPending}
                onClick={() => searchCatalogMutation.mutate()}
              >
                <Search className="mr-1.5 size-3.5" />
                Search
              </Button>
            </div>

            {displayedCatalogRows.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No catalog records found matching the current filter.
              </p>
            ) : (
              <div className="divide-y divide-border rounded-lg border border-border">
                {displayedCatalogRows.slice(0, 12).map((row) => {
                  const val = manualTmdbInputs[row.id] ?? (row.tmdb_id ? String(row.tmdb_id) : "");
                  return (
                    <div
                      key={row.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{row.title}</p>
                        <p className="text-xs text-muted-foreground">
                          Year: {row.release_year || "—"} · Current TMDB:{" "}
                          {row.tmdb_id ? `#${row.tmdb_id}` : "Not set"}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <Input
                          className="h-8 w-32 text-xs"
                          placeholder="TMDB ID"
                          value={val}
                          onChange={(e) =>
                            setManualTmdbInputs((prev) => ({
                              ...prev,
                              [row.id]: e.target.value,
                            }))
                          }
                        />
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={manualAssignMutation.isPending}
                          onClick={() => {
                            const parsed = Number(val.trim());
                            if (!Number.isInteger(parsed) || parsed <= 0) {
                              toast.error("Enter a valid positive TMDB ID.");
                              return;
                            }
                            manualAssignMutation.mutate({
                              mediaType: catalogType,
                              recordId: row.id,
                              tmdbId: parsed,
                              allowOverwrite: Boolean(row.tmdb_id),
                            });
                          }}
                        >
                          Save ID
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

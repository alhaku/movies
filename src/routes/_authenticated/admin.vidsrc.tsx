import { useEffect, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  CheckCircle2,
  Database,
  DownloadCloud,
  ExternalLink,
  Film,
  FlaskConical,
  Globe,
  Info,
  ListVideo,
  RefreshCw,
  Save,
  ShieldCheck,
  Subtitles,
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
import { isAllowedVidSrcClientUrl } from "@/components/ms/RiveStreamEmbedPlayer";
import {
  fetchAdminVidSrcContentInfoFn,
  fetchAdminVidSrcIdListFn,
  fetchAdminVidSrcLatestFn,
  getAdminVidSrcDashboardFn,
  importAdminTmdbCatalogFn,
  importAdminVidSrcLatestFn,
  testAdminVidSrcIntegrationFn,
  updateAdminVidSrcConfigFn,
  type TmdbBulkImportSummary,
  type VidSrcAuthorizedPlaybackResult,
  type VidSrcCatalogImportSummary,
  type VidSrcContentInfoResult,
  type VidSrcContentType,
  type VidSrcFeedKind,
  type VidSrcIdListFile,
  type VidSrcIdListResult,
  type VidSrcLatestFeedError,
  type VidSrcLatestFeedResult,
  type VidSrcUrlFormat,
} from "@/lib/vidsrc.functions";

export const Route = createFileRoute("/_authenticated/admin/vidsrc")({
  head: () => ({
    meta: [{ title: "VidSrc Provider — Admin — MovieStream" }],
  }),
  component: AdminVidSrcPage,
});

function AdminVidSrcPage() {
  const queryClient = useQueryClient();
  const fetchDashboard = useServerFn(getAdminVidSrcDashboardFn);
  const saveConfig = useServerFn(updateAdminVidSrcConfigFn);
  const runTest = useServerFn(testAdminVidSrcIntegrationFn);
  const fetchInfo = useServerFn(fetchAdminVidSrcContentInfoFn);
  const fetchLatest = useServerFn(fetchAdminVidSrcLatestFn);
  const importLatest = useServerFn(importAdminVidSrcLatestFn);
  const importAllTmdb = useServerFn(importAdminTmdbCatalogFn);
  const fetchIdList = useServerFn(fetchAdminVidSrcIdListFn);

  const dashboard = useQuery({
    queryKey: ["admin-vidsrc-dashboard"],
    queryFn: () => fetchDashboard(),
    staleTime: 15_000,
    refetchOnWindowFocus: false,
  });

  // Provider & Custom Domain config
  const [enabled, setEnabled] = useState(true);
  const [movieEnabled, setMovieEnabled] = useState(true);
  const [tvEnabled, setTvEnabled] = useState(true);
  const [downloadsEnabled, setDownloadsEnabled] = useState(true);
  const [baseUrlInput, setBaseUrlInput] = useState("https://vidsrc.sh");

  // Live embed & Content Info tester
  const [testType, setTestType] = useState<VidSrcContentType>("movie");
  const [testMediaId, setTestMediaId] = useState("tt1300854");
  const [testSeason, setTestSeason] = useState("");
  const [testEpisode, setTestEpisode] = useState("");
  const [testFormat, setTestFormat] = useState<VidSrcUrlFormat>("path");
  const [testAutoplay, setTestAutoplay] = useState(false);
  const [testAutonext, setTestAutonext] = useState(false);
  const [testStartAt, setTestStartAt] = useState("");
  const [testDsLang, setTestDsLang] = useState("en");
  const [subUrl, setSubUrl] = useState("");
  const [subLabel, setSubLabel] = useState("English");
  const [subLang, setSubLang] = useState("en");
  const [testResult, setTestResult] = useState<VidSrcAuthorizedPlaybackResult | null>(null);
  const [infoResult, setInfoResult] = useState<VidSrcContentInfoResult | null>(null);
  const [showLivePreview, setShowLivePreview] = useState(false);

  // Latest Content Lists browser
  const [feedKind, setFeedKind] = useState<VidSrcFeedKind>("movie");
  const [feedPage, setFeedPage] = useState("1");
  const [feedData, setFeedData] = useState<VidSrcLatestFeedResult | VidSrcLatestFeedError | null>(
    null,
  );
  const [lastImport, setLastImport] = useState<VidSrcCatalogImportSummary | null>(null);
  const [lastBulkImport, setLastBulkImport] = useState<TmdbBulkImportSummary | null>(null);

  // Content ID Lists inspector (`/ids/*.txt`)
  const [idListFile, setIdListFile] = useState<VidSrcIdListFile>("movie_tmdb.txt");
  const [idListResult, setIdListResult] = useState<VidSrcIdListResult | null>(null);

  useEffect(() => {
    const cfg = dashboard.data?.config;
    if (!cfg) return;
    setEnabled(cfg.enabled);
    setMovieEnabled(cfg.movieEnabled);
    setTvEnabled(cfg.tvEnabled);
    setDownloadsEnabled(cfg.downloadsEnabled);
    setBaseUrlInput(cfg.baseUrl || "https://vidsrc.sh");
    setTestFormat(cfg.urlFormat ?? "path");
  }, [dashboard.data?.config]);

  const saveMutation = useMutation({
    mutationFn: () =>
      saveConfig({
        data: {
          enabled,
          movieEnabled,
          tvEnabled,
          downloadsEnabled,
          urlFormat: testFormat,
          baseUrl: baseUrlInput.trim() || "https://vidsrc.sh",
        },
      }),
    onSuccess: (updated) => {
      toast.success(
        updated.enabled
          ? `VidSrc saved (${updated.baseUrl}${updated.isCustomDomain ? " · Custom Domain" : ""})`
          : "VidSrc provider disabled",
      );
      void queryClient.invalidateQueries({ queryKey: ["admin-vidsrc-dashboard"] });
      void queryClient.invalidateQueries({ queryKey: ["vidsrc-config"] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Failed to save VidSrc configuration.");
    },
  });

  const saveUrlFormatMutation = useMutation({
    mutationFn: (nextFormat: VidSrcUrlFormat) =>
      saveConfig({
        data: {
          urlFormat: nextFormat,
        },
      }),
    onSuccess: (updated) => {
      setTestFormat(updated.urlFormat);
      toast.success(
        updated.urlFormat === "query"
          ? "Saved default URL Format: Query (?imdb= / ?tmdb=)"
          : "Saved default URL Format: Path (/embed/movie/id)",
      );
      void queryClient.invalidateQueries({ queryKey: ["admin-vidsrc-dashboard"] });
      void queryClient.invalidateQueries({ queryKey: ["vidsrc-config"] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Failed to save URL format.");
    },
  });

  const testMutation = useMutation({
    mutationFn: () => {
      const trimmedId = testMediaId.trim();
      const parsedSeason =
        testType === "tv" && testSeason.trim() ? Number(testSeason.trim()) : undefined;
      const parsedEpisode =
        testType === "tv" && testEpisode.trim() ? Number(testEpisode.trim()) : undefined;
      const parsedStartAt = testStartAt.trim() ? Number(testStartAt.trim()) : undefined;

      return runTest({
        data: {
          type: testType,
          id: trimmedId,
          format: testFormat,
          ...(parsedSeason ? { season: parsedSeason } : {}),
          ...(parsedEpisode ? { episode: parsedEpisode } : {}),
          ...(testAutoplay ? { autoplay: true } : {}),
          ...(testType === "tv" && testAutonext ? { autonext: true } : {}),
          ...(parsedStartAt && Number.isFinite(parsedStartAt) && parsedStartAt > 0
            ? { startAt: parsedStartAt }
            : {}),
          ...(testDsLang.trim() ? { dsLang: testDsLang.trim() } : {}),
          ...(subUrl.trim()
            ? {
                subUrl: subUrl.trim(),
                ...(subLabel.trim() ? { subLabel: subLabel.trim() } : {}),
                ...(subLang.trim() ? { subLang: subLang.trim() } : {}),
              }
            : {}),
        },
      });
    },
    onSuccess: (res) => {
      setTestResult(res);
      if (res.success) {
        toast.success("VidSrc embed URL validated and ready.");
      } else {
        toast.error(res.error);
      }
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Failed to test VidSrc integration.");
    },
  });

  const infoMutation = useMutation({
    mutationFn: () => {
      const trimmedId = testMediaId.trim();
      const parsedSeason =
        testType === "tv" && testSeason.trim() ? Number(testSeason.trim()) : undefined;
      const parsedEpisode =
        testType === "tv" && testEpisode.trim() ? Number(testEpisode.trim()) : undefined;

      return fetchInfo({
        data: {
          type: testType,
          id: trimmedId,
          ...(parsedSeason && parsedEpisode
            ? { season: parsedSeason, episode: parsedEpisode }
            : {}),
        },
      });
    },
    onSuccess: (res) => {
      setInfoResult(res);
      if (!res.success) {
        toast.error(res.error);
      } else if (!res.available) {
        toast.warning(res.message);
      } else {
        toast.success(`Available on VidSrc: ${res.title}${res.quality ? ` (${res.quality})` : ""}`);
      }
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Failed to query VidSrc content info.");
    },
  });

  const feedMutation = useMutation({
    mutationFn: () => {
      const pageNum = Math.max(1, Number(feedPage.trim()) || 1);
      return fetchLatest({
        data: {
          kind: feedKind,
          page: pageNum,
        },
      });
    },
    onSuccess: (res) => {
      setFeedData(res);
      if (res.success) {
        toast.success(`Loaded ${res.items.length} items from page ${res.page}.`);
      } else {
        toast.error(res.error);
      }
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Could not load VidSrc listing.");
    },
  });

  const importMutation = useMutation({
    mutationFn: () => {
      const pageNum = Math.max(1, Number(feedPage.trim()) || 1);
      const kind: "movie" | "tv" = feedKind === "tv" ? "tv" : "movie";
      return importLatest({
        data: {
          kind,
          page: pageNum,
          limit: 25,
        },
      });
    },
    onSuccess: (summary) => {
      setLastImport(summary);
      toast.success(
        `Imported ${summary.moviesImported + summary.seriesImported} new and updated ${summary.moviesUpdated + summary.seriesUpdated} titles (0 Bunny uploads).`,
      );
      void queryClient.invalidateQueries({ queryKey: ["admin-vidsrc-dashboard"] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Failed to import VidSrc listing.");
    },
  });

  const bulkTmdbImportMutation = useMutation({
    mutationFn: () =>
      importAllTmdb({
        data: {
          includeMovies: true,
          includeTv: true,
          pagesPerCategory: 2,
          includePopularGenres: true,
        },
      }),
    onSuccess: (summary) => {
      setLastBulkImport(summary);
      toast.success(
        `Bulk import finished: ${summary.moviesImported} new movies (${summary.moviesUpdated} updated) and ${summary.seriesImported} new TV shows (${summary.seriesUpdated} updated).`,
      );
      void queryClient.invalidateQueries({ queryKey: ["admin-vidsrc-dashboard"] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Bulk TMDB import failed.");
    },
  });

  const idListMutation = useMutation({
    mutationFn: () =>
      fetchIdList({
        data: {
          file: idListFile,
          offset: 0,
          limit: 60,
        },
      }),
    onSuccess: (res) => {
      setIdListResult(res);
      if (res.success) {
        toast.success(`${res.file}: ${res.totalCount.toLocaleString()} total IDs available.`);
      } else {
        toast.error(res.error);
      }
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Failed to load VidSrc ID list.");
    },
  });

  const stats = dashboard.data?.stats;
  const cfg = dashboard.data?.config;
  const allowedOrigin = cfg?.baseUrl ?? "https://vidsrc.sh";
  const previewUrlValid =
    testResult?.success && isAllowedVidSrcClientUrl(testResult.embedUrl, allowedOrigin);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-3xl tracking-wide text-foreground">
              VidSrc Provider
            </h1>
            <Badge variant={enabled ? "default" : "secondary"}>
              {enabled ? "Enabled" : "Disabled"}
            </Badge>
            {cfg?.isCustomDomain && (
              <Badge variant="outline" className="border-emerald-500/40 text-emerald-400">
                Custom Domain Active · Direct Autoplay
              </Badge>
            )}
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage VidSrc (<code className="text-xs">{allowedOrigin}</code>), custom domain player
            URLs, Player Events &amp; resume playback, Content Info lookups, and daily catalog
            feeds alongside Bunny Stream and RiveStream.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => void dashboard.refetch()}
          disabled={dashboard.isFetching}
        >
          <RefreshCw className={`size-4 ${dashboard.isFetching ? "animate-spin" : ""}`} />
          Refresh
        </Button>
      </div>

      {/* Coverage summary cards */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1.5">
              <Film className="size-4 text-primary" />
              Movies Ready for VidSrc
            </CardDescription>
            <CardTitle className="text-2xl">
              {stats ? `${stats.moviesWithTmdb} / ${stats.moviesTotal}` : "—"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-muted-foreground">
              Movies with TMDB IDs automatically expose VidSrc with resume &amp; progress sync.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1.5">
              <Tv className="size-4 text-primary" />
              Series Ready for VidSrc
            </CardDescription>
            <CardTitle className="text-2xl">
              {stats ? `${stats.seriesWithTmdb} / ${stats.seriesTotal}` : "—"}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-muted-foreground">
              Supports show picker, season, episode, <code className="text-[11px]">autonext=1</code>,
              and <code className="text-[11px]">PLAYER_EVENT</code> auto-advance.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1.5">
              <Subtitles className="size-4 text-primary" />
              Subtitles &amp; Remote Controls
            </CardDescription>
            <CardTitle className="text-2xl">VTT / SRT + API</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-muted-foreground">
              Supports <code className="text-[11px]">ds_lang</code>,{" "}
              <code className="text-[11px]">sub_url</code> (.vtt/.srt), and postMessage controls.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1.5">
              <Globe className="size-4 text-primary" />
              Active Player Origin
            </CardDescription>
            <CardTitle className="truncate text-lg">{allowedOrigin}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-xs text-muted-foreground">
              {cfg?.isCustomDomain
                ? "Custom domain enabled: direct autoplay, 50% fewer ads, no branding."
                : "Default mirror. Configure a custom domain below for no-click autoplay."}
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Provider & Custom Domain Configuration Card */}
        <Card>
          <CardHeader>
            <CardTitle>Provider &amp; Custom Domain Settings</CardTitle>
            <CardDescription>
              Saved in Supabase <code className="text-xs">playback_provider_settings</code>{" "}
              (provider_name = &apos;vidsrc&apos;).
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="flex items-center justify-between gap-4 rounded-lg border border-border/70 p-3.5">
              <div>
                <Label htmlFor="vidsrc-enabled" className="text-sm font-medium">
                  Enable VidSrc Provider
                </Label>
                <p className="text-xs text-muted-foreground">
                  Show VidSrc as a playback source alongside Bunny Stream and RiveStream.
                </p>
              </div>
              <Switch id="vidsrc-enabled" checked={enabled} onCheckedChange={setEnabled} />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex items-center justify-between gap-3 rounded-lg border border-border/70 p-3.5">
                <div>
                  <Label htmlFor="vidsrc-movie-enabled" className="text-sm font-medium">
                    Movie Playback
                  </Label>
                  <p className="text-xs text-muted-foreground">/embed/movie/{"{id}"}</p>
                </div>
                <Switch
                  id="vidsrc-movie-enabled"
                  checked={movieEnabled}
                  onCheckedChange={setMovieEnabled}
                />
              </div>

              <div className="flex items-center justify-between gap-3 rounded-lg border border-border/70 p-3.5">
                <div>
                  <Label htmlFor="vidsrc-tv-enabled" className="text-sm font-medium">
                    TV Show Playback
                  </Label>
                  <p className="text-xs text-muted-foreground">/embed/tv/{"{id}/{s}/{e}"}</p>
                </div>
                <Switch
                  id="vidsrc-tv-enabled"
                  checked={tvEnabled}
                  onCheckedChange={setTvEnabled}
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-4 rounded-lg border border-border/70 p-3.5">
              <div>
                <Label htmlFor="vidsrc-downloads-enabled" className="text-sm font-medium">
                  Movie Downloads (Premium Only)
                </Label>
                <p className="text-xs text-muted-foreground">
                  Allow active premium subscribers to download VidSrc movies directly to their device.
                </p>
              </div>
              <Switch
                id="vidsrc-downloads-enabled"
                checked={downloadsEnabled}
                onCheckedChange={setDownloadsEnabled}
              />
            </div>

            <div className="space-y-2 rounded-lg border border-border/70 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="vidsrc-base-url" className="text-sm font-medium">
                  VidSrc Mirror or Custom Domain (HTTPS)
                </Label>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  onClick={() => setBaseUrlInput("https://vidsrc.sh")}
                >
                  Reset to vidsrc.sh
                </Button>
              </div>
              <Input
                id="vidsrc-base-url"
                value={baseUrlInput}
                onChange={(e) => setBaseUrlInput(e.target.value)}
                placeholder="https://vidsrc.sh or https://player.yoursite.com"
              />
              <p className="text-xs text-muted-foreground">
                Point a Cloudflare-proxied CNAME to <code className="text-[11px]">vidsrc-ip.com</code>{" "}
                with SSL/TLS mode set to <strong>Flexible</strong> (never Full/Strict) to enable
                direct no-click <code className="text-[11px]">autoplay=1</code>, 50% fewer ads, and
                unbranded playback.
              </p>
            </div>

            <div className="rounded-lg border border-border/60 bg-muted/30 p-3 text-xs text-muted-foreground">
              <p className="flex items-center gap-1.5 font-medium text-foreground">
                <ShieldCheck className="size-3.5 text-primary" />
                Active MovieStream VidSrc API Routes
              </p>
              <ul className="mt-1.5 space-y-1 font-mono text-[11px]">
                <li>GET /api/vidsrc/config</li>
                <li>GET|POST /api/vidsrc/play?type=movie|tv&amp;id=...&amp;startAt=...&amp;ds_lang=en</li>
                <li>GET|POST /api/vidsrc/download?id=...&amp;title=... (Premium MP4)</li>
                <li>GET /api/vidsrc/info?type=movie|tv&amp;id=...</li>
                <li>GET /api/vidsrc/latest?kind=movie|tv|episode&amp;page=1</li>
              </ul>
            </div>

            <div className="flex items-center justify-between pt-2">
              <span className="text-xs text-muted-foreground">
                {cfg?.updatedAt ? `Updated ${new Date(cfg.updatedAt).toLocaleString()}` : "Not saved yet"}
              </span>
              <Button onClick={() => saveMutation.mutate()} disabled={saveMutation.isPending}>
                <Save className="size-4" />
                {saveMutation.isPending ? "Saving…" : "Save Configuration"}
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Live Embed, Query Params & Content Info Tester */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FlaskConical className="size-4 text-primary" />
              Embed, Parameters &amp; Content Info Tester
            </CardTitle>
            <CardDescription>
              Test Movie, TV Show, TV Season, TV Episode embeds, query params, custom subtitles, and{" "}
              <code className="text-xs">/info/*.json</code> availability checks.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setTestType("movie");
                  setTestMediaId("tt1300854");
                  setTestSeason("");
                  setTestEpisode("");
                }}
              >
                Iron Man 3 (tt1300854)
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setTestType("movie");
                  setTestMediaId("68721");
                  setTestSeason("");
                  setTestEpisode("");
                }}
              >
                Movie TMDB (68721)
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setTestType("tv");
                  setTestMediaId("1399");
                  setTestSeason("");
                  setTestEpisode("");
                }}
              >
                TV Picker (1399)
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setTestType("tv");
                  setTestMediaId("1399");
                  setTestSeason("1");
                  setTestEpisode("1");
                }}
              >
                TV Episode (1399 S1E1)
              </Button>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label>Content Type</Label>
                <Select
                  value={testType}
                  onValueChange={(v) => setTestType(v as VidSrcContentType)}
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
                <Label htmlFor="vidsrc-test-id">TMDB or IMDb ID</Label>
                <Input
                  id="vidsrc-test-id"
                  value={testMediaId}
                  onChange={(e) => setTestMediaId(e.target.value)}
                  placeholder="68721 or tt1300854"
                />
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <Label>URL Format</Label>
                  <span className="text-[11px] text-muted-foreground">
                    Saved: {(cfg?.urlFormat ?? "path") === "query" ? "Query" : "Path"}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Select
                    value={testFormat}
                    onValueChange={(v) => setTestFormat(v as VidSrcUrlFormat)}
                  >
                    <SelectTrigger className="min-w-0 flex-1">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="path">Path (/embed/movie/id)</SelectItem>
                      <SelectItem value="query">Query (?imdb= / ?tmdb=)</SelectItem>
                    </SelectContent>
                  </Select>
                  <Button
                    type="button"
                    size="sm"
                    variant={testFormat !== (cfg?.urlFormat ?? "path") ? "default" : "outline"}
                    disabled={saveUrlFormatMutation.isPending}
                    onClick={() => saveUrlFormatMutation.mutate(testFormat)}
                    data-testid="vidsrc-save-url-format-btn"
                    title="Save selected URL format as the default VidSrc embed format"
                    className="shrink-0"
                  >
                    <Save className="size-3.5" />
                    {saveUrlFormatMutation.isPending ? "Saving…" : "Save"}
                  </Button>
                </div>
              </div>
            </div>

            {testType === "tv" && (
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="vidsrc-test-season">Season (optional)</Label>
                  <Input
                    id="vidsrc-test-season"
                    type="number"
                    min={1}
                    max={200}
                    value={testSeason}
                    onChange={(e) => setTestSeason(e.target.value)}
                    placeholder="Omit for series picker"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="vidsrc-test-episode">Episode (optional)</Label>
                  <Input
                    id="vidsrc-test-episode"
                    type="number"
                    min={1}
                    max={5000}
                    value={testEpisode}
                    onChange={(e) => setTestEpisode(e.target.value)}
                    placeholder="e.g. 1"
                  />
                </div>
              </div>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="vidsrc-ds-lang">Default Subtitles (ds_lang)</Label>
                <Input
                  id="vidsrc-ds-lang"
                  value={testDsLang}
                  onChange={(e) => setTestDsLang(e.target.value)}
                  placeholder="en,fr,de (max 3)"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="vidsrc-start-at">Resume Timestamp (startAt sec)</Label>
                <Input
                  id="vidsrc-start-at"
                  type="number"
                  min={0}
                  max={86400}
                  value={testStartAt}
                  onChange={(e) => setTestStartAt(e.target.value)}
                  placeholder="e.g. 300"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs">
              <label className="inline-flex items-center gap-2">
                <Switch checked={testAutoplay} onCheckedChange={setTestAutoplay} />
                <span>autoplay=1</span>
              </label>
              {testType === "tv" && (
                <label className="inline-flex items-center gap-2">
                  <Switch checked={testAutonext} onCheckedChange={setTestAutonext} />
                  <span>autonext=1 (TV)</span>
                </label>
              )}
            </div>

            <div className="grid gap-2.5 rounded-lg border border-border/70 p-3 sm:grid-cols-4">
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor="vidsrc-sub-url" className="text-xs">
                  Custom Subtitle URL (sub_url .vtt/.srt)
                </Label>
                <Input
                  id="vidsrc-sub-url"
                  value={subUrl}
                  onChange={(e) => setSubUrl(e.target.value)}
                  placeholder="https://cdn.example.com/en.vtt"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="vidsrc-sub-label" className="text-xs">
                  sub_label
                </Label>
                <Input
                  id="vidsrc-sub-label"
                  value={subLabel}
                  onChange={(e) => setSubLabel(e.target.value)}
                  placeholder="English"
                />
              </div>
              <div className="space-y-1">
                <Label htmlFor="vidsrc-sub-lang" className="text-xs">
                  sub_lang
                </Label>
                <Input
                  id="vidsrc-sub-lang"
                  value={subLang}
                  onChange={(e) => setSubLang(e.target.value)}
                  placeholder="en"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={() => testMutation.mutate()} disabled={testMutation.isPending}>
                <FlaskConical className="size-4" />
                {testMutation.isPending ? "Validating…" : "Test Embed URL"}
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() => infoMutation.mutate()}
                disabled={infoMutation.isPending}
              >
                <Info className="size-4" />
                {infoMutation.isPending ? "Checking…" : "Check /info/*.json"}
              </Button>
              {previewUrlValid && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setShowLivePreview((prev) => !prev)}
                >
                  {showLivePreview ? "Hide Preview" : "Show Live Iframe"}
                </Button>
              )}
            </div>

            {testResult && (
              <div className="space-y-2 rounded-lg border border-border/70 bg-muted/40 p-3 text-xs">
                <div className="flex items-center gap-2 font-medium">
                  {testResult.success ? (
                    <>
                      <CheckCircle2 className="size-4 text-emerald-500" />
                      <span className="text-emerald-400">Validated Embed URL</span>
                    </>
                  ) : (
                    <>
                      <XCircle className="size-4 text-destructive" />
                      <span className="text-destructive">{testResult.code}</span>
                    </>
                  )}
                </div>
                {testResult.success ? (
                  <p className="break-all font-mono text-[11px] text-foreground">
                    {testResult.embedUrl}
                  </p>
                ) : (
                  <p className="text-muted-foreground">{testResult.error}</p>
                )}
              </div>
            )}

            {infoResult && (
              <div className="space-y-2 rounded-lg border border-border/70 bg-muted/30 p-3 text-xs">
                {!infoResult.success ? (
                  <p className="text-destructive">{infoResult.error}</p>
                ) : !infoResult.available ? (
                  <p className="text-amber-400">
                    HTTP 404 — {infoResult.message} ({infoResult.endpointUrl})
                  </p>
                ) : (
                  <div className="flex items-start gap-3">
                    {infoResult.poster && (
                      <img
                        src={infoResult.poster}
                        alt={infoResult.title}
                        className="h-20 w-14 shrink-0 rounded object-cover"
                      />
                    )}
                    <div className="min-w-0 space-y-1">
                      <p className="font-semibold text-foreground">
                        {infoResult.title} {infoResult.year ? `(${infoResult.year})` : ""}
                      </p>
                      <div className="flex flex-wrap gap-1.5 text-[11px] text-muted-foreground">
                        {infoResult.quality && <Badge variant="secondary">{infoResult.quality}</Badge>}
                        {infoResult.imdbRating && <span>IMDb {infoResult.imdbRating}</span>}
                        {infoResult.imdbId && <span>{infoResult.imdbId}</span>}
                        {infoResult.tmdbId && <span>TMDB {infoResult.tmdbId}</span>}
                        {infoResult.totalEpisodes ? (
                          <span>
                            {infoResult.seasons?.length ?? 0} seasons · {infoResult.totalEpisodes}{" "}
                            episodes
                          </span>
                        ) : null}
                      </div>
                      <p className="truncate font-mono text-[10px] text-muted-foreground">
                        {infoResult.endpointUrl}
                      </p>
                    </div>
                  </div>
                )}
              </div>
            )}

            {showLivePreview && previewUrlValid && testResult?.success && (
              <div className="overflow-hidden rounded-lg border border-border bg-black">
                <div className="aspect-video w-full">
                  <iframe
                    src={testResult.embedUrl}
                    title="VidSrc Admin Test Preview"
                    allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
                    allowFullScreen
                    referrerPolicy="strict-origin-when-cross-origin"
                    className="h-full w-full border-0"
                  />
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Latest Content Lists Browser & DB Importer */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ListVideo className="size-4 text-primary" />
            Latest Content Lists &amp; DB Importer
          </CardTitle>
          <CardDescription>
            Browse VidSrc&apos;s paginated JSON lists (<code className="text-xs">/movies/latest/page-N.json</code>,{" "}
            <code className="text-xs">/tvshows/latest/page-N.json</code>,{" "}
            <code className="text-xs">/episodes/latest/page-N.json</code> — 50 items/page) and
            import movies/TV shows into Supabase enriched via <code className="text-xs">/info/*.json</code>{" "}
            (zero Bunny Stream uploads).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label>Feed</Label>
              <Select value={feedKind} onValueChange={(v) => setFeedKind(v as VidSrcFeedKind)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="movie">Latest Movies (/movies/latest)</SelectItem>
                  <SelectItem value="tv">Latest TV Shows (/tvshows/latest)</SelectItem>
                  <SelectItem value="episode">Latest Episodes (/episodes/latest)</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="vidsrc-feed-page">Page Number</Label>
              <Input
                id="vidsrc-feed-page"
                type="number"
                min={1}
                max={50000}
                value={feedPage}
                onChange={(e) => setFeedPage(e.target.value)}
              />
            </div>

            <div className="flex items-end gap-2">
              <Button
                className="flex-1"
                onClick={() => feedMutation.mutate()}
                disabled={feedMutation.isPending}
              >
                <RefreshCw className={`size-4 ${feedMutation.isPending ? "animate-spin" : ""}`} />
                {feedMutation.isPending ? "Fetching…" : "Fetch Page"}
              </Button>
              {feedKind !== "episode" && (
                <Button
                  variant="secondary"
                  onClick={() => importMutation.mutate()}
                  disabled={importMutation.isPending}
                >
                  <DownloadCloud className="size-4" />
                  {importMutation.isPending ? "Importing…" : "Import to DB"}
                </Button>
              )}
            </div>
          </div>

          {/* Bulk TMDB Category Importer (Trending, Popular, Top Rated, New Releases & Genres) */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary/30 bg-primary/5 p-3.5">
            <div className="space-y-0.5">
              <p className="text-sm font-semibold text-foreground">
                Bulk Import All TMDB Categories (Movies &amp; TV)
              </p>
              <p className="text-xs text-muted-foreground">
                Imports Trending, Popular, Top Rated, New Releases, and top genres directly into
                MovieStream&apos;s catalog with TMDB IDs, posters, ratings, and genre links.
              </p>
            </div>
            <Button
              type="button"
              onClick={() => bulkTmdbImportMutation.mutate()}
              disabled={bulkTmdbImportMutation.isPending}
            >
              <DownloadCloud className="size-4" />
              {bulkTmdbImportMutation.isPending ? "Importing All…" : "Import All Movies & TV"}
            </Button>
          </div>

          {lastBulkImport && (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
              <p className="font-medium">
                Bulk TMDB Import: {lastBulkImport.moviesDiscovered} movies discovered (
                {lastBulkImport.moviesImported} new, {lastBulkImport.moviesUpdated} updated) ·{" "}
                {lastBulkImport.seriesDiscovered} TV shows discovered (
                {lastBulkImport.seriesImported} new, {lastBulkImport.seriesUpdated} updated) ·{" "}
                {lastBulkImport.genresLinked} genre links · Bunny uploads:{" "}
                {lastBulkImport.bunnyUploadsTriggered}
              </p>
              {lastBulkImport.errors.length > 0 && (
                <p className="mt-1 text-amber-300">
                  Notes: {lastBulkImport.errors.slice(0, 3).join(" | ")}
                </p>
              )}
            </div>
          )}

          {lastImport && (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
              <p className="font-medium">
                Last Import ({lastImport.kind} page {lastImport.page}): Fetched {lastImport.fetched}{" "}
                · Imported {lastImport.moviesImported + lastImport.seriesImported} · Updated{" "}
                {lastImport.moviesUpdated + lastImport.seriesUpdated} · Skipped {lastImport.skipped}{" "}
                · Bunny uploads: {lastImport.bunnyUploadsTriggered}
              </p>
              {lastImport.errors.length > 0 && (
                <p className="mt-1 text-amber-300">
                  Notes: {lastImport.errors.slice(0, 3).join(" | ")}
                </p>
              )}
            </div>
          )}

          {feedData && !feedData.success && (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
              {feedData.error}
              {feedData.endpointUrl && (
                <span className="mt-1 block font-mono text-[11px] opacity-80">
                  {feedData.endpointUrl}
                </span>
              )}
            </div>
          )}

          {feedData && feedData.success && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <span>
                  Endpoint: <code className="text-foreground">{feedData.endpointUrl}</code>
                </span>
                <span>
                  Page {feedData.page}
                  {feedData.totalPages ? ` of ${feedData.totalPages.toLocaleString()}` : ""} ·{" "}
                  {feedData.items.length} items
                </span>
              </div>

              {feedData.items.length === 0 ? (
                <p className="rounded-lg border border-border/60 p-4 text-center text-sm text-muted-foreground">
                  No items returned for this page.
                </p>
              ) : (
                <div className="max-h-[420px] overflow-y-auto rounded-lg border border-border/70">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 bg-muted/90 text-muted-foreground backdrop-blur">
                      <tr>
                        <th className="px-3 py-2 font-medium">Title</th>
                        <th className="px-3 py-2 font-medium">IDs</th>
                        <th className="px-3 py-2 font-medium">Quality / Year</th>
                        <th className="px-3 py-2 text-right font-medium">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border/60">
                      {feedData.items.map((item, idx) => (
                        <tr key={`${item.id}-${item.season ?? 0}-${item.episode ?? 0}-${idx}`}>
                          <td className="px-3 py-2 font-medium text-foreground">
                            {item.title}
                            {item.season && item.episode ? (
                              <span className="ml-1.5 text-muted-foreground">
                                S{item.season}E{item.episode}
                              </span>
                            ) : null}
                          </td>
                          <td className="px-3 py-2 font-mono text-[11px] text-muted-foreground">
                            {item.tmdbId ? `TMDB:${item.tmdbId}` : ""}
                            {item.tmdbId && item.imdbId ? " · " : ""}
                            {item.imdbId ? `IMDb:${item.imdbId}` : ""}
                          </td>
                          <td className="px-3 py-2 text-muted-foreground">
                            {[item.quality, item.releaseYear].filter(Boolean).join(" · ") || "—"}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-xs"
                                onClick={() => {
                                  setTestType(item.type === "movie" ? "movie" : "tv");
                                  setTestMediaId(item.id);
                                  setTestSeason(item.season ? String(item.season) : "");
                                  setTestEpisode(item.episode ? String(item.episode) : "");
                                  setShowLivePreview(true);
                                  toast.info(`Loaded "${item.title}" into Embed Tester.`);
                                }}
                              >
                                Test
                              </Button>
                              {(item.embedUrlTmdb || item.embedUrl) && (
                                <a
                                  href={item.embedUrlTmdb || item.embedUrl || "#"}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex h-7 items-center gap-1 rounded-md border border-border px-2 text-[11px] text-foreground hover:bg-muted"
                                >
                                  <ExternalLink className="size-3" />
                                  Embed
                                </a>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Daily Content ID Lists (`/ids/*.txt`) Inspector */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Database className="size-4 text-primary" />
            VidSrc Content ID Lists (/ids/*.txt)
          </CardTitle>
          <CardDescription>
            Inspect daily-updated plain-text catalogs of every available IMDb and TMDB ID on VidSrc.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[220px] flex-1 space-y-1.5">
              <Label>ID List File</Label>
              <Select
                value={idListFile}
                onValueChange={(v) => setIdListFile(v as VidSrcIdListFile)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="movie_tmdb.txt">movie_tmdb.txt (All movie TMDB IDs)</SelectItem>
                  <SelectItem value="movie_imdb.txt">movie_imdb.txt (All movie IMDb IDs)</SelectItem>
                  <SelectItem value="tv_tmdb.txt">tv_tmdb.txt (All TV show TMDB IDs)</SelectItem>
                  <SelectItem value="tv_imdb.txt">tv_imdb.txt (All TV show IMDb IDs)</SelectItem>
                  <SelectItem value="eps_tmdb.txt">eps_tmdb.txt (All episode TMDB IDs)</SelectItem>
                  <SelectItem value="eps_imdb.txt">eps_imdb.txt (All episode IMDb IDs)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <Button
              variant="outline"
              onClick={() => idListMutation.mutate()}
              disabled={idListMutation.isPending}
            >
              <RefreshCw className={`size-4 ${idListMutation.isPending ? "animate-spin" : ""}`} />
              {idListMutation.isPending ? "Loading…" : "Inspect ID List"}
            </Button>
          </div>

          {idListResult && !idListResult.success && (
            <p className="text-xs text-destructive">{idListResult.error}</p>
          )}

          {idListResult && idListResult.success && (
            <div className="space-y-2 rounded-lg border border-border/70 bg-muted/30 p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-foreground">
                  {idListResult.file} — {idListResult.totalCount.toLocaleString()} total IDs
                </span>
                <code className="text-[11px] text-muted-foreground">
                  {idListResult.endpointUrl}
                </code>
              </div>
              <div className="flex flex-wrap gap-1.5 font-mono text-[11px] text-muted-foreground">
                {idListResult.items.slice(0, 40).map((entry) => (
                  <span key={entry} className="rounded bg-background/80 px-1.5 py-0.5">
                    {entry}
                  </span>
                ))}
                {idListResult.totalCount > 40 && (
                  <span className="px-1.5 py-0.5 text-foreground">
                    +{(idListResult.totalCount - 40).toLocaleString()} more
                  </span>
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

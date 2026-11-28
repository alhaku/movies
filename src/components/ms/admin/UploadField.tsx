import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Progress } from "@/components/ui/progress";
import {
  createBunnyUpload,
  getAdminBunnyPreviewUrl,
  getBunnyAdminConfig,
  getBunnyStatus,
  testBunnyVideo,
  type BunnyAdminConfig,
  type BunnyStatus,
  type BunnyTestResult,
} from "@/lib/bunny.functions";
import { uploadToBunny } from "@/lib/bunny-upload";
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Play,
  ShieldCheck,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { uploadArtwork, uploadVideo } from "@/lib/admin-upload";
import {
  parseBunnyEmbedUrlClient,
  type VideoProvider,
  type VideoValue,
} from "@/lib/bunny-admin-helpers";

export function ArtworkField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
        {value && <img src={value} alt="" className="h-9 w-9 shrink-0 rounded object-cover" />}
        <Input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="Image URL or upload"
          className="min-w-0 flex-1 bg-background"
        />
        <label className="flex h-9 shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-secondary px-3 text-sm hover:bg-accent">
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />} Upload
          <input
            type="file"
            accept="image/*"
            className="sr-only"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              setBusy(true);
              try {
                onChange(await uploadArtwork(f));
                toast.success("Image uploaded");
              } catch (err) {
                toast.error((err as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          />
        </label>
      </div>
    </div>
  );
}

export function VideoFields({
  value,
  onChange,
  title,
  onBunnyReady,
}: {
  value: VideoValue;
  onChange: (v: VideoValue) => void;
  title?: string;
  onBunnyReady?: ((s: BunnyStatus) => void) | undefined;
}) {
  const [busy, setBusy] = useState(false);
  const fetchConfig = useServerFn(getBunnyAdminConfig);
  const [bunnyCfg, setBunnyCfg] = useState<BunnyAdminConfig | null>(null);

  useEffect(() => {
    let active = true;
    void fetchConfig()
      .then((cfg) => {
        if (!active) return;
        setBunnyCfg(cfg);
        if (cfg.defaultLibraryId && !value.bunny_library_id && value.provider === "bunny") {
          onChange({ ...value, bunny_library_id: cfg.defaultLibraryId });
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectProvider = (provider: VideoProvider) => {
    const nextLibraryId =
      provider === "bunny" && !value.bunny_library_id && bunnyCfg?.defaultLibraryId
        ? bunnyCfg.defaultLibraryId
        : value.bunny_library_id;
    onChange({
      ...value,
      provider,
      bunny_library_id: nextLibraryId,
    });
  };

  return (
    <div className="space-y-4 rounded-xl border border-border bg-surface/40 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-semibold">Video Provider &amp; Playback Source</p>
          <p className="text-xs text-muted-foreground">
            Bunny Stream is the default player across both the website and Android app. YoCinema is only used as a legacy fallback when no Bunny video is set.
          </p>
        </div>
        <div className="inline-flex rounded-lg border border-border bg-background p-0.5 text-xs">
          <button
            type="button"
            onClick={() => selectProvider("bunny")}
            className={`rounded-md px-3 py-1.5 font-medium transition ${
              value.provider === "bunny"
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Bunny Stream (Default)
          </button>
          <button
            type="button"
            onClick={() => selectProvider("yocinema")}
            className={`rounded-md px-3 py-1.5 font-medium transition ${
              value.provider === "yocinema"
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            YoCinema (Fallback)
          </button>
          <button
            type="button"
            onClick={() => selectProvider("direct")}
            className={`rounded-md px-3 py-1.5 font-medium transition ${
              value.provider === "direct"
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            Direct / File
          </button>
        </div>
      </div>

      {value.provider === "bunny" && (
        <BunnyStreamSection
          title={title ?? ""}
          libraryId={value.bunny_library_id}
          videoId={value.bunny_video_id}
          config={bunnyCfg}
          onChangeBunny={(libraryId, videoId) =>
            onChange({
              ...value,
              provider: "bunny",
              bunny_library_id: libraryId,
              bunny_video_id: videoId,
            })
          }
          onReady={onBunnyReady}
        />
      )}

      {value.provider === "yocinema" && (
        <div className="space-y-2 rounded-lg border border-border bg-background/60 p-3">
          <Label>YoCinema Movie / Series ID (Fallback)</Label>
          <Input
            value={value.yocinema_movie_id ?? ""}
            onChange={(e) => onChange({ ...value, yocinema_movie_id: e.target.value })}
            placeholder="Linked YoCinema ID (optional fallback)"
            className="bg-background"
          />
          <p className="text-xs text-muted-foreground">
            Legacy fallback stream via YoCinema. Switch to Bunny Stream (Default) above and upload or paste a Bunny Video ID to use the Bunny Stream player.
          </p>
        </div>
      )}

      {value.provider === "direct" && (
        <div className="space-y-3 rounded-lg border border-border bg-background/60 p-3">
          <p className="text-xs text-muted-foreground">
            Upload a licensed file to private storage, or paste an authorised streaming URL (MP4 or HLS .m3u8).
          </p>
          <div className="space-y-1.5">
            <Label>Streaming URL</Label>
            <Input
              value={value.video_url}
              onChange={(e) => {
                const raw = e.target.value;
                const parsed = parseBunnyEmbedUrlClient(raw);
                if (parsed) {
                  onChange({
                    ...value,
                    provider: "bunny",
                    bunny_library_id: parsed.libraryId,
                    bunny_video_id: parsed.videoId,
                    video_url: "",
                  });
                  toast.info("Detected Bunny Stream URL and switched provider to Bunny Stream");
                  return;
                }
                onChange({ ...value, video_url: raw });
              }}
              placeholder="https://…/master.m3u8 or MP4 URL"
              className="bg-background"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex h-9 cursor-pointer items-center gap-1 rounded-lg bg-secondary px-3 text-sm hover:bg-accent">
              {busy ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}{" "}
              {busy ? "Uploading…" : "Upload video file"}
              <input
                type="file"
                accept="video/*"
                className="sr-only"
                disabled={busy}
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  setBusy(true);
                  try {
                    onChange({ ...value, video_path: await uploadVideo(f) });
                    toast.success("Video uploaded");
                  } catch (err) {
                    toast.error((err as Error).message);
                  } finally {
                    setBusy(false);
                  }
                }}
              />
            </label>
            {value.video_path && (
              <span className="text-xs text-muted-foreground">
                Stored file: {value.video_path}{" "}
                <button
                  type="button"
                  className="text-destructive"
                  onClick={() => onChange({ ...value, video_path: "" })}
                >
                  remove
                </button>
              </span>
            )}
          </div>
        </div>
      )}

      <div className="space-y-1.5">
        <Label>Subtitles (.vtt URL, optional)</Label>
        <Input
          value={value.subtitle_url}
          onChange={(e) => onChange({ ...value, subtitle_url: e.target.value })}
          placeholder="Bunny Media Player also loads captions uploaded directly in Bunny Stream"
          className="bg-background"
        />
      </div>
    </div>
  );
}

function BunnyStreamSection({
  title,
  libraryId,
  videoId,
  config,
  onChangeBunny,
  onReady,
}: {
  title: string;
  libraryId: string;
  videoId: string;
  config: BunnyAdminConfig | null;
  onChangeBunny: (libraryId: string, videoId: string) => void;
  onReady?: ((s: BunnyStatus) => void) | undefined;
}) {
  const create = useServerFn(createBunnyUpload);
  const fetchStatus = useServerFn(getBunnyStatus);
  const runTest = useServerFn(testBunnyVideo);
  const fetchPreview = useServerFn(getAdminBunnyPreviewUrl);

  const [pct, setPct] = useState<number | null>(null);
  const [st, setSt] = useState<BunnyStatus | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<BunnyTestResult | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);

  const effectiveLibraryId = libraryId.trim() || config?.defaultLibraryId || "";
  const effectiveVideoId = videoId.trim();

  // Reset verification state when IDs change
  useEffect(() => {
    setTestResult(null);
    setPreviewUrl(null);
  }, [effectiveLibraryId, effectiveVideoId]);

  // Poll Bunny encoding status after direct upload when upload credentials are configured
  useEffect(() => {
    if (!effectiveVideoId || !effectiveLibraryId || pct !== null || !config?.uploadConfigured) return;
    if (config.defaultLibraryId && config.defaultLibraryId !== effectiveLibraryId) return;
    let stop = false;
    let notified = false;
    let attempts = 0;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    const tick = async () => {
      if (stop) return;
      attempts++;
      try {
        const s = await fetchStatus({
          data: { videoId: effectiveVideoId, libraryId: effectiveLibraryId },
        });
        if (stop) return;
        setSt(s);
        if (s.status === "finished" && !notified) {
          notified = true;
          onReady?.(s);
        }
        if (s.status !== "finished" && s.status !== "error" && attempts < 120) {
          timerId = setTimeout(tick, 5000);
        }
      } catch {
        // Admin can still use Test availability for external/read-only Bunny libraries
      }
    };
    void tick();
    return () => {
      stop = true;
      if (timerId !== null) clearTimeout(timerId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectiveVideoId, effectiveLibraryId, pct, config?.uploadConfigured]);

  const handleVideoIdChange = (raw: string) => {
    const parsed = parseBunnyEmbedUrlClient(raw);
    if (parsed) {
      onChangeBunny(parsed.libraryId, parsed.videoId);
      toast.success("Extracted Bunny Library ID and Video ID from embed URL");
      return;
    }
    onChangeBunny(libraryId, raw);
  };

  const handleTestAvailability = async () => {
    if (!effectiveLibraryId || !effectiveVideoId) {
      toast.error("Enter both Bunny Library ID and Bunny Video ID first");
      return;
    }
    setTesting(true);
    try {
      const res = await runTest({
        data: { libraryId: effectiveLibraryId, videoId: effectiveVideoId },
      });
      setTestResult(res);
      if (res.playable) {
        toast.success("Bunny Stream video is ready and playable");
        if (res.durationSeconds || res.thumbnailUrl) {
          onReady?.({
            status: res.status,
            progress: res.progress,
            durationSeconds: res.durationSeconds,
            thumbnailUrl: res.thumbnailUrl,
            playable: res.playable,
          });
        }
      } else {
        toast.warning(res.message);
      }
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setTesting(false);
    }
  };

  const handleTogglePreview = async () => {
    if (previewUrl) {
      setPreviewUrl(null);
      return;
    }
    if (!effectiveLibraryId || !effectiveVideoId) {
      toast.error("Enter both Bunny Library ID and Bunny Video ID to preview");
      return;
    }
    setLoadingPreview(true);
    try {
      const res = await fetchPreview({
        data: { libraryId: effectiveLibraryId, videoId: effectiveVideoId },
      });
      setPreviewUrl(res.embedUrl);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setLoadingPreview(false);
    }
  };

  return (
    <div className="space-y-3 rounded-lg border border-border bg-background/70 p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <Play className="size-3.5 text-primary" />
          <span>Official Bunny Media Player (`player.mediadelivery.net`)</span>
        </div>
        {config?.tokenAuthEnabled && (
          <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-400">
            <ShieldCheck className="size-3" /> Token auth active
          </span>
        )}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label>Bunny Library ID</Label>
          <Input
            value={libraryId}
            onChange={(e) => onChangeBunny(e.target.value.replace(/[^\d]/g, ""), videoId)}
            placeholder={config?.defaultLibraryId ? `Default: ${config.defaultLibraryId}` : "e.g. 312456"}
            className="bg-background font-mono text-sm"
          />
        </div>
        <div className="space-y-1.5">
          <Label>Bunny Video ID (or paste embed URL)</Label>
          <Input
            value={videoId}
            onChange={(e) => handleVideoIdChange(e.target.value)}
            placeholder="e.g. 8c7e1a2b-... or https://player.mediadelivery.net/embed/..."
            className="bg-background font-mono text-sm"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={testing || !effectiveLibraryId || !effectiveVideoId}
          onClick={handleTestAvailability}
        >
          {testing ? <Loader2 className="size-3.5 animate-spin" /> : <CheckCircle2 className="size-3.5" />}
          Test availability
        </Button>

        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={loadingPreview || !effectiveLibraryId || !effectiveVideoId}
          onClick={handleTogglePreview}
        >
          {loadingPreview ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : previewUrl ? (
            <EyeOff className="size-3.5" />
          ) : (
            <Eye className="size-3.5" />
          )}
          {previewUrl ? "Hide preview" : "Preview video"}
        </Button>

        {config?.uploadConfigured && (
          <label className="flex h-8 w-fit cursor-pointer items-center gap-1.5 rounded-md bg-secondary px-3 text-xs font-medium hover:bg-accent">
            {pct !== null ? <Loader2 className="size-3.5 animate-spin" /> : <Upload className="size-3.5" />}
            {pct !== null
              ? `Uploading ${pct}%`
              : effectiveVideoId
                ? "Upload replacement file"
                : "Upload video to Bunny"}
            <input
              type="file"
              accept="video/*"
              className="sr-only"
              disabled={pct !== null}
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (!f) return;
                if (!title.trim()) {
                  toast.error("Enter the title first");
                  return;
                }
                setPct(0);
                setSt(null);
                try {
                  const auth = await create({
                    data: {
                      title: title.trim(),
                      ...(effectiveLibraryId ? { libraryId: effectiveLibraryId } : {}),
                    },
                  });
                  onChangeBunny(auth.libraryId, auth.videoId);
                  await uploadToBunny(f, auth, setPct);
                  toast.success("Uploaded — Bunny is now transcoding the video");
                } catch (err) {
                  toast.error((err as Error).message);
                } finally {
                  setPct(null);
                }
              }}
            />
          </label>
        )}

        {effectiveVideoId && (
          <button
            type="button"
            className="ml-auto text-xs text-destructive hover:underline"
            onClick={() => {
              onChangeBunny(libraryId, "");
              setSt(null);
              setTestResult(null);
              setPreviewUrl(null);
            }}
          >
            Clear video ID
          </button>
        )}
      </div>

      {pct !== null && <Progress value={pct} />}

      {testResult && (
        <div
          className={`flex items-start gap-2.5 rounded-lg border p-3 text-xs ${
            testResult.playable
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-200"
              : "border-amber-500/30 bg-amber-500/10 text-amber-200"
          }`}
        >
          {testResult.playable ? (
            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-400" />
          ) : (
            <AlertCircle className="mt-0.5 size-4 shrink-0 text-amber-400" />
          )}
          <div className="min-w-0 flex-1 space-y-1">
            <p className="font-medium">{testResult.message}</p>
            <p className="truncate font-mono text-[11px] opacity-80">{testResult.canonicalUrl}</p>
            <div className="flex flex-wrap gap-3 text-[11px] opacity-85">
              <span>Status: {testResult.status}</span>
              {testResult.durationSeconds > 0 && (
                <span>Duration: {Math.max(1, Math.round(testResult.durationSeconds / 60))} min</span>
              )}
              {testResult.captionsCount > 0 && <span>Captions: {testResult.captionsCount}</span>}
              <span>{testResult.tokenSigned ? "Signed token URL" : "Standard embed URL"}</span>
            </div>
          </div>
        </div>
      )}

      {effectiveVideoId && pct === null && st && !testResult && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg bg-surface p-2.5 text-xs text-muted-foreground sm:flex-nowrap">
          {st.thumbnailUrl && (
            <img src={st.thumbnailUrl} alt="" className="h-12 w-20 shrink-0 rounded object-cover" />
          )}
          <div className="min-w-0 flex-1 space-y-1">
            <p className="break-all font-mono text-[11px]">
              Library {effectiveLibraryId} / {effectiveVideoId}
            </p>
            <p>
              Status: <span className="font-semibold text-foreground">{st.status}</span>
              {st.status !== "finished" && st.status !== "error" ? ` · ${st.progress}%` : ""}
              {st.durationSeconds ? ` · ${Math.round(st.durationSeconds / 60)} min` : ""}
            </p>
            {st.status !== "finished" && st.status !== "error" && <Progress value={st.progress} />}
          </div>
        </div>
      )}

      {previewUrl && (
        <div className="overflow-hidden rounded-lg border border-border bg-black">
          <div className="relative aspect-video w-full">
            <iframe
              src={previewUrl}
              title={`Preview: ${title || effectiveVideoId}`}
              allow="accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture; fullscreen"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
              className="absolute inset-0 h-full w-full border-0"
            />
          </div>
        </div>
      )}
    </div>
  );
}

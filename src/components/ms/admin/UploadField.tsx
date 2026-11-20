import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Progress } from "@/components/ui/progress";
import { createBunnyUpload, getBunnyStatus, type BunnyStatus } from "@/lib/bunny.functions";
import { uploadToBunny } from "@/lib/bunny-upload";
import { Loader2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { uploadArtwork, uploadVideo } from "@/lib/admin-upload";

export function ArtworkField({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
        {value && <img src={value} alt="" className="h-9 w-9 shrink-0 rounded object-cover" />}
        <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder="Image URL or upload" className="min-w-0 flex-1 bg-background" />
        <label className="flex h-9 shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-secondary px-3 text-sm hover:bg-accent">
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />} Upload
          <input type="file" accept="image/*" className="sr-only" onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            setBusy(true);
            try { onChange(await uploadArtwork(f)); toast.success("Image uploaded"); } catch (err) { toast.error((err as Error).message); } finally { setBusy(false); }
          }} />
        </label>
      </div>
    </div>
  );
}

export type VideoValue = { video_url: string; video_path: string; subtitle_url: string; bunny_video_id?: string };

export function VideoFields({ value, onChange, title, onBunnyReady }: { value: VideoValue; onChange: (v: VideoValue) => void; title?: string; onBunnyReady?: ((s: BunnyStatus) => void) | undefined }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="space-y-3 rounded-lg border border-border p-3">
      {title !== undefined && <BunnyUpload title={title} videoId={value.bunny_video_id ?? ""} onVideoId={(id) => onChange({ ...value, bunny_video_id: id })} onReady={onBunnyReady} />}
      <p className="text-sm font-semibold">Other video source</p>
      <p className="text-xs text-muted-foreground">Upload a licensed file to private storage, or paste an authorised streaming URL (MP4 or HLS .m3u8). An uploaded file takes priority.</p>
      <div className="space-y-1.5">
        <Label>Streaming URL</Label>
        <Input value={value.video_url} onChange={(e) => onChange({ ...value, video_url: e.target.value })} placeholder="https://…/master.m3u8" className="bg-background" />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex h-9 cursor-pointer items-center gap-1 rounded-lg bg-secondary px-3 text-sm hover:bg-accent">
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />} {busy ? "Uploading…" : "Upload video file"}
          <input type="file" accept="video/*" className="sr-only" disabled={busy} onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            setBusy(true);
            try { onChange({ ...value, video_path: await uploadVideo(f) }); toast.success("Video uploaded"); } catch (err) { toast.error((err as Error).message); } finally { setBusy(false); }
          }} />
        </label>
        {value.video_path && (
          <span className="text-xs text-muted-foreground">Stored file: {value.video_path} <button type="button" className="text-destructive" onClick={() => onChange({ ...value, video_path: "" })}>remove</button></span>
        )}
      </div>
      <div className="space-y-1.5">
        <Label>Subtitles (.vtt URL, optional)</Label>
        <Input value={value.subtitle_url} onChange={(e) => onChange({ ...value, subtitle_url: e.target.value })} className="bg-background" />
      </div>
    </div>
  );
}

function BunnyUpload({ title, videoId, onVideoId, onReady }: { title: string; videoId: string; onVideoId: (id: string) => void; onReady?: ((s: BunnyStatus) => void) | undefined }) {
  const create = useServerFn(createBunnyUpload);
  const fetchStatus = useServerFn(getBunnyStatus);
  const [pct, setPct] = useState<number | null>(null);
  const [st, setSt] = useState<BunnyStatus | null>(null);

  useEffect(() => {
    if (!videoId || pct !== null) return;
    let stop = false;
    let notified = false;
    const tick = async () => {
      try {
        const s = await fetchStatus({ data: { videoId } });
        if (stop) return;
        setSt(s);
        if (s.status === "finished" && !notified) { notified = true; onReady?.(s); }
        if (s.status !== "finished" && s.status !== "error") setTimeout(tick, 5000);
      } catch (e) { if (!stop) setSt({ status: (e as Error).message, progress: 0, durationSeconds: 0, thumbnailUrl: null, playable: false }); }
    };
    tick();
    return () => { stop = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoId, pct]);

  return (
    <div className="space-y-2 rounded-lg bg-surface p-3">
      <p className="text-sm font-semibold">Bunny Stream</p>
      <label className="flex h-9 w-fit cursor-pointer items-center gap-1 rounded-lg bg-secondary px-3 text-sm hover:bg-accent">
        {pct !== null ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />} {pct !== null ? `Uploading ${pct}%` : videoId ? "Replace movie file" : "Upload movie to Bunny Stream"}
        <input type="file" accept="video/*" className="sr-only" disabled={pct !== null} onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f) return;
          if (!title.trim()) { toast.error("Enter the movie title first"); return; }
          setPct(0); setSt(null);
          try {
            const auth = await create({ data: { title: title.trim() } });
            onVideoId(auth.videoId);
            await uploadToBunny(f, auth, setPct);
            toast.success("Uploaded — Bunny is now processing the video");
          } catch (err) { toast.error((err as Error).message); } finally { setPct(null); }
        }} />
      </label>
      {pct !== null && <Progress value={pct} />}
      {videoId && pct === null && (
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground sm:flex-nowrap">
          {st?.thumbnailUrl && <img src={st.thumbnailUrl} alt="" className="h-12 w-20 shrink-0 rounded object-cover" />}
          <div className="min-w-0 flex-1 space-y-1">
            <p className="break-all">Video ID: {videoId}</p>
            <p>Status: <span className="font-semibold text-foreground">{st ? st.status : "checking…"}</span>{st && st.status !== "finished" && st.status !== "error" ? ` · ${st.progress}%` : ""}{st?.durationSeconds ? ` · ${Math.round(st.durationSeconds / 60)} min` : ""}</p>
            {st && st.status !== "finished" && st.status !== "error" && <Progress value={st.progress} />}
          </div>
          <button type="button" className="shrink-0 text-destructive" onClick={() => onVideoId("")}>unlink</button>
        </div>
      )}
    </div>
  );
}

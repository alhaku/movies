import { useCallback, useEffect, useRef, useState } from "react";
import Hls from "hls.js";
import { Link, useRouter } from "@tanstack/react-router";
import {
  ArrowLeft, Captions, Maximize, Minimize, Pause, Play, Settings, SkipForward, Volume2, VolumeX, RotateCcw, RotateCw,
} from "lucide-react";
import { Slider } from "@/components/ui/slider";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

type Level = { index: number; height: number };

function fmt(t: number) {
  if (!Number.isFinite(t)) return "0:00";
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = Math.floor(t % 60);
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

export function VideoPlayer({
  src, title, subtitle, poster, startAt = 0, subtitleUrl, subtitleLabel, onProgress, next, preview,
}: {
  /** Free-preview mode: seconds left, and a server heartbeat that returns the authoritative remaining time. */
  preview?: { remaining: number; beat: () => Promise<number> } | undefined;
  src: string;
  title: string;
  subtitle?: string | undefined;
  poster?: string | undefined;
  startAt?: number | undefined;
  subtitleUrl?: string | null;
  subtitleLabel?: string | null;
  onProgress?: (position: number, duration: number) => void;
  next?: { label: string; episodeId: string } | undefined;
}) {
  const router = useRouter();
  const wrap = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  const hideTimer = useRef<number | undefined>(undefined);
  const lastSave = useRef(0);

  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [rate, setRate] = useState("1");
  const [levels, setLevels] = useState<Level[]>([]);
  const [quality, setQuality] = useState("-1");
  const [subs, setSubs] = useState<{ id: string; label: string }[]>([]);
  const [sub, setSub] = useState("off");
  const [full, setFull] = useState(false);
  const [showUi, setShowUi] = useState(true);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [ended, setEnded] = useState(false);
  const [previewLeft, setPreviewLeft] = useState<number | null>(preview ? preview.remaining : null);
  const locked = previewLeft !== null && previewLeft <= 0;
  const beatRef = useRef(preview?.beat);
  beatRef.current = preview?.beat;

  // Free preview: tick locally each second, sync with the server every 10s while playing.
  useEffect(() => {
    if (previewLeft === null || !playing) return;
    beatRef.current?.().then(setPreviewLeft).catch(() => {});
    const tick = window.setInterval(() => setPreviewLeft((l) => (l === null ? l : Math.max(0, l - 1))), 1000);
    const sync = window.setInterval(() => { beatRef.current?.().then(setPreviewLeft).catch(() => {}); }, 10000);
    return () => { window.clearInterval(tick); window.clearInterval(sync); beatRef.current?.().catch(() => {}); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, previewLeft === null]);
  useEffect(() => {
    if (locked) { video.current?.pause(); hlsRef.current?.stopLoad(); }
  }, [locked]);

  // Load source (HLS adaptive when needed)
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    setError(null);
    setLoading(true);
    const isHls = /\.m3u8($|\?)/i.test(src);
    const seek = () => { if (startAt > 5) v.currentTime = startAt; };
    if (isHls && Hls.isSupported()) {
      const hls = new Hls({ capLevelToPlayerSize: false });
      hlsRef.current = hls;
      hls.loadSource(src);
      hls.attachMedia(v);
      hls.on(Hls.Events.MANIFEST_PARSED, (_e, d) => {
        const lv = d.levels
          .map((l, i) => ({ index: i, height: l.height }))
          .filter((l) => l.height > 0)
          .sort((a, b) => b.height - a.height);
        const seen = new Set<number>();
        setLevels(lv.filter((l) => (seen.has(l.height) ? false : (seen.add(l.height), true))));
        seek();
        v.play().catch(() => {});
      });
      hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, (_e, d) => {
        setSubs((prev) => [...prev.filter((s) => s.id.startsWith("vtt")), ...d.subtitleTracks.map((t, i) => ({ id: `hls-${i}`, label: t.name || t.lang || `Track ${i + 1}` }))]);
      });
      hls.on(Hls.Events.ERROR, (_e, d) => { if (d.fatal) setError("This video couldn't be loaded. Please try again later."); });
      return () => { hls.destroy(); hlsRef.current = null; };
    }
    v.src = src;
    v.addEventListener("loadedmetadata", seek, { once: true });
    v.play().catch(() => {});
    return () => { v.removeAttribute("src"); v.load(); };
  }, [src, startAt]);

  useEffect(() => {
    if (subtitleUrl) setSubs((prev) => [{ id: "vtt-0", label: subtitleLabel || "Subtitles" }, ...prev.filter((s) => s.id !== "vtt-0")]);
  }, [subtitleUrl, subtitleLabel]);

  // Apply subtitle selection
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    for (const t of Array.from(v.textTracks)) if (t.kind !== "metadata") t.mode = sub === "vtt-0" && t.label === (subtitleLabel || "Subtitles") ? "showing" : "disabled";
    if (hlsRef.current) {
      hlsRef.current.subtitleTrack = sub.startsWith("hls-") ? Number(sub.slice(4)) : -1;
      hlsRef.current.subtitleDisplay = sub.startsWith("hls-");
    }
  }, [sub, subtitleLabel]);

  useEffect(() => { if (hlsRef.current) hlsRef.current.currentLevel = Number(quality); }, [quality]);
  useEffect(() => { if (video.current) video.current.playbackRate = Number(rate); }, [rate]);
  useEffect(() => { if (video.current) { video.current.volume = volume; video.current.muted = muted; } }, [volume, muted]);

  const save = useCallback((force = false) => {
    const v = video.current;
    if (!v || !onProgress || !Number.isFinite(v.duration)) return;
    const now = Date.now();
    if (!force && now - lastSave.current < 10000) return;
    lastSave.current = now;
    onProgress(Math.floor(v.currentTime), Math.floor(v.duration));
  }, [onProgress]);

  useEffect(() => () => save(true), [save]);

  const toggle = () => {
    const v = video.current;
    if (!v || locked) return;
    if (v.paused) v.play();
    else v.pause();
  };
  const skip = (s: number) => { const v = video.current; if (v) v.currentTime = Math.max(0, Math.min(v.duration, v.currentTime + s)); };
  const toggleFull = () => { if (document.fullscreenElement) document.exitFullscreen(); else wrap.current?.requestFullscreen(); };

  useEffect(() => {
    const on = () => setFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT") return;
      if (e.key === " " || e.key === "k") { e.preventDefault(); toggle(); }
      else if (e.key === "ArrowRight") skip(10);
      else if (e.key === "ArrowLeft") skip(-10);
      else if (e.key === "f") toggleFull();
      else if (e.key === "m") setMuted((m) => !m);
      poke();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  const poke = () => {
    setShowUi(true);
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => { if (!video.current?.paused) setShowUi(false); }, 3000);
  };

  return (
    <div
      ref={wrap}
      onMouseMove={poke}
      onTouchStart={poke}
      className={cn("relative h-screen w-full overflow-hidden bg-background select-none", !showUi && "cursor-none")}
    >
      <video
        ref={video}
        poster={poster}
        playsInline
        crossOrigin={subtitleUrl ? "anonymous" : undefined}
        className="size-full object-contain"
        onClick={toggle}
        onDoubleClick={toggleFull}
        onPlay={(e) => { if (locked) { e.currentTarget.pause(); return; } setPlaying(true); setEnded(false); poke(); }}
        onPause={() => { setPlaying(false); setShowUi(true); save(true); }}
        onWaiting={() => setLoading(true)}
        onPlaying={() => setLoading(false)}
        onCanPlay={() => setLoading(false)}
        onEnded={() => { setEnded(true); save(true); }}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
        onTimeUpdate={(e) => {
          const v = e.currentTarget;
          setTime(v.currentTime);
          if (v.buffered.length) setBuffered(v.buffered.end(v.buffered.length - 1));
          save();
        }}
      >
        {subtitleUrl && <track kind="subtitles" src={subtitleUrl} label={subtitleLabel || "Subtitles"} srcLang="en" />}
      </video>

      {loading && !error && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="size-14 animate-spin rounded-full border-4 border-foreground/20 border-t-primary" />
        </div>
      )}
      {error && (
        <div className="absolute inset-0 flex items-center justify-center bg-background/80 p-6 text-center">
          <p className="max-w-md">{error}</p>
        </div>
      )}

      {previewLeft !== null && !locked && (
        <div className="absolute right-4 top-20 z-20 rounded-full bg-surface/90 px-3 py-1.5 text-xs shadow-card md:right-6">
          Free preview · {fmt(previewLeft)} left · <Link to="/plans" className="font-semibold text-primary">Subscribe</Link>
        </div>
      )}
      {locked && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-background/85 p-6 backdrop-blur-sm">
          <div role="dialog" aria-label="Subscribe to keep watching" className="max-w-md animate-fade-up rounded-2xl border border-border bg-surface p-8 text-center shadow-card">
            <p className="text-3xl">👑</p>
            <h2 className="mt-2 text-4xl">Your free preview has ended</h2>
            <p className="mt-2 text-muted-foreground">Subscribe to keep watching <span className="text-foreground">{title}</span> and everything else on MovieStream.</p>
            <div className="mt-6 flex flex-col gap-2">
              <Link to="/plans" className="inline-flex h-12 items-center justify-center rounded-lg bg-primary px-6 font-semibold text-primary-foreground">Subscribe now</Link>
              <Link to="/plans" className="inline-flex h-10 items-center justify-center rounded-lg border border-border px-6 text-sm">View plans</Link>
              <button onClick={() => router.history.back()} className="mt-1 text-sm text-muted-foreground hover:text-foreground">Go back</button>
            </div>
          </div>
        </div>
      )}

      {ended && next && (
        <div className="absolute bottom-28 right-6 z-20 animate-fade-up rounded-xl bg-surface/95 p-4 shadow-card">
          <p className="text-xs text-muted-foreground">Up next</p>
          <p className="mb-3 font-display text-2xl">{next.label}</p>
          <Link to="/watch/episode/$id" params={{ id: next.episodeId }} className="inline-flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground">
            <SkipForward className="size-4" /> Play next episode
          </Link>
        </div>
      )}

      {/* Top bar */}
      <div className={cn("absolute inset-x-0 top-0 flex items-center gap-4 bg-gradient-to-b from-background/90 to-transparent p-4 transition-opacity md:p-6", showUi ? "opacity-100" : "opacity-0")}>
        <button onClick={() => router.history.back()} aria-label="Back" className="rounded-full p-2 hover:bg-foreground/10"><ArrowLeft className="size-6" /></button>
        <div className="min-w-0">
          <p className="truncate font-display text-2xl leading-none md:text-3xl">{title}</p>
          {subtitle && <p className="truncate text-sm text-muted-foreground">{subtitle}</p>}
        </div>
      </div>

      {/* Bottom controls */}
      <div className={cn("absolute inset-x-0 bottom-0 space-y-3 bg-gradient-to-t from-background/95 to-transparent px-4 pb-4 pt-16 transition-opacity md:px-6", showUi ? "opacity-100" : "pointer-events-none opacity-0")}>
        <div className="relative">
          <div className="absolute inset-y-0 left-0 my-auto h-1 rounded-full bg-foreground/30" style={{ width: `${duration ? (buffered / duration) * 100 : 0}%` }} />
          <Slider
            value={[time]}
            max={duration || 1}
            step={1}
            onValueChange={([v = 0]) => { if (video.current) video.current.currentTime = v; setTime(v); }}
            aria-label="Playback progress"
          />
        </div>
        <div className="flex items-center gap-1 md:gap-3">
          <button onClick={toggle} aria-label={playing ? "Pause" : "Play"} className="rounded-full p-2 hover:bg-foreground/10">
            {playing ? <Pause className="size-7 fill-current" /> : <Play className="size-7 fill-current" />}
          </button>
          <button onClick={() => skip(-10)} aria-label="Back 10 seconds" className="rounded-full p-2 hover:bg-foreground/10"><RotateCcw className="size-5" /></button>
          <button onClick={() => skip(10)} aria-label="Forward 10 seconds" className="rounded-full p-2 hover:bg-foreground/10"><RotateCw className="size-5" /></button>
          <div className="group/vol flex items-center">
            <button onClick={() => setMuted((m) => !m)} aria-label={muted ? "Unmute" : "Mute"} className="rounded-full p-2 hover:bg-foreground/10">
              {muted || volume === 0 ? <VolumeX className="size-5" /> : <Volume2 className="size-5" />}
            </button>
            <div className="w-0 overflow-hidden transition-all group-hover/vol:w-24 md:w-24">
              <Slider value={[muted ? 0 : volume]} max={1} step={0.05} onValueChange={([v = 0]) => { setVolume(v); setMuted(v === 0); }} aria-label="Volume" className="w-20" />
            </div>
          </div>
          <span className="ml-1 text-xs tabular-nums text-muted-foreground md:text-sm">{fmt(time)} / {fmt(duration)}</span>

          <div className="ml-auto flex items-center gap-1">
            {next && (
              <Link to="/watch/episode/$id" params={{ id: next.episodeId }} aria-label="Next episode" className="rounded-full p-2 hover:bg-foreground/10"><SkipForward className="size-5" /></Link>
            )}
            {subs.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger aria-label="Subtitles" className={cn("rounded-full p-2 hover:bg-foreground/10", sub !== "off" && "text-primary")}><Captions className="size-5" /></DropdownMenuTrigger>
                <DropdownMenuContent container={wrap.current} align="end">
                  <DropdownMenuLabel>Subtitles</DropdownMenuLabel>
                  <DropdownMenuRadioGroup value={sub} onValueChange={setSub}>
                    <DropdownMenuRadioItem value="off">Off</DropdownMenuRadioItem>
                    {subs.map((s) => <DropdownMenuRadioItem key={s.id} value={s.id}>{s.label}</DropdownMenuRadioItem>)}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger aria-label="Settings" className="rounded-full p-2 hover:bg-foreground/10"><Settings className="size-5" /></DropdownMenuTrigger>
              <DropdownMenuContent container={wrap.current} align="end" className="w-48">
                <DropdownMenuLabel>Quality</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={quality} onValueChange={setQuality}>
                  <DropdownMenuRadioItem value="-1">Auto</DropdownMenuRadioItem>
                  {levels.map((l) => (
                    <DropdownMenuRadioItem key={l.index} value={String(l.index)}>
                      {l.height}p {l.height >= 720 ? "HD" : ""}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>Speed</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={rate} onValueChange={setRate}>
                  {["0.5", "0.75", "1", "1.25", "1.5", "2"].map((r) => (
                    <DropdownMenuRadioItem key={r} value={r}>{r === "1" ? "Normal" : `${r}×`}</DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            <button onClick={toggleFull} aria-label={full ? "Exit fullscreen" : "Fullscreen"} className="rounded-full p-2 hover:bg-foreground/10">
              {full ? <Minimize className="size-5" /> : <Maximize className="size-5" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

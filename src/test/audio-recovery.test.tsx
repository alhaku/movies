import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ensureNativeAudioTrackEnabled,
  evaluateAudioHealth,
  pickBestHlsAudioTrackIndex,
  selectNativeAudioTrack,
  type AudioDecodeSnapshot,
  type AudioMetricsVideoElement,
} from "@/lib/audio-recovery";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, ...props }: Record<string, unknown>) => <a {...props}>{children as never}</a>,
  useRouter: () => ({
    history: { canGoBack: () => false, back: vi.fn() },
    navigate: vi.fn(),
  }),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: vi.fn().mockResolvedValue({ data: { session: null } }),
      onAuthStateChange: vi.fn().mockReturnValue({
        data: { subscription: { unsubscribe: vi.fn() } },
      }),
    },
  },
}));

vi.mock("@/components/ms/Premium", () => ({
  DownloadButton: () => null,
}));

vi.mock("@/components/ms/WatchGate", () => ({
  SubscriptionRequiredModal: () => null,
}));

const mockPreloadHls = vi.fn();

vi.mock("@/lib/stream-warm", () => ({
  preconnectMediaOrigin: vi.fn(),
  preloadHlsLibrary: () => mockPreloadHls(),
  warmEpisodeStream: vi.fn(),
}));

import { VideoPlayer } from "@/components/ms/VideoPlayer";

describe("audio-recovery utilities", () => {
  it("prefers playable AAC track over unsupported AC-3/DTS HLS audio tracks", () => {
    const tracks = [
      { id: 0, name: "Surround 5.1", audioCodec: "ec-3", default: true },
      { id: 1, name: "Stereo AAC", audioCodec: "mp4a.40.2", default: false },
    ];
    expect(pickBestHlsAudioTrackIndex(tracks, 0)).toBe(1);
    expect(pickBestHlsAudioTrackIndex(tracks, -1)).toBe(1);
    expect(pickBestHlsAudioTrackIndex(tracks, 1)).toBe(1);
  });

  it("activates a disabled native audio track and switches between native tracks", () => {
    const tracks = [
      { id: "0", label: "English", enabled: false },
      { id: "1", label: "Luganda", enabled: false },
    ];
    const mockVideo = { audioTracks: tracks } as unknown as AudioMetricsVideoElement;

    expect(ensureNativeAudioTrackEnabled(mockVideo)).toBe(true);
    expect(tracks[0]!.enabled).toBe(true);
    expect(tracks[1]!.enabled).toBe(false);

    // Already has an enabled track
    expect(ensureNativeAudioTrackEnabled(mockVideo)).toBe(false);

    expect(selectNativeAudioTrack(mockVideo, 1)).toBe(true);
    expect(tracks[0]!.enabled).toBe(false);
    expect(tracks[1]!.enabled).toBe(true);
  });

  it("detects initial silent video playback (no-audio-start)", () => {
    const baseline: AudioDecodeSnapshot = {
      timestampMs: 1_000,
      currentTime: 0.5,
      audioBytes: 0,
      videoBytes: 100_000,
      mozHasAudio: null,
      audioTrackCount: null,
      enabledAudioTrackCount: null,
    };
    const current: AudioDecodeSnapshot = {
      timestampMs: 5_000,
      currentTime: 4.5,
      audioBytes: 0,
      videoBytes: 900_000,
      mozHasAudio: null,
      audioTrackCount: null,
      enabledAudioTrackCount: null,
    };

    expect(
      evaluateAudioHealth({
        baseline,
        current,
        peakAudioBytes: 0,
        isPlayingUnmuted: true,
      }),
    ).toEqual({ status: "lost", reason: "no-audio-start" });

    // Never triggers while muted or paused
    expect(
      evaluateAudioHealth({
        baseline,
        current,
        peakAudioBytes: 0,
        isPlayingUnmuted: false,
      }),
    ).toEqual({ status: "healthy" });
  });

  it("detects mid-playback audio dropout when video advances but audio bytes freeze", () => {
    const baseline: AudioDecodeSnapshot = {
      timestampMs: 10_000,
      currentTime: 120,
      audioBytes: 256_000,
      videoBytes: 4_000_000,
      mozHasAudio: null,
      audioTrackCount: null,
      enabledAudioTrackCount: null,
    };
    const current: AudioDecodeSnapshot = {
      timestampMs: 15_000,
      currentTime: 125,
      audioBytes: 256_000,
      videoBytes: 5_500_000,
      mozHasAudio: null,
      audioTrackCount: null,
      enabledAudioTrackCount: null,
    };

    expect(
      evaluateAudioHealth({
        baseline,
        current,
        peakAudioBytes: 256_000,
        isPlayingUnmuted: true,
      }),
    ).toEqual({ status: "lost", reason: "audio-dropout" });
  });

  it("reports healthy when audio bytes are actively decoding", () => {
    const baseline: AudioDecodeSnapshot = {
      timestampMs: 10_000,
      currentTime: 20,
      audioBytes: 100_000,
      videoBytes: 1_000_000,
      mozHasAudio: null,
      audioTrackCount: null,
      enabledAudioTrackCount: null,
    };
    const current: AudioDecodeSnapshot = {
      timestampMs: 14_000,
      currentTime: 24,
      audioBytes: 164_000,
      videoBytes: 1_800_000,
      mozHasAudio: null,
      audioTrackCount: null,
      enabledAudioTrackCount: null,
    };

    expect(
      evaluateAudioHealth({
        baseline,
        current,
        peakAudioBytes: 164_000,
        isPlayingUnmuted: true,
      }),
    ).toEqual({ status: "healthy" });
  });
});

describe("VideoPlayer audio reliability", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    if (typeof globalThis.ResizeObserver === "undefined") {
      globalThis.ResizeObserver = class ResizeObserver {
        observe() {}
        unobserve() {}
        disconnect() {}
      };
    }
    container = document.createElement("div");
    document.body.appendChild(container);
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    container.remove();
    vi.restoreAllMocks();
  });

  it("falls back to muted autoplay with a Tap to unmute button when browser blocks unmuted autoplay", async () => {
    const notAllowed = new Error("Autoplay blocked");
    notAllowed.name = "NotAllowedError";
    let playAttempts = 0;

    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(function (this: HTMLMediaElement) {
      playAttempts += 1;
      if (playAttempts === 1 && !this.muted) {
        return Promise.reject(notAllowed);
      }
      return Promise.resolve();
    });
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});

    const root = createRoot(container);
    await act(async () => {
      root.render(<VideoPlayer src="https://cdn.example.com/movie.mp4" title="Test Movie" />);
    });

    const videoEl = container.querySelector("video") as HTMLVideoElement;
    expect(videoEl).toBeTruthy();
    expect(videoEl.muted).toBe(true);

    const unmuteBtn = container.querySelector('[data-testid="tap-to-unmute-btn"]') as HTMLButtonElement | null;
    expect(unmuteBtn).toBeTruthy();
    expect(unmuteBtn?.textContent).toContain("Tap to unmute");

    await act(async () => {
      unmuteBtn?.click();
    });

    expect(videoEl.muted).toBe(false);
    expect(videoEl.volume).toBe(1);
    expect(container.querySelector('[data-testid="tap-to-unmute-btn"]')).toBeNull();

    await act(async () => {
      root.unmount();
    });
  });

  it("auto-switches to alternateAudioSources when video plays unmuted with zero decoded audio bytes", async () => {
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});

    const root = createRoot(container);
    await act(async () => {
      root.render(
        <VideoPlayer
          src="https://cdn.example.com/movie-translated.mp4"
          alternateAudioSources={[
            { id: "original", label: "Original Audio", url: "/api/yocinema/play?ticket=alt-orig" },
          ]}
          title="Silent Track Movie"
        />,
      );
    });

    const videoEl = container.querySelector("video") as AudioMetricsVideoElement;
    expect(videoEl.getAttribute("src")).toBe("https://cdn.example.com/movie-translated.mp4");

    // Simulate active unmuted playback where video frames decode but audio bytes remain 0
    Object.defineProperty(videoEl, "paused", { configurable: true, get: () => false });
    Object.defineProperty(videoEl, "readyState", { configurable: true, get: () => 4 });
    let fakeTime = 1.0;
    let fakeVideoBytes = 100_000;
    Object.defineProperty(videoEl, "currentTime", {
      configurable: true,
      get: () => fakeTime,
      set: (val: number) => {
        fakeTime = val;
      },
    });
    Object.defineProperty(videoEl, "webkitAudioDecodedByteCount", {
      configurable: true,
      get: () => 0,
    });
    Object.defineProperty(videoEl, "webkitVideoDecodedByteCount", {
      configurable: true,
      get: () => fakeVideoBytes,
    });

    await act(async () => {
      videoEl.dispatchEvent(new Event("play"));
      videoEl.dispatchEvent(new Event("playing"));
    });

    // Tick 1: baseline captured at t=1.0s
    await act(async () => {
      vi.advanceTimersByTime(1500);
    });

    // Advance video time by 4 seconds with video bytes growing and audio bytes stuck at 0
    fakeTime = 5.0;
    fakeVideoBytes = 800_000;

    await act(async () => {
      vi.advanceTimersByTime(1500);
    });

    // Player should automatically fail over to the alternate audio source
    expect(videoEl.getAttribute("src")).toBe("/api/yocinema/play?ticket=alt-orig");

    await act(async () => {
      root.unmount();
    });
  });

  it("handles HLS non-fatal audio errors with swapAudioCodec + recoverMediaError and picks playable AAC track", async () => {
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});

    const handlers = new Map<string, (ev: string, data: Record<string, unknown>) => void>();
    const swapAudioCodec = vi.fn();
    const recoverMediaError = vi.fn();

    class FakeHls {
      static isSupported = () => true;
      static Events = {
        MANIFEST_PARSED: "hlsManifestParsed",
        AUDIO_TRACKS_UPDATED: "hlsAudioTracksUpdated",
        AUDIO_TRACK_SWITCHED: "hlsAudioTrackSwitched",
        SUBTITLE_TRACKS_UPDATED: "hlsSubtitleTracksUpdated",
        ERROR: "hlsError",
      };
      static ErrorTypes = {
        NETWORK_ERROR: "networkError",
        MEDIA_ERROR: "mediaError",
      };
      static ErrorDetails = {
        AUDIO_TRACK_LOAD_ERROR: "audioTrackLoadError",
        AUDIO_TRACK_LOAD_TIMEOUT: "audioTrackLoadTimeOut",
        BUFFER_APPEND_ERROR: "bufferAppendError",
        FRAG_PARSING_ERROR: "fragParsingError",
      };
      audioTrack = 0;
      audioTracks = [
        { id: 0, name: "Dolby", audioCodec: "ac-3", default: true },
        { id: 1, name: "English AAC", audioCodec: "mp4a.40.2", default: false },
      ];
      loadSource = vi.fn();
      attachMedia = vi.fn();
      startLoad = vi.fn();
      stopLoad = vi.fn();
      destroy = vi.fn();
      swapAudioCodec = swapAudioCodec;
      recoverMediaError = recoverMediaError;
      on(ev: string, cb: (ev: string, data: Record<string, unknown>) => void) {
        handlers.set(ev, cb);
      }
    }

    let createdInstance: FakeHls | null = null;
    const MockHlsCtor = new Proxy(FakeHls, {
      construct(target, args) {
        createdInstance = new target(...(args as []));
        return createdInstance;
      },
    });
    mockPreloadHls.mockResolvedValue(MockHlsCtor);

    const root = createRoot(container);
    await act(async () => {
      root.render(<VideoPlayer src="https://cdn.example.com/playlist.m3u8" title="HLS Movie" />);
      await Promise.resolve();
    });

    expect(createdInstance).toBeTruthy();

    // Trigger AUDIO_TRACKS_UPDATED: should automatically switch from ac-3 (0) to mp4a.40.2 (1)
    await act(async () => {
      handlers.get(FakeHls.Events.AUDIO_TRACKS_UPDATED)?.(FakeHls.Events.AUDIO_TRACKS_UPDATED, {
        audioTracks: createdInstance!.audioTracks,
      });
    });
    expect(createdInstance!.audioTrack).toBe(1);

    // Trigger non-fatal audio buffer error: should call swapAudioCodec + recoverMediaError
    await act(async () => {
      handlers.get(FakeHls.Events.ERROR)?.(FakeHls.Events.ERROR, {
        fatal: false,
        type: FakeHls.ErrorTypes.MEDIA_ERROR,
        details: FakeHls.ErrorDetails.BUFFER_APPEND_ERROR,
        parent: "audio",
      });
    });

    expect(swapAudioCodec).toHaveBeenCalledTimes(1);
    expect(recoverMediaError).toHaveBeenCalledTimes(1);

    await act(async () => {
      root.unmount();
    });
  });
});

// Cross-browser video audio diagnostics, track selection, and automatic audio-dropout detection.
// Helps recover from silent video-only playback caused by:
// - Disabled/unselected audio tracks on multi-track MP4/HLS streams
// - Unsupported surround codecs (AC-3 / E-AC-3 / DTS) when an AAC track is also available
// - Browser audio pipeline stalls/desyncs after seeking or network rebuffering

export type NativeAudioTrackLike = {
  id?: string;
  label?: string;
  language?: string;
  enabled: boolean;
  kind?: string;
};

export type NativeAudioTrackListLike = ArrayLike<NativeAudioTrackLike> & {
  addEventListener?: (type: string, listener: EventListenerOrEventListenerObject) => void;
  removeEventListener?: (type: string, listener: EventListenerOrEventListenerObject) => void;
};

export type AudioMetricsVideoElement = HTMLVideoElement & {
  webkitAudioDecodedByteCount?: number;
  webkitVideoDecodedByteCount?: number;
  mozHasAudio?: boolean;
  audioTracks?: NativeAudioTrackListLike;
};

export type HlsAudioTrackLike = {
  id?: number;
  name?: string;
  lang?: string;
  audioCodec?: string;
  default?: boolean;
};

export type AudioDecodeSnapshot = {
  timestampMs: number;
  currentTime: number;
  audioBytes: number | null;
  videoBytes: number | null;
  mozHasAudio: boolean | null;
  audioTrackCount: number | null;
  enabledAudioTrackCount: number | null;
};

export type AudioLossReason = "no-audio-start" | "audio-dropout" | "no-audio-track";

export type AudioHealthEvaluation = {
  status: "healthy" | "recovering" | "lost";
  reason?: AudioLossReason;
};

const UNSUPPORTED_SURROUND_CODEC_RE = /\b(ac-?3|ec-?3|dts[cex]?|eac3|ac3|mlp|truehd)\b/i;
const WIDELY_SUPPORTED_AUDIO_CODEC_RE = /\b(mp4a|aac|opus|mp3|vorbis|flac)\b/i;

/**
 * Returns true if the codec string is likely playable in standard web browsers (Chrome, Safari, Firefox).
 */
export function isLikelyPlayableAudioCodec(codec: string | undefined | null): boolean {
  if (!codec) return true;
  const trimmed = codec.trim();
  if (!trimmed) return true;

  if (typeof document !== "undefined") {
    try {
      const probe = document.createElement("video");
      const canPlayMp4 = probe.canPlayType(`audio/mp4; codecs="${trimmed}"`);
      if (canPlayMp4 === "probably" || canPlayMp4 === "maybe") return true;
      const canPlayWebm = probe.canPlayType(`audio/webm; codecs="${trimmed}"`);
      if (canPlayWebm === "probably" || canPlayWebm === "maybe") return true;
      if (UNSUPPORTED_SURROUND_CODEC_RE.test(trimmed)) return false;
    } catch {
      // Fall back to heuristic below
    }
  }

  if (UNSUPPORTED_SURROUND_CODEC_RE.test(trimmed)) return false;
  if (WIDELY_SUPPORTED_AUDIO_CODEC_RE.test(trimmed)) return true;
  return true;
}

/**
 * Picks the best playable HLS audio track index, preferring browser-supported AAC/Opus tracks
 * over unsupported Dolby/DTS tracks while respecting default track preference when playable.
 */
export function pickBestHlsAudioTrackIndex(
  tracks: ReadonlyArray<HlsAudioTrackLike>,
  currentIndex: number,
): number {
  if (!tracks.length) return -1;

  const currentTrack = currentIndex >= 0 && currentIndex < tracks.length ? tracks[currentIndex] : null;
  if (currentTrack && isLikelyPlayableAudioCodec(currentTrack.audioCodec)) {
    return currentIndex;
  }

  // Prefer default playable track first
  const defaultPlayable = tracks.findIndex(
    (t) => t.default && isLikelyPlayableAudioCodec(t.audioCodec),
  );
  if (defaultPlayable >= 0) return defaultPlayable;

  // Prefer any explicitly playable AAC/Opus track
  const aacPlayable = tracks.findIndex(
    (t) => t.audioCodec && WIDELY_SUPPORTED_AUDIO_CODEC_RE.test(t.audioCodec),
  );
  if (aacPlayable >= 0) return aacPlayable;

  // Fall back to any track not flagged as unsupported surround
  const anyPlayable = tracks.findIndex((t) => isLikelyPlayableAudioCodec(t.audioCodec));
  if (anyPlayable >= 0) return anyPlayable;

  return currentIndex >= 0 && currentIndex < tracks.length ? currentIndex : 0;
}

/**
 * Ensures at least one native `video.audioTracks` entry is enabled on browsers that expose it
 * (e.g. Safari/WebKit). Returns true if a previously disabled audio track was activated.
 */
export function ensureNativeAudioTrackEnabled(
  video: AudioMetricsVideoElement | null | undefined,
): boolean {
  const tracks = video?.audioTracks;
  if (!tracks || tracks.length === 0) return false;

  for (let i = 0; i < tracks.length; i++) {
    if (tracks[i]?.enabled) return false;
  }

  // No track was enabled — activate the first available audio track
  const first = tracks[0];
  if (first) {
    try {
      first.enabled = true;
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Switches to a specific native `video.audioTracks` index, disabling all others.
 */
export function selectNativeAudioTrack(
  video: AudioMetricsVideoElement | null | undefined,
  targetIndex: number,
): boolean {
  const tracks = video?.audioTracks;
  if (!tracks || targetIndex < 0 || targetIndex >= tracks.length) return false;
  let changed = false;
  for (let i = 0; i < tracks.length; i++) {
    const track = tracks[i];
    if (!track) continue;
    const nextEnabled = i === targetIndex;
    if (track.enabled !== nextEnabled) {
      try {
        track.enabled = nextEnabled;
        changed = true;
      } catch {
        // Ignore read-only track errors
      }
    }
  }
  return changed;
}

/**
 * Captures a cross-browser snapshot of audio/video decoding progress from an HTMLVideoElement.
 */
export function captureAudioDecodeSnapshot(
  video: AudioMetricsVideoElement,
  nowMs: number = Date.now(),
): AudioDecodeSnapshot {
  const audioBytes =
    typeof video.webkitAudioDecodedByteCount === "number" &&
    Number.isFinite(video.webkitAudioDecodedByteCount)
      ? video.webkitAudioDecodedByteCount
      : null;

  const videoBytes =
    typeof video.webkitVideoDecodedByteCount === "number" &&
    Number.isFinite(video.webkitVideoDecodedByteCount)
      ? video.webkitVideoDecodedByteCount
      : null;

  const mozHasAudio = typeof video.mozHasAudio === "boolean" ? video.mozHasAudio : null;

  let audioTrackCount: number | null = null;
  let enabledAudioTrackCount: number | null = null;
  if (video.audioTracks && typeof video.audioTracks.length === "number") {
    audioTrackCount = video.audioTracks.length;
    let enabled = 0;
    for (let i = 0; i < video.audioTracks.length; i++) {
      if (video.audioTracks[i]?.enabled) enabled++;
    }
    enabledAudioTrackCount = enabled;
  }

  return {
    timestampMs: nowMs,
    currentTime: Number.isFinite(video.currentTime) ? video.currentTime : 0,
    audioBytes,
    videoBytes,
    mozHasAudio,
    audioTrackCount,
    enabledAudioTrackCount,
  };
}

/**
 * Evaluates whether an actively playing, unmuted video has lost sound or is playing video-only.
 * Designed to avoid false positives during startup buffering, pauses, or muted playback.
 */
export function evaluateAudioHealth(params: {
  baseline: AudioDecodeSnapshot;
  current: AudioDecodeSnapshot;
  peakAudioBytes: number;
  isPlayingUnmuted: boolean;
  minInitialWatchSeconds?: number;
  minDropoutSeconds?: number;
}): AudioHealthEvaluation {
  const {
    baseline,
    current,
    peakAudioBytes,
    isPlayingUnmuted,
    minInitialWatchSeconds = 3.0,
    minDropoutSeconds = 4.0,
  } = params;

  if (!isPlayingUnmuted) {
    return { status: "healthy" };
  }

  const playbackAdvanced = current.currentTime - baseline.currentTime;
  const elapsedSeconds = (current.timestampMs - baseline.timestampMs) / 1000;

  // Require real forward video playback (not stalled/buffering) before flagging missing audio
  if (playbackAdvanced < 1.5 || elapsedSeconds < 1.5) {
    return { status: "healthy" };
  }

  // Firefox explicit no-audio signal once video has played past startup
  if (current.mozHasAudio === false && playbackAdvanced >= minInitialWatchSeconds) {
    return { status: "lost", reason: "no-audio-track" };
  }

  // WebKit/Safari explicit 0 audio tracks or all audio tracks disabled
  if (
    current.audioTrackCount !== null &&
    (current.audioTrackCount === 0 || current.enabledAudioTrackCount === 0) &&
    playbackAdvanced >= minInitialWatchSeconds
  ) {
    return { status: "lost", reason: "no-audio-track" };
  }

  // Chromium audio byte counter checks
  if (current.audioBytes !== null) {
    // Audio bytes actively increasing -> completely healthy
    if (baseline.audioBytes !== null && current.audioBytes > baseline.audioBytes) {
      return { status: "healthy" };
    }

    const videoIsDecoding =
      current.videoBytes === null ||
      baseline.videoBytes === null ||
      current.videoBytes > baseline.videoBytes;

    // Case 1: Video started and played >3s unmuted with zero decoded audio bytes ever
    if (
      peakAudioBytes === 0 &&
      current.audioBytes === 0 &&
      videoIsDecoding &&
      playbackAdvanced >= minInitialWatchSeconds
    ) {
      return { status: "lost", reason: "no-audio-start" };
    }

    // Case 2: Mid-playback audio dropout — audio decoded previously, now frozen while video keeps playing
    if (
      peakAudioBytes > 0 &&
      baseline.audioBytes !== null &&
      current.audioBytes === baseline.audioBytes &&
      videoIsDecoding &&
      playbackAdvanced >= minDropoutSeconds
    ) {
      return { status: "lost", reason: "audio-dropout" };
    }
  }

  return { status: "healthy" };
}

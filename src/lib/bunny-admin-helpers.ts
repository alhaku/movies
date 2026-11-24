export type VideoProvider = "bunny" | "yocinema" | "direct";

export type VideoValue = {
  provider: VideoProvider;
  bunny_library_id: string;
  bunny_video_id: string;
  yocinema_movie_id?: string;
  video_url: string;
  video_path: string;
  subtitle_url: string;
};

const BUNNY_EMBED_RE =
  /^https:\/\/(?:player|iframe)\.mediadelivery\.net\/(?:embed|play)\/(\d{1,15})\/([a-z0-9][a-z0-9-]{6,63})(?:[/?#].*)?$/i;

export function parseBunnyEmbedUrlClient(
  raw: string | null | undefined,
): { libraryId: string; videoId: string } | null {
  if (!raw) return null;
  const m = BUNNY_EMBED_RE.exec(raw.trim());
  if (!m?.[1] || !m?.[2]) return null;
  return { libraryId: m[1], videoId: m[2] };
}

export function buildMediaSourcePayload(
  video: VideoValue,
  extras?: {
    bunnyStatus?: string | null;
    bunnyThumb?: string | null;
    bunnyDuration?: number | null;
  },
) {
  const lib = video.bunny_library_id.trim();
  const vid = video.bunny_video_id.trim();
  if (video.provider === "bunny") {
    const canonicalUrl =
      lib && vid ? `https://player.mediadelivery.net/embed/${lib}/${vid}` : video.video_url.trim() || null;
    return {
      video_url: canonicalUrl,
      video_path: null,
      subtitle_url: video.subtitle_url.trim() || null,
      bunny_video_id: vid || null,
      bunny_status: extras?.bunnyStatus ?? null,
      bunny_thumbnail_url: extras?.bunnyThumb ?? null,
      bunny_duration_seconds: extras?.bunnyDuration ?? null,
      yocinema_movie_id: null,
    };
  }
  if (video.provider === "yocinema") {
    return {
      video_url: video.video_url.trim() || null,
      video_path: null,
      subtitle_url: video.subtitle_url.trim() || null,
      bunny_video_id: null,
      bunny_status: null,
      bunny_thumbnail_url: null,
      bunny_duration_seconds: null,
      yocinema_movie_id: video.yocinema_movie_id?.trim() || null,
    };
  }
  return {
    video_url: video.video_url.trim() || null,
    video_path: video.video_path.trim() || null,
    subtitle_url: video.subtitle_url.trim() || null,
    bunny_video_id: null,
    bunny_status: null,
    bunny_thumbnail_url: null,
    bunny_duration_seconds: null,
    yocinema_movie_id: null,
  };
}

const BUNNY_CDN_VIDEO_RE =
  /^https:\/\/[^/]+\.b-cdn\.net\/(?:[^/]+\/)*([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\/|$)/i;

export function hydrateVideoValueFromMediaSource(
  src:
    | {
        video_url?: string | null;
        video_path?: string | null;
        subtitle_url?: string | null;
        bunny_video_id?: string | null;
        yocinema_movie_id?: string | null;
      }
    | null
    | undefined,
  fallbackYocinemaId?: string | null,
): VideoValue {
  const parsed = parseBunnyEmbedUrlClient(src?.video_url);
  const cdnMatch = src?.video_url ? BUNNY_CDN_VIDEO_RE.exec(src.video_url.trim()) : null;
  const bunnyVideoId = src?.bunny_video_id?.trim() || parsed?.videoId || cdnMatch?.[1] || "";
  const bunnyLibraryId = parsed?.libraryId || "";
  const yocinemaId = src?.yocinema_movie_id?.trim() || fallbackYocinemaId?.trim() || "";

  let provider: VideoProvider = "bunny";
  if (bunnyVideoId) {
    provider = "bunny";
  } else if (src?.yocinema_movie_id || (!src?.video_url && !src?.video_path && fallbackYocinemaId)) {
    provider = "yocinema";
  } else if (src?.video_url || src?.video_path) {
    provider = "direct";
  }

  return {
    provider,
    bunny_library_id: bunnyLibraryId,
    bunny_video_id: bunnyVideoId,
    yocinema_movie_id: yocinemaId,
    video_url: parsed || cdnMatch ? "" : src?.video_url ?? "",
    video_path: src?.video_path ?? "",
    subtitle_url: src?.subtitle_url ?? "",
  };
}

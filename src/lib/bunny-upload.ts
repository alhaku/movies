import { Upload } from "tus-js-client";

export type BunnyAuth = { videoId: string; libraryId: string; expires: number; signature: string; endpoint: string };

/** Resumable direct-to-Bunny upload using a server-issued signature. */
export function uploadToBunny(file: File, auth: BunnyAuth, onProgress: (pct: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const up = new Upload(file, {
      endpoint: auth.endpoint,
      retryDelays: [0, 3000, 5000, 10000, 20000],
      chunkSize: 50 * 1024 * 1024,
      headers: {
        AuthorizationSignature: auth.signature,
        AuthorizationExpire: String(auth.expires),
        VideoId: auth.videoId,
        LibraryId: auth.libraryId,
      },
      metadata: { filetype: file.type, title: file.name },
      onError: reject,
      onProgress: (sent, total) => onProgress(Math.round((sent / total) * 100)),
      onSuccess: () => resolve(),
    });
    up.start();
  });
}

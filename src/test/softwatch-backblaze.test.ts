import { beforeEach, describe, expect, it } from "vitest";
import {
  clearBackblazeB2Caches,
  signBackblazePresignedGetUrl,
  uploadBackblazeStream,
  type BackblazeB2Config,
} from "@/lib/backblaze-b2.server";
import {
  buildSoftwatchBackblazePlayback,
  importSoftwatchItemToBackblaze,
  isSafeSoftwatchMediaUrl,
  lookupReadySoftwatchBackblazeMirror,
  resetSoftwatchBackblazeForTests,
  runSoftwatchBackblazeAutoTick,
  syncSoftwatchBackblazeCatalogIndex,
} from "@/lib/softwatch-backblaze.server";
import type { SoftwatchMirrorCatalogEntry } from "@/lib/softwatch-backup.server";

const TEST_S3_CONFIG: BackblazeB2Config = {
  keyId: "005a1b2c3d4e5f60000000001",
  applicationKey: "K005superSecretTestApplicationKey99",
  keyFormat: "app-key",
  transport: "s3",
  bucketName: "moviestream-archive",
  endpointOrigin: "https://s3.us-west-004.backblazeb2.com",
  region: "us-west-004",
  publicUrl: null,
  prefix: "softwatch",
};

const TEST_NATIVE_CONFIG: BackblazeB2Config = {
  keyId: "a1b2c3d4e5f6",
  applicationKey: "K005nativeMasterKeyTestSecret12345",
  keyFormat: "master-key",
  transport: "native-b2",
  bucketName: "moviestream-archive",
  endpointOrigin: "https://s3.us-west-004.backblazeb2.com",
  region: "us-west-004",
  publicUrl: "https://cdn.example-movies.com",
  prefix: "softwatch",
};

function makeChunkedStream(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const c of chunks) controller.enqueue(c);
      controller.close();
    },
  });
}

describe("Backblaze B2 Streaming Multipart & Presigned GET", () => {
  beforeEach(() => {
    clearBackblazeB2Caches();
    resetSoftwatchBackblazeForTests();
  });

  it("uses single PUT fast-path when stream fits within one part", async () => {
    const calls: Array<{ method: string; url: string; bytes: number }> = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      const bodyLen = init?.body instanceof Uint8Array ? init.body.byteLength : 0;
      calls.push({ method, url, bytes: bodyLen });
      return new Response(null, { status: 200, headers: { etag: '"single-etag-1"' } });
    };

    const payload = new Uint8Array(2048).fill(7);
    const result = await uploadBackblazeStream({
      config: TEST_S3_CONFIG,
      objectKey: "softwatch/movies/demo/video.mp4",
      stream: makeChunkedStream([payload]),
      contentType: "video/mp4",
      partSizeBytes: 4096,
      fetchImpl: mockFetch,
    });

    expect(result.ok).toBe(true);
    expect(result.multipart).toBe(false);
    expect(result.partsUploaded).toBe(1);
    expect(result.bytesUploaded).toBe(2048);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe("PUT");
  });

  it("streams multi-part S3 uploads and completes with sorted ETags", async () => {
    const calls: Array<{ method: string; url: string }> = [];
    let completedXml = "";

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      calls.push({ method, url });

      if (method === "POST" && url.includes("uploads=")) {
        return new Response(
          `<?xml version="1.0"?><InitiateMultipartUploadResult><UploadId>up-123</UploadId></InitiateMultipartUploadResult>`,
          { status: 200 },
        );
      }
      if (method === "PUT" && url.includes("uploadId=up-123")) {
        const partNum = new URL(url).searchParams.get("partNumber");
        return new Response(null, { status: 200, headers: { etag: `"etag-part-${partNum}"` } });
      }
      if (method === "POST" && url.includes("uploadId=up-123")) {
        completedXml = typeof init?.body === "string" ? init.body : "";
        return new Response(
          `<?xml version="1.0"?><CompleteMultipartUploadResult><ETag>"final-mp-etag"</ETag></CompleteMultipartUploadResult>`,
          { status: 200 },
        );
      }
      return new Response("unexpected", { status: 500 });
    };

    const chunks = [
      new Uint8Array(1500).fill(1),
      new Uint8Array(1500).fill(2),
      new Uint8Array(1500).fill(3),
    ];
    const progressEvents: number[] = [];

    const result = await uploadBackblazeStream({
      config: TEST_S3_CONFIG,
      objectKey: "softwatch/movies/epic/video.mp4",
      stream: makeChunkedStream(chunks),
      contentType: "video/mp4",
      partSizeBytes: 2048,
      onProgress: (uploaded) => progressEvents.push(uploaded),
      fetchImpl: mockFetch,
    });

    expect(result.ok).toBe(true);
    expect(result.multipart).toBe(true);
    expect(result.partsUploaded).toBe(3);
    expect(result.bytesUploaded).toBe(4500);
    expect(result.etag).toBe('"final-mp-etag"');
    expect(progressEvents).toEqual([2048, 4096, 4500]);
    expect(completedXml).toContain("<PartNumber>1</PartNumber>");
    expect(completedXml).toContain("<PartNumber>2</PartNumber>");
    expect(completedXml).toContain("<PartNumber>3</PartNumber>");
    expect(calls.map((c) => c.method)).toEqual(["POST", "PUT", "PUT", "PUT", "POST"]);
  });

  it("aborts S3 multipart upload cleanly if a part upload fails mid-stream", async () => {
    const methodsSeen: string[] = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      methodsSeen.push(`${method}:${new URL(url).search}`);

      if (method === "POST" && url.includes("uploads=")) {
        return new Response(
          `<InitiateMultipartUploadResult><UploadId>abort-me</UploadId></InitiateMultipartUploadResult>`,
          { status: 200 },
        );
      }
      if (method === "PUT" && url.includes("partNumber=1")) {
        return new Response(null, { status: 200, headers: { etag: '"p1"' } });
      }
      if (method === "PUT" && url.includes("partNumber=2")) {
        return new Response("Storage error", { status: 503 });
      }
      if (method === "DELETE" && url.includes("uploadId=abort-me")) {
        return new Response(null, { status: 204 });
      }
      return new Response("unexpected", { status: 500 });
    };

    const chunks = [new Uint8Array(2048).fill(5), new Uint8Array(2048).fill(6)];

    await expect(
      uploadBackblazeStream({
        config: TEST_S3_CONFIG,
        objectKey: "softwatch/movies/fail-case/video.mp4",
        stream: makeChunkedStream(chunks),
        contentType: "video/mp4",
        partSizeBytes: 2048,
        maxPartRetries: 0,
        fetchImpl: mockFetch,
      }),
    ).rejects.toThrow(/UploadPart #2 failed/i);

    expect(methodsSeen.some((m) => m.startsWith("DELETE:") && m.includes("uploadId=abort-me"))).toBe(
      true,
    );
  });

  it("uploads S3 multipart parts in parallel with UNSIGNED-PAYLOAD, retries transient 503, and sorts ETags", async () => {
    let inFlightPuts = 0;
    let peakInFlightPuts = 0;
    let part2Attempts = 0;
    let completedXml = "";
    const seenPayloadHashes: string[] = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();

      if (method === "POST" && url.includes("uploads=")) {
        return new Response(
          `<InitiateMultipartUploadResult><UploadId>par-1</UploadId></InitiateMultipartUploadResult>`,
          { status: 200 },
        );
      }
      if (method === "PUT" && url.includes("uploadId=par-1")) {
        const headers = new Headers(init?.headers);
        seenPayloadHashes.push(headers.get("x-amz-content-sha256") ?? "");
        const partNum = Number(new URL(url).searchParams.get("partNumber"));
        inFlightPuts += 1;
        peakInFlightPuts = Math.max(peakInFlightPuts, inFlightPuts);
        // Deliberately delay earlier parts so later parts finish out of order
        const delayMs = partNum === 1 ? 35 : partNum === 2 ? 25 : 5;
        await new Promise((r) => setTimeout(r, delayMs));
        inFlightPuts -= 1;

        if (partNum === 2 && part2Attempts === 0) {
          part2Attempts += 1;
          return new Response("Temporary busy", { status: 503 });
        }
        return new Response(null, { status: 200, headers: { etag: `"etag-p${partNum}"` } });
      }
      if (method === "POST" && url.includes("uploadId=par-1")) {
        completedXml = typeof init?.body === "string" ? init.body : "";
        return new Response(
          `<CompleteMultipartUploadResult><ETag>"par-final"</ETag></CompleteMultipartUploadResult>`,
          { status: 200 },
        );
      }
      return new Response("unexpected", { status: 500 });
    };

    const chunks = [
      new Uint8Array(2048).fill(1),
      new Uint8Array(2048).fill(2),
      new Uint8Array(2048).fill(3),
      new Uint8Array(2048).fill(4),
    ];

    const result = await uploadBackblazeStream({
      config: TEST_S3_CONFIG,
      objectKey: "softwatch/movies/parallel-test/video.mp4",
      stream: makeChunkedStream(chunks),
      contentType: "video/mp4",
      partSizeBytes: 2048,
      partConcurrency: 4,
      maxPartRetries: 2,
      fetchImpl: mockFetch,
    });

    expect(result.ok).toBe(true);
    expect(result.partsUploaded).toBe(4);
    expect(result.bytesUploaded).toBe(8192);
    expect(peakInFlightPuts).toBeGreaterThan(1);
    expect(part2Attempts).toBe(1);
    expect(seenPayloadHashes.every((h) => h === "UNSIGNED-PAYLOAD")).toBe(true);

    const p1Idx = completedXml.indexOf("<PartNumber>1</PartNumber>");
    const p2Idx = completedXml.indexOf("<PartNumber>2</PartNumber>");
    const p3Idx = completedXml.indexOf("<PartNumber>3</PartNumber>");
    const p4Idx = completedXml.indexOf("<PartNumber>4</PartNumber>");
    expect(p1Idx).toBeGreaterThan(-1);
    expect(p1Idx).toBeLessThan(p2Idx);
    expect(p2Idx).toBeLessThan(p3Idx);
    expect(p3Idx).toBeLessThan(p4Idx);
  });

  it("supports Native B2 Large File API parallel uploads with upload-part URL reuse", async () => {
    let finishPayload: { fileId?: string; partSha1Array?: string[] } | null = null;
    let getUploadPartUrlCalls = 0;
    const uploadedPartsBySha = new Map<number, string>();

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("b2_authorize_account")) {
        return new Response(
          JSON.stringify({
            accountId: "a1b2c3d4e5f6",
            authorizationToken: "native-auth-tok",
            apiUrl: "https://api004.backblazeb2.com",
            downloadUrl: "https://f004.backblazeb2.com",
            allowed: { bucketId: "bkt-1", bucketName: "moviestream-archive" },
          }),
          { status: 200 },
        );
      }
      if (url.includes("b2_start_large_file")) {
        return new Response(JSON.stringify({ fileId: "4_zlarge_123" }), { status: 200 });
      }
      if (url.includes("b2_get_upload_part_url")) {
        getUploadPartUrlCalls += 1;
        return new Response(
          JSON.stringify({
            uploadUrl: `https://pod-004.backblazeb2.com/b2api/v2/b2_upload_part/slot-${getUploadPartUrlCalls}`,
            authorizationToken: `part-tok-${getUploadPartUrlCalls}`,
          }),
          { status: 200 },
        );
      }
      if (url.includes("b2_upload_part")) {
        const headers = new Headers(init?.headers);
        const partNumber = Number(headers.get("X-Bz-Part-Number"));
        const sha1 = headers.get("X-Bz-Content-Sha1") ?? "";
        uploadedPartsBySha.set(partNumber, sha1);
        await new Promise((r) => setTimeout(r, partNumber === 1 ? 20 : 4));
        return new Response(JSON.stringify({ partNumber }), { status: 200 });
      }
      if (url.includes("b2_finish_large_file")) {
        finishPayload = JSON.parse(String(init?.body ?? "{}")) as {
          fileId?: string;
          partSha1Array?: string[];
        };
        return new Response(JSON.stringify({ fileId: "4_zlarge_123" }), { status: 200 });
      }
      return new Response("unexpected", { status: 500 });
    };

    const result = await uploadBackblazeStream({
      config: TEST_NATIVE_CONFIG,
      objectKey: "softwatch/movies/native-test/video.mp4",
      stream: makeChunkedStream([
        new Uint8Array(2048).fill(1),
        new Uint8Array(2048).fill(2),
        new Uint8Array(2048).fill(3),
        new Uint8Array(1024).fill(4),
      ]),
      contentType: "video/mp4",
      partSizeBytes: 2048,
      partConcurrency: 2,
      fetchImpl: mockFetch,
    });

    expect(result.ok).toBe(true);
    expect(result.multipart).toBe(true);
    expect(result.partsUploaded).toBe(4);
    expect(result.bytesUploaded).toBe(7168);
    expect(getUploadPartUrlCalls).toBeLessThanOrEqual(2);
    expect(finishPayload?.fileId).toBe("4_zlarge_123");
    expect(finishPayload?.partSha1Array).toEqual([
      uploadedPartsBySha.get(1),
      uploadedPartsBySha.get(2),
      uploadedPartsBySha.get(3),
      uploadedPartsBySha.get(4),
    ]);
  });

  it("generates AWS SigV4 presigned GET URLs without leaking the applicationKey", () => {
    const signedUrl = signBackblazePresignedGetUrl({
      config: TEST_S3_CONFIG,
      objectKey: "softwatch/movies/sample/video.mp4",
      expiresSeconds: 1800,
      now: new Date("2026-06-01T12:00:00Z"),
    });

    expect(signedUrl).not.toBeNull();
    const parsed = new URL(signedUrl!);
    expect(parsed.origin).toBe("https://s3.us-west-004.backblazeb2.com");
    expect(parsed.pathname).toBe("/moviestream-archive/softwatch/movies/sample/video.mp4");
    expect(parsed.searchParams.get("X-Amz-Algorithm")).toBe("AWS4-HMAC-SHA256");
    expect(parsed.searchParams.get("X-Amz-Expires")).toBe("1800");
    expect(parsed.searchParams.get("X-Amz-Signature")).toMatch(/^[a-f0-9]{64}$/);
    expect(signedUrl).not.toContain(TEST_S3_CONFIG.applicationKey);
  });
});

describe("SoftWatch -> Backblaze B2 Full Movie Pipeline & Security", () => {
  beforeEach(() => {
    clearBackblazeB2Caches();
    resetSoftwatchBackblazeForTests();
  });

  it("blocks private, loopback, link-local, metadata, and credentialed URLs", () => {
    expect(isSafeSoftwatchMediaUrl("https://cdn.softwatch-media.com/movies/123.mp4")).toBe(true);
    expect(isSafeSoftwatchMediaUrl("http://127.0.0.1/movie.mp4")).toBe(false);
    expect(isSafeSoftwatchMediaUrl("http://localhost:8080/movie.mp4")).toBe(false);
    expect(isSafeSoftwatchMediaUrl("http://169.254.169.254/latest/meta-data/")).toBe(false);
    expect(isSafeSoftwatchMediaUrl("https://metadata.google.internal/computeMetadata/v1/")).toBe(
      false,
    );
    expect(isSafeSoftwatchMediaUrl("https://10.0.0.5/internal.mp4")).toBe(false);
    expect(isSafeSoftwatchMediaUrl("https://192.168.1.20/internal.mp4")).toBe(false);
    expect(isSafeSoftwatchMediaUrl("https://172.16.4.2/internal.mp4")).toBe(false);
    expect(isSafeSoftwatchMediaUrl("https://user:pass@cdn.example.com/video.mp4")).toBe(false);
    expect(isSafeSoftwatchMediaUrl("file:///etc/passwd")).toBe(false);
    expect(isSafeSoftwatchMediaUrl("http://2130706433/movie.mp4")).toBe(false);
  });

  it("imports full movie video, poster, backdrop, and metadata.json, deduplicates repeats, and builds playback", async () => {
    const uploadedObjects = new Map<string, { contentType: string; bytes: Uint8Array }>();

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();

      // Upstream SoftWatch poster, backdrop, and video
      if (url === "https://images.softwatch-cdn.example/poster-42.jpg") {
        return new Response(new Uint8Array(64).fill(0xaa), {
          status: 200,
          headers: { "content-type": "image/jpeg" },
        });
      }
      if (url === "https://images.softwatch-cdn.example/backdrop-42.webp") {
        return new Response(new Uint8Array(96).fill(0xbb), {
          status: 200,
          headers: { "content-type": "image/webp" },
        });
      }
      if (url === "https://media.softwatch-cdn.example/movies/42.mp4") {
        return new Response(
          makeChunkedStream([new Uint8Array(1200).fill(0x11), new Uint8Array(1200).fill(0x22)]),
          {
            status: 200,
            headers: { "content-type": "video/mp4", "content-length": "2400" },
          },
        );
      }

      // Backblaze B2 S3 endpoints
      if (url.startsWith("https://s3.us-west-004.backblazeb2.com/moviestream-archive/")) {
        const parsed = new URL(url);
        const key = decodeURIComponent(parsed.pathname.replace(/^\/moviestream-archive\//, ""));
        if (method === "HEAD") {
          const existing = uploadedObjects.get(key);
          return existing
            ? new Response(null, {
                status: 200,
                headers: {
                  "content-length": String(existing.bytes.byteLength),
                  "content-type": existing.contentType,
                },
              })
            : new Response(null, { status: 404 });
        }
        if (method === "PUT") {
          const rawBody = init?.body;
          const bytes =
            rawBody instanceof Uint8Array
              ? rawBody
              : typeof rawBody === "string"
                ? new TextEncoder().encode(rawBody)
                : new Uint8Array();
          const headers = new Headers(init?.headers);
          uploadedObjects.set(key, {
            contentType: headers.get("content-type") ?? "application/octet-stream",
            bytes,
          });
          return new Response(null, { status: 200, headers: { etag: '"ok-etag"' } });
        }
      }

      return new Response("Not Found", { status: 404 });
    };

    const sampleEntry: SoftwatchMirrorCatalogEntry = {
      externalId: "42",
      mediaType: "movie",
      title: "Shadow Horizon",
      description: "A rogue pilot defends an orbital relay station.",
      seriesId: null,
      seriesTitle: null,
      seriesDescription: null,
      seasonNumber: null,
      episodeNumber: null,
      seasonsCount: null,
      totalEpisodesCount: null,
      vjName: "VJ Junior",
      posterUrl: "https://images.softwatch-cdn.example/poster-42.jpg",
      backdropUrl: "https://images.softwatch-cdn.example/backdrop-42.webp",
      releaseYear: 2025,
      genres: ["Action", "Sci-Fi"],
      durationMinutes: 118,
      rawDuration: "1h 58m",
      language: "Luganda",
      rating: 8.4,
      quality: "1080p",
      size: "1.4 GB",
      requiresVip: false,
      director: "A. Director",
      country: "USA",
      ageRating: "PG-13",
      trailerUrl: "https://youtube.com/watch?v=demo",
      castMembers: ["Actor One", "Actor Two"],
      sourceUrl: "https://media.softwatch-cdn.example/movies/42.mp4",
    };

    const first = await importSoftwatchItemToBackblaze({
      entry: sampleEntry,
      config: TEST_S3_CONFIG,
      prefix: "softwatch",
      skipLiveEnrich: true,
      partSizeBytes: 4096,
      fetchImpl: mockFetch,
    });

    expect(first.ok).toBe(true);
    expect(first.action).toBe("imported");
    expect(first.bytesUploaded).toBe(2400);
    expect(first.videoKey).toBe("softwatch/movies/shadow-horizon-42/video.mp4");
    expect(first.metadataKey).toBe("softwatch/movies/shadow-horizon-42/metadata.json");

    expect(uploadedObjects.has("softwatch/movies/shadow-horizon-42/video.mp4")).toBe(true);
    expect(uploadedObjects.has("softwatch/movies/shadow-horizon-42/poster.jpg")).toBe(true);
    expect(uploadedObjects.has("softwatch/movies/shadow-horizon-42/backdrop.webp")).toBe(true);
    expect(uploadedObjects.has("softwatch/movies/shadow-horizon-42/metadata.json")).toBe(true);

    const metadataText = new TextDecoder().decode(
      uploadedObjects.get("softwatch/movies/shadow-horizon-42/metadata.json")!.bytes,
    );
    const metadataJson = JSON.parse(metadataText) as Record<string, unknown>;
    expect(metadataJson["title"]).toBe("Shadow Horizon");
    expect(metadataJson["translatorVj"]).toBe("VJ Junior");
    expect(metadataJson["genres"]).toEqual(["Action", "Sci-Fi"]);
    expect(metadataJson["castMembers"]).toEqual(["Actor One", "Actor Two"]);

    // Second import should be cleanly deduplicated without re-uploading
    const second = await importSoftwatchItemToBackblaze({
      entry: sampleEntry,
      config: TEST_S3_CONFIG,
      prefix: "softwatch",
      skipLiveEnrich: true,
      fetchImpl: mockFetch,
    });
    expect(second.ok).toBe(true);
    expect(second.action).toBe("skipped_duplicate");

    // Catalog index should publish ready manifest
    const idx = await syncSoftwatchBackblazeCatalogIndex({
      config: TEST_S3_CONFIG,
      prefix: "softwatch",
      fetchImpl: mockFetch,
    });
    expect(idx.ok).toBe(true);
    expect(idx.itemCount).toBe(1);
    expect(uploadedObjects.has("softwatch/catalog/index.json")).toBe(true);

    // Playback resolver should return a signed SigV4 URL for private bucket
    const readyRecord = await lookupReadySoftwatchBackblazeMirror("42", "movie");
    expect(readyRecord).not.toBeNull();
    const playback = await buildSoftwatchBackblazePlayback(readyRecord!, {
      config: TEST_S3_CONFIG,
      expiresInSeconds: 900,
    });
    expect(playback).not.toBeNull();
    expect(playback?.signed).toBe(true);
    expect(playback?.videoFormat).toBe("mp4");
    expect(playback?.url).toContain("X-Amz-Signature=");
  });

  it("skips auto-tick cleanly when Backblaze credentials are not configured instead of failing items", async () => {
    const prevKey = process.env["B2_KEY_ID"];
    const prevApp = process.env["B2_APPLICATION_KEY"];
    const prevBucket = process.env["B2_BUCKET_NAME"];
    delete process.env["B2_KEY_ID"];
    delete process.env["B2_APPLICATION_KEY"];
    delete process.env["B2_BUCKET_NAME"];
    try {
      const tick = await runSoftwatchBackblazeAutoTick({ trigger: "scheduled" });
      expect(tick.ok).toBe(false);
      expect(tick.failedCount).toBe(0);
      expect(tick.skippedReason).toMatch(/not configured/i);
    } finally {
      if (prevKey !== undefined) process.env["B2_KEY_ID"] = prevKey;
      if (prevApp !== undefined) process.env["B2_APPLICATION_KEY"] = prevApp;
      if (prevBucket !== undefined) process.env["B2_BUCKET_NAME"] = prevBucket;
    }
  });

  it("blocks upstream HTTP redirects targeting private metadata hosts", async () => {
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = (init?.method ?? "GET").toUpperCase();
      if (url === "https://evil-redirect.example/movie.mp4") {
        return new Response(null, {
          status: 302,
          headers: { location: "http://169.254.169.254/latest/meta-data/iam/" },
        });
      }
      if (method === "HEAD") return new Response(null, { status: 404 });
      return new Response("Not Found", { status: 404 });
    };

    const entry: SoftwatchMirrorCatalogEntry = {
      externalId: "999",
      mediaType: "movie",
      title: "Redirect Attack Test",
      description: "Test",
      seriesId: null,
      seriesTitle: null,
      seriesDescription: null,
      seasonNumber: null,
      episodeNumber: null,
      seasonsCount: null,
      totalEpisodesCount: null,
      vjName: null,
      posterUrl: null,
      backdropUrl: null,
      releaseYear: 2025,
      genres: ["Action"],
      durationMinutes: 90,
      rawDuration: null,
      language: null,
      rating: null,
      quality: null,
      size: null,
      requiresVip: false,
      director: "Test",
      country: null,
      ageRating: null,
      trailerUrl: null,
      castMembers: [],
      sourceUrl: "https://evil-redirect.example/movie.mp4",
    };

    const result = await importSoftwatchItemToBackblaze({
      entry,
      config: TEST_S3_CONFIG,
      prefix: "softwatch",
      skipLiveEnrich: true,
      fetchImpl: mockFetch,
    });

    expect(result.ok).toBe(false);
    expect(result.action).toBe("failed");
    expect(result.error).toMatch(/unsafe|non-public/i);
  });
});

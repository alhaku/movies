import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  inspectMp4BoxesFromBuffer,
  inspectMp4FileFastStart,
  optimizeMp4FileForFastStart,
} from "@/lib/mp4-faststart";

// Mock supabaseAdmin before importing storage-stream.server so we can assert exact concurrency coalescing counts
const { mockCreateSignedUrl, mockFromTable } = vi.hoisted(() => ({
  mockCreateSignedUrl: vi.fn(),
  mockFromTable: vi.fn(),
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    storage: {
      from: vi.fn(() => ({
        createSignedUrl: mockCreateSignedUrl,
      })),
    },
    from: mockFromTable,
  },
}));

import {
  applySafeStorageCdnOrigin,
  invalidateStreamMediaCaches,
  loadCachedMovieStreamBundleById,
  normalizeStorageCdnOrigin,
  probeRemoteMp4StreamingHealth,
  resolveSupabaseStorageStreamUrl,
} from "@/lib/storage-stream.server";

/** Helper to assemble a big-endian ISO-BMFF box (`size` + 4CC + `payload`). */
function makeBox(type: string, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + payload.byteLength);
  const view = new DataView(out.buffer);
  view.setUint32(0, out.byteLength, false);
  for (let i = 0; i < 4; i++) {
    out[4 + i] = type.charCodeAt(i);
  }
  out.set(payload, 8);
  return out;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.byteLength, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.byteLength;
  }
  return out;
}

function makeStcoBox(offsets: number[]): Uint8Array {
  const body = new Uint8Array(8 + offsets.length * 4);
  const view = new DataView(body.buffer);
  view.setUint32(0, 0, false); // version + flags
  view.setUint32(4, offsets.length, false);
  offsets.forEach((off, idx) => view.setUint32(8 + idx * 4, off, false));
  return makeBox("stco", body);
}

function makeCo64Box(offsets: number[]): Uint8Array {
  const body = new Uint8Array(8 + offsets.length * 8);
  const view = new DataView(body.buffer);
  view.setUint32(0, 0, false); // version + flags
  view.setUint32(4, offsets.length, false);
  offsets.forEach((off, idx) => {
    const hi = Math.floor(off / 4294967296);
    const lo = off >>> 0;
    view.setUint32(8 + idx * 8, hi >>> 0, false);
    view.setUint32(12 + idx * 8, lo, false);
  });
  return makeBox("co64", body);
}

/** Builds a synthetic valid MP4 buffer with `ftyp`, `mdat`, and nested `moov -> trak -> mdia -> minf -> stbl -> (stco, co64)`. */
function buildSyntheticMp4(order: "mdat-first" | "moov-first") {
  const ftyp = makeBox("ftyp", new Uint8Array([0x69, 0x73, 0x6f, 0x6d, 0, 0, 2, 0])); // 16 bytes
  const mdatPayload = new Uint8Array(4096);
  for (let i = 0; i < mdatPayload.length; i++) mdatPayload[i] = (i * 31) & 0xff;
  const mdat = makeBox("mdat", mdatPayload); // 4104 bytes

  const mdatStartWhenFirst = ftyp.byteLength; // 16
  const mdatSampleA = mdatStartWhenFirst + 8; // 24
  const mdatSampleB = mdatStartWhenFirst + 8 + 1024; // 1048

  const stbl = makeBox(
    "stbl",
    concatBytes([makeStcoBox([mdatSampleA, mdatSampleB]), makeCo64Box([mdatSampleA + 2048])]),
  );
  const minf = makeBox("minf", stbl);
  const mdia = makeBox("mdia", minf);
  const trak = makeBox("trak", mdia);
  const moov = makeBox("moov", trak);

  const bytes =
    order === "mdat-first"
      ? concatBytes([ftyp, mdat, moov])
      : concatBytes([ftyp, moov, mdat]);

  return {
    bytes,
    ftypSize: ftyp.byteLength,
    mdatSize: mdat.byteLength,
    moovSize: moov.byteLength,
    mdatPayload,
    initialStco: [mdatSampleA, mdatSampleB],
    initialCo64: [mdatSampleA + 2048],
  };
}

describe("MovieStream streaming architecture static audit", () => {
  const playerSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/ms/VideoPlayer.tsx"),
    "utf8",
  );
  const movieCardSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/ms/MovieCard.tsx"),
    "utf8",
  );
  const heroSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/components/ms/Hero.tsx"),
    "utf8",
  );
  const adminUploadSrc = fs.readFileSync(
    path.resolve(process.cwd(), "src/lib/admin-upload.ts"),
    "utf8",
  );

  it("uses native HTML5 <video preload='metadata' playsInline> and zero Blob / Supabase download() playback", () => {
    expect(playerSrc).toContain('preload="metadata"');
    expect(playerSrc).toContain("playsInline");
    expect(playerSrc).not.toContain('preload="auto"');
    expect(playerSrc).not.toContain("createObjectURL");
    expect(playerSrc).not.toContain("new Blob(");
    expect(playerSrc).not.toContain(".storage.from");
    expect(playerSrc).not.toContain(".download(");
  });

  it("does not speculatively pre-warm unselected catalog cards or Hero auto-rotated slides", () => {
    expect(movieCardSrc).not.toContain("warmMovieStream");
    expect(heroSrc).not.toMatch(/useEffect\([^)]*=>\s*\{[^}]*warmMovieStream/);
    expect(heroSrc).toContain("if (isAuthenticated) warmMovieStream");
  });

  it("applies MP4 Fast Start optimization and 1-year immutable Cache-Control on admin storage uploads", () => {
    expect(adminUploadSrc).toContain("optimizeMp4FileForFastStart");
    expect(adminUploadSrc).toContain('IMMUTABLE_STORAGE_CACHE_CONTROL = "31536000"');
    expect(adminUploadSrc).toContain("cacheControl: IMMUTABLE_STORAGE_CACHE_CONTROL");
  });
});

describe("MP4 Fast Start (moov before mdat) inspector & optimizer", () => {
  it("detects trailing moov, relocates it ahead of mdat, and shifts both stco and co64 offsets accurately", async () => {
    const sample = buildSyntheticMp4("mdat-first");

    // Prefix 64-byte probe detects non-faststart immediately
    const prefixCheck = inspectMp4BoxesFromBuffer(sample.bytes.subarray(0, 64), sample.bytes.byteLength);
    expect(prefixCheck.isMp4).toBe(true);
    expect(prefixCheck.fastStart).toBe(false);
    expect(prefixCheck.mdatOffset).toBe(sample.ftypSize);

    const file = new File([sample.bytes.buffer as ArrayBuffer], "blockbuster.mp4", {
      type: "video/mp4",
    });
    const before = await inspectMp4FileFastStart(file);
    expect(before.fastStart).toBe(false);
    expect(before.moovOffset).toBe(sample.ftypSize + sample.mdatSize);

    const result = await optimizeMp4FileForFastStart(file);
    expect(result.optimized).toBe(true);
    expect(result.fastStart).toBe(true);
    expect(result.reason).toBe("relocated-moov");
    expect(result.file.size).toBe(file.size);

    const readFileBytes = (blob: Blob): Promise<Uint8Array> =>
      new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
        reader.onerror = () => reject(reader.error ?? new Error("FileReader failed"));
        reader.readAsArrayBuffer(blob);
      });

    const outBuf = await readFileBytes(result.file);
    const after = inspectMp4BoxesFromBuffer(outBuf);
    expect(after.fastStart).toBe(true);
    expect(after.boxes.map((b) => b.type)).toEqual(["ftyp", "moov", "mdat"]);
    expect(after.moovOffset).toBe(sample.ftypSize);
    expect(after.mdatOffset).toBe(sample.ftypSize + sample.moovSize);

    // Verify mdat payload bytes are 100% preserved
    const outMdatPayload = outBuf.subarray(
      after.mdatOffset! + 8,
      after.mdatOffset! + 8 + sample.mdatPayload.byteLength,
    );
    expect(outMdatPayload).toEqual(sample.mdatPayload);

    // Verify stco and co64 chunk offsets were shifted by +moovSize
    const view = new DataView(outBuf.buffer, outBuf.byteOffset, outBuf.byteLength);
    const findFourCC = (fourcc: string) => {
      for (let i = after.moovOffset!; i < after.moovOffset! + after.moovSize! - 4; i++) {
        if (
          outBuf[i] === fourcc.charCodeAt(0) &&
          outBuf[i + 1] === fourcc.charCodeAt(1) &&
          outBuf[i + 2] === fourcc.charCodeAt(2) &&
          outBuf[i + 3] === fourcc.charCodeAt(3)
        ) {
          return i - 4;
        }
      }
      return -1;
    };

    const stcoPos = findFourCC("stco");
    expect(stcoPos).toBeGreaterThan(0);
    expect(view.getUint32(stcoPos + 16, false)).toBe(sample.initialStco[0]! + sample.moovSize);
    expect(view.getUint32(stcoPos + 20, false)).toBe(sample.initialStco[1]! + sample.moovSize);

    const co64Pos = findFourCC("co64");
    expect(co64Pos).toBeGreaterThan(0);
    const hi = view.getUint32(co64Pos + 16, false);
    const lo = view.getUint32(co64Pos + 20, false);
    expect(hi * 4294967296 + lo).toBe(sample.initialCo64[0]! + sample.moovSize);
  });

  it("treats an already-Fast-Start MP4 as a zero-copy no-op", async () => {
    const sample = buildSyntheticMp4("moov-first");
    const file = new File([sample.bytes.buffer as ArrayBuffer], "already-fast.mp4", {
      type: "video/mp4",
    });
    const res = await optimizeMp4FileForFastStart(file);
    expect(res.optimized).toBe(false);
    expect(res.fastStart).toBe(true);
    expect(res.reason).toBe("already-faststart");
    expect(res.file).toBe(file);
  });
});

describe("Concurrent multi-user Supabase Storage signed URL & metadata coalescing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    invalidateStreamMediaCaches();
  });

  it("coalesces 25 simultaneous premium viewers into 1 createSignedUrl call and returns identical CDN URLs", async () => {
    let callSeq = 0;
    mockCreateSignedUrl.mockImplementation(async (videoPath: string, ttl: number) => {
      callSeq += 1;
      await new Promise((r) => setTimeout(r, 15));
      return {
        data: {
          signedUrl: `https://project-ref.supabase.co/storage/v1/object/sign/videos/${videoPath}?token=shared-jwt-${callSeq}-${ttl}`,
        },
        error: null,
      };
    });

    const results = await Promise.all(
      Array.from({ length: 25 }, () =>
        resolveSupabaseStorageStreamUrl({
          videoPath: "movies/action-hit-2026.mp4",
          isPremium: true,
        }),
      ),
    );

    expect(mockCreateSignedUrl).toHaveBeenCalledTimes(1);
    const uniqueUrls = new Set(results.map((r) => r?.url));
    expect(uniqueUrls.size).toBe(1);
    expect(results[0]?.cacheBucket).toBe("premium");
    expect(results[0]?.url).toContain("token=shared-jwt-1-1800");
  });

  it("isolates free-preview signed URLs from premium cached URLs", async () => {
    mockCreateSignedUrl
      .mockResolvedValueOnce({
        data: {
          signedUrl:
            "https://project-ref.supabase.co/storage/v1/object/sign/videos/movies/hit.mp4?token=premium-jwt",
        },
        error: null,
      })
      .mockResolvedValueOnce({
        data: {
          signedUrl:
            "https://project-ref.supabase.co/storage/v1/object/sign/videos/movies/hit.mp4?token=preview-jwt",
        },
        error: null,
      });

    const premium = await resolveSupabaseStorageStreamUrl({
      videoPath: "movies/hit.mp4",
      isPremium: true,
    });
    const preview = await resolveSupabaseStorageStreamUrl({
      videoPath: "movies/hit.mp4",
      isPremium: false,
      previewRemainingSeconds: 120,
    });

    expect(mockCreateSignedUrl).toHaveBeenCalledTimes(2);
    expect(premium?.url).toContain("token=premium-jwt");
    expect(preview?.url).toContain("token=preview-jwt");
    expect(preview?.cacheBucket).toBe("preview");
    expect(preview?.ttlSeconds).toBeLessThanOrEqual(300);
  });

  it("rewrites Storage URLs to a safe HTTPS CDN origin with direct fallback and rejects unsafe origins", () => {
    const direct =
      "https://project-ref.supabase.co/storage/v1/object/sign/videos/movies/clip.mp4?token=abc123";

    const rewritten = applySafeStorageCdnOrigin(direct, "https://media.moviestream.example/");
    expect(rewritten.primary).toBe(
      "https://media.moviestream.example/storage/v1/object/sign/videos/movies/clip.mp4?token=abc123",
    );
    expect(rewritten.fallback).toBe(direct);
    expect(rewritten.cdnDomain).toBe("media.moviestream.example");

    // Reject unsafe/private/HTTP CDN origins
    expect(normalizeStorageCdnOrigin("http://media.moviestream.example")).toBeNull();
    expect(normalizeStorageCdnOrigin("https://127.0.0.1")).toBeNull();
    expect(normalizeStorageCdnOrigin("https://user:pass@media.moviestream.example")).toBeNull();
    const passthrough = applySafeStorageCdnOrigin(direct, "https://localhost:3000");
    expect(passthrough.primary).toBe(direct);
    expect(passthrough.fallback).toBeNull();
  });

  it("coalesces 20 simultaneous movie stream metadata DB lookups into a single Postgres read", async () => {
    const movieQuerySpy = vi.fn().mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 10));
      return {
        data: { id: "movie-hot-1", published: true, slug: "hot-movie", yocinema_id: null, title: "Hot Movie" },
      };
    });
    const mediaQuerySpy = vi.fn().mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 10));
      return {
        data: { id: "ms-1", movie_id: "movie-hot-1", video_path: "movies/hot.mp4", video_url: null },
      };
    });

    mockFromTable.mockImplementation((table: string) => ({
      select: () => ({
        eq: () => ({
          maybeSingle: table === "movies" ? movieQuerySpy : mediaQuerySpy,
        }),
      }),
    }));

    const bundles = await Promise.all(
      Array.from({ length: 20 }, () => loadCachedMovieStreamBundleById("movie-hot-1")),
    );

    expect(movieQuerySpy).toHaveBeenCalledTimes(1);
    expect(mediaQuerySpy).toHaveBeenCalledTimes(1);
    expect(bundles.every((b) => b.mediaSource?.video_path === "movies/hot.mp4")).toBe(true);
  });

  it("blocks private/loopback URLs in probeRemoteMp4StreamingHealth without making network calls", async () => {
    const res = await probeRemoteMp4StreamingHealth("http://127.0.0.1:3000/internal.mp4");
    expect(res.ok).toBe(false);
    expect(res.supportsRangeRequests).toBe(false);
    expect(res.error).toMatch(/safe public HTTPS/i);
  });
});

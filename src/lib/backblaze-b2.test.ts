import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearBackblazeB2Caches,
  extractB2RegionFromEndpoint,
  getBackblazeB2ConfigStatus,
  normalizeBackblazeCredentials,
  normalizeSafeB2Endpoint,
  putBackblazeObject,
  resolveBackblazeB2Config,
  sanitizeB2ObjectKey,
  signBackblazeS3Request,
  testBackblazeB2Connection,
} from "./backblaze-b2.server";
import {
  fetchSafeMediaImageBytes,
  syncRiveStreamCatalogToBackblaze,
  type BackblazeCatalogIndexDocument,
  type RichRiveStreamMetadataDocument,
} from "./rivestream-backblaze.server";

const mockResolveMobileBearerUser = vi.fn();
const mockRequireAdminAccess = vi.fn();
const mockLogAdminAction = vi.fn();

const VALID_APP_KEY_ID = "005a1b2c3d4e5f60000000001";
const VALID_APP_KEY_SECRET = "K005supersecretappkey9999999999";

vi.mock("./mobile-auth.server", async () => {
  const actual = await vi.importActual<typeof import("./mobile-auth.server")>(
    "./mobile-auth.server",
  );
  return {
    ...actual,
    resolveMobileBearerUser: (...args: unknown[]) => mockResolveMobileBearerUser(...args),
  };
});

vi.mock("./admin-auth.server", async () => {
  const actual = await vi.importActual<typeof import("./admin-auth.server")>(
    "./admin-auth.server",
  );
  return {
    ...actual,
    requireAdminAccess: (...args: unknown[]) => mockRequireAdminAccess(...args),
    logAdminAction: (...args: unknown[]) => mockLogAdminAction(...args),
  };
});

describe("Backblaze B2 S3-compatible client & security guards", () => {
  beforeEach(() => {
    clearBackblazeB2Caches();
    vi.clearAllMocks();
  });

  it("validates safe HTTPS endpoints and blocks private/loopback/SSRF targets", () => {
    expect(normalizeSafeB2Endpoint("s3.us-west-004.backblazeb2.com")).toBe(
      "https://s3.us-west-004.backblazeb2.com",
    );
    expect(normalizeSafeB2Endpoint("https://s3.eu-central-003.backblazeb2.com/")).toBe(
      "https://s3.eu-central-003.backblazeb2.com",
    );
    expect(extractB2RegionFromEndpoint("https://s3.us-east-005.backblazeb2.com")).toBe(
      "us-east-005",
    );

    expect(normalizeSafeB2Endpoint("http://s3.us-west-004.backblazeb2.com")).toBeNull();
    expect(normalizeSafeB2Endpoint("https://127.0.0.1")).toBeNull();
    expect(normalizeSafeB2Endpoint("https://169.254.169.254")).toBeNull();
    expect(normalizeSafeB2Endpoint("https://localhost:9000")).toBeNull();
    expect(normalizeSafeB2Endpoint("https://10.0.0.5")).toBeNull();
    expect(normalizeSafeB2Endpoint("https://user:pass@s3.us-west-004.backblazeb2.com")).toBeNull();
  });

  it("sanitizes object keys and blocks path traversal", () => {
    expect(sanitizeB2ObjectKey("rivestream/movies/533535/metadata.json")).toBe(
      "rivestream/movies/533535/metadata.json",
    );
    expect(sanitizeB2ObjectKey("/rivestream/tv/1396/poster.jpg")).toBe(
      "rivestream/tv/1396/poster.jpg",
    );
    expect(sanitizeB2ObjectKey("../etc/passwd")).toBeNull();
    expect(sanitizeB2ObjectKey("rivestream/../secret.json")).toBeNull();
    expect(sanitizeB2ObjectKey("rivestream\\windows\\path")).toBeNull();
    expect(sanitizeB2ObjectKey("")).toBeNull();
  });

  it("auto-normalizes prefixed/swapped Backblaze credentials and flags malformed keyIDs safely", () => {
    // Swapped keyID & applicationKey -> auto-corrected!
    const swapped = normalizeBackblazeCredentials(
      `applicationKey: "${VALID_APP_KEY_SECRET}"`,
      `keyID: ${VALID_APP_KEY_ID}`,
    );
    expect(swapped.swapped).toBe(true);
    expect(swapped.keyFormat).toBe("app-key");
    expect(swapped.keyId).toBe(VALID_APP_KEY_ID);
    expect(swapped.applicationKey).toBe(VALID_APP_KEY_SECRET);

    // 12-char Master Key -> detected cleanly
    const master = normalizeBackblazeCredentials("a1b2c3d4e5f6", "K005mastersecretvalue1234567890");
    expect(master.keyFormat).toBe("master-key");

    // Key name pasted instead of keyID -> safe format warning without leaking secret
    const bad = normalizeBackblazeCredentials("my-bucket-key-name", VALID_APP_KEY_SECRET);
    expect(bad.keyFormat).toBe("invalid-format");
    expect(bad.warning).toContain("does not match a Backblaze keyID");
    expect(bad.warning).not.toContain(VALID_APP_KEY_SECRET);
  });

  it("returns non-sensitive status without exposing keyId or applicationKey", () => {
    const status = getBackblazeB2ConfigStatus({
      B2_KEY_ID: VALID_APP_KEY_ID,
      B2_APPLICATION_KEY: VALID_APP_KEY_SECRET,
      B2_BUCKET_NAME: "moviestream-archive",
      B2_ENDPOINT: "https://s3.us-east-005.backblazeb2.com",
    });
    expect(status.configured).toBe(true);
    expect(status.keyFormat).toBe("app-key");
    expect(status.transport).toBe("s3");
    expect(status.bucketName).toBe("moviestream-archive");
    expect(status.endpointHost).toBe("s3.us-east-005.backblazeb2.com");
    expect(status.region).toBe("us-east-005");
    expect(JSON.stringify(status)).not.toContain(VALID_APP_KEY_ID);
    expect(JSON.stringify(status)).not.toContain(VALID_APP_KEY_SECRET);
  });

  it("produces valid AWS SigV4 signed headers for Backblaze B2 S3 requests", () => {
    const signed = signBackblazeS3Request({
      config: {
        keyId: VALID_APP_KEY_ID,
        applicationKey: VALID_APP_KEY_SECRET,
        bucketName: "ms-bucket",
        endpointOrigin: "https://s3.us-east-005.backblazeb2.com",
        region: "us-east-005",
      },
      method: "PUT",
      objectKey: "rivestream/movies/533535/metadata.json",
      body: JSON.stringify({ hello: "world" }),
      contentType: "application/json; charset=utf-8",
      now: new Date("2026-12-13T12:00:00.000Z"),
    });

    expect(signed.url).toBe(
      "https://s3.us-east-005.backblazeb2.com/ms-bucket/rivestream/movies/533535/metadata.json",
    );
    expect(signed.headers["x-amz-date"]).toBe("20261213T120000Z");
    expect(signed.headers["x-amz-content-sha256"]).toMatch(/^[0-9a-f]{64}$/);
    expect(signed.headers["Authorization"]).toMatch(
      new RegExp(
        `^AWS4-HMAC-SHA256 Credential=${VALID_APP_KEY_ID}/20261213/us-east-005/s3/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$`,
      ),
    );
  });

  it("auto-discovers s3ApiUrl via b2_authorize_account when B2_ENDPOINT is omitted", async () => {
    const mockFetch: typeof fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("b2_authorize_account")) {
        return new Response(
          JSON.stringify({
            accountId: "a1b2c3d4e5f6",
            authorizationToken: "4_token",
            apiUrl: "https://api003.backblazeb2.com",
            s3ApiUrl: "https://s3.eu-central-003.backblazeb2.com",
            downloadUrl: "https://f003.backblazeb2.com",
            allowed: { bucketName: "auto-bucket" },
          }),
          { status: 200 },
        );
      }
      if (url.includes("list-type=2")) {
        return new Response(
          `<?xml version="1.0"?><ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>rivestream/catalog/index.json</Key></Contents></ListBucketResult>`,
          { status: 200 },
        );
      }
      return new Response("", { status: 404 });
    }) as typeof fetch;

    const env = {
      B2_KEY_ID: "003a1b2c3d4e5f60000000001",
      B2_APPLICATION_KEY: "K003secretappkey000000000000000",
      B2_BUCKET_NAME: "auto-bucket",
    };
    const resolved = await resolveBackblazeB2Config(env, mockFetch);
    expect(resolved.endpointOrigin).toBe("https://s3.eu-central-003.backblazeb2.com");
    expect(resolved.region).toBe("eu-central-003");
    expect(resolved.transport).toBe("s3");

    const conn = await testBackblazeB2Connection(env, mockFetch);
    expect(conn.ok).toBe(true);
    expect(conn.bucketName).toBe("auto-bucket");
    expect(conn.sampleKeys).toEqual(["rivestream/catalog/index.json"]);
  });

  it("automatically uses Backblaze Native B2 API for 12-char Master Keys instead of failing S3 with Malformed Access Key Id", async () => {
    const mockFetch: typeof fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("b2_authorize_account")) {
        return new Response(
          JSON.stringify({
            accountId: "a1b2c3d4e5f6",
            authorizationToken: "4_native_token",
            apiUrl: "https://api005.backblazeb2.com",
            s3ApiUrl: "https://s3.us-east-005.backblazeb2.com",
            downloadUrl: "https://f005.backblazeb2.com",
            allowed: {},
          }),
          { status: 200 },
        );
      }
      if (url.includes("b2_list_buckets")) {
        return new Response(
          JSON.stringify({
            buckets: [{ bucketId: "bkt123456", bucketName: "master-bucket" }],
          }),
          { status: 200 },
        );
      }
      if (url.includes("b2_get_upload_url")) {
        return new Response(
          JSON.stringify({
            uploadUrl: "https://pod-050.backblazeb2.com/b2api/v2/b2_upload_file/bkt123456/c005",
            authorizationToken: "4_upload_tok",
          }),
          { status: 200 },
        );
      }
      if (url.includes("b2_upload_file")) {
        return new Response(JSON.stringify({ fileId: "f1", fileName: "rivestream/catalog/index.json" }), {
          status: 200,
        });
      }
      if (url.includes("b2_list_file_names")) {
        return new Response(
          JSON.stringify({ files: [{ fileName: "rivestream/catalog/index.json" }] }),
          { status: 200 },
        );
      }
      return new Response("Not Found", { status: 404 });
    }) as typeof fetch;

    const env = {
      B2_KEY_ID: "a1b2c3d4e5f6",
      B2_APPLICATION_KEY: "005masterkeysecretvalue1234567890",
      B2_BUCKET_NAME: "master-bucket",
      B2_ENDPOINT: "https://s3.us-east-005.backblazeb2.com",
    };

    const config = await resolveBackblazeB2Config(env, mockFetch);
    expect(config.transport).toBe("native-b2");

    const putRes = await putBackblazeObject({
      config,
      objectKey: "rivestream/catalog/index.json",
      body: JSON.stringify({ totalItems: 1 }),
      contentType: "application/json",
      fetchImpl: mockFetch,
    });
    expect(putRes.ok).toBe(true);
    expect(putRes.objectKey).toBe("rivestream/catalog/index.json");

    const conn = await testBackblazeB2Connection(env, mockFetch);
    expect(conn.ok).toBe(true);
    expect(conn.transport).toBe("native-b2");
    expect(conn.sampleKeys).toEqual(["rivestream/catalog/index.json"]);
  });

  it("blocks unsafe image URLs and non-image MIME types in fetchSafeMediaImageBytes", async () => {
    expect(await fetchSafeMediaImageBytes("http://127.0.0.1/poster.jpg")).toBeNull();
    expect(await fetchSafeMediaImageBytes("https://169.254.169.254/latest/meta-data")).toBeNull();

    const htmlFetch: typeof fetch = vi.fn(async () => {
      return new Response("<html>not an image</html>", {
        status: 200,
        headers: { "Content-Type": "text/html" },
      });
    }) as typeof fetch;
    expect(await fetchSafeMediaImageBytes("https://images.metahub.space/poster.jpg", htmlFetch)).toBeNull();
  });
});

describe("RiveStream -> Backblaze B2 complete metadata & image archiver", () => {
  beforeEach(() => {
    clearBackblazeB2Caches();
    vi.clearAllMocks();
  });

  it("fetches movies & TV shows with full details, seasons/episodes, and posters into Backblaze B2 with zero Bunny uploads", async () => {
    const uploadedObjects = new Map<string, { contentType: string; body: Uint8Array }>();
    const fakeJpeg = new Uint8Array(512).fill(0xff);

    const mockFetch: typeof fetch = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method ?? "GET").toUpperCase();

        // Backblaze S3 mock bucket
        if (url.startsWith("https://s3.us-east-005.backblazeb2.com/ms-b2-bucket/")) {
          const key = decodeURIComponent(
            url.replace("https://s3.us-east-005.backblazeb2.com/ms-b2-bucket/", "").split("?")[0] ?? "",
          );
          if (method === "HEAD") {
            return new Response(null, { status: uploadedObjects.has(key) ? 200 : 404 });
          }
          if (method === "GET") {
            const obj = uploadedObjects.get(key);
            if (!obj) return new Response("Not Found", { status: 404 });
            return new Response(new Uint8Array(obj.body), {
              status: 200,
              headers: { "Content-Type": obj.contentType },
            });
          }
          if (method === "PUT") {
            const ct =
              (init?.headers as Record<string, string> | undefined)?.["Content-Type"] ??
              "application/octet-stream";
            const rawBody = init?.body;
            const bytes =
              rawBody instanceof Uint8Array
                ? rawBody
                : typeof rawBody === "string"
                  ? Buffer.from(rawBody, "utf8")
                  : new Uint8Array(0);
            uploadedObjects.set(key, { contentType: ct, body: bytes });
            return new Response(null, { status: 200, headers: { etag: '"mock-etag"' } });
          }
        }

        // Cinemeta catalog feeds
        if (url.endsWith("/catalog/movie/top.json")) {
          return new Response(
            JSON.stringify({
              metas: [
                {
                  id: "tt6263850",
                  moviedb_id: 533535,
                  name: "Deadpool & Wolverine",
                  releaseInfo: "2024",
                  imdbRating: "7.7",
                  genres: ["Action", "Comedy"],
                  poster: "https://images.metahub.space/poster/medium/tt6263850/img",
                  background: "https://images.metahub.space/background/medium/tt6263850/img",
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (url.endsWith("/catalog/series/top.json")) {
          return new Response(
            JSON.stringify({
              metas: [
                {
                  id: "tt0903747",
                  moviedb_id: 1396,
                  name: "Breaking Bad",
                  releaseInfo: "2008-2013",
                  imdbRating: "9.5",
                  genres: ["Crime", "Drama"],
                  poster: "https://images.metahub.space/poster/medium/tt0903747/img",
                  background: "https://images.metahub.space/background/medium/tt0903747/img",
                },
              ],
            }),
            { status: 200 },
          );
        }

        // Cinemeta rich per-item meta
        if (url.includes("/meta/movie/tt6263850.json")) {
          return new Response(
            JSON.stringify({
              meta: {
                id: "tt6263850",
                moviedb_id: 533535,
                name: "Deadpool & Wolverine",
                description: "Full movie synopsis with Deadpool and Wolverine.",
                runtime: "128 min",
                country: "United States",
                director: ["Shawn Levy"],
                writer: ["Ryan Reynolds", "Rhett Reese"],
                cast: ["Ryan Reynolds", "Hugh Jackman"],
                trailers: [{ source: "73_1biulkYk", type: "Trailer" }],
              },
            }),
            { status: 200 },
          );
        }
        if (url.includes("/meta/series/tt0903747.json")) {
          return new Response(
            JSON.stringify({
              meta: {
                id: "tt0903747",
                moviedb_id: 1396,
                name: "Breaking Bad",
                description: "Chemistry teacher Walter White turns to cooking meth.",
                runtime: "47 min",
                country: "United States",
                cast: ["Bryan Cranston", "Aaron Paul"],
                videos: [
                  {
                    season: 1,
                    episode: 1,
                    name: "Pilot",
                    overview: "Walter White is diagnosed with terminal cancer.",
                    released: "2008-01-20T00:00:00.000Z",
                  },
                  {
                    season: 1,
                    episode: 2,
                    name: "Cat's in the Bag...",
                    overview: "Walt and Jesse attempt to tie up loose ends.",
                    released: "2008-01-27T00:00:00.000Z",
                  },
                ],
              },
            }),
            { status: 200 },
          );
        }

        // Poster / backdrop images
        if (url.startsWith("https://images.metahub.space/")) {
          return new Response(fakeJpeg, {
            status: 200,
            headers: { "Content-Type": "image/jpeg" },
          });
        }

        return new Response(JSON.stringify({ metas: [] }), { status: 200 });
      },
    ) as typeof fetch;

    const summary = await syncRiveStreamCatalogToBackblaze({
      includeMovies: true,
      includeSeries: true,
      maxItems: 10,
      uploadImages: true,
      syncToDatabase: false,
      env: {
        B2_KEY_ID: VALID_APP_KEY_ID,
        B2_APPLICATION_KEY: VALID_APP_KEY_SECRET,
        B2_BUCKET_NAME: "ms-b2-bucket",
        B2_ENDPOINT: "https://s3.us-east-005.backblazeb2.com",
        B2_PUBLIC_URL: "https://f005.backblazeb2.com/file/ms-b2-bucket",
      },
      fetchImpl: mockFetch,
    });

    expect(summary.ok).toBe(true);
    expect(summary.bunnyUploadsTriggered).toBe(0);
    expect(summary.moviesSynced).toBe(1);
    expect(summary.seriesSynced).toBe(1);
    expect(summary.metadataFilesUploaded).toBe(2);
    expect(summary.imagesUploaded).toBe(4); // 2 posters + 2 backdrops
    expect(summary.totalIndexedInBucket).toBe(2);

    // Verify movie metadata JSON stored in B2 contains all rich data
    const movieRaw = uploadedObjects.get("rivestream/movies/533535/metadata.json");
    expect(movieRaw).toBeDefined();
    const movieDoc = JSON.parse(
      Buffer.from(movieRaw!.body).toString("utf8"),
    ) as RichRiveStreamMetadataDocument;
    expect(movieDoc.title).toBe("Deadpool & Wolverine");
    expect(movieDoc.director).toBe("Shawn Levy");
    expect(movieDoc.runtimeMinutes).toBe(128);
    expect(movieDoc.castMembers).toEqual(["Ryan Reynolds", "Hugh Jackman"]);
    expect(movieDoc.trailerUrl).toBe("https://www.youtube.com/watch?v=73_1biulkYk");
    expect(movieDoc.storage.posterKey).toBe("rivestream/movies/533535/poster.jpg");
    expect(movieDoc.storage.posterPublicUrl).toBe(
      "https://f005.backblazeb2.com/file/ms-b2-bucket/rivestream/movies/533535/poster.jpg",
    );
    expect(movieDoc.rivestream.standard).toBe(
      "https://www.rivestream.app/embed?type=movie&id=533535",
    );

    // Verify TV series metadata JSON stored in B2 contains episodes + per-episode RiveStream URLs
    const tvRaw = uploadedObjects.get("rivestream/tv/1396/metadata.json");
    expect(tvRaw).toBeDefined();
    const tvDoc = JSON.parse(
      Buffer.from(tvRaw!.body).toString("utf8"),
    ) as RichRiveStreamMetadataDocument;
    expect(tvDoc.title).toBe("Breaking Bad");
    expect(tvDoc.episodesCount).toBe(2);
    expect(tvDoc.episodes?.[0]?.title).toBe("Pilot");
    expect(tvDoc.episodes?.[0]?.rivestream.standard).toBe(
      "https://www.rivestream.app/embed?type=tv&id=1396&season=1&episode=1",
    );

    // Verify master catalog index JSON
    const indexRaw = uploadedObjects.get("rivestream/catalog/index.json");
    expect(indexRaw).toBeDefined();
    const indexDoc = JSON.parse(
      Buffer.from(indexRaw!.body).toString("utf8"),
    ) as BackblazeCatalogIndexDocument;
    expect(indexDoc.totalItems).toBe(2);
    expect(indexDoc.moviesCount).toBe(1);
    expect(indexDoc.seriesCount).toBe(1);
  });

  it("enforces admin-only auth on /api/rivestream/backblaze", async () => {
    const { handleRiveStreamBackblazeRequest } = await import("@/routes/api/rivestream/backblaze");

    // 1. Unauthenticated -> 401
    mockResolveMobileBearerUser.mockResolvedValue(null);
    const unauth = await handleRiveStreamBackblazeRequest(
      new Request("https://watch.moviestream.ug/api/rivestream/backblaze", { method: "GET" }),
    );
    expect(unauth.status).toBe(401);

    // 2. Non-admin -> 403
    mockResolveMobileBearerUser.mockResolvedValue({
      userId: "user-1",
      email: "user@example.com",
      token: "tok",
    });
    mockRequireAdminAccess.mockRejectedValue(new Error("Forbidden"));
    const forbidden = await handleRiveStreamBackblazeRequest(
      new Request("https://watch.moviestream.ug/api/rivestream/backblaze", {
        method: "GET",
        headers: { Authorization: "Bearer tok" },
      }),
    );
    expect(forbidden.status).toBe(403);

    // 3. Verified admin -> 200 non-sensitive status
    mockRequireAdminAccess.mockResolvedValue({
      userId: "admin-1",
      email: "admin@example.com",
      aal: "aal2",
    });
    const ok = await handleRiveStreamBackblazeRequest(
      new Request("https://watch.moviestream.ug/api/rivestream/backblaze", {
        method: "GET",
        headers: { Authorization: "Bearer tok" },
      }),
    );
    expect(ok.status).toBe(200);
    const body = (await ok.json()) as { success: boolean; status: { prefix: string } };
    expect(body.success).toBe(true);
    expect(body.status.prefix).toBe("rivestream");
  });
});

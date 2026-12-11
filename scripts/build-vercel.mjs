import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distDir = path.join(repoRoot, "dist");
const clientDir = path.join(distDir, "client");
const serverDir = path.join(distDir, "server");
const vercelOutDir = path.join(repoRoot, ".vercel", "output");
const staticOutDir = path.join(vercelOutDir, "static");
const funcDir = path.join(vercelOutDir, "functions", "__ssr.func");
const funcServerDir = path.join(funcDir, "server");

// 1. Clean previous outputs and run Vite build with the Node/Vercel SSR config
fs.rmSync(distDir, { recursive: true, force: true });
fs.rmSync(vercelOutDir, { recursive: true, force: true });

const viteBin = path.join(repoRoot, "node_modules", "vite", "bin", "vite.js");
execFileSync(process.execPath, [viteBin, "build", "--config", "vite.vercel.config.ts"], {
  cwd: repoRoot,
  stdio: "inherit",
  env: { ...process.env, NODE_ENV: "production" },
});

if (!fs.existsSync(clientDir)) {
  throw new Error(`Expected client build output at ${clientDir}`);
}

const serverEntryCandidates = ["server.js", "index.js", "server.mjs", "index.mjs"];
const serverEntryFile = serverEntryCandidates.find((f) => fs.existsSync(path.join(serverDir, f)));
if (!serverEntryFile) {
  throw new Error(
    `Could not find server entry in ${serverDir} (checked ${serverEntryCandidates.join(", ")})`,
  );
}

// 2. Copy static client assets into .vercel/output/static
fs.mkdirSync(staticOutDir, { recursive: true });
fs.cpSync(clientDir, staticOutDir, { recursive: true });

// Remove Cloudflare-only metadata from Vercel static output if present
for (const cfOnly of ["_headers", ".assetsignore"]) {
  fs.rmSync(path.join(staticOutDir, cfOnly), { force: true });
}

// 3. Copy compiled Node SSR server bundle into .vercel/output/functions/__ssr.func/server
fs.mkdirSync(funcServerDir, { recursive: true });
fs.cpSync(serverDir, funcServerDir, { recursive: true });

// 3b. Copy SoftWatch catalog JSON snapshots into the SSR function package so disk reads also succeed on Vercel
const funcSoftwatchDir = path.join(funcDir, "public", "assets", "aistudio");
for (const jsonName of ["softwatch_catalog_index.json", "dashboard_96787ba3.json"]) {
  const srcJson = path.join(repoRoot, "public", "assets", "aistudio", jsonName);
  if (fs.existsSync(srcJson)) {
    fs.mkdirSync(funcSoftwatchDir, { recursive: true });
    fs.copyFileSync(srcJson, path.join(funcSoftwatchDir, jsonName));
  }
}

// 4. Write ESM package marker + Vercel Function config + Node HTTP <-> Web Fetch adapter
fs.writeFileSync(
  path.join(funcDir, "package.json"),
  JSON.stringify({ type: "module" }, null, 2) + "\n",
);

fs.writeFileSync(
  path.join(funcDir, ".vc-config.json"),
  JSON.stringify(
    {
      runtime: "nodejs22.x",
      handler: "index.mjs",
      launcherType: "Nodejs",
      shouldAddHelpers: false,
      supportsResponseStreaming: true,
      maxDuration: 300,
      regions: ["lhr1"],
    },
    null,
    2,
  ) + "\n",
);

const handlerSource = `import { Readable } from "node:stream";
import serverModule from "./server/${serverEntryFile}";

const server = serverModule?.default ?? serverModule;

function buildRequestUrl(req) {
  const protoHeader = req.headers["x-forwarded-proto"];
  const proto = (Array.isArray(protoHeader) ? protoHeader[0] : protoHeader)?.split(",")[0]?.trim() || "https";
  const hostHeader = req.headers["x-forwarded-host"] || req.headers["host"];
  const host = (Array.isArray(hostHeader) ? hostHeader[0] : hostHeader)?.split(",")[0]?.trim() || "localhost";
  const rawUrl = req.url || "/";
  return rawUrl.startsWith("http://") || rawUrl.startsWith("https://")
    ? rawUrl
    : \`\${proto}://\${host}\${rawUrl}\`;
}

function buildRequestHeaders(req) {
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const v of value) headers.append(key, v);
    } else {
      headers.set(key, value);
    }
  }
  return headers;
}

export default async function handler(req, res) {
  const controller = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) controller.abort();
  };
  res.on("close", onClose);

  try {
    const method = (req.method || "GET").toUpperCase();
    const hasBody = method !== "GET" && method !== "HEAD";
    const init = {
      method,
      headers: buildRequestHeaders(req),
      signal: controller.signal,
    };
    if (hasBody) {
      init.body = Readable.toWeb(req);
      init.duplex = "half";
    }

    const request = new Request(buildRequestUrl(req), init);
    const response = await server.fetch(request, process.env, undefined);

    res.statusCode = response.status;
    const setCookies =
      typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
    for (const [key, value] of response.headers.entries()) {
      if (key.toLowerCase() === "set-cookie") continue;
      res.setHeader(key, value);
    }
    if (setCookies.length > 0) {
      res.setHeader("set-cookie", setCookies);
    }

    if (method === "HEAD" || !response.body) {
      await response.body?.cancel().catch(() => {});
      res.end();
      return;
    }

    const nodeStream = Readable.fromWeb(response.body);
    await new Promise((resolve, reject) => {
      nodeStream.on("error", reject);
      res.on("error", reject);
      res.on("finish", resolve);
      res.on("close", resolve);
      nodeStream.pipe(res);
    });
  } catch (err) {
    if (controller.signal.aborted) {
      if (!res.writableEnded) res.end();
      return;
    }
    console.error("[Vercel SSR handler] error:", err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader("content-type", "text/plain; charset=utf-8");
    }
    if (!res.writableEnded) {
      res.end("Internal Server Error");
    }
  } finally {
    res.off("close", onClose);
  }
}
`;

fs.writeFileSync(path.join(funcDir, "index.mjs"), handlerSource);

// 5. Write Vercel Build Output API v3 config.json
const vercelConfig = {
  version: 3,
  routes: [
    {
      src: "^/assets/(.*)$",
      headers: {
        "Cache-Control": "public, max-age=31536000, immutable",
        "CDN-Cache-Control": "public, max-age=31536000, immutable",
        "Access-Control-Allow-Origin": "*",
        "Timing-Allow-Origin": "*",
      },
      continue: true,
    },
    {
      src: "^/images/(.*)$",
      headers: {
        "Cache-Control": "public, max-age=604800, stale-while-revalidate=86400",
        "CDN-Cache-Control": "public, max-age=2592000, stale-while-revalidate=86400",
        "Access-Control-Allow-Origin": "*",
      },
      continue: true,
    },
    {
      src: "^/(.*)\\.(svg|ico|png|jpg|jpeg|webp|avif|gif|woff2|woff|ttf|eot)$",
      headers: {
        "Cache-Control": "public, max-age=604800, stale-while-revalidate=86400",
        "CDN-Cache-Control": "public, max-age=2592000, stale-while-revalidate=86400",
        "Access-Control-Allow-Origin": "*",
      },
      continue: true,
    },
    {
      src: "^/api/(yocinema/image|yocinema-axis/poster|poster)$",
      headers: {
        "Cache-Control": "public, max-age=604800, s-maxage=2592000, stale-while-revalidate=604800",
        "CDN-Cache-Control": "public, max-age=2592000, stale-while-revalidate=604800, stale-if-error=2592000",
        "Access-Control-Allow-Origin": "*",
      },
      continue: true,
    },
    {
      src: "^/(account|admin|checkout|watch|auth|forgot-password|reset-password|_serverFn)(/.*)?$",
      headers: {
        "Cache-Control": "private, no-store, no-cache, must-revalidate",
        "CDN-Cache-Control": "no-store",
        Pragma: "no-cache",
      },
      continue: true,
    },
    {
      src: "^/api/(mobile/auth|mobile/account|mobile/payments|mobile/stream|mobile/download|mobile/health|movies/[^/]+/playback|movies/playback-failure|preview/.*|download|munowatch/play|yocinema/play|yocinema/download|public/marzpay/.*|cron/.*|local-db)(/.*)?$",
      headers: {
        "Cache-Control": "private, no-store, no-cache, must-revalidate",
        "CDN-Cache-Control": "no-store",
        Pragma: "no-cache",
      },
      continue: true,
    },
    {
      handle: "filesystem",
    },
    {
      src: "/(.*)",
      dest: "/__ssr",
    },
  ],
};

fs.writeFileSync(
  path.join(vercelOutDir, "config.json"),
  JSON.stringify(vercelConfig, null, 2) + "\n",
);

console.log(
  `[build-vercel] Ready: .vercel/output (static from dist/client, SSR function __ssr.func -> server/${serverEntryFile})`,
);

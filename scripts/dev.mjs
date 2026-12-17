import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const viteBin = path.join(repoRoot, "node_modules", "vite", "bin", "vite.js");
const extraArgs = process.argv.slice(2);
const hasHostArg = extraArgs.some((arg) => arg === "--host" || arg.startsWith("--host="));
const hasPortArg = extraArgs.some((arg) => arg === "--port" || arg.startsWith("--port="));
const hasConfigArg = extraArgs.some(
  (arg) => arg === "--config" || arg === "-c" || arg.startsWith("--config="),
);

// Run local dev server on Node.js SSR (vite.vercel.config.ts) instead of local
// Miniflare/workerd so dev never hits workerd kj-hyper TLS UnknownIssuer errors
// or local Worker socket limits, while `npm run build` / `bun run build` still
// uses vite.config.ts for Cloudflare Workers production deployments.
const viteArgs = [
  viteBin,
  "dev",
  ...(hasConfigArg ? [] : ["--config", "vite.vercel.config.ts"]),
  ...(hasHostArg ? [] : ["--host", "0.0.0.0"]),
  ...(hasPortArg ? [] : ["--port", "3000"]),
  ...extraArgs,
];

const devEnv = { ...process.env };
if (!devEnv.NODE_OPTIONS || !devEnv.NODE_OPTIONS.includes("--max-old-space-size")) {
  devEnv.NODE_OPTIONS = [devEnv.NODE_OPTIONS, "--max-old-space-size=1536"]
    .filter(Boolean)
    .join(" ");
}

const child = spawn(process.execPath, viteArgs, {
  cwd: repoRoot,
  env: devEnv,
  stdio: "inherit",
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    if (!child.killed) {
      child.kill(signal);
    }
  });
}

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
  } else {
    process.exit(code ?? 0);
  }
});

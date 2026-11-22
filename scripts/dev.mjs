import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const LINUX_CA_BUNDLES = [
  "/etc/ssl/certs/ca-certificates.crt",
  "/etc/pki/tls/certs/ca-bundle.crt",
  "/etc/ssl/ca-bundle.pem",
];

const env = { ...process.env };

// On Linux, Miniflare leaves workerd's `trustedCertificates` empty unless
// NODE_EXTRA_CA_CERTS is set BEFORE `@cloudflare/vite-plugin` imports `miniflare`.
// Pointing NODE_EXTRA_CA_CERTS at the host's system CA bundle ensures workerd's
// kj-hyper TLS client trusts all up-to-date OS root certificates.
if (process.platform === "linux" && !env["NODE_EXTRA_CA_CERTS"]) {
  for (const bundlePath of LINUX_CA_BUNDLES) {
    if (fs.existsSync(bundlePath)) {
      env["NODE_EXTRA_CA_CERTS"] = bundlePath;
      if (!env["SSL_CERT_FILE"]) {
        env["SSL_CERT_FILE"] = bundlePath;
      }
      break;
    }
  }
}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const viteBin = path.join(repoRoot, "node_modules", "vite", "bin", "vite.js");
const extraArgs = process.argv.slice(2);
const viteArgs = [viteBin, "dev", "--host", "0.0.0.0", "--port", "3000", ...extraArgs];

const child = spawn(process.execPath, viteArgs, {
  cwd: repoRoot,
  env,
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

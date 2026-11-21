// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// Never set ssr.external or resolve.external: the Worker has no runtime module resolution, so
// the build fails. Never add compression (compressPublicAssets, vite-plugin-compression):
// hosting already compresses at the edge.
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

function resolveNitroPreset(): "vercel" | "cloudflare-module" | "node-server" {
  if (process.env["VERCEL"]) return "vercel";
  if (process.env["CF_PAGES"] || process.env["CLOUDFLARE"]) return "cloudflare-module";
  return "node-server";
}

export default defineConfig({
  nitro: {
    preset: resolveNitroPreset(),
  },
  tanstackStart: {
    // Serve client bootstrap from src/client.tsx instead of node_modules default-entry/client.tsx
    client: { entry: "client" },
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
  vite: {
    optimizeDeps: {
      include: [
        "react",
        "react-dom",
        "react-dom/client",
        "react/jsx-runtime",
        "react/jsx-dev-runtime",
        "@tanstack/react-query",
        "@tanstack/react-router",
        "@tanstack/react-start",
        "@tanstack/react-start/client",
        "@tanstack/router-core",
        "@tanstack/history",
        "@supabase/supabase-js",
        "lucide-react",
        "sonner",
        "clsx",
        "tailwind-merge",
        "class-variance-authority",
        "zod",
        "@radix-ui/react-alert-dialog",
        "@radix-ui/react-checkbox",
        "@radix-ui/react-dialog",
        "@radix-ui/react-dropdown-menu",
        "@radix-ui/react-label",
        "@radix-ui/react-progress",
        "@radix-ui/react-slider",
        "@radix-ui/react-slot",
        "@radix-ui/react-select",
        "@radix-ui/react-switch",
        "@radix-ui/react-tabs",
        "recharts",
        "tus-js-client",
        "hls.js",
      ],
      exclude: ["drizzle-orm", "postgres", "h3-v2"],
    },
    server: {
      host: "0.0.0.0",
      port: 3000,
      allowedHosts: true,
      hmr: false,
    },
  },
});

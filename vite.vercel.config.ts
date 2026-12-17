import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import tsConfigPaths from "vite-tsconfig-paths";

export default defineConfig(({ command }) => {
  const isBuild = command === "build";

  return {
    plugins: [
      tailwindcss(),
      tsConfigPaths({ projects: ["./tsconfig.json"] }),
      tanstackStart({
        client: { entry: "client" },
        server: { entry: "server" },
        ...(!isBuild
          ? {
              router: {
                // Keep full route code-splitting in production builds, but avoid fragile
                // `?tsr-split=component` virtual module fetches in dev mode where HMR is disabled.
                codeSplittingOptions: {
                  defaultBehavior: [],
                  addHmr: false,
                },
              },
            }
          : {}),
        importProtection: {
          behavior: "error",
          client: {
            files: ["**/server/**"],
            specifiers: ["server-only"],
          },
        },
      }),
      viteReact(),
    ],
    resolve: {
      alias: {
        "@": fileURLToPath(new URL("./src", import.meta.url)),
      },
      dedupe: [
        "react",
        "react-dom",
        "react/jsx-runtime",
        "react/jsx-dev-runtime",
        "@tanstack/react-query",
        "@tanstack/query-core",
      ],
    },
    optimizeDeps: {
      include: [
        "react",
        "react-dom",
        "react-dom/client",
        "react/jsx-runtime",
        "react/jsx-dev-runtime",
        "@tanstack/react-query",
        "@tanstack/react-router",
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
      exclude: [
        "@tanstack/react-start",
        "@tanstack/react-start/client",
        "@tanstack/start-client-core",
        "@tanstack/start-storage-context",
        "drizzle-orm",
        "postgres",
        "h3-v2",
      ],
      ignoreOutdatedRequests: true,
    },
    ...(isBuild
      ? {
          ssr: {
            target: "node",
            noExternal: true,
          },
          environments: {
            ssr: {
              resolve: {
                noExternal: true,
              },
            },
          },
        }
      : {}),
    server: {
      host: "0.0.0.0",
      port: 3000,
      allowedHosts: true,
      hmr: false,
      watch: {
        ignored: ["**/android/**", "**/docs/**", "**/drizzle/**"],
      },
    },
  };
});

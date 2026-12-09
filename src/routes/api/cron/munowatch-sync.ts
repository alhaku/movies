import { createFileRoute } from "@tanstack/react-router";

const DISCONNECTED_RESPONSE = () =>
  new Response(
    JSON.stringify({
      ok: false,
      error: "Munowatch API is disconnected.",
      code: "API_DISCONNECTED",
    }),
    {
      status: 410,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    },
  );

export const Route = createFileRoute("/api/cron/munowatch-sync")({
  server: {
    handlers: {
      POST: async () => DISCONNECTED_RESPONSE(),
      GET: async () => DISCONNECTED_RESPONSE(),
    },
  },
});

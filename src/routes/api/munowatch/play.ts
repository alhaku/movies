import { createFileRoute } from "@tanstack/react-router";

const DISCONNECTED_RESPONSE = () =>
  new Response(
    JSON.stringify({
      ok: false,
      error: "Munowatch movie API is disconnected.",
      code: "API_DISCONNECTED",
    }),
    {
      status: 410,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    },
  );

export const Route = createFileRoute("/api/munowatch/play")({
  server: {
    handlers: {
      GET: async () => DISCONNECTED_RESPONSE(),
      HEAD: async () => DISCONNECTED_RESPONSE(),
    },
  },
});

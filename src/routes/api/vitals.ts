import { createFileRoute } from "@tanstack/react-router";
import { apiErrorResponse, buildStrictCorsHeaders } from "@/lib/http-security.server";
import { recordWebVitalsPayload, WebVitalsIngestSchema } from "@/lib/vitals.server";

const MAX_VITALS_BODY_BYTES = 8 * 1024;
const VITALS_ALLOWED_METHODS = ["POST", "OPTIONS"] as const;

export const Route = createFileRoute("/api/vitals")({
  server: {
    handlers: {
      OPTIONS: async ({ request }) => {
        return new Response(null, {
          status: 204,
          headers: {
            ...buildStrictCorsHeaders(request, VITALS_ALLOWED_METHODS),
            "Cache-Control": "no-store",
          },
        });
      },
      POST: async ({ request }) => {
        const contentLength = Number(request.headers.get("content-length") ?? "0");
        if (Number.isFinite(contentLength) && contentLength > MAX_VITALS_BODY_BYTES) {
          return apiErrorResponse(
            "Web Vitals payload exceeds maximum allowed size.",
            413,
            "PAYLOAD_TOO_LARGE",
            request,
          );
        }

        let rawText: string;
        try {
          rawText = await request.text();
        } catch {
          return apiErrorResponse("Invalid request body.", 400, "INVALID_JSON", request);
        }

        if (!rawText || new TextEncoder().encode(rawText).byteLength > MAX_VITALS_BODY_BYTES) {
          return apiErrorResponse(
            "Web Vitals payload is empty or too large.",
            rawText ? 413 : 400,
            rawText ? "PAYLOAD_TOO_LARGE" : "VALIDATION_ERROR",
            request,
          );
        }

        let json: unknown;
        try {
          json = JSON.parse(rawText);
        } catch {
          return apiErrorResponse("Malformed JSON payload.", 400, "INVALID_JSON", request);
        }

        const parsed = WebVitalsIngestSchema.safeParse(json);
        if (!parsed.success) {
          return apiErrorResponse(
            "Invalid Web Vitals metric payload.",
            400,
            "VALIDATION_ERROR",
            request,
          );
        }

        const result = await recordWebVitalsPayload(parsed.data);
        return new Response(
          JSON.stringify({ ok: true, accepted: result.accepted }),
          {
            status: 202,
            headers: {
              ...buildStrictCorsHeaders(request, VITALS_ALLOWED_METHODS),
              "content-type": "application/json; charset=utf-8",
              "cache-control": "private, no-store, no-cache",
              "cdn-cache-control": "no-store",
            },
          },
        );
      },
    },
  },
});

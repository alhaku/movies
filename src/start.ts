import { createStart, createCsrfMiddleware, createMiddleware } from "@tanstack/react-start";

import { isAbortError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";
import { attachSupabaseAuth } from "@/integrations/supabase/auth-attacher";

const errorMiddleware = createMiddleware().server(async ({ next, request }) => {
  try {
    return await next();
  } catch (error) {
    if (isAbortError(error, request)) {
      return new Response(null, { status: 499 });
    }
    if (error != null && typeof error === "object" && "statusCode" in error) {
      throw error;
    }
    const url = request?.url ?? "";
    const isServerFn =
      request?.headers?.get("x-tsr-serverfn") === "true" || url.includes("/_serverFn");
    if (isServerFn) {
      const msg = error instanceof Error ? error.message : "Server function failed";
      const status = msg.startsWith("Unauthorized") ? 401 : msg === "Forbidden" ? 403 : 500;
      return new Response(msg, {
        status,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }
    console.error(error);
    return new Response(renderErrorPage(), {
      status: 500,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  }
});

// Start installs this automatically when src/start.ts is absent; defining the
// file opts out, so re-add it explicitly to keep server functions protected
// from cross-site requests.
const csrfMiddleware = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === "serverFn",
});

// requestMiddleware runs on every request; functionMiddleware runs on TanStack Start
// server functions and attaches the active Supabase user Bearer token.
export const startInstance = createStart(() => ({
  functionMiddleware: [attachSupabaseAuth],
  requestMiddleware: [errorMiddleware, csrfMiddleware],
}));

// Timing-safe cron authentication using standard CRON_SECRET environment variables.
export async function authenticateCronRequest(request: Request): Promise<Response | null> {
  const currentSecret = process.env["CRON_SECRET"]?.trim();
  const previousSecret = process.env["CRON_SECRET_PREVIOUS"]?.trim();

  if (!currentSecret) {
    return new Response("Server configuration error: CRON_SECRET is not set", { status: 500 });
  }

  const match = /^Bearer ([^\s,]+)$/.exec(request.headers.get("authorization") ?? "");
  const token = match?.[1];
  if (!token) {
    return new Response("Unauthorized", { status: 401 });
  }

  const { createHash, timingSafeEqual } = await import("node:crypto");
  const digest = (value: string) => createHash("sha256").update(value, "utf8").digest();
  const providedDigest = digest(token);
  const currentMatches = timingSafeEqual(providedDigest, digest(currentSecret));
  const previousMatches = previousSecret
    ? timingSafeEqual(providedDigest, digest(previousSecret))
    : false;

  if (!currentMatches && !previousMatches) {
    return new Response("Unauthorized", { status: 401 });
  }

  return null;
}

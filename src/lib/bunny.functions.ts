import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { getServerEnv } from "./env.server";

const STATUS = ["created", "uploaded", "processing", "transcoding", "finished", "error", "upload-failed"] as const;
export type BunnyStatus = { status: string; progress: number; durationSeconds: number; thumbnailUrl: string | null; playable: boolean };

function cfg() {
  const libraryId = getServerEnv("BUNNY_STREAM_LIBRARY_ID");
  const apiKey = getServerEnv("BUNNY_STREAM_API_KEY");
  const cdn = getServerEnv("BUNNY_STREAM_CDN_HOSTNAME")?.replace(/^https?:\/\//, "").replace(/\/$/, "");
  if (!libraryId || !apiKey || !cdn) throw new Error("Bunny Stream is not configured");
  return { libraryId, apiKey, cdn };
}

async function assertAdmin(ctx: { supabase: any; userId: string }) {
  const { data } = await ctx.supabase.rpc("has_role", { _user_id: ctx.userId, _role: "admin" });
  if (!data) throw new Error("Forbidden");
}

async function sha256(s: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Admin: create a Bunny video and return a short-lived signed TUS upload authorisation (API key never leaves the server). */
export const createBunnyUpload = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ title: z.string().min(1).max(200) }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { libraryId, apiKey } = cfg();
    const res = await fetch(`https://video.bunnycdn.com/library/${libraryId}/videos`, {
      method: "POST",
      headers: { AccessKey: apiKey, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ title: data.title }),
    });
    if (!res.ok) {
      const body = await res.text();
      console.error(`Bunny create failed [${res.status}]: ${body}`);
      throw new Error(`Bunny Stream rejected the request [${res.status}]`);
    }
    const v = (await res.json()) as { guid: string };
    const expires = Math.floor(Date.now() / 1000) + 60 * 60 * 6;
    const signature = await sha256(`${libraryId}${apiKey}${expires}${v.guid}`);
    return { videoId: v.guid, libraryId, expires, signature, endpoint: "https://video.bunnycdn.com/tusupload" };
  });

/** Admin: read processing status, duration and thumbnail of a Bunny video. */
export const getBunnyStatus = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ videoId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<BunnyStatus> => {
    await assertAdmin(context);
    const { libraryId, apiKey, cdn } = cfg();
    const res = await fetch(`https://video.bunnycdn.com/library/${libraryId}/videos/${data.videoId}`, {
      headers: { AccessKey: apiKey, Accept: "application/json" },
    });
    if (!res.ok) throw new Error(`Bunny Stream status failed [${res.status}]`);
    const v = (await res.json()) as { status: number; encodeProgress: number; length: number; thumbnailFileName?: string; availableResolutions?: string };
    const status = STATUS[v.status] ?? "unknown";
    return {
      status,
      progress: v.encodeProgress ?? 0,
      durationSeconds: v.length ?? 0,
      thumbnailUrl: v.thumbnailFileName && v.status >= 3 ? `https://${cdn}/${data.videoId}/${v.thumbnailFileName}` : null,
      playable: v.status === 4 || (v.status === 3 && !!v.availableResolutions),
    };
  });

/** Admin: ask Bunny to download a video from a public URL into the library (server-side, no browser upload). */
export const bunnyFetchFromUrl = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ title: z.string().min(1).max(200), url: z.string().url().max(2000) }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { libraryId, apiKey } = cfg();
    const res = await fetch(`https://video.bunnycdn.com/library/${libraryId}/videos/fetch`, {
      method: "POST",
      headers: { AccessKey: apiKey, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ url: data.url, title: data.title }),
    });
    const body = await res.text();
    if (!res.ok) {
      console.error(`Bunny fetch failed [${res.status}]: ${body}`);
      throw new Error(`Bunny Stream couldn't fetch that link [${res.status}]`);
    }
    let id: string | undefined;
    try { const j = JSON.parse(body); id = j.id ?? j.guid ?? j.videoId; } catch { /* ignore */ }
    if (!id) { console.error(`Bunny fetch returned no id: ${body}`); throw new Error("Bunny Stream accepted the link but returned no video ID"); }
    return { videoId: id as string };
  });

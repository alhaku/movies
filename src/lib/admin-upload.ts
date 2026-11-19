import { supabase } from "@/integrations/supabase/client";

function key(file: File) {
  const ext = file.name.split(".").pop()?.toLowerCase() || "bin";
  return `${Date.now()}-${crypto.randomUUID()}.${ext}`;
}

/** Upload artwork and return a long-lived URL usable in <img>. */
export async function uploadArtwork(file: File) {
  const path = key(file);
  const { error } = await supabase.storage.from("artwork").upload(path, file, { contentType: file.type, upsert: false });
  if (error) throw error;
  const { data, error: e2 } = await supabase.storage.from("artwork").createSignedUrl(path, 60 * 60 * 24 * 365 * 10);
  if (e2 || !data) throw e2 ?? new Error("Could not create image URL");
  return data.signedUrl;
}

/** Upload a video to private storage; returns the storage path (served later via short-lived signed URLs). */
export async function uploadVideo(file: File, onProgress?: (pct: number) => void) {
  const path = key(file);
  onProgress?.(5);
  const { error } = await supabase.storage.from("videos").upload(path, file, { contentType: file.type, upsert: false });
  if (error) throw error;
  onProgress?.(100);
  return path;
}

export function slugify(s: string) {
  return s.toLowerCase().normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/[\s_]+/g, "-").replace(/-+/g, "-").slice(0, 80);
}

/** Turns spreadsheet rows (first row = headers) into movie import records. Pure & testable. */
export type ImportRow = {
  line: number; title: string; description: string; release_year: number; duration_minutes: number; age_rating: string;
  rating: number; director: string; cast: string[]; genres: string[]; categories: string[];
  poster_url: string; backdrop_url: string; trailer_url: string; video_url: string; video_file: string; error?: string;
};

export const TEMPLATE_HEADERS = ["title", "description", "release_year", "duration_minutes", "age_rating", "rating", "director", "cast", "genres", "categories", "poster_url", "backdrop_url", "trailer_url", "video_url", "video_file"];

const list = (s: string) => s.split(/[,;|]/).map((x) => x.trim()).filter(Boolean);
const isUrl = (s: string) => /^https?:\/\/\S+$/i.test(s);

export function parseRows(table: unknown[][]): ImportRow[] {
  if (table.length < 2) return [];
  const heads = (table[0] ?? []).map((h) => String(h ?? "").trim().toLowerCase().replace(/\s+/g, "_"));
  const out: ImportRow[] = [];
  table.slice(1).forEach((cells, i) => {
    const get = (k: string) => { const j = heads.indexOf(k); return j < 0 || cells[j] == null ? "" : String(cells[j]).trim(); };
    if (cells.every((c) => c == null || String(c).trim() === "")) return;
    const num = (k: string, d: number) => { const n = Number(get(k)); return get(k) && Number.isFinite(n) ? n : d; };
    const r: ImportRow = {
      line: i + 2, title: get("title"), description: get("description"), release_year: Math.round(num("release_year", new Date().getFullYear())),
      duration_minutes: Math.round(num("duration_minutes", 0)), age_rating: get("age_rating") || "PG-13",
      rating: Math.min(10, Math.max(0, num("rating", 7))), director: get("director"), cast: list(get("cast")),
      genres: list(get("genres")), categories: list(get("categories")), poster_url: get("poster_url"), backdrop_url: get("backdrop_url"),
      trailer_url: get("trailer_url"), video_url: get("video_url"), video_file: get("video_file"),
    };
    if (!r.title) r.error = "Missing title";
    else if (!r.video_url && !r.video_file) r.error = "Needs a video_url or video_file";
    else if (r.video_url && !isUrl(r.video_url)) r.error = "video_url must start with http(s)://";
    out.push(r);
  });
  return out;
}

export function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = []; let cell = ""; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(cell); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

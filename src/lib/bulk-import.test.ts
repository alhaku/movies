import { describe, expect, it } from "vitest";
import { parseCsv, parseRows } from "./bulk-import";

describe("bulk import rows", () => {
  it("rejects a row with no title", () => {
    expect(parseRows([["title", "video_url"], ["", "https://x.com/a.mp4"]])[0]!.error).toBe("Missing title");
  });
  it("rejects a row with neither video_url nor video_file", () => {
    expect(parseRows([["title"], ["My Film"]])[0]!.error).toBe("Needs a video_url or video_file");
  });
  it("accepts a row with a video file name and splits lists", () => {
    const r = parseRows([["Title", "Genres", "video_file"], ["My Film", "Action, Drama", "film.mp4"]])[0]!;
    expect(r.error).toBeUndefined();
    expect(r.genres).toEqual(["Action", "Drama"]);
  });
  it("parses quoted CSV cells", () => {
    expect(parseCsv('title,cast\n"A, B","x ""y"""')).toEqual([["title", "cast"], ["A, B", 'x "y"']]);
  });
});

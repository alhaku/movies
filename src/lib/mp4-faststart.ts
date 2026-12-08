// Pure TypeScript ISO-BMFF / MP4 Fast Start ("moov"-before-"mdat") inspector and optimizer.
// - Works in both browsers (using zero-copy File.slice() so multi-GB videos never load into RAM)
//   and Node.js / server probes (inspecting just the first 64 KB Range chunk of a remote MP4).
// - Safely relocates a trailing `moov` atom ahead of `mdat` while updating all `stco` (32-bit)
//   and `co64` (64-bit) sample chunk offset tables so browsers decode Frame 1 on the very first
//   HTTP 206 Byte-Range request instead of seeking to EOF first.

export type Mp4BoxInfo = {
  type: string;
  offset: number;
  size: number;
  headerSize: number;
};

export type Mp4FastStartInspection = {
  isMp4: boolean;
  hasFtyp: boolean;
  hasMoov: boolean;
  hasMdat: boolean;
  /** True when `moov` appears before `mdat` (optimal streaming startup). False when `moov` is after `mdat` or missing in prefix. */
  fastStart: boolean;
  moovOffset: number | null;
  moovSize: number | null;
  mdatOffset: number | null;
  mdatSize: number | null;
  boxes: Mp4BoxInfo[];
};

export type Mp4FastStartOptimizationResult = {
  file: File;
  optimized: boolean;
  fastStart: boolean;
  reason:
    | "not-mp4"
    | "already-faststart"
    | "relocated-moov"
    | "moov-too-large"
    | "offset-overflow"
    | "unrecognized-layout";
  inspection: Mp4FastStartInspection;
};

const MAX_IN_MEMORY_MOOV_BYTES = 64 * 1024 * 1024; // 64 MB safety cap (typical 2h movie moov is 2–10 MB)
const MAX_TOP_LEVEL_BOXES = 256;
const UINT32_MAX = 0xffffffff;

// Container boxes inside `moov` that recursively hold `stco` / `co64` tables
const MOOV_CONTAINER_BOXES = new Set([
  "moov",
  "trak",
  "mdia",
  "minf",
  "stbl",
  "edts",
  "udta",
  "mvex",
]);

function readFourCC(view: DataView, offset: number): string {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3),
  );
}

function readUint64AsNumber(view: DataView, offset: number): number {
  const high = view.getUint32(offset, false);
  const low = view.getUint32(offset + 4, false);
  return high * 4294967296 + low;
}

function writeUint64FromNumber(view: DataView, offset: number, value: number): void {
  const high = Math.floor(value / 4294967296);
  const low = value >>> 0;
  view.setUint32(offset, high >>> 0, false);
  view.setUint32(offset + 4, low, false);
}

function parseBoxHeader(
  view: DataView,
  offset: number,
  totalLength: number,
): Mp4BoxInfo | null {
  if (offset + 8 > view.byteLength) return null;
  const size32 = view.getUint32(offset, false);
  const type = readFourCC(view, offset + 4);
  if (!/^[\x20-\x7e]{4}$/.test(type)) return null;

  let size = size32;
  let headerSize = 8;

  if (size32 === 1) {
    if (offset + 16 > view.byteLength) return null;
    size = readUint64AsNumber(view, offset + 8);
    headerSize = 16;
  } else if (size32 === 0) {
    size = Math.max(8, totalLength - offset);
  }

  if (!Number.isFinite(size) || size < headerSize) return null;
  return { type, offset, size, headerSize };
}

function buildInspection(boxes: Mp4BoxInfo[]): Mp4FastStartInspection {
  const ftyp = boxes.find((b) => b.type === "ftyp");
  const moov = boxes.find((b) => b.type === "moov");
  const mdat = boxes.find((b) => b.type === "mdat");

  const hasFtyp = Boolean(ftyp);
  const hasMoov = Boolean(moov);
  const hasMdat = Boolean(mdat);
  const isMp4 = hasFtyp || (hasMoov && hasMdat);

  // Fast Start holds when `moov` appears before `mdat` (or `moov` is present before any `mdat` in a prefix probe)
  const fastStart = Boolean(
    hasMoov && (!hasMdat || (moov!.offset < mdat!.offset)),
  );

  return {
    isMp4,
    hasFtyp,
    hasMoov,
    hasMdat,
    fastStart,
    moovOffset: moov?.offset ?? null,
    moovSize: moov?.size ?? null,
    mdatOffset: mdat?.offset ?? null,
    mdatSize: mdat?.size ?? null,
    boxes,
  };
}

/**
 * Inspects top-level MP4 boxes from a complete buffer OR a prefix byte-range chunk (e.g. first 64 KB).
 * Safe to use on remote HTTP 206 byte-range responses to verify whether `moov` precedes `mdat`.
 */
export function inspectMp4BoxesFromBuffer(
  input: ArrayBuffer | Uint8Array,
  reportedTotalFileSize?: number,
): Mp4FastStartInspection {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const totalLength = reportedTotalFileSize && reportedTotalFileSize > bytes.byteLength
    ? reportedTotalFileSize
    : bytes.byteLength;

  const boxes: Mp4BoxInfo[] = [];
  let offset = 0;

  while (offset + 8 <= bytes.byteLength && boxes.length < MAX_TOP_LEVEL_BOXES) {
    const box = parseBoxHeader(view, offset, totalLength);
    if (!box) break;
    boxes.push(box);

    // If the box extends beyond our prefix chunk (typical for a large `mdat`), we still recorded its offset/size
    const nextOffset = offset + box.size;
    if (nextOffset <= offset || nextOffset > bytes.byteLength) {
      break;
    }
    offset = nextOffset;
  }

  return buildInspection(boxes);
}

async function readBlobAsArrayBuffer(blob: Blob): Promise<ArrayBuffer> {
  if (typeof blob.arrayBuffer === "function") {
    return blob.arrayBuffer();
  }
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) resolve(reader.result);
      else reject(new Error("Failed to read Blob slice as ArrayBuffer"));
    };
    reader.onerror = () => reject(reader.error ?? new Error("FileReader error"));
    reader.readAsArrayBuffer(blob);
  });
}

/**
 * Inspects top-level MP4 boxes of a browser `File` / `Blob` by reading ONLY 16-byte headers via `slice()`.
 * Reads less than ~1 KB total even on a 4 GB movie file — never loads video bytes into memory.
 */
export async function inspectMp4FileFastStart(file: Blob): Promise<Mp4FastStartInspection> {
  const boxes: Mp4BoxInfo[] = [];
  let offset = 0;

  while (offset + 8 <= file.size && boxes.length < MAX_TOP_LEVEL_BOXES) {
    const sliceEnd = Math.min(file.size, offset + 16);
    const headerBuf = await readBlobAsArrayBuffer(file.slice(offset, sliceEnd));
    const view = new DataView(headerBuf);
    const box = parseBoxHeader(view, 0, file.size);
    if (!box) break;
    boxes.push({
      type: box.type,
      offset,
      size: box.size,
      headerSize: box.headerSize,
    });
    const nextOffset = offset + box.size;
    if (nextOffset <= offset || nextOffset > file.size) break;
    offset = nextOffset;
  }

  return buildInspection(boxes);
}

/**
 * Recursively updates `stco` (32-bit) and `co64` (64-bit) chunk offset tables inside a cloned `moov` atom
 * after `moov` is moved ahead of `mdat` by `offsetDelta` bytes.
 * Returns `false` if any 32-bit `stco` offset would overflow `UINT32_MAX` (safe bail-out).
 */
export function patchMoovChunkOffsets(
  moovBytes: Uint8Array,
  offsetDelta: number,
  minShiftedOffset: number,
): boolean {
  const view = new DataView(moovBytes.buffer, moovBytes.byteOffset, moovBytes.byteLength);

  const walk = (start: number, end: number): boolean => {
    let pos = start;
    while (pos + 8 <= end) {
      const box = parseBoxHeader(view, pos, end);
      if (!box) return false;
      const boxEnd = Math.min(end, pos + box.size);
      const bodyStart = pos + box.headerSize;

      if (box.type === "stco") {
        // FullBox: 4 bytes version/flags + 4 bytes entry_count + entry_count * 4 bytes
        if (bodyStart + 8 > boxEnd) return false;
        const entryCount = view.getUint32(bodyStart + 4, false);
        const tableStart = bodyStart + 8;
        if (tableStart + entryCount * 4 > boxEnd) return false;
        for (let i = 0; i < entryCount; i++) {
          const entryPos = tableStart + i * 4;
          const oldOffset = view.getUint32(entryPos, false);
          if (oldOffset >= minShiftedOffset) {
            const nextOffset = oldOffset + offsetDelta;
            if (nextOffset > UINT32_MAX) {
              // Avoid corrupting >4GB MP4 files that used 32-bit stco
              return false;
            }
            view.setUint32(entryPos, nextOffset >>> 0, false);
          }
        }
      } else if (box.type === "co64") {
        // FullBox: 4 bytes version/flags + 4 bytes entry_count + entry_count * 8 bytes
        if (bodyStart + 8 > boxEnd) return false;
        const entryCount = view.getUint32(bodyStart + 4, false);
        const tableStart = bodyStart + 8;
        if (tableStart + entryCount * 8 > boxEnd) return false;
        for (let i = 0; i < entryCount; i++) {
          const entryPos = tableStart + i * 8;
          const oldOffset = readUint64AsNumber(view, entryPos);
          if (oldOffset >= minShiftedOffset) {
            const nextOffset = oldOffset + offsetDelta;
            if (!Number.isSafeInteger(nextOffset)) return false;
            writeUint64FromNumber(view, entryPos, nextOffset);
          }
        }
      } else if (MOOV_CONTAINER_BOXES.has(box.type)) {
        if (!walk(bodyStart, boxEnd)) return false;
      }

      if (boxEnd <= pos) break;
      pos = boxEnd;
    }
    return true;
  };

  return walk(0, moovBytes.byteLength);
}

/**
 * Optimizes an MP4 `File` for Fast Start (`moov` placed immediately after `ftyp`, before `mdat`)
 * using zero-copy `File.slice()` references for `mdat` so large movies are never duplicated in RAM.
 * Safe no-op for non-MP4 files or files that are already Fast Start.
 */
export async function optimizeMp4FileForFastStart(
  file: File,
): Promise<Mp4FastStartOptimizationResult> {
  const lowerName = file.name.toLowerCase();
  const isMp4Candidate =
    file.type === "video/mp4" ||
    file.type === "video/quicktime" ||
    /\.(?:mp4|m4v|mov)$/i.test(lowerName);

  const inspection = await inspectMp4FileFastStart(file);

  if (!isMp4Candidate && !inspection.isMp4) {
    return { file, optimized: false, fastStart: false, reason: "not-mp4", inspection };
  }

  if (!inspection.isMp4 || !inspection.hasMoov || !inspection.hasMdat) {
    return {
      file,
      optimized: false,
      fastStart: inspection.fastStart,
      reason: "unrecognized-layout",
      inspection,
    };
  }

  if (inspection.fastStart) {
    return { file, optimized: false, fastStart: true, reason: "already-faststart", inspection };
  }

  const moovOffset = inspection.moovOffset!;
  const moovSize = inspection.moovSize!;
  const mdatOffset = inspection.mdatOffset!;

  if (moovSize > MAX_IN_MEMORY_MOOV_BYTES) {
    return { file, optimized: false, fastStart: false, reason: "moov-too-large", inspection };
  }

  // Insert `moov` right before the first `mdat` box (preserving `ftyp` and any leading header boxes)
  const insertAt = mdatOffset;
  if (moovOffset < insertAt) {
    return { file, optimized: false, fastStart: true, reason: "already-faststart", inspection };
  }

  // Read ONLY the `moov` atom into memory (typically 1–8 MB) — never the `mdat` media body
  const moovBuf = await readBlobAsArrayBuffer(file.slice(moovOffset, moovOffset + moovSize));
  const moovBytes = new Uint8Array(moovBuf);

  const patched = patchMoovChunkOffsets(moovBytes, moovSize, insertAt);
  if (!patched) {
    return { file, optimized: false, fastStart: false, reason: "offset-overflow", inspection };
  }

  // Zero-copy reassembly: [0..insertAt) + patchedMoov + [insertAt..moovOffset) + [moovOffset+moovSize..EOF)
  const parts: BlobPart[] = [];
  if (insertAt > 0) parts.push(file.slice(0, insertAt));
  parts.push(moovBytes);
  if (moovOffset > insertAt) parts.push(file.slice(insertAt, moovOffset));
  const afterMoov = moovOffset + moovSize;
  if (afterMoov < file.size) parts.push(file.slice(afterMoov, file.size));

  const optimizedFile = new File(parts, file.name, {
    type: file.type || "video/mp4",
    lastModified: file.lastModified,
  });

  const nextInspection: Mp4FastStartInspection = {
    ...inspection,
    fastStart: true,
    moovOffset: insertAt,
    mdatOffset: mdatOffset + moovSize,
  };

  return {
    file: optimizedFile,
    optimized: true,
    fastStart: true,
    reason: "relocated-moov",
    inspection: nextInspection,
  };
}

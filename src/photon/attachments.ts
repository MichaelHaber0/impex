// Incoming iMessage attachments are untrusted (READ.md §7). Before IMPEX saves one it learns what the file really is
// from its bytes (not its name or the sender's content type), refuses native executables, checks archives without
// extracting them, and gives it a safe name. Nothing received is ever run or unpacked automatically (ADR-0145).
import path from "node:path";

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 2000;
const MAX_ZIP_UNCOMPRESSED = 200 * 1024 * 1024;
const MAX_ZIP_RATIO = 100;

export type AttachmentKind =
  | "pdf" | "png" | "jpeg" | "gif" | "webp" | "heic" | "mp4" | "mov" | "m4a" | "mp3" | "wav" | "caf"
  | "docx" | "xlsx" | "pptx" | "zip" | "shortcut" | "text" | "unknown";

export interface InspectedAttachment {
  ok: boolean;
  /** Why it was refused, in words the owner can read. */
  reason?: string;
  kind: AttachmentKind;
  mediaType: string;
  /** A safe file name: no path, no control characters, the real extension. */
  name: string;
  /** The declared name or type disagrees with the bytes (still allowed when the bytes are safe). */
  mismatch: boolean;
  /** Archive contents, listed from the central directory without extracting anything. */
  entries?: number;
}

const MEDIA: Record<AttachmentKind, [string, string]> = {
  pdf: ["application/pdf", ".pdf"], png: ["image/png", ".png"], jpeg: ["image/jpeg", ".jpg"], gif: ["image/gif", ".gif"],
  webp: ["image/webp", ".webp"], heic: ["image/heic", ".heic"], mp4: ["video/mp4", ".mp4"], mov: ["video/quicktime", ".mov"],
  m4a: ["audio/mp4", ".m4a"], mp3: ["audio/mpeg", ".mp3"], wav: ["audio/wav", ".wav"], caf: ["audio/x-caf", ".caf"],
  docx: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document", ".docx"],
  xlsx: ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ".xlsx"],
  pptx: ["application/vnd.openxmlformats-officedocument.presentationml.presentation", ".pptx"],
  zip: ["application/zip", ".zip"], shortcut: ["application/octet-stream", ".shortcut"], text: ["text/plain", ".txt"], unknown: ["application/octet-stream", ".bin"],
};
const TEXT_EXT = /\.(?:txt|md|csv|tsv|json|jsonl|xml|ya?ml|toml|ini|log|html?|css|[cm]?[jt]sx?|py|rb|go|rs|java|kt|swift|c|cc|cpp|h|hpp|cs|php|sh|ps1|sql|r|lua|ics|vcf)$/i;

const starts = (b: Buffer, sig: number[], at = 0) => sig.every((v, i) => b[at + i] === v);
const ascii = (b: Buffer, at: number, s: string) => b.subarray(at, at + s.length).toString("latin1") === s;

/** A native program or library: never saved from a message. */
function isExecutable(b: Buffer): boolean {
  return starts(b, [0x4d, 0x5a]) // MZ: Windows .exe/.dll
    || starts(b, [0x7f, 0x45, 0x4c, 0x46]) // ELF
    || [0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe].includes(b.length >= 4 ? b.readUInt32BE(0) : 0); // Mach-O
}

function isText(b: Buffer): boolean {
  if (b.includes(0)) return false;
  try { new TextDecoder("utf-8", { fatal: true }).decode(b.subarray(0, 64 * 1024), { stream: b.length > 64 * 1024 }); return true; } catch { return false; }
}

interface ZipListing { names: string[]; uncompressed: number; compressed: number; bad?: string }

/** Reads a zip's central directory only (no decompression). */
export function listZip(b: Buffer): ZipListing {
  const end = b.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0 || end + 22 > b.length) return { names: [], uncompressed: 0, compressed: 0, bad: "The archive is damaged." };
  const count = b.readUInt16LE(end + 10);
  let at = b.readUInt32LE(end + 16);
  if (count === 0xffff || at === 0xffffffff) return { names: [], uncompressed: 0, compressed: 0, bad: "Large (zip64) archives are not opened." };
  if (count > MAX_ZIP_ENTRIES) return { names: [], uncompressed: 0, compressed: 0, bad: "The archive has too many files." };
  const names: string[] = [];
  let uncompressed = 0, compressed = 0;
  for (let i = 0; i < count; i++) {
    if (at + 46 > b.length || b.readUInt32LE(at) !== 0x02014b50) return { names, uncompressed, compressed, bad: "The archive is damaged." };
    compressed += b.readUInt32LE(at + 20);
    uncompressed += b.readUInt32LE(at + 24);
    const nameLen = b.readUInt16LE(at + 28), extra = b.readUInt16LE(at + 30), comment = b.readUInt16LE(at + 32);
    const name = b.subarray(at + 46, at + 46 + nameLen).toString("utf8");
    if (name.startsWith("/") || /^[A-Za-z]:/.test(name) || name.split(/[\\/]/).includes("..")) {
      return { names, uncompressed, compressed, bad: "The archive tries to write outside its folder." };
    }
    names.push(name);
    at += 46 + nameLen + extra + comment;
  }
  if (uncompressed > MAX_ZIP_UNCOMPRESSED || (compressed > 0 && uncompressed / compressed > MAX_ZIP_RATIO)) {
    return { names, uncompressed, compressed, bad: "The archive expands to far more than its size (a zip bomb)." };
  }
  return { names, uncompressed, compressed };
}

function sniff(b: Buffer, declaredName: string): AttachmentKind {
  if (ascii(b, 0, "%PDF-")) return "pdf";
  if (starts(b, [0x89, 0x50, 0x4e, 0x47])) return "png";
  if (starts(b, [0xff, 0xd8, 0xff])) return "jpeg";
  if (ascii(b, 0, "GIF87a") || ascii(b, 0, "GIF89a")) return "gif";
  if (ascii(b, 0, "RIFF") && ascii(b, 8, "WEBP")) return "webp";
  if (ascii(b, 0, "RIFF") && ascii(b, 8, "WAVE")) return "wav";
  if (ascii(b, 0, "caff")) return "caf";
  if (ascii(b, 4, "ftyp")) {
    const brand = b.subarray(8, 12).toString("latin1");
    if (/^(?:heic|heix|heim|heis|mif1|msf1)$/.test(brand)) return "heic";
    if (brand.startsWith("M4A")) return "m4a";
    if (brand === "qt  ") return "mov";
    return "mp4";
  }
  if (ascii(b, 0, "ID3") || (b[0] === 0xff && ((b[1] ?? 0) & 0xe0) === 0xe0)) return "mp3";
  if (starts(b, [0x50, 0x4b, 0x03, 0x04]) || starts(b, [0x50, 0x4b, 0x05, 0x06])) {
    const names = listZip(b).names;
    if (names.includes("[Content_Types].xml")) {
      if (names.some((n) => n.startsWith("word/"))) return "docx";
      if (names.some((n) => n.startsWith("xl/"))) return "xlsx";
      if (names.some((n) => n.startsWith("ppt/"))) return "pptx";
    }
    return "zip";
  }
  // An iPhone shortcut (ADR-0384): signed (an Apple archive that is signed, not encrypted), or the plain property list inside one.
  if (starts(b, [0x41, 0x45, 0x41, 0x31, 0, 0, 0, 0]) || (ascii(b, 0, "bplist00") && b.includes("WFWorkflowActions"))) return "shortcut";
  if (isText(b) && (TEXT_EXT.test(declaredName) || b.length > 0)) return "text";
  return "unknown";
}

/** Inspects one received attachment. `ok: false` means do not save it; tell the owner `reason`. */
export function inspectAttachment(bytes: Buffer, declaredName = "attachment", declaredType = "", max = MAX_ATTACHMENT_BYTES): InspectedAttachment {
  // Letters of every language stay ("快捷方式" is a name, "____" is none), nothing a shell reads as more than a name does.
  let base = "";
  for (const c of path.basename(declaredName.replace(/\\/g, "/")).replace(/[\u0000-\u001f\u007f'’]/g, "").replace(/[^\p{L}\p{M}\p{N}_.\- ]/gu, "_").trim()) {
    if (base.length >= 100 || Buffer.byteLength(base + c) > 180) break; // a disk counts bytes
    base += c;
  }
  base ||= "attachment";
  if (bytes.length > max) {
    return { ok: false, reason: `The file is over ${Math.round(max / 1024 / 1024)} MB, the most IMPEX takes.`, kind: "unknown", mediaType: MEDIA.unknown[0], name: base, mismatch: false };
  }
  if (isExecutable(bytes)) {
    return { ok: false, reason: "That file is a program. IMPEX never saves or runs programs sent by message.", kind: "unknown", mediaType: MEDIA.unknown[0], name: base, mismatch: true };
  }
  const kind = sniff(bytes, base);
  const [mediaType, ext] = MEDIA[kind];
  // Text keeps its own extension (code, CSV, JSON...); everything else gets the extension its bytes prove.
  const stem = base.replace(/\.[^.]*$/, "") || "attachment";
  const name = kind === "text" && TEXT_EXT.test(base) ? base : stem + ext;
  const declaredExt = path.extname(base).toLowerCase();
  const mismatch = (kind !== "text" && declaredExt !== "" && declaredExt !== ext && !(kind === "jpeg" && declaredExt === ".jpeg"))
    || (declaredType !== "" && kind !== "text" && kind !== "unknown" && declaredType.split(";")[0]!.trim().toLowerCase() !== mediaType && !(kind === "m4a" && declaredType.startsWith("audio/")));
  if (kind === "zip" || kind === "docx" || kind === "xlsx" || kind === "pptx") {
    const listing = listZip(bytes);
    if (listing.bad) return { ok: false, reason: listing.bad, kind, mediaType, name, mismatch };
    return { ok: true, kind, mediaType, name, mismatch, entries: listing.names.length };
  }
  return { ok: true, kind, mediaType, name, mismatch };
}

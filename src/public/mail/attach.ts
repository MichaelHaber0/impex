// Attachment checks by bytes, not by what the sender claims (ADR-0171). Nothing here opens, runs or unpacks a file: it
// decides whether the assistant may read it as text, and which files are quarantined (kept sealed, never offered).

export type AttachmentKind = "text" | "image" | "pdf" | "office" | "archive" | "audio" | "video" | "executable" | "script" | "other";
export interface AttachmentVerdict {
  kind: AttachmentKind;
  /** What the bytes say, as a mime type (or "application/octet-stream"). */
  type: string;
  name: string;
  /** The assistant may read it as text. */
  readable: boolean;
  /** Why it is quarantined; absent for an ordinary file. */
  quarantine?: string;
}

const DANGEROUS_EXT = new Set("exe dll bat cmd com scr pif msi msp js jse vbs vbe wsf wsh ps1 psm1 psd1 lnk jar apk app sh bash hta cpl reg iso img dmg docm xlsm pptm dotm xltm potm ppam xlam html htm xhtml svg swf chm gadget inf scf url appx msix pkg deb rpm bin".split(" "));
const TEXT_EXT = new Set("txt csv tsv md markdown json ics log xml yaml yml".split(" "));
const EXT_KIND: Record<string, AttachmentKind> = {
  png: "image", jpg: "image", jpeg: "image", gif: "image", webp: "image", heic: "image", pdf: "pdf", docx: "office", xlsx: "office", pptx: "office",
  doc: "office", xls: "office", ppt: "office", odt: "office", ods: "office", zip: "archive", gz: "archive", "7z": "archive", rar: "archive", tar: "archive",
  mp3: "audio", m4a: "audio", wav: "audio", mp4: "video", mov: "video",
};

const startsWith = (b: Buffer, hex: string) => b.length >= hex.length / 2 && b.subarray(0, hex.length / 2).toString("hex") === hex;

function sniff(b: Buffer): { kind: AttachmentKind; type: string } | undefined {
  if (startsWith(b, "89504e47")) return { kind: "image", type: "image/png" };
  if (startsWith(b, "ffd8ff")) return { kind: "image", type: "image/jpeg" };
  if (b.subarray(0, 4).toString("latin1") === "GIF8") return { kind: "image", type: "image/gif" };
  if (b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return { kind: "image", type: "image/webp" };
  if (b.subarray(4, 8).toString("latin1") === "ftyp" && /^(heic|heix|mif1|hevc)/.test(b.subarray(8, 12).toString("latin1"))) return { kind: "image", type: "image/heic" };
  if (b.subarray(0, 5).toString("latin1") === "%PDF-") return { kind: "pdf", type: "application/pdf" };
  if (startsWith(b, "504b0304") || startsWith(b, "504b0506")) return { kind: "archive", type: "application/zip" }; // docx/xlsx are zips: the name decides below
  if (startsWith(b, "377abcaf271c") || b.subarray(0, 4).toString("latin1") === "Rar!" || startsWith(b, "1f8b")) return { kind: "archive", type: "application/octet-stream" };
  if (startsWith(b, "d0cf11e0a1b11ae1")) return { kind: "office", type: "application/x-ole-storage" }; // legacy Office: macros possible
  if (b.subarray(0, 2).toString("latin1") === "MZ") return { kind: "executable", type: "application/x-msdownload" };
  if (startsWith(b, "7f454c46") || startsWith(b, "feedface") || startsWith(b, "feedfacf") || startsWith(b, "cefaedfe") || startsWith(b, "cffaedfe") || startsWith(b, "cafebabe")) return { kind: "executable", type: "application/x-executable" };
  if (b.subarray(0, 2).toString("latin1") === "#!") return { kind: "script", type: "text/x-script" };
  if (b.subarray(0, 4).toString("latin1") === "ID3" || startsWith(b, "fffb") || (b.subarray(4, 8).toString("latin1") === "ftyp" && /^(M4A|mp4|isom)/.test(b.subarray(8, 11).toString("latin1")))) {
    return { kind: b.subarray(8, 11).toString("latin1") === "M4A" || b.subarray(0, 3).toString("latin1") === "ID3" ? "audio" : "video", type: "application/octet-stream" };
  }
  return undefined;
}

function looksText(b: Buffer): boolean {
  const head = b.subarray(0, 4096);
  if (!head.length) return true;
  if (head.includes(0)) return false;
  let odd = 0;
  for (const c of head) if (c < 9 || (c > 13 && c < 32)) odd++;
  return odd / head.length < 0.02;
}

/** The name as it will be shown and stored: no path, no control or direction-override characters, a bounded length. */
export function cleanName(name: string): string {
  const base = name.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "").split(/[\\/]/).pop()!.trim();
  return (base || "attachment").slice(0, 120);
}

export function inspect(nameIn: string, declared: string, bytes: Buffer): AttachmentVerdict {
  const rawName = nameIn.normalize("NFC");
  const name = cleanName(rawName);
  const ext = /\.([a-z0-9]{1,8})$/i.exec(name)?.[1]?.toLowerCase() ?? "";
  const hidden = rawName !== name && /[\u202a-\u202e\u2066-\u2069]/.test(rawName); // a right-to-left override disguises the extension
  const sniffed = sniff(bytes);
  const finish = (kind: AttachmentKind, type: string, readable: boolean, quarantine?: string): AttachmentVerdict => ({ kind, type, name, readable: readable && !quarantine, ...(quarantine ? { quarantine } : {}) });
  if (hidden) return finish(sniffed?.kind ?? "other", sniffed?.type ?? "application/octet-stream", false, "disguised-name");
  if (sniffed?.kind === "executable") return finish("executable", sniffed.type, false, "executable-content");
  if (sniffed?.kind === "script") return finish("script", sniffed.type, false, "script-content");
  if (DANGEROUS_EXT.has(ext)) return finish(ext === "html" || ext === "htm" || ext === "svg" || ext === "xhtml" ? "script" : "executable", sniffed?.type ?? "application/octet-stream", false, "dangerous-type");
  const wanted = EXT_KIND[ext];
  if (sniffed) {
    // A zip is also a docx/xlsx/pptx; any other disagreement between the name and the bytes is refused.
    const zipOffice = sniffed.type === "application/zip" && wanted === "office" && ext !== "doc" && ext !== "xls" && ext !== "ppt";
    if (wanted && wanted !== sniffed.kind && !zipOffice && !(wanted === "archive" && sniffed.kind === "archive")) return finish(sniffed.kind, sniffed.type, false, "type-mismatch");
    if (!wanted && TEXT_EXT.has(ext)) return finish(sniffed.kind, sniffed.type, false, "type-mismatch");
    if (sniffed.kind === "archive" && !zipOffice) return finish("archive", sniffed.type, false); // never unpacked
    return finish(zipOffice ? "office" : sniffed.kind, zipOffice ? declared || sniffed.type : sniffed.type, false);
  }
  if (TEXT_EXT.has(ext) || /^text\//i.test(declared)) {
    if (!looksText(bytes)) return finish("other", "application/octet-stream", false, "type-mismatch");
    return finish("text", "text/plain", true);
  }
  if (wanted) return finish(wanted, declared || "application/octet-stream", false, wanted === "image" || wanted === "pdf" ? "type-mismatch" : undefined);
  return finish("other", "application/octet-stream", false);
}

// edit_pdf and edit_photo (ADR-0452, ADR-0453), for both of IMPEX's lines: work on files somebody has, by rule and on this machine. Each
// line says which files can be meant (`open`) and where the new one goes (`keep`); the file that was given is never changed.
import { z } from "zod";
import { fileNameOf } from "../../shared/cards.ts";
import { editPhoto, PHOTO_LIMITS, sizeOf } from "../../shared/photo.ts";
import { inspectAttachment } from "../../photon/attachments.ts";
import { PdfError, PdfFile, writePdf } from "../../pdf/file.ts";
import { describedFields, fieldLines, fillForm, formFields } from "../../pdf/form.ts";
import { isSigned, joined, pageList, photoPdf, picked, readPdf, turned, without } from "../../pdf/work.ts";
import { NotAttempted } from "../outcome.ts";
import type { Risk, Tool, ToolOutput } from "../registry.ts";
import { zip } from "./data.ts";

export interface GivenFile { name: string; bytes: Buffer }
export interface FileDesk {
  /** The files meant, in this order; without names the newest one that fits, or with `all` every one sent last. Throws NotAttempted with what there is. */
  open(names: readonly string[] | undefined, what: "pdf" | "photo" | "either", all: boolean): GivenFile[];
  keep(f: { name: string; mime: string; bytes: Buffer }): string | { text: string; artifact: { name: string; path: string } };
  /** Words out of a file, marked as somebody else's. */
  outside(words: string): string;
  /** How many files one answer can carry; more go as one .zip. */
  most: number;
  /** How many bytes one answer can carry, where there is a limit. */
  bytes?: number;
  person: string;
  /** What `files` holds, for the model. */
  naming: string;
  riskFor?(names: readonly string[] | undefined): Risk;
  group?: string;
}

const kindOf = (f: GivenFile) => inspectAttachment(f.bytes, f.name, "", Infinity).kind;
export const PHOTO_KINDS = ["jpeg", "png", "webp", "gif", "heic"];
const stem = (name: string) => name.replace(/^.*[\\/]/, "").replace(/\.\w{1,5}$/, "");
/** What is wrong with the file or the wish is said as it is: nothing was made. */
const plainly = async <T>(work: () => T | Promise<T>): Promise<T> => { try { return await work(); } catch (e) { if (e instanceof PdfError) throw new NotAttempted(e.message); throw e; } };
const given = (kept: ReturnType<FileDesk["keep"]>[], about: string): ToolOutput => {
  const made = kept.flatMap((k) => (typeof k === "string" ? [] : [k.artifact]));
  return { text: [...kept.map((k) => (typeof k === "string" ? k : k.text)), about].join("\n"), ...(made.length === 1 ? { artifact: made[0]! } : made.length ? { artifacts: made } : {}) };
};

const names = (d: FileDesk, most: number) => z.array(z.string().min(1).max(500)).min(1).max(most).optional().describe(d.naming);
const pdfInput = (d: FileDesk) => z.object({
  action: z.enum(["join", "pick", "remove", "turn", "split", "fields", "fill"]).describe("join: several PDFs and photos into one, in order (one photo becomes a PDF). pick: a new PDF of only these pages, in this order. split: into parts. fields: what a form asks for. fill: fill the form in."),
  files: names(d, 20),
  pages: z.string().max(300).optional().describe("Like 1-3,5,last. For split, parts apart by ; as in 1-3; 4-last. Without it split makes one file a page, turn turns all."),
  degrees: z.union([z.literal(90), z.literal(180), z.literal(270)]).optional().describe("For turn: clockwise."),
  values: z.array(z.object({ name: z.string().min(1).max(300), value: z.string().max(4_000) }).strict()).min(1).max(300).optional().describe("For fill: a field's name as fields gives it, and what goes in; yes or no for a tick box."),
  filename: z.string().trim().min(1).max(80).optional(),
}).strict();

export function editPdfTool(d: FileDesk): Tool<z.infer<ReturnType<typeof pdfInput>>> {
  const input = pdfInput(d);
  const keep = (name: string, bytes: Buffer) => d.keep({ name: fileNameOf(name.replace(/\.pdf$/i, ""), "pdf"), mime: "application/pdf", bytes });
  return {
    name: "edit_pdf",
    description: `Work on a PDF ${d.person} has: join PDFs and photos into one, take out or turn pages, split it, turn photos into a PDF, or fill in a form (first action fields, then fill with only what ${d.person} told you; ask for what is missing, never invent it). It cannot change printed text. The original stays.`,
    risk: "reversible", contained: true, repeatSafe: true, timeoutMs: 120_000, ...(d.group ? { group: d.group } : {}), input,
    ...(d.riskFor ? { riskFor: (i) => d.riskFor!(i.files) } : {}),
    // The names of a form's fields and what is printed beside them are whoever's words made the form.
    untrustedOutput: true, privateOutput: true,
    run: (i) => plainly(async () => {
      const files = d.open(i.files, i.action === "join" ? "either" : "pdf", i.action === "join");
      if (i.action === "join") {
        const parts: PdfFile[] = [], each = d.bytes === undefined ? undefined : Math.min(1_500_000, Math.floor((d.bytes * 0.9) / files.length));
        for (const f of files) {
          const kind = kindOf(f);
          if (kind !== "pdf" && !PHOTO_KINDS.includes(kind)) throw new NotAttempted(`“${stem(f.name)}” is neither a PDF nor a photo. Make it a PDF first.`);
          parts.push(kind === "pdf" ? readPdf(f.bytes) : await photoPdf(f.bytes, undefined, each));
        }
        const pages = parts.reduce((n, p) => n + p.pages.length, 0);
        return given([keep(i.filename ?? (files.length === 1 ? stem(files[0]!.name) : "Joined"), joined(parts))], `${pages} page${pages === 1 ? "" : "s"}, in this order: ${files.map((f, n) => `“${stem(f.name)}” (${parts[n]!.pages.length})`).join(", ").slice(0, 1_500)}.${signedNote(parts)}`);
      }
      if (files.length > 1) throw new NotAttempted("One PDF at a time for this. Use join to put several together.");
      const file = files[0]!, pdf = readPdf(file.bytes), count = pdf.pages.length, called = i.filename ?? stem(file.name);
      const wanted = () => { if (!i.pages) throw new NotAttempted(`Say which pages: this PDF has ${count}.`); return pageList(i.pages, count); };
      const left = (n: number) => `${n} page${n === 1 ? "" : "s"}; “${stem(file.name)}” has ${count}.${signedNote([pdf])}`;
      switch (i.action) {
        case "pick": { const p = wanted(); return given([keep(i.filename ?? `${called} pages`, picked(pdf, p))], left(p.length)); }
        case "remove": { const p = wanted(); return given([keep(called, without(pdf, p))], left(count - new Set(p).size)); }
        case "turn": {
          if (!i.degrees) throw new NotAttempted("Say how far: degrees 90, 180 or 270, clockwise.");
          const p = pageList(i.pages ?? "all", count);
          return given([keep(called, turned(pdf, p, i.degrees))], `Turned ${new Set(p).size} of ${count} pages by ${i.degrees} degrees clockwise.${signedNote([pdf])}`);
        }
        case "split": {
          const parts = i.pages ? i.pages.split(";").map((x) => x.trim()).filter(Boolean).map((x) => pageList(x, count)) : Array.from({ length: count }, (_, n) => [n + 1]);
          if (parts.length < 2) throw new NotAttempted(count < 2 ? "This PDF has one page: there is nothing to split." : "Give at least two parts, like 1-3; 4-last.");
          if (parts.length > 200) throw new NotAttempted("That would be more than 200 files. Give larger parts, like 1-50; 51-100.");
          const made = parts.map((p, n): [string, Buffer] => [fileNameOf(`${called} part ${n + 1}`, "pdf"), picked(pdf, p)]);
          const about = `${made.length} files of ${parts.map((p) => p.length).slice(0, 20).join(", ")}${parts.length > 20 ? " …" : ""} page(s).${signedNote([pdf])}`;
          return given(made.length <= d.most ? made.map(([name, bytes]) => keep(name, bytes)) : [d.keep({ name: fileNameOf(`${called} parts`, "zip"), mime: "application/zip", bytes: zip(made, new Date()) })], about);
        }
        case "fields": {
          const fields = await describedFields(pdf, file.bytes);
          if (!fields.length) return "This PDF has no fields to fill in: its lines are only drawn. Offer to write the answers as a document instead.";
          return `${d.outside(clip(fieldLines(fields)))}\nAsk ${d.person} for what you do not know. Signatures and dates beside them are theirs to give.`;
        }
        case "fill": {
          if (!i.values) throw new NotAttempted("Give the values: a field's name and what goes in. Action fields lists them.");
          const done = fillForm(pdf, i.values), empty = formFields(pdf).filter((x) => x.required && !x.value && x.kind !== "signature").map((x) => x.label ?? x.name);
          const signs = formFields(pdf).some((x) => x.kind === "signature");
          return given([keep(i.filename ?? `${called} filled in`, writePdf(pdf.pages.map((page) => ({ from: pdf, page })), { whole: true }))],
            `Filled in:\n${d.outside(done.join("\n").slice(0, 6_000))}${empty.length ? `\nStill empty though the form needs it: ${d.outside(empty.join(", ").slice(0, 1_000))}` : ""}\nTell ${d.person} what you filled in, and to check it${signs ? " and sign it" : ""} before it is handed in.${signedNote([pdf])}`);
        }
      }
    }),
  };
}
const signedNote = (files: readonly PdfFile[]) => (files.some(isSigned) ? " It carried a digital signature, which is no longer valid in the new file: say so." : "");
const MOST_LISTED = 14_000;
const clip = (s: string) => (s.length > MOST_LISTED ? `${s.slice(0, s.lastIndexOf("\n", MOST_LISTED))}\n[There are more fields further down.]` : s);

const percent = z.number().min(-100).max(100).optional(), cutOff = z.number().min(0).max(90).optional(), side = z.number().int().min(16).max(PHOTO_LIMITS.side).optional();
const photoInput = (d: FileDesk) => z.object({
  files: names(d, 2).describe(`${d.naming} Two only for beside.`),
  cut: z.object({ left: cutOff, right: cutOff, top: cutOff, bottom: cutOff }).strict().optional().describe("Percent to cut off at each side."),
  shape: z.string().max(20).optional().describe("Crop to width:height from the middle, like 1:1 or 4:5."),
  turn: z.union([z.literal(90), z.literal(180), z.literal(270)]).optional().describe("Clockwise."),
  flip: z.enum(["left-right", "upside-down"]).optional(),
  width: side, height: side.describe("Pixels; with both it is cropped to fit."),
  brightness: percent.describe("-100 to 100, like contrast, color and warmth; 25 is clearly seen."), contrast: percent, color: percent, warmth: percent,
  black_and_white: z.boolean().optional(), blur: z.number().min(1).max(100).optional(), sharpen: z.boolean().optional(),
  text: z.object({ words: z.string().trim().min(1).max(300), place: z.enum(["top", "middle", "bottom"]).optional(), color: z.string().max(20).optional(), size: z.number().min(2).max(40).optional().describe("Percent of the height; 9 unless you say.") }).strict().optional().describe("Words written on it."),
  beside: z.enum(["right", "below"]).optional().describe("Puts two photos into one picture."),
  format: z.enum(["jpg", "png"]).optional(), max_kb: z.number().int().min(20).max(20_000).optional().describe("Make the file no larger than this."),
  filename: z.string().trim().min(1).max(80).optional(),
}).strict();

export function editPhotoTool(d: FileDesk & { edit?: typeof editPhoto }): Tool<z.infer<ReturnType<typeof photoInput>>> {
  const input = photoInput(d);
  return {
    name: "edit_photo",
    description: `Change a photo ${d.person} has: crop, turn, flip, resize, brighter, warmer, black and white, blur, sharpen, words on it, two side by side, JPG or PNG, smaller file. It works by rule: it cannot remove or add a person or thing, change a background or a face; say so, and never call it done. The original stays.`,
    risk: "reversible", contained: true, repeatSafe: true, timeoutMs: 180_000, ...(d.group ? { group: d.group } : {}), input,
    ...(d.riskFor ? { riskFor: (i) => d.riskFor!(i.files) } : {}),
    async run(i) {
      const { files, beside, filename, ...edits } = i;
      if (!beside && !Object.values(edits).some((v) => v !== undefined && v !== false && v !== 0)) throw new NotAttempted("Say what to change: nothing was asked for.");
      const open = d.open(files, "photo", beside !== undefined);
      if (beside && open.length !== 2) throw new NotAttempted(`For one picture of two I need exactly two photos; there ${open.length === 1 ? "is one" : `are ${open.length}`}. Name them in files.`);
      const photos = beside ? open : open.slice(0, 1);
      for (const p of photos) {
        if (!PHOTO_KINDS.includes(kindOf(p))) throw new NotAttempted(`“${stem(p.name)}” is not a photo I can open (JPEG, PNG, WebP, GIF or HEIC).`);
        if (p.bytes.length > PHOTO_LIMITS.bytes) throw new NotAttempted(`“${stem(p.name)}” is over 20 MB: too big to work on here.`);
      }
      const first = photos[0]!, before = sizeOf(first.bytes);
      let made;
      try { made = await (d.edit ?? editPhoto)(first.bytes, edits, { png: !beside && kindOf(first) === "png", ...(beside ? { second: photos[1]!.bytes, below: beside === "below" } : {}) }); } catch (e) { throw new NotAttempted((e as Error).message); }
      if (!made) throw new Error("Photos can't be changed here right now: ffmpeg is missing or busy, or this file is damaged. Try again in a minute, or send it as a JPEG.");
      const big = made.bytes.length > (i.max_kb ?? Infinity) * 1024;
      return given([d.keep({ name: fileNameOf(filename?.replace(/\.\w{2,4}$/, "") ?? `${stem(first.name)} ${beside ? "side by side" : "edited"}`, made.ext), mime: made.ext === "png" ? "image/png" : "image/jpeg", bytes: made.bytes })],
        `${made.width} x ${made.height} pixels${before && !beside ? `, before ${before.width} x ${before.height}` : ""}.${made.smaller ? " It is smaller than the original because this server has no room for a larger one: say so." : ""}${big ? ` It is still ${Math.round(made.bytes.length / 1024)} KB; it does not get smaller than that here.` : ""}`);
    },
  };
}

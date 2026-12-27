// What people do with whole PDFs (ADR-0452): put several together, take pages out, turn them, cut one into parts, and make one of
// photos. The forms are in form.ts. Works on bytes alone; which files are meant is for each line's own tool.
import { jpegInfo } from "../shared/jpeg.ts";
import { smallerPhoto } from "../shared/photo.ts";
import { Name, type Page, PdfError, PdfFile, Ref, Stream, writePdf, type Chosen, type Dict } from "./file.ts";

/** "1-3, 5, 8-last" as page numbers in the order they stand there; "5-3" goes backwards. */
export function pageList(said: string, count: number): number[] {
  const out: number[] = [];
  const whole = said.trim().toLowerCase();
  if (whole === "all" || whole === "") return Array.from({ length: count }, (_, i) => i + 1);
  if (whole === "odd" || whole === "even") return Array.from({ length: count }, (_, i) => i + 1).filter((n) => (n % 2 === 1) === (whole === "odd"));
  for (const part of whole.split(/\s*,\s*|\s+and\s+/).filter(Boolean)) {
    const m = /^(?:pages? )?(\d{1,5}|last|end)(?:\s*(?:-|–|to)\s*(\d{1,5}|last|end)?)?$/.exec(part);
    if (!m) throw new PdfError(`I can't read “${part.slice(0, 40)}” as pages. Write them like 1-3,5,8-last.`);
    const at = (s: string) => (/^\d/.test(s) ? Number(s) : count), a = at(m[1]!), b = m[2] ? at(m[2]) : /[-–]|to/.test(part.slice(part.indexOf(m[1]!) + m[1]!.length)) ? count : a;
    for (const n of [a, b]) if (n < 1 || n > count) throw new PdfError(`There is no page ${n}: this PDF has ${count} page${count === 1 ? "" : "s"}.`);
    for (let n = a; a <= b ? n <= b : n >= b; n += a <= b ? 1 : -1) out.push(n);
    if (out.length > 3_000) throw new PdfError("That is more than 3,000 pages.");
  }
  if (!out.length) throw new PdfError("Say which pages, like 1-3,5.");
  return out;
}

/** A file read, and not one without a page. */
export function readPdf(bytes: Buffer): PdfFile {
  const f = new PdfFile(bytes);
  if (!f.pages.length) throw new PdfError("This PDF has no page I can find: it is damaged.");
  return f;
}
const chosen = (from: PdfFile, numbers: readonly number[]): Chosen[] => numbers.map((n) => ({ from, page: from.pages[n - 1]! }));
const all = (f: PdfFile): Chosen[] => f.pages.map((page) => ({ from: f, page }));

/** Files one after the other. A file named twice stands in it twice. */
export const joined = (files: readonly PdfFile[]): Buffer => writePdf(files.flatMap(all));
export const picked = (f: PdfFile, pages: readonly number[]): Buffer => writePdf(chosen(f, pages));
export function without(f: PdfFile, pages: readonly number[]): Buffer {
  const gone = new Set(pages), left = f.pages.flatMap((_, i) => (gone.has(i + 1) ? [] : [i + 1]));
  if (!left.length) throw new PdfError("That would take out every page.");
  return writePdf(chosen(f, left));
}
export function turned(f: PdfFile, pages: readonly number[], degrees: number): Buffer {
  const those = new Set(pages);
  return writePdf(all(f).map((c, i) => (those.has(i + 1) ? { ...c, turn: degrees } : c)), { whole: true });
}
/** Whether somebody signed this file with a certificate: any change makes that signature invalid. */
export function isSigned(f: PdfFile): boolean {
  const signed = (v: unknown, depth: number): boolean => {
    const d = f.dict(v as Ref);
    return Boolean(d) && depth < 20 && ((f.name(d!.get("FT")) === "Sig" && f.dict(d!.get("V")) !== undefined) || f.list(d!.get("Kids")).some((k) => signed(k, depth + 1)));
  };
  return f.list(f.dict(f.root.get("AcroForm"))?.get("Fields")).some((v) => signed(v, 0));
}

/** The long side of a photo's page, in points: as long as a sheet of Letter paper. */
const LONG_SIDE = 792, PHOTO = { as: 1_500_000, side: 2200 };
/**
 * A photo as a PDF of one page, which is as wide and high as the photo. An ordinary JPEG goes in as it is and the page is turned the way
 * the phone was held; any other picture, or one of more than `most` bytes, is made a JPEG first.
 */
export async function photoPdf(bytes: Buffer, smaller: (b: Buffer, side: number) => Promise<Buffer | undefined> = smallerPhoto, most = PHOTO.as): Promise<PdfFile> {
  let jpeg = bytes, info = jpegInfo(bytes);
  if (!info || bytes.length > most || (info.parts !== 1 && info.parts !== 3)) {
    const made = await smaller(bytes, most < 1_000_000 ? 1600 : PHOTO.side);
    if (made) { jpeg = made; info = jpegInfo(made); } else if (!info || info.parts === 4) throw new PdfError("One of the pictures could not be opened here. A JPEG or PNG works.");
  }
  const { width, height, parts, way } = info!, scale = LONG_SIDE / Math.max(width, height), w = Math.round(width * scale * 100) / 100, h = Math.round(height * scale * 100) / 100;
  // The eight ways a phone notes how it was held, as what the page does with the picture's own square: mirrored ones are drawn so.
  const [mirror, turn] = ([[false, 0], [true, 0], [false, 180], [true, 180], [true, 270], [false, 90], [true, 90], [false, 270]] as const)[way - 1] ?? [false, 0];
  const draw = Buffer.from(mirror ? `q -${w} 0 0 ${h} ${w} 0 cm /P Do Q` : `q ${w} 0 0 ${h} 0 0 cm /P Do Q`);
  const picture: Dict = new Map<string, never>([["Type", new Name("XObject")], ["Subtype", new Name("Image")], ["Width", width], ["Height", height], ["ColorSpace", new Name(parts === 1 ? "DeviceGray" : "DeviceRGB")], ["BitsPerComponent", 8], ["Filter", new Name("DCTDecode")]] as never);
  const f = PdfFile.empty(), content = f.add(new Stream(new Map(), draw)), image = f.add(new Stream(picture, jpeg));
  const page: Page = { num: 0, dict: new Map<string, never>([["Type", new Name("Page")], ["MediaBox", [0, 0, w, h]], ["Rotate", turn], ["Contents", content], ["Resources", new Map([["XObject", new Map([["P", image]])]])]] as never) };
  f.pages.push(page);
  return f;
}

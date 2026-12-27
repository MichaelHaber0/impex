// A PDF taken apart and put together again (ADR-0452), without a dependency: its objects, its pages, and a new file from chosen ones.
// What a page shows is never decoded or drawn here: its streams go over byte for byte. The file may be a stranger's, so everything has a
// limit: how deep values nest, how many objects and pages there are, how much a packed part may unpack to.
import { inflateSync } from "node:zlib";

export class Name { readonly name: string; constructor(name: string) { this.name = name; } }
export class Ref { readonly num: number; constructor(num: number) { this.num = num; } }
/** A text as its bytes, one letter each. */
export class Str { readonly bytes: string; constructor(bytes: string) { this.bytes = bytes; } }
export type Dict = Map<string, Value>;
export class Stream { readonly dict: Dict; readonly raw: Buffer; constructor(dict: Dict, raw: Buffer) { this.dict = dict; this.raw = raw; } }
export type Value = null | boolean | number | Name | Ref | Str | Value[] | Dict | Stream;

export const PDF_FILE_LIMITS = { bytes: 25 * 1024 * 1024, depth: 60, objects: 300_000, pages: 3_000, unpacked: 32 * 1024 * 1024 };
export class PdfError extends Error {}
const damaged = () => new PdfError("This PDF is damaged, so I can't take it apart.");

const WHITE = new Set([0, 9, 10, 12, 13, 32]);
const BREAK = new Set([...WHITE, ...[..."()<>[]{}/%"].map((c) => c.charCodeAt(0))]);
class Word { readonly word: string; constructor(word: string) { this.word = word; } }

/** Reads values from the bytes of a file or of an unpacked object stream. */
class Reader {
  at: number;
  private readonly b: Buffer;
  constructor(b: Buffer, at = 0) { this.b = b; this.at = at; }
  white(): void {
    for (;;) {
      const c = this.b[this.at];
      if (c === undefined) return;
      if (WHITE.has(c)) this.at++;
      else if (c === 37) { while (this.at < this.b.length && this.b[this.at] !== 10 && this.b[this.at] !== 13) this.at++; } // a comment
      else return;
    }
  }
  private plain(): string {
    const from = this.at;
    while (this.at < this.b.length && !BREAK.has(this.b[this.at]!)) this.at++;
    return this.b.toString("latin1", from, this.at);
  }
  /** Any value or operator word. `refs`: "12 0 R" is one value. */
  value(depth = 0, refs = true): Value | Word {
    if (depth > PDF_FILE_LIMITS.depth) throw damaged();
    this.white();
    const c = this.b[this.at];
    if (c === undefined) throw damaged();
    if (c === 47) { this.at++; return new Name(this.plain().replace(/#([0-9a-fA-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)))); }
    if (c === 40) return this.text();
    if (c === 60) {
      if (this.b[this.at + 1] === 60) { this.at += 2; return this.dict(depth); }
      const end = this.b.indexOf(62, this.at);
      if (end < 0) throw damaged();
      const hex = this.b.toString("latin1", this.at + 1, end).replace(/[^0-9a-fA-F]/g, "");
      this.at = end + 1;
      return new Str(Buffer.from(hex.length % 2 ? `${hex}0` : hex, "hex").toString("latin1"));
    }
    if (c === 91) {
      this.at++;
      const all: Value[] = [];
      for (;;) {
        this.white();
        if (this.b[this.at] === 93) { this.at++; return all; }
        const v = this.value(depth + 1);
        if (v instanceof Word) throw damaged();
        all.push(v);
      }
    }
    const word = this.plain();
    if (!word) throw damaged();
    if (/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(word)) {
      if (refs && /^\d+$/.test(word)) {
        const back = this.at;
        this.white();
        const gen = this.plain();
        if (/^\d+$/.test(gen)) { this.white(); if (this.b[this.at] === 82 && (this.at + 1 >= this.b.length || BREAK.has(this.b[this.at + 1]!))) { this.at++; return new Ref(Number(word)); } }
        this.at = back;
      }
      return Number(word);
    }
    if (word === "true" || word === "false") return word === "true";
    if (word === "null") return null;
    if (/^[+-]*[\d.]+(?:-\d+)?$/.test(word)) return Number.parseFloat(word.replace(/^[+-]*-/, "-")) || 0; // "--5" and "1.2-3" are in real files
    return new Word(word);
  }
  dict(depth: number): Dict {
    const d: Dict = new Map();
    for (;;) {
      this.white();
      if (this.b[this.at] === 62) { this.at += 2; return d; }
      const key = this.value(depth + 1);
      if (!(key instanceof Name)) throw damaged();
      const v = this.value(depth + 1);
      if (v instanceof Word) throw damaged();
      d.set(key.name, v);
    }
  }
  private text(): Str {
    const out: number[] = [];
    let open = 1;
    this.at++;
    for (;;) {
      const c = this.b[this.at++];
      if (c === undefined) throw damaged();
      if (c === 92) {
        const n = this.b[this.at++];
        if (n === undefined) throw damaged();
        const plain = ({ n: 10, r: 13, t: 9, b: 8, f: 12 } as Record<string, number>)[String.fromCharCode(n)];
        if (plain !== undefined) out.push(plain);
        else if (n >= 48 && n <= 55) {
          let v = n - 48;
          for (let i = 0; i < 2 && this.b[this.at]! >= 48 && this.b[this.at]! <= 55; i++) v = v * 8 + this.b[this.at++]! - 48;
          out.push(v & 255);
        } else if (n === 13) { if (this.b[this.at] === 10) this.at++; } else if (n !== 10) out.push(n);
        continue;
      }
      if (c === 40) open++;
      if (c === 41 && --open === 0) break;
      out.push(c);
    }
    let s = "";
    for (let i = 0; i < out.length; i += 8192) s += String.fromCharCode(...out.slice(i, i + 8192));
    return new Str(s);
  }
}

/** Where an object lies: at a place in the file, or as the n-th in an object stream. */
type Place = { at: number } | { inside: number; nth: number };
export interface Page { /** Its object's number, 0 when it has none. */ num: number; dict: Dict }

export class PdfFile {
  private readonly b: Buffer;
  private places = new Map<number, Place>();
  private readonly got = new Map<number, Value>();
  private readonly packed = new Map<number, Value[]>();
  private readonly busy = new Set<number>();
  private unpacked = 0;
  private rebuilt = false;
  trailer: Dict = new Map();
  readonly pages: Page[];

  constructor(bytes: Buffer) {
    if (bytes.length > PDF_FILE_LIMITS.bytes) throw new PdfError(`This PDF is over ${PDF_FILE_LIMITS.bytes / 1024 / 1024} MB, the most I can work on.`);
    const start = bytes.subarray(0, 1024).indexOf("%PDF-");
    if (start < 0) throw new PdfError("This is not a PDF.");
    this.b = bytes.subarray(start);
    try { this.follow(); } catch { this.places.clear(); this.trailer = new Map(); }
    let pages = this.trailer.has("Encrypt") ? [] : this.tryPages();
    if (!pages.length && !this.trailer.has("Encrypt")) { this.rebuild(); pages = this.tryPages(); }
    if (this.trailer.has("Encrypt")) throw new PdfError("This PDF is locked with a password or against changes, so I can't change it. Save it again without the lock (print it to PDF) and send that.");
    if (!pages.length) throw damaged();
    this.pages = pages;
  }

  /** A file without a page, for one that is made here. */
  static empty(): PdfFile {
    const f = new PdfFile(Buffer.from("%PDF-1.7\n1 0 obj\n<</Type /Catalog /Pages 2 0 R>>\nendobj\n2 0 obj\n<</Type /Pages /Count 1 /Kids [3 0 R]>>\nendobj\n3 0 obj\n<</Type /Page /Parent 2 0 R>>\nendobj\ntrailer\n<</Root 1 0 R>>\n"));
    f.pages.length = 0;
    return f;
  }

  private tryPages(): Page[] { try { return this.readPages(); } catch (e) { if (e instanceof PdfError && /pages/.test(e.message)) throw e; return []; } }

  /** The value itself, whatever points to it. */
  get(v: Value | undefined): Value {
    for (let i = 0; v instanceof Ref; i++) { if (i > 20) return null; v = this.object(v.num); }
    return v ?? null;
  }
  dict(v: Value | undefined): Dict | undefined { const d = this.get(v); return d instanceof Map ? d : d instanceof Stream ? d.dict : undefined; }
  list(v: Value | undefined): Value[] { const l = this.get(v); return Array.isArray(l) ? l : []; }
  number(v: Value | undefined): number | undefined { const n = this.get(v); return typeof n === "number" ? n : undefined; }
  name(v: Value | undefined): string | undefined { const n = this.get(v); return n instanceof Name ? n.name : undefined; }
  get root(): Dict { return this.dict(this.trailer.get("Root")) ?? new Map(); }
  /** Another value for an object, for the file that is written from this one. */
  put(num: number, v: Value): void { this.mine.set(num, v); }
  /** A new object; its reference. */
  add(v: Value): Ref { let n = this.next; while (this.places.has(n) || this.mine.has(n)) n++; this.next = n + 1; this.mine.set(n, v); return new Ref(n); }
  private next = 1;
  /** What was changed or added here; it outlives a second look at the file. */
  private readonly mine = new Map<number, Value>();

  private object(num: number): Value {
    const had = this.mine.get(num) ?? this.got.get(num);
    if (had !== undefined) return had;
    const place = this.places.get(num);
    if (!place || this.busy.has(num)) return null;
    this.busy.add(num);
    try {
      let v: Value;
      if ("at" in place) {
        try { v = this.at(place.at, num); } catch {
          // One wrong address: the table is not to be trusted, the file itself says where its objects are.
          if (this.rebuilt) return null;
          this.rebuild();
          this.busy.delete(num);
          return this.object(num);
        }
      } else v = this.inside(place.inside)[place.nth] ?? null;
      this.got.set(num, v);
      return v;
    } finally { this.busy.delete(num); }
  }

  /** The object at this place, which has to be the one with this number. */
  private at(at: number, num?: number): Value {
    const r = new Reader(this.b, at), n = r.value(0, false), gen = r.value(0, false), word = r.value(0, false);
    if (typeof n !== "number" || typeof gen !== "number" || !(word instanceof Word) || word.word !== "obj" || (num !== undefined && n !== num)) throw damaged();
    const v = r.value();
    if (v instanceof Word) return null; // "endobj" straight away
    if (!(v instanceof Map)) return v;
    r.white();
    if (this.b.toString("latin1", r.at, r.at + 6) !== "stream") return v;
    let from = r.at + 6;
    if (this.b[from] === 13) from++;
    if (this.b[from] === 10) from++;
    const said = this.number(v.get("Length"));
    let end = said !== undefined && said >= 0 ? from + said : -1;
    if (end < 0 || end > this.b.length || !/^\s*endstream/.test(this.b.toString("latin1", end, end + 20))) {
      end = this.b.indexOf("endstream", from);
      if (end < 0) throw damaged();
      if (this.b[end - 1] === 10) end--;
      if (this.b[end - 1] === 13) end--;
    }
    return new Stream(v, this.b.subarray(from, Math.max(from, end)));
  }

  /** Unpacks a stream of the file's own bookkeeping. */
  private unpack(s: Stream): Buffer {
    const filters = [this.get(s.dict.get("Filter"))].flat().map((f) => this.name(f)).filter(Boolean);
    if (!filters.length) return s.raw;
    if (filters.length > 1 || filters[0] !== "FlateDecode") throw damaged();
    let out: Buffer;
    try { out = inflateSync(s.raw, { maxOutputLength: Math.max(1, PDF_FILE_LIMITS.unpacked - this.unpacked), finishFlush: 2 }); } catch { throw damaged(); }
    this.unpacked += out.length;
    const how = this.dict([this.get(s.dict.get("DecodeParms"))].flat()[0]), predictor = this.number(how?.get("Predictor")) ?? 1;
    if (predictor < 10) { if (predictor > 1) throw damaged(); return out; }
    // PNG's way of writing only what differs from the row above and the byte before.
    const wide = Math.max(1, Math.ceil(((this.number(how?.get("Columns")) ?? 1) * (this.number(how?.get("Colors")) ?? 1) * (this.number(how?.get("BitsPerComponent")) ?? 8)) / 8)), rows = Math.floor(out.length / (wide + 1)), plain = Buffer.alloc(rows * wide);
    for (let y = 0; y < rows; y++) {
      const kind = out[y * (wide + 1)]!;
      for (let x = 0; x < wide; x++) {
        const raw = out[y * (wide + 1) + 1 + x]!, left = x ? plain[y * wide + x - 1]! : 0, up = y ? plain[(y - 1) * wide + x]! : 0, corner = x && y ? plain[(y - 1) * wide + x - 1]! : 0;
        const p = left + up - corner, a = Math.abs(p - left), b = Math.abs(p - up), c = Math.abs(p - corner);
        plain[y * wide + x] = raw + (kind === 1 ? left : kind === 2 ? up : kind === 3 ? (left + up) >> 1 : kind === 4 ? (a <= b && a <= c ? left : b <= c ? up : corner) : 0);
      }
    }
    return plain;
  }

  private inside(num: number): Value[] {
    const had = this.packed.get(num);
    if (had) return had;
    const s = this.object(num);
    if (!(s instanceof Stream)) return [];
    const text = this.unpack(s), n = this.number(s.dict.get("N")) ?? 0, first = this.number(s.dict.get("First")) ?? 0, head = new Reader(text), all: Value[] = [];
    if (n > PDF_FILE_LIMITS.objects) throw damaged();
    const where: number[] = [];
    for (let i = 0; i < n; i++) { head.value(0, false); where.push(first + Number(head.value(0, false))); }
    for (const w of where) { const v = new Reader(text, w).value(); all.push(v instanceof Word ? null : v); }
    this.packed.set(num, all);
    return all;
  }

  /** The numbers of the objects in an object stream, in their order. */
  private numbers(s: Stream): number[] {
    const text = this.unpack(s), head = new Reader(text), out: number[] = [];
    for (let i = 0, n = Math.min(this.number(s.dict.get("N")) ?? 0, PDF_FILE_LIMITS.objects); i < n; i++) { out.push(Number(head.value(0, false))); head.value(0, false); }
    return out;
  }

  /** The tables of the file, the newest first: what a newer one says of an object stands. */
  private follow(): void {
    const tail = this.b.lastIndexOf("startxref");
    if (tail < 0) throw damaged();
    const todo = [Number(new Reader(this.b, tail + 9).value(0, false))], seen = new Set<number>();
    const set = (n: number, p: Place) => { if (!this.places.has(n)) this.places.set(n, p); if (this.places.size > PDF_FILE_LIMITS.objects) throw damaged(); };
    const gone = new Set<number>();
    while (todo.length) {
      const at = todo.shift()!;
      if (!Number.isInteger(at) || at < 0 || at >= this.b.length || seen.has(at)) { if (seen.has(at)) continue; throw damaged(); }
      seen.add(at);
      const r = new Reader(this.b, at);
      r.white();
      let d: Dict;
      if (this.b.toString("latin1", r.at, r.at + 4) === "xref") {
        r.at += 4;
        for (;;) {
          const first = r.value(0, false);
          if (first instanceof Word) { if (first.word !== "trailer") throw damaged(); break; }
          const count = Number(r.value(0, false));
          for (let i = 0; i < count; i++) {
            const where = Number(r.value(0, false));
            r.value(0, false);
            const kind = r.value(0, false), n = Number(first) + i;
            if (kind instanceof Word && kind.word === "n" && !gone.has(n)) set(n, { at: where }); else if (!this.places.has(n)) gone.add(n);
          }
        }
        const t = r.value();
        if (!(t instanceof Map)) throw damaged();
        d = t;
        const more = d.get("XRefStm");
        if (typeof more === "number") { todo.unshift(more); for (const n of gone) gone.delete(n); } // the rest of a file for old and new readers
      } else {
        const s = this.at(at);
        if (!(s instanceof Stream)) throw damaged();
        d = s.dict;
        const rows = this.unpack(s), w = this.list(d.get("W")).map(Number), size = Number(d.get("Size")), index = d.has("Index") ? this.list(d.get("Index")).map(Number) : [0, size];
        if (w.length < 3 || w.some((x) => !(x >= 0 && x <= 8))) throw damaged();
        const long = w[0]! + w[1]! + w[2]!;
        let p = 0;
        const read = (n: number) => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + (rows[p++] ?? 0); return v; };
        for (let i = 0; i + 1 < index.length; i += 2) for (let n = index[i]!, end = n + index[i + 1]!; n < end && p + long <= rows.length; n++) {
          const kind = w[0] ? read(w[0]) : 1, a = read(w[1]!), b = read(w[2]!);
          if (gone.has(n)) continue;
          if (kind === 1) set(n, { at: a }); else if (kind === 2) set(n, { inside: a, nth: b }); else if (!this.places.has(n)) gone.add(n);
        }
      }
      for (const [k, v] of d) if (!this.trailer.has(k)) this.trailer.set(k, v);
      const before = d.get("Prev");
      if (typeof before === "number") todo.push(before);
    }
  }

  /** Without a table: every "12 0 obj" in the file, the last one of a number. */
  private rebuild(): void {
    this.rebuilt = true;
    this.places = new Map();
    this.got.clear();
    this.packed.clear();
    const packs: number[] = [];
    for (let at = this.b.indexOf(" obj"); at >= 0; at = this.b.indexOf(" obj", at + 4)) {
      const m = /(?:^|[^\d])(\d{1,8})[ \r\n]+\d{1,5}$/.exec(this.b.toString("latin1", Math.max(0, at - 20), at));
      if (!m) continue;
      const from = at - (m[0].length - (/^\d/.test(m[0]) ? 0 : 1)), num = Number(m[1]);
      this.places.set(num, { at: from });
      if (this.places.size > PDF_FILE_LIMITS.objects) throw damaged();
      if (/\/(?:Type\s*\/)?(?:ObjStm|XRef)\b/.test(this.b.toString("latin1", at, at + 400))) packs.push(num);
    }
    for (let at = this.b.indexOf("trailer"); at >= 0; at = this.b.indexOf("trailer", at + 7)) {
      try { const t = new Reader(this.b, at + 7).value(); if (t instanceof Map) for (const [k, v] of t) this.trailer.set(k, v); } catch { /* not one */ }
    }
    for (const num of packs) {
      try {
        const s = this.object(num);
        if (!(s instanceof Stream)) continue;
        if (this.name(s.dict.get("Type")) === "XRef") { for (const k of ["Root", "Encrypt", "Info"]) if (s.dict.has(k)) this.trailer.set(k, s.dict.get(k)!); continue; }
        this.numbers(s).forEach((n, nth) => { if (!this.places.has(n) || "inside" in this.places.get(n)!) this.places.set(n, { inside: num, nth }); });
      } catch { /* the others may be whole */ }
    }
    if (!this.dict(this.trailer.get("Root"))) for (const num of this.places.keys()) if (this.name(this.dict(new Ref(num))?.get("Type")) === "Catalog") this.trailer.set("Root", new Ref(num));
  }

  private readPages(): Page[] {
    const out: Page[] = [], seen = new Set<number>(), inherit = ["Resources", "MediaBox", "CropBox", "Rotate"];
    const walk = (v: Value | undefined, from: Dict, depth: number) => {
      const num = v instanceof Ref ? v.num : 0, d = this.dict(v);
      if (!d || depth > PDF_FILE_LIMITS.depth || (num && seen.has(num))) return;
      if (num) seen.add(num);
      const here: Dict = new Map(from);
      for (const k of inherit) if (d.has(k)) here.set(k, d.get(k)!);
      if (d.has("Kids") && this.name(d.get("Type")) !== "Page") { for (const k of this.list(d.get("Kids"))) walk(k, here, depth + 1); return; }
      if (out.length >= PDF_FILE_LIMITS.pages) throw new PdfError(`This PDF has more than ${PDF_FILE_LIMITS.pages} pages, the most I can work on.`);
      out.push({ num, dict: new Map([...here, ...d]) });
    };
    walk(this.root.get("Pages"), new Map(), 0);
    return out;
  }
}

/** A page of the new file. `turn`: by so many degrees more, clockwise. */
export interface Chosen { from: PdfFile; page: Page; turn?: number }

const nameText = (n: string) => `/${n.replace(/[^!-~]|[#()<>[\]{}/%]/g, (c) => `#${(c.charCodeAt(0) & 255).toString(16).padStart(2, "0")}`)}`;
const numberText = (n: number) => (Number.isInteger(n) ? String(n) : String(Number(n.toFixed(6))).includes("e") ? "0" : String(Number(n.toFixed(6))));
const stringText = (s: string) => `(${s.replace(/[\\()\r]/g, (c) => (c === "\r" ? "\\r" : `\\${c}`))})`;

/**
 * A new file of these pages. `whole`: they are all pages of one file in their order, so what belongs to the file as a whole
 * (its outline, names, tags) stays. Forms stay forms: a field goes along when one of its boxes stands on a page that does.
 */
export function writePdf(pages: readonly Chosen[], o: { whole?: boolean } = {}): Buffer {
  const parts: Buffer[] = [Buffer.from("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n", "latin1")], places: number[] = [0];
  let size = parts[0]!.length;
  const numbers = new Map<PdfFile, Map<number, number>>(), queue: { from: PdfFile; num: number; to: number }[] = [], theirs = new Map<PdfFile, Set<number>>();
  const next = () => places.push(-1) - 1;
  const catalog = next(), tree = next(), own = pages.map(() => next());
  pages.forEach((p, i) => {
    let of = numbers.get(p.from);
    if (!of) { numbers.set(p.from, of = new Map()); theirs.set(p.from, new Set(p.from.pages.map((x) => x.num).filter(Boolean))); }
    if (p.page.num && !of.has(p.page.num)) of.set(p.page.num, own[i]!);
  });
  const text = (v: Value, from: PdfFile, depth = 0): string => {
    if (depth > PDF_FILE_LIMITS.depth * 2) throw damaged();
    if (v === null || typeof v === "boolean") return String(v);
    if (typeof v === "number") return numberText(v);
    if (v instanceof Name) return nameText(v.name);
    if (v instanceof Str) return stringText(v.bytes);
    if (Array.isArray(v)) return `[${v.map((x) => text(x, from, depth + 1)).join(" ")}]`;
    if (v instanceof Map) return `<<${[...v].map(([k, x]) => `${nameText(k)} ${text(x, from, depth + 1)}`).join(" ")}>>`;
    if (v instanceof Stream) return "null"; // stands only as an object of its own
    const of = numbers.get(from)!;
    let to = of.get(v.num);
    if (to === undefined) {
      if (theirs.get(from)!.has(v.num)) return "null"; // a link to a page that is not in the new file
      of.set(v.num, to = next());
      queue.push({ from, num: v.num, to });
    }
    return `${to} 0 R`;
  };
  const put = (to: number, ...body: Buffer[]) => {
    const all = [Buffer.from(`${to} 0 obj\n`), ...body, Buffer.from("\nendobj\n")];
    places[to] = size;
    for (const b of all) { parts.push(b); size += b.length; }
  };
  const latin = (s: string) => Buffer.from(s, "latin1");
  const drain = () => {
    for (let job = queue.pop(); job; job = queue.pop()) {
      const v = job.from.get(new Ref(job.num));
      if (v instanceof Stream) put(job.to, latin(`${text(new Map([...v.dict, ["Length", v.raw.length]]), job.from)}\nstream\n`), v.raw, latin("\nendstream"));
      else put(job.to, latin(text(v, job.from)));
    }
  };
  pages.forEach((p, i) => {
    const d: Dict = new Map(p.page.dict);
    d.delete("Parent");
    if (!o.whole) for (const k of ["StructParents", "B"]) d.delete(k);
    if (!d.has("MediaBox")) d.set("MediaBox", [0, 0, 612, 792]);
    if (p.turn) d.set("Rotate", ((((p.from.number(d.get("Rotate")) ?? 0) + p.turn) % 360) + 360) % 360);
    put(own[i]!, latin(`${text(d, p.from).slice(0, -2)} /Parent ${tree} 0 R>>`));
  });
  put(tree, latin(`<</Type /Pages /Count ${pages.length} /Kids [${own.map((n) => `${n} 0 R`).join(" ")}]>>`));
  const files = [...numbers.keys()];
  let rest = "";
  if (o.whole && files.length === 1) { const d: Dict = new Map(files[0]!.root); for (const k of ["Type", "Pages", "AcroForm"]) d.delete(k); rest = text(d, files[0]!).slice(2, -2); }
  const forms = files.flatMap((f) => {
    const form = f.dict(f.root.get("AcroForm"));
    if (!form) return [];
    const boxes = new Set<number>();
    for (const p of pages) if (p.from === f) for (const a of f.list(p.page.dict.get("Annots"))) if (a instanceof Ref) boxes.add(a.num);
    const stays = (v: Value, depth: number): boolean => (v instanceof Ref && boxes.has(v.num)) || (depth < 20 && f.list(f.dict(v)?.get("Kids")).some((k) => stays(k, depth + 1)));
    const fields = f.list(form.get("Fields")).filter((x) => o.whole || stays(x, 0));
    return fields.length ? [{ f, form, fields }] : [];
  });
  if (forms.length) {
    const { f, form } = forms[0]!, d: Dict = new Map(form);
    for (const k of ["Fields", "XFA", ...(o.whole ? [] : ["CO"])]) d.delete(k); // a second description of the form, which would not know what was changed
    rest += ` /AcroForm ${text(d, f).slice(0, -2)} /Fields [${forms.flatMap((x) => x.fields.map((v) => text(v, x.f))).join(" ")}]>>`;
  }
  put(catalog, latin(`<</Type /Catalog /Pages ${tree} 0 R ${rest}>>`));
  drain();
  const table = `xref\n0 ${places.length}\n0000000000 65535 f \n${places.slice(1).map((p) => `${String(p).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<</Size ${places.length} /Root ${catalog} 0 R>>\nstartxref\n${size}\n%%EOF\n`;
  parts.push(latin(table));
  return Buffer.concat(parts);
}

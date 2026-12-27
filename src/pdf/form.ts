// The fields of a PDF form (ADR-0452): which there are, what stands in them, and filling them in. A filled field gets its value and the
// drawing of it, so every reader shows and prints it, also one that draws nothing itself (a phone's preview).
import { encode, pdfHolds, textWidth } from "../tools/builtin/pdf.ts";
import { besides, type Box, printedWords } from "./near.ts";
import { Name, PdfError, type PdfFile, Ref, Str, Stream, type Dict, type Value } from "./file.ts";

export interface Field {
  /** Its whole name in the file. */ name: string;
  /** What a reader shows as its name, when it has one. */ label?: string;
  kind: "text" | "check" | "choice" | "pick" | "signature";
  value: string;
  /** Of a choice or pick: what it can be. */ options?: string[];
  long?: boolean; most?: number; page?: number; required?: boolean; locked?: boolean;
  /** Where its first box stands, from the page's top left. */ at?: Box; /** What is printed beside it. */ near?: string;
}
interface Found extends Field { num: number; dict: Dict; inherited: Dict; boxes: { num: number; dict: Dict }[]; flags: number }

/** A name or value that many fields share stands with each of them here, so it is cut; the file keeps the whole of it. */
const MOST_FIELDS = 2_000, MOST_BOXES = 20_000, MOST_OPTIONS = 2_000, MOST_LETTERS = 2_000, MOST_SIZE = 144;
const READ_ONLY = 1, REQUIRED = 2, LONG = 1 << 12, PASSWORD = 1 << 13, RADIO = 1 << 15, BUTTON = 1 << 16, EDITABLE = 1 << 18, COMB = 1 << 24;

const wide = (bytes: string) => bytes.startsWith("\xfe\xff");
export const fromPdf = (s: Str): string => {
  if (!wide(s.bytes)) return s.bytes.slice(0, MOST_LETTERS);
  const b = Buffer.from(s.bytes.slice(2, 2 + 2 * MOST_LETTERS), "latin1");
  return b.subarray(0, b.length & ~1).swap16().toString("utf16le");
};
const toPdf = (s: string): Str => {
  if (/^[\t\n\r -~]*$/.test(s)) return new Str(s);
  let out = "\xfe\xff";
  for (let i = 0; i < s.length; i++) out += String.fromCharCode(s.charCodeAt(i) >> 8, s.charCodeAt(i) & 255);
  return new Str(out);
};
const flat = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

function find(f: PdfFile): Found[] {
  const form = f.dict(f.root.get("AcroForm")), out: Found[] = [], seen = new Set<number>(), pages = new Map<number, number>();
  if (!form) return [];
  f.pages.forEach((p, i) => { for (const a of f.list(p.dict.get("Annots"))) if (a instanceof Ref) pages.set(a.num, i + 1); });
  const say = (v: Value | undefined): string => { const x = f.get(v); return x instanceof Str ? fromPdf(x) : x instanceof Name ? x.name : x instanceof Stream ? "" : Array.isArray(x) ? x.slice(0, 200).map(say).join(", ").slice(0, MOST_LETTERS) : ""; };
  let count = 0;
  const walk = (v: Value, before: string, from: Dict, depth: number) => {
    const d = f.get(v);
    if (!(d instanceof Map) || !(v instanceof Ref) || seen.has(v.num) || depth > 20 || out.length >= MOST_FIELDS) return;
    seen.add(v.num);
    const own = f.get(d.get("T")), name = own instanceof Str ? [before, fromPdf(own).slice(0, 1_000)].filter(Boolean).join(".") : before, here: Dict = new Map(from);
    for (const k of ["FT", "Ff", "V", "DA", "Q", "MaxLen", "Opt", "TU"]) if (d.has(k)) here.set(k, d.get(k)!);
    const kids = f.list(d.get("Kids")).filter((k): k is Ref => k instanceof Ref), named = kids.filter((k) => f.dict(k)?.has("T"));
    if (named.length) { for (const k of kids) walk(k, name, here, depth + 1); return; }
    const type = f.name(here.get("FT")), flags = f.number(here.get("Ff")) ?? 0;
    if (!type || (type === "Btn" && flags & BUTTON)) return;
    const boxes = (kids.length ? kids : [v]).flatMap((k) => { const b = f.get(k); return b instanceof Map ? [{ num: k.num, dict: b }] : []; });
    if ((count += boxes.length) > MOST_BOXES) throw new PdfError("This form has more boxes than I can work on.");
    const label = say(here.get("TU")).trim(), opts = f.list(here.get("Opt")).slice(0, MOST_OPTIONS);
    const base = { num: v.num, dict: d, inherited: here, boxes, flags, name, ...(label && label !== name ? { label } : {}), ...(flags & REQUIRED ? { required: true } : {}), ...(flags & (READ_ONLY | PASSWORD) ? { locked: true } : {}), ...(boxes[0] && pages.has(boxes[0].num) ? { page: pages.get(boxes[0].num)! } : {}) };
    if (type === "Tx") { const most = f.number(here.get("MaxLen")); out.push({ ...base, kind: "text", value: say(here.get("V")), ...(flags & LONG ? { long: true } : {}), ...(most ? { most } : {}) }); return; }
    if (type === "Ch") { out.push({ ...base, kind: "choice", value: say(here.get("V")), options: opts.map((o) => { const pair = f.list(o); return say(pair.length ? pair[1] ?? pair[0] : o); }) }); return; }
    if (type === "Sig") { out.push({ ...base, kind: "signature", value: f.get(here.get("V")) ? "signed" : "" }); return; }
    const on = [...new Set(boxes.map((b) => stateOf(f, b.dict)))], now = f.name(here.get("V")) ?? f.name(boxes[0]?.dict.get("AS")) ?? "Off";
    if (flags & RADIO || on.length > 1) out.push({ ...base, kind: "pick", value: now === "Off" ? "" : shownState(f, opts, now), options: on.map((s) => shownState(f, opts, s)) });
    else out.push({ ...base, kind: "check", value: now === "Off" ? "" : "yes" });
  };
  for (const v of f.list(form.get("Fields"))) walk(v, "", new Map(["DA", "Q"].flatMap((k) => form.has(k) ? [[k, form.get(k)!] as const] : [])), 0);
  return out;
}
/** The name of a box's state when it is on. */
function stateOf(f: PdfFile, box: Dict): string { for (const k of f.dict(f.dict(box.get("AP"))?.get("N"))?.keys() ?? []) if (k !== "Off") return k; return "Yes"; }
/** Some files number the states and keep their words in a list. */
const shownState = (f: PdfFile, opts: readonly Value[], state: string): string => { const o = /^\d+$/.test(state) ? f.get(opts[Number(state)]) : null; return o instanceof Str ? fromPdf(o) : state; };

/** Where a box stands as a reader shows it, on a page that is not turned. */
function placeOf(f: PdfFile, x: Found): Box | undefined {
  const r = f.list(x.boxes[0]?.dict.get("Rect")).map((v) => f.number(v) ?? 0), p = x.page && f.pages[x.page - 1]?.dict;
  if (!p || r.length < 4) return undefined;
  const m = f.list(p.get("CropBox") ?? p.get("MediaBox")).map((v) => f.number(v) ?? 0), left = Math.min(m[0] ?? 0, m[2] ?? 0), top = Math.max(m[1] ?? 0, m[3] ?? 792);
  if ((f.number(p.get("Rotate")) ?? 0) % 360) return undefined;
  return { page: x.page!, x0: Math.min(r[0]!, r[2]!) - left, x1: Math.max(r[0]!, r[2]!) - left, y0: top - Math.max(r[1]!, r[3]!), y1: top - Math.min(r[1]!, r[3]!), tick: x.kind === "check" || x.kind === "pick" };
}
/** The fields, those without a readable name with what is printed beside them. */
export async function describedFields(f: PdfFile, bytes: Buffer, words: typeof printedWords = printedWords): Promise<Field[]> {
  const fields = formFields(f), bare = fields.filter((x) => !x.label && x.at);
  const printed = bare.length ? await words(bytes) : undefined;
  if (printed) { const boxes = fields.flatMap((x) => (x.at ? [x.at] : [])); for (const x of bare) { const near = besides(x.at!, printed, boxes); if (near) x.near = near; } }
  return fields;
}
export const formFields = (f: PdfFile): Field[] => find(f).map((x) => ({ ...x, at: placeOf(f, x) })).map(({ name, label, kind, value, options, long, most, page, required, locked, at }) => ({ ...(at ? { at } : {}), name, kind, value, ...(label ? { label } : {}), ...(options ? { options } : {}), ...(long ? { long } : {}), ...(most ? { most } : {}), ...(page ? { page } : {}), ...(required ? { required } : {}), ...(locked ? { locked } : {}) }));

/** One line for each field, for the model. */
export function fieldLines(fields: readonly Field[]): string {
  return fields.map((x) => `- ${JSON.stringify(x.name)}${x.label ? ` (${x.label.replace(/\s+/g, " ").slice(0, 160)})` : x.near ? ` (printed beside it: “${x.near}”)` : ""}: ${x.kind === "check" ? "tick box, yes or no" : x.kind === "signature" ? "signature, signed by hand" : x.kind === "pick" || x.kind === "choice" ? `one of ${x.options!.slice(0, 40).map((o) => JSON.stringify(o)).join(", ")}${x.options!.length > 40 ? " and more" : ""}` : `text${x.long ? ", several lines" : ""}${x.most ? `, at most ${x.most} signs` : ""}`}${x.page ? `, page ${x.page}` : ""}${x.required ? ", required" : ""}${x.locked ? ", cannot be changed" : ""}${x.value ? `. Now: ${JSON.stringify(x.value.slice(0, 200))}` : ""}`).join("\n");
}

const YES = /^(?:yes|y|true|on|x|1|checked|check|ticked|tick|✓|✔|☑)$/i, NO = /^(?:|no|n|false|off|0|unchecked|uncheck|empty|none)$/i;

/** The field that is meant: by its whole name, by its label, by the last part of its name, or by words only one of them has. */
function meant(all: readonly Found[], said: string): Found {
  const w = flat(said), last = (x: Found) => flat(x.name.split(".").at(-1)!.replace(/\[\d+\]$/, ""));
  const tries: ((x: Found) => boolean)[] = [(x) => x.name === said, (x) => flat(x.name) === w, (x) => flat(x.label ?? "") === w, (x) => last(x) === w, (x) => w.length > 2 && flat(x.label ?? "").includes(w), (x) => w.length > 2 && flat(x.name).includes(w)];
  for (const t of tries) {
    const hits = all.filter(t);
    if (hits.length === 1) return hits[0]!;
    if (hits.length > 1) throw new PdfError(`“${said}” fits ${hits.length} fields: ${hits.slice(0, 8).map((h) => JSON.stringify(h.name)).join(", ")}. Give the whole name.`);
  }
  throw new PdfError(`There is no field “${said}” in this form. Look at its fields first.`);
}

/** Fills the fields in. All of it or nothing: a value that does not fit is said before anything is changed. */
export function fillForm(f: PdfFile, values: readonly { name: string; value: string }[]): string[] {
  const all = find(f), done: string[] = [], todo: (() => void)[] = [];
  if (!all.length) throw new PdfError(f.dict(f.root.get("AcroForm"))?.has("XFA") ? "This form was made for Adobe Reader alone (XFA): its fields can't be filled in here." : "This PDF has no fields to fill in: its lines are only drawn.");
  for (const { name, value: raw } of values) {
    const x = meant(all, name), value = raw.replace(/\r\n?/g, "\n").trim(), opts = f.list(x.inherited.get("Opt"));
    const called = x.label ?? x.name;
    if (x.locked) throw new PdfError(`The field “${called}” cannot be changed.`);
    if (x.kind === "signature") throw new PdfError(`“${called}” is a signature: the person signs it by hand.`);
    if (x.kind === "check" || x.kind === "pick") {
      let state = "Off";
      if (x.kind === "check") { if (YES.test(value) || flat(value) === flat(stateOf(f, x.boxes[0]!.dict))) state = stateOf(f, x.boxes[0]!.dict); else if (!NO.test(value)) throw new PdfError(`“${called}” is a tick box: yes or no.`); }
      else if (value) {
        const hit = x.boxes.map((b) => stateOf(f, b.dict)).find((s) => flat(s) === flat(value) || flat(shownState(f, opts, s)) === flat(value));
        if (!hit) throw new PdfError(`“${called}” can only be one of ${x.options!.map((o) => `“${o}”`).join(", ")}.`);
        state = hit;
      }
      todo.push(() => {
        f.put(x.num, new Map([...x.dict, ["V", new Name(state)]]));
        for (const b of x.boxes) {
          const mine = stateOf(f, b.dict), on = mine === state, now = f.get(new Ref(b.num)) as Dict;
          const looks = f.dict(b.dict.get("AP"))?.has("N") ? [] : [["AP", tick(f, b.dict, mine)] as const];
          f.put(b.num, new Map([...now, ["AS", new Name(on ? mine : "Off")], ...looks]));
        }
      });
    } else {
      let kept: Value = toPdf(value), shown = value;
      if (x.kind === "choice" && value) {
        const at = x.options!.findIndex((o) => flat(o) === flat(value)), code = opts.findIndex((o) => { const c = f.get(f.list(o)[0]); return c instanceof Str && flat(fromPdf(c)) === flat(value); }), n = at >= 0 ? at : code;
        if (n < 0 && !(x.flags & EDITABLE)) throw new PdfError(`“${called}” can only be one of ${x.options!.slice(0, 30).map((o) => `“${o}”`).join(", ")}.`);
        if (n >= 0) { shown = x.options![n]!; const c = f.get(f.list(opts[n])[0]); kept = c instanceof Str ? c : toPdf(shown); }
      }
      if (x.most && [...value].length > x.most) throw new PdfError(`“${called}” holds at most ${x.most} signs; “${value.slice(0, 40)}” has ${[...value].length}.`);
      if (!pdfHolds(shown)) throw new PdfError(`“${shown.slice(0, 40)}” has letters the font of a form does not have here; only Western European ones work.`);
      todo.push(() => {
        const next: Dict = new Map([...x.dict, ["V", kept]]);
        next.delete("RV"); next.delete("I");
        f.put(x.num, next);
        for (const b of x.boxes) f.put(b.num, new Map([...(f.get(new Ref(b.num)) as Dict), ["AP", new Map([["N", drawn(f, x, b.dict, shown)]])]]));
      });
    }
    done.push(`${called}: ${value || "(empty)"}`);
  }
  for (const t of todo) t();
  return done;
}

/** Width, height and the turn of a box. */
function sizeOf(f: PdfFile, box: Dict): { w: number; h: number; turn: number } {
  const r = f.list(box.get("Rect")).map((n) => f.number(n) ?? 0), w = Math.abs((r[2] ?? 0) - (r[0] ?? 0)), h = Math.abs((r[3] ?? 0) - (r[1] ?? 0)), turn = (((f.number(f.dict(box.get("MK"))?.get("R")) ?? 0) % 360) + 360) % 360;
  return turn % 180 ? { w: h, h: w, turn } : { w, h, turn };
}
const n = (x: number) => String(Math.round(x * 1000) / 1000);
const literal = (s: string) => `(${s.replace(/[\\()]/g, "\\$&")})`;
const COLOR: Record<number, [string, string]> = { 1: ["g", "G"], 3: ["rg", "RG"], 4: ["k", "K"] };

function looks(f: PdfFile, box: Dict, w: number, h: number, turn: number, body: string, font: string, name: string): Ref {
  const mk = f.dict(box.get("MK")), paint = (k: string) => f.list(mk?.get(k)).map((c) => f.number(c) ?? 0), back = paint("BG"), edge = paint("BC"), thick = f.number(f.dict(box.get("BS"))?.get("W")) ?? 1;
  const ops = [...(COLOR[back.length] ? [`${back.map(n).join(" ")} ${COLOR[back.length]![0]} 0 0 ${n(w)} ${n(h)} re f`] : []), ...(COLOR[edge.length] && thick > 0 ? [`${edge.map(n).join(" ")} ${COLOR[edge.length]![1]} ${n(thick)} w ${n(thick / 2)} ${n(thick / 2)} ${n(w - thick)} ${n(h - thick)} re S`] : []), body].join("\n");
  const matrix = turn === 90 ? [0, 1, -1, 0, h, 0] : turn === 180 ? [-1, 0, 0, -1, w, h] : turn === 270 ? [0, -1, 1, 0, 0, w] : undefined;
  const type: Dict = new Map<string, Value>([["Type", new Name("Font")], ["Subtype", new Name("Type1")], ["BaseFont", new Name(font)], ...(font === "ZapfDingbats" ? [] : [["Encoding", new Name("WinAnsiEncoding")] as const])]);
  return f.add(new Stream(new Map<string, Value>([["Type", new Name("XObject")], ["Subtype", new Name("Form")], ["BBox", [0, 0, w, h]], ...(matrix ? [["Matrix", matrix] as const] : []), ["Resources", new Map([["Font", new Map([[name, type]])]])]]), Buffer.from(ops, "latin1")));
}

function tick(f: PdfFile, box: Dict, state: string): Dict {
  const { w, h, turn } = sizeOf(f, box), size = Math.min(w, h) * 0.8;
  return new Map([["N", new Map([[state, looks(f, box, w, h, turn, `q 0 g BT /ZaDb ${n(size)} Tf ${n((w - size * 0.846) / 2)} ${n((h - size * 0.7) / 2)} Td (4) Tj ET Q`, "ZapfDingbats", "ZaDb")], ["Off", looks(f, box, w, h, turn, "", "ZapfDingbats", "ZaDb")]])]]);
}

/** Words set into lines of this width. */
function lines(text: string, size: number, width: number): string[] {
  const out: string[] = [];
  for (const part of text.split("\n")) {
    let line = "";
    for (const word of encode(part).split(" ")) {
      let rest = word;
      if (line && textWidth(`${line} ${rest}`, "F1", size) > width) { out.push(line); line = ""; }
      while (!line && rest.length > 1) { let k = 1; while (k < rest.length && textWidth(rest.slice(0, k + 1), "F1", size) <= width) k++; if (k >= rest.length) break; out.push(rest.slice(0, k)); rest = rest.slice(k); }
      line = line ? `${line} ${rest}` : rest;
    }
    out.push(line);
  }
  return out;
}

function drawn(f: PdfFile, x: Found, box: Dict, text: string): Ref {
  const { w, h, turn } = sizeOf(f, box), da = f.get(x.inherited.get("DA")), how = da instanceof Str ? da.bytes.slice(0, 500) : "", said = Math.min(MOST_SIZE, Number(/([\d.]+)\s+Tf\b/.exec(how)?.[1] ?? 0));
  const color = /(?:-?[\d.]+\s+){1,4}(?:rg|g|k)\b/.exec(how.replace(/^.*\bTf\b/s, ""))?.[0] ?? /(?:-?[\d.]+\s+){1,4}(?:rg|g|k)\b/.exec(how)?.[0] ?? "0 g";
  const side = f.number(x.inherited.get("Q")) ?? 0, pad = 2, room = Math.max(1, w - 2 * pad), rows: string[] = [];
  const at = (s: string, size: number, y: number, left = pad, width = room) => { const free = width - textWidth(s, "F1", size); if (s) rows.push(`1 0 0 1 ${n(left + Math.max(0, side === 1 ? free / 2 : side === 2 ? free : 0))} ${n(y)} Tm ${literal(s)} Tj`); };
  let size: number;
  if (x.flags & LONG) {
    size = said || 12;
    while (size > 4 && lines(text, size, room).length * size * 1.15 > h - 2 * pad) size -= 0.5;
    lines(text, size, room).forEach((l, i) => at(l, size, h - pad - size * (0.9 + i * 1.15)));
  } else {
    const one = encode(text.replace(/\n+/g, " "));
    size = said || Math.max(4, Math.min(12, h * 0.7));
    const y = () => (h - size) / 2 + size * 0.22;
    if (x.flags & COMB && x.most) { const cell = w / x.most; size = Math.min(size, cell * 1.4); const from = side === 2 ? x.most - one.length : side === 1 ? Math.floor((x.most - one.length) / 2) : 0; [...one].forEach((c, i) => rows.push(`1 0 0 1 ${n((from + i) * cell + (cell - textWidth(c, "F1", size)) / 2)} ${n(y())} Tm ${literal(c)} Tj`)); }
    else { while (size > 4 && textWidth(one, "F1", size) > room) size -= 0.25; at(one, size, y()); }
  }
  return looks(f, box, w, h, turn, `/Tx BMC\nq 1 1 ${n(Math.max(1, w - 2))} ${n(Math.max(1, h - 2))} re W n\nBT ${color} /Helv ${n(size)} Tf\n${rows.join("\n")}\nET Q\nEMC`, "Helvetica", "Helv");
}

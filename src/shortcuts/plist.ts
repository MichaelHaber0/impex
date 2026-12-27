// Apple's binary property list, written and read (ADR-0384): the form a shortcut has inside its signed file. Only what a
// shortcut holds: text, numbers, yes or no, dates, bytes, lists and keyed lists. Files come from strangers too (a shared
// link), so the reader never trusts a length or a reference.
export type Plist = string | number | boolean | Date | Buffer | Plist[] | { [key: string]: Plist };

const EPOCH = Date.UTC(2001, 0, 1); // what Apple counts dates from
const LIMITS = { objects: 200_000, visits: 150_000, depth: 60 };
const damaged = () => new Error("This binary property list is damaged.");

const isKeyed = (v: Plist): v is { [key: string]: Plist } => typeof v === "object" && !Array.isArray(v) && !(v instanceof Date) && !Buffer.isBuffer(v);

const intBytes = (n: number): Buffer => {
  const wide = n < 0 || n > 0xffff_ffff;
  const size = wide ? 8 : n > 0xffff ? 4 : n > 0xff ? 2 : 1;
  const b = Buffer.alloc(size + 1);
  b[0] = 0x10 | Math.log2(size);
  if (wide) b.writeBigInt64BE(BigInt(n), 1); else b.writeUIntBE(n, 1, size);
  return b;
};
const head = (kind: number, length: number): Buffer => (length < 15 ? Buffer.from([kind << 4 | length]) : Buffer.concat([Buffer.from([kind << 4 | 15]), intBytes(length)]));
const double = (kind: number, n: number): Buffer => { const b = Buffer.alloc(9); b[0] = kind; b.writeDoubleBE(n, 1); return b; };

export function writePlist(root: Plist): Buffer {
  const objects: { value: Plist; refs?: number[] }[] = [];
  const texts = new Map<string, number>(); // the same words are written once
  const add = (value: Plist): number => {
    if (typeof value === "string") {
      const known = texts.get(value);
      if (known !== undefined) return known;
      texts.set(value, objects.length);
    }
    const at = objects.push({ value }) - 1;
    if (Array.isArray(value)) objects[at]!.refs = value.map(add);
    else if (isKeyed(value)) objects[at]!.refs = [...Object.keys(value).map(add), ...Object.values(value).map(add)];
    return at;
  };
  add(root);
  const refSize = objects.length > 0xffff ? 4 : objects.length > 0xff ? 2 : 1;
  const refs = (list: number[]) => { const b = Buffer.alloc(list.length * refSize); list.forEach((r, i) => b.writeUIntBE(r, i * refSize, refSize)); return b; };
  const encode = ({ value: v, refs: r }: { value: Plist; refs?: number[] }): Buffer => {
    if (typeof v === "boolean") return Buffer.from([v ? 9 : 8]);
    if (typeof v === "number") return Number.isSafeInteger(v) ? intBytes(v) : double(0x23, v);
    if (v instanceof Date) return double(0x33, (v.getTime() - EPOCH) / 1000);
    if (Buffer.isBuffer(v)) return Buffer.concat([head(4, v.length), v]);
    if (typeof v === "string") return /^[\x00-\x7f]*$/.test(v) ? Buffer.concat([head(5, v.length), Buffer.from(v, "latin1")]) : Buffer.concat([head(6, v.length), Buffer.from(v, "utf16le").swap16()]);
    return Buffer.concat([head(Array.isArray(v) ? 10 : 13, Array.isArray(v) ? v.length : r!.length / 2), refs(r!)]);
  };
  const parts: Buffer[] = [Buffer.from("bplist00")];
  let size = 8;
  const offsets = objects.map((o) => { const at = size; const b = encode(o); parts.push(b); size += b.length; return at; });
  const offsetSize = size > 0xffffff ? 4 : size > 0xffff ? 3 : size > 0xff ? 2 : 1;
  const table = Buffer.alloc(offsets.length * offsetSize);
  offsets.forEach((o, i) => table.writeUIntBE(o, i * offsetSize, offsetSize));
  const trailer = Buffer.alloc(32);
  trailer[6] = offsetSize;
  trailer[7] = refSize;
  trailer.writeUInt32BE(objects.length, 12);
  trailer.writeUInt32BE(size, 28);
  return Buffer.concat([...parts, table, trailer]);
}

export function readPlist(buf: Buffer): Plist {
  if (buf.length < 40 || buf.toString("latin1", 0, 6) !== "bplist") throw new Error("This is not a binary property list.");
  const t = buf.length - 32;
  const offsetSize = buf[t + 6]!;
  const refSize = buf[t + 7]!;
  const count = Number(buf.readBigUInt64BE(t + 8));
  const top = Number(buf.readBigUInt64BE(t + 16));
  const table = Number(buf.readBigUInt64BE(t + 24));
  if (offsetSize < 1 || offsetSize > 6 || refSize < 1 || refSize > 6 || count < 1 || count > LIMITS.objects || top >= count || table < 8 || table + count * offsetSize > t) throw damaged();
  let visits = 0, held = 0;
  /** Counted before room is made for them: a list that holds itself has as many entries as it likes. */
  const visit = (n: number) => { if ((visits += n) > LIMITS.visits) throw damaged(); };
  /** One text stands in many places, so it is read once: a small file could fill the memory otherwise (E-1650). */
  const texts = new Map<number, string | Buffer>();
  const slice = (at: number, length: number) => { if (length < 0 || at + length > table) throw damaged(); return buf.subarray(at, at + length); };
  const int = (at: number): { n: number; end: number } => {
    const marker = slice(at, 1)[0]!;
    if (marker >> 4 !== 1 || (marker & 15) > 4) throw damaged();
    const size = 1 << (marker & 15);
    const b = slice(at + 1, size);
    return { n: size <= 4 ? b.readUIntBE(0, size) : Number(b.readBigInt64BE(size - 8)), end: at + 1 + size };
  };
  const read = (ref: number, depth: number): Plist => {
    if (ref >= count || depth > LIMITS.depth) throw damaged();
    const known = texts.get(ref);
    if (known !== undefined) return known;
    const at = buf.readUIntBE(table + ref * offsetSize, offsetSize);
    const marker = slice(at, 1)[0]!;
    const kind = marker >> 4;
    const low = marker & 15;
    if (marker === 0) return "";
    if (marker === 8 || marker === 9) return marker === 9;
    if (kind === 1) return int(at).n;
    if (marker === 0x22) return slice(at + 1, 4).readFloatBE();
    if (marker === 0x23) return slice(at + 1, 8).readDoubleBE();
    if (marker === 0x33) return new Date(EPOCH + slice(at + 1, 8).readDoubleBE() * 1000);
    if (kind === 8) return slice(at + 1, low + 1).readUIntBE(0, Math.min(low + 1, 6)); // a reference inside an archived object
    const { n, end } = low === 15 ? int(at + 1) : { n: low, end: at + 1 };
    if (kind === 4 || kind === 5 || kind === 6) {
      const bytes = slice(end, kind === 6 ? n * 2 : n);
      if ((held += bytes.length) > buf.length) throw damaged(); // each text has bytes of its own
      const value = kind === 4 ? Buffer.from(bytes) : kind === 5 ? bytes.toString("latin1") : Buffer.from(bytes).swap16().toString("utf16le");
      texts.set(ref, value);
      return value;
    }
    const refs = (from: number, length: number) => { const b = slice(from, length * refSize); visit(length); return Array.from({ length }, (_, i) => b.readUIntBE(i * refSize, refSize)); };
    if (kind === 10 || kind === 12) return refs(end, n).map((r) => read(r, depth + 1));
    if (kind === 13) {
      const keys = refs(end, n).map((r) => read(r, depth + 1));
      const values = refs(end + n * refSize, n);
      const out: { [key: string]: Plist } = {};
      keys.forEach((k, i) => {
        if (typeof k !== "string") throw damaged();
        Object.defineProperty(out, k, { value: read(values[i]!, depth + 1), enumerable: true, configurable: true, writable: true }); // "__proto__" is a word like any other
      });
      return out;
    }
    throw damaged();
  };
  return read(top, 0);
}

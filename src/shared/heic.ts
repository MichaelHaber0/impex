// An iPhone's photo (HEIC), opened without a library (E-2441): ffmpeg before version 7 cannot open one at all, and the server has such a
// one. The photo is a row of small HEVC pictures, its tiles, and a note of how they lie. The tiles are written one after the other as
// the frames of a plain HEVC film, which every ffmpeg reads, and put together by its tile filter.
export interface Heic { /** The tiles as an HEVC film. */ film: Buffer; columns: number; rows: number; /** Of the whole picture, before it is turned. */ width: number; height: number; /** ffmpeg filters that put it upright. */ turn: string; /** Its colour profile (ICC). */ profile?: Buffer }

interface Box { type: string; at: number; end: number }
const MOST_TILES = 400;

function boxes(b: Buffer, from: number, to: number): Box[] {
  const out: Box[] = [];
  for (let at = from; at + 8 <= to && out.length < 4_000;) {
    let size = b.readUInt32BE(at), head = 8;
    if (size === 1 && at + 16 <= to) { size = Number(b.readBigUInt64BE(at + 8)); head = 16; } else if (size === 0) size = to - at;
    if (size < head || at + size > to) break;
    out.push({ type: b.toString("latin1", at + 4, at + 8), at: at + head, end: at + size });
    at += size;
  }
  return out;
}

/** The photo's parts, or undefined when this is no HEIC or one of another make-up (then only a newer ffmpeg can open it). */
export function heicParts(b: Buffer): Heic | undefined {
  try { return read(b); } catch { return undefined; } // cut off or damaged
}

function read(b: Buffer): Heic | undefined {
  if (b.length < 64 || b.toString("latin1", 4, 8) !== "ftyp") return undefined;
  const meta = boxes(b, 0, b.length).find((x) => x.type === "meta");
  if (!meta) return undefined;
  const inMeta = boxes(b, meta.at + 4, meta.end), box = (type: string) => inMeta.find((x) => x.type === type), uint = (at: number, n: number) => (n ? b.readUIntBE(at, n) : 0);
  const [pitm, iloc, iinf, iprp, iref, idat] = ["pitm", "iloc", "iinf", "iprp", "iref", "idat"].map(box);
  if (!pitm || !iloc || !iinf || !iprp) return undefined;
  const main = b[pitm.at] ? b.readUInt32BE(pitm.at + 4) : b.readUInt16BE(pitm.at + 4);

  // What each item is.
  const kinds = new Map<number, string>();
  for (const x of boxes(b, iinf.at + (b[iinf.at] ? 8 : 6), iinf.end)) if (x.type === "infe" && b[x.at]! >= 2) { const wide = b[x.at]! >= 3; kinds.set(wide ? b.readUInt32BE(x.at + 4) : b.readUInt16BE(x.at + 4), b.toString("latin1", x.at + (wide ? 10 : 8), x.at + (wide ? 14 : 12))); }

  // Where each item lies.
  const places = new Map<number, Buffer>(), v = b[iloc.at]!;
  let at = iloc.at + 4;
  const [offSize, lenSize] = [b[at]! >> 4, b[at]! & 15], [baseSize, indexSize] = [b[at + 1]! >> 4, v ? b[at + 1]! & 15 : 0];
  if ([offSize, lenSize, baseSize, indexSize].some((n) => n > 6 && n !== 8)) return undefined;
  const long = (n: number) => { const x = n === 8 ? Number(b.readBigUInt64BE(at)) : uint(at, n); at += n; return x; };
  at += 2;
  // A few bytes can name the same piece thousands of times over: a real photo has one piece an item, and none twice.
  let pieces = 0, taken = 0;
  for (let left = long(v < 2 ? 2 : 4); left > 0; left--) {
    const id = long(v < 2 ? 2 : 4), how = v ? long(2) & 15 : 0;
    at += 2;
    const base = long(baseSize), parts: Buffer[] = [];
    for (let n = long(2); n > 0; n--) {
      if (indexSize) at += indexSize;
      const from = base + long(offSize) + (how === 1 && idat ? idat.at : 0), length = long(lenSize);
      if (how > 1 || from + length > b.length || ++pieces > 20_000 || (taken += length) > 2 * b.length) return undefined;
      parts.push(b.subarray(from, from + length));
    }
    places.set(id, parts.length === 1 ? parts[0]! : Buffer.concat(parts));
  }

  // What is said of each item: its size, how it is turned, its colours, and what the decoder needs.
  const props = boxes(b, iprp.at, iprp.end), ipco = props.find((x) => x.type === "ipco"), of = new Map<number, Box[]>();
  if (!ipco) return undefined;
  const all = boxes(b, ipco.at, ipco.end);
  for (const x of props) if (x.type === "ipma") {
    const wide = (b[x.at + 3]! & 1) === 1;
    at = x.at + 4;
    for (let left = long(4); left > 0; left--) {
      const id = long(b[x.at] ? 4 : 2), list: Box[] = [];
      for (let n = long(1); n > 0; n--) { const p = all[(long(wide ? 2 : 1) & (wide ? 0x7fff : 0x7f)) - 1]; if (p) list.push(p); }
      of.set(id, list);
    }
  }
  const mine = of.get(main) ?? [], ispe = mine.find((x) => x.type === "ispe");
  if (!ispe) return undefined;
  let width = b.readUInt32BE(ispe.at + 4), height = b.readUInt32BE(ispe.at + 8), columns = 1, rows = 1, tiles = [main];
  if (kinds.get(main) === "grid") {
    const g = places.get(main), refs = iref && boxes(b, iref.at + 4, iref.end).find((x) => x.type === "dimg" && (b[iref.at] ? b.readUInt32BE(x.at) : b.readUInt16BE(x.at)) === main);
    if (!g || !refs) return undefined;
    rows = g[2]! + 1; columns = g[3]! + 1;
    [width, height] = g[1]! & 1 ? [g.readUInt32BE(4), g.readUInt32BE(8)] : [g.readUInt16BE(4), g.readUInt16BE(6)];
    const size = b[iref!.at] ? 4 : 2;
    at = refs.at + size;
    tiles = Array.from({ length: long(2) }, () => long(size));
    if (tiles.length !== rows * columns || tiles.length > MOST_TILES) return undefined;
  }
  if (!width || !height || tiles.some((t) => kinds.get(t) !== "hvc1" || !places.has(t))) return undefined;

  // Each tile as one frame: what the decoder needs, then its pieces, each behind the mark that begins one.
  const mark = Buffer.from([0, 0, 0, 1]), out: Buffer[] = [];
  let needs = "";
  for (const t of tiles) {
    const c = of.get(t)?.find((x) => x.type === "hvcC");
    if (!c) return undefined;
    const pieceSize = (b[c.at + 21]! & 3) + 1, config = `${c.at}`;
    if (config !== needs) {
      if (needs && b.subarray(c.at, c.end).compare(b.subarray(Number(needs), Number(needs) + c.end - c.at))) return undefined; // tiles of two kinds
      if (!needs) { at = c.at + 23; for (let lists = b[c.at + 22]!; lists > 0; lists--) { at++; for (let n = long(2); n > 0; n--) { const length = long(2); out.push(mark, b.subarray(at, at + length)); at += length; } } }
      needs = config;
    }
    const data = places.get(t)!;
    for (let i = 0; i + pieceSize <= data.length;) { const length = data.readUIntBE(i, pieceSize); i += pieceSize; if (!length || i + length > data.length) return undefined; out.push(mark, data.subarray(i, i + length)); i += length; }
  }
  // In the order they are listed: turned first, then mirrored, as a rule.
  const turn = mine.flatMap((x) => (x.type === "irot" ? [["", "transpose=2", "hflip,vflip", "transpose=1"][b[x.at]! & 3]!] : x.type === "imir" ? [b[x.at]! & 1 ? "hflip" : "vflip"] : [])).filter(Boolean).join(",");
  const colr = [...mine, ...(of.get(tiles[0]!) ?? [])].find((x) => x.type === "colr" && /^(?:prof|rICC)$/.test(b.toString("latin1", x.at, x.at + 4)));
  return { film: Buffer.concat(out), columns, rows, width, height, turn, ...(colr ? { profile: b.subarray(colr.at + 4, colr.end) } : {}) };
}

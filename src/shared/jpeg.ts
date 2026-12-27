// What a JPEG says of itself in its first lines: its size, how many colours it has, and how the phone was held (EXIF). Read here, because
// not every ffmpeg turns such a photo by itself, and a PDF needs the numbers.
export interface JpegInfo { width: number; height: number; /** 1 grey, 3 colour, 4 for print. */ parts: number; /** EXIF's 1 to 8; 1 is upright. */ way: number }

export function jpegInfo(b: Buffer): JpegInfo | undefined {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return undefined;
  let way = 1;
  for (let at = 2; at + 9 < b.length;) {
    if (b[at] !== 0xff) return undefined;
    const kind = b[at + 1]!;
    if (kind === 0xff) { at++; continue; }
    if (kind === 0x01 || (kind >= 0xd0 && kind <= 0xd8)) { at += 2; continue; }
    if (kind === 0xda || kind === 0xd9) return undefined;
    const size = b.readUInt16BE(at + 2);
    if (kind === 0xe1 && b.toString("latin1", at + 4, at + 10) === "Exif\0\0") way = held(b.subarray(at + 10, at + 2 + size)) ?? way;
    if (kind >= 0xc0 && kind <= 0xcf && kind !== 0xc4 && kind !== 0xc8 && kind !== 0xcc) {
      const height = b.readUInt16BE(at + 5), width = b.readUInt16BE(at + 7);
      return width && height ? { width, height, parts: b[at + 9]!, way } : undefined;
    }
    at += 2 + size;
  }
  return undefined;
}

function held(t: Buffer): number | undefined {
  if (t.length < 14) return undefined;
  const little = t.toString("latin1", 0, 2) === "II", u16 = (at: number) => (little ? t.readUInt16LE(at) : t.readUInt16BE(at)), first = little ? t.readUInt32LE(4) : t.readUInt32BE(4);
  if (first + 2 > t.length) return undefined;
  for (let i = 0, n = u16(first); i < n && first + 2 + i * 12 + 12 <= t.length; i++) {
    const at = first + 2 + i * 12;
    if (u16(at) === 0x0112) { const v = u16(at + 8); return v >= 1 && v <= 8 ? v : undefined; }
  }
  return undefined;
}

/** The colour profile of a JPEG as it stands in the file (an iPhone's colours look dull without it), undefined when it has none. */
export function profileOf(b: Buffer): Buffer | undefined {
  const parts: Buffer[] = [];
  if (!jpegInfo(b)) return undefined;
  for (let at = 2; at + 4 < b.length && b[at] === 0xff && b[at + 1] !== 0xda;) {
    const end = at + 2 + b.readUInt16BE(at + 2);
    if (b[at + 1] === 0xe2 && b.toString("latin1", at + 4, at + 15) === "ICC_PROFILE") parts.push(b.subarray(at, end));
    at = Math.max(end, at + 4);
  }
  return parts.length ? Buffer.concat(parts) : undefined;
}
/** A colour profile as the parts of a JPEG that hold it. */
export function profileParts(icc: Buffer): Buffer {
  const most = 65_000, count = Math.ceil(icc.length / most);
  return Buffer.concat(Array.from({ length: count }, (_, n) => {
    const part = icc.subarray(n * most, (n + 1) * most), head = Buffer.alloc(18);
    head.writeUInt16BE(0xffe2, 0); head.writeUInt16BE(part.length + 16, 2); head.write("ICC_PROFILE\0", 4, "latin1"); head[16] = n + 1; head[17] = count;
    return Buffer.concat([head, part]);
  }));
}

// A QR code as a PNG picture, made on this computer from the matrix of src/observer/qr.ts (E-385).
import { deflateSync } from "node:zlib";
import { qrMatrix } from "../../observer/qr.ts";

/** The QR code as a PNG (black on white, a four-module quiet zone), at about `size` pixels a side. Made here, from `qrMatrix`. */
export function qrPng(text: string, size = 400): Buffer {
  const m = qrMatrix(text);
  const modules = m.length + 8;
  const scale = Math.max(1, Math.floor(size / modules));
  const px = modules * scale;
  const rows = Buffer.alloc((px + 1) * px, 0xff); // each row: filter byte 0, then one gray byte per pixel
  for (let y = 0; y < px; y++) {
    rows[y * (px + 1)] = 0;
    const my = Math.floor(y / scale) - 4;
    for (let x = 0; x < px; x++) {
      const mx = Math.floor(x / scale) - 4;
      if (my >= 0 && my < m.length && mx >= 0 && mx < m.length && m[my]![mx]) rows[y * (px + 1) + 1 + x] = 0;
    }
  }
  const crcTable = Array.from({ length: 256 }, (_v, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (b: Buffer) => { let c = 0xffffffff; for (const byte of b) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const out = Buffer.alloc(8 + data.length + 4);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc(body), 8 + data.length);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(px, 0); head.writeUInt32BE(px, 4);
  head[8] = 8; head[9] = 0; // 8 bits, grayscale
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", head), chunk("IDAT", deflateSync(rows)), chunk("IEND", Buffer.alloc(0))]);
}

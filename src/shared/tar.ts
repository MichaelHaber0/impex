// Just enough of the tar format for a backup (ADR-0419): plain files only, one after another, so a large data folder never has to
// fit in memory, and any computer can open the file without IMPEX. Reading refuses links, folders and everything else.
const BLOCK = 512;

const octal = (n: number, width: number) => `${n.toString(8).padStart(width - 1, "0")}\0`;

/** The header of one file; its name is short plain ASCII, as `backup.ts` makes them. */
export function tarHeader(name: string, size: number, at: number): Buffer {
  if (!/^[\w./-]{1,100}$/.test(name)) throw new Error(`Not a name for an archive: ${name}`);
  const h = Buffer.alloc(BLOCK);
  h.write(name, 0, "latin1");
  h.write(octal(0o600, 8), 100, "latin1");
  h.write(octal(0, 8), 108, "latin1");
  h.write(octal(0, 8), 116, "latin1");
  h.write(octal(size, 12), 124, "latin1");
  h.write(octal(Math.max(0, Math.floor(at / 1000)), 12), 136, "latin1");
  h.write(" ".repeat(8), 148, "latin1");
  h.write("0", 156, "latin1");
  h.write("ustar\0" + "00", 257, "latin1");
  h.write(`${h.reduce((a, b) => a + b, 0).toString(8).padStart(6, "0")}\0 `, 148, "latin1");
  return h;
}
/** What follows a file's bytes, up to the next block. */
export const tarPadding = (size: number): Buffer => Buffer.alloc((BLOCK - (size % BLOCK)) % BLOCK);
export const TAR_END = Buffer.alloc(BLOCK * 2);

/** The archive itself is no good, whoever reads it and whenever: a full disk or a file in use never says this. */
export class BadArchive extends Error {}

type Open = (name: string, size: number) => (bytes: Uint8Array | null) => void;
/** Reads an archive piece by piece. `open` is told of each file and gives back who takes its bytes; `null` bytes: the file is complete. */
export async function readTar(source: AsyncIterable<Uint8Array>, open: Open): Promise<void> {
  const tar = tarReader(open);
  for await (const piece of source) tar.push(piece);
  tar.end();
}
/** The same for one who has the pieces himself. */
export function tarReader(open: Open): { push(piece: Uint8Array): void; end(): void } {
  let head = Buffer.alloc(0), take: ((b: Uint8Array | null) => void) | undefined, left = 0, skip = 0, ended = false;
  const push = (piece: Uint8Array) => {
    let at = 0;
    while (at < piece.length && !ended) {
      if (take) {
        const n = Math.min(left, piece.length - at);
        if (n) take(piece.subarray(at, at + n));
        at += n; left -= n;
        if (!left) { take(null); take = undefined; }
      } else if (skip) {
        const n = Math.min(skip, piece.length - at);
        at += n; skip -= n;
      } else {
        const n = Math.min(BLOCK - head.length, piece.length - at);
        head = Buffer.concat([head, piece.subarray(at, at + n)]);
        at += n;
        if (head.length < BLOCK) continue;
        const h = head;
        head = Buffer.alloc(0);
        if (h.every((b) => b === 0)) { ended = true; continue; }
        const text = (from: number, to: number) => h.toString("latin1", from, to).replace(/\0.*$/s, "").trim();
        const name = text(0, 100), size = Number.parseInt(text(124, 136), 8), sum = Number.parseInt(text(148, 156), 8);
        const real = h.reduce((a, b, i) => a + (i >= 148 && i < 156 ? 32 : b), 0);
        if (sum !== real || !Number.isSafeInteger(size) || size < 0 || h[156] !== 48) throw new BadArchive("This is not a whole IMPEX backup.");
        take = open(name, size);
        left = size;
        skip = (BLOCK - (size % BLOCK)) % BLOCK;
        if (!left) { take(null); take = undefined; }
      }
    }
  };
  return { push, end() { if (!ended) throw new BadArchive("This backup is cut off."); } };
}

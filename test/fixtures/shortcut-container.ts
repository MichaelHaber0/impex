// A pretend signing service (ADR-0384): puts a property list into the container a signed shortcut has, without a signature.
import { readPlist, writePlist, type Plist } from "../../src/shortcuts/plist.ts";

const u16 = (n: number) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b; };
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const u64 = (n: number) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const entry = (kind: string, path: string, data?: Buffer) => {
  const fields = [Buffer.from(`TYP1${kind}`), Buffer.from("PATP"), u16(Buffer.byteLength(path)), Buffer.from(path), ...(data ? [Buffer.from("DATB"), u32(data.length)] : [])];
  const head = Buffer.concat(fields);
  return Buffer.concat([Buffer.from("AA01"), u16(head.length + 6), head, data ?? Buffer.alloc(0)]);
};
export function container(plist: Buffer, path = "Shortcut.wflow"): Buffer {
  const archive = Buffer.concat([entry("D", ""), entry("F", path, plist)]);
  const most = 1_048_576;
  const parts = Array.from({ length: Math.ceil(archive.length / most) }, (_, i) => archive.subarray(i * most, (i + 1) * most));
  const count = 256;
  const table = Buffer.concat(Array.from({ length: count }, (_, i) => Buffer.concat([u32(parts[i]?.length ?? 0), u32(parts[i]?.length ?? 0), Buffer.alloc(32)])));
  const certificates = Buffer.from("no certificate");
  return Buffer.concat([Buffer.from("AEA1"), Buffer.alloc(4), u32(certificates.length), certificates, Buffer.alloc(128 + 96), u64(archive.length), u64(0), u32(most), u32(count), Buffer.alloc(24), Buffer.alloc(32), table, Buffer.alloc(32 + count * 32), ...parts]);
}

/** What the service did to the shortcut before signing it: nothing but its own two additions, unless a test says so. */
export function pretendSigner(change: (plist: { [key: string]: Plist }) => void = () => {}) {
  const calls: { url: string; headers: Record<string, string>; body: Uint8Array }[] = [];
  const fetch = async (url: URL | string, init?: { headers?: unknown; body?: unknown }): Promise<Response> => {
    calls.push({ url: String(url), headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body as Uint8Array });
    const plist = { ...(readPlist(Buffer.from(init?.body as Uint8Array)) as { [key: string]: Plist }), WFWorkflowHasOutputFallback: false, WFQuickActionSurfaces: [] };
    change(plist);
    return new Response(new Uint8Array(container(writePlist(plist))), { headers: { "content-type": "application/octet-stream" } });
  };
  return { fetch, calls };
}

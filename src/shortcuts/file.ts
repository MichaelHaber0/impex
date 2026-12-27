// The shortcut as a file an iPhone accepts (ADR-0384): Apple's property list, signed. Since iOS 15 a phone imports only
// signed files, and signing needs a Mac or a service that has one. The service is a stranger, so no private detail is sent to
// it (plan.ts), and what comes back is opened and compared with what was sent: a file with anything else in it never leaves.
import { randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { unLzfse } from "./lzfse.ts";
import { lookFor } from "./names.ts";
import { readPlist, writePlist, type Plist } from "./plist.ts";
import type { Plan } from "./plan.ts";
import { SHARED, triggerFor } from "./starts.ts";

type Keyed = { [key: string]: Plist };
export const SIGNER = "https://sign.shortcuty.app/api/v1/sign";
export const MAX_FILE = 5_000_000;
const MAX_OPEN = 25_000_000;
export const TOO_LARGE = "This shortcut is too large to open.";
/** What a shortcut without the Share button accepts: the app's own standard list. */
const ANYTHING = ["App", "AppStoreApp", "Article", "Contact", "Date", "EmailAddress", "Folder", "GenericFile", "Image", "iTunesProduct", "Location", "DCMapsLink", "AVAsset", "PDF", "PhoneNumber", "RichText", "SafariWebPage", "String", "URL"].map((k) => `WF${k}ContentItem`);

/** Everything the Shortcuts app reads as one shortcut. `zone`: the person's time zone, for a start at a time. */
export function workflow(plan: Plan, o: { zone: string; now: number; uuid?: () => string }): Keyed {
  const uuid = o.uuid ?? (() => randomUUID().toUpperCase());
  const look = lookFor(plan.name, plan.description, new Set(plan.steps.map((s) => s.do)));
  const what = plan.start.when === "share" ? (plan.start.what as keyof typeof SHARED) : undefined;
  const triggers = triggerFor(plan.start, o.zone, o.now) as Keyed[];
  // Started with a tap instead of the Share button, it asks for a photo or a file, and takes a link from the clipboard.
  const instead: Keyed | undefined = what && (what === "link" ? { Name: "WFWorkflowNoInputBehaviorGetClipboard", Parameters: {} } : { Name: "WFWorkflowNoInputBehaviorAskForInput", Parameters: { ItemClass: { text: "WFStringContentItem", photo: "WFPhotoMediaContentItem", file: "WFGenericFileContentItem" }[what] } });
  return {
    WFWorkflowClientVersion: "5037.0.17", WFWorkflowMinimumClientVersion: 900, WFWorkflowMinimumClientVersionString: "900",
    WFWorkflowIcon: { WFWorkflowIconStartColor: look.color, WFWorkflowIconGlyphNumber: look.glyph },
    WFWorkflowTypes: what ? ["ActionExtension"] : [], WFWorkflowInputContentItemClasses: what ? [...SHARED[what]] : ANYTHING, WFWorkflowOutputContentItemClasses: [],
    WFWorkflowHasShortcutInputVariables: !!what, ...(instead ? { WFWorkflowNoInputBehavior: instead } : {}),
    WFWorkflowImportQuestions: plan.questions.map((q) => ({ ...q })), WFWorkflowActions: plan.actions.map((a) => ({ ...a })),
    ...(triggers.length ? { WFWorkflowTriggers: triggers.map((t) => ({ ...t, WFTriggerUUID: uuid() })) } : {}),
  };
}

/** What the signer adds by itself, as the Shortcuts app does. */
const ADDED: Keyed = { WFWorkflowHasOutputFallback: false, WFQuickActionSurfaces: [] };
/** Why a signed file is not the shortcut that was sent, or undefined when it is. */
export function changedBy(sent: Keyed, back: Plist): string | undefined {
  if (typeof back !== "object" || back === null || Array.isArray(back)) return "it holds no shortcut";
  const got = back as Keyed;
  const different = Object.keys(sent).find((k) => !isDeepStrictEqual(sent[k], got[k]));
  if (different) return `${different} is not what was sent`;
  const extra = Object.keys(got).find((k) => !(k in sent) && !(k in ADDED && isDeepStrictEqual(got[k], ADDED[k])));
  return extra ? `it holds ${extra}, which was not sent` : undefined;
}

export interface SignOptions { signer?: string; fetch: (url: URL, init: { method: string; headers: Record<string, string>; body: Uint8Array; signal: AbortSignal }) => Promise<Response>; signal?: AbortSignal; again?: readonly number[]; limitMs?: number }
/**
 * When one more request goes out, and when all of them are given up (milliseconds). Alone it answers in 3 to 6 seconds, with six
 * at once in up to 17, and now and then it hangs (2026-12-24): a slow request keeps its place in the line.
 */
const AGAIN = [12_000, 26_000], LIMIT_MS = 60_000;
/** Signs a shortcut and checks the file. Throws in words when there is no file to hand on. */
export async function signed(sent: Keyed, name: string, o: SignOptions): Promise<Buffer> {
  const address = new URL(o.signer ?? SIGNER);
  if (address.protocol !== "https:" || address.username) throw new Error("The address of the signing service must begin with https:// and hold no password.");
  if (!address.searchParams.has("response")) address.searchParams.set("response", "download");
  const limit = AbortSignal.timeout(o.limitMs ?? LIMIT_MS), over = new AbortController();
  const signal = AbortSignal.any([limit, over.signal, ...(o.signal ? [o.signal] : [])]);
  let said: Error | undefined; // what the service answered instead of a file
  const once = async (): Promise<Buffer> => {
    // The name reaches the phone as our own file name; the service only sees "Shortcut".
    const res = await o.fetch(address, { method: "POST", headers: { "content-type": "application/octet-stream", "x-filename": "Shortcut.shortcut", accept: "application/octet-stream" }, body: writePlist(sent), signal });
    if (res.ok) return await capped(res, MAX_FILE, TOO_MUCH).catch((err: Error) => { if (err.message === TOO_MUCH) over.abort((said = err)); throw err; });
    await res.body?.cancel().catch(() => {});
    said = new Error(res.status === 429 ? "The signing service has had enough requests for now (429)." : `The signing service answered with an error (${res.status}).`);
    if (res.status < 500) over.abort(said); // it means it: asking again changes nothing
    throw said;
  };
  // Signing twice does no harm: the next request goes out when the one before it failed, or has not answered for a while.
  const tries: Promise<Buffer>[] = [];
  for (const ms of [0, ...(o.again ?? AGAIN)]) {
    const before = tries.at(-1);
    tries.push((async () => {
      if (before) await Promise.race([pause(ms, undefined, { signal }), new Promise<void>((go) => { before.catch(() => go()); })]);
      signal.throwIfAborted();
      return await once();
    })());
  }
  const file = await Promise.any(tries).catch((err: AggregateError) => {
    o.signal?.throwIfAborted();
    throw said ?? (limit.aborted ? new Error("The signing service did not answer in time.") : err.errors[0]);
  }).finally(() => over.abort());
  const problem = changedBy(sent, readPlist(shortcutIn(file)));
  if (problem) throw new Error(`The signed file for "${name}" is not the shortcut that was sent: ${problem}. It was thrown away.`);
  return file;
}
const TOO_MUCH = "The signing service sent back far more than a shortcut.";
/** The bytes of an answer, or an error once there are more than `max`. */
export async function capped(res: Response, max: number, tooMuch: string): Promise<Buffer> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of res.body ?? []) {
    size += (part as Uint8Array).length;
    if (size > max) throw new Error(tooMuch);
    parts.push(Buffer.from(part as Uint8Array));
  }
  return Buffer.concat(parts);
}

// ---- Opening a signed file ----
// Layout: "AEA1", 4 bytes, length of the certificates, the certificates, signature 128, salt 32, two checksums of 32, then the
// header of the data (48), a checksum (32), a table of 256 parts (length, packed length, checksum 32), more checksums, the parts.
const isSigned = (file: Buffer) => file.length > 12 && file.toString("latin1", 0, 4) === "AEA1";
export const isShortcutFile = (file: Buffer): boolean => isSigned(file) || file.toString("latin1", 0, 8) === "bplist00";

/** The property list in a shortcut file, signed or not, of at most `max` bytes. The signature itself is checked by the phone. */
export function shortcutIn(file: Buffer, max = MAX_OPEN): Buffer {
  const bad = () => new Error("This is not a shortcut file, or it is damaged.");
  if (!isSigned(file)) {
    if (!isShortcutFile(file)) throw bad();
    if (file.length > max) throw new Error(TOO_LARGE);
    return file;
  }
  const head = 12 + file.readUInt32LE(8) + 128 + 32 * 3;
  if (head + 80 > file.length) throw bad();
  const [size, most, count] = [Number(file.readBigUInt64LE(head)), file.readUInt32LE(head + 16), file.readUInt32LE(head + 20)];
  if (size > max) throw new Error(TOO_LARGE);
  const table = head + 80;
  let at = table + count * 40 + 32 + count * 32;
  if (!count || count > 4096 || at > file.length || size > most * count) throw bad();
  const parts: Buffer[] = [];
  for (let i = 0, have = 0; have < size; i++) {
    if (i >= count) throw bad();
    const [raw, packed] = [file.readUInt32LE(table + i * 40), file.readUInt32LE(table + i * 40 + 4)];
    if (!raw || raw > most || raw > size - have || at + packed > file.length) throw bad(); // `most` is the sender's own number
    const part = file.subarray(at, at + packed);
    const plain = raw === packed ? part : unLzfse(part, raw);
    if (plain.length !== raw) throw bad();
    parts.push(plain);
    at += packed;
    have += raw;
  }
  return fileIn(Buffer.concat(parts), bad);
}

const SIZES: Record<string, number> = { "*": 0, 1: 1, 2: 2, 4: 4, 8: 8, S: 8, T: 12, F: 4, G: 20, H: 32, I: 48, J: 64 };
/** Apple Archive: entries of a header with fields (three letters and a kind) and the data they announce. */
function fileIn(archive: Buffer, bad: () => Error): Buffer {
  for (let at = 0; at + 6 <= archive.length;) {
    if (archive.toString("latin1", at, at + 4) !== "AA01") throw bad();
    const end = at + archive.readUInt16LE(at + 4);
    if (end > archive.length || end < at + 6) throw bad();
    let path = "";
    let data = end;
    let found: Buffer | undefined;
    for (let f = at + 6; f + 4 <= end;) {
      const [name, kind] = [archive.toString("latin1", f, f + 3), archive.toString("latin1", f + 3, f + 4)];
      f += 4;
      if (kind === "P") {
        if (f + 2 > end) throw bad();
        const length = archive.readUInt16LE(f);
        if (name === "PAT") path = archive.toString("utf8", f + 2, f + 2 + length);
        f += 2 + length;
      } else if (kind === "A" || kind === "B" || kind === "C") {
        const wide = { A: 2, B: 4, C: 8 }[kind];
        if (f + wide > end) throw bad();
        const length = wide === 8 ? Number(archive.readBigUInt64LE(f)) : archive.readUIntLE(f, wide);
        if (data + length > archive.length) throw bad();
        if (name === "DAT") found = archive.subarray(data, data + length);
        data += length;
        f += wide;
      } else if (kind in SIZES) f += SIZES[kind]!; else throw bad();
    }
    if (found && /(?:^|\/)Shortcut\.wflow$/i.test(path)) return found;
    at = data;
  }
  throw bad();
}

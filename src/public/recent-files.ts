// The photos and PDFs of a chat's last half hour (ADR-0451): "crop it", "now brighter", "take out page 2" are about a file that came or was
// made a message ago, and the line lets go of what it was sent once a turn is over. Copies in memory only: never on disk, not in a
// backup, gone with the account and with the process.
import { inspectAttachment } from "../photon/attachments.ts";
import { PHOTO_KINDS, type GivenFile } from "../tools/builtin/edit-files.ts";
import { NotAttempted } from "../tools/outcome.ts";
import { plainName } from "./kept-files.ts";

export const RECENT_LIMITS = { chatFiles: 10, chatBytes: 12 * 1024 * 1024, bytes: 16 * 1024 * 1024, ms: 30 * 60_000 };
interface Kept { name: string; kind: "pdf" | "photo"; bytes: Buffer; at: number; /** The message it came with, or was made for. */ turn: number }

export class RecentFiles {
  private readonly chats = new Map<string, Kept[]>();
  private readonly now: () => number;
  private timer: NodeJS.Timeout | undefined;
  private turns = 0;
  /** What was forgotten, and which messages were under way then: the work of one of them brings nothing back (STOP while a photo is cut). */
  private readonly over = new Map<string, number>();
  constructor(now: () => number = Date.now) { this.now = now; }

  /** One number for all files of one message. */
  turn(): number { return ++this.turns; }

  /** Keeps a copy, if it is a photo or a PDF. `made`: by IMPEX, so a newer one of its name takes its place. */
  put(chat: string, f: { name: string; bytes: Buffer }, turn: number, made = false): string | undefined {
    const seen = inspectAttachment(f.bytes, f.name, "", Infinity).kind, kind = seen === "pdf" ? "pdf" : PHOTO_KINDS.includes(seen) ? "photo" : undefined;
    if (!kind || f.bytes.length > RECENT_LIMITS.chatBytes) return undefined;
    for (const [who, last] of this.over) if (turn <= last && (chat === who || chat.startsWith(`${who}:`))) return undefined;
    this.sweep();
    const list = this.chats.get(chat) ?? [], called = plainName(f.name);
    let name = called;
    if (made) this.drop(list, list.filter((x) => x.name === name));
    // The same file once more, as when a kept message is asked again: one file, now the newest.
    const again = made ? undefined : list.find((x) => x.bytes.equals(f.bytes));
    if (again) { list.splice(list.indexOf(again), 1); list.push(Object.assign(again, { at: this.now(), turn })); return again.name; }
    for (let n = 2; list.some((x) => x.name === name); n++) name = called.replace(/(\.\w{1,8})?$/, (end) => ` (${n})${end}`);
    list.push({ name, kind, bytes: Buffer.from(f.bytes), at: this.now(), turn });
    this.chats.delete(chat); // the newest chat at the end
    this.chats.set(chat, list);
    while (list.length > RECENT_LIMITS.chatFiles || size(list) > RECENT_LIMITS.chatBytes) this.drop(list, list.slice(0, 1));
    for (let all = [...this.chats.values()].reduce((n, l) => n + size(l), 0); all > RECENT_LIMITS.bytes;) {
      const oldest = this.chats.values().next().value!;
      all -= oldest[0]!.bytes.length;
      this.drop(oldest, oldest.slice(0, 1));
      this.tidy();
    }
    this.timer ??= setInterval(() => this.sweep(), 60_000).unref();
    return name;
  }

  list(chat: string): { name: string; kind: "pdf" | "photo"; turn: number }[] { this.sweep(); return (this.chats.get(chat) ?? []).map(({ name, kind, turn }) => ({ name, kind, turn })); }

  /** See FileDesk.open. */
  open(chat: string, names: readonly string[] | undefined, what: "pdf" | "photo" | "either", all: boolean): GivenFile[] {
    this.sweep();
    const list = this.chats.get(chat) ?? [], fit = list.filter((f) => what === "either" || f.kind === what);
    const there = list.length ? ` There ${list.length === 1 ? "is" : "are"}: ${list.map((f) => `“${f.name}”`).join(", ")}.` : "";
    const missing = (which: string) => new NotAttempted(`${which}${there} Files are at hand for half an hour after they were sent: ask the user to send it again here${what === "either" ? "" : `, as a ${what === "pdf" ? "PDF" : "photo"}`}.`);
    if (names?.length) {
      const plain = (s: string) => plainName(s).toLowerCase();
      return names.map((n) => {
        const same = list.find((f) => plain(f.name) === plain(n)), near = same ? [] : list.filter((f) => stem(plain(f.name)) === stem(plain(n)));
        const f = same ?? (near.length === 1 ? near[0] : undefined);
        if (!f) throw missing(`There is no photo or PDF called “${plainName(n)}” at hand.`);
        return f;
      }).map(given);
    }
    const last = fit.at(-1);
    if (!last) throw missing(what === "either" ? "There is no photo or PDF at hand." : `There is no ${what === "pdf" ? "PDF" : "photo"} at hand.`);
    if (!all) return [given(last)];
    const together = fit.filter((f) => f.turn === last.turn);
    return (together.length > 1 ? together : fit.length > 1 && what === "either" ? fit : together).map(given);
  }

  /** Everything of one account, of one of its chats ("account:chat"), or of all chats. */
  forget(who?: string): void {
    for (const [chat, list] of this.chats) if (who === undefined || chat === who || chat.startsWith(`${who}:`)) this.drop(list, [...list]);
    if (who !== undefined) { this.over.delete(who); this.over.set(who, this.turns); if (this.over.size > 500) this.over.delete(this.over.keys().next().value!); }
    this.tidy();
  }
  /** The one of this name, when they have the file of that name deleted. */
  forgetOne(chat: string, name: string): void {
    const list = this.chats.get(chat);
    if (list) this.drop(list, list.filter((f) => f.name.toLowerCase() === plainName(name).toLowerCase()));
    this.tidy();
  }

  private sweep(): void {
    const old = this.now() - RECENT_LIMITS.ms;
    for (const list of this.chats.values()) this.drop(list, list.filter((f) => f.at < old));
    this.tidy();
  }
  private drop(list: Kept[], which: readonly Kept[]): void { for (const f of which) { f.bytes.fill(0); list.splice(list.indexOf(f), 1); } }
  private tidy(): void {
    for (const [chat, list] of this.chats) if (!list.length) this.chats.delete(chat);
    if (!this.chats.size && this.timer) { clearInterval(this.timer); this.timer = undefined; }
  }
}
const size = (l: readonly Kept[]) => l.reduce((n, f) => n + f.bytes.length, 0);
const stem = (s: string) => s.replace(/\.\w{1,8}$/, "");
/** A copy: the kept one may be dropped while a slow tool still works on it. */
const given = (f: Kept): GivenFile => ({ name: f.name, bytes: Buffer.from(f.bytes) });

// His own phone by iMessage (ADR-0519): this IMPEX, linked to his chat on the IMPEX iMessage number. He enters his phone number
// here, gets a code, and texts the code from that phone: that proves the phone is his and that it takes iMessages. From then
// on reminders and other notices go to that chat as real iMessages, and to no other number: the line sends only into the chat
// that texted the code. The sender is the IMPEX number, not his own Apple account (that needs a Mac of his that is always on).
//
// What is said about a text is what is known: "accepted by the line", "handed to Apple's network", "delivered" and "read" are
// four different things, and the last two only when the line saw them. A text the line could not take is kept here and tried
// again with the same key, so a timeout never becomes a second text.
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Sealer } from "../secrets/seal.ts";
import type { Channel, ChannelReceipt } from "./notifier.ts";

export type TextState = "sending" | "retry" | "accepted_by_line" | "sent_to_apple" | "delivered" | "read" | "failed" | "gave_up" | "unconfirmed";
export interface TextRecord { key: string; at: string; title?: string; state: TextState; tries: number; detail?: string; checked?: number }
interface Pending { key: string; body: string; title?: string; at: number; tries: number; next: number }
interface Secret { id: string; secret: string; phone: string }
interface Saved {
  sealed?: string; open?: Secret;
  linked: boolean; twoWay: boolean; linkedAt?: string; codeUntil?: number;
  lastOk?: string; lastDelivered?: string; lastError?: string;
  pending: Pending[]; recent: TextRecord[];
}

export interface LinkStatus {
  /** off: switched off by a setting. none: nothing entered. waiting: the code is out, not texted yet. linked. */
  state: "off" | "none" | "waiting" | "linked";
  /** The line answered the last time it was asked. */
  reachable: boolean;
  phone?: string;
  /** Which identity sends: always the IMPEX number here. */
  sender: "impex-number";
  twoWay: boolean;
  linkedAt?: string;
  lastDelivered?: string;
  lastError?: string;
  pending: number;
  failed: number;
  recent: TextRecord[];
}

export interface IMessageLinkOptions {
  file: string;
  /** The line's address, e.g. https://theimpex.duckdns.org; undefined: switched off. */
  origin?: string;
  sealer?: Sealer;
  fetch?: typeof globalThis.fetch;
  now?: () => number;
  warn?: (event: string, data?: Record<string, unknown>) => void;
  /** Told once when a text is given up, or the link ended from the phone. */
  tell?: (title: string, text: string) => void;
  /** A later word of the line about a text this channel reported as accepted. */
  confirmed?: (key: string, state: "delivered" | "read" | "failed") => void;
  /** The channel is (no longer) usable: the notifier adds or removes it. */
  onLinked?: (linked: boolean) => void;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}

const MIN = 60_000;
const RETRY_MIN = [1, 2, 5, 15, 30, 60];
const GIVE_UP_MS = 24 * 60 * MIN;
const CHECK_MS = [30_000, 2 * MIN, 10 * MIN, 60 * MIN];
const MAX_TEXT = 2000, KEEP_RECENT = 30, MAX_PENDING = 50;

/** A phone number as the line wants it. Ten digits are read as a US or Canadian number; anything else needs its country code. */
export function normalizePhone(input: string): string {
  const raw = input.trim();
  if (/[^\d\s().+-]/.test(raw)) throw new Error("A phone number has digits only, like +1 415 555 0123.");
  const digits = raw.replace(/\D/g, "");
  const full = raw.startsWith("+") ? digits : raw.startsWith("00") ? digits.slice(2) : digits.length === 10 ? "1" + digits : digits.length === 11 && digits.startsWith("1") ? digits : "";
  if (!/^[1-9]\d{6,14}$/.test(full)) throw new Error("Enter the phone number with its country code, like +1 415 555 0123.");
  if (full.startsWith("1") && !/^1[2-9]\d{2}[2-9]\d{6}$/.test(full)) throw new Error("That is not a US or Canadian phone number. Check the digits.");
  return "+" + full;
}
export const maskPhone = (phone: string): string => `${phone.slice(0, phone.length > 8 ? 2 : 1)} ••• ••• ${phone.slice(-4)}`;

/** One state for what the line said of the parts of a text. */
export function textState(states: readonly string[]): Exclude<TextState, "sending" | "retry" | "gave_up" | "unconfirmed"> {
  if (!states.length) return "accepted_by_line";
  if (states.includes("failed")) return "failed";
  if (states.every((s) => s === "read")) return "read";
  if (states.every((s) => s === "read" || s === "delivered")) return "delivered";
  if (states.every((s) => s === "read" || s === "delivered" || s === "accepted" || s === "dispatched")) return "sent_to_apple";
  return "accepted_by_line";
}
const SETTLED = new Set<TextState>(["delivered", "read", "failed", "gave_up", "unconfirmed"]);

class LineSays extends Error { readonly status: number; constructor(status: number, message: string) { super(message); this.status = status; } }

export type IMessageLink = ReturnType<typeof createIMessageLink>;
export function createIMessageLink(o: IMessageLinkOptions) {
  const now = o.now ?? Date.now, fetchFn = o.fetch ?? globalThis.fetch, warn = o.warn ?? (() => {});
  const setTimer = o.setTimer ?? ((fn, ms) => { const t = setTimeout(fn, ms); t.unref?.(); return t; });
  const clearTimer = o.clearTimer ?? ((t) => clearTimeout(t as NodeJS.Timeout));
  let inbound: ((text: string) => void) | undefined;
  let reachable = false, stopped = false, timer: unknown, waiting: AbortController | undefined, working = false;

  function load(): Saved {
    try {
      const v = JSON.parse(fs.readFileSync(o.file, "utf8")) as Partial<Saved>;
      return { ...v, linked: v.linked === true, twoWay: v.twoWay === true, pending: Array.isArray(v.pending) ? v.pending : [], recent: Array.isArray(v.recent) ? v.recent : [] };
    } catch { return { linked: false, twoWay: false, pending: [], recent: [] }; }
  }
  let s = load();
  function save(): void {
    fs.mkdirSync(path.dirname(o.file), { recursive: true });
    const tmp = `${o.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(s), { mode: 0o600 });
    fs.renameSync(tmp, o.file);
  }
  /** The app's name and key at the line, and his number: sealed to this computer's account where that exists, else in a file only this account reads. */
  function secret(): Secret | undefined {
    try {
      if (s.sealed) { if (!o.sealer) return undefined; return JSON.parse(o.sealer.unprotect(Buffer.from(s.sealed, "base64")).toString("utf8")) as Secret; }
      return s.open;
    } catch { warn("imessage_link_unreadable"); return undefined; }
  }
  function keep(v: Secret): void {
    delete s.sealed; delete s.open;
    if (o.sealer) s.sealed = o.sealer.protect(Buffer.from(JSON.stringify(v), "utf8")).toString("base64"); else s.open = v;
  }
  function record(r: TextRecord): void {
    s.recent = [r, ...s.recent.filter((x) => x.key !== r.key)].slice(0, KEEP_RECENT);
    if (r.state === "delivered" || r.state === "read") s.lastDelivered = new Date(now()).toISOString();
  }

  async function ask(method: "GET" | "POST", route: string, body?: object, ms = 20_000, signal?: AbortSignal): Promise<Record<string, unknown>> {
    if (!o.origin) throw new Error("iMessage is switched off here.");
    const who = route === "register" ? undefined : secret();
    if (route !== "register" && !who) throw new LineSays(401, "This IMPEX is not registered at the line.");
    let res: Response;
    try {
      res = await fetchFn(`${o.origin}/call/link/${route}`, {
        method, redirect: "error", signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms),
        headers: { ...(who ? { authorization: `Bearer ${who.id}.${who.secret}` } : {}), ...(body ? { "content-type": "application/json" } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
    } catch (e) { reachable = false; throw new Error(`The IMPEX iMessage line does not answer (${e instanceof Error ? e.name : "error"}).`); }
    let v: Record<string, unknown> = {};
    try { v = await res.json() as Record<string, unknown>; } catch { /* no body */ }
    if (res.status >= 500 || res.status === 429) { reachable = res.status === 429 || res.status === 503; throw new LineSays(res.status, typeof v.error === "string" ? v.error : `The IMPEX iMessage line answered ${res.status}.`); }
    reachable = true;
    s.lastOk = new Date(now()).toISOString();
    if (!res.ok) throw new LineSays(res.status, typeof v.error === "string" ? v.error : `The IMPEX iMessage line answered ${res.status}.`);
    return v;
  }
  /** The link ended at the line (he texted "unlink my app", or his account there is gone). What waits is kept in the inbox's own words, not sent. */
  function ended(why: string): void {
    const was = s.linked, lost = s.pending.length;
    s.linked = false; s.twoWay = false; delete s.linkedAt;
    for (const p of s.pending) record({ key: p.key, at: new Date(p.at).toISOString(), ...(p.title ? { title: p.title } : {}), state: "gave_up", tries: p.tries, detail: "the link ended" });
    s.pending = [];
    s.lastError = why;
    save();
    if (was) { o.onLinked?.(false); o.tell?.("iMessage link ended", `${why} Reminders stay in the IMPEX window${lost ? `; ${lost} that waited for iMessage ${lost === 1 ? "was" : "were"} not sent there` : ""}. Link the phone again under Connections, "iMessage reminders".`); }
  }
  function setLinked(linked: boolean, twoWay: boolean): void {
    if (linked && !s.linked) { s.linked = true; s.linkedAt = new Date(now()).toISOString(); delete s.codeUntil; delete s.lastError; s.twoWay = twoWay; save(); o.onLinked?.(true); return; }
    if (!linked && s.linked) return ended("Your phone's chat is no longer linked to this IMPEX.");
    if (s.twoWay !== twoWay) { s.twoWay = twoWay; save(); }
  }

  /** Keeps a text for later tries. More than fit: the oldest is given up, and that is said (E-2888). */
  function queue(p: Pending): void {
    s.pending.push(p);
    while (s.pending.length > MAX_PENDING) {
      const old = s.pending.shift()!;
      record({ key: old.key, at: new Date(old.at).toISOString(), ...(old.title ? { title: old.title } : {}), state: "gave_up", tries: old.tries, detail: "too many were waiting" });
      o.tell?.("Not sent by iMessage", `"${old.title ?? "A message"}" was not sent to your phone by iMessage: more than ${MAX_PENDING} messages were waiting for the line. It is in the IMPEX window.`);
    }
  }
  /** One try of one text. Returns its state; throws LineSays or a network error. */
  async function post(key: string, body: string): Promise<Exclude<TextState, "sending" | "retry" | "gave_up" | "unconfirmed">> {
    const v = await ask("POST", "send", { key, text: body });
    return textState(Array.isArray(v.states) ? v.states.map(String) : []);
  }
  const lasting = (e: unknown) => e instanceof LineSays && (e.status === 401 || e.status === 409 || e.status === 400 || e.status === 413);

  function plan(): void {
    if (timer !== undefined) clearTimer(timer);
    timer = undefined;
    if (stopped || !s.linked) return;
    const t = now();
    const dues = [...s.pending.map((p) => p.next), ...s.recent.filter((r) => !SETTLED.has(r.state) && r.state !== "retry" && (r.checked ?? 0) < CHECK_MS.length).map((r) => Date.parse(r.at) + CHECK_MS.slice(0, (r.checked ?? 0) + 1).reduce((a, b) => a + b, 0))];
    if (!dues.length) return;
    timer = setTimer(() => { timer = undefined; void work(); }, Math.max(1000, Math.min(...dues) - t));
  }
  /** Retries what waits and asks about what was only accepted. One pass at a time. */
  async function work(): Promise<void> {
    if (working || stopped) return;
    working = true;
    try {
      for (const p of [...s.pending]) {
        if (!s.linked || p.next > now()) continue;
        try {
          const state = await post(p.key, p.body);
          s.pending = s.pending.filter((x) => x.key !== p.key);
          record({ key: p.key, at: new Date(now()).toISOString(), ...(p.title ? { title: p.title } : {}), state, tries: p.tries + 1 });
          if (state === "failed") o.tell?.("Not sent by iMessage", `iMessage did not accept "${p.title ?? "a message"}". It is in the IMPEX window.`);
          else if (state === "delivered" || state === "read") o.confirmed?.(p.key, state);
        } catch (e) {
          if (e instanceof LineSays && (e.status === 401 || e.status === 409)) { ended(e.message); break; }
          p.tries++;
          if (lasting(e) || now() - p.at > GIVE_UP_MS) {
            s.pending = s.pending.filter((x) => x.key !== p.key);
            record({ key: p.key, at: new Date(p.at).toISOString(), ...(p.title ? { title: p.title } : {}), state: "gave_up", tries: p.tries, detail: e instanceof Error ? e.message.slice(0, 160) : "error" });
            o.tell?.("Not sent by iMessage", `"${p.title ?? "A message"}" could not be sent to your phone by iMessage after ${p.tries} tries over a day. It is in the IMPEX window.`);
          } else {
            p.next = now() + RETRY_MIN[Math.min(p.tries - 1, RETRY_MIN.length - 1)]! * MIN;
            record({ key: p.key, at: new Date(p.at).toISOString(), ...(p.title ? { title: p.title } : {}), state: "retry", tries: p.tries, detail: e instanceof Error ? e.message.slice(0, 160) : "error" });
          }
        }
        save();
      }
      for (const r of s.recent) {
        if (!s.linked || SETTLED.has(r.state) || r.state === "retry" || (r.checked ?? 0) >= CHECK_MS.length) continue;
        if (Date.parse(r.at) + CHECK_MS.slice(0, (r.checked ?? 0) + 1).reduce((a, b) => a + b, 0) > now()) continue;
        r.checked = (r.checked ?? 0) + 1;
        try {
          const v = await ask("GET", `status?key=${encodeURIComponent(r.key)}`), states = Array.isArray(v.states) ? v.states.map(String) : [];
          const state = states.length ? textState(states) : r.state;
          if (state !== r.state) {
            r.state = state;
            if (state === "delivered" || state === "read") s.lastDelivered = new Date(now()).toISOString();
            if (state === "delivered" || state === "read" || state === "failed") o.confirmed?.(r.key, state);
            // Taken first and refused later: said in the window, where the message itself is (E-2886).
            if (state === "failed") o.tell?.("Not sent by iMessage", `iMessage took "${r.title ?? "a message"}" and then reported that it failed. It is in the IMPEX window.`);
          }
          // Asked four times over more than an hour, and the line never saw it leave: said once, never counted as sent (E-2887).
          if (r.state === "accepted_by_line" && (r.checked ?? 0) >= CHECK_MS.length) {
            r.state = "unconfirmed";
            o.tell?.("iMessage not confirmed", `The IMPEX line took "${r.title ?? "a message"}" but never confirmed that it went out by iMessage. It is in the IMPEX window.`);
          }
        } catch (e) { if (e instanceof LineSays && (e.status === 401 || e.status === 409)) { ended(e.message); break; } }
        save();
      }
    } finally { working = false; plan(); }
  }

  /** Waits at the line for what he texts (and for the code to be texted). Ends when nothing is linked or awaited. */
  async function listen(): Promise<void> {
    if (waiting || stopped || !o.origin) return;
    const mine = waiting = new AbortController();
    let wait = 2000;
    try {
      while (!stopped && !mine.signal.aborted && (s.linked || (s.codeUntil ?? 0) > now()) && secret()) {
        try {
          const v = await ask("GET", "wait", undefined, 45_000, mine.signal);
          wait = 2000;
          setLinked(v.linked === true, v.twoWay === true);
          if (s.linked && Array.isArray(v.items)) for (const i of v.items as { text?: unknown }[]) if (typeof i.text === "string" && i.text.trim()) { try { inbound?.(i.text); } catch { warn("imessage_link_inbound_failed"); } }
          if (s.linked) plan();
        } catch (e) {
          if (mine.signal.aborted) break;
          if (e instanceof LineSays && e.status === 401) { ended("The IMPEX iMessage line no longer knows this IMPEX."); break; }
          await new Promise((r) => setTimer(() => r(undefined), wait));
          wait = Math.min(wait * 2, MIN);
        }
      }
    } finally { if (waiting === mine) waiting = undefined; }
  }

  const channel: Channel = {
    name: "imessage", kind: "push", priority: 5,
    async send(text, { title, key }): Promise<ChannelReceipt> {
      if (!s.linked) throw new Error("No phone is linked for iMessage.");
      // "IMPEX Reminder: Finish your project." A reminder's title only repeats its words.
      const full = title && /^Reminder: /.test(title) ? `IMPEX Reminder: ${text}` : title ? `${title}\n\n${text}` : text;
      const body = full.length > MAX_TEXT ? `${full.slice(0, MAX_TEXT - 40)}… (full text in the IMPEX window)` : full;
      const k = key ?? createHash("sha256").update(`${Math.floor(now() / MIN)}\n${body}`).digest("hex").slice(0, 32);
      const at = new Date(now()).toISOString(), named = title ? { title: title.slice(0, 80) } : {};
      try {
        const state = await post(k, body);
        record({ key: k, at, ...named, state, tries: 1 });
        save(); plan();
        if (state === "failed") throw new Error("iMessage did not accept the message.");
        return { state: state === "read" ? "read" : state === "delivered" ? "delivered" : "accepted", ref: k };
      } catch (e) {
        if (e instanceof LineSays && (e.status === 401 || e.status === 409)) { ended(e.message); throw e; }
        if (lasting(e) || (e instanceof Error && e.message === "iMessage did not accept the message.")) { record({ key: k, at, ...named, state: "failed", tries: 1, detail: e instanceof Error ? e.message.slice(0, 160) : "error" }); save(); throw e; }
        // The line is not there now: kept and tried again with the same key. The other channels are told meanwhile, because this throws.
        if (!s.pending.some((p) => p.key === k)) queue({ key: k, body, ...named, at: now(), tries: 1, next: now() + RETRY_MIN[0]! * MIN });
        record({ key: k, at, ...named, state: "retry", tries: 1, detail: e instanceof Error ? e.message.slice(0, 160) : "error" });
        save(); plan();
        throw new Error(`${e instanceof Error ? e.message : "The iMessage line cannot be reached."} Kept, and tried again by iMessage.`);
      }
    },
  };

  return {
    channel,
    status(): LinkStatus {
      const who = secret();
      const state = !o.origin ? "off" : s.linked ? "linked" : (s.codeUntil ?? 0) > now() ? "waiting" : "none";
      return {
        state, reachable, sender: "impex-number", twoWay: s.twoWay, ...(who?.phone ? { phone: maskPhone(who.phone) } : {}),
        ...(s.linkedAt ? { linkedAt: s.linkedAt } : {}), ...(s.lastDelivered ? { lastDelivered: s.lastDelivered } : {}), ...(s.lastError ? { lastError: s.lastError } : {}),
        pending: s.pending.length, failed: s.recent.filter((r) => r.state === "failed" || r.state === "gave_up").length, recent: s.recent.slice(0, 10),
      };
    },
    /** Step 1: his number. Registers this IMPEX at the line if needed and returns the code he texts from that phone. */
    async begin(phoneInput: string): Promise<{ code: string; minutes: number; phone: string }> {
      const phone = normalizePhone(phoneInput);
      let who = secret();
      if (s.linked && who?.phone !== phone) throw new Error("Another phone is linked. Disconnect it first.");
      if (!who) {
        const r = await ask("POST", "register");
        if (typeof r.id !== "string" || typeof r.secret !== "string") throw new Error("The IMPEX iMessage line gave no registration.");
        who = { id: r.id, secret: r.secret, phone };
      }
      keep({ ...who, phone });
      save();
      let v: Record<string, unknown>;
      try { v = await ask("POST", "code", { phone }); }
      catch (e) {
        if (!(e instanceof LineSays) || e.status !== 401) throw e;
        // The line forgot this IMPEX (never linked, and a day went by): once more from the start.
        delete s.sealed; delete s.open; save();
        return this.begin(phoneInput);
      }
      s.codeUntil = now() + Number(v.minutes ?? 15) * MIN;
      save();
      void listen();
      return { code: String(v.code), minutes: Number(v.minutes ?? 15), phone: maskPhone(phone) };
    },
    /** Asks the line now whether the code was texted. */
    async refresh(): Promise<LinkStatus> {
      if (o.origin && secret()) {
        try { const v = await ask("GET", "state"); setLinked(v.linked === true, v.twoWay === true); }
        catch (e) { if (e instanceof LineSays && e.status === 401) ended("The IMPEX iMessage line no longer knows this IMPEX."); }
        if (s.linked) { void listen(); plan(); }
      }
      return this.status();
    },
    /** A real test text to the linked phone, now. */
    async test(): Promise<TextRecord> {
      const key = `test-${randomUUID()}`;
      await channel.send("This is a test from your IMPEX app. iMessage reminders are set up.", { title: "IMPEX test", key });
      return s.recent.find((r) => r.key === key)!;
    },
    /** One answer of this IMPEX into his chat (two-way). */
    async say(text: string): Promise<void> {
      if (!s.linked) throw new Error("No phone is linked for iMessage.");
      const id = randomUUID();
      let part = 0, late = false;
      for (let rest = text.trim(); rest; rest = rest.slice(MAX_TEXT)) {
        const key = `say-${id}-${part++}`, body = rest.slice(0, MAX_TEXT);
        // Once one part waits, the later ones wait behind it, so that the answer arrives in order.
        if (late) { queue({ key, body, title: "Answer", at: now(), tries: 0, next: now() + RETRY_MIN[0]! * MIN }); continue; }
        try { if (await post(key, body) === "failed") throw new LineSays(400, "iMessage did not accept the message."); }
        catch (e) {
          if (lasting(e)) throw e;
          // The line is restarting or away: the answer is kept and goes out with the same key, once (E-2889).
          late = true;
          queue({ key, body, title: "Answer", at: now(), tries: 1, next: now() + RETRY_MIN[0]! * MIN });
        }
      }
      if (late) { save(); plan(); }
    },
    /** Ends the link here and at the line, and forgets the number. */
    async disconnect(): Promise<void> {
      waiting?.abort();
      if (secret()) try { await ask("POST", "leave", {}); } catch { /* the line forgets a silent app by itself */ }
      const was = s.linked;
      s = { linked: false, twoWay: false, pending: [], recent: [] };
      save();
      if (timer !== undefined) clearTimer(timer);
      timer = undefined;
      if (was) o.onLinked?.(false);
    },
    onInbound(fn: (text: string) => void): void { inbound = fn; },
    /** After a start: goes on with what waited, and listens. */
    start(): void {
      if (!o.origin) return;
      if (s.linked) { o.onLinked?.(true); plan(); }
      if (s.linked || (s.codeUntil ?? 0) > now()) void listen();
    },
    /** Tests: one pass over what is due. */
    work,
    close(): void { stopped = true; waiting?.abort(); if (timer !== undefined) clearTimer(timer); timer = undefined; },
  };
}

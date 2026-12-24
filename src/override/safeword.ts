// The owner's safeword (ADR-0404). When he says it, he has full access: IMPEX does what he asks without checking back and may
// change its own code. This is the only place that hears it, keeps it (as a fingerprint, never the word) and holds access open.
// No tool reads or writes its files, no model sees a message about it, and nothing here can give the word back.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { jsonFile, objectOf } from "../shared/json-store.ts";
import type { FullAccessTask } from "./gate.ts";
import { createFinder, isWord, MARK, printOf, spelled, unusable, weakness, type Print } from "./word.ts";
import { safewordCommand, type Command } from "./words.ts";

/** Where he typed it. Only the first three open anything; everywhere else the word is taken out and that is all. */
export type Place = "imessage" | "window" | "terminal" | "elsewhere";

export interface Heard {
  /** The message without the word; "" when nothing is left to do with it. */
  text: string;
  /** The word was in it and counts here: once `act` ran, full access is open, unless it was locked or closed in the same breath. */
  said?: true;
  /** It held the word, or one meant as it: a chat that can delete his message deletes this one. */
  secret?: true;
  /** Call it once the message counts (a webhook may come twice): it changes the state and returns what to tell him. */
  act?: () => string | undefined;
}

export interface FullAccess {
  /** Until when it is open, or undefined when it is closed. */
  until(): number | undefined;
  close(): void;
  /** For a task of his: open once it was open during the task, until the task ends or he closes it. */
  forTask(): FullAccessTask;
  /** Called each time he opens it. */
  onOpen(then: () => void): void;
  /** Called when it is closed by him or by a new word, not when the hour runs out. Returns the way to unregister. */
  onClose(then: () => void): () => void;
}

export interface Safeword {
  hear(text: string, place: Place): Heard;
  /** A text he wrote, without the word; opens nothing. */
  clean(text: string): string;
  /** Any text at all, however long, with the word blotted out (from the first time he says it in this process), and its fingerprint always. */
  hide(text: string): string;
  isSet(): boolean;
  /** Called when it is set, changed or removed here: the other computer should get the new fingerprint. */
  onChange(then: () => void): void;
  access: FullAccess;
  /** For a job on his other computer: a proof that the safeword was said here, for this job and a few minutes. */
  proof(job: string): string | undefined;
  /** For a job from his other computer: full access for that job alone, when its proof is good. Call `end` when it is over. */
  forJob(proof: string, job: string): (FullAccessTask & { end(): void }) | undefined;
}

export interface SafewordOptions {
  dataDir: string;
  now?: () => number;
  /** His time zone, for "open until 4:00 PM". */
  zone: () => string;
  /** This process runs on his own computer: only its window can reset a forgotten word. */
  home: boolean;
  /** Tells him on his other channels that somebody tried wrong words. */
  alert?: (text: string) => void;
  /** Takes the word out of what IMPEX saved (`since`: only what changed after that, 0 for everything). */
  forget?: (word: string, since: number) => void | Promise<void>;
  warn?: (detail: string) => void;
}

const HOUR = 3_600_000;
const WAIT_MS = 10 * 60_000;
const TRIES = 5;
const TRY_WINDOW_MS = 15 * 60_000;
const LOCK_MS = 15 * 60_000;
const PROOF_MS = 5 * 60_000;
const CLEAN_EVERY_MS = 30 * 60_000;
const MAX_AUDIT_BYTES = 512 * 1024;

const Word = z.object({ id: z.string(), updatedAt: z.string(), removed: z.boolean().optional(), salt: z.string().optional(), hash: z.string().optional(), length: z.number().optional(), spaces: z.number().optional(), digit: z.boolean().optional(), tag: z.number().optional() }).strip();
const Words = z.object({ words: z.array(Word) }).strip();
/** Only for this computer, never synced: which chat owes the new word, and for which fingerprint the saved data was cleaned, and when. */
const Local = z.object({ waiting: z.object({ place: z.string(), until: z.number() }).optional(), cleaned: z.object({ hash: z.string(), at: z.number() }).optional() }).strip();

const WHERE: Record<Place, string> = { imessage: "your iMessage chat", window: "the IMPEX window", terminal: "the terminal", elsewhere: "another chat" };
const CALLED_OFF = /^\W*(?:never\s*mind|cancel|forget\s+it|stop|no|leave\s+it|abort|nothing)\W*$/i;

const NONE = 'You have no safeword yet. Say "set my safeword" and I ask you for one.';
const SEND_IT = 'Send me the word as your next message, alone. I take it out before anything is saved and keep only a fingerprint of it, so nobody can get it out of me. Choose at least 8 characters: two or more words, or one word with a number or a sign in it, so that it never comes up by accident. "Never mind" calls it off.';
const STAYS = "What stays on, even then: the spending limit and every question about money, your stored passwords and keys, the backup before I change my own code, and the emergency stop.";
const HELP = 'Your safeword opens full access for an hour: I do what you ask without checking back, and I may change my own code. Say it alone or together with a request. "Close full access" ends it; "change my safeword" and "remove my safeword" do what they say. If you meant something else, say it without the word "safeword".';
const SECRET = 'I can\'t tell you: I only keep a fingerprint of your safeword, never the word itself. If you have forgotten it, open the IMPEX window on your PC and write "reset my safeword".';
const ONLY = "Your safeword only works in your own iMessage chat with me, in the IMPEX window on your PC and in the terminal. I kept nothing of it here.";
const CURRENT_FIRST = 'You already have a safeword. To change or remove it, say your current safeword first, or put it in the same message. If you have forgotten it, open the IMPEX window on your PC and write "reset my safeword".';
const NOT_IT = "That's not your safeword, and I kept nothing of it.";

/** Speech is overheard and played back, so it never opens anything: the word is only taken out of it. */
export const BY_VOICE = "I took your safeword out of what you said. It only counts when you type it.";

/** One word alone, with the safeword's length and kind of characters: most likely a slip of the thumb. */
function slip(text: string, print: Print): string | undefined {
  const w = text.trim().replace(/^["'“‘(]+|["'”’).!?,]+$/gu, "");
  if (print.spaces || /\s/.test(w) || !/\p{L}/u.test(w) || Math.abs([...w].length - print.length) > 2) return undefined;
  if (print.digit ? !/\p{N}/u.test(w) : !/[^\p{L}\p{N}\p{M}]/u.test(w)) return undefined;
  if (/^[/#@]|:\/\/|^www\.|@[\w-]+\.\w|\.[a-z][a-z0-9]{1,4}$/i.test(w)) return undefined; // a command, a tag, an address, a file
  return w;
}

export function createSafeword(o: SafewordOptions): Safeword {
  const now = o.now ?? Date.now;
  const warn = o.warn ?? ((detail: string) => console.error(`IMPEX: ${detail}`));
  const file = jsonFile(path.join(o.dataDir, "safeword.json"), {
    parse: (data) => Words.parse(objectOf(data)), empty: () => ({ words: [] }), indent: 2, mode: 0o600, backup: false, holds: "safeword", warn, now,
  });
  const local = jsonFile<z.infer<typeof Local>>(path.join(o.dataDir, "safeword-local.json"), {
    parse: (data) => Local.parse(objectOf(data)), empty: () => ({}), mode: 0o600, backup: false, holds: "safeword settings", warn, now,
  });
  const auditFile = path.join(o.dataDir, "safeword-audit.jsonl");

  const finder = createFinder();
  const tries = new Map<Place, number[]>();
  const locked = new Map<Place, number>();
  const usedProofs = new Map<string, number>();
  /** The jobs of his other computer that have full access here while they run. */
  const jobs = new Set<object>();
  const closers = new Set<() => void>();
  const openers: Array<() => void> = [];
  const changed: Array<() => void> = [];
  /** In memory only, and only a word that no ordinary text holds: what must never be written, sent or read by a model. */
  let known: RegExp | undefined;
  const tell = (who: Iterable<() => void>) => { for (const then of [...who]) { try { then(); } catch { /* the word counts all the same */ } } };
  const mark = randomBytes(16);
  const markOf = (text: string) => createHash("sha256").update(mark).update(text.trim().toLowerCase()).digest("hex");
  let openUntil = 0;
  let openedWith = "";
  /** What he sent the first time, while the word is being set. In memory only. */
  let first: { place: Place; print: Print; weak: boolean } | undefined;
  /** A single word that was taken for a slip: sent again, it goes through. */
  let again: { place: Place; mark: string; until: number } | undefined;
  let cleaning = false;

  const audit = (event: string, more: { place?: Place; tool?: string; rule?: string } = {}) => {
    try {
      fs.mkdirSync(o.dataDir, { recursive: true });
      try {
        if (fs.statSync(auditFile).size > MAX_AUDIT_BYTES) {
          const keep = fs.readFileSync(auditFile, "utf8").split("\n").filter(Boolean).slice(-1_000);
          fs.writeFileSync(auditFile, keep.join("\n") + "\n");
        }
      } catch { /* no file yet */ }
      fs.appendFileSync(auditFile, JSON.stringify({ at: new Date(now()).toISOString(), event, ...more }) + "\n", { mode: 0o600 });
    } catch (e) { warn(`safeword-audit.jsonl could not be written (${e instanceof Error ? e.message : String(e)})`); }
  };

  const entry = () => file.read().words.find((w) => w.id === "owner");
  /** The fingerprint as last read. */
  let seen: Print | undefined;
  const current = (): Print | undefined => {
    const w = entry();
    if (!w || w.removed || !w.salt || !w.hash || !w.length) return (seen = undefined);
    return (seen = { salt: w.salt, hash: w.hash, length: w.length, spaces: w.spaces ?? 0, digit: w.digit ?? false, tag: w.tag ?? 0 });
  };
  current();
  /** The fingerprint must not go around either: who has it can try words on it. So its whole entry goes, with what it says about the word. */
  const withoutPrint = (text: string): string => {
    const pieces = [seen?.salt, seen?.hash].filter((s): s is string => Boolean(s) && text.includes(s!)).map((s) => s.replace(/[+/=]/g, "\\$&"));
    return pieces.length ? text.replace(new RegExp(`\\{[^{}]*(?:${pieces.join("|")})[^{}]*\\}|${pieces.join("|")}`, "g"), MARK) : text;
  };
  const keep = (what: Print | { removed: true }) => {
    const last = Date.parse(entry()?.updatedAt ?? "") || 0;
    // Always later than the version before it: that is how the other computer knows which one counts.
    file.write({ words: [{ id: "owner", updatedAt: new Date(Math.max(now(), last + 1)).toISOString(), ...what }] });
    tell(changed);
  };

  const clock = (t: number) => new Intl.DateTimeFormat("en-US", { timeZone: o.zone(), hour: "numeric", minute: "2-digit" }).format(new Date(t)).replace(/\s/g, " ");
  const isOpen = () => openUntil > 0 && current()?.hash === openedWith;
  const until = () => (openUntil > now() && isOpen() ? openUntil : undefined);
  const openLine = () => `Full access is open until ${clock(openUntil)}.`;
  /** Each computer opens and closes its own; the server passes his "close" on to the PC (bridge.ts). */
  const here = o.home ? " on this PC" : "";
  const close = (place?: Place) => {
    const was = openUntil > 0 || jobs.size > 0;
    openUntil = 0;
    jobs.clear();
    if (!was) return false;
    audit("closed", place ? { place } : {});
    tell(closers);
    return true;
  };

  const waiting = (place: Place): boolean => {
    const w = local.read().waiting;
    return w?.place === place && w.until > now();
  };
  const wait = (place: Place | undefined) => {
    const { waiting: _, ...rest } = local.read();
    if (!place) first = undefined;
    local.write(place ? { ...rest, waiting: { place, until: now() + WAIT_MS } } : rest);
  };

  /**
   * The word goes out of the chats, notes and logs from before it was the safeword: all of them the first time it is heard on
   * a computer, later what changed since. So a trace that slipped in by another way is gone the next time he says it.
   */
  const forget = (print: Print, word: string) => {
    known = weakness(word) ? undefined : spelled(word).pattern;
    const last = local.read().cleaned;
    const since = last?.hash === print.hash ? last.at : 0;
    const began = now();
    if (!o.forget || cleaning || (since && began - since < CLEAN_EVERY_MS)) return;
    cleaning = true;
    Promise.resolve().then(() => o.forget!(word, since)).then(
      () => local.write({ ...local.read(), cleaned: { hash: print.hash, at: began } }),
      (e: unknown) => warn(`the safeword could not be taken out of the saved data (${e instanceof Error ? e.message : String(e)}); tried again the next time it is said`),
    ).finally(() => { cleaning = false; });
  };

  const lockedUntil = (place: Place) => { const t = locked.get(place) ?? 0; return t > now() ? t : undefined; };
  const lockedLine = (t: number) => `Your safeword is switched off here until ${clock(t)}, after ${TRIES} wrong tries. It still works elsewhere.`;
  const wrong = (place: Place, single?: string): string => {
    const shut = lockedUntil(place);
    if (shut) return lockedLine(shut);
    audit("wrong", { place });
    const recent = [...(tries.get(place) ?? []).filter((t) => t > now() - TRY_WINDOW_MS), now()];
    tries.set(place, recent);
    if (recent.length < TRIES) {
      if (single === undefined) return NOT_IT;
      again = { place, mark: markOf(single), until: now() + WAIT_MS };
      return `${NOT_IT} If it was never meant as the safeword, send it again and I take it as it is.`;
    }
    tries.delete(place);
    locked.set(place, now() + LOCK_MS);
    audit("locked", { place });
    o.alert?.(`There were ${TRIES} wrong tries at your safeword in ${WHERE[place]}, so it is switched off there for 15 minutes. If that was not you, somebody has ${place === "imessage" ? "your phone or your Mac" : "your computer"} in hand.`);
    return `${NOT_IT} That was the fifth wrong try, so it is switched off here for 15 minutes.`;
  };

  const setWord = (print: Print, word: string, place: Place): string => {
    const had = current();
    const stillOpen = until() !== undefined;
    keep(print);
    if (stillOpen) openedWith = print.hash; else close();
    wait(undefined);
    audit(had ? "changed" : "set", { place });
    forget(print, word);
    return `Your safeword is set. Say it whenever you want full access, alone or together with a request: for an hour I then do what you ask without checking back, and I may change my own code. "Close full access" ends it sooner. ${STAYS}`;
  };
  /** The word itself: the first time he sends it, and the second time, which sets it. */
  const newWord = (word: string, place: Place): string => {
    const have = current();
    if (have && isWord(word, have)) return 'That is the safeword you have now. Send me another one, or say "never mind".';
    const never = unusable(word);
    if (never) { wait(place); return `${never} Send me another one.`; }
    if (first?.place === place && isWord(word, first.print)) return setWord(first.print, word, place);
    const differs = first?.place === place && !first.weak;
    const weak = weakness(word);
    first = { place, print: printOf(word), weak: weak !== undefined };
    wait(place);
    if (weak) return `${weak} Send the same one again to use it anyway, or send another one.`;
    return `${differs ? "That was not the same as before." : "Got it."} Send it once more, alone, so that a typing mistake cannot lock you out.`;
  };
  const remove = (place: Place, how: "removed" | "reset"): string => {
    known = undefined;
    keep({ removed: true });
    close(place);
    wait(undefined);
    audit(how, { place });
    return 'Your safeword is gone, and full access is closed. "Set my safeword" chooses a new one.';
  };

  const answer = (c: Command, place: Place, said: boolean): string => {
    const have = current();
    const may = !have || until() !== undefined || waiting(place);
    // "Set my safeword to <the one he has>": the word was taken out, and what is left names none.
    if (c.kind === "set" && said && !c.word) return `That is the safeword you have now. ${openLine()} To choose another one, say "change my safeword".`;
    switch (c.kind) {
      case "close":
        if (close(place)) return `Full access is closed${here}.`;
        if (o.home) return `Full access is not open${here}.`;
        tell(closers); // nothing is open on the server, but the window of his PC may have it
        return "Full access is closed.";
      case "access":
        if (until() === undefined && jobs.size) return `Only a job you sent from your phone has full access${here} right now. "Close full access" ends it.`;
        return until() !== undefined ? openLine() : have ? `Full access is closed${here}. Say your safeword to open it.` : `Full access is closed. ${NONE}`;
      case "ask": return until() !== undefined ? openLine() : have ? "Say your safeword, and full access is open for an hour." : NONE;
      case "status": return have ? `Your safeword is set. ${until() !== undefined ? openLine() : `Full access is closed${here}.`}` : NONE;
      case "help": return have ? HELP : NONE;
      case "show": return have ? SECRET : NONE;
      case "forgot": return have ? SECRET : NONE;
      case "reset":
        if (!have) return NONE;
        return place === "window" && o.home ? remove(place, "reset") : 'That works only in the IMPEX window on your PC: open it there and write "reset my safeword".';
      case "remove":
        if (!have) return NONE;
        return may ? remove(place, "removed") : CURRENT_FIRST;
      case "try":
        return have && !waiting(place) ? wrong(place) : newWord(c.word, place);
      case "set": case "change":
        if (!may) return CURRENT_FIRST;
        if (c.word) return newWord(c.word, place);
        first = undefined;
        wait(place);
        return SEND_IT;
    }
  };

  const hear = (raw: string, place: Place): Heard => {
    const said = safewordCommand(raw);
    if (place !== "elsewhere" && waiting(place) && !said && !/^\s*\//.test(raw)) {
      if (CALLED_OFF.test(raw)) return { text: "", act: () => { wait(undefined); return "OK, nothing changed."; } };
      return { text: "", secret: true, act: () => newWord(raw, place) };
    }
    const print = current();
    const found = print ? finder.takeOut(raw, print) : { text: raw, said: false };
    const command = found.word === undefined ? said : safewordCommand(found.text);
    if (place === "elsewhere") {
      const harmless = command && ["close", "access", "ask", "status", "help", "show", "forgot"].includes(command.kind);
      if (found.said) return { text: command ? "" : found.text, secret: true, act: () => ONLY };
      const names = found.word !== undefined || Boolean(command && "word" in command && command.word);
      return { text: command ? "" : found.text, ...(names ? { secret: true } : {}), ...(command ? { act: () => (harmless ? answer(command, place, false) : ONLY) } : {}) };
    }
    if (found.said) {
      return {
        text: command ? "" : found.text, said: true, secret: true,
        act: () => {
          const shut = lockedUntil(place);
          if (shut) return lockedLine(shut);
          tries.delete(place);
          openUntil = now() + HOUR;
          openedWith = print!.hash;
          audit("opened", { place });
          forget(print!, found.word!);
          tell(openers);
          if (command) return answer(command, place, true);
          return found.text ? openLine() : `${openLine()} "Close full access" ends it sooner.`;
        },
      };
    }
    if (command) return { text: "", ...("word" in command && command.word ? { secret: true } : {}), act: () => answer(command, place, false) };
    const single = print && slip(found.text, print);
    if (single && !(again?.place === place && again.until > now() && again.mark === markOf(single))) return { text: "", secret: true, act: () => wrong(place, single) };
    return { text: found.text };
  };

  const letThrough = (tool: string, what: string) => audit("let_through", { tool, rule: what });
  const mac = (print: Print, head: string, job: string) => createHmac("sha256", Buffer.from(print.hash, "base64")).update(`${head}.${job}`).digest();
  const proves = (print: Print, proof: string, job: string): boolean => {
    const m = /^((\d{13})\.([0-9a-f]{18}))\.([0-9a-f]{64})$/.exec(proof);
    if (!m) return false;
    const ends = Number(m[2]);
    if (ends < now() || ends > now() + 2 * PROOF_MS || usedProofs.has(m[3]!)) return false;
    if (!timingSafeEqual(Buffer.from(m[4]!, "hex"), mac(print, m[1]!, job))) return false;
    for (const [used, end] of usedProofs) if (end < now()) usedProofs.delete(used);
    usedProofs.set(m[3]!, ends);
    return true;
  };

  return {
    hear,
    clean: (text) => { const print = current(); return print ? finder.takeOut(text, print).text : text; },
    hide: (text) => withoutPrint(known ? text.replace(known, MARK) : text),
    isSet: () => current() !== undefined,
    onChange: (then) => void changed.push(then),
    access: {
      until,
      close: () => void close(),
      forTask: () => { const born = now(); return { open: () => openUntil > born && isOpen(), letThrough }; },
      onOpen: (then) => void openers.push(then),
      onClose: (then) => { closers.add(then); return () => closers.delete(then); },
    },
    proof(job) {
      const print = current();
      if (!print) return undefined;
      const head = `${now() + PROOF_MS}.${randomBytes(9).toString("hex")}`;
      return `${head}.${mac(print, head, job).toString("hex")}`;
    },
    forJob(proof, job) {
      const print = current();
      if (!print || !proves(print, proof, job)) return undefined;
      const mine = {};
      jobs.add(mine);
      audit("opened_for_job");
      tell(openers);
      return { open: () => jobs.has(mine) && current()?.hash === print.hash, letThrough, end: () => void jobs.delete(mine) };
    },
  };
}

// The owner's safeword (ADR-0404). When he says it, he has full access: IMPEX does what he asks without checking back and may
// change its own code. This is the only place that hears it: words.ts reads his sentences, word.ts makes and checks the fingerprint,
// keeper.ts guards the file, access.ts holds access open, says.ts words the answers.
// No tool reads or writes its files, no model sees a message about it, and nothing here can give the word back.
import { createHash, randomBytes, type KeyObject } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { jsonFile, objectOf } from "../shared/json-store.ts";
import { createAccess } from "./access.ts";
import type { FullAccessTask } from "./gate.ts";
import { createKeeper, type News, type WordDoc } from "./keeper.ts";
import { guardrailsCommand, OFF_NOW, ON_NOW, statusLine, WHERE, type Guardrails } from "./guardrails.ts";
import * as say from "./says.ts";
import { createFinder, isWord, keyOf, MARK, nearly, printOf, sameShape, spelled, unusable, weakness, type Found, type Print } from "./word.ts";
import { everyday, safewordCommand, type Command } from "./words.ts";

/** Where he typed it. Only the first three open anything; everywhere else the word is taken out and that is all. */
export type Place = "imessage" | "window" | "terminal" | "elsewhere";

export interface Heard {
  /** The message without the word; "" when nothing is left to do with it. */
  text: string;
  /** It was the word and nothing else, to open full access: where IMPEX waits for his yes, it may be that yes. */
  alone?: true;
  /** It held the word, or one meant as it: a chat that can delete his message deletes this one. */
  secret?: true;
  /** Call it once the message counts (a webhook may come twice): it changes the state and returns what to tell him. */
  act?: () => string | undefined;
}

export interface FullAccess {
  /** Until when it is open, or undefined when it is closed. */
  until(): number | undefined;
  /** His other computer says that he closed it; `before`: when he did, so that what he opened later stays. False: nothing was open. */
  close(before?: number): boolean;
  /** For a task of his in this chat: open when it was open as the task began, or once he says the word in the chat; to the task's end or until he closes it. */
  forTask(chat?: string): FullAccessTask;
  /** Called each time he opens it. */
  onOpen(then: () => void): void;
  /** Called when he says here that it closes (his other computer has to hear), not when the hour runs out. */
  onClose(then: () => void): void;
}

export interface Safeword {
  /** `chat`: which conversation it came from, when a place has several. */
  hear(text: string, place: Place, chat?: string): Heard;
  /** A text he wrote, without the word; opens nothing. */
  clean(text: string): string;
  /** Any text at all, however long, with the word blotted out (from the first time he says it in this process), and its fingerprint always. */
  hide(text: string): string;
  isSet(): boolean;
  /** Looks whether somebody else touched the file with the fingerprint. */
  check(): void;
  /** On the PC: what the server's file says; returns what it should say from now on (src/cli/sync.ts). */
  exchange(theirs: unknown): WordDoc;
  /** His phone is paired: from now on a first word is chosen there. */
  line(): void;
  /** Called when the other computer has something to fetch: a new word, a removal, a wish. */
  onChange(then: () => void): void;
  /** When the word was last set, changed or removed: two computers with the same one have the same word. */
  version(): string | undefined;
  /** On the PC: how to fetch the server's file now, and the server saying that there is something new in it. */
  fetchedBy(run: () => void): void;
  refresh(): boolean;
  access: FullAccess;
  /** On the PC: a number for one job of his phone. */
  challenge(): string;
  /** On the server: signs that job with the word he has said there. Undefined while full access is closed. */
  proof(job: string, nonce: string | undefined): string | undefined;
  /** On the PC: full access for that job alone, when its proof is good. Call `end` when it is over. */
  forJob(proof: unknown, job: string): (FullAccessTask & { end(): void }) | undefined;
}

export interface SafewordOptions {
  dataDir: string;
  now?: () => number;
  /** His time zone, for "open until 4:00 PM". */
  zone: () => string;
  /** This process runs on his own computer: its window is a place where he can ask for a reset. */
  home: boolean;
  /** His other computer, when there is one: closing full access has to reach it. */
  other?: "pc" | "server" | undefined;
  /** What the level in Settings means for "is it closed", when it matters. */
  level?: () => string | undefined;
  /** His no-guardrails setting (ADR-0478): heard here too, and "close full access" ends it as well. */
  guardrails?: Pick<Guardrails, "off" | "set">;
  /** Tells him on his channels, without the chat where he reads the answer anyway. */
  alert?: (text: string, not?: Place) => void;
  /** Takes the word out of what IMPEX saved (`since`: only what changed after that, 0 for everything). */
  forget?: (word: string, since: number) => void | Promise<void>;
  warn?: (detail: string) => void;
  /** Another IMPEX looks after this data folder (a terminal beside the app). */
  beside?: () => boolean;
}

const WAIT_MS = 10 * 60_000;
const TRIES = 5;
const TRY_WINDOW_MS = 15 * 60_000;
const LOCK_MS = 15 * 60_000;
const CLEAN_EVERY_MS = 30 * 60_000;
const MAX_AUDIT_BYTES = 512 * 1024;

/** Only for this computer, never synced: which chat owes a word, and for which fingerprint the saved data was cleaned, and when. */
const Local = z.object({ waiting: z.object({ place: z.string(), until: z.number() }).optional(), cleaned: z.object({ hash: z.string(), at: z.number() }).optional() }).strip();

/**
 * IMPEX waits for his new word. In memory only; the file just says that some chat owes an answer. It never waits for the word he has: an
 * order to change it comes together with it in one message, so nobody can give the order and leave it to him to say the word.
 */
interface Asked {
  place: Place;
  /** He said the word he has: the change is signed with it. */
  key?: KeyObject;
  /** What he sent the first time. */
  first?: { print: Print; weak: boolean };
  /** The word that was in force when he was asked. */
  version?: string | undefined;
}

const CALLED_OFF = /^\W*(?:never\s*mind|cancel|forget\s+it|stop|no|leave\s+it|abort|nothing)\W*$/i;
const FROM_ANYWHERE: ReadonlySet<Command["kind"]> = new Set(["close", "access", "ask", "status", "help", "show", "forgot", "keep"]);

/** One word alone, with the safeword's length and kind of characters: most likely a slip of the thumb. */
function slip(text: string, print: Print): boolean {
  const w = text.trim().replace(/^["'“‘(]+|["'”’).!?,]+$/gu, "");
  if (print.spaces || /\s/.test(w) || !/\p{L}/u.test(w) || Math.abs([...w].length - print.length) > 2) return false;
  if (print.digit ? !/\p{N}/u.test(w) : !/[^\p{L}\p{N}\p{M}]/u.test(w)) return false;
  return !/^[/#@]|:\/\/|^www\.|@[\w-]+\.\w|\.[a-z][a-z0-9]{1,4}$/i.test(w); // a command, a tag, an address, a file
}

/** How a command may have rewritten a piece of the fingerprint: hex, turned round, and base64 wherever in the file it began. */
function disguised(piece: string): string[] {
  const bytes = Buffer.from(piece), hex = bytes.toString("hex");
  const packed = [0, 1, 2].map((n) => Buffer.concat([Buffer.alloc(n), bytes]).toString("base64").replace(/=+$/, "").slice(n ? n + 1 : 0, -2));
  return [hex, hex.toUpperCase(), [...piece].reverse().join(""), ...packed];
}

export function createSafeword(o: SafewordOptions): Safeword {
  const now = o.now ?? Date.now;
  const warn = o.warn ?? ((detail: string) => console.error(`IMPEX: ${detail}`));
  const local = jsonFile<z.infer<typeof Local>>(path.join(o.dataDir, "safeword-local.json"), {
    parse: (data) => Local.parse(objectOf(data)), empty: () => ({}), mode: 0o600, backup: false, holds: "safeword settings", warn, now,
  });
  const auditFile = path.join(o.dataDir, "safeword-audit.jsonl");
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

  const finder = createFinder();
  const access = createAccess({ now, ...(o.guardrails ? { standing: () => o.guardrails!.off() } : {}), letThrough: (tool, what) => audit("let_through", { tool, rule: what }) });
  const tries = new Map<Place, number[]>();
  const locked = new Map<Place, number>();
  const openers: Array<() => void> = [], closers: Array<() => void> = [], changed: Array<() => void> = [];
  const tell = (who: Array<() => void>) => { for (const then of [...who]) { try { then(); } catch { /* the word counts all the same */ } } };
  const mark = randomBytes(16);
  const markOf = (text: string) => createHash("sha256").update(mark).update(text.trim().toLowerCase()).digest("hex");
  /**
   * The word itself, from the first time he says it in this process, and how it may stand in a text: what must never be written, sent
   * or read by a model. In memory only, and only a word that no ordinary text holds.
   */
  let known: { word: string; pattern: RegExp } | undefined;
  let asked: Asked | undefined;
  /** A text that was taken for a slip: sent again, it goes through. */
  let again: { place: Place; mark: string; until: number } | undefined;
  let cleaning = false;
  let fetchNow: (() => void) | undefined;

  const keeper = createKeeper({ dataDir: o.dataDir, now, warn, ...(o.beside ? { beside: o.beside } : {}), news: (n: News) => {
    switch (n.kind) {
      case "word": // from his other computer; what he changes here is told where it happens
        access.close();
        known = undefined;
        audit("taken_over", { rule: n.now });
        return o.alert?.(say.wordTold(n.now, o.other));
      case "closed":
        if (access.close()) audit("closed", { rule: "on the PC" });
        return;
      case "wish": return o.alert?.(say.wishTold(n.where), n.here ? n.where : undefined);
      case "put_back": audit("put_back"); return o.alert?.(say.PUT_BACK);
      case "damaged": audit("damaged"); return o.alert?.(say.damagedTold(o.other));
      case "differs": audit("differs"); return o.alert?.(say.DIFFERS);
    }
  } });

  const clock = (t: number) => new Intl.DateTimeFormat("en-US", { timeZone: o.zone(), hour: "numeric", minute: "2-digit" }).format(new Date(t)).replace(/\s/g, " ");
  const day = (t: number) => new Intl.DateTimeFormat("en-CA", { timeZone: o.zone() }).format(new Date(t));
  /** For a time less than two days ahead. */
  const soon = (t: number) => `${day(t) === day(now()) ? "today" : day(t) === day(now() + 24 * 3_600_000) ? "tomorrow" : "the day after tomorrow"} at ${clock(t)}`;
  const openLine = () => `Full access is open until ${clock(access.until()!)}.`;
  const here = o.other === "server" ? " on this PC" : "";
  const and = (...lines: Array<string | undefined>) => lines.filter(Boolean).join(" ");

  /** Asks him for a word, or stops waiting for one. */
  const ask = (q?: Asked) => {
    asked = q && { ...q, version: keeper.version() };
    const { waiting: was, ...rest } = local.read();
    if (q || was) local.write(q ? { ...rest, waiting: { place: q.place, until: now() + WAIT_MS } } : rest);
  };
  /** What he was asked for in this chat; "lost" when what he said before is gone (a restart), or the word is another one by now. */
  const owed = (place: Place): Asked | "lost" | undefined => {
    const w = local.read().waiting;
    if (w?.place !== place || w.until <= now()) return undefined;
    if (asked?.place === place && asked.version === keeper.version()) return asked;
    return keeper.print() ? "lost" : { place };
  };

  /**
   * The word goes out of the chats, notes and logs from before it was the safeword: all of them the first time it is heard on
   * a computer, later what changed since. So a trace that slipped in by another way is gone the next time he says it.
   */
  const forget = (print: Print, word: string) => {
    known = weakness(word) ? undefined : { word, pattern: spelled(word).pattern };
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
  const shutLine = (place: Place): string | undefined => { const t = lockedUntil(place); return t === undefined ? undefined : say.lockedLine(place, clock(t), TRIES); };
  /** Counts one more try; true when it was the last one allowed. */
  const counts = (place: Place): boolean => {
    const recent = [...(tries.get(place) ?? []).filter((t) => t > now() - TRY_WINDOW_MS), now()];
    tries.set(place, recent);
    if (recent.length < TRIES) return false;
    tries.delete(place);
    locked.set(place, now() + LOCK_MS);
    audit("locked", { place });
    o.alert?.(say.tooManyTries(TRIES, place), place === "elsewhere" ? undefined : place);
    return true;
  };
  const wrong = (place: Place, single?: string): string => {
    const shut = shutLine(place);
    if (shut) return shut;
    audit("wrong", { place });
    if (counts(place)) return `${say.NOT_IT} That was the fifth wrong try, so it is switched off here for 15 minutes.`;
    if (single === undefined) return say.NOT_IT;
    again = { place, mark: markOf(single), until: now() + WAIT_MS };
    return `${say.NOT_IT} If it was never meant as the safeword, send it again and I take it as it is.`;
  };

  /** He knows his word, so nobody needs a reset. */
  const knowsIt = (place: Place): boolean => {
    tries.delete(place);
    const off = keeper.callOff();
    if (off) tell(changed);
    return off;
  };
  /** What is left of the word is gone, whoever had said it. */
  const over = (what: "removed" | "reset", place: Place): string => {
    access.close();
    known = undefined;
    ask();
    audit(what, { place });
    o.alert?.(say.wordTold(what, place), place);
    tell(changed);
    return say.GONE;
  };
  const remove = (place: Place, key: KeyObject): string => { keeper.remove(key); return over("removed", place); };

  const setWord = (q: Asked, print: Print, word: string): string => {
    const had = keeper.print() !== undefined;
    keeper.set(print, q.key);
    access.rekey(keyOf(word, print)!); // what is open stays open
    ask();
    audit(had ? "changed" : "set", { place: q.place });
    forget(print, word);
    o.alert?.(say.wordTold(had ? "changed" : "set", q.place), q.place);
    tell(changed);
    return say.setLine(had);
  };
  /** The new word itself: the first time he sends it, and the second time, which sets it. */
  const newWord = (word: string, q: Asked): string => {
    const have = keeper.print();
    // With his iMessage line a first word comes from there: in the window a program could type it in his name.
    if (!have && q.place !== "imessage" && keeper.hasLine()) { ask(); return say.ON_PHONE; }
    if (have && isWord(word, have)) return say.SAME_ONE;
    const never = unusable(word);
    if (never) { ask(q); return `${never} Send me another one.`; }
    if (q.first && isWord(word, q.first.print)) return setWord(q, q.first.print, word);
    const weak = weakness(word), differs = q.first && !q.first.weak;
    ask({ ...q, first: { print: printOf(word), weak: weak !== undefined } });
    if (weak) return `${weak} Send the same one again to use it anyway, or send another one.`;
    return `${differs ? "That was not the same as before." : "Got it."} Send ${have ? "the new one" : "it"} once more, alone, ${say.ONCE_MORE}`;
  };
  /** He has said his word for this order, so it is him: it opens nothing. */
  const proven = (then: "change" | "remove", next: string | undefined, key: KeyObject, place: Place): string => {
    const shut = shutLine(place);
    if (shut) { ask(); return shut; }
    knowsIt(place);
    if (then === "remove") return remove(place, key);
    const q: Asked = { place, key };
    ask(q);
    return next === undefined ? say.SEND_NEW : newWord(next, q);
  };

  const close = (place: Place): string => {
    const was = access.close();
    if (was) audit("closed", { place });
    if (o.other === "server") { keeper.closed(); tell(changed); } // his phone's hour ends when the server sees it
    tell(closers); // his PC may have it open, whatever is open here
    const rails = o.guardrails?.off() === true;
    if (rails) o.guardrails!.set(false);
    return and(say.closedLine(was, o.other), rails ? ON_NOW : undefined, o.level?.());
  };

  const answer = (c: Command, place: Place): string => {
    const have = keeper.print(), open = access.until() !== undefined;
    switch (c.kind) {
      case "close": return close(place);
      case "access":
        if (!open && access.lent()) return say.JOB_ONLY;
        return open ? openLine() : and(`Full access is closed${here}.`, have ? "Say your safeword to open it." : say.NONE, o.level?.());
      case "ask": return open ? openLine() : have ? "Say your safeword, and full access is open for an hour." : say.NONE;
      case "status": return have ? `Your safeword is set. ${open ? openLine() : `Full access is closed${here}.`}` : say.NONE;
      case "help": return have ? say.HELP : say.NONE;
      case "show": case "forgot": return have ? say.SECRET : say.NONE;
      case "keep": {
        if (!have) return say.NONE;
        const off = keeper.callOff();
        if (off) tell(changed);
        return say.kept(off);
      }
      case "reset": {
        if (!have) return say.NONE;
        if (place !== "imessage" && !(place === "window" && o.home)) return say.resetWhere;
        const from = keeper.wish(place);
        if (from === undefined) return over("reset", place);
        audit("reset_asked", { place });
        tell(changed);
        return say.resetAsked(place, soon(from), keeper.hasLine());
      }
      case "try": {
        const q = owed(place);
        return have && !(q && q !== "lost") ? wrong(place) : newWord(c.word, q && q !== "lost" ? q : { place });
      }
      case "remove": case "set": case "change": {
        if (c.kind === "remove" && !have) return say.NONE;
        const q = owed(place), next = "word" in c ? c.word : undefined;
        if (!have || (c.kind !== "remove" && q && q !== "lost" && q.key)) {
          const fresh: Asked = { place, ...(q && q !== "lost" && q.key ? { key: q.key } : {}) };
          if (next !== undefined) return newWord(next, fresh);
          if (!have && place !== "imessage" && keeper.hasLine()) return say.ON_PHONE;
          ask(fresh);
          return have ? say.SEND_NEW : say.SEND_FIRST;
        }
        return shutLine(place) ?? say.together(c.kind === "remove" ? "remove" : "change", next !== undefined);
      }
    }
  };

  /** He said it here. */
  const opened = (print: Print, word: string, place: Place, chat: string, command: Command | undefined, more: boolean): string => {
    if (command?.kind === "close") return close(place);
    const shut = shutLine(place);
    if (shut) return shut;
    const key = keyOf(word, print)!;
    if (command?.kind === "remove" || command?.kind === "change" || (command?.kind === "set" && command.word)) return proven(command.kind === "remove" ? "remove" : "change", "word" in command ? command.word : undefined, key, place);
    const off = knowsIt(place);
    access.open(key, chat);
    audit("opened", { place });
    forget(print, word);
    tell(openers);
    const line = and(openLine(), off ? say.stillYours : undefined);
    // "Set my safeword to <the one he has>": the word was taken out, and what is left names none.
    if (command?.kind === "set") return `That is the safeword you have now. ${line} To choose another one, say "change my safeword".`;
    if (command?.kind === "reset" || command?.kind === "forgot" || command?.kind === "keep") return `${line} There is nothing to reset: that was your safeword. To choose another one, say "change my safeword".`;
    if (command) return answer(command, place);
    return more ? line : `${line} "Close full access" ends it sooner.`;
  };

  /** Everywhere but in his own three places: the word is taken out, and whoever tries words there learns nothing. */
  const elsewhere = (raw: string, print: Print | undefined, found: Found, command: Command | undefined): Heard => {
    const shaped = print !== undefined && sameShape(raw, print);
    if (shaped && lockedUntil("elsewhere") !== undefined) return { text: "", secret: true, act: () => shutLine("elsewhere") };
    const counted = () => (shaped && counts("elsewhere") ? shutLine("elsewhere") : undefined);
    if (found.said) return { text: command ? "" : found.text, secret: true, act: () => counted() ?? say.ONLY };
    if (command) {
      const names = found.word !== undefined || Boolean("word" in command && command.word);
      return { text: "", ...(names ? { secret: true as const } : {}), act: () => (FROM_ANYWHERE.has(command.kind) ? answer(command, "elsewhere") : say.ONLY) };
    }
    return { text: found.text, ...(shaped ? { act: counted } : {}) };
  };

  /** His next message in a chat where IMPEX waits for a word; undefined when it is something else and the waiting is over. */
  const reply = (raw: string, q: Asked | "lost", found: Found, place: Place): Heard | undefined => {
    const held = (act: () => string): Heard => ({ text: "", secret: true, act });
    if (CALLED_OFF.test(raw)) return { text: "", act: () => { ask(); return "OK, nothing changed."; } };
    if (everyday(raw) || (found.said && found.text && everyday(found.text))) return undefined;
    if (q === "lost") return held(() => { ask(); return say.LOST; });
    return held(() => newWord(raw, q));
  };

  const hear = (raw: string, place: Place, chat: string = place): Heard => {
    keeper.check();
    if (place === "imessage") keeper.line();
    const print = keeper.print();
    const found: Found = print ? finder.takeOut(raw, print) : { text: raw, said: false };
    // "Close full access" ends the setting too, also for somebody who has no safeword.
    const rails = !o.guardrails || found.said ? undefined : guardrailsCommand(raw) ?? (!print && o.guardrails.off() && safewordCommand(raw)?.kind === "close" ? "on" : undefined);
    if (rails) return { text: "", act: () => {
      if (rails === "status") return statusLine(o.guardrails!.off());
      if (rails === "off" && place !== "window" && place !== "imessage") return WHERE;
      o.guardrails!.set(rails === "off");
      audit(rails === "off" ? "guardrails_off" : "guardrails_on", { place });
      return rails === "off" ? OFF_NOW : ON_NOW;
    } };
    const command = safewordCommand(found.word === undefined ? raw : found.text, print !== undefined);
    if (place === "elsewhere") return elsewhere(raw, print, found, command);
    const q = !command && !/^\s*\//.test(raw) ? owed(place) : undefined;
    const replied = q && reply(raw, q, found, place);
    if (replied) return replied;
    /** What IMPEX was waiting for does not come any more. */
    const moved = (h: Heard): Heard => (q ? { ...h, act: () => { ask(); return and(h.act?.(), say.NOT_WAITING); } } : h);
    if (found.said) {
      const rest = command ? "" : found.text;
      return moved({ text: rest, ...(rest || command ? {} : { alone: true as const }), secret: true, act: () => opened(print!, found.word!, place, chat, command, rest !== "") });
    }
    if (command) return { text: "", ...("word" in command && command.word ? { secret: true as const } : {}), act: () => answer(command, place) };
    const missed = print !== undefined && found.word === undefined && (slip(raw, print) || (known !== undefined && nearly(raw, known.word)));
    if (missed && !q && !(again?.place === place && again.until > now() && again.mark === markOf(raw))) return { text: "", secret: true, act: () => wrong(place, raw) };
    return moved({ text: found.text });
  };

  /** The fingerprint must not go around either: who has it can try words on it. So its whole entry goes, with what it says about the word. */
  const withoutPrint = (text: string): string => {
    const print = keeper.print();
    if (!print) return text;
    // Turned into other letters by a command (base64, hex, turned round), it is still the fingerprint.
    const wide = text.length > 60 ? [print.salt, print.hash].flatMap(disguised).filter((s) => text.includes(s)) : [];
    if (wide.length) text = text.replace(new RegExp(`[\\w+/=-]*(?:${wide.map((s) => s.replace(/[+/=]/g, "\\$&")).join("|")})[\\w+/=-]*`, "g"), MARK);
    const pieces = [print.salt, print.hash].filter((s) => text.includes(s)).map((s) => s.replace(/[+/=]/g, "\\$&"));
    return pieces.length ? text.replace(new RegExp(`\\{[^{}]*(?:${pieces.join("|")})[^{}]*\\}|${pieces.join("|")}`, "g"), MARK) : text;
  };

  return {
    hear,
    clean: (text) => { const print = keeper.print(); return print ? finder.takeOut(text, print).text : text; },
    hide: (text) => withoutPrint(known ? text.replace(known.pattern, MARK) : text),
    isSet: () => { keeper.check(); return keeper.print() !== undefined; },
    check: () => keeper.check(),
    exchange: (theirs) => keeper.exchange(theirs),
    line: () => keeper.line(),
    onChange: (then) => void changed.push(then),
    version: () => keeper.version(),
    fetchedBy: (run) => { fetchNow = run; },
    refresh: () => { fetchNow?.(); return fetchNow !== undefined; },
    access: {
      until: () => access.until(),
      close: (before) => { const was = access.close(before); if (was) audit("closed", { rule: "on his other computer" }); return was; },
      forTask: (chat) => access.forTask(chat),
      onOpen: (then) => void openers.push(then),
      onClose: (then) => void closers.push(then),
    },
    challenge: () => { keeper.check(); return access.challenge(); }, // a word that has just come ends every number given out before it
    proof: (job, nonce) => access.proof(job, nonce),
    forJob(proof, job) {
      const mine = access.forJob(proof, job, keeper.print()?.hash);
      if (!mine) return undefined;
      audit("opened_for_job");
      tell(openers);
      return mine;
    },
  };
}

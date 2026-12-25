// What IMPEX tells him about his safeword (ADR-0404): fixed sentences, so no model words them, and none of them ever holds the word.
import type { Place } from "./safeword.ts";

const WHERE: Record<Place, string> = { imessage: "your iMessage chat", window: "the IMPEX window", terminal: "the terminal", elsewhere: "another chat" };
/** His other computer, as he thinks of it. */
const OTHER = { pc: "on your PC", server: "on your phone" } as const;
type Other = keyof typeof OTHER;

export const NONE = 'You have no safeword yet. Say "set my safeword" and I ask you for one.';
const HOW = 'Choose at least 8 characters: two or more words, or one word with a number or a sign in it, so that it never comes up by accident. I take it out before anything is saved and keep only a fingerprint of it, so nobody can get it out of me. "Never mind" calls it off.';
export const SEND_FIRST = `Send me the word as your next message, alone. ${HOW}`;
export const SEND_NEW = `That was your safeword. Now send me the new one as your next message, alone. ${HOW}`;
export const ON_PHONE = 'Choose your safeword in your iMessage chat with me: write "set my safeword" there. In this window another program could type one in your name, on your phone it could not. Once it is set, it works here too.';
export const STAYS = "What stays on, even then: the spending limit and every question about money, your stored passwords and keys, the backup before I change my own code, and the emergency stop.";
export const setLine = (changed: boolean): string =>
  `Your safeword is set. The message you just sent is your safeword now${changed ? ", and the old one is over" : ""}. Type it in your iMessage chat with me, in the IMPEX window on your PC or in the terminal, alone or with a request: for an hour I then do what you ask without checking back, and I may change my own code. "Close full access" ends it sooner. Type it nowhere else, above all not to the public IMPEX number: there others could read it. ${STAYS} If you did not mean that message as your safeword, say "remove my safeword".`;
export const HELP = 'Your safeword opens full access for an hour: I do what you ask without checking back, and I may change my own code. Say it alone or together with a request. "Close full access" ends it; "change my safeword" and "remove my safeword" do what they say. If you meant something else, say it without the word "safeword".';
export const SECRET = 'I can\'t tell you: I only keep a fingerprint of your safeword, never the word itself. If you have forgotten it, say "reset my safeword".';
export const ONLY = "Your safeword only works in your own iMessage chat with me, in the IMPEX window on your PC and in the terminal. I kept nothing of it here.";
/** He wants to change or remove it and did not say the one he has. `named`: he named the new one already. */
export const together = (then: "change" | "remove", named: boolean): string =>
  `To ${then} your safeword, write the one you have and "${then} my safeword" in one message${named ? ", and I ask you for the new one after that. I kept nothing of this one" : ""}. So nobody else can ${then} it. If you have forgotten it, say "reset my safeword".`;
export const SAME_ONE = 'That is the safeword you have now. Send me another one, or say "never mind".';
export const NOT_IT = "That's not your safeword, and I kept nothing of it.";
export const ONCE_MORE = "so that a typing mistake cannot lock you out.";
export const LOST = 'I kept nothing of that message: I was restarted, or your safeword changed, before it came. If you want to change it, say "change my safeword" again.';
export const NOT_WAITING = "I took that as an ordinary message, so I am not waiting for a safeword any more.";
export const GONE = 'Your safeword is gone, and full access is closed. "Set my safeword" chooses a new one.';
export const JOB_ONLY = 'Only a job you sent from your phone has full access on this PC right now. "Close full access" ends it.';
/** Speech is overheard and played back, so it never opens anything: the word is only taken out of it. */
export const BY_VOICE = "I took your safeword out of what you said. It only counts when you type it.";

export const closedLine = (was: boolean, other: Other | undefined): string =>
  other === "server" ? (was ? "Full access is closed on this PC. On your phone it ends within a minute." : "Full access is not open on this PC. On your phone it ends within a minute, if it is open there.")
    : other === "pc" ? `${was ? "Full access is closed here, and I am closing" : "Full access was not open here. I am closing"} it on your PC too.`
    : `Full access is ${was ? "closed" : "not open"}.`;

/** He closed full access on his phone, and his PC does not answer. */
export const PC_SILENT = "Your PC does not answer, so full access may still be open there: in its window for the rest of the hour, or for a job that runs there. I close it as soon as the PC answers. If it is off or was restarted, nothing is open there.";
export const PC_CLOSED = "Your PC answers again, and full access is closed there now too.";
/** Full access is not the only switch: at this level he is hardly asked anyway. */
export const LEVEL_FULL = 'Your autonomy level in Settings is a switch of its own: it is "full", so I still do most things without asking.';

/** Under every answer to a request that changed it, whatever the model says about it. */
export const guardChanged = (files: readonly string[]): string =>
  `For this I changed the part of my own program that holds me to your rules and limits: ${files.slice(0, 6).join(", ")}${files.length > 6 ? ` and ${files.length - 6} more` : ""}. It counts once I restart. "Undo your last change to yourself" puts it back.`;

export const resetWhere = 'That works in your iMessage chat with me and in the IMPEX window on your PC: write "reset my safeword" there.';
/** He asked for a reset in one place. `line`: his other place is his phone, and it is connected. */
export const resetAsked = (place: "imessage" | "window", when: string, line: boolean): string => {
  const there = place === "imessage" ? "in the IMPEX window on your PC" : line ? "in your iMessage chat with me" : undefined;
  return `Without your safeword I have to be sure that it is you. ${there ? `Write "reset my safeword" ${there} as well, and it is gone at once; or write it here again ${when}.` : `Write "reset my safeword" here again ${when}, and it is gone.`} Until then it keeps working. "Keep my safeword" calls this off.`;
};
export const kept = (asked: boolean): string => `Your safeword stays as it is${asked ? ", and the reset is called off" : ". Nobody had asked for a reset"}.`;
export const stillYours = "You still have it, so the reset that was asked for is called off.";

export const lockedLine = (place: Place, until: string, tries: number): string => place === "elsewhere"
  ? `Too many words that look like a safeword came in here, so everything about it is switched off here until ${until}.`
  : `Your safeword is switched off here until ${until}, after ${tries} wrong tries. It still works elsewhere.`;

/** The messages that reach him on his other channels. */
const RESET = 'say "reset my safeword" in your iMessage chat and in the IMPEX window on your PC';
const ANEW = 'choose a new one at once: say "set my safeword" in your iMessage chat';
export const wordTold = (what: "set" | "changed" | "removed" | "reset", where: Place | Other | undefined): string => {
  const at = where === undefined ? "" : where in OTHER ? ` ${OTHER[where as Other]}` : ` in ${WHERE[where as Place]}`;
  return `Your safeword was ${what}${at}. If that was not you, ${what === "set" || what === "changed" ? RESET : ANEW}.`;
};
export const tooManyTries = (tries: number, place: Place): string =>
  `There were ${tries} wrong tries at your safeword in ${WHERE[place]}, so it is switched off there for 15 minutes. If that was not you, somebody ${place === "elsewhere" ? "else writes to me there" : `has ${place === "imessage" ? "your phone or your Mac" : "your computer"} in hand`}.`;
export const wishTold = (where: "imessage" | "window"): string =>
  `Somebody asked me in ${WHERE[where]} to reset your safeword. If that was you, do what I answered there. If it was not, say "keep my safeword" here, and it stays.`;
export const PUT_BACK = "Something on this computer changed the saved fingerprint of your safeword, and it was not you in one of our chats. I put it back: your safeword is the same as before, and nothing was opened. If you did not do that yourself, a program or a command did.";
export const damagedTold = (other: Other | undefined): string =>
  `The saved fingerprint of your safeword could not be read when I started, so there is no safeword here now. ${other ? "If your other computer still has it, it comes back by itself within a few minutes. If not, " : ""}${other ? "say" : "Say"} "set my safeword" to choose one.`;
export const DIFFERS = 'Your phone and this PC have different safewords, and nothing proves that you changed it on your phone. So this PC keeps the one it has. If you did choose a new one on your phone, quit IMPEX on this PC and start it again: then it takes that one. If you did not, say "change my safeword" on your phone.';

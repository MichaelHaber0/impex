// His words without what a channel puts around them. An iMessage inline reply comes with a line that says what it answers, and a
// voice note with one that says that it was spoken. Both help a model to understand the message; plain code that reads what he said
// needs them gone ("no" as an inline reply to "please sign in" came back as "Michael did it", E-1410).

/** The line that tells the model which earlier IMPEX message a person's inline reply answers ("make it darker"). */
export function replyContextLine(said: string): string {
  return `[This message is an inline reply to IMPEX's earlier message: ${JSON.stringify(said)}]`;
}
const REPLY_LINE = /^\[This message is an inline reply to IMPEX's earlier message: ("(?:[^"\\]|\\.)*")\][ \t]*\n?/;

/** Before the words of a voice note: quoted as data, so that a misheard slash command cannot run. */
export const VOICE_NOTE_PREFIX = "I sent this voice note. Its transcription is: ";

/** The message as he wrote or said it, and the earlier messages of IMPEX that it is an inline reply to. */
export function unwrapped(text: string): { words: string; replyTo: string[] } {
  const replyTo: string[] = [];
  let rest = text;
  for (let m = REPLY_LINE.exec(rest); m; m = REPLY_LINE.exec(rest)) {
    try { replyTo.push(String(JSON.parse(m[1]!))); } catch { break; } // not a line of ours
    rest = rest.slice(m[0].length);
  }
  return { words: rest.replaceAll(VOICE_NOTE_PREFIX, ""), replyTo };
}
export const bareWords = (text: string): string => unwrapped(text).words;

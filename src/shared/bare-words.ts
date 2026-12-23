// His words without what a channel puts around them. An iMessage inline reply comes with a line that says what it answers, and a
// voice note with one that says that it was spoken. Both help a model to understand the message; plain code that reads what he said
// needs them gone ("no" as an inline reply to "please sign in" came back as "Michael did it", E-1410).

import { answers, forwards, othersMail } from "./others-mail.ts";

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

/** Lines a channel puts into his message: what he reacted to, where his files were saved (a file's name is often another person's). */
const PUT_IN = /^[ \t]*(?:\[This message is an inline reply to IMPEX's earlier message: ".*"\]|\[[^\]\n]{1,40} reacted .*\]|\([^()\n]{1,40} sent (?:a file|files), saved at: .*\)|\(Attachments not read: .*\))[ \t]*$/gm;

/**
 * Only what he wrote himself in this message (E-1298): without the lines a channel put in, the names of his files, the marks of a
 * voice note, and the text and subject of a mail he forwarded, answered or pasted. For a check that lets nothing but his own
 * words out of the computer: in doubt it leaves some of them out.
 */
export function ownWords(text: string): string {
  const lines = text.replace(PUT_IN, "").replaceAll(VOICE_NOTE_PREFIX, "").split("\n");
  const first = lines.findIndex((l) => l.trim()), subject = /^\s*Subject:(.*)$/i.exec(lines[first] ?? "")?.[1];
  if (subject !== undefined && (forwards(subject) || answers(subject))) lines.splice(first, 1);
  const cut = othersMail(lines);
  return (cut ? lines.slice(0, cut.at) : lines).filter((l) => !/^\s*>/.test(l)).join("\n").trim();
}

// Did the person ask for this change himself? After text from outside only his own words move, tick off or delete one of his
// things (review of PR 347). A loose list of words was not enough: "make me a summary of this page" has "make", "read that page
// again" has "again", and a page could move an appointment on either. So the verb is read together with what it is about: the
// thing's own name, or "it", "my reminder", "the meeting" with nothing else named. On doubt: not asked for, and IMPEX says so.
import { BOUNDARY, forbidden, tokens } from "./forbids.ts";
import { slips } from "./typos.ts";

const set = (words: string): ReadonlySet<string> => new Set(words.split(" "));
/** Moving is all they can mean here; the others say it only with a time ("make it 4pm") or the thing itself ("change the dentist"). */
const MOVES = set("snooze postpone reschedule rescheduled postponed delay delayed move moved push pushed shift shifted bump bumped swap"), ALONE = set("snooze postpone reschedule delay");
const CHANGES = set("make change changed set switch rename edit update extend shorten put bring add invite take remove drop"), WITH = set("add invite take remove drop"), TO_A_TIME = set("make change set switch");
const ENDS = set("cancel canceled cancelled delete remove drop scrap scratch clear forget erase"), PASSIVE = /ed$/;
const DID = set("done did finished got bought paid sent called handled completed complete ticked tick check cross mark took already");
const TO = set("to until till for by at on from after before in into"), ASKS = set("what who which how when why where does do is are was did");
/** Finding something out about a thing changes nothing: "look up when the dentist opens on Friday", "how do I cancel my gym". */
const LOOKS = set("look find search read google tell show send give check explain summarize summarise research compare list see get book buy is are"), QUESTION = set("what who which how when why where if whether");
const LITTLE = set("the a an my our your you me it this that these those them him her one ones please pls can could would will i we of be been just also instead back up forward ahead off out again so about with need want like let's lets time date have has get gets got and or as well all both");
const THINGS = set("reminder reminders alarm alarms appointment appointments appt meeting meetings event events task tasks todo todos to-do item items entry slot calendar");
const TIMES = /^(?:\d.*|jan\w*|feb\w*|mar(?:ch)?|apr\w*|may|june?|july?|aug\w*|sep\w*|oct\w*|nov\w*|dec\w*|(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?|today|tonight|tomorrow|tmrw|noon|midday|midnight|morning|afternoon|evening|night|weeks?|weekend|hours?|hrs?|minutes?|mins?|days?|months?|am|pm|o'clock|later|earlier|sooner|longer|shorter|next|now|soon|half|quarter|one|two|three|four|five|six|seven|eight|nine|ten)$/;
/** What others wrote: a sentence about it asks for nothing about his own things. */
const OUTSIDE = set("page pages article articles site website link links url mail mails email emails document documents file files pdf post posts thread attachment");

/** His clauses as words, without what he forbids. */
function clauses(said: string): string[][] {
  const ws = tokens(said.replace(/(\d)[:.](\d\d)\b/g, "$1h$2"), true), no = forbidden(ws), out: string[][] = [[]];
  ws.forEach((w, i) => { if (BOUNDARY.test(w) || w === "and" || w === "then" || w === "but") out.push([]); else if (!no.has(i)) out.at(-1)!.push(w); });
  return out.filter((c) => c.length);
}
const wordsOf = (name: string) => tokens(name, true).filter((w) => /[\p{L}\p{N}]/u.test(w) && !LITTLE.has(w) && !THINGS.has(w) && !(w.length < 3 && !/\d/.test(w)));
const same = (a: string, b: string): boolean => a === b || (Math.min(a.length, b.length) > 3 && (a.startsWith(b) || b.startsWith(a) || slips(a, b, 1) <= 1));

/** `name`: what the thing is called; several for several things ("rent", "passport"), of which each must be meant. */
export function heAsksTo(act: "change" | "end" | "done", said: string | undefined, name: string): boolean {
  const own = wordsOf(name), named = (ws: readonly string[]) => ws.some((w) => own.some((o) => same(w, o)));
  /** Nothing but "it", "my reminder" and times: it can only mean the thing at hand. */
  const plain = (ws: readonly string[], more: ReadonlySet<string> = LITTLE) => ws.every((w) => LITTLE.has(w) || THINGS.has(w) || TIMES.test(w) || more.has(w) || (w.endsWith("ly") && ws.some((x) => THINGS.has(x))));
  return clauses(said ?? "").some((c) => {
    const outside = c.some((w) => OUTSIDE.has(w)) && !own.some((o) => OUTSIDE.has(o));
    const lead = c.find((w) => !LITTLE.has(w)) ?? "", looks = LOOKS.has(lead) && !c.includes("off");
    if (act === "done") return !outside && !looks && !(lead === "mark" && !c.some((w) => w === "done" || w === "off" || w === "as")) && !c.some((w) => QUESTION.has(w)) && (!ASKS.has(c[0]!) || plain(c, DID)) && c.some((w) => DID.has(w) || (w.endsWith("ed") && /^(?:i|we|i've|ive|just|already)$/.test(c[0]!))) && (named(c) || plain(c, DID));
    // "The dentist is at five now", "rent is due Friday".
    if (act === "change" && !outside && !looks && !ASKS.has(c[0]!) && named(c) && c.some((w) => TIMES.test(w) || w === "due")) return true;
    return c.some((verb, i) => {
      if (c.slice(0, i).some((w) => QUESTION.has(w))) return false;
      const at = c.findIndex((w, k) => k > i + 1 && TO.has(w)), passive = PASSIVE.test(verb), what = passive ? c.slice(0, i) : c.slice(i + 1, at < 0 ? undefined : at), rest = c.slice(i + 1);
      if (act === "end" ? verb === "take" && rest.includes("off") : verb === "put" && (rest[0] === "off" || rest.at(-1) === "off" || what.includes("off"))) return named(what) || (what.length > 1 && plain(what));
      if (act === "end") return ENDS.has(verb) && (named(what) || (what.length > 0 && plain(what)));
      if (verb === "remind") return named(what) || (rest[0] === "me" && plain(what));
      if (MOVES.has(verb)) return named(what) || (plain(what) && (ALONE.has(verb) || what.some((w) => !TO.has(w))));
      if (!CHANGES.has(verb)) return false;
      if (named(what) || (WITH.has(verb) && named(rest))) return true;
      return plain(what) && (what.some((w) => THINGS.has(w)) || (TO_A_TIME.has(verb) && what.some((w) => /^(?:it|that|this)$/.test(w)) && (what.some((w) => TIMES.test(w) && !/^(?:long|short)er$/.test(w)) || (at > 0 && c.slice(at + 1).some((w) => TIMES.test(w))))));
    });
  });
}
/** "Unlink my calendar", "stop reading my calendar". */
export const heAsksToUnlink = (said: string): boolean => clauses(said).some((c) => c.includes("calendar") && c.some((w) => /^(?:unlink|disconnect|remove|delete|stop|forget|unsubscribe)$/.test(w)));

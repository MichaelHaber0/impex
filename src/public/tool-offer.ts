// Which tools one public-chat model call is offered (E-355). The public assistant has 24 tools once mail is on, and some
// free tool-capable models refuse a request with more than 16 ("maximum 16 tools"), so every answer that needed one of
// them failed and fell to the next model (or to nothing). The registry still holds every tool: only the list sent to the
// model is cut, to what the message is about. A tool the model was not offered cannot be called (the registry's own
// run is untouched, but the model never sees its name).
import type { ToolSpec } from "../models/types.ts";

/** The most tools one request carries. The smallest limit measured on the free models (E-355). */
export const MAX_OFFERED_TOOLS = 16;

const MAIL_WORDS = /\b(e-?mails?|inbox|mailbox|unread|spam|drafts?|attachments?|forward(?:ed|ing)?|reply|replies|replied|cc|bcc|subject line|follow[- ]?up|sent mail|my mail|send (?:it|this|that|the (?:mail|draft))|approve)\b/i;

/** Tools a mail question still needs next to the mail tools (a lookup, a note, a reminder). */
const WITH_MAIL = ["web_search", "read_page", "remember", "set_reminder"];
/** Mail tools that read or start a draft, kept in an ordinary turn so "what is in my inbox" works without the word "email". */
const MAIL_GLANCE = ["email_list", "email_search", "email_read", "email_compose"];

/** A short answer to something IMPEX just asked or drafted ("yes, send it", "make it shorter"): it carries no topic of its own. */
const ELLIPTICAL = /^\s*(?:yes|yep|yeah|ok|okay|sure|no|nope|cancel|stop|send|go ahead|do it|approve|approved|looks good|change|edit|make it|shorter|longer|add|remove|also|and)\b/i;

/**
 * True when this message is about the user's mail: it says so itself, or it is a short reply ("yes, send it") to a
 * conversation whose last few messages were about mail. A new, complete request ("calculate 18% of 84") is judged by
 * its own words only, so a mail exchange earlier never takes its tools away.
 */
export function aboutMail(text: string, recent: readonly string[] = []): boolean {
  if (MAIL_WORDS.test(text)) return true;
  return text.length <= 60 && ELLIPTICAL.test(text) && recent.slice(-4).some((t) => MAIL_WORDS.test(t));
}

/**
 * At most `max` of `all`, in their own order. At or under the limit nothing is cut. Over it, a mail turn keeps every
 * mail tool and a few general ones; any other turn keeps every general tool and the four mail tools that read or start
 * a draft. Never more than `max`, whatever tools are added later: what does not fit is dropped from the end.
 */
export function offerTools(all: readonly ToolSpec[], text: string, recent: readonly string[] = [], max = MAX_OFFERED_TOOLS): ToolSpec[] {
  if (all.length <= max) return [...all];
  const isMail = (s: ToolSpec) => s.name.startsWith("email_");
  const mail = aboutMail(text, recent);
  const keep = (s: ToolSpec) => mail ? isMail(s) || WITH_MAIL.includes(s.name) : !isMail(s) || MAIL_GLANCE.includes(s.name);
  return all.filter(keep).slice(0, max);
}

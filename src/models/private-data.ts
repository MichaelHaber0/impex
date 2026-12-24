// Private business data (S-02): Michael's mail, contacts and customer records never go to a model provider whose
// free terms let it train on what it is sent or have people read it (`keepsDataPrivate` in free-providers.ts).
// Where such data is, is decided by code, never by a model: a tool marks its result (`privateOutput`), the mark is
// kept on the message in the saved conversation and on a compaction summary, and a task that has read such data
// holds it for every model call it makes, its sub-agents and checks included. The router enforces it. Files a private
// task wrote are in private-files.ts.
import { AsyncLocalStorage } from "node:async_hooks";
import type { ChatMessage } from "./types.ts";

interface Scope {
  held: boolean;
}

const scope = new AsyncLocalStorage<Scope>();

/**
 * Runs a task in its own scope. A task started inside another (a sub-agent, deep code) shares the outer one: data
 * one of them reads reaches the other through its objective or its result, so what one holds, both hold.
 */
export function inTaskScope<T>(holds: boolean, run: () => T): T {
  const outer = scope.getStore();
  if (outer) {
    if (holds) outer.held = true;
    return run();
  }
  return scope.run({ held: holds }, run);
}

/** The running task has read private data: from now on all of its model calls carry it. */
export function holdPrivate(): void {
  const s = scope.getStore();
  if (s) s.held = true;
}

/** Whether the running task (if any) holds private data. */
export function taskHoldsPrivate(): boolean {
  return scope.getStore()?.held === true;
}

/** Whether a model request carries private data: by its own flag, by the mark on any of its messages, or by its task. */
export function carriesPrivate(req: { privateData?: boolean; messages: readonly ChatMessage[] }): boolean {
  return req.privateData === true || taskHoldsPrivate() || req.messages.some((m) => m.privateData === true);
}

// ---- what Michael says himself, and his own pages in a browser (E-93, ADR-0373) --------------------------------------

const CONFIDENTIAL = String.raw`(?:(?:strictly|completely|highly|very|super|top)\s+)?(?:confidential|private|secret|sensitive|between us|between you and me|off the record)`;
/** The phrase ends there: "this is private: ..." says so, "this is private beach land" does not. */
const ENDS = String.raw`(?=\s*(?:[.:;,!)\n–—-]|$|and\b|so\b|but\b|please\b|because\b))`;
const SAYS_SO = new RegExp([
  String.raw`\b(?:this|that|it|the following|what follows)(?: (?:e-?mail|message|note|document|file|information|info|conversation|chat|text))?(?:['’]s| is| stays?| must stay| has to stay)\s+${CONFIDENTIAL}${ENDS}`,
  String.raw`\bkeep (?:this|it|that|these|them|everything)\s+${CONFIDENTIAL}${ENDS}`,
  String.raw`\b(?:do not|don['’]?t|never)\s+(?:share|tell|show|repeat|forward|mention)(?: (?:this|it|that|these|them))?(?: (?:with|to))? (?:anyone|anybody|others|a soul|people)\b`,
  String.raw`(?:^|[\n.!?,]\s*)(?:strictly |private and |private & )?(?:confidential|between us|between you and me|off the record|in confidence)\s*[:,–—-]`,
].join("|"), "i");
const SOCIAL_SECURITY = /(?<![\d-])(?!000|666|9)\d{3}-(?!00)\d{2}-(?!0000)\d{4}(?![\d-])/;
const PASSWORD = /\b(?:password|passcode|passphrase)\s*(?:is\s*:?|:|=)\s*(?=\S*[\d!@#$%^&*?_+=-])\S{4,}|\b(?:pin(?: code)?|cvv2?|cvc|security code)\s*(?:is\s*:?|:|=)\s*\d{3,8}\b/i;

/** A payment card: the length and first digits of a real scheme, and the check digit (Luhn). */
function hasCardNumber(text: string): boolean {
  for (const m of text.matchAll(/(?<![\d.-])\d(?:[ -]?\d){12,18}(?![\d-])/g)) {
    const d = m[0].replace(/\D/g, "");
    if (!/^(?:4(?:\d{12}|\d{15}|\d{18})|5[1-5]\d{14}|2[2-7]\d{14}|3[47]\d{13}|3[068]\d{12}|35\d{14}|6(?:011|5\d\d|4[4-9]\d)\d{12})$/.test(d)) continue;
    const sum = [...d].reverse().reduce((t, c, i) => { const n = Number(c) * (i % 2 ? 2 : 1); return t + (n > 9 ? n - 9 : n); }, 0);
    if (sum % 10 === 0) return true;
  }
  return false;
}

/** An IBAN, by its own check digits (mod 97). */
function hasIban(text: string): boolean {
  for (const m of text.matchAll(/\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?\b/g)) {
    const s = m[0].replace(/ /g, "");
    if (s.length < 15 || s.length > 34) continue;
    let rest = 0;
    for (const c of s.slice(4) + s.slice(0, 4)) rest = Number(`${rest}${/\d/.test(c) ? c : c.charCodeAt(0) - 55}`) % 97;
    if (rest === 1) return true;
  }
  return false;
}

/**
 * Whether his own message is private: he says so, or it holds a number that only a private matter has (a payment card or
 * IBAN whose check digits are right, a US social security number, a password or PIN). Anything else he types is an ordinary
 * request: a guess at what is delicate would either miss it or take away most free models for nothing.
 */
export function saysPrivate(text: string): boolean {
  return SAYS_SO.test(text) || SOCIAL_SECURITY.test(text) || PASSWORD.test(text) || hasCardNumber(text) || hasIban(text);
}

/** Sites (or parts of one) that show a person his own mail, calendar, files, chats, customers or money, once signed in. */
const OWN_PAGES: readonly string[] = [
  "mail.google.com", "calendar.google.com", "contacts.google.com", "drive.google.com", "docs.google.com", "keep.google.com", "photos.google.com", "chat.google.com",
  "messages.google.com", "voice.google.com", "myaccount.google.com", "pay.google.com", "ads.google.com", "analytics.google.com", "business.google.com",
  "outlook.live.com", "outlook.office.com", "outlook.office365.com", "outlook.cloud.microsoft", "teams.microsoft.com", "teams.live.com", "onedrive.live.com", "sharepoint.com", "account.microsoft.com",
  "mail.yahoo.com", "mail.aol.com", "mail.proton.me", "mail.zoho.com", "app.fastmail.com", "icloud.com", "dropbox.com/home", "app.box.com",
  "web.whatsapp.com", "business.whatsapp.com", "web.telegram.org", "app.slack.com", "messenger.com", "facebook.com/messages", "business.facebook.com", "instagram.com/direct", "linkedin.com/messaging", "discord.com/channels", "x.com/messages",
  "notion.so", "app.notion.com", "airtable.com/app*", "app.asana.com", "trello.com/b", "app.clickup.com",
  "dashboard.stripe.com", "paypal.com/myaccount", "paypal.com/mep", "account.venmo.com", "cash.app/account", "wise.com/home", "app.mercury.com", "app.brex.com", "app.ramp.com", "dashboard.plaid.com",
  "secure.chase.com", "secure.bankofamerica.com", "secure.wellsfargo.com", "online.citi.com", "capitalone.com/accounts", "myaccounts.capitalone.com", "global.americanexpress.com", "client.schwab.com", "digital.fidelity.com",
  "app.hubspot.com", "lightning.force.com", "my.salesforce.com", "app.attio.com", "app.close.com", "app.intercom.com", "admin.shopify.com", "squareup.com/dashboard", "app.squareup.com",
  "qbo.intuit.com", "turbotax.intuit.com", "go.xero.com", "my.freshbooks.com", "app.gusto.com", "app.calendly.com", "calendly.com/app", "app.docusign.com", "sellercentral.amazon.com",
];

/** Sites he connected to IMPEX by signing in to them in its browser: what they show there is his too. */
const connectedSites = new Set<string>();
export function keepSitePrivate(url: string): void {
  try { connectedSites.add(new URL(url).hostname.toLowerCase().replace(/^www\./, "")); } catch { /* not an address */ }
}

/**
 * Whether a browser's result shows a page of his own (his mail, calendar, files, chats, customers, bank): by the address the
 * browser itself reports ("Page URL: ..."), on exactly these sites or a subdomain of one.
 */
export function privatePage(text: string): boolean {
  for (const m of text.matchAll(/^[ \t>*-]*Page URL:[ \t]*(\S+)/gim)) {
    try {
      const u = new URL(m[1]!);
      const host = u.hostname.toLowerCase(), at = `${u.pathname.toLowerCase()}/`;
      if ([...OWN_PAGES, ...connectedSites].some((p) => {
        const slash = p.indexOf("/");
        const site = slash < 0 ? p : p.slice(0, slash), part = slash < 0 ? "/" : p.endsWith("*") ? p.slice(slash, -1) : `${p.slice(slash)}/`;
        return (host === site || host.endsWith(`.${site}`)) && at.startsWith(part);
      })) return true;
    } catch { /* not an address */ }
  }
  return false;
}

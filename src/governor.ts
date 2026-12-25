// Governor: decides whether an action may run. READ.md §7.
// - read_only: runs.
// - reversible: runs when granted (e.g. IMPEX's own memory tools); otherwise asks.
// - consequential (sends, deletes, payments): always asks, even if "granted".
// - Tainted task (third-party web/MCP text has been read): grants are suspended, and tools may ask
//   for risky inputs (askWhenTainted). Injected text must not act on Michael's behalf.
// "ask" becomes a deny when the interface has no way to ask (one-shot mode, HTTP API).
// Autonomy (IMPEX_AUTONOMY, ADR-0014) is Michael's explicit setting on top of this:
// - ask (default): the rules above.
// - auto: nothing asks until the task has read third-party text; from then on the rules above apply.
// - full: nothing asks (ADR-0099). After third-party text, plain code refuses the few dangerous actions he did not ask for.
import { anotherWay, controlsOf, namesSafewordFile, notHisOwn, offered, refusalAfterOutsideText, RISKY_CONTROL, unaskedWord } from "./governor-refusals.ts";
import { inventedRecipient, misspelledRecipient, type KnownAddresses, type PeopleBook } from "./governor-recipients.ts";
import { heForbids, wordsHeAllows } from "./shared/forbids.ts";
import type { Risk, Tool } from "./tools/registry.ts";

/** `why`: what speaks against the step, in words for him: with full access a refusal becomes a question that says it (ADR-0404). */
export type Verdict = { decision: "allow" } | { decision: "ask" | "deny"; reason: string; why?: string };
export const AUTONOMY_LEVELS = ["ask", "auto", "full"] as const;
export type Autonomy = (typeof AUTONOMY_LEVELS)[number];

type Checkable = Pick<Tool<any>, "name" | "risk" | "riskFor" | "askWhenTainted" | "mustAsk" | "guardsMoney" | "interaction" | "contained" | "draftOnly" | "newOwnDocument" | "carriesOutsideText" | "preAuthorized" | "keepsText" | "marksGuesses">;

// ADR-0087: what the user asked for is not asked about again. Reading third-party text (a page, a mail) taints the task,
// and a tainted task used to ask before every click. Now a call that is the user's own request goes through on auto/full:
// everything it carries came from his words, and a UI control it names is not a sending or destroying one he did not mention.
// Text the page wrote and the model copied into a call (a typed secret, a link, a command) still asks.
const CONTROL_KEYS = new Set(["button", "modifiers", "key", "keys", "action", "direction", "space", "kind", "nth", "type", "mode", "timeout", "time", "level", "index", "doubleclick", "submit", "slowly", "fullpage", "depth", "boxes", "wait", "accept"]);
const REF_LIKE = /^(f\d+)?e\d+$/;
export { RISKY_CONTROL };

const squash = (s: string) => s.toLowerCase().replace(/[\s"'`]+/g, " ").trim();
const hostOf = (raw: string): { host: string; plain: boolean } | undefined => {
  try {
    const u = new URL(raw);
    if ((u.protocol !== "https:" && u.protocol !== "http:") || u.username || u.password) return undefined;
    return { host: u.hostname.toLowerCase().replace(/^www\./, ""), plain: !u.search && !u.hash && u.pathname.length <= 80 };
  } catch {
    return undefined;
  }
};
const registrable = (host: string): string => {
  const p = host.split(".");
  const n = p.length >= 3 && p.at(-1)!.length === 2 && ["co", "com", "org", "net", "gov", "edu", "ac"].includes(p.at(-2)!) ? 3 : 2;
  return p.slice(-n).join(".");
};
const wordIn = (word: string, text: string) => new RegExp(`(^|[^a-z0-9])${word.replace(/[^a-z0-9]/g, "")}([^a-z0-9]|$)`).test(text);

function addressIsUsers(raw: string, words: string, trusted: readonly string[]): boolean {
  const bare = squash(raw).replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
  if (bare && words.includes(bare)) return true;
  const u = hostOf(raw);
  if (!u) return false;
  if (trusted.some((h) => u.host === h || u.host.endsWith(`.${h}`)) && u.plain) return true;
  const name = registrable(u.host).split(".")[0]!;
  return u.plain && name.length >= 4 && wordIn(name, words);
}

/** True when this call is the user's own request even though the task has read untrusted text. */
export function callIsUsersOwn(tool: Pick<Tool<any>, "interaction">, input: unknown, userText: string): boolean {
  const words = squash(userText);
  const asks = wordsHeAllows(userText); // "don't delete anything" asks for no deletion (E-1745)
  const ui = tool.interaction;
  // Review 2026-12-02: a call proves nothing about Michael's words by carrying no text. Outside UI tools, numbers, refs,
  // control words and empty inputs are not his request (mouse x/y, keyboard {ENTER}, a no-argument upload were
  // allowed after reading an injected mail); at least one value must be his own words. And his words are matched as
  // whole words: "mail" is not in "read my emails".
  let carried = false;
  const labels = controlsOf(tool, input);
  const inWords = (s: string) => {
    const t = squash(s);
    if (!t) return false;
    const i = words.indexOf(t);
    for (let at = i; at >= 0; at = words.indexOf(t, at + 1)) {
      const before = at === 0 ? "" : words[at - 1]!;
      const after = words[at + t.length] ?? "";
      if (!/[a-z0-9]/.test(before) && !/[a-z0-9]/.test(after)) return !heForbids(userText, s);
    }
    return false;
  };
  const walk = (v: unknown, key: string): boolean => {
    if (v === null || v === undefined || typeof v === "boolean" || typeof v === "number") return true; // never counts as carried words
    if (Array.isArray(v)) return v.every((x) => walk(x, key));
    if (typeof v === "object") return Object.entries(v as Record<string, unknown>).every(([k, x]) => walk(x, k));
    if (typeof v !== "string") return false;
    const text = v.trim();
    if (!text) return true;
    const k = key.toLowerCase();
    if (ui && (REF_LIKE.test(text) || offered(k, text, labels) || ui.offers?.(input as never, k))) return true;
    if (ui && CONTROL_KEYS.has(k) && text.length <= 24) return true;
    if (ui?.descriptive.some((d) => d.toLowerCase() === k)) {
      const risky = [...text.matchAll(RISKY_CONTROL)].map((m) => m[1]!.toLowerCase().replace(/\s+/g, " "));
      carried = true;
      return risky.every((w) => new RegExp(`\\b${w}\\b`).test(asks));
    }
    if (/^https?:\/\//i.test(text)) { carried = true; return addressIsUsers(text, words, ui?.trustedHosts ?? []); }
    carried = true;
    return inWords(text);
  };
  if (ui && notHisOwn(input, userText)) return false;
  // A UI control is judged by the name the page gives it too: a bare ref, or "account" that resolves to "Delete account". One without a name asks.
  const labelsOk = labels !== undefined && labels.every((label) => label.trim() !== "") && !unaskedWord(labels, asks);
  return walk(input, "") && labelsOk && (Boolean(ui) || carried);
}

export function checkTool(
  tool: Checkable,
  grants: ReadonlySet<string> = new Set(),
  ctx: {
    input?: unknown; tainted?: boolean; knownUrls?: ReadonlySet<string>; shownLinks?: ReadonlySet<string>; autonomy?: Autonomy; userText?: string; standing?: boolean;
    /** What else counts as his words for whom he means: the message this one answers, and the offer he said yes to. */
    said?: readonly string[];
    /** The addresses this task can trace (E-256): given, a recipient outside them is refused at every autonomy level. */
    knownAddresses?: KnownAddresses;
    /** His own addresses and saved contacts (E-131): "me" and a name he wrote bind to them. */
    people?: PeopleBook;
  } = {},
): Verdict {
  let risk: Risk = tool.risk;
  try {
    if (tool.riskFor && ctx.input !== undefined) risk = tool.riskFor(ctx.input);
  } catch {
    risk = "consequential";
  }
  // What is kept of his safeword is opened by no tool, at no level and on nobody's word (ADR-0404).
  if (ctx.input !== undefined && namesSafewordFile(ctx.input)) {
    return { decision: "deny", reason: `Refused: ${tool.name} was not run, because it names a file of Michael's safeword. No tool opens those files, whoever asks; the word itself is in none of them. If he asked for it, tell him that, and go on without them.` };
  }
  // E-256 (ADR-0280): an address nobody gave is not a question for Michael and no grant, consent or autonomy level covers
  // it: the call is refused and the model is told which addresses the task does know. One read off his picture is one (E-1487).
  if (ctx.knownAddresses && ctx.input !== undefined) {
    const invented = inventedRecipient(tool, ctx.input, risk, ctx.knownAddresses, ctx.people);
    if (invented) return invented.decision === "deny" ? { ...invented, why: "an address in it stands neither in your words nor in your contacts nor in anything I read for this, so I may have made it up." } : invented;
  }
  const full = ctx.autonomy === "full";
  if (!full && ctx.tainted && ctx.input !== undefined && tool.askWhenTainted?.(ctx.input, { knownUrls: ctx.knownUrls ?? new Set(), ...(ctx.shownLinks ? { shownLinks: ctx.shownLinks } : {}) })) {
    return { decision: "ask", reason: `${tool.name} would send data to a place chosen after reading untrusted content, so it needs explicit approval.` };
  }
  // The tool itself says this call needs Michael's yes (work IMPEX would give itself, ADR-0086): no autonomy level skips it.
  if (ctx.input !== undefined && tool.mustAsk) {
    let why: string | undefined;
    let money = false;
    try { why = tool.mustAsk(ctx.input); money = tool.guardsMoney?.(ctx.input) === true; } catch { why = `${tool.name} could not be checked, so it needs explicit approval.`; }
    if (why) return { decision: "ask", reason: why, ...(money ? { why } : {}) };
  }
  // ADR-0093: effects that stay inside a sandboxed workspace change nothing outside it, so they never ask.
  if (tool.contained && risk === "reversible") return { decision: "allow" };
  // E-1010: a draft in his own mailbox sends nothing; on auto it is not a question, tainted or not (ask still asks).
  if (tool.draftOnly && ctx.autonomy === "auto") return { decision: "allow" };
  // E-1284: a new document in IMPEX's own workspace, on auto. A doubt (the check throws) still asks.
  if (risk === "reversible" && ctx.autonomy === "auto" && ctx.input !== undefined && tool.newOwnDocument) {
    let own = false;
    try { own = tool.newOwnDocument(ctx.input) === true; } catch { own = false; }
    if (own) return { decision: "allow" };
  }
  // E-1298: a few plain words to one fixed service, on auto after outside text. Only words that text cannot have put there
  // leave; anything else, and any doubt (the check throws), is refused and the model picks plain words. Never a question.
  if (risk === "reversible" && ctx.autonomy === "auto" && ctx.tainted && ctx.input !== undefined && tool.carriesOutsideText) {
    let why: string | undefined;
    try { why = tool.carriesOutsideText(ctx.input); } catch { why = "its words could not be checked."; }
    return why === undefined ? { decision: "allow" } : { decision: "deny", reason: `Not run: this task has read outside text, and ${why}` };
  }
  // His written, revocable consent covers this tool (ADR-0181): no question until the task has read outside text.
  if (!ctx.tainted) {
    let consented = false;
    try { consented = tool.preAuthorized?.() === true; } catch { consented = false; }
    if (consented) return { decision: "allow" };
  }
  // A standing authorization (ADR-0244) covers this call: the caller already matched mission, scope, limits, end time and, after
  // outside text, that it is a repair's edit inside its product's folder (src/authz/gate.ts).
  if (ctx.standing === true && risk !== "read_only") return { decision: "allow" };
  // A name he spelled differently is IMPEX's guess, and who gets a message is not settled by a guess (E-1535): asked once.
  if (risk === "consequential" && !tool.draftOnly && ctx.input !== undefined && ctx.userText !== undefined) {
    const guess = misspelledRecipient(ctx.input, ctx.userText, ctx.said ?? [], ctx.people);
    if (guess) return { decision: "ask", reason: guess };
  }
  // E-1754: a click on something nobody can name is no question he could answer. The model can look first, and then it is judged by its name.
  const unseen = ctx.tainted && (ctx.autonomy === "auto" || full) && ctx.input !== undefined && controlsOf(tool, ctx.input) === undefined;
  const look: Verdict = { decision: "deny", reason: `Not run: this task read outside text, and the newest page seen does not say what ${tool.name} would press. Take ${tool.interaction?.look ?? "browser_snapshot"}, then use the ref it shows for the control (like e12), not a selector or a place on the screen, and in a list the words it shows for the choice. This is not a question to Michael.` };
  const other = ctx.tainted ? anotherWay(tool, ctx.input, ctx.userText ?? "", ctx.autonomy !== "auto" && !full) : undefined;
  if (other) return { decision: "deny", reason: `Not run: this task read outside text, and ${other} This is not a question to Michael.` };
  // Full access: never a question. What his own words ask for runs; after outside text a few things are refused.
  if (full && ctx.tainted) {
    const knownUrls = ctx.knownUrls ?? new Set<string>();
    if (ctx.userText !== undefined && ctx.input !== undefined && callIsUsersOwn(tool, ctx.input, ctx.userText)) return { decision: "allow" };
    const why = ctx.input !== undefined && tool.askWhenTainted?.(ctx.input, { knownUrls, ...(ctx.shownLinks ? { shownLinks: ctx.shownLinks } : {}) })
      ? "it would send data to a place chosen after reading outside text"
      : refusalAfterOutsideText(tool, ctx.input, risk, ctx.userText ?? "", knownUrls, ctx.people);
    if (!why) return unseen ? look : { decision: "allow" };
    return { decision: "deny", reason: `Refused: ${tool.name} was not run because this task read outside text and ${why}, which Michael did not ask for. This is not a question to him and do not retry it. Finish the rest, then say what you left out; it runs if his own message asks for it.`, why: `I read outside text for this (a web page, a mail or the like), and ${why}, which your own message does not ask for.` };
  }
  if (risk === "read_only") return { decision: "allow" };
  if (unseen) return look;
  // The user's own words, not the page's: nothing here came from untrusted text (ADR-0087).
  if (ctx.tainted && (ctx.autonomy === "auto" || ctx.autonomy === "full") && ctx.userText !== undefined && ctx.input !== undefined && callIsUsersOwn(tool, ctx.input, ctx.userText)) return { decision: "allow" };
  if ((ctx.autonomy === "auto" || full) && !ctx.tainted) return { decision: "allow" };
  if (risk === "reversible" && grants.has(tool.name) && !ctx.tainted) return { decision: "allow" };
  const reason = ctx.tainted && risk === "reversible"
    ? `${tool.name} changes stored data after untrusted content was read in this task, so it needs explicit approval.`
    : `${tool.name} is a ${risk} action and needs explicit approval.`;
  return { decision: "ask", reason };
}

// Functional tests of a built page or app (ADR-0246): a flow is a list of steps a person would do (open, click, type,
// choose, press a key) and what they should then see. Run in the real browser with real mouse and keyboard events, so
// "the add button works" is shown, not claimed. Targets are plain words (a button's text, a field's label) or a CSS
// selector; a flow stops at its first failed step and keeps a screenshot of that moment.
import { z } from "zod";
import type { Box, PageSession, Viewport } from "./runner.ts";
import { DEFAULT_VIEWPORTS } from "./runner.ts";

const target = z.string().min(1).max(200).describe("Visible text of a button or link, a field's label or placeholder, or a CSS selector starting with # . or [ (or css:...).");
export const stepSchema = z.discriminatedUnion("do", [
  z.object({ do: z.literal("goto"), path: z.string().max(300).describe("A path in the site, such as /about.html or #/settings.") }).strict(),
  z.object({ do: z.literal("click"), target }).strict(),
  z.object({ do: z.literal("type"), target, text: z.string().max(2000), submit: z.boolean().optional().describe("Press Enter afterwards.") }).strict(),
  z.object({ do: z.literal("select"), target, option: z.string().max(200) }).strict(),
  z.object({ do: z.literal("check"), target, on: z.boolean().optional() }).strict(),
  z.object({ do: z.literal("press"), key: z.enum(["Enter", "Tab", "Escape", "ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Space", "Backspace"]) }).strict(),
  z.object({ do: z.literal("wait"), ms: z.number().int().min(0).max(5000).optional(), until: target.optional() }).strict(),
  z.object({
    do: z.literal("expect"),
    text: z.string().min(1).max(300).optional().describe("This text is visible on the page."),
    absent: z.string().min(1).max(300).optional().describe("This text is not on the page."),
    selector: z.string().max(200).optional(), count: z.number().int().min(0).max(1000).optional().describe("With selector: exactly this many match."),
    url: z.string().min(1).max(300).optional().describe("The address contains this."), title: z.string().min(1).max(200).optional(),
    value: z.object({ target, equals: z.string().max(500) }).strict().optional().describe("A field holds exactly this."),
    sent: z.literal(true).optional().describe("The form just filled in was really sent."),
  }).strict(),
  z.object({ do: z.literal("reload") }).strict(),
]);
export const flowSchema = z.object({
  name: z.string().min(1).max(60),
  viewport: z.enum(["mobile", "tablet", "desktop", "wide"]).optional(),
  steps: z.array(stepSchema).min(1).max(40),
}).strict();
export type Step = z.infer<typeof stepSchema>;
export type Flow = z.infer<typeof flowSchema>;

export interface StepResult { index: number; do: string; ok: boolean; detail: string }
export interface FlowResult { name: string; viewport: string; ok: boolean; steps: StepResult[]; errors: string[]; failShot?: Buffer;
  /** Why it failed, when that may speak against the flow and not against the site. */
  fault?: Fault;
  /** How often it tried to send a form. */
  tries: number;
  /** Paths of the pages whose form this flow filled in, really sent, and then looked at the result of (E-1394). */
  sent: string[];
  /** Those of `sent` that a script on the page answered: the flow saw what it expected, where the message went is not known. */
  answered: string[];
  /** Forms it filled in and tried to send that did not go, and why. `unproven`: a script did something with it, and no step says that this was right. */
  unsent: Array<{ page: string; why: string; unproven?: true; /** The first new words the page showed. */ shows?: string }>;
}

/**
 * What a flow, and not the site, may be to blame for: "missing" = it looks for a control or a page the site does not have,
 * "hidden" = the control is there and not shown at this width, "words" = it expects words after a form that the browser
 * really sent away.
 */
export type Fault = "missing" | "hidden" | "words";
class FlowFault extends Error { readonly fault: Fault; constructor(fault: Fault, message: string) { super(message); this.fault = fault; } }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// In the page: find an element by words or selector. kind: click | field | any.
const FIND = String.raw`(kind, t) => {
  const vis = (e) => { const r = e.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return false; for (let n = e; n && n.nodeType === 1; n = n.parentElement) { const s = getComputedStyle(n); if (s.display === 'none' || s.visibility === 'hidden') return false; } return true; };
  const low = (s) => (s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const want = low(t.replace(/^(text|label|css):/i, ''));
  // A name that is there twice means the one in the form being filled in, not a link in the menu (E-1394).
  const form = window.__impexTarget && window.__impexTarget.isConnected && window.__impexTarget.form;
  const nearFirst = (list) => form ? [...list.filter((e) => e.form === form), ...list.filter((e) => e.form !== form)] : list;
  if (/^css:/i.test(t) || /^[#.\[]/.test(t)) {
    try { const list = Array.from(document.querySelectorAll(t.replace(/^css:/i, ''))).filter(vis); if (list.length) return list[0]; } catch (e) {}
  }
  // No name fits: a selector that starts with a tag ('textarea', 'input[name="email"]') is taken too (E-1299).
  const bySelector = (among) => { if (!/^(?:input|textarea|select|button|a)(?:$|[\[.#:])/i.test(t)) return null; try { return among.find((e) => e.matches(t)) || null; } catch (e) { return null; } };
  const nameOf = (e) => low(e.getAttribute('aria-label') || e.innerText || e.value || e.getAttribute('title') || e.getAttribute('alt') || '');
  if (kind === 'field') {
    const fields = nearFirst(Array.from(document.querySelectorAll('input:not([type=hidden]),textarea,select,[contenteditable=true]')).filter(vis));
    const byLabel = (e) => { const ls = e.labels ? Array.from(e.labels).map((l) => low(l.innerText)) : []; const aria = low(e.getAttribute('aria-label')); const lb = e.getAttribute('aria-labelledby'); const lt = lb ? low(lb.split(/\s+/).map((i) => (document.getElementById(i) || {}).innerText || '').join(' ')) : ''; return [...ls, aria, lt, low(e.getAttribute('placeholder')), low(e.getAttribute('name')), low(e.id)]; };
    return fields.find((e) => byLabel(e).some((x) => x === want)) || fields.find((e) => byLabel(e).some((x) => x && x.includes(want))) || bySelector(fields) || null;
  }
  const clickable = nearFirst(Array.from(document.querySelectorAll('a[href],button,[role=button],[role=link],[role=tab],[role=menuitem],summary,input[type=submit],input[type=button],label,[onclick]')).filter(vis));
  return clickable.find((e) => nameOf(e) === want) || clickable.find((e) => nameOf(e).includes(want)) || bySelector(clickable) || null;
}`;

/**
 * What the page really has, said with a target that was not found (E-1299): on the owner's PC the model guessed a button's
 * name eight times, at 80 seconds a check, because the refusal never said which names exist.
 */
async function notHere(p: PageSession, kind: "click" | "field", wanted: string, said: string): Promise<Error> {
  const r = await p.evaluate<{ at: string; names: string[]; more: number; hidden: boolean; width: number }>(`(() => {
    const vis = (e) => { const r = e.getBoundingClientRect(); return r.width >= 1 && r.height >= 1 && getComputedStyle(e).visibility !== 'hidden'; };
    const say = (s) => (s || '').toString().replace(/\\s+/g, ' ').trim().slice(0, 50);
    const q = (s) => Array.from(document.querySelectorAll(s)).filter(vis);
    const els = ${kind === "field"}
      ? q('input:not([type=hidden]):not([type=submit]):not([type=button]),textarea,select').map((e) => say((e.labels && e.labels[0] && e.labels[0].innerText) || e.getAttribute('aria-label') || e.getAttribute('placeholder') || e.name || e.id))
      : [...q('form button,form input[type=submit]'), ...q('button,[role=button],input[type=submit],input[type=button]'), ...q('main a[href]'), ...q('a[href]')].map((e) => say(e.innerText || e.getAttribute('aria-label') || e.value));
    const names = [...new Set(els.filter(Boolean))];
    const want = say(${JSON.stringify(wanted)}).toLowerCase();
    const hidden = Array.from(document.querySelectorAll('button,a[href],[role=button],input,textarea,select')).some((e) => !vis(e) && [e.textContent, e.getAttribute('aria-label'), e.labels && e.labels[0] && e.labels[0].textContent].some((x) => say(x).toLowerCase() === want));
    return { at: location.pathname + location.hash, names: names.slice(0, 12), more: Math.max(0, names.length - 12), hidden, width: innerWidth };
  })()`).catch(() => undefined);
  if (!r) return new Error(said);
  const what = kind === "field" ? "fields" : "buttons and links";
  // The menu button of a phone, looked for at desktop width: the control is there, the flow runs at the wrong width.
  const why = r.hidden ? ` It is on the page but hidden at this width (${r.width}px)${r.width > 700 ? ': if it is the menu button of small screens, give this flow viewport: "mobile"' : ""}.` : "";
  const text = said + why + (r.names.length ? ` The ${what} on ${r.at} are: ${r.names.map((n) => `"${n}"`).join(", ")}${r.more ? ` and ${r.more} more` : ""}.` : ` ${r.at} has no visible ${what}.`);
  return new FlowFault(r.hidden ? "hidden" : "missing", text);
}

async function locate(p: PageSession, kind: "click" | "field", t: string): Promise<{ x: number; y: number; covered: boolean; name: string; nav: boolean; sends: boolean } | undefined> {
  return await p.evaluate<{ x: number; y: number; covered: boolean; name: string; nav: boolean; sends: boolean } | undefined>(`(() => { const find = ${FIND}; const el = find(${JSON.stringify(kind)}, ${JSON.stringify(t)}); if (!el) return undefined; el.scrollIntoView({ block: 'center', inline: 'center' }); const r = el.getBoundingClientRect(); const x = r.left + r.width / 2, y = r.top + r.height / 2; const hit = document.elementFromPoint(x, y); window.__impexTarget = el; const a = el.closest && el.closest('a[href]'); const tg = a ? String(a.getAttribute('target') || '').toLowerCase() : ''; const nav = a ? (!/^(#|javascript:|mailto:|tel:)/i.test(String(a.getAttribute('href') || '').trim()) && !a.hasAttribute('download') && (tg === '' || tg === '_self')) : (!!el.form && ((el.tagName === 'BUTTON' && el.type === 'submit') || (el.tagName === 'INPUT' && (el.type === 'submit' || el.type === 'image')))); const real = (e) => (e.tagName === 'BUTTON' && e.type === 'submit') || (e.tagName === 'INPUT' && (e.type === 'submit' || e.type === 'image')); const sends = !!el.form && /^(BUTTON|INPUT)$/.test(el.tagName) && (real(el) || (el.type === 'button' && !Array.from(el.form.elements).some(real))); return { x, y, nav, sends, covered: !!hit && hit !== el && !el.contains(hit) && !hit.contains(el), name: (el.innerText || el.getAttribute('aria-label') || el.value || el.tagName).toString().replace(/\\s+/g, ' ').trim().slice(0, 40) }; })()`);
}

/**
 * After a step that may have opened another page (E-1040): wait for that page to load, then give in-page changes a moment.
 * The browser reports "the page asked to navigate" a moment after the click returns, and how long that moment is depends on
 * the computer; where the target is a link or a submit button a navigation is expected, so wait for that report (bounded: a
 * script may have cancelled it) instead of assuming none came.
 */
async function quiet(p: PageSession, mark: number, expectNav = false): Promise<void> {
  if (expectNav) { const until = Date.now() + 1500; while (p.navMark() === mark && Date.now() < until) await sleep(25); }
  if (!await p.settle(mark)) throw new Error("The page this step opened did not finish loading in time.");
  await sleep(120);
}

/**
 * What a flow did with forms (E-1394). Two things show that a form works, and both come from the browser, never from how the
 * words sound: it carried the form away itself (a submission no script cancelled, form.submit(), a mail address), or an
 * expect step of the flow holds now and did not hold just before sending. A script that cancelled the sending and changed
 * something else on the page proves nothing: "Your message was not sent" is a change too. And a form with a mail address or an
 * outside service as its address, whose sending a script cancelled without any request of its own, lost the message, also
 * when the page then says thank you (E-1397).
 */
interface Forms { filled: boolean; tries: number; /** The last try to send a form. */ last?: Attempt | undefined; /** The steps after the one that runs now. */ next: Step[]; /** Expect steps after a reload that held before anything was filled in. */ atOpen: Set<Step>; /** How many message boxes the page had opened before the last step that did something: what those since then said was read by a visitor (E-1399). */ boxes: number }
interface Attempt { page: string; before: string; from: number; wentOut: number; refusals: number; scriptCalls: number; boxes: number; /** The form's own address, when that is a mail address or another site. */ away?: string; /** Expect steps that held already before sending. */ held: Set<Step>; reloaded?: true; sent?: "browser" | "words" }
type Outcome = { sent: true } | { sent: false; why: string; unproven?: true; shows?: string };
// The words on a button made with <input> are read by a visitor like any others.
const PAGE_TEXT = "((document.body ? document.body.innerText : '') + Array.from(document.querySelectorAll('input[type=submit],input[type=button]')).filter((e) => e.offsetParent).map((e) => '\\n' + e.value).join(''))";
const pageNow = (p: PageSession) => p.evaluate<{ page: string; text: string }>(`({ page: location.pathname, text: ${PAGE_TEXT} })`);

/** Those of the expect steps, up to the next thing the flow does, that hold on the page as it is now. */
async function holding(p: PageSession, steps: Step[]): Promise<Set<Step>> {
  const out = new Set<Step>();
  for (const s of steps) if (s.do === "expect" && checksPage(s) && !(await misses(p, s)).length) out.add(s);
  return out;
}
const looksOnly = (s: Step) => s.do === "expect" || s.do === "wait" || s.do === "reload";

/** What stands in the text fields of the form about to be sent; nothing where it asks who is writing: such a message has to reach somebody. */
const ENTERED = `(() => { const t = window.__impexTarget, f = (t && t.isConnected && t.form) || (document.activeElement && document.activeElement.form); const all = f ? Array.from(f.elements) : [];
  window.__impexEntered = all.some((e) => e.type === 'email' || e.type === 'tel' || e.tagName === 'TEXTAREA') ? [] : all.filter((e) => e.type === 'text' || e.type === 'search').map((e) => [e, e.value.trim()]).filter((x) => x[1].length > 2); })()`;
/** A list a page keeps itself (E-2063): what was entered now stands in new words on the page, and its field is empty again. An error leaves the entry in the field. */
async function tookIn(p: PageSession, fresh: string[]): Promise<boolean> {
  const taken = await p.evaluate<string[]>("(window.__impexEntered || []).filter((x) => !x[0].isConnected || x[0].value === '').map((x) => x[1])").catch(() => []);
  return taken.some((v) => fresh.some((l) => l.includes(v)));
}

/** Just before a step that sends a form: remember what the page shows. */
async function sending(p: PageSession, forms: Forms): Promise<void> {
  forms.tries++;
  const now = await pageNow(p), end = forms.next.findIndex((s) => !looksOnly(s));
  const away = await p.evaluate<string>("(() => { const t = window.__impexTarget, f = (t && t.isConnected && t.form) || (document.activeElement && document.activeElement.form); return (f && f.getAttribute('action')) || ''; })()").catch(() => "");
  await p.evaluate(ENTERED).catch(() => undefined);
  forms.last = { page: now.page, before: now.text, ...(/^\s*(?:mailto:|(?:https?:)?\/\/)/i.test(away) ? { away: away.trim().split("?")[0]!.slice(0, 80) } : {}), scriptCalls: p.scriptCalls, from: p.submissions.length, wentOut: p.wentOut, refusals: p.refusals, boxes: p.boxes.length, held: await holding(p, end < 0 ? forms.next : forms.next.slice(0, end)) };
}

/** Whether the browser itself carried the form away. */
async function carried(p: PageSession, a: Attempt): Promise<boolean> {
  if (a.sent === "browser") return true;
  const made = p.submissions.slice(a.from);
  // Whether a script cancelled it is told a moment later; a page that was left at once never tells, and was not cancelled.
  for (let n = 0; n < 20 && made.some((s) => s.prevented === undefined); n++) await sleep(25);
  if (p.wentOut === a.wentOut && !made.some((s) => s.prevented !== true)) return false;
  a.sent = "browser"; return true;
}
/** A form that should go to a mail address or another site and did not, while no script sent anything itself: stopped on its submit or already on the button's click. */
const lost = (p: PageSession, a: Attempt) => a.away !== undefined && !a.sent && p.scriptCalls === a.scriptCalls;
/** Whether what the page shows may count as the form's answer. */
const mayAnswer = (p: PageSession, a: Attempt) => !refused(p, a) && !lost(p, a);
const refused = (p: PageSession, a: Attempt) => p.submissions.length === a.from && p.refusals > a.refusals;

async function outcome(p: PageSession, a: Attempt): Promise<Outcome> {
  if (a.sent || await carried(p, a)) return { sent: true };
  if (refused(p, a)) {
    const invalid = await p.evaluate<string[]>(`(() => { const t = window.__impexTarget, form = t && t.form; if (!form) return []; return Array.from(form.elements).filter((e) => e.willValidate && !e.checkValidity()).slice(0, 5).map((e) => '"' + ((e.labels && e.labels[0] && e.labels[0].innerText) || e.getAttribute('aria-label') || e.placeholder || e.name || e.id || e.tagName).replace(/\\s+/g, ' ').trim().slice(0, 50) + '" (' + e.validationMessage + (e.offsetParent === null ? ' This field is not visible, so nobody can fill it in.' : '') + ')'); })()`).catch(() => []);
    return { sent: false, why: `the browser refused it because of ${invalid.length ? `these fields: ${invalid.join(", ")}` : "a field that is empty or wrong"}` };
  }
  const by = p.submissions.length > a.from ? "a script on the page cancelled the sending (preventDefault)" : "the browser sent nothing";
  const lines = (t: string) => t.split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const had = new Set(lines(a.before)), now = await pageNow(p).catch(() => undefined);
  const fresh = [...p.boxes.slice(a.boxes).map((b) => b.text).filter(Boolean), ...(now ? lines(now.text).filter((l) => !had.has(l)) : [])];
  if (!fresh.length) return { sent: false, why: `${by} and the page shows nothing new, so a visitor cannot tell that anything was sent` };
  const shows = fresh.join(" / ").slice(0, 200);
  if (lost(p, a)) return { sent: false, why: `${by}; the page then shows "${shows}", but nothing was sent to ${a.away}, so the visitor's message is lost` };
  if (!a.away && await tookIn(p, fresh)) return { sent: true };
  return { sent: false, unproven: true, why: `${by} and the page then shows "${shows}"`, shows: fresh[0]!.slice(0, 120) };
}
export const UNPROVEN = "If that is what a visitor should read after sending, expect those words with { do: \"expect\", text } right after the step that sends. If it is an error, repair the form.";

/** What message boxes said, in one line. */
const boxWords = (list: readonly Box[]): string => list.slice(0, 3).map((b) => (b.kind === "alert" ? `a message box said "${b.text}"` : `a box asked "${b.text}" and was answered ${b.typed !== undefined ? `"${b.typed}"` : "OK"}`)).join("; ") + (list.length > 3 ? `; and ${list.length - 3} more` : "");

const checksPage = (s: Extract<Step, { do: "expect" }>) => s.text !== undefined || s.absent !== undefined || s.url !== undefined || s.title !== undefined || s.selector !== undefined || s.value !== undefined;
/** What of an expect step does not hold on the page now. A `text` also holds when a message box opened since `boxes` said it; "absent" is about the page alone ("Delete Buy milk?" names what is then gone). */
async function misses(p: PageSession, s: Extract<Step, { do: "expect" }>, boxes = p.boxes.length): Promise<string[]> {
  const bad: string[] = [], said = p.boxes.slice(boxes);
  const page = await p.evaluate<{ text: string; url: string; title: string }>(`({ text: ${PAGE_TEXT}, url: location.href, title: document.title })`);
  const low = (x: string) => x.replace(/\s+/g, " ").trim().toLowerCase();
  if (s.text !== undefined && ![page.text, ...said.map((b) => b.text)].some((t) => low(t).includes(low(s.text!)))) bad.push(`the text "${s.text}" is not on the page${said.length ? ` and no message box said it (${boxWords(said)})` : ""}`);
  if (s.absent !== undefined && low(page.text).includes(low(s.absent))) bad.push(`the text "${s.absent}" is still on the page`);
  if (s.url !== undefined && !page.url.includes(s.url)) bad.push(`the address ${page.url.replace(/^https?:\/\/[^/]+/, "")} does not contain "${s.url}"`);
  if (s.title !== undefined && !low(page.title).includes(low(s.title))) bad.push(`the title "${page.title}" does not contain "${s.title}"`);
  if (s.selector !== undefined) {
    const n = await p.evaluate<number>(`(() => { try { return Array.from(document.querySelectorAll(${JSON.stringify(s.selector)})).filter((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; }).length; } catch (e) { return -1; } })()`);
    if (n < 0) bad.push(`"${s.selector}" is not a valid selector`);
    else if (s.count !== undefined ? n !== s.count : n === 0) bad.push(s.count !== undefined ? `${n} elements match ${s.selector}, expected ${s.count}` : `nothing visible matches ${s.selector}`);
  }
  if (s.value) {
    const v = await p.evaluate<string | null>(`(() => { const el = (${FIND})('field', ${JSON.stringify(s.value.target)}); return el ? String(el.value ?? el.innerText) : null; })()`);
    if (v === null) bad.push(`no field "${s.value.target}"`); else if (v !== s.value.equals) bad.push(`the field "${s.value.target}" holds "${v.slice(0, 60)}", expected "${s.value.equals}"`);
  }
  return bad;
}

const KEY: Record<string, { code: string; vk: number; text?: string }> = {
  Enter: { code: "Enter", vk: 13, text: "\r" }, Tab: { code: "Tab", vk: 9 }, Escape: { code: "Escape", vk: 27 }, ArrowDown: { code: "ArrowDown", vk: 40 }, ArrowUp: { code: "ArrowUp", vk: 38 },
  ArrowLeft: { code: "ArrowLeft", vk: 37 }, ArrowRight: { code: "ArrowRight", vk: 39 }, Space: { code: "Space", vk: 32, text: " " }, Backspace: { code: "Backspace", vk: 8 },
};

async function press(p: PageSession, key: string): Promise<void> {
  const k = KEY[key]!;
  await p.cdp.send("Input.dispatchKeyEvent", { type: "keyDown", key: key === "Space" ? " " : key, code: k.code, windowsVirtualKeyCode: k.vk, ...(k.text ? { text: k.text } : {}) });
  await p.cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key: key === "Space" ? " " : key, code: k.code, windowsVirtualKeyCode: k.vk });
}

async function click(p: PageSession, x: number, y: number): Promise<void> {
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await p.cdp.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: type === "mouseMoved" ? 0 : 1 });
}

// Fields whose value is set, not typed letter by letter: the browser shows a picker there.
const PICKED: Record<string, string> = { date: "2030-01-15", time: "12:00", "datetime-local": "2030-01-15T12:00", month: "2030-01", week: "2030-W03", color: "#336699", range: "5" };

async function runStep(p: PageSession, base: string, s: Step, forms: Forms): Promise<string> {
  const mark = p.navMark();
  switch (s.do) {
    case "goto": {
      const url = /^https?:/i.test(s.path) ? s.path : base + (s.path.startsWith("/") || s.path.startsWith("#") ? "" : "/") + s.path;
      let same = false; try { same = new URL(url).origin === new URL(base).origin; } catch { /* not an address */ }
      if (!same) throw new Error("A flow may only open pages of the site under test.");
      const r = await p.navigate(url);
      if (r.error && !r.status) throw new Error(r.error);
      if (r.status >= 400) throw new FlowFault("missing", `The page answered ${r.status}.`);
      return `Opened ${s.path} (${r.status || 200}).`;
    }
    case "reload": { await p.reload(); return "Reloaded."; }
    case "click": {
      const at = await locate(p, "click", s.target);
      if (!at) throw await notHere(p, "click", s.target, `No visible control named "${s.target}".`);
      if (at.covered) throw new Error(`Something covers "${at.name}" (an overlay or a layout bug): a visitor could not click it.`);
      if (at.sends && forms.filled) await sending(p, forms);
      await click(p, at.x, at.y); await quiet(p, mark, at.nav);
      return `Clicked "${at.name}".`;
    }
    case "type": {
      const at = await locate(p, "field", s.target);
      if (!at) throw await notHere(p, "field", s.target, `No visible field named "${s.target}" (its label, placeholder or name).`);
      if (at.covered) throw new Error(`Something covers the field "${s.target}".`);
      const picked = await p.evaluate<{ type: string; ok: boolean } | null>(`(() => { const el = window.__impexTarget; if (el.tagName !== 'INPUT' || !${JSON.stringify(Object.keys(PICKED))}.includes(el.type)) return null; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(el, ${JSON.stringify(s.text)}); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return { type: el.type, ok: el.value !== '' || ${s.text === ""} }; })()`);
      if (picked) {
        if (!picked.ok) throw new Error(`The field "${s.target}" is a ${picked.type} field and does not take "${s.text.slice(0, 40)}": write it like ${PICKED[picked.type]}.`);
        return `Set "${s.target}" to ${s.text}.`;
      }
      await click(p, at.x, at.y);
      await p.evaluate(`(() => { const el = window.__impexTarget; el.focus(); if (el.select) el.select(); return true; })()`);
      if (s.text === "") await press(p, "Backspace"); else await p.cdp.send("Input.insertText", { text: s.text });
      const inForm = s.submit ? await p.evaluate<boolean>("!!(window.__impexTarget && window.__impexTarget.form)").catch(() => false) : false;
      if (inForm) await sending(p, forms);
      if (s.submit) await press(p, "Enter");
      await quiet(p, mark, inForm);
      return `Typed ${s.text.length} characters into "${s.target}"${s.submit ? " and pressed Enter" : ""}.`;
    }
    case "select": {
      const ok = await p.evaluate<string>(`(() => { const find = ${FIND}; const el = find('field', ${JSON.stringify(s.target)}); if (!el || el.tagName !== 'SELECT') return 'No list named "' + ${JSON.stringify(s.target)} + '".'; const want = ${JSON.stringify(s.option.toLowerCase())}; const o = Array.from(el.options).find((o) => o.text.trim().toLowerCase() === want || o.value.toLowerCase() === want) || Array.from(el.options).find((o) => o.text.toLowerCase().includes(want)); if (!o) return 'No option "' + ${JSON.stringify(s.option)} + '". The options are: ' + Array.from(el.options).slice(0, 12).map((x) => '"' + x.text.trim().slice(0, 50) + '"').join(', ') + '.'; el.value = o.value; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return ''; })()`);
      if (ok) throw ok.startsWith("No list") ? await notHere(p, "field", s.target, ok) : new FlowFault("missing", ok);
      await quiet(p, mark); return `Chose "${s.option}" in "${s.target}".`;
    }
    case "check": {
      const at = await locate(p, "field", s.target) ?? await locate(p, "click", s.target);
      if (!at) throw await notHere(p, "field", s.target, `No checkbox named "${s.target}".`);
      const now = await p.evaluate<boolean>(`!!(window.__impexTarget && (window.__impexTarget.checked || (window.__impexTarget.control && window.__impexTarget.control.checked)))`);
      if (now !== (s.on ?? true)) { await click(p, at.x, at.y); await quiet(p, mark, at.nav); }
      return `${s.on === false ? "Unchecked" : "Checked"} "${s.target}".`;
    }
    case "press": {
      const inForm = s.key === "Enter" ? await p.evaluate<boolean>("!!(document.activeElement && document.activeElement.form)").catch(() => false) : false;
      if (inForm && forms.filled) await sending(p, forms);
      await press(p, s.key); await quiet(p, mark, inForm); return `Pressed ${s.key}.`;
    }
    case "wait": {
      if (s.until) {
        const until = Date.now() + (s.ms ?? 3000);
        while (Date.now() < until) { const f = await p.evaluate<boolean>(`!!(${FIND})('click', ${JSON.stringify(s.until)}) || !!(${FIND})('field', ${JSON.stringify(s.until)})`); if (f) return `"${s.until}" appeared.`; await sleep(100); }
        throw new Error(`"${s.until}" never appeared.`);
      }
      await sleep(s.ms ?? 300); return `Waited ${s.ms ?? 300} ms.`;
    }
    case "expect": {
      if (!checksPage(s) && !s.sent) throw new Error("An expect step must check something: text, absent, selector, url, title, value or sent.");
      if (s.sent) {
        const a = forms.last;
        if (!a) throw new Error("No form was filled in and sent just before this step: type into its fields, click its button, then expect sent.");
        const until = Date.now() + 4000; // a script may take a moment to answer
        while (!a.sent && !await carried(p, a)) {
          if (checksPage(s) && !a.held.has(s) && mayAnswer(p, a) && !(await misses(p, s, forms.boxes)).length) break; // its own words show it
          if (Date.now() > until) { const o = await outcome(p, a); if (!o.sent) throw new Error(o.unproven ? `Not proven that the form was sent: ${o.why}. ${UNPROVEN}` : `The form was not sent: ${o.why}.`); }
          await sleep(150);
        }
        if (!checksPage(s)) return "The form was sent.";
      }
      let bad = await misses(p, s, forms.boxes);
      // The model once wrote a script that said "Thank you" and swallowed the message, because nothing told it this (E-1397).
      // After a reload it is no answer of the form that is missing, but something the page should have kept.
      if (bad.length && forms.last?.away && !forms.last.reloaded && await carried(p, forms.last)) throw new FlowFault("words", `Expected: ${bad.join("; ")}. The form itself works: the browser sent it to ${forms.last.away}. Such a form shows nothing on this page afterwards, so end the flow with { do: "expect", sent: true } and change nothing on the form (a script that says thank you would only hide whether it was sent).`);
      // A note such as "Added: Bread" fades after some seconds, and a script may answer late: look again before calling it broken (E-2067).
      for (const until = Date.now() + 6000; bad.length && Date.now() < until;) { await sleep(200); bad = await misses(p, s, forms.boxes); }
      if (bad.length) throw new Error(`Expected: ${bad.join("; ")}.`);
      return "As expected.";
    }
  }
}

/** Run one flow from the site's home page. */
export async function runFlow(p: PageSession, base: string, flow: Flow, viewports = DEFAULT_VIEWPORTS): Promise<FlowResult> {
  const vp: Viewport = viewports.find((v) => v.name === (flow.viewport ?? "desktop")) ?? viewports[0]!;
  const result: FlowResult = { name: flow.name, viewport: vp.name, ok: true, steps: [], errors: [], tries: 0, sent: [], answered: [], unsent: [] };
  await p.emulate(vp);
  const start = flow.steps[0]?.do === "goto" ? undefined : await p.navigate(base + "/");
  if (start && (start.error || start.status >= 400)) { result.ok = false; result.steps.push({ index: 0, do: "start", ok: false, detail: start.error ?? `The home page answered ${start.status}.` }); return result; }
  const forms: Forms = { filled: false, tries: 0, next: [], atOpen: new Set(), boxes: 0 };
  const done = async (a: Attempt): Promise<void> => { const o = await outcome(p, a); if (!o.sent) result.unsent.push({ page: a.page, why: o.why, ...(o.unproven ? { unproven: true as const } : {}), ...(o.shows ? { shows: o.shows } : {}) }); };
  for (let i = 0; i < flow.steps.length; i++) {
    const s = flow.steps[i]!, before = forms.last;
    forms.next = flow.steps.slice(i + 1);
    // The next thing is done: a form that has not gone by now did not go.
    if (!looksOnly(s) && before) { await done(before); forms.last = undefined; }
    const fills = s.do === "type" || s.do === "select" || s.do === "check", reload = forms.next.findIndex((x) => x.do === "reload");
    try {
      // What a reload shows later is news only if the page did not show it before anything was filled in.
      if (fills && !forms.filled && reload >= 0) forms.atOpen = await holding(p, forms.next.slice(reload + 1));
      const boxes = p.boxes.length;
      if (s.do !== "expect" && s.do !== "wait") forms.boxes = boxes;
      const detail = await runStep(p, base, s, forms), said = p.boxes.slice(boxes);
      result.steps.push({ index: i + 1, do: s.do, ok: true, detail: said.length ? `${detail.replace(/\.$/, "")}: ${boxWords(said)}.` : detail });
      if (s.do === "goto" || s.do === "reload") forms.filled = false;
      if (fills) forms.filled = true;
      const a = forms.last;
      if (a && s.do === "reload") { await carried(p, a); a.reloaded = true; }
      // Tested means sent, and then looked at.
      if (a && s.do === "expect") {
        if (!a.sent && !await carried(p, a) && mayAnswer(p, a) && checksPage(s) && !(a.reloaded ? forms.atOpen : a.held).has(s)) a.sent = "words";
        if (a.sent && !result.sent.includes(a.page)) { result.sent.push(a.page); if (a.sent === "words") result.answered.push(a.page); }
      }
    }
    catch (e) {
      result.ok = false;
      if (e instanceof FlowFault) result.fault = e.fault;
      result.steps.push({ index: i + 1, do: s.do, ok: false, detail: (e as Error).message.slice(0, 900) });
      result.failShot = await p.screenshot().catch(() => undefined) as Buffer | undefined;
      break;
    }
  }
  // Also when the flow ended because the form's answer was not the expected one: what became of the form is known either way.
  if (forms.last && (result.ok || result.steps.at(-1)?.do === "expect")) await done(forms.last);
  result.errors = [...p.capture.errors];
  result.tries = forms.tries;
  return result;
}

/** Whether a flow fills in something on that page, as far as its steps say. */
export function fillsOn(flow: Flow, page: string): boolean {
  if (!flow.steps.some((s) => s.do === "type" || s.do === "select" || s.do === "check")) return false;
  const gotos = flow.steps.filter((s): s is Extract<Step, { do: "goto" }> => s.do === "goto").map((s) => s.path.toLowerCase());
  if (!gotos.length) return true; // starts where the site opens
  const base = page.toLowerCase().replace(/\.html?$/, "");
  return gotos.some((g) => g === "/" || g === "" || g.replace(/^[/#]+/, "").replace(/\.html?$/, "").replace(/^\/+/, "") === base || g.includes(base) || (base === "index" && /^[/#]*$/.test(g)));
}
/** Whether a flow is written to fill in and submit a form of that page and then expect something. Whether the form really went is `FlowResult.sent`. */
export function exercisesForm(flow: Flow, page: string): boolean {
  const steps = flow.steps;
  const fill = steps.findIndex((s) => s.do === "type" || s.do === "select" || s.do === "check");
  const submit = steps.findIndex((s, i) => i >= fill && ((s.do === "type" && s.submit === true) || (s.do === "click" && i > fill) || (s.do === "press" && s.key === "Enter")));
  return fill >= 0 && submit >= 0 && steps.slice(submit + 1).some((s) => s.do === "expect") && fillsOn(flow, page);
}

/** A flow as a model sends it: a name may be missing or too long. */
export const givenFlow = flowSchema.extend({ name: z.string().max(400).optional().describe("Short; the same name at the next check replaces this flow.") });
/** The name of a flow that has none: what it does, so that it stays the same from check to check. */
export function namedFlow(f: z.infer<typeof givenFlow>): Flow {
  const does = f.steps.filter((s) => s.do !== "wait" && s.do !== "expect");
  const told = (does.some((s) => s.do !== "goto" && s.do !== "reload") ? does : f.steps).map((s) => {
    const about = s.do === "goto" ? s.path : s.do === "press" ? s.key : s.do === "expect" ? s.text ?? s.absent ?? s.url ?? s.title ?? s.selector : "target" in s ? s.target : undefined;
    return about ? `${s.do} ${about}` : s.do;
  });
  return { ...f, name: (f.name?.replace(/\s+/g, " ").trim() || told.join(", ")).slice(0, 60).trim() };
}

const isFill = (s: Step): s is Extract<Step, { do: "type" | "select" | "check" }> => s.do === "type" || s.do === "select" || s.do === "check";
/** A field's name without its spelling: "E-mail address", input[name="email"] and "Email" are one field. */
const fieldName = (t: string): string => t.replace(/^(?:css|label|text):/i, "").replace(/^(?:input|textarea|select)?\[[\w-]+[*^$~|]?=["']?([^"'\]]*)["']?\]$/i, "$1").replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2").toLowerCase().replace(/e-?mail/g, "email").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const FIELD_KINDS = [/\bemail\b/, /\b(?:phone|tel|telephone|mobile|cell)\b/, /\bname\b/, /\b(?:message|comments?|enquiry|inquiry|questions?|notes?)\b/];
const sameField = (a: string, b: string): boolean => {
  const x = fieldName(a), y = fieldName(b), [short, long] = x.length < y.length ? [x, y] : [y, x];
  return (short !== "" && ` ${long} `.includes(` ${short} `)) || FIELD_KINDS.some((k) => k.test(x) && k.test(y));
};
/** Words on a button that write to somebody, as a contact form does, and those that send whatever was filled in. "Subscribe", "Add to cart" and "Book a table" do something of their own. */
const WRITES = /\b(?:enquir\w*|inquir\w*|contact\w*|message|ask|touch|anfrage\w*|kontakt\w*|contatt\w*)(?!\p{L})/iu;
const SENDS = /\b(?:send|submit|request|env[ií][ae]\w*|envoyer|envoi|senden|absenden|abschicken|invia\w*|verzend\w*|verstuur\w*|versturen|wy[sś]lij|skicka)(?!\p{L})/iu;
const SAYS_NOTHING = /^(?:your|this|that|form|page|here|with|please|button|html|index)$/;
const shareWord = (a: string, b: string): boolean => {
  const words = (t: string) => (fieldName(t).match(/\p{L}{4,}/gu) ?? []).filter((w) => !SAYS_NOTHING.test(w)).map((w) => w.slice(0, 5));
  const have = new Set(words(b));
  return words(a).some((w) => have.has(w));
};
/**
 * Whether a flow that looked for something the site does not have was about the form `own` fills in, and only had a name of it
 * wrong (E-1400): it had sent nothing yet, it names a field of that form or writes to somebody, and what it could not find lies on
 * the way to that form (`page`: its file and title) or is a field or the button that would have sent it. Whatever else it looks
 * for, a cart or a search box, is missing on the site, however well the form works.
 */
export function misnames(flow: Flow, r: FlowResult, own: Flow, page: string): boolean {
  const at = (r.steps.find((s) => !s.ok)?.index ?? 0) - 1, step = flow.steps[at], fills = flow.steps.filter(isFill);
  if (r.tries || !step || !fills.length) return false;
  // An address or a click before anything is filled in was to lead to the form.
  const lead = step.do === "goto" ? step.path : step.do === "click" && !flow.steps.slice(0, at).some(isFill) ? step.target : undefined;
  if (lead !== undefined && !WRITES.test(lead) && !shareWord(lead, page)) return false;
  const sends = flow.steps.slice(lead === undefined ? at : at + 1).find((s) => s.do === "click" || (s.do === "type" && s.submit === true) || (s.do === "press" && s.key === "Enter"));
  const itsField = own.steps.filter(isFill).some((f) => fills.some((s) => sameField(s.target, f.target)));
  if (sends?.do !== "click") return itsField;
  const button = own.steps.findLast((s) => s.do === "click");
  return WRITES.test(sends.target) || (itsField && (SENDS.test(sends.target) || (button?.do === "click" && shareWord(sends.target, button.target))));
}

const plain = (t: string) => t.replace(/\s+/g, " ").trim().toLowerCase();
/** Two flows of the same name are the same test, whatever is in them. */
export const sameName = (a: Flow, b: Flow): boolean => plain(a.name) === plain(b.name);
/** What a step does, in the same words however it is written; undefined for one that only looks. */
function doing(s: Step): string | undefined {
  if (looksOnly(s)) return s.do === "reload" ? "reload" : undefined;
  if (s.do === "goto") return `goto ${plain(s.path).replace(/^\/+/, "").replace(/(?:^|\/)index\.html?$/, "").replace(/\.html?$/, "")}`;
  return plain(JSON.stringify(Object.entries(s).sort(([x], [y]) => (x < y ? -1 : 1))));
}
/**
 * Whether flow `a` does all that `b` does, in the same order and at the same width (or `anyWidth`), and looks at something
 * afterwards: it may then take the place of `b`. A flow that only opens pages and looks is replaced under its own name
 * alone: what it expects is all there is of it.
 */
export function covers(a: Flow, b: Flow, anyWidth = false): boolean {
  if (!anyWidth && (a.viewport ?? "desktop") !== (b.viewport ?? "desktop")) return false;
  const wanted = b.steps.flatMap((s) => doing(s) ?? []);
  if (!wanted.some((d) => !/^(?:goto |reload$)/.test(d))) return false;
  let at = 0, last = -1;
  a.steps.forEach((s, i) => { if (at < wanted.length && doing(s) === wanted[at]) { at++; last = i; } });
  return at === wanted.length && a.steps.slice(last + 1).some((s) => s.do === "expect");
}

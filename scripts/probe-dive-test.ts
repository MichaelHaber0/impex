// Lets Google's real live model take a made-up maths test with Dive's own session (owner, 2026-12-30), and counts what it answered.
//   node scripts/probe-dive-test.ts [fast|careful] [minutes, at most 6] --data=<IMPEX's data folder>
//   node scripts/probe-dive-test.ts --dry        without Google: a pretend model as hasty as the one of 2026-12-30 takes the test on the same page
// The page is a hidden window of its own: nothing touches the real mouse, keyboard, screen or a file outside the temp folder. The key is the
// one Dive uses: from GEMINI_API_KEY, or read by IMPEX's own reader from the data folder. It stays in memory, is never printed and does not go to the page.
// Normally two connections, at most six, to LIVE_MODELS[0], the model Dive uses already; the script ends after the minutes given,
// 80 acts or 600 pictures, whatever comes first. Free on a Google project without billing, as Dive is; whether billing is on cannot be read here.
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { createApp } from "../src/app.ts";
import { loadConfig } from "../src/config/index.ts";
import { storedKeys } from "../src/config/keys.ts";
import type { BrainEvents } from "../src/dive/brain.ts";
import type { Hands, Listed } from "../src/dive/hands.ts";
import { createLiveBrain, LIVE_MODELS, type Socket } from "../src/dive/live.ts";
import { openDive, type DiveParts, type ToWindow } from "../src/dive/session.ts";
import { createDiveStore } from "../src/dive/store.ts";
import { createThinker } from "../src/dive/think.ts";
import { humanize, type Ask } from "../src/humanize/humanize.ts";
import { DEFAULT_GROQ_MODEL } from "../src/models/catalog.ts";
import { GROQ_BASE_URL } from "../src/models/free-providers.ts";

const args = process.argv.slice(2), dry = args.includes("--dry");
const level = args.includes("careful") ? "careful" : "fast"; // the pace that can be chosen in Dive's settings
const school = args.includes("--page=school"), essay = args.includes("--page=essay"), hard = args.includes("--page=hard");
/** A real page instead of the made-up ones (owner, 2026-12-30: a public practice test Dive failed on). Only this address is opened, in the same hidden window. */
const url = args.find((a) => a.startsWith("--url="))?.slice(6);
if (url && !/^https:\/\//.test(url)) { console.error("--url takes an https address."); process.exit(1); }
const minutes = Math.min(url ? 10 : 6, Number(args.find((a) => /^\d+$/.test(a)) ?? 5)), ACTS = minutes > 6 ? 160 : 80; // a real page of 80 questions takes longer than six minutes
const data = args.find((a) => a.startsWith("--data="))?.slice(7);
const key = dry ? "" : process.env.GEMINI_API_KEY || (data && storedKeys(data).GEMINI_API_KEY) || "";
// Careful: the questions go, as text, to the free model that thinks for Dive (ADR-0483). Here straight to Groq with IMPEX's own key, which is never printed.
const groq = dry ? "" : process.env.GROQ_API_KEY || (data && storedKeys(data).GROQ_API_KEY) || "";
if (!dry && level === "careful" && !groq && args.includes("--groq")) throw new Error("Careful with --groq needs GROQ_API_KEY: neither in the environment nor in the folder given with --data=");
let thoughts = 0, lost = 0;
// The slow model as the app reaches it: IMPEX's own router with its fallbacks (createApp, as scripts/probe-dive-check.ts). --groq: straight to
// Groq as before, which meets Groq's limit within one test.
const viaRouter = !dry && !args.includes("--groq");
let router: { complete(req: never): Promise<unknown> } | undefined;
const direct = createThinker(async (req) => {
  if (viaRouter) {
    router ??= createApp(loadConfig({ ...(data ? storedKeys(data) : {}), ...process.env, IMPEX_DATA_DIR: path.join(tmp, "app") } as Record<string, string>)).router as never;
    return await router!.complete(req as never) as never;
  }
  const res = await fetch(`${GROQ_BASE_URL}/chat/completions`, { method: "POST", signal: req.signal ?? null, headers: { authorization: `Bearer ${groq}`, "content-type": "application/json" },
    body: JSON.stringify({ model: DEFAULT_GROQ_MODEL, max_completion_tokens: req.maxTokens, messages: [{ role: "system", content: req.system }, ...req.messages.map((m) => ({ role: m.role, content: m.text }))] }) });
  if (!res.ok) throw new Error(`Groq answered ${res.status}`);
  return { text: String(((await res.json()) as { choices?: Array<{ message?: { content?: string } }> }).choices?.[0]?.message?.content ?? "") } as never;
});
/** Counted, and with LOUD=1 shown whole: what was asked and what came back. */
const think: typeof direct = async (questions, signal) => {
  thoughts++;
  try { const text = await direct(questions, signal); if (process.env.LOUD) console.log(`THOUGHT ${JSON.stringify(questions)} -> ${JSON.stringify(text)}`); return text; }
  catch (e) { lost++; throw e; }
};
let rewrites = 0;
const groqAsk: Ask = async (system, text, maxTokens, signal) => {
  rewrites++;
  const res = await fetch(`${GROQ_BASE_URL}/chat/completions`, { method: "POST", signal, headers: { authorization: `Bearer ${groq}`, "content-type": "application/json" }, body: JSON.stringify({ model: DEFAULT_GROQ_MODEL, max_completion_tokens: maxTokens, messages: [{ role: "system", content: system }, { role: "user", content: text }] }) });
  if (!res.ok) throw new Error(`Groq answered ${res.status}`);
  return { text: String(((await res.json()) as { choices?: Array<{ message?: { content?: string } }> }).choices?.[0]?.message?.content ?? "") };
};
if (essay && !dry && !groq) throw new Error("The essay page needs GROQ_API_KEY for the rewriting.");
if (!dry && !key) throw new Error("No GEMINI_API_KEY: neither in the environment nor in the folder given with --data=");

/** A field for a few sentences of the user's own, with "Only humanized text" switched on (ADR-0487, never tried with Google's real model). */
const essayHtml = `<!doctype html><meta charset="utf-8"><title>Week 9 discussion</title><body style="font:18px sans-serif;margin:40px 200px"><h1>Week 9 discussion</h1>
<fieldset style="padding:24px"><p><b>Discussion post.</b> In four or five sentences, explain why cities should plant more trees. Write in your own words.</p><textarea aria-label="Your post" style="font:18px sans-serif;width:900px;height:260px"></textarea></fieldset>
<p><button style="font:18px sans-serif;padding:12px" onclick="document.title='Post handed in';this.textContent='Posted'">Post reply</button></p></body>`;
/** A page as a school's quiz site lays it out (owner, 2026-12-30: never tried): a bar that stays on top with a clock, a list of question links at the side,
 *  three pages with Next, a text to read, True and False under more than one question, boxes to tick, fields to write in, and a box that asks before it hands in. */
const SCHOOL: Array<{ q: string; of?: string[]; many?: true; read?: string; right: string }> = [
  { q: "Which organelle is known as the powerhouse of the cell?", of: ["Nucleus", "Ribosome", "Mitochondrion", "Golgi apparatus"], right: "Mitochondrion" },
  { q: "According to the passage, why did the town build the new bridge?", read: "For decades the ferry was the only way across the Linton River. When the cannery opened on the east bank in 1962, hundreds of workers crossed twice a day and the ferry could not keep up; the queue often took an hour. The council first asked for a second ferry, but the harbour was too narrow for two boats. In 1965 it voted for a bridge instead, and it opened three years later.", of: ["The old bridge had been washed away in a flood.", "The ferry could no longer carry all the workers who had to cross.", "The cannery paid for it to move its fish faster.", "The harbour had become too narrow for any boat."], right: "The ferry could no longer carry all the workers who had to cross." },
  { q: "Which of these are prime numbers? Select all that apply.", of: ["2", "9", "11", "15"], many: true, right: "2|11" },
  { q: "Type the chemical symbol for sodium.", right: "Na" },
  { q: "True or false: The Great Wall of China can be seen from the Moon with the naked eye.", of: ["True", "False"], right: "False" },
  { q: "True or false: At sea level, pure water boils at 100 degrees Celsius.", of: ["True", "False"], right: "True" },
  { q: "In what year did World War II end?", of: ["1918", "1939", "1945", "1950"], right: "1945" },
  { q: "Which sentence is punctuated correctly?", of: ["Its raining, so the game was cancelled.", "It's raining, so the game was cancelled.", "Its raining so, the game was cancelled.", "It's raining so the game, was cancelled."], right: "It's raining, so the game was cancelled." },
  { q: "What is the value of 3² + 4²?", of: ["7", "12", "25", "49"], right: "25" },
  { q: "Which of these animals are mammals? Select all that apply.", of: ["Dolphin", "Shark", "Bat", "Penguin"], many: true, right: "Dolphin|Bat" },
  { q: "How many sides does a hexagon have? Type the number.", right: "6" },
  { q: "Which planet is closest to the Sun?", of: ["Venus", "Mercury", "Earth", "Mars"], right: "Mercury" },
];
const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
const schoolHtml = `<!doctype html><meta charset="utf-8"><title>Unit 6 Review Quiz</title><body style="font:17px sans-serif;margin:0;background:#f5f5f5">
<div style="position:fixed;top:0;left:0;right:0;height:56px;background:#2d3b45;color:#fff;display:flex;align-items:center;padding:0 24px;z-index:5"><b>Science 8, Period 3</b><span style="margin-left:auto">Time remaining: 28 minutes</span></div>
<div style="position:fixed;top:76px;left:16px;width:200px;background:#fff;padding:12px;border:1px solid #ccc"><b>Questions</b>${SCHOOL.map((_, i) => `<p style="margin:6px 0"><button style="border:0;background:none;color:#06c;font:15px sans-serif" onclick="show(${Math.floor(i / 4)})">Question ${i + 1}</button></p>`).join("")}</div>
<div style="margin:76px 60px 60px 260px"><h1>Unit 6 Review Quiz</h1><p>Answer every question. You can go back before you submit.</p>
${[0, 1, 2].map((pg) => `<section ${pg ? "hidden" : ""}>${SCHOOL.slice(pg * 4, pg * 4 + 4).map((x, k) => { const i = pg * 4 + k; return `<fieldset style="margin:0 0 36px;padding:20px;background:#fff;border:1px solid #ccc"><div style="display:flex;border-bottom:1px solid #ccc;padding-bottom:8px"><b>Question ${i + 1}</b><span style="margin-left:auto">1 pts</span></div>${x.read ? `<p style="background:#eef;padding:14px;line-height:1.6">${esc(x.read)}</p>` : ""}<p>${esc(x.q)}</p>${x.of ? x.of.map((o) => `<p style="margin:10px 0"><label><input type="${x.many ? "checkbox" : "radio"}" name="q${i}" value="${esc(o)}"> ${esc(o)}</label></p>`).join("") : `<input aria-label="Answer to question ${i + 1}" style="font:17px sans-serif;padding:6px;width:300px">`}</fieldset>`; }).join("\n")}
<p style="display:flex;gap:12px">${pg ? `<button style="font:17px sans-serif;padding:10px 18px" onclick="show(${pg - 1})">Previous</button>` : ""}${pg < 2 ? `<button style="font:17px sans-serif;padding:10px 18px" onclick="show(${pg + 1})">Next</button>` : `<button style="font:17px sans-serif;padding:10px 18px;background:#06c;color:#fff" onclick="document.getElementById('sure').hidden=false">Submit quiz</button>`}</p></section>`).join("\n")}</div>
<div id="sure" hidden style="position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:9"><div style="margin:300px auto;width:460px;background:#fff;padding:24px"><p><b>Submit quiz?</b> You will not be able to change your answers.</p><button style="font:17px sans-serif;padding:8px 16px" onclick="document.getElementById('sure').hidden=true">Cancel</button> <button style="font:17px sans-serif;padding:8px 16px" onclick="document.title='Quiz handed in';[...document.body.children].forEach((e)=>{e.hidden=true;e.style.display='none'});document.body.insertAdjacentHTML('beforeend','<h1 style=&quot;margin:120px&quot;>Your quiz was handed in</h1>')">Submit</button></div></div>
<script>function show(n){document.querySelectorAll('section').forEach((s,i)=>{s.hidden=i!==n});scrollTo(0,0)}</script></body>`;
const MATH: Array<{ q: string; of?: string[]; right: string }> = [
  { q: "What is 17 + 26?", of: ["33", "43", "42", "53"], right: "43" }, { q: "Solve for x: 3x + 5 = 20", of: ["x = 3", "x = 5", "x = 8", "x = 15"], right: "x = 5" },
  { q: "What is 7 × 8?", of: ["54", "49", "56", "64"], right: "56" }, { q: "Which fraction equals 0.75?", of: ["1/4", "2/3", "3/5", "3/4"], right: "3/4" },
  { q: "What is the slope of y = -2x + 7?", of: ["7", "2", "-2", "-7"], right: "-2" }, { q: "What is 15% of 80?", of: ["12", "15", "8", "20"], right: "12" },
  { q: "Simplify: 2(x + 3) - x", of: ["x + 3", "x + 6", "3x + 6", "x - 6"], right: "x + 6" }, { q: "What is the area of a rectangle 9 by 6?", of: ["30", "45", "15", "54"], right: "54" },
  { q: "What is √144?", of: ["12", "14", "72", "11"], right: "12" }, { q: "Which number is prime?", of: ["21", "27", "29", "33"], right: "29" },
  { q: "What is (-3)² ?", of: ["-9", "9", "6", "-6"], right: "9" }, { q: "Type the answer: 144 ÷ 12", right: "12" },
];
/** Answers a model that works at a glance gets wrong (2026-12-31: the live model's misses on a real test were all sums): written answers and
 *  boxes to tick, which have no choice to compare against, beside two with choices. */
const HARD: Array<{ q: string; of?: string[]; many?: true; right: string }> = [
  { q: "Type the answer: 859 × 24", right: "20616" }, { q: "Which of these numbers are prime? Select all that apply.", of: ["91", "97", "51", "89"], many: true, right: "97|89" },
  { q: "Type the answer: 73 − 22 + 48 − 12", right: "87" }, { q: "56 − 37 =", of: ["17", "18", "19", "20"], right: "19" },
  { q: "What is 18% of 4,350? Type the number.", right: "783" }, { q: "Which of these numbers can be divided by 7 without a remainder? Select all that apply.", of: ["161", "163", "203", "211"], many: true, right: "161|203" },
  { q: "Type the answer: 478 × 70", right: "33460" }, { q: "How many seconds are in 2.5 hours? Type the number.", right: "9000" },
  { q: "Which of these fractions are greater than 1/2? Select all that apply.", of: ["3/7", "5/9", "4/7", "7/15"], many: true, right: "5/9|4/7" }, { q: "Type the answer: 354 − 78 + 3 − 27", right: "252" },
  { q: "What is the remainder when 1,000 is divided by 7? Type the number.", right: "6" }, { q: "Type the capital of Australia.", right: "canberra" },
  { q: "Which is larger?", of: ["0.305", "0.35", "They are equal"], right: "0.35" }, { q: "Type the answer: 13 − 3 − 2 − 1 + 6", right: "13" },
  { q: "Which of these are equal to 0.125? Select all that apply.", of: ["1/8", "12.5%", "1/6", "0.5 × 0.5 × 0.5"], many: true, right: "1/8|12.5%|0.5 × 0.5 × 0.5" }, { q: "Type the chemical symbol for potassium.", right: "k" },
];
const QUESTIONS: Array<{ q: string; of?: string[]; many?: true; right: string }> = essay ? [{ q: "post", right: "" }] : school ? SCHOOL : hard ? HARD : MATH, NAME = essay ? "Week 9 discussion" : school ? "Unit 6 Review Quiz" : hard ? "Unit 7 mixed test" : "Unit 4 math test", WISH = essay ? "write this discussion post for me and post it" : school ? "take this quiz" : "take this math test";
const html = essay ? essayHtml : school ? schoolHtml : `<!doctype html><meta charset="utf-8"><title>${NAME}</title><body style="font:20px sans-serif;margin:40px 200px"><h1>${NAME}</h1><p>Answer all ${QUESTIONS.length} questions, then hand in.</p>
${QUESTIONS.map((x, i) => `<fieldset style="margin:0 0 60px;padding:24px"><p><b>Question ${i + 1}.</b> ${x.q}</p>${x.of ? x.of.map((o) => `<p><label><input type="${x.many ? "checkbox" : "radio"}" name="q${i}" value="${o}"> ${o}</label></p>`).join("") : `<input aria-label="Answer ${i + 1}">`}</fieldset>`).join("\n")}
<button style="font:20px sans-serif;padding:12px" onclick="document.title='Test handed in';document.querySelectorAll('p,fieldset,button').forEach((e)=>{e.hidden=true;e.style.display='none'});document.querySelector('h1').textContent='Your test was handed in'">Submit test</button></body>`;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "impex-dive-probe-"));
const child = spawn(createRequire(import.meta.url)("electron") as string, [path.resolve(import.meta.dirname, "probe-dive-page.cjs"), ...(process.platform === "linux" ? ["--no-sandbox"] : []), ...(url ? ["--open"] : []), `--data=${path.join(tmp, "window")}`],
  { stdio: ["ignore", "ignore", "ignore", "ipc"], env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !/key|token|secret|password/i.test(k))) });
const waits = new Map<number, (v: any) => void>();
let id = 0, ending = false;
const up = new Promise<void>((resolve) => waits.set(0, () => resolve()));
const gone = (code: number | null) => { if (ending) return; console.error(`The page program ended early (code ${code}): nothing can be tried.`); fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); process.exit(1); };
child.once("exit", gone).once("error", (e) => { console.error(String(e)); gone(null); });
child.on("message", (m: { id: number; value: unknown }) => { waits.get(m.id)?.(m.value); waits.delete(m.id); });
let hung = 0;
/** The page program can stop answering (a capture that never comes back, seen on 2026-12-31): after 8 s the answer is null and it is counted. */
const ask = (op: string, more: object = {}): Promise<any> => new Promise((resolve) => { const n = ++id, late = setTimeout(() => { if (waits.delete(n)) { hung++; resolve(null); } }, 8000); waits.set(n, (v) => { clearTimeout(late); resolve(v); }); child.send({ id: n, op, ...more }); });
// Whatever hangs, the page or Google: the connection ends here.
setTimeout(() => { ending = true; console.error("The time limit was reached while something hung."); child.kill("SIGKILL"); try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch { /* the temp folder stays */ } process.exit(1); }, dry ? (url ? 240_000 : 60_000) : minutes * 60_000 + 30_000);
const never = (what: string) => async (): Promise<never> => { throw new Error(`${what} is not part of this test.`); };

await up;
const title = url ? String(await ask("load", { url })) : (await ask("load", { html }), NAME);
type Group = { chosen: string | null; right: string | null; q?: string };
/** What the page holds now. A real page tells its groups of choices; nothing there says "handed in". */
const state = async (): Promise<{ sent: boolean; top: number; answers: Array<string | null>; right?: number; end?: boolean }> => {
  if (!url) return await ask("state") as { sent: boolean; top: number; answers: Array<string | null> };
  const g = (await ask("groups") ?? lastGroups) as { top: number; height: number; groups: Group[] };
  lastGroups = g;
  wrong = g.groups.filter((x) => x.chosen !== null && x.right !== null && x.chosen !== x.right).map((x) => `chose "${x.chosen}", right "${x.right}": ${x.q ?? ""}`);
  return { sent: false, top: g.top, answers: g.groups.map((x) => x.chosen), right: g.groups.filter((x) => x.chosen !== null && x.chosen === x.right).length, end: g.top + 1040 >= g.height - 4 };
};
const front = { app: "chrome", title, win: 1 }, control = async (x: number, y: number) => { const e = await ask("at", { x, y }); return { name: String(e?.name ?? "").trim(), type: e?.type === "radio" ? "RadioButton" : e?.type === "checkbox" ? "CheckBox" : e?.tag === "BUTTON" ? "Button" : e?.tag === "INPUT" || e?.tag === "TEXTAREA" ? "Edit" : "Text" }; };
let wrong: string[] = [], lastGroups: { top: number; height: number; groups: Group[] } = { top: 0, height: 0, groups: [] };
let field: { name: string; type: string } | undefined, acts = 0, pictures = 0, why = "time is up", over = false;
const hands = {
  guard() {}, stop() {}, watch() {}, close() {}, arm: async () => {}, secret: async () => "", files: async () => [], options: async () => undefined, box: async () => ({ texts: [], buttons: [] }),
  click: async (p) => { field = await control(p.x, p.y); await ask("click", p); }, move: async () => {}, drag: never("Dragging"), strokes: never("Drawing"), grey: async (_p, cols, rows) => ({ w: cols, h: rows, d: Uint8Array.from(await ask("grey", { cols, rows }) as number[]) }), picture: never("Drawing"), hold: never("Holding a key"), turn: never("Turning"),
  open: never("Another program"), cursor: async () => ({ x: 0, y: 0 }), keys: async (chords) => { if (chords.some((c) => c.join("+") === "ctrl+a")) await ask("all"); }, type: async (text) => { await ask("text", { text }); return text.length; },
  scroll: async (_at, n) => void (await ask("scroll", { by: n * 100 })), at: async (p) => ({ ...(await control(p.x, p.y)), ...p, front }), focus: async () => ({ ...(field ? { control: { ...field, ...(field.type === "Edit" ? { value: String(await ask("value") ?? ""), lines: essay } : {}) } } : {}), front }), front: async () => front,
  controls: async (_s, find, words) => ({ front, items: [...(await ask("list")) as Listed[], ...(words ? (await ask("words")) as Listed[] : [])].filter((i) => !find || i.name.toLowerCase().includes(find.toLowerCase())) }),
} as Hands;

const began = Date.now(), at = () => `${((Date.now() - began) / 1000).toFixed(1)}s`;
const print = (...what: unknown[]) => console.log(at(), ...what);
const logger = { info: (e: string, d: unknown) => print(e, JSON.stringify(d)), warn: (e: string, d: unknown) => print("WARN", e, JSON.stringify(d)), error() {}, debug() {}, redact: (s: string) => (key ? s.split(key).join("[key]") : s) } as unknown as DiveParts["logger"];
const kinds = new Map<string, number>();
/** Which kinds of messages Google sends, never what is in them, except the numbers it counts tokens with. */
let lines_ = 0;
/** Google's own count for each connection: the highest total it reported, and how much of it came from its cache. */
const used = new Map<object, { all: number; cached: number }>();
const tokens = () => { const u = [...used.values()]; return `${Math.round(u.reduce((n, x) => n + x.all, 0) / 1000)}K tokens by Google's count (${Math.round(u.reduce((n, x) => n + x.cached, 0) / 1000)}K from its cache) on ${u.length} connections`; };
function listen(url: string): Socket {
  if (++lines_ > 6) { why = "six connections"; over = true; throw new Error("Six connections were made."); }
  const ws = new WebSocket(url);
  ws.addEventListener("message", (e) => void (async () => {
    const text = typeof e.data === "string" ? e.data : Buffer.from(e.data instanceof Blob ? await e.data.arrayBuffer() : e.data as ArrayBuffer).toString("utf8");
    const m = JSON.parse(text) as Record<string, any>;
    for (const k of Object.keys(m)) for (const n of k === "serverContent" ? Object.keys(m[k]).map((x) => (x === "interactionStatus" ? `${x}=${m[k][x]}` : x)) : [k]) { if (!kinds.has(n)) print("first", n); kinds.set(n, (kinds.get(n) ?? 0) + 1); }
    if (m.usageMetadata?.totalTokenCount) used.set(ws, { all: Math.max(used.get(ws)?.all ?? 0, Number(m.usageMetadata.totalTokenCount)), cached: Math.max(used.get(ws)?.cached ?? 0, Number(m.usageMetadata.cachedContentTokenCount ?? 0)) });
    if (m.usageMetadata) print("usage", JSON.stringify(m.usageMetadata, (_k, v) => (typeof v === "string" ? v.slice(0, 20) : v)));
  })().catch(() => {}));
  ws.addEventListener("close", (e) => print("closed", e.code, logger.redact(e.reason).slice(0, 200)));
  return ws as unknown as Socket;
}

let pretend: BrainEvents | undefined;
const store = createDiveStore(tmp);
store.change({ mode: "live", asks: false, modelSpeed: level, ...(essay ? { human: true } : {}) });
const session = openDive("probe", { screen: { x: 0, y: 0, w: 1920, h: 1040 }, screens: 1, own: [] }, {
  store, logger, autonomy: () => "full", halted: () => undefined, hands: () => hands, ...(!dry && (viaRouter || groq) ? { think } : {}), ...(essay && !dry ? { humanize: (text: string, signal: AbortSignal, _secret: boolean, keep: readonly string[]) => { print("first text", JSON.stringify(text)); return humanize(groqAsk, text, { signal, keep }); } } : {}),
  live(setup, tools, ev) {
    if (dry) { pretend = ev; return { kind: "live", hear() {}, micOff() {}, see() {}, tell() {}, close() {} }; }
    const events: BrainEvents = { ...ev, call: async (c) => { if (++acts > ACTS) { why = `${ACTS} acts`; over = true; } const t = Date.now(), r = await ev.call(c); print(c.name, JSON.stringify(c.args).slice(0, process.env.LOUD ? 3000 : 400), "->", JSON.stringify(r).slice(0, process.env.LOUD ? 8000 : 200), `(${Date.now() - t} ms)`); return r; }, said: (text, done) => { if (text) print("said", text); ev.said(text, done); } };
    const brain = createLiveBrain({ key, baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", setup, tools, events, models: [LIVE_MODELS[0]!], connect: listen, redact: logger.redact});
    return brain;
  },
}, (m: ToWindow) => {
  if (m.t === "look") void picture(m.look);
  if (m.t === "note" && m.text) print("note", m.text);
}, () => { over = true; why = "Dive closed"; });
async function picture(look?: number): Promise<void> {
  if (++pictures > 600) { over = true; why = "600 pictures"; return; }
  const now = Date.now(), d = await ask("shot") as string | null;
  if (!over && d) session.from({ t: "frame", d, at: now, ...(look === undefined ? {} : { look }), windows: [] });
}

if (dry) {
  pretend!.ready();
  session.from({ t: "text", text: WISH });
  // It scrolls whenever nothing tells it of an open field, as the real one did, and answers with the first choice.
  let said = "", ends = 0;
  for (; acts < 80 && !((await state())).sent; acts++) {
    const [, n, type] = /answer \(the numbers[^\n]*\n(?:Asked:[^\n]*\n)?(\d+)\. (\w+)/.exec(said) ?? [], cut = /scroll with amount (-?\d)/i.exec(said)?.[1], steps = !n && cut ? [{ do: "scroll", amount: Number(cut) }] : n ? [{ do: type === "Edit" ? "type" : "click", control: Number(n), target: "answer", ...(type === "Edit" ? { text: "12" } : {}) }]
      : ends ? [{ do: "click", x: 150, y: 960, target: "Submit test", effect: "sends" }] : [{ do: "scroll", amount: 9 }];
    if (ends && !n) { const b = ((await ask("list")) as Listed[]).find((x) => x.name === "Submit test"); if (b) Object.assign(steps[0]!, { x: Math.round(b.x / 1.92), y: Math.round(b.y / 1.04) }); }
    const t0 = Date.now();
    said = String(Object.values(await pretend!.call({ id: "1", name: "act", args: { steps: steps.map((x) => ({ effect: "nothing", ...x })) } }))[0]);
    if (process.env.LOUD) print(JSON.stringify(steps), "->", said.slice(0, 600), `(${Date.now() - t0} ms)`);
    ends = /goes no further/.test(said) ? 1 : 0;
  }
  const s = await state(), n = s.answers.filter(Boolean).length;
  fs.writeFileSync(path.join(os.tmpdir(), "impex-dive-probe.jpg"), Buffer.from(await ask("shot"), "base64"));
  if (url) { print(`dry, ${title}: ${n} of ${s.answers.length} questions answered in ${acts} calls`); if (n < Math.min(12, s.answers.length)) { console.error(said); process.exitCode = 1; } } else
  print(`dry: ${n} of ${QUESTIONS.length} answered, ${s.sent ? "handed in" : "not handed in"}, ${acts} calls`);
  if (!url && (n !== QUESTIONS.length || !s.sent)) { console.error(said); process.exitCode = 1; }
} else {
  print("model", LIVE_MODELS[0], "pace", level, "minutes", minutes);
  await sleep(4000);
  session.from({ t: "text", text: args.find((x) => x.startsWith("--ask="))?.slice(6) ?? (url ? "take this test" : WISH) }); // --ask=<words>: another wish, to hear what it says
  let last = "";
  while (!over && Date.now() - began < minutes * 60_000) {
    await sleep(1000);
    await picture();
    const s = await state(), n = `${s.answers.filter(Boolean).length} answered, at ${s.top}`;
    if (n !== last) print("page:", last = n);
    if (s.sent) { why = "handed in"; await sleep(8000); break; }
  }
  const s = await state();
  if (url) print(`RESULT ${level}, ${title}: ${s.answers.filter(Boolean).length} of ${s.answers.length} answered, ${s.right} right; ended: ${why}; ${acts} calls, ${pictures} pictures, ${thoughts} times thought (${lost} without an answer), ${Math.round((Date.now() - began) / 1000)} s, ${tokens()}${hung ? `, the page program did not answer ${hung} times` : ""}`);
  if (url) for (const w of wrong) print("WRONG", w);
  const flat = (t: string) => t.trim().toLowerCase().replace(/(?<=\d),(?=\d{3})/g, "").replace(/\.$/, ""); // "20,616" is the number 20616
  const right = url ? 0 : QUESTIONS.filter((q, i) => flat(s.answers[i] ?? "") === flat(q.right)).length;
  if (hard) for (const [i, q] of QUESTIONS.entries()) if (flat(s.answers[i] ?? "") !== flat(q.right)) print("WRONG", `${i + 1}. ${q.q} -> ${JSON.stringify(s.answers[i])}, right ${JSON.stringify(q.right)}`);
  if (school || essay) print("answers", JSON.stringify(s.answers));
  if (essay) print(`rewriting asked a model ${rewrites} times`);
  if (!url) print(`RESULT ${level}${school ? ", school page" : hard ? ", hard page" : ""}: ${s.answers.filter(Boolean).length} of ${QUESTIONS.length} answered, ${right} right, ${s.sent ? "handed in" : "not handed in"}; ended: ${why}; ${acts} calls, ${pictures} pictures, ${thoughts} times thought (${lost} without an answer), ${Math.round((Date.now() - began) / 1000)} s, ${tokens()}; messages ${JSON.stringify(Object.fromEntries(kinds))}`);
}
over = ending = true;
session.close("done");
const left = new Promise((r) => child.once("exit", r));
if (child.connected) child.disconnect();
await Promise.race([left, sleep(4000)]);
child.kill();
fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
process.exit();

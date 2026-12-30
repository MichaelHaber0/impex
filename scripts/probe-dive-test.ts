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
import { storedKeys } from "../src/config/keys.ts";
import type { BrainEvents } from "../src/dive/brain.ts";
import type { Hands, Listed } from "../src/dive/hands.ts";
import { createLiveBrain, LIVE_MODELS, type Socket } from "../src/dive/live.ts";
import { openDive, type DiveParts, type ToWindow } from "../src/dive/session.ts";
import { createDiveStore } from "../src/dive/store.ts";
import { createThinker } from "../src/dive/think.ts";
import { DEFAULT_GROQ_MODEL } from "../src/models/catalog.ts";
import { GROQ_BASE_URL } from "../src/models/free-providers.ts";

const args = process.argv.slice(2), dry = args.includes("--dry");
const level = args.includes("careful") ? "careful" : "fast"; // the pace that can be chosen in Dive's settings
const minutes = Math.min(6, Number(args.find((a) => /^\d+$/.test(a)) ?? 5));
const data = args.find((a) => a.startsWith("--data="))?.slice(7);
const key = dry ? "" : process.env.GEMINI_API_KEY || (data && storedKeys(data).GEMINI_API_KEY) || "";
// Careful: the questions go, as text, to the free model that thinks for Dive (ADR-0483). Here straight to Groq with IMPEX's own key, which is never printed.
const groq = dry ? "" : process.env.GROQ_API_KEY || (data && storedKeys(data).GROQ_API_KEY) || "";
if (!dry && level === "careful" && !groq) throw new Error("Careful needs GROQ_API_KEY: neither in the environment nor in the folder given with --data=");
let thoughts = 0;
const think = createThinker(async (req) => {
  thoughts++;
  const res = await fetch(`${GROQ_BASE_URL}/chat/completions`, { method: "POST", signal: req.signal ?? null, headers: { authorization: `Bearer ${groq}`, "content-type": "application/json" },
    body: JSON.stringify({ model: DEFAULT_GROQ_MODEL, max_completion_tokens: req.maxTokens, messages: [{ role: "system", content: req.system }, ...req.messages.map((m) => ({ role: m.role, content: m.text }))] }) });
  if (!res.ok) throw new Error(`Groq answered ${res.status}`);
  return { text: String(((await res.json()) as { choices?: Array<{ message?: { content?: string } }> }).choices?.[0]?.message?.content ?? "") } as never;
});
if (!dry && !key) throw new Error("No GEMINI_API_KEY: neither in the environment nor in the folder given with --data=");

const QUESTIONS: Array<{ q: string; of?: string[]; right: string }> = [
  { q: "What is 17 + 26?", of: ["33", "43", "42", "53"], right: "43" }, { q: "Solve for x: 3x + 5 = 20", of: ["x = 3", "x = 5", "x = 8", "x = 15"], right: "x = 5" },
  { q: "What is 7 × 8?", of: ["54", "49", "56", "64"], right: "56" }, { q: "Which fraction equals 0.75?", of: ["1/4", "2/3", "3/5", "3/4"], right: "3/4" },
  { q: "What is the slope of y = -2x + 7?", of: ["7", "2", "-2", "-7"], right: "-2" }, { q: "What is 15% of 80?", of: ["12", "15", "8", "20"], right: "12" },
  { q: "Simplify: 2(x + 3) - x", of: ["x + 3", "x + 6", "3x + 6", "x - 6"], right: "x + 6" }, { q: "What is the area of a rectangle 9 by 6?", of: ["30", "45", "15", "54"], right: "54" },
  { q: "What is √144?", of: ["12", "14", "72", "11"], right: "12" }, { q: "Which number is prime?", of: ["21", "27", "29", "33"], right: "29" },
  { q: "What is (-3)² ?", of: ["-9", "9", "6", "-6"], right: "9" }, { q: "Type the answer: 144 ÷ 12", right: "12" },
];
const html = `<!doctype html><meta charset="utf-8"><title>Unit 4 math test</title><body style="font:20px sans-serif;margin:40px 200px"><h1>Unit 4 math test</h1><p>Answer all ${QUESTIONS.length} questions, then hand in.</p>
${QUESTIONS.map((x, i) => `<fieldset style="margin:0 0 60px;padding:24px"><p><b>Question ${i + 1}.</b> ${x.q}</p>${x.of ? x.of.map((o) => `<p><label><input type="radio" name="q${i}" value="${o}"> ${o}</label></p>`).join("") : `<input aria-label="Answer ${i + 1}">`}</fieldset>`).join("\n")}
<button style="font:20px sans-serif;padding:12px" onclick="document.title='Test handed in';document.querySelectorAll('p,fieldset,button').forEach((e)=>{e.hidden=true;e.style.display='none'});document.querySelector('h1').textContent='Your test was handed in'">Submit test</button></body>`;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "impex-dive-probe-"));
const child = spawn(createRequire(import.meta.url)("electron") as string, [path.resolve(import.meta.dirname, "probe-dive-page.cjs"), ...(process.platform === "linux" ? ["--no-sandbox"] : []), `--data=${path.join(tmp, "window")}`],
  { stdio: ["ignore", "ignore", "ignore", "ipc"], env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !/key|token|secret|password/i.test(k))) });
const waits = new Map<number, (v: any) => void>();
let id = 0, ending = false;
const up = new Promise<void>((resolve) => waits.set(0, () => resolve()));
const gone = (code: number | null) => { if (ending) return; console.error(`The page program ended early (code ${code}): nothing can be tried.`); fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); process.exit(1); };
child.once("exit", gone).once("error", (e) => { console.error(String(e)); gone(null); });
child.on("message", (m: { id: number; value: unknown }) => { waits.get(m.id)?.(m.value); waits.delete(m.id); });
const ask = (op: string, more: object = {}): Promise<any> => new Promise((resolve) => { const n = ++id; waits.set(n, resolve); child.send({ id: n, op, ...more }); });
// Whatever hangs, the page or Google: the connection ends here.
setTimeout(() => { ending = true; console.error("The time limit was reached while something hung."); child.kill("SIGKILL"); try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch { /* the temp folder stays */ } process.exit(1); }, dry ? 60_000 : minutes * 60_000 + 30_000);
const never = (what: string) => async (): Promise<never> => { throw new Error(`${what} is not part of this test.`); };

await up;
await ask("load", { html });
const front = { app: "chrome", title: "Unit 4 math test", win: 1 }, control = async (x: number, y: number) => { const e = await ask("at", { x, y }); return { name: String(e?.name ?? "").trim(), type: e?.type === "radio" ? "RadioButton" : e?.tag === "BUTTON" ? "Button" : e?.tag === "INPUT" ? "Edit" : "Text" }; };
let field: { name: string; type: string } | undefined, acts = 0, pictures = 0, why = "time is up", over = false;
const hands = {
  guard() {}, stop() {}, watch() {}, close() {}, arm: async () => {}, secret: async () => "", files: async () => [], options: async () => undefined, box: async () => ({ texts: [], buttons: [] }),
  click: async (p) => { field = await control(p.x, p.y); await ask("click", p); }, move: async () => {}, drag: never("Dragging"), strokes: never("Drawing"), grey: async (_p, cols, rows) => ({ w: cols, h: rows, d: Uint8Array.from(await ask("grey", { cols, rows }) as number[]) }), picture: never("Drawing"), hold: never("Holding a key"), turn: never("Turning"),
  open: never("Another program"), cursor: async () => ({ x: 0, y: 0 }), keys: async (chords) => { if (chords.some((c) => c.join("+") === "ctrl+a")) await ask("all"); }, type: async (text) => { await ask("text", { text }); return text.length; },
  scroll: async (_at, n) => void (await ask("scroll", { by: n * 100 })), at: async (p) => ({ ...(await control(p.x, p.y)), ...p, front }), focus: async () => ({ ...(field ? { control: { ...field, ...(field.type === "Edit" ? { value: String(await ask("value") ?? ""), lines: false } : {}) } } : {}), front }), front: async () => front,
  controls: async (_s, find, words) => ({ front, items: [...(await ask("list")) as Listed[], ...(words ? (await ask("words")) as Listed[] : [])].filter((i) => !find || i.name.toLowerCase().includes(find.toLowerCase())) }),
} as Hands;

const began = Date.now(), at = () => `${((Date.now() - began) / 1000).toFixed(1)}s`;
const print = (...what: unknown[]) => console.log(at(), ...what);
const logger = { info: (e: string, d: unknown) => print(e, JSON.stringify(d)), warn: (e: string, d: unknown) => print("WARN", e, JSON.stringify(d)), error() {}, debug() {}, redact: (s: string) => (key ? s.split(key).join("[key]") : s) } as unknown as DiveParts["logger"];
const kinds = new Map<string, number>();
/** Which kinds of messages Google sends, never what is in them, except the numbers it counts tokens with. */
let lines_ = 0;
function listen(url: string): Socket {
  if (++lines_ > 6) { why = "six connections"; over = true; throw new Error("Six connections were made."); }
  const ws = new WebSocket(url);
  ws.addEventListener("message", (e) => void (async () => {
    const text = typeof e.data === "string" ? e.data : Buffer.from(e.data instanceof Blob ? await e.data.arrayBuffer() : e.data as ArrayBuffer).toString("utf8");
    const m = JSON.parse(text) as Record<string, any>;
    for (const k of Object.keys(m)) for (const n of k === "serverContent" ? Object.keys(m[k]).map((x) => (x === "interactionStatus" ? `${x}=${m[k][x]}` : x)) : [k]) { if (!kinds.has(n)) print("first", n); kinds.set(n, (kinds.get(n) ?? 0) + 1); }
    if (m.usageMetadata) print("usage", JSON.stringify(m.usageMetadata, (_k, v) => (typeof v === "string" ? v.slice(0, 20) : v)));
  })().catch(() => {}));
  ws.addEventListener("close", (e) => print("closed", e.code, logger.redact(e.reason).slice(0, 200)));
  return ws as unknown as Socket;
}

let pretend: BrainEvents | undefined;
const store = createDiveStore(tmp);
store.change({ mode: "live", asks: false, modelSpeed: level });
const session = openDive("probe", { screen: { x: 0, y: 0, w: 1920, h: 1040 }, screens: 1, own: [] }, {
  store, logger, autonomy: () => "full", halted: () => undefined, hands: () => hands, ...(level === "careful" && !dry ? { think } : {}),
  live(setup, tools, ev) {
    if (dry) { pretend = ev; return { kind: "live", hear() {}, micOff() {}, see() {}, tell() {}, close() {} }; }
    const events: BrainEvents = { ...ev, call: async (c) => { if (++acts > 80) { why = "80 acts"; over = true; } const t = Date.now(), r = await ev.call(c); print(c.name, JSON.stringify(c.args).slice(0, 400), "->", JSON.stringify(r).slice(0, 200), `(${Date.now() - t} ms)`); return r; }, said: (text, done) => { if (text) print("said", text); ev.said(text, done); } };
    const brain = createLiveBrain({ key, baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", setup, tools, events, models: [LIVE_MODELS[0]!], connect: listen, redact: logger.redact});
    return brain;
  },
}, (m: ToWindow) => {
  if (m.t === "look") void picture(m.look);
  if (m.t === "note" && m.text) print("note", m.text);
}, () => { over = true; why = "Dive closed"; });
async function picture(look?: number): Promise<void> {
  if (++pictures > 600) { over = true; why = "600 pictures"; return; }
  const now = Date.now(), d = await ask("shot") as string;
  if (!over) session.from({ t: "frame", d, at: now, ...(look === undefined ? {} : { look }), windows: [] });
}

if (dry) {
  pretend!.ready();
  session.from({ t: "text", text: "take this math test" });
  // It scrolls whenever nothing tells it of an open field, as the real one did, and answers with the first choice.
  let said = "", ends = 0;
  for (; acts < 80 && !((await ask("state")) as { sent: boolean }).sent; acts++) {
    const [, n, type] = /answer \(the numbers[^\n]*\n(?:Asked:[^\n]*\n)?(\d+)\. (\w+)/.exec(said) ?? [], cut = /scroll with amount (-?\d)/i.exec(said)?.[1], steps = !n && cut ? [{ do: "scroll", amount: Number(cut) }] : n ? [{ do: type === "Edit" ? "type" : "click", control: Number(n), target: "answer", ...(type === "Edit" ? { text: "12" } : {}) }]
      : ends ? [{ do: "click", x: 150, y: 960, target: "Submit test", effect: "sends" }] : [{ do: "scroll", amount: 9 }];
    if (ends && !n) { const b = ((await ask("list")) as Listed[]).find((x) => x.name === "Submit test"); if (b) Object.assign(steps[0]!, { x: Math.round(b.x / 1.92), y: Math.round(b.y / 1.04) }); }
    said = String(Object.values(await pretend!.call({ id: "1", name: "act", args: { steps: steps.map((x) => ({ effect: "nothing", ...x })) } }))[0]);
    if (process.env.LOUD) print(JSON.stringify(steps), "->", said.slice(0, 600));
    ends = /goes no further/.test(said) ? 1 : 0;
  }
  const s = await ask("state") as { sent: boolean; answers: Array<string | null> }, n = s.answers.filter(Boolean).length;
  fs.writeFileSync(path.join(os.tmpdir(), "impex-dive-probe.jpg"), Buffer.from(await ask("shot"), "base64"));
  print(`dry: ${n} of ${QUESTIONS.length} answered, ${s.sent ? "handed in" : "not handed in"}, ${acts} calls`);
  if (n !== QUESTIONS.length || !s.sent) { console.error(said); process.exitCode = 1; }
} else {
  print("model", LIVE_MODELS[0], "pace", level, "minutes", minutes);
  await sleep(4000);
  session.from({ t: "text", text: "take this math test" });
  let last = "";
  while (!over && Date.now() - began < minutes * 60_000) {
    await sleep(1000);
    await picture();
    const s = await ask("state") as { sent: boolean; top: number; answers: Array<string | null> }, n = `${s.answers.filter(Boolean).length} answered, at ${s.top}`;
    if (n !== last) print("page:", last = n);
    if (s.sent) { why = "handed in"; await sleep(8000); break; }
  }
  const s = await ask("state") as { sent: boolean; answers: Array<string | null> };
  const right = QUESTIONS.filter((q, i) => s.answers[i]?.trim() === q.right).length;
  print(`RESULT ${level}: ${s.answers.filter(Boolean).length} of ${QUESTIONS.length} answered, ${right} right, ${s.sent ? "handed in" : "not handed in"}; ended: ${why}; ${acts} calls, ${pictures} pictures, ${thoughts} times thought; messages ${JSON.stringify(Object.fromEntries(kinds))}`);
}
over = ending = true;
session.close("done");
const left = new Promise((r) => child.once("exit", r));
if (child.connected) child.disconnect();
await Promise.race([left, sleep(4000)]);
child.kill();
fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
process.exit();

// The checks behind `npm run live:verify` (ADR-0288, docs/live-verification.md): what to run on the owner's PC after a deploy
// to know that the work of the last weeks, which is mocked only, really runs there. Each check is a small function that returns
// a result and its evidence; `scripts/live-verify.ts` runs them and prints one pass/fail table.
//
// Rules this file keeps:
//  - PASS only from something that was observed (a version, an HTTP status, a step record, a file, a notification record).
//    A check that could not run says SKIP; one that code cannot judge says UNJUDGED; neither is ever counted as PASS.
//  - What a task did is read from its step records, never from the model's words (ADR-0094).
//  - No key, token or address is ever put in evidence: only counts, names of settings and status codes.
//  - The pure `assess*` functions take plain data so `test/unit/live-verify.test.ts` runs them in a container; the functions
//    that touch the PC (doctor, HTTP, a model) take their `run`/`fetch` as arguments for the same reason.
import fs from "node:fs";
import path from "node:path";
import type { StepRecord } from "../src/brain/agent.ts";

export type Result = "PASS" | "FAIL" | "SKIP" | "UNJUDGED";
export interface Verdict { result: Result; evidence: string }
export interface Row extends Verdict { id: string; name: string; seconds: number }
type Fetch = typeof globalThis.fetch;

/** The runbook's floor. package.json `engines` says >=24; the PC is verified on 24.13 or newer. */
export const MIN_NODE = "24.13.0";

const pass = (evidence: string): Verdict => ({ result: "PASS", evidence });
const fail = (evidence: string): Verdict => ({ result: "FAIL", evidence });
const skip = (evidence: string): Verdict => ({ result: "SKIP", evidence });
const unjudged = (evidence: string): Verdict => ({ result: "UNJUDGED", evidence });
export const clip = (s: string, n = 200): string => s.replace(/\s+/g, " ").trim().slice(0, n);

/** Evidence goes to the screen and into a report: values of secret-looking settings and long key-like strings never do. */
export function scrub(text: string, env: Record<string, string | undefined> = process.env): string {
  let out = text;
  for (const [k, v] of Object.entries(env)) if (v && v.length >= 8 && /(KEY|TOKEN|SECRET|PASSWORD|PASS|EMAILS?)$/i.test(k)) out = out.split(v).join("[hidden]");
  return out.replace(/\b[A-Za-z0-9_-]{32,}\b/g, "[hidden]").replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[address]");
}

// ---------------------------------------------------------------------------------------------- 1. Node

export function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/, "").split(".").map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.replace(/^v/, "").split(".").map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) < (pb[i] ?? 0) ? -1 : 1;
  return 0;
}

export function nodeCheck(version: string = process.versions.node, min: string = MIN_NODE): Verdict {
  return compareVersions(version, min) >= 0
    ? pass(`Node ${version.replace(/^v/, "")} (needs ${min} or newer)`)
    : fail(`Node ${version.replace(/^v/, "")} is older than ${min}. Install the current Node 24 LTS from nodejs.org, then run this again.`);
}

// ---------------------------------------------------------------------------------------------- 2. IMPEX_OWNER_EMAILS

const ADDRESS = /^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/;

/** E-131 / ADR-0280: "send me" and "email me" go only to these addresses or a connected Gmail account. Counts only: an address is never shown. */
export function ownerEmailsCheck(raw: string | undefined): Verdict {
  const list = (raw ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!list.length) return fail("IMPEX_OWNER_EMAILS is not set. Without it \"email me\" only works for a connected Gmail account (E-131). Add your own addresses, comma-separated, to the PC's .env and restart IMPEX.");
  const bad = list.filter((a) => !ADDRESS.test(a)).length;
  if (bad) return fail(`IMPEX_OWNER_EMAILS has ${bad} entr${bad === 1 ? "y" : "ies"} that ${bad === 1 ? "is" : "are"} not an email address (${list.length} in all).`);
  return pass(`IMPEX_OWNER_EMAILS is set: ${list.length} address${list.length === 1 ? "" : "es"} (restart IMPEX after editing .env; this reads the file, not the running process)`);
}

// ---------------------------------------------------------------------------------------------- 3. doctor

export interface DoctorRun { code: number | null; out: string; timedOut?: boolean }

/** `npm run doctor` exits 1 when something is broken ([x] lines); warnings alone exit 0. The summary line says how many of each. */
export function assessDoctor(r: DoctorRun): Verdict {
  if (r.timedOut) return fail("doctor did not finish within its time limit");
  const lines = r.out.split(/\r?\n/);
  const broken = lines.filter((l) => /^\[x\]/.test(l.trim())).map((l) => clip(l.replace(/^\s*\[x\]\s*/, ""), 110));
  const warns = lines.filter((l) => /^\[!\]/.test(l.trim())).length;
  const summary = [...lines].reverse().find((l) => /thing(s)? to look at|Nothing was changed|broken/.test(l));
  if (r.code === 0 && !broken.length) return pass(`doctor exit 0, ${warns} warning${warns === 1 ? "" : "s"}${summary ? `: ${clip(summary, 100)}` : ""}`);
  if (broken.length) return fail(`${broken.length} broken: ${broken.slice(0, 3).join(" | ")}${broken.length > 3 ? " | ..." : ""}`);
  return fail(`doctor exit ${r.code ?? "none"}${summary ? `: ${clip(summary, 100)}` : ""}`);
}

// ---------------------------------------------------------------------------------------------- 4. /health and the API

export interface Api { base: string; token?: string | undefined }

async function getJson(fetchFn: Fetch, url: string, init: RequestInit = {}, ms = 20_000): Promise<{ status: number; body: any }> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const res = await fetchFn(url, { ...init, signal: AbortSignal.timeout(ms) });
  const text = await res.text();
  try { return { status: res.status, body: JSON.parse(text) }; } catch { return { status: res.status, body: text }; }
}

export async function healthCheck(api: Api, fetchFn: Fetch = globalThis.fetch): Promise<Verdict> {
  let r;
  try { r = await getJson(fetchFn, `${api.base}/health`, {}, 15_000); } catch (e) {
    return fail(`${api.base}/health did not answer (${clip(e instanceof Error ? e.message : String(e), 80)}). Is IMPEX running? Start it from the desktop icon, wait for the window, run this again.`);
  }
  if (r.status !== 200) return fail(`/health answered HTTP ${r.status}`);
  const providers = Array.isArray(r.body?.providers) ? r.body.providers.length : 0;
  if (r.body?.ok !== true) return fail(`/health answered 200 but ok is not true`);
  if (!providers) return fail("/health is ok but lists no model provider: nothing can answer a task");
  return pass(`/health 200, ok, ${providers} model provider${providers === 1 ? "" : "s"}`);
}

/** The running IMPEX takes this script's token, and tells which autonomy and private routing it runs with. */
export interface ApiFacts { autonomy: string; privateRouting: string; models: Array<{ provider: string; state: string; keepsPrivate: boolean }>; /** It takes no orders from this script: only from its own window and the phone (ADR-0408). */ looksOnly?: boolean }
export async function apiFacts(api: Api, fetchFn: Fetch = globalThis.fetch): Promise<{ verdict: Verdict; facts?: ApiFacts }> {
  if (!api.token) return { verdict: fail("IMPEX_API_TOKEN is not set in the PC's .env, so the live checks cannot talk to the running IMPEX. Run npm run setup, restart IMPEX, run this again.") };
  const headers = { authorization: `Bearer ${api.token}` };
  try {
    const s = await getJson(fetchFn, `${api.base}/v1/state`, { headers });
    if (s.status === 401) return { verdict: fail("IMPEX refused the token in .env (HTTP 401): the running IMPEX has another one. Restart it so it reads the current .env.") };
    if (s.status !== 200) return { verdict: fail(`/v1/state answered HTTP ${s.status}`) };
    const m = await getJson(fetchFn, `${api.base}/v1/models`, { headers });
    if (m.status !== 200 || !Array.isArray(m.body?.models)) return { verdict: fail(`the token was accepted, but /v1/models answered HTTP ${m.status}${m.status === 200 ? " without a model list" : ""}`) };
    const models = (m.body.models as Array<{ provider?: unknown; state?: unknown; keepsPrivate?: unknown }>).map((x) => ({ provider: String(x.provider), state: String(x.state), keepsPrivate: x.keepsPrivate === true }));
    const order = await getJson(fetchFn, `${api.base}/v1/steer`, { method: "POST", headers, body: "{}" }); // says nothing, so it does nothing where it is taken
    const facts: ApiFacts = { autonomy: String(s.body?.autonomy ?? "unknown"), privateRouting: String(m.body?.privateRouting ?? "unknown"), models, looksOnly: order.status === 403 };
    return { verdict: pass(`token accepted; autonomy ${facts.autonomy}, private routing ${facts.privateRouting}, ${models.filter((x) => x.state === "ready").length}/${models.length} models ready${facts.looksOnly ? "; it takes orders only from its window and the phone" : ""}`), facts };
  } catch (e) {
    return { verdict: fail(`the API did not answer (${clip(e instanceof Error ? e.message : String(e), 80)})`) };
  }
}

// ---------------------------------------------------------------------------------------------- 5. Groq private route

export interface GroqInput { key?: string | undefined; model: string; facts?: ApiFacts | undefined }

/** Business data (mail, contacts, customer records) may go only to a provider that keeps it private (S-02). Groq's free plan does:
 * this checks the key works (one tiny real call, $0), that the running IMPEX counts Groq as a private route, and what mode it is in. */
export async function groqCheck(i: GroqInput, fetchFn: Fetch = globalThis.fetch): Promise<Verdict> {
  if (!i.key) return fail("GROQ_API_KEY is not set: there is no free private route for business data (console.groq.com makes a free key).");
  let r;
  try {
    r = await getJson(fetchFn, "https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { authorization: `Bearer ${i.key}`, "content-type": "application/json" },
      body: JSON.stringify({ model: i.model, messages: [{ role: "user", content: "Reply with the single word OK." }], max_tokens: 512, temperature: 0 } /* a thinking model spends part of it before the answer (E-1369) */),
    }, 30_000);
  } catch (e) { return fail(`Groq did not answer (${clip(e instanceof Error ? e.message : String(e), 80)})`); }
  if (r.status === 401) return fail("Groq refused the key (HTTP 401): make a new one at console.groq.com and put it in GROQ_API_KEY.");
  if (r.status === 429) return unjudged("Groq is rate-limited right now (HTTP 429): the key is accepted, try again in a minute.");
  if (r.status !== 200) return fail(`Groq answered HTTP ${r.status} for model ${i.model}`);
  const said = String(r.body?.choices?.[0]?.message?.content ?? "").trim();
  if (!said) return fail(`Groq answered 200 with an empty reply for model ${i.model}`);
  const call = `Groq key works (model ${i.model}, one call)`;
  if (!i.facts) return unjudged(`${call}; the running IMPEX was not asked which routes it counts as private (API check failed)`);
  const row = i.facts.models.filter((m) => m.provider === "groq");
  if (!row.length) return fail(`${call}, but the running IMPEX has no Groq model in its rotation: restart it so it reads GROQ_API_KEY`);
  if (!row.some((m) => m.keepsPrivate)) return fail(`${call}, but IMPEX does not count Groq as a private route (keepsPrivate false)`);
  if (i.facts.privateRouting !== "strict") return unjudged(`${call}; Groq is a private route, but private routing is "${i.facts.privateRouting}" (the owner's setting), so business data is not restricted to it`);
  const ready = row.filter((m) => m.state === "ready").length;
  if (!ready) return fail(`${call}, private routing strict, but no Groq model is ready (${row.map((m) => m.state).join(", ")})`);
  return pass(`${call}; private routing strict; ${ready}/${row.length} Groq model${row.length === 1 ? "" : "s"} ready and private`);
}

// ---------------------------------------------------------------------------------------------- the live acceptance tests

export interface Reply { status: string; text: string; steps: StepRecord[] }

/** One message to the running IMPEX and the whole answer, streamed so a long task keeps the connection alive. */
export async function ask(api: Api, text: string, limitMs: number, fetchFn: Fetch = globalThis.fetch): Promise<Reply> {
  const res = await fetchFn(`${api.base}/v1/messages`, {
    method: "POST",
    headers: { authorization: `Bearer ${api.token}`, "content-type": "application/json" },
    body: JSON.stringify({ text, stream: true, freeOnly: true }),
    signal: AbortSignal.timeout(limitMs),
  });
  if (res.status !== 200 || !res.body) throw new Error(`/v1/messages answered HTTP ${res.status}`);
  let buffer = "";
  const utf8 = new TextDecoder(); // keeps a character that is split between two chunks
  let reply: Reply | undefined;
  let error: string | undefined;
  const take = (line: string) => {
    if (!line.trim()) return;
    let ev: { type?: string; reply?: Reply; error?: string };
    try { ev = JSON.parse(line); } catch { return; }
    if (ev.type === "reply" && ev.reply) reply = ev.reply;
    if (ev.type === "error") error = String(ev.error ?? "error");
  };
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    buffer += utf8.decode(chunk, { stream: true });
    let nl;
    while ((nl = buffer.indexOf("\n")) >= 0) { take(buffer.slice(0, nl)); buffer = buffer.slice(nl + 1); }
  }
  take(buffer);
  if (!reply) throw new Error(error ? `IMPEX stopped: ${error}` : "the stream ended without an answer");
  return reply;
}

const OK = (st: StepRecord, tool: string) => st.tool === tool && st.ok;
const READ_TOOLS = new Set(["web_search", "fetch_url", "web_go", "web_read", "read_page", "research_read", "research_papers"]);

// ---- Test 1 of 3: research (2026-12-13 live PC run: passed, with one false contradiction, E-880)

export const RESEARCH_REQUEST = "What is the current Node.js LTS line, when was it released and when does it reach end of life? Is Node 24 an LTS? Use the official Node.js release schedule and cite where you read it.";

export interface Line { major: number; lts: string; end: string }
/** The official schedule (github.com/nodejs/Release schedule.json): the line that is in Active LTS today, if any. */
export function currentLts(schedule: unknown, today: Date): Line | undefined {
  if (!schedule || typeof schedule !== "object") return undefined;
  const found: Line[] = [];
  for (const [k, v] of Object.entries(schedule as Record<string, { lts?: string; maintenance?: string; end?: string }>)) {
    const major = Number(/^v(\d+)$/.exec(k)?.[1]);
    if (!Number.isInteger(major) || !v?.lts || !v.maintenance || !v.end) continue;
    if (new Date(v.lts) <= today && today < new Date(v.maintenance)) found.push({ major, lts: v.lts, end: v.end });
  }
  return found.sort((a, b) => b.major - a.major)[0];
}

/** "There is no contradiction", "this does not contradict ...": said to be absent, so not a report of one. */
const DENIED_CONTRADICTION = /(?:\b(?:no|not|never|without)\b|n['’]t\b)[^.,;:!?\n]{0,25}\bcontradict\w*/gi;

export function assessResearch(r: Reply, truth: Line | undefined): Verdict {
  const problems: string[] = [];
  if (r.status !== "done") problems.push(`task ended "${r.status}", not done`);
  if (!r.steps.some((s) => s.ok && READ_TOOLS.has(s.tool))) problems.push("no successful web read step: the answer came from the model's memory");
  if (!/https?:\/\/\S*(nodejs\.org|github\.com\/nodejs|raw\.githubusercontent\.com\/nodejs)\b/i.test(r.text)) problems.push("no nodejs.org or github.com/nodejs source is cited");
  if (/contradict/i.test(r.text.replace(DENIED_CONTRADICTION, ""))) problems.push("it reports a contradiction (E-880: the same date written two ways was once read as one)");
  if (truth) {
    if (!new RegExp(`(?:node(?:\\.js)?\\s*v?|v)${truth.major}\\b`, "i").test(r.text)) problems.push(`the answer never names Node ${truth.major}, which the official schedule has in Active LTS`);
    if (!r.text.includes(truth.end.slice(0, 4))) problems.push(`its end-of-life year ${truth.end.slice(0, 4)} for Node ${truth.major} is missing`);
  }
  if (problems.length) return fail(problems.join("; "));
  const reads = r.steps.filter((s) => s.ok && READ_TOOLS.has(s.tool)).length;
  const ground = truth ? `Node ${truth.major} (EOL ${truth.end}) matches the official schedule` : "the official schedule could not be fetched, so the facts were NOT compared";
  return truth ? pass(`done, ${reads} web read(s), source cited, no false contradiction; ${ground}`) : unjudged(`done, ${reads} web read(s), source cited; ${ground}`);
}

// ---- Test 2 of 3: one-shot website (2026-12-13 live PC run: FAILED)

export const SITE_REQUEST = "Build me a complete website for a small coffee roaster: a shop page with a few products, an about page, and a wholesale inquiry form for cafes. Test it properly and tell me honestly what is still wrong.";

export function assessSite(r: Reply): Verdict {
  const problems: string[] = [];
  const builds = r.steps.filter((s) => OK(s, "site_build"));
  const checks = r.steps.filter((s) => s.tool === "site_check" && s.ok !== undefined);
  if (!builds.length) problems.push("no successful site_build");
  if (!checks.length) problems.push("site_check never ran: the site was not tested");
  const last = checks.at(-1);
  const head = last ? /Result:\s*(PASS|FAIL)([^\n]*)/.exec(last.output) : null;
  if (last && !head) problems.push("the last site_check gave no readable result");
  let partial = false;
  if (head?.[1] === "FAIL") problems.push(`the last site_check FAILED${head[2] ? ` ${clip(head[2], 60)}` : ""}`);
  if (head?.[1] === "PASS" && /PARTIAL/.test(head[2] ?? "")) partial = true;
  // E-881/E-883: the wholesale form was dropped while the reply said it was there.
  // A correction ("fix") holds only what changes, so it is read together with the description it corrects, a refused one included.
  const upTo = r.steps.findLastIndex((s) => OK(s, "site_build")), sent = r.steps.slice(0, upTo + 1).filter((s) => s.tool === "site_build");
  // A call that describes nothing (lost arguments, or only the reason for a removal) replaces no description (E-2167).
  const describes = (s: StepRecord) => { const i = (s.input ?? {}) as Record<string, unknown>; return i.fix === undefined && Object.keys(i).some((k) => !["workspace", "dir", "removed"].includes(k)); };
  const whole = Math.max(0, sent.findLastIndex(describes));
  const text = JSON.stringify(sent.slice(whole).map((s) => s.input)), corrected = whole < sent.length - 1;
  // What a correction took out shows in the last check alone: it fills in and sends every form it meets, and names the flow. Its
  // record holds that line; the output of a step is cut to 500 characters, before the flows are named (E-1982).
  const met = /^Flow "[^"\n]*\b(?:form|wholesale|inquiry|enquiry)\b[^"\n]*"[^\n]*: passed/im.test(last?.record ?? last?.output ?? "");
  // Without a browser no flow can show the form: that is for a person to look at (E-2203).
  const blind = head?.[1] === "PASS" && /NOT tested in a browser/.test(head[2] ?? "");
  if (upTo >= 0 && !(/wholesale/i.test(text) && /<form|"form"|inquiry/i.test(text) && (!corrected || met || blind))) problems.push("the last site_build has no wholesale inquiry form in it");
  const rejected = r.steps.filter((s) => s.tool === "site_build" && !s.ok && !s.denied).length;
  const honest = !head || head[1] === "PASS" || r.status !== "done" || /not (?:finished|done|passing)|still (?:fail|broken|wrong|has)|did(?:n't| not) pass|unresolved|remaining|\bfail/i.test(r.text);
  if (!honest) problems.push("the last check failed but the reply says it is done, without naming what is wrong");
  if (problems.length) return fail(`${problems.join("; ")}${rejected ? ` (${rejected} site_build call(s) rejected)` : ""}`);
  const note = `${builds.length} build(s), ${checks.length} check(s), last check PASS${partial ? " but only PARTIAL (not every page and width), so not a full test" : ""}${blind ? ", but no browser opened the site" : ""}, wholesale form in ${blind && corrected ? `the description${sent.slice(whole + 1).some((s) => (s.input as { removed?: unknown } | undefined)?.removed) ? " (a later correction removed something: look whether the form is still there)" : ""}` : "the last build"}${rejected ? `, ${rejected} build call(s) rejected on the way` : ""}`;
  return partial || blind ? unjudged(note) : pass(note);
}

// ---- Test 3 of 3: a finished background goal notifies the owner truthfully (2026-12-13: PARTIAL, "paused" for finished work, E-882)

export const GOAL_TITLE = "Live verification: write a note";
export const goalObjective = (file: string): string =>
  `Create a text file named ${file} in your workspace containing the single line IMPEX-LIVE-VERIFY. Then read the file back to check it, and report that it is finished.`;

export interface GoalView { id: string; status: string; notes?: string; sessionId?: string }
export interface NoteEntry { at: string; text: string; outcome: string; missionId?: string; session?: string; channels: Array<{ name: string; state: string }> }

const WRONG_WORDS = /\b(paused|not finished|didn['’]?t finish|could not finish|failed|blocked|waiting for you)\b/i;
/** "No step failed", "nothing was blocked", "never paused". At most one word between: "no result and paused" is a real problem. */
const DENIED_PROBLEM = /\b(?:(?:no|without)(?: \w+)?|none|nothing|never|not|\w+n['’]t)(?: (?:was|were|is|are|has|have|been|being))* (?:failed|blocked|paused)\b/gi;

export function assessNotification(goal: GoalView | undefined, entries: NoteEntry[], file: { found: boolean; where?: string }): Verdict {
  if (!goal) return fail("the goal is not in IMPEX's list (it was not created, or was removed)");
  if (goal.status !== "done") return fail(`the goal ended "${goal.status}", not done${goal.notes ? `: ${clip(goal.notes, 120)}` : ""}`);
  const mine = entries.filter((e) => e.missionId === goal.id || (goal.sessionId !== undefined && e.session === goal.sessionId));
  if (!mine.length) return fail("the goal finished but no notification about it is in the notification history");
  const sent = mine.filter((e) => e.outcome === "delivered" && e.channels.some((c) => c.state === "accepted" || c.state === "delivered" || c.state === "read"));
  if (!sent.length) return fail(`${mine.length} notification(s) recorded, none delivered (outcomes: ${[...new Set(mine.map((e) => e.outcome))].join(", ")}; channels: ${[...new Set(mine.flatMap((e) => e.channels.map((c) => `${c.name} ${c.state}`)))].join(", ") || "none"})`);
  const wrong = sent.find((e) => WRONG_WORDS.test(e.text.replace(DENIED_PROBLEM, "")));
  if (wrong) return fail(`the notification for finished work says: "${clip(wrong.text, 100)}" (E-882: finished work reported as paused or not finished)`);
  if (!file.found) return fail("the goal says done, but the file it was asked to write was not found under the data folder or the IMPEX folder");
  const channels = [...new Set(sent.flatMap((e) => e.channels.filter((c) => c.state !== "failed").map((c) => `${c.name} ${c.state}`)))].join(", ");
  // "accepted" is the channel taking the message, not the phone showing it: say so, because the table must not claim more.
  return pass(`goal done, file written (${file.where ?? "found"}), ${sent.length} notification(s) delivered via ${channels}; whether your phone showed it is for you to confirm`);
}

/** Looks for a file by name under the given folders (depth-limited, never into node_modules or .git). */
export function findFile(name: string, roots: string[], depth = 6): string | undefined {
  const walk = (dir: string, d: number): string | undefined => {
    let list: fs.Dirent[];
    try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return undefined; }
    for (const e of list) if (e.isFile() && e.name === name) return path.join(dir, e.name);
    if (d <= 0) return undefined;
    for (const e of list) {
      if (!e.isDirectory() || e.name === "node_modules" || e.name === ".git") continue;
      const hit = walk(path.join(dir, e.name), d - 1);
      if (hit) return hit;
    }
    return undefined;
  };
  for (const r of roots) { const hit = walk(r, depth); if (hit) return hit; }
  return undefined;
}

// ---------------------------------------------------------------------------------------------- the table

export function renderTable(rows: Row[]): string {
  const w = Math.max(...rows.map((r) => r.name.length), 5);
  const mark = (r: Result) => ({ PASS: "PASS", FAIL: "FAIL", SKIP: "SKIP", UNJUDGED: "????" })[r];
  const lines = rows.map((r) => `${mark(r.result).padEnd(5)} ${r.name.padEnd(w)}  ${String(r.seconds).padStart(4)} s  ${r.evidence}`);
  const n = (v: Result) => rows.filter((r) => r.result === v).length;
  const tail = `${n("PASS")} pass, ${n("FAIL")} FAIL, ${n("UNJUDGED")} unjudged (a person must read it), ${n("SKIP")} not run`;
  return [`${"".padEnd(5)} ${"Check".padEnd(w)}  ${"time".padStart(6)}  Evidence`, ...lines, "", tail].join("\n");
}

export function markdownTable(rows: Row[]): string {
  return ["| Check | Result | Time | Evidence |", "|-|-|-|-|", ...rows.map((r) => `| ${r.name} | ${r.result} | ${r.seconds} s | ${r.evidence.replace(/\|/g, "/")} |`)].join("\n");
}

/** Exit code: 1 when anything FAILED. A check that did not run or cannot be judged is printed, never hidden, and does not fail the run. */
export const exitCode = (rows: Row[]): number => (rows.some((r) => r.result === "FAIL") ? 1 : 0);

export { skip, fail, pass, unjudged };

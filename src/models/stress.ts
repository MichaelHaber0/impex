// The stress test of IMPEX's own models (ADR-0398, E-1840): "do a stress test on all your models". Every free model gets
// one job the size of a real step of IMPEX's work, with a tool to use, and then a few quick questions all at once. The
// numbers are new each time and the answers are checked here, by arithmetic, so a model is never believed about itself.
// It costs nothing and leaves the chats their share: a tenth of a model's day at the most, and none of a day that is
// already half used. Providers are asked side by side, the models of one provider one after another.
import { relative } from "../shared/local-time.ts";
import type { ErrorKind } from "./errors.ts";
import { freeProvider } from "./free-providers.ts";
import { parseRateMessage, sharedAllowance, type Limits } from "./limits.ts";
import { calledAdd, PROBE_SYSTEM, PROBE_TOOL, type ProbeReply, type ProbeRequest } from "./scout.ts";

/** One model as the caller knows it: what it may be asked, and what is left of its free allowance. */
export interface StressModel {
  provider: string;
  model: string;
  /** The provider's name as people know it. */
  service: string;
  /** Can it be handed tools? Without them it does the big job in words. */
  tools: boolean;
  /** Never asked, and why, in plain words ("costs money"). */
  off?: string;
  /** Out of allowance for this long, and why. */
  restMs?: number;
  restWhy?: string;
  /** What is known of its own free allowance, and how much of it is used today. */
  limits?: Limits;
  used?: { requests: number; tokens: number };
  /** One daily allowance for all of its provider's models. */
  shared?: { requestsPerDay: number; used: number };
  /** The most reply tokens it may be asked for. */
  replyCap?: number;
  /** The longest request its provider takes, in characters. */
  requestChars?: number;
  /** Pause before the next model of the same provider. */
  gapMs?: number;
}

export interface StressTarget extends StressModel {
  /** Calls it may get: one big job, the rest quick questions. */
  calls: number;
  /** Characters of the big job. */
  chars: number;
  replyTokens: number;
  quickTokens: number;
  /** Not asked, and why. */
  skip?: string;
}

/** "limited": what it answered was right, its free limit stopped the rest. "shaky": some right, some wrong or failed. */
export type StressState = "works" | "slow" | "limited" | "shaky" | "down" | "untested";
export interface StressResult {
  provider: string;
  model: string;
  service: string;
  state: StressState;
  right: number;
  asked: number;
  /** How long the big job took (a quick question, when it could not take the big one). */
  ms?: number;
  why?: string;
  /** When its allowance is back. */
  until?: number;
  /** The failure behind "down". */
  kind?: ErrorKind;
}
export interface StressReport {
  at: number;
  ms: number;
  calls: number;
  stopped?: true;
  results: StressResult[];
}

/** The tool for it, on both lines. */
export const STRESS_TOOL = "stress_test_models";

/** What the caller knows better than the failure's kind says. */
export interface StressRefusal {
  /** The reason, in words for a person. */
  why?: string;
  /** The question never went out: nothing is known about the model. */
  unasked?: true;
  /** It holds for every model of this provider: the others are not asked. */
  all?: true;
}
export type StressReply = Extract<ProbeReply, { ok: true }> | (Extract<ProbeReply, { ok: false }> & StressRefusal);
/** One call to exactly this model, no other in its place. */
export type StressCall = (provider: string, model: string, req: ProbeRequest, signal?: AbortSignal) => Promise<StressReply>;

/** Groq's free plan (console.groq.com/docs/rate-limits) before its first reply says it; the others' as this repository knows them. */
export const knownLimits = (provider: string): Limits => (provider === "groq" ? { tpm: 8_000 } : freeProvider(provider)?.limits ?? {});

/** What one step of a real task weighs in the form free models get (test/unit/prompt-size.test.ts: 7,441 and 12,107). */
const JOB_CHARS = 12_000;
const QUICK = 3;
const SLOW_MS = 20_000;
export const CALL_TIMEOUT_MS = 60_000;
const BUDGET_MS = 240_000;
/** A model found down is left out of the work for this long. */
export const REST_MS = 2 * 3_600_000;
/** A rest this short is waited out, a longer one is reported. */
const SHORT_REST_MS = 90_000;
/** Careful: lists of numbers weigh more than prose. */
const CHARS_PER_TOKEN = 3;

const clamp = (n: number, low: number, high: number) => Math.max(low, Math.min(high, n));

/** What each model is asked, within its free allowance. */
export function planStress(models: StressModel[]): StressTarget[] {
  const room = new Map<string, number>();
  return models.map((m): StressTarget => {
    const { rpm, rpd, tpm, tpd } = m.limits ?? {};
    const tight = tpm !== undefined && tpm < 32_000; // the reply asked for counts against its minute
    let calls = Math.max(1, Math.min(1 + QUICK, rpm ?? Infinity, rpd ? Math.floor(rpd / 10) : Infinity));
    let skip = m.off;
    if (!skip && (m.restMs ?? 0) > SHORT_REST_MS) skip = m.restWhy ?? "its free allowance is used up for now";
    const keep = "the rest is kept for chats";
    if (!skip && rpd && (m.used?.requests ?? 0) >= rpd / 2) skip = `over half of today's ${rpd} free requests are used, ${keep}`;
    if (!skip && tpd && (m.used?.tokens ?? 0) >= tpd / 2) skip = `over half of today's free allowance is used, ${keep}`;
    if (!skip && m.shared) {
      const { requestsPerDay: day, used } = m.shared;
      if (!room.has(m.provider)) room.set(m.provider, used >= day / 2 ? 0 : Math.max(1, Math.round(day * 0.16)));
      const left = room.get(m.provider)!;
      calls = Math.min(calls, day < 100 ? 1 : calls, left);
      if (left <= 0) skip = `they share ${day} free requests a day, ${keep}`;
      else room.set(m.provider, left - calls);
    }
    const replyTokens = Math.floor(Math.min(tight ? clamp(tpm / 8, 512, 4_096) : 4_096, m.replyCap ?? Infinity));
    const quickTokens = Math.min(replyTokens, tight ? 512 : 2_048);
    const chars = Math.max(1_500, Math.floor(Math.min(
      JOB_CHARS,
      m.requestChars ? m.requestChars * 0.9 - 1_000 : Infinity,
      tight ? (tpm * 0.9 - replyTokens - (calls - 1) * (100 + quickTokens)) * CHARS_PER_TOKEN : Infinity,
      tpd ? (tpd / 10) * 0.7 * CHARS_PER_TOKEN : Infinity,
    )));
    return { ...m, calls, chars, replyTokens, quickTokens, ...(skip ? { skip } : {}) };
  });
}

// --- The questions ---------------------------------------------------------------------------------------------------

const GOODS = ["tea", "rice", "paper", "lamps", "chairs", "soap", "glass", "wool", "salt", "paint", "tiles", "rope"];
const PLACES = ["Lisbon", "Oslo", "Denver", "Kyoto", "Lima", "Cairo", "Perth", "Quebec", "Turin", "Dakar", "Boston", "Riga"];
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];

/** A list of orders to read from end to end: the two that count are in its two halves. */
function bigJob(chars: number, tools: boolean, random: () => number): { text: string; a: number; b: number } {
  const pick = (list: string[]) => list[Math.floor(random() * list.length)]!;
  const intro = "The orders of this week:\n";
  const ask = `\nExactly two of these orders end with RUSH. ${tools ? "Call the add tool once, with the numbers of boxes of those two orders." : "Add the numbers of boxes of those two orders and reply with the sum only."}`;
  const lines: string[] = [];
  const boxes: number[] = [];
  for (let size = intro.length + ask.length; size < chars; size += lines.at(-1)!.length + 1) {
    boxes.push(101 + Math.floor(random() * 899));
    lines.push(`Order ${lines.length + 1}: ${boxes.at(-1)} boxes of ${pick(GOODS)} to ${pick(PLACES)}, paid, leaves on ${pick(DAYS)}`);
  }
  const half = Math.floor(lines.length / 2);
  const first = Math.floor(random() * half);
  const second = half + Math.floor(random() * (lines.length - half));
  for (const i of [first, second]) lines[i] += ", RUSH";
  return { text: intro + lines.join("\n") + ask, a: boxes[first]!, b: boxes[second]! };
}

/** The sum stands in the answer as a whole number ("1,234" is 1234). */
const says = (text: string, sum: number) => new RegExp(`(?<!\\d)${sum}(?!\\d)`).test(text.slice(-4_000).replace(/(\d)[,.' \u202f](?=\d{3}(?!\d))/g, "$1"));

// --- What a failure means --------------------------------------------------------------------------------------------

type Failed = Extract<StressReply, { ok: false }>;

function fault(r: Failed): string {
  if (r.why) return r.why;
  const code = r.status ? ` (${r.status})` : "";
  switch (r.kind) {
    case "TIMEOUT": return `no answer within ${Math.round((r.ms >= 1_000 ? r.ms : CALL_TIMEOUT_MS) / 1000)} seconds`;
    case "SERVER": return `its service is failing${code}`;
    case "OVERLOADED": return `its service is overloaded${code}`;
    case "NETWORK": return "could not be reached";
    case "AUTH": return `refused the key${code}`;
    case "BILLING": return `now asks for money${code}, so I do not use it`;
    case "CONFIG": return r.status === 404 || r.status === 410 ? `no longer offered${code}` : `refused me${code}`;
    case "BAD_REQUEST": return `refused the question${code}`;
    case "BAD_OUTPUT": return "broke off its answer";
    case "TOO_LARGE": return "refuses a full-size job as too long";
    case "RATE_LIMIT": return "its free allowance is used up for now";
    default: return `failed${code}`;
  }
}

/** How long to wait before asking once more, or undefined when that would change nothing. */
function secondTry(r: Failed): number | undefined {
  if (r.all) return undefined;
  if (r.kind === "SERVER" || r.kind === "OVERLOADED" || r.kind === "NETWORK" || r.kind === "BAD_OUTPUT") return 3_000;
  if (r.kind !== "RATE_LIMIT" || sharedAllowance(r.message)) return undefined;
  const said = parseRateMessage(r.message);
  const wait = r.retryAfterMs ?? said.retryAfterMs;
  if (wait === undefined) return said.meter?.endsWith("d") ? undefined : 20_000;
  return wait <= SHORT_REST_MS ? wait + 500 : undefined;
}

/** Why a model was not asked, and when that is over. */
interface Missed { why: string; until?: number }

/** The provider said this to all of its models: the others are not asked for the same answer. */
function forAll(r: Failed, service: string): string | undefined {
  if (r.all) return fault(r);
  if (r.kind === "RATE_LIMIT" && sharedAllowance(r.message)) return `all ${service} models share one free allowance, and it is used up`;
  return r.kind === "AUTH" || r.kind === "BILLING" ? fault(r) : undefined;
}

// --- The run ---------------------------------------------------------------------------------------------------------

export interface StressProgress { done: number; total: number; services: Array<{ service: string; done: number; total: number }> }
export interface StressOptions {
  models: StressModel[];
  call: StressCall;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  /** After this long no further model is asked. */
  budgetMs?: number;
  signal?: AbortSignal;
  onProgress?: (p: StressProgress) => void;
}

export async function runStress(o: StressOptions): Promise<StressReport> {
  const now = o.now ?? Date.now;
  const random = o.random ?? Math.random;
  const at = now();
  const stopped = () => o.signal?.aborted === true;
  const stop = new Promise<void>((done) => (stopped() ? done() : o.signal?.addEventListener("abort", () => done(), { once: true })));
  const nap = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const sleep = (ms: number) => Promise.race([nap(ms), stop]);
  const timeLeft = () => (o.budgetMs ?? BUDGET_MS) - (now() - at);
  let calls = 0;
  const ask = async (t: StressTarget, text: string, maxTokens: number, tools = false): Promise<StressReply> => {
    calls++;
    try {
      return await o.call(t.provider, t.model, { system: PROBE_SYSTEM, messages: [{ role: "user", text }], tools: tools ? [PROBE_TOOL] : [], maxTokens }, o.signal);
    } catch (e) {
      return { ok: false, kind: "UNKNOWN", message: e instanceof Error ? e.message : String(e), ms: 0 };
    }
  };

  /** `ends`: why the other models of this provider are not asked. */
  async function one(t: StressTarget): Promise<{ result: StressResult; ends?: Missed }> {
    const base = { provider: t.provider, model: t.model, service: t.service };
    let right = 0, asked = 0, held = 0, bad = 0;
    let ms: number | undefined, until: number | undefined, kind: ErrorKind | undefined, ends: Missed | undefined;
    const why: string[] = [];
    const wrong = (reason: string) => { bad++; if (!why.includes(reason)) why.push(reason); };
    const failed = (r: Failed) => { kind = r.kind; wrong(fault(r)); };

    const job = bigJob(t.chars, t.tools, random);
    let r = await ask(t, job.text, t.replyTokens, t.tools);
    const wait = r.ok ? undefined : secondTry(r);
    if (wait !== undefined && !stopped() && wait < timeLeft()) {
      await sleep(wait);
      if (!stopped()) r = await ask(t, job.text, t.replyTokens, t.tools);
    }
    const out = (missed: Missed): StressResult => ({ ...base, state: "untested", right: 0, asked: 0, ...missed });
    if (!r.ok && stopped()) return { result: out({ why: "stopped before it answered" }) };
    if (!r.ok) {
      const back = r.retryAfterMs ?? parseRateMessage(r.message).retryAfterMs;
      if (r.kind === "RATE_LIMIT" && back !== undefined) until = now() + back;
      const all = forAll(r, t.service);
      if (all) ends = { why: all, ...(until !== undefined ? { until } : {}) };
      if (r.unasked) return { result: out({ why: fault(r), ...(until !== undefined ? { until } : {}) }), ...(ends ? { ends } : {}) };
    }
    asked = 1;
    let quick = t.calls - 1;
    if (r.ok) {
      ms = r.ms;
      if (t.tools ? r.toolCalls?.some((c) => calledAdd(c, job.a, job.b)) : says(r.text, job.a + job.b)) right++;
      else if (!r.text.trim() && !r.toolCalls?.length) wrong("gave an empty answer");
      else if (t.tools && !r.toolCalls?.length) wrong("did not use the tool it was given");
      else wrong("got the full-size job wrong");
    } else if (r.kind === "TOO_LARGE") {
      held++;
      why.push(fault(r));
      quick = Math.min(1, quick); // is it alive at all?
    } else {
      quick = 0;
      if (r.kind === "RATE_LIMIT") { held++; why.push(fault(r)); } else failed(r);
    }

    if (quick > 0 && !stopped() && timeLeft() > 0) {
      const sums = Array.from({ length: quick }, (_, i) => ({ a: 11 + 29 * i + Math.floor(random() * 29), b: 11 + Math.floor(random() * 88) }));
      const replies = await Promise.all(sums.map(({ a, b }) => ask(t, `What is ${a} + ${b}? Reply with the number only.`, t.quickTokens)));
      let limited = 0, off = 0;
      for (const [i, q] of replies.entries()) {
        if (!q.ok && stopped()) continue;
        asked++;
        if (q.ok) {
          ms ??= q.ms;
          if (says(q.text, sums[i]!.a + sums[i]!.b)) right++;
          else { bad++; off++; }
        } else if (q.kind === "RATE_LIMIT") { held++; limited++; } else failed(q);
      }
      if (off) why.push(`${off} wrong ${off === 1 ? "answer" : "answers"}`);
      if (limited) why.push(`its free limit stopped ${limited} of ${replies.length} quick questions sent at once`);
    }
    const state: StressState = bad ? (right ? "shaky" : "down") : held ? "limited" : (ms ?? 0) > SLOW_MS ? "slow" : "works";
    const result: StressResult = {
      ...base, state, right, asked, ...(ms !== undefined ? { ms } : {}), ...(why.length ? { why: why.join(", ") } : {}),
      ...(until !== undefined ? { until } : {}), ...(state === "down" && kind ? { kind } : {}),
    };
    return ends ? { result, ends } : { result };
  }

  const plan = planStress(o.models);
  const results: StressResult[] = plan.map((t) => ({
    provider: t.provider, model: t.model, service: t.service, state: "untested", right: 0, asked: 0,
    ...(t.skip ? { why: t.skip } : {}), ...(t.skip && !t.off && (t.restMs ?? 0) > SHORT_REST_MS ? { until: at + t.restMs! } : {}),
  }));
  const lanes = new Map<string, number[]>();
  plan.forEach((t, i) => { if (!t.skip) lanes.set(t.provider, [...(lanes.get(t.provider) ?? []), i]); });
  const services = [...lanes.values()].map((lane) => ({ service: plan[lane[0]!]!.service, done: 0, total: lane.length }));
  const tell = () => o.onProgress?.({ done: services.reduce((n, s) => n + s.done, 0), total: services.reduce((n, s) => n + s.total, 0), services: services.map((s) => ({ ...s })) });
  if (services.length) tell();
  await Promise.all([...lanes.values()].map(async (lane, l) => {
    let ends: Missed | undefined;
    for (const [nth, i] of lane.entries()) {
      const t = plan[i]!;
      if (!ends && !stopped() && timeLeft() > 0) {
        const pause = Math.max(nth ? (t.gapMs ?? 0) : 0, t.restMs ? t.restMs - (now() - at) : 0);
        if (pause > 0) await sleep(pause);
      }
      const missed = ends ?? (stopped() ? { why: "stopped before its turn" } : timeLeft() <= 0 ? { why: "not reached in the time for this test" } : undefined);
      if (missed) Object.assign(results[i]!, missed);
      else {
        const tested = await one(t);
        results[i] = tested.result;
        ends = tested.ends;
      }
      services[l]!.done++;
      tell();
    }
  }));
  return { at, ms: now() - at, calls, results, ...(stopped() ? { stopped: true as const } : {}) };
}

// --- What comes out of it --------------------------------------------------------------------------------------------

const keyOf = (r: StressResult) => `${r.provider}/${r.model}`;

/**
 * The models to leave out for a while, and those that did work and are wanted back. When none answered, the fault is
 * more likely the connection than all of them at once: then nobody is left out.
 */
export function stressRests(report: StressReport): { rest: string[]; back: string[] } {
  const back = report.results.filter((r) => r.right > 0).map(keyOf);
  if (!back.length) return { rest: [], back: [] };
  return { rest: report.results.filter((r) => r.state === "down" && r.kind !== "NETWORK").map(keyOf), back };
}

const shortName = (model: string) => model.split("/").at(-1)!.replace(/:free$/, "");
const secs = (ms: number) => (ms < 9_950 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 1000)} s`);
export function spell(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ""}`;
}
const models = (n: number) => `${n} ${n === 1 ? "model" : "models"}`;

function byService(list: StressResult[]): Array<[string, StressResult[]]> {
  const groups = new Map<string, StressResult[]>();
  for (const r of list) groups.set(r.service, [...(groups.get(r.service) ?? []), r]);
  return [...groups];
}

/** Good models, one line for each service, fastest first. */
function speeds(list: StressResult[], most: number): string[] {
  const fast = [...list].sort((a, b) => (a.ms ?? Infinity) - (b.ms ?? Infinity));
  return byService(fast).map(([service, own]) => {
    const shown = own.slice(0, most).map((r) => `${shortName(r.model)}${r.ms !== undefined ? ` ${secs(r.ms)}` : ""}`);
    return `${service}: ${shown.join(", ")}${own.length > most ? ` and ${own.length - most} more` : ""}`;
  });
}

/** Allowances that are back this close together are told as one, with the later time. */
const TOGETHER_MS = 15 * 60_000;

/** The others with the reason, models of one service with the same reason together. */
function reasons(list: StressResult[], when: (at: number) => string): string[] {
  return byService(list).flatMap(([service, own]) => {
    const same: Array<{ why: string; from?: number | undefined; until?: number | undefined; rs: StressResult[] }> = [];
    for (const r of [...own].sort((a, b) => (a.until ?? 0) - (b.until ?? 0))) {
      const why = r.why ?? "no reason given";
      const group = same.find((g) => g.why === why && (r.until === undefined ? g.from === undefined : g.from !== undefined && r.until - g.from <= TOGETHER_MS));
      if (group) { group.rs.push(r); group.until = r.until; } else same.push({ why, from: r.until, until: r.until, rs: [r] });
    }
    return same.map(({ why, until, rs }) => {
      const many = rs.length > 1;
      const names = many && (rs.length > 4 || rs[0]!.state === "untested") ? `, ${models(rs.length)}` : ` ${rs.map((r) => shortName(r.model)).join(", ")}`;
      return `${service}${names}: ${many ? why.replace(/\bits\b/g, "their").replace(/\brefuses\b/, "refuse") : why}${until !== undefined ? ` (back ${when(until)})` : ""}`;
    });
  });
}

export interface StressWords {
  /** The reader's own time, for "back 8:15 PM". Without it: "back in 3 h 5 min". */
  timeZone?: string | undefined;
  /** When it is read; a result can be hours old. */
  now?: number;
}

/** The result for a chat on a phone: how it went, then every model with its speed or its fault. */
export function stressText(report: StressReport, opts: StressWords = {}): string {
  const of = (...states: StressState[]) => report.results.filter((r) => states.includes(r.state));
  const tested = report.results.filter((r) => r.state !== "untested");
  const read = opts.now ?? report.at + report.ms;
  const when = (at: number) => {
    if (at <= read) return "by now";
    if (!opts.timeZone) return soon(at - read);
    const zone = { timeZone: opts.timeZone };
    const far = at - read > 20 * 3_600_000;
    return `${far ? new Intl.DateTimeFormat("en-US", { weekday: "short", ...zone }).format(at) + " " : ""}${new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", ...zone }).format(at).replace(/\u202f/g, " ")}`;
  };
  const block = (title: string, lines: string[]) => (lines.length ? [`${title}\n${lines.join("\n")}`] : []);
  const leftOut = block("Not tested:", reasons(of("untested"), when));
  if (!tested.length) return [report.stopped ? "The stress test was stopped before any model answered." : "No model could be tested right now.", ...leftOut].join("\n\n");

  const good = of("works"), slow = of("slow"), limited = of("limited"), shaky = of("shaky"), down = of("down");
  const head = `Stress test ${report.stopped ? "stopped" : "done"}: ${models(tested.length)} tested in ${spell(report.ms)} for $0.`;
  if (!tested.some((r) => r.right > 0) && !limited.length) {
    return [`${head} None of them answered right. When all of them fail at once it is more likely the connection than the models, so try again in a few minutes.`, ...block("What they said:", reasons(down, when)), ...leftOut].join("\n\n");
  }
  const count = [
    [good.length, "did everything right"], [slow.length, "right but slow"], [limited.length, "held back by a free limit"],
    [shaky.length, "got something wrong"], [down.length, "down"],
  ].filter(([n]) => n).map(([n, what]) => `${n} ${what}`).join(", ");
  const most = tested.length > 40 ? 5 : Infinity;
  const quickest = [...good, ...slow, ...limited].filter((r) => r.ms !== undefined && r.right > 0).sort((a, b) => a.ms! - b.ms!)[0];
  return [
    `${head} ${count}.\nEach got one full-size job, then up to ${QUICK} quick questions at once, as far as its free limit allows.`,
    ...block("Everything right:", speeds(good, most)),
    ...block("Right but slow:", speeds(slow, most)),
    ...block("Held back by a free limit:", reasons(limited, when)),
    ...block("Got something wrong:", reasons(shaky, when)),
    ...block("Down:", reasons(down, when)),
    ...leftOut,
    ...(quickest ? [`Fastest: ${quickest.service} ${shortName(quickest.model)}, ${secs(quickest.ms!)}.`] : []),
  ].join("\n\n");
}

/** The same with what follows from it: the models that are down rest, on both lines. */
export function stressAnswer(report: StressReport, opts: StressWords = {}): string {
  const { rest } = stressRests(report), text = stressText(report, opts);
  if (!rest.length || (opts.now ?? 0) >= report.at + report.ms + REST_MS) return text;
  return `${text}\n\nI leave ${rest.length === 1 ? "the one that is down" : `the ${rest.length} that are down`} out of my work for ${spellHours(REST_MS)}, the others take over.`;
}
const spellHours = (ms: number) => `${Math.round(ms / 3_600_000)} hours`;

/** "in 40 min", "in 3 h 5 min". */
export const soon = (ms: number) => relative(Math.ceil(ms / 60_000) * 60_000).replace(/ 0 (?:s|min|h)$/, "");
/** "20 min", "3 h": how old a result is. */
export const ageOf = (ms: number) => (ms < 90 * 60_000 ? `${Math.max(1, Math.round(ms / 60_000))} min` : `${Math.round(ms / 3_600_000)} h`);

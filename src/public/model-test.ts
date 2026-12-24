// The stress test of IMPEX's models on the public line (ADR-0398, E-1840). Anybody may ask for it, and nobody can use the
// free allowances up with it: one result serves everybody for some hours, a new one is made four times a day at the most
// and never takes a model past half of its day. The models get the test's own sums and nothing of anybody's. It runs as
// one of the person's background jobs (work.ts), so "status", "stop" and a restart work as for any other.
import type { DatabaseSync } from "node:sqlite";
import { setTimeout as pause } from "node:timers/promises";
import { z } from "zod";
import { classifyError } from "../models/errors.ts";
import { BROKER_PROVIDERS } from "../models/free-providers.ts";
import { BUDGETS } from "../models/scout.ts";
import { ageOf, knownLimits, REST_MS, runStress, soon, STRESS_TOOL, stressAnswer, stressRests, type StressCall, type StressModel, type StressRefusal, type StressReply, type StressReport } from "../models/stress.ts";
import type { ProviderAdapter, ProviderId } from "../models/types.ts";
import { NotAttempted } from "../tools/outcome.ts";
import type { Tool } from "../tools/registry.ts";
import { DAY, type Accounts } from "./accounts.ts";
import type { ModelGate, Standing } from "./model-gate.ts";
import { WORK_LIMITS, type StepInput, type StepResult, type WorkDesk } from "./work.ts";

const HOUR = 3_600_000;
/** A result this young answers anybody who asks; at a person's word a new one is made once it is an hour old. */
const FRESH_MS = 6 * HOUR, AGAIN_MS = HOUR;
const RUNS = { key: "model-test:runs", max: 4, window: DAY };
/** Of any day's allowance, whoever used it: the rest is kept for chats. */
const SHARE = 0.5;
/** The longest answer a chat asks for (conversation.ts), and how its size is estimated there. */
const REPLY_TOKENS = 2_000, CHARS_PER_TOKEN = 3.5;
/** How often a place at the provider is waited for before its model counts as not tested. */
const BUSY_TRIES = 8;
const FOLLOW = "I text you the result. \"Status\" shows how far it is, \"stop\" ends it.";

/** What the broker (src/billing/model-broker.ts) says when it did not ask the provider. */
const NOT_SENT: Record<string, StressRefusal & { why: string }> = {
  "pool-limit": { why: "the shared free allowance is used up for today", all: true },
  "not-connected": { why: "not connected on this server", all: true },
  stopped: { why: "switched off on this server", all: true },
  refused: { why: "not allowed on this server" },
  busy: { why: "its free allowance is used up for now" },
};

const untilMidnight = (now: number) => DAY - (now % DAY);
const keyOf = (m: Standing) => `${m.candidate.provider}/${m.candidate.model}`;

export interface ModelTestOptions {
  db: DatabaseSync;
  accounts: Pick<Accounts, "take" | "used">;
  gate: ModelGate;
  providers: (provider: string) => Pick<ProviderAdapter, "complete"> | undefined;
  zone?: (account: string) => string | undefined;
  now?: () => number;
  sleep?: (ms: number) => Promise<unknown>;
  log?: (event: string) => void;
}

export class ModelTest {
  private readonly o: ModelTestOptions;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  /** Until when the last test left a model out: a reason to test it again, which a used-up allowance is not. */
  private readonly rests = new Map<string, number>();

  constructor(o: ModelTestOptions) {
    this.o = o; this.now = o.now ?? Date.now;
    this.sleep = async (ms) => { await (o.sleep ?? pause)(ms); };
    o.db.exec("CREATE TABLE IF NOT EXISTS model_test (id INTEGER PRIMARY KEY CHECK (id = 1), report TEXT NOT NULL)");
  }

  /** The last complete result. It names models and nobody. */
  last(): StressReport | undefined {
    try {
      const r = this.o.db.prepare("SELECT report FROM model_test").get();
      return r ? JSON.parse(String(r.report)) as StressReport : undefined;
    } catch { return undefined; }
  }

  private words(account: string, r: StressReport): string {
    return stressAnswer(r, { timeZone: this.o.zone?.(account), now: this.now() });
  }
  private age(r: StressReport): number { return this.now() - r.at - r.ms; }

  /** The answer for whoever asks, at once: the last result when it will do, otherwise the test begins as a job of theirs. */
  ask(account: string, desk: Pick<WorkDesk, "start" | "runs">, said: string, again: boolean): string {
    const models = this.o.gate.standing(), on = models.filter((m) => !m.off).length;
    if (!on) return models.length ? "My AI is paused right now, so there is nothing to test. Ask me again later." : "No AI model is connected here right now, so there is nothing to test.";
    if (desk.runs(account, "models")) return `Your stress test is already running. ${FOLLOW}`;
    const last = this.last();
    if (last) {
      const age = this.age(last), ago = `${ageOf(age)} ago`, wait = age < AGAIN_MS ? `A new one is possible ${soon(AGAIN_MS - age)}.` : "";
      if (again && wait) return `I test my models once an hour at the most, because everybody shares their free allowance. ${wait} The last result is from ${ago}:\n\n${this.words(account, last)}`;
      if (!again && age < FRESH_MS) return `From ${ago}. ${wait || "Say \"stress test all your models again\" for a new one."}\n\n${this.words(account, last)}`;
    }
    if (this.o.accounts.used(RUNS.key, DAY, this.now()) >= RUNS.max) return this.spent(account);
    try {
      desk.start(account, { goal: "Stress test of my AI models", said, steps: ["Test every free AI model"], run: "models" });
    } catch (e) {
      if (!(e instanceof NotAttempted)) throw e;
      return `Not started yet: ${WORK_LIMITS.active} longer jobs of yours are still running, the most at once. Ask me again when one is done, or text "stop" to end them.`;
    }
    return `On it. I'm testing all ${on} free AI models I use with real questions, which takes a few minutes. ${FOLLOW}`;
  }

  private spent(account: string): string {
    const last = this.last(), now = this.now();
    const why = `I've tested my models ${RUNS.max} times today, the most their free allowance has room for beside the chats. A new test is possible ${soon(untilMidnight(now))}.`;
    return last ? `${why} The last result is from ${ageOf(this.age(last))} ago:\n\n${this.words(account, last)}` : why;
  }

  /** The job itself. A result that came in after this person asked is theirs too: two who ask together share one test. */
  async step(account: string, s: Pick<StepInput, "asked" | "signal" | "far">): Promise<StepResult> {
    const known = this.last();
    if (known && known.at + known.ms >= s.asked) return { reply: this.words(account, known) };
    if (!this.o.accounts.take([RUNS], this.now())) return { reply: this.spent(account) };
    const report = await this.run(s.signal, s.far);
    return report ? { reply: this.words(account, report) } : { reply: "", limited: "busy" };
  }

  /** Undefined: stopped before the end. Half a test is nobody's result. */
  private async run(signal: AbortSignal, far?: (words: string) => void): Promise<StressReport | undefined> {
    const { gate } = this.o, models = gate.standing();
    const stopped = new Promise<undefined>((done) => (signal.aborted ? done(undefined) : signal.addEventListener("abort", () => done(undefined), { once: true })));
    const report = await Promise.race([stopped, runStress({
      models: this.targets(models), call: this.call(new Map(models.map((m) => [keyOf(m), m]))), now: this.now, sleep: this.sleep, signal,
      onProgress: (p) => far?.(`${p.done} of ${p.total} models tested`),
    })]);
    if (!report || report.stopped) return undefined;
    const { rest, back } = stressRests(report), until = this.now() + REST_MS;
    for (const m of models) {
      const key = keyOf(m), { provider, model } = m.candidate;
      if (rest.includes(key)) { gate.coolDown(provider, model, until); this.rests.set(key, until); }
      else if (back.includes(key)) { gate.coolDown(provider, model, 0); this.rests.delete(key); }
    }
    this.o.db.prepare("INSERT INTO model_test VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET report = excluded.report").run(JSON.stringify(report));
    this.o.log?.("public_model_test");
    return report;
  }

  /** The models as the test sees them: what each may be asked, and what is left of the day. */
  private targets(models: Standing[]): StressModel[] {
    const now = this.now();
    return models.map((m) => {
      const { candidate: c, own, provider: pool } = m;
      const about = BROKER_PROVIDERS.find((p) => p.id === c.provider), known = knownLimits(c.provider);
      const siblings = models.filter((x) => x.candidate.provider === c.provider).length;
      // Tokens: its own allowance or its part of the provider's, whichever is less, used as far as the fuller of the two.
      const tpd = Math.min(own?.tokensPerDay ?? Infinity, pool.tokensPerDay / siblings);
      const full = Math.max(pool.tokens / pool.tokensPerDay, own ? own.tokens / own.tokensPerDay : 0);
      const rest = this.rests.get(keyOf(m)) === m.restUntil ? 0 : m.restUntil - now;
      return {
        provider: c.provider, model: c.model, service: about?.name ?? c.provider[0]!.toUpperCase() + c.provider.slice(1), tools: c.tools,
        limits: { ...known, tpd, ...(own ? { rpd: own.requestsPerDay } : {}) }, used: { requests: own?.requests ?? 0, tokens: full * tpd },
        shared: { requestsPerDay: pool.requestsPerDay, used: pool.requests },
        ...(m.off ? { off: "switched off" } : {}), ...(rest > 0 ? { restMs: rest } : {}),
        replyCap: Math.min(REPLY_TOKENS, about?.maxOutputTokens ?? Infinity),
        requestChars: Math.min(about?.requestChars ?? Infinity, (c.context - REPLY_TOKENS) * 3), gapMs: BUDGETS[c.provider]?.gapMs ?? 1_000,
      };
    });
  }

  /** One question to exactly this model, counted in the day's pools like a chat's, and only while half of them is left. */
  private call(models: Map<string, Standing>): StressCall {
    const { gate, providers } = this.o;
    return async (provider, model, req, stop): Promise<StressReply> => {
      const c = models.get(`${provider}/${model}`)!.candidate, adapter = providers(provider);
      const unasked = (r: StressRefusal, retryAfterMs?: number): StressReply => ({ ok: false, kind: retryAfterMs === undefined ? "CONFIG" : "RATE_LIMIT", message: "", ms: 0, unasked: true, ...r, ...(retryAfterMs !== undefined ? { retryAfterMs } : {}) });
      if (!adapter) return unasked(NOT_SENT["not-connected"]!);
      // The broker gives up after 25 seconds, for an open endpoint after 110 (ADR-0175).
      const slow = gate.lastResort(provider);
      const chars = req.system.length + req.messages.reduce((n, m) => n + m.text.length, 0) + (req.tools.length ? JSON.stringify(req.tools).length : 0);
      for (let tries = 1; ; tries++) {
        const settle = gate.reserve(c, chars / CHARS_PER_TOKEN + req.maxTokens, SHARE);
        if (!settle) return unasked({ why: "half of today's free allowance is used, the rest is kept for chats" }, untilMidnight(this.now()));
        const began = this.now(), timeout = AbortSignal.timeout(slow ? 110_000 : 45_000);
        try {
          const r = await adapter.complete({
            model: { provider: provider as ProviderId, id: model, maxOutputTokens: req.maxTokens, priceUsdPerMTok: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, pricesCheckedOn: "gate" },
            system: req.system, messages: req.messages, maxTokens: req.maxTokens, ...(req.tools.length ? { tools: req.tools } : {}), signal: stop ? AbortSignal.any([stop, timeout]) : timeout,
          });
          const used = (r.tokens?.input ?? 0) + (r.tokens?.output ?? 0);
          if (used) settle(used);
          return { ok: true, text: r.text, ms: this.now() - began, ...(r.toolCalls ? { toolCalls: r.toolCalls } : {}) };
        } catch (e) {
          const me = classifyError(e, provider as ProviderId, stop ? { user: stop, timeout } : { timeout }), ms = this.now() - began;
          const said = /^model broker: ([\w-]+)$/.exec(me.message)?.[1] ?? "", wait = me.retryAfterMs;
          const refusal = NOT_SENT[said];
          if (refusal || me.kind === "NETWORK") settle(); // nothing was used of the allowance
          if (said === "busy" && wait !== undefined && wait <= 5_000) {
            if (tries < BUSY_TRIES && !stop?.aborted) { await this.sleep(wait * (0.7 + Math.random() * 0.6)); continue; }
            return unasked({ why: "its places were taken by other questions the whole time" }, wait);
          }
          if (said === "pool-limit") gate.exhausted(provider, this.now() + untilMidnight(this.now()));
          if (refusal) return unasked(refusal, me.kind === "RATE_LIMIT" ? wait ?? untilMidnight(this.now()) : undefined);
          const late = said === "provider" && me.status === 502 && ms >= (slow ? 109_500 : 24_500);
          // After a refusal that names no time the broker leaves the model alone for a minute.
          const back = wait ?? (me.kind === "RATE_LIMIT" ? 60_000 : undefined);
          return { ok: false, kind: late ? "TIMEOUT" : me.kind, message: me.message, ms, ...(me.status !== undefined ? { status: me.status } : {}), ...(back !== undefined ? { retryAfterMs: back } : {}) };
        }
      }
    };
  }
}

const input = z.object({ again: z.boolean().optional().describe("true when the user wants a new run, not the last result") }).strict();

/** For a wish in other words than the fixed ones (src/shared/model-test-words.ts), or with more to it. */
export function modelTestTool(o: { account: string; test: ModelTest; desk: WorkDesk; userText: string; tainted: () => boolean }): Tool<z.infer<typeof input>> {
  return {
    name: STRESS_TOOL, risk: "reversible", input,
    description: "Stress test, benchmark or speed test all of IMPEX's own AI models: which work, how fast each is, which are at a limit or down. Gives the last result, or starts the test in the background; then its result is texted in a few minutes.",
    async run({ again }) {
      if (o.tainted()) throw new NotAttempted("Not started: I only start this in a message where I have not read web pages, mail or files yet. Ask the user to say it again.");
      return o.test.ask(o.account, o.desk, o.userText, again === true);
    },
  };
}

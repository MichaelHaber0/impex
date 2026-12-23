// The stress test in the owner's IMPEX (ADR-0398): which models there are and what is left of their allowance, one test at
// a time, the last result kept for an hour, and what the result changes: a model that is down is left out of the next
// tasks for a while, one that works comes back.
import type { ModelRow } from "../app.ts";
import { jsonFile, objectOf } from "../shared/json-store.ts";
import type { Logger } from "../shared/logger.ts";
import { ModelError } from "./errors.ts";
import { freeProvider } from "./free-providers.ts";
import type { Ledger } from "./limits.ts";
import type { Registry } from "./registry.ts";
import { accountHoldKey, benchHoldKey } from "./router.ts";
import { BUDGETS } from "./scout.ts";
import { runStress, spell, stressRests, stressText, type StressCall, type StressModel, type StressProgress, type StressReport } from "./stress.ts";

/** A result this young is given again: the models have not changed, and a new run spends his allowance. */
const FRESH_MS = 3_600_000;
const REST_MS = 2 * 3_600_000;
/** Groq's free plan (console.groq.com/docs/rate-limits), until its first reply says it: a first question over it is refused. */
const GROQ_TPM = 8_000;

export interface StressRunOptions { again?: boolean; signal?: AbortSignal; onProgress?: (p: StressProgress) => void }
export interface StressAnswer { text: string; report: StressReport; reused: boolean }
export interface StressDesk { run(opts?: StressRunOptions): Promise<StressAnswer>; last(): StressReport | undefined }

export interface StressDeskOptions {
  rows(): ModelRow[];
  registry: Registry;
  ledger: Ledger;
  call: StressCall;
  /** Where the last result is kept. */
  file: string;
  logger: Logger;
  now: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** His own time, for "back at 8:15 PM". */
  timeZone?: () => string | undefined;
}

const RESTS: Array<[RegExp, string]> = [
  [/daily/, "today's free allowance is used up"],
  [/minute/, "this minute's free allowance is used up"],
  [/in a row/, "its provider has refused every try lately"],
];

/** The rotation as the test sees it. A rest for failing is a reason to test a model, a used-up allowance is not. */
export function stressModels(rows: ModelRow[], o: Pick<StressDeskOptions, "registry" | "ledger" | "now">): StressModel[] {
  const { ledger, registry } = o;
  const usage = ledger.snapshot();
  return rows.map((m): StressModel => {
    const key = `${m.provider}/${m.model}`;
    const about = freeProvider(m.provider);
    const shared = ledger.held(accountHoldKey(m.provider));
    const own = ledger.waitMs(key, 500);
    const rest = Math.max(Number.isFinite(own) ? own : 0, shared ? shared.untilMs - o.now() : 0);
    const said = shared ? `the free allowance all ${m.providerName} models share is used up` : RESTS.find(([re]) => re.test(m.why ?? ""))?.[1];
    const limits = ledger.limitsOf(key);
    const cap = ledger.replyCap(key);
    const takes = [registry.has(m.provider) ? registry.get(m.provider).maxRequestChars : undefined, about?.requestChars].filter((n) => n !== undefined);
    return {
      provider: m.provider, model: m.model, service: m.providerName, tools: true,
      limits: m.provider === "groq" ? { tpm: GROQ_TPM, ...limits } : limits, used: m.day,
      ...(m.free ? {} : { off: "costs money" }),
      ...(rest > 0 ? { restMs: rest, ...(said ? { restWhy: said } : {}) } : {}),
      ...(about?.sharedDay ? { shared: { requestsPerDay: about.sharedDay, used: usage.reduce((n, u) => n + (u.key.startsWith(`${m.provider}/`) ? u.day.requests : 0), 0) } } : {}),
      ...(cap !== undefined ? { replyCap: cap } : {}),
      ...(takes.length ? { requestChars: Math.min(...takes) } : {}),
      gapMs: BUDGETS[m.provider]?.gapMs ?? 1_000,
    };
  });
}

export function createStressDesk(o: StressDeskOptions): StressDesk {
  const store = jsonFile<StressReport | undefined>(o.file, {
    parse: (data) => {
      const r = objectOf(data) as unknown as StressReport;
      if (typeof r.at !== "number" || !Array.isArray(r.results)) throw new Error("not a stress test");
      return r;
    },
    empty: () => undefined, holds: "last stress test of the models", backup: false, now: o.now, warn: (detail) => o.logger.warn("model_stress_file", { detail }),
  });
  const last = () => { try { return store.read(); } catch { return undefined; } };
  let current: { done: Promise<StressReport>; stop: AbortController; waiting: number; watch: Set<(p: StressProgress) => void> } | undefined;

  function start() {
    const stop = new AbortController();
    const watch = new Set<(p: StressProgress) => void>();
    const done = runStress({
      models: stressModels(o.rows(), o), call: o.call, now: o.now, signal: stop.signal, ...(o.sleep ? { sleep: o.sleep } : {}),
      onProgress: (p) => { for (const w of watch) w(p); },
    }).then((report) => {
      if (report.stopped) return report; // half a test is not a result to give again
      const { rest, back } = stressRests(report);
      for (const key of rest) o.ledger.hold(benchHoldKey(key), "down in the stress test", REST_MS);
      for (const key of back) o.ledger.release(benchHoldKey(key));
      o.logger.info("model_stress", { ms: report.ms, calls: report.calls, ...Object.fromEntries(["works", "slow", "limited", "shaky", "down", "untested"].map((s) => [s, report.results.filter((r) => r.state === s).length])) });
      try { store.write(report); } catch (e) { o.logger.warn("model_stress_file", { detail: e instanceof Error ? e.message : String(e) }); }
      return report;
    }).finally(() => { current = undefined; });
    done.catch(() => {}); // told to those who wait for it
    return { done, stop, waiting: 0, watch };
  }

  function words(report: StressReport): string {
    const zone = o.timeZone?.();
    const text = stressText(report, zone ? { timeZone: zone } : {});
    const { rest } = stressRests(report);
    return rest.length ? `${text}\n\nI leave ${rest.length === 1 ? "the one that is down" : `the ${rest.length} that are down`} out of my work for 2 hours, the others take over.` : text;
  }

  return {
    last,
    async run({ again = false, signal, onProgress } = {}) {
      const known = again || current ? undefined : last();
      const age = known ? o.now() - known.at - known.ms : Infinity;
      if (known && age < FRESH_MS) {
        return { report: known, reused: true, text: age < 60_000 ? words(known) : `From ${spell(Math.round(age / 60_000) * 60_000)} ago (say "stress test all your models again" for a new one).\n\n${words(known)}` };
      }
      const mine = (current ??= start());
      mine.waiting++;
      if (onProgress) mine.watch.add(onProgress);
      let quit: (() => void) | undefined;
      const stopped = new Promise<never>((_ok, no) => {
        quit = () => no(new ModelError("CANCELLED", "Cancelled."));
        if (signal?.aborted) quit();
        else signal?.addEventListener("abort", quit, { once: true });
      });
      try {
        const report = await (signal ? Promise.race([mine.done, stopped]) : mine.done);
        if (signal?.aborted) throw new ModelError("CANCELLED", "Cancelled.");
        return { report, reused: false, text: words(report) };
      } finally {
        if (quit) signal?.removeEventListener("abort", quit);
        if (onProgress) mine.watch.delete(onProgress);
        // Nobody waits for it any more: no further model is asked.
        if (--mine.waiting === 0 && signal?.aborted) mine.stop.abort();
      }
    },
  };
}

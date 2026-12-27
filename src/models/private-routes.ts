// Which free model can take the owner's private business data right now (E-610, ADR-0221).
//
// Business data (mail, contacts, customer records) goes only to providers whose own terms rule out training and human
// review (S-02, `keepsDataPrivate`). On a machine that has none of them set up, every business playbook failed late,
// after the mail was read (benchmark 2026-12-13, E-420: five of eight playbooks). This module answers, from what the
// router already knows and without a model call, three questions:
//   1. Which private-safe route is there, and is it usable, too small for a business step, resting, off or not set up?
//   2. If none can answer, what exactly can the owner add for free?
//   3. Should a task that is about to read private data be stopped first, plainly, instead of failing later?
// It never relaxes the rule: no route here lists a provider that may train on what it is sent.
import type { DirectiveGate } from "../directives/store.ts";

/** About what one step of mail or customer work weighs: the fixed prompt plus a few messages (E-109: 13,500 tokens measured). */
export const BUSINESS_STEP_TOKENS = 14_000;
/** A route that frees up within this long counts as usable (a per-minute limit); beyond it a task cannot wait for it. */
export const PRIVATE_WAIT_MS = 10 * 60_000;
/** A task makes a handful of model calls: a route that allows fewer requests a day than this cannot carry one. */
export const MIN_REQUESTS_PER_DAY = 10;

export type RouteId = "ollama" | "groq" | "cerebras" | "cloudflare" | "ovh" | "modelhost" | "custom";
export type RouteState =
  /** A model on it can take a business step now (or within minutes). */
  | "usable"
  /** Set up, but its free allowance per minute is below one business step: only short steps fit. */
  | "tight"
  /** Set up, but its free allowance is a few requests a day (or a year): too few for one task. */
  | "scarce"
  /** Set up, and resting for longer than a task can wait. */
  | "resting"
  /** Set up, but switched off (its key was refused, or the service is gone). */
  | "off"
  /** Nothing of it is set up. */
  | "not-set-up";

export interface PrivateRoute {
  id: RouteId;
  name: string;
  state: RouteState;
  /** One plain sentence: why it is in this state. */
  detail: string;
  /** What to add, for free, when it is not set up (or is off). */
  add?: string;
  /** The provider whose key box the Models and status pages show, when it takes a key. */
  keyProvider?: string;
  /** Where the free key is made. */
  url?: string;
}

/** One model of the rotation, as `Router.models()` states it (only the fields used here). */
export interface PrivateModelRow {
  provider: string;
  model: string;
  state: "ready" | "resting" | "off";
  readyInMs: number;
  keepsPrivate: boolean;
  limits?: { tpm?: number; rpd?: number };
  reason?: string;
}

export interface PrivateRoutesInput {
  /** Michael's setting (`privateRouting`): "strict" is the default. */
  mode: "strict" | "off";
  /** Providers set up (a key, or a local endpoint). */
  on: ReadonlySet<string>;
  /** The live rotation. Without it the report says what is set up, not whether it answers. */
  models?: readonly PrivateModelRow[];
  /** Models of a local Ollama that answers on this computer although IMPEX is not set to use it (doctor's probe). */
  ollamaSeen?: readonly string[];
}

export interface PrivateRoutesReport {
  mode: "strict" | "off";
  routes: PrivateRoute[];
  /** Some route can take a business step now. */
  ready: boolean;
  /** Strict, and no route can answer within PRIVATE_WAIT_MS: private work cannot run (and is stopped before it starts). */
  blocked: boolean;
  /** Whether the report knows how the models stand (false: only what is set up). */
  live: boolean;
  /** The state in plain words, for the status page, doctor and the refusal. */
  summary: string;
  /** What to add, for free, in the order worth doing. */
  add: string[];
}

interface Spec {
  id: RouteId;
  name: string;
  /** The free allowance per minute when it is known and below a business step, before the router has learned its own. */
  typicalTpm?: number;
  /** The free allowance in requests a day when it is known to be a handful. */
  typicalRpd?: number;
  add?: string;
  /** What "not set up" says when there is nothing free to suggest. */
  note?: string;
  keyProvider?: string;
  url?: string;
}

// The providers whose terms rule out training (PROVIDER_TERMS), in the order worth trying: the computer's own model
// keeps everything here; then the keyed free tiers the owner may already have; the keyless OVH route last (one request
// a year, measured 2026-12-06). Anthropic is paid and never used at $0. His own endpoint (`custom`) counts only when he says
// it keeps what it is sent private (IMPEX_CUSTOM_PRIVATE), and is listed only when he has one.
const SPECS: readonly Spec[] = [
  {
    id: "ollama", name: "Ollama on this computer",
    add: "Install Ollama (ollama.com, free) and one small model, for example `ollama pull qwen3:4b`. It runs on this computer and nothing leaves it; without a graphics card it is slow but it works. Then press Check now.",
  },
  {
    id: "groq", name: "Groq", typicalTpm: 8_000, keyProvider: "groq", url: "https://console.groq.com/keys",
    add: "Add a free Groq key (console.groq.com/keys, about two minutes). Its free plan allows about 8,000 tokens a minute for each model, so it takes short steps only; Ollama on this computer takes longer ones.",
  },
  // Cerebras's free tier needs a card for a new account since late 2026 (ADR-0160, 402 measured 2026-12-09): never suggested
  // as a free thing to add, but a key the owner already has is used and counted.
  {
    id: "cerebras", name: "Cerebras", keyProvider: "cerebras", url: "https://cloud.cerebras.ai",
    note: "Not set up. A new Cerebras account now needs a card (ADR-0160), so it is not suggested; a key you already have works as soon as it is added on the Models page.",
  },
  {
    id: "cloudflare", name: "Cloudflare Workers AI", keyProvider: "cloudflare", url: "https://dash.cloudflare.com",
    add: "Add a free Cloudflare account's Workers AI token and account ID (dash.cloudflare.com): about 10,000 Neurons a day, a few business steps a day, and its terms rule out training.",
  },
  // One request per model per YEAR on the anonymous tier (x-ratelimit-limit-year: 1, measured 2026-12-06): it answers once,
  // which is a rest in practice, not a route.
  { id: "ovh", name: "OVHcloud (no key)", typicalRpd: 1 },
];
/** Named only when he has one: it is asked when none of the others can answer (ADR-0416). */
const OWN_SERVER: Spec = { id: "modelhost", name: "Your own model server" };
const OWN_ENDPOINT: Spec = {
  id: "custom", name: "Your own model endpoint",
  add: "If nobody but you sees what your own endpoint is sent (a model on your own computer), add the line IMPEX_CUSTOM_PRIVATE=on to .env and restart IMPEX.",
};

const span = (ms: number): string =>
  ms < 90_000 ? `${Math.ceil(ms / 1000)} seconds` : ms <= 180 * 60_000 ? `${Math.ceil(ms / 60_000)} minutes` : ms <= 72 * 3_600_000 ? `${Math.round(ms / 3_600_000)} hours` : `${Math.round(ms / 86_400_000)} days`;
const listed = (names: string[]): string => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

function routeOf(spec: Spec, input: PrivateRoutesInput): PrivateRoute {
  const base = { id: spec.id, name: spec.name, ...(spec.keyProvider ? { keyProvider: spec.keyProvider } : {}), ...(spec.url ? { url: spec.url } : {}) };
  const on = input.on.has(spec.id);
  const rows = (input.models ?? []).filter((m) => m.provider === spec.id && m.keepsPrivate);
  const live = input.models !== undefined;

  if (spec.id === "ollama" && !on && input.ollamaSeen?.length) {
    return { ...base, state: "not-set-up", detail: `Ollama is running on this computer with ${input.ollamaSeen.length === 1 ? "a model" : `${input.ollamaSeen.length} models`} (${input.ollamaSeen.slice(0, 3).join(", ")}), but IMPEX is not set to use it.`,
      add: `Add the line OLLAMA_MODEL=${input.ollamaSeen[0]} to .env (or press the Ollama button on the Models page) and restart IMPEX: then business work can run on it, here, for free.` };
  }
  if (!on) return { ...base, state: "not-set-up", detail: spec.note ?? "Not set up.", ...(spec.add ? { add: spec.add } : {}) };
  if (live && rows.length === 0) {
    // On, but nothing of it in the rotation that keeps data private (no model installed, or only -cloud ones).
    if (spec.id === "custom") return { ...base, state: "not-set-up", detail: "Set up, but not said to keep what it is sent private, so business data stays off it.", add: spec.add! };
    return { ...base, state: "not-set-up", detail: spec.id === "ollama" ? "Ollama is set up, but no model that stays on this computer is in the rotation (a -cloud model runs on ollama.com and is not used for business data)." : "Switched on, but no model of it is in the rotation yet.",
      ...(spec.add ? { add: spec.add } : {}) };
  }
  // Requests a day: a route that allows a handful cannot carry a task, whatever its state this minute.
  const rpds = rows.length ? rows.map((r) => r.limits?.rpd ?? spec.typicalRpd) : [spec.typicalRpd];
  if (rpds.every((n): n is number => typeof n === "number") && Math.max(...rpds) < MIN_REQUESTS_PER_DAY) {
    const cap = Math.max(...rpds);
    return { ...base, state: "scarce", detail: `Set up, but its free allowance is ${cap === 1 ? "one request" : `${cap} requests`} per model ${spec.typicalRpd === 1 && cap === 1 ? "a year" : "a day"}: too few for a task that makes several model calls.` };
  }
  // Allowance per minute: what the router learned, else what the plan is known to give. Below a business step it is tight.
  const tpms = rows.map((r) => r.limits?.tpm ?? spec.typicalTpm);
  const known = rows.length ? tpms : [spec.typicalTpm];
  if (known.every((n): n is number => typeof n === "number") && Math.max(...known) < BUSINESS_STEP_TOKENS) {
    const cap = Math.max(...known);
    return { ...base, state: "tight", detail: `Set up, but its free allowance is about ${cap.toLocaleString("en-US")} tokens a minute and one step of mail or customer work weighs about ${BUSINESS_STEP_TOKENS.toLocaleString("en-US")}: only short steps fit.` };
  }
  if (!live) return { ...base, state: "usable", detail: "Set up. Whether it answers has not been checked." };
  const answering = rows.filter((r) => r.state === "ready" || (r.state === "resting" && r.readyInMs <= PRIVATE_WAIT_MS));
  if (answering.length) return { ...base, state: "usable", detail: answering.some((r) => r.state === "ready") ? "A model on it can take a business step now." : `A model on it is free again in about ${span(Math.min(...answering.map((r) => r.readyInMs)))}.` };
  const resting = rows.filter((r) => r.state === "resting");
  if (resting.length) return { ...base, state: "resting", detail: `Every model on it is resting; the first is free again in about ${span(Math.min(...resting.map((r) => r.readyInMs)))}.` };
  const why = rows.find((r) => r.reason)?.reason;
  return { ...base, state: "off", detail: `Its models are switched off${why ? `: ${why}` : ""}.`, ...(spec.add ? { add: spec.add } : {}) };
}

export function privateRoutes(input: PrivateRoutesInput): PrivateRoutesReport {
  const routes = [...SPECS, ...(input.on.has("modelhost") ? [OWN_SERVER] : []), ...(input.on.has("custom") ? [OWN_ENDPOINT] : [])].map((s) => routeOf(s, input));
  const live = input.models !== undefined;
  const usable = routes.filter((r) => r.state === "usable");
  const tight = routes.filter((r) => r.state === "tight");
  const add = routes.filter((r) => (r.state === "not-set-up" || r.state === "off") && r.add).map((r) => r.add!);
  const ready = usable.length > 0;
  const blocked = input.mode === "strict" && !ready && tight.length === 0;

  let summary: string;
  if (input.mode === "off") {
    summary = "Private routing is off: your business data (mail, contacts, customer records) may be sent to any model, including free ones whose terms allow training on it. Switch it on on the Models page.";
  } else if (ready) {
    summary = `Business data stays on models that keep it private: ${listed(usable.map((r) => r.name))}${live ? "" : " (set up; not checked live)"}.${tight.length ? ` ${listed(tight.map((r) => r.name))} takes short steps only.` : ""}`;
  } else if (tight.length) {
    summary = `Only ${listed(tight.map((r) => r.name))} keeps business data private, and its free allowance fits short steps only; long mail or customer work may fail until a larger private route is added.`;
  } else {
    const why = [
      ...routes.filter((r) => r.state === "resting").map((r) => `${r.name} is resting`),
      ...routes.filter((r) => r.state === "scarce").map((r) => `${r.name} allows too few requests`),
    ];
    summary = `No model that keeps your business data private can answer${why.length ? ` right now (${listed(why)})` : ""}. Work that reads mail, contacts or customer records is stopped before it starts, and nothing is sent to a model that may train on it. ${add.length ? "Free ways to fix it: " + listed(routes.filter((r) => r.add && (r.state === "not-set-up" || r.state === "off")).map((r) => r.name)) + "." : "Try again later."}`;
  }
  return { mode: input.mode, routes, ready, blocked, live, summary, add };
}

/** The words that stop a task before it reads private data: what was held, what of the request still runs, and to say it plainly. */
export function privateBlockText(report: PrivateRoutesReport, stillRuns?: string): string {
  return `Not run: ${report.summary} ${report.add.length ? `What can be added, for free: ${report.add.join(" ")} ` : ""}Do the rest of his request if it needs none of this data.${stillRuns ? ` ${stillRuns}` : ""} Tell Michael this plainly in your answer and say what you could not do. Do not try another way to read this data and never suggest sending it to a model that may train on it; he can also switch private routing off on the Models page if he accepts that.`;
}

/**
 * Wraps the directive gate: a call to a tool that returns private data is held while no model that keeps it private can
 * answer (E-610). Without this the task reads the mail first, holds it, and only then finds no model to think with.
 * `stillRuns`: the part of this request that needs no private data, in one sentence (E-1477: told only to stop, a task that
 * had looked at the calendar first never sent the mail he had dictated).
 */
export function withPrivateRouteHold(gate: DirectiveGate, o: { isPrivateTool: (name: string, input: unknown) => boolean; report: () => PrivateRoutesReport; stillRuns?: () => string | undefined }): DirectiveGate {
  return {
    check: (call) => {
      const held = gate.check(call);
      if (held || !o.isPrivateTool(call.tool, call.input)) return held;
      const r = o.report();
      return r.blocked ? { rule: "private-route", text: privateBlockText(r, o.stillRuns?.()) } : undefined;
    },
    ...(gate.review ? { review: (call) => gate.review!(call) } : {}),
    ...(gate.ran ? { ran: (call, done) => gate.ran!(call, done) } : {}),
  };
}

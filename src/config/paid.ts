// Services that bill per use outside the model budget (ADR-0094, E-85, E-89): the one list of them and the one rule for
// when they may run. A paid tool declares its service (`Tool.paid`) and the tool registry refuses it unless this rule
// allows it; channels that bill (SMS, the ElevenLabs voice) are wired only when it does. The rule: only when Michael
// named the service in IMPEX_PAID_SERVICES. A daily budget above $0 does not open one (owner, 2026-12-05: "Nothing goes
// above $0"): the budget meters paid models, and nothing meters these services. A ChatGPT subscription sign-in (the
// executive's Codex CLI) is not a service here: it bills nothing per use, and its children never get an API key.

export const PAID_SERVICES = ["sms", "elevenlabs", "openai"] as const;
export type PaidService = (typeof PAID_SERVICES)[number];

const WHAT: Record<PaidService, string> = { sms: "Twilio SMS", elevenlabs: "the ElevenLabs voice", openai: "the OpenAI API" };

/** IMPEX_PAID_SERVICES: known names only, in lower case; anything else is ignored. */
export function parsePaidServices(raw: string | undefined): PaidService[] {
  const names = new Set((raw ?? "").split(",").map((s) => s.trim().toLowerCase()));
  return [...names].filter((s): s is PaidService => (PAID_SERVICES as readonly string[]).includes(s));
}

export interface SpendPolicy {
  readonly paidServices: readonly string[];
}

/** Whether a per-use paid service may run: only when Michael named it, whatever the daily budget. */
export function paidAllowed(p: SpendPolicy, service: PaidService): boolean {
  return p.paidServices.includes(service);
}

/**
 * What a refused paid call says to the model and in the task record. It never names a key, and it does not tell the
 * model how to switch the service on, so the model does not hand that back to Michael as a question.
 */
export function paidRefusal(tool: string, service: PaidService): string {
  return `${tool} bills ${service} per use (${WHAT[service]}), and IMPEX spends nothing, so it did not run and nothing was charged. ` +
    "Do not retry it; use a free tool or model instead.";
}

// ---------------------------------------------------------------------------------------------------------------------
// The owner's one exception to $0 (2026-12-23, ADR-0401): Claude Opus 5.6 and Claude Sonnet 5.6, on his organization's
// own API key, for coding and very hard work only, and never $100 in total, ever. Everything that bounds the money is in
// this file, which IMPEX's own tools may not change (`SAFETY_CODE` in tools/builtin/protected.ts). No setting raises it.

/** Money here is counted in whole millionths of a dollar, so that no rounding can hide a cent. */
export const usdToMicro = (usd: number): number => Math.round(usd * 1_000_000);
export const microToUsd = (micro: number): number => micro / 1_000_000;
/** "$0.41"; less than a cent is not nothing: "$0.0041". */
export const showUsd = (usd: number): string => `$${usd.toFixed(usd > 0 && usd < 0.01 ? 4 : 2)}`;

export type ClaudeHelper = "sonnet" | "opus";

interface ClaudeModel {
  id: string;
  name: string;
  /** USD per million tokens (platform.claude.com/docs/en/about-claude/pricing): fresh input, a 5-minute cache write, a cache read, output. */
  price: { input: number; cacheWrite: number; cacheRead: number; output: number };
}

/** The two models he named, and no other. */
export const CLAUDE_HELPERS: Readonly<Record<ClaudeHelper, ClaudeModel>> = {
  sonnet: { id: "claude-sonnet-5-6", name: "Claude Sonnet 5.6", price: { input: 2, cacheWrite: 2.5, cacheRead: 0.1, output: 10 } },
  opus: { id: "claude-opus-5-6", name: "Claude Opus 5.6", price: { input: 4, cacheWrite: 5, cacheRead: 0.2, output: 20 } },
};
/** One of the two, by the name the usage and task records give a model: provider/model. */
export const isClaudeHelper = (key: string): boolean => Object.values(CLAUDE_HELPERS).some((h) => key === `anthropic/${h.id}`);
export const CLAUDE_PRICES_CHECKED = "2026-12-23";
/** Prices nobody has looked at for half a year (or a clock that is far off) count double: more is written down, never less. */
export function claudePriceFactor(nowMs: number): number {
  const age = nowMs - Date.parse(CLAUDE_PRICES_CHECKED);
  return age >= -86_400_000 && age <= 180 * 86_400_000 ? 1 : 2;
}
/** The longest reply a call may ask for, thinking included. A smaller cap saves nothing: a reply cut off is paid and useless. */
export const CLAUDE_MAX_REPLY = 16_000;

/** Which share a machine spends from: the PC that reaches a server (it has a sync host), or the other one. */
export type SpendRole = "pc" | "server";

/**
 * The limits, in millionths of a dollar. Each machine has a share of its own, so the total holds even while the PC and the
 * server cannot reach each other. What is left to $100 is room for the rare cases: a machine that forgets what only it
 * knew, or a second copy of one, costs at most `unseen` each time; a new computer that was never joined with the others has
 * `alone`; and a little no program can count (another program using the key, a change of prices on the day itself).
 */
export const CLAUDE_CAPS = {
  share: { pc: usdToMicro(49), server: usdToMicro(40) } as Readonly<Record<SpendRole, number>>,
  /** What a machine may ever spend that was never joined with another one. */
  alone: usdToMicro(10),
  total: usdToMicro(89),
  /** What one machine may spend in a day. */
  day: usdToMicro(2),
  /** The most a single call may cost at worst; a request that could cost more is not sent. */
  call: usdToMicro(1.6),
  /** The most a machine of a pair may have spent, at worst, that the other one does not know of. */
  unseen: usdToMicro(3),
} as const;

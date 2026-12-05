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

// Services that bill per use outside the model budget (ADR-0094, E-85): the one list of them and the one rule for
// when they may run. A paid tool declares its service (`Tool.paid`) and the tool registry refuses it unless this rule
// allows it; channels that bill (SMS, the ElevenLabs voice) are wired only when it does. The rule: the daily budget
// is above $0, or Michael named the service in IMPEX_PAID_SERVICES. A ChatGPT subscription sign-in (the executive's
// Codex CLI) is not a service here: it bills nothing per use, and its children never get an API key.

export const PAID_SERVICES = ["sms", "elevenlabs", "openai"] as const;
export type PaidService = (typeof PAID_SERVICES)[number];

const WHAT: Record<PaidService, string> = { sms: "Twilio SMS", elevenlabs: "the ElevenLabs voice", openai: "the OpenAI API" };

/** IMPEX_PAID_SERVICES: known names only, in lower case; anything else is ignored. */
export function parsePaidServices(raw: string | undefined): PaidService[] {
  const names = new Set((raw ?? "").split(",").map((s) => s.trim().toLowerCase()));
  return [...names].filter((s): s is PaidService => (PAID_SERVICES as readonly string[]).includes(s));
}

export interface SpendPolicy {
  readonly dailyBudgetUsd: number;
  readonly paidServices: readonly string[];
}

/** Whether a per-use paid service may run: a budget above $0, or Michael named it. */
export function paidAllowed(p: SpendPolicy, service: PaidService): boolean {
  return (Number.isFinite(p.dailyBudgetUsd) && p.dailyBudgetUsd > 0) || p.paidServices.includes(service);
}

/** What a refused paid call says (to the model and in the task record); it never names a key. */
export function paidRefusal(tool: string, service: PaidService): string {
  return `${tool} bills ${service} per use (${WHAT[service]}) and the daily budget is $0, so it did not run and nothing was charged. ` +
    `Michael can allow it by adding IMPEX_PAID_SERVICES=${service} to .env (or a daily budget above $0). Do not retry it; use a free tool or model instead.`;
}

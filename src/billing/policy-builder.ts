// Builds the public model broker's reviewed provider file from a probe run (ADR-0175). The broker reads that file from a
// root-owned path off git (ADR-0100); this makes the proposal for it: every model the probe saw answer, with the tier,
// context, tool-call and picture facts the probe measured, and a daily allowance of its own where the provider gives
// each model one. It never decides what only the owner can: a provider that is not in the existing file is added as
// "unreviewed" (nothing is served from it until the owner changes that one word), and a provider that is in the file
// keeps its review, source and pools exactly as written. Models the probe no longer sees answering are left in the file
// untouched (a model resting for one run is not a reason to drop it) and listed in the notes.
import { freeProvider, PROVIDER_TERMS } from "../models/free-providers.ts";
import type { ProbeResult } from "../models/probe.ts";
import type { ProviderId } from "../models/types.ts";
import { providerPolicies, type Candidate, type ProviderPolicy } from "../public/model-gate.ts";

type Pool = { requestsPerDay: number; tokensPerDay: number };

/**
 * Daily allowance per MODEL, by provider and name, from each provider's own pages as read on 2026-12-09 and the lists
 * that track them (cheahjs/free-llm-api-resources for Gemini and Groq, Requesty and MegaNova's pages). These are
 * starting points kept low: the broker rests a model for the provider's own 429 anyway, and the owner can raise them.
 */
export function modelPool(provider: string, model: string): Pool | undefined {
  const m = model.toLowerCase();
  if (provider === "gemini") {
    if (/^gemma/.test(m)) return { requestsPerDay: 5_000, tokensPerDay: 3_000_000 };
    if (/lite/.test(m)) return { requestsPerDay: 400, tokensPerDay: 1_500_000 };
    return { requestsPerDay: 20, tokensPerDay: 600_000 }; // the flash models: 20 a day on the pages read (this is what filled the pool)
  }
  if (provider === "groq") return { requestsPerDay: 90, tokensPerDay: 180_000 }; // 100 requests and 200,000 tokens a day for each model (its page, read 2026-12-22; it was 1,000 before, E-1368)
  if (provider === "meganova") return { requestsPerDay: 45, tokensPerDay: 400_000 };
  if (provider === "requesty") return { requestsPerDay: 45, tokensPerDay: 400_000 };
  if (provider === "vaaya") return { requestsPerDay: 60, tokensPerDay: 100_000 }; // about half of the account's day: the owner's own agent shares it
  if (provider === "kilo") return { requestsPerDay: 150, tokensPerDay: 600_000 };
  if (provider === "horde") return { requestsPerDay: 300, tokensPerDay: 150_000 };
  return undefined;
}

/** What the provider as a whole may be asked in a day, when it is new to the file: the sum of its models', capped. */
function providerPool(provider: string, models: Array<{ pool?: Pool }>): Pool {
  const fixed: Record<string, Pool> = {
    cloudflare: { requestsPerDay: 150, tokensPerDay: 100_000 }, // 10,000 Neurons a day for every model together
    openrouter: { requestsPerDay: 45, tokensPerDay: 300_000 }, // 50 requests a day for every :free model together
    zai: { requestsPerDay: 500, tokensPerDay: 1_000_000 },
    horde: { requestsPerDay: 300, tokensPerDay: 150_000 }, // volunteers: a few hundred a day is plenty for a fallback
    ovh: { requestsPerDay: 10, tokensPerDay: 40_000 }, // one request a year per model from an address: effectively nothing
    pollinations: { requestsPerDay: 30, tokensPerDay: 60_000 },
    zen: { requestsPerDay: 60, tokensPerDay: 300_000 },
    llm7: { requestsPerDay: 60, tokensPerDay: 200_000 },
    vaaya: { requestsPerDay: 100, tokensPerDay: 110_000 }, // 200,000 tokens a day for all models and both lines together
    orcarouter: { requestsPerDay: 28, tokensPerDay: 150_000 }, // 50 requests a day, shared the same way
    requesty: { requestsPerDay: 180, tokensPerDay: 700_000 }, // 200 a day for every free model together
  };
  if (fixed[provider]) return fixed[provider]!;
  const sum = (k: keyof Pool) => models.reduce((n, m) => n + (m.pool?.[k] ?? 0), 0);
  return { requestsPerDay: Math.max(100, Math.min(sum("requestsPerDay") || 1_000, 20_000)), tokensPerDay: Math.max(200_000, Math.min(sum("tokensPerDay") || 1_000_000, 5_000_000)) };
}

const tierOf = (model: string): Candidate["tier"] => (/120b|70b|72b|large|pro|405b|235b|397b|480b|550b|ultra|k2|k3|35b|31b|27b|32b/i.test(model) ? "strong" : "efficient");
/** Only when the provider's list gave no window: a floor, never a claim of more than 8,000 for the open endpoints. */
const contextOf = (provider: string): number => (provider === "horde" ? 8_000 : provider === "pollinations" || provider === "ovh" || provider === "kilo" ? 32_000 : 128_000);

export interface BuildOptions {
  /** The file as it is now (the parsed JSON), if any. */
  existing?: unknown;
  /** Providers the owner has reviewed for end users, to be written "allowed" (never inferred from the terms table). */
  allow?: readonly string[];
  /** Providers to use only when no other can answer (`lastResort`, written with trainsOnPrompts other than false). */
  lastResort?: readonly string[];
  /** The date written as `reviewedOn` for providers added with `allow`. */
  today: string;
}

export interface BuildResult {
  file: { providers: ProviderPolicy[]; models: Candidate[] };
  notes: string[];
}

export function buildBrokerFile(results: readonly ProbeResult[], o: BuildOptions): BuildResult {
  const notes: string[] = [];
  const current = o.existing === undefined ? { policies: [] as ProviderPolicy[], candidates: [] as Candidate[] } : providerPolicies(o.existing);
  // `providerPolicies` adds the catalog's built-in Groq models; only what the file itself lists is kept as the file's.
  const fileModels = o.existing === undefined ? [] : ((o.existing as { models?: Candidate[] }).models ?? []);
  const providers = new Map(current.policies.map((p) => [p.provider, p]));
  const models = new Map(fileModels.map((c) => [`${c.provider}/${c.model}`, c]));

  const answered = results.filter((r) => r.status === "answered");
  const byProvider = new Map<string, ProbeResult[]>();
  for (const r of answered) byProvider.set(r.provider, [...(byProvider.get(r.provider) ?? []), r]);

  for (const [provider, list] of byProvider) {
    if (freeProvider(provider)?.ownerOnly) {
      notes.push(`${provider}: left out: its terms give the free allowance to one person for his own use, so the public line never uses it (ADR-0415)`);
      continue;
    }
    const fresh: Candidate[] = list.map((r) => {
      const pool = modelPool(provider, r.model);
      return { provider, model: r.model, price: { input: 0, output: 0 }, tier: tierOf(r.model), context: r.context ?? contextOf(provider), tools: r.tools === true, ...(r.vision ? { vision: true } : {}), ...(pool ? { pool } : {}) };
    });
    if (!providers.has(provider)) {
      const terms = PROVIDER_TERMS[provider as ProviderId];
      const reviewed = o.allow?.includes(provider) ?? false;
      providers.set(provider, {
        provider, endUsers: reviewed ? "allowed" : "unreviewed",
        ...(reviewed ? { reviewedOn: o.today } : {}), ...(terms?.url ? { source: terms.url } : {}),
        trainsOnPrompts: terms?.dataUse === "no-training" ? false : terms?.dataUse === "may-train" ? true : "unknown",
        pool: providerPool(provider, fresh),
      });
      notes.push(`${provider}: new to the file, written ${reviewed ? "allowed (named in --allow)" : "unreviewed (nothing is served from it until the owner reviews its terms and changes endUsers)"}; its terms say: ${terms?.note ?? "not recorded"}`);
    }
    for (const c of fresh) {
      const key = `${c.provider}/${c.model}`;
      const old = models.get(key);
      // The file's own word wins on price, tier, context and pool; the probe's measurement wins on tools and pictures.
      // An unmeasured tool test (--no-tools, or a timeout) leaves the file's word alone.
      const measured = list.find((r) => r.model === c.model)?.tools !== null;
      models.set(key, old ? { ...old, ...(measured ? { tools: c.tools } : {}), ...(c.vision ? { vision: true } : {}) } : c);
    }
  }
  for (const name of o.lastResort ?? []) {
    const p = providers.get(name);
    if (!p) { notes.push(`${name}: named as last resort but not in the file or the probe`); continue; }
    providers.set(name, { ...p, lastResort: true, trainsOnPrompts: p.trainsOnPrompts === false ? "unknown" : p.trainsOnPrompts });
  }
  for (const [key, c] of models) {
    const seen = answered.some((r) => `${r.provider}/${r.model}` === key);
    if (!seen && results.length) notes.push(`${key}: in the file, did not answer this run (left as it is)${c.tools ? "" : " [text only]"}`);
  }
  const out = {
    providers: [...providers.values()].sort((a, b) => a.provider.localeCompare(b.provider)),
    models: [...models.values()].sort((a, b) => a.provider.localeCompare(b.provider) || a.model.localeCompare(b.model)),
  };
  providerPolicies(out); // the result must parse as the broker's own format
  return { file: out, notes };
}

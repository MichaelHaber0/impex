// Free model providers the OpenCode PR reviewer may use, in the order it tries them.
//
// $0 rule (AGENTS.md): only providers whose free tier works with a key and no card. A provider is used
// only when its GitHub secret exists, so an empty secret is a skipped provider, never a failure.
// The order is also the privacy order: providers that do not train on prompts come first, and the ones that
// may train on them (the repository is private) run only when the owner opts in with the repository variable
// OPENCODE_REVIEW_PROVIDERS (see docs/engineering/opencode-review.md). Opt-in providers are tried after the default
// ones, from least to most worrying terms.
//
// OpenCode Zen's free models are the one keyless provider: they need no secret, so the reviewer works with none.
//
// Model ids are `<opencode provider id>/<provider's own model id>` and were checked against the models.dev
// catalogue OpenCode reads (2026-12-03). That a given account's free tier serves them is not something a
// cloud session without keys can check: set a repository variable OPENCODE_REVIEW_MODEL_<ID> to change one.

export interface ReviewProvider {
  /** Short id used in step ids, variables and logs. */
  id: string;
  /** Display name (step titles). */
  name: string;
  /** GitHub Actions secret that holds the key (the same name IMPEX itself uses). */
  secret: string;
  /** Environment variable OpenCode reads the key from (models.dev `env`). */
  env: string;
  /** OpenCode's own provider id (the first part of the model id). */
  opencodeId: string;
  /** Default model, `provider/model`. */
  model: string;
  /** True: may train on prompts or log them, so only used when the owner lists it. */
  optIn: boolean;
  /** True: works with no secret at all (OpenCode sends its public key and serves only zero-price models). */
  keyless?: boolean;
  /** Largest diff text sent to this provider, in characters (free tiers cap tokens per minute). */
  maxDiffChars: number;
  /** Where to get a free key. */
  keyUrl: string;
  /** What the owner should know before turning it on. */
  note: string;
}

export const PROVIDERS: readonly ReviewProvider[] = [
  {
    id: "groq", name: "Groq", secret: "GROQ_API_KEY", env: "GROQ_API_KEY", opencodeId: "groq",
    model: "groq/openai/gpt-oss-120b", optIn: false, maxDiffChars: 14_000,
    keyUrl: "https://console.groq.com/keys",
    note: "Free plan, no card. Small per-minute token allowance (about 8K tokens a minute on gpt-oss-120b), so only small diffs fit; larger ones are cut to the most important files.",
  },
  {
    id: "cerebras", name: "Cerebras", secret: "CEREBRAS_API_KEY", env: "CEREBRAS_API_KEY", opencodeId: "cerebras",
    model: "cerebras/gpt-oss-120b", optIn: false, maxDiffChars: 60_000,
    keyUrl: "https://cloud.cerebras.ai/platform",
    note: "Free tier, no card, about 1M tokens a day.",
  },
  {
    id: "opencode", name: "OpenCode Zen free", secret: "OPENCODE_API_KEY", env: "OPENCODE_API_KEY", opencodeId: "opencode",
    model: "opencode/deepseek-v4.1-flash-free", optIn: false, keyless: true, maxDiffChars: 60_000,
    keyUrl: "https://opencode.ai/auth",
    note: "OpenCode's own free models, no key or account needed: with no credential the CLI sends its public key and the server serves only zero-price models. Free 'for a limited time' and the list changes. This default's host states zero retention and no training; some other free Zen models keep prompts, so check before overriding the model.",
  },
  {
    id: "aihubmix", name: "AIHubMix", secret: "AIHUBMIX_API_KEY", env: "AIHUBMIX_API_KEY", opencodeId: "aihubmix",
    model: "aihubmix/coding-glm-5.3-free", optIn: true, maxDiffChars: 60_000,
    keyUrl: "https://aihubmix.com",
    note: "Gateway with a free GLM tier (model ids ending in -free). Its free-tier data terms have not been reviewed. Opt-in.",
  },
  {
    id: "gemini", name: "Gemini", secret: "GEMINI_API_KEY", env: "GOOGLE_GENERATIVE_AI_API_KEY", opencodeId: "google",
    model: "google/gemini-2.5-flash", optIn: true, maxDiffChars: 90_000,
    keyUrl: "https://aistudio.google.com/apikey",
    note: "Free with a Google account. On the unpaid quota Google may use prompts to improve its products: your private code would be sent there. Opt-in only.",
  },
  {
    id: "mistral", name: "Mistral", secret: "MISTRAL_API_KEY", env: "MISTRAL_API_KEY", opencodeId: "mistral",
    model: "mistral/mistral-small-latest", optIn: true, maxDiffChars: 60_000,
    keyUrl: "https://console.mistral.ai/api-keys",
    note: "Free Experiment plan. Prompts may train models unless switched off in the Mistral console. Opt-in only.",
  },
  {
    id: "nvidia", name: "NVIDIA", secret: "NVIDIA_API_KEY", env: "NVIDIA_API_KEY", opencodeId: "nvidia",
    model: "nvidia/moonshotai/kimi-k3.1-pro", optIn: true, maxDiffChars: 60_000,
    keyUrl: "https://build.nvidia.com",
    note: "NVIDIA API trial: its terms allow internal testing and evaluation only, prompts are logged. IMPEX itself excludes it for that reason; use it only as the last fallback and only if you accept the trial terms. Opt-in.",
  },
];

export const PROVIDER_IDS: readonly string[] = PROVIDERS.map((p) => p.id);

/** A model id the reviewer accepts from a repository variable: `provider/model`, no spaces or shell characters. */
export function validModelFor(provider: ReviewProvider, model: string): boolean {
  return /^[a-z0-9-]+\/[A-Za-z0-9._:/-]+$/.test(model) && model.startsWith(`${provider.opencodeId}/`);
}

export interface Selection {
  /** Providers to try, in order, at most `maxAttempts`. */
  chosen: Array<{ provider: ReviewProvider; model: string }>;
  /** One line per provider that was not chosen, for the log. */
  notes: string[];
}

export interface SelectInput {
  /** Provider id -> its secret exists. */
  hasKey: Record<string, boolean>;
  /** OPENCODE_REVIEW_PROVIDERS: comma list that turns opt-in providers on (and may narrow the default ones). */
  enabled?: string;
  /** OPENCODE_REVIEW_MODEL_<ID> overrides. */
  modelOverrides?: Record<string, string>;
  maxAttempts?: number;
}

export function selectProviders(input: SelectInput): Selection {
  const listed = (input.enabled ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  const max = Math.min(Math.max(Math.trunc(input.maxAttempts ?? 3) || 3, 1), PROVIDERS.length);
  const chosen: Selection["chosen"] = [];
  const notes: string[] = [];
  for (const unknown of listed.filter((id) => !PROVIDER_IDS.includes(id))) notes.push(`${unknown}: not a known provider (known: ${PROVIDER_IDS.join(", ")})`);
  for (const provider of PROVIDERS) {
    const has = Boolean(provider.keyless) || Boolean(input.hasKey[provider.id]);
    const wanted = listed.length ? listed.includes(provider.id) : !provider.optIn;
    if (!has) { notes.push(`${provider.id}: no ${provider.secret} secret`); continue; }
    if (!wanted) {
      notes.push(`${provider.id}: key present but not enabled${provider.optIn ? " (it may train on prompts; list it in OPENCODE_REVIEW_PROVIDERS to allow it)" : " (left out by OPENCODE_REVIEW_PROVIDERS)"}`);
      continue;
    }
    if (chosen.length >= max) { notes.push(`${provider.id}: beyond the ${max}-attempt limit`); continue; }
    const override = input.modelOverrides?.[provider.id]?.trim();
    let model = provider.model;
    if (override) {
      if (validModelFor(provider, override)) model = override;
      else notes.push(`${provider.id}: ignored model override "${override.slice(0, 60)}" (must look like ${provider.opencodeId}/<model>); using ${provider.model}`);
    }
    chosen.push({ provider, model });
  }
  return { chosen, notes };
}

// Free and open-model providers IMPEX can use besides Groq (ADR-0027, ADR-0028). Each speaks the
// OpenAI chat API, so one adapter serves them all. A keyed provider is switched on by its key (.env, or
// pasted on the Models page); the keyless ones are open endpoints that need nothing and are tried last.
// Model ids change every few months, so they are not hard-coded as truth: IMPEX asks each provider for its
// model list (at start-up and every few hours) and takes the best few. Each model has its own allowance,
// so more models means more room. Free limits are the providers' own and change without notice: the
// ledger (limits.ts) learns the real ones from the replies.
import type { Limits } from "./limits.ts";
import type { ProviderId } from "./types.ts";

export type FreeProviderId = Exclude<ProviderId, "anthropic" | "groq" | "custom">;

export interface FreeProvider {
  id: FreeProviderId;
  name: string;
  /** The .env name of its key. Ollama runs on this PC and needs none; neither do the keyless ones. */
  keyEnv?: string;
  /** An open endpoint that needs no key or account (ADR-0028). Tried after everything else. */
  keyless?: boolean;
  baseUrl: string;
  /** Where Michael gets a key, and what the free tier gives. */
  keyUrl: string;
  free: string;
  /** Used until the model list has been read, and when it cannot be. */
  fallbackModel: string;
  /** Best first. Among several matches of one pattern the highest version wins. */
  prefer: RegExp[];
  /** Never chosen: embeddings, speech, image and safety models, and tiny ones. */
  avoid: RegExp;
  /** Which entries of its model list can be used at all (the free tier, chat, tool calls). */
  usable?: (m: Record<string, unknown>) => boolean;
  /** How many of its models join the rotation. */
  count: number;
  vision: boolean;
  /** The most one request may weigh in characters (prompt, tools and conversation). */
  requestChars: number;
  maxOutputTokens: number;
  /** How long one call may take. The open endpoints sometimes hang; a short limit moves on to the next model. */
  timeoutMs?: number;
  /** Its answers are asked for in pieces (ADR-0370). Only where that was tried live with IMPEX's own requests, tool calls too. */
  stream?: boolean;
  /** What is known of its allowance before the first reply (the ledger corrects it). */
  limits?: Limits;
  /** Requests a day for all of its free models together, where the provider counts them so. */
  sharedDay?: number;
  /** The key the service itself publishes for anonymous use (AI Horde's "0000000000"); only text-only endpoints have one. */
  anonymousKey?: string;
  /**
   * Further list entries to test even though `prefer` and `avoid` leave them out: models that may lack tool calls (Gemma).
   * The probe measures whether each takes a tool call; the public broker's file records the result as `tools`.
   */
  probeAlso?: RegExp;
  /** Its terms give the free allowance to one person for his own use: only the owner's agent asks it, never the public line's broker (ADR-0415). */
  ownerOnly?: boolean;
  /** Its model list answers any key, also a wrong one, so a new key is tried another way (`keyRefused`). */
  openList?: boolean;
}

/**
 * What a provider's terms let it do with what IMPEX sends it (S-02). "no-training": its own terms say it does not
 * use prompts or answers to train or improve models and nobody reads them for quality (short logs kept only for
 * abuse and reliability checks are allowed). "may-train": its free terms allow training or human review. "unknown":
 * not established from the provider's own page; treated as may-train.
 */
export type DataUse = "no-training" | "may-train" | "unknown";

/** A provider's terms as read on the date given, from the address given (the provider's own page). */
export interface ProviderTerms {
  /** Free use is allowed for this work ("ok"), for testing and evaluation only ("trial"), or not reviewed ("no"). */
  verdict: "ok" | "trial" | "no";
  dataUse: DataUse;
  note: string;
  url: string;
  checked: string;
}

/**
 * Each provider's terms for the way IMPEX uses it (ADR-0089 for the verdict, S-02 for the data use). The scout reads
 * the verdict; the router keeps the owner's private business data (mail, contacts, customer records) on the
 * providers marked no-training. Re-read a page before changing its row, and change the date.
 */
export const PROVIDER_TERMS: Readonly<Record<ProviderId, ProviderTerms>> = {
  anthropic: { verdict: "ok", dataUse: "no-training", note: "Commercial Terms (effective 17 Jun 2025): Anthropic may not train models on what is sent through the API. Paid: never in the rotation; only Opus 5.6 and Sonnet 5.6 are asked, through src/models/paid/ (ADR-0401)", url: "https://www.anthropic.com/legal/commercial-terms", checked: "2026-12-04" },
  groq: { verdict: "ok", dataUse: "no-training", note: "Services Agreement (last modified 22 Jun 2026): Groq may not use inputs or outputs for training and keeps none by default, only short logs for reliability and abuse checks. Free plan: limits per model (2026-12-16, console.groq.com/docs/rate-limits: gpt-oss and qwen3.8 10 requests a minute, 100 a day, 8,000 tokens a minute, 200,000 a day)", url: "https://console.groq.com/docs/legal/services-agreement", checked: "2026-12-04" },
  gemini: { verdict: "ok", dataUse: "may-train", note: "Gemini API Additional Terms (effective 23 Mar 2026): on unpaid quota Google uses prompts and answers to improve its products and machine learning, human reviewers may read them, and it says not to send sensitive, confidential or personal information. Limits per model", url: "https://ai.google.dev/gemini-api/terms", checked: "2026-12-04" },
  cerebras: { verdict: "ok", dataUse: "no-training", note: "Terms of Service: no right to use what is sent for training or fine-tuning; Privacy Policy: inputs and outputs are not retained. Free tier: about 1M tokens a day", url: "https://www.cerebras.ai/terms-of-service", checked: "2026-12-04" },
  mistral: { verdict: "ok", dataUse: "may-train", note: "Help centre: in Mistral Studio's free mode Mistral may use inputs and outputs to train its models unless switched off in the console, and Labs and preview models train even then. Free plan: about 1B tokens a month at a low request rate", url: "https://help.mistral.ai/en/articles/347617-do-you-use-my-user-data-to-train-your-artificial-intelligence-models", checked: "2026-12-04" },
  openrouter: { verdict: "ok", dataUse: "may-train", note: "Each host keeps its own policy and some free hosts train on prompts unless the account's privacy setting excludes them, which IMPEX cannot see. Free models: 20 requests a minute and 50 a day together (1,000 a day after a one-time $10 purchase)", url: "https://openrouter.ai/docs/guides/privacy/provider-logging", checked: "2026-12-04" },
  nvidia: { verdict: "trial", dataUse: "unknown", note: "API Trial Terms 1.4: internal testing and evaluation only, not production (data use not re-read)", url: "https://assets.ngc.nvidia.com/products/api-catalog/legal/NVIDIA%20API%20Trial%20Terms%20of%20Service.pdf", checked: "2026-12-02" },
  ollama: { verdict: "ok", dataUse: "no-training", note: "Runs on this computer: nothing is sent anywhere (its -cloud models are the exception and are not trusted with private data)", url: "https://ollama.com", checked: "2026-12-04" },
  ovh: { verdict: "ok", dataUse: "no-training", note: "AI Endpoints guide (updated 19 Nov 2026): \"we do not store user data\". Anonymous tier measured 2026-12-06: one request per model a year (headers x-ratelimit-limit-year: 1, Retry-After to 1 January), no longer the documented 2 a minute", url: "https://docs.ovhcloud.com/en/guides/public-cloud/ai-machine-learning/ai-endpoints-getting-started", checked: "2026-12-04" },
  llm7: { verdict: "ok", dataUse: "may-train", note: "Privacy Policy (30 Nov 2026): a research-oriented service that keeps raw interactions for a short time and sells anonymised data sets, AI training included. Keyless turbo models answer; the free tier may end", url: "https://llm7.io/privacy", checked: "2026-12-04" },
  pollinations: { verdict: "ok", dataUse: "unknown", note: "Its terms page needs JavaScript and could not be read. Open anonymous tier: about one request every 45 seconds", url: "https://pollinations.ai/terms", checked: "2026-12-04" },
  kilo: { verdict: "ok", dataUse: "unknown", note: "Kilo's privacy policy (29 May 2026) and terms (2 Nov 2026) do not say what the free models' hosts do with prompts, and free hosts may log them. Free models without an account: 200 requests an hour per IP", url: "https://kilo.ai/terms", checked: "2026-12-04" },
  cloudflare: { verdict: "ok", dataUse: "no-training", note: "Workers AI data usage page: \"Cloudflare does not use Customer Content processed by Workers AI to train AI models\", and standard inference keeps no inputs or outputs after the answer. Free: 10,000 Neurons a day on a free account", url: "https://developers.cloudflare.com/workers-ai/platform/data-usage/", checked: "2026-12-09" },
  zai: { verdict: "ok", dataUse: "unknown", note: "Pricing page: GLM-4.7-Flash and GLM-4.5-Flash free for input and output. What Z.ai does with prompts was not established from its own pages; treated as may-train", url: "https://docs.z.ai/guides/overview/pricing", checked: "2026-12-09" },
  zen: { verdict: "ok", dataUse: "may-train", note: "OpenCode Zen docs: the free models (ids ending -free, and big-pickle) may use what is sent to improve the models. Open without a key but 'Free usage limit reached' (HTTP 429) came back from a datacenter address on 2026-12-09, so it is a best-effort extra", url: "https://opencode.ai/docs/zen/", checked: "2026-12-09" },
  meganova: { verdict: "ok", dataUse: "unknown", note: "Free registration, no card: 50 requests a day per free-quota model, 60 a minute (freellmapihub.com, verified 1 Dec 2026). Its terms on prompts were not read, so unknown and treated as may-train", url: "https://meganova.ai", checked: "2026-12-09" },
  requesty: { verdict: "ok", dataUse: "unknown", note: "Free plan, no card: models listed at $0, 200 requests a day and 20 a minute across all of them together (freellmapihub.com, verified 1 Dec 2026). What its hosts do with prompts was not read, so unknown. NVIDIA's trial-only models there are never used", url: "https://requesty.ai", checked: "2026-12-09" },
  horde: { verdict: "ok", dataUse: "may-train", note: "AI Horde is crowd-sourced: volunteers' machines read every prompt and nothing binds them to keep it private. Anonymous key, no sign-up, queue-based, plain text only (no tool calls). Never for private data; for the public line only if the owner reviewed it", url: "https://aihorde.net/terms", checked: "2026-12-09" },
  aihubmix: { verdict: "ok", dataUse: "unknown", note: "Terms of Use and Privacy Policy: the gateway keeps no prompts or answers by default, but each request goes to another company's model under that company's terms, which it does not name for the free ones: so unknown. An account may not be shared and access 'for any commercial purpose' needs written consent, so it is for the owner's own agent and never for the public line. Free: models priced 0 (ids ending -free), each 5 requests a minute, 100 to 500 requests and 1M tokens a day; no card", url: "https://aihubmix.com/legal/terms", checked: "2026-12-26" },
  inferaft: { verdict: "ok", dataUse: "unknown", note: "Prompt and answer bodies are not kept (its home page); its privacy policy does not say 'no training', so unknown. Free: DeepSeek V4.1 Flash only, about 10M tokens a day, two requests at a time, one account per person, no card, Google sign-in", url: "https://inferaft.com/terms", checked: "2026-12-26" },
  vaaya: { verdict: "ok", dataUse: "unknown", note: "Its free page says prompts never train models, but its privacy policy keeps what is sent and answered as long as the account exists, so not treated as private. One account per person, the free allowance may not be shared or resold (never the public line). Free: ids ending :free, 200,000 tokens a day and 30 requests a minute together", url: "https://vaaya.ai/terms", checked: "2026-12-26" },
  orcarouter: { verdict: "ok", dataUse: "unknown", note: "OrcaRouter itself never trains on prompts; the hosts behind it keep their own terms, which it does not list. Free: ids ending -free, 10 requests a minute and 50 a day together", url: "https://docs.orcarouter.ai/routing/free-models", checked: "2026-12-26" },
  zro: { verdict: "ok", dataUse: "may-train", note: "Its promise not to keep or train on requests covers paid use only: requests on the Free daily allowance may be retained. Building your own agent on it is allowed, one account per person. Free: DeepSeek V4.1 Flash, a daily allowance it does not publish", url: "https://zro.moonmath.ai/terms", checked: "2026-12-26" },
  custom: { verdict: "no", dataUse: "unknown", note: "An endpoint set in .env: IMPEX does not know its terms", url: "", checked: "" },
};

/** Ollama's -cloud models run on ollama.com, not on this computer. */
const OLLAMA_CLOUD = /(?:[:/-]cloud)(?:$|[-:])/i;

/** Whether this provider (and model) may be sent the owner's private business data: its own terms rule out training and human review (S-02). */
export function keepsDataPrivate(provider: string, model = ""): boolean {
  if (provider === "ollama" && OLLAMA_CLOUD.test(model)) return false;
  return (PROVIDER_TERMS as Readonly<Record<string, ProviderTerms | undefined>>)[provider]?.dataUse === "no-training";
}

export const NOT_CHAT = /embed|bge-|whisper|tts|speech|audio|image|imagen|veo|video|guard|moderation|rerank|ocr|vision-preview|learnlm|aqa|live|native-audio|robotics|computer-use|lyria|music|nano-banana|genie|pii|gliner|safety|nvclip|clip\b|calibration|reward|starcoder|santacoder|translate|riva|cosmos|parse|summar|retriev|embedqa|-base$|fim\b/i;

/** The placeholder for the account in Cloudflare's address (`resolveBaseUrl`). */
export const ACCOUNT = "{account}";

/** Gemini list entries that are agent products, not chat models (E-251: start-up discovery put deep-research-max in the rotation; only the scout knew to leave it out). */
export const GEMINI_NOT_CHAT = /deep-research|antigravity|decision|gemma-3n|transcribe|customtools/i;
/** Gemini models with no free quota: Pro, Gemini 4 Argon, Carbon and Neon, and the Omni models (the scout's live test on the PC, 2026-12-09: refused on the free tier). */
export const GEMINI_PAID = /(?:^|-)pro(?:$|-)|gemini-4-(?:argon|carbon|neon)|omni/i;
/** Listed by Gemini but answering 404 (retired), measured by the scout on the PC 2026-12-09 (E-257). */
export const GEMINI_RETIRED = /^gemini-(?:[01]\.|2\.[05]-)/i;

/** Gateways that resell other hosts' free endpoints (ADR-0089): the model's own host decides its terms. */
export const AGGREGATORS: ReadonlySet<string> = new Set(["openrouter", "kilo", "requesty", "aihubmix", "orcarouter", "vaaya"]);
// A gateway's routers pick the model for each request and were seen live answering from NVIDIA's trial-only endpoints
// (E-43, 2026-12-03): openrouter/free, openrouter/auto, kilo-auto/<tier>, kilo/auto.
const GATEWAY_ROUTER = /^(?:openrouter\/(?:free|auto)(?:$|:)|kilo-auto\/|kilo\/auto(?:$|[-:/]))/i;
// NVIDIA's free endpoints are for trial use only (NVIDIA's terms, ADR-0089), also when a gateway resells them, and
// also behind another gateway's prefix (openrouter/nvidia/...).
// AIHubMix writes them without the maker's name (nemotron-3-ultra-550b-a55b-free).
const GATEWAY_TRIAL = /(?:^|\/)nvidia\/|^nemotron/i;
const GATEWAY_BLOCKED = `${GATEWAY_ROUTER.source}|${GATEWAY_TRIAL.source}`;

/** Why a gateway's model id may never serve production: it is a router, or a trial-only endpoint. */
export function gatewayRefusal(provider: string, id: string): "router" | "trial" | undefined {
  if (!AGGREGATORS.has(provider)) return undefined;
  const model = id.trim();
  return GATEWAY_ROUTER.test(model) ? "router" : GATEWAY_TRIAL.test(model) ? "trial" : undefined;
}

/**
 * Providers whose key also reaches models that cost money: the only ids that are free there. The end of the id is
 * what the service itself bills by: OrcaRouter's page says that without "-free" the same call "does not fail - it bills",
 * and AIHubMix lists six ":free" ids at a price above zero, so only "-free" counts there (ADR-0415).
 */
const FREE_IDS: Readonly<Record<string, RegExp>> = {
  openrouter: /:free$/,
  aihubmix: /^[^/:]+-free$/,
  orcarouter: /^[^/]+\/[^/:]+-free$/,
  vaaya: /^[^/]+\/[^/:]+:free$/,
  inferaft: /^deepseek-v4\.1-flash$/,
  zro: /^deepseek-v4\.1-flash$/,
};

/**
 * The one rule for which model ids Kilo and OpenRouter may serve IMPEX's work from (E-43): a concrete model, never
 * a router or an nvidia/ endpoint, and on OpenRouter only a `:free` id (its other models bill the account). Every
 * path that can put a model in their chain asks this: the choice from the list, the model used before the list is
 * read, what the scout saved, and a model fixed in .env. The same for every provider in `FREE_IDS`: only its free ids.
 */
export function eligibleModel(provider: string, id: string): boolean {
  const model = id.trim();
  if (!model || gatewayRefusal(provider, model)) return false;
  return FREE_IDS[provider]?.test(model) ?? true;
}

export function isFreeOpenRouterModel(id: string): boolean {
  return eligibleModel("openrouter", id);
}

/** A list entry whose own description says it is a trial endpoint ("Trial use only - do not submit personal data"). */
export function saysTrialOnly(m: Record<string, unknown>): boolean {
  return typeof m.description === "string" && /trial use only/i.test(m.description);
}

/**
 * A list entry whose own description says the model only picks a tool ("it never generates text or content: it only
 * returns the tool..."). It can neither read a result nor write an answer, so no step of a job is asked of it (E-1732).
 */
export function onlyCallsTools(m: Record<string, unknown>): boolean {
  return typeof m.description === "string" && /\bnever (?:generates|returns|writes|produces|outputs) (?:any )?text\b/i.test(m.description);
}

/**
 * The ids among `records` that are only another name of a model that is there too, each with that model's own id:
 * "~recursive/flint-latest:free" is recursive/flint-v1.1:free. Kilo names it in `alias_target`, OpenRouter in
 * `alias_target.slug` without the ":free". Both names reach one model, so the rotation holds it once: asked under its
 * second name straight after it did not answer under the first, it does not answer either (E-1731). Give it only the
 * entries that can be used: a name whose own model is not among them stays, and so does one fixed in .env.
 */
export function secondNames(records: Iterable<Record<string, unknown>>): Map<string, string> {
  const all = [...records].filter((m): m is Record<string, unknown> & { id: string } => typeof m.id === "string");
  const ids = new Set(all.map((m) => m.id));
  const names = new Map<string, string>();
  for (const m of all) {
    const target = typeof m.alias_target === "string" ? m.alias_target : (m.alias_target as { slug?: unknown } | null | undefined)?.slug;
    if (typeof target !== "string") continue;
    const own = m.id.endsWith(":free") && !target.endsWith(":free") ? `${target}:free` : target;
    if (own !== m.id && ids.has(own)) names.set(m.id, own);
  }
  return names;
}

export function modelVision(model: string, record?: Record<string, unknown>): boolean {
  const architecture = record?.architecture as { input_modalities?: unknown } | undefined;
  const modalities = architecture?.input_modalities ?? record?.input_modalities;
  if (Array.isArray(modalities)) return modalities.includes("image");
  return /(?:^|[/:])qwen3\.[5-9](?:$|[-:]|\d)|(?:^|[/:])gemma-?4(?:$|[-:])|(?:^|[-_/])(vl|vision)(?:[-_.:]|$)|llama-?4|pixtral|molmo/i.test(model);
}

export const FREE_PROVIDERS: readonly FreeProvider[] = [
  {
    id: "gemini", name: "Gemini", keyEnv: "GEMINI_API_KEY",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    keyUrl: "aistudio.google.com/apikey", free: "free with a Google account: the Flash models, 1M-token context, sees pictures. The best free brain for IMPEX",
    // An alias Google keeps pointed at a current free Flash model: gemini-2.5-flash, the fallback before, answers 404 (E-257).
    fallbackModel: "gemini-flash-latest",
    prefer: [/^gemini-[\d.]+-flash$/, /^gemini-[\d.]+-flash-preview/, /^gemini-flash-latest$/, /^gemini-4-hydrogen$/, /^gemini-[\d.]+-flash-lite$/, /^gemini-.*flash/],
    // Only the free tier: Pro and the paid Gemini 4 models (Argon, Carbon, Neon) answer a free key with a zero quota
    // and only cost a refused call each (E-253). Each free model has its own allowance, so all of them join (count).
    avoid: new RegExp(`${NOT_CHAT.source}|${GEMINI_NOT_CHAT.source}|${GEMINI_PAID.source}|${GEMINI_RETIRED.source}|gemma-?[0-3]|nano|exp-`, "i"),
    count: 16, vision: true, requestChars: 400_000, maxOutputTokens: 16_384,
    // Gemma models have their own, larger daily allowances; whether one takes a tool call is measured, not assumed (ADR-0175).
    probeAlso: /^gemma-/i,
  },
  {
    id: "cerebras", name: "Cerebras", keyEnv: "CEREBRAS_API_KEY",
    baseUrl: "https://api.cerebras.ai/v1",
    keyUrl: "cloud.cerebras.ai", free: "open models at very high speed; the free allowance is about 1M tokens a day",
    fallbackModel: "gpt-oss-120b",
    prefer: [/qwen-?3.*coder/, /gpt-oss-120b/, /qwen-?3.*(235b|480b|coder)/, /llama-?4/, /llama-?3\.3-70b/, /llama.*70b/, /qwen/],
    avoid: NOT_CHAT,
    count: 8, vision: false, requestChars: 110_000, maxOutputTokens: 8_192,
  },
  {
    id: "mistral", name: "Mistral", keyEnv: "MISTRAL_API_KEY",
    baseUrl: "https://api.mistral.ai/v1",
    keyUrl: "console.mistral.ai (the free Experiment plan)", free: "free Experiment plan: about 1B tokens a month at a low request rate",
    fallbackModel: "mistral-small-latest",
    prefer: [/^mistral-large-latest$/, /^mistral-medium-latest$/, /^mistral-small-latest$/, /^mistral-large/, /^mistral-small/],
    avoid: new RegExp(`${NOT_CHAT.source}|codestral|ministral|pixtral|saba`, "i"),
    count: 10, vision: false, requestChars: 200_000, maxOutputTokens: 8_192,
  },
  {
    id: "openrouter", name: "OpenRouter", keyEnv: "OPENROUTER_API_KEY", openList: true,
    baseUrl: "https://openrouter.ai/api/v1",
    keyUrl: "openrouter.ai/keys", free: "many free models (ids end in :free): 20 requests a minute, 50 a day (1,000 a day after a one-time $10 top-up)",
    // Never asked before its list was read: only the list shows that a model's price is zero (src/app.ts).
    fallbackModel: "openai/gpt-oss-120b:free",
    prefer: [/(coder|codestral|devstral).*:free$/, /gpt-oss-120b:free$/, /deepseek.*:free$/, /qwen.*(coder|235b|max).*:free$/, /(?:-vl|vision|gemma-4).*:free$/, /(ultra|large).*:free$/],
    // Only the free ones, ever; never its routers (openrouter/free, openrouter/auto) and never NVIDIA's free
    // endpoints, which are for trial use only (NVIDIA's terms, ADR-0089; E-43: start-up discovery chose them while
    // only the scout knew the rule, and the router can answer from them).
    avoid: new RegExp(`${NOT_CHAT.source}|^(?!.*:free$)|${GATEWAY_BLOCKED}`, "i"),
    // A refused call still counts against the day there, so only models that take tools are listed.
    usable: (m) => {
      if (Array.isArray(m.supported_parameters) && !m.supported_parameters.includes("tools")) return false;
      if (typeof m.id !== "string" || !isFreeOpenRouterModel(m.id) || saysTrialOnly(m) || onlyCallsTools(m)) return false;
      const pricing = m.pricing as { prompt?: unknown; completion?: unknown } | null | undefined;
      const zero = (price: unknown) => price === 0 || (typeof price === "string" && /^0+(?:\.0+)?$/.test(price));
      return Boolean(pricing && zero(pricing.prompt) && zero(pricing.completion)
        && Object.entries(pricing).every(([unit, price]) => unit === "discount" || zero(price)));
    },
    count: 30, vision: false, requestChars: 200_000, maxOutputTokens: 8_192,
    limits: { rpm: 20 }, sharedDay: 50,
  },
  {
    id: "nvidia", name: "NVIDIA", keyEnv: "NVIDIA_API_KEY",
    baseUrl: "https://integrate.api.nvidia.com/v1",
    keyUrl: "build.nvidia.com", free: "free developer access to open models: about 40 requests a minute",
    fallbackModel: "meta/llama-3.3-70b-instruct",
    prefer: [/qwen.*coder/, /(devstral|codestral)/, /openai\/gpt-oss-120b/, /qwen.*(coder|235b)/, /deepseek.*v\d/, /meta\/llama-4/, /meta\/llama-3\.3-70b-instruct/, /nemotron.*(ultra|super)/, /llama.*70b/],
    avoid: NOT_CHAT,
    // The strong ones are found by `prefer`; a long tail only added timeouts and 400s (seen live with 60).
    count: 12, vision: false, requestChars: 110_000, maxOutputTokens: 8_192, timeoutMs: 90_000,
  },
  {
    id: "ollama", name: "Ollama",
    baseUrl: "http://127.0.0.1:11434/v1",
    keyUrl: "ollama.com/download", free: "locally installed models with no API fee or key",
    fallbackModel: "qwen3.5:4b",
    prefer: [/^qwen3\.5:4b$/, /^gemma4:(e2b|e4b)$/, /^qwen3-coder/, /^gpt-oss/, /^olmo/, /^qwen3\.[5-9]/, /^qwen3/, /^mistral/, /^deepseek/, /^llama3\.[123]/],
    avoid: new RegExp(`${NOT_CHAT.source}|${OLLAMA_CLOUD.source}`, "i"),
    // Ollama's own default context is small: IMPEX asks for a context sized to each request (providers/ollama.ts, E-129).
    // The history stays modest all the same, so a model on this computer answers in reasonable time.
    count: 8, vision: false, requestChars: 28_000, maxOutputTokens: 4_096,
  },
  // The keyless ones (checked live 2026-11-15: all three answered a tool call without a key).
  {
    id: "ovh", name: "OVHcloud AI Endpoints", keyless: true,
    baseUrl: "https://oai.endpoints.kepler.ai.cloud.ovh.net/v1",
    keyUrl: "nothing to do: open to everyone", free: "no key: open models hosted in the EU, now one request a year for each model (measured 2026-12-06)",
    fallbackModel: "gpt-oss-120b",
    prefer: [/^gpt-oss-120b$/i, /^qwen3\.\d+-\d+b$/i, /^gemma-4-/i, /^qwen3-vl-/i, /mistral-small/i, /^gpt-oss-20b$/i, /qwen3.*(397b|235b|480b)/i],
    avoid: NOT_CHAT,
    usable: (m) => Number(m.context_length) >= 32_000,
    count: 10, vision: false, requestChars: 60_000, maxOutputTokens: 8_192, timeoutMs: 45_000,
    limits: { rpm: 2 },
  },
  {
    id: "llm7", name: "LLM7", keyless: true, keyEnv: "LLM7_API_KEY",
    baseUrl: "https://api.llm7.io/v1",
    keyUrl: "nothing to do (a free token from token.llm7.io raises its limits)", free: "no key: a gateway whose open tier serves a few fast models",
    // glm-5.3-flash needs a token (HTTP 401 "Missing API key" without one, 2026-12-09); gpt-oss:20b is in the keyless turbo tier.
    fallbackModel: "gpt-oss:20b",
    prefer: [/codestral/i, /deepseek/i, /glm/i, /qwen/i, /gpt-oss/i, /mistral/i],
    avoid: NOT_CHAT,
    // Without a key only the "turbo" tier answers.
    usable: (m) => m.tier === "turbo" && m.model_type === "chat" && m.tools_calling !== false && m.usage_based_only !== true,
    count: 8, vision: false, requestChars: 60_000, maxOutputTokens: 8_192, timeoutMs: 45_000,
  },
  {
    id: "pollinations", name: "Pollinations", keyless: true,
    baseUrl: "https://text.pollinations.ai/openai",
    keyUrl: "nothing to do: open to everyone", free: "no key: one reply every 45 seconds, an open model",
    fallbackModel: "openai-fast",
    prefer: [/^openai-fast$/, /^openai/],
    avoid: NOT_CHAT,
    count: 1, vision: false, requestChars: 14_000, maxOutputTokens: 4_096, timeoutMs: 60_000, // it refuses above 16,000 characters, "counting messages and tools" (seen live 2026-12-18)
    limits: { rpm: 1 },
  },
  // Checked live 2026-12-02: its free models answer a tool call without a key (ADR-0089). Its own allowance
  // (200 requests an hour per IP) is separate from OpenRouter's 50 a day, though many of its free models are the same.
  {
    id: "kilo", name: "Kilo Gateway", keyless: true,
    baseUrl: "https://api.kilo.ai/api/gateway",
    keyUrl: "nothing to do: open to everyone", free: "no key: its free models, 200 requests an hour per IP",
    fallbackModel: "baidu/ernie-5.5-flash-preview:free",
    prefer: [/gemma-4-31b/i, /ernie/i, /gemma-4/i, /:free$/i],
    // NVIDIA's free endpoints there are for trial use only (NVIDIA's terms), so never chosen. Nor are its routers
    // (kilo-auto/free, openrouter/free): they pick the model per request, and were seen live answering from NVIDIA's
    // trial endpoints (E-43, 2026-12-03). The same rule as OpenRouter's (`eligibleModel`).
    avoid: new RegExp(`${NOT_CHAT.source}|${GATEWAY_BLOCKED}`, "i"),
    usable: (m) => m.isFree === true && freePricing(m.pricing) && (!Array.isArray(m.supported_parameters) || m.supported_parameters.includes("tools"))
      && typeof m.id === "string" && eligibleModel("kilo", m.id) && !saysTrialOnly(m) && !onlyCallsTools(m),
    count: 8, vision: false, requestChars: 200_000, maxOutputTokens: 8_192, timeoutMs: 60_000,
    stream: true, // tried 2026-12-22 on five of its models: first words after 1 to 5 s, long answers after 23 to 39 s
    limits: { rpm: 3 },
  },
  // Added 2026-12-09 (ADR-0160). Cloudflare's own data-usage page says it does not train on what Workers AI is sent
  // and keeps nothing after the answer, so it may take private work, where Groq's 8,000 tokens a minute are too few
  // (E-255). Its address names the Cloudflare account (CLOUDFLARE_ACCOUNT_ID, not a secret); the list is read from the
  // account's model search, where each model says whether it takes tool calls.
  {
    id: "cloudflare", name: "Cloudflare Workers AI", keyEnv: "CLOUDFLARE_API_TOKEN",
    baseUrl: `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/ai/v1`,
    keyUrl: "dash.cloudflare.com (a free account; Workers AI > Use REST API > Create a token, and the account ID shown there)",
    free: "free Cloudflare account: 10,000 Neurons a day (roughly 50K-150K tokens), open models with tool calls; no training on what it is sent",
    fallbackModel: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    prefer: [/gpt-oss-120b/i, /llama-3\.3-70b/i, /kimi-k2\.5/i, /qwen3.*(30b|32b|coder)/i, /llama-4/i, /mistral-small/i, /gemma-4/i, /nemotron/i, /glm-4\.7-flash/i, /gpt-oss-20b/i],
    avoid: NOT_CHAT,
    usable: (m) => (m.tools === undefined || m.tools === true) && (m.context === undefined || Number(m.context) >= 16_000),
    count: 10, vision: false, requestChars: 60_000, maxOutputTokens: 4_096, timeoutMs: 60_000,
    limits: { rpm: 20 },
  },
  // Added 2026-12-09 (ADR-0160). Z.ai's pricing page lists GLM-4.7-Flash and GLM-4.5-Flash as free for input and
  // output; its other models are billed, so only the plain -Flash ids are used (FlashX is paid).
  {
    id: "zai", name: "Z.ai", keyEnv: "ZAI_API_KEY",
    baseUrl: "https://api.z.ai/api/paas/v4",
    keyUrl: "z.ai (sign in, then API Keys)", free: "free GLM Flash models (GLM-4.7-Flash, GLM-4.5-Flash); every other GLM model is billed",
    fallbackModel: "glm-4.7-flash",
    prefer: [/^glm-4\.7-flash$/i, /^glm-[\d.]+-flash$/i, /^glm-[\d.]+v-flash$/i],
    avoid: NOT_CHAT,
    usable: (m) => typeof m.id === "string" && ZAI_FREE.test(m.id),
    count: 3, vision: false, requestChars: 100_000, maxOutputTokens: 8_192, timeoutMs: 60_000,
    limits: { rpm: 10 },
  },
  // Added 2026-12-09 (ADR-0175). OpenCode Zen lists its free models without a key (ids ending -free, and big-pickle); a
  // datacenter address was refused with "Free usage limit reached" the same day, so it is last in the order.
  {
    id: "zen", name: "OpenCode Zen", keyless: true,
    baseUrl: "https://opencode.ai/zen/v1",
    keyUrl: "nothing to do: open to everyone", free: "no key: about a dozen free models (big-pickle and the -free ones), one allowance per address; they may use prompts to improve the models",
    fallbackModel: "big-pickle",
    prefer: [/^deepseek-.*-free$/i, /^mimo-.*-free$/i, /^big-pickle$/i, /-free$/i],
    // NVIDIA's free models are for trial use only (ADR-0089) and it does not say which host serves these: left out, like the gateways' nvidia/ ids.
    avoid: new RegExp(`${NOT_CHAT.source}|nemotron`, "i"),
    // Its list also names models that only score (type "decision") or that speak another API than chat completions (E-2180).
    usable: (m) => typeof m.id === "string" && (/-free$/i.test(m.id) || m.id === "big-pickle") && (m.type === undefined || m.type === "chat")
      && (!m.api || typeof m.api !== "object" || "chat-completions" in m.api),
    count: 8, vision: false, requestChars: 100_000, maxOutputTokens: 8_192, timeoutMs: 60_000,
    limits: { rpm: 6 },
  },
  // MegaNova: free registration gives 50 requests a day on each model its list tags "free", 60 a minute.
  {
    id: "meganova", name: "MegaNova", keyEnv: "MEGANOVA_API_KEY",
    baseUrl: "https://api.meganova.ai/v1",
    keyUrl: "meganova.ai (free registration, no card)", free: "free tier: 50 requests a day on each model tagged free (about ten, several are role-play tunes); separate allowance per model",
    fallbackModel: "mistralai/Mistral-Small-3.2-24B-Instruct-2506",
    prefer: [/Mistral-Small/i, /GLM-4\.7-Flash/i, /manta-pro/i, /manta-flash/i, /manta-mini/i],
    // Role-play fine-tunes, embedding and re-ranking models are free there too but no use to IMPEX.
    avoid: new RegExp(`${NOT_CHAT.source}|stheno|euryale|sapphira|nevoria|violet|lotus|roleplay`, "i"),
    usable: (m) => Array.isArray(m.tags) && m.tags.includes("free"),
    count: 6, vision: false, requestChars: 100_000, maxOutputTokens: 8_192, timeoutMs: 60_000,
    limits: { rpm: 30 },
  },
  // Requesty: models it lists at a price of zero, 200 requests a day for the whole organization.
  {
    id: "requesty", name: "Requesty", keyEnv: "REQUESTY_API_KEY",
    baseUrl: "https://router.requesty.ai/v1",
    keyUrl: "requesty.ai (free plan, no card)", free: "free plan: the models listed at $0, 200 requests a day and 20 a minute for all of them together",
    fallbackModel: "google/gemma-4-31b-it",
    prefer: [/gemma-4/i, /./],
    avoid: new RegExp(`${NOT_CHAT.source}|${GATEWAY_BLOCKED}`, "i"),
    usable: (m) => m.input_price === 0 && m.output_price === 0 && m.api !== "embedding" && typeof m.id === "string" && eligibleModel("requesty", m.id),
    count: 4, vision: false, requestChars: 100_000, maxOutputTokens: 8_192, timeoutMs: 60_000,
    limits: { rpm: 15 },
  },
  // Added 2026-12-26 (ADR-0415): keyed free tiers without a card. Offline-tested; no key was there to call them.
  // AIHubMix: the largest free list found that day, each model with a day of its own.
  {
    id: "aihubmix", name: "AIHubMix", keyEnv: "AIHUBMIX_API_KEY", ownerOnly: true, openList: true,
    baseUrl: "https://aihubmix.com/v1",
    keyUrl: "aihubmix.com (free account, no card; the key is made in its console)", free: "free account: about 20 free models that take tools (GLM, MiniMax, MiMo and others), each 5 requests a minute, 100 to 500 requests and 1M tokens a day",
    fallbackModel: "coding-glm-5.4-free",
    prefer: [/^coding-glm-[\d.]+-free$/, /^coding-minimax-m[\d.]+-free$/, /^xiaomi-mimo-.*-pro-free$/, /^glm-[\d.]+-free$/, /^intellect-/, /^gemma-4-31b/, /^coding-glm-[\d.]+-flash-free$/],
    // "-latest-" is a second name of a model that is listed too; the LFM models are under 3B.
    avoid: new RegExp(`${NOT_CHAT.source}|-latest-|^lfm-|${GATEWAY_BLOCKED}`, "i"),
    usable: (m) => typeof m.id === "string" && eligibleModel("aihubmix", m.id) && freePricing(m.pricing) && m.tools === true && m.type === "llm" && m.active !== false,
    count: 30, vision: false, requestChars: 200_000, maxOutputTokens: 8_192, timeoutMs: 60_000,
    limits: { rpm: 5, rpd: 100, tpd: 1_000_000 },
  },
  {
    id: "inferaft", name: "Inferaft", keyEnv: "INFERAFT_API_KEY", ownerOnly: true,
    baseUrl: "https://inferaft.com/v1",
    keyUrl: "inferaft.com (Google sign-in, no card)", free: "free every day: about 10M tokens on DeepSeek V4.1 Flash, two requests at a time (announced until March 2027)",
    fallbackModel: "deepseek-v4.1-flash",
    prefer: [/^deepseek-v4\.1-flash$/],
    avoid: NOT_CHAT,
    usable: (m) => typeof m.id === "string" && eligibleModel("inferaft", m.id),
    count: 1, vision: false, requestChars: 200_000, maxOutputTokens: 8_192, timeoutMs: 120_000, // a busy model lets a request wait up to 120 s
    limits: { rpm: 20, tpd: 5_000_000 }, // two directories say 5M, its own page 10M: the lower one until a reply says more
  },
  {
    id: "vaaya", name: "Vaaya", keyEnv: "VAAYA_API_KEY", ownerOnly: true, openList: true,
    baseUrl: "https://vaaya.ai/api/llm/v1",
    keyUrl: "vaaya.ai/free-llm-api/key (no card; needs a GitHub account at least 90 days old)", free: "free key: DeepSeek V4.1 Flash, GPT-OSS 120B and 20B, Gemma 4; 200,000 tokens a day for all of them together",
    fallbackModel: "deepseek/deepseek-v4.1-flash:free",
    prefer: [/deepseek/, /gpt-oss-120b/, /gemma-4/, /gpt-oss-20b/],
    avoid: new RegExp(`${NOT_CHAT.source}|kokoro|${GATEWAY_BLOCKED}`, "i"),
    usable: (m) => typeof m.id === "string" && eligibleModel("vaaya", m.id) && freePricing(m.pricing) && Number(m.context_length) >= 32_000,
    count: 4, vision: false, requestChars: 100_000, maxOutputTokens: 8_192, timeoutMs: 60_000,
    limits: { rpm: 30, tpd: 200_000 },
  },
  {
    id: "orcarouter", name: "OrcaRouter", keyEnv: "ORCAROUTER_API_KEY", ownerOnly: true,
    baseUrl: "https://api.orcarouter.ai/v1",
    keyUrl: "orcarouter.ai (no card; link a GitHub account in the profile)", free: "free models with ids ending -free (two at the time of writing: DeepSeek V4.1 Flash, GLM 5.3 Flash), 50 requests a day for all of them together",
    fallbackModel: "deepseek/deepseek-v4.1-flash-1214-free",
    prefer: [/deepseek/, /glm/],
    avoid: new RegExp(`${NOT_CHAT.source}|${GATEWAY_BLOCKED}`, "i"),
    usable: (m) => typeof m.id === "string" && eligibleModel("orcarouter", m.id) && freePricing(m.pricing),
    count: 4, vision: false, requestChars: 60_000, maxOutputTokens: 8_192, timeoutMs: 60_000, // its lowest tier also caps the size of a prompt
    limits: { rpm: 10 }, sharedDay: 50,
  },
  {
    id: "zro", name: "Zro", keyEnv: "ZRO_API_KEY", ownerOnly: true,
    baseUrl: "https://zro.moonmath.ai/v1",
    keyUrl: "zro.moonmath.ai (free account, no card)", free: "a daily allowance on DeepSeek V4.1 Flash (its size is not published)",
    fallbackModel: "deepseek-v4.1-flash",
    prefer: [/^deepseek-v4\.1-flash$/],
    avoid: NOT_CHAT,
    usable: (m) => typeof m.id === "string" && eligibleModel("zro", m.id),
    count: 1, vision: false, requestChars: 100_000, maxOutputTokens: 8_192, timeoutMs: 60_000,
    limits: { rpm: 10 },
  },
];

/**
 * Endpoints that cannot take a tool call, so the owner's agent never uses them (it always sends tools). Only the public
 * line's tool-free fallback (the broker) and the probe use them: when every model that takes tools has used up its
 * allowance, a plain chat answer is better than none (ADR-0175).
 */
export const TEXT_ONLY_PROVIDERS: readonly FreeProvider[] = [
  {
    // AI Horde's OpenAI-compatible front. Volunteers run the models, so the list changes by the hour and a reply can queue.
    id: "horde", name: "AI Horde", keyless: true, anonymousKey: "0000000000",
    baseUrl: "https://oai.aihorde.net/v1",
    keyUrl: "nothing to do: the anonymous key 0000000000 is public", free: "no key: volunteers' open models, plain text only, queued (a few seconds to a minute); volunteers can read prompts",
    fallbackModel: "koboldcpp/gemma-4-E4B-it",
    prefer: [/gemma-4/i, /mistral|llama|qwen/i],
    avoid: new RegExp(`${NOT_CHAT.source}|heretic|uncensored|abliterat|erotic|nsfw|roleplay|stheno|euryale|cydonia|skyfall|nevoria|lumimaid|magnum|fimbul|story|270m|-1B|0\\.\\dB|thinking`, "i"),
    usable: (m) => Number(m.context_length) >= 4_096,
    count: 8, vision: false, requestChars: 16_000, maxOutputTokens: 512, timeoutMs: 90_000,
    limits: { rpm: 20 },
  },
];

/** Every provider the probe knows: the ones the owner's agent uses, and the text-only ones. The broker leaves out `ownerOnly`. */
export const BROKER_PROVIDERS: readonly FreeProvider[] = [...FREE_PROVIDERS, ...TEXT_ONLY_PROVIDERS];

/** Z.ai's only free models: the plain Flash ones (pricing page, read 2026-12-09). */
export const ZAI_FREE = /^glm-[\d.]+v?-flash$/i;

/** A provider address that names the Cloudflare account until it is filled in. */
export function resolveBaseUrl(baseUrl: string, accountId: string | undefined): string | undefined {
  if (!baseUrl.includes(ACCOUNT)) return baseUrl;
  const id = accountId?.trim();
  return id && /^[a-f0-9]{32}$/i.test(id) ? baseUrl.replace(ACCOUNT, id) : undefined;
}

/** Every price on a model list's entry is zero ("discount" is not a price). */
export function freePricing(pricing: unknown): boolean {
  const zero = (v: unknown) => v === 0 || (typeof v === "string" && /^0+(?:\.0+)?$/.test(v));
  return Boolean(pricing) && typeof pricing === "object" && Object.entries(pricing as Record<string, unknown>).every(([unit, price]) => unit === "discount" || zero(price));
}

export const freeProvider = (id: string): FreeProvider | undefined => FREE_PROVIDERS.find((p) => p.id === id);
/** The keys Michael may add from the Models page: one per keyed provider, plus the two built-in ones. */
export const KEY_NAMES: readonly string[] = ["GROQ_API_KEY", ...FREE_PROVIDERS.flatMap((p) => (p.keyEnv ? [p.keyEnv] : []))];

/** The numbers in a model id, for "newest first": gemini-2.5-flash -> [2.5], llama-3.3-70b -> [3.3, 70]. */
const versions = (id: string) => (id.match(/\d+(\.\d+)?/g) ?? []).map(Number);
function newer(a: string, b: string): number {
  const x = versions(a);
  const y = versions(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0);
  return a.length - b.length; // the plain name before its dated or tuned variants
}

/**
 * A rough rank for a model IMPEX has never heard of, from its name alone: its size in billions of parameters
 * when the id says it, up for "ultra/large/pro", down for "mini/nano/flash". Good enough to put a 550B model
 * before a 2B one when a provider's list changes overnight.
 */
export function isClaudeModel(id: string): boolean {
  return /(?:^|[^a-z0-9])claude(?:$|[^a-z0-9])/i.test(id);
}

export function strength(id: string): number {
  const sizes = [...id.matchAll(/(\d+(?:\.\d+)?)b\b/gi)].map((m) => Number(m[1]));
  let s = sizes.length ? Math.min(Math.max(...sizes), 600) : 40; // no size in the name: taken as mid-sized
  if (/ultra|large|pro\b|max|super|opus/i.test(id)) s += 30;
  if (/nano|mini|tiny|small|lite|lightning|flash|instant|edge/i.test(id)) s -= 20;
  if (/coder|code/i.test(id)) s += 5;
  return s;
}

/**
 * A model too small for hard work (planning, debugging, code): named small ("lite", "nano", "mini", "xs", "small",
 * "instant", "lightning", "edge") or under 30 billion parameters by its id. Bug B-17: 78% of all calls went to two
 * such models because the router ordered by speed and room only. They stay in the rotation, for easy requests and
 * as the fallback; for hard requests the others are asked first.
 */
export function isWeakModel(id: string): boolean {
  return /(?:^|[-_/:.])(?:lite|nano|mini|tiny|xs|small|instant|lightning|edge|e?[1-9]b|[12]\d(?:\.\d+)?b)(?:$|[-_/:.])/i.test(id);
}

/** The best `n` models of `ids` for this provider, best first: the preferred families, then the strongest of the rest. */
export function pickModels(p: FreeProvider, ids: string[], n: number = p.count): string[] {
  const usable = [...new Set(ids.map((id) => id.replace(/^models\//, "")).filter((id) => !p.avoid.test(id) && eligibleModel(p.id, id)))];
  const out: string[] = [];
  for (const pattern of p.prefer) {
    if (out.length >= n) break;
    const hit = usable.filter((id) => pattern.test(id) && !out.includes(id)).sort(newer)[0];
    if (hit) out.push(hit);
  }
  if (out.length < n) {
    const rank = new Map(usable.map((id, i) => [id, i]));
    const rest = usable.filter((id) => !out.includes(id)).sort((a, b) => strength(b) - strength(a) || rank.get(a)! - rank.get(b)!);
    out.push(...rest.slice(0, n - out.length));
  }
  return out;
}

/** The best model of `ids` for this provider, or undefined when none is suitable. */
export function pickModel(p: FreeProvider, ids: string[]): string | undefined {
  return pickModels(p, ids, 1)[0];
}

/** A provider's model list as it sends it: `{data:[...]}` (OpenAI), `{models:[...]}` (Gemini, Ollama) or a bare array. */
export async function listModelRecords(baseUrl: string, apiKey: string | undefined, fetchFn: typeof globalThis.fetch = globalThis.fetch, timeoutMs = 15_000): Promise<Array<Record<string, unknown>>> {
  const cloudflare = CLOUDFLARE_AI.exec(baseUrl.replace(/\/+$/, ""));
  if (cloudflare) return listCloudflare(cloudflare[1]!, apiKey, fetchFn, timeoutMs);
  if (AIHUBMIX.test(baseUrl)) return listAihubmix(fetchFn, timeoutMs);
  const res = await fetchFn(`${baseUrl.replace(/\/+$/, "")}/models`, {
    headers: { accept: "application/json", ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
    redirect: "error",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = (await res.json()) as unknown;
  const list = Array.isArray(body) ? body : ((body as { data?: unknown } | null)?.data ?? (body as { models?: unknown } | null)?.models);
  return Array.isArray(list) ? list.filter((m): m is Record<string, unknown> => Boolean(m) && typeof m === "object") : [];
}

/** The model ids a provider offers, each model once (`secondNames`; `keep` is the name fixed in .env). `usable` leaves out what cannot be used (a paid tier, no tool calls). */
export async function listModels(
  baseUrl: string, apiKey: string | undefined, fetchFn: typeof globalThis.fetch = globalThis.fetch,
  // By default: for a list that says which parameters a model takes (OpenRouter), only models that can call tools.
  usable: (m: Record<string, unknown>) => boolean = (m) => !Array.isArray(m.supported_parameters) || m.supported_parameters.includes("tools"),
  keep?: string,
): Promise<string[]> {
  const records = (await listModelRecords(baseUrl, apiKey, fetchFn)).filter(usable);
  const again = secondNames(records);
  return records.flatMap((m) => (typeof m.id === "string" ? [m.id] : typeof m.name === "string" ? [m.name] : [])).filter((id) => id === keep || !again.has(id));
}

export const GROQ_BASE_URL = "https://api.groq.com/openai/v1";

/** Groq's chat models that are worth a place in the rotation, from its own list: big enough to hold a task, and not a speech or safety model. */
export function groqChatModels(records: Array<Record<string, unknown>>): Array<{ id: string; maxOutputTokens: number }> {
  return records
    .filter((m) => typeof m.id === "string" && m.active !== false && !NOT_CHAT.test(m.id) && !/safeguard|allam|compound|orpheus|playai/i.test(m.id) && Number(m.context_window) >= 32_000)
    .map((m) => ({ id: m.id as string, maxOutputTokens: Math.max(1_024, Math.min(Number(m.max_completion_tokens) || 8_192, 65_536)) }));
}

/**
 * Whether a provider whose list is open to anyone (`openList`) refuses this key (E-2181). An empty request is sent: a wrong
 * key is answered 401 before the request is read, a right one "no model named", so no model runs and nothing is used up.
 * Anything but a clear refusal counts as accepted; the first real call then says more.
 */
export async function keyRefused(baseUrl: string, apiKey: string, fetchFn: typeof globalThis.fetch = globalThis.fetch, timeoutMs = 15_000): Promise<boolean> {
  try {
    const res = await fetchFn(`${baseUrl.replace(/\/+$/, "")}/chat/completions`, {
      method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` }, body: "{}", redirect: "error", signal: AbortSignal.timeout(timeoutMs),
    });
    await res.body?.cancel();
    return res.status === 401;
  } catch {
    return false;
  }
}

const AIHUBMIX = /^https:\/\/aihubmix\.com\/v1\/*$/;

/**
 * AIHubMix's `/v1/models` gives names only; its public model list also gives the price, the kind of model and whether it
 * takes tool calls. Only a price of zero read there makes a model free, not its name alone (ADR-0415). No key is sent.
 */
async function listAihubmix(fetchFn: typeof globalThis.fetch, timeoutMs: number): Promise<Array<Record<string, unknown>>> {
  const res = await fetchFn("https://aihubmix.com/api/v1/models", { headers: { accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const list = ((await res.json()) as { data?: unknown } | null)?.data;
  return (Array.isArray(list) ? list : []).flatMap((m: Record<string, unknown> | null): Array<Record<string, unknown>> => {
    if (typeof m?.model_id !== "string") return [];
    const context = Number(m.context_length);
    const modalities = typeof m.input_modalities === "string" ? m.input_modalities.split(",").map((s) => s.trim()) : undefined;
    return [{
      id: m.model_id, pricing: m.pricing, type: m.types,
      tools: m.tool_call === true || /tool_calling|function_calling/.test(String(m.features ?? "")),
      active: (m.retire_stage === undefined || m.retire_stage === "active") && !/has been removed from the platform/i.test(String(m.desc ?? "")),
      ...(context > 0 ? { context_length: context } : {}), ...(modalities ? { input_modalities: modalities } : {}),
    }];
  });
}

const CLOUDFLARE_AI = /^(https:\/\/api\.cloudflare\.com\/client\/v4\/accounts\/[^/]+\/ai)\/v1$/;

/**
 * Cloudflare's OpenAI-compatible API has no model list; the account's model search has, one record per model with its
 * properties ("function_calling", "context_window"). Each becomes `{ id, tools, context }` so the provider's `usable`
 * can judge it like any other list.
 */
async function listCloudflare(aiBase: string, apiKey: string | undefined, fetchFn: typeof globalThis.fetch, timeoutMs: number): Promise<Array<Record<string, unknown>>> {
  const res = await fetchFn(`${aiBase}/models/search?task=${encodeURIComponent("Text Generation")}&per_page=100`, {
    headers: { accept: "application/json", ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
    redirect: "error",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = (await res.json()) as { result?: unknown } | null;
  const list = Array.isArray(body?.result) ? body.result : [];
  return list.flatMap((m): Array<Record<string, unknown>> => {
    if (!m || typeof m !== "object" || typeof (m as { name?: unknown }).name !== "string") return [];
    const props = Array.isArray((m as { properties?: unknown }).properties) ? (m as { properties: Array<{ property_id?: unknown; value?: unknown }> }).properties : [];
    const prop = (id: string) => props.find((p) => p.property_id === id)?.value;
    const fc = prop("function_calling");
    const context = Number(prop("context_window"));
    return [{ id: (m as { name: string }).name, tools: fc === true || fc === "true", ...(Number.isFinite(context) && context > 0 ? { context } : {}) }];
  });
}

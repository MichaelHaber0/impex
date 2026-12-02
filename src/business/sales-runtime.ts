import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { App } from "../app.ts";
import { createGmailClient } from "../email/gmail.ts";
import { brevoMarketing, consentGateway, gmailSalesInbox, orderingGateway } from "./sales-adapters.ts";
import { braveDiscovery } from "./sales-discovery.ts";
import { isSalesSendDay, loadSalesSettings } from "./sales.ts";
import { SalesLedger } from "./sales-ledger.ts";
import { emailKey } from "./sales-qualification.ts";
import { heldInBackground } from "../directives/store.ts";
import { createSalesOperations, type OperationsConfig } from "./sales-operations.ts";

const http = z.url({ protocol: /^https$/ }).refine((value) => {
  const url = new URL(value);
  return !url.username && !url.password && !url.search && !url.hash;
});
const origin = http.refine((value) => new URL(value).origin === value);
const number = (min: number, max: number) => z.number().int().min(min).max(max);
const hex = z.string().regex(/^[a-f0-9]{64}$/);
const optionsSchema = z.object({
  mode: z.enum(["shadow", "active"]).default("shadow"),
  target: number(1, 300).default(300),
  minScore: number(68, 100).default(68),
  discovery: z.object({
    markets: z.array(z.string().trim().regex(/^[^,\r\n]{2,75}, [A-Z]{2}$/)).min(1).max(500),
    searchPerDay: number(1, 700), searchPerMonth: number(1, 21_700),
    concurrency: number(1, 12).default(4), authorizedProviderPlan: z.literal(true),
  }).strict().optional(),
  brevo: z.object({
    campaigns: z.array(z.object({ id: number(1, Number.MAX_SAFE_INTEGER), list: number(1, Number.MAX_SAFE_INTEGER), cap: number(1, 100), fingerprint: hex,
      sendOn: z.iso.date().refine((date) => isSalesSendDay(Date.parse(date + "T12:00:00Z")), "Saturday campaigns are not allowed").optional(),
    }).strict()).max(30),
    consentUrl: http.optional(), consentOrigin: origin.optional(), previousCampaignAudienceComplete: z.literal(true).optional(),
    dedicatedListsExclusive: z.literal(true).optional(), send: z.boolean().default(false), recipientsPerDay: number(1, 1000).default(100),
  }).strict().optional(),
  inbox: z.object({
    address: z.email(), label: z.string().regex(/^Label_[0-9]+$/), startAt: z.iso.datetime({ offset: true }),
    replies: z.boolean().default(false), followUps: z.boolean().default(false), replyPerDay: number(1, 300).default(25),
  }).strict().optional(),
  ordering: z.object({
    url: http, checkoutOrigin: origin, checkout: z.boolean().default(false), maxCases: number(1, 1000),
    maxOrderCents: number(1, 10_000_000), maxDiscountBps: number(0, 2000).default(0),
    minContributionCents: number(0, 10_000_000).default(1), discountMinCases: number(1, 1000).default(12),
    factsMaxAgeMinutes: number(1, 60).default(20),
  }).strict().optional(),
}).strict().superRefine((config, ctx) => {
  const brevo = config.brevo;
  if (brevo?.send && (!brevo.consentUrl || !brevo.consentOrigin || !brevo.previousCampaignAudienceComplete || !brevo.dedicatedListsExclusive || !brevo.campaigns.length)) {
    ctx.addIssue({ code: "custom", path: ["brevo"], message: "Sending requires a consent feed, complete prior campaign audience, exclusive campaign lists and signed-off campaign IDs" });
  }
  if (brevo && (new Set(brevo.campaigns.map((x) => x.id)).size !== brevo.campaigns.length || new Set(brevo.campaigns.map((x) => x.list)).size !== brevo.campaigns.length)) {
    ctx.addIssue({ code: "custom", path: ["brevo", "campaigns"], message: "Use distinct campaign and list IDs" });
  }
  const dated = brevo?.campaigns.flatMap((campaign) => campaign.sendOn ? [campaign.sendOn] : []) ?? [];
  if (new Set(dated).size !== dated.length) {
    ctx.addIssue({ code: "custom", path: ["brevo", "campaigns"], message: "Only one dated campaign can be approved per sending day" });
  }
  if (config.ordering?.checkout && (!config.inbox?.replies || !config.inbox)) {
    ctx.addIssue({ code: "custom", path: ["ordering", "checkout"], message: "Checkout requires the approved reply path" });
  }
});

export const salesOpsFile = (dataDir: string) => path.join(dataDir, "sales-operations", "operations.json");
export const salesOpsDb = (dataDir: string) => path.join(dataDir, "sales-operations", "ledger.sqlite");
export function readSalesOps(dataDir: string) {
  const file = salesOpsFile(dataDir);
  if (!fs.existsSync(file)) return;
  return optionsSchema.parse(JSON.parse(fs.readFileSync(file, "utf8")));
}
export type SalesOpsSettings = NonNullable<ReturnType<typeof readSalesOps>>;

function buildConfig(settings: SalesOpsSettings): OperationsConfig {
  const active = settings.mode === "active";
  return {
    target: settings.target, minScore: settings.minScore,
    markets: settings.discovery?.markets ?? [], searchPerDay: settings.discovery?.searchPerDay ?? 0,
    searchPerMonth: settings.discovery?.searchPerMonth ?? 0, concurrency: settings.discovery?.concurrency ?? 1,
    campaigns: settings.brevo?.campaigns ?? [],
    ...(settings.brevo?.consentOrigin ? { consentOrigin: settings.brevo.consentOrigin } : {}),
    allowCampaignSend: active && Boolean(settings.brevo?.send),
    allowInboxReplies: active && Boolean(settings.inbox?.replies),
    allowCheckout: active && Boolean(settings.ordering?.checkout),
    allowFollowUp: active && Boolean(settings.inbox?.followUps),
    replyPerDay: settings.inbox?.replyPerDay ?? 0,
    marketingRecipientsPerDay: settings.brevo?.recipientsPerDay ?? 100,
    maxCases: settings.ordering?.maxCases ?? 0, maxOrderCents: settings.ordering?.maxOrderCents ?? 0,
    maxDiscountBps: settings.ordering?.maxDiscountBps ?? 0, minContributionCents: settings.ordering?.minContributionCents ?? 0,
    discountMinCases: settings.ordering?.discountMinCases ?? 1, factsMaxAgeMs: (settings.ordering?.factsMaxAgeMinutes ?? 1) * 60_000,
    checkoutOrigin: settings.ordering?.checkoutOrigin ?? "",
  };
}

export function salesOpsStatus(dataDir: string) {
  const settings = readSalesOps(dataDir);
  if (!settings) return { configured: false };
  const file = salesOpsDb(dataDir);
  if (!fs.existsSync(file)) return { configured: true, mode: settings.mode, ledger: false };
  const db = new SalesLedger(file);
  try {
    return { configured: true, mode: settings.mode, ledger: true, priorAudienceLoaded: Boolean(db.get("prior_audience_loaded")),
      report: createSalesOperations(db, buildConfig(settings), {}).report(), lastReport: db.get("last_report") ?? null, inboxPaused: Boolean(db.get("inbox_pause")),
      health: Object.fromEntries(["discovery", "inbox", "marketing", "outcomes", "report"].map((lane) => [lane, { failures: db.get("failures:" + lane) ?? 0, retryAt: db.get("retry:" + lane) ?? null }])),
    };
  } finally { db.close(); }
}

type WorkerApp = Pick<App, "config" | "vault" | "logger"> & Partial<Pick<App, "mailAccounts" | "gate">>;
const secret = (app: WorkerApp, env: string, vault: string, saved?: () => string | undefined) => () => {
  const value = process.env[env]?.trim() || (app.vault.state() === "unlocked" ? app.vault.get(vault) : undefined) || saved?.();
  if (!value) throw new Error("Missing sales credential " + env);
  return value;
};

export function startSalesOperations(app: WorkerApp, settings: SalesOpsSettings) {
  const db = new SalesLedger(salesOpsDb(app.config.dataDir));
  const config = buildConfig(settings);
  if (config.allowCampaignSend && !db.get("prior_audience_loaded")) {
    config.allowCampaignSend = false;
    app.logger.warn("sales_operations_campaign_disabled", { reason: "previous campaign audience not imported" });
  }
  const client = app.config.secrets.gmailClient;
  const getToken = secret(app, "IMPEX_SALES_GMAIL_REFRESH_TOKEN", "sales-gmail-refresh-token");
  let currentGmail: ReturnType<typeof createGmailClient> | undefined;
  let previousToken: string | undefined;
  // The sales mailbox signed in as its own account in the registry (ADR-0085) comes first; it carries its own OAuth client.
  const own = () => (settings.inbox ? app.mailAccounts?.byAddress(settings.inbox.address)?.client : undefined);
  const gmailClient = () => {
    const registered = own();
    if (registered) return registered;
    if (!client) throw new Error("The sales mailbox is not signed in: add it with email_accounts");
    const token = getToken();
    if (!currentGmail || token !== previousToken) {
      currentGmail = createGmailClient({ ...client, refreshToken: token });
      previousToken = token;
    }
    return currentGmail;
  };
  const gmail: Pick<ReturnType<typeof createGmailClient>, "profile" | "token" | "read" | "send"> | undefined = client || app.mailAccounts ? {
    profile: (...args) => gmailClient().profile(...args), token: (...args) => gmailClient().token(...args),
    read: (...args) => gmailClient().read(...args), send: (...args) => gmailClient().send(...args),
  } : undefined;
  const service = createSalesOperations(db, config, {
    // Michael's standing rules and the business policy engine (ADR-0090, ADR-0091) hold answering and campaigns;
    // reading opt-outs and pausing a campaign go on.
    held: (what) => Boolean(heldInBackground(app.gate, what === "answer"
      ? { tool: "saunders_answer", input: {}, risk: "consequential", kind: "email", business: "saunders" }
      : { tool: "saunders_campaign", input: {}, risk: "consequential", kind: "bulk_email", business: "saunders" })),
    ...(settings.discovery ? { discovery: braveDiscovery(secret(app, "BRAVE_SEARCH_API_KEY", "brave-search-api-key")) } : {}),
    ...(settings.brevo ? { marketing: brevoMarketing(secret(app, "BREVO_API_KEY", "sales-brevo-api-key", () => loadSalesSettings(app.config.dataDir).brevoKey), (email) => db.blocked(emailKey(email))) } : {}),
    ...(settings.brevo?.consentUrl ? { consent: consentGateway(settings.brevo.consentUrl, secret(app, "IMPEX_SALES_CONSENT_TOKEN", "sales-consent-token")) } : {}),
    ...(settings.ordering ? { ordering: orderingGateway(settings.ordering.url, secret(app, "IMPEX_SALES_ORDERING_TOKEN", "sales-ordering-token")) } : {}),
    ...(gmail && settings.inbox ? { inbox: gmailSalesInbox(gmail, { label: settings.inbox.label, address: settings.inbox.address, startAt: Date.parse(settings.inbox.startAt) }) } : {}),
  });
  if (settings.inbox && !gmail) app.logger.warn("sales_operations_inbox_disabled", { reason: "Google OAuth client missing" });
  const inFlight = new Set<Promise<unknown>>();
  const timers: NodeJS.Timeout[] = [];
  let closing = false;
  const every = (name: string, milliseconds: number, run: () => Promise<unknown>) => {
    let running = false;
    const execute = () => {
      if (closing || running) return;
      running = true;
      const task = run().then((result) => {
        if (name === "report" && result) app.logger.info("sales_operations_daily_report", result as Record<string, unknown>);
      }).catch((error: unknown) => app.logger.warn("sales_operations_worker_failed", { lane: name, error: error instanceof Error ? error.name : "unknown" }))
        .finally(() => { running = false; inFlight.delete(task); });
      inFlight.add(task);
    };
    execute();
    const timer = setInterval(execute, milliseconds);
    timer.unref();
    timers.push(timer);
  };
  every("discovery", 120_000, service.discover);
  every("inbox", 60_000, service.inbox);
  every("marketing", 60_000, service.marketing);
  every("outcomes", 180_000, service.outcomes);
  every("report", 300_000, service.dailyReport);
  app.logger.info("sales_operations_started", { mode: settings.mode, target: settings.target });
  return () => {
    closing = true;
    timers.forEach(clearInterval);
    void Promise.allSettled([...inFlight]).then(() => db.close());
  };
}


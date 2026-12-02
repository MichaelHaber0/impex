// Wires the platform parts together (ADR-0096); used by index.ts, the tests and the load test, so all three run the
// same assembly.
import { readFileSync } from "node:fs";
import { z } from "zod";
import { CATALOG, isFree } from "../models/catalog.ts";
import type { ProviderAdapter } from "../models/types.ts";
import type { Accounts } from "./accounts.ts";
import { Control } from "./control.ts";
import { PlatformChat } from "./conversation.ts";
import { JobQueue } from "./jobs.ts";
import { ModelGate, type Candidate, type ProviderPolicy } from "./model-gate.ts";
import { platformApi } from "./platform-api.ts";
import { TenantStore, type TenantLimits } from "./tenant-store.ts";

const policyFile = z.object({
  providers: z.array(z.object({
    provider: z.string().min(1).max(40), endUsers: z.enum(["allowed", "unreviewed", "forbidden"]), reviewedOn: z.string().optional(), source: z.string().url().optional(),
    trainsOnPrompts: z.union([z.boolean(), z.literal("unknown")]), pool: z.object({ requestsPerDay: z.number().int().positive(), tokensPerDay: z.number().int().positive() }),
  }).strict()),
  models: z.array(z.object({
    provider: z.string(), model: z.string(), price: z.object({ input: z.number(), output: z.number() }).optional(),
    tier: z.enum(["strong", "efficient"]), context: z.number().int().positive(), tools: z.boolean(),
  }).strict()).default([]),
}).strict();

/**
 * Provider policies and candidate models. Policies come only from the owner's reviewed file (IMPEX_PUBLIC_PROVIDERS):
 * without it every provider is "unreviewed" and public AI stays off. Candidates are the catalog's free models plus any
 * listed in the file; a listed model without a price is refused by the gate.
 */
export function loadPolicies(file?: string): { policies: ProviderPolicy[]; candidates: Candidate[] } {
  const builtIn: Candidate[] = CATALOG.filter(isFree).map((m) => ({
    provider: m.provider, model: m.id, price: { input: 0, output: 0 }, tier: /120b|70b|large|pro/i.test(m.id) ? "strong" : "efficient", context: 128_000, tools: true,
  }));
  if (!file) return { policies: [], candidates: builtIn };
  const parsed = policyFile.parse(JSON.parse(readFileSync(file, "utf8")));
  return { policies: parsed.providers as ProviderPolicy[], candidates: [...builtIn, ...parsed.models as Candidate[]] };
}

export interface PlatformConfig {
  accounts: Accounts;
  providers?: (provider: string) => Pick<ProviderAdapter, "complete"> | undefined;
  policies?: ProviderPolicy[];
  candidates?: Candidate[];
  limits?: Partial<TenantLimits>;
  jobs?: { global?: number; perAccount?: number; leaseMs?: number };
  sendCode?: (email: string, code: string) => Promise<boolean>;
  adminToken?: string;
  dataDir: string;
  backupDir?: string;
  memoryLimit?: number;
  log?: (m: string) => void;
}

export function createPlatform(c: PlatformConfig) {
  const store = c.accounts.attach((db, key) => new TenantStore(db, key, c.limits));
  const jobs = c.accounts.attach((db, key) => new JobQueue(db, key, c.jobs));
  const control = c.accounts.attach((db) => new Control(db));
  const loaded = c.policies || c.candidates ? { policies: c.policies ?? [], candidates: c.candidates ?? [] } : loadPolicies();
  const gate = new ModelGate({
    accounts: c.accounts, policies: loaded.policies, candidates: loaded.candidates,
    user: { get requestsPerDay() { return control.settings().userRequestsPerDay; }, get tokensPerDay() { return control.settings().userTokensPerDay; } },
    settings: () => ({ inferenceOff: control.settings().inferenceOff, disabledProviders: new Set(control.settings().disabledProviders) }),
  });
  const chat = new PlatformChat({ store, gate, control, providers: c.providers ?? (() => undefined) });
  const api = platformApi({
    accounts: c.accounts, store, chat, jobs, control, gate, dataDir: c.dataDir, memoryLimit: c.memoryLimit ?? 180 * 1024 * 1024, log: c.log ?? (() => {}),
    ...(c.sendCode ? { sendCode: c.sendCode } : {}), ...(c.adminToken ? { adminToken: c.adminToken } : {}), ...(c.backupDir ? { backupDir: c.backupDir } : {}),
  });
  return { store, jobs, control, gate, chat, api };
}

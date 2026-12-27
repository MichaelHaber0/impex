// Wires the platform parts together (ADR-0096); used by index.ts, the tests and the load test, so all three run the
// same assembly.
import { readFileSync } from "node:fs";
import type { ProviderAdapter } from "../models/types.ts";
import { Budget } from "./abilities.ts";
import type { Speech } from "./media.ts";
import { AccountState } from "./account-state.ts";
import type { Accounts } from "./accounts.ts";
import { Control } from "./control.ts";
import { PlatformChat } from "./conversation.ts";
import { Feedback, type FeedbackOptions } from "./feedback.ts";
import { MailService } from "./mail/service.ts";
import { MailStore, type MailLimits } from "./mail/store.ts";
import type { MailSender, SendCaps } from "./mail/outbound.ts";
import type { PhotonBroker } from "./mail/photon.ts";
import { JobQueue } from "./jobs.ts";
import { ModelGate, providerPolicies, type Candidate, type ProviderPolicy } from "./model-gate.ts";
import { ModelTest } from "./model-test.ts";
import { PlanDesk } from "./plans.ts";
import { publicFetch } from "./web.ts";
import { platformApi } from "./platform-api.ts";
import { TenantStore, type TenantLimits } from "./tenant-store.ts";
import { smallPatterns } from "../shared/room.ts";

/**
 * Provider policies and candidate models. Policies come only from the owner's reviewed file (IMPEX_PUBLIC_PROVIDERS):
 * without it every provider is "unreviewed" and public AI stays off. Candidates are the catalog's free models plus any
 * listed in the file; a listed model without a price is refused by the gate.
 */
export function loadPolicies(file?: string): { policies: ProviderPolicy[]; candidates: Candidate[] } {
  return providerPolicies(file ? JSON.parse(readFileSync(file, "utf8")) : undefined);
}

export interface PlatformConfig {
  accounts: Accounts;
  providers?: (provider: string) => Pick<ProviderAdapter, "complete"> | undefined;
  policies?: ProviderPolicy[];
  candidates?: Candidate[];
  limits?: Partial<TenantLimits>;
  jobs?: { global?: number; perAccount?: number; leaseMs?: number };
  sendCode?: (email: string, code: string, purpose: "signup" | "reset") => Promise<boolean>;
  /** Whether a sign-up code can be sent now (the broker's share for sign-ups is not used up); absent: always. */
  signupOpen?: () => Promise<boolean>;
  adminToken?: string;
  dataDir: string;
  backupDir?: string;
  memoryLimit?: number;
  log?: (m: string) => void;
  /** The clock of the sign-in limits and sessions; tests freeze it so a rate-limit window edge cannot fall inside a run. */
  now?: () => number;
  /** How the stress test of the models waits between two questions (tests do not). */
  testSleep?: (ms: number) => Promise<unknown>;
  /** How public tools reach the web (tests pass a stub); default: fetchPublic through the server's egress proxy. */
  webFetch?: typeof fetch;
  /** The service that signs iPhone shortcuts (ADR-0384); without it people get the words for Apple's own builder. */
  shortcutSigner?: string;
  /** Recordings written down a day for everybody together (default: what the free speech service allows). */
  hearsADay?: number;
  /** Writes down voice notes (ADR-0170); also settable later as `platform.chat.speech`. */
  speech?: Speech;
  /** Sends a due reminder to the account's own chat (the iMessage line's deliver); also settable later as `platform.hooks.deliver`. */
  deliver?: (account: string, text: string) => Promise<boolean>;
  /** The feedback collector (ADR-0172): wishes people text IMPEX reach the owner by email. Absent: off. */
  feedback?: FeedbackOptions;
  /** Native email (ADR-0171). Absent: no mailboxes, no mail tools. */
  mail?: { domain?: string; sender?: MailSender; photon?: PhotonBroker; caps?: Partial<SendCaps>; sendAccounts?: (account: string) => boolean; limits?: Partial<MailLimits> };
}

export function createPlatform(c: PlatformConfig) {
  smallPatterns();
  const store = c.accounts.attach((db, key) => new TenantStore(db, key, c.limits));
  store.pruneFiles(c.now?.());
  c.accounts.whenDeleted((account) => store.meanings.drop(account));
  const jobs = c.accounts.attach((db, key) => new JobQueue(db, key, { ...(c.now ? { now: c.now } : {}), ...c.jobs }));
  const control = c.accounts.attach((db) => new Control(db));
  const state = c.accounts.attach((db, key) => new AccountState(db, key));
  const loaded = c.policies || c.candidates ? { policies: c.policies ?? [], candidates: c.candidates ?? [] } : loadPolicies();
  const gate = new ModelGate({
    accounts: c.accounts, policies: loaded.policies, candidates: loaded.candidates,
    user: { get requestsPerDay() { return control.settings().userRequestsPerDay; }, get tokensPerDay() { return control.settings().userTokensPerDay; } },
    settings: () => ({ inferenceOff: control.settings().inferenceOff, disabledProviders: new Set(control.settings().disabledProviders), unlimitedAccounts: new Set(control.settings().unlimitedAccounts) }),
    ...(c.now ? { now: c.now } : {}), // one clock: the conversation tells the gate until when a model rests
    ...(c.hearsADay ? { hearsADay: c.hearsADay } : {}),
  });
  const feedback = c.feedback ? c.accounts.attach((db, key) => new Feedback(db, key, c.accounts, { ...c.feedback!, ...(c.now ? { now: c.now } : {}) })) : undefined;
  // Set by the layers wired after the platform (the iMessage line): reminders out, account deletion in (E-452).
  const hooks: { deliver?: (account: string, text: string) => Promise<boolean>; accountDeleted?: (account: string) => void } = c.deliver ? { deliver: c.deliver } : {};
  const mail = c.mail ? new MailService({
    store: c.accounts.attach((db, key) => new MailStore(db, key, { ...(c.mail!.domain ? { domain: c.mail!.domain } : {}), ...(c.mail!.limits ? { limits: c.mail!.limits } : {}) })),
    accounts: c.accounts, ...(c.mail.sender ? { sender: c.mail.sender } : {}), ...(c.mail.photon ? { photon: c.mail.photon } : {}), ...(c.mail.caps ? { caps: c.mail.caps } : {}), ...(c.mail.sendAccounts ? { sendAccounts: c.mail.sendAccounts } : {}), ...(c.now ? { now: c.now } : {}),
    deliver: (account, text) => hooks.deliver ? hooks.deliver(account, text) : Promise.resolve(false), ...(c.log ? { log: c.log } : {}),
  }) : undefined;
  let guess: (account: string) => string | undefined = () => undefined;
  const plans = new PlanDesk({ state, jobs, likely: (account) => guess(account), fetch: c.webFetch ?? publicFetch, ...(c.now ? { now: c.now } : {}) });
  const chat = new PlatformChat({ plans, store, state, gate, control, providers: c.providers ?? (() => undefined), budget: new Budget(c.accounts, c.now), jobs, ...(mail ? { mail } : {}),
    ...(c.webFetch ? { fetch: c.webFetch } : {}), ...(c.shortcutSigner ? { signer: c.shortcutSigner } : {}), ...(c.speech ? { speech: c.speech } : {}), ...(c.now ? { now: c.now } : {}), ...(feedback ? { feedback } : {}) });
  chat.memoryLimit = c.memoryLimit ?? 180 * 1024 * 1024;
  const modelTest = c.accounts.attach((db) => new ModelTest({ db, accounts: c.accounts, gate, providers: c.providers ?? (() => undefined), zone: (account) => state.zone(account),
    ...(c.now ? { now: c.now } : {}), ...(c.testSleep ? { sleep: c.testSleep } : {}), ...(c.log ? { log: c.log } : {}) }));
  guess = (account) => chat.likelyZone(account); // set by the line that knows the number
  const api = platformApi({
    plans,
    accounts: c.accounts, store, chat, jobs, control, gate, dataDir: c.dataDir, memoryLimit: chat.memoryLimit, log: c.log ?? (() => {}),
    ...(c.sendCode ? { sendCode: c.sendCode } : {}), ...(c.signupOpen ? { signupOpen: c.signupOpen } : {}), ...(c.adminToken ? { adminToken: c.adminToken } : {}), ...(c.backupDir ? { backupDir: c.backupDir } : {}),
    ...(c.now ? { now: c.now } : {}),
    deliver: (account, text) => hooks.deliver ? hooks.deliver(account, text) : Promise.resolve(false),
    onAccountDeleted: (account) => { plans.forget(account); hooks.accountDeleted?.(account); },
    ...(mail ? { onEmail: (account: string, email: string) => { mail.store.ensureAddress(account, (c.now ?? Date.now)(), email.split("@")[0] ?? ""); } } : {}),
  });
  return { store, state, plans, jobs, control, gate, chat, modelTest, api, hooks, mail, feedback };
}

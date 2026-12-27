// The delivered-product registry and its health state (ADR-0273), one JSON file per tenant under
// <dataDir>/maintenance/<tenant>/: a tenant's store only ever opens its own folder (tenantKey, as workspaces do), so one
// owner's products, outages and snapshots are not visible to another. Written whole through src/shared/json-store.ts
// (flushed, renamed, .bak kept and restored when the file is damaged), so a kill leaves the old state or the new one.
import path from "node:path";
import { z } from "zod";
import { jsonFile, objectOf } from "../shared/json-store.ts";
import { tenantKey } from "../workspace/store.ts";
import { checkSchema, type CheckResult } from "./checks.ts";
import type { Diff, Manifest } from "./files.ts";
import type { Look } from "./site-browser.ts";

/** Scopes a repair may use. `deploy` is never one of them: it is checked on its own, after a repair passed (ADR-0273). */
export const REPAIR_SCOPES = ["edit_files", "run_code"] as const;
export type RepairScope = (typeof REPAIR_SCOPES)[number];
export const DEFAULT_ATTEMPTS = 3;
export const MAX_ATTEMPTS = 5;

export const productSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/),
  name: z.string().trim().min(1).max(80),
  kind: z.enum(["site", "app", "api"]),
  /** Where it lives: a local folder (absolute), checked and repaired there. */
  folder: z.string().max(500).optional(),
  /** Where it runs, when it is served: informational; an http check names the health address it reads. */
  url: z.string().url().max(500).optional(),
  checks: z.array(checkSchema).min(1).max(8),
  /** Must pass (exit 0) in the folder before a repair counts. */
  regression: z.string().trim().min(1).max(300).optional(),
  /** A log file inside the folder whose tail goes into the evidence. */
  logFile: z.string().max(200).optional(),
  repair: z.object({
    /** The owner's own words for the repair goal ({name}, {folder}, {regression} are filled in); IMPEX adds the rules and the evidence. */
    goal: z.string().max(1000).optional(),
    scopes: z.array(z.enum(REPAIR_SCOPES)).max(2).default(["edit_files"]),
    maxAttempts: z.number().int().min(1).max(MAX_ATTEMPTS).default(DEFAULT_ATTEMPTS),
    /** on_give_up: the owner allows putting the last working copy back when every attempt failed. */
    rollback: z.enum(["never", "on_give_up"]).default("never"),
  }).strict().default({ scopes: ["edit_files"], maxAttempts: DEFAULT_ATTEMPTS, rollback: "never" }),
  notify: z.object({ skipChannels: z.array(z.string().max(30)).max(8).optional() }).strict().default({}),
  createdAt: z.string(),
  paused: z.boolean().optional(),
}).strict();
export type Product = z.infer<typeof productSchema>;
export type ProductInput = z.input<typeof productSchema>;

export type Health = "unknown" | "healthy" | "suspect" | "degraded" | "flapping" | "failing" | "repairing" | "needs_authorization" | "blocked";

/** In the title of a goal that repairs a watched product: how the cycle finds it again, and how others see that nobody asked for it. */
export const repairMark = (product: string, outage: string, n: number): string => `[maint ${product} ${outage}#${n}]`;
export const REPAIR = /\[maint \S+ \S+#\d+\]/;

export interface Attempt {
  n: number;
  /** Written into the goal's title before it is created, so a restart finds a goal it created but did not record. */
  marker: string;
  goalId?: string;
  startedAt: string;
  before: Manifest;
  /** The folder was copied before the attempt, so a repair that makes it worse can be undone. */
  snapshot?: boolean;
  endedAt?: string;
  outcome?: "fixed" | "not_fixed" | "made_worse" | "cancelled";
  reason?: string;
  changed?: Diff;
  reverted?: boolean;
}

export interface Evidence {
  at: string;
  failing: Array<Pick<CheckResult, "name" | "type" | "output" | "error" | "cause" | "findings">>;
  changedSinceGreen: Diff;
  greenAt?: string;
  logTail: string[];
  temporary: boolean;
  cause: string;
}

export interface Outage {
  id: string;
  openedAt: string;
  failing: string[];
  evidence: Evidence;
  attempts: Attempt[];
  /** Which messages about it went out (stage -> time): one outage is one thread, each stage said once. */
  told: Record<string, string>;
  state: "open" | "repairing" | "needs_authorization" | "blocked";
  blocker?: string;
}

export interface ProductState {
  status: Health;
  lastCheckAt?: string;
  nextCheckAt?: string;
  failStreak: number;
  history: Array<{ at: string; ok: boolean; transient?: boolean }>;
  last: CheckResult[];
  /** The last look at a site in the browser, by check name (E-872). */
  looks?: Record<string, Look>;
  green?: { at: string; checks: string[]; manifest: Manifest; snapshot: boolean };
  outage?: Outage;
  flapping?: { since: string; told?: string };
  closed: Array<{ id: string; openedAt: string; closedAt: string; outcome: string }>;
}

interface Doc { products: Product[]; state: Record<string, ProductState> }

export const emptyState = (): ProductState => ({ status: "unknown", failStreak: 0, history: [], last: [], closed: [] });

export interface MaintenanceStore {
  readonly dir: string;
  readonly tenant: string;
  read(): Doc;
  write(doc: Doc): void;
}

export function createMaintenanceStore(o: { dataDir: string; tenant: string; now?: () => number; warn?: (d: string) => void }): MaintenanceStore {
  const tenant = tenantKey(o.tenant);
  const dir = path.join(o.dataDir, "maintenance", tenant);
  const disk = jsonFile<Doc>(path.join(dir, "products.json"), {
    indent: 2, mode: 0o600, holds: "watched products", ...(o.now ? { now: o.now } : {}), ...(o.warn ? { warn: o.warn } : {}),
    parse: (data) => {
      const doc = objectOf(data);
      const products = Array.isArray(doc.products) ? doc.products.flatMap((p) => { const r = productSchema.safeParse(p); return r.success ? [r.data] : []; }) : [];
      const raw = doc.state && typeof doc.state === "object" && !Array.isArray(doc.state) ? (doc.state as Record<string, ProductState>) : {};
      const state: Record<string, ProductState> = {};
      for (const p of products) state[p.id] = { ...emptyState(), ...(raw[p.id] ?? {}) };
      return { products, state };
    },
    empty: () => ({ products: [], state: {} }),
  });
  return { dir, tenant, read: () => disk.read(), write: (doc) => disk.write(doc) };
}

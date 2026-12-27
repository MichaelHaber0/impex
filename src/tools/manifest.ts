// The tool contract (ADR-0210): one description of every tool and one shape for what a tool hands back.
//
// The facts are the ones the registry already acts on (risk, noReplay, repeatSafe, timeoutMs, paid, group, the breaker),
// gathered so they can be read, audited and shown in one place. Nothing here decides whether a call runs: the governor,
// the guard and the registry do that, and this file only reports what they will do.
import { z } from "zod";
import type { PaidService } from "../config/paid.ts";
import type { Exits } from "../shared/exit-codes.ts";
import type { Risk, Tool } from "./registry.ts";

/** What a tool may hand back: text, plus the structured parts the runtime uses (links, a source, a file, pictures). */
const artifact = z.object({ name: z.string(), path: z.string() });
const output = z.object({
  text: z.string().describe("What the tool found or did, in words, for the model to read."),
  urls: z.array(z.string()).optional().describe("Links the tool vouches for (search-engine result URLs), never scraped from text."),
  links: z.array(z.string()).optional().describe("Links of the page this result shows, chosen by the page."),
  source: z.object({
    url: z.string(), retrievedAt: z.string(),
    publishedAt: z.string().optional(), lastModified: z.string().optional(), ageSeconds: z.number().optional(),
  }).optional().describe("Where the text came from and when."),
  artifact: artifact.optional().describe("A file the tool made."),
  artifacts: z.array(artifact).optional().describe("All of them, when one call made several files."),
  card: z.object({ name: z.string(), text: z.string() }).optional().describe("Words for the person that go out under the answer as they stand."),
  images: z.array(z.object({ mediaType: z.string().regex(/^image\//), data: z.string() })).optional().describe("Pictures for the model to look at."),
  failed: z.boolean().optional().describe("The tool ran but what it was asked to do did not happen."),
  exits: z.object({ pipe: z.array(z.number()).optional(), program: z.number().optional() }).optional().describe("How the programs of a command line ended, where its own exit code hides it."),
  record: z.string().optional().describe("What the tool states for the task's record, in lines of its own, where the start of the text does not hold it."),
  answer: z.string().optional().describe("The finished reply, written by the tool from what it looked up."),
  outside: z.boolean().optional().describe("The text shows lines of a file written after outside text was read."),
  private: z.boolean().optional().describe("Whether this very result shows private data; left out, the tool's own mark decides."),
  unsure: z.boolean().optional().describe("The answer is only likely: there may be a better one."),
});

/** The JSON Schema of a tool's structured output (a plain string is the same as `{ text }`). */
export function toolOutputSchema(): Record<string, unknown> {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(output) as Record<string, unknown>;
  return rest;
}

/** A tool answered with something that is not a string and not the output shape. The call is not a success. */
export class MalformedOutput extends Error {
  override name = "MalformedOutput";
}

export const NO_OUTPUT = "(the tool returned no output)";

/**
 * Checks what a tool returned against the output shape. A string is the same as `{ text }`. An empty answer is said to be
 * empty (a blank reads as a result to a model, and some providers refuse an empty tool message). Anything else throws
 * `MalformedOutput`, naming the tool and the first thing that is wrong.
 */
export function checkToolOutput(tool: string, value: unknown): { text: string; urls?: string[]; links?: string[]; source?: z.infer<typeof output>["source"]; artifact?: { name: string; path: string }; artifacts?: { name: string; path: string }[]; card?: { name: string; text: string }; images?: Array<{ mediaType: string; data: string }>; failed?: boolean; record?: string; answer?: string; unsure?: boolean; outside?: boolean; private?: boolean; exits?: Exits } {
  if (typeof value === "string") return { text: value === "" ? NO_OUTPUT : value };
  const parsed = output.safeParse(value);
  if (!parsed.success) {
    const i = parsed.error.issues[0]!;
    const what = value === undefined ? "nothing" : value === null ? "null" : typeof value !== "object" ? `a ${typeof value}` : `${i.path.join(".") || "(result)"}: ${i.message}`;
    throw new MalformedOutput(`Tool ${tool} returned a malformed result (${what}). What it did, if anything, was not confirmed.`);
  }
  const v = parsed.data;
  return { ...v, text: v.text === "" ? NO_OUTPUT : v.text };
}

export type Permission = "runs" | "asks-unless-granted" | "always-asks";
export type SideEffects = "none" | "internal" | "external";
export type Idempotency = "read-only" | "repeat-safe" | "no-replay" | "undeclared";

export interface ToolManifestEntry {
  name: string;
  description: string;
  /** The group it loads with (`load_tools`), or null when it is always in the tool list. */
  group: string | null;
  risk: Risk;
  /** What the governor does with a call at the default autonomy: run it, ask unless Michael granted the tool, or always ask. */
  permission: Permission;
  /** none: reads only. internal: changes IMPEX's own state or workspace (can be undone). external: changes something outside IMPEX. */
  sideEffects: SideEffects;
  /** Whether making the same call twice is harmless: read-only, repeat-safe, or never repeated blindly (no-replay). */
  idempotency: Idempotency;
  /** The runtime makes a failed call again only for a read-only tool and only after a temporary failure. */
  retry: { automatic: boolean; attempts: number };
  /** The longest one call may take before it is given up as hung; null: no limit. */
  timeoutMs: number | null;
  /** free, or the per-use service it bills and that must be named in IMPEX_PAID_SERVICES (E-85). */
  cost: "free" | `paid:${PaidService}`;
  /** ok, or why a call would not run right now. */
  available: string;
  untrustedOutput: boolean;
  privateOutput: boolean;
  runsOnHost: boolean;
  contained: boolean;
  inputSchema: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
  /** The alternatives the tool declares, and those of them that are registered now. */
  declaredAlternatives: string[];
  alternatives: string[];
}

export interface ManifestContext {
  inputSchema: Record<string, unknown>;
  readRetries: number;
  defaultTimeoutMs: number;
  /** The circuit breaker is holding this tool's service. */
  held: boolean;
  paidRefusal: string | undefined;
  registered: ReadonlySet<string>;
}

export function manifestEntry(tool: Tool, c: ManifestContext): ToolManifestEntry {
  const declared = [...(tool.alternatives ?? [])];
  const readOnly = tool.risk === "read_only";
  return {
    name: tool.name,
    description: tool.description,
    group: tool.group ?? null,
    risk: tool.risk,
    permission: readOnly ? "runs" : tool.risk === "reversible" ? "asks-unless-granted" : "always-asks",
    sideEffects: readOnly ? "none" : tool.risk === "reversible" ? "internal" : "external",
    idempotency: readOnly ? "read-only" : tool.repeatSafe ? "repeat-safe" : tool.noReplay ? "no-replay" : "undeclared",
    retry: readOnly && !tool.ownRetries ? { automatic: true, attempts: c.readRetries } : { automatic: false, attempts: 0 },
    timeoutMs: tool.timeoutMs === undefined ? c.defaultTimeoutMs : tool.timeoutMs === 0 ? null : tool.timeoutMs,
    cost: tool.paid ? `paid:${tool.paid}` : "free",
    available: c.paidRefusal ?? (c.held ? "held: failed several times in a row with temporary errors, left alone for a while" : "ok"),
    untrustedOutput: tool.untrustedOutput === true,
    privateOutput: tool.privateOutput === true,
    runsOnHost: tool.runsOnHost === true,
    contained: tool.contained === true,
    inputSchema: c.inputSchema,
    outputSchema: toolOutputSchema(),
    declaredAlternatives: declared,
    alternatives: declared.filter((n) => n !== tool.name && c.registered.has(n)),
  };
}

export interface AuditFinding { tool: string; problem: "idempotency-undeclared" | "description-too-short"; detail: string }

/** Least a description must say for a model to pick the tool: what it does. */
export const MIN_DESCRIPTION_CHARS = 25;

/**
 * What a registry of tools must declare about itself: an action that sends, deletes, pays or publishes says whether a
 * repeat is harmless (`repeatSafe`) or must never be made blindly (`noReplay`), because the runtime treats a lost answer
 * differently for each; every tool has a description a model can choose by.
 */
export function auditManifest(entries: readonly ToolManifestEntry[]): AuditFinding[] {
  const out: AuditFinding[] = [];
  for (const e of entries) {
    if (e.risk === "consequential" && e.idempotency === "undeclared") out.push({ tool: e.name, problem: "idempotency-undeclared", detail: "a consequential tool must set noReplay or repeatSafe" });
    if (e.description.trim().length < MIN_DESCRIPTION_CHARS) out.push({ tool: e.name, problem: "description-too-short", detail: `${e.description.trim().length} characters` });
  }
  return out;
}

// The capability registry (ADR-0250): what IMPEX can do right now, as data, and how a need is matched to it.
//
// It is a view over what already exists: the tool manifest (ADR-0210) says what each tool is, how risky it is, what it costs
// and whether it is available; the ledger (ledger.ts) adds how often it worked. Nothing here runs a tool or changes a
// permission. When a need matches no usable tool the answer is a route (connect a service, use an adapter, build one under
// the review rules in adapters.ts), never a quiet "cannot".
import type { ToolManifestEntry } from "../tools/manifest.ts";

export type CapabilityKind = "builtin" | "custom" | "adapter" | "mcp";
/** Where a call runs: IMPEX's own process, a program on this computer, a contained workspace, the PC through the bridge, or outside. */
export type Environment = "process" | "host" | "contained" | "pc" | "external";

export interface Reliability { calls: number; failures: number; /** failures / calls, or null while there are fewer than MIN_CALLS. */ failureRate: number | null }
export const MIN_CALLS = 5;

export interface CapabilityEntry {
  name: string;
  kind: CapabilityKind;
  group: string | null;
  summary: string;
  /** The operations it offers: the tool itself, plus the values of an `action`/`operation`/`mode` argument. */
  operations: string[];
  permission: ToolManifestEntry["permission"];
  risk: ToolManifestEntry["risk"];
  sideEffects: ToolManifestEntry["sideEffects"];
  environment: Environment;
  cost: ToolManifestEntry["cost"];
  /** "ok", or why a call would not run now. */
  availability: string;
  /** What to be careful about, in words. */
  security: string[];
  reliability: Reliability;
  alternatives: string[];
}

const OPERATION_ARGS = new Set(["action", "operation", "op", "mode", "command", "method"]);

/** The values of an enum argument that names what the tool does (`action: "list" | "add"`). */
export function operationsOf(inputSchema: Record<string, unknown>): string[] {
  const props = (inputSchema as { properties?: Record<string, { enum?: unknown[]; anyOf?: Array<{ const?: unknown; enum?: unknown[] }> }> }).properties;
  if (!props) return [];
  const out: string[] = [];
  for (const [key, p] of Object.entries(props)) {
    if (!OPERATION_ARGS.has(key) || !p) continue;
    const values = p.enum ?? p.anyOf?.flatMap((a) => a.enum ?? (a.const !== undefined ? [a.const] : [])) ?? [];
    for (const v of values) if (typeof v === "string" && v.length <= 40) out.push(v);
  }
  return [...new Set(out)];
}

export function environmentOf(m: ToolManifestEntry, kind: CapabilityKind): Environment {
  if (m.name === "pc_do" || m.group === "pc") return "pc";
  if (m.contained || kind === "adapter") return "contained";
  if (kind === "mcp") return m.runsOnHost ? "host" : "external";
  if (m.runsOnHost) return "host";
  return "process";
}

export function securityNotes(m: ToolManifestEntry): string[] {
  const out: string[] = [];
  if (m.permission === "always-asks") out.push("asks Michael unless he granted it");
  else if (m.permission === "asks-unless-granted") out.push("changes IMPEX's own state; asks unless granted");
  if (m.sideEffects === "external") out.push("changes something outside IMPEX");
  if (m.untrustedOutput) out.push("its output is third-party text and taints the task");
  if (m.privateOutput) out.push("its output is private business data (stays on private-safe models)");
  if (m.runsOnHost) out.push("runs programs on this computer");
  if (m.idempotency === "no-replay") out.push("never repeated blindly");
  return out;
}

export function kindOf(m: ToolManifestEntry): CapabilityKind {
  if (m.name.includes("__")) return "mcp";
  if (m.group === "adapters") return "adapter";
  if (m.group === "toolmaker") return "custom";
  return "builtin";
}

export function capabilityOf(m: ToolManifestEntry, reliability: Reliability): CapabilityEntry {
  const kind = kindOf(m);
  const firstSentence = m.description.replace(/\s+/g, " ").trim().split(/(?<=[.!?])\s/)[0] ?? "";
  return {
    name: m.name,
    kind,
    group: m.group,
    summary: firstSentence.length > 180 ? `${firstSentence.slice(0, 177)}...` : firstSentence,
    operations: [...new Set([m.name, ...operationsOf(m.inputSchema)])],
    permission: m.permission,
    risk: m.risk,
    sideEffects: m.sideEffects,
    environment: environmentOf(m, kind),
    cost: m.cost,
    availability: m.available,
    security: securityNotes(m),
    reliability,
    alternatives: m.alternatives,
  };
}

/** The registry as capability entries; `reliability` answers from what the ledger has seen of each tool. */
export function capabilityEntries(manifest: readonly ToolManifestEntry[], reliability: (tool: string) => Reliability): CapabilityEntry[] {
  return manifest.map((m) => capabilityOf(m, reliability(m.name)));
}

// ------------------------------------------------------------------------------------------------ matching a need

const STOP = new Set(["the", "and", "for", "with", "that", "this", "from", "into", "have", "need", "needs", "can", "you", "your", "please", "some", "any", "tool", "tools", "using", "use", "make", "want", "wants", "get", "then", "all", "are", "not", "but", "has", "its", "out"]);

/** Lower-case words of at least three letters, a crude plural folded away, stop words dropped. */
export function words(text: string): string[] {
  const out = new Set<string>();
  for (const w of text.toLowerCase().split(/[^a-z0-9]+/)) {
    if (w.length < 3 || STOP.has(w)) continue;
    out.add(w.length > 3 && w.endsWith("s") && !w.endsWith("ss") && w !== "news" ? w.slice(0, -1) : w);
  }
  return [...out];
}

export interface CapabilityMatch {
  entry: CapabilityEntry;
  score: number;
  /** The words of the need this tool answers. */
  matched: string[];
  /** It would run now (no paid refusal, no held service). */
  usable: boolean;
}

/**
 * Tools that fit a need, best first. A tool that is held or refused is still listed (with its reason) because a need
 * that matches only an unavailable tool should say so, and after the usable ones. Among equal fits: free before paid,
 * less risky before more, a proven tool before one that often fails.
 */
export function searchCapabilities(entries: readonly CapabilityEntry[], need: string, max = 8): CapabilityMatch[] {
  const wanted = words(need);
  if (!wanted.length) return [];
  const out: CapabilityMatch[] = [];
  for (const e of entries) {
    const nameWords = words(e.name.replace(/_/g, " "));
    const opWords = new Set(e.operations.flatMap((o) => words(o.replace(/_/g, " "))));
    const textWords = new Set(words(`${e.summary} ${e.group ?? ""}`));
    let score = 0;
    const matched: string[] = [];
    for (const w of wanted) {
      const hit = nameWords.includes(w) ? 4 : opWords.has(w) ? 3 : textWords.has(w) ? 1 : 0;
      if (hit) { score += hit; matched.push(w); }
    }
    if (score > 0) out.push({ entry: e, score, matched, usable: e.availability === "ok" });
  }
  const risk = { read_only: 0, reversible: 1, consequential: 2 } as const;
  const failure = (e: CapabilityEntry) => e.reliability.failureRate ?? 0;
  out.sort((a, b) =>
    Number(b.usable) - Number(a.usable) || b.score - a.score ||
    Number(a.entry.cost !== "free") - Number(b.entry.cost !== "free") ||
    risk[a.entry.risk] - risk[b.entry.risk] || failure(a.entry) - failure(b.entry) || a.entry.name.localeCompare(b.entry.name));
  return out.slice(0, max);
}

/** Words that say what is done but not to what: alone they fit half of all tools ("send a fax" is not a job for `authorize`). */
const WEAK = new Set(["send", "read", "check", "order", "create", "list", "look", "find", "show", "open", "add", "book", "statu", "status", "search", "write", "update", "delete", "remove", "change", "set", "start", "stop", "run", "call", "save", "pay", "file", "last", "new", "my"]);

/** A match is a real answer to the need when it covers all of its words, or at least half of them and one that says what it is about. */
export function strongMatch(m: CapabilityMatch, need: string): boolean {
  const n = words(need).length;
  return m.usable && m.matched.length >= Math.max(1, Math.ceil(n / 2)) && (m.matched.length === n || m.matched.some((w) => !WEAK.has(w)));
}

// -------------------------------------------------------------------------------------------- the route for a need

export interface Connectable {
  name: string;
  title?: string;
  description?: string;
  /** "known": IMPEX can connect it by name, nothing is set up yet. Otherwise the state of a connection that exists. */
  status: string;
  /** The need names this service in its own words ("my Notion database"). */
  named?: boolean;
}

export type Route =
  | { route: "use-existing"; tool: string; why: string }
  | { route: "connect-service"; service: string; why: string }
  | { route: "build-adapter"; why: string; rules: string[] }
  | { route: "ask-michael"; why: string };

/** The rules a built adapter keeps (adapters.ts enforces each in code). */
export const ADAPTER_RULES = [
  "Prefer an official API or a structured interface over driving a web page; never get around a sign-in, an access restriction or a CAPTCHA.",
  "Declare every host it will call; any other host is refused when it runs.",
  "Node built-ins only: no packages are installed for it (a package it needs is a request to Michael, with its license and what it does).",
  "It reads its arguments from IMPEX_ARGS and prints its result; it cannot read other files, start programs or write anywhere.",
  "It must pass a test run you give with the expected output before it is registered; it is then registered restricted: every run asks Michael unless he grants it, and nothing promotes it by itself.",
];

/**
 * Where a need goes when asked for: an existing tool that fits, a service Michael can connect, or a built adapter. The
 * order is the cheapest honest one; each step says why, so a failure to find a tool is never silent.
 */
export function routeFor(need: string, entries: readonly CapabilityEntry[], connectable: readonly Connectable[], adapterBuilding: boolean): { matches: CapabilityMatch[]; route: Route } {
  const matches = searchCapabilities(entries, need);
  const wanted = new Set(words(need));
  const shared = (text: string) => words(text).filter((w) => wanted.has(w)).length;
  const named = connectable.find((c) => c.named);
  // A tool that says nothing of the service he named ("a customer in Stripe") is not the one for it.
  const ofIt = (e: CapabilityEntry) => !named || words(`${named.name} ${named.title ?? ""}`).some((w) => words(`${e.name} ${e.group ?? ""} ${e.summary}`).includes(w));
  const strong = matches.find((m) => strongMatch(m, need) && ofIt(m.entry));
  if (strong) return { matches, route: { route: "use-existing", tool: strong.entry.name, why: `matches ${strong.matched.join(", ")}; ${strong.entry.cost === "free" ? "free" : `needs ${strong.entry.cost}`}` } };
  // A service he did not name has to fit by what it is for: one shared word ("API", "customers") is no fit (E-763).
  const service = named ?? connectable.find((c) => c.status !== "known" && shared(`${c.name} ${c.description ?? ""}`) >= Math.max(2, Math.ceil(wanted.size / 2)));
  if (service) {
    const why = service.status === "connected" ? `${service.name} is connected but exposes no tool that fits; check its tools with load_tools`
      : service.status === "known" ? `${service.title ?? service.name} is not connected yet (${service.description ?? "an outside service"}); connect_service {"name":"${service.name}"} in the group "connections" gives a private setup link, only Michael can sign in or enter the key`
      : `${service.name} is available but not signed in: only Michael can sign in`;
    return { matches, route: { route: "connect-service", service: service.name, why } };
  }
  if (adapterBuilding) return { matches, route: { route: "build-adapter", why: "no registered tool, connection or adapter answers this need", rules: ADAPTER_RULES } };
  return { matches, route: { route: "ask-michael", why: "no tool fits and building adapters is not switched on here (it needs IMPEX_SELF_IMPROVE and a machine IMPEX controls)" } };
}

export function describeRoute(need: string, r: ReturnType<typeof routeFor>): string {
  const lines = [`Need: ${need}`];
  if (r.matches.length) {
    lines.push("Closest tools:");
    for (const m of r.matches.slice(0, 5)) {
      const e = m.entry;
      const rel = e.reliability.failureRate === null ? "not enough use to rate" : `${Math.round((1 - e.reliability.failureRate) * 100)}% of ${e.reliability.calls} calls worked`;
      lines.push(`- ${e.name} (${e.environment}, ${e.cost}, ${e.risk}): ${e.summary} [${m.usable ? "available" : e.availability}; ${rel}]${e.security.length ? ` Care: ${e.security.join("; ")}.` : ""}${e.alternatives.length ? ` Alternatives: ${e.alternatives.join(", ")}.` : ""}`);
    }
  } else lines.push("No registered tool matches.");
  const ro = r.route;
  lines.push("", ro.route === "use-existing" ? `Route: use ${ro.tool} (${ro.why}).` : ro.route === "connect-service" ? `Route: connect ${ro.service}: ${ro.why}.` : ro.route === "build-adapter" ? `Route: build a sandboxed adapter (adapter_build): ${ro.why}.\n${ro.rules.map((x) => `- ${x}`).join("\n")}` : `Route: tell Michael: ${ro.why}.`);
  return lines.join("\n");
}

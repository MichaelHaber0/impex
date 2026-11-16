import { z } from "zod";
import type { ImagePart, ToolCall, ToolSpec } from "../models/types.ts";

/** READ.md §7: read-only, reversible, consequential (sends, deletes, payments). */
export type Risk = "read_only" | "reversible" | "consequential";

export interface ToolContext {
  signal: AbortSignal;
  now: () => number;
  fetch: typeof globalThis.fetch;
}

export interface Tool<I = unknown> {
  name: string;
  description: string;
  risk: Risk;
  /** Tools in a group are not sent to the model until it asks for the group with load_tools (ADR-0019). */
  group?: string;
  input: z.ZodType<I>;
  /** JSON Schema to show the model instead of one derived from `input` (e.g. an MCP server's own schema). */
  jsonSchema?: Record<string, unknown>;
  /** Raise the risk for particular inputs (e.g. a memory write that is a standing instruction). */
  riskFor?(input: I): Risk;
  /** Output may contain text written by third parties (web pages, MCP servers): taints the task. */
  untrustedOutput?: boolean;
  /** Narrows `untrustedOutput` by what came back: true when this result shows only trusted text (pages on sites Michael trusts, ADR-0030). */
  trustedResult?(text: string): boolean;
  /** Narrows `untrustedOutput` by input: false when this particular call reads only trusted text (IMPEX's own source, ADR-0029). */
  untrustedFor?(input: I): boolean;
  /** Once the task is tainted, ask before running with this input (e.g. a URL that carries data out).
   *  `knownUrls`: URLs from Michael's message or from search-engine results, which cannot carry data the model composed. */
  askWhenTainted?(input: I, ctx: { knownUrls: ReadonlySet<string> }): boolean;
  /** The URLs in this tool's output come from a search engine, not from page content. */
  vouchesForUrls?: boolean;
  run(input: I, ctx: ToolContext): Promise<string | ToolOutput>;
}

/** Structured tool output. `urls`: links the tool vouches for (search-engine result URLs), never scraped from text. */
export interface ToolOutput {
  text: string;
  urls?: string[];
  /** Pictures for the model to look at (a screenshot). Dropped, with a note, for models that cannot see. */
  images?: ImagePart[];
}

export interface ToolResult {
  text: string;
  isError: boolean;
  urls?: string[];
  images?: ImagePart[];
}

export interface ToolGroup {
  name: string;
  description: string;
  tools: string[];
}

export interface ToolRegistry {
  specs(): ToolSpec[];
  /** The tools sent to the model: ungrouped ones plus the groups loaded so far. */
  specsFor(active: ReadonlySet<string>): ToolSpec[];
  /** Groups that load on demand. */
  groups(): ToolGroup[];
  groupOf(name: string): string | undefined;
  describeGroup(group: string, description: string): void;
  get(name: string): Tool | undefined;
  /** Check the call's input without running it (used before asking for approval). */
  validate(call: ToolCall): { ok: true; input: unknown } | { ok: false; error: string };
  execute(call: ToolCall, ctx: ToolContext): Promise<ToolResult>;
  /** Register more tools later (e.g. from MCP servers connected after startup). */
  add(tools: Tool<any>[]): void;
  /** Take tools away again (a connection that was removed). Unknown names are ignored. */
  remove(names: string[]): void;
}

const MAX_OUTPUT_CHARS = 20_000;

function truncate(text: string): string {
  if (text.length <= MAX_OUTPUT_CHARS) return text;
  return `${text.slice(0, MAX_OUTPUT_CHARS)}\n[truncated: ${text.length - MAX_OUTPUT_CHARS} more characters]`;
}

function jsonSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema) as Record<string, unknown>;
  return rest;
}

// Tools are stored type-erased; each validates its own input with its zod schema before running.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function createToolRegistry(tools: Tool<any>[]): ToolRegistry {
  const map = new Map<string, Tool>();
  let specs: ToolSpec[] = [];
  function add(more: Tool<any>[]): void {
    const names = new Set<string>();
    for (const t of more) {
      if (map.has(t.name) || names.has(t.name)) throw new Error(`Duplicate tool: ${t.name}`);
      names.add(t.name);
    }
    for (const t of more) map.set(t.name, t as Tool);
    rebuild();
  }
  function rebuild(): void {
    specs = [...map.values()].map((t) => ({ name: t.name, description: t.description, inputSchema: t.jsonSchema ?? jsonSchema(t.input) }));
  }
  add(tools);

  function parse(call: ToolCall): { ok: true; tool: Tool; data: unknown } | { ok: false; error: string } {
    const tool = map.get(call.name);
    if (!tool) return { ok: false, error: `Unknown tool: ${call.name}` };
    const parsed = tool.input.safeParse(call.input);
    if (parsed.success) return { ok: true, tool, data: parsed.data };
    const issues = parsed.error.issues.map((i) => `${i.path.join(".") || "(input)"}: ${i.message}`).join("; ");
    return { ok: false, error: `Invalid input for ${tool.name}: ${issues}` };
  }

  const descriptions = new Map<string, string>();
  return {
    specs: () => specs,
    specsFor: (active) => specs.filter((s) => {
      const g = map.get(s.name)?.group;
      return !g || active.has(g);
    }),
    groups() {
      const out = new Map<string, ToolGroup>();
      for (const t of map.values()) {
        if (!t.group) continue;
        const g = out.get(t.group) ?? { name: t.group, description: descriptions.get(t.group) ?? "", tools: [] };
        g.tools.push(t.name);
        out.set(t.group, g);
      }
      return [...out.values()];
    },
    groupOf: (name) => map.get(name)?.group,
    describeGroup: (group, description) => void descriptions.set(group, description),
    add,
    remove(names) {
      for (const n of names) map.delete(n);
      rebuild();
    },
    get: (name) => map.get(name),
    validate(call) {
      const p = parse(call);
      return p.ok ? { ok: true, input: p.data } : { ok: false, error: p.error };
    },
    async execute(call, ctx) {
      const p = parse(call);
      if (!p.ok) return { text: p.error, isError: true };
      const { tool, data } = p;
      const parsed = { data };
      try {
        const out = await tool.run(parsed.data, ctx);
        if (typeof out === "string") return { text: truncate(out), isError: false };
        return { text: truncate(out.text), isError: false, ...(out.urls ? { urls: out.urls } : {}), ...(out.images?.length ? { images: out.images } : {}) };
      } catch (e) {
        return { text: `Tool ${tool.name} failed: ${e instanceof Error ? e.message : String(e)}`, isError: true };
      }
    },
  };
}

import { z } from "zod";
import type { ToolCall, ToolSpec } from "../models/types.ts";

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
  input: z.ZodType<I>;
  run(input: I, ctx: ToolContext): Promise<string>;
}

export interface ToolResult {
  text: string;
  isError: boolean;
}

export interface ToolRegistry {
  specs(): ToolSpec[];
  get(name: string): Tool | undefined;
  execute(call: ToolCall, ctx: ToolContext): Promise<ToolResult>;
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
  for (const t of tools) {
    if (map.has(t.name)) throw new Error(`Duplicate tool: ${t.name}`);
    map.set(t.name, t as Tool);
  }
  const specs = [...map.values()].map((t) => ({ name: t.name, description: t.description, inputSchema: jsonSchema(t.input) }));

  return {
    specs: () => specs,
    get: (name) => map.get(name),
    async execute(call, ctx) {
      const tool = map.get(call.name);
      if (!tool) return { text: `Unknown tool: ${call.name}`, isError: true };
      const parsed = tool.input.safeParse(call.input);
      if (!parsed.success) {
        const issues = parsed.error.issues.map((i) => `${i.path.join(".") || "(input)"}: ${i.message}`).join("; ");
        return { text: `Invalid input for ${tool.name}: ${issues}`, isError: true };
      }
      try {
        return { text: truncate(await tool.run(parsed.data, ctx)), isError: false };
      } catch (e) {
        return { text: `Tool ${tool.name} failed: ${e instanceof Error ? e.message : String(e)}`, isError: true };
      }
    },
  };
}

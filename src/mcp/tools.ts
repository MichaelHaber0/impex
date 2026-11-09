import { z } from "zod";
import type { Risk, Tool } from "../tools/registry.ts";
import type { McpClient, McpServerConfig, McpToolInfo } from "./client.ts";

const safe = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, "_");

/**
 * Risk of an MCP tool. Server annotations are untrusted (MCP spec), so by default every tool is
 * consequential (asks first). The config can mark tools read-only or reversible by name (readOnlyTools, reversibleTools), trust
 * the server's readOnlyHint (trustAnnotations), or set one risk for the whole server.
 */
function riskOf(info: McpToolInfo, cfg: McpServerConfig): Risk {
  if (cfg.risk) return cfg.risk;
  if (cfg.readOnlyTools?.includes(info.name)) return "read_only";
  if (cfg.reversibleTools?.includes(info.name)) return "reversible"; // asks unless granted (IMPEX_GRANTS)
  if (cfg.trustAnnotations && info.annotations?.readOnlyHint === true) return "read_only";
  return "consequential";
}

/** Claude rejects the whole request if any tool schema is not a plain object schema. */
function schemaProblem(schema: Record<string, unknown> | undefined): string | undefined {
  if (!schema) return undefined;
  if (schema.type !== "object") return "input schema must be a JSON Schema object (type: object)";
  const combo = ["oneOf", "anyOf", "allOf"].find((k) => k in schema);
  return combo ? `top-level ${combo} is not supported` : undefined;
}

export async function mcpTools(
  server: string,
  client: McpClient,
  cfg: McpServerConfig,
  onSkip: (tool: string, reason: string) => void = () => {},
): Promise<Tool<Record<string, unknown>>[]> {
  const listed = await client.listTools();
  const allowed = cfg.allowedTools ? new Set(cfg.allowedTools) : undefined;
  const seen = new Set<string>();
  return listed
    .filter((info) => !allowed || allowed.has(info.name))
    .filter((info) => {
      const problem = schemaProblem(info.inputSchema);
      if (problem) {
        onSkip(info.name, problem);
        return false;
      }
      const name = `${safe(server)}__${safe(info.name)}`.slice(0, 64);
      if (seen.has(name)) {
        onSkip(info.name, `name collides with another tool as ${name}`);
        return false;
      }
      seen.add(name);
      return true;
    })
    .map((info) => ({
      name: `${safe(server)}__${safe(info.name)}`.slice(0, 64),
      description: `[MCP: ${server}] ${info.description ?? info.annotations?.title ?? info.name}`.slice(0, 1024),
      risk: riskOf(info, cfg),
      untrustedOutput: true,
      // The server validates arguments against its own schema; we only require an object.
      input: z.record(z.string(), z.unknown()),
      jsonSchema: info.inputSchema ?? { type: "object", properties: {} },
      run: async (args, ctx) => {
        const r = await client.callTool(info.name, args, ctx.signal);
        if (r.isError) throw new Error(r.text || "the MCP tool reported an error");
        return r.text;
      },
    }));
}

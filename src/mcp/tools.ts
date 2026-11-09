import { z } from "zod";
import type { Risk, Tool } from "../tools/registry.ts";
import type { McpClient, McpServerConfig, McpToolInfo } from "./client.ts";

const safe = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, "_");

/**
 * Risk of an MCP tool. Server annotations are untrusted (MCP spec), so by default every tool is
 * consequential (asks first). The config can mark tools read-only by name (readOnlyTools), trust
 * the server's readOnlyHint (trustAnnotations), or set one risk for the whole server.
 */
function riskOf(info: McpToolInfo, cfg: McpServerConfig): Risk {
  if (cfg.risk) return cfg.risk;
  if (cfg.readOnlyTools?.includes(info.name)) return "read_only";
  if (cfg.trustAnnotations && info.annotations?.readOnlyHint === true) return "read_only";
  return "consequential";
}

export async function mcpTools(server: string, client: McpClient, cfg: McpServerConfig): Promise<Tool<Record<string, unknown>>[]> {
  const listed = await client.listTools();
  const allowed = cfg.allowedTools ? new Set(cfg.allowedTools) : undefined;
  return listed
    .filter((info) => !allowed || allowed.has(info.name))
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

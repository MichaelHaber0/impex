import { z } from "zod";
import type { Risk, Tool } from "../tools/registry.ts";
import type { McpClient, McpServerConfig, McpToolInfo } from "./client.ts";

const safe = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, "_");

/**
 * Risk of an MCP tool: the server config wins; otherwise a tool that declares readOnlyHint is
 * read-only, and anything else is treated as consequential (asks first). Unknown = careful.
 */
function riskOf(info: McpToolInfo, cfg: McpServerConfig): Risk {
  if (cfg.risk) return cfg.risk;
  return info.annotations?.readOnlyHint === true ? "read_only" : "consequential";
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

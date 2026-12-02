import { z } from "zod";
import type { Risk, Tool } from "../tools/registry.ts";
import type { ImagePart } from "../models/types.ts";
import type { McpServerConfig, McpToolInfo } from "./client.ts";
import type { McpConnection } from "./http.ts";
import { BrowserSnapshotMemory, controlLabels, fixBrowserArgs } from "./browser-target.ts";

const safe = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, "_");

/**
 * Risk of an MCP tool. Server annotations are untrusted (MCP spec), so by default every tool is
 * consequential (asks first). The config can mark tools read-only or reversible by name (readOnlyTools, reversibleTools), trust
 * the server's readOnlyHint (trustAnnotations), or set one risk for the whole server.
 */
export type McpToolPolicy = Pick<McpServerConfig, "risk" | "allowedTools" | "readOnlyTools" | "reversibleTools" | "deferred" | "trustAnnotations" | "trustedHosts" | "uiControl">;

/**
 * Whether a browser result shows only pages on trusted sites: it names at least one page address, and every
 * address it names is https on a trusted host (or a subdomain of one). The address line comes first in a
 * result, before any page content, so a page cannot pass by writing a trusted address into its own text:
 * its real address is listed too, and one untrusted address is enough to fail.
 */
export function onTrustedSites(text: string, hosts: readonly string[]): boolean {
  const urls = [...text.matchAll(/^[ \t>*-]*Page URL:[ \t]*(\S+)/gim)].map((m) => m[1]!);
  if (urls.length === 0 || hosts.length === 0) return false;
  return urls.every((raw) => {
    try {
      const u = new URL(raw);
      const host = u.hostname.toLowerCase();
      return u.protocol === "https:" && hosts.some((h) => host === h || host.endsWith(`.${h}`));
    } catch {
      return false;
    }
  });
}

function riskOf(info: McpToolInfo, cfg: McpToolPolicy): Risk {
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
  client: McpConnection,
  cfg: McpToolPolicy | McpServerConfig,
  onSkip: (tool: string, reason: string) => void = () => {},
): Promise<Tool<Record<string, unknown>>[]> {
  const listed = await client.listTools();
  const allowed = cfg.allowedTools ? new Set(cfg.allowedTools) : undefined;
  const seen = new Set<string>();
  const snapshots = new BrowserSnapshotMemory(); // a UI server's newest page, to turn "link 'Next'" into its ref (ADR-0087)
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
      // An action on another service (an order, a record, a message) is never repeated after a restart or a lost answer
      // (ADR-0094). Not for a UI server: clicking "Next" twice is two different steps, and its pages show the state.
      // Server annotations are untrusted, so no hint from the server can lift this.
      ...(riskOf(info, cfg) !== "read_only" && !cfg.uiControl ? { noReplay: true } : {}),
      ...(cfg.deferred ? { group: safe(server) } : {}),
      untrustedOutput: true,
      ...(cfg.uiControl && riskOf(info, cfg) !== "read_only"
        ? { interaction: { descriptive: ["element", "target", "ref", "selector", "name"], labelsOf: (args: Record<string, unknown>) => controlLabels(args, snapshots.text), ...(cfg.trustedHosts?.length ? { trustedHosts: cfg.trustedHosts } : {}) } }
        : {}),
      ...(cfg.trustedHosts?.length ? { trustedResult: (text: string) => onTrustedSites(text, cfg.trustedHosts!) } : {}),
      // The server validates arguments against its own schema; we only require an object.
      input: z.record(z.string(), z.unknown()),
      jsonSchema: info.inputSchema ?? { type: "object", properties: {} },
      run: async (args, ctx) => {
        const r = await client.callTool(info.name, cfg.uiControl ? fixBrowserArgs(args, snapshots.text) : args, ctx.signal);
        if (cfg.uiControl) snapshots.see(r.text ?? "");
        if (r.isError) throw new Error(r.text || "the MCP tool reported an error");
        // Only the picture kinds every model takes; anything else stays a note in the text.
        const images = (r.images ?? []).filter((i): i is ImagePart => ["image/png", "image/jpeg", "image/webp", "image/gif"].includes(i.mediaType));
        return images.length ? { text: r.text, images } : r.text;
      },
    }));
}

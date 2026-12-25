// impex.mcp.json: the allowlist of MCP servers IMPEX may start. Nothing else is ever spawned.
import fs from "node:fs";
import { z } from "zod";
import type { McpServerConfig } from "./client.ts";

const server = z
  .object({
    command: z.string().min(1),
    args: z.array(z.string()).optional(),
    env: z.record(z.string(), z.string()).optional(),
    cwd: z.string().optional(),
    risk: z.enum(["read_only", "reversible", "consequential"]).optional(),
    allowedTools: z.array(z.string()).optional(),
    readOnlyTools: z.array(z.string()).optional(),
    reversibleTools: z.array(z.string()).optional(),
    /** Load this server's tools only when the model asks (load_tools); the text tells it what the group is for. */
    deferred: z.string().min(1).max(200).optional(),
    trustAnnotations: z.boolean().optional(),
    trustedHosts: z.array(z.string().regex(/^[a-z0-9.-]{3,100}$/i, "a host name like console.groq.com")).max(60).optional(),
    /** The server drives a UI (a browser): its clicks and key presses are the user's own request when he asked for them (ADR-0087), and descriptive targets are resolved to snapshot refs. */
    uiControl: z.boolean().optional(),
    /** Whether what it returns is his private business data (E-93). Default: true when `env` hands it a ${VAR} (a key of his). */
    private: z.boolean().optional(),
  })
  .strict();

const file = z
  .object({ servers: z.record(z.string().regex(/^[a-zA-Z0-9_-]{1,32}$/, "server names: letters, digits, _ or -, max 32"), server) })
  .strict();

/** Expand ${VAR} from the environment so secrets stay in .env, not in this file. */
function expand(value: string, env: Record<string, string | undefined>, missing: string[]): string {
  return value.replace(/\$\{(\w+)\}/g, (_, name: string) => {
    const v = env[name];
    if (v === undefined || v === "") missing.push(name);
    return v ?? "";
  });
}

export function loadMcpConfig(path: string, env: Record<string, string | undefined> = process.env): Record<string, McpServerConfig> {
  if (!fs.existsSync(path)) return {};
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(path, "utf8"));
  } catch (e) {
    throw new Error(`${path}: not valid JSON (${e instanceof Error ? e.message : String(e)})`);
  }
  const parsed = file.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`${path}: ${issues}`);
  }
  const out: Record<string, McpServerConfig> = {};
  for (const [name, cfg] of Object.entries(parsed.data.servers)) {
    const c: McpServerConfig = { command: cfg.command };
    if (cfg.args) c.args = cfg.args;
    if (cfg.cwd) c.cwd = cfg.cwd;
    if (cfg.risk) c.risk = cfg.risk;
    if (cfg.allowedTools) c.allowedTools = cfg.allowedTools;
    if (cfg.readOnlyTools) c.readOnlyTools = cfg.readOnlyTools;
    if (cfg.reversibleTools) c.reversibleTools = cfg.reversibleTools;
    if (cfg.deferred) c.deferred = cfg.deferred;
    if (cfg.trustAnnotations !== undefined) c.trustAnnotations = cfg.trustAnnotations;
    if (cfg.uiControl) c.uiControl = true;
    if (cfg.trustedHosts?.length) c.trustedHosts = cfg.trustedHosts.map((h) => h.toLowerCase());
    const missing: string[] = [];
    if (cfg.env) c.env = Object.fromEntries(Object.entries(cfg.env).map(([k, v]) => [k, expand(v, env, missing)]));
    if (missing.length) c.missingEnv = missing;
    if (cfg.private ?? Object.values(cfg.env ?? {}).some((v) => /\$\{\w+\}/.test(v))) c.private = true;
    out[name] = c;
  }
  return out;
}

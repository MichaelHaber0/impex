import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { Risk, Tool } from "../tools/registry.ts";
import { NotAttempted } from "../tools/outcome.ts";
import type { ImagePart } from "../models/types.ts";
import type { McpServerConfig, McpToolInfo } from "./client.ts";
import type { McpConnection } from "./http.ts";
import { privatePage } from "../models/private-data.ts";
import { BrowserSnapshotMemory, fixBrowserArgs } from "./browser-target.ts";
import { browserAtOwnDoor } from "../tools/builtin/own-door.ts";
import { connectorAtOwnRepo, isGitHubServer } from "../tools/builtin/own-repo.ts";

const safe = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, "_");

/**
 * Risk of an MCP tool. Server annotations are untrusted (MCP spec), so by default every tool is
 * consequential (asks first). The config can mark tools read-only or reversible by name (readOnlyTools, reversibleTools), trust
 * the server's readOnlyHint (trustAnnotations), or set one risk for the whole server.
 */
export type McpToolPolicy = Pick<McpServerConfig, "risk" | "allowedTools" | "readOnlyTools" | "reversibleTools" | "deferred" | "trustAnnotations" | "trustedHosts" | "uiControl" | "private">;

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

/** What a person keeps, with the endings of its kind: a page printed as PDF, and a picture that was given a name (without one it is for looking at). */
const KEPT_KINDS: Readonly<Record<string, RegExp>> = { browser_pdf_save: /\.pdf$/i, browser_take_screenshot: /\.(?:png|jpe?g|webp)$/i };

/**
 * Where a browser tool saves. The server itself would write anywhere in the folder it runs in (`cwd`), and that is IMPEX's: over `.env`, `data/`
 * or a source file, with text of the page, by a tool that counts as reading and never asks (E-1940). By the tool's name, not by `uiControl`: a
 * setup without that switch is hit the same way. The two tools that read the file they are given are left alone.
 * - A picture or a PDF he wants kept (`kept`): workspace/downloads, as download_file does, under the ending of its kind, never over a file that is there.
 * - Text, which the page wrote: the browser's own folder, where he does not come across a `run.bat`; in `saved`, which the daily clean-up leaves alone.
 */
function placeToSave(tool: string, args: Record<string, unknown>, cwd: string): { args: Record<string, unknown>; kept?: string } {
  if (!tool.startsWith("browser_") || /run_code|set_storage_state/.test(tool)) return { args };
  const { filename, ...rest } = args;
  const given = typeof filename === "string" ? filename.trim() : "";
  // Weak models fill in every field they may leave out: an empty name is no name, and then the answer itself shows the page.
  if (!given && tool !== "browser_pdf_save") return { args: typeof filename === "string" ? rest : args };
  const asked = path.relative(cwd, path.resolve(cwd, given));
  // The server refuses a place outside too. Saved here instead, it would be told as done where Michael wanted it.
  if (path.isAbsolute(asked) || /^\.\.(?:[\\/]|$)/.test(asked)) {
    throw new NotAttempted("A browser tool saves only in IMPEX's own folder. Give it just a name (invoice.pdf): the answer says where the file is, and another tool can copy it to the place Michael named.");
  }
  // The folders stay part of the name: acme/invoice.pdf and bolt/invoice.pdf are two files. 80 letters are at most 240 bytes; file systems take 255.
  const name = asked.replace(/^(?:\.playwright-mcp|workspace)[\\/](?:(?:saved|downloads)[\\/])?/i, "").slice(-300).split(/[\\/:]+/)
    .map((part) => part.replace(/[^\p{L}\p{M}\p{N}._-]+/gu, "-").replace(/^[.-]+|[.-]+$/g, "")).filter(Boolean).join("-").slice(-80).replace(/^[.-]+/, "") || "page";
  const kind = KEPT_KINDS[tool];
  if (!kind) return { args: { ...rest, filename: `.playwright-mcp/saved/${name}` } };
  const picture = rest.type === "jpeg" || rest.type === "webp" ? rest.type : "png";
  const ending = kind.test(name) ? path.extname(name) : tool === "browser_pdf_save" ? ".pdf" : `.${picture}`;
  const stem = kind.test(name) ? name.slice(0, -ending.length) : name;
  const at = (file: string) => path.resolve(cwd, "workspace", "downloads", file);
  fs.mkdirSync(at("."), { recursive: true });
  // The name is taken at once: two pictures of one answer are made side by side.
  let file = `${stem}${ending}`;
  for (let n = 2; ; n++) {
    try { fs.closeSync(fs.openSync(at(file), "wx")); break; } catch (e) { if ((e as { code?: string }).code !== "EEXIST") throw e; }
    file = `${stem}-${n}${ending}`;
  }
  return { args: { ...rest, filename: `workspace/downloads/${file}` }, kept: at(file) };
}

/** What the answer says about the file. The whole path, because the chat attaches a file that an answer names this way; nothing when none was written. */
function whereSaved(tool: string, kept: string | undefined): string {
  if (kept) {
    try {
      if (fs.statSync(kept).size > 0) return `\nSaved as ${kept}`;
      fs.unlinkSync(kept); // only its name was taken
    } catch { /* gone */ }
    return "";
  }
  return tool === "browser_take_screenshot" ? "\nThis picture is only for looking at: its file is deleted after a week. To keep one, give a filename." : "";
}

/** Claude rejects the whole request if any tool schema is not a plain object schema. */
function schemaProblem(schema: Record<string, unknown> | undefined): string | undefined {
  if (!schema) return undefined;
  if (schema.type !== "object") return "input schema must be a JSON Schema object (type: object)";
  const combo = ["oneOf", "anyOf", "allOf"].find((k) => k in schema);
  return combo ? `top-level ${combo} is not supported` : undefined;
}

// E-442 (ADR-0284): a tool's input schema is written by the MCP server, a third party, and goes to the model with every
// request that carries the tool. Its words are capped and cleaned at every depth, the structure is bounded, and keys the
// model does not need to call the tool (examples, long defaults) are dropped. The words stay readable because they are the
// tool's documentation; the "[MCP: server]" prefix on the description says whose words they are.
const SCHEMA_TEXT_MAX = 200;
const SCHEMA_DEPTH_MAX = 12;
const SCHEMA_CHARS_MAX = 24_000;
const DROPPED_KEYS = new Set(["examples", "example", "$comment"]);
// Control characters, zero-width and direction-changing characters: invisible to a reader, not to a model.
const INVISIBLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\ufeff]/g;

/** Untrusted text from a schema, as the model may see it: visible characters only, at most `SCHEMA_TEXT_MAX`. */
export function schemaText(s: string): string {
  const clean = s.replace(INVISIBLE, "").replace(/\s+/g, " ").trim();
  return clean.length > SCHEMA_TEXT_MAX ? `${clean.slice(0, SCHEMA_TEXT_MAX - 1)}…` : clean;
}

/** The schema with every string capped and cleaned, or why it cannot be sent at all. */
export function boundedSchema(schema: Record<string, unknown>): { schema: Record<string, unknown> } | { problem: string } {
  let problem: string | undefined;
  const walk = (v: unknown, depth: number, parent?: string): unknown => {
    if (depth > SCHEMA_DEPTH_MAX) { problem ??= `input schema is nested more than ${SCHEMA_DEPTH_MAX} levels deep`; return undefined; }
    if (typeof v === "string") return parent === "description" || parent === "title" ? schemaText(v) : v.replace(INVISIBLE, "").slice(0, SCHEMA_TEXT_MAX);
    if (Array.isArray(v)) return v.map((x) => walk(x, depth + 1));
    if (!v || typeof v !== "object") return v;
    // Under these keys the keys are argument names: they are kept as they are, or the tool could not be called.
    const names = parent === "properties" || parent === "$defs" || parent === "definitions" || parent === "patternProperties";
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      if (names && (k.length > 64 || k !== k.replace(INVISIBLE, ""))) { problem ??= "an argument name is longer than 64 characters or holds invisible characters"; continue; }
      if (!names && DROPPED_KEYS.has(k)) continue;
      // A long default the model could copy as an instruction is dropped; the server applies its own default anyway.
      if (!names && k === "default" && typeof x === "string" && x.length > SCHEMA_TEXT_MAX) continue;
      out[k] = walk(x, depth + 1, names ? undefined : k);
    }
    return out;
  };
  const out = walk(schema, 0) as Record<string, unknown>;
  if (problem) return { problem };
  const size = JSON.stringify(out).length;
  if (size > SCHEMA_CHARS_MAX) return { problem: `input schema is too large (${size} characters, at most ${SCHEMA_CHARS_MAX})` };
  return { schema: out };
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
  const bounded = new Map<McpToolInfo, Record<string, unknown>>();
  return listed
    .filter((info) => !allowed || allowed.has(info.name))
    .filter((info) => {
      const problem = schemaProblem(info.inputSchema);
      if (problem) {
        onSkip(info.name, problem);
        return false;
      }
      if (info.inputSchema) {
        const b = boundedSchema(info.inputSchema);
        if ("problem" in b) {
          onSkip(info.name, b.problem);
          return false;
        }
        bounded.set(info, b.schema);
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
      description: `[MCP: ${server}] ${(info.description ?? info.annotations?.title ?? info.name).replace(INVISIBLE, "")}`.slice(0, 1024),
      risk: riskOf(info, cfg),
      // An action on another service (an order, a record, a message) is never repeated after a restart or a lost answer
      // (ADR-0094). Not for a UI server: clicking "Next" twice is two different steps, and its pages show the state.
      // Server annotations are untrusted, so no hint from the server can lift this.
      ...(riskOf(info, cfg) !== "read_only" && !cfg.uiControl ? { noReplay: true } : {}),
      ...(cfg.deferred ? { group: safe(server) } : {}),
      untrustedOutput: true,
      // E-93: a service he is signed in to returns his own records; a browser does when it shows a page of his own.
      ...(cfg.private ? { privateOutput: true } : {}),
      ...(cfg.uiControl ? { privateResult: privatePage } : {}),
      ...(cfg.uiControl && riskOf(info, cfg) !== "read_only"
        ? { interaction: { descriptive: ["element", "target", "ref", "selector", "name"], labelsOf: (args: Record<string, unknown>) => snapshots.controls(info.name, args), ...(cfg.trustedHosts?.length ? { trustedHosts: cfg.trustedHosts } : {}) } }
        : {}),
      ...(cfg.trustedHosts?.length ? { trustedResult: (text: string) => onTrustedSites(text, cfg.trustedHosts!) } : {}),
      // The server validates arguments against its own schema; we only require an object.
      input: z.record(z.string(), z.unknown()),
      jsonSchema: bounded.get(info) ?? { type: "object", properties: {} },
      run: async (args, ctx) => {
        // A browser that IMPEX works in is no way to IMPEX's own window or address (ADR-0408).
        const door = cfg.uiControl ? browserAtOwnDoor(args) : isGitHubServer(server, cfg) ? connectorAtOwnRepo(info.name, args) : undefined;
        if (door) throw new Error(door);
        const cwd = path.resolve(("cwd" in cfg && cfg.cwd) || ".");
        const now = cfg.uiControl ? await snapshots.today(info.name, fixBrowserArgs(args, snapshots.text), (tool, look) => client.callTool(tool, look, ctx.signal), ctx.tainted !== false) : args;
        const { args: given, kept } = placeToSave(info.name, now, cwd);
        const r = await client.callTool(info.name, given, ctx.signal).catch((e: unknown) => { whereSaved(info.name, kept); throw e; });
        const saved = whereSaved(info.name, kept);
        if (cfg.uiControl) await snapshots.load(r.text ?? "", info.name, given, cwd);
        if (r.isError) throw new Error(r.text || "the MCP tool reported an error");
        // Only the picture kinds every model takes; anything else stays a note in the text.
        const images = (r.images ?? []).filter((i): i is ImagePart => ["image/png", "image/jpeg", "image/webp", "image/gif"].includes(i.mediaType));
        const text = (r.text ?? "") + (cfg.uiControl ? snapshots.news() : "") + saved;
        return images.length ? { text, images } : text;
      },
    }));
}

// Publishing (ADR-0071): a website IMPEX builds goes online at https://theimpex.duckdns.org/sites/<name>/, served
// by IMPEX's own server (no other host, no Caddy change). Each site is sandboxed: its pages run in an origin of their
// own, so a published page can never read the IMPEX app's sign-in on the same address. From the PC the files are
// sent to the server over the same SSH link the memory sync uses.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { renameRetry } from "../shared/fs-retry.ts";
import path from "node:path";
import { z } from "zod";
import type { Tool } from "../tools/registry.ts";
import { realish } from "../shared/realpath.ts";
import { childEnv, isInside, isSensitivePath, runProcess, type PcExecResult } from "../tools/builtin/pc.ts";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".htm": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".ico": "image/x-icon", ".woff2": "font/woff2", ".woff": "font/woff",
  ".ttf": "font/ttf", ".txt": "text/plain; charset=utf-8", ".xml": "application/xml", ".pdf": "application/pdf", ".mp4": "video/mp4", ".webm": "video/webm",
  ".mp3": "audio/mpeg", ".csv": "text/csv; charset=utf-8", ".webmanifest": "application/manifest+json",
};
const NAME = /^[a-z0-9][a-z0-9-]{1,40}$/;
const MAX_FILES = 300;
const MAX_BYTES = 40 * 1024 * 1024;

/** The file a /sites/... address means, or undefined. Never anything outside the sites folder. */
export function siteFile(sitesDir: string, route: string): string | undefined {
  const m = /^\/sites\/([a-z0-9][a-z0-9-]{1,40})(\/.*)?$/.exec(route);
  if (!m) return undefined;
  let rel: string;
  try { rel = decodeURIComponent(m[2] ?? "/"); } catch { return undefined; }
  if (rel.includes("\0")) return undefined;
  const base = path.resolve(sitesDir, m[1]!);
  let file = path.resolve(base, "." + rel);
  if (file !== base && !file.startsWith(base + path.sep)) return undefined;
  try { if (fs.statSync(file).isDirectory()) file = path.join(file, "index.html"); } catch { return undefined; }
  if (!fs.existsSync(file)) return undefined;
  // A link inside a site that leads out of it is not served (audit B-30).
  const real = realish(file);
  const realBase = realish(base);
  return real === realBase || real.startsWith(realBase + path.sep) ? file : undefined;
}

/** Serve a published file with the sandbox headers. Returns false when the address is not a published file. */
export function serveSite(sitesDir: string, route: string, res: { writeHead(status: number, headers: Record<string, string>): unknown; end(b?: Buffer | string): unknown }): boolean {
  if (/^\/sites\/[a-z0-9][a-z0-9-]{1,40}$/.test(route)) { res.writeHead(301, { location: `${route}/` }); res.end(); return true; }
  const file = siteFile(sitesDir, route);
  if (!file) return false;
  res.writeHead(200, {
    "content-type": TYPES[path.extname(file).toLowerCase()] ?? "application/octet-stream",
    "x-content-type-options": "nosniff",
    // An origin of its own: scripts run, but nothing of the IMPEX app on this address is reachable.
    "content-security-policy": "sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads",
    "referrer-policy": "no-referrer",
    "cache-control": "public, max-age=60",
  });
  res.end(fs.readFileSync(file));
  return true;
}

function listFiles(dir: string): string[] {
  const out: string[] = [];
  // A link inside the folder would publish whatever it points at (E-437), so none is followed or published.
  const walk = (d: string) => { for (const n of fs.readdirSync(d)) { if (n.startsWith(".") || n === "node_modules") continue; const p = path.join(d, n); const st = fs.lstatSync(p); if (st.isSymbolicLink()) throw new Error(`${p} is a link; a published folder holds real files only. Copy the file in instead.`); if (st.isDirectory()) walk(p); else out.push(p); } };
  walk(dir);
  return out;
}

export function sitesTools(o: { sitesDir: string; workspace: string; publicUrl: string; remote?: { host: string; keyFile: string; remoteDir: string } }): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const ssh = (command: string, input?: Buffer) => {
    const r = spawnSync("ssh", ["-i", o.remote!.keyFile, "-o", "BatchMode=yes", "-o", "ConnectTimeout=20", o.remote!.host, command], { input, windowsHide: true, timeout: 120_000, maxBuffer: 16 * 1024 * 1024 });
    if (r.status !== 0) throw new Error(`The server did not take it: ${String(r.stderr || `ssh exit ${r.status}`).trim().slice(0, 300)}`);
    return String(r.stdout);
  };
  const remoteSites = () => `${o.remote!.remoteDir.replace(/\/+$/, "")}/sites`;
  const url = (name: string) => `${o.publicUrl.replace(/\/+$/, "")}/sites/${name}/`;

  const publishInput = z.object({
    name: z.string().regex(NAME).describe("The site's address name: lowercase letters, digits and dashes, e.g. saunders-wholesale."),
    folder: z.string().min(1).max(500).describe("The folder with the site (index.html at its top), usually in your workspace."),
  }).strict();
  const publish: Tool<z.infer<typeof publishInput>> = {
    name: "site_publish",
    description: "Put a website you built online (or update it): the folder's files (index.html at the top, plus css, js, images, fonts) become https://<IMPEX's address>/sites/<name>/. Anyone with the link can see it. Returns the link.",
    risk: "consequential",
    input: publishInput,
    async run({ name, folder }) {
      const src = path.resolve(o.workspace, folder);
      if (!fs.existsSync(path.join(src, "index.html"))) throw new Error(`No index.html in ${src}: a site needs one at its top.`);
      const files = listFiles(src);
      const bytes = files.reduce((n, f) => n + fs.statSync(f).size, 0);
      if (files.length > MAX_FILES || bytes > MAX_BYTES) throw new Error(`Too big to publish: ${files.length} files, ${(bytes / 1e6).toFixed(1)} MB (the limit is ${MAX_FILES} files and ${MAX_BYTES / 1e6} MB).`);
      if (files.some((f) => /\.(env|key|pem|p12|pfx)$|(^|[\\/])\.env/i.test(f) || isSensitivePath(f))) throw new Error("The folder has key or .env files in it: those are never published. Remove them first.");
      if (o.remote) {
        const tar = spawnSync("tar", ["-czf", "-", "-C", src, "."], { windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
        if (tar.status !== 0) throw new Error(`Could not pack the site: ${String(tar.stderr).slice(0, 200)}`);
        ssh(`set -e; d='${remoteSites()}/${name}'; rm -rf "$d.new"; mkdir -p "$d.new"; tar -xzf - -C "$d.new"; rm -rf "$d"; mv "$d.new" "$d"`, tar.stdout as Buffer);
      } else {
        const dest = path.join(o.sitesDir, name), tmp = `${dest}.new`;
        fs.rmSync(tmp, { recursive: true, force: true });
        fs.cpSync(src, tmp, { recursive: true, filter: (p) => !path.basename(p).startsWith(".") && !p.includes("node_modules") });
        fs.rmSync(dest, { recursive: true, force: true });
        renameRetry(tmp, dest);
      }
      return `Published ${files.length} file${files.length === 1 ? "" : "s"} (${(bytes / 1024).toFixed(0)} KB): ${url(name)}`;
    },
  };

  const list: Tool<Record<string, never>> = {
    name: "site_list",
    description: "The websites you have published, with their links.",
    risk: "read_only",
    input: z.object({}).strict(),
    async run() {
      const names = o.remote
        ? ssh(`ls -1 '${remoteSites()}' 2>/dev/null || true`).split("\n").map((s) => s.trim()).filter((n) => NAME.test(n))
        : (fs.existsSync(o.sitesDir) ? fs.readdirSync(o.sitesDir).filter((n) => NAME.test(n)) : []);
      return names.length ? names.map((n) => `- ${n}: ${url(n)}`).join("\n") : "No websites published yet.";
    },
  };

  const removeInput = z.object({ name: z.string().regex(NAME) }).strict();
  const remove: Tool<z.infer<typeof removeInput>> = {
    name: "site_unpublish",
    description: "Take a published website offline.",
    risk: "consequential",
    input: removeInput,
    async run({ name }) {
      if (o.remote) ssh(`rm -rf '${remoteSites()}/${name}'`);
      else fs.rmSync(path.join(o.sitesDir, name), { recursive: true, force: true });
      return `${url(name)} is offline.`;
    },
  };
  return [publish, list, remove];
}

type WranglerRunner = (args: string[], cwd: string, signal: AbortSignal) => Promise<PcExecResult>;

/** Deploy a static workspace site to Cloudflare Pages' free static hosting, using the user's Wrangler login. */
export function cloudflarePagesTool(o: { workspace: string; run?: WranglerRunner }): Tool<{ name: string; folder: string }> {
  const runner: WranglerRunner = o.run ?? ((args, cwd, signal) => runProcess(process.platform === "win32" ? "npx.cmd" : "npx", ["--yes", "wrangler@4", ...args], {
    cwd, signal, timeoutMs: 180_000, env: { ...childEnv(), NPM_CONFIG_FUND: "false", NPM_CONFIG_AUDIT: "false" },
  }));
  const input = z.object({
    name: z.string().regex(NAME).describe("A unique lowercase Pages project name (2–41 letters, digits, or dashes). The public address will be https://<name>.pages.dev."),
    folder: z.string().min(1).max(500).describe("A relative folder inside workspace containing index.html and the static assets to publish."),
  }).strict();
  return {
    name: "cloudflare_pages_publish",
    description: "Publish a static website from workspace to Cloudflare Pages' free static hosting. First use needs a free Cloudflare account and `npx wrangler login`. Only files from the chosen folder are uploaded; keys, .env files, node_modules and symlinks are refused. Public deployment always requires approval.",
    risk: "consequential",
    repeatSafe: true, // publishing the same folder under the same name again is the same site
    // On demand with the workspace tools (a site is built there): ungrouped, it was sent with every plain question (audit E-32).
    group: "workspace",
    input,
    async run(i, ctx) {
      const root = fs.realpathSync(o.workspace);
      const candidate = path.resolve(root, i.folder);
      if (!isInside(root, candidate) || !fs.existsSync(candidate)) throw new Error("Choose an existing folder inside IMPEX's workspace.");
      const src = fs.realpathSync(candidate);
      if (!isInside(root, src)) throw new Error("The site folder resolves outside IMPEX's workspace.");
      if (!fs.existsSync(path.join(src, "index.html"))) throw new Error("The site folder needs index.html at its top.");
      const files: string[] = [];
      const walk = (dir: string) => {
        for (const name of fs.readdirSync(dir)) {
          if (name === ".git" || name === "node_modules") continue;
          const file = path.join(dir, name);
          const stat = fs.lstatSync(file);
          if (stat.isSymbolicLink()) throw new Error("The site contains a symbolic link; remove it before publishing.");
          if (stat.isDirectory()) walk(file);
          else files.push(file);
        }
      };
      walk(src);
      const totalBytes = files.reduce((n, file) => n + fs.statSync(file).size, 0);
      if (files.length > MAX_FILES || totalBytes > MAX_BYTES) throw new Error(`The site exceeds the safe Pages upload limit (${MAX_FILES} files, ${MAX_BYTES / 1024 / 1024} MB).`);
      if (files.some((file) => /(^|[\\/])\.env(?:\.|$)|\.(?:key|pem|p12|pfx)$/i.test(file))) throw new Error("The site contains a .env or key file. Remove it before publishing.");
      const run = async (args: string[]) => {
        const res = await runner(args, root, ctx.signal);
        if (res.code !== 0) throw new Error((res.stderr || res.stdout || `Wrangler exited ${res.code}`).trim().slice(-800));
        return res.stdout.trim();
      };
      try { await run(["whoami"]); }
      catch { throw new Error("Cloudflare Pages needs a free account login first. Run `npx wrangler login` in a terminal, then retry."); }
      const projects = await run(["pages", "project", "list", "--json"]);
      if (!projects.includes(i.name)) await run(["pages", "project", "create", i.name, "--production-branch", "main"]);
      await run(["pages", "deploy", src, "--project-name", i.name, "--branch", "main", "--commit-message", "Published by IMPEX"]);
      return `Published ${files.length} static files (${(totalBytes / 1024).toFixed(0)} KB) to https://${i.name}.pages.dev/ using Cloudflare Pages.`;
    },
  };
}

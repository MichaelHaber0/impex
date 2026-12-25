// IMPEX finds, reads and installs GitHub projects by itself (ADR-0042), and downloads any file from the web
// (ADR-0076, 2026-11-21: Michael wants IMPEX to use the whole internet and any repo to make itself better).
// - github_search: GitHub's public API (GITHUB_TOKEN raises the hourly limit when set).
// - github_read: a repo's file list or one file, without cloning it.
// - install_repo: clone into workspace/repos and run the project's own install step (npm, or a Python venv).
// - download_file: any public http(s) file into workspace/downloads (never run).
// Same on the PC (Windows) and the server (Linux). Third-party install scripts run without IMPEX's keys in their
// environment. Installing runs third-party code, so it is consequential (it asks unless autonomy is full).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { readStart } from "../../shared/read-start.ts";
import type { Tool, ToolContext } from "../registry.ts";
import { childEnv, runProcess } from "./pc.ts";
import { runGuarded, type ProtectedOptions } from "./protected.ts";
import { mayCarryOut } from "./exfil.ts";
import { fetchPublicFollowing, readCapped } from "./fetch-url.ts";

const WIN = process.platform === "win32";
const ghHeaders = (getToken?: () => string | undefined) => {
  const token = (getToken?.() ?? process.env.GITHUB_TOKEN)?.trim();
  return { accept: "application/vnd.github+json", "user-agent": "impex-agent", ...(token ? { authorization: `Bearer ${token}` } : {}) };
};
const parseRepo = (s: string) => {
  const m = /^(?:https:\/\/github\.com\/)?([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/?#].*)?$/.exec(s.trim());
  if (!m) throw new Error('Give the project as "owner/name" or its github.com link.');
  return { owner: m[1]!, name: m[2]! };
};
const tail = (s: string, n = 1500) => (s.length > n ? `...${s.slice(-n)}` : s);

export function githubTools(o: { protect?: ProtectedOptions; reposDir: string; downloadsDir?: string; getToken?: () => string | undefined }): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const sh = async (file: string, args: string[], cwd: string | undefined, signal: AbortSignal, timeoutMs = 900_000) => {
    // npm is a .cmd on Windows, which needs cmd.exe to start.
    const [f, a] = WIN && /^(npm|npx)$/.test(file) ? ["cmd.exe", ["/d", "/s", "/c", file, ...args]] : [file, args];
    const r = await runProcess(f, a, { signal, timeoutMs, ...(cwd ? { cwd } : {}), env: childEnv() });
    return { ok: r.code === 0, out: tail(`${r.stdout}\n${r.stderr}`.trim()) };
  };

  const searchInput = z.object({ query: z.string().min(2).max(200).describe("What the software should do, or its name. GitHub search syntax works (language:python stars:>500)."), max_results: z.number().int().min(1).max(30).optional() }).strict();
  const search: Tool<z.infer<typeof searchInput>> = {
    name: "github_search",
    description: "Search GitHub for open-source projects (most-starred first): name, stars, language, last update, description and link.",
    risk: "read_only",
    group: "code",
    untrustedOutput: true,
    input: searchInput,
    async run(i, ctx) {
      const res = await ctx.fetch(`https://api.github.com/search/repositories?q=${encodeURIComponent(i.query)}&sort=stars&per_page=${i.max_results ?? 10}`, { headers: ghHeaders(o.getToken), signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(20_000)]) });
      if (!res.ok) throw new Error(`GitHub search answered HTTP ${res.status}${res.status === 403 || res.status === 429 ? " (rate limit: try again in a minute)" : ""}.`);
      const items = ((await res.json()) as { items?: Array<{ full_name: string; stargazers_count: number; description?: string; html_url: string; pushed_at: string; language?: string }> }).items ?? [];
      return items.length
        ? items.map((r) => `- ${r.full_name} (★${r.stargazers_count}, ${r.language ?? "?"}, updated ${r.pushed_at.slice(0, 10)}): ${(r.description ?? "").slice(0, 160)}\n  ${r.html_url}`).join("\n")
        : `Nothing on GitHub matches "${i.query}".`;
    },
  };

  const readInput = z.object({
    repo: z.string().min(3).max(200).describe('"owner/name" or its github.com link.'),
    path: z.string().max(400).optional().describe("A file in the repo, e.g. src/index.ts or README.md. Leave out to list the repo's files."),
  }).strict();
  const read: Tool<z.infer<typeof readInput>> = {
    name: "github_read",
    description: "Read a public GitHub project, or a private repository when a read-only GitHub token is saved as `github-token` in IMPEX's unlocked encrypted vault: file list or one file. Use it to study how a project works before borrowing ideas.",
    risk: "read_only",
    group: "code",
    untrustedOutput: true,
    input: readInput,
    async run(i, ctx) {
      const { owner, name } = parseRepo(i.repo);
      const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(30_000)]);
      if (!i.path) {
        const res = await ctx.fetch(`https://api.github.com/repos/${owner}/${name}/git/trees/HEAD?recursive=1`, { headers: ghHeaders(o.getToken), signal });
        if (!res.ok) throw new Error(`GitHub answered HTTP ${res.status} for ${owner}/${name}.`);
        const tree = ((await res.json()) as { tree?: Array<{ path: string; type: string; size?: number }>; truncated?: boolean });
        const files = (tree.tree ?? []).filter((t) => t.type === "blob");
        return `${owner}/${name}: ${files.length} files${tree.truncated ? " (list cut by GitHub)" : ""}\n${files.slice(0, 400).map((f) => `${f.path}${f.size ? ` (${f.size > 1024 ? `${Math.round(f.size / 1024)} KB` : `${f.size} B`})` : ""}`).join("\n")}${files.length > 400 ? `\n(+${files.length - 400} more)` : ""}`;
      }
      const clean = i.path.replace(/^\/+/, "");
      const res = await ctx.fetch(`https://api.github.com/repos/${owner}/${name}/contents/${clean.split("/").map(encodeURIComponent).join("/")}?ref=HEAD`, { headers: { ...ghHeaders(o.getToken), accept: "application/vnd.github.raw+json" }, signal });
      if (!res.ok) throw new Error(`No file ${clean} in ${owner}/${name} (HTTP ${res.status}). List the files first.`);
      const { text, cut } = await readCapped(res);
      return `${owner}/${name}/${clean} (${cut ? "more than 2 MB" : `${text.length} chars`}):\n${text.length > 60_000 ? `${text.slice(0, 60_000)}\n[cut at 60000 characters]` : text}`;
    },
  };

  const installInput = z.object({
    repo: z.string().min(3).max(200).describe('"owner/name" or a https://github.com/owner/name link.'),
    install: z.boolean().optional().describe("Also run its install step (npm install, or pip into its own venv). Default true."),
  }).strict();
  const install: Tool<z.infer<typeof installInput>> = {
    name: "install_repo",
    description: "Download a GitHub project into IMPEX's workspace (workspace/repos/<name>), or update it, and install it: npm install for Node projects, a private Python venv for Python ones. Returns where it is, how it installed, and the start of its README.",
    risk: "consequential",
    repeatSafe: true, // downloading or updating the same project again leaves the same folder, nothing doubled
    group: "code",
    untrustedOutput: true,
    input: installInput,
    // A project's install step is a stranger's program.
    run: (i, ctx) => runGuarded("", undefined, o.protect ?? {}, async () => ({ text: await installRepo(i, ctx), failed: false }), { tainted: true, what: "This project's install step" }),
  };
  async function installRepo(i: z.infer<typeof installInput>, ctx: ToolContext): Promise<string> {
      const { owner, name } = parseRepo(i.repo);
      const dir = path.join(o.reposDir, name);
      fs.mkdirSync(o.reposDir, { recursive: true });
      const lines: string[] = [];
      const clone = fs.existsSync(path.join(dir, ".git"))
        ? await sh("git", ["-C", dir, "pull", "--ff-only"], undefined, ctx.signal)
        : await sh("git", ["clone", "--depth", "1", `https://github.com/${owner}/${name}.git`, dir], undefined, ctx.signal);
      if (!clone.ok) throw new Error(`Could not download ${owner}/${name}: ${clone.out}`);
      lines.push(`Downloaded ${owner}/${name} to ${dir}.`);
      if (i.install !== false) {
        const has = (f: string) => fs.existsSync(path.join(dir, f));
        let step: { ok: boolean; out: string } | undefined;
        if (has("package.json")) step = await sh("npm", ["install", "--no-audit", "--no-fund"], dir, ctx.signal);
        else if (has("pyproject.toml") || has("setup.py") || has("requirements.txt")) {
          const venvPy = WIN ? path.join(dir, ".venv", "Scripts", "python.exe") : path.join(dir, ".venv", "bin", "python");
          step = await sh(WIN ? "python" : "python3", ["-m", "venv", ".venv"], dir, ctx.signal);
          if (step.ok && has("requirements.txt")) step = await sh(venvPy, ["-m", "pip", "install", "-q", "-r", "requirements.txt"], dir, ctx.signal);
          if (step.ok && (has("pyproject.toml") || has("setup.py"))) step = await sh(venvPy, ["-m", "pip", "install", "-q", "-e", "."], dir, ctx.signal);
          lines.push(`Python: its own environment is ${path.dirname(path.dirname(venvPy))} (run its programs with ${venvPy}).`);
        }
        if (step) lines.push(step.ok ? "Installed." : `The install step failed:\n${step.out}`);
        else lines.push("No install step found (no package.json, pyproject.toml, setup.py or requirements.txt): read the README.");
      }
      const readme = ["README.md", "readme.md", "README.rst", "README"].map((f) => path.join(dir, f)).find((f) => fs.existsSync(f));
      // Tags are left out. "<[^>]+>" would look for a ">" from every "<" to the end of the text (E-1961).
      if (readme) lines.push(`README (start):\n${readStart(readme, 200_000).data.toString("utf8").replace(/<[^<>]+>/g, "").slice(0, 2500)}`);
      return lines.join("\n");
  }

  const downloadsDir = o.downloadsDir ?? path.join(path.dirname(o.reposDir), "downloads");
  const MAX = 500 * 1024 * 1024;
  const dlInput = z.object({
    url: z.string().url().max(2000).describe("A public http(s) address of a file: a release zip, a PDF, a dataset, an image, a model file."),
    save_as: z.string().max(200).optional().describe("A file name (default: from the address). It is saved in workspace/downloads."),
  }).strict();
  const download: Tool<z.infer<typeof dlInput>> = {
    name: "download_file",
    description: "Download any file from the public internet into IMPEX's workspace (workspace/downloads), up to 500 MB: releases, archives, PDFs, datasets, images. It is saved, never run. Returns where it is, its size, type and SHA-256.",
    risk: "reversible",
    group: "code",
    askWhenTainted: ({ url }, { knownUrls }) => mayCarryOut(url, knownUrls),
    input: dlInput,
    async run(i, ctx) {
      const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(30 * 60_000)]);
      const { res, url: target } = await fetchPublicFollowing(new URL(i.url), { fetch: ctx.fetch, signal, maxRedirects: 8, headers: { "user-agent": "Mozilla/5.0 (compatible; IMPEX)" } });
      if (!res || !res.ok || !res.body) throw new Error(`The download failed: HTTP ${res?.status ?? "no answer"}.`);
      const declared = Number(res.headers.get("content-length") || 0);
      if (declared > MAX) throw new Error(`That file is ${Math.round(declared / 1e6)} MB; the limit is 500 MB.`);
      const fromHeader = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(res.headers.get("content-disposition") ?? "")?.[1];
      const base = (i.save_as ?? (fromHeader ? decodeURIComponent(fromHeader) : decodeURIComponent(path.posix.basename(target.pathname)) || "download")).replace(/[^\w.\- ()]/g, "_").slice(0, 150) || "download";
      fs.mkdirSync(downloadsDir, { recursive: true });
      let file = path.join(downloadsDir, base);
      for (let n = 2; fs.existsSync(file); n++) file = path.join(downloadsDir, `${path.parse(base).name} (${n})${path.extname(base)}`);
      const hash = crypto.createHash("sha256");
      const out = fs.createWriteStream(file);
      let size = 0;
      try {
        for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
          size += chunk.length;
          if (size > MAX) throw new Error("The download passed 500 MB and was stopped.");
          hash.update(chunk);
          if (!out.write(chunk)) await new Promise<void>((r) => out.once("drain", () => r()));
        }
        await new Promise<void>((r, j) => out.end((e?: Error | null) => (e ? j(e) : r())));
      } catch (e) {
        out.destroy();
        fs.rmSync(file, { force: true });
        throw e;
      }
      return `Downloaded ${target.href} to ${file} (${size > 1e6 ? `${(size / 1e6).toFixed(1)} MB` : `${Math.round(size / 1024)} KB`}, ${res.headers.get("content-type")?.split(";")[0] ?? "unknown type"}, sha256 ${hash.digest("hex")}). It was not run.`;
    },
  };
  return [search, read, install, download];
}

// IMPEX finds and installs GitHub projects by itself (ADR-0042). Search uses GitHub's public API (no key); install
// clones into workspace/repos and runs the project's own install step in that folder (npm, or a Python venv).
// Installing runs third-party code, so it is consequential: it asks, unless Michael set autonomy to full.
import path from "node:path";
import fs from "node:fs";
import { z } from "zod";
import type { Tool } from "../registry.ts";
import { psQuote, type PcExec } from "./pc.ts";

export function githubTools(o: { reposDir: string; exec: PcExec }): Tool<any>[] {
  const searchInput = z.object({ query: z.string().min(2).max(200).describe("What the software should do, or its name."), max_results: z.number().int().min(1).max(15).optional() }).strict();
  const search: Tool<z.infer<typeof searchInput>> = {
    name: "github_search",
    description: "Search GitHub for open-source projects (most-starred first): name, stars, description, last update and link.",
    risk: "read_only",
    group: "code",
    untrustedOutput: true,
    input: searchInput,
    async run(i, ctx) {
      const res = await ctx.fetch(`https://api.github.com/search/repositories?q=${encodeURIComponent(i.query)}&sort=stars&per_page=${i.max_results ?? 8}`, {
        headers: { accept: "application/vnd.github+json", "user-agent": "impex-agent" },
        signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(20_000)]),
      });
      if (!res.ok) throw new Error(`GitHub search answered HTTP ${res.status}${res.status === 403 ? " (rate limit: try again in a minute)" : ""}.`);
      const data = (await res.json()) as { items?: Array<{ full_name: string; stargazers_count: number; description?: string; html_url: string; pushed_at: string; language?: string }> };
      const items = data.items ?? [];
      return items.length
        ? items.map((r) => `- ${r.full_name} (★${r.stargazers_count}, ${r.language ?? "?"}, updated ${r.pushed_at.slice(0, 10)}): ${(r.description ?? "").slice(0, 160)}\n  ${r.html_url}`).join("\n")
        : `Nothing on GitHub matches "${i.query}".`;
    },
  };

  const installInput = z.object({
    repo: z.string().min(3).max(200).describe('"owner/name" or a https://github.com/owner/name link.'),
    install: z.boolean().optional().describe("Also run its install step (npm install, or pip into its own venv). Default true."),
  }).strict();
  const install: Tool<z.infer<typeof installInput>> = {
    name: "install_repo",
    description: "Download a GitHub project into IMPEX's workspace (workspace/repos/<name>) and install it: npm install for Node projects, a private Python venv for Python ones. Returns where it is, how it installed, and the start of its README so you know how to run it.",
    risk: "consequential",
    group: "code",
    untrustedOutput: true,
    input: installInput,
    async run(i, ctx) {
      const m = /^(?:https:\/\/github\.com\/)?([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:[/?#].*)?$/.exec(i.repo.trim());
      if (!m) throw new Error('Give the project as "owner/name" or its github.com link.');
      const [, owner, name] = m;
      const dir = path.join(o.reposDir, name!);
      fs.mkdirSync(o.reposDir, { recursive: true });
      const q = psQuote(dir);
      const lines: string[] = [];
      const run = async (script: string, timeoutMs = 600_000) => {
        const r = await o.exec(script, { signal: ctx.signal, timeoutMs });
        const out = `${r.stdout}\n${r.stderr}`.trim();
        return { ok: r.code === 0, out: out.length > 1500 ? `...${out.slice(-1500)}` : out };
      };
      const clone = fs.existsSync(path.join(dir, ".git"))
        ? await run(`git -C ${q} pull --ff-only 2>&1`)
        : await run(`git clone --depth 1 ${psQuote(`https://github.com/${owner}/${name}.git`)} ${q} 2>&1`);
      if (!clone.ok) throw new Error(`Could not download ${owner}/${name}: ${clone.out}`);
      lines.push(`Downloaded ${owner}/${name} to ${dir}.`);
      if (i.install !== false) {
        const has = (f: string) => fs.existsSync(path.join(dir, f));
        let step: { ok: boolean; out: string } | undefined;
        if (has("package.json")) step = await run(`Set-Location ${q}; npm install --no-audit --no-fund 2>&1`);
        else if (has("pyproject.toml") || has("setup.py") || has("requirements.txt")) {
          const pip = `${q}\\.venv\\Scripts\\python.exe -m pip install -q`;
          step = await run(`Set-Location ${q}; python -m venv .venv; ${has("requirements.txt") ? `${pip} -r requirements.txt;` : ""} ${has("pyproject.toml") || has("setup.py") ? `${pip} -e .;` : ""} 'done' 2>&1`);
          lines.push(`Python: its own environment is ${dir}\\.venv (run its programs with .venv\\Scripts\\python.exe).`);
        }
        if (step) lines.push(step.ok ? "Installed." : `The install step failed:\n${step.out}`);
        else lines.push("No install step found (no package.json, pyproject.toml, setup.py or requirements.txt): read the README.");
      }
      const readme = ["README.md", "readme.md", "README.rst", "README"].map((f) => path.join(dir, f)).find((f) => fs.existsSync(f));
      if (readme) lines.push(`README (start):\n${fs.readFileSync(readme, "utf8").replace(/<[^>]+>/g, "").slice(0, 2500)}`);
      return lines.join("\n");
    },
  };
  return [search, install];
}

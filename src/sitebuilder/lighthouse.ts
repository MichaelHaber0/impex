// Lighthouse, only when it is already installed (ADR-0246). IMPEX does not install it (a large dependency tree, and an
// install is the owner's call); the quality engine measures the same things itself and says plainly which numbers are
// its own and which are Lighthouse's. Never fabricated: no binary, no scores.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { childEnv } from "../tools/builtin/pc.ts";

export interface LighthouseResult { scores: Record<string, number>; failed: Array<{ id: string; title: string; score: number }> }

export function findLighthouse(o: { env?: NodeJS.ProcessEnv; cwd?: string; exists?: (p: string) => boolean } = {}): string | undefined {
  const env = o.env ?? process.env;
  const exists = o.exists ?? fs.existsSync;
  const names = process.platform === "win32" ? ["lighthouse.cmd", "lighthouse.exe"] : ["lighthouse"];
  const dirs = [path.join(o.cwd ?? process.cwd(), "node_modules", ".bin"), ...(env.PATH ?? "").split(path.delimiter)].filter(Boolean);
  for (const d of dirs) for (const n of names) { const f = path.join(d, n); if (exists(f)) return f; }
  return undefined;
}

/** The category scores (0 to 100) and the audits that failed, from Lighthouse's JSON report. */
export function parseLighthouse(json: unknown): LighthouseResult {
  const j = json as { categories?: Record<string, { score: number | null; auditRefs?: Array<{ id: string }> }>; audits?: Record<string, { title?: string; score?: number | null; scoreDisplayMode?: string }> };
  const scores: Record<string, number> = {};
  for (const [k, v] of Object.entries(j.categories ?? {})) if (typeof v.score === "number") scores[k] = Math.round(v.score * 100);
  const failed = Object.entries(j.audits ?? {})
    .filter(([, a]) => typeof a.score === "number" && a.score < 0.9 && a.scoreDisplayMode !== "informative" && a.scoreDisplayMode !== "notApplicable")
    .map(([id, a]) => ({ id, title: String(a.title ?? id).slice(0, 100), score: a.score as number })).sort((a, b) => a.score - b.score).slice(0, 12);
  return { scores, failed };
}

export function runLighthouse(bin: string, url: string, chrome: string | undefined, timeoutMs = 150_000): Promise<LighthouseResult | { error: string }> {
  return new Promise((resolve) => {
    const args = [url, "--output=json", "--output-path=stdout", "--quiet", "--only-categories=performance,accessibility,best-practices,seo", "--chrome-flags=--headless=new --no-sandbox --disable-gpu"];
    const proc = spawn(bin, args, { env: { ...childEnv(), ...(chrome ? { CHROME_PATH: chrome } : {}) }, windowsHide: true, shell: process.platform === "win32" });
    let out = "", err = "";
    const timer = setTimeout(() => { proc.kill("SIGKILL"); resolve({ error: "Lighthouse did not finish in time." }); }, timeoutMs);
    proc.stdout.on("data", (d) => { if (out.length < 8_000_000) out += d; });
    proc.stderr.on("data", (d) => { if (err.length < 4000) err += d; });
    proc.on("error", (e) => { clearTimeout(timer); resolve({ error: `Lighthouse could not start: ${e.message}` }); });
    proc.on("close", () => {
      clearTimeout(timer);
      try { resolve(parseLighthouse(JSON.parse(out))); } catch { resolve({ error: `Lighthouse gave no report${err ? `: ${err.split("\n")[0]!.slice(0, 160)}` : ""}` }); }
    });
  });
}

// Self-knowledge (ADR-0078): IMPEX knows what is going on with itself: where it runs and how it is doing (live), its
// known issues and limits (the WhatsApp ban, sign-ins waiting...), and what changed lately (its changelog), with the
// decisions behind them. For "how are you doing?", "what's new with you?", "is WhatsApp working?", "why can't you...".
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { Tool } from "../tools/registry.ts";

export interface LiveFacts {
  where: string;
  uptimeH: number;
  health?: string;
  connections: Array<{ name: string; status: string }>;
  jobs: { total: number; triggers: number };
  goals: number;
}

/** docs/CHANGELOG.md, made from git history: "2026-11-21 Message times ...". */
export function writeChangelog(root: string, max = 120): string {
  const log = execFileSync("git", ["-C", root, "log", `-${max}`, "--date=short", "--format=%ad %s"], { encoding: "utf8" });
  const text = `# IMPEX changelog\n\nNewest first, made from the git history (\`npm run changelog\`).\n\n${log.trim().split("\n").map((l) => `- ${l}`).join("\n")}\n`;
  fs.writeFileSync(path.join(root, "docs", "CHANGELOG.md"), text);
  return text;
}

const read = (f: string) => { try { return fs.readFileSync(f, "utf8"); } catch { return ""; } };

/** Lines about one subject, from the status file, the changelog and the decision records. */
export function searchSelf(root: string, topic: string, max = 25): string[] {
  const words = topic.toLowerCase().split(/\W+/).filter((w) => w.length > 2);
  if (!words.length) return [];
  const files = [path.join(root, "docs", "impex-status.md"), path.join(root, "docs", "CHANGELOG.md"), path.join(root, "docs", "capability-plan.md")];
  try { for (const n of fs.readdirSync(path.join(root, "docs", "decisions")).sort().reverse()) files.push(path.join(root, "docs", "decisions", n)); } catch { /* none */ }
  const hits: string[] = [];
  for (const f of files) {
    for (const line of read(f).split("\n")) {
      const l = line.toLowerCase();
      if (words.some((w) => l.includes(w)) && line.trim().length > 3) hits.push(`${path.basename(f)}: ${line.trim().slice(0, 300)}`);
      if (hits.length >= max) return hits;
    }
  }
  return hits;
}

export function selfStatusReport(root: string, live: LiveFacts, topic?: string): string {
  const out: string[] = [];
  if (topic) {
    const hits = searchSelf(root, topic);
    out.push(hits.length ? `What I know about "${topic}":\n${hits.map((h) => `- ${h}`).join("\n")}` : `Nothing in my status, changelog or decisions mentions "${topic}".`);
    return out.join("\n");
  }
  const waiting = live.connections.filter((c) => c.status !== "connected").map((c) => c.name);
  out.push(`Right now: ${live.where}, up ${live.uptimeH} h. ${live.jobs.total} scheduled job${live.jobs.total === 1 ? "" : "s"} (${live.jobs.triggers} trigger${live.jobs.triggers === 1 ? "" : "s"}), ${live.goals} background goal${live.goals === 1 ? "" : "s"} running.${waiting.length ? ` Waiting for Michael's sign-in: ${waiting.join(", ")}.` : ""}`);
  if (live.health) out.push("", live.health);
  const status = read(path.join(root, "docs", "impex-status.md"));
  const known = /## Known issues and limits\n([\s\S]*?)\n## /.exec(status)?.[1]?.trim();
  if (known) out.push("", "Known issues and limits:", known);
  const changes = read(path.join(root, "docs", "CHANGELOG.md")).split("\n").filter((l) => l.startsWith("- ")).slice(0, 15);
  if (changes.length) out.push("", "Latest updates (newest first):", ...changes);
  out.push("", "More: self_status with a topic (e.g. \"whatsapp\", \"voice\", \"browser\") searches everything I know about myself; capabilities lists what I can do.");
  return out.join("\n");
}

export function selfStatusTool(o: { root: string; live: () => LiveFacts }): Tool<{ topic?: string | undefined }> {
  return {
    name: "self_status",
    description: "Everything going on with yourself: where you run and how you are doing right now, known issues and limits (the WhatsApp ban, sign-ins waiting, missing accounts), your latest updates, and the decisions behind them. Use it whenever Michael asks about you (\"what's new?\", \"is X working?\", \"why can't you...?\"). `topic` searches all of it.",
    risk: "read_only",
    input: z.object({ topic: z.string().max(100).optional().describe('One subject, e.g. "whatsapp", "time limit", "browser".') }).strict(),
    async run(i) {
      return selfStatusReport(o.root, o.live(), i.topic);
    },
  };
}

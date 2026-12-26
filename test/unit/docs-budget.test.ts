// The documents every coding session and executive cycle reads (S-07, docs/capabilities.md): they stay small, their
// pointers resolve, and ISSUES.md keeps the columns the executive controller counts by (ISSUES E-78).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { openIssueRows, openIssues } from "../../src/executive/documents.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");

test("CLAUDE.md stays under 12,000 bytes: what is built goes in docs/capabilities.md", () => {
  const size = Buffer.byteLength(read("CLAUDE.md"));
  assert.ok(size < 12_000, `CLAUDE.md is ${size} bytes; move capability detail to its area in docs/capabilities.md`);
});

test("AGENTS.md stays under 6,000 characters, where IMPEX's own reader cuts it (project-instructions.ts)", () => {
  const length = read("AGENTS.md").length;
  assert.ok(length < 6_000, `AGENTS.md is ${length} characters`);
});

/** Markdown files under the repository root and docs/ (what sessions read; not data/, workspace/ or dependencies). */
function markdownFiles(): string[] {
  const out = fs.readdirSync(root).filter((f) => f.endsWith(".md"));
  const walk = (rel: string) => {
    for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      const child = path.posix.join(rel, e.name);
      if (e.isDirectory()) walk(child);
      else if (e.name.endsWith(".md")) out.push(child);
    }
  };
  walk("docs");
  return out;
}

test("every relative Markdown link in the root and docs/ files points at a file that exists", () => {
  const broken: string[] = [];
  for (const file of markdownFiles()) {
    const text = read(file).replace(/```[\s\S]*?```/g, "");
    for (const m of text.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) {
      const target = m[1]!.split("#")[0]!;
      // Web addresses, anchors and server paths (`/v1/...` quoted from a report) are not repository files.
      if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith("/")) continue;
      if (!fs.existsSync(path.join(root, path.dirname(file), decodeURIComponent(target)))) broken.push(`${file}: ${m[1]}`);
    }
  }
  assert.deepEqual(broken, []);
});

test("the documents sessions start from name only docs/ files that exist", () => {
  const starters = ["CLAUDE.md", "AGENTS.md", "README.md", "docs/capabilities.md", "docs/engineering/STATUS.md", "docs/exec/EXECUTIVE.md"];
  const missing: string[] = [];
  for (const file of starters) {
    for (const m of read(file).matchAll(/`(docs\/[\w./-]+\.(?:md|txt|json))`/g)) {
      if (!fs.existsSync(path.join(root, m[1]!))) missing.push(`${file}: ${m[1]}`);
    }
  }
  assert.deepEqual(missing, []);
});

test("every ISSUES.md row has the eight columns the executive controller reads, and closed rows live in ISSUES-closed.md", () => {
  const text = read("docs/engineering/ISSUES.md");
  const rows = text.split(/\r?\n/).filter((l) => /^\|\s*E-[\w]+\s*\|/.test(l));
  assert.ok(rows.length > 0);
  const wrong = rows.filter((l) => l.split("|").length !== 10).map((l) => l.slice(0, 12));
  assert.deepEqual(wrong, [], "ID | Sev | Finding | Evidence | Reported by | Responsible | Status | Acceptance criteria; no '|' inside a cell");
  // With eight columns everywhere, the executive's open count is the number of rows not closed, and each row's Status is
  // the Status column (E-78: a six-column table made it read "Codex" as a status and count closed findings as open).
  const open = openIssueRows(text);
  assert.equal(openIssues(text).open, open.length);
  const statuses = rows.map((l) => l.split("|")[7]!.trim());
  const closed = statuses.filter((s) => /^\**(verified|rejected|accepted|closed)\b/i.test(s));
  assert.equal(open.length, rows.length - closed.length);
  assert.deepEqual(closed, [], "move verified, rejected and accepted rows to docs/engineering/ISSUES-closed.md");
});

test("every file that a workflow waits for exists: after a rename its check would stay away without a word (E-1769)", () => {
  const dir = ".github/workflows";
  const missing: string[] = [];
  for (const file of fs.readdirSync(path.join(root, dir))) {
    for (const [, named] of read(`${dir}/${file}`).matchAll(/^\s+- "([\w./-]+\.\w+)"\r?$/gm)) {
      if (!fs.existsSync(path.join(root, named!))) missing.push(`${file}: ${named}`);
    }
  }
  assert.deepEqual(missing, []);
});

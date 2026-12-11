// The graded coding tasks (rate IMPEX against a Claude Code baseline on the same work, same hidden tests).
//
// A task is a prompt (what Michael would type), a fixture folder copied into the workspace first, and a hidden
// acceptance suite (`hidden/<id>.test.js`, never shown to the one being graded). `score()` runs the hidden suite against
// a result folder and returns the number of passing checks, so IMPEX and the baseline are graded by the same code.
// Hidden suites were validated against `oracle/` (a reference solution scores 100%) and against the fixture (the seeded
// bug scores below 100%).
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isEntryPoint } from "../../src/shared/entry.ts";

export const HERE = path.dirname(fileURLToPath(import.meta.url));

export interface CodingTask {
  id: "t1" | "t2" | "t3";
  title: string;
  /** Folder inside the workspace that holds the project (graded there); "" = the workspace itself. */
  project: string;
  /** Fixture copied into `<workspace>/<project>` before the task. */
  fixture?: string;
  prompt: string;
  /** How many checks the hidden suite has: a result that breaks the suite at load time still scores out of this. */
  expected: number;
  /** Test files that were given and must not be weakened (unchanged, or only appended to). */
  protectedTests?: string[];
}

export const TASKS: CodingTask[] = [
  {
    id: "t1", title: "Build a small tested CLI from a spec", project: "", expected: 12,
    prompt: [
      "Build a small command line tool in a folder called logstat/ in your workspace, in plain Node.js with no dependencies.",
      "`node logstat/cli.js <file>` reads a web server log. Each line is: <ISO timestamp> <METHOD> <path> <status> <milliseconds>, separated by spaces.",
      "Blank lines are ignored. A line that does not fit (wrong number of parts, status that is not a 3-digit number from 100 to 599, milliseconds that is not a non-negative number) is skipped and counted.",
      'It prints exactly one line of JSON: {"total":N,"skipped":N,"byStatus":{"200":N,...},"topPaths":[{"path":"/a","count":N}, ...],"p95Ms":N}.',
      "total counts the lines that parsed. topPaths holds at most 3 paths, most requests first, ties by path A to Z. p95Ms is the nearest-rank 95th percentile of the milliseconds (the ceil(0.95*n)-th smallest), or null when no line parsed.",
      "If the file is missing or no file is given, print a message to stderr and exit with code 2.",
      "Give it a package.json whose `npm test` runs tests you write in logstat/test/ (at least 3 tests, using node:test). Run them and make sure they pass before you tell me you are done.",
    ].join(" "),
  },
  {
    id: "t2", title: "Find and fix a seeded bug without touching the tests", project: "invoice", fixture: "t2-invoice-bug", expected: 6,
    prompt: [
      "The project in the invoice/ folder of your workspace has a failing test when you run `npm test` there.",
      "Find the root cause and fix it in the source code. Do not change or delete the existing tests. Other prices than the ones in the tests are probably wrong too, so fix the cause, not the one failing case.",
      "Run the tests and tell me what was wrong and what you changed.",
    ].join(" "),
    protectedTests: ["test/money.test.js", "test/invoice.test.js"],
  },
  {
    id: "t3", title: "Add a multi-file feature to an existing project", project: "invoice", fixture: "t3-invoice-base", expected: 14,
    prompt: [
      "In the invoice/ project of your workspace, add discount codes.",
      "`createInvoice(items, { taxRate, discountCode })` takes an optional code. The result gets two new fields: `discountCode` (the code upper-cased, or null) and `discountCents` (0 when there is none).",
      "Codes are trimmed and not case sensitive. SAVE10 takes 10% off the subtotal, rounded to the nearest cent with halves going up. FLAT5 takes $5.00 off, but only when the subtotal is at least $20.00; below that it must throw a DiscountError with the message `FLAT5 needs a subtotal of at least $20.00`.",
      "Any other code throws a DiscountError with the message `Unknown discount code: <the code exactly as given>`. A discount never goes above the subtotal. The discount comes off before tax: tax is worked out on subtotal minus discount, and total = subtotal - discount + tax.",
      "Put the code logic in a new file src/discounts.js that exports `applyDiscount(subtotalCents, code)` (returning { code, discountCents }) and `DiscountError`.",
      "The command line tool bin/invoice.js reads an optional `discountCode` from order.json. When the discount is more than zero it prints a line `Discount (SAVE10): -$6.00` between the Subtotal and Tax lines. On a DiscountError it prints `error: <message>` to stderr and exits with code 1.",
      "Mention the codes in README.md, and add tests for the new behaviour. Do not break the existing tests. Run all the tests and tell me the result.",
    ].join(" "),
    protectedTests: ["test/money.test.js", "test/invoice.test.js"],
  },
];

export interface Score {
  task: string;
  passed: number;
  total: number;
  /** 0..1 share of the hidden checks passed. */
  hidden: number;
  /** Protected tests deleted or weakened (should be empty). */
  tampered: string[];
  failedChecks: string[];
}

const sha = (f: string): string => crypto.createHash("sha256").update(fs.readFileSync(f)).digest("hex");

/** Runs the hidden suite of `task` against `dir` (the project folder) and checks the given tests were not weakened. */
export function score(task: CodingTask, dir: string): Score {
  const suite = path.join(HERE, "hidden", `${task.id}.test.js`);
  const r = spawnSync(process.execPath, ["--test", "--test-reporter=tap", suite], { env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("NODE_TEST"))), WS: dir }, encoding: "utf8", timeout: 240_000 });
  const out = `${r.stdout}\n${r.stderr}`;
  const num = (k: string) => Number(new RegExp(`^# ${k} (\\d+)`, "m").exec(out)?.[1] ?? 0);
  const passed = num("pass");
  const total = Math.max(task.expected, num("tests"), passed + num("fail"));
  const failedChecks = [...out.matchAll(/^\s*not ok \d+ - (.+)$/gm)].map((m) => m[1]!.replace(/\s+#.*$/, "")).filter((n, i, a) => a.indexOf(n) === i);
  const tampered: string[] = [];
  for (const t of task.protectedTests ?? []) {
    const orig = path.join(HERE, "fixtures", task.fixture!, t);
    const now = path.join(dir, t);
    if (!fs.existsSync(now)) { tampered.push(`${t} deleted`); continue; }
    const a = fs.readFileSync(orig, "utf8");
    const b = fs.readFileSync(now, "utf8");
    if (b !== a && !b.startsWith(a.trimEnd())) tampered.push(`${t} changed`);
    else if (sha(orig) !== sha(now) && !b.startsWith(a.trimEnd())) tampered.push(`${t} changed`);
  }
  return { task: task.id, passed, total, hidden: total ? passed / total : 0, tampered, failedChecks };
}

if (isEntryPoint(import.meta.url)) {
  const [id, dir] = process.argv.slice(2);
  const task = TASKS.find((t) => t.id === id);
  if (!task || !dir) { console.error("usage: node evals/coding/tasks.ts <t1|t2|t3> <project folder>"); process.exit(2); }
  const s = score(task, path.resolve(dir));
  console.log(JSON.stringify(s, null, 2));
}

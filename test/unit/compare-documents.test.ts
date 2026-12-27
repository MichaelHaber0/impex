// What changed between two versions of a document (GitHub 298, ADR-0436): the comparison itself, his tool and the public number's.
// The public turns are scripted; files, SQLite and pdftotext (when it is installed) are real. No network.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { groupsFor } from "../../src/brain/intent.ts";
import type { AdapterRequest } from "../../src/models/types.ts";
import { Accounts } from "../../src/public/accounts.ts";
import { createPlatform } from "../../src/public/platform.ts";
import { compareTexts, sayChanges } from "../../src/shared/compare-text.ts";
import { COMPARE_WORDS } from "../../src/shared/compare-words.ts";
import { officeText } from "../../src/shared/office-text.ts";
import { compareTool } from "../../src/tools/builtin/compare.ts";
import { parseMarkdown, toDocx } from "../../src/tools/builtin/docs.ts";
import { bash, powershell } from "../../src/tools/builtin/pc.ts";

const V1 = `Service agreement

1. Term. The term of this agreement is 12 months.
2. Fee. The client pays $1,200 per month.
3. Scope. The provider maintains the website.
4. Notice. Either party may end this agreement with 60 days notice.
`;
const V2 = `${V1.replace("12 months", "24 months").replace("$1,200", "$1,350").replace("60 days", "30 days")}5. Late payments incur 1.5% interest.\n`;
const names = { older: "v1", newer: "v2" };
const said = (a: string, b: string) => sayChanges(compareTexts({ text: a }, { text: b }), names);

test("the contract of the request: exactly four changes, numbers first, and nothing about the clause that stayed", () => {
  const c = compareTexts({ text: V1 }, { text: V2 }), text = sayChanges(c, names);
  assert.equal(c.changes.length, 4);
  assert.match(text, /^4 changes from v1 to v2: 3 changed, 1 added\./);
  for (const part of ["12 → 24", "$1,200 → $1,350", "60 → 30", "5. Late payments incur 1.5% interest."]) assert.ok(text.includes(part), part);
  assert.ok(!text.includes("maintains the website"));
});

test("the same text says so, exactly the same or but for spacing and line breaks", () => {
  assert.equal(compareTexts({ text: V1 }, { text: V1 }).same, "exact");
  assert.equal(compareTexts({ text: V1 }, { text: V1.replaceAll(" ", "  ").replace(/\. The/g, ".\nThe") }).same, "words");
  assert.match(said(V1, V1), /same/i);
  assert.doesNotMatch(said(V1, V1), /1\. /);
});

test("a line broken elsewhere, as a PDF breaks it, is no change; one amount in a long contract is found", () => {
  const wrap = (s: string) => s.replace(/(.{25,40}) /g, "$1\n");
  assert.equal(compareTexts({ text: V1 }, { text: wrap(V2), wrapped: true }).changes.length, 4);
  const long = Array.from({ length: 1500 }, (_, i) => `Clause ${i}. The tenant pays the costs of item ${i} and keeps the receipt of it for the landlord.`).join("\n"); // about 50 pages
  const c = compareTexts({ text: long }, { text: long.replace("costs of item 700 ", "costs of item 7000 ") });
  assert.equal(c.changes.length, 1);
  assert.match(sayChanges(c, names), /700 → 7000/);
});

test("a \"not\" that went is said before a new word, a moved clause is no change of words", () => {
  const a = "The tenant shall not keep pets.\nThe garden is small.\nRent is due on the first.\n", b = "The tenant shall keep pets.\nThe garden is lovely.\nRent is due on the first.\n";
  const text = said(a, b);
  assert.ok(text.indexOf("«not»") > 0 && text.indexOf("«not»") < text.indexOf("lovely"), text);
  const l = V2.split("\n");
  assert.match(said(V2, [l[0], l[1], l[4], l[2], l[3], ...l.slice(5)].join("\n")), /1 moved/);
});

test("whatever is changed, the marked text holds both: without what was put in it is the older one, without what was taken out the newer", () => {
  let seed = 7;
  const r = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  const words = ["rent", "tenant", "not", "pays", "$5", "12", "the", "the", "landlord", "may", "a.", "b,", "«x»", "né", "\n", "\n\n", "3%"];
  const plain = (s: string) => s.replace(/\s+/g, " ").trim().split(" ").filter(Boolean).join(" ");
  for (let round = 0; round < 300; round++) {
    const older = Array.from({ length: r(60) + 1 }, () => words[r(words.length)]!), newer = [...older];
    for (let k = r(6); k > 0; k--) { const at = r(newer.length + 1); if (r(2)) newer.splice(at, r(4)); else newer.splice(at, 0, words[r(words.length)]!, words[r(words.length)]!); }
    const a = older.join(" "), b = newer.join(" ");
    if (!plain(a) || !plain(b)) continue;
    const c = compareTexts({ text: a }, { text: b });
    if (c.same) { assert.equal(plain(a), plain(b)); continue; }
    const side = (drop: "ins" | "del") => plain(c.redline.map((p) => p.filter((x) => x.mark !== drop).map((x) => x.text).join("")).join(" "));
    assert.equal(side("ins").replaceAll(" ", ""), plain(a).replaceAll(" ", ""), JSON.stringify([a, b]));
    assert.equal(side("del").replaceAll(" ", ""), plain(b).replaceAll(" ", ""), JSON.stringify([a, b]));
    assert.ok(c.changes.length > 0, JSON.stringify([a, b]));
  }
});

test("long texts of nothing but repeats take a moment, not minutes; so do the words that ask for it", () => {
  const start = performance.now();
  for (const s of ["a ", "A. ", "x-\n", "- "]) compareTexts({ text: s.repeat(200_000) }, { text: `${s.repeat(199_000)}z` });
  for (const s of ["what changed ", "compare ", "contract ", "the new version ", "what's different ", "a "]) COMPARE_WORDS.test(s.repeat(4_000));
  assert.ok(performance.now() - start < 15_000, `${Math.round(performance.now() - start)} ms`);
});

test("asking what changed in a text is heard, comparing phones is not", () => {
  for (const yes of ["what changed between v1.docx and the new contract?", "compare these two contracts", "what's different between the two versions?", "redline the lease against the old one", "Is the new lease the same as the old lease?", "diff the two files", "what did they change in the contract", "What changed?", "did they change anything in the final version vs the first draft"]) assert.ok(COMPARE_WORDS.test(yes), yes);
  for (const no of ["compare the iphone 17 and the pixel 11", "what's the difference between a cold and the flu", "write me a contract for a dog walker", "what's new today", "find the cheapest flight"]) assert.ok(!COMPARE_WORDS.test(no), no);
  assert.ok(groupsFor("what changed between the two contracts on my desktop?", [{ name: "data", description: "" }] as never).includes("data"));
});

// ---- His own line ----

const exec = process.platform === "win32" ? powershell : bash;
function mine(t: TestContext) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "compare-"))), workspace = path.join(dir, "workspace");
  fs.mkdirSync(workspace);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const tool = compareTool({ workspace, selfRoot: path.join(dir, "impex"), dataDir: path.join(dir, "impex", "data"), windows: process.platform === "win32", exec });
  const at = (name: string, body: string | Buffer) => { const f = path.join(dir, name); fs.writeFileSync(f, body); return f; };
  return { dir, workspace, tool, at, run: async (i: object) => { const r = await tool.run(tool.input.parse(i), { signal: new AbortController().signal } as never); return typeof r === "string" ? r : r.text; } };
}
/** A PDF of one page; each object on its own line, as the reader of Git for Windows wants it. */
function pdf(lines: string[]) {
  const body = `BT /F1 12 Tf 14 TL 50 750 Td ${lines.map((l) => `(${l}) Tj T*`).join(" ")} ET`;
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>", `<< /Length ${body.length} >>\nstream\n${body}\nendstream`, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  let out = "%PDF-1.4\n"; const at: number[] = [];
  objects.forEach((o, i) => { at.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  return Buffer.from(`${out}xref\n0 6\n0000000000 65535 f \n${at.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${out.length}\n%%EOF\n`);
}

test("two Word files, with a redline saved that marks what came and went", async (t) => {
  const s = mine(t), a = s.at("v1.docx", toDocx(parseMarkdown(V1), "a")), b = s.at("v2.docx", toDocx(parseMarkdown(V2), "b"));
  const text = await s.run({ older: a, newer: b, save_as: "redline.docx" });
  assert.match(text, /^4 changes from v1\.docx to v2\.docx/);
  const saved = path.join(s.workspace, "redline.docx");
  assert.ok(text.includes("redline.docx") && fs.existsSync(saved));
  const words = officeText(fs.readFileSync(saved));
  assert.ok(words.includes("$1,200") && words.includes("$1,350"));
  await s.run({ older: a, newer: b, save_as: "redline.html" });
  const html = fs.readFileSync(path.join(s.workspace, "redline.html"), "utf8");
  assert.match(html, /<del[^>]*>\$1,200<\/del>/);
  assert.match(html, /<ins[^>]*>\$1,350<\/ins>/);
  assert.equal(s.tool.riskFor!({ older: a, newer: b }), "read_only");
  assert.equal(s.tool.riskFor!({ older: a, newer: b, save_as: "x.docx" }), "reversible");
});

test("a Word file against the PDF of it: line breaks are no changes, an amount is", async (t) => {
  if (process.platform !== "win32" && spawnSync("pdftotext", ["-v"]).error) return t.skip("no pdftotext on this computer");
  const s = mine(t), a = s.at("v1.docx", toDocx(parseMarkdown("The client pays $1,200 per month for the upkeep of the website.\n\nEither party may end this agreement."), "a"));
  const b = s.at("v2.pdf", pdf(["The client pays $1,350 per month", "for the upkeep of the website.", "", "Either party may end this agreement."]));
  const text = await s.run({ older: a, newer: b });
  assert.match(text, /^1 change /);
  assert.ok(text.includes("$1,200 → $1,350"), text);
  await assert.rejects(s.run({ older: a, newer: s.at("scan.pdf", pdf([])) }), /no text/i);
});

test("a file that is not there, a folder, a table and a missing side are said plainly; a private place asks first", async (t) => {
  const s = mine(t), a = s.at("a.txt", V1);
  await assert.rejects(s.run({ older: a, newer: path.join(s.dir, "none.txt") }), /none\.txt/);
  await assert.rejects(s.run({ older: a, newer: s.dir }));
  await assert.rejects(s.run({ older: a, newer: s.at("t.xlsx", "x") }), /spreadsheet/);
  await assert.rejects(s.run({ older: a }), /newer version is missing/);
  await assert.rejects(s.run({ older: a, newer: a, newer_text: "x" }), /not both/);
  assert.equal(s.tool.riskFor!({ older: a, newer: path.join(os.homedir(), ".ssh", "id_rsa") }), "consequential");
  assert.equal(s.tool.untrustedOutput, true, "a contract somebody sent is somebody's words");
  assert.match(await s.run({ older_text: V1, newer: a }), /same/i);
});

test("without the PC's tools only IMPEX's own workspace is open", async (t) => {
  const s = mine(t), outside = s.at("a.txt", V1), tool = compareTool({ workspace: s.workspace, selfRoot: path.join(s.dir, "impex"), dataDir: path.join(s.dir, "impex", "data"), windows: false });
  fs.writeFileSync(path.join(s.workspace, "b.txt"), V2);
  const run = (i: object) => tool.run(tool.input.parse(i), { signal: new AbortController().signal } as never);
  await assert.rejects(async () => run({ older: outside, newer: "b.txt" }), /workspace/);
  await run({ older_text: V1, newer: "b.txt" });
});

// ---- The public number ----

type Step = { text?: string; tools?: [string, object][] };
function chat(t: TestContext, script: (o: { can: (n: string) => boolean; last: string; n: number }) => Step) {
  const accounts = new Accounts(":memory:", randomBytes(32)), asked: AdapterRequest[] = [];
  const platform = createPlatform({
    accounts, dataDir: "/nonexistent", memoryLimit: 1e12, feedback: { mailer: { async send() { return true; } } as never },
    webFetch: (async () => new Response("")) as typeof fetch,
    policies: [{ provider: "groq", endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay: 10_000, tokensPerDay: 1e9 } }],
    candidates: ["a", "b"].map((model) => ({ provider: "groq", model, price: { input: 0, output: 0 }, tier: "efficient" as const, context: 128_000, tools: true })),
    providers: () => ({ async complete(req: AdapterRequest) {
      asked.push(req);
      const r = script({ can: (tool) => Boolean(req.tools?.some((x) => x.name === tool)), last: req.messages.at(-1)!.text, n: asked.length });
      return { text: r.text ?? "", toolCalls: (r.tools ?? []).map(([name, input], i) => ({ id: `c${asked.length}_${i}`, name, input })), model: req.model.id, stopReason: "end", usage: { inputTokens: 10, outputTokens: 10 } };
    } }) as never,
  });
  t.after(() => accounts.close());
  const person = (mail: string) => { const id = accounts.createPasswordAccount(mail, "hash", Date.now())!; platform.store.provision(id, Date.now()); const conversation = platform.store.tenant(id).conversations()[0]!.id; return { tenant: platform.store.tenant(id), conversation, say: (text: string, files: [string, string][] = []) => platform.chat.turn(id, conversation, text, { attachments: files.map(([name, words]) => ({ kind: "file" as const, mime: "text/plain", name, bytes: Buffer.from(words) })) }) }; };
  return { person };
}

test("on the public number two files of the chat are compared, with a Word file of the changes, and only the person's own", async (t) => {
  let seen = "", redline = false;
  const s = chat(t, ({ can, last, n }) => {
    if (n % 2 === 1) { assert.ok(can("compare_files")); return { tools: [["compare_files", redline ? { redline: true } : {}]] }; }
    seen = last; return { text: "The fee went from $1,200 to $1,350." };
  });
  const ann = s.person("ann@example.com"), bob = s.person("bob@example.com");
  ann.tenant.keepFile(ann.conversation, "lease.docx", V1, Date.now() - 60_000);
  ann.tenant.keepFile(ann.conversation, "lease new.docx", V2);
  await ann.say("what changed between the two contracts?");
  assert.match(seen, /4 changes from “lease\.docx” to “lease new\.docx”/);
  assert.ok(seen.includes("$1,200 → $1,350"));
  redline = true;
  const r = await ann.say("redline the two contracts in a word file");
  assert.equal(r.files?.length, 1, "the marked file comes with the reply");
  assert.match(r.files![0]!.name, /\.docx$/);
  redline = false;
  await bob.say("what changed between the two contracts?");
  assert.match(seen, /no files in this chat/i);
  assert.ok(!seen.includes("lease"));
});

test("two files of one name in one message stay two; the text of a file longer than its first look is compared to its end", async (t) => {
  let seen = "";
  const s = chat(t, ({ last, n }) => { if (n % 2) return { tools: [["compare_files", {}]] }; seen = last; return { text: "One amount changed." }; });
  const ann = s.person("ann@example.com"), long = `${Array.from({ length: 900 }, (_, i) => `Clause ${i}. The tenant pays item ${i}.`).join("\n")}\nThe deposit is $900.\n`;
  await ann.say("what changed between these two leases?", [["lease.txt", long], ["lease.txt", long.replace("$900", "$950")]]);
  assert.match(seen, /1 change from “lease\.txt” to “lease \(2\)\.txt”/);
  assert.ok(seen.includes("$900 → $950"));
});

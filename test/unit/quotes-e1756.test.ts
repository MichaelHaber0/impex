// E-1756, seen in a live goal on the free models (docs/evals/live-goals-2026-12-22.md): "each with the exact words of the page in
// quotes". The model had read the official pages, their texts were cut to fit its next requests, and it wrote what such a page
// usually says, in quotation marks: a fee of "2.9% + 30¢" where the page says 3.3%. Nothing told it so. Scripted model, real files.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { unreadQuotes } from "../../src/brain/quotes.ts";
import type { ChatMessage } from "../../src/models/types.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { testApp } from "./helpers.ts";

const PAGE = "HTTP 200 text/html\nSquare Processing Fees | Square\nSend [estimates](https://squareup.com/us/en/estimates), contracts,\nand   invoices.\n**Online** 3.3% + 30¢\nIt’s “free” to use – you only pay when you take a payment. Up to 1,000 customers.";
const read = (text: string, id = "p1"): ChatMessage[] => [
  { role: "assistant", text: "", toolCalls: [{ id, name: "fetch_url", input: { url: "https://squareup.com/us/en/pricing" } }] },
  { role: "tool", text, toolCallId: id },
];
const world = (name: string | undefined) => name !== undefined && name !== "update_plan";
const ask = "A note for each tool: what the free plan includes and the card fee, each with the exact words of the page in quotes.";
const note = (content: string, messages: ChatMessage[] = read(PAGE), request = ask, file = "notes/square.md") =>
  unreadQuotes({ input: { workspace: "w-aaaaaaaaaaaa", path: file, content }, request, system: "", messages, fromWorld: world });

test("E-1756: quoted words that nothing in the conversation says are named; what the page says is not, however it is typed", () => {
  const text = note([
    "# Square Invoices", "", "- \"Send estimates, contracts, and invoices.\"", "- \"Online 3.3% + 30¢\" (free plan)", "- “It's \"free\" to use - you only pay when you take a payment”",
    "- \"Send estimates ... when you take a payment\"", "- \"Up to 1000 customers\"", "- \"the fee is 2.9% + 30¢ for cards\"", "- \"Free to use. Only pay when you process a payment.\"", "- \"2.9% + 30¢\" for Plus",
  ].join("\n"));
  assert.match(text, /"the fee is 2\.9% \+ 30¢ for cards"/);
  assert.match(text, /"Free to use\. Only pay when you process a payment\."/);
  assert.match(text, /"2\.9% \+ 30¢"/);
  for (const right of ["contracts, and invoices", "3.3%", "you only pay", "Send estimates", "1000 customers"]) assert.ok(!text.includes(right), `${right}: ${text}`);
  assert.match(text, /read the page again|open the page again/i, "it says what to do");
});

test("E-1756: silent when nobody claims exact words, and about code, tables, short wordings and his own words", () => {
  const made = "He said \"this is the best tool that ever was\" and left.";
  assert.equal(note(made, read(PAGE), "Write a short story about a plumber."), "");
  assert.notEqual(note(`Exact words of the page: ${made}`, read(PAGE), "Write a short note about Square."), "", "the document itself says they are exact");
  assert.equal(note(made, read(PAGE), ask, "data.csv"), "");
  assert.equal(note(made, read(PAGE), ask, "verify.mjs"), "");
  assert.equal(note("Run it:\n```sh\nnode verify.mjs \"notes and more and more\"\n```\nand `say \"one two three four five\"`; press \"Get started free\"; \"not stated\"."), "");
  assert.equal(note(made, [{ role: "user", text: "My brother says: This is the best tool that ever was!" }, ...read(PAGE)]), "");
  assert.equal(note("A 5\" pipe costs more than the page says it does and fits", read(PAGE)), "", "one lone mark opens nothing");
  assert.equal(note("- \"\"\n- \"...\"\n- \"— … —\""), "");
});

test("E-1756: what it wrote itself proves nothing, not in its plan, not when it reads its own file again; a file from before does", () => {
  const bad = "- \"the fee is 2.9% + 30¢ for cards\"";
  const wrote: ChatMessage[] = [
    ...read(PAGE),
    { role: "assistant", text: `I will write ${bad}`, toolCalls: [{ id: "u", name: "update_plan", input: { note: bad } }, { id: "w", name: "workspace_write", input: { workspace: "w-aaaaaaaaaaaa", path: "notes/square.md", content: bad } }] },
    { role: "tool", text: `Plan updated. ${bad}`, toolCallId: "u" },
    { role: "tool", text: "Created notes/square.md (40 bytes).", toolCallId: "w" },
    { role: "assistant", text: "", toolCalls: [{ id: "r", name: "workspace_read", input: { workspace: "w-aaaaaaaaaaaa", path: "w-aaaaaaaaaaaa/notes/square.md" } }] },
    { role: "tool", text: `notes/square.md (lines 1-1 of 1)\n1| ${bad}`, toolCallId: "r" },
  ];
  assert.match(note(bad, wrote), /2\.9%/);
  // The next session of the goal has only the notes to go on: what stands in them was looked up when they were written.
  const later: ChatMessage[] = [
    { role: "assistant", text: "", toolCalls: [{ id: "r", name: "workspace_read", input: { workspace: "w-aaaaaaaaaaaa", path: "notes/square.md" } }] },
    { role: "tool", text: `1| ${bad}`, toolCallId: "r" },
  ];
  assert.equal(note(bad, later, ask, "report.md"), "");
  // A page that could not be read is no source, and words in a picture cannot be looked up.
  assert.match(note(bad, [read(PAGE)[0]!, { role: "tool", text: `Failed: ${bad}`, toolCallId: "p1", isError: true }]), /2\.9%/);
  assert.equal(note(bad, [{ role: "user", text: "Here is the page", images: [{ mediaType: "image/png", data: "" }] } as ChatMessage]), "");
});

test("E-1756: only the new text of an edit is looked at, and a long list is kept short", () => {
  const edit = (replace: string) => unreadQuotes({ input: { workspace: "w-aaaaaaaaaaaa", path: "notes/square.md", find: "\"the old words that nobody ever wrote\"", replace }, request: ask, system: "", messages: read(PAGE), fromWorld: world });
  assert.equal(edit("\"Online 3.3% + 30¢\""), "");
  assert.match(edit("\"the fee is 2.9% + 30¢ for cards\""), /2\.9%/);
  const many = note(Array.from({ length: 12 }, (_, i) => `- "invented passage number ${i} ${"and so on ".repeat(30)}"`).join("\n"));
  assert.match(many, /7 more/);
  assert.ok(many.length < 1_200, String(many.length));
});

test("E-1756: the model is told in the answer to the call that wrote the file, and the file is there", async () => {
  const calls = (name: string, input: Record<string, unknown>): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id: `c-${name}-${Math.random().toString(36).slice(2)}`, name, input }] });
  let ws = "";
  const write = (content: string): FakeStep => ({ reply: "", stopReason: "tool_use", get toolCalls() { return [{ id: `c-${Math.random().toString(36).slice(2)}`, name: "workspace_write", input: { workspace: ws = fs.readdirSync(path.join(t.dataDir, "workspaces", "owner")).find((n) => n.startsWith("w-"))!, path: "square.md", content } }]; } } as FakeStep);
  const t = testApp({ gemini: [
    calls("load_tools", { group: "workspace" }), calls("workspace_open", { title: "Invoicing", objective: "Compare" }),
    write("# Square\n\"the fee is 2.9% + 30¢ for cards\"\n"), write("# Square\nThe fee: not stated.\n"), { reply: "The note is written; the page does not state the fee." },
  ] });
  await t.app.orchestrator.handle(t.app.orchestrator.createSession(), `Write square.md in a new workspace: ${ask}`);
  const results = t.gemini.calls.at(-1)!.messages.filter((m) => m.role === "tool").map((m) => m.text);
  const [first, second] = results.filter((r) => /square\.md \(\d+ bytes\)/.test(r));
  assert.match(first!, /^Created square\.md[\s\S]*"the fee is 2\.9% \+ 30¢ for cards"/);
  assert.match(second!, /^Replaced square\.md \(\d+ bytes\)\.$/);
  assert.match(fs.readFileSync(path.join(t.dataDir, "workspaces", "owner", ws, "files", "square.md"), "utf8"), /not stated/);
  t.app.close();
});

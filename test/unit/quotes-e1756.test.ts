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
/** As the tools mark themselves: a page is outside text always, a file or a program of a project by what is in it. */
const tools = { get: (name: string) => (name === "update_plan" ? undefined : name.startsWith("workspace_") ? { untrustedOutput: true, untrustedFor: () => false } : { untrustedOutput: true }) };
const ask = "A note for each tool: what the free plan includes and the card fee, each with the exact words of the page in quotes.";
const note = (content: string, messages: ChatMessage[] = read(PAGE), request = ask, file = "notes/square.md") =>
  unreadQuotes({ input: { workspace: "w-aaaaaaaaaaaa", path: file, content }, request, his: "", messages: () => messages, tools });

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
  const edit = (replace: string) => unreadQuotes({ input: { workspace: "w-aaaaaaaaaaaa", path: "notes/square.md", find: "\"the old words that nobody ever wrote\"", replace }, request: ask, his: "", messages: () => read(PAGE), tools });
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

test("E-1762: what was read before a long conversation was summarised still counts as read", async () => {
  // Checked on the live goal after its summary: three exact passages of two notes were "found nowhere", because the pages they stand on
  // had left the conversation with its older part. Long goals are the ones that are summarised.
  let made = "";
  const write = (content: string): FakeStep => ({ reply: "", stopReason: "tool_use", get toolCalls() { return [{ id: "w1", name: "workspace_write", input: { workspace: made = t.app.workspaces.list()[0]!.id, path: "square.md", content } }]; } } as FakeStep);
  const t = testApp({ gemini: [
    { reply: "He compares invoicing tools. The page of Square was read." }, { reply: "", stopReason: "tool_use", toolCalls: [{ id: "l1", name: "load_tools", input: { group: "workspace" } }] },
    write("- \"Send estimates, contracts, and invoices.\"\n- \"the fee is 2.9% + 30¢ for cards\"\n"), { reply: "The note is written." },
  ] }, { IMPEX_COMPACT_CHARS: "10000" });
  t.app.workspaces.create({ title: "Invoicing" });
  const session = t.app.orchestrator.createSession();
  session.messages.push({ role: "user", text: "Read the page of Square." }, ...read(`${PAGE}\n${"Other text of the page. ".repeat(500)}`), { role: "assistant", text: "Read." },
    ...["And Italy?", "And Japan?"].flatMap((text): ChatMessage[] => [{ role: "user", text }, { role: "assistant", text: "Later." }]));
  await t.app.orchestrator.handle(session, `Write square.md in the workspace Invoicing: ${ask}`);
  assert.match(session.messages[0]!.text, /^\[Summary of the earlier conversation/);
  const answer = t.gemini.calls.at(-1)!.messages.find((m) => m.toolCallId === "w1")!.text;
  assert.ok(made && /square\.md/.test(answer), answer);
  assert.match(answer, /Not found: "the fee is 2\.9% \+ 30¢ for cards"\./, "and only that one");
  t.app.close();
});

test("E-1790: a passage does not become true because IMPEX or the model says it again", () => {
  // Live: a wording that stood on no page was "found" in a summary a model had written and in what a program printed from the notes. And a
  // work session is told which passages were found nowhere: from then on they stood in the conversation.
  const bad = "- \"Send unlimited invoices, estimates, contracts, and payment reminders for free.\"";
  const call = (id: string, name: string, input: Record<string, unknown>, text: string): ChatMessage[] => [
    { role: "assistant", text: "", toolCalls: [{ id, name, input }] }, { role: "tool", text, toolCallId: id },
  ];
  const ws = "w-aaaaaaaaaaaa", wrote = call("w", "workspace_write", { workspace: ws, path: "notes/square.md", content: bad }, "Created notes/square.md.");
  const again: Record<string, ChatMessage[]> = {
    "a goal's prompt": [{ role: "user", text: `Background goal [g_1] "Tools": work session 3 of at most 9.\n- words in quotation marks that nothing this goal has read says: ${bad}` }],
    "a summary": [{ role: "user", text: `[Summary of the earlier conversation] The notes say ${bad}`, internal: true }],
    "a program that prints it": [...wrote, ...call("r", "workspace_run", { workspace: ws, kind: "node", entry: "verify.mjs" }, `stdout:\nPASS ${bad}`)],
    "a search in its notes": [...wrote, ...call("s", "workspace_search", { workspace: ws, query: "for free" }, `notes/square.md:1: ${bad}`)],
    "its table": [...call("t", "workspace_write", { workspace: ws, path: "data.csv", content: `tool,limits\nSquare,${bad}` }, "Created data.csv."), ...call("u", "workspace_read", { workspace: ws, path: "data.csv" }, `2| Square,${bad}`)],
  };
  for (const [where, messages] of Object.entries(again)) assert.match(note(bad, [...read(PAGE), ...messages]), /Not found: "Send unlimited invoices/, where);
  // A page says it whenever it is read, and so does he. So does a program that takes it out of a file of his.
  assert.equal(note(bad, [...wrote, ...read(`Square\n${bad}`)]), "");
  assert.equal(note(bad, [...wrote, { role: "user", text: `Use this: ${bad}` }]), "");
  assert.equal(note(bad, [...call("x", "workspace_run", { workspace: ws, kind: "node", entry: "text-of-contract.mjs" }, `stdout:\n${bad}`), ...wrote]), "");
  assert.equal(unreadQuotes({ input: { workspace: ws, path: "notes/square.md", content: bad }, request: ask, his: `Quote it: ${bad}`, messages: () => read(PAGE), tools }), "", "his request, in a run nobody typed");
});

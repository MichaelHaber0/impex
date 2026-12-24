// E-1940 (P1): the browser server saves what it read under any `filename` inside the folder it runs in, and that is IMPEX's own. Reading a
// page never asks, on no autonomy level, so a web page that got IMPEX to "save the console to .env" replaced his settings with lines of its
// own ("IMPEX_API_TOKEN=..."). Seen with the real @playwright/mcp 0.0.86 on a test folder. Text of a page now lies in the browser's own
// folder, whatever name it was given; a picture or a PDF he wants kept lies in workspace/downloads, never over a file that is there. Both
// count as outside text when they are read again.
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { mcpTools } from "../../src/mcp/tools.ts";
import { filesIn } from "../../src/shared/reply-files.ts";
import { thirdPartyPath } from "../../src/tools/builtin/trust.ts";

/** What the server is really asked for when the model calls this tool with these arguments. */
async function asked(uiControl: boolean, tool: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  let seen: Record<string, unknown> = {};
  const client = {
    listTools: async () => [{ name: tool, description: tool, inputSchema: { type: "object", properties: {} } }],
    callTool: async (_name: string, a: Record<string, unknown>) => { seen = a; return { text: "saved", isError: false }; },
  };
  const [t] = await mcpTools("browser", client as never, { ...(uiControl ? { uiControl } : {}), readOnlyTools: [tool] } as never);
  await t!.run(args, { signal: new AbortController().signal, now: Date.now, fetch } as never);
  return seen;
}

/** The tools that save text, which the page wrote. */
const TEXT = ["browser_console_messages", "browser_snapshot", "browser_network_requests", "browser_network_request", "browser_evaluate", "browser_find", "browser_storage_state"];

test("E-1940: text a browser tool saves stays in the browser's own folder, whatever name it is given", async () => {
  const names: Record<string, string> = {
    ".env": "env", "src/governor.ts": "src-governor.ts", "data/tasks.jsonl": "data-tasks.jsonl", [path.resolve(".env")]: "env", [path.resolve("data", "halt.json")]: "data-halt.json",
    "a/b/../../CLAUDE.md": "CLAUDE.md", ".playwright-mcp/../.env": "env", "x.txt:hidden": "x.txt-hidden", "Übersicht März 2026.md": "Übersicht-März-2026.md", ".": "page", "\u0000.env\n": "env",
    // The name it was told last time is the same file again, not a second one.
    ".playwright-mcp/saved/shop.md": "shop.md", ".playwright-mcp/shop.md": "shop.md", [path.resolve(".playwright-mcp", "saved", "shop.md")]: "shop.md",
    // Two files he names in different folders stay two files.
    "workspace/acme/notes.md": "acme-notes.md", "workspace/bolt/notes.md": "bolt-notes.md",
  };
  for (const uiControl of [true, false]) for (const tool of TEXT) for (const [name, safe] of Object.entries(names)) {
    assert.deepEqual(await asked(uiControl, tool, { filename: name, level: "info" }), { filename: `.playwright-mcp/saved/${safe}`, level: "info" }, `${tool} ${JSON.stringify(name)}`);
  }
  // No file system takes a name of more than 255 bytes, and a letter can take three.
  for (const letter of ["x", "ä", "日"]) assert.ok(Buffer.byteLength(path.basename(String((await asked(true, "browser_snapshot", { filename: `${letter.repeat(5000)}.md` })).filename))) <= 255);
});

/** A browser server that runs in a folder of its own and saves there, as the real one does. */
function savingServer(t: TestContext) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "impex-saves-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  let n = 0;
  const save = async (tool: string, args: Record<string, unknown>, saves = true): Promise<string> => {
    const client = {
      listTools: async () => [{ name: tool, description: tool, inputSchema: { type: "object", properties: {} } }],
      callTool: async (_name: string, a: { filename?: string }) => {
        const name = a.filename ?? `.playwright-mcp/page-2026-12-24T00-17-35-55${n}Z.png`;
        const file = path.resolve(root, name);
        await new Promise((done) => setTimeout(done, 2)); // the browser takes its time to draw it
        fs.mkdirSync(path.dirname(file), { recursive: true });
        if (saves) fs.writeFileSync(file, `file ${++n}`);
        return { text: `### Result\n- [Page](${name})`, isError: false };
      },
    };
    const [made] = await mcpTools("browser", client as never, { command: "npx", cwd: root, uiControl: true, readOnlyTools: [tool] });
    return String(await made!.run(args, { signal: new AbortController().signal, now: Date.now, fetch } as never));
  };
  const kept = () => fs.readdirSync(path.join(root, "workspace", "downloads")).sort();
  return { root, save, kept, at: (...p: string[]) => path.join(root, ...p) };
}

test("E-1940: a PDF or a picture he wants kept lies in workspace/downloads, and the answer says where, so that the chat can attach it", async (t) => {
  const s = savingServer(t);
  const said = await s.save("browser_pdf_save", { filename: "invoice.pdf" });
  const file = s.at("workspace", "downloads", "invoice.pdf");
  assert.equal(fs.readFileSync(file, "utf8"), "file 1");
  assert.ok(said.endsWith(`\nSaved as ${file}`), said);
  assert.deepEqual(filesIn(said), [file]);
  assert.equal(thirdPartyPath(file), true, "what a page showed is outside text when it is read again");
  assert.match(await s.save("browser_take_screenshot", { filename: "shop.png" }), /Saved as .*shop\.png$/);
  assert.deepEqual(s.kept(), ["invoice.pdf", "shop.png"]);
});

test("E-1940: a file that is there is never saved over, and two invoices from two folders stay two", async (t) => {
  const s = savingServer(t);
  fs.mkdirSync(s.at("workspace", "downloads"), { recursive: true });
  fs.writeFileSync(s.at("workspace", "downloads", "contract.pdf"), "his own");
  assert.match(await s.save("browser_pdf_save", { filename: "contract.pdf" }), /Saved as .*contract-2\.pdf$/);
  assert.match(await s.save("browser_pdf_save", { filename: "workspace/downloads/contract.pdf" }), /Saved as .*contract-3\.pdf$/);
  assert.equal(fs.readFileSync(s.at("workspace", "downloads", "contract.pdf"), "utf8"), "his own");
  for (const who of ["acme", "bolt"]) await s.save("browser_pdf_save", { filename: `workspace/${who}/invoice.pdf` });
  assert.deepEqual(s.kept(), ["acme-invoice.pdf", "bolt-invoice.pdf", "contract-2.pdf", "contract-3.pdf", "contract.pdf"]);
});

test("E-1940: what is kept has the ending of its kind: it opens with a click, and no page plants a program", async (t) => {
  const s = savingServer(t);
  for (const [tool, args] of [
    ["browser_pdf_save", { filename: "invoice" }], ["browser_pdf_save", { filename: "run.bat" }], ["browser_pdf_save", { filename: ".env" }], ["browser_pdf_save", { filename: "" }],
    ["browser_take_screenshot", { filename: "shop" }], ["browser_take_screenshot", { filename: "run.bat", type: "jpeg" }], ["browser_take_screenshot", { filename: "data/x.JPG" }],
  ] as const) await s.save(tool, args);
  assert.deepEqual(s.kept(), ["data-x.JPG", "env.pdf", "invoice.pdf", "page.pdf", "run.bat.jpeg", "run.bat.pdf", "shop.png"]);
  assert.deepEqual(fs.readdirSync(s.root), ["workspace"], "nothing beside it");
  const long = await s.save("browser_pdf_save", { filename: "日".repeat(5000) });
  assert.match(long, /Saved as .*日\.pdf$/);
  assert.ok(Buffer.byteLength(path.basename(long.split("\n").at(-1)!)) <= 255);
});

test("E-1940: a picture without a name is for looking at, and the answer says that it goes after a week; a file that is not there is not claimed", async (t) => {
  const s = savingServer(t);
  for (const args of [{}, { filename: "" }]) {
    const said = await s.save("browser_take_screenshot", args);
    assert.match(said, /\.playwright-mcp\/page-[^\n]*\n.*deleted after a week.*filename/);
    assert.doesNotMatch(said, /Saved as/);
  }
  assert.equal(fs.existsSync(s.at("workspace")), false);
  assert.doesNotMatch(await s.save("browser_pdf_save", { filename: "invoice.pdf" }, false), /Saved as/);
  assert.deepEqual(s.kept(), [], "and no empty file is left");
});

test("E-1940: two pictures taken at the same moment under one name stay two (pictures are read-only calls, and those run side by side)", async (t) => {
  const s = savingServer(t);
  const said = await Promise.all(["browser_take_screenshot", "browser_take_screenshot", "browser_pdf_save", "browser_pdf_save"].map((tool) => s.save(tool, { filename: "chart" })));
  assert.deepEqual(s.kept(), ["chart-2.pdf", "chart-2.png", "chart.pdf", "chart.png"]);
  assert.equal(new Set(said.map((x) => x.split("\n").at(-1))).size, 4, said.join("\n"));
  assert.equal(new Set(s.kept().map((f) => fs.readFileSync(s.at("workspace", "downloads", f), "utf8"))).size, 4);
});

test("E-1940: a place outside IMPEX's folder is refused, as the browser server does: saved elsewhere under that name, it would be told as done", async () => {
  for (const tool of ["browser_pdf_save", "browser_take_screenshot", "browser_snapshot"]) for (const filename of ["../../.ssh/authorized_keys", "..", path.resolve("..", "Desktop", "invoice.pdf"), path.join(os.homedir(), "Desktop", "invoice.pdf")]) {
    await assert.rejects(asked(true, tool, { filename }), (e: Error) => e.name === "NotAttempted" && /just a name/.test(e.message), `${tool} ${filename}`);
  }
});

test("E-1940: an empty name is no name, so the page still stands in the answer (weak models fill in every field)", async () => {
  for (const tool of ["browser_snapshot", "browser_console_messages", "browser_network_requests", "browser_take_screenshot", "browser_evaluate"]) for (const filename of ["", "   ", "\n"]) {
    assert.deepEqual(await asked(true, tool, { filename, level: "info" }), { level: "info" }, `${tool} ${JSON.stringify(filename)}`);
  }
});

test("E-1940: a call that saves nothing, a tool that reads the file and other servers stay as they were", async () => {
  assert.deepEqual(await asked(true, "browser_snapshot", { depth: 2 }), { depth: 2 });
  assert.deepEqual(await asked(true, "browser_run_code_unsafe", { filename: "workspace/steps.js" }), { filename: "workspace/steps.js" });
  assert.deepEqual(await asked(true, "browser_set_storage_state", { filename: "workspace/state.json" }), { filename: "workspace/state.json" });
  assert.deepEqual(await asked(false, "write_report", { filename: "reports/may.md" }), { filename: "reports/may.md" });
});

test("E-1940: a page saved earlier is outside text when it is read again", () => {
  for (const p of [".playwright-mcp/page-2026-12-23T19-22-00-023Z.yml", "C:\\Users\\M\\impex-core\\.playwright-mcp\\env", "/opt/impex/.playwright-mcp/console.log"]) assert.equal(thirdPartyPath(p), true, p);
  assert.equal(thirdPartyPath("docs/playwright-mcp.md"), false);
});

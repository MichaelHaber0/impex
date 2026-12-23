// E-1940 (P1): the browser server saves what it read under any `filename` inside the folder it runs in, and that is IMPEX's own. Reading a
// page never asks, on no autonomy level, so a web page that got IMPEX to "save the console to .env" replaced his settings with lines of its
// own ("IMPEX_API_TOKEN=..."). Seen with the real @playwright/mcp 0.0.86 on a test folder. What a browser tool saves now lies in the
// browser's own folder, whatever name it was given, and counts as outside text when it is read again.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mcpTools } from "../../src/mcp/tools.ts";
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

test("E-1940: what a browser tool saves stays in the browser's own folder, whatever name it is given", async () => {
  const names: Record<string, string> = {
    ".env": "env", "src/governor.ts": "governor.ts", "data/tasks.jsonl": "tasks.jsonl", "../../.ssh/authorized_keys": "authorized_keys", "C:\\Users\\M\\impex-core\\.env": "env",
    "a/b/../../CLAUDE.md": "CLAUDE.md", ".playwright-mcp/../.env": "env", ".playwright-mcp/shop.png": "shop.png", "x.txt:hidden": "x.txt-hidden", "Rechnung März 2026.pdf": "Rechnung-März-2026.pdf",
    "..": "page", "\u0000.env\n": "env",
  };
  const saves = ["browser_console_messages", "browser_snapshot", "browser_take_screenshot", "browser_network_requests", "browser_network_request", "browser_pdf_save", "browser_evaluate", "browser_find", "browser_storage_state"];
  for (const uiControl of [true, false]) for (const tool of saves) for (const [name, safe] of Object.entries(names)) {
    assert.deepEqual(await asked(uiControl, tool, { filename: name, level: "info" }), { filename: `.playwright-mcp/${safe}`, level: "info" }, `${tool} ${JSON.stringify(name)}`);
  }
  assert.ok(String((await asked(true, "browser_snapshot", { filename: `${"x".repeat(5000)}.md` })).filename).length <= 120);
});

test("E-1940: an empty name is no name, so the page still stands in the answer (weak models fill in every field)", async () => {
  for (const tool of ["browser_snapshot", "browser_console_messages", "browser_network_requests", "browser_take_screenshot", "browser_pdf_save", "browser_evaluate"]) for (const filename of ["", "   ", "\n"]) {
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

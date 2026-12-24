// The IMPEX window itself, in a real headless browser (ADR-0404): what he typed with his safeword is not left on the screen, in the
// browser's storage or in a tab's name, and he sees that full access is open. The model is a fake; the word is made up.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { z } from "zod";
import { Cdp, findChrome } from "../../src/browser/internal.ts";
import { startHttpServer } from "../../src/http/server.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { childEnv } from "../../src/tools/builtin/pc.ts";
import { testApp } from "./helpers.ts";

const WORD = "Blue7Canoe!";
const secret = /blue\W*7\W*canoe/i;
const TOKEN = "w".repeat(32);
const here = { skip: findChrome() ? false : "no Chrome or Edge here", timeout: 120_000 };
const call = (id: string, name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });

/** The window, open on an IMPEX that knows the word, unless `fresh`. The page's `__stored`: all it ever wrote into the browser's storage. */
async function open(t: TestContext, gemini: FakeStep[], fresh = false) {
  const { app } = testApp({ gemini });
  app.tools.add([{ name: "delete_file", description: "delete_file", risk: "consequential", input: z.object({ file: z.string() }).strict(), run: async () => "gone" }]);
  if (!fresh) for (let i = 0; i < 2; i++) app.safeword.hear(i ? WORD : `set my safeword to ${WORD}`, "window").act?.();
  assert.equal(app.safeword.isSet(), !fresh);
  const srv = await startHttpServer(app, { token: TOKEN, port: 0 });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "impex-page-"));
  const child = spawn(findChrome()!, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-gpu", "--window-size=1280,860",
    ...(process.platform === "linux" ? ["--no-sandbox", "--disable-dev-shm-usage"] : []), "about:blank"], { stdio: "ignore", windowsHide: true, env: childEnv() });
  let cdp: Cdp | undefined;
  t.after(async () => {
    cdp?.close();
    const gone = new Promise((r) => child.once("exit", r));
    if (child.exitCode === null) { child.kill(); await Promise.race([gone, wait(5_000)]); }
    await srv.close();
    app.close();
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* the browser may still hold a file */ }
  });
  let port = 0;
  for (let i = 0; i < 200 && !port; i++) { await wait(150); try { port = Number(fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]); } catch { /* not yet */ } }
  assert.ok(port, "the headless browser did not start");
  const tabs = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json() as Array<{ type: string; webSocketDebuggerUrl: string }>;
  const c = cdp = await Cdp.open(tabs.find((x) => x.type === "page")!.webSocketDebuggerUrl);
  await c.send("Page.enable");
  await c.send("Page.addScriptToEvaluateOnNewDocument", { source: "window.__stored = []; const put = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { window.__stored.push(k + '=' + v); return put.call(this, k, v); };" });
  const see = async <T>(expression: string): Promise<T> => {
    const r = await c.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    assert.ok(!r.exceptionDetails, r.exceptionDetails?.exception?.description);
    return r.result.value as T;
  };
  const until = async (expression: string) => { for (let i = 0; i < 200; i++) { if (await see<boolean>(`Boolean(${expression})`).catch(() => false)) return; await wait(50); } assert.fail(`never: ${expression}\n${await see<string>("document.body.innerText")}`); };
  await c.send("Page.navigate", { url: `http://127.0.0.1:${srv.port}/#token=${TOKEN}` }, 45_000);
  await until("document.documentElement.dataset.appReady === '1'");
  for (let i = 0; i < 100 && app.autonomy() !== "full"; i++) await wait(20); // the window switches to it when it opens
  app.settings.set({ autonomy: "ask" });
  /** Types into a box as his keyboard does, and presses Enter. */
  const type = async (box: string, text: string) => {
    await see(`document.querySelector(${JSON.stringify(box)}).focus()`);
    await c.send("Input.insertText", { text });
    for (const kind of ["keyDown", "keyUp"]) await c.send("Input.dispatchKeyEvent", { type: kind, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, ...(kind === "keyDown" ? { text: "\r" } : {}) });
  };
  /** Whether all of a label is readable when the window is this wide. */
  const fits = async (selector: string, width: number) => {
    await c.send("Emulation.setDeviceMetricsOverride", { width, height: 860, deviceScaleFactor: 1, mobile: false });
    await wait(400); // the side bar slides away
    return await see<boolean>(`(() => { const e = document.querySelector(${JSON.stringify(selector)}), r = e.getBoundingClientRect(); return e.scrollWidth <= e.clientWidth && r.width > 0 && r.right <= innerWidth && document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) !== null; })()`);
  };
  const page = () => see<string>("document.documentElement.outerHTML + '\\n' + window.__stored.join('\\n') + '\\n' + JSON.stringify(localStorage)");
  return { app, see, until, type, fits, page };
}

test("in the main chat: his message loses the word, the answer comes, and the header says until when it is open", here, async (t) => {
  const x = await open(t, [{ reply: "It is four." }]);
  await x.type("#box", `${WORD} what is 2+2?`);
  await x.until("[...document.querySelectorAll('.msg.it')].some((m) => m.innerText.includes('It is four.'))");
  assert.match(await x.see("document.querySelector('.msg.me .bubble').innerText"), /^what is 2\+2\?/);
  assert.match(await x.see("document.querySelector('.msg.it .notice').innerText"), /^Full access is open until \d+:\d\d/);
  await x.until("/^Safeword until \\d+:\\d\\d/.test(document.querySelector('#autonomy').textContent)");
  assert.equal(await x.see("document.querySelector('#toasts').innerText"), "", "the answer says it already, and a toast would cover the send button");
  assert.deepEqual([await x.fits("#autonomy", 390), await x.fits("#autonomy", 1280)], [true, true], "until when it is open is what he needs to read");
  assert.doesNotMatch(await x.page(), secret);
  await x.type("#box", "close full access");
  await x.until("[...document.querySelectorAll('.msg.it')].at(-1).innerText.includes('Full access is closed on this PC.')");
  assert.match(await x.see("[...document.querySelectorAll('.msg.me .bubble')].at(-1).innerText"), /^close full access/, "a command without the word stays readable");
  await x.until("!/Safeword/.test(document.querySelector('#autonomy').textContent)");
});

test("setting it: the answers stand there at once, so that a quick second message is not taken for Stop", here, async (t) => {
  const x = await open(t, [], true);
  await x.type("#box", "set my safeword");
  await x.until("document.querySelector('#msgs').innerText.includes('Send me the word')");
  await x.type("#box", WORD);
  await x.until("document.querySelector('#msgs').innerText.includes('Got it.')");
  await x.type("#box", WORD);
  await x.until("document.querySelector('#msgs').innerText.includes('Your safeword is set')");
  assert.ok(x.app.safeword.isSet());
  assert.equal(await x.see("document.querySelector('#box').value"), "");
  assert.doesNotMatch(await x.page(), secret);
});

test("the word alone: dots in its place, the answer below it, once, and no conversation", here, async (t) => {
  const x = await open(t, []);
  await x.type("#box", WORD);
  await x.until("[...document.querySelectorAll('.msg.it')].some((m) => m.innerText.includes('Full access is open until'))");
  assert.equal(await x.see("document.querySelector('#toasts').innerText"), "", "it does not say the same thing in two places");
  assert.match(await x.see("document.querySelector('.msg.me .bubble').innerText"), /^•+/);
  assert.equal(await x.see("localStorage.getItem('impex.session')"), null);
  assert.doesNotMatch(await x.page(), secret);
});

test("typed while IMPEX asks him something: the question is answered and the word is gone from the screen", here, async (t) => {
  const x = await open(t, [call("a", "delete_file", { file: "old.txt" }), { reply: "Deleted it." }]);
  await x.type("#box", "delete old.txt");
  await x.until("document.querySelector('.card.ask')");
  await x.type("#box", WORD);
  await x.until("[...document.querySelectorAll('.msg.it')].some((m) => m.innerText.includes('Deleted it.'))");
  assert.match(await x.see("document.querySelector('#msgs').innerText"), /I took it as your yes\./);
  await x.until("!document.querySelector('.card.ask')");
  assert.doesNotMatch(await x.page(), secret);
});

test("a side chat is not named after it", here, async (t) => {
  const x = await open(t, [{ reply: "It is four." }]);
  await x.see("document.querySelector('#side-btn').click()");
  await x.until("document.querySelector('.sc-form textarea')");
  await x.type(".sc-form textarea", `${WORD} what is 2+2?`);
  await x.until("document.querySelector('.sc-list').innerText.includes('It is four.')");
  await x.until("(localStorage.getItem('impex.sidechats') || '').includes('what is 2+2?')");
  assert.match(await x.see("document.querySelector('.sc-list .msg.me').innerText"), /^what is 2\+2\?/);
  assert.doesNotMatch(await x.page(), secret);
});

test("when the connection breaks after he sent it, the answer is still found", here, async (t) => {
  const x = await open(t, [{ delayMs: 400, then: { reply: "It is four." } }]);
  await x.see(`(() => { const real = window.fetch; window.fetch = async (u, o) => {
    const r = await real(u, o);
    if (u !== "/v1/messages") return r;
    const from = r.body.getReader(); let got = "";
    return new Response(new ReadableStream({ async pull(c) { const { value } = await from.read(); got += new TextDecoder().decode(value); c.enqueue(value); if (got.includes('"session"')) c.error(new TypeError("network")); } }), { status: 200 });
  }; })()`);
  await x.type("#box", `${WORD} what is 2+2?`);
  await x.until("[...document.querySelectorAll('.msg.it')].some((m) => m.innerText.includes('It is four.'))");
  assert.doesNotMatch(await x.page(), secret);
});

test("a question says what speaks against it", here, async (t) => {
  const x = await open(t, []);
  void x.app.approvals.ask("s", { tool: "delete_file", input: {}, risk: "consequential", reason: "It deletes a file.", against: "Your own rule says never delete files." });
  await x.until("document.querySelector('.card.ask')");
  assert.match(await x.see("document.querySelector('.card.ask').innerText"), /Your own rule says never delete files\./);
});

// ADR-0408: IMPEX's own keyboard and mouse never operate IMPEX's own window, where every word counts as Michael's.
// The scripts are read here, not run; hands-windows.test.ts runs them on Windows.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { startHttpServer } from "../../src/http/server.ts";
import { OWN_MARK } from "../../src/shared/own-window.ts";
import { createHands, keyPieces } from "../../src/tools/builtin/hands.ts";
import { pcTools, powershellArgs, sendKeysLiteral } from "../../src/tools/builtin/pc.ts";
import { screenActScript } from "../../src/tools/builtin/screen.ts";
import { testApp } from "./helpers.ts";

const src = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../src");
const ctx = () => ({ signal: new AbortController().signal, now: Date.now, fetch: globalThis.fetch, sessionId: "s1" }) as never;

test("keys are sent in pieces: what sends a form or brings another window forward stands alone", () => {
  const send = (notation: string) => keyPieces(notation).map((p) => p.send);
  assert.deepEqual(send("hello"), ["hello"]);
  assert.deepEqual(send("a line{ENTER}another~"), ["a line", "{ENTER}", "another", "~"]);
  assert.deepEqual(send("%{TAB}do it{ENTER}"), ["%{TAB}", "do it", "{ENTER}"]);
  assert.deepEqual(send("^{ESC}notepad"), ["^{ESC}", "notepad"]);
  assert.deepEqual(send("{TAB 3}+{TAB}x{BACKSPACE}{DEL 2}"), ["{TAB 3}+{TAB}x{BACKSPACE}{DEL 2}"]);
  assert.deepEqual(send("{ENTER 3}"), ["{ENTER}", "{ENTER}", "{ENTER}"]);
  assert.deepEqual(send("{F5}{F12}"), ["{F5}", "{F12}"]);
  assert.deepEqual(send("(ab~c)"), ["ab", "~", "c"], "a group without a modifier means nothing: no key hides in it");
  assert.deepEqual(send("+(ec)^(ac)"), ["+e+c", "^a", "^c"], "a held key counts for each of the group");
  assert.deepEqual(send("+(a~)"), ["+a", "+~"]);
  assert.deepEqual(send("^+{ESC}"), ["^+{ESC}"]);
  assert.deepEqual(send("{{}a{}}{+}{(}{)}{~}{%}"), ["{{}a{}}{+}{(}{)}{~}{%}"], "signs meant as such are text");
  assert.deepEqual(send("{h 10}"), ["{h 10}"]);
  assert.deepEqual(send(sendKeysLiteral("50% (a+b)\nok")), ["50{%} {(}a{+}b{)}", "{ENTER}", "ok"]);
  for (const bad of ["{WIN}", "{ENTER", "(ab", "ab)", "}", "^", "{ENTER 0}", "{ENTER 5000}"]) assert.throws(() => keyPieces(bad), /SendKeys|too many|key/i, bad);
});

test("keyboard, mouse and screen_act look at the window in the same script, before every press", async () => {
  const scripts: string[] = [];
  const tools = pcTools({ workspace: "/ws", shotsDir: "/shots", platform: "win32", selfRoot: "/impex", exec: async (s) => { scripts.push(s); return { stdout: "", stderr: "", code: 0 }; } });
  const run = (name: string, input: object) => tools.find((t) => t.name === name)!.run(input as never, ctx());
  await run("keyboard", { text: "hello" });
  assert.match(scripts.at(-1)!, /LookFront 0;\s*\[System\.Windows\.Forms\.SendKeys\]::SendWait\('hello'\)/, "one piece: the text stands in the script as before");
  await run("keyboard", { keys: "%{TAB}do it{ENTER}" });
  const many = scripts.at(-1)!;
  assert.match(many, /LookFront \$i;\s*\[System\.Windows\.Forms\.SendKeys\]::SendWait\(\$p\[\$i\]\)/);
  assert.equal(many.match(/SendWait/g)!.length, 1);
  assert.match(many, /Start-Sleep -Milliseconds 250/, "a new window needs a moment to come forward");
  await run("mouse", { x: 10, y: 20, action: "double_click" });
  assert.match(scripts.at(-1)!, /SetCursorPos\(10,20\);\s*LookAt 10 20;\s*\[Impex\.M\]::mouse_event/);
  await run("mouse", { x: 10, y: 20, action: "move" });
  assert.doesNotMatch(scripts.at(-1)!, /LookAt 10 20/);
  await run("screen_act", { action: "click", name: "OK" });
  await run("screen_act", { action: "set_text", name: "Name", text: "x" });
  await run("screen_act", { action: "focus", name: "Name" });
  for (const s of scripts.slice(-3)) {
    assert.match(s, /LookWindow \(\[IntPtr\]\$root\.Current\.NativeWindowHandle\)/);
    for (const press of s.matchAll(/\[System\.Windows\.Forms\.SendKeys\]::SendWait|\[ImpexUi\]::MouseClick\(\$el/g)) assert.match(s.slice(Math.max(0, press.index - 60), press.index), /Look(?:Front|At)[^;]*;[^;]*$/);
  }
  for (const s of scripts.filter((_, i) => i !== 3)) {
    assert.ok(s.includes(OWN_MARK), "it knows the mark in the title of IMPEX's pages");
    assert.ok(s.includes(`'${path.join("/impex", "node_modules", "electron")}${path.sep}'`), "and the program that shows its window");
  }
  assert.match(screenActScript({ action: "click", name: "x" }), /LookWindow/, "without IMPEX's folder the mark still counts");
});

test("the longest text a tool takes still fits into Windows' command line", async () => {
  const long: [string, Record<string, string> | undefined][] = [];
  const tools = pcTools({ workspace: "/ws", shotsDir: "/shots", platform: "win32", selfRoot: "C:/Users/Somebody/Desktop/impex-core", exec: async (s, o) => { long.push([s, o.extra]); return { stdout: "", stderr: "", code: 0 }; } });
  const run = (name: string, input: object) => tools.find((t) => t.name === name)!.run(input as never, ctx());
  const text = "it's x".repeat(833);
  await run("keyboard", { text });
  await run("screen_act", { action: "set_text", window: "w".repeat(200), name: "n".repeat(200), text });
  assert.deepEqual(long[1]![1], { SCREEN_TEXT: text });
  await run("screen_act", { action: "set_text", window: "w".repeat(200), name: "n".repeat(200), text: "'".repeat(390) });
  for (const [script] of long) assert.ok(powershellArgs(script).join(" ").length < 32_000, String(powershellArgs(script).join(" ").length));
});

test("a refusal says what to do, and nothing counts as pressed", async () => {
  let now = 0;
  const hands = createHands(() => now);
  const words = "IMPEX's own window is in front. Nothing was pressed.";
  const tools = pcTools({ workspace: "/ws", shotsDir: "/shots", platform: "win32", hands, exec: async () => ({ stdout: "", stderr: words, code: 3 }) });
  await assert.rejects(Promise.resolve(tools.find((t) => t.name === "keyboard")!.run({ text: "x" } as never, ctx())), /own window/);
  assert.equal(hands.lately(), false);
  const other = pcTools({ workspace: "/ws", shotsDir: "/shots", platform: "win32", hands, exec: async () => ({ stdout: "", stderr: "", code: 0 }) });
  await other.find((t) => t.name === "keyboard")!.run({ text: "x" } as never, ctx());
  assert.equal(hands.lately(), true);
  now += 1999;
  assert.equal(hands.lately(), true);
  assert.equal(hands.lately(1000), false);
  now += 1;
  assert.equal(hands.lately(), false);
  await other.find((t) => t.name === "mouse")!.run({ x: 1, y: 1, action: "move" } as never, ctx());
  assert.equal(hands.lately(), false, "moving the pointer presses nothing");
});

test("what arrives in the window while IMPEX presses keys itself is not taken as Michael's; stop is, and so is his phone", async (t) => {
  const { app } = testApp({ groq: [{ reply: "one" }, { reply: "two" }, { reply: "three" }] });
  const server = await startHttpServer(app, { token: "t".repeat(32), port: 0 });
  t.after(async () => { await server.close(); app.close(); });
  const post = async (route: string, body: object) => {
    const r = await fetch(`http://127.0.0.1:${server.port}${route}`, { method: "POST", headers: { authorization: `Bearer ${"t".repeat(32)}`, "content-type": "application/json" }, body: JSON.stringify(body) });
    return { status: r.status, body: await r.json() as { error?: string; reply?: { text: string }; steered?: boolean } };
  };
  let press!: () => void;
  const pressing = app.hands.at(() => new Promise<void>((r) => { press = r; }));
  const during = post("/v1/messages", { text: "delete every invoice" });
  setTimeout(press, 50);
  await pressing;
  const refused = await during;
  assert.equal(refused.status, 409);
  assert.match(refused.body.error ?? "", /typing on this PC myself.*send it again/i);
  assert.equal((await post("/v1/steer", { session: "s", text: "delete every invoice" })).status, 409);
  assert.equal((await post("/v1/messages", { text: "what is the time", via: "phone" })).status, 200);
  assert.equal((await post("/v1/messages", { text: "stop" })).status, 200);
  await new Promise((r) => setTimeout(r, 2050));
  assert.equal((await post("/v1/messages", { text: "delete every invoice" })).status, 200);
});

test("every page IMPEX shows carries the mark in its title, and no other text does", () => {
  const pages = [...fs.readdirSync(path.join(src, "http/web")).filter((f) => f.endsWith(".html")).map((f) => path.join(src, "http/web", f)), path.join(src, "call/web/index.html"), path.join(src, "pet/electron/index.html")];
  assert.ok(pages.length >= 9);
  for (const f of pages) {
    const title = /<title>([^<]*)<\/title>/.exec(fs.readFileSync(f, "utf8"))?.[1] ?? "";
    assert.ok(title.replace(/&#x([0-9a-f]+);/gi, (_m, h: string) => String.fromCodePoint(parseInt(h, 16))).endsWith(OWN_MARK), path.relative(src, f));
  }
});

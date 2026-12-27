// ADR-0401 in a real browser: the box "Paid help from Claude" on the Models page, used with the mouse and the keyboard the
// way Michael uses it. The Claude API is a stand-in (claude-wire.ts): nothing is spent. Skipped without Chrome or Edge.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startHttpServer } from "../../src/http/server.ts";
import { createWho } from "../../src/http/who.ts";
import { KEY_IN_CHAT } from "../../src/chat/claude-key.ts";
import { openAppPage, noBrowser } from "./app-page.ts";
import { KEY, ORG, OTHER_ORG, claudeWire, onlyClaude, type WireReply } from "./claude-wire.ts";
import { testApp } from "./helpers.ts";

const TOKEN = "c".repeat(32);
const BOX = "Paid help from Claude";
const [KEY_FIELD, ORG_FIELD, GO] = ["API key of your organization", "Organization ID", "Check and switch on"];
const real = { skip: noBrowser, timeout: 120_000 };

async function models(t: { after(fn: () => unknown): void }, o: { claude?: WireReply | WireReply[]; whose?: WireReply; size?: { width: number; height: number } } = {}) {
  const wire = claudeWire(o.claude ?? { text: "Sonnet's answer." }, o.whose);
  process.env.IMPEX_LOCK_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "impex-locks-")); // never the real home folder
  const ta = testApp({ gemini: [{ reply: "A free answer." }] }, {}, { fetch: onlyClaude(wire) });
  const who = createWho();
  const srv = await startHttpServer(ta.app, { token: TOKEN, port: 0, who });
  t.after(() => srv.close());
  const page = await openAppPage(t, `http://127.0.0.1:${srv.port}`, TOKEN, o.size, who.own);
  const open = async () => {
    if (await page.run(`document.getElementById("app").classList.contains("is-collapsed")`)) await page.press("Show chats and settings"); // on a phone
    await page.press("Settings");
    await page.press("Models");
    await page.sees(BOX);
  };
  return { ...ta, wire, page, open };
}

test("card: from Settings to the box, his key and his organization, the switch, the amounts, and gone again", real, async (t) => {
  const { app, wire, page, open } = await models(t);
  await open();
  assert.ok(KEY_IN_CHAT.includes(`"${BOX}"`), "the chat sends him to a box of this name");
  const said = await page.text();
  for (const words of ["Opus 5.6", "Sonnet 5.6", "coding", "hard", "$89.00", "Promotional credits"]) assert.ok(said.includes(words), `the box does not say ${words}`);
  assert.deepEqual(await page.run(`[...document.querySelectorAll("#view-models .claude a")].map((a) => [a.href, a.target, a.rel])`), ["settings/organization", "keys/api-keys", "spending/billing"].map((p) => [`https://platform.claude.com/${p}`, "_blank", "noopener noreferrer"]));

  await page.press(GO);
  await page.sees("Both are needed");
  assert.equal(wire.sent.length, 0, "nothing was asked with empty fields");

  await page.type(KEY_FIELD, KEY);
  assert.equal(await page.run(`document.querySelector('[aria-label="${KEY_FIELD}"]').type`), "password");
  assert.ok(!(await page.text()).includes(KEY));
  await page.type(ORG_FIELD, ORG);
  await page.press(GO);
  await page.sees("$0.00 of at most $89.00, ever");
  assert.equal(app.claude.status().state, "on");
  assert.deepEqual([wire.paid.length, wire.free.length], [0, 2], "the check costs nothing");
  assert.ok((await page.text()).includes(ORG));
  assert.equal(await page.run(`document.documentElement.outerHTML.includes("sk-ant-api03") || [...document.querySelectorAll("input")].some((i) => i.value.includes("sk-ant")) || (JSON.stringify(localStorage) + JSON.stringify(sessionStorage)).includes("sk-ant")`), false, "the key is nowhere on the page any more");

  await page.press("Switch off");
  await page.sees("You switched it off.");
  assert.equal(app.claude.status().state, "off");
  await page.press("Switch on");
  await page.press("Switch off"); // is there again once the check has come back
  await page.sees("You switched it off.");

  // Claude shows a key only once: a slip of the mouse must not lose it.
  await page.run(`(async () => { const b = [...document.querySelectorAll("#view-models button")].find((x) => x.textContent === "Remove the key"); b.click(); b.click(); await new Promise((r) => setTimeout(r, 400)); })()`);
  assert.equal(app.claude.status().organization, ORG, "a double click only asks");
  await page.press("Really remove it");
  await page.sees(GO);
  assert.equal(app.claude.status().state, "none");
  assert.deepEqual(await page.errors(), []);
});

test("card: a key of another organization is refused in words that stay, and he can correct what he typed", real, async (t) => {
  const { app, page, open } = await models(t);
  await open();
  await page.type(KEY_FIELD, KEY);
  await page.type(ORG_FIELD, OTHER_ORG);
  await page.press(GO);
  await page.sees("belongs to another organization");
  assert.equal(app.claude.status().state, "none");
  assert.equal(await page.run(`document.querySelector('[aria-label="${ORG_FIELD}"]').value`), OTHER_ORG);
  await page.type(ORG_FIELD, ORG);
  await page.press(GO);
  await page.sees("of at most $89.00, ever");
  assert.equal(app.claude.status().state, "on");
  assert.deepEqual(await page.errors(), []);
});

test("card: what was spent is shown with its limits, on a phone too, and a help that switched itself off says why", real, async (t) => {
  const { app, page, open } = await models(t, { claude: [{ text: "One.", usage: { input_tokens: 100_000, output_tokens: 1000 } }, { text: "Two.", org: OTHER_ORG }], size: { width: 390, height: 844 } });
  assert.deepEqual(await app.claude.enter(KEY, ORG), { ok: true });
  const ask = () => app.orchestrator.handle(app.orchestrator.createSession(), "Use Sonnet 5.6: what is a monad?");
  await ask();
  await open();
  await page.sees("$0.21 of at most $89.00, ever"); // 100K in at $2 and 1K out at $10 a million
  const said = await page.text();
  assert.match(said, /today \$0\.21 of \$2\.00/);
  assert.match(said, /1 call\b/);
  assert.match(said, /Sonnet 5\.6 \$0\.21/);
  assert.equal(await page.run("document.documentElement.scrollWidth <= innerWidth"), true, "nothing sticks out on a phone");
  await ask(); // answers for another organization than the one he confirmed
  await open();
  await page.sees("another organization than the one you confirmed");
  await page.sees("Switch on");
  assert.equal(app.claude.status().state, "off");
  assert.deepEqual(await page.errors(), []);
});

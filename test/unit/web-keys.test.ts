// The window from the keyboard, and what a new copy sees first (ADR-0529, ADR-0530; E-2946..E-2949), in a real browser.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { findChrome } from "../../src/browser/internal.ts";
import { startHttpServer } from "../../src/http/server.ts";
import { pageFor } from "../../src/shared/owner-name.ts";
import { testApp } from "./helpers.ts";
import { openApp } from "./open-app.ts";

const TOKEN = "k".repeat(32);
const skip = findChrome() ? false : "no Chrome or Edge here";
const KEY = (key: string, more = "") => `dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(key)}, ctrlKey: true, bubbles: true, cancelable: true${more} }))`;
/** Contrast of an element's text on what is behind it, as WCAG counts it. Only for solid colours. */
const CONTRAST = `((node) => {
  const rgb = (c) => c.match(/[\\d.]+/g).map(Number);
  const lum = ([r, g, b]) => [r, g, b].map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
  let back = node, colour;
  for (; back; back = back.parentElement) { const c = rgb(getComputedStyle(back).backgroundColor); if (c.length < 4 || c[3] === 1) { colour = c; break; } }
  const style = getComputedStyle(node), a = lum(rgb(style.color)), b = lum(colour ?? [21, 21, 21]);
  return Number(style.opacity) < 1 ? 0 : (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
})`;

test("E-2942: a copy greets its person by name, a copy without a name greets without one, and the served text still names the person", () => {
  const text = fs.readFileSync(path.join(import.meta.dirname, "../../src/http/web/app.js"), "utf8");
  const greeting = (name: string | undefined, hour: number) => {
    const served = pageFor(text, name);
    const m = served.match(/const said = \(([^\n]*)\);\n[^\n]*\n  \$\("greeting"\)\.textContent = ([^\n]*);/);
    assert.ok(m, "the greeting is two lines of the page's script");
    return { served, says: new Function("h", `const said = (${m[1]}); return ${m[2]}`)(hour) as string };
  };
  assert.deepEqual([3, 9, 14, 20].map((h) => greeting("friend", h).says), ["Still up?", "Good morning", "Good afternoon", "Good evening"]);
  assert.deepEqual([3, 9].map((h) => greeting("Anna O'Neil", h).says), ["Still up, Anna O\u2019Neil?", "Good morning, Anna O\u2019Neil"]);
  assert.equal(greeting(undefined, 9).says, "Good morning, Michael");
  // The checks of the installed apps (scripts/check-*-app.ts) read these very words in the served script.
  assert.ok(greeting("Anna b O'Neil", 9).served.includes("Good morning, Anna b O"));
});

test("E-2948: a copy nobody has used yet says where things are; one press and it is gone for good", { skip, timeout: 120_000 }, async (t) => {
  const ta = testApp({});
  const srv = await startHttpServer(ta.app, { token: TOKEN, port: 0 });
  t.after(() => srv.close());
  const page = await openApp(t, `http://127.0.0.1:${srv.port}/#token=${TOKEN}`);
  const tiles = await page.until<string[]>(`(() => { const all = [...document.querySelectorAll("#welcome .welcome-tile b")].map((b) => b.textContent); return all.length ? all : null; })()`, "the welcome");
  assert.deepEqual(tiles, ["Ask for a result", "Connect your accounts", "Set a reminder or a daily task", "Bring what ChatGPT or Claude knows", "Make it faster, still free"]);
  // A tile goes to its page; back in the chat the welcome is still there.
  await page.until(`(() => { [...document.querySelectorAll("#welcome .welcome-tile")].find((b) => b.textContent.startsWith("Connect your accounts")).click(); return true; })()`, "the press");
  await page.until(`document.querySelector("#view-connections.is-on .page h2")?.textContent === "Connectors"`, "the Connectors page");
  await page.until(`(() => { document.querySelector('[data-view="chat"]').click(); return document.querySelector("#view-chat.is-on #welcome") !== null; })()`, "the chat again");
  // The first tile writes an example into the box and sends nothing.
  await page.until(`(() => { document.querySelector("#welcome .welcome-tile").click(); return document.querySelector("#box").value.startsWith("Research the three best"); })()`, "the example in the box");
  assert.equal(await page.until(`String(document.querySelectorAll("#msgs .msg").length)`, "the messages"), "0");
  await page.until(`(() => { document.querySelector("#welcome .welcome-done").click(); return !document.querySelector("#welcome") && localStorage.getItem("impex.welcomed") === "1"; })()`, "Got it");
});

test("E-2948: somebody with a conversation gets no welcome", { skip, timeout: 120_000 }, async (t) => {
  const { app } = testApp({});
  fs.mkdirSync(path.join(app.config.dataDir, "sessions"), { recursive: true });
  fs.writeFileSync(path.join(app.config.dataDir, "sessions", "trip.json"), JSON.stringify({ id: "trip", title: "Boat trip", updatedAt: "2026-12-26T00:00:00Z", messages: [{ role: "user", text: "the green boat" }] }));
  const srv = await startHttpServer(app, { token: TOKEN, port: 0 });
  t.after(() => srv.close());
  const page = await openApp(t, `http://127.0.0.1:${srv.port}/#token=${TOKEN}`);
  await page.until(`document.querySelector("#chats .chat-link")?.textContent === "Boat trip"`, "the conversation in the list");
  await page.until(`localStorage.getItem("impex.welcomed") === "1"`, "the note that no welcome is needed");
  assert.equal(await page.until(`String(document.querySelector("#welcome") === null)`, "no welcome"), "true");
});

test("E-2946: Ctrl+K goes to any page from the keyboard, Esc closes it without touching the page behind, the arrows move through Settings", { skip, timeout: 120_000 }, async (t) => {
  const ta = testApp({});
  const srv = await startHttpServer(ta.app, { token: TOKEN, port: 0 });
  t.after(() => srv.close());
  const page = await openApp(t, `http://127.0.0.1:${srv.port}/#token=${TOKEN}`);
  await page.until(`document.documentElement.dataset.appReady === "1"`, "the app");
  // Open, and the page behind is out of reach of Tab and the screen reader.
  await page.until(`(() => { document.querySelector("#box").focus(); document.querySelector("#box").${KEY("k")}; return !document.querySelector("#palette").hidden && document.activeElement.id === "palette-input" && document.querySelector("#app").inert; })()`, "the palette");
  const first = await page.until<string[]>(`[...document.querySelectorAll("#palette .palette-item .palette-label")].map((x) => x.textContent).slice(0, 4)`, "its lines");
  assert.deepEqual(first, ["New chat", "Scheduled: reminders and tasks", "Connectors: Gmail, calendar and other accounts", "Settings"]);
  // Esc closes it, gives the focus back, and is not passed on (it would stop an answer that is being written).
  await page.until(`(() => { let passed = false; const see = () => { passed = true; }; document.addEventListener("keydown", see); document.querySelector("#palette-input").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); document.removeEventListener("keydown", see);
    return document.querySelector("#palette").hidden && !passed && document.activeElement.id === "box" && !document.querySelector("#app").inert; })()`, "Esc");
  // Typed: only what fits is left, and Enter opens it.
  await page.until(`(() => { document.body.${KEY("k")}; const i = document.querySelector("#palette-input"); i.value = "sett"; i.dispatchEvent(new Event("input", { bubbles: true }));
    const left = [...document.querySelectorAll("#palette .palette-item .palette-label")].map((x) => x.textContent); if (left.join() !== "Settings") return false;
    i.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); return true; })()`, "Settings found by its name");
  await page.until(`document.querySelector("#palette").hidden && document.querySelector("#view-settings.is-on .page h2")?.textContent === "Settings"`, "the Settings page");
  // The row of pages: one stop for Tab, the arrows go on, and the focus stays on the row.
  assert.equal(await page.until(`String(document.querySelectorAll('#view-settings [role="tab"][tabindex="0"]').length)`, "the tab stops"), "1");
  await page.until(`(() => { const on = document.querySelector('#view-settings [role="tab"].is-on'); on.focus(); on.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })); return true; })()`, "the arrow");
  await page.until(`document.querySelector("#view-connections.is-on") && document.activeElement?.textContent === "Connectors" && document.activeElement.getAttribute("aria-selected") === "true"`, "Connectors with the focus on its tab");
  // A redraw of a long page leaves it where the reader is: only the row of pages may move to show the open one.
  await page.until(`(() => { const on = document.querySelector('#view-connections [role="tab"].is-on'); on.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true })); return true; })()`, "the arrow again");
  const SCROLLER = `(() => { let n = document.querySelector("#view-models.is-on .page"); while (n && !(n.scrollHeight > n.clientHeight + 300 && /auto|scroll/.test(getComputedStyle(n).overflowY))) n = n.parentElement; return n; })()`;
  await page.until(`(() => { const s = ${SCROLLER}; if (!s) return false; s.scrollTop = 300; if (s.scrollTop < 250) return false; document.querySelector('#view-models [role="tab"].is-on').click(); window.__redrawn = Date.now(); return true; })()`, "the Models page, scrolled down and drawn again");
  const kept = await page.until<string>(`Date.now() - window.__redrawn > 1200 && "at " + (${SCROLLER})?.scrollTop`, "the page after the redraw");
  assert.ok(Number(kept.slice(3)) >= 250, `the page jumped back up: ${kept}`);
  // The list of keys opens from the keyboard and closes with Esc.
  await page.until(`(() => { document.body.${KEY("/")}; return !document.querySelector("#shortcuts").hidden && document.querySelectorAll("#shortcuts-body dt").length >= 9; })()`, "the list of keys");
  await page.until(`(() => { document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); return document.querySelector("#shortcuts").hidden; })()`, "closed");
  // A page that is typed into for another program (IMPEX's browser) keeps its keys.
  await page.until(`(() => { const stage = document.querySelector("#br-stage"); stage.${KEY("k")}; return document.querySelector("#palette").hidden; })()`, "no palette from the browser panel");
});

test("E-2947: what was unreadable can be read: the chosen kind of a new reminder, the time in your own message, and every field has a name", { skip, timeout: 120_000 }, async (t) => {
  const ta = testApp({ gemini: [{ reply: "Done." }], groq: [{ reply: "Done." }] });
  const srv = await startHttpServer(ta.app, { token: TOKEN, port: 0 });
  t.after(() => srv.close());
  const page = await openApp(t, `http://127.0.0.1:${srv.port}/#token=${TOKEN}`);
  await page.until(`document.documentElement.dataset.appReady === "1"`, "the app");
  await page.until(`(() => { document.querySelector('[data-view="scheduled"]').click(); return document.querySelector("#view-scheduled .seg .is-on") !== null; })()`, "the form for a new reminder");
  const kind = await page.until<number>(`${CONTRAST}(document.querySelector("#view-scheduled .seg .is-on"))`, "its contrast");
  assert.ok(kind >= 4.5, `"Reminder", the chosen kind, has a contrast of ${kind.toFixed(2)} to 1`);
  assert.equal(await page.until(`document.querySelector("#view-scheduled .seg .is-on").getAttribute("aria-pressed")`, "pressed"), "true");
  const unnamed = await page.until<string>(`"" + [...document.querySelectorAll("#view-scheduled :is(input, select, textarea)")].filter((c) => !c.labels?.length && !c.getAttribute("aria-label")).length`, "the fields");
  assert.equal(unnamed, "0", "a field of the form has no name for a screen reader");
  // The time under your own message.
  await page.until(`(() => { document.querySelector('[data-view="chat"]').click(); const box = document.querySelector("#box"); box.value = "hello"; box.dispatchEvent(new Event("input", { bubbles: true })); document.querySelector("#form").requestSubmit(); return true; })()`, "a message");
  const time = await page.until<number>(`(() => { const ts = document.querySelector("#msgs .bubble .ts"); return ts ? ${CONTRAST}(ts) : null; })()`, "the time in the message");
  assert.ok(time >= 4.5, `the time in your own message has a contrast of ${time.toFixed(2)} to 1`);
  assert.equal(await page.until(`String(document.querySelectorAll("h1").length)`, "the page's main heading"), "1");
});

test("the sign-in card that comes while the palette is open gets its own Tab and Enter", { skip, timeout: 120_000 }, async (t) => {
  const ta = testApp({});
  const srv = await startHttpServer(ta.app, { token: TOKEN, port: 0 });
  t.after(() => srv.close());
  const page = await openApp(t, `http://127.0.0.1:${srv.port}/#token=${TOKEN}`);
  await page.until(`document.documentElement.dataset.appReady === "1"`, "the app");
  // The key stopped being valid: the window's next look at IMPEX brings the card, over the open palette.
  await page.until(`(() => { window.fetch = () => Promise.resolve(new Response("{}", { status: 401 })); document.querySelector("#box").${KEY("k")}; return true; })()`, "the palette");
  await page.until(`document.querySelector(".login") !== null`, "the sign-in card");
  for (const key of ["Tab", "Enter"]) assert.equal(await page.until(`String(document.querySelector("#login-email").dispatchEvent(new KeyboardEvent("keydown", { key: ${JSON.stringify(key)}, bubbles: true, cancelable: true })))`, key), "true", `${key} is the card's`);
  assert.equal(await page.until(`String(document.querySelector("#palette").hidden)`, "the palette"), "true");
});

// The IMPEX account (ADR-0424) in IMPEX's window: the route, who may use it, and the card in a real browser. The service is the real one on 127.0.0.1.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { findChrome } from "../../src/browser/internal.ts";
import { startHttpServer } from "../../src/http/server.ts";
import { createWho, PROOF } from "../../src/http/who.ts";
import { origin, world } from "./account-world.ts";
import { testApp } from "./helpers.ts";
import { openApp } from "./open-app.ts";

const TOKEN = "w".repeat(32), OWN = "o".repeat(43), PASSWORD = "correct horse battery";
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

async function impex(t: TestContext, w: Awaited<ReturnType<typeof world>>, env: Record<string, string> = {}) {
  const service = w.fetcher("203.0.113.9");
  const fetcher = ((url: string | URL | Request, init?: RequestInit) => (String(url).startsWith(origin) ? service(url as string, init) : Promise.reject(new TypeError("no network in tests")))) as typeof fetch;
  const ta = testApp({}, { IMPEX_ACCOUNT_URL: origin, ...env }, { fetch: fetcher });
  const srv = await startHttpServer(ta.app, { token: TOKEN, port: 0, who: createWho({ windowKey: OWN }) });
  t.after(() => { srv.close(); ta.app.close(); });
  const base = `http://127.0.0.1:${srv.port}`;
  const ask = async (body?: unknown, proof: string | undefined = `window ${OWN}`) => {
    const res = await fetch(`${base}/v1/account`, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json", ...(proof ? { [PROOF]: proof } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, data: await res.json() as Json };
  };
  /** The window as the desktop app opens it: every request shows the window's key. */
  const window = async () => {
    const proxy = http.createServer((req, res) => {
      const up = http.request({ host: "127.0.0.1", port: srv.port, path: req.url, method: req.method, headers: { ...req.headers, [PROOF]: `window ${OWN}` } }, (r) => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res); });
      up.on("error", () => res.destroy());
      req.pipe(up);
    });
    await new Promise<void>((r) => proxy.listen(0, "127.0.0.1", () => r()));
    t.after(() => { proxy.closeAllConnections(); proxy.close(); });
    return openApp(t, `http://127.0.0.1:${(proxy.address() as AddressInfo).port}/#token=${TOKEN}`);
  };
  return { ...ta, ask, window, file: (f: string) => path.join(ta.dataDir, f) };
}

test("window: making an account, logging in on a second IMPEX, logging out; no password is logged or kept", async (t) => {
  const w = await world(t), a = await impex(t, w), b = await impex(t, w);
  a.app.memory.add("Likes blue doors", "fact");
  a.app.lists.add("shopping", ["milk"]);
  const none = await a.ask();
  assert.deepEqual([none.data.service, none.data.loggedIn, none.data.can], ["on", false, true]);
  const made = await a.ask({ action: "create", name: "mike", password: PASSWORD });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  assert.deepEqual([made.data.loggedIn, made.data.name, made.data.recovery.length], [true, "mike", 29]);
  assert.equal(JSON.stringify((await a.ask()).data).includes(made.data.recovery), false, "the code is shown once");
  assert.equal((await b.ask({ action: "login", name: "mike", password: "wrong password" })).status, 400);
  b.app.lists.add("shopping", ["bread"]); // IMPEX has its lists open already
  const asked = await b.ask({ action: "login", name: "mike", password: PASSWORD });
  assert.deepEqual([asked.status, asked.data.code], [400, "other"], "what is here goes into that account: he is asked first");
  const inside = await b.ask({ action: "login", name: "mike", password: PASSWORD, mix: true });
  assert.equal(inside.status, 200, JSON.stringify(inside.data));
  assert.match(JSON.stringify(b.app.memory.list()), /blue doors/, "there at once, without a restart");
  assert.match(JSON.stringify(b.app.lists.items("shopping")), /milk.*bread|bread.*milk/);
  assert.equal((await b.ask({ action: "logout" })).data.loggedIn, false);
  assert.match(JSON.stringify(b.app.memory.list()), /blue doors/);
  for (const x of [a, b]) {
    const kept = fs.readdirSync(x.dataDir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => fs.readFileSync(path.join(f.parentPath, f.name), "latin1")).join("\n") + x.stderr.join("");
    for (const secret of [PASSWORD, "wrong password", made.data.recovery]) assert.ok(!kept.includes(secret));
  }
});

test("window: a program with the sign-in code, the phone and a browser tab may look, and never make or enter an account", async (t) => {
  const w = await world(t), a = await impex(t, w);
  for (const proof of ["", "server x", "window x"]) {
    assert.equal((await a.ask(undefined, proof)).data.can, false);
    for (const body of [{ action: "create", name: "thief", password: PASSWORD }, { action: "login", name: "thief", password: PASSWORD }, { action: "look", look: {} }, { action: "logout" }]) {
      const r = await a.ask(body, proof);
      assert.ok(r.status === 403 || r.status === 409, `${proof} ${body.action} ${r.status}`);
    }
  }
  assert.equal(w.net.seen.length, 0, "nothing left this computer");
  assert.equal((await a.ask({ action: "look", look: { "other.key": "x" } })).status, 400);
  const off = await impex(t, w, { IMPEX_ACCOUNT_URL: "off" });
  assert.equal((await off.ask()).data.service, "off");
  assert.equal((await off.ask({ action: "login", name: "mike", password: PASSWORD })).status, 400);
});

const type = (label: string, value: string) => `(() => { const x = document.querySelector('dialog.account input[aria-label="${label}"]'); if (!x) return false; x.value = ${JSON.stringify(value)}; return true; })()`;
const press = (label: string, where = "dialog.account") => `(() => { const b = [...document.querySelectorAll('${where} button')].find((x) => x.textContent === "${label}" && !x.disabled); b?.click(); return Boolean(b); })()`;
const says = (text: string, where = "dialog.account") => `document.querySelector('${where}')?.textContent.includes(${JSON.stringify(text)})`;

test("the card in a real browser: make an account on one computer, log in at the first start on another", { skip: findChrome() ? false : "no Chrome or Edge here", timeout: 180_000 }, async (t) => {
  const pictures = process.env.IMPEX_TEST_PICTURES;
  const w = await world(t), a = await impex(t, w), b = await impex(t, w);
  const shot = async (page: Awaited<ReturnType<typeof openApp>>, name: string) => { if (pictures) { await new Promise((r) => setTimeout(r, 700)); fs.writeFileSync(path.join(pictures, `${name}.png`), await page.picture()); } };
  a.app.memory.add("Likes blue doors", "fact");
  const one = await a.window();
  await one.until(says("Log in to IMPEX"), "the card at the first start");
  assert.ok(await one.until(`(() => { const r = document.querySelector("dialog.account .login-card").getBoundingClientRect(); return Math.abs(r.left + r.right - innerWidth) < 4; })()`, "the card in the middle"));
  await shot(one, "1-first-start");
  await one.until(press("Create an account"), "Create an account");
  await one.until(type("Choose a name, or your email", "mike"), "the name");
  await one.until(type("New password (10 characters or more)", PASSWORD), "the password");
  await one.until(type("The same password again", "something else"), "the second password");
  await shot(one, "2-create");
  await one.until(press("Create account"), "Create account");
  await one.until(says("not the same"), "the two passwords differ");
  await one.until(type("The same password again", PASSWORD), "the second password");
  await one.until(`localStorage.setItem("impex.theme", "dark") === undefined`, "his look");
  await one.until(press("Create account"), "Create account");
  const code = await one.until<string>(`document.querySelector(".account-code")?.textContent`, "the recovery code");
  assert.match(code, /^([A-Z0-9]{5}-){4}[A-Z0-9]{5}$/);
  await shot(one, "3-code");
  await one.until(press("I have kept it"), "I have kept it");
  await one.until(`!document.querySelector("dialog.account") && document.querySelector("#account-nav").textContent === "mike" && document.querySelector("#account-nav").offsetHeight > 0`, "his name in the sidebar");
  await one.until(`(document.querySelector("#account-nav").click(), true)`, "his account");
  await one.until(says("logged in as mike", ".account-row"), "the account in Settings");
  await one.until(`[".nav-scheduled", ".nav-connectors", ".nav-business", '[data-view="settings"]'].every((c) => document.querySelector(".side " + c).offsetHeight > 0)`, "the other buttons of the sidebar");
  await shot(one, "4-settings");
  await one.until(press("New recovery code", ".account-row"), "New recovery code");
  await one.until(type("Password", PASSWORD), "the password");
  await one.until(press("Show the new code"), "Show the new code");
  assert.notEqual(await one.until<string>(`document.querySelector(".account-code")?.textContent`, "the new code"), code);
  await one.until(press("I have kept it"), "I have kept it");

  const two = await b.window();
  await two.until(says("Log in to IMPEX"), "the card at the first start");
  await two.until(type("Name or email", "mike"), "the name");
  await two.until(type("Password", "wrong password"), "a wrong password");
  await two.until(press("Log in"), "Log in");
  await two.until(says("Wrong name or password"), "said plainly");
  await two.until(type("Password", PASSWORD), "the password");
  await two.until(press("Log in"), "Log in");
  await two.until(`!document.querySelector("dialog.account") && localStorage.getItem("impex.theme") === "dark" && document.querySelector("#account-nav")?.textContent === "mike"`, "logged in, with his look");
  assert.match(JSON.stringify(b.app.memory.list()), /blue doors/);
  await shot(two, "5-second-computer");
});

test("the card in a real browser: \"Not now\" is remembered, and a service that is away brings no card", { skip: findChrome() ? false : "no Chrome or Edge here", timeout: 180_000 }, async (t) => {
  const w = await world(t), a = await impex(t, w), b = await impex(t, w);
  const one = await a.window();
  await one.until(press("Not now"), "Not now");
  await one.until(`!document.querySelector("dialog.account")`, "the card gone");
  for (let i = 0; i < 50 && !(await a.ask()).data.later; i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal((await a.ask()).data.later, true);
  w.net.down = true;
  const two = await b.window();
  await two.until(`document.querySelector("#account-nav") && !document.querySelector("#account-nav").hidden`, "the sidebar");
  assert.equal(await two.until(`document.querySelector("dialog.account") ? "card" : "none"`, "no card"), "none");
});

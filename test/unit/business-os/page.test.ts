// The Business page in a real browser (ADR-0091): it loads under the app's content policy, its controls change what is
// on disk, and nothing on it throws. Unit tests of the API cannot see a dead button.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Cdp, findChrome } from "../../../src/browser/internal.ts";
import { startHttpServer } from "../../../src/http/server.ts";
import { testApp } from "../helpers.ts";

const TOKEN = "u".repeat(32);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const RECORD = `window.__errors = [];
addEventListener("error", (e) => window.__errors.push(String(e.message || e.error)));
addEventListener("unhandledrejection", (e) => window.__errors.push(String(e.reason)));
addEventListener("securitypolicyviolation", (e) => window.__errors.push("blocked by the content policy: " + e.violatedDirective));
window.confirm = () => true;`;

test("the Business page in a browser: set up, switch, rules, facts, import and stop all work", { skip: findChrome() ? false : "no Chrome or Edge here", timeout: 180_000 }, async (t) => {
  const ta = testApp({});
  const srv = await startHttpServer(ta.app, { token: TOKEN, port: 0 });
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "impex-business-page-"));
  // On Linux the same flags IMPEX's own Chrome uses (src/browser/internal.ts): Ubuntu 24.04 (GitHub's runners) blocks
  // the unprivileged user namespaces Chrome's sandbox needs, and root cannot use that sandbox at all.
  const linux = process.platform === "linux" ? ["--no-sandbox", "--disable-dev-shm-usage"] : [];
  const child = spawn(findChrome()!, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-gpu", ...linux, "about:blank"], { stdio: "ignore", windowsHide: true });
  let cdp: Cdp | undefined;
  t.after(async () => {
    cdp?.close();
    child.kill();
    await srv.close();
    await sleep(300);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* Chrome may still hold a file */ }
  });

  let port = 0;
  for (let i = 0; i < 200 && !port; i++) { // up to 30 s: a cold start on a busy CI runner took over 12 s
    await sleep(150);
    try { port = Number(fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]); } catch { /* not yet */ }
    if (!port && child.exitCode !== null) break; // gone without a port: no point waiting
  }
  assert.ok(port, `Chrome did not start (${findChrome()}, exit ${child.exitCode ?? "none yet"})`);
  const tabs = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { type: string; webSocketDebuggerUrl?: string }[];
  cdp = await Cdp.open(tabs.find((x) => x.type === "page")!.webSocketDebuggerUrl!);
  await cdp.send("Page.enable");
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 840, deviceScaleFactor: 1, mobile: true });
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: RECORD });

  const js = async <T>(expression: string): Promise<T> => {
    const r = await cdp!.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? "script error");
    return r.result.value as T;
  };
  const until = async (what: string, expression: string) => {
    for (let i = 0; i < 60; i++) {
      if (await js<boolean>(expression).catch(() => false)) return;
      await sleep(100);
    }
    assert.fail(`the page never showed: ${what}\n${await js<string>("document.body.innerText").catch(() => "")}`);
  };
  const press = (label: string) => js(`[...document.querySelectorAll("button")].find((b) => b.textContent === ${JSON.stringify(label)}).click()`);
  const tick = (label: string) => js(`[...document.querySelectorAll("label")].find((l) => l.textContent === ${JSON.stringify(label)}).querySelector("input").click()`);
  const text = (needle: string) => `document.body.innerText.includes(${JSON.stringify(needle)})`;
  const base = `http://127.0.0.1:${srv.port}`;

  await cdp.send("Page.navigate", { url: `${base}/business` });
  await until("the sign-in note", text("Sign in first"));
  await js(`localStorage.setItem("impex.token", ${JSON.stringify(TOKEN)})`);
  await cdp.send("Page.reload");
  await until("the set-up button", text("Set up Saunders Wholesale"));
  // He gets there from the app itself, and back.
  await js(`document.querySelector('a[href="/"]').click()`);
  await until("the app's Businesses link", `!!document.querySelector('a[href="/business"]')`);
  await until("the link, not hidden by the skin", `getComputedStyle(document.querySelector('a[href="/business"]')).display !== "none"`);
  await js(`document.querySelector('a[href="/business"]').click()`);
  await until("the Business page again", text("Set up Saunders Wholesale"));

  await press("Set up Saunders Wholesale");
  await until("Saunders, off and dry", text("Saunders Wholesale · off · dry run"));
  await until("that the service itself is off here", text("IMPEX_BUSINESS_OS"));
  const saunders = () => ta.app.businessOs.registry.get("saunders")!;

  await tick("Switched on");
  await until("switched on", text("Saunders Wholesale · advisory · dry run"));
  assert.equal(saunders().enabled, true);

  await js(`document.querySelector('input[placeholder^="Never offer"]').value = "Never offer discounts above 10%"`);
  await press("Add rule");
  await until("the rule", text("B1"));
  assert.equal(ta.app.businessOs.constitution.active("saunders").length, 1);

  await js(`document.querySelector('input[data-field="dailyLimit"]').value = "40"`);
  await press("Save limit");
  await until("saved", `document.getElementById("msg").textContent === "Saved."`);
  assert.deepEqual([saunders().marketing.dailyLimit, saunders().marketing.templateCampaignId], [40, 4]);

  await js(`document.querySelector("textarea").value = "Orders ship within 3 business days."`);
  await press("Save facts");
  await until("saved", `document.getElementById("msg").textContent === "Saved."`);
  assert.deepEqual(saunders().knowledge.facts, ["Orders ship within 3 business days."]);

  await js(`(() => { const dt = new DataTransfer(); dt.items.add(new File(["Date,Phone,Email,Name\\n2026-11-01,,page@inn.example.com,P\\n"], "signups.csv", { type: "text/csv" }));
    const f = document.querySelector('input[type=file]'); f.files = dt.files; f.dispatchEvent(new Event("change")); })()`);
  await until("imported", `document.getElementById("msg").textContent === "Imported."`);
  assert.ok(ta.app.businessOs.open("saunders").crm.find({ email: "page@inn.example.com" }));

  await js(`document.querySelector('input[type=password]').value = "xkeysib-page-test-0000000000"`);
  await press("Save key");
  await until("the locked vault explained", text("Unlock the vault first"));

  await press("Stop everything");
  await until("stopped", text("STOPPED:"));
  assert.ok(ta.app.businessOs.stop.stopped("saunders"));
  await press("Resume everything");
  await until("resumed", text("Nothing is stopped globally."));
  assert.equal(ta.app.businessOs.stop.stopped("saunders"), undefined);

  assert.equal(await js<boolean>("document.documentElement.scrollWidth <= window.innerWidth"), true, "no sideways scrolling on a phone");
  assert.deepEqual(await js<string[]>("window.__errors"), []);
});

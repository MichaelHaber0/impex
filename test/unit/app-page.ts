// The IMPEX window in a real headless browser, for tests that use it the way Michael does: with the mouse and the keyboard,
// by the words on the page. Not a test file. (`src/http/ui-check.ts` is IMPEX's own check, which only opens the pages.)
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Cdp, findChrome } from "../../src/browser/internal.ts";
import { fencedPlan } from "../../src/shell/fence.ts";
import { childEnv } from "../../src/tools/builtin/pc.ts";

/** For a test's `skip`. */
export const noBrowser = findChrome() ? false : "no Chrome or Edge here";

export interface AppPage {
  /** The value of a JavaScript expression in the page. */
  run<T>(js: string): Promise<T>;
  /** Waits until the page shows these words, in capitals or not (a style may print a heading in capitals). */
  sees(text: string): Promise<void>;
  /** Clicks the button, tab or link with this label, where it is on the screen; fails when it is covered or not there. */
  press(label: string): Promise<void>;
  /** Clicks into the field with this label and types over what is there. */
  type(label: string, text: string): Promise<void>;
  /** The page's own words, as shown. */
  text(): Promise<string>;
  /** Errors the page threw or logged since it was opened. */
  errors(): Promise<string[]>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const RECORD_ERRORS = `window.__errors = [];
addEventListener("error", (e) => window.__errors.push(String(e.message || e.error)));
addEventListener("unhandledrejection", (e) => window.__errors.push(String((e.reason && e.reason.message) || e.reason)));`;
/** Where the mouse goes for the first one on screen with this label. */
const WHERE = (selector: string, label: string) => `(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => ((e.getAttribute("aria-label") || "").trim() === ${JSON.stringify(label)} || e.textContent.trim() === ${JSON.stringify(label)}) && e.checkVisibility() && !e.disabled);
  if (!el) return null;
  el.scrollIntoView({ block: "center", behavior: "instant" });
  const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, top = document.elementFromPoint(x, y);
  return { x, y, hit: Boolean(top) && (top === el || el.contains(top)) };
})()`;

/** Opens the window at `base` with its token; `headers` go with every request, as the desktop app adds its key; the browser is closed when the test ends. */
export async function openAppPage(t: { after(fn: () => unknown): void }, base: string, token: string, size = { width: 1280, height: 860 }, headers?: Record<string, string>): Promise<AppPage> {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "impex-app-page-"));
  const plan = fencedPlan(findChrome()!, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-gpu",
    `--window-size=${size.width},${size.height}`, ...(process.platform === "linux" ? ["--no-sandbox", "--disable-dev-shm-usage"] : []), "about:blank"], { write: [profile] });
  const child = spawn(plan.file, plan.args, { stdio: "ignore", windowsHide: true, env: childEnv() });
  let cdp: Cdp | undefined;
  t.after(async () => {
    cdp?.close();
    child.kill();
    await sleep(300);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* Chrome may still hold a file */ }
  });
  const until = async <T>(what: string, look: () => Promise<T | undefined | false | null | 0>, ms = 15_000): Promise<T> => {
    for (const end = Date.now() + ms; ; await sleep(80)) {
      const got = await look().catch(() => undefined);
      if (got) return got;
      if (Date.now() > end) throw new Error(`waited ${ms / 1000} s for ${what}`);
    }
  };
  const port = await until("the browser", async () => Number(fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]), 30_000); // a cold start on a busy runner
  const tab = await until("the browser's tab", async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json() as Array<{ type: string; webSocketDebuggerUrl?: string }>).find((x) => x.type === "page" && x.webSocketDebuggerUrl));
  cdp = await Cdp.open(tab.webSocketDebuggerUrl!);
  const send = cdp.send.bind(cdp);
  const run = async <T>(expression: string): Promise<T> => {
    const r = await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text ?? "script error");
    return r.result.value as T;
  };
  await send("Page.enable");
  if (headers) { await send("Network.enable"); await send("Network.setExtraHTTPHeaders", { headers }); }
  await send("Emulation.setDeviceMetricsOverride", { ...size, deviceScaleFactor: 1, mobile: size.width < 600 });
  await send("Page.addScriptToEvaluateOnNewDocument", { source: RECORD_ERRORS });
  await send("Page.navigate", { url: `${base}/?page=1#token=${token}` }, 45_000);
  await until("the window to start", () => run<boolean>(`document.readyState === "complete" && document.documentElement.dataset.appReady === "1"`), 30_000);

  const text = () => run<string>("document.body.innerText");
  const click = async (selector: string, label: string) => {
    const at = await until(`"${label}" on the page`, () => run<{ x: number; y: number; hit: boolean } | null>(WHERE(selector, label)).then((w) => w?.hit && w), 8000)
      .catch(async (e: Error) => { throw new Error(`${e.message}; the page says: ${(await text()).slice(0, 1500)}`); });
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, ...(type === "mouseMoved" ? {} : { button: "left", clickCount: 1 }) });
  };
  return {
    run, text,
    sees: (words) => until(`the words "${words}"`, async () => (await text()).toLowerCase().includes(words.toLowerCase())).then(() => undefined, async (e: Error) => { throw new Error(`${e.message}; the page says: ${(await text()).slice(0, 1500)}`); }),
    press: (label) => click("button, a, summary", label),
    async type(label, words) {
      await click("input, textarea", label);
      await run("document.activeElement.select()");
      await send("Input.insertText", { text: words });
    },
    errors: () => run<string[]>("window.__errors"),
  };
}

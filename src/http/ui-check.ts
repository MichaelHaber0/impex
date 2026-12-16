// The app checked the way Michael uses it (2026-11-26). Unit tests never load the page, so a change to the web app
// could pass every test and still leave a button that does nothing: on 2026-11-26 IMPEX wired a Connectors button,
// said "all tests passed" four times, and the button never opened anything. This opens the real page in a headless
// Chrome, clicks every button that opens a page (with the mouse, where Michael would click), and reports each one
// that opens nothing, is covered by something else, or throws an error. self_check and ui_check run it.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import { fencedPlan } from "../shell/fence.ts";
import { childEnv } from "../tools/builtin/pc.ts";
import path from "node:path";
import { Cdp, findChrome } from "../browser/internal.ts";

export interface UiCheckResult {
  ok: boolean;
  /** What is broken, in words; empty when ok. */
  problems: string[];
  /** The page buttons that were clicked and opened their page ("connections: Connectors"). */
  checked: string[];
  /** Set when there is no Chrome or Edge to check with: nothing was checked. */
  skipped?: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Runs before the page's own code: remembers every uncaught error and console.error.
const RECORD_ERRORS = `window.__uiErrors = [];
addEventListener("error", (e) => window.__uiErrors.push(String(e.message || e.error)));
addEventListener("unhandledrejection", (e) => window.__uiErrors.push(String((e.reason && e.reason.message) || e.reason)));
const ce = console.error.bind(console);
console.error = (...a) => { window.__uiErrors.push(a.map(String).join(" ")); ce(...a); };`;

// The buttons that open a page: on screen, not hidden, with where a mouse would click them.
const FIND_BUTTONS = `(() => {
  const out = [];
  document.querySelectorAll("[data-view]").forEach((el, i) => {
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    const shown = r.width > 0 && r.height > 0 && st.visibility !== "hidden" && st.display !== "none" && r.bottom > 0 && r.top < innerHeight;
    out.push({ i, view: el.dataset.view, label: (el.getAttribute("aria-label") || el.textContent || "").trim().replace(/\\s+/g, " ").slice(0, 40), shown, x: r.left + r.width / 2, y: r.top + r.height / 2 });
  });
  return out;
})()`;

const HIT = (i: number, x: number, y: number) => `(() => {
  const el = document.querySelectorAll("[data-view]")[${i}];
  const top = document.elementFromPoint(${x}, ${y});
  return !!top && (top === el || el.contains(top));
})()`;

const VIEW_STATE = (view: string) => `(() => {
  const v = document.getElementById("view-${view}");
  if (!v) return { exists: false };
  const r = v.getBoundingClientRect();
  const text = (v.innerText || "").trim();
  return { exists: true, on: v.classList.contains("is-on"), shown: r.width > 0 && r.height > 0 && getComputedStyle(v).display !== "none",
    text: text.length, controls: v.querySelectorAll("button, input, select, textarea, a[href]").length, dead: /IMPEX is not answering/.test(text) };
})()`;

async function evaluate<T>(cdp: Cdp, expression: string): Promise<T> {
  const r = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text ?? "script error");
  return r.result.value as T;
}

async function click(cdp: Cdp, x: number, y: number): Promise<void> {
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}

/**
 * Opens `base` (the app's address, served by IMPEX's own server) with `token`, and checks every page button at a
 * PC window size. Needs Chrome or Edge; without one the result is skipped, not ok.
 */
export async function checkUi(base: string, token: string, o: { chrome?: string; width?: number; height?: number; timeoutMs?: number } = {}): Promise<UiCheckResult> {
  const exe = o.chrome ?? findChrome();
  if (!exe) return { ok: false, problems: [], checked: [], skipped: "No Chrome or Edge on this computer to check the app with." };
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "impex-ui-check-"));
  const plan = fencedPlan(exe, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check",
    "--disable-extensions", "--disable-gpu", `--window-size=${o.width ?? 1280},${o.height ?? 860}`,
    // Linux containers and servers often lack Chrome's sandbox helper (and root never has it): the fence confines it.
    ...(process.platform === "linux" ? ["--no-sandbox", "--disable-dev-shm-usage"] : []), "about:blank"], { write: [profile] }); // Chrome's profile lock is a link
  const child = spawn(plan.file, plan.args, { stdio: "ignore", windowsHide: true, env: childEnv() }); // no IMPEX keys in Chrome
  const problems: string[] = [];
  const checked: string[] = [];
  let cdp: Cdp | undefined;
  try {
    // Chrome writes the port it chose into the profile. A cold start on a busy machine can take well over 12 s (seen on
    // GitHub's runners, 2026-12-03, Linux and Windows), so wait up to 30 s unless Chrome has already exited.
    let port = 0;
    for (let i = 0; i < 200 && !port; i++) {
      await sleep(150);
      try { port = Number(fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]); } catch { /* not yet */ }
      if (!port && child.exitCode !== null) break; // gone without a port: no point waiting
    }
    if (!port) throw new Error(child.exitCode === null ? "the headless browser did not start within 30 seconds" : `the headless browser exited while starting (code ${child.exitCode})`);
    const list = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { type: string; webSocketDebuggerUrl?: string }[];
    const page = list.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
    if (!page) throw new Error("the headless browser has no tab");
    cdp = await Cdp.open(page.webSocketDebuggerUrl!);
    await cdp.send("Page.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: o.width ?? 1280, height: o.height ?? 860, deviceScaleFactor: 1, mobile: false });
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: RECORD_ERRORS });

    // E-170 (2026-12-09): each load is a new document (a changed query; the same address with only a new #hash would
    // stay on the old page), and nothing is clicked until the app's own last line has run (`appReady`). Before, the
    // wait gave up after 6 s and clicked anyway: on a cold Windows runner app.js had not run yet, so every button
    // "did nothing" (CI, 2026-12-03 and 2026-12-05). A slow start is waited for; one that never ends is its own problem.
    let loads = 0;
    const load = async (): Promise<boolean> => {
      await cdp!.send("Page.navigate", { url: `${base}/?ui-check=${++loads}#token=${token}` }, 45_000);
      const until = Date.now() + (o.timeoutMs ?? 30_000);
      while (Date.now() < until) {
        await sleep(100);
        const ready = await evaluate<boolean>(cdp!, `document.readyState === "complete" && document.documentElement.dataset.appReady === "1"`).catch(() => false);
        if (ready) { await sleep(300); return true; } // the app's first fetches
      }
      const errors = await evaluate<string[]>(cdp!, "window.__uiErrors || []").catch(() => [] as string[]);
      problems.push(`the app did not finish starting within ${Math.round((o.timeoutMs ?? 30_000) / 1000)} s (its script never reached its last line)` +
        (errors.length ? `; the page reported: ${[...new Set(errors)].slice(0, 3).map((e) => e.slice(0, 200)).join(" | ")}` : ""));
      return false;
    };
    if (!(await load())) return { ok: false, problems, checked }; // nothing to click (finally still closes Chrome)
    const buttons = await evaluate<{ i: number; view: string; label: string; shown: boolean; x: number; y: number }[]>(cdp, FIND_BUTTONS);
    const shown = buttons.filter((b) => b.shown && b.view !== "chat");
    if (!shown.length) problems.push("no button that opens a page is on screen");
    for (const b of shown) {
      if (!(await load())) break; // each from a fresh start, so one broken page cannot hide or cause another's failure
      const name = `the "${b.label || b.view}" button`;
      if (!(await evaluate<boolean>(cdp, HIT(b.i, b.x, b.y)))) { problems.push(`${name} is covered by something else: a click does not reach it`); continue; }
      await click(cdp, b.x, b.y);
      let s: { exists: boolean; on?: boolean; shown?: boolean; text?: number; controls?: number; dead?: boolean } = { exists: false };
      for (let i = 0; i < 30; i++) {
        await sleep(100);
        s = await evaluate(cdp, VIEW_STATE(b.view));
        if (s.exists && s.on && s.shown && (s.text ?? 0) > 20) break;
      }
      if (!s.exists) problems.push(`${name} opens "${b.view}", but the page has no view-${b.view}`);
      else if (!s.on || !s.shown) problems.push(`${name}: clicking it does nothing (the ${b.view} page does not open)`);
      else if (s.dead) problems.push(`${name} opens a page that says IMPEX is not answering`);
      else if ((s.text ?? 0) <= 20) problems.push(`${name} opens an empty ${b.view} page`);
      else checked.push(`${b.view}: ${b.label}`);
    }
    const errors = await evaluate<string[]>(cdp, "window.__uiErrors || []");
    for (const e of [...new Set(errors)].slice(0, 8)) problems.push(`the page reported an error: ${e.slice(0, 300)}`);
  } catch (e) {
    problems.push(`the check could not run: ${(e as Error).message}`);
  } finally {
    cdp?.close();
    child.kill();
    await sleep(300);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* Chrome may still hold a file */ }
  }
  return { ok: problems.length === 0, problems, checked };
}

/** The result in words, for a tool or a test failure. */
export function uiReport(r: UiCheckResult): string {
  if (r.skipped) return `SKIPPED: ${r.skipped}`;
  if (r.ok) return `PASSED: the app loads with no errors and every page button opens its page (${r.checked.join("; ")}).`;
  return `FAILED: ${r.problems.length} problem(s) in the app:\n- ${r.problems.join("\n- ")}${r.checked.length ? `\nWorking: ${r.checked.join("; ")}` : ""}`;
}

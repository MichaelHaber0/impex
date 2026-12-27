import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Cdp, findChrome } from "../../src/browser/internal.ts";

/** The app open in a headless Chrome: `until` waits for a line of page code to give something, and returns it. */
export async function openApp(t: { after: (fn: () => void | Promise<void>) => void }, address: string): Promise<{ until: <T>(code: string, what: string) => Promise<T>; picture: () => Promise<Buffer> }> {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "impex-web-ui-"));
  const chrome = spawn(findChrome()!, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--disable-gpu", "--window-size=1280,860",
    ...(process.platform === "linux" ? ["--no-sandbox", "--disable-dev-shm-usage"] : []), address], { stdio: "ignore", windowsHide: true });
  let cdp: Cdp | undefined;
  t.after(async () => {
    cdp?.close();
    const gone = new Promise((r) => chrome.once("exit", r));
    chrome.kill();
    await gone;
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* Chrome may still hold a file */ }
  });
  const until = async <T>(code: string, what: string): Promise<T> => {
    for (const end = Date.now() + 60_000; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) {
      try {
        if (!cdp) {
          const port = fs.readFileSync(path.join(profile, "DevToolsActivePort"), "utf8").split("\n")[0];
          const tabs = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { type: string; webSocketDebuggerUrl: string }[];
          cdp = await Cdp.open(tabs.find((x) => x.type === "page")!.webSocketDebuggerUrl);
        }
        const r = await cdp.send("Runtime.evaluate", { expression: code, returnByValue: true });
        if (r.result?.value) return r.result.value as T;
      } catch { /* still starting */ }
    }
    throw new Error(`not seen within 60 s: ${what}`);
  };
  return { until, picture: async () => Buffer.from((await cdp!.send("Page.captureScreenshot", { format: "png" })).data as string, "base64") };
}

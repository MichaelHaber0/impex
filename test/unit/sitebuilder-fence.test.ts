// The test browser's fence (E-1401, second round, an independent reviewer, 2026-12-23): requests of the page went through a filter,
// but a WebSocket, a worker, a prerendered page and WebRTC do not pass there and reached other programs on this computer and an
// outside address by number. Everything but the preview now goes to a proxy that does not exist. Real headless Chrome, no internet.
import { test } from "node:test";
import assert from "node:assert/strict";
import dgram from "node:dgram";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { SiteBrowser } from "../../src/sitebuilder/runner.ts";
import { startPreview } from "../../src/sitebuilder/serve.ts";

const noBrowser = SiteBrowser.available().ok ? false : "no Chrome on this computer";

test("E-1401: a page under test reaches the preview and nothing else, by whatever way it tries", { skip: noBrowser, timeout: 120_000 }, async () => {
  const hits: string[] = [], socks = new Set<net.Socket>();
  // Another program on this computer, and an address by number that the browser does not know as "this computer".
  const other = net.createServer((c) => { socks.add(c); hits.push("a connection to another port"); c.on("error", () => {}); c.on("data", (d) => hits.push(d.toString("latin1").split("\r\n")[0]!.slice(0, 80))); });
  await new Promise<void>((r) => other.listen(0, "127.0.0.1", r));
  const udp = dgram.createSocket("udp4"), outside = await new Promise<boolean>((r) => { udp.once("error", () => r(false)); udp.bind(0, "127.0.0.2", () => r(true)); });
  udp.on("message", () => hits.push("udp to an outside address"));
  const port = (other.address() as net.AddressInfo).port, to = `127.0.0.1:${port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "site-fence-"));
  const page = (body: string) => `<!doctype html><html lang="en"><meta charset="utf-8"><title>Fence</title><body><h1>Fence</h1>${body}</body></html>`;
  fs.writeFileSync(path.join(dir, "index.html"), page(`<p id="own">waiting</p><iframe src="http://${to}/frame" title="x"></iframe><link rel="prerender" href="http://${to}/prerender"><link rel="preconnect" href="http://${to}/"><script type="speculationrules">{"prerender":[{"source":"list","urls":["http://${to}/speculation"]}]}</script><script src="page.js"></script>`));
  fs.writeFileSync(path.join(dir, "data.json"), `{"ok":"the site's own file"}`);
  const reach = (from: string) => `fetch("http://${to}/${from}?d=secret", { mode: "no-cors" }).catch(() => {}); try { new WebSocket("ws://${to}/${from}-ws?d=secret"); } catch (e) {}`;
  fs.writeFileSync(path.join(dir, "worker.js"), `${reach("worker")} fetch("data.json").then((r) => r.json()).then((d) => postMessage(d.ok), (e) => postMessage(String(e)));`);
  fs.writeFileSync(path.join(dir, "shared.js"), reach("shared"));
  fs.writeFileSync(path.join(dir, "service.js"), `self.addEventListener("install", (e) => { ${reach("service")} });`);
  fs.writeFileSync(path.join(dir, "page.js"), `${reach("page")}
new Worker("worker.js").onmessage = (e) => { document.getElementById("own").textContent = e.data; };
new SharedWorker("shared.js");
navigator.serviceWorker.register("service.js").catch(() => {});
${outside ? `const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:127.0.0.2:${(udp.address() as net.AddressInfo).port}" }] }); pc.createDataChannel("d"); pc.createOffer().then((o) => pc.setLocalDescription(o));` : ""}`);
  const preview = await startPreview(dir), browser = await SiteBrowser.launch({ ports: [preview.port] });
  try {
    const p = await browser.newPage({ isolated: true });
    await p.navigate(`${preview.url}/`, { timeoutMs: 15_000 });
    const until = Date.now() + 10_000;
    let own = "waiting";
    while (own === "waiting" && Date.now() < until) { await new Promise((r) => setTimeout(r, 200)); own = await p.evaluate<string>("document.getElementById('own').textContent"); }
    await new Promise((r) => setTimeout(r, 2_500));
    assert.equal(own, "the site's own file", "a worker of the site still reads the site's files");
    assert.deepEqual([...new Set(hits)], [], "nothing left the preview");
    assert.ok(p.capture.external.includes(to) && p.capture.fenced.some((f) => f.type === "WebSocket" && f.url.startsWith(to)), "what this browser refuses is untested, not an error of the page");
    assert.deepEqual(p.capture.errors.filter((e) => /WebSocket|PROXY/.test(e)), []);
    await p.closeAndWait();
  } finally {
    await browser.close();
    await preview.close();
    for (const s of socks) s.destroy();
    other.close();
    if (outside) udp.close();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
});

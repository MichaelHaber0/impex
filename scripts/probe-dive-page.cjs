// The page of scripts/probe-dive-test.ts: a made-up test in a hidden window of its own (Electron, offscreen). It takes no real mouse or key
// and opens no address. Asked over standard input, one JSON line each.
const { app, BrowserWindow } = require("electron");
const os = require("node:os"), path = require("node:path");
app.setPath("userData", process.argv.at(-1).startsWith("--data=") ? process.argv.at(-1).slice(7) : path.join(os.tmpdir(), "impex-dive-probe"));
app.disableHardwareAcceleration();
app.commandLine.appendSwitch("force-device-scale-factor", "1");
const W = 1920, H = 1040;
const answer = (id, value) => process.stdout.write(`\n@@${JSON.stringify({ id, value })}\n`);
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: W, height: H, useContentSize: true, webPreferences: { offscreen: true, sandbox: true, contextIsolation: true } });
  win.webContents.session.webRequest.onBeforeRequest((d, go) => go({ cancel: !d.url.startsWith("data:") }));
  win.webContents.setFrameRate(10);
  let html = "";
  const page = (code) => win.webContents.executeJavaScript(code);
  const ops = {
    load: async (m) => { html = m.html; await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`); await new Promise((r) => setTimeout(r, 500)); },
    shot: async () => { const p = await win.webContents.capturePage(); return p.resize({ width: 1600 }).toJPEG(74).toString("base64"); },
    click: async (m) => { for (const type of ["mouseDown", "mouseUp"]) win.webContents.sendInputEvent({ type, x: m.x, y: m.y, button: "left", clickCount: 1 }); await new Promise((r) => setTimeout(r, 120)); },
    text: async (m) => { await win.webContents.insertText(m.text); },
    scroll: async (m) => { await page(`scrollBy(0, ${Number(m.by)})`); await new Promise((r) => setTimeout(r, 120)); },
    at: (m) => page(`(() => { let e = document.elementFromPoint(${Number(m.x)}, ${Number(m.y)}); e = e && (e.closest("label")?.querySelector("input") ?? e.closest("input,button") ?? e); return e ? { tag: e.tagName, type: e.type ?? "", name: (e.closest("label")?.innerText ?? e.getAttribute("aria-label") ?? e.innerText ?? "").slice(0, 80) } : null; })()`),
    list: () => page(`[...document.querySelectorAll("input,button")].map((e) => { const r = e.getBoundingClientRect(); return { type: e.type === "radio" ? "RadioButton" : e.tagName === "BUTTON" ? "Button" : "Edit", name: (e.closest("label")?.innerText ?? e.getAttribute("aria-label") ?? e.innerText ?? "").trim(), x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), on: true, ...(e.tagName === "BUTTON" ? {} : { set: e.type === "radio" ? e.checked : e.value.trim() !== "" }) }; }).filter((e) => e.y >= 0 && e.y < innerHeight)`),
    state: () => page(`({ sent: document.title.includes("handed in"), top: Math.round(scrollY), answers: [...document.querySelectorAll("fieldset")].map((f) => f.querySelector("input:checked")?.value ?? f.querySelector("input:not([type=radio])")?.value ?? null) })`),
  };
  let rest = "";
  process.stdin.on("data", (d) => { rest += d; for (let i; (i = rest.indexOf("\n")) >= 0;) { const line = rest.slice(0, i); rest = rest.slice(i + 1); if (!line.trim()) continue; const m = JSON.parse(line); Promise.resolve(ops[m.op](m)).then((v) => answer(m.id, v ?? null), (e) => answer(m.id, { error: String(e) })); } });
  process.stdin.on("end", () => app.quit());
  answer(0, "ready");
});

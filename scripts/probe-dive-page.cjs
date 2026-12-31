// The page of scripts/probe-dive-test.ts: a made-up test in a hidden window of its own (Electron, offscreen). It takes no real mouse or key
// and opens no address. Asked over Node's own channel: a windowed program on Windows has no standard input.
const { app, BrowserWindow } = require("electron");
const os = require("node:os"), path = require("node:path");
app.setPath("userData", process.argv.at(-1).startsWith("--data=") ? process.argv.at(-1).slice(7) : path.join(os.tmpdir(), "impex-dive-probe"));
app.disableHardwareAcceleration();
app.commandLine.appendSwitch("force-device-scale-factor", "1");
const W = 1920, H = 1040;
const answer = (id, value) => process.send({ id, value });
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: W, height: H, useContentSize: true, webPreferences: { offscreen: true, sandbox: true, contextIsolation: true } });
  const open = process.argv.includes("--open"); // a real address was asked for (--url of the probe): only then anything is fetched
  win.webContents.session.webRequest.onBeforeRequest((d, go) => go({ cancel: !open && !d.url.startsWith("data:") }));
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.setFrameRate(10);
  let html = "";
  const page = (code) => win.webContents.executeJavaScript(code);
  const ops = {
    load: async (m) => { if (m.url) { await win.loadURL(m.url); await new Promise((r) => setTimeout(r, 3000)); return win.webContents.getTitle(); } html = m.html; await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`); await new Promise((r) => setTimeout(r, 500)); },
    shot: async () => { const p = await win.webContents.capturePage(); return p.resize({ width: 1600 }).toJPEG(74).toString("base64"); },
    grey: async (m) => { const b = (await win.webContents.capturePage()).resize({ width: m.cols, height: m.rows }).toBitmap({ scaleFactor: 1 }), d = []; for (let i = 0; i + 3 < b.length; i += 4) d.push(Math.round((b[i] + b[i + 1] + b[i + 2]) / 3)); return d; },
    click: async (m) => { for (const type of ["mouseDown", "mouseUp"]) win.webContents.sendInputEvent({ type, x: m.x, y: m.y, button: "left", clickCount: 1 }); await new Promise((r) => setTimeout(r, 120)); },
    title: () => win.webContents.getTitle(),
    key: async (m) => { for (const type of m.modifiers?.length || m.key.length > 1 && m.key !== "Return" ? ["keyDown", "keyUp"] : ["keyDown", "char", "keyUp"]) win.webContents.sendInputEvent({ type, keyCode: m.key, modifiers: m.modifiers ?? [] }); await new Promise((r) => setTimeout(r, 120)); },
    all: () => page(`document.activeElement.select?.()`),
    value: () => page(`document.activeElement.value ?? ""`),
    text: async (m) => { await win.webContents.insertText(m.text); },
    scroll: async (m) => { await page(`scrollBy(0, ${Number(m.by)})`); await new Promise((r) => setTimeout(r, 120)); },
    at: (m) => page(`(() => { let e = document.elementFromPoint(${Number(m.x)}, ${Number(m.y)}); e = e && (e.closest("label")?.querySelector("input") ?? e.closest("label")?.control ?? e.closest("input,textarea,button") ?? e); const press = e && e.tagName === "INPUT" && /^(?:button|submit|reset|image)$/.test(e.type); return e ? { tag: press ? "BUTTON" : e.tagName, type: e.type ?? "", name: (press ? e.value || e.alt || e.getAttribute("aria-label") || "" : e.closest("label")?.innerText ?? e.labels?.[0]?.innerText ?? e.getAttribute("aria-label") ?? e.innerText ?? "").slice(0, 80) } : null; })()`),
    list: () => page(`[...document.querySelectorAll("input:not([type=hidden]),textarea,button")].map((e, i) => { const r = e.getBoundingClientRect(), press = e.tagName === "BUTTON" || (e.tagName === "INPUT" && /^(?:button|submit|reset|image)$/.test(e.type)); return { ...(press ? {} : { id: String(i) }), type: e.type === "radio" ? "RadioButton" : e.type === "checkbox" ? "CheckBox" : press ? "Button" : "Edit", name: (e.tagName === "INPUT" && press ? e.value || e.alt || e.getAttribute("aria-label") || "" : e.closest("label")?.innerText ?? e.labels?.[0]?.innerText ?? e.getAttribute("aria-label") ?? e.innerText ?? e.value ?? "").trim(), x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), w: Math.round(r.width), h: Math.round(r.height), on: true, ...(press ? {} : { set: e.type === "radio" || e.type === "checkbox" ? e.checked : e.value.trim() !== "" }), ...(e.type === "radio" ? ((all) => ({ pos: all.indexOf(e) + 1, size: all.length }))([...document.querySelectorAll("input[type=radio]")].filter((o) => o.name === e.name)) : {}) }; }).filter((e) => e.w > 0 && e.y > 0 && e.y < innerHeight)`),
    // The plain words, as Windows lists them: one element for each piece of text.
    words: () => page(`(() => { const out = [], w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); for (let n; (n = w.nextNode());) { const t = n.textContent.trim(); if (!t || /^(?:SCRIPT|STYLE)$/.test(n.parentElement.tagName)) continue; const g = document.createRange(); g.selectNodeContents(n); const r = g.getBoundingClientRect(), y = Math.round(r.y + r.height / 2); if (r.width && y > 0 && y < innerHeight) out.push({ type: "Text", name: t.slice(0, 300), x: Math.round(r.x + r.width / 2), y, w: Math.round(r.width), h: Math.round(r.height), on: true }); } return out; })()`),
    // A real page: the groups of radio buttons that can be seen, what is chosen in each, and which choice the page itself marks as right.
    groups: () => page(`(() => { const g = new Map(); for (const e of document.querySelectorAll("input[type=radio]")) { if (!e.offsetWidth) continue; const o = g.get(e.name) ?? { chosen: null, right: null, q: (() => { let b = e.parentElement; while (b && b.querySelectorAll("input[type=radio][name=" + JSON.stringify(e.name) + "]").length < 2) b = b.parentElement; const own = (b?.innerText ?? "").length; for (let k = 0; k < 3 && b?.parentElement && (b.innerText ?? "").length < own + 4 && b.parentElement.querySelectorAll("input[type=radio]").length === b.querySelectorAll("input[type=radio]").length; k++) b = b.parentElement; return (b?.innerText ?? "").replace(/\\s+/g, " ").trim().slice(0, 260); })() }; const t = (e.labels?.[0]?.innerText ?? e.value).trim(); if (e.checked) o.chosen = t; if (e.getAttribute("aria-correct") === "true") o.right = t; g.set(e.name, o); } return { top: Math.round(scrollY), height: document.documentElement.scrollHeight, groups: [...g.values()] }; })()`),
    state: () => page(`({ sent: document.title.includes("handed in"), top: Math.round(scrollY), answers: [...document.querySelectorAll("fieldset")].map((f) => f.querySelector("input[type=checkbox]") ? [...f.querySelectorAll("input:checked")].map((e) => e.value).join("|") || null : f.querySelector("input:checked")?.value ?? f.querySelector("input:not([type=radio]),textarea")?.value ?? null) })`),
  };
  process.on("message", (m) => void Promise.resolve(ops[m.op](m)).then((v) => answer(m.id, v ?? null), (e) => answer(m.id, { error: String(e) })));
  process.on("disconnect", () => app.quit());
  answer(0, "ready");
});

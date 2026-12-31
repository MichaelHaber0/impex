// The download page (E-2950): the visitor's own system first, every download still there, and the picture of the app
// served by the real site under its own content rules. The browser part runs in a real headless Chrome.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { findChrome } from "../../src/browser/internal.ts";
import { world } from "./account-world.ts";
import { openApp } from "./open-app.ts";

const WEB = path.join(import.meta.dirname, "../../src/public/web");
const FEED = "https://github.com/MichaelHaber0/impex/releases/latest/download/";
const FILES = ["IMPEX-Setup.exe", "IMPEX-Mac.dmg", "IMPEX-Mac-Intel.dmg", "IMPEX-Linux.deb", "IMPEX-Linux-arm64.deb", "IMPEX-Linux.tar.gz"];
const page = fs.readFileSync(path.join(WEB, "messages-landing.html"), "utf8");
const script = fs.readFileSync(path.join(WEB, "messages-landing.js"), "utf8");

test("E-2950: which download fits is told from what the browser says, and a phone gets none", () => {
  const source = script.match(/function systemOf\(ua, touchPoints, mobile\) \{[\s\S]*?\n  \}/)?.[0];
  assert.ok(source, "the function is in the page's script");
  const systemOf = vm.runInNewContext(`(${source})`) as (ua: string, touch: number, mobile: boolean) => string;
  const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15";
  assert.equal(systemOf("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36", 0, false), "windows");
  assert.equal(systemOf(mac, 0, false), "mac");
  assert.equal(systemOf(mac, 5, false), "phone", "an iPad calls itself a Mac; its touch screen gives it away");
  assert.equal(systemOf("Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0", 0, false), "linux");
  assert.equal(systemOf("Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1", 5, false), "phone");
  assert.equal(systemOf("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36", 5, true), "phone", "Android says Linux too");
  assert.equal(systemOf("Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36", 0, false), "", "a Chromebook: no guess");
  assert.equal(systemOf("", 0, false), "");
});

test("E-2950: without its script the page still offers every download, each with its help, and says what IMPEX is", () => {
  const order = [...page.matchAll(/<div class="get" data-os="(\w+)">/g)].map((m) => m[1]);
  assert.deepEqual(order, ["windows", "mac", "linux"]);
  for (const f of FILES) assert.ok(page.includes(`href="${FEED}${f}"`), f);
  assert.doesNotMatch(page.slice(page.indexOf('id="download"'), page.indexOf('class="scene"')).replace(/<p class="fine phone-note"[^>]*hidden>/, ""), /\shidden[\s>]/, "nothing of the downloads waits for the script");
  assert.match(page, /More info<\/b>, then <b>Run anyway/);
  assert.match(page, /Open Anyway/);
  assert.match(page, /<meta name="description" content="IMPEX is a free AI assistant for your computer\./);
  assert.match(page, /<img src="\/app-window\.jpg" alt="[^"]{40,}" width="1680" height="1200"/, "the picture says what it shows and keeps its room while it loads");
  assert.ok(fs.statSync(path.join(WEB, "app-window.jpg")).size < 200_000, "a picture a slow connection can carry");
  // What the page promises is what the app does: the claims are checked against the code where a word could drift.
  assert.match(page, /Before IMPEX sends, deletes or pays, it asks you first\./);
  assert.match(fs.readFileSync(path.join(WEB, "../../config/registry.ts"), "utf8"), /name: "IMPEX_AUTONOMY"[^\n]*default: "ask"/);
});

const os = { win32: "windows", darwin: "mac", linux: "linux" }[process.platform as string];
test("E-2950: the visitor's own system stands first and filled, the others fold away below it, and the picture loads", { skip: !findChrome() ? "no Chrome or Edge here" : !os ? "no download for this system" : false, timeout: 120_000 }, async (t) => {
  const site = await world(t);
  const base = `http://127.0.0.1:${site.port}`;
  const picture = await fetch(`${base}/app-window.jpg`);
  assert.deepEqual([picture.status, picture.headers.get("content-type")], [200, "image/jpeg"]);
  const tab = await openApp(t, `${base}/messages-landing`);
  const seen = await tab.until<{ first: string; main: string; filled: boolean; folded: string[]; open: boolean; label: string; links: string[]; note: boolean }>(`(() => {
    const yours = document.querySelector("#download .get.is-yours"), others = document.querySelector("#download details.others");
    if (!yours || !others) return null;
    const colour = getComputedStyle(yours.querySelector(".download-button")).backgroundColor;
    return { first: document.querySelector("#download .get").dataset.os, main: yours.querySelector(".download-button").href, filled: colour !== "rgba(0, 0, 0, 0)",
      folded: [...others.querySelectorAll(".get")].map((g) => g.dataset.os), open: others.open, label: others.querySelector("summary").textContent,
      links: [...document.querySelectorAll("#download a")].map((a) => a.href), note: !document.getElementById("phone-note").hidden };
  })()`, "the page sorted for this system");
  assert.equal(seen.first, os);
  assert.ok(seen.filled, "the main button is filled");
  assert.deepEqual(seen.folded, ["windows", "mac", "linux"].filter((s) => s !== os));
  assert.equal(seen.open, false);
  assert.match(seen.label, /^Other systems: /);
  assert.equal(seen.note, false, "a computer is not told to find a computer");
  assert.deepEqual([...seen.links].sort(), FILES.map((f) => FEED + f).sort(), "every download is still a link on the page");
  assert.match(seen.main, { windows: /IMPEX-Setup\.exe$/, mac: /IMPEX-Mac(-Intel)?\.dmg$/, linux: /IMPEX-Linux(-arm64)?\.deb$/ }[os!]!);
  // The picture is fetched only when it comes near (loading="lazy"); the site's own content rules must let it through.
  const width = await tab.until<number>(`(() => { const img = document.querySelector(".window img"); img.scrollIntoView(); return img.complete && img.naturalWidth; })()`, "the picture of the app");
  assert.equal(width, 1680);
  // The folded part opens by the keyboard's own means (a details element), and the other downloads are then on show.
  const shown = await tab.until<number>(`(() => { const d = document.querySelector("#download details.others"); d.open = true; return d.querySelector(".download-button").getBoundingClientRect().height; })()`, "the other systems");
  assert.ok(shown > 20);
});

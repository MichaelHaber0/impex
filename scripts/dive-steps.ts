// The steps of `npm run check:window` for IMPEX Dive (ADR-0393): the real bar and glass pane in the real desktop window, a real IMPEX,
// and a pretend Google Live API on this computer (fake-live.ts) that answers from a script. On Windows the real helper moves the real
// mouse in a real Notepad. Nothing here asks a model or leaves the computer.
import { spawn } from "node:child_process";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { FakeLive, LiveTalk } from "./fake-live.ts";

export interface Harness {
  ask(code: string): Promise<unknown>;
  until(what: string, seconds: number, ok: () => Promise<boolean> | boolean): Promise<number>;
  expect(ok: boolean, what: string): void;
  tray(label: string): Promise<unknown>;
  kill(): number;
  data: string;
  live: FakeLive;
  /** Where pictures of the bar and the pane are kept, when wanted. */
  shots?: string | undefined;
}
type Step = [string, () => Promise<string>];
const WINDOWS = process.platform === "win32", MAC = process.platform === "darwin";
/** Ctrl + Alt + H as from a keyboard. False: this machine has no way to do that. */
function pressHideKeys(): boolean {
  const r = WINDOWS
    ? spawnSync("powershell.exe", ["-NoProfile", "-Command", `Add-Type -Namespace K -Name I -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);'; 17,18,72 | % { [K.I]::keybd_event($_, 0, 0, [UIntPtr]::Zero) }; Start-Sleep -Milliseconds 60; 72,18,17 | % { [K.I]::keybd_event($_, 0, 2, [UIntPtr]::Zero) }`])
    : spawnSync("python3", ["-c", `import ctypes as c, time
x = c.CDLL("libX11.so.6"); t = c.CDLL("libXtst.so.6"); x.XOpenDisplay.restype = c.c_void_p; d = c.c_void_p(x.XOpenDisplay(None))
codes = [x.XKeysymToKeycode(d, c.c_ulong(k)) for k in (0xffe3, 0xffe9, 0x68)]
for k in codes: t.XTestFakeKeyEvent(d, k, 1, 0)
x.XFlush(d); time.sleep(0.06)
for k in codes[::-1]: t.XTestFakeKeyEvent(d, k, 0, 0)
x.XSync(d, 0)`]);
  return r.status === 0;
}
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** What the pretend model does: it sets up, and answers a typed wish with the script for it. */
export const scripts = new Map<string, (talk: LiveTalk) => void>();
export function answerLive(m: Record<string, any>, talk: LiveTalk): void {
  if (m.setup) return talk.say({ setupComplete: {} });
  const text = m.realtimeInput?.text as string | undefined;
  if (text) scripts.get(text.replace(/\n\((?:No picture goes with this\.|Seen on the screen meanwhile)[^]*$/, ""))?.(talk); // what was seen goes along with their words, and on a slow computer it may not know for a moment whether passwords can be seen
}

export function diveSteps(h: Harness): Step[] {
  const page = (name: "bar" | "glass") => `electron.BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith("/dive/${name}.html"))`;
  /** Runs code in one of Dive's two pages, as if the user did it. */
  const inside = (name: "bar" | "glass", code: string) => h.ask(`const w = ${page(name)}; return w && !w.webContents.isLoading() ? w.webContents.executeJavaScript(${JSON.stringify(`(() => { ${code} })()`)}, true) : undefined;`);
  const state = () => inside("bar", "return document.body.dataset.state;");
  const shot = async (name: string) => {
    if (!h.shots) return;
    fs.mkdirSync(h.shots, { recursive: true });
    for (const which of ["bar", "glass"] as const) {
      const png = await h.ask(`const w = ${page(which)}; return w ? (await w.webContents.capturePage()).toPNG().toString("base64") : "";`.replace(/^/, "return (async () => { ").concat(" })();")) as string;
      if (png) fs.writeFileSync(path.join(h.shots, `${name}-${which}.png`), Buffer.from(png, "base64"));
    }
  };
  const type = (text: string) => inside("bar", `const t = document.getElementById("text"); t.value = ${JSON.stringify(text)}; document.getElementById("pill").requestSubmit(); return 1;`);
  const talk = () => h.live.talks.at(-1)!;
  const answered = (n: number) => talk().got.filter((m) => m.toolResponse).length >= n;
  const answers = () => h.live.talks.flatMap((t) => t.got).filter((m) => m.toolResponse).map((m) => JSON.stringify(m.toolResponse.functionResponses[0].response));
  /** A wish the pretend model answers with one tool call; what IMPEX answered it. */
  const call = async (wish: string, name: string, args: object, meanwhile?: () => Promise<unknown>): Promise<string> => {
    const before = answers().length;
    scripts.set(wish, (t) => t.say({ toolCall: { functionCalls: [{ id: `c${before}`, name, args }] } }));
    await type(wish);
    if (meanwhile) await meanwhile();
    await h.until(`an answer to "${wish}"`, 60, () => answers().length > before).catch(async (e: Error) => {
      const now = await inside("bar", 'return JSON.stringify({ state: document.body.dataset.state, bar: document.body.innerText.slice(0, 400), eye: document.getElementById("eye").dataset.eye, film: Boolean(film.srcObject), filmedAt, now: Date.now(), wanted, unsent, writes, happened });').catch(String);
      await shot("9-no-answer").catch(() => {});
      throw new Error(`${e.message} The bar: ${now}\nThe last words it got: ${JSON.stringify(h.live.talks.flatMap((t) => t.got).map((m) => m.realtimeInput?.text).filter(Boolean).slice(-4))}`);
    });
    return answers().at(-1)!;
  };

  /** On a test display without a compositor the glass pane is black, not clear: away with it while the screen itself is looked at. */
  const pane = async (on: boolean) => { if (process.platform === "linux") await h.ask(`${page("glass")}?.${on ? "showInactive" : "hide"}(); return 1;`); };

  return [
    ["Dive opens from the tray and asks who may look, before anything is sent", async () => {
      await h.tray("Open Dive");
      await h.until("the bar is there", 30, async () => Boolean(await inside("bar", 'return document.getElementById("choose")?.hidden === false;')));
      await sleep(400);
      await shot("1-choose");
      h.expect(h.live.talks.length === 0, "it talked to the live model before the user chose");
      h.expect(Boolean(await inside("bar", 'return !document.getElementById("live").disabled;')), "Live cannot be chosen");
      const b = await h.ask(`const w = ${page("bar")}; const b = w.getBounds(), a = electron.screen.getDisplayMatching(b).workArea; return [w.isAlwaysOnTop(), w.isVisible(), b.y + b.height <= a.y + a.height, b.x >= a.x];`) as boolean[];
      h.expect(b.every(Boolean), `the bar stands wrong: ${b}`);
      return "it asks first";
    }],
    ["Live: it hears and sees within moments", async () => {
      await inside("bar", 'document.getElementById("live").click(); return 1;');
      const s = await h.until("it listens", 30, async () => (await state()) === "listening");
      const began = Date.now(), since = () => ((Date.now() - began) / 1000).toFixed(1);
      await h.until("sound arrives", 15, () => talk().sounds > 5);
      const heard = since();
      // Where the time goes until the first picture: the stream of the screen, its first frame, the picture at the model.
      const eyes: string[] = [];
      await h.until("a picture arrives", 40, async () => {
        const now = String(await inside("bar", 'return !film.srcObject ? "no stream" : film.readyState < 2 ? "a stream without a frame" : "frames";'));
        if (!eyes.at(-1)?.startsWith(now)) eyes.push(`${now} from ${since()} s`);
        return talk().pictures > 0 && talk().lastPicture!.length > 1500; // the very first can come before the windows are drawn
      }).catch((e: Error) => { throw new Error(`${e.message} (${eyes.join(", ")})`); });
      const seen = since();
      const jpeg = talk().lastPicture!;
      h.expect(jpeg[0] === 0xff && jpeg[1] === 0xd8 && jpeg.length > 1500, `no picture: ${jpeg.length} bytes`);
      if (h.shots) fs.writeFileSync(path.join(h.shots, "2-what-it-sees.jpg"), jpeg);
      await shot("2-listening");
      const hands = JSON.stringify(talk().got[0]).includes('"name":"act"');
      h.expect(hands === (WINDOWS || MAC || (process.platform === "linux" && Boolean(process.env.DISPLAY) && process.env.XDG_SESSION_TYPE !== "wayland" && !process.env.WAYLAND_DISPLAY)), `hands: ${hands}`); // on Linux where the desktop runs X11 (ADR-0501)
      return `listening after ${s} s, sound after ${heard} s, after ${seen} s a picture of ${Math.round(jpeg.length / 1024)} KB (${eyes.join(", ")})`;
    }],
    ["the microphone is on once, and off when it is switched off", async () => {
      const pieces = async (ms: number) => { const n = talk().sounds; await sleep(ms); return talk().sounds - n; };
      const click = (times = 1) => inside("bar", `for (let i = 0; i < ${times}; i++) document.getElementById("mic").click(); return 1;`);
      const on = await pieces(4000); // ten a second
      h.expect(on >= 25 && on <= 50, `${on} pieces of sound in 4 s, not 40: the microphone is on ${Math.round(on / 40)} times`);
      await click();
      await sleep(700);
      const off = await pieces(2000);
      h.expect(off === 0, `${off} pieces of sound in 2 s after the microphone was switched off`);
      await click(3); // on, off and on again before the first has begun
      await sleep(2500);
      const again = await pieces(4000);
      h.expect(again >= 25 && again <= 50, `${again} pieces in 4 s after off and on, not 40`);
      return `${on} pieces in 4 s, ${off} while it is off, ${again} after on, off, on`;
    }],
    ["passwords on the screen: it stops looking and says so, and goes on once the window is gone", async () => {
      const note = () => inside("bar", 'return document.getElementById("note").textContent;');
      await h.ask('globalThis.vault = new electron.BrowserWindow({ x: 40, y: 40, width: 420, height: 300, title: "Vault" }); vault.showInactive(); void vault.loadURL("data:text/html,<title>All items - 1Password</title><h1>hunter2"); return 1;');
      try {
        await sleep(1500);
        const pictures = talk().pictures, began = Date.now();
        await type("what is on my screen?");
        await h.until("the words arrive without a picture", 15, () => talk().got.some((m) => /what is on my screen.*No picture goes with this/s.test(String(m.realtimeInput?.text))));
        await h.ask('vault.webContents.executeJavaScript("document.body.style.background = \'red\'"); return 1;'); // the screen changes: that alone sends a picture otherwise
        await sleep(2500);
        h.expect(talk().pictures === pictures, `${talk().pictures - pictures} pictures went out within ${Date.now() - began} ms while passwords were on the screen`);
        const said = String(await note());
        h.expect(/not looking while your passwords are on the screen/.test(said), `the bar says: ${said}`);
        await shot("2-passwords");
        await h.ask("vault.destroy(); return 1;");
        const s = await h.until("a new picture by itself", 15, () => talk().pictures > pictures);
        await h.until("the bar says it no longer", 5, async () => !(await inside("bar", 'const n = document.getElementById("note"); return n.hidden ? "" : n.textContent;')));
        return `no picture in ${((Date.now() - began) / 1000 - Number(s)).toFixed(1)} s with it, a new one ${s} s after it was closed`;
      } finally { await h.ask("if (!vault.isDestroyed()) vault.destroy(); return 1;"); }
    }],
    ["it sees what happens: a page that scrolls, and the last seconds in one picture; switched off, nothing leaves", async () => {
      await pane(false);
      // The lines stand at uneven distances: evenly spaced ones, moved by nearly one distance between two looks, read as moving the other way (seen with the fonts of GitHub's Ubuntu).
      await h.ask('globalThis.long = new electron.BrowserWindow({ x: 20, y: 20, width: 900, height: 420, title: "Long page" }); long.showInactive(); void long.loadURL("data:text/html,<title>Long page</title><body style=\'font:22px sans-serif\'>" + Array.from({ length: 400 }, (_, i) => "<p style=\'margin:" + (6 + i * 37 % 31) + "px 0\'>Line " + i + " " + "abcdefghij".slice(i % 7) + " " + i * 7919 + "</p>").join("")); return 1;');
      try {
        await sleep(2500);
        await h.ask('globalThis.said = []; globalThis.ear = (_e, m) => { if (m?.t === "scrolled") said.push(m.dir); if (m?.sheet) { said.push("sheet"); globalThis.sheet = Buffer.from(m.d).toString("base64"); } }; electron.ipcMain.on("dive", ear); return 1;');
        const load = async () => { await h.ask("electron.app.getAppMetrics(); return 1;"); await sleep(4000); return Number(await h.ask(`const p = ${page("bar")}.webContents.getOSProcessId(); return electron.app.getAppMetrics().find((m) => m.pid === p)?.cpu.percentCPUUsage ?? -1;`)); };
        const still = await load(), before = talk().pictures;
        await h.ask('long.webContents.executeJavaScript("let n = 0; const t = setInterval(() => { scrollBy(0, 60); if (++n > 40) clearInterval(t); }, 100); 1"); return 1;');
        const moving = await load();
        await sleep(3500);
        const said = await h.ask("return said;") as string[], sent = talk().pictures - before;
        h.expect(said.includes("down") && !said.includes("up"), `scrolling was not seen: ${said}`);
        h.expect(said.includes("sheet"), "no picture of the last seconds");
        h.expect(sent >= 4 && sent <= 10, `${sent} pictures in 7.5 s`);
        if (h.shots) fs.writeFileSync(path.join(h.shots, "2-the-last-seconds.jpg"), Buffer.from(String(await h.ask("return sheet;")), "base64"));
        const talks = h.live.talks.length;
        await inside("bar", 'document.getElementById("eye").click(); return 1;');
        await h.until("the eye is off", 5, async () => (await inside("bar", 'return document.getElementById("eye").dataset.eye;')) === "off");
        await shot("2-eye-off");
        const off = talk().pictures;
        await h.ask('long.webContents.executeJavaScript("scrollTo(0, 0); 1"); return 1;');
        await sleep(2500);
        h.expect(talk().pictures === off && !(await inside("bar", "return Boolean(film.srcObject);")), "it still films with the eye off");
        await inside("bar", 'document.getElementById("eye").click(); return 1;');
        const s = await h.until("it sees again", 15, () => talk().pictures > off);
        h.expect(h.live.talks.length === talks, "switching the eye began a new talk");
        return `scrolling seen, ${sent} pictures in 7.5 s; load of the bar ${still.toFixed(1)}% still, ${moving.toFixed(1)}% while it scrolls; off and on again in ${s} s`;
      } finally { await h.ask('if (globalThis.ear) electron.ipcMain.removeListener("dive", ear); long.destroy(); return 1;'); await pane(true); }
    }],
    ["hidden with its key nothing of it can be seen, whatever happens, while it hears, sees and answers; the key brings it back", async () => {
      const visible = () => h.ask(`return ${page("bar")}.isVisible() || ${page("glass")}.isVisible();`);
      h.expect(Boolean(await h.ask('return electron.globalShortcut.isRegistered("Control+Alt+H");')), "the key is not taken");
      await inside("bar", 'document.getElementById("hide").click(); return 1;');
      await h.until("all of it is gone", 5, async () => !(await visible()));
      await shot("3-hidden");
      await sleep(3000);
      const sounds = talk().sounds, pictures = talk().pictures;
      await h.ask('globalThis.red = new electron.BrowserWindow({ x: 60, y: 60, width: 500, height: 300 }); red.showInactive(); void red.loadURL("data:text/html,<body style=background:red>"); return 1;');
      await sleep(4000);
      h.expect(talk().sounds - sounds >= 25, `${talk().sounds - sounds} pieces of sound in 4 s while hidden`);
      h.expect(talk().pictures > pictures, "no picture while hidden");
      await h.ask("red.destroy(); return 1;");
      await sleep(1500); // the list of windows is slow for a moment on the test display when one goes
      const drawn = await call("draw while hidden", "show", { marks: [{ kind: "text", x: 500, y: 500, text: "Here" }] });
      h.expect(/hidden/.test(drawn), drawn);
      const looked = await call("look while hidden", "look", {});
      h.expect(!/no picture/i.test(looked), looked);
      talk().say({ serverContent: { outputTranscription: { text: "I am still here." }, turnComplete: true } });
      await sleep(1000);
      h.expect(!(await visible()), "it came back by itself");
      const back = pressHideKeys();
      if (!back) await h.tray("Open Dive");
      await h.until("the bar is back", 5, async () => Boolean(await visible()));
      h.expect(Boolean(await h.ask(`return ${page("bar")}.isVisible() && ${page("glass")}.isVisible();`)), "a part of it stays away");
      await h.until("what it said while it was hidden", 5, async () => (await inside("bar", 'const s = document.getElementById("said"); return s.hidden ? "" : s.textContent;')) === "I am still here.");
      return `sound and pictures went on; brought back ${back ? "with the key" : "from the tray (no way to press keys here)"}`;
    }],
    ["it answers in words and draws on the screen", async () => {
      scripts.set("where is the menu?", (t) => {
        t.say({ serverContent: { outputTranscription: { text: "Up here, on the left. " } } });
        t.say({ serverContent: { outputTranscription: { text: "Click it once." } } });
        t.say({ toolCall: { functionCalls: [{ id: "d1", name: "show", args: { marks: [{ kind: "arrow", x: 300, y: 400, to_x: 80, to_y: 60, text: "The menu is here" }, { kind: "circle", x: 60, y: 45, size: 60 }, { kind: "box", x: 500, y: 200, to_x: 800, to_y: 420, text: "Everything you wrote", color: "green" }, { kind: "text", x: 620, y: 520, text: "A note can be a little longer than a label, and then it breaks into lines.", color: "white" }], seconds: 30 } }] } });
      });
      await type("where is the menu?");
      await h.until("the words", 15, async () => (await inside("bar", 'return document.getElementById("said").textContent;')) === "Up here, on the left. Click it once.");
      await h.until("the drawing", 15, async () => Number(await inside("glass", 'return document.querySelectorAll("#marks g").length;')) >= 4);
      await sleep(700);
      await shot("3-drawing");
      h.expect(answered(1), "the model was not told");
      if (!WINDOWS) return "words in the bar, an arrow, a circle, a box and a note on the pane"; // Linux cannot keep a window out of the picture, and macOS 15 neither
      const look = async (words: string, file: string) => {
        const pictures = talk().pictures;
        await type(words);
        await h.until("a newer picture", 10, () => talk().pictures > pictures);
        if (h.shots) fs.writeFileSync(path.join(h.shots, file), talk().lastPicture!);
        return await h.ask(`const p = electron.nativeImage.createFromBuffer(Buffer.from(${JSON.stringify(talk().lastPicture!.toString("base64"))}, "base64")).toBitmap(); let g = 0, d = 0; for (let i = 0; i < p.length; i += 4) { if (p[i + 1] > 180 && p[i] < 130 && p[i + 2] < 100) g++; if (p[i] + p[i + 1] + p[i + 2] < 12) d++; } return [g, d, p.length / 4];`) as [number, number, number];
      };
      const [green, dark, total] = await look("anything", "3-what-it-sees.jpg");
      if (green >= 60) {
        await h.ask(`for (const w of [${page("bar")}, ${page("glass")}]) w.setContentProtection(true); return 1;`);
        await sleep(1200);
        throw new Error(`its own green box is in the picture it looks at (${green} dots; protected once more: ${(await look("anything else", "3-what-it-sees-again.jpg"))[0]})`);
      }
      h.expect(dark < total * 0.9, `the picture is black (${dark} of ${total} dots)`);
      return "words in the bar, the drawings on the pane, and neither in the picture it looks at";
    }],
    ["what Dive sees can be watched: the film with its time, and it is off again at a click", async () => {
      const set = (on: boolean) => inside("bar", `const a = document.querySelector("[data-key=preview]"); if (a.checked !== ${on}) a.click(); return a.checked;`);
      const line = async () => String(await inside("bar", 'return document.getElementById("sight").hidden ? "" : document.getElementById("seen-when").textContent;'));
      h.expect(await line() === "", "it is there without being asked for");
      await set(true);
      await h.until("the film", 15, async () => /^Picture \d+/.test(await line()));
      const light = Number(await inside("bar", 'const c = document.getElementById("seen"), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 60) n++; return n / (d.length / 4);'));
      await shot("3-what-dive-sees");
      const said = await line();
      await set(false);
      await h.until("it is gone", 10, async () => await line() === "");
      h.expect(light > 0.005, `the film is black (${light})`);
      return said;
    }],
    ["with two monitors: one picture of both, and it goes to the other one", async () => {
      const n = Number(await h.ask("return electron.screen.getAllDisplays().length;"));
      if (n < 2) return "one monitor here: not checked";
      const before = talk().pictures;
      talk().all.length = 0;
      const said = await call("what is on my monitors?", "look", {});
      await h.until("the picture of both and the sharp one", 15, () => talk().pictures >= before + 3);
      if (h.shots) for (const [i, p] of talk().all.entries()) fs.writeFileSync(path.join(h.shots, `3-monitors-${i}.jpg`), p);
      const wide = talk().all.map((p) => p.length);
      const other = await call("look at the other monitor", "look", { screen: 2 });
      const at = await h.ask(`const b = ${page("bar")}.getBounds(), d = electron.screen.getDisplayMatching(b), p = electron.screen.getPrimaryDisplay(); return d.id !== p.id;`);
      h.expect(/new picture/.test(said) && /screen 2/.test(other) && at === true, `${said} ${other} ${at}`);
      await call("back to the first", "look", { screen: 1 });
      return `${n} monitors, pictures of ${wide.join(", ")} bytes, the bar went along`;
    }],
    ["a goal: the model stops, is asked to go on with a new picture, and the end is said in the bar", async () => {
      const asked = () => talk().got.filter((m) => String(m.realtimeInput?.text ?? "").includes("From IMPEX")).length, pictures = talk().pictures;
      scripts.set("sort all my pictures", (t) => t.say({ serverContent: { outputTranscription: { text: "I began." }, turnComplete: true } }));
      await type("/goal sort all my pictures");
      await h.until("it is asked to go on twice", 30, () => asked() >= 2);
      h.expect(talk().pictures > pictures, "no new picture came with it");
      const first = await call("done?", "goal", { state: "reached", why: "all in folders" });
      h.expect(/Look at the screen/.test(first), first);
      // New words from the user end a "reached" that was said once (review of PR 513): after them it is a first one again.
      const again = await call("really?", "goal", { state: "reached", why: "all in folders" });
      h.expect(/Look at the screen/.test(again), again);
      // The second one counts when it comes without new words from the user, as the model's next call.
      const before = answers().length;
      talk().say({ toolCall: { functionCalls: [{ id: `c${before}`, name: "goal", args: { state: "reached", why: "all in folders" } }] } });
      await h.until("an answer to the second reached", 60, () => answers().length > before);
      const second = answers().at(-1)!;
      h.expect(/Tell the user/.test(second), second);
      await h.until("the bar says it", 5, async () => /^Done \(/.test(String(await inside("bar", 'return document.getElementById("note").textContent;'))));
      const n = asked();
      await sleep(6000);
      h.expect(asked() === n, "it is still asked after the goal was reached");
      return `asked ${n} times, reached after a second look`;
    }],
    ["jobs: one is saved under a name, one set for later stands in the list and is dropped, and a click runs the saved one (ADR-0540)", async () => {
      const rows = () => inside("bar", 'return [...document.querySelectorAll("#job-rows > div > span")].map((e) => e.textContent).join(" | ");') as Promise<string>;
      const wish = "point at the clock for me", told = () => h.live.talks.flatMap((t) => t.got).filter((m) => String(m.realtimeInput?.text ?? "").startsWith(wish)).length;
      const press = (label: string) => inside("bar", `const b = document.querySelector('#job-rows [aria-label^="${label}"]'); b?.click(); return Boolean(b);`);
      scripts.set(wish, (t) => t.say({ serverContent: { outputTranscription: { text: "It is down there." }, turnComplete: true } }));
      await type(wish);
      await h.until("the wish arrives", 20, () => told() === 1);
      await h.until("the Jobs button", 20, () => inside("bar", 'const b = document.getElementById("list"); return b.offsetWidth > 0;') as Promise<boolean>);
      await type("save this job as clock check");
      await h.until("it stands in the list", 10, async () => (await rows()).includes("clock check"));
      await type("in 20 minutes, close Chrome");
      await h.until("the one for later stands there too", 10, async () => (await rows()).includes("close Chrome"));
      await inside("bar", 'document.getElementById("list").click(); return 1;');
      await sleep(400);
      await shot("8-jobs");
      h.expect(Boolean(await inside("bar", 'const c = document.getElementById("jobs"), r = c.getBoundingClientRect(); return !c.hidden && r.top >= 0 && r.bottom <= innerHeight && r.right <= innerWidth;')), "the list is not whole in the window");
      h.expect(Boolean(await press("Drop")), "nothing to drop it with");
      await h.until("the one for later is gone", 10, async () => !(await rows()).includes("close Chrome"));
      h.expect(Boolean(await press("Run")), "nothing to run it with");
      await h.until("the saved job is done again", 20, () => told() === 2);
      const kept = JSON.parse(fs.readFileSync(path.join(h.data, "dive.json"), "utf8")) as { jobs?: unknown };
      h.expect(JSON.stringify(kept.jobs).includes("clock check"), `not kept: ${JSON.stringify(kept.jobs)}`);
      return "saved, listed, dropped and run again by a click";
    }],
    ["the settings change at once and are kept", async () => {
      await inside("bar", 'document.getElementById("gear").click(); return 1;');
      await sleep(300);
      await shot("4-settings");
      await inside("bar", 'const s = document.querySelector("[data-key=mouseSpeed]"); s.value = "fast"; s.dispatchEvent(new Event("change")); [...document.getElementById("colors").children].find((b) => b.dataset.color === "white").click(); document.getElementById("gear").click(); return 1;');
      const file = () => JSON.parse(fs.readFileSync(path.join(h.data, "dive.json"), "utf8")).settings as Record<string, string>;
      await h.until("they are in the file", 10, () => file().mouseSpeed === "fast" && file().textColor === "white");
      h.expect(file().mode === "live", "the choice of the first time was not kept");
      const taken = await h.ask('return electron.globalShortcut.isRegistered("Control+Shift+Space");');
      h.expect(Boolean(taken), "the shortcut is not registered");
      // Off and on by hand; left on for the questions further down.
      const tick = (on: boolean) => inside("bar", `const a = document.querySelector("[data-key=asks]"); if (a.checked === ${on}) a.click(); a.click(); return a.checked;`);
      for (const on of [false, true]) {
        h.expect(await tick(on) === on, `the tick for questions is not ${on}`);
        await h.until(`questions ${on ? "on" : "off"}`, 10, () => (file() as Record<string, unknown>).asks === on);
        // On a slow computer the answer to the click before can still come in between; what counts is what stays.
        const shows = async () => await inside("bar", 'return document.querySelector("[data-key=asks]").checked;') === on;
        await h.until(`the tick shows ${on}`, 5, shows);
        await sleep(300);
        h.expect(await shows(), "the tick went back by itself");
      }
      return "kept; Ctrl+Shift+Space is Dive's; questions off and on again";
    }],
    ["keys that another program holds: the bar and IMPEX's log say so, and Dive takes them once they are free", async () => {
      // On Windows a real second program holds them; elsewhere Electron's answer is a pretend one.
      const other = WINDOWS ? spawn("powershell.exe", ["-NoProfile", "-Command", `Add-Type -Namespace H -Name K -MemberDefinition '[DllImport("user32.dll")] public static extern bool RegisterHotKey(IntPtr h, int id, uint mods, uint key);'; [H.K]::RegisterHotKey([IntPtr]::Zero, 1, 6, 0x78); Start-Sleep 120`], { windowsHide: true }) : undefined;
      const press = (key: string) => inside("bar", `const k = document.getElementById("keys"); k.click(); k.dispatchEvent(new KeyboardEvent("keydown", { key: "${key}", code: "${key}", ctrlKey: true, shiftKey: true, bubbles: true })); return 1;`);
      const why = () => inside("bar", 'const w = document.getElementById("keys-why"); return w.hidden ? "" : w.textContent;');
      const logged = () => fs.readFileSync(path.join(h.data, "log.jsonl"), "utf8").split("\n").filter((l) => l.includes('"dive_keys"')).map((l) => JSON.parse(l) as { shortcut: string; ok: boolean }).at(-1);
      try {
        if (other) { let up = ""; other.stdout.on("data", (d) => (up += d)); await h.until("the other program has the keys", 40, () => up.includes("True")); }
        else await h.ask("globalThis.realRegister = electron.globalShortcut.register; electron.globalShortcut.register = () => false; return 1;");
        await press("F9");
        await h.until("the bar says it", 10, async () => /Another program uses Ctrl \+ Shift \+ F9/.test(String(await why())));
        await h.until("IMPEX's log says it", 10, () => logged()?.ok === false && logged()?.shortcut === "Control+Shift+F9");
        if (other) other.kill(); else await h.ask("electron.globalShortcut.register = realRegister; return 1;");
        const s = await h.until("Dive has the keys", 30, () => logged()?.ok === true);
        h.expect(await why() === "" && Boolean(await h.ask('return electron.globalShortcut.isRegistered("Control+Shift+F9");')), "the bar still says that they are taken");
        await press("Space");
        await h.until("the old keys are back", 10, () => logged()?.shortcut === "Control+Shift+Space" && logged()?.ok === true);
        return `held by ${other ? "another program" : "a pretend one"}; taken ${s} s after they were free`;
      } finally { other?.kill(); if (!other) await h.ask("if (globalThis.realRegister) electron.globalShortcut.register = realRegister; return 1;"); }
    }],
    ...(WINDOWS ? windowsSteps() : MAC ? macSteps() : []),
    ["IMPEX is killed in the middle of a long job: Dive finds it again and goes on with the job, and the computer stays awake", async () => {
      const awake = async () => Boolean(await h.ask("return [...Array(50).keys()].some((n) => electron.powerSaveBlocker.isStarted(n));"));
      h.expect(!await awake(), "it keeps the computer awake without a job");
      await type("/goal sort all my old letters");
      await h.until("the computer is kept awake", 10, awake);
      const before = h.live.talks.length;
      h.kill();
      await h.until("Dive says so", 20, async () => (await state()) === "connecting");
      await h.until("Stop can be pressed while it waits", 5, () => inside("bar", 'return !document.getElementById("stop").hidden;') as Promise<boolean>);
      const s = await h.until("it listens again", 130, async () => h.live.talks.length > before && (await state()) === "listening");
      await h.until("the new one is asked to go on with the same job", 30, () => talk().got.some((m) => /From IMPEX.*sort all my old letters/s.test(String(m.realtimeInput?.text ?? ""))));
      h.expect(await awake(), "the computer may sleep in the middle of the job");
      const once = h.live.talks.length;
      h.kill();
      await h.until("Dive says so again", 20, async () => (await state()) === "connecting");
      await inside("bar", 'document.getElementById("stop").click(); return 1;');
      await h.until("after Stop the computer may sleep, also while IMPEX is away", 10, async () => !await awake());
      await h.until("it listens again after Stop", 130, async () => h.live.talks.length > once && (await state()) === "listening");
      await sleep(6000);
      h.expect(!talk().got.some((m) => String(m.realtimeInput?.text ?? "").includes("old letters")), "the stopped job came back");
      return `listening again after ${s} s, with the same job; stopped while IMPEX was away, it did not come back`;
    }],
    ["closed, everything is let go", async () => {
      await inside("bar", 'document.getElementById("close").click(); return 1;');
      await h.until("the bar and the pane are gone", 10, async () => Number(await h.ask('return electron.BrowserWindow.getAllWindows().filter((w) => w.webContents.getURL().includes("/dive/")).length;')) === 0);
      // A piece of sound that was sent before the windows went can still be on its way: counted after it has arrived.
      await sleep(700);
      const sounds = talk().sounds;
      await sleep(1500);
      h.expect(talk().sounds === sounds, "it still sends sound");
      const log = fs.readFileSync(path.join(h.data, "log.jsonl"), "utf8");
      h.expect(log.includes("dive_ended") && !log.includes("where is the menu"), "the log lacks the end, or has words of the user");
      return "no window, no sound, and no word of it in the log";
    }],
  ];

  function macSteps(): Step[] {
    return [
      ["with the Mac's own mouse and keyboard: TextEdit is opened, written in and read back (ADR-0463)", async () => {
        const opened = await call("open textedit", "act", { steps: [{ do: "open", text: "TextEdit" }, { do: "keys", keys: "cmd+n" }] });
        h.expect(/cmd\+n: done|ctrl\+n: done/.test(opened) && /textedit/i.test(opened), opened);
        await sleep(1000);
        const typed = await call("write hello", "act", { steps: [{ do: "type", text: "Hello from IMPEX, größer als zuvor.\nSecond line" }] });
        h.expect(/done \(\d+ characters\)/.test(typed), typed);
        const copied = await call("copy it", "act", { steps: [{ do: "keys", keys: "cmd+a cmd+c" }] });
        h.expect(/\+c: done/.test(copied), copied);
        const clipboard = String(await h.ask("return electron.clipboard.readText();"));
        h.expect(clipboard === "Hello from IMPEX, größer als zuvor.\nSecond line", `in TextEdit stands: ${JSON.stringify(clipboard)}`);
        const listed = await call("what can I press", "controls", {});
        h.expect(/1\. /.test(listed), listed.slice(0, 600));
        await call("look", "look", {});
        await sleep(1000);
        if (h.shots) fs.writeFileSync(path.join(h.shots, "5-what-it-sees.jpg"), talk().lastPicture!);
        await shot("5-working");
        return "opened, typed with an umlaut and a line break, copied back unchanged";
      }],
    ];
  }

  function windowsSteps(): Step[] {
    return [
      ["with the real mouse and keyboard: Notepad is opened, written in and read back", async () => {
        const opened = await call("open notepad", "act", { steps: [{ do: "open", text: "Notepad" }] });
        h.expect(/done/.test(opened) && /notepad/i.test(opened), opened);
        const typed = await call("write hello", "act", { steps: [{ do: "type", text: "Hello from IMPEX, größer als zuvor.\nSecond line" }] });
        h.expect(/done \(\d+ characters\)/.test(typed), typed);
        const copied = await call("copy it", "act", { steps: [{ do: "keys", keys: "ctrl+a ctrl+c" }] });
        h.expect(/ctrl\+c: done/.test(copied), copied);
        const clipboard = String(await h.ask("return electron.clipboard.readText();")).replaceAll("\r\n", "\n");
        h.expect(clipboard === "Hello from IMPEX, größer als zuvor.\nSecond line", `in Notepad stands: ${JSON.stringify(clipboard)}`);
        const listed = await call("what can I press", "controls", {});
        h.expect(/1\. /.test(listed) && /File/.test(listed), listed.slice(0, 600));
        const number = /(\d+)\. MenuItem \\"File\\"/.exec(listed)?.[1];
        h.expect(Boolean(number), `no File menu in ${listed.slice(0, 600)}`);
        const clicked = await call("open the file menu", "act", { steps: [{ do: "click", control: Number(number), target: "File menu", effect: "nothing" }, { do: "keys", keys: "esc" }] });
        h.expect(/File.*done/.test(clicked), clicked);
        await shot("5-working");
        return "opened, typed with an umlaut and a line break, copied back unchanged, its File menu clicked by number";
      }],
      ["while words stand in the bar nothing moves; sent, they go before the next step", async () => {
        const before = answers().length;
        scripts.set("write more", (t) => t.say({ toolCall: { functionCalls: [{ id: "w1", name: "act", args: { steps: [{ do: "type", text: " and more" }] } }] } }));
        await inside("bar", 'const t = document.getElementById("text"); t.value = "write more"; document.getElementById("pill").requestSubmit(); t.value = "no not th"; t.dispatchEvent(new Event("input")); return 1;');
        await sleep(2500);
        h.expect(answers().length === before, `it went on while the user was writing: ${answers().at(-1)}`);
        await type("no not that");
        await h.until("the step is given up", 10, () => answers().length > before);
        h.expect(/just said something new|while they were asked/.test(answers().at(-1)!), answers().at(-1)!);
        await call("copy it again", "act", { steps: [{ do: "keys", keys: "ctrl+a ctrl+c" }] });
        const clipboard = String(await h.ask("return electron.clipboard.readText();")).replaceAll("\r\n", "\n");
        h.expect(clipboard.endsWith("Second line"), `in Notepad stands: ${JSON.stringify(clipboard)}`);
        return "it waited, read the new words, and wrote nothing";
      }],
      ["closing Notepad without saving is asked first, and a no is a no", async () => {
        const asked = async () => h.until("the question", 40, async () => Boolean(await inside("bar", 'return !document.getElementById("review").hidden;')));
        await call("close it", "act", { steps: [{ do: "keys", keys: "alt+f4" }] });
        await sleep(1500);
        const list = await call("what does it ask", "controls", { find: "save" });
        const number = /(\d+)\. Button \\"Don.t save\\"/i.exec(list)?.[1];
        h.expect(Boolean(number), `NOT TRIED: this Notepad closes without a question (it keeps what was written): ${list.slice(0, 160)}`);
        const no = await call("throw it away", "act", { steps: [{ do: "click", control: Number(number), target: "Don't save" }] }, async () => { await asked(); await shot("6-review"); await inside("bar", 'document.getElementById("no").click(); return 1;'); });
        h.expect(/said no/.test(no), no);
        const yes = await call("yes, throw it away", "act", { steps: [{ do: "click", control: Number(number), target: "Don't save" }] }, async () => { await asked(); await inside("bar", 'document.getElementById("yes").click(); return 1;'); });
        h.expect(/done/.test(yes), yes);
        // The same without questions: nobody presses yes, and it goes on by itself.
        const tick = async () => { // a new talk begins with it
          const n = h.live.talks.length;
          await inside("bar", 'document.querySelector("[data-key=asks]").click(); return 1;');
          await h.until("a new talk", 20, () => h.live.talks.length > n);
        };
        await tick();
        await call("open it again", "act", { steps: [{ do: "open", text: "notepad" }] });
        await sleep(1500);
        await call("write", "act", { steps: [{ do: "type", text: "gone soon" }, { do: "keys", keys: "alt+f4" }] });
        await sleep(1500);
        const free = /(\d+)\. Button \\"Don.t save\\"/i.exec(await call("what does it ask now", "controls", { find: "save" }))?.[1];
        h.expect(Boolean(free), "Notepad did not ask the second time");
        const alone = await call("throw that away too", "act", { steps: [{ do: "click", control: Number(free), target: "Don't save" }] });
        await tick();
        h.expect(/done/.test(alone), alone);
        return "asked, refused with a no, done with a yes; without questions done with nobody pressing yes";
      }],
    ];
  }
}

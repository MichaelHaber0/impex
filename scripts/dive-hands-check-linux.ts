// The Linux helper of IMPEX Dive on a real X11 screen (ADR-0501), as dive-hands-check.ts does it on Windows: the real mouse and keyboard
// against a window of its own (scripts/linux/window.py), xdotool as the user, and a window as a password manager shows it.
//
//   xvfb-run -a -s "-screen 0 1280x900x24" dbus-run-session -- node scripts/dive-hands-check-linux.ts [--only=<words of a step>]
//
// It needs openbox, xdotool, at-spi2-core, imagemagick and python3-gi with GTK 3. It moves the mouse: on a person's desktop only with --here.
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { HandsError, startHands, was, type HandsEvent } from "../src/dive/hands.ts";
import { parseKeys } from "../src/dive/actions.ts";
import { isPasswordWindow, isTerminal } from "../src/dive/policy.ts";
import { linuxApp, noLinuxHands } from "../src/dive/linux/apps.ts";

if (process.platform !== "linux" || !(process.env.CI || process.env.XAUTHORITY?.includes("xvfb") || process.argv.includes("--here"))) {
  console.error("This moves the real mouse and keyboard of a Linux desktop: it runs in CI, under xvfb-run, or with --here.");
  process.exit(2);
}
if (noLinuxHands()) { console.error(noLinuxHands()); process.exit(2); }
const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7);
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** A Python that has GTK, for the test window only: the helper itself needs nothing but Python. */
const PYTHON = ["/usr/bin/python3", "python3", "/usr/bin/python3.12"].find((p) => { try { execFileSync(p, ["-c", "import gi; gi.require_version('Gtk', '3.0')"], { stdio: "ignore" }); return true; } catch { return false; } }) ?? "python3";
const started: ChildProcess[] = [];
const run = (program: string, args: string[], stdio: "ignore" | "pipe" = "ignore") => { const p = spawn(program, args, { stdio: [stdio === "pipe" ? "pipe" : "ignore", stdio, "inherit"] }); started.push(p); return p; };
const xdo = (...args: string[]) => execFileSync("xdotool", args, { encoding: "utf8" }).trim();
const until = async (what: string, ms: number, ok: () => boolean | Promise<boolean>) => { const t = Date.now(); while (!(await ok())) { if (Date.now() - t > ms) throw new Error(`not within ${ms} ms: ${what}`); await sleep(25); } return Date.now() - t; };

// What a desktop has: a window manager, and the service through which programs describe their windows.
try { xdo("search", "--name", "nothing at all"); } catch { /* no window by that name: fine */ }
let manager = "";
try { manager = execFileSync("xprop", ["-root", "_NET_SUPPORTING_WM_CHECK"], { encoding: "utf8" }); } catch { /* none */ }
if (!/window id/.test(manager)) { run("openbox", []); await sleep(800); }
run("/usr/libexec/at-spi-bus-launcher", ["--launch-immediately"]);
await sleep(500);

const WINDOW = path.join(import.meta.dirname, "linux", "window.py");
const lines = (p: ChildProcess, into: Array<Record<string, any>>) => { let rest = ""; p.stdout!.setEncoding("utf8").on("data", (d: string) => { rest += d; const l = rest.split("\n"); rest = l.pop()!; for (const s of l) if (s.trim().startsWith("{")) into.push(JSON.parse(s) as Record<string, any>); }); };
const seen: Array<Record<string, any>> = [];
const form = run(PYTHON, [WINDOW, "window"], "pipe"); lines(form, seen);
const windowDoes = async (what: string) => { const n = seen.length; form.stdin!.write(`${what}\n`); await until(`the window: ${what}`, 5000, () => seen.slice(n).some((s) => s.e === "did" && s.v === what)); await sleep(250); };
const expect = (ok: boolean, what: string) => { if (!ok) throw new Error(what); };
const code = (p: Promise<unknown>) => p.then(() => "done", (e: unknown) => (e instanceof HandsError ? e.code : String(e)));

const events: HandsEvent[] = [];
const count = (ev: string) => events.filter((e) => e.ev === ev).length;
let failed = 0;
let hands = startHands({ onEvent: (e) => { events.push(e); if (e.ev === "gone") console.log(`      ${JSON.stringify(e)}`); } });
const up = () => seen.findLast((s) => s.e === "up")!;
const mid = (name: string) => { const [x, y, w, h] = up().places[name] as number[]; return { x: Math.round(x! + w! / 2), y: Math.round(y! + h! / 2) }; };
const text = () => String(seen.findLast((s) => s.e === "text")?.v ?? "");
const notes = () => String(seen.findLast((s) => s.e === "notes")?.v ?? "");
const clicks = (b: string, kind = 4) => seen.filter((s) => s.e === "click" && s.b === b && s.kind === kind).length;
const arm = (own: number[] = [], speed: "deliberate" | "balanced" | "fast" = "fast") => hands.arm({ own, speed });
const press = (words: string) => hands.keys(parseKeys(words));
const empty = async () => { await windowDoes("empty"); };
const WHOLE = { x: 0, y: 0, w: 4000, h: 3000 };
const formToFront = async () => { xdo("search", "--name", "^Hands check$", "windowactivate"); await until("the form in front", 5000, async () => (await hands.front()).title === "Hands check"); };

const steps: Array<[string, () => Promise<string | void>]> = [
  ["it starts and names the window in front", async () => {
    const t = Date.now(); hands.guard([]); await arm(); const ms = Date.now() - t;
    await until("the window", 30_000, () => Boolean(up()));
    await formToFront();
    const f = await hands.front();
    expect(f.title === "Hands check" && Boolean(f.win) && Boolean(f.mid) && f.app === "window", JSON.stringify(f));
    return `${ms} ms from the start to the first answer; ${JSON.stringify(f)}`;
  }],
  ["it knows what is under a point, and finds a small miss again", async () => {
    await until("the button by its name", 20_000, async () => (await hands.at(mid("Send"))).name === "Send");
    const at = await hands.at(mid("Send"));
    expect(at.name === "Send" && at.type === "Button" && at.front.title === "Hands check", JSON.stringify(at));
    const p = mid("Send"), beside = await hands.at({ x: p.x, y: p.y + 24 }, "Send button");
    expect(beside.name === "Send" && Math.abs(beside.y - p.y) < 12, `beside it: ${JSON.stringify(beside)}`);
    const secret = await hands.at(mid("Password")), field = await hands.at(mid("Your name")), tick = await hands.at(mid("I agree"));
    expect(secret.password === true && secret.type === "Edit", `the password field: ${JSON.stringify(secret)}`);
    expect(field.type === "Edit" && field.name === "Your name", `the field: ${JSON.stringify(field)}`);
    expect(tick.type === "CheckBox" && tick.name === "I agree", `the box: ${JSON.stringify(tick)}`);
    return JSON.stringify(at);
  }],
  ["click, right click, double click", async () => {
    const n = clicks("Send"), c = clicks("Cancel");
    await hands.click(mid("Send"), "left", 1);
    await until("one click", 2000, () => clicks("Send") === n + 1);
    await hands.click(mid("Cancel"), "right", 1);
    await until("a right click", 2000, () => seen.some((s) => s.e === "click" && s.b === "Cancel" && s.button === 3));
    await hands.click(mid("Cancel"), "left", 2);
    await until("a double click", 2000, () => clicks("Cancel", 5) >= 1);
    expect(clicks("Cancel") >= c + 2, "the double click was not two presses");
    const ticks = seen.filter((s) => s.e === "tick").length;
    await hands.click(mid("I agree"), "left", 1);
    await until("the tick", 2000, () => seen.filter((s) => s.e === "tick").length === ticks + 1 && seen.findLast((s) => s.e === "tick")!.v === true);
  }],
  ["writing, with letters no keyboard has and a new line, and deleting it again", async () => {
    await empty();
    await hands.click(mid("Your name"), "left", 1);
    const said = "Zoë O'Neil-Ĉapek, 3 €: \"ok?\" ñ @home ~ {x} 日本";
    await hands.type(said, "enter");
    await until("the words", 5000, () => text() === said).catch(() => { throw new Error(`it wrote ${JSON.stringify(text())}`); });
    await press("ctrl+a"); await press("delete");
    await until("empty again", 2000, () => text() === "");
    await windowDoes("notes");
    await hands.type("one\ntwo", "enter");
    await until("two lines", 3000, () => notes().startsWith("one\ntwo")).catch(() => { throw new Error(`the notes: ${JSON.stringify(notes().slice(0, 30))}`); });
  }],
  ["the list of controls", async () => {
    await formToFront();
    const { front, items } = await hands.controls(WHOLE);
    const by = (name: string, type: string) => items.find((i) => i.name === name && i.type === type);
    expect(front.title === "Hands check", JSON.stringify(front));
    for (const [n, t] of [["Send", "Button"], ["Cancel", "Button"], ["7", "Button"], ["17", "Button"], ["I agree", "CheckBox"], ["Your name", "Edit"], ["Password", "Edit"]] as const) expect(Boolean(by(n, t)), `no ${t} "${n}" in ${JSON.stringify(items.map((i) => `${i.type} ${i.name}`))}`);
    const send = by("Send", "Button")!, p = mid("Send");
    expect(Math.abs(send.x - p.x) < 4 && Math.abs(send.y - p.y) < 4 && send.on, `Send: ${JSON.stringify(send)} against ${JSON.stringify(p)}`);
    expect(by("I agree", "CheckBox")!.set === true, `the ticked box: ${JSON.stringify(by("I agree", "CheckBox"))}`);
    expect(!JSON.stringify(items).includes("hunter2"), "the password is in the list");
    const found = await hands.controls(WHOLE, "17");
    expect(found.items.length >= 1 && found.items[0]!.name === "17", `looking for 17: ${JSON.stringify(found.items)}`);
    return `${items.length} controls`;
  }],
  ["the words around a point", async () => {
    const box = await hands.box(mid("Your name"));
    expect(box.texts.some((t) => /Do you want to send it/.test(t)) && box.buttons.includes("Send") && box.buttons.includes("Cancel"), JSON.stringify(box));
    expect(!JSON.stringify(box).includes("hunter2"), "the password is among the words");
    return JSON.stringify(box).slice(0, 200);
  }],
  ["scrolling and dragging", async () => {
    const n = seen.filter((s) => s.e === "scroll").length;
    await hands.scroll(mid("Notes"), 5);
    await until("it scrolled down", 3000, () => seen.filter((s) => s.e === "scroll").length > n && Number(seen.findLast((s) => s.e === "scroll")!.v) > 0);
    await hands.scroll(mid("Notes"), -5);
    await until("and up again", 3000, () => Number(seen.findLast((s) => s.e === "scroll")!.v) === 0);
    const [x, y, w, h] = up().places.Halves as number[], strokes = seen.filter((s) => s.e === "stroke").length;
    await hands.drag({ x: x! + 20, y: y! + h! / 2 }, { x: x! + w! - 20, y: y! + h! / 2 });
    await until("the drag", 3000, () => seen.filter((s) => s.e === "stroke").length > strokes);
    expect(Number(seen.findLast((s) => s.e === "stroke")!.n) >= 3, `a drag of ${JSON.stringify(seen.findLast((s) => s.e === "stroke"))} points`);
  }],
  ["how light the screen is, and a picture file", async () => {
    await windowDoes("places");
    const [x, y, w, h] = up().places.Halves as number[];
    const g = await hands.grey({ x: x! + 4, y: y! + 50, w: w! - 8, h: h! - 56 }, 8, 1);
    expect(g.w === 8 && g.d[0]! < 60 && g.d[7]! > 200, `black then white: ${Array.from(g.d)}`);
    const file = path.join(os.tmpdir(), `impex-halves-${process.pid}.png`);
    execFileSync("convert", ["-size", "40x40", "xc:black", "-fill", "white", "-draw", "rectangle 20,0 39,39", file]);
    const pic = await code(hands.picture(fs.readFileSync(file), 2, 1).then((p) => { expect(p.d[0]! < 60 && p.d[1]! > 200, `the picture: ${Array.from(p.d)}`); }));
    fs.rmSync(file, { force: true });
    expect(pic === "done" || pic === "failed", pic);
    return pic === "done" ? "pictures are read" : `pictures are not read here (${pic}): no gdk-pixbuf`;
  }],
  ["for games: a key stays down as long as it should, and the mouse turns from where it is", async () => {
    await formToFront();
    await hands.click(mid("Question"), "left", 1);
    const n = seen.filter((s) => s.e === "key" && s.k === "w").length, t = Date.now();
    await hands.hold(["w"], 700);
    expect(Date.now() - t >= 650, `it held for ${Date.now() - t} ms`);
    expect(seen.filter((s) => s.e === "key" && s.k === "w").length > n, "the key did not arrive");
    const a = await hands.cursor(); await hands.turn(40, -25); const b = await hands.cursor();
    expect(Math.abs(b.x - a.x - 40) <= 2 && Math.abs(b.y - a.y + 25) <= 2, `turned from ${JSON.stringify(a)} to ${JSON.stringify(b)}`);
  }],
  ["copy and paste, and the number of the clipboard changes with a copy", async () => {
    await empty(); await hands.click(mid("Your name"), "left", 1);
    await hands.type("copy me", "enter"); await until("written", 3000, () => text() === "copy me");
    const before = (await hands.front()).clip;
    await press("ctrl+a"); await press("ctrl+c"); await sleep(400);
    const after = (await hands.front()).clip;
    await press("end"); await press("ctrl+v");
    await until("pasted", 3000, () => text() === "copy mecopy me").catch(() => { throw new Error(`after the paste: ${JSON.stringify(text())}`); });
    expect(before !== undefined && after !== undefined && after !== before, `the clipboard's number: ${before} then ${after}`);
  }],
  ["Caps Lock is on: what it types still has the case that was asked for, also a capital letter this keyboard does not have", async () => {
    await empty(); await hands.click(mid("Your name"), "left", 1);
    await hands.type("Hello Жук", "enter"); await until("written", 4000, () => text() === "Hello Жук").catch(() => { throw new Error(`without Caps Lock: ${JSON.stringify(text())}`); });
    xdo("key", "Caps_Lock"); await sleep(2600); // the helper takes xdotool for the user: it waits until they are done
    try {
      await empty(); await hands.click(mid("Your name"), "left", 1);
      await hands.type("Hello Жук", "enter"); await until("written", 4000, () => text() === "Hello Жук").catch(() => { throw new Error(`with Caps Lock: ${JSON.stringify(text())}`); });
    } finally { xdo("key", "Caps_Lock"); await sleep(2600); }
  }],
  ["the user takes the mouse: it lets go at once, and says when they are done", async () => {
    await arm([], "deliberate");
    const taken = count("taken"), idle = count("idle");
    const going = code(hands.move({ x: 1100, y: 800 }));
    await sleep(60); xdo("mousemove_relative", "--", "-90", "-70"); await sleep(40); xdo("mousemove_relative", "--", "-60", "-40");
    expect(await going === "taken", `the move ended as "${await going}"`);
    expect(count("taken") === taken + 1, "no word that the user took over");
    expect(await code(hands.click(mid("Send"), "left", 1)) === "taken", "it clicked while the user had the mouse");
    await until("the user is done", 6000, () => count("idle") > idle);
    await arm();
    expect(await code(hands.move(mid("Send"))) === "done", "it did not go on after the user was done");
  }],
  ["the user types: the same", async () => {
    await empty(); await hands.click(mid("Your name"), "left", 1);
    const taken = count("taken");
    const going = code(hands.type("a long sentence that takes its time to be written out in full, letter by letter. ".repeat(4), "enter"));
    await sleep(250); xdo("key", "shift");
    expect(await going === "taken", `the writing ended as "${await going}"`);
    expect(count("taken") === taken + 1 && text().length < 300, `it wrote on: ${text().length} letters`);
    await until("done", 6000, () => count("idle") > 0 && events.at(-1)!.ev === "idle"); await arm();
  }],
  ["while a question waits, the user's mouse is not taking over, and a click elsewhere is noticed", async () => {
    const taken = count("taken"), elsewhere = count("elsewhere");
    hands.watch(false); await sleep(100);
    const p = mid("Question"); xdo("mousemove", String(p.x), String(p.y)); xdo("click", "1"); await sleep(400);
    expect(count("taken") === taken, "the user's click on the question counted as taking over");
    expect(count("elsewhere") === elsewhere + 1, `${count("elsewhere") - elsewhere} words of a click elsewhere`);
    hands.watch(true); await sleep(100); await arm();
  }],
  ["Esc twice stops everything until it is asked again; its own Esc does not", async () => {
    const stops = count("stop");
    await press("escape"); await press("escape"); await sleep(300);
    expect(count("stop") === stops, "its own Esc stopped it");
    xdo("key", "Escape"); await sleep(120); xdo("key", "Escape");
    await until("the stop", 2000, () => count("stop") === stops + 1);
    expect(await code(hands.click(mid("Send"), "left", 1)) === "stopped", "it clicked after the stop");
    await sleep(1600); await arm();
    expect(await code(hands.move(mid("Send"))) === "done", "it did not come back");
  }],
  ["what was looked at is compared right before the button or a letter goes down", async () => {
    await formToFront();
    const looked = await hands.at(mid("Send")), n = clicks("Send");
    await windowDoes("rename");
    expect(await code(hands.click(mid("Send"), "left", 1, was({ control: looked, front: looked.front }))) === "changed", "it pressed a button that had changed its name");
    expect(clicks("Send") === n, "the press arrived");
    await windowDoes("name back");
    expect(await code(hands.click(mid("Send"), "left", 1, was({ control: looked, front: looked.front }))) === "done", "it did not press the same button");
    await empty(); await hands.click(mid("Your name"), "left", 1);
    const f = await hands.focus();
    expect(f.control?.type === "Edit" && f.control.name === "Your name", `what has the keyboard: ${JSON.stringify(f)}`);
    await windowDoes("dialog");
    await until("the question in front", 5000, async () => (await hands.front()).title === "Sure?");
    expect(await code(hands.type("never", "enter", was(f))) === "changed", "it wrote into another window");
    expect(await code(hands.keys([["enter"]], was(f))) === "changed", "it pressed Enter in another window");
    expect(!seen.some((s) => s.e === "answer"), "\"Yes, delete\" was pressed");
    const box = await hands.box();
    const has = await hands.focus();
    expect(box.texts.some((t) => /Delete everything/.test(t)) && box.buttons.includes("No") && has.control?.name === "Yes, delete" && has.control.type === "Button", `the question: ${JSON.stringify(box)}, the keyboard: ${JSON.stringify(has.control)}`);
    const no = (await hands.controls(WHOLE)).items.find((i) => i.name === "No" && i.type === "Button");
    expect(Boolean(no), "no button \"No\" in the list");
    await hands.click({ x: no!.x, y: no!.y }, "left", 1);
    await until("the answer no", 3000, () => seen.some((s) => s.e === "answer" && s.v === 0));
  }],
  ["IMPEX's own window is never pressed or written in", async () => {
    await formToFront();
    await arm([up().pid as number]);
    const n = clicks("Send"), f = await hands.front();
    expect(f.own === true, `the front: ${JSON.stringify(f)}`);
    expect(await code(hands.click(mid("Send"), "left", 1)) === "own", "it pressed IMPEX's own window");
    expect(await code(hands.type("no", "enter")) === "own", "it wrote into IMPEX's own window");
    expect(clicks("Send") === n, "the press arrived");
    await arm();
  }],
  ["passwords are noticed wherever they can be seen, also a moment later, and not when they are covered", async () => {
    const t0 = Date.now(); await sleep(1300);
    expect(await hands.secret(t0) === "", `a password without a vault: ${await hands.secret(t0)}`);
    const vaultSeen: Array<Record<string, any>> = [], vault = run(PYTHON, [path.join(import.meta.dirname, "linux", "window.py"), "vault"], "pipe"); lines(vault, vaultSeen);
    await until("the vault", 20_000, () => vaultSeen.length > 0); await sleep(1500);
    const f = await hands.front();
    expect(isPasswordWindow(f), `not known as a password window: ${JSON.stringify(f)}`);
    expect(await hands.secret(t0) !== "", "the vault was not noticed");
    const cover = run(PYTHON, [WINDOW, "cover"], "pipe"), coverSeen: Array<Record<string, any>> = []; lines(cover, coverSeen);
    await until("the cover", 20_000, () => coverSeen.length > 0);
    const where = xdo("search", "--name", "^KeePassXC").split("\n")[0]!, geo = xdo("getwindowgeometry", "--shell", where);
    const gx = Number(/X=(-?\d+)/.exec(geo)![1]), gy = Number(/Y=(-?\d+)/.exec(geo)![1]);
    const c = xdo("search", "--name", "^Cover$").split("\n")[0]!;
    xdo("windowmove", c, String(gx - 40), String(gy - 60)); xdo("windowsize", c, "700", "600"); xdo("windowactivate", c); await sleep(2500);
    const t1 = Date.now(); await sleep(1500);
    expect(await hands.secret(t1) === "", `a covered vault counted: ${await hands.secret(t1)}`);
    expect(await hands.secret(t0) !== "", "what was seen before is forgotten");
    vault.kill(); cover.kill(); await sleep(600);
  }],
  ["with computer control off it only looks, and does not claim to know what was before it looked", async () => {
    const eyes = startHands({ eyesOnly: true, onEvent: () => {} });
    try {
      eyes.guard([]);
      expect(await code(eyes.secret(Date.now() - 60_000)) !== "done", "it claimed to know what was a minute ago");
      await sleep(1500); const t = Date.now(); await sleep(1300);
      expect(await eyes.secret(t) === "", "a password where none is");
    } finally { eyes.close(); }
  }],
  ["a terminal is known as one; an app that is not there, a key that is not there", async () => {
    expect(isTerminal({ app: linuxApp("gnome-terminal-server", ""), title: "me@pc: ~" }), "gnome-terminal is no terminal");
    expect(await code(hands.open("no such program anywhere")) === "failed", "it opened a program that is not there");
    expect(await code(hands.keys([["nosuchkey"]])) === "failed", "it pressed a key that is not there");
  }],
  ["a real page in a Chromium browser, started as a person starts it: its fields by name, an answer chosen, written and sent", async () => {
    const browser = [process.argv.find((a) => a.startsWith("--browser="))?.slice(10), "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", ...(fs.existsSync("/opt/pw-browsers") ? fs.readdirSync("/opt/pw-browsers").filter((n) => /^chromium-\d+$/.test(n)).flatMap((n) => ["chrome-linux64", "chrome-linux"].map((f) => `/opt/pw-browsers/${n}/${f}/chrome`)) : [])].find((b) => b && fs.existsSync(b));
    if (!browser) { if (process.env.CI) throw new Error("no Chromium browser on this machine"); return "SKIPPED: no Chromium browser here"; }
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "impex-page-")), page = path.join(folder, "page.html");
    fs.writeFileSync(page, `<!doctype html><title>Quiz page</title><body style="font:16px sans-serif"><h1>Question 1</h1><p>What is 2 + 2?</p>
<label><input type=radio name=a value=3> 3</label><br><label><input type=radio name=a value=4> 4</label><br>
<label>Your name <input id=n></label> <input type=password aria-label="Secret" value="hunter2"><br>
<select aria-label="Colour"><option>Red<option>Green</select>
<button onclick="document.title='sent '+document.getElementById('n').value+' '+(document.querySelector('input[name=a]:checked')||{}).value">Submit answer</button></body>`);
    // No switch that turns its descriptions on: a person's browser has none either. A sandbox it cannot have as root in a container.
    const chrome = run(browser, [...(process.getuid!() === 0 ? ["--no-sandbox"] : []), "--no-first-run", "--no-default-browser-check", `--user-data-dir=${path.join(folder, "profile")}`, "--window-size=1000,700", "--window-position=120,60", `file://${page}`]);
    try {
      let items: Awaited<ReturnType<typeof hands.controls>>["items"] = [];
      const ms = await until("the page's own description", 60_000, async () => { try { items = (await hands.controls(WHOLE, undefined, true)).items; } catch { items = []; } return items.some((i) => i.name === "Submit answer"); });
      const by = (name: string, type: string) => { const i = items.find((x) => x.name === name && x.type === type); if (!i) throw new Error(`no ${type} "${name}" in ${JSON.stringify(items.map((x) => `${x.type} ${x.name}`))}`); return { x: i.x, y: i.y, pos: i.pos, size: i.size, set: i.set }; };
      const f = await hands.front();
      expect(f.app === "chrome" && /^Quiz page/.test(f.title), `the browser: ${JSON.stringify(f)}`);
      expect(items.some((i) => i.type === "Text" && i.name === "What is 2 + 2?"), "the question's words are not in the list");
      const four = by("4", "RadioButton"), name = by("Your name", "Edit"), secret = by("Secret", "Edit"), colour = by("Colour", "ComboBox"), send = by("Submit answer", "Button");
      expect(four.pos === 2 && four.size === 2 && four.set === false, `the answer 4: ${JSON.stringify(four)}`);
      const s = await hands.at({ x: secret.x, y: secret.y }), c = await hands.at({ x: colour.x, y: colour.y });
      expect(s.password === true, `the password field: ${JSON.stringify(s)}`);
      expect(c.type === "ComboBox" && c.name === "Colour", `the closed list: ${JSON.stringify(c)}`);
      await hands.click({ x: four.x, y: four.y }, "left", 1);
      await hands.click({ x: name.x, y: name.y }, "left", 1);
      const has = await hands.focus();
      expect(has.control?.type === "Edit" && has.control.name === "Your name", `what has the keyboard: ${JSON.stringify(has.control)}`);
      await hands.type("Ada", "enter", was(has));
      const now = (await hands.controls(WHOLE)).items;
      expect(now.find((i) => i.name === "4" && i.type === "RadioButton")?.set === true && now.find((i) => i.name === "Your name" && i.type === "Edit")?.set === true, `after answering: ${JSON.stringify(now.filter((i) => i.set !== undefined))}`);
      const box = await hands.box({ x: send.x, y: send.y });
      expect(box.texts.includes("What is 2 + 2?") && Boolean(box.fields?.includes("Ada")) && Boolean(box.fields?.includes("Red")) && !JSON.stringify(box).includes("hunter2"), `around the button: ${JSON.stringify(box)}`);
      const looked = await hands.at({ x: send.x, y: send.y });
      await hands.click({ x: send.x, y: send.y }, "left", 1, was({ control: looked, front: looked.front }));
      await until("the page took it", 5000, async () => /^sent Ada 4/.test((await hands.front()).title)).catch(async () => { throw new Error(`the page says: ${(await hands.front()).title}`); });
      return `${path.basename(path.dirname(browser))}/${path.basename(browser)} described its page after ${ms} ms`;
    } finally { chrome.kill(); await sleep(500); fs.rmSync(folder, { recursive: true, force: true }); await formToFront().catch(() => {}); }
  }],
  ["it ends when IMPEX ends", async () => {
    const before = execFileSync("pgrep", ["-f", "linux/hands.py"], { encoding: "utf8" }).trim().split("\n").length;
    hands.close(); await sleep(800);
    let after = 0; try { after = execFileSync("pgrep", ["-f", "linux/hands.py"], { encoding: "utf8" }).trim().split("\n").filter(Boolean).length; } catch { /* none left */ }
    expect(after < before, `${after} helpers left of ${before}`);
    hands = startHands({ onEvent: (e) => events.push(e) }); await arm();
  }],
];

for (const [name, step] of steps) {
  if (only && !name.includes(only) && name !== steps[0]![0]) continue;
  const t = Date.now();
  try { const note = await step(); console.log(`  ok  ${name} (${Date.now() - t} ms)${note ? `\n      ${note}` : ""}`); }
  catch (e) {
    failed++; console.log(`  NO  ${name} (${Date.now() - t} ms)\n      ${e instanceof Error ? e.message : String(e)}`);
    try { hands.watch(true); await sleep(1700); await arm(); } catch { /* the next step says so */ }
  }
}
hands.close();
for (const p of started) p.kill();
console.log(failed ? `\n${failed} of ${steps.length} failed` : `\nall ${only ? "chosen " : ""}steps passed`);
process.exit(failed ? 1 : 0);

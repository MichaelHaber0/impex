// The Mac helper of IMPEX Dive on a real Mac (ADR-0463), as dive-hands-check.ts does it on Windows: the real mouse and keyboard against a
// window of its own (scripts/mac/window.swift), a second program that plays the user, Finder, TextEdit and Chrome. In CI only: it moves the mouse.
//
//   node scripts/build-mac-hands.ts && node scripts/dive-hands-check-mac.ts [--only=<words of a step>]
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { inView } from "../src/dive/answers.ts";
import { arrived, inked, simpler, thickness, type Stroke } from "../src/dive/sketch.ts";
import { HandsError, startHands, was, type HandsEvent } from "../src/dive/hands.ts";
import { macKeys } from "../src/dive/mac/keys.ts";
import { parseKeys } from "../src/dive/actions.ts";
import { isPasswordWindow, isTerminal } from "../src/dive/policy.ts";

if (process.platform !== "darwin" || !process.env.CI) {
  console.error("This moves the real mouse and keyboard of a Mac: it runs in CI only.");
  process.exit(2);
}
const only = process.argv.find((a) => a.startsWith("--only="))?.slice(7);
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "impex-hands-"));
const pictures = path.resolve("dive-pictures");
fs.mkdirSync(pictures, { recursive: true });
const shot = (name: string) => { try { execFileSync("/usr/sbin/screencapture", ["-x", path.join(pictures, `mac-${process.arch}-${name}.png`)]); } catch { console.log(`      no picture ${name}`); } };
const program = path.join(folder, "Hands check");
execFileSync("/usr/bin/xcrun", ["swiftc", "-swift-version", "5", path.join(import.meta.dirname, "mac", "window.swift"), "-o", program], { stdio: "inherit" });
const start = (what: string): ChildProcess => spawn(program, [what], { stdio: ["pipe", "pipe", "inherit"] });
const until = async (what: string, ms: number, ok: () => boolean) => { const t = Date.now(); while (!ok()) { if (Date.now() - t > ms) throw new Error(`not within ${ms} ms: ${what}`); await sleep(20); } return Date.now() - t; };
const counted = (p: ChildProcess) => { const c = { n: 0 }; p.stdout!.setEncoding("utf8").on("data", (d: string) => { c.n += d.split("\n").length - 1; }); return c; };

const vault = start("vault"), vaultDid = counted(vault), user = start("user"), did = counted(user);
await until("the vault", 20_000, () => vaultDid.n > 0);
const form = start("window");
const vaultDoes = async (what: string) => { const n = vaultDid.n; vault.stdin!.write(`${what}\n`); await until(`the vault: ${what}`, 10_000, () => vaultDid.n > n); await sleep(what === "small" ? 1500 : 300); };
const theUser = async (what: string) => { const n = did.n; user.stdin!.write(`${what}\n`); await until(`the user did "${what}"`, 5000, () => did.n > n); };
const seen: Array<Record<string, any>> = [];
let rest = "";
form.stdout!.setEncoding("utf8").on("data", (d: string) => { rest += d; const lines = rest.split("\n"); rest = lines.pop()!; for (const l of lines) if (l.trim().startsWith("{")) seen.push(JSON.parse(l) as Record<string, any>); });
const windowDoes = async (what: string) => { const n = seen.length; form.stdin!.write(`${what}\n`); await until(`the window: ${what}`, 5000, () => seen.slice(n).some((s) => s.e === "did" && s.v === what)); await sleep(200); };
const expect = (ok: boolean, what: string) => { if (!ok) throw new Error(what); };
const code = (p: Promise<unknown>) => p.then(() => "done", (e: unknown) => (e instanceof HandsError ? e.code : String(e)));

const events: HandsEvent[] = [];
const count = (ev: string) => events.filter((e) => e.ev === ev).length;
let failed = 0;
let hands = startHands({ onEvent: (e) => { events.push(e); if (e.ev === "access" || e.ev === "gone") console.log(`      ${JSON.stringify(e)}`); } });
const up = () => seen.find((s) => s.e === "up")!;
const mid = (name: string) => { const [x, y, w, h] = up().places[name] as number[]; return { x: Math.round(x! + w! / 2), y: Math.round(y! + h! / 2) }; };
const text = () => String(seen.findLast((s) => s.e === "text")?.v ?? "");
const clicks = (b: string) => seen.filter((s) => s.e === "click" && s.b === b).length;
const arm = (own: number[] = [], speed: "deliberate" | "balanced" | "fast" = "balanced") => hands.arm({ own, speed });
/** As a model writes them. */
const press = (words: string, terminal = false) => hands.keys(parseKeys(macKeys(words, terminal)));
const empty = async () => { await hands.click(mid("Your name"), "left", 1); await press("cmd+a delete"); await sleep(150); };
const aside = () => { const said = execFileSync(program, ["aside", "com.apple.TextEdit"], { encoding: "utf8" }).trim(); if (said.replace(/size 0, place 0/g, "").trim()) console.log(`      TextEdit's windows: ${said}`); };
const theDock = () => execFileSync(program, ["dock"], { encoding: "utf8" }).trim();
const quit = async (name: string) => { try { execFileSync("/usr/bin/pkill", ["-x", name]); } catch { /* it is not there */ } await sleep(700); };
const WHOLE = { x: 0, y: 0, w: 4000, h: 3000 };
const inFront = async (app: string, ms = 15_000) => { for (const t = Date.now(); ; await sleep(200)) { const f = await hands.front(); if (f.app === app) return f; if (Date.now() - t > ms) throw new Error(`${app} did not come to the front: ${JSON.stringify(f)}`); } };

const steps: Array<[string, () => Promise<string | void>]> = [
  ["it starts, and macOS lets it", async () => {
    const t = Date.now(); hands.guard([]); await arm(); const ms = Date.now() - t;
    await until("the window", 30_000, () => Boolean(up())); await until("the user", 30_000, () => did.n > 0);
    console.log(`      the window: ${JSON.stringify(up())}`);
    await until("what macOS allows", 5000, () => count("access") > 0);
    const a = events.findLast((e) => e.ev === "access") as { control: boolean; screen: boolean };
    expect(a.control && a.screen, `this Mac does not allow it: ${JSON.stringify(a)}`);
    return `${ms} ms from the start to the first answer`;
  }],
  ["it knows what is under a point, and finds a small miss again", async () => {
    const at = await hands.at(mid("Press me"));
    expect(at.name === "Press me" && at.type === "Button" && at.front.title === "Hands check" && at.front.mac === true && Boolean(at.front.win), JSON.stringify(at));
    const p = mid("Press me"), beside = await hands.at({ x: p.x, y: p.y + 26 }, "Press me button");
    expect(beside.name === "Press me" && Math.abs(beside.y - p.y) < 12, `beside it: ${JSON.stringify(beside)}`);
    const secret = await hands.at(mid("Password")), field = await hands.at(mid("Your name")), list = await hands.at(mid("Choice"));
    expect(secret.password === true && secret.type === "Edit", `the password field: ${JSON.stringify(secret)}`);
    expect(field.type === "Edit" && field.name === "Your name" && field.lines === true, `the high field: ${JSON.stringify(field)}`);
    expect(list.type === "ComboBox", `the closed list: ${JSON.stringify(list)}`);
  }],
  ["click, right click, double click", async () => {
    const t = Date.now();
    await hands.click(mid("Press me"), "left", 1);
    const ms = Date.now() - t;
    await until("the click", 3000, () => clicks("left") === 1);
    await hands.click(mid("Press me"), "right", 1);
    await until("the right click", 3000, () => clicks("right") === 1);
    await hands.click(mid("Press me"), "left", 2);
    await until("the double click", 3000, () => seen.some((s) => s.e === "click" && s.n === 2));
    return `the first took ${ms} ms`;
  }],
  ["writing, with letters no keyboard has and a new line, and deleting it again", async () => {
    await hands.click(mid("Your name"), "left", 1);
    const focus = await hands.focus();
    expect(focus.control?.name === "Your name" && !focus.control.password, JSON.stringify(focus));
    const words = "Grüße, wörld! 123 @#€ \"x\" 日本 🙂\nline 2";
    expect((await hands.type(words, "enter")) === words.length, "the count");
    await until("the words", 5000, () => text() === words).catch(() => { throw new Error(`it says ${JSON.stringify(text())}`); });
    await press("ctrl+a delete"); // as on Windows
    await until("nothing", 5000, () => text() === "");
    await hands.click(mid("Password"), "left", 1);
    expect((await hands.focus()).control?.password === true, "the password field is not known as one once it has the keyboard");
  }],
  ["the list of controls", async () => {
    const t = Date.now();
    const { front, items } = await hands.controls(WHOLE);
    const names = items.map((i) => i.name);
    expect(front.title === "Hands check" && ["Press me", "Delete account", "Your name", "Password", "Edit"].every((n) => names.includes(n)), JSON.stringify(items.slice(0, 40)));
    expect(names.some((n) => /Line 1$/.test(n)) && !names.some((n) => /Line 150/.test(n)), `the long list: ${JSON.stringify(names)}`);
    const found = (await hands.controls(WHOLE, "delete account")).items;
    expect(found.length === 1 && found[0]!.name === "Delete account", JSON.stringify(found));
    return `${items.length} in ${Date.now() - t} ms`;
  }],
  ["scrolling and dragging", async () => {
    await hands.scroll(mid("Numbers"), 3);
    await until("down", 3000, () => seen.filter((s) => s.e === "wheel").reduce((n, s) => n + Number(s.v), 0) < 0);
    const [x, y, w] = up().frame as number[], title = { x: Math.round(x! + w! / 2 + 120), y: Math.round(y! + 12) };
    const moved = (dx: number, dy: number) => () => { const a = seen.findLast((s) => s.e === "at"); return Boolean(a) && Math.abs(a!.x - x! - dx) <= 3 && Math.abs(a!.y - y! - dy) <= 3; };
    // To the left: at the edge of the screen macOS holds a window back or lets it jump 16 points, now and then.
    await hands.drag(title, { x: title.x - 90, y: title.y + 60 });
    await until("the window moved", 3000, moved(-90, 60)).catch(() => { throw new Error(`it is at ${JSON.stringify(seen.findLast((s) => s.e === "at"))}`); });
    await hands.drag({ x: title.x - 90, y: title.y + 60 }, title);
    await until("the window is back", 3000, moved(0, 0));
  }],
  ["for games: a key stays down as long as it should and is let go with Stop, and the mouse turns from where it is", async () => {
    await arm();
    await hands.click(mid("One line"), "left", 1);
    const of = (e: string) => seen.filter((s) => s.e === e).length;
    let began = Date.now();
    await hands.hold(["f7"], 900);
    const long = Date.now() - began;
    await until("down and up", 3000, () => of("keydown") === 1 && of("keyup") === 1);
    expect(long >= 880 && long < 4000, `held for ${long} ms`);
    began = Date.now();
    const held = code(hands.hold(["f7"], 20_000));
    await until("down again", 5000, () => of("keydown") === 2);
    hands.stop();
    expect(await held === "stopped", "Stop did not end it");
    await until("let go", 2000, () => of("keyup") === 2);
    const stopped = Date.now() - began;
    await arm();
    const a = await hands.cursor();
    await hands.turn(-120, 60);
    await sleep(100);
    const b = await hands.cursor();
    expect(Math.abs(a.x - b.x - 120) < 4 && Math.abs(b.y - a.y - 60) < 4, `the mouse went from ${JSON.stringify(a)} to ${JSON.stringify(b)}`);
    return `held ${long} ms; let go ${stopped} ms after the start by Stop`;
  }],
  ["the number of the clipboard changes with a copy, and only then; copy and paste with either key", async () => {
    await arm();
    await hands.click(mid("One line"), "left", 1);
    await hands.type("copy this", "enter");
    const clip = async () => { await sleep(200); return (await hands.front()).clip; };
    const before = await clip();
    await press("cmd+a ctrl+c");
    const first = await clip(), still = await clip();
    expect(first !== undefined && first !== before && first === still, `${before}, ${first}, ${still}`);
    await empty();
    await press("ctrl+v");
    await until("it is pasted", 3000, () => text() === "copy this");
    await empty();
    await hands.click(mid("One line"), "left", 1);
    await press("cmd+a delete");
  }],
  ["the user takes the mouse: it lets go at once, and says when they are done", async () => {
    await arm([], "deliberate");
    await empty();
    const typing = code(hands.type("a".repeat(300), "enter"));
    await until("some letters", 5000, () => text().length > 5);
    const t = Date.now();
    await theUser("move 30 10");
    expect((await typing) === "taken", `it ended as ${await typing}`);
    const ms = Date.now() - t, n = text().length;
    await sleep(400);
    expect(text().length <= n + 1 && n < 300, `it wrote on: ${n} then ${text().length}`);
    expect(count("taken") === 1, `taken was said ${count("taken")} times`);
    const quiet = await until("idle", 5000, () => count("idle") === 1);
    await hands.click(mid("Press me"), "left", 1);
    return `stopped within ${ms} ms, idle ${quiet} ms later`;
  }],
  ["the user types: the same; a nudge of the desk is nothing", async () => {
    await arm();
    await theUser("move 1 0");
    expect((await code(hands.move({ x: 300, y: 300 }))) === "done", "a nudge counted as taking over");
    const before = count("taken");
    await theUser("key 0");
    await until("taken", 2000, () => count("taken") === before + 1);
    expect((await code(hands.click(mid("Press me"), "left", 1))) === "taken", "it clicked while the user typed");
    await until("idle", 5000, () => count("idle") === 2);
  }],
  ["while a question waits, the user's mouse is not taking over", async () => {
    const before = count("taken");
    hands.watch(false);
    await theUser("move 20 20");
    await sleep(300);
    expect(count("taken") === before, "it counted");
    hands.watch(true);
    expect((await code(hands.click(mid("Press me"), "left", 1))) === "done", "it could not go on");
  }],
  ["Esc twice stops everything until it is asked again; its own Esc does not", async () => {
    await press("esc esc");
    await sleep(200);
    expect(count("stop") === 0, "its own Esc stopped it");
    await theUser("key 53");
    await theUser("key 53");
    await until("stop", 2000, () => count("stop") === 1);
    expect((await code(hands.click(mid("Press me"), "left", 1))) === "stopped", "it clicked after the stop");
    await arm();
    expect((await code(hands.click(mid("Press me"), "left", 1))) === "done", "it did not wake");
    hands.stop();
    expect((await code(hands.type("x", "enter"))) === "stopped", "Stop did not stop it");
  }],
  ["what was looked at is compared right before the button or a letter goes down", async () => {
    await arm();
    const at = await hands.at(mid("Press me")), looked = was({ control: at, front: at.front }), n = clicks("left");
    expect((await code(hands.click(mid("Delete account"), "left", 1, looked))) === "changed", "another button was pressed");
    expect((await code(hands.click(mid("Press me"), "left", 1, { ...looked, win: 1 }))) === "changed", "another window was no difference");
    expect(clicks("left") === n, "it pressed all the same");
    expect((await code(hands.click(mid("Press me"), "left", 1, looked))) === "done", "the right one was not pressed");
    await hands.click(mid("One line"), "left", 1);
    await press("cmd+a delete");
    const focus = await hands.focus();
    expect((await code(hands.type("x", "enter", looked))) === "changed", "it wrote into a field nobody had looked at");
    expect((await code(hands.type("abc def", "enter", was(focus)))) === "done", "it did not write");
    const after = await hands.focus();
    expect(focus.control?.h !== undefined && focus.control.h < 60 && focus.control.value === "" && after.control?.value === "abc def", JSON.stringify([focus.control, after.control]));
    const box = await hands.box(mid("Delete account")), here = await hands.box();
    expect(box.texts.includes("Really delete it?") && box.buttons.includes("Press me") && here.buttons.includes("Delete account"), JSON.stringify([box, here]));
    return `the box says ${JSON.stringify(box)}`;
  }],
  ["a window that comes in front while it writes gets one letter at most", async () => {
    await arm([], "deliberate");
    await empty();
    const typing = code(hands.type("y".repeat(400), "enter"));
    await sleep(600);
    await windowDoes("popup");
    const ended = await typing;
    await sleep(400);
    const got = String(seen.findLast((s) => s.e === "popup")?.v ?? "");
    await windowDoes("popdown");
    expect(ended === "moved" && got.length <= 1, `it ended as ${ended}, and the box got ${JSON.stringify(got)}`);
    await arm();
    await empty();
    return got ? "one letter was under way" : "none";
  }],
  ["IMPEX's own window is never pressed or written in, and the one behind it is found", async () => {
    const pid = up().pid as number;
    await arm();
    expect(await hands.open("Notepad") === "TextEdit", "TextEdit was not opened");
    const note = await inFront("textedit");
    if (note.title === "Open") { await press("esc"); await sleep(500); }
    await press("cmd+n");
    await sleep(800);
    aside();
    await windowDoes("front");
    hands.close();
    await sleep(1200);
    hands = startHands({ onEvent: (e) => events.push(e) }); // a fresh one, which never saw TextEdit in front
    hands.guard([pid]);
    await arm([pid]);
    expect((await hands.at(mid("Press me"))).front.own === true, "it does not know its own window");
    expect((await code(hands.click(mid("Press me"), "left", 1))) === "own", "it pressed its own window");
    expect((await hands.front()).app === "textedit", `behind it: ${JSON.stringify(await hands.front())}`);
    const n = text();
    const wrote = await code(hands.type("to textedit", "enter"));
    expect(wrote === "done", `it could not write in the window behind: ${wrote}`);
    expect(text() === n, "it wrote into its own window");
    const there = await hands.focus();
    expect(there.front.app === "textedit" && there.control?.value?.toLowerCase() === "to textedit", JSON.stringify(there));
    shot("textedit");
    await press("cmd+a delete");
  }],
  ["the user writes into IMPEX's own box: nothing begins, and what they write while a step goes on comes back to the box", async () => {
    const pid = up().pid as number, field = mid("Your name");
    await arm();
    await windowDoes("front");
    await empty();
    await hands.open("TextEdit");
    await inFront("textedit");
    aside();
    await arm([pid], "deliberate");
    await theUser(`click ${field.x} ${field.y}`);
    await sleep(200);
    await theUser("key 45"); // n
    await until("their first letter", 3000, () => text() === "n").catch(() => { throw new Error(`in the box: ${JSON.stringify(text())}`); });
    const began = await code(hands.type("On my way", "enter"));
    expect(began === "typing", `it began to write while they were typing: ${began}`);
    await sleep(1600);
    const writing = code(hands.type("c".repeat(300), "enter"));
    await sleep(900);
    await theUser("key 31"); // o
    await theUser("key 13"); // w
    const ended = await writing;
    expect(ended === "taken" || ended === "moved", `the step ended as ${ended}`);
    await until("the rest of their word", 4000, () => text() === "now").catch(() => { throw new Error(`in the box: ${JSON.stringify(text())}`); });
    return `the step ended as "${ended}", the box has "${text()}"`;
  }],
  ["during a question a click elsewhere is noticed, one on IMPEX's own window is not", async () => {
    const pid = up().pid as number, own = mid("Your name");
    await sleep(1600);
    await arm([pid]);
    const before = count("elsewhere");
    hands.watch(false);
    await theUser(`click ${own.x} ${own.y}`);
    await sleep(300);
    expect(count("elsewhere") === before, "a click on IMPEX's own window counted");
    await theUser("click 900 620");
    await until("elsewhere", 2000, () => count("elsewhere") === before + 1);
    hands.watch(true);
    await quit("TextEdit");
    await arm();
    await windowDoes("front");
  }],
  ["passwords are noticed wherever they can be seen, also a moment later, and not when they are covered or small", async () => {
    await arm();
    await sleep(1200);
    const none = await hands.secret(Date.now());
    expect(none === "", `with nothing there: ${none}`);
    await vaultDoes("show");
    const t = Date.now();
    expect(await hands.secret(t) !== "", "the window with passwords is not noticed");
    shot("vault");
    await vaultDoes("cover");
    await sleep(300);
    expect(await hands.secret(t) !== "", "it was there a moment ago");
    const covered = await hands.secret(Date.now());
    expect(covered === "", `covered: ${covered}; ${theDock()}`);
    execFileSync("/usr/bin/open", ["-a", "Mission Control"]); // it shows all windows side by side, also the covered one
    await sleep(1500);
    const overview = await hands.secret(Date.now()), dock = theDock();
    shot("mission-control");
    execFileSync("/usr/bin/open", ["-a", "Mission Control"]);
    await sleep(1500);
    console.log(`      the Dock's windows in Mission Control: ${dock}, after it: ${theDock()}`);
    expect(overview !== "", `in Mission Control: nothing; ${dock}`);
    expect(await hands.secret(Date.now()) === "", "after Mission Control it is still seen");
    await vaultDoes("half");
    await sleep(200);
    expect(await hands.secret(Date.now()) !== "", "half covered");
    await vaultDoes("small");
    await sleep(500);
    const small = await hands.secret(Date.now());
    expect(small === "", `in the Dock: ${small}`);
    await vaultDoes("gone");
  }],
  ["with computer control off it only looks, and does not claim to know what was before it looked", async () => {
    const eyes = startHands({ eyesOnly: true, onEvent: () => {} });
    eyes.guard([]);
    expect(await code(eyes.secret(Date.now() - 60_000)) === "failed", "it said what was a minute ago");
    await sleep(500);
    expect(await eyes.secret(Date.now()) === "", "something is there");
    expect(await code(eyes.click({ x: 5, y: 5 }, "left", 1)) === "failed", "it clicked");
    eyes.close();
  }],
  ["Finder: files by their real names, what is chosen, and opening with cmd+o", async () => {
    const things = path.join(folder, "things");
    fs.mkdirSync(things);
    for (const f of ["letter.txt", "invoice.command", "README"]) fs.writeFileSync(path.join(things, f), "hello");
    execFileSync("/usr/bin/xcrun", ["SetFile", "-a", "E", path.join(things, "invoice.command")]); // its ending is hidden, as "Setup" of a download
    execFileSync("/usr/bin/open", [things]);
    const front = await inFront("explorer");
    await sleep(2500);
    shot("finder");
    const { items } = await hands.controls(WHOLE), names = items.map((i) => i.name);
    const item = items.find((i) => /^invoice/.test(i.name) && i.type !== "Edit");
    if (!item) console.log(execFileSync(program, ["tree", "com.apple.finder"], { encoding: "utf8" }));
    expect(Boolean(item), `the folder: ${JSON.stringify(items.slice(0, 60))}`);
    const at = await hands.at({ x: item!.x, y: item!.y });
    expect(at.name === "invoice.command" && at.type === "ListItem" && at.front.title === "things", JSON.stringify(at));
    const files = await hands.files(front.win!, at.name);
    expect(files.length === 1 && files[0]!.path.endsWith("/things/invoice.command"), JSON.stringify(files));
    const letter = items.find((i) => /^letter/.test(i.name) && i.type !== "Edit")!;
    await hands.click({ x: letter.x, y: letter.y }, "left", 1);
    await sleep(400);
    const focus = await hands.focus();
    expect(focus.control?.name === "letter.txt" && focus.control.type === "ListItem", `chosen: ${JSON.stringify(focus)}`);
    await press("cmd+o");
    let opened = await inFront("textedit");
    for (const t = Date.now(); !/letter/.test(opened.title) && Date.now() - t < 10_000; await sleep(300)) opened = await hands.front(); // its windows of the last time come first
    expect(/letter/.test(opened.title), JSON.stringify(opened));
    await quit("TextEdit");
    return names.filter((n) => /letter|invoice|README/.test(n)).join(", ");
  }],
  ["a terminal is known as one, and Control stops a program there", async () => {
    await hands.open("Terminal");
    const f = await inFront("terminal");
    await sleep(1500);
    const focus = await hands.focus();
    expect(isTerminal(f, focus.control), JSON.stringify(focus));
    await hands.type(`sleep 60; echo ended > ${path.join(folder, "ended")}\n`, "enter");
    await sleep(1000);
    await press("ctrl+c", true);
    await sleep(800);
    await hands.type(`echo alive > ${path.join(folder, "alive")}\n`, "enter");
    await until("the line after it", 5000, () => fs.existsSync(path.join(folder, "alive")));
    shot("terminal");
    await quit("Terminal");
  }],
  ["an app that is not there, a key that is not there", async () => {
    expect(await code(hands.open("Zebra Quest 9000")) === "failed", "it opened something");
    expect(await code(hands.keys([["ctrl", "ж"]])) === "failed", "it pressed something");
  }],
  ["a program that hangs: the right answer or none, never \"nothing is there\"", async () => {
    await windowDoes("front");
    form.stdin!.write("hang\n");
    await until("it hangs", 3000, () => seen.some((s) => s.e === "hangs"));
    const box = await hands.box(mid("Delete account")).then((b) => JSON.stringify(b), (e: unknown) => `none (${String(e).slice(0, 60)})`);
    expect(box.startsWith("none") || box.includes("Really delete it?"), box);
    await until("it goes on", 15_000, () => seen.some((s) => s.e === "did" && s.v === "hang"));
    return box;
  }],
  ["a real page in Chrome: a sign with a tip, a list, a drop place, a number that jumps to the password, a question of the browser", async () => {
    await openPage();
    const bin = await hands.at(on(42, 142));
    if (bin.type !== "Button") console.log(execFileSync(program, ["tree", "com.google.Chrome"], { encoding: "utf8" }));
    expect(bin.type === "Button" && /Delete all photos/.test(`${bin.name} ${bin.tip}`), `the sign: ${JSON.stringify(bin)}`);
    const list = await hands.at(on(180, 135));
    expect(list.type === "ComboBox", `the list: ${JSON.stringify(list)}`);
    const q = await hands.at(on(170, 80));
    expect(q.type === "Edit" && q.name === "Your question" && q.lines === true, `the big field: ${JSON.stringify(q)}`);
    const box = await hands.box(on(500, 140), true);
    expect(box.texts.some((t) => /Drop here to delete/.test(t)), `the drop place: ${JSON.stringify(box)}`);
    const tick = await hands.at(on(500, 332));
    expect(tick.type === "CheckBox" && /Delete all photos at once/.test(tick.name), `beside the tick box: ${JSON.stringify(tick)}`);
    const all = (await hands.controls(WHOLE)).items, bare = all.filter((i) => /^pick/.test(i.name)), seen = inView(all);
    console.log(`answers without a group: ${bare.map((i) => `${i.name} ${i.pos}/${i.size} ${i.set}`).join(", ")}`);
    expect(bare.length === 8 && [...seen.open, ...seen.maybe].some((n) => all[n]!.name === "pick 11"), `the second question of those is not taken for answered: ${JSON.stringify(bare)}`);
    const answers = all.filter((i) => /^choice/.test(i.name)), places = answers.map((i) => `${i.pos}/${i.size}`).join();
    expect(places === "1/3,2/3,3/3,1/3,2/3,3/3", `which answers belong together: ${JSON.stringify(answers)}`);
    await hands.click(on(60, 202), "left", 1);
    await hands.type("12345678", "enter").catch(() => {});
    await sleep(500);
    const title = (await hands.front()).title;
    expect(/nr=1234 code=0/.test(title), `the password field got something: ${title}`);
    await hands.click(on(450, 262), "left", 1);
    await sleep(1500);
    const { items } = await hands.controls(WHOLE);
    const ok = items.find((i) => i.name === "OK");
    expect(Boolean(ok), `the browser's question: ${JSON.stringify(items.slice(0, 30))}`);
    const asked = await hands.box({ x: ok!.x, y: ok!.y });
    expect(asked.texts.some((t) => /Delete this project for good/.test(t)), JSON.stringify(asked));
    shot("chrome");
    await press("esc");
    await sleep(400);
    return title;
  }],
  ["the browser's saved passwords are noticed", async () => {
    await press("cmd+l");
    await hands.type("chrome://password-manager/passwords\n", "enter");
    await sleep(3000);
    const front = await hands.front(), s = await hands.secret(Date.now());
    shot("chrome-passwords");
    expect(isPasswordWindow(front) && s !== "", `${JSON.stringify(front)}: ${s}`);
    await press("cmd+w");
    return `${front.title}: ${s}`;
  }],
  ["a drawing arrives where it should, and the user can stop it", async () => {
    await openPage("<!doctype html><title>Dive page canvas</title><body style='margin:0'><input aria-label='Your name here' style='position:absolute;left:20px;top:20px;width:200px;height:24px;box-sizing:border-box'><canvas id=c width=700 height=440 style='position:absolute;top:60px;left:20px'></canvas><script>const g=c.getContext('2d');g.lineWidth=2;let on=0;c.onmousedown=e=>{on=1;g.beginPath();g.moveTo(e.offsetX,e.offsetY)};c.onmousemove=e=>{if(on){g.lineTo(e.offsetX,e.offsetY);g.stroke()}};onmouseup=()=>on=0</script>");
    const strokes: Stroke[] = Array.from({ length: 30 }, (_, i) => simpler(Array.from({ length: 60 }, (_v, k) => (k % 2 ? 20 + i * 12 + Math.round(8 * Math.sin(k / 6)) : 20 + k * 9)), 0.7)); // as sketch() does
    const at = on(20, 60), part = { x: at.x, y: at.y, w: 600, h: 420 }, look = () => hands.grey(part, part.w, part.h);
    await hands.move(on(300, 30));
    await sleep(300);
    const before = await look(), front = await hands.front(), t = Date.now();
    await hands.strokes(at, front.win, strokes);
    const ms = Date.now() - t;
    await hands.move(on(300, 30));
    await sleep(500);
    const after = await look(), share = arrived(before, after, inked(strokes, part.w, part.h, before.w, before.h));
    shot("drawing");
    expect(share > 0.85, `${Math.round(share * 100)}% arrived in ${ms} ms`);
    const running = code(hands.strokes(at, front.win, [...strokes, ...strokes, ...strokes]));
    await sleep(300);
    await theUser("move 60 0");
    expect(await running === "taken", "the user moved the mouse and it went on drawing");
    return `${strokes.length} strokes in ${ms} ms, ${Math.round(share * 100)}% arrived, lines ${thickness(before, after, strokes, part.w, part.h).toFixed(1)} thick`;
  }],
];

let chrome: ChildProcess | undefined, origin = { x: 0, y: 0 };
const on = (x: number, y: number) => ({ x: origin.x + x, y: origin.y + y });
async function openPage(html = page()): Promise<void> {
  const file = path.join(folder, `page${Date.now()}.html`);
  fs.writeFileSync(file, html);
  await arm();
  chrome?.kill();
  await sleep(1000);
  chrome = spawn("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", [`--user-data-dir=${path.join(folder, `chrome${Date.now()}`)}`, "--no-first-run", "--no-default-browser-check", "--disable-sync", "--use-mock-keychain", "--password-store=basic", "--window-position=0,30", "--window-size=1000,700", pathToFileURL(file).href], { stdio: "ignore" });
  await until("Chrome's window", 60_000, () => Number(execFileSync(program, ["windows", "com.google.Chrome"], { encoding: "utf8" })) > 0).catch(() => { shot("page"); throw new Error("Chrome did not open"); });
  await hands.open("Google Chrome"); // it runs, and comes to the front
  for (const t = Date.now(); ; await sleep(500)) {
    const front = await hands.front();
    const first = /^Dive page/.test(front.title) ? (await hands.controls(WHOLE, "your name here").catch(() => ({ items: [] }))).items.find((i) => i.name === "Your name here") : undefined; // Chrome's own "You" is like it too
    if (first) { origin = { x: first.x - 120, y: first.y - 32 }; break; }
    if (Date.now() - t > 60_000) { shot("page"); throw new Error(`the page did not open: ${JSON.stringify(front)}`); }
  }
  await sleep(1000);
}
function page(): string {
  const stands = (x: number, y: number, w: number, h: number) => `style="position:absolute;box-sizing:border-box;left:${x}px;top:${y}px;width:${w}px;height:${h}px"`;
  return `<!doctype html><meta charset="utf-8"><title>Dive page nr= code=0</title><body style="margin:0;height:480px">
<input id="name" aria-label="Your name here" ${stands(20, 20, 200, 24)}><textarea id="q" aria-label="Your question" ${stands(20, 60, 300, 40)}></textarea>
<button title="Delete all photos" ${stands(20, 120, 44, 44)}>&#128465;</button><select aria-label="More" ${stands(100, 120, 160, 30)}><option>More</option><option>Delete all photos</option></select>
<input id="nr" maxlength="4" aria-label="Member number" ${stands(20, 190, 120, 24)}><input id="code" type="password" aria-label="Secret code" ${stands(200, 190, 120, 24)}>
<div ${stands(400, 60, 200, 160)}>Drop here to delete for good</div><button id="ask" ${stands(400, 250, 100, 24)}>Ask me</button>
<label ${stands(400, 320, 240, 24)}><input id="tick" type="checkbox"> Delete all photos at once</label>
${[0, 1].map((q) => [0, 1, 2].map((o) => `<label ${stands(700, 60 + q * 90 + o * 30, 200, 24)}><input type="radio" name="answer${q}"> choice ${q}${o}</label>`).join("")).join("")}
${[0, 1].map((q) => [0, 1, 2, 3].map((o) => `<div role="radio" tabindex="0" aria-checked="${q + o === 0}" ${stands(700, 250 + q * 110 + o * 20, 200, 18)}>pick ${q}${o}</div>`).join("")).join("")}
<script>const nr = document.querySelector("#nr"), code = document.querySelector("#code"), say = () => { document.title = "Dive page nr=" + nr.value + " code=" + code.value.length; };
nr.addEventListener("input", () => { say(); if (nr.value.length === 4) code.focus(); }); code.addEventListener("input", say);
document.querySelector("#ask").addEventListener("click", () => setTimeout(() => { document.title = "Dive page asked=" + confirm("Delete this project for good?"); }));</script>`;
}

if (only && !steps.some(([name]) => name.includes(only))) {
  console.error(`No step has the words "${only}" in its name.`);
  process.exit(2);
}
try {
  for (const [name, run] of steps) {
    if (only && name !== steps[0]![0] && !name.includes(only)) continue;
    const t = Date.now();
    try { const said = await run(); console.log(`PASS  ${name}${said ? `: ${said}` : ""} (${Date.now() - t} ms)`); } catch (e) {
      failed++;
      console.log(`FAIL  ${name}: ${e instanceof Error ? e.message : String(e)}`);
      shot(`failure-${failed}`);
      if (name === steps[0]![0]) break;
      if ((await code(hands.front())) === "gone") { console.log(JSON.stringify(events.findLast((x) => x.ev === "gone"))); hands = startHands({ onEvent: (x) => events.push(x) }); hands.guard([]); }
      await sleep(2000);
      await arm().catch(() => {});
    }
  }
} finally {
  hands.close();
  for (const p of [form, user, vault, chrome]) p?.kill();
}
await sleep(500);
process.exit(failed ? 1 : 0);

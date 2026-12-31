// IMPEX for Linux (ADR-0500) and Dive's hands there (ADR-0501): what can be told without a desktop. The real app is installed, updated and
// ended on GitHub's Linux in .github/workflows/pc-app.yml (scripts/check-linux-app.ts); the real mouse and keyboard run in
// .github/workflows/linux.yml (scripts/dive-hands-check-linux.ts).
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, type ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { PassThrough } from "node:stream";
import { archiveName, CHIPS, control, menuEntry, packageName } from "../../scripts/build-linux-app.ts";
import { appFiles } from "../../scripts/build-pc-app.ts";
import { testAuthority } from "../../scripts/pc-app-authority.ts";
import { desktopCommand } from "../../src/desktop/launch.ts";
import { LINUX_HELPER, linuxHandsCommand, linuxHandsEnv, startHands } from "../../src/dive/hands.ts";
import { linuxApp, noLinuxHands } from "../../src/dive/linux/apps.ts";
import { isPasswordWindow, isTerminal } from "../../src/dive/policy.ts";
import { installedAt } from "../../src/setup/installed.ts";

const ROOT = path.resolve(import.meta.dirname, "../..");
const load = createRequire(import.meta.url);
const { createUpdates, SHELL } = load("../../src/desktop/mac/updates.cjs") as { createUpdates(o: object): { newest(ms: number): Promise<{ version: string }> }; SHELL: number };
const folder = (t: TestContext) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "impex-linux-")); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };

test("each kind of app takes only its own releases", { skip: process.platform === "win32" && "its openssl" }, async (t) => {
  const dir = folder(t), { sign, ...who } = testAuthority(dir);
  const files = new Map<string, string>();
  const trust = { feed: "https://feed", ...who, repository: "42" };
  const updates = (kind?: string) => createUpdates({ home: path.join(dir, "home"), trust, arch: "x64", ...(kind ? { kind } : {}), fetch: async (url: string) => { const body = files.get(path.basename(url)); return new Response(body ?? null, { status: body ? 200 : 404 }); } });
  const publish = (kind: string, product: string) => { const m = JSON.stringify({ product, version: "1.0.5", commit: "c", shell: SHELL, parts: { x64: [], arm64: [] } }); files.set(`manifest-${kind}.json`, m); files.set(`manifest-${kind}.sigstore.json`, sign(m, "github")); };
  await assert.rejects(updates("linux").newest(1000), /manifest-linux\.json: 404/, "a release from before Linux has nothing for it, and is not mistaken for one");
  publish("linux", "impex-linux"); publish("mac", "impex-mac");
  assert.equal((await updates("linux").newest(1000)).version, "1.0.5");
  assert.equal((await updates().newest(1000)).version, "1.0.5", "the Mac app as before");
  publish("linux", "impex-mac");
  await assert.rejects(updates("linux").newest(1000), /another product/, "the Mac's release under Linux' name, signed by the right one");
  assert.throws(() => updates("windows"), /no such kind/);
});

test("an installed Linux app is found through the link beside IMPEX", { skip: process.platform === "win32" && "links need rights there" }, (t) => {
  const home = folder(t), app = path.join(home, "app"), exe = path.join(home, "opt", "impex");
  fs.mkdirSync(app); fs.mkdirSync(path.dirname(exe));
  fs.writeFileSync(path.join(app, "pc-app.json"), JSON.stringify({ version: "1.0.4" }));
  assert.equal(installedAt(app, "linux"), null, "no app");
  fs.writeFileSync(exe, "");
  fs.symlinkSync(exe, path.join(home, "IMPEX"));
  assert.deepEqual(installedAt(app, "linux"), { version: "1.0.4", launcher: exe });
  assert.deepEqual(desktopCommand({ root: app, platform: "linux", wake: true }), { file: exe, args: ["--wake"] });
});

test("the package says what it needs, and the downloads have one name each", () => {
  const c = control("1.0.7", "x64", 1234);
  assert.match(c, /^Package: impex\nVersion: 1\.0\.7\nArchitecture: amd64\n/);
  for (const needs of ["python3", "libxtst6", "libatspi2.0-0t64 | libatspi2.0-0", "libgtk-3-0t64 | libgtk-3-0", "libnss3"]) assert.ok(c.split("\n").find((l) => l.startsWith("Depends:"))!.includes(needs), needs);
  assert.match(control("1.0.7", "arm64", 1), /Architecture: arm64/);
  assert.ok(c.endsWith("\n") && !/\n\n/.test(c), "one paragraph, as the system's installer reads it");
  assert.match(menuEntry("/opt/IMPEX/impex", "impex"), /^\[Desktop Entry\]\nType=Application\nName=IMPEX\n[\s\S]*Exec=\/opt\/IMPEX\/impex\nIcon=impex\nTerminal=false\n/);
  assert.deepEqual(CHIPS.flatMap((c) => [packageName(c), archiveName(c)]), ["IMPEX-Linux.deb", "IMPEX-Linux.tar.gz", "IMPEX-Linux-arm64.deb", "IMPEX-Linux-arm64.tar.gz"]);
});

test("the site links each Linux download, and a release waits for Linux", () => {
  const page = fs.readFileSync(path.join(ROOT, "src/public/web/messages-landing.html"), "utf8");
  for (const c of CHIPS) for (const f of [packageName(c), ...(c === "x64" ? [archiveName(c)] : [])]) assert.ok(page.includes(`https://github.com/MichaelHaber0/impex/releases/latest/download/${f}"`), f);
  assert.match(page, /X11, not on Wayland/, "said before somebody downloads it");
  const flow = fs.readFileSync(path.join(ROOT, ".github/workflows/pc-app.yml"), "utf8");
  assert.match(flow, /needs: \[approved, windows, mac, mac-apple, linux\]\n\s+if: [^\n]*needs\.linux\.result == 'success'/);
  assert.ok(!/--no-sandbox/.test(fs.readFileSync(path.join(ROOT, "scripts/build-linux-app.ts"), "utf8") + fs.readFileSync(path.join(ROOT, "src/desktop/mac/main.cjs"), "utf8")), "the app never switches Chromium's guard off");
});

test("Dive's hands for Linux go into every package, as a file that Python reads", (t) => {
  assert.ok(appFiles(["src/dive/linux/hands.py", "src/dive/linux/apps.ts", "scripts/linux/window.py"]).includes("src/dive/linux/hands.py"));
  assert.equal(path.relative(ROOT, LINUX_HELPER).split(path.sep).join("/"), "src/dive/linux/hands.py");
  const [program, args] = linuxHandsCommand(false, "/x/hands.py"), [, eyes] = linuxHandsCommand(true, "/x/hands.py");
  assert.match(program, /python3$/);
  assert.deepEqual([args, eyes], [["-I", "/x/hands.py"], ["-I", "/x/hands.py", "--eyes"]], "-I: no folder and no setting of the person changes what it loads");
  let python = "";
  for (const p of ["/usr/bin/python3", "python3", "python"]) { try { if (/Python 3/.test(execFileSync(p, ["--version"], { encoding: "utf8" }))) { python = p; break; } } catch { /* not this one */ } }
  if (!python) return void t.skip("no Python here");
  execFileSync(python, ["-I", "-c", "import ast, sys; ast.parse(open(sys.argv[1], encoding='utf-8').read())", LINUX_HELPER]);
  const source = fs.readFileSync(LINUX_HELPER, "utf8");
  assert.ok(!/^\s*(?:import|from)\s+(?!base64|collections|ctypes|json|math|os|re|subprocess|sys|threading|time|queue)\w/m.test(source), "nothing but what comes with Python");
});

test("the helper gets the screen's address and nothing secret", () => {
  const env = linuxHandsEnv({ DISPLAY: ":1", XAUTHORITY: "/run/user/1000/.mutter-Xauth", DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus", XDG_SESSION_TYPE: "x11", GROQ_API_KEY: "gsk_secret", IMPEX_API_TOKEN: "t", SESSION_MANAGER: "local/x", PATH: "/usr/bin" });
  assert.deepEqual([env.DISPLAY, env.XAUTHORITY, env.DBUS_SESSION_BUS_ADDRESS, env.XDG_SESSION_TYPE, env.PATH], [":1", "/run/user/1000/.mutter-Xauth", "unix:path=/run/user/1000/bus", "x11", "/usr/bin"]);
  assert.ok(!("GROQ_API_KEY" in env) && !("IMPEX_API_TOKEN" in env) && !("SESSION_MANAGER" in env));
  assert.ok(!("XAUTHORITY" in linuxHandsEnv({ XAUTHORITY: "/a b\n/c" })), "a value no path looks like");
});

test("Linux programs are known by the names the rules have", () => {
  for (const [app, as] of [["nautilus", "explorer"], ["dolphin", "explorer"], ["google-chrome-stable", "chrome"], ["chromium-browser", "chromium"], ["firefox-esr", "firefox"], ["gnome-terminal-server", "terminal"], ["konsole", "terminal"], ["gedit", "notepad"], ["seahorse", "passwordsafe"], ["pinentry-gnome3", "credentialuibroker"]] as const) assert.equal(linuxApp(app), as, app);
  assert.equal(linuxApp("python3", "nemo"), "explorer", "a program run by another one is known by its window");
  assert.equal(linuxApp("my-own-tool"), "my-own-tool");
  assert.ok(isTerminal({ app: linuxApp("xfce4-terminal"), title: "Terminal" }) && isPasswordWindow({ app: linuxApp("keepassxc"), title: "Passwords" }) && isPasswordWindow({ app: linuxApp("seahorse"), title: "Passwords and Keys" }));
});

test("on Wayland and without a screen Dive says why it has no hands", () => {
  assert.equal(noLinuxHands({ DISPLAY: ":0", XDG_SESSION_TYPE: "x11" }), undefined);
  assert.equal(noLinuxHands({ DISPLAY: ":0" }), undefined);
  assert.match(noLinuxHands({ DISPLAY: ":0", WAYLAND_DISPLAY: "wayland-0", XDG_SESSION_TYPE: "wayland" })!, /Wayland/, "XWayland's screen does not count");
  assert.match(noLinuxHands({ WAYLAND_DISPLAY: "wayland-0" })!, /Wayland/);
  assert.match(noLinuxHands({})!, /no desktop/);
});

test("on Linux the hands speak the helper's lines, name programs as the rules do and end with a word when it is gone", async () => {
  const stdin = new PassThrough(), stdout = new PassThrough(), stderr = new PassThrough();
  const child = Object.assign(new EventEmitter(), { stdin, stdout, stderr, kill: () => true }) as unknown as ChildProcess;
  const events: unknown[] = [], asked: Array<Record<string, unknown>> = [];
  stdin.on("data", (d: Buffer) => { for (const l of d.toString().split("\n").filter(Boolean)) { const m = JSON.parse(l) as Record<string, unknown>; asked.push(m); if (m.op === "front") stdout.write(`${JSON.stringify({ id: m.id, ok: true, app: "gnome-terminal-server", bundle: "Gnome-terminal", title: "me@pc: ~", win: 7, mid_x: 5, mid_y: 6, clip: 3 })}\n`); } });
  const hands = startHands({ platform: "linux", spawn: () => child, onEvent: (e) => events.push(e) });
  assert.equal(hands.linux, true);
  assert.equal(hands.mac, undefined);
  assert.equal(hands.read, undefined, "no reader of pictures on Linux");
  const front = await hands.front();
  assert.deepEqual(front, { app: "terminal", title: "me@pc: ~", mid: { x: 5, y: 6 }, win: 7, clip: 3 });
  child.emit("exit", 4);
  assert.deepEqual(events.at(-1), { ev: "gone", why: "The Linux helper ended (4)." });
  await assert.rejects(hands.front(), /Linux helper ended/);
});

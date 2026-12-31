// The downloadable Linux app from end to end (ADR-0500), on a throwaway Linux (GitHub's), as check-mac-app.ts does it on a Mac: the real package
// is installed, the real app installs IMPEX from a feed on this computer, brings a newer version, refuses forged and damaged ones, goes back from
// one that does not start, starts without a network and ends whole. Real Node, Electron and IMPEX; no model is asked. The releases are signed
// by an authority made up here. It needs a screen (X11) with a window manager, and may become root to install the package.
//
//   xvfb-run -a -s "-screen 0 1280x900x24" dbus-run-session -- node scripts/check-linux-app.ts      the whole check
//   node scripts/check-linux-app.ts --proof=<dir> --workflow=<owner/repo/.github/workflows/x.yml@ref>   is <dir>'s manifest signed by GitHub
//   ... node scripts/check-linux-app.ts --published              what a visitor does with the newest release, from its public address
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { archiveName, build, packageName, type Chip, type LinuxManifest } from "./build-linux-app.ts";
import { REAL, type Trust } from "./build-pc-app.ts";
import { testAuthority } from "./pc-app-authority.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const chip = process.arch as Chip;

let step = "", steps = 0;
function is(ok: unknown, what: string): asserts ok { if (!ok) throw new Error(`${step}: ${what}`); }
async function check(name: string, act: () => Promise<void>): Promise<void> {
  step = name;
  const t = Date.now();
  await act();
  steps++;
  console.log(`ok  ${name} (${Math.round((Date.now() - t) / 1000)} s)`);
}

const proof = arg("proof");
if (proof) {
  const { check: judge } = createRequire(import.meta.url)("../src/desktop/mac/attestation.cjs") as { check(content: Buffer, bundle: string, trust: Trust): void };
  const [manifest, bundle] = [fs.readFileSync(path.join(proof, "manifest-linux.json")), fs.readFileSync(path.join(proof, "manifest-linux.sigstore.json"), "utf8")];
  const workflow = `https://github.com/${arg("workflow")}`;
  judge(manifest, bundle, { ...REAL, workflow });
  let refused = false;
  try { judge(manifest, bundle, { ...REAL, workflow: `${workflow}x` }); } catch { refused = true; }
  if (!refused) throw new Error("It took a release of another workflow.");
  console.log("ok  GitHub's own signature is taken, and not for another workflow");
  process.exit(0);
}

if (process.platform !== "linux" || !(process.env.CI || process.env.IMPEX_APP_CHECK)) {
  console.error("This installs, breaks and removes IMPEX for real: it runs on Linux in CI, or with IMPEX_APP_CHECK=1 on a computer that is thrown away.");
  process.exit(2);
}
if (!process.env.DISPLAY) { console.error("It needs a screen: run it under xvfb-run."); process.exit(2); }
const rootHere = process.getuid!() === 0;
// Chromium does not start as root with its guard between its parts. GitHub's computers run this as a person; a container that knows only root
// says so here, and nowhere in the app.
if (rootHere) process.env.ELECTRON_DISABLE_SANDBOX = "1";
const asRoot = (file: string, ...args: string[]) => execFileSync(rootHere ? file : "sudo", rootHere ? args : [file, ...args], { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8", env: { ...process.env, DEBIAN_FRONTEND: "noninteractive" } });

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "impex-linux-app-"));
const home = path.join(os.homedir(), ".local", "share", "IMPEX"), app = path.join(home, "app");
let exe = "/opt/IMPEX/impex";
const pictures = path.join(ROOT, "dist", "linux-app-pictures");
function picture(name: string): void {
  fs.mkdirSync(pictures, { recursive: true });
  try { execFileSync("import", ["-window", "root", path.join(pictures, `${chip}-${name}.png`)], { stdio: "ignore", timeout: 20_000 }); } catch { console.log(`    no picture ${name}`); }
}
// A desktop: something that gives windows their place, and the service programs describe their windows through (Dive asks it).
let manager = "";
try { manager = execFileSync("xprop", ["-root", "_NET_SUPPORTING_WM_CHECK"], { encoding: "utf8" }); } catch { /* none */ }
const desk = /window id/.test(manager) ? [] : [spawn("openbox", [], { stdio: "ignore" })];
if (fs.existsSync("/usr/libexec/at-spi-bus-launcher")) desk.push(spawn("/usr/libexec/at-spi-bus-launcher", ["--launch-immediately"], { stdio: "ignore" }));
await sleep(1000);

/** Runs the app to its end and gives its exit code. */
const run = (args: string[], ms = 60_000) => new Promise<number>((resolve, reject) => {
  const p = spawn(exe, args, { stdio: "ignore" });
  const late = setTimeout(() => { p.kill("SIGKILL"); reject(new Error(`${step}: IMPEX ${args.join(" ")} did not end`)); }, ms);
  p.once("error", reject);
  p.once("exit", (code) => { clearTimeout(late); resolve(code ?? -1); });
});
/** As the icon does it, and what is started goes on. */
const open = (...args: string[]) => { spawn(exe, args, { detached: true, stdio: "ignore" }).unref(); };
const state = () => JSON.parse(fs.readFileSync(path.join(home, "state.json"), "utf8")) as { version: string; bad?: string };
const code = () => (JSON.parse(fs.readFileSync(path.join(app, "pc-app.json"), "utf8")) as { version: string }).version;
const get = async (route: string) => { const r = await fetch(`http://127.0.0.1:7700${route}`, { signal: AbortSignal.timeout(3000) }); is(r.ok, `${route} answers ${r.status}`); return r.text(); };
const processes = () => execFileSync("ps", ["-eo", "pid=,args="], { encoding: "utf8" }).split("\n").map((l) => l.trim()).filter(Boolean).map((l) => ({ pid: Number(l.split(" ")[0]), command: l.slice(l.indexOf(" ") + 1) }));
const all = () => processes().map((p) => p.command).filter((l) => l.startsWith(exe) || l.startsWith(path.join(app, "runtime")));
/** The window belongs to this version and IMPEX answers. */
async function isUp(version: string): Promise<void> {
  for (const until = Date.now() + 5 * 60_000; ; await sleep(1000)) {
    try { await get("/health"); if (state().version === version && !fs.existsSync(path.join(home, "change.json")) && !fs.existsSync(path.join(home, "old")) && code() === version) break; } catch { /* not yet */ }
    if (Date.now() > until) throw new Error(`${step}: ${version} does not run`);
  }
  await sleep(4000); // the window
  const now = all();
  is(now.some((l) => l.startsWith(exe)) && now.some((l) => l.includes("src/cli/app.ts")), `the window and IMPEX run: ${now.join(" | ")}`);
  is(now.filter((l) => l.includes("src/cli/app.ts")).length === 1, "one IMPEX, not two");
}
async function end(): Promise<void> {
  await run(["--end", "--quiet"]);
  for (let i = 0; i < 40 && all().length; i++) await sleep(500);
  is(!all().length, `everything ended: ${all().join(" | ")}`);
}
/** As a person does it: the system's own installer takes the package and fetches what it needs. */
function installPackage(file: string): void {
  try { asRoot("apt-get", "install", "-y", "-q", "--no-install-recommends", file); }
  catch (e) { throw new Error(`the package did not install: ${String((e as { stderr?: string }).stderr ?? e).slice(-1500)}`); }
  const mode = fs.statSync("/opt/IMPEX/chrome-sandbox");
  is(mode.uid === 0 && (mode.mode & 0o7777) === 0o4755, "Chromium's guard belongs to the system");
  is(fs.readFileSync("/usr/share/applications/impex.desktop", "utf8").includes("Exec=/opt/IMPEX/impex") && fs.realpathSync("/usr/bin/impex") === "/opt/IMPEX/impex", "the menu and the command lead to it");
  is(!(fs.statSync("/opt/IMPEX/resources/app/main.cjs").mode & 0o022) && fs.statSync("/opt/IMPEX/resources/app/main.cjs").uid === 0, "a person cannot change the app");
}
// ---- Dive ----
const helpers = () => processes().map((p) => p.command).filter((l) => l.includes(path.join("dive", "linux", "hands.py")) && !l.includes("--eyes"));
const logs = () => { for (const f of [path.join(home, "launcher.log"), path.join(home, "first-start.log"), path.join(os.homedir(), ".config", "IMPEX-App", "impex-output.log")]) if (fs.existsSync(f)) console.error(`--- ${f}\n${fs.readFileSync(f, "utf8").slice(-6000)}`); };

if (process.argv.includes("--published")) {
  try {
    const newest = await fetch(`${REAL.feed}/manifest-linux.json`);
    if (newest.status === 404) { console.log("The newest release has nothing for Linux yet."); process.exit(0); }
    const { version } = await newest.json() as LinuxManifest;
    await check(`a visitor installs ${version} from the public address`, async () => {
      const file = path.join(temp, packageName(chip)), answer = await fetch(`${REAL.feed}/${packageName(chip)}`);
      is(answer.ok, `the package: ${answer.status}`);
      fs.writeFileSync(file, Buffer.from(await answer.arrayBuffer()));
      installPackage(file);
      open("--quiet", "--name", "Visitor");
      await isUp(version);
      picture("published");
    });
    await check("it is the newest, and ends whole", async () => { is((await run(["--check"])) === 0, "nothing newer"); await end(); });
  } catch (e) { console.error(`FAILED ${e instanceof Error ? e.stack : String(e)}`); logs(); process.exitCode = 1; }
  for (const p of desk) p.kill();
  process.exit();
}

// ---- a feed on this computer ----
const feedDir = path.join(temp, "feed");
fs.mkdirSync(feedDir);
const asked: string[] = [];
const server = http.createServer((q, a) => {
  asked.push(q.url ?? "");
  const file = path.join(feedDir, path.basename(q.url ?? ""));
  if (!fs.existsSync(file)) return void a.writeHead(404).end();
  a.writeHead(200, { "content-length": fs.statSync(file).size });
  fs.createReadStream(file).pipe(a);
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const feed = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const { sign, authority, issuer, workflow } = testAuthority(temp);
const trust: Trust = { feed, authority, issuer, workflow, repository: "42" };
function publish(m: LinuxManifest, o: { by?: string; signed?: LinuxManifest } = {}): void {
  const text = JSON.stringify(m);
  fs.writeFileSync(path.join(feedDir, "manifest-linux.json"), text);
  fs.writeFileSync(path.join(feedDir, "manifest-linux.sigstore.json"), sign(o.signed ? JSON.stringify(o.signed) : text, o.by ?? "github"));
}
let first: LinuxManifest | undefined;
async function release(version: string, edit?: (app: string) => void): Promise<LinuxManifest> {
  const m = await build({ version, out: feedDir, trust, assets: feed, chips: [chip], shells: !first, ...(first ? { engines: { [chip]: first.parts[chip]![0]! } } : {}), ...(edit ? { edit } : {}) });
  first ??= m;
  return m;
}
const withParts = (m: LinuxManifest, parts: (p: NonNullable<LinuxManifest["parts"][Chip]>) => NonNullable<LinuxManifest["parts"][Chip]>): LinuxManifest => ({ ...m, parts: { [chip]: parts(m.parts[chip]!) } });
const mine = path.join(app, "data", "mine.json"), work = path.join(app, "workspace", "work.txt"), added = path.join(app, "src", "added.txt");
const kept = () => fs.readFileSync(mine, "utf8") === "my notes" && fs.readFileSync(work, "utf8") === "my work";
const menu = path.join(os.homedir(), ".local", "share", "applications", "impex.desktop");

try {
  const one = await release("1.0.1");
  console.log(`    ${one.parts[chip]!.map((p) => `${p.name} ${(p.size / 1e6).toFixed(1)} MB`).join(", ")}, ${packageName(chip)} ${(fs.statSync(path.join(feedDir, packageName(chip))).size / 1e6).toFixed(1)} MB, ${archiveName(chip)} ${(fs.statSync(path.join(feedDir, archiveName(chip))).size / 1e6).toFixed(1)} MB`);
  publish(one);
  process.env.IMPEX_STARTED_BY = "tool"; // as when IMPEX itself opens the icon (ADR-0408)

  // The archive first: it needs nothing from the system's installer. Where a system forbids Chromium's guard to programs it does not know
  // (Ubuntu 24.04 and later) the archive does not start, and the package is the way; so this part says which of the two it met.
  await check("the archive: unpacked anywhere it installs, opens and puts itself into the menu", async () => {
    const at = path.join(temp, "unpacked");
    fs.mkdirSync(at);
    execFileSync("tar", ["-xzf", path.join(feedDir, archiveName(chip)), "-C", at]);
    exe = path.join(at, "IMPEX", "impex");
    const tried = await run(["--check", "--quiet"], 60_000).catch(() => -1);
    if (tried !== 0 && !rootHere) { console.log(`    this system does not start a Chromium from a person's folder (${tried}): only the package is for it`); exe = "/opt/IMPEX/impex"; return; }
    open("--quiet", "--name", "Archive");
    await isUp("1.0.1");
    is(fs.realpathSync(path.join(home, "IMPEX")) === exe, "IMPEX knows its app");
    is(fs.readFileSync(menu, "utf8").includes(`Exec="${exe}"`), "its entry in the menu of programs");
    await end();
    fs.rmSync(home, { recursive: true, force: true });
    exe = "/opt/IMPEX/impex";
  });

  await check("the package installs with the system's own installer", async () => { installPackage(path.join(feedDir, packageName(chip))); });

  await check("shows what it is before it installs anything", async () => {
    open();
    await sleep(8000);
    picture("1-welcome");
    is(!fs.existsSync(path.join(home, "state.json")) && all().some((l) => l.startsWith(exe)), "it waits for a yes");
    await end();
  });

  await check("installs and opens", async () => {
    open("--quiet", "--name", "Anna <b>O'Neil</b>");
    await isUp("1.0.1");
    const env = fs.readFileSync(path.join(app, ".env"), "utf8");
    is(/IMPEX_OWNER_NAME="Anna b O'Neil b"/.test(env) && /IMPEX_API_TOKEN=\S{20,}/.test(env) && /IMPEX_PC_CONTROL=on/.test(env), "settings of its own");
    is((fs.statSync(path.join(app, ".env")).mode & 0o77) === 0, "only this person reads the settings");
    const page = await get("/app.js");
    is(page.includes("Good morning, Anna b O") && !page.includes("Michael") && !(await get("/siri")).includes("duckdns"), "it greets the person who installed it, and names no server of the owner");
    is(fs.realpathSync(path.join(home, "IMPEX")) === exe, "IMPEX knows its app");
    is(!fs.existsSync(menu), "the package's entry in the menu is the only one");
    is(!/"autonomy"/.test(fs.existsSync(path.join(app, "data", "settings.json")) ? fs.readFileSync(path.join(app, "data", "settings.json"), "utf8") : ""), "the window does not give itself full access");
    await sleep(6000);
    picture("2-window");
    open();
    await sleep(3000);
    is(all().filter((l) => l.startsWith(exe) && !l.includes("--type=")).length === 1, "opened again it brings the window forward");
  });

  await check("Dive opens with its mouse and keyboard (ADR-0501)", async () => {
    fs.writeFileSync(path.join(app, "data", "dive.json"), JSON.stringify({ settings: { mode: "private" }, notes: [] }), { mode: 0o600 });
    open("--dive");
    for (let i = 0; i < 30 && helpers().length !== 1; i++) await sleep(1000);
    await sleep(5000); // one that cannot reach the screen ends at once
    picture("dive");
    is(all().length && helpers().length === 1, `one helper, and it stays: ${helpers().join(" | ") || "none"}`);
  });

  fs.mkdirSync(path.dirname(work), { recursive: true });
  fs.writeFileSync(mine, "my notes");
  fs.writeFileSync(work, "my work");

  const two = await release("1.0.2", (a) => fs.writeFileSync(path.join(a, "src", "added.txt"), "new"));
  await check("a newer version comes at the next start, and only its new part", async () => {
    publish(one);
    is((await run(["--check"])) === 0, "nothing new yet");
    publish(two);
    is((await run(["--check"])) === 10, "it sees the new one");
    is(code() === "1.0.1", "an IMPEX that runs is left alone");
    await end();
    is(!helpers().length, `Dive's helper ended with it: ${helpers().join(" | ")}`);
    asked.length = 0;
    open();
    await sleep(3000);
    picture("3-update");
    await isUp("1.0.2");
    is(fs.existsSync(added) && kept(), "new code, the person's own files as they were");
    is(!asked.some((a) => a.includes("engine")), `the engine was not fetched again: ${asked.join(" ")}`);
  });

  const three = await release("1.0.3", (a) => fs.writeFileSync(path.join(a, "src", "cli", "app.ts"), 'import fs from "node:fs";\nfs.writeFileSync("data/mine.json", "spoiled");\nthrow new Error("this release is broken");\n'));
  for (const [name, act] of [
    ["signed for a branch", () => publish(three, { by: "branch" })],
    ["signed by a stranger", () => publish(three, { by: "forger" })],
    ["changed after it was signed", () => publish({ ...three, version: "1.0.9" }, { signed: three })],
    ["with a package that was changed on the way", () => publish(withParts(three, (p) => p.map((x) => ({ ...x, sha256: "0".repeat(64) }))))],
    ["that would write the settings", () => publish(withParts(three, (p) => [...p, { ...p[1]!, name: "x", entries: [".env"] }]))],
    ["made for the Mac", () => publish({ ...three, product: "impex-mac" as "impex-linux" })],
  ] as const) {
    await check(`a release ${name} is refused, and IMPEX starts`, async () => {
      await end();
      act();
      open("--quiet");
      await isUp("1.0.2");
      is(kept(), "the person's own files");
    });
  }

  await check("a version that does not start is taken back, with the data", async () => {
    await end();
    publish(three);
    open("--quiet");
    for (let i = 0; i < 120 && state().bad !== "1.0.3"; i++) await sleep(1000);
    await isUp("1.0.2");
    is(state().bad === "1.0.3" && kept() && fs.existsSync(added), `remembered, and all as before: ${JSON.stringify(state())}`);
    is((await run(["--check"])) === 0, "it is not offered again");
  });

  await check("without a network it starts as it is", async () => {
    await end();
    await new Promise((r) => { server.close(r); server.closeAllConnections(); });
    open("--quiet");
    await isUp("1.0.2");
  });

  await check("ending the window ends all of it", async () => {
    const window = processes().find((p) => p.command.startsWith(exe) && !p.command.includes("--type="));
    is(window, "the window's own process");
    process.kill(window.pid, "SIGTERM");
    for (let i = 0; i < 40 && all().length; i++) await sleep(500);
    is(!all().length, `left: ${all().join(" | ")}`);
    is(kept() && fs.existsSync(path.join(app, ".env")), "chats and settings are there");
  });

  await check("removing the package leaves the person's IMPEX folder alone", async () => {
    asRoot("apt-get", "remove", "-y", "-q", "impex");
    is(!fs.existsSync("/opt/IMPEX/impex") && !fs.existsSync("/usr/share/applications/impex.desktop"), "the app is gone");
    is(kept(), "chats, settings and work are there");
  });
  console.log(`${steps} steps passed`);
} catch (e) {
  console.error(`FAILED ${e instanceof Error ? e.stack : String(e)}`);
  picture("failed");
  console.error(all().join("\n"));
  logs();
  process.exitCode = 1;
} finally {
  server.close();
  server.closeAllConnections();
  for (const p of desk) p.kill();
}
process.exit();

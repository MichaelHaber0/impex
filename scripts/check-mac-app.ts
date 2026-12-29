// The downloadable Mac app from end to end (ADR-0445), on a throwaway Mac (GitHub's): the real disk image, the real IMPEX.app installs from a
// feed on this computer, brings a newer version, refuses forged and damaged ones, goes back from one that does not start, starts without a
// network and ends whole. Real Node, Electron and IMPEX; no model is asked. The releases are signed by an authority made up here.
//
//   node scripts/check-mac-app.ts                          the whole check
//   node scripts/check-mac-app.ts --proof=<dir> --workflow=<owner/repo/.github/workflows/x.yml@ref>   is <dir>'s manifest signed by GitHub
//   node scripts/check-mac-app.ts --published              what a visitor does with the newest release, from its public address
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { build, imageName, type Chip, type MacManifest } from "./build-mac-app.ts";
import { REAL, type Trust } from "./build-pc-app.ts";
import { testAuthority } from "./pc-app-authority.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
if (process.platform !== "darwin" || !process.env.CI) {
  console.error("This installs, breaks and removes IMPEX for real: it runs on a Mac in CI only.");
  process.exit(2);
}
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
  const [manifest, bundle] = [fs.readFileSync(path.join(proof, "manifest-mac.json")), fs.readFileSync(path.join(proof, "manifest-mac.sigstore.json"), "utf8")];
  const workflow = `https://github.com/${arg("workflow")}`;
  judge(manifest, bundle, { ...REAL, workflow });
  let refused = false;
  try { judge(manifest, bundle, { ...REAL, workflow: `${workflow}x` }); } catch { refused = true; }
  if (!refused) throw new Error("It took a release of another workflow.");
  console.log("ok  GitHub's own signature is taken, and not for another workflow");
  process.exit(0);
}

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "impex-mac-app-"));
const home = path.join(os.homedir(), "Library", "IMPEX"), app = path.join(home, "app");
const bundle = path.join("/Applications", "IMPEX.app"), exe = path.join(bundle, "Contents", "MacOS", "IMPEX");
const pictures = path.join(ROOT, "dist", "mac-app-pictures");
function picture(name: string): void {
  fs.mkdirSync(pictures, { recursive: true });
  try { execFileSync("/usr/sbin/screencapture", ["-x", path.join(pictures, `${chip}-${name}.png`)]); } catch { console.log(`    no picture ${name}`); }
}
/** Runs the app to its end and gives its exit code. */
const run = (args: string[], ms = 60_000) => new Promise<number>((resolve, reject) => {
  const p = spawn(exe, args, { stdio: "ignore" });
  const late = setTimeout(() => { p.kill("SIGKILL"); reject(new Error(`${step}: IMPEX ${args.join(" ")} did not end`)); }, ms);
  p.once("error", reject);
  p.once("exit", (code) => { clearTimeout(late); resolve(code ?? -1); });
});
/** As the icon does it, and what is started goes on. */
const open = (...args: string[]) => { execFileSync("/usr/bin/open", ["-n", "-a", bundle, ...(args.length ? ["--args", ...args] : [])]); };
const state = () => JSON.parse(fs.readFileSync(path.join(home, "state.json"), "utf8")) as { version: string; bad?: string };
const code = () => (JSON.parse(fs.readFileSync(path.join(app, "pc-app.json"), "utf8")) as { version: string }).version;
const get = async (route: string) => { const r = await fetch(`http://127.0.0.1:7700${route}`, { signal: AbortSignal.timeout(3000) }); is(r.ok, `${route} answers ${r.status}`); return r.text(); };
const all = () => execFileSync("/bin/ps", ["-axo", "command="], { encoding: "utf8" }).split("\n").filter((l) => l.startsWith(exe) || l.startsWith(path.join(app, "runtime")));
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
function putInApplications(image: string): void {
  const at = path.join(temp, "volume");
  execFileSync("/usr/bin/hdiutil", ["attach", "-quiet", "-nobrowse", "-readonly", "-mountpoint", at, image]);
  try {
    is(fs.readlinkSync(path.join(at, "Applications")) === "/Applications", "the image shows where to put it");
    fs.rmSync(bundle, { recursive: true, force: true });
    execFileSync("/usr/bin/ditto", [path.join(at, "IMPEX.app"), bundle]);
  } finally { execFileSync("/usr/bin/hdiutil", ["detach", "-force", "-quiet", at]); }
  execFileSync("/usr/bin/codesign", ["--verify", "--deep", "--strict", bundle]);
}
// ---- Dive ----
const openDive = () => open("--dive");
/** What the helper said macOS allows, from IMPEX's log. */
const access = () => { const f = path.join(app, "data", "log.jsonl"); return fs.existsSync(f) ? fs.readFileSync(f, "utf8").split("\n").filter((l) => l.includes("dive_access")).map((l) => JSON.parse(l) as { control: boolean; screen: boolean }) : []; };
const helpers = () => execFileSync("/bin/ps", ["-axo", "command="], { encoding: "utf8" }).split("\n").filter((l) => l.includes("impex-hands") && !l.includes("--eyes"));
/** What the two switches in System Settings write, for this very app: its signature, not only its name. This Mac lets its administrator do that. */
function allow(): void {
  const says = execFileSync("/bin/sh", ["-c", 'codesign -d -r- "$1" 2>&1', "sh", bundle], { encoding: "utf8" }), rule = /designated => (.+)/.exec(says)?.[1];
  is(rule, `the app's own rule: ${says}`);
  const bin = path.join(temp, "rule");
  execFileSync("/usr/bin/csreq", [`-r=${rule}`, "-b", bin]);
  const row = (service: string) => `INSERT OR REPLACE INTO access (service, client, client_type, auth_value, auth_reason, auth_version, csreq, indirect_object_identifier_type, indirect_object_identifier, flags) VALUES ('${service}', 'org.duckdns.theimpex.app', 0, 2, 4, 1, X'${fs.readFileSync(bin).toString("hex")}', 0, 'UNUSED', 0);`;
  switchesDb(["kTCCServiceAccessibility", "kTCCServiceScreenCapture"].map(row).join("\n"));
}
/** tccd, macOS's program behind the switches, never waits for its file: when it looks while another program writes there, it closes the file for good
 *  and refuses everybody, IMPEX and screencapture alike, until the Mac starts again (E-2524). So it stands still for these milliseconds. The file is
 *  opened before and needs no second one, because macOS asks tccd whether somebody may open it. */
const WRITE = `p=$(pgrep -u 0 -x tccd | head -n 1); [ -n "$p" ] || exit 9; (sleep 8; kill -CONT "$p") </dev/null >/dev/null 2>&1 & late=$!
{ echo "SELECT 1;"; sleep 0.3; kill -STOP "$p"; echo "PRAGMA journal_mode=MEMORY;"; cat; } | sqlite3 -bail "/Library/Application Support/com.apple.TCC/TCC.db"
r=$?; kill -CONT "$p"; kill "$late"; exit $r`;
function switchesDb(sql: string): string {
  for (let n = 1; ; n++) {
    try { return execFileSync("/usr/bin/sudo", ["/bin/sh", "-c", WRITE], { input: `${sql}\n`, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], timeout: 20_000 }).split("\n").slice(2).join("\n").trim(); }
    catch (e) { if (n === 20 || !String(e).includes("locked")) throw e; } // tccd stood still in the middle of a look
  }
}
const switches = () => switchesDb("SELECT service, client, auth_value, auth_reason FROM access WHERE client LIKE '%theimpex%'").replace(/\n/g, "; ");
const logs = () => { for (const f of [path.join(home, "launcher.log"), path.join(home, "first-start.log"), path.join(os.homedir(), "Library", "Application Support", "IMPEX-App", "impex-output.log")]) if (fs.existsSync(f)) console.error(`--- ${f}\n${fs.readFileSync(f, "utf8").slice(-6000)}`); };

if (process.argv.includes("--published")) {
  try {
    const newest = await fetch(`${REAL.feed}/manifest-mac.json`);
    if (newest.status === 404) { console.log("The newest release has nothing for a Mac yet."); process.exit(0); }
    const { version } = await newest.json() as MacManifest;
    await check(`a visitor installs ${version} from the public address`, async () => {
      const image = path.join(temp, imageName(chip)), answer = await fetch(`${REAL.feed}/${imageName(chip)}`);
      is(answer.ok, `the image: ${answer.status}`);
      fs.writeFileSync(image, Buffer.from(await answer.arrayBuffer()));
      putInApplications(image);
      open("--quiet", "--name", "Visitor");
      await isUp(version);
      picture("published");
    });
    await check("it is the newest, and ends whole", async () => { is((await run(["--check"])) === 0, "nothing newer"); await end(); });
  } catch (e) { console.error(`FAILED ${e instanceof Error ? e.stack : String(e)}`); logs(); process.exitCode = 1; }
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
function publish(m: MacManifest, o: { by?: string; signed?: MacManifest } = {}): void {
  const text = JSON.stringify(m);
  fs.writeFileSync(path.join(feedDir, "manifest-mac.json"), text);
  fs.writeFileSync(path.join(feedDir, "manifest-mac.sigstore.json"), sign(o.signed ? JSON.stringify(o.signed) : text, o.by ?? "github"));
}
let first: MacManifest | undefined;
async function release(version: string, edit?: (app: string) => void): Promise<MacManifest> {
  const m = await build({ version, out: feedDir, trust, assets: feed, chips: [chip], images: !first, ...(first ? { engines: { [chip]: first.parts[chip]![0]! } } : {}), ...(edit ? { edit } : {}) });
  first ??= m;
  return m;
}
const withParts = (m: MacManifest, parts: (p: NonNullable<MacManifest["parts"][Chip]>) => NonNullable<MacManifest["parts"][Chip]>): MacManifest => ({ ...m, parts: { [chip]: parts(m.parts[chip]!) } });
const mine = path.join(app, "data", "mine.json"), work = path.join(app, "workspace", "work.txt"), added = path.join(app, "src", "added.txt");
const kept = () => fs.readFileSync(mine, "utf8") === "my notes" && fs.readFileSync(work, "utf8") === "my work";

try {
  const one = await release("1.0.1");
  console.log(`    ${one.parts[chip]!.map((p) => `${p.name} ${(p.size / 1e6).toFixed(1)} MB`).join(", ")}, ${imageName(chip)} ${(fs.statSync(path.join(feedDir, imageName(chip))).size / 1e6).toFixed(1)} MB`);
  publish(one);
  putInApplications(path.join(feedDir, imageName(chip)));

  process.env.IMPEX_STARTED_BY = "tool"; // as when IMPEX itself opens the icon (ADR-0408)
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
    is(!/"autonomy"/.test(fs.existsSync(path.join(app, "data", "settings.json")) ? fs.readFileSync(path.join(app, "data", "settings.json"), "utf8") : ""), "the window does not give itself full access");
    await sleep(6000);
    picture("2-window");
    const browsers = execFileSync("/bin/ps", ["-axo", "command="], { encoding: "utf8" }).split("\n").filter((l) => l.includes("--user-data-dir=") && l.includes(app) && !l.includes("--type="));
    is(browsers.length && browsers.every((l) => l.includes("--headless=new")), `its own browser opens no window: ${browsers.join(" | ")}`);
    open();
    await sleep(3000);
    is(all().filter((l) => l.startsWith(exe) && !l.includes("--type=")).length === 1, "opened again it brings the window forward");
  });

  await check("Dive opens, and says which switch of macOS is missing (ADR-0463)", async () => {
    fs.writeFileSync(path.join(app, "data", "dive.json"), JSON.stringify({ settings: { mode: "private" }, notes: [] }), { mode: 0o600 });
    openDive();
    await sleep(6000);
    picture("dive-1-asks");
    is(access().at(-1)?.control === false, `nobody allowed it yet: ${JSON.stringify(access())}`);
    is(all().length && helpers().length === 1, `one helper: ${helpers().join(" | ")}`);
  });
  // Diagnosis (E-2524), taken out again before the merge: the same step many times, with everything macOS wrote about it when it goes wrong.
  const times = Number(process.argv.find((x) => x.startsWith("--again="))?.slice(8) ?? 0);
  if (times) {
    const root = (...x: string[]) => { try { return execFileSync("/usr/bin/sudo", x, { encoding: "utf8", timeout: 90_000, maxBuffer: 256 * 1024 * 1024 }); } catch (e) { return `${String(e).slice(0, 300)}`; } };
    const db = "/Library/Application Support/com.apple.TCC", told = () => execFileSync("/usr/bin/osascript", ["-l", "JavaScript", "-e", "ObjC.import('Foundation'); $.NSDistributedNotificationCenter.defaultCenter.postNotificationNameObjectUserInfoDeliverImmediately('com.apple.accessibility.api', $(), $(), true)"], { stdio: "ignore" });
    const shotSize = (n: string) => { picture(n); const f = path.join(pictures, `${chip}-${n}.png`); return fs.existsSync(f) ? fs.statSync(f).size : 0; };
    let bad = 0;
    for (let n = 1; n <= times; n++) {
      if (n > 1) {
        await end();
        for (const s of ["Accessibility", "ScreenCapture"]) root("/usr/bin/tccutil", "reset", s, "org.duckdns.theimpex.app");
        open();
        await isUp("1.0.1");
        const had = access().length;
        openDive();
        for (let i = 0; i < 100 && access().length === had; i++) await sleep(100);
        await sleep([0, 300, 1000, 3000, 6000][n % 5]!);
      }
      const from = access().length - 1, before = access().at(-1), ok = async (s: number) => { const t = Date.now(); while (Date.now() - t < s * 1000) { const l = access().slice(from).at(-1); if (l?.control && l.screen) return true; await sleep(200); } return false; };
      const t = Date.now();
      allow();
      told();
      const good = await ok(15);
      console.log(`    ${n}: ${good ? "allowed" : "REFUSED"} after ${Date.now() - t} ms, before ${JSON.stringify(before)}, now ${JSON.stringify(access().at(-1))}, picture ${shotSize("again")}`);
      if (good) continue;
      bad++;
      const said = root("/usr/bin/log", "show", "--last", "2m", "--style", "compact", "--info", "--debug", "--predicate", 'subsystem == "com.apple.TCC" OR process == "tccd"');
      fs.writeFileSync(path.join(pictures, `tcc-${n}.log`), said);
      console.log(`      ${switches()}\n      ${switchesDb("PRAGMA integrity_check; PRAGMA journal_mode; SELECT count(*) FROM access; SELECT service, client, auth_value FROM access WHERE service IN ('kTCCServiceAccessibility','kTCCServiceScreenCapture');").trim().replace(/\n/g, " | ")}\n${root("/bin/ls", "-l", db)}`);
      told();
      console.log(`      told again: ${await ok(10)}`);
      allow(); told();
      console.log(`      written again: ${await ok(10)}`);
      root("/usr/bin/killall", "tccd"); await sleep(1500); told();
      console.log(`      tccd again: ${await ok(10)}, picture ${shotSize(`refused-${n}`)}`);
      await end(); open(); await isUp("1.0.1"); openDive();
      console.log(`      IMPEX again: ${await ok(20)}, picture ${shotSize(`refused-${n}-after`)}`);
    }
    console.log(`    ${bad} of ${times} refused`);
    process.exit(bad ? 1 : 0);
  }
  await check("once the person allows IMPEX, Dive goes on by itself", async () => {
    allow();
    // System Settings also tells every program that runs; whoever writes the switch by hand has to do that too.
    const tell = () => execFileSync("/usr/bin/osascript", ["-l", "JavaScript", "-e", "ObjC.import('Foundation'); $.NSDistributedNotificationCenter.defaultCenter.postNotificationNameObjectUserInfoDeliverImmediately('com.apple.accessibility.api', $(), $(), true)"], { stdio: "ignore" });
    tell();
    for (let i = 0; i < 30 && !(access().at(-1)?.control && access().at(-1)?.screen); i++) await sleep(500);
    const a = access().at(-1);
    picture("dive-2-allowed");
    is(a?.control && a.screen, `allowed for IMPEX.app: ${JSON.stringify(access())}, the switches are ${switches()}`);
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
    asked.length = 0;
    open();
    await sleep(3000);
    picture("3-update");
    await isUp("1.0.2");
    is(fs.existsSync(added) && kept(), "new code, the person's own files as they were");
    is(!asked.some((a) => a.includes("engine")), `the engine was not fetched again: ${asked.join(" ")}`);
  });
  await check("what the person allowed Dive holds after the update", async () => {
    const n = access().length;
    openDive();
    for (let i = 0; i < 20 && access().length === n; i++) await sleep(1000);
    picture("dive-3-after-update");
    is(access().length > n && access().slice(n).every((a) => a.control && a.screen), JSON.stringify(access().slice(n)));
  });

  const three = await release("1.0.3", (a) => fs.writeFileSync(path.join(a, "src", "cli", "app.ts"), 'import fs from "node:fs";\nfs.writeFileSync("data/mine.json", "spoiled");\nthrow new Error("this release is broken");\n'));
  for (const [name, act] of [
    ["signed for a branch", () => publish(three, { by: "branch" })],
    ["signed by a stranger", () => publish(three, { by: "forger" })],
    ["changed after it was signed", () => publish({ ...three, version: "1.0.9" }, { signed: three })],
    ["with a package that was changed on the way", () => publish(withParts(three, (p) => p.map((x) => ({ ...x, sha256: "0".repeat(64) }))))],
    ["that would write the settings", () => publish(withParts(three, (p) => [...p, { ...p[1]!, name: "x", entries: [".env"] }]))],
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

  await check("quitting ends all of it, as Command-Q does", async () => {
    execFileSync("/usr/bin/osascript", ["-e", 'tell application id "org.duckdns.theimpex.app" to quit'], { timeout: 60_000 });
    for (let i = 0; i < 40 && all().length; i++) await sleep(500);
    is(!all().length, `left: ${all().join(" | ")}`);
    is(kept() && fs.existsSync(path.join(app, ".env")), "chats and settings are there");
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
}
process.exit();

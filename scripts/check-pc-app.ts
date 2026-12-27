// The downloadable Windows app from end to end (ADR-0412), on a throwaway Windows (CI): the real IMPEX-Setup.exe installs from a feed on
// this computer, the icon's program brings a newer version, refuses forged and damaged ones, goes back from one that does not start, starts
// without a network, and uninstalls. Real Node, Electron and IMPEX; no model is asked. The releases are signed the way GitHub signs them,
// by an authority made up here.
//
//   node scripts/check-pc-app.ts                 the whole check
//   node scripts/check-pc-app.ts --proof=<dir>   does the program take manifest.json + manifest.sigstore.json in <dir>, signed by GitHub
//                                                for --workflow=<owner/repo/.github/workflows/x.yml@ref>, and refuse it for another workflow
import { execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { build, compile, LAUNCHER, REAL, type Manifest, type Part, type Trust } from "./build-pc-app.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
if (process.platform !== "win32" || !process.env.CI) {
  console.error("This installs, breaks and removes IMPEX for real: it runs on Windows in CI only.");
  process.exit(2);
}
const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), "impex-pc-app-"));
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

/** Runs a program to its end (not what it started) and gives its exit code. */
const run = (file: string, args: string[], ms = 10 * 60_000) => new Promise<number>((resolve, reject) => {
  const p = spawn(file, args, { stdio: "ignore" });
  const late = setTimeout(() => { p.kill(); reject(new Error(`${path.basename(file)} ${args.join(" ")} did not end`)); }, ms);
  p.once("error", reject);
  p.once("exit", (code) => { clearTimeout(late); resolve(code ?? -1); });
});

let step = "";
let steps = 0;
function is(ok: unknown, what: string): void {
  if (!ok) throw new Error(`${step}: ${what}`);
}
async function check(name: string, act: () => Promise<void>): Promise<void> {
  step = name;
  const t = Date.now();
  await act();
  steps++;
  console.log(`ok  ${name} (${Math.round((Date.now() - t) / 1000)} s)`);
}

const proof = arg("proof");
if (proof) {
  for (const f of ["manifest.json", "manifest.sigstore.json"]) fs.copyFileSync(path.join(proof, f), path.join(feedDir, f));
  const workflow = `https://github.com/${arg("workflow")}`;
  for (const [name, trust, want] of [["GitHub's own signature is taken", { ...REAL, feed, workflow }, 0], ["not for another workflow", { ...REAL, feed, workflow: `${workflow}x` }, 1]] as const) {
    await check(name, async () => {
      const exe = path.join(temp, `${want}.exe`);
      compile(exe, LAUNCHER, trust, { window: true, work: path.join(temp, "work") });
      is((await run(exe, ["--check", "--quiet"], 120_000)) === want, "it judged otherwise");
    });
  }
  process.exit(0);
}

// ---- an authority like Sigstore's, and a signer like GitHub's ----

const openssl = (...a: string[]) => execFileSync("openssl", a, { cwd: temp, stdio: ["ignore", "ignore", "pipe"] });
const issuer = "https://token.actions.githubusercontent.com";
const workflow = "https://github.com/test/impex/.github/workflows/pc-app.yml@refs/heads/main";
const der = (file: string) => new crypto.X509Certificate(fs.readFileSync(path.join(temp, file))).raw.toString("base64");
function authority(name: string): void {
  openssl("req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-384", "-sha384", "-nodes", "-days", "30", "-subj", `/CN=${name}`, "-keyout", `${name}-key.pem`, "-out", `${name}.pem`);
}
function signer(name: string, by: string, who: string): void {
  fs.writeFileSync(path.join(temp, `${name}.cnf`), `[v]\nsubjectAltName=critical,URI:${who}\nextendedKeyUsage=codeSigning\n1.3.6.1.4.1.57264.1.8=ASN1:UTF8String:${issuer}\n1.3.6.1.4.1.57264.1.15=ASN1:UTF8String:42\n`);
  openssl("req", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-subj", "/CN=signer", "-keyout", `${name}-key.pem`, "-out", `${name}.csr`);
  openssl("x509", "-req", "-in", `${name}.csr`, "-CA", `${by}.pem`, "-CAkey", `${by}-key.pem`, "-sha384", "-days", "1", "-set_serial", "7", "-extfile", `${name}.cnf`, "-extensions", "v", "-out", `${name}.pem`);
}
authority("authority");
authority("stranger");
signer("github", "authority", workflow);
signer("branch", "authority", workflow.replace("main", "my-branch"));
signer("forger", "stranger", workflow);

function sign(content: string, by: string): string {
  const type = "application/vnd.in-toto+json";
  const statement = JSON.stringify({ _type: "https://in-toto.io/Statement/v1", subject: [{ name: "manifest.json", digest: { sha256: crypto.createHash("sha256").update(content).digest("hex") } }] });
  const sig = crypto.sign("sha256", Buffer.from(`DSSEv1 ${type.length} ${type} ${Buffer.byteLength(statement)} ${statement}`), fs.readFileSync(path.join(temp, `${by}-key.pem`)));
  return JSON.stringify({ verificationMaterial: { certificate: { rawBytes: der(`${by}.pem`) } }, dsseEnvelope: { payloadType: type, payload: Buffer.from(statement).toString("base64"), signatures: [{ sig: sig.toString("base64") }] } });
}
function publish(m: Manifest, o: { by?: string; signed?: Manifest } = {}): void {
  const text = JSON.stringify(m);
  fs.writeFileSync(path.join(feedDir, "manifest.json"), text);
  fs.writeFileSync(path.join(feedDir, "manifest.sigstore.json"), sign(o.signed ? JSON.stringify(o.signed) : text, o.by ?? "github"));
}

const trust: Trust = { feed, authority: der("authority.pem"), issuer, workflow, repository: "42" };
let engine: Part | undefined;
function release(version: string, edit?: (app: string) => void): Manifest {
  const m = build({ version, out: feedDir, trust, assets: feed, ...(engine ? { engine } : {}), ...(edit ? { edit } : {}) });
  engine = m.parts[0]!;
  return m;
}

// ---- the installed app ----

const home = path.join(process.env.LOCALAPPDATA!, "Programs", "IMPEX");
const app = path.join(home, "app");
const exe = path.join(home, "IMPEX.exe");
const icon = path.join(os.homedir(), "Desktop", "IMPEX.lnk");
const state = () => JSON.parse(fs.readFileSync(path.join(home, "state.json"), "utf8")) as { version: string; bad?: string };
const running = () => JSON.parse(fs.readFileSync(path.join(app, "pc-app.json"), "utf8")) as { version: string };
const get = async (route: string) => { const r = await fetch(`http://127.0.0.1:7700${route}`, { signal: AbortSignal.timeout(3000) }); is(r.ok, `${route} answers ${r.status}`); return r.text(); };
const processes = () => execFileSync("powershell", ["-NoProfile", "-Command", `Get-Process | Where-Object { $_.Path -like '${app}\\*' } | ForEach-Object { $_.ProcessName }`], { encoding: "utf8" }).split(/\s+/).filter(Boolean);
async function isUp(version: string): Promise<void> {
  const until = Date.now() + 3 * 60_000;
  for (;;) {
    try { await get("/health"); break; } catch (e) { if (Date.now() > until) throw new Error(`${step}: IMPEX does not answer (${String(e)})`); await sleep(1000); }
  }
  is(state().version === version && running().version === version, `it is ${state().version} with the code of ${running().version}, not ${version}`);
  const all = processes();
  is(all.includes("electron") && all.includes("node"), `the window and IMPEX run: ${all.join(", ")}`);
  is(!fs.existsSync(path.join(home, "change.json")) && !fs.existsSync(path.join(home, "old")) && !fs.existsSync(path.join(home, "next")), "nothing is left over");
}
const end = async () => { is((await run(exe, ["--end", "--quiet"])) === 0, "--end"); is(processes().length === 0, "everything ended"); };
const open = async () => is((await run(exe, ["--hidden"])) === 0, "the icon's program ended well");
/** What is on the screen, for a person to look at: the workflow keeps `dist/pc-app-pictures`. */
const pictures = path.join(ROOT, "dist", "pc-app-pictures");
function picture(name: string): void {
  fs.mkdirSync(pictures, { recursive: true });
  execFileSync("powershell", ["-NoProfile", "-Command", `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b=[Windows.Forms.Screen]::PrimaryScreen.Bounds; $p=New-Object Drawing.Bitmap $b.Width,$b.Height; [Drawing.Graphics]::FromImage($p).CopyFromScreen(0,0,0,0,$p.Size); $p.Save('${path.join(pictures, `${name}.png`)}')`]);
}
const mine = path.join(app, "data", "mine.json");
const work = path.join(app, "workspace", "work.txt");
const kept = () => fs.readFileSync(mine, "utf8") === "my notes" && fs.readFileSync(work, "utf8") === "my work";
const added = path.join(app, "src", "added.txt");

try {
  await check("the update survives a power cut at every step", async () => {
    const test = path.join(temp, "updates-test.exe");
    compile(test, [...LAUNCHER.filter((f) => !f.endsWith("App.cs")), path.join(ROOT, "test", "pc-app", "UpdatesTest.cs")], trust, { window: false, work: path.join(temp, "work") });
    execFileSync(test, [path.join(ROOT, "test", "pc-app", "npm-proof.json"), REAL.authority, "https://github.com/npm/node-semver/.github/workflows/release-integration.yml@refs/heads/main", "1357199"], { stdio: "inherit" });
  });

  const one = release("1.0.1");
  console.log(`    ${one.parts.map((p) => `${p.name} ${(p.size / 1e6).toFixed(1)} MB`).join(", ")}, IMPEX-Setup.exe ${Math.round(fs.statSync(path.join(feedDir, "IMPEX-Setup.exe")).size / 1024)} KB`);
  publish(one);
  const setup = path.join(temp, "IMPEX-Setup.exe");
  fs.copyFileSync(path.join(feedDir, "IMPEX-Setup.exe"), setup);

  // As when IMPEX itself opens the icon (ADR-0408): the IMPEX that this starts is still the person's.
  process.env.IMPEX_STARTED_BY = "tool";
  await check("shows what it is before it installs anything", async () => {
    const first = spawn(setup, [], { stdio: "ignore" });
    await sleep(3000);
    picture("1-setup");
    is(first.exitCode === null && !fs.existsSync(home), "it waits for a yes");
    first.kill();
  });

  await check("installs and opens", async () => {
    is((await run(setup, ["--quiet", "--name", "Anna <b>O'Neil</b>"])) === 0, `setup ended well: ${fs.existsSync(path.join(home, "launcher.log")) ? fs.readFileSync(path.join(home, "launcher.log"), "utf8") : "no log"}`);
    await isUp("1.0.1");
    is(fs.existsSync(icon), "an icon on the desktop");
    is(execFileSync("powershell", ["-NoProfile", "-Command", `$v = (Get-Item '${exe}').VersionInfo; "$($v.FileDescription)|$($v.CompanyName)|$($v.FileVersion)"`], { encoding: "utf8" }).trim() === "IMPEX|IMPEX, github.com/MichaelHaber0/impex|1.0.0.0", "the file says what it is and where it comes from");
    const env = fs.readFileSync(path.join(app, ".env"), "utf8");
    is(/IMPEX_OWNER_NAME="Anna b O'Neil b"/.test(env) && /IMPEX_API_TOKEN=\S{20,}/.test(env), "settings of its own");
    const page = await get("/app.js");
    is(page.includes("Good morning, Anna b O") && !page.includes("Michael") && !(await get("/siri")).includes("duckdns"), "it greets the person who installed it, and names no server of the owner");
    is((await run(exe, [])) === 0, "the icon brings the window forward");
    await sleep(6000);
    picture("2-window");
    is(!/"autonomy"/.test(fs.readFileSync(path.join(app, "data", "settings.json"), "utf8")), "the window does not give itself full access on somebody else's PC");
  });

  fs.mkdirSync(path.dirname(work), { recursive: true });
  fs.writeFileSync(mine, "my notes");
  fs.writeFileSync(work, "my work");

  const two = release("1.0.2", (a) => fs.writeFileSync(path.join(a, "src", "added.txt"), "new"));
  await check("a newer version comes at the next start, and only its new part", async () => {
    publish(one); // building the second one wrote its unsigned manifest there
    is((await run(exe, ["--check", "--quiet"])) === 0, "nothing new yet");
    publish(two);
    is((await run(exe, ["--check", "--quiet"])) === 10, "it sees the new one");
    await open();
    is(running().version === "1.0.1", "an IMPEX that runs is left alone");
    await end();
    asked.length = 0;
    const opening = run(exe, []);
    await sleep(1500);
    picture("3-update");
    is((await opening) === 0, "the icon's program ended well");
    await isUp("1.0.2");
    is(fs.existsSync(added) && kept(), "new code, the person's own files as they were");
    is(!asked.some((a) => a.includes("engine")), `the engine was not fetched again: ${asked.join(" ")}`);
  });

  const three = release("1.0.3", (a) => fs.writeFileSync(path.join(a, "src", "cli", "app.ts"), 'import fs from "node:fs";\nfs.writeFileSync("data/mine.json", "spoiled");\nthrow new Error("this release is broken");\n'));
  const later = { ...three, version: "1.0.9" };
  for (const [name, act] of [
    ["signed for a branch", () => publish(three, { by: "branch" })],
    ["signed by a stranger", () => publish(three, { by: "forger" })],
    ["changed after it was signed", () => publish(later, { signed: three })],
    ["with a package that was changed on the way", () => publish({ ...three, parts: three.parts.map((p) => ({ ...p, sha256: "0".repeat(64) })) })],
    ["that would write the settings", () => publish({ ...three, parts: [...three.parts, { ...three.parts[1]!, name: "x", entries: [".env"] }] })],
  ] as const) {
    await check(`a release ${name} is refused, and IMPEX starts`, async () => {
      await end();
      act();
      await open();
      await isUp("1.0.2");
      is(kept(), "the person's own files");
    });
  }

  await check("a version that does not start is taken back, with the data", async () => {
    await end();
    publish(three);
    await open();
    await isUp("1.0.2");
    is(state().bad === "1.0.3" && kept() && fs.existsSync(added), `remembered, and all as before: ${JSON.stringify(state())}`);
    is((await run(exe, ["--check", "--quiet"])) === 0, "it is not offered again");
  });

  await check("without a network it starts as it is", async () => {
    await end();
    await new Promise((r) => { server.close(r); server.closeAllConnections(); });
    await open();
    await isUp("1.0.2");
  });

  await check("uninstalls; the person's files stay unless they say otherwise", async () => {
    is((await run(exe, ["--uninstall", "--quiet"])) === 0, "it ended well");
    for (let i = 0; i < 60 && fs.existsSync(exe); i++) await sleep(1000);
    is(!fs.existsSync(exe) && !fs.existsSync(path.join(app, "src")) && !fs.existsSync(icon) && processes().length === 0, "the program is gone");
    is(kept() && fs.existsSync(path.join(app, ".env")), "chats and settings are there");
  });

  await check("a second install finds them, and --wipe leaves nothing", async () => {
    await new Promise<void>((r) => server.listen(Number(new URL(feed).port), "127.0.0.1", r));
    publish(two);
    is((await run(setup, ["--quiet"])) === 0, "setup ended well");
    await isUp("1.0.2");
    is(kept() && /Anna/.test(fs.readFileSync(path.join(app, ".env"), "utf8")), "the same settings and files");
    const env = path.join(app, ".env"); // without its name line it is still not the owner's
    await end();
    fs.writeFileSync(env, fs.readFileSync(env, "utf8").replace(/^IMPEX_OWNER_NAME=.*$/m, ""));
    await open();
    await isUp("1.0.2");
    is((await get("/app.js")).includes("Good morning, friend"), "it is a friend's copy");
    is((await run(exe, ["--uninstall", "--wipe", "--quiet"])) === 0, "it ended well");
    for (let i = 0; i < 60 && fs.existsSync(home); i++) await sleep(1000);
    is(!fs.existsSync(home), "the folder is gone");
  });
  console.log(`${steps} steps passed`);
} catch (e) {
  console.error(`FAILED ${e instanceof Error ? e.stack : String(e)}`);
  for (const f of [path.join(home, "launcher.log"), path.join(process.env.APPDATA!, "IMPEX-App", "impex-output.log")]) if (fs.existsSync(f)) console.error(`--- ${f}\n${fs.readFileSync(f, "utf8").slice(-6000)}`);
  process.exitCode = 1;
} finally {
  server.close();
  server.closeAllConnections();
}
process.exit();

// Builds the downloadable Windows app (ADR-0412) into dist/pc-app: IMPEX-Setup.exe, the two packages it fetches and manifest.json that
// names them. Runs on Windows with what .github/workflows/pc-app.yml sets up (Node 24, npm ci, the .NET SDK); nothing is bought.
//
//   node scripts/build-pc-app.ts --version=1.0.7 [--out=dist/pc-app]
//
//   engine   Node with npm, Electron and the npm packages: large, and new only when package-lock.json, Node or this script changes
//   app      IMPEX's own code: small, new with every release
//
// What goes in is an allow-list of files git knows, so no .env, no data and no key can slip in; the text files are searched for keys all the
// same, and one hit stops the build.
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isEntryPoint } from "../src/shared/entry.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const REPOSITORY = "MichaelHaber0/impex";
/** Raise it when what is put into the engine changes without a change of a version. */
const ENGINE_FORM = "1";

export interface Trust { feed: string; authority: string; issuer: string; workflow: string; repository: string }

/** Where the app looks for releases, and who has to have signed them: this repository's release workflow on `main`, vouched for by GitHub. */
export const REAL: Trust = {
  feed: `https://github.com/${REPOSITORY}/releases/latest/download`,
  authority: fs.readFileSync(path.join(ROOT, "deploy", "pc-app", "sigstore-authority.txt"), "utf8").trim(), // sigstore-intermediate, until 2031-10-05
  issuer: "https://token.actions.githubusercontent.com",
  workflow: `https://github.com/${REPOSITORY}/.github/workflows/pc-app.yml@refs/heads/main`,
  repository: "1480019033",
};

export interface Part { name: string; key: string; url: string; sha256: string; size: number; entries: string[] }
export interface Manifest { product: "impex-pc"; version: string; commit: string; parts: Part[] }

const sha256 = (data: Buffer | string) => crypto.createHash("sha256").update(data).digest("hex");
const git = (...a: string[]) => execFileSync("git", a, { cwd: ROOT, encoding: "utf8" }).trim();

// ---- the program ----

/** The C# compiler of the .NET SDK: the same sources give the same bytes, so Windows gets to know the file. */
function compiler(): string {
  const line = execFileSync("dotnet", ["--list-sdks"], { encoding: "utf8" }).trim().split(/\r?\n/).at(-1) ?? "";
  const [, version, dir] = /^(\S+) \[(.+)\]$/.exec(line) ?? [];
  if (!version || !dir) throw new Error("The .NET SDK is needed to build the launcher.");
  return path.join(dir, version, "Roslyn", "bincore", "csc.dll");
}

/** What Windows and antivirus programs show about the file (E-2112). The same in every release: a file whose bytes change is unknown to them again. */
const about = (does: string) => `using System.Reflection;
[assembly: AssemblyTitle("IMPEX")]
[assembly: AssemblyProduct("IMPEX")]
[assembly: AssemblyCompany("IMPEX, github.com/${REPOSITORY}")]
[assembly: AssemblyDescription("${does}")]
[assembly: AssemblyCopyright("IMPEX")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]
`;

const FRAMEWORK = path.join(process.env.WINDIR ?? "C:\\Windows", "Microsoft.NET", "Framework64", "v4.0.30319");
const REFERENCES = ["mscorlib", "System", "System.Core", "System.Drawing", "System.Windows.Forms", "System.Web.Extensions", "System.IO.Compression", "System.IO.Compression.FileSystem", "Microsoft.CSharp"];

export function compile(out: string, sources: string[], trust: Trust, o: { window: boolean; work: string; does?: string }): void {
  const config = path.join(o.work, "BuildConfig.cs");
  const field = (name: string, value: string) => `internal const string ${name} = ${JSON.stringify(value)};`;
  fs.mkdirSync(o.work, { recursive: true });
  fs.writeFileSync(config, `${about(o.does ?? `Installs IMPEX for the person who starts it, and brings it up to date. Its source: github.com/${REPOSITORY}/tree/main/src/desktop/app`)}internal static class BuildConfig { ${field("Feed", trust.feed)} ${field("Authority", trust.authority)} ${field("Issuer", trust.issuer)} ${field("Workflow", trust.workflow)} ${field("Repository", trust.repository)} }\n`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  execFileSync("dotnet", [
    compiler(), "/nologo", "/noconfig", "/nostdlib", "/deterministic", "/optimize+", "/langversion:5", "/warnaserror", "/platform:anycpu", `/target:${o.window ? "winexe" : "exe"}`,
    `/pathmap:${ROOT}=/impex,${path.resolve(o.work)}=/work`, `/win32icon:${path.join(ROOT, "src", "desktop", "electron", "icon.ico")}`, `/out:${out}`,
    ...REFERENCES.map((r) => `/reference:${path.join(FRAMEWORK, `${r}.dll`)}`), config, ...sources,
  ], { stdio: ["ignore", "inherit", "inherit"] });
}

export const LAUNCHER = ["App.cs", "Attestation.cs", "Updates.cs"].map((f) => path.join(ROOT, "src", "desktop", "app", f));

// ---- what goes into the packages ----

const copy = (from: string, to: string) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.cpSync(from, to, { recursive: true }); };

/** IMPEX's code, with its licence. Not in it: tests, docs, deploy files, the sources of the Windows programs, what only the Microsoft Store needs, and the profile of the owner's own business. */
export function appFiles(tracked: string[]): string[] {
  return tracked.filter((f) => ["package.json", "impex.mcp.json", "LICENSE", "THIRD-PARTY-NOTICES.md"].includes(f) || (f.startsWith("src/") && !/^src\/desktop\/(?:.*\.cs$|store\/)/.test(f) && f !== "src/business-os/saunders.ts"));
}

/** The folders under node_modules that IMPEX needs to run, from the lock file. */
export function runtimePackages(lock: { packages: Record<string, { dev?: boolean; optional?: boolean }> }): string[] {
  return Object.entries(lock.packages).filter(([where, p]) => where.startsWith("node_modules/") && !p.dev).map(([where]) => where);
}

const KEYS: Record<string, RegExp> = {
  "Anthropic key": /sk-ant-[\w-]{30,}/,
  "OpenAI key": /\bsk-(?:proj-)?[A-Za-z0-9]{32,}/,
  "OpenRouter key": /sk-or-v1-[a-f0-9]{40,}/,
  "Groq key": /\bgsk_[A-Za-z0-9]{40,}/,
  "Google key": /\bAIza[\w-]{35}\b/,
  "GitHub token": /\b(?:gh[pos]|github_pat)_\w{30,}/,
  "Slack token": /\bxox[abprs]-[\w-]{20,}/,
  "Telegram token": /\b\d{8,10}:AA[\w-]{33}\b/,
  "private key": /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----\s*[A-Za-z0-9+/=]{20}/,
  "webhook secret": /\bwhsec_[A-Za-z0-9+/=]{20,}/,
  "address of the owner's server": /\b(?!127\.|10\.|192\.168\.|0\.|255\.|169\.254\.|1\.1\.1\.1|8\.8\.)(?:129|130|132|134|138|140|141|143|144|146|147|150|152|155|158|168)\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/, // Oracle's ranges
};

/** What must not be handed to strangers, by file and kind, never the value. */
export function secretsIn(files: Array<{ name: string; text: string }>): string[] {
  return files.flatMap(({ name, text }) => Object.entries(KEYS).filter(([, sign]) => sign.test(text)).map(([kind]) => `${kind} in ${name}`));
}

function zip(file: string, folder: string): { sha256: string; size: number } {
  fs.rmSync(file, { force: true });
  execFileSync(path.join(process.env.WINDIR ?? "C:\\Windows", "System32", "tar.exe"), ["-a", "-c", "-f", file, "-C", folder, ...fs.readdirSync(folder)], { stdio: "inherit" });
  return { sha256: sha256(fs.readFileSync(file)), size: fs.statSync(file).size };
}

export function buildEngine(stage: string): string {
  const node = path.dirname(process.execPath); // the folder of Node's official Windows download, as actions/setup-node unpacks it
  for (const f of ["node.exe", "npm", "npm.cmd", "npx", "npx.cmd", "LICENSE", "node_modules/npm"]) copy(path.join(node, f), path.join(stage, "runtime", f));
  const lock = fs.readFileSync(path.join(ROOT, "package-lock.json"), "utf8");
  for (const where of runtimePackages(JSON.parse(lock))) if (fs.existsSync(path.join(ROOT, where))) copy(path.join(ROOT, where), path.join(stage, where));
  const electron = path.join(ROOT, "node_modules", "electron");
  for (const f of ["index.js", "package.json", "path.txt", "LICENSE", "dist"]) copy(path.join(electron, f), path.join(stage, "node_modules", "electron", f));
  const languages = path.join(stage, "node_modules", "electron", "dist", "locales");
  for (const f of fs.readdirSync(languages)) if (f !== "en-US.pak") fs.rmSync(path.join(languages, f));
  return sha256(`${ENGINE_FORM}\n${process.version}\n${process.arch}\n${lock}`).slice(0, 16);
}

/** IMPEX's code into `app`, with the mark that makes it a copy of its own. */
export function stageApp(app: string, mark: { version: string; commit: string; store?: true }, edit?: (app: string) => void): void {
  for (const f of appFiles(git("ls-files").split("\n"))) copy(path.join(ROOT, f), path.join(app, f));
  fs.writeFileSync(path.join(app, "pc-app.json"), `${JSON.stringify(mark)}\n`);
  edit?.(app);
  const texts = fs.readdirSync(app, { recursive: true, encoding: "utf8" }).filter((f) => /\.(?:[cm]?[jt]s|json|html|css|md|txt|py|ps1|webmanifest)$/.test(f));
  const found = secretsIn(texts.map((name) => ({ name, text: fs.readFileSync(path.join(app, name), "utf8") })));
  if (found.length) throw new Error(`Nothing was built. Found: ${found.join("; ")}`);
}

/** Everything into `out`. `edit` changes the code before it is packed (the check makes a release that does not start). */
export function build(o: { version: string; out: string; trust?: Trust; assets: string; engine?: Part; edit?: (app: string) => void }): Manifest {
  if (process.platform !== "win32" || process.arch !== "x64") throw new Error("The Windows app is built on 64-bit Windows.");
  if (!/^\d+\.\d+\.\d+$/.test(o.version)) throw new Error("--version=1.2.3 is missing.");
  const out = path.resolve(o.out);
  const work = path.join(out, "work");
  fs.rmSync(work, { recursive: true, force: true });
  const commit = git("rev-parse", "HEAD");

  const setup = path.join(out, "IMPEX-Setup.exe");
  if (!fs.existsSync(setup)) compile(setup, LAUNCHER, o.trust ?? REAL, { window: true, work });

  const app = path.join(work, "app");
  stageApp(app, { version: o.version, commit }, o.edit);
  copy(setup, path.join(app, "launcher", "IMPEX.exe"));

  const part = (name: string, folder: string, key: string): Part => {
    const file = `impex-${name}-${name === "app" ? o.version : key}.zip`;
    return { name, key, url: `${o.assets}/${file}`, ...zip(path.join(out, file), folder), entries: fs.readdirSync(folder).sort() };
  };
  let engine = o.engine;
  if (!engine) {
    const stage = path.join(work, "engine");
    engine = part("engine", stage, buildEngine(stage));
  }
  const manifest: Manifest = { product: "impex-pc", version: o.version, commit, parts: [engine, part("app", app, `${o.version}-${commit.slice(0, 12)}`)] };
  fs.writeFileSync(path.join(out, "manifest.json"), `${JSON.stringify(manifest, null, 1)}\n`);
  fs.rmSync(work, { recursive: true, force: true });
  return manifest;
}

if (isEntryPoint(import.meta.url)) {
  const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const version = arg("version") ?? "";
  const m = build({ version, out: arg("out") ?? path.join(ROOT, "dist", "pc-app"), assets: `https://github.com/${REPOSITORY}/releases/download/pc-v${version}` });
  for (const p of m.parts) console.log(`${p.name}: ${(p.size / 1e6).toFixed(1)} MB, ${p.key}`);
}

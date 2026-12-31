// Builds the downloadable Linux app (ADR-0500) into dist/linux-app: for each kind of chip a package for Debian, Ubuntu and Mint and an archive
// for every other Linux, the packages the app fetches and manifest-linux.json that names them. Runs on Linux with Node 24, `npm ci`, unzip and
// dpkg-deb; nothing is bought.
//
//   node scripts/build-linux-app.ts --version=1.0.7 [--out=dist/linux-app]
//
//   IMPEX       Electron with src/desktop/mac in it (the Mac's starter knows Linux): installs, updates and shows IMPEX. It is installed once and
//               does not change itself; the package puts it into /opt/IMPEX, which belongs to the system
//   engine      Node with npm, and the npm packages, for one kind of chip
//   app         IMPEX's own code, the same files as in the Windows and Mac packages; Dive's mouse and keyboard is a Python file among them
//               (src/dive/linux/hands.py, ADR-0501), so nothing is compiled
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { isEntryPoint } from "../src/shared/entry.ts";
import { buildEngine, fetched, pack, type Chip } from "./build-mac-app.ts";
import { appFiles, REAL, secretsIn, type Part, type Trust } from "./build-pc-app.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const { SHELL } = createRequire(import.meta.url)("../src/desktop/mac/updates.cjs") as { SHELL: number };
const REPOSITORY = "MichaelHaber0/impex";
/** The Mac app's Electron, for Linux, with GitHub's sums of it. */
const ELECTRON = { version: "45.8.2", x64: "fac4e412c83c71d4fe78c098aba46486db84e76e7511bce28dfe914ee2c737a3", arm64: "95495383472fad0dd0ad369db46ec53b59ec74b47ce44efc3f67011b8b31eecc" };

export type { Chip };
export const CHIPS: Chip[] = ["x64", "arm64"];
/** The files a person downloads. */
export const packageName = (chip: Chip) => (chip === "x64" ? "IMPEX-Linux.deb" : "IMPEX-Linux-arm64.deb");
export const archiveName = (chip: Chip) => (chip === "x64" ? "IMPEX-Linux.tar.gz" : "IMPEX-Linux-arm64.tar.gz");
export interface LinuxManifest { product: "impex-linux"; version: string; commit: string; shell: number; parts: Partial<Record<Chip, Part[]>> }

const run = (file: string, ...args: string[]) => execFileSync(file, args, { stdio: ["ignore", "pipe", "inherit"], encoding: "utf8" }).trim();
const copy = (from: string, to: string) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.cpSync(from, to, { recursive: true, verbatimSymlinks: true }); };

/** What the desktop shows in its menu of programs. */
export const menuEntry = (program: string, icon: string) => `[Desktop Entry]\nType=Application\nName=IMPEX\nComment=Your free AI assistant\nExec=${program}\nIcon=${icon}\nTerminal=false\nCategories=Utility;Office;\n`;

/** What the package tells the system: what IMPEX's window needs, and what Dive's mouse and keyboard needs (Python, and the libraries it asks). The
 *  names with "t64" are the same libraries on Ubuntu 24.04 and later. */
export const control = (version: string, chip: Chip, kb: number) => `Package: impex
Version: ${version}
Architecture: ${chip === "x64" ? "amd64" : "arm64"}
Maintainer: IMPEX <noreply@github.com>
Installed-Size: ${kb}
Depends: libgtk-3-0t64 | libgtk-3-0, libnss3, libasound2t64 | libasound2, libgbm1, libxss1, libxtst6, libxi6, libxfixes3, libatspi2.0-0t64 | libatspi2.0-0, at-spi2-core, python3, tar, xdg-utils
Recommends: libgdk-pixbuf-2.0-0
Section: utils
Priority: optional
Homepage: https://github.com/${REPOSITORY}
Description: IMPEX, a free AI assistant for your computer
 Tell it in plain words what you need, and it works on your files, programs
 and websites. It keeps itself up to date in your own folder.
`;

/** The folder `IMPEX` with the program `impex` in it. */
async function buildShell(chip: Chip, version: string, trust: Trust, work: string, cache: string): Promise<string> {
  const zip = await fetched(`https://github.com/electron/electron/releases/download/v${ELECTRON.version}/electron-v${ELECTRON.version}-linux-${chip}.zip`, ELECTRON[chip], cache);
  const dir = path.join(work, `shell-${chip}`, "IMPEX");
  fs.mkdirSync(dir, { recursive: true });
  run("unzip", "-q", zip, "-d", dir);
  fs.renameSync(path.join(dir, "electron"), path.join(dir, "impex"));
  // The licences stay beside the program (ADR-0461). One that is missing stops the build.
  fs.renameSync(path.join(dir, "LICENSE"), path.join(dir, "LICENSE.electron.txt"));
  if (!fs.existsSync(path.join(dir, "LICENSES.chromium.html"))) throw new Error("Chromium's licences are not in Electron's archive.");
  for (const f of ["LICENSE", "THIRD-PARTY-NOTICES.md"]) copy(path.join(ROOT, f), path.join(dir, f));
  const resources = path.join(dir, "resources"), app = path.join(resources, "app");
  fs.rmSync(path.join(resources, "default_app.asar"), { force: true });
  for (const f of ["main.cjs", "updates.cjs", "attestation.cjs"]) copy(path.join(ROOT, "src", "desktop", "mac", f), path.join(app, f));
  for (const f of ["address.cjs", "icon.png"]) copy(path.join(ROOT, "src", "desktop", "electron", f), path.join(app, f));
  fs.writeFileSync(path.join(app, "package.json"), JSON.stringify({ name: "impex", productName: "IMPEX", version, main: "main.cjs" }));
  fs.writeFileSync(path.join(app, "trust.json"), JSON.stringify(trust));
  for (const f of ["impex", "chrome-sandbox", "chrome_crashpad_handler"]) fs.chmodSync(path.join(dir, f), 0o755);
  return dir;
}

/** The archive: unpacked anywhere, `IMPEX/impex` starts it. */
function archive(file: string, shell: string): void {
  fs.rmSync(file, { force: true });
  run("tar", "-czf", file, "--owner=0", "--group=0", "-C", path.dirname(shell), "IMPEX");
}

/** The package: IMPEX in /opt, its entry in the menu, its icon, and `impex` as a command. Chromium's own guard between its parts belongs to root
 *  there and may act as root: that is how it works where a system forbids the other way to programs it does not know (Ubuntu 24.04 and later). */
function debian(file: string, shell: string, version: string, chip: Chip, work: string): void {
  const root = path.join(work, `deb-${chip}`);
  fs.rmSync(root, { recursive: true, force: true });
  copy(shell, path.join(root, "opt", "IMPEX"));
  fs.chmodSync(path.join(root, "opt", "IMPEX", "chrome-sandbox"), 0o4755);
  copy(path.join(ROOT, "src", "desktop", "electron", "icon.png"), path.join(root, "usr", "share", "icons", "hicolor", "256x256", "apps", "impex.png"));
  fs.mkdirSync(path.join(root, "usr", "share", "applications"), { recursive: true });
  fs.writeFileSync(path.join(root, "usr", "share", "applications", "impex.desktop"), menuEntry("/opt/IMPEX/impex", "impex"));
  fs.mkdirSync(path.join(root, "usr", "bin"), { recursive: true });
  fs.symlinkSync("/opt/IMPEX/impex", path.join(root, "usr", "bin", "impex"));
  const kb = Math.ceil(Number(run("du", "-sk", root).split(/\s/)[0]));
  fs.mkdirSync(path.join(root, "DEBIAN"), { mode: 0o755 });
  fs.writeFileSync(path.join(root, "DEBIAN", "control"), control(version, chip, kb));
  // Folders as a system has them, whatever this computer makes new ones like.
  for (const d of [root, ...fs.readdirSync(root, { recursive: true, encoding: "utf8" }).map((f) => path.join(root, f))]) if (fs.lstatSync(d).isDirectory()) fs.chmodSync(d, 0o755);
  fs.rmSync(file, { force: true });
  run("dpkg-deb", "--root-owner-group", "-Zxz", "--build", root, file);
  fs.rmSync(root, { recursive: true, force: true });
}

/** Everything into `out`. `edit` changes the code before it is packed (the check makes a release that does not start). */
export async function build(o: { version: string; out: string; assets: string; trust?: Trust; chips?: Chip[]; shells?: boolean; engines?: Partial<Record<Chip, Part>>; edit?: (app: string) => void }): Promise<LinuxManifest> {
  if (process.platform !== "linux") throw new Error("The Linux app is built on Linux.");
  if (!/^\d+\.\d+\.\d+$/.test(o.version)) throw new Error("--version=1.2.3 is missing.");
  const out = path.resolve(o.out), work = path.join(out, "work"), cache = path.join(ROOT, "dist", "linux-cache");
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(work, { recursive: true });
  const git = (...a: string[]) => execFileSync("git", a, { cwd: ROOT, encoding: "utf8" }).trim();
  const commit = git("rev-parse", "HEAD");
  const part = (name: string, file: string, folder: string, key: string): Part => ({ name, key, url: `${o.assets}/${file}`, ...pack(path.join(out, file), folder), entries: fs.readdirSync(folder).sort() });

  const app = path.join(work, "app");
  for (const f of appFiles(git("ls-files").split("\n"))) copy(path.join(ROOT, f), path.join(app, f));
  if (!fs.existsSync(path.join(app, "src", "dive", "linux", "hands.py"))) throw new Error("Dive's mouse and keyboard for Linux is not among the files.");
  fs.writeFileSync(path.join(app, "pc-app.json"), `${JSON.stringify({ version: o.version, commit })}\n`);
  o.edit?.(app);
  const texts = fs.readdirSync(app, { recursive: true, encoding: "utf8" }).filter((f) => /\.(?:[cm]?[jt]s|json|html|css|md|txt|py|ps1|webmanifest)$/.test(f));
  const found = secretsIn(texts.map((name) => ({ name, text: fs.readFileSync(path.join(app, name), "utf8") })));
  if (found.length) throw new Error(`Nothing was built. Found: ${found.join("; ")}`);
  const code = part("app", `impex-linux-app-${o.version}.tar.gz`, app, `${o.version}-${commit.slice(0, 12)}`);

  const parts: LinuxManifest["parts"] = {};
  for (const chip of o.chips ?? CHIPS) {
    let engine = o.engines?.[chip];
    if (!engine) {
      const stage = path.join(work, chip), key = await buildEngine(chip, stage, cache, "linux");
      engine = part("engine", `impex-linux-engine-${chip}-${key}.tar.gz`, path.join(stage, "engine"), key);
    }
    parts[chip] = [engine, code];
    if (o.shells !== false) {
      const shell = await buildShell(chip, o.version, o.trust ?? REAL, work, cache);
      archive(path.join(out, archiveName(chip)), shell);
      debian(path.join(out, packageName(chip)), shell, o.version, chip, work);
    }
  }
  const manifest: LinuxManifest = { product: "impex-linux", version: o.version, commit, shell: SHELL, parts };
  fs.writeFileSync(path.join(out, "manifest-linux.json"), `${JSON.stringify(manifest, null, 1)}\n`);
  fs.rmSync(work, { recursive: true, force: true });
  return manifest;
}

if (isEntryPoint(import.meta.url)) {
  const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const version = arg("version") ?? "";
  const m = await build({ version, out: arg("out") ?? path.join(ROOT, "dist", "linux-app"), assets: `https://github.com/${REPOSITORY}/releases/download/pc-v${version}` });
  for (const chip of CHIPS) for (const p of m.parts[chip]!) console.log(`${chip} ${p.name}: ${(p.size / 1e6).toFixed(1)} MB, ${p.key}`);
}

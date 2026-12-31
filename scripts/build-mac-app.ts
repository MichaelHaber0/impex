// Builds the downloadable Mac app (ADR-0445) into dist/mac-app: a disk image with IMPEX.app for each kind of Mac, the packages the app
// fetches and manifest-mac.json that names them. Runs on a Mac with Node 24 and `npm ci`; nothing is bought.
//
//   node scripts/build-mac-app.ts --version=1.0.7 [--out=dist/mac-app]
//
//   IMPEX.app   Electron with src/desktop/mac in it: installs, updates and shows IMPEX. It is downloaded once and does not change itself
//   engine      Node with npm, and the npm packages, for one kind of chip
//   app         IMPEX's own code, the same files as in the Windows package, and the program that is Dive's mouse and keyboard
//
// The signature is "ad hoc" (codesign -s -): it costs nothing, and a Mac with an Apple chip starts no program without one. It names nobody,
// so macOS asks the person at the first start.
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { isEntryPoint } from "../src/shared/entry.ts";
import { buildHands } from "./build-mac-hands.ts";
import { appFiles, REAL, runtimePackages, secretsIn, type Part, type Trust } from "./build-pc-app.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const { SHELL } = createRequire(import.meta.url)("../src/desktop/mac/updates.cjs") as { SHELL: number };
const REPOSITORY = "MichaelHaber0/impex";
/** Raise it when what is put into the engine changes without a change of a version. */
const ENGINE_FORM = "1";
/** The app's own Electron, with GitHub's sums of it. Not the Windows one (33): that one slows a whole Mac with macOS 26 down. */
const ELECTRON = { version: "45.8.2", arm64: "4b70082b29acbb746d1a0d4f20290ca7f988f2c07a29a2082b2b3b88bac79b1e", x64: "5f24b6b10fdc4c40ca1ff4927cc4f7f29a3743f63230a4970d10c282f5b8ab2f" };
/** What Node 24 needs. */
const OLDEST_MACOS = "13.5";

export type Chip = "arm64" | "x64";
export const CHIPS: Chip[] = ["arm64", "x64"];
/** The file a person downloads. */
export const imageName = (chip: Chip) => (chip === "arm64" ? "IMPEX-Mac.dmg" : "IMPEX-Mac-Intel.dmg");
export interface MacManifest { product: "impex-mac"; version: string; commit: string; shell: number; parts: Partial<Record<Chip, Part[]>> }

const sha256 = (data: Buffer | string) => crypto.createHash("sha256").update(data).digest("hex");
const run = (file: string, ...args: string[]) => execFileSync(file, args, { stdio: ["ignore", "pipe", "inherit"], encoding: "utf8" }).trim();
const copy = (from: string, to: string) => { fs.mkdirSync(path.dirname(to), { recursive: true }); fs.cpSync(from, to, { recursive: true, verbatimSymlinks: true }); };

/** What stands at an address, with two more tries: one lost connection would cost the whole release (Windows' too). */
export async function load(url: string): Promise<Buffer> {
  for (let left = 2; ; left--) {
    try {
      const answer = await fetch(url);
      if (!answer.ok) throw new Error(`${url}: ${answer.status}`);
      return Buffer.from(await answer.arrayBuffer());
    } catch (e) {
      if (!left) throw e;
      console.log(`    once more: ${url} (${String(e)})`);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

/** A file from the net, kept in `cache`, with the right sum or not at all. */
export async function fetched(url: string, sum: string, cache: string): Promise<string> {
  const file = path.join(cache, path.basename(url));
  if (!fs.existsSync(file) || sha256(fs.readFileSync(file)) !== sum) {
    fs.mkdirSync(cache, { recursive: true });
    const data = await load(url);
    if (sha256(data) !== sum) throw new Error(`${url} is not the file it should be.`);
    fs.writeFileSync(file, data);
  }
  return file;
}

// ---- IMPEX.app ----

/** What macOS shows and asks about the app. */
export const PLIST: Record<string, string> = {
  CFBundleName: "IMPEX", CFBundleDisplayName: "IMPEX", CFBundleExecutable: "IMPEX", CFBundleIdentifier: "org.duckdns.theimpex.app",
  CFBundleIconFile: "impex.icns", LSMinimumSystemVersion: OLDEST_MACOS, LSApplicationCategoryType: "public.app-category.productivity",
  NSMicrophoneUsageDescription: "IMPEX listens when you talk to it.",
  NSHumanReadableCopyright: `IMPEX, github.com/${REPOSITORY}`,
};

async function buildShell(chip: Chip, version: string, trust: Trust, work: string, cache: string): Promise<string> {
  const zip = await fetched(`https://github.com/electron/electron/releases/download/v${ELECTRON.version}/electron-v${ELECTRON.version}-darwin-${chip}.zip`, ELECTRON[chip], cache);
  const dir = path.join(work, `shell-${chip}`), bundle = path.join(dir, "IMPEX.app"), inside = path.join(bundle, "Contents");
  fs.mkdirSync(dir, { recursive: true });
  run("/usr/bin/ditto", "-x", "-k", zip, dir);
  fs.renameSync(path.join(dir, "Electron.app"), bundle);
  // The licences lie beside Electron's app, which is all that is kept: they go into it (ADR-0461). One that is missing stops the build.
  for (const [from, to] of [["LICENSE", "LICENSE.electron.txt"], ["LICENSES.chromium.html", "LICENSES.chromium.html"]] as const) fs.renameSync(path.join(dir, from), path.join(inside, "Resources", to));
  for (const f of ["LICENSE", "THIRD-PARTY-NOTICES.md"]) copy(path.join(ROOT, f), path.join(inside, "Resources", f));
  for (const f of fs.readdirSync(dir)) if (f !== "IMPEX.app") fs.rmSync(path.join(dir, f), { recursive: true });
  fs.renameSync(path.join(inside, "MacOS", "Electron"), path.join(inside, "MacOS", "IMPEX"));
  for (const [key, value] of Object.entries({ ...PLIST, CFBundleVersion: version, CFBundleShortVersionString: version })) run("/usr/bin/plutil", "-replace", key, "-string", value, path.join(inside, "Info.plist"));
  const resources = path.join(inside, "Resources"), app = path.join(resources, "app");
  for (const f of ["default_app.asar", "electron.icns"]) fs.rmSync(path.join(resources, f), { force: true });
  for (const f of ["main.cjs", "updates.cjs", "attestation.cjs"]) copy(path.join(ROOT, "src", "desktop", "mac", f), path.join(app, f));
  for (const f of ["address.cjs", "icon.png"]) copy(path.join(ROOT, "src", "desktop", "electron", f), path.join(app, f));
  fs.writeFileSync(path.join(app, "package.json"), JSON.stringify({ name: "impex", productName: "IMPEX", version, main: "main.cjs" }));
  fs.writeFileSync(path.join(app, "trust.json"), JSON.stringify(trust));
  const set = path.join(work, "impex.iconset"); // macOS wants every size for itself
  if (!fs.existsSync(set)) {
    fs.mkdirSync(set);
    for (const n of [16, 32, 128, 256, 512]) for (const [k, name] of [[1, `icon_${n}x${n}.png`], [2, `icon_${n}x${n}@2x.png`]] as const) run("/usr/bin/sips", "-z", String(n * k), String(n * k), path.join(ROOT, "logo", "IMPEX-logo-2048.png"), "--out", path.join(set, name));
  }
  run("/usr/bin/iconutil", "-c", "icns", set, "-o", path.join(resources, "impex.icns"));
  run("/usr/bin/codesign", "--force", "--deep", "--sign", "-", bundle);
  run("/usr/bin/codesign", "--verify", "--deep", "--strict", bundle);
  return bundle;
}

/** The disk image: the app, and beside it the folder it is dragged into. */
function image(file: string, bundle: string): void {
  const dir = path.dirname(bundle);
  fs.symlinkSync("/Applications", path.join(dir, "Applications"));
  fs.rmSync(file, { force: true });
  for (let tries = 1; ; tries++) { // "Resource busy", now and then, on GitHub's Macs
    try { run("/usr/bin/hdiutil", "create", "-quiet", "-ov", "-volname", "IMPEX", "-srcfolder", dir, "-format", "ULFO", file); return; } catch (e) { if (tries === 4) throw e; run("/bin/sleep", "5"); }
  }
}

// ---- the packages ----

/** `system`: "darwin", or "linux" for the Linux app (scripts/build-linux-app.ts). */
export async function buildEngine(chip: Chip, stage: string, cache: string, system: "darwin" | "linux" = "darwin"): Promise<string> {
  const from = `https://nodejs.org/dist/${process.version}`, name = `node-${process.version}-${system}-${chip}`;
  const sums = (await load(`${from}/SHASUMS256.txt`)).toString("utf8");
  const sum = sums.split("\n").find((l) => l.endsWith(`  ${name}.tar.gz`))?.split(" ")[0];
  if (!sum) throw new Error(`Node ${process.version} has no sum for ${chip}.`);
  const node = path.join(stage, "node");
  fs.mkdirSync(node, { recursive: true });
  run("/usr/bin/tar", "-xzf", await fetched(`${from}/${name}.tar.gz`, sum, cache), "-C", node, "--strip-components", "1");
  const engine = path.join(stage, "engine");
  for (const f of ["bin/node", "bin/npm", "bin/npx", "lib/node_modules/npm", "LICENSE"]) copy(path.join(node, f), path.join(engine, "runtime", f));
  const lock = fs.readFileSync(path.join(ROOT, "package-lock.json"), "utf8");
  for (const where of runtimePackages(JSON.parse(lock))) if (fs.existsSync(path.join(ROOT, where))) copy(path.join(ROOT, where), path.join(engine, where));
  const native = fs.readdirSync(path.join(engine, "node_modules"), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".node"));
  if (native.length) throw new Error(`Made for one kind of chip only: ${native.join(", ")}`); // both engines take the packages of this Mac
  return sha256(`${ENGINE_FORM}\n${process.version}\n${system === "darwin" ? "" : `${system}-`}${chip}\n${lock}`).slice(0, 16);
}

export function pack(file: string, folder: string): { sha256: string; size: number } {
  fs.rmSync(file, { force: true });
  execFileSync("/usr/bin/tar", ["-czf", file, "-C", folder, ...fs.readdirSync(folder)], { stdio: "inherit", env: { ...process.env, COPYFILE_DISABLE: "1" } }); // without a Mac's own extra files
  return { sha256: sha256(fs.readFileSync(file)), size: fs.statSync(file).size };
}

/** Everything into `out`. `edit` changes the code before it is packed (the check makes a release that does not start). */
export async function build(o: { version: string; out: string; assets: string; trust?: Trust; chips?: Chip[]; images?: boolean; engines?: Partial<Record<Chip, Part>>; edit?: (app: string) => void }): Promise<MacManifest> {
  if (process.platform !== "darwin") throw new Error("The Mac app is built on a Mac.");
  if (!/^\d+\.\d+\.\d+$/.test(o.version)) throw new Error("--version=1.2.3 is missing.");
  const out = path.resolve(o.out), work = path.join(out, "work"), cache = path.join(ROOT, "dist", "mac-cache");
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(work, { recursive: true });
  const git = (...a: string[]) => execFileSync("git", a, { cwd: ROOT, encoding: "utf8" }).trim();
  const commit = git("rev-parse", "HEAD");
  const part = (name: string, file: string, folder: string, key: string): Part => ({ name, key, url: `${o.assets}/${file}`, ...pack(path.join(out, file), folder), entries: fs.readdirSync(folder).sort() });

  const app = path.join(work, "app");
  for (const f of appFiles(git("ls-files").split("\n"))) copy(path.join(ROOT, f), path.join(app, f));
  buildHands(path.join(app, "src", "dive", "mac", "impex-hands")); // Dive's mouse and keyboard, for both chips (ADR-0463)
  fs.writeFileSync(path.join(app, "pc-app.json"), `${JSON.stringify({ version: o.version, commit })}\n`);
  o.edit?.(app);
  const texts = fs.readdirSync(app, { recursive: true, encoding: "utf8" }).filter((f) => /\.(?:[cm]?[jt]s|json|html|css|md|txt|py|ps1|webmanifest)$/.test(f));
  const found = secretsIn(texts.map((name) => ({ name, text: fs.readFileSync(path.join(app, name), "utf8") })));
  if (found.length) throw new Error(`Nothing was built. Found: ${found.join("; ")}`);
  const code = part("app", `impex-mac-app-${o.version}.tar.gz`, app, `${o.version}-${commit.slice(0, 12)}`);

  const parts: MacManifest["parts"] = {};
  for (const chip of o.chips ?? CHIPS) {
    let engine = o.engines?.[chip];
    if (!engine) {
      const stage = path.join(work, chip), key = await buildEngine(chip, stage, cache);
      engine = part("engine", `impex-mac-engine-${chip}-${key}.tar.gz`, path.join(stage, "engine"), key);
    }
    parts[chip] = [engine, code];
    if (o.images !== false) image(path.join(out, imageName(chip)), await buildShell(chip, o.version, o.trust ?? REAL, work, cache));
  }
  const manifest: MacManifest = { product: "impex-mac", version: o.version, commit, shell: SHELL, parts };
  fs.writeFileSync(path.join(out, "manifest-mac.json"), `${JSON.stringify(manifest, null, 1)}\n`);
  fs.rmSync(work, { recursive: true, force: true });
  return manifest;
}

if (isEntryPoint(import.meta.url)) {
  const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const version = arg("version") ?? "";
  const m = await build({ version, out: arg("out") ?? path.join(ROOT, "dist", "mac-app"), assets: `https://github.com/${REPOSITORY}/releases/download/pc-v${version}` });
  for (const chip of CHIPS) for (const p of m.parts[chip]!) console.log(`${chip} ${p.name}: ${(p.size / 1e6).toFixed(1)} MB, ${p.key}`);
}

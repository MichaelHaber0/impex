// Builds IMPEX for the Microsoft Store (ADR-0460) into dist/store-app: one unsigned IMPEX.msix. The Store signs it, so Windows trusts it and it
// costs nothing. Runs on Windows with what .github/workflows/store-app.yml sets up (Node 24, npm ci, the .NET SDK, the Windows SDK).
//
//   node scripts/build-store-app.ts --version=1.0.7 [--out=dist/store-app]
//
// deploy/store.json holds the name and publisher that Partner Center gave the app; the Store refuses a package with others.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { isEntryPoint } from "../src/shared/entry.ts";
import { buildEngine, compile, REAL, stageApp } from "./build-pc-app.ts";

const ROOT = path.resolve(import.meta.dirname, "..");
const STORE = path.join(ROOT, "src", "desktop", "store");

export interface Identity { identity: string; publisher: string; publisherName: string; name: string }
export const identityNow = (): Identity => JSON.parse(fs.readFileSync(path.join(ROOT, "deploy", "store.json"), "utf8")) as Identity;

/** The package's manifest. The Store wants a version of four numbers and keeps the last one for itself: 0. */
export function manifestFor(id: Identity, version: string): string {
  if (!/^[1-9]\d*\.\d+\.\d+$/.test(version)) throw new Error("--version=1.2.3 is missing.");
  const values: Record<string, string> = { ...id, version: `${version}.0` };
  return fs.readFileSync(path.join(STORE, "AppxManifest.xml"), "utf8").replace(/<!--[\s\S]*?-->\s*/g, "").replace(/\{(\w+)\}/g, (all, name: string) => {
    const value = values[name];
    if (!value) throw new Error(`${all} has no value: see deploy/store.json.`);
    return value.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  });
}

/** A program of the Windows SDK, the newest that is installed. */
export function sdk(name: string): string {
  const bin = path.join(process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", "Windows Kits", "10", "bin");
  const found = fs.readdirSync(bin).filter((d) => /^10\./.test(d)).sort((a, b) => a.localeCompare(b, "en", { numeric: true })).reverse().map((d) => path.join(bin, d, "x64", name)).find((f) => fs.existsSync(f));
  if (!found) throw new Error(`The Windows SDK is needed: no ${name}.`);
  return found;
}

export function build(o: { version: string; out: string; identity?: Identity; edit?: (app: string) => void }): string {
  if (process.platform !== "win32" || process.arch !== "x64") throw new Error("The Store app is built on 64-bit Windows.");
  const manifest = manifestFor(o.identity ?? identityNow(), o.version);
  const out = path.resolve(o.out), work = path.join(out, "work"), stage = path.join(work, "package"), app = path.join(stage, "app");
  fs.rmSync(work, { recursive: true, force: true });
  stageApp(app, { version: o.version, commit: execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim(), store: true }, o.edit);
  buildEngine(app);
  const exe = path.join(stage, "IMPEX.exe");
  compile(exe, [path.join(STORE, "StoreApp.cs")], REAL, { window: true, work: path.join(work, "compile"), does: "Opens IMPEX from the Microsoft Store" });
  fs.copyFileSync(exe, path.join(stage, "IMPEX-Startup.exe"));

  // The pictures in their sizes are listed in resources.pri, made from a folder that holds nothing else.
  const pictures = path.join(work, "pictures"), config = path.join(work, "pri.xml");
  fs.cpSync(path.join(STORE, "assets"), path.join(pictures, "Assets"), { recursive: true });
  fs.writeFileSync(path.join(pictures, "AppxManifest.xml"), manifest);
  const quietly = { stdio: ["ignore", "ignore", "inherit"] as ["ignore", "ignore", "inherit"] };
  execFileSync(sdk("makepri.exe"), ["createconfig", "/cf", config, "/dq", "en-US", "/pv", "10.0.0", "/o"], quietly);
  fs.writeFileSync(config, fs.readFileSync(config, "utf8").replace(/<packaging>[\s\S]*?<\/packaging>/, "")); // one package for all sizes
  execFileSync(sdk("makepri.exe"), ["new", "/pr", pictures, "/cf", config, "/mn", path.join(pictures, "AppxManifest.xml"), "/of", path.join(stage, "resources.pri"), "/o"], quietly);
  fs.cpSync(pictures, stage, { recursive: true });

  const file = path.join(out, "IMPEX.msix");
  execFileSync(sdk("makeappx.exe"), ["pack", "/d", stage, "/p", file, "/o"], { stdio: ["ignore", "ignore", "inherit"], maxBuffer: 1e9 });
  fs.rmSync(work, { recursive: true, force: true });
  return file;
}

if (isEntryPoint(import.meta.url)) {
  const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const file = build({ version: arg("version") ?? "", out: arg("out") ?? path.join(ROOT, "dist", "store-app") });
  console.log(`${file}: ${(fs.statSync(file).size / 1e6).toFixed(1)} MB for ${identityNow().identity}`);
}

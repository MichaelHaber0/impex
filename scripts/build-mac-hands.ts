// Compiles the Mac helper of IMPEX Dive (ADR-0463), src/dive/mac/Hands.swift, into one program for both kinds of chip, with Apple's own compiler.
//
//   node scripts/build-mac-hands.ts [--out=src/dive/mac/impex-hands]
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { MAC_HELPER, MAC_SOURCE } from "../src/dive/hands.ts";
import { isEntryPoint } from "../src/shared/entry.ts";

/** The oldest macOS IMPEX runs on (scripts/build-mac-app.ts). */
const OLDEST = "13.5";

export function buildHands(out = MAC_HELPER): string {
  if (process.platform !== "darwin") throw new Error("The Mac helper is built on a Mac.");
  const run = (file: string, ...args: string[]) => execFileSync(file, args, { stdio: "inherit" });
  const parts = ["arm64", "x86_64"].map((chip) => {
    const part = `${out}.${chip}`;
    run("/usr/bin/xcrun", "swiftc", "-O", "-swift-version", "5", "-target", `${chip}-apple-macos${OLDEST}`, MAC_SOURCE, "-o", part);
    return part;
  });
  run("/usr/bin/lipo", "-create", ...parts, "-output", out);
  for (const part of parts) fs.rmSync(part);
  run("/usr/bin/codesign", "--force", "--sign", "-", "--identifier", "org.duckdns.theimpex.hands", out); // Apple's chips start nothing without one; it names nobody
  return out;
}

if (isEntryPoint(import.meta.url)) {
  const out = path.resolve(process.argv.find((a) => a.startsWith("--out="))?.slice(6) ?? MAC_HELPER);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  console.log(`${buildHands(out)}: ${(fs.statSync(out).size / 1e6).toFixed(1)} MB`);
}

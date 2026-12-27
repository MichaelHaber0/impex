import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
const link = `${os.homedir()}/Library/IMPEX/IMPEX`, wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const sh = (c: string) => spawnSync("/bin/sh", ["-c", c], { encoding: "utf8" }).stdout.trim();
const mains = () => sh("ps -axo pid=,etime=,command= | grep -E '/IMPEX.app/Contents/MacOS/IMPEX|Library/IMPEX/IMPEX' | grep -v grep | cut -c1-120");
const nodes = () => sh("ps -axo pid=,etime=,command= | grep 'Library/IMPEX/app/runtime/bin/node' | grep -v grep | cut -c1-110");
const urls = async () => { try { return JSON.stringify(((await (await fetch("http://127.0.0.1:9555/json/list")).json()) as { type: string; url: string }[]).map((t) => t.type + " " + t.url.slice(0, 25))); } catch (e) { return "NO ANSWER " + String((e as Error & { cause?: Error }).cause ?? e); } };
const open = (n: number) => execFileSync("/usr/bin/open", ["-n", "--stderr", `/tmp/err${n}`, "-a", "/Applications/IMPEX.app", "--args", "--remote-debugging-port=9555"]);
execFileSync(link, ["--end", "--quiet"], { timeout: 60_000 }); await wait(12_000);
open(0); await wait(35_000); console.log("first", await urls());
const pauses = [0, 0, 0, 3000, 0, 0, 0, 3000, 0, 0, 0, 0];
for (let i = 1; i <= pauses.length; i++) {
  const t = Date.now(); execFileSync(link, ["--end", "--quiet"], { timeout: 60_000 }); const asked = Date.now() - t;
  while (await fetch("http://127.0.0.1:9555/json/version").then(() => true, () => false)) await wait(200);
  await wait(pauses[i - 1]!);
  const left = mains();
  open(i); const opened = Date.now() - t;
  let ok = 0; for (let s = 0; s < 45 && !ok; s++) { await wait(1000); if ((await urls()).includes(":7700")) ok = Date.now() - t; }
  console.log(`#${i} pause ${pauses[i - 1]} --end took ${asked} opened at ${opened}; old still there: ${left ? "YES" : "no"}; page after ${ok || "NEVER"}`);
  if (!ok) console.log("  list", await urls(), "\n  left:", left, "\n  mains", mains(), "\n  nodes", nodes(), "\n  9555:", sh("lsof -nP -iTCP:9555 | cut -c1-120"), "\n  err", fs.readFileSync(`/tmp/err${i}`, "utf8").slice(-900), "\n  log", sh("tail -5 ~/Library/IMPEX/launcher.log"));
  await wait(ok ? 4000 : 1000);
}

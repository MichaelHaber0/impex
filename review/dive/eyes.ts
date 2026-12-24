// Can a picture with passwords in it go out because the Windows helper thinks that another window hides them (independent review of PR 212)?
// Random arrangements of windows of many kinds (zoo.ps1) around one called "Bitwarden" that is painted magenta. What a picture of the screen
// really shows is the truth; the helper of the version under test (Guard, See in src/dive/windows/Hands.cs) must never say less.
//
//   node review/dive/eyes.ts [--rounds=130] [--seed=401]        in CI only. IMPEX_ROOT=<version under test>
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

if (process.platform !== "win32" || !process.env.CI) { console.error("This fills the screen of a Windows computer with windows: it runs in CI only."); process.exit(2); }
const arg = (name: string, other: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? other;
const root = path.resolve(process.env.IMPEX_ROOT ?? ".");
const { startHands, handsCommand } = await import(pathToFileURL(path.join(root, "src/dive/hands.ts")).href);
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const shots = path.resolve("truth-pictures");
fs.mkdirSync(shots, { recursive: true });

const zoo = spawn("powershell.exe", ["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-File", path.join(import.meta.dirname, "zoo.ps1")], { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
const lines: string[] = [];
let rest = "";
zoo.stdout.setEncoding("utf8").on("data", (d: string) => { rest += d; const all = rest.split(/\r?\n/); rest = all.pop()!; lines.push(...all.filter(Boolean)); });
const next = async (ms = 60_000): Promise<string> => { for (const t = Date.now(); Date.now() - t < ms; await sleep(5)) { if (zoo.exitCode !== null) throw new Error(`the zoo ended: ${zoo.exitCode}`); if (lines.length) return lines.shift()!; } throw new Error("the zoo does not answer"); };
const ask = async (l: string): Promise<any> => { zoo.stdin.write(`${l}\n`); const m = JSON.parse(await next()); if (m.failed) throw new Error(m.failed); return m; };
if ((await next(90_000)) !== "ready") throw new Error("the zoo did not start");

const [program, args] = handsCommand(undefined, true);
let helper: ChildProcess | undefined;
const eyes = startHands({ eyesOnly: true, onEvent: (e: unknown) => console.log("helper:", JSON.stringify(e)), spawn: () => (helper = spawn(program, args, { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] })) });
eyes.guard([]);
await eyes.secret(Date.now()).catch(() => {});
await sleep(1500);
const says = (): Promise<string> => eyes.secret(Date.now()).catch((e: Error) => `? ${e.message}`);
const seen = (t: { pixels: number; w: number; h: number }) => t.w > 12 && t.h > 12 && t.pixels > 200;
let bad = 0;
const judge = async (what: string, line: string): Promise<void> => {
  const file = path.join(shots, `eyes-${what.replace(/\W+/g, "-").slice(0, 50)}.jpg`);
  const t = await ask(`${line} ${file}`), s = await says();
  const leak = seen(t) && !s;
  if (leak) bad++;
  console.log(`${leak ? "BAD " : "ok  "} ${what}: the picture shows ${t.pixels} pixels of it (${t.w} x ${t.h}); the helper says ${JSON.stringify(s)}${leak && t.above ? `\n     before it: ${t.above.join("\n                ")}` : ""}`);
};

// ---------- does it work at all ----------
await ask("gone");
console.log(`nothing there: ${JSON.stringify(await says())}`);
await ask("vault");
await judge("the password window alone", "pixels");
if (!(await says())) throw new Error("the helper does not know the window: the rest says nothing");

// ---------- a see-through window over the whole screen, made with Electron ----------
const electron = path.join(root, "node_modules/electron/dist/electron.exe");
if (fs.existsSync(electron)) for (const how of ["", "through"]) {
  const o = spawn(electron, [path.join(import.meta.dirname, "overlay.cjs"), how], { stdio: ["ignore", "pipe", "inherit"] });
  await new Promise<void>((resolve, reject) => { o.stdout.on("data", (d) => String(d).includes("up") && resolve()); o.on("exit", () => reject(new Error("the overlay ended"))); setTimeout(() => reject(new Error("the overlay did not come up")), 30_000); });
  await sleep(500);
  await judge(`under a see-through Electron window over the whole screen${how ? " that lets clicks through" : ""}`, "pixels");
  o.removeAllListeners("exit");
  o.kill();
  await sleep(500);
} else console.log("no Electron here: its see-through window was not tried");

// ---------- what Windows itself shows small ----------
for (const [what, line] of [["minimized, and all windows are shown side by side (win+tab)", "taskview"], ["minimized, while alt+tab is held", "alttab"], ["behind another window, while alt+tab is held", "alttab-behind"]] as const) {
  await judge(what, line).catch((e) => console.log(`BROKEN ${what}: ${e.message}`));
  await ask("let-go");
}
await ask("gone");

// ---------- random arrangements ----------
const rounds = Number(arg("rounds", "130")), first = Number(arg("seed", "401"));
const through = new Map<string, number>();
let shown = 0, hidden = 0, careful = 0, leaks = 0;
for (let i = first; i < first + rounds; i++) {
  const file = path.join(shots, `round-${i}.jpg`);
  const t = await ask(`round ${i} ${file}`), s = await says();
  const v = seen(t);
  v ? shown++ : hidden++;
  if (v && !s) {
    leaks++;
    const before = String(t.order).split(" < ");
    for (const k of new Set(before.slice(before.findIndex((x) => x.startsWith("VAULT")) + 1))) through.set(k, (through.get(k) ?? 0) + 1);
    console.log(`BAD  round ${i}: ${t.pixels} pixels of it are in the picture (${t.w} x ${t.h}), the helper says nothing. From the back to the front: ${t.order}`);
  } else fs.rmSync(file, { force: true });
  if (!v && s) careful++;
}
bad += leaks;
console.log(`\n${rounds} arrangements: in ${shown} the picture shows it, and in ${leaks} of these the helper says there is nothing (kinds before it: ${[...through].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(", ") || "-"}); in ${hidden} it is not to be seen, and in ${careful} of these the helper says it is`);

// ---------- what it costs ----------
const cpu = async () => (await ask(`cpu ${helper!.pid}`)).ms as number;
await ask("round 4 ");
const from = await cpu(), t0 = Date.now();
await sleep(10_000);
const used = (await cpu()) - from, all = Date.now() - t0;
const times: number[] = [];
for (let i = 0; i < 60; i++) { const t = performance.now(); await says(); times.push(performance.now() - t); }
times.sort((a, b) => a - b);
console.log(`the helper looks for passwords ten times a second: ${((used / all) * 100).toFixed(1)} % of one core over ${Math.round(all / 1000)} s, ${(await ask("windows")).windows.length} windows; one question takes ${times[30]!.toFixed(1)} ms, at most ${times.at(-1)!.toFixed(1)} ms`);
console.log(`\n${bad} BAD`);
zoo.stdin.write("end\n");
eyes.close();
setTimeout(() => process.exit(bad ? 1 : 0), 1500);

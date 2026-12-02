import { test } from "node:test";
import assert from "node:assert/strict";
import { describeMachine, detectMachine, parseMachine, type Machine, type MachineProbe } from "../../src/execution/machine.ts";
import { canDo, placementRefusal, recommendation, route } from "../../src/execution/placement.ts";

const GB = 1024 * 1024 * 1024;
const probe = (o: Partial<MachineProbe> = {}): MachineProbe => ({
  platform: "win32", totalMem: () => 16 * GB, freeMem: () => 8 * GB, cpus: () => 8, diskFree: () => 100 * GB,
  chrome: () => true, env: {}, now: () => 1000, ...o,
});
// The measured server of 2026-12-02: 1 GB, no Chrome.
const cloud: Machine = { place: "cloud", platform: "linux", cpus: 1, totalMemMb: 956, freeMemMb: 300, diskFreeMb: 30_000, chrome: false, desktop: false, at: 1 };
const pc: Machine = { place: "computer", platform: "win32", cpus: 8, totalMemMb: 16_384, freeMemMb: 8192, diskFreeMb: 100_000, chrome: true, desktop: true, at: 1 };

test("detectMachine measures this machine and tells the server by its public address", () => {
  const m = detectMachine({ dataDir: ".", pcControl: true, probe: probe() });
  assert.deepEqual(m, { place: "computer", platform: "win32", cpus: 8, totalMemMb: 16384, freeMemMb: 8192, diskFreeMb: 102400, chrome: true, desktop: true, at: 1000 });
  const s = detectMachine({ dataDir: ".", pcControl: true, probe: probe({ platform: "linux", env: { IMPEX_PUBLIC_URL: "https://x" }, chrome: () => false, diskFree: () => undefined }) });
  assert.equal(s.place, "cloud");
  assert.equal(s.desktop, false, "desktop control is Windows only");
  assert.equal(s.chrome, false);
  assert.equal("diskFreeMb" in s, false, "unknown disk is left out, not guessed");
  assert.equal(detectMachine({ dataDir: ".", pcControl: false, probe: probe() }).desktop, false);
});

test("parseMachine accepts a real report and explains anything else", () => {
  assert.deepEqual(parseMachine(`noise\n${JSON.stringify(cloud)}\n`), cloud);
  assert.match((parseMachine("bash: node: not found") as { error: string }).error, /older IMPEX/);
  assert.match((parseMachine(JSON.stringify({ place: "moon" })) as { error: string }).error, /not a machine report/);
  assert.match(describeMachine(cloud), /cloud server.*956 MB memory.*no Chrome.*no desktop control/);
});

test("the 1 GB server without Chrome cannot browse or use a desktop; it is the place for always-on work", () => {
  assert.equal(canDo("browser", cloud).ok, false);
  assert.match(canDo("browser", cloud).why, /no Chrome/);
  assert.match(canDo("browser", { ...cloud, chrome: true }).why, /956 MB of memory is too little/);
  assert.equal(canDo("desktop", cloud).ok, false);
  assert.equal(canDo("signed_in", cloud).ok, false);
  assert.equal(canDo("heavy", cloud).ok, false);
  assert.equal(canDo("always_on", cloud).ok, true);
});

test("both: each job goes to the better machine, measured", () => {
  const seen = { computer: pc, cloud };
  assert.deepEqual(route("desktop", "both", "computer", seen).how, "here");
  assert.equal(route("browser", "both", "computer", seen).place, "computer");
  assert.equal(route("heavy", "both", "cloud", seen).place, "computer");
  assert.equal(route("heavy", "both", "cloud", seen).how, "pc_do");
  const alwaysOn = route("always_on", "both", "computer", seen);
  assert.equal(alwaysOn.place, "cloud");
  assert.equal(alwaysOn.how, "cloud_do");
  // Both can: no hop.
  assert.equal(route("general", "both", "computer", seen).how, "here");
  assert.equal(route("general", "both", "cloud", seen).how, "here");
});

test("a single-machine setting is obeyed, and the better machine it rules out is named", () => {
  const seen = { computer: pc, cloud };
  const r = route("always_on", "computer", "computer", seen);
  assert.equal(r.place, "computer");
  assert.equal(r.betterElsewhere, "the cloud server");
  assert.match(r.reason, /only while the computer is on.*your computer only/);
  const none = route("browser", "cloud", "computer", seen);
  assert.equal(none.place, undefined, "cloud only and the cloud cannot browse: nothing runs");
  assert.match(none.reason, /no Chrome/);
  assert.equal(none.betterElsewhere, "your computer");
});

test("a machine that could not be checked is never assumed able", () => {
  const r = route("always_on", "both", "computer", { computer: pc, cloud: { error: "ssh: connect timed out" } });
  assert.equal(r.place, "computer");
  assert.match(r.reason, /could not be checked \(ssh: connect timed out\)/);
  assert.equal(route("general", "cloud", "computer", { computer: pc }).place, undefined);
});

test("recommendation covers every kind of work with a reason", () => {
  const lines = recommendation("computer", { computer: pc, cloud });
  assert.equal(lines.length, 6);
  assert.ok(lines.find((l) => l.startsWith("- always_on"))!.includes("cloud server"));
  assert.ok(lines.find((l) => l.startsWith("- browser"))!.includes("your computer"));
});

test("the setting is enforced on tools: host work on a ruled-out machine and hand-overs away from the chosen one", () => {
  const r = (name: string, group: string | undefined, mode: "both" | "computer" | "cloud", here: "computer" | "cloud", extra: { runsOnHost?: boolean } = {}) =>
    placementRefusal({ name, group, ...extra }, mode, here, here === "computer" ? "cloud_do" : "pc_do");
  // both refuses nothing
  assert.equal(r("screen_act", "pc", "both", "computer"), undefined);
  assert.equal(r("cloud_do", undefined, "both", "computer"), undefined);
  // cloud only, on the PC: no computer use, no local runs; hand-over to the cloud allowed
  assert.match(r("screen_act", "pc", "cloud", "computer")!, /cloud server only.*cloud_do/);
  assert.match(r("browser__browser_click", "browser", "cloud", "computer")!, /cloud_do/);
  for (const host of ["web_go", "workspace_run", "shell", "run_tool", "install_repo", "download_file", "claude_fix", "tell_claude", "process_start"]) assert.ok(r(host, host === "web_go" ? "web" : "x", "cloud", "computer"), host);
  assert.ok(r("files__write", "files", "cloud", "computer", { runsOnHost: true }), "a local MCP server's tools are host work");
  assert.equal(r("notion__search", "notion", "cloud", "computer"), undefined, "a hosted connection is not");
  assert.equal(r("read_code", "code", "cloud", "computer"), undefined, "reading IMPEX's own code is not host work");
  assert.equal(r("cloud_do", undefined, "cloud", "computer"), undefined);
  assert.equal(r("web_search", undefined, "cloud", "computer"), undefined, "model and web-search calls are not host work");
  // without a link the refusal names no tool that does not exist
  const unlinked = placementRefusal({ name: "screen_act", group: "pc" }, "cloud", "computer");
  assert.doesNotMatch(unlinked!, /cloud_do/);
  assert.match(unlinked!, /No link to the cloud server/);
  // computer only, on the PC: nothing goes to the cloud
  assert.match(r("cloud_do", undefined, "computer", "computer")!, /his computer only/);
  assert.equal(r("screen_act", "pc", "computer", "computer"), undefined);
  // the same rules on the server
  assert.match(r("server_shell", undefined, "computer", "cloud")!, /pc_do/);
  assert.ok(r("pc_do", undefined, "cloud", "cloud"));
  assert.equal(r("pc_do", undefined, "computer", "cloud"), undefined);
});

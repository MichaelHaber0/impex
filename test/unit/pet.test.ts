import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { petEnabled, setPetEnabled } from "../../src/pet/state.ts";
import { createPet, startPet } from "../../src/pet/launcher.ts";
import { PET_GROUP, petTool, wirePet } from "../../src/pet/index.ts";
import { groupsFor } from "../../src/brain/intent.ts";
import { checkTool } from "../../src/governor.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-pet-"));

/** A spawn that records calls and returns a fake child; `kill`/exit are under the test's control. */
function fakeSpawn() {
  const calls: { cmd: string; args: string[]; env: Record<string, string | undefined> }[] = [];
  const children: (EventEmitter & { kill: () => boolean; killed: boolean })[] = [];
  const spawn = ((cmd: string, args: string[], opts: { env: Record<string, string | undefined> }) => {
    calls.push({ cmd, args, env: opts.env });
    const c = Object.assign(new EventEmitter(), { killed: false, kill() { c.killed = true; c.emit("exit", null); return true; } });
    children.push(c);
    return c;
  }) as unknown as typeof import("node:child_process").spawn;
  return { spawn, calls, children };
}

/** Connect to the pipe the launcher handed the pet, as the pet would. */
async function connectAsPet(env: Record<string, string | undefined>) {
  const pipe = env.IMPEX_PET_PIPE!;
  let sock: net.Socket | undefined;
  for (let i = 0; i < 50 && !sock; i++) {
    const s = net.connect(pipe);
    const ok = await new Promise<boolean>((done) => { s.once("connect", () => done(true)); s.once("error", () => done(false)); });
    if (ok) sock = s; else await new Promise((r) => setTimeout(r, 20));
  }
  if (!sock) throw new Error("the pipe never opened");
  const lines: Record<string, unknown>[] = [];
  let buf = "";
  sock.on("data", (d) => {
    buf += d.toString();
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) { lines.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); }
  });
  const say = (m: Record<string, unknown>) => sock.write(`${JSON.stringify(m)}\n`);
  say({ event: "hello", key: env.IMPEX_PET_KEY });
  const waitFor = async (pred: (m: Record<string, unknown>) => boolean) => {
    for (let i = 0; i < 100; i++) { const hit = lines.find(pred); if (hit) return hit; await new Promise((r) => setTimeout(r, 20)); }
    throw new Error("no such message from IMPEX");
  };
  return { sock, say, waitFor, lines };
}
const until = async (cond: () => boolean) => { for (let i = 0; i < 100 && !cond(); i++) await new Promise((r) => setTimeout(r, 20)); assert.ok(cond()); };

test("pet state: on by default, remembers off and on", () => {
  const dir = tmp();
  assert.equal(petEnabled(dir), true);
  setPetEnabled(dir, false);
  assert.equal(petEnabled(dir), false);
  setPetEnabled(dir, true);
  assert.equal(petEnabled(dir), true);
  fs.writeFileSync(path.join(dir, "pet.json"), "not json");
  assert.equal(petEnabled(dir), true);
});

test("startPet: never on the server, starts on the PC unless removed", () => {
  const dir = tmp();
  const f = fakeSpawn();
  assert.equal(startPet({ platform: "linux", dataDir: dir, spawn: f.spawn, electron: () => "electron.exe" }), undefined);
  assert.equal(f.calls.length, 0);

  setPetEnabled(dir, false);
  const off = startPet({ platform: "win32", dataDir: dir, spawn: f.spawn, electron: () => "electron.exe" })!;
  assert.equal(off.running(), false);
  assert.equal(f.calls.length, 0);

  setPetEnabled(dir, true);
  const on = startPet({ platform: "win32", dataDir: dir, spawn: f.spawn, electron: () => "electron.exe", appDir: "app", env: { ELECTRON_RUN_AS_NODE: "1", PATH: "x" } })!;
  assert.equal(on.running(), true);
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0]!.cmd, "electron.exe");
  assert.deepEqual(f.calls[0]!.args, ["app"]);
  assert.equal(f.calls[0]!.env.ELECTRON_RUN_AS_NODE, undefined);
  assert.equal(f.calls[0]!.env.IMPEX_PET_PARENT, String(process.pid));
  assert.ok(f.calls[0]!.env.IMPEX_PET_PIPE);
  on.stop();
});

test("pet: no Electron installed is a clear message, not a crash", () => {
  const pet = createPet({ platform: "win32", dataDir: tmp(), spawn: fakeSpawn().spawn, electron: () => undefined });
  assert.match(pet.show(), /not installed/);
  assert.equal(pet.running(), false);
});

test("pet link: Remove pet is remembered; ask gets an answer; open opens the chat", async () => {
  const dir = tmp();
  const f = fakeSpawn();
  let opened = 0;
  const pet = createPet({ platform: "win32", dataDir: dir, spawn: f.spawn, electron: () => "e", openChat: () => opened++, ask: async (t) => `you said ${t}` });
  pet.show();
  const p = await connectAsPet(f.calls[0]!.env);
  p.say({ event: "ask", id: 7, text: "hello" });
  assert.deepEqual(await p.waitFor((m) => m.cmd === "answer"), { cmd: "answer", id: 7, text: "you said hello" });
  p.say({ event: "open" });
  await until(() => opened === 1);
  p.say({ event: "removed" });
  await until(() => !petEnabled(dir));
  // the pet quits by itself after "removed": no crash restart
  f.children[0]!.emit("exit", 0);
  assert.equal(pet.running(), false);
  p.sock.destroy();
});

test("pet: stopping with IMPEX tells the pet to quit and keeps the setting", async () => {
  const dir = tmp();
  const f = fakeSpawn();
  const pet = createPet({ platform: "win32", dataDir: dir, spawn: f.spawn, electron: () => "e" });
  pet.show();
  const p = await connectAsPet(f.calls[0]!.env);
  await new Promise((r) => setTimeout(r, 100)); // IMPEX has accepted the connection
  pet.stop();
  await p.waitFor((m) => m.cmd === "quit");
  assert.equal(pet.running(), false);
  assert.equal(petEnabled(dir), true);
  p.sock.destroy();
});

test("desktop_pet tool: show brings it back, hide puts it away, never asks", async () => {
  const dir = tmp();
  setPetEnabled(dir, false);
  const f = fakeSpawn();
  const pet = createPet({ platform: "win32", dataDir: dir, spawn: f.spawn, electron: () => "e" });
  const tool = petTool(pet);
  assert.equal(tool.group, PET_GROUP);
  assert.equal(checkTool(tool, new Set(), { input: { action: "show" } }).decision, "allow");
  assert.match(String(await tool.run({ action: "show" }, {} as never)), /back on your screen/);
  assert.equal(petEnabled(dir), true);
  assert.equal(f.calls.length, 1);
  assert.match(String(await tool.run({ action: "status" }, {} as never)), /on your screen/);
  assert.match(String(await tool.run({ action: "hide" }, {} as never)), /put away/);
  assert.equal(petEnabled(dir), false);
  assert.equal(pet.running(), false);
});

test("wirePet: PC only; adds the tool and stops the pet when IMPEX closes", () => {
  const added: string[] = [];
  const closers: (() => void)[] = [];
  const host = (dataDir: string) => ({
    tools: { add: (t: { name: string }[]) => void added.push(...t.map((x) => x.name)), describeGroup: () => {} },
    onClose: (fn: () => void) => void closers.push(fn),
    config: { dataDir },
    logger: { info: () => {} },
  });
  const f = fakeSpawn();
  assert.equal(wirePet(host(tmp()), { platform: "linux", spawn: f.spawn, electron: () => "e" }), undefined);
  assert.deepEqual(added, []);
  assert.equal(f.calls.length, 0);

  const pet = wirePet(host(tmp()), { platform: "win32", spawn: f.spawn, electron: () => "e", port: 7700, token: "t" })!;
  assert.deepEqual(added, ["desktop_pet"]);
  assert.equal(pet.running(), true);
  for (const c of closers) c();
  assert.equal(pet.running(), false);
});

test("intent: 'bring back electron' loads the pet tools", () => {
  const groups = [{ name: PET_GROUP, description: "", tools: ["desktop_pet"] }];
  assert.deepEqual(groupsFor("bring back electron", groups), [PET_GROUP]);
  assert.deepEqual(groupsFor("hide my desktop pet", groups), [PET_GROUP]);
  assert.deepEqual(groupsFor("what's the weather", groups), []);
});

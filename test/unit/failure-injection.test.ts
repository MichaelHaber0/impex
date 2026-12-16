// Failure injection (ADR-0200, E-460..E-465): real processes killed with SIGKILL at a moment the test chooses, damaged
// state files, duplicate and concurrent runs. Everything is local and mocked: no model, network or account is touched.
// What a "sent" or "acked" line means: the store had returned from the save, so the entry must survive the kill.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSentLedger } from "../../src/email/sent-ledger.ts";
import { z } from "zod";
import { createGoalStore } from "../../src/goals/store.ts";
import { recoverGoals, runGoalRound } from "../../src/goals/worker.ts";
import { runDueJobs } from "../../src/scheduler/runner.ts";
import { createSchedule } from "../../src/scheduler/store.ts";
import { testApp } from "./helpers.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-inject-"));
const CHILD = path.resolve("test/fixtures/inject-child.ts");

/** The child killed itself with SIGKILL at a chosen point. POSIX reports signal SIGKILL; Windows reports exit code 1 with no
 *  signal for a self-kill (measured, E-560), so there the proof is the marker the child writes just before it dies, plus
 *  the exit code, plus never reaching its "survived" line. */
function assertKilledItself(exit: { code?: number | null; signal: string | null; out: string }, dir: string, what: string): void {
  assert.ok(fs.existsSync(path.join(dir, "killed-here")), `${what}: the child never reached the point where it kills itself: ${JSON.stringify(exit)}`);
  assert.ok(!exit.out.includes("survived"), `${what}: the child went on after its own kill`);
  if (process.platform === "win32") assert.equal(exit.code, 1, `${what}: ${JSON.stringify(exit)}`);
  else assert.equal(exit.signal, "SIGKILL", `${what}: ${JSON.stringify(exit)}`);
}

/** Starts the child, waits until it has acknowledged `after` units, kills it with SIGKILL and returns the last unit seen. */
function killAfter(mode: string, dir: string, after: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [CHILD, mode, dir], { stdio: ["ignore", "pipe", "inherit"] });
    let last = -1;
    let buf = "";
    let killed = false;
    const timer = setTimeout(() => { child.kill("SIGKILL"); reject(new Error(`child did not reach ${after} acks (last ${last})`)); }, 60_000);
    child.stdout.on("data", (d: Buffer) => {
      buf += d.toString();
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const m = /^ack (\d+)$/.exec(buf.slice(0, nl));
        buf = buf.slice(nl + 1);
        if (m) last = Number(m[1]);
        if (last >= after && !killed) { killed = true; child.kill("SIGKILL"); }
      }
    });
    child.on("exit", () => { clearTimeout(timer); resolve(last); });
    child.on("error", reject);
  });
}

test("E-460: a sent-mail ledger killed in the middle of its writes keeps every send it had saved", async () => {
  const dir = tmp();
  const last = await killAfter("ledger", dir, 40);
  const ledger = createSentLedger(path.join(dir, "email-sent.json"));
  for (let i = 0; i <= last; i++) assert.equal(ledger.get(`k${i}`)?.state, "sent", `send ${i} of ${last} was acknowledged and must survive the kill`);
});

test("E-460: a damaged sent-mail ledger is restored from its last good copy, so the same email is not sent again", () => {
  const dir = tmp();
  const file = path.join(dir, "email-sent.json");
  const warnings: string[] = [];
  const ledger = createSentLedger(file, Date.now, (w) => warnings.push(w));
  for (const k of ["a", "b", "c"]) { ledger.begin(k); ledger.sent(k, `id-${k}`); }
  fs.writeFileSync(file, '{"entries":[{"key":"a","sta'); // a write cut off half way
  assert.equal(ledger.get("a")?.state, "sent", "the send before the damage is still remembered");
  // The copy kept is the file before the last save, so the newest entry may be back as "sending": the SENT folder settles it.
  assert.ok(["sending", "sent"].includes(ledger.get("c")?.state ?? ""), "the newest send is still on record, as sent or as unsettled");
  assert.ok(warnings.some((w) => /email-sent\.json/.test(w)), "the damage is reported, not hidden");
  assert.ok(fs.readdirSync(dir).some((f) => f.includes(".corrupt-")), "the damaged file is kept for inspection");
  // The next send adds to the restored history instead of replacing it.
  ledger.begin("d");
  assert.equal(createSentLedger(file).get("a")?.state, "sent");
});

test("E-460: with no good copy left, the ledger keeps what this process already knew and writes it back", () => {
  const dir = tmp();
  const file = path.join(dir, "email-sent.json");
  const ledger = createSentLedger(file, Date.now, () => {});
  ledger.begin("a"); ledger.sent("a", "id-a");
  fs.rmSync(`${file}.bak`, { force: true });
  fs.writeFileSync(file, "not json at all");
  assert.equal(ledger.get("a")?.state, "sent");
  ledger.begin("b");
  const again = createSentLedger(file, Date.now, () => {});
  assert.equal(again.get("a")?.state, "sent");
  assert.equal(again.get("b")?.state, "sending");
});

test("E-461: a goal store killed in the middle of its saves is never half written and keeps every acknowledged update", async () => {
  const dir = tmp();
  const last = await killAfter("goals", dir, 60);
  const store = createGoalStore(path.join(dir, "goals.json"));
  const goal = store.list()[0];
  assert.ok(goal, "the goal survived");
  assert.ok(goal.rounds >= last, `rounds ${goal.rounds} must be at least the last acknowledged update ${last}`);
});

test("E-462: a one-off reminder whose delivery was cut off by a kill is delivered again after the restart, never lost", async () => {
  const dir = tmp();
  const exit = await new Promise<{ code: number | null; signal: string | null; out: string }>((resolve, reject) => {
    const child = spawn(process.execPath, [CHILD, "reminder", dir], { stdio: ["ignore", "pipe", "inherit"] });
    let out = "";
    child.stdout.on("data", (d: Buffer) => { out += d.toString(); });
    child.on("exit", (code, signal) => resolve({ code, signal, out }));
    child.on("error", reject);
  });
  assertKilledItself(exit, dir, "the child must have been killed during delivery");
  // IMPEX starts again some minutes later: the reminder was never confirmed as delivered, so it is still on the schedule.
  const later = Date.now() + 10 * 60_000;
  const schedule = createSchedule(path.join(dir, "schedule.json"), () => later);
  const { app } = testApp({ gemini: [] });
  const delivered: string[] = [];
  await runDueJobs(app, schedule, { signal: new AbortController().signal, deliver: async (_job, text) => { delivered.push(text); } });
  assert.deepEqual(delivered, ["Take the pills"]);
  // And once delivered it is done: another pass finds nothing.
  await runDueJobs(app, schedule, { signal: new AbortController().signal, deliver: async (_job, text) => { delivered.push(text); } });
  assert.equal(delivered.length, 1);
  assert.equal(schedule.list().length, 0);
});

test("E-463: many passes over the same schedule at once deliver each due reminder exactly once", async () => {
  const dir = tmp();
  const schedule = createSchedule(path.join(dir, "schedule.json"));
  for (let i = 0; i < 40; i++) schedule.add({ id: `j_${String(i).padStart(8, "0")}`, objective: `Remind Michael: item ${i}`, message: `item ${i}`, at: Date.now() - 1000, repeat: "none" });
  const { app } = testApp({ gemini: [] });
  const seen = new Map<string, number>();
  const deliver = async (_job: unknown, text: string) => { await new Promise((r) => setTimeout(r, 1)); seen.set(text, (seen.get(text) ?? 0) + 1); };
  await Promise.all(Array.from({ length: 12 }, () => runDueJobs(app, schedule, { signal: new AbortController().signal, deliver })));
  assert.equal(seen.size, 40);
  assert.deepEqual([...new Set(seen.values())], [1], "no reminder was delivered twice");
  assert.equal(schedule.list().length, 0);
});

test("E-467: IMPEX killed (SIGKILL) right after a goal's payment went out does not pay again when it restarts", async () => {
  const dir = tmp();
  const exit = await new Promise<{ code: number | null; signal: string | null; out: string }>((resolve, reject) => {
    const child = spawn(process.execPath, [CHILD, "payment", dir], { stdio: ["ignore", "pipe", "inherit"] });
    let out = "";
    child.stdout.on("data", (d: Buffer) => { out += d.toString(); });
    child.on("exit", (code, signal) => resolve({ code, signal, out }));
    child.on("error", reject);
  });
  assertKilledItself(exit, dir, "the child died in the middle of the payment");
  assert.equal(fs.readFileSync(path.join(dir, "paid.log"), "utf8"), "Acme 250\n", "the payment went out once before the kill");

  // A new process on the same data folder: the goal was marked running, so it is carried on, and its model asks for the
  // same payment again. The replay guard must refuse it, whatever the model says.
  const paid: string[] = [];
  const pay = {
    name: "pay_supplier", description: "Pay a supplier (test).", risk: "consequential", noReplay: true,
    input: z.object({ to: z.string(), amount: z.number() }).strict(),
    run: async ({ to, amount }: { to: string; amount: number }) => { paid.push(`${to} ${amount}`); return "Paid."; },
  } as never;
  const call = { reply: "", stopReason: "tool_use" as const, toolCalls: [{ id: "2", name: "pay_supplier", input: { to: "Acme", amount: 250 } }] };
  const { app } = testApp({ gemini: [call, { reply: "I could not confirm the payment.\nGOAL: blocked - check whether Acme was paid" }] }, { IMPEX_DATA_DIR: dir, IMPEX_AUTONOMY: "full" }, { extraTools: [pay] });
  await recoverGoals(app);
  const goal = app.goals.list()[0]!;
  assert.equal(goal.cutOff?.reason, "restart", "the dead session was found and marked");
  await runGoalRound(app, goal, { signal: new AbortController().signal });
  assert.deepEqual(paid, [], "the second process never paid");
  assert.equal(app.goals.get(goal.id)!.status, "blocked", "and it asked Michael to check instead of calling the goal done");
});

test("E-468: a model that answers only with malformed tool calls is stopped by a bound, not looped; the goal stays active and nothing ran", async () => {
  const bad = { reply: "", stopReason: "tool_use" as const, toolCalls: [{ id: "x", name: "no_such_tool", input: { a: 1 } }] };
  const { app, gemini, groq } = testApp({ gemini: Array.from({ length: 80 }, () => bad), groq: Array.from({ length: 80 }, () => bad) });
  const goal = app.goals.add({ title: "Garbage in", objective: "Anything", maxRounds: 3 });
  await runGoalRound(app, goal, { signal: new AbortController().signal });
  const calls = gemini.calls.length + groq.calls.length;
  assert.ok(calls <= 40, `the session made ${calls} model calls`);
  const g = app.goals.get(goal.id)!;
  assert.equal(g.status, "active");
  assert.equal(g.running, undefined);
  assert.match(g.notes, /progress guard|Stopped/);
});

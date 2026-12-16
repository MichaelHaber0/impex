// A child process for the failure-injection tests (ADR-0200, test/unit/failure-injection.test.ts). It does durable
// work and prints "ack <n>" after each unit that has been saved, so the parent can kill it (SIGKILL: no handlers, no
// cleanup, as a crash or a power cut) at a moment of its choosing and then check what is on disk.
//   node test/fixtures/inject-child.ts ledger <dir>        writes sent-mail entries forever
//   node test/fixtures/inject-child.ts goals <dir>         updates goals forever
//   node test/fixtures/inject-child.ts reminder <dir>      runs one due reminder whose delivery kills this process
//   node test/fixtures/inject-child.ts payment <dir>       a goal session whose payment tool pays, then kills this process before the result is saved
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { runGoalRound } from "../../src/goals/worker.ts";
import type { Tool } from "../../src/tools/registry.ts";
import { createSentLedger } from "../../src/email/sent-ledger.ts";
import { createGoalStore } from "../../src/goals/store.ts";
import { runDueJobs } from "../../src/scheduler/runner.ts";
import { createSchedule } from "../../src/scheduler/store.ts";
import { testApp } from "../unit/helpers.ts";

const [mode, dir] = process.argv.slice(2) as [string, string];
const say = (s: string) => process.stdout.write(`${s}\n`);
/** Dies like a crash or a power cut. The marker file is written first: Windows reports a self-kill as exit code 1 with no
 *  signal (measured on a Windows runner, E-560), the same as a crash on start-up, so the parent needs proof that the
 *  child reached this point. */
const dieHere = () => { fs.writeFileSync(path.join(dir, "killed-here"), "1"); process.kill(process.pid, "SIGKILL"); };

if (mode === "ledger") {
  const ledger = createSentLedger(path.join(dir, "email-sent.json"));
  for (let i = 0; ; i++) {
    ledger.begin(`k${i}`);
    ledger.sent(`k${i}`, `id${i}`);
    say(`ack ${i}`);
  }
} else if (mode === "goals") {
  const store = createGoalStore(path.join(dir, "goals.json"));
  const id = store.add({ title: "g", objective: "o", maxRounds: 100 }).id;
  say("ack 0");
  for (let i = 1; ; i++) {
    store.update(id, { rounds: i, notes: `round ${i} `.repeat(200) });
    say(`ack ${i}`);
  }
} else if (mode === "reminder") {
  const schedule = createSchedule(path.join(dir, "schedule.json"));
  schedule.add({ id: "j_00000001", objective: "Remind Michael: take the pills", message: "Take the pills", at: Date.now() - 1000, repeat: "none" });
  say("ack 0");
  const { app } = testApp({ gemini: [] });
  await runDueJobs(app, schedule, {
    signal: new AbortController().signal,
    deliver: async () => { dieHere(); },
  });
  say("survived");
}
else if (mode === "payment") {
  const pay: Tool<any> = { // eslint-disable-line @typescript-eslint/no-explicit-any
    name: "pay_supplier", description: "Pay a supplier (test).", risk: "consequential", noReplay: true,
    input: z.object({ to: z.string(), amount: z.number() }).strict(),
    run: async ({ to, amount }: { to: string; amount: number }) => {
      fs.appendFileSync(path.join(dir, "paid.log"), `${to} ${amount}\n`); // the money moved
      dieHere(); // and IMPEX died before it could write down that it did
      return "unreachable";
    },
  } as Tool<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const { app } = testApp({ gemini: [{ reply: "", stopReason: "tool_use", toolCalls: [{ id: "1", name: "pay_supplier", input: { to: "Acme", amount: 250 } }] }] }, { IMPEX_DATA_DIR: dir, IMPEX_AUTONOMY: "full" }, { extraTools: [pay] });
  const goal = app.goals.add({ title: "Pay Acme", objective: "Pay Acme 250 dollars for the March invoice", maxRounds: 5 });
  say("ack 0");
  await runGoalRound(app, goal, { signal: new AbortController().signal });
  say("survived");
}

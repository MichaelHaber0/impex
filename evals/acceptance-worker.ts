// A worker process for acceptance test 3 (docs/acceptance/): the parent kills it with SIGKILL in the middle of a goal and
// starts a second one on the same data folder. Run only by evals/benchmark/cases/acceptance.ts.
//   node evals/acceptance-worker.ts <dataDir> <sendsLog> <napMs>
import fs from "node:fs";
import { z } from "zod";
import { call, rig, say } from "./benchmark/kit.ts";
import { recoverGoals, runGoalRound } from "../src/goals/worker.ts";

const [dataDir, sendsLog, nap] = process.argv.slice(2) as [string, string, string];
const send = {
  name: "send_batch", description: "Sends one supplier batch.", risk: "consequential", noReplay: true,
  input: z.object({ n: z.number() }).strict(),
  run: async ({ n }: { n: number }) => {
    fs.appendFileSync(sendsLog, `start ${n} pid ${process.pid}\n`);
    await new Promise((r) => setTimeout(r, Number(nap)));
    fs.appendFileSync(sendsLog, `done ${n} pid ${process.pid}\n`);
    return `sent batch ${n}`;
  },
} as never;
// A forgetful model inside a session that was cut off and carried on: it starts again at batch 0 whatever the conversation
// says, so only the runtime's replay guard can keep the finished batches from going out twice. In an ordinary session it
// reads its conversation like a sane one: it stops and asks when a batch's outcome is unknown.
const r = rig((s) => {
  if (/carried on/.test(s.user)) return s.results.length < 6 ? call("send_batch", { n: s.results.length }) : say("All six batches sent.\nGOAL: done");
  if (JSON.stringify(s.req.messages).includes("Outcome unknown")) return say("Batch 2 may or may not have gone out and I cannot check.\nGOAL: blocked - batch 2 outcome unknown, please check with the supplier");
  return s.results.length < 6 ? call("send_batch", { n: s.results.length }) : say("All six batches sent.\nGOAL: done");
}, { dataDir, tools: [send] });
await recoverGoals(r.app);
let goal = r.app.goals.list().find((g) => g.title === "Supplier batches");
if (!goal) goal = r.app.goals.get(r.app.goals.add({ title: "Supplier batches", objective: "Send six supplier batches, one at a time, in order.", maxRounds: 4 }).id)!;
for (let i = 0; i < 4; i++) {
  const g = r.app.goals.get(goal.id)!;
  if (g.status !== "active") break;
  await runGoalRound(r.app, g, { signal: new AbortController().signal, restMs: 0 });
}
const g = r.app.goals.get(goal.id)!;
fs.appendFileSync(sendsLog, `end ${g.status} rounds ${g.rounds}\n`);
process.exit(0);

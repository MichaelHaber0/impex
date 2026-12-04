// TEMPORARY (E-53 investigation): sealer round trips while the machine is busy, as in a full test run.
import { spawn } from "node:child_process";
import os from "node:os";
const cores = os.availableParallelism();
console.log("cores", cores, "mem MB", Math.round(os.totalmem() / 1e6), "free MB", Math.round(os.freemem() / 1e6));
function run(args: string[]): Promise<string> {
  return new Promise((res) => { let out = ""; const c = spawn(process.execPath, args, { stdio: ["ignore", "pipe", "inherit"] }); c.stdout.on("data", (d) => (out += d)); c.on("close", () => res(out)); });
}
async function phase(name: string, hogs: number, workers: number, rounds: number, memMb = 0) {
  const burners = Array.from({ length: hogs }, () => spawn(process.execPath, ["-e", `const a=[];for(let i=0;i<${memMb};i++)a.push(Buffer.alloc(1048576,1));for(;;){}`], { stdio: "ignore" }));
  const t = Date.now();
  const outs = await Promise.all(Array.from({ length: workers }, (_, i) => run(["tmp-stress/worker.ts", `${name}#${i}`, String(rounds)])));
  for (const b of burners) b.kill();
  const rows = outs.join("").split("\n").filter(Boolean).map((l) => JSON.parse(l) as { ms?: number; status?: number | null; code?: string; FAIL?: string; err?: string; signal?: string | null });
  const calls = rows.filter((r) => r.ms !== undefined);
  const ms = calls.map((r) => r.ms!).sort((a, b) => a - b);
  const bad = calls.filter((r) => r.status !== 0);
  const fails = rows.filter((r) => r.FAIL);
  console.log(`PHASE ${name}: hogs=${hogs} workers=${workers} calls=${calls.length} min=${ms[0]} median=${ms[ms.length >> 1]} max=${ms[ms.length - 1]} bad=${bad.length} FAIL=${fails.length} wall=${Date.now() - t}`);
  for (const b of bad.slice(0, 12)) console.log("  BAD", JSON.stringify(b));
  for (const f of fails.slice(0, 12)) console.log("  FAIL", JSON.stringify(f));
}
await phase("idle", 0, 1, 3);
await phase("parallel", 0, cores * 2, 2);
await phase("cpu", cores * 4, cores * 2, 2);
await phase("cpu-heavy", cores * 12, cores * 4, 2);
await phase("mem", cores * 2, cores * 4, 2, 1500);
await phase("many", cores * 4, cores * 12, 1);

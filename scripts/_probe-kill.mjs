import { spawn } from "node:child_process";
const run = (label, args) => new Promise((res) => {
  const c = spawn(process.execPath, args, { stdio: ["ignore", "pipe", "inherit"] });
  c.on("exit", (code, signal) => { console.log(`${label}: code=${code} signal=${signal}`); res(); });
});
await run("self-kill SIGKILL", ["-e", "process.kill(process.pid,'SIGKILL')"]);
await run("self-kill SIGTERM", ["-e", "process.kill(process.pid,'SIGTERM')"]);
await run("uncaught throw", ["-e", "throw new Error('x')"]);
const c = spawn(process.execPath, ["-e", "setInterval(()=>{},1000)"]);
c.on("exit", (code, signal) => console.log(`parent-kill SIGKILL: code=${code} signal=${signal}`));
setTimeout(() => c.kill("SIGKILL"), 500);
await new Promise((r) => setTimeout(r, 1500));

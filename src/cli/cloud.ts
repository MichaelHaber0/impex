// On the cloud server, run by the PC's IMPEX over the SSH link it already has (ADR-0097), answering one JSON line:
//   node src/cli/cloud.ts machine   -> this server's measured specs
//   node src/cli/cloud.ts task      -> stdin {"task": "..."}; the job goes to this server's own IMPEX through its local
//                                      API (127.0.0.1, its own token, which never leaves the server), and the reply comes back.
// The job text arrives on stdin only, never on the command line, so nothing in it is ever run by a shell.
import path from "node:path";
import { loadEnvFile } from "../config/env-file.ts";
import { detectMachine } from "../execution/machine.ts";

process.chdir(path.resolve(import.meta.dirname, "../.."));
loadEnvFile(".env");
const say = (o: unknown) => process.stdout.write(`${JSON.stringify(o)}\n`);
const dataDir = path.resolve(process.env.IMPEX_DATA_DIR?.trim() || "data");

if (process.argv[2] === "machine") {
  say(detectMachine({ dataDir, pcControl: process.env.IMPEX_PC_CONTROL?.trim() === "on" }));
} else if (process.argv[2] === "task") {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  let task = "";
  try { task = String((JSON.parse(Buffer.concat(chunks).toString("utf8")) as { task?: unknown }).task ?? ""); } catch { /* answered below */ }
  const token = process.env.IMPEX_API_TOKEN?.trim();
  const port = Number(process.env.IMPEX_API_PORT) || 7700;
  if (!task.trim()) say({ ok: false, error: "No job was sent." });
  else if (!token) say({ ok: false, error: "The server's IMPEX has no API set up (IMPEX_API_TOKEN)." });
  else {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/v1/messages`, {
        method: "POST",
        headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        // A handed-over job is not Michael's own message: it sets no standing rule and gets no owner-only rights there.
        body: JSON.stringify({ text: task, relayed: "computer" }),
        signal: AbortSignal.timeout(20 * 60_000),
      });
      const data = (await res.json().catch(() => ({}))) as { reply?: unknown; error?: string };
      say(res.ok ? { ok: true, reply: data.reply } : { ok: false, error: data.error ?? `HTTP ${res.status}` });
    } catch (e) {
      say({ ok: false, timeout: e instanceof Error && e.name === "TimeoutError", error: e instanceof Error ? e.message : String(e) });
    }
  }
} else {
  say({ ok: false, error: "Use: machine | task" });
}

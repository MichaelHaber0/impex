// On the cloud server, run by the PC's IMPEX over the SSH link it already has (ADR-0097), answering one JSON line:
//   node src/cli/cloud.ts machine   -> this server's measured specs
//   node src/cli/cloud.ts task      -> stdin {"task": "..."}; the job goes to this server's own IMPEX through its local
//                                      API (127.0.0.1, its own token, which never leaves the server), and the reply comes back.
//   node src/cli/cloud.ts goal      -> stdin {"op":"add","title","objective","maxRounds"} or {"op":"list"}: a background goal
//                                      placed on this server from the PC's start_goal (ADR-0100), so it runs with the PC off.
//   node src/cli/cloud.ts guardrails -> stdin {"off": true|false}: his no-guardrails setting, changed in the window on the PC (ADR-0478).
// The job text arrives on stdin only, never on the command line, so nothing in it is ever run by a shell.
import path from "node:path";
import { loadEnvFile } from "../config/env-file.ts";
import { storedKeys } from "../config/keys.ts";
import { detectMachine } from "../execution/machine.ts";

process.chdir(path.resolve(import.meta.dirname, "../.."));
loadEnvFile(".env");
const say = (o: unknown) => process.stdout.write(`${JSON.stringify(o)}\n`);
const dataDir = path.resolve(process.env.IMPEX_DATA_DIR?.trim() || "data");

if (process.argv[2] === "machine") {
  say(detectMachine({ dataDir, pcControl: process.env.IMPEX_PC_CONTROL?.trim() === "on", ownComputer: Boolean(process.env.MODELHOST_API_KEY?.trim() || storedKeys(dataDir).MODELHOST_API_KEY) }));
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
} else if (process.argv[2] === "goal") {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  let input: { op?: unknown; title?: unknown; objective?: unknown; maxRounds?: unknown; maxHours?: unknown; private?: unknown; full?: unknown } = {};
  try { input = JSON.parse(Buffer.concat(chunks).toString("utf8")) as typeof input; } catch { /* answered below */ }
  const token = process.env.IMPEX_API_TOKEN?.trim();
  const port = Number(process.env.IMPEX_API_PORT) || 7700;
  const api = (route: string, body?: unknown) => fetch(`http://127.0.0.1:${port}${route}`, {
    method: body ? "POST" : "GET",
    headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(30_000),
  });
  if (!token) say({ ok: false, error: "The server's IMPEX has no API set up (IMPEX_API_TOKEN)." });
  else {
    try {
      if (input.op === "list") {
        const res = await api("/v1/overview");
        const data = (await res.json().catch(() => ({}))) as { goals?: unknown };
        say(res.ok && Array.isArray(data.goals) ? { ok: true, goals: data.goals } : { ok: false, error: `HTTP ${res.status}` });
      } else if (input.op === "add") {
        const res = await api("/v1/manage", { kind: "goal", action: "add", title: String(input.title ?? ""), prompt: String(input.objective ?? ""), sessions: Number(input.maxRounds) || undefined, hours: Number(input.maxHours) || undefined, ...(input.private === true ? { private: true } : {}), ...(input.full === true ? { full: true } : {}) });
        const data = (await res.json().catch(() => ({}))) as { text?: string; error?: string };
        say(res.ok ? { ok: true, text: data.text } : { ok: false, error: data.error ?? `HTTP ${res.status}` });
      } else say({ ok: false, error: "Use op add or list." });
    } catch (e) {
      say({ ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  }
} else if (process.argv[2] === "guardrails") {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  let off: unknown;
  try { off = (JSON.parse(Buffer.concat(chunks).toString("utf8")) as { off?: unknown }).off; } catch { /* answered below */ }
  const token = process.env.IMPEX_API_TOKEN?.trim();
  if (typeof off !== "boolean") say({ ok: false, error: 'Send {"off": true} or {"off": false}.' });
  else if (!token) say({ ok: false, error: "The server's IMPEX has no API set up (IMPEX_API_TOKEN)." });
  else {
    try {
      const res = await fetch(`http://127.0.0.1:${Number(process.env.IMPEX_API_PORT) || 7700}/v1/settings`, {
        method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
        body: JSON.stringify({ guardrails: off ? "off" : "on", relayed: true }), signal: AbortSignal.timeout(20_000),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      say(res.ok ? { ok: true } : { ok: false, error: data.error ?? `HTTP ${res.status}` });
    } catch (e) { say({ ok: false, error: e instanceof Error ? e.message : String(e) }); }
  }
} else {
  say({ ok: false, error: "Use: machine | task | goal | guardrails" });
}

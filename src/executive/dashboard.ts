// OwnerDashboard of the IMPEX Executive Controller: a local page on 127.0.0.1 that shows what each agent is doing and
// gives Michael start, pause, resume, stop, redirect, reject and restore. Never listens beyond this computer; every
// request needs the token kept in the state folder (a random value only Michael's own account can read).
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { z } from "zod";
import { makeMessage } from "./protocol.ts";
import { addItem, moveItem, nextFor, queueBench, score } from "./queue.ts";
import { planNote, sideNotes } from "./sidecar.ts";
import { pidAlive, usageToday } from "./store.ts";
import type { Store } from "./store.ts";

export function dashboardToken(store: Store): string {
  const file = path.join(store.dir, "dashboard-token");
  if (!fs.existsSync(file)) fs.writeFileSync(file, crypto.randomBytes(24).toString("hex"), { mode: 0o600 });
  return fs.readFileSync(file, "utf8").trim();
}

/**
 * Is this the dashboard's token? Both sides are hashed first, so the comparison takes the same time for any input and
 * never throws: `timingSafeEqual` on the raw strings threw for a wrong token of the right length in characters but not
 * in bytes ("é" x 48), and that uncaught error ended the daemon (E-70).
 */
export function tokenMatches(given: unknown, token: string): boolean {
  if (typeof given !== "string" || !token) return false;
  const digest = (s: string) => crypto.createHash("sha256").update(s, "utf8").digest();
  return crypto.timingSafeEqual(digest(given), digest(token));
}

export function statusOf(store: Store, now: Date) {
  const state = store.loadState(now);
  const queue = store.loadQueue();
  const control = store.control();
  const lock = store.lockInfo();
  const messages = store.messages(60);
  const lastOf = (type: string, task = false) => [...messages].reverse().find((m) => m.type === type && (!task || m.taskId));
  const directive = lastOf("EXECUTIVE_DIRECTIVE");
  const current = queue.items.find((i) => i.id === state.taskId);
  return {
    // A crashed controller leaves its lock behind: running only while that process is alive and beating.
    running: Boolean(lock && now.getTime() - Date.parse(lock.heartbeat) < 15 * 60_000 && pidAlive(lock.pid)),
    control,
    cycle: state.cycle,
    step: state.step,
    gpt: directive ? { at: directive.at, decision: directive.context, objective: directive.objective } : null,
    claude: current ? { id: current.id, title: current.title, status: current.status } : null,
    codex: lastOf("AUDIT_RESULT", true) ? { at: lastOf("AUDIT_RESULT", true)!.at, status: lastOf("AUDIT_RESULT", true)!.status, summary: lastOf("AUDIT_RESULT", true)!.context.slice(0, 400) } : null,
    queue: queueBench(queue),
    upcoming: queue.items.filter((i) => i.status === "todo").sort((a, b) => score(b) - score(a)).slice(0, 8).map((i) => ({ id: i.id, owner: i.owner, title: i.title })),
    next: nextFor(queue, "claude")?.id ?? null,
    review: queue.items.filter((i) => i.status === "review").map((i) => ({ id: i.id, title: i.title, evidence: i.evidence ?? "" })),
    recentDone: queue.items.filter((i) => i.status === "done").slice(-8).map((i) => ({ id: i.id, title: i.title, evidence: i.evidence ?? "" })),
    problems: queue.items.filter((i) => i.status === "blocked").map((i) => ({ id: i.id, title: i.title, blockedOn: i.blockedOn ?? "" })),
    ownerInbox: messages.filter((m) => m.to === "owner").slice(-10).map((m) => ({ at: m.at, type: m.type, objective: m.objective, context: m.context.slice(0, 400) })),
    tests: state.pending.verification ?? [],
    usage: Object.fromEntries((["gpt", "claude", "codex", "opencode"] as const).map((p) => [p, usageToday(state, p, now)])),
    rests: state.rests,
    // The ChatGPT plan's own windows as last read (GPT and Codex are paced by them) and what the sidecar did with them.
    plan: planNote(store),
    sidecar: (() => {
      const f = sideNotes(store);
      return {
        callsToday: f.calls[now.toISOString().slice(0, 10)] ?? 0,
        research: Object.entries(f.research).slice(-5).map(([id, r]) => ({ id, at: r.at, summary: r.result.summary.slice(0, 200) })),
        reviews: f.reviews.slice(-5).map((r) => ({ at: r.at, sha: r.sha.slice(0, 7), subject: r.subject, verdict: r.result.verdict, findings: r.result.findings.length })),
      };
    })(),
    costUsd: 0,
    decisions: state.decisions.slice(-10),
    checkpoints: store.checkpoints().slice(-10),
    failures: state.failures,
  };
}

const Action = z.discriminatedUnion("action", [
  z.object({ action: z.enum(["start", "pause", "resume", "stop"]), reason: z.string().max(300).default("") }),
  z.object({ action: z.literal("redirect"), title: z.string().min(3).max(200), why: z.string().max(500).default("") }),
  z.object({ action: z.literal("reject"), taskId: z.string().regex(/^T-\d{3,}$/), reason: z.string().min(1).max(500) }),
  z.object({ action: z.literal("restore"), checkpoint: z.string().regex(/^cycle-\d+\.json$/) }),
]);

/** One owner control, applied to the store. Shared by the dashboard and the command line. */
export function ownerAction(store: Store, raw: unknown, now: Date): string {
  const a = Action.parse(raw);
  const at = now.toISOString().replace(/\.\d+Z$/, "Z");
  switch (a.action) {
    case "start":
    case "resume":
      store.setControl("run", "owner", a.reason, now);
      return "running";
    case "pause":
      store.setControl("paused", "owner", a.reason, now);
      return "paused";
    case "stop":
      store.setControl("stopped", "owner", a.reason, now);
      return "stopped: nothing runs until you start it again";
    case "redirect": {
      // The owner's priority goes to the top of the queue and into the next report; GPT plans around it.
      const added = addItem(store.loadQueue(), {
        title: a.title, owner: "claude", source: "owner", impact: 5, urgency: 5, value: 5, effort: 1, needsOwner: false, dependsOn: [],
        acceptance: a.why || "as the owner described",
      }, "owner", at);
      store.saveQueue(added.queue);
      store.log(makeMessage({ from: "owner", to: "gpt", type: "EXECUTIVE_DIRECTIVE", taskId: added.item.id, priority: "P0", objective: a.title, context: `Owner priority. ${a.why}`, status: "new" }, now));
      return `added ${added.item.id} at the top`;
    }
    case "reject": {
      store.saveQueue(moveItem(store.loadQueue(), a.taskId, { to: "todo", by: "owner", note: `owner rejected: ${a.reason}`, now: at }));
      store.log(makeMessage({ from: "owner", to: "gpt", type: "TASK_FAILED", taskId: a.taskId, priority: "P1", objective: "Owner rejected the change", context: a.reason, status: "rejected" }, now));
      return `${a.taskId} sent back`;
    }
    case "restore":
      store.restoreCheckpoint(a.checkpoint, "owner", now);
      return `restored ${a.checkpoint}; paused until you resume`;
  }
}

const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>IMPEX Executive</title><style>
:root{--bg:#f6f3ee;--fg:#1d1b18;--mute:#6b645a;--card:#fffdf9;--line:#e4ddd2;--accent:#a4542c}
@media (prefers-color-scheme:dark){:root{--bg:#17150f;--fg:#efe9df;--mute:#a59d90;--card:#211e17;--line:#363024;--accent:#e08a5c}}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.45 system-ui,sans-serif}main{max-width:980px;margin:0 auto;padding:16px}
h1{font-size:20px;margin:8px 0}section{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:12px 14px;margin:10px 0}
h2{font-size:14px;margin:0 0 6px;color:var(--mute);text-transform:uppercase;letter-spacing:.04em}button{margin:0 6px 6px 0;padding:6px 12px;border-radius:8px;border:1px solid var(--line);background:var(--bg);color:var(--fg);cursor:pointer}
button.stop{border-color:var(--accent);color:var(--accent)}pre{white-space:pre-wrap;margin:0;font-size:13px}small{color:var(--mute)}
</style></head><body><main><h1>IMPEX Executive Controller</h1>
<section><h2>Controls</h2><button data-a="start">Start</button><button data-a="pause">Pause</button><button data-a="resume">Resume</button><button class="stop" data-a="stop">Stop</button>
<button id="redirect">Redirect priority…</button><button id="reject">Reject a change…</button><button id="restore">Restore checkpoint…</button><div id="msg"><small></small></div></section>
<div id="out"></div></main><script>
const t=new URLSearchParams(location.search).get("t")||"";
const esc=s=>String(s??"").replace(/[&<>]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;"}[c]));
async function post(body){const r=await fetch("/api/action?t="+t,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});document.querySelector("#msg small").textContent=await r.text();load()}
document.querySelectorAll("button[data-a]").forEach(b=>b.onclick=()=>post({action:b.dataset.a,reason:"from the dashboard"}));
redirect.onclick=()=>{const title=prompt("What should come first?");if(title)post({action:"redirect",title})};
reject.onclick=()=>{const taskId=prompt("Task id (T-001)");const reason=taskId&&prompt("Why?");if(reason)post({action:"reject",taskId,reason})};
restore.onclick=()=>{const c=prompt("Checkpoint name (see list below)");if(c)post({action:"restore",checkpoint:c})};
function card(h,b){return "<section><h2>"+h+"</h2><pre>"+esc(b)+"</pre></section>"}
async function load(){const s=await (await fetch("/api/status?t="+t)).json();out.innerHTML=
card("System",(s.running?"running":"not running")+" · "+s.control.mode+(s.control.reason?" ("+s.control.reason+")":"")+" · cycle "+s.cycle+" · step "+s.step+" · cost $"+s.costUsd.toFixed(2))+
card("GPT is deciding",s.gpt?s.gpt.at+"\\n"+s.gpt.decision:"nothing yet")+card("Claude is implementing",s.claude?s.claude.id+" "+s.claude.title+" ("+s.claude.status+")":"idle")+
card("Codex last audit",s.codex?s.codex.at+" "+s.codex.status+"\\n"+s.codex.summary:"none yet")+card("Needs you",s.ownerInbox.map(m=>m.at.slice(0,16)+" "+m.type+": "+m.objective+"\\n  "+m.context).join("\\n")||"nothing")+
card("Waiting for GPT's review",s.review.map(i=>i.id+" "+i.title+"\\n  "+i.evidence).join("\\n")||"none")+card("Upcoming",s.upcoming.map(i=>i.id+" ["+i.owner+"] "+i.title).join("\\n")||"empty")+
card("Recently done",s.recentDone.map(i=>i.id+" "+i.title+"\\n  "+i.evidence).join("\\n")||"none")+card("Problems",s.problems.map(i=>i.id+" "+i.title+": "+i.blockedOn).join("\\n")||"none")+
card("Tests (last task)",s.tests.map(v=>v.check+": "+(v.ok?"pass":"FAIL")+" exit "+v.exitCode+(v.counts?" "+JSON.stringify(v.counts):"")).join("\\n")||"none")+
card("Providers",Object.entries(s.usage).map(([k,v])=>k+": "+v+" calls today"+(s.rests[k]?" · resting until "+s.rests[k].until:"")).join("\\n"))+
card("ChatGPT plan (paces GPT and Codex)",s.plan&&s.plan.usage?["5-hour window: "+(s.plan.usage.primary?s.plan.usage.primary.usedPercent+"% used, resets "+s.plan.usage.primary.resetsAt:"no reading"),"weekly: "+(s.plan.usage.secondary?s.plan.usage.secondary.usedPercent+"% used, resets "+s.plan.usage.secondary.resetsAt:"no reading"),"read "+s.plan.usage.at+" ("+(s.plan.usage.plan||"plan ?")+")",(s.plan.pace&&s.plan.pace.allow?"working: ":"resting: ")+(s.plan.pace?s.plan.pace.reason:"")].join("\n"):"no reading yet")+
card("Beside Claude (GPT research, Codex reviews of main)",s.sidecar.callsToday+" calls today\n"+s.sidecar.research.map(r=>r.at.slice(0,16)+" research "+r.id+": "+r.summary).join("\n")+"\n"+s.sidecar.reviews.map(r=>r.at.slice(0,16)+" review "+r.sha+" "+r.verdict+" ("+r.findings+" findings) "+r.subject).join("\n"))+
card("Decisions",s.decisions.map(d=>d.at.slice(0,16)+" "+d.text).join("\\n")||"none")+card("Checkpoints",s.checkpoints.join("\\n")||"none")}
load();setInterval(load,15000);</script></body></html>`;

export function startDashboard(store: Store, port: number, now: () => Date = () => new Date()): http.Server {
  const token = dashboardToken(store);
  const server = http.createServer((req, res) => {
    try {
      handle(req, res);
    } catch {
      // A request this page cannot read is that request's failure, never the controller's (E-70): the dashboard runs
      // inside the daemon, and an error thrown here would end the whole process.
      if (!res.headersSent) res.writeHead(400, { "content-type": "text/plain" });
      res.end("Bad request");
    }
  });
  const handle = (req: http.IncomingMessage, res: http.ServerResponse): void => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const ok = tokenMatches(url.searchParams.get("t") ?? req.headers["x-impex-token"], token);
    // The port really in use (the configured one may be 0 in tests).
    const address = server.address();
    const live = address && typeof address === "object" ? address.port : port;
    const here = [`127.0.0.1:${live}`, `localhost:${live}`];
    // Same-origin only: a page on another site cannot drive the controls even if it guessed the port, and a name that
    // was re-pointed at this computer (DNS rebinding) is not this dashboard's address.
    const origin = req.headers.origin;
    if (!ok || !here.includes(req.headers.host ?? "") || (origin && !here.some((h) => origin === `http://${h}`))) {
      res.writeHead(403, { "content-type": "text/plain" }).end("Forbidden");
      return;
    }
    if (req.method === "GET" && url.pathname === "/") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "DENY", "referrer-policy": "no-referrer" }).end(PAGE);
      return;
    }
    if (req.method === "GET" && url.pathname === "/api/status") {
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify(statusOf(store, now())));
      return;
    }
    if (req.method === "POST" && url.pathname === "/api/action") {
      let body = "";
      req.on("data", (d: Buffer) => { body += d.toString("utf8"); if (body.length > 10_000) req.destroy(); });
      req.on("end", () => {
        try {
          res.writeHead(200, { "content-type": "text/plain" }).end(ownerAction(store, JSON.parse(body), now()));
        } catch (error) {
          res.writeHead(400, { "content-type": "text/plain" }).end(error instanceof Error ? error.message : "bad request");
        }
      });
      return;
    }
    res.writeHead(404).end();
  };
  server.listen(port, "127.0.0.1");
  return server;
}

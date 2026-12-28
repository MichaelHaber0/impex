// The bridge (ADR-0057): Michael texts the server from his phone; the server's IMPEX hands anything that needs his
// PC (its apps, files, screen, its own browser with his sign-ins) to the PC's IMPEX through an SSH tunnel the PC opens
// to the server (127.0.0.1:17700 on the server reaches the PC's API). Nothing is opened to the internet; the server
// still needs the PC's API token. The server's IMPEX can also run commands on the server itself (server_shell).
import { spawn } from "node:child_process";
import { z } from "zod";
import type { App } from "./app.ts";
import type { Tool } from "./tools/registry.ts";
import { programEnv, runProcess } from "./tools/builtin/pc.ts";
import { holdPrivate, taskHoldsPrivate } from "./models/private-data.ts";
import { marksFrom } from "./execution/handover.ts";
import { commandIsThirdParty, keepingScratch } from "./tools/builtin/trust.ts";
import { runGuarded, type ProtectedOptions } from "./tools/builtin/protected.ts";
import fs from "node:fs";
import path from "node:path";
import type { ApprovalRequest } from "./brain/agent.ts";
import { NotAttempted } from "./tools/outcome.ts";
import { fingerprint, type PcControl } from "./pc-control.ts";
import { pcFilesIn, savedName } from "./pc-files.ts";
import { allScopes } from "./pc-scopes.ts";
import { openByWord, type FullAccessTask } from "./override/gate.ts";
import { PC_CLOSED, PC_SILENT } from "./override/says.ts";
import type { ClaudeHelper } from "./config/paid.ts";
import { PROOF, PROOF_NOTE, type Who } from "./http/who.ts";
import { pause } from "./shared/sleep.ts";

export const BRIDGE_PORT = 17700;

// ---------- the key that shows a request is from his server (ADR-0408) ----------
// Every program on the PC reaches the PC's IMPEX by the address the tunnel uses, and can read the sign-in code. So the PC's IMPEX makes a key at each
// start and puts it on the server over ssh; the server shows it with whatever it sends.

/** In the server's data folder: the key the PC gave it, and the sign that the version which runs there uses it (the text of its own lock). */
export const LINK_KEY_FILE = "pc-bridge.key";
const LINK_READY_FILE = "pc-bridge.ready";
const LINK_AGAIN_MS = 10 * 60_000;

/** On the server, as it starts: from now on a key is used. An older version writes a lock of its own, and the two differ. */
export function readyForLinkKey(dataDir: string): void {
  try { fs.copyFileSync(path.join(dataDir, "impex.lock"), path.join(dataDir, LINK_READY_FILE)); } catch { /* the PC goes on as with an older server */ }
}

/** Runs a command on the server with `input`; its exit code, null when there was none. */
export type OverSsh = (command: string, input: string) => Promise<number | null>;
const overSsh = (t: { host: string; keyFile: string }): OverSsh => (command, input) => new Promise((resolve) => {
  const p = spawn("ssh", ["-T", "-i", t.keyFile, "-o", "BatchMode=yes", "-o", "ConnectTimeout=15", "-o", "StrictHostKeyChecking=accept-new", t.host, command], { stdio: ["pipe", "ignore", "ignore"], windowsHide: true, timeout: 60_000 });
  p.on("error", () => resolve(null));
  p.on("close", (code) => resolve(code));
  p.stdin.on("error", () => {});
  p.stdin.end(input);
});

/** On the PC: gives the server this IMPEX's key. true: what runs there is known now, a version that uses it or an older one. */
export async function giveLinkKey(who: Pick<Who, "linkKey" | "server">, remoteDir: string, ssh: OverSsh): Promise<boolean> {
  const dir = `'${remoteDir.replace(/\/+$/, "").replaceAll("'", "'\\''")}'`;
  const code = await ssh(`cd ${dir} && [ -f impex.lock ] || exit 4; [ "$(cat impex.lock)" = "$(cat ${LINK_READY_FILE} 2>/dev/null)" ] || exit 3; umask 077; cat > ${LINK_KEY_FILE}.new && mv ${LINK_KEY_FILE}.new ${LINK_KEY_FILE}`, who.linkKey);
  if (code !== 0 && code !== 3) return false;
  who.server(code === 0 ? "knows" : "older");
  return true;
}

/** On the server: `f`, which shows the PC the key it gave. Not the right one any more (the PC started anew): it is given again within seconds. */
export function pcFetch(dataDir: string, f: typeof globalThis.fetch = globalThis.fetch, waitMs = 2_500): typeof globalThis.fetch {
  return async (url, init) => {
    if (!String(url).startsWith(`http://127.0.0.1:${BRIDGE_PORT}/`)) return f(url, init);
    for (let tries = 0; ; tries++) {
      let key = "";
      try { key = fs.readFileSync(path.join(dataDir, LINK_KEY_FILE), "utf8").trim(); } catch { /* the PC has not given one: an older version, or not yet */ }
      if (!key) return f(url, init);
      const res = await f(url, { ...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), [PROOF]: `server ${key}` } });
      if (res.status !== 409 || res.headers.get(PROOF_NOTE) !== "unknown" || tries >= 4 || init?.signal?.aborted) return res;
      await pause(waitMs, init?.signal ?? new AbortController().signal);
    }
  };
}

/** On the PC: keep the tunnel to the server open, and open it again when it drops (the PC slept, the Wi-Fi changed). */
export function startBridge(a: App, localPort: number, target: { host: string; keyFile: string; remoteDir: string }, who?: Who): void {
  let stopped = false;
  let wait = 5_000;
  let giving: Promise<boolean> | undefined, gaveAt = -Infinity;
  const give = async () => {
    if (!who || stopped) return;
    gaveAt = performance.now();
    giving ??= giveLinkKey(who, target.remoteDir, overSsh(target)).catch(() => false).finally(() => { giving = undefined; });
    if (!(await giving)) a.logger.warn("bridge_key_not_given", {});
  };
  who?.onRefused(() => { if (performance.now() - gaveAt > 5_000) void give(); });
  const again = setInterval(() => void give(), LINK_AGAIN_MS);
  again.unref();
  a.onClose(() => clearInterval(again));
  const open = async () => {
    await give(); // first, so nothing the server sends comes without it
    if (stopped) return;
    const started = Date.now();
    const child = spawn("ssh", ["-N", "-T", "-i", target.keyFile, "-o", "BatchMode=yes", "-o", "ExitOnForwardFailure=yes", "-o", "ServerAliveInterval=20", "-o", "ServerAliveCountMax=3", "-o", "StrictHostKeyChecking=accept-new",
      "-R", `127.0.0.1:${BRIDGE_PORT}:127.0.0.1:${localPort}`, target.host], { stdio: "ignore", windowsHide: true });
    a.logger.info("bridge_opening", {});
    child.on("error", (e) => a.logger.warn("bridge_failed", { detail: e.message }));
    child.on("close", (code) => {
      if (stopped) return;
      wait = Date.now() - started > 60_000 ? 5_000 : Math.min(wait * 2, 120_000); // a tunnel that held resets the wait
      a.logger.warn("bridge_closed", { code, retryInMs: wait });
      setTimeout(() => void open(), wait).unref();
    });
    a.onClose(() => { stopped = true; child.kill(); });
  };
  void open();
}

export interface PcBridgeOptions {
  token: string;
  fetch?: typeof globalThis.fetch;
  /** The switch, consent and audit log (ADR-0181). Without it the tool runs as before, ungated. */
  control?: PcControl;
  /** Puts a question the PC's own rules ask to Michael's phone and returns his answer (a model never answers). */
  ask?: (req: ApprovalRequest, context: string) => Promise<boolean>;
  /** Where files the PC names in its report are saved on this server, so the chat can send them. */
  saveDir?: string;
  /** How often the PC is asked for questions waiting for Michael (ms). */
  pollMs?: number;
  /** The running task was started by Michael himself, not by a schedule or a goal (those never ride his consent). */
  attended?: () => boolean;
  /** It is a scheduled job that repeats often (E-2155): the PC, on the same free accounts, then leaves him his share too (E-2162). */
  often?: () => "soon" | "today" | undefined;
  /** He said his safeword for the running task (ADR-0404), and the proof of it the PC takes for one job, made with the number it gives out. */
  fullAccess?: () => FullAccessTask | undefined;
  proof?: (job: string, nonce: string) => string | undefined;
  /** What he said about the paid Claude models in the running task; it goes along with the job, whose text a model wrote (ADR-0402). */
  paid?: () => { freeOnly?: true; helper?: ClaudeHelper };
}

const FULL_ACCESS = `http://127.0.0.1:${BRIDGE_PORT}/v1/full-access`;

/**
 * On the server: what his PC has to hear about his safeword (ADR-0404). He closed full access here, so it ends there too, for the job he
 * sent and for its own window; or the server's file has something new for it. Tried until the PC answers, for a day: a sleeping PC wakes
 * up with what was open. `tell`: he hears it when the PC does not answer, because then it is not closed there.
 */
export function tellPc(o: { token: string; fetch?: typeof globalThis.fetch | undefined; tell: (text: string) => void; now?: () => number; firstWaitMs?: number }): { closed(): void; changed(): void; stop(): void } {
  const now = o.now ?? Date.now, first = o.firstWaitMs ?? 1_000;
  let closedAt: number | undefined, news = false, busy = false, stopped = false, told = false;
  let wake = () => {};
  const post = async (body: object): Promise<{ was?: boolean }> => {
    const r = await (o.fetch ?? globalThis.fetch)(FULL_ACCESS, { method: "POST", headers: { authorization: `Bearer ${o.token}`, "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(5_000) });
    if (r.status === 404) return {}; // from before the safeword: nothing is ever open there
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.json() as { was?: boolean };
  };
  const run = async () => {
    if (busy) return wake();
    busy = true;
    const since = now();
    for (let wait = first, failed = 0; !stopped && (closedAt !== undefined || news);) {
      try {
        const at = closedAt;
        if (at !== undefined) {
          const { was } = await post({ open: false, ago: Math.max(0, now() - at) });
          if (closedAt === at) closedAt = undefined;
          if (told && was) o.tell(PC_CLOSED);
          told = false;
        }
        if (news) { news = false; try { await post({ changed: true }); } catch (e) { news = true; throw e; } }
        [wait, failed] = [first, 0];
      } catch {
        if (now() - since > 24 * 3_600_000) { closedAt = undefined; news = false; break; }
        if (++failed >= 3 && closedAt !== undefined && !told) { told = true; o.tell(PC_SILENT); }
        await new Promise<void>((next) => { wake = next; setTimeout(next, wait).unref(); });
        wait = Math.min(wait * 2, 60_000);
      }
    }
    busy = false;
  };
  return {
    closed: () => { closedAt = now(); void run(); },
    changed: () => { news = true; void run(); },
    stop: () => { stopped = true; wake(); },
  };
}

/** The PC's number for one job. Without one (an older PC, or no link) the job goes the ordinary way. */
async function numberFrom(f: typeof globalThis.fetch, headers: Record<string, string>): Promise<string | undefined> {
  try {
    const r = await f(FULL_ACCESS, { headers, signal: AbortSignal.timeout(5_000) });
    const { nonce } = await r.json() as { nonce?: unknown };
    return r.ok && typeof nonce === "string" ? nonce : undefined;
  } catch { return undefined; }
}

const PC_JOB_HEAD = "(Sent from Michael's phone through the server. Do it now, then reply with a short result. If he asked for a file or a screenshot, or you made one, write its full Windows path in your reply.)";
const MAX_PC_FILE = 10 * 1024 * 1024;

/** On the server: do a job on Michael's PC through the bridge. */
export function pcBridgeTool(o: PcBridgeOptions): Tool<any> {
  const input = z.object({
    task: z.string().min(3).max(4000).describe("The whole job for the PC, written as a complete request, e.g. \"Open Spotify and play my Discover Weekly\" or \"In your browser, log in to Amazon and tell me when my order arrives\"."),
  }).strict();
  return {
    name: "pc_do",
    timeoutMs: 21 * 60_000, // it waits up to 20 minutes for the PC itself and reports that as unknown
    description:
      "Use only when Michael's request needs a resource that exists specifically on his Windows PC: its desktop apps or screen (a screenshot of it), a file stored only there, its signed-in browser session, or his ChatGPT sign-in (a question for ChatGPT). " +
      "Do not use this as a general task runner or for work the always-on IMPEX server can do, including web/API requests, image or media generation, and creating files. Run those directly with the server's tools and send results back in the requesting chat. " +
      "The server has its own code, file, command and self-edit tools (read_code, code_search, edit_code, shell, git, read_file, run_command, self_check, self_restart): use those for IMPEX's own code and the server's files, never pc_do. " +
      "The PC's IMPEX carries out PC-only work and reports back; anything destructive it asks Michael about in this chat. Files and screenshots it names come back and are sent to him with your reply. " +
      "It works only while the PC is on and computer control is not switched off; if it is off or asleep you are told so.",
    risk: "consequential",
    // What the PC read (pages, mail, files, the screen) comes back in its report: third-party text, so it taints the task.
    untrustedOutput: true,
    // His written consent (recorded in the control file) covers PC jobs from a task he started himself; the PC's own rules
    // then ask him in this chat before anything destructive (ADR-0181). When he has switched it off the call is not put
    // to him as a question either: the tool refuses it itself, with the reason.
    preAuthorized: () => Boolean(o.control && (o.attended?.() ?? true)),
    input,
    async run(i, ctx) {
      const f = o.fetch ?? globalThis.fetch;
      const text = `${PC_JOB_HEAD}\n\n${i.task}`;
      // With his safeword the switch and the parts he turned off do not stand in his way, and the PC gives this one job full
      // access. Not after outside text: what a page put into the job goes the ordinary way.
      const full = ctx.tainted ? undefined : o.fullAccess?.();
      const open = openByWord(full);
      const refusal = o.control?.gate();
      if (refusal && !open) {
        o.control?.audit({ event: "refused", outcome: "switched off" });
        throw new NotAttempted(refusal);
      }
      const started = Date.now();
      // What Michael allows a job to touch right now (ADR-0254). Sent only when it is less than everything: a PC that has
      // not been updated cannot enforce it, and then the job is not sent at all rather than sent without the limit.
      const allowed = o.control?.activeScopes();
      const some = allowed && !allScopes(allowed) ? allowed : undefined;
      const narrowed = open ? undefined : some;
      if (open && (refusal || some)) full!.letThrough("pc_do", refusal ? "computer control is off" : "a part of computer control is off");
      const ac = new AbortController();
      let switchedOff = false;
      const unregister = o.control?.register(() => { switchedOff = true; ac.abort(); });
      const signal = AbortSignal.any([ctx.signal, ac.signal, AbortSignal.timeout(20 * 60_000)]);
      const base = `http://127.0.0.1:${BRIDGE_PORT}`;
      const headers = { authorization: `Bearer ${o.token}`, "content-type": "application/json" };
      const nonce = open && o.proof ? await numberFrom(f, headers) : undefined;
      const proof = nonce === undefined ? undefined : o.proof!(text, nonce);
      let sid: string | undefined;
      const seenTools: string[] = [];
      const approvals = { asked: 0, approved: 0 };
      const done = new Set<string>();
      let polling = false;
      // Questions the PC's rules put to Michael travel to his phone; his answer goes back to the PC (E-350).
      const poll = o.ask ? setInterval(() => {
        if (polling || !sid || signal.aborted) return;
        polling = true;
        void (async () => {
          try {
            const r = await f(`${base}/v1/approvals`, { headers, signal: AbortSignal.timeout(5000) });
            const list = ((await r.json()) as { pending?: Array<{ id: string; session: string; tool: string; risk: string; reason: string; input: unknown; about?: string; controls?: unknown; named?: unknown; against?: string; stays?: true }> }).pending ?? [];
            for (const p of list) {
              if (p.session !== sid || done.has(p.id) || signal.aborted) continue;
              done.add(p.id);
              approvals.asked++;
              const risk = p.risk === "read_only" || p.risk === "reversible" ? p.risk : "consequential";
              const yes = await o.ask!({ tool: `${p.tool} on your PC`, input: p.input, risk, reason: p.reason, ...(p.against ? { against: p.against } : {}), ...(p.stays ? { stays: true } : {}), ...(typeof p.about === "string" ? { about: p.about } : {}), ...(Array.isArray(p.controls) ? { controls: p.controls.map(String) } : {}), ...(p.named && typeof p.named === "object" ? { named: Object.fromEntries(Object.entries(p.named).map(([k, v]) => [k, String(v)])) } : {}) }, `the job on your PC: "${i.task.replace(/\s+/g, " ").slice(0, 80)}"`).catch(() => false);
              if (yes) approvals.approved++;
              await f(`${base}/v1/approvals`, { method: "POST", headers, body: JSON.stringify({ id: p.id, approve: yes }), signal: AbortSignal.timeout(5000) }).catch(() => {});
            }
          } catch { /* the PC is busy or the link blinked: asked again next time */ } finally { polling = false; }
        })();
      }, o.pollMs ?? 2000) : undefined;
      poll?.unref?.();
      const stopPc = async () => {
        if (!sid) return;
        await f(`${base}/v1/stop`, { method: "POST", headers, body: JSON.stringify({ session: sid }), signal: AbortSignal.timeout(5000) }).catch(() => {});
      };
      let outcome = "error";
      let reply: { text?: string; status?: string; stopReason?: string; private?: boolean; steps?: Array<{ tool: string; ok: boolean }> } | undefined;
      let saved: string[] = [];
      try {
        const send = (body: object) => f(`${base}/v1/messages`, { method: "POST", headers, body: JSON.stringify(body), signal });
        let res: Response, sent = false;
        try {
          // The model wrote this text. It stands for Michael's own message only in a task he started himself that has read no
          // outside text; otherwise the PC is told, and takes no rule, go-ahead or consent of his from it (E-1690, E-1691).
          const notHis = { ...(o.attended?.() ?? true ? {} : { unattended: true }), ...marksFrom(ctx) };
          const job = { text, stream: true, interactive: true, via: "phone", ...notHis, ...(taskHoldsPrivate() ? { private: true } : {}), ...(narrowed ? { scopes: narrowed } : {}) };
          // Is the PC there at all? Asked first, because a job whose connection breaks may have been taken.
          await f(`${base}/health`, { signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]) }).then((r) => void r.body?.cancel().catch(() => {}), (e: unknown) => { throw e instanceof Error && e.name === "TimeoutError" && !signal.aborted ? new TypeError("no answer", { cause: { code: "ETIMEDOUT" } }) : e; });
          sent = true;
          const paid = o.paid?.() ?? {};
          const unknown = async () => res.status === 400 && /unrecognized key/i.test(await res.clone().text().catch(() => ""));
          const fields = proof ? { ...job, fullAccess: proof } : job;
          const often = o.often?.();
          res = await send({ ...fields, ...paid, ...(often ? { often } : {}) });
          // A PC that does not know this one word gets everything else, his wish about paid models included.
          if (often && await unknown()) res = await send({ ...fields, ...paid });
          // A PC without the paid models does not know these fields and has nothing to spend: it gets the job as before.
          if (Object.keys(paid).length && await unknown()) res = await send(fields);
          // A PC that has not been updated yet does not know the new fields: it gets the plain request it always did,
          // unless Michael limited what a job may touch, or the PC would take it for his own message: that is never dropped.
          if (await unknown()) {
            if (Object.keys(notHis).length) { outcome = "refused: PC cannot tell whose words"; throw new NotAttempted("This job is not Michael's own message (it is background work, or this task has read outside text), and his PC needs updating before it can tell the two apart, so nothing was sent to it. Tell him so, and do what you can without the PC."); }
            if (narrowed) { outcome = "refused: PC cannot enforce scopes"; throw new NotAttempted("Michael limited what a job on his PC may touch, and the PC has not been updated to enforce that, so nothing was sent to it. Tell him the PC needs updating, or that he can say \"turn on computer control\" to allow everything."); }
            res = await send({ text });
          }
        } catch (e) {
          if (e instanceof NotAttempted) throw e;
          if (ctx.signal.aborted) { outcome = "stopped by Michael"; await stopPc(); throw e; }
          if (switchedOff) { outcome = "stopped: switched off"; await stopPc(); throw new Error("Computer control was switched off while the PC was working. I told the PC to stop; what it had already done stays done. The outcome is UNKNOWN: ask the PC what it did before doing anything again."); }
          // A time-out is not "the PC is off": the PC may have done some or all of it (audit P18).
          if (e instanceof Error && e.name === "TimeoutError") { outcome = "unknown: timeout"; await stopPc(); throw new Error("Michael's PC took longer than 20 minutes and did not answer. I told it to stop. The outcome is UNKNOWN: it may have done some or all of it. Check what happened (ask the PC) before doing anything again."); }
          // The code only (ECONNREFUSED and the like): why it failed stands in the record, or a wrong setup looks like a PC that is off (E-2045).
          const code = String((e as { cause?: { code?: unknown } })?.cause?.code ?? "").replace(/\W/g, "").slice(0, 40);
          // Only before the job was sent, or when nobody took the connection, is it certain that nothing was done.
          if (sent && code !== "ECONNREFUSED") { outcome = `unknown: no answer${code ? ` (${code})` : ""}`; await stopPc(); throw new Error("The link to Michael's PC broke before it answered. The outcome is UNKNOWN: it may have done some or all of it. Check what happened (ask the PC) before doing anything again."); }
          outcome = code ? `unreachable (${code})` : "unreachable";
          throw new Error("Michael's PC is not reachable right now (it is off, asleep or offline), so nothing was done there. Tell him, and offer to do it when the PC is back.");
        }
        let data: { reply?: typeof reply; error?: string } = {};
        const streamed = (res.headers.get("content-type") ?? "").includes("ndjson") && res.body;
        if (streamed) {
          try {
            let buffer = "";
            const decoder = new TextDecoder();
            for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
              buffer += decoder.decode(chunk, { stream: true });
              for (let nl = buffer.indexOf("\n"); nl >= 0; nl = buffer.indexOf("\n")) {
                const line = buffer.slice(0, nl).trim();
                buffer = buffer.slice(nl + 1);
                if (!line) continue;
                let ev: { type?: string; session?: string; step?: { tool?: string }; reply?: typeof reply; error?: string };
                try { ev = JSON.parse(line); } catch { continue; }
                if (ev.type === "session" && typeof ev.session === "string") sid = ev.session;
                else if (ev.type === "step" && ev.step?.tool) seenTools.push(ev.step.tool);
                else if (ev.type === "reply") data = { reply: ev.reply };
                else if (ev.type === "error") data = { error: ev.error ?? "the PC failed" };
              }
            }
          } catch (e) {
            if (ctx.signal.aborted) { outcome = "stopped by Michael"; await stopPc(); throw e; }
            if (switchedOff) { outcome = "stopped: switched off"; await stopPc(); throw new Error("Computer control was switched off while the PC was working. I told the PC to stop; what it had already done stays done. The outcome is UNKNOWN: ask the PC what it did before doing anything again."); }
            if (e instanceof Error && e.name === "TimeoutError") { outcome = "unknown: timeout"; await stopPc(); throw new Error("Michael's PC took longer than 20 minutes and did not answer. I told it to stop. The outcome is UNKNOWN: it may have done some or all of it. Check what happened (ask the PC) before doing anything again."); }
            outcome = "unknown: link dropped";
            throw new Error("The link to Michael's PC dropped while it was working. The outcome is UNKNOWN: it may have finished or still be running. Ask the PC what it did before doing anything again.");
          }
          if (!data.reply && !data.error) { outcome = "unknown: no answer"; throw new Error("The PC stopped answering before it reported. The outcome is UNKNOWN: it may have done some or all of it. Ask the PC what it did before doing anything again."); }
        } else {
          data = (await res.json().catch(() => ({}))) as typeof data;
        }
        if (!res.ok || data.error) { outcome = "error"; throw new Error(`The PC answered with an error, so it did not do it: ${data.error ?? `HTTP ${res.status}`}`); }
        reply = data.reply;
        if (reply?.private) holdPrivate(); // the PC read his mail or files for it: its report is private here too (E-93)
        const steps = reply?.steps ?? seenTools.map((tool) => ({ tool, ok: true }));
        const failedSteps = steps.filter((st) => !st.ok).length;
        const count = steps.length ? ` (${steps.length} step${steps.length === 1 ? "" : "s"}${failedSteps ? `, ${failedSteps} failed` : ""})` : "";
        const status = reply?.status ?? "done";
        const finished = status === "done" && reply?.stopReason !== "limit";
        outcome = finished ? "done" : status === "done" ? "stopped: limit" : `stopped: ${status}`;
        // Files and screenshots the PC names come to this server, where the chat can send them (ADR-0181).
        const names = o.saveDir && reply?.text ? pcFilesIn(reply.text) : [];
        const notes: string[] = [];
        for (const name of names) {
          try {
            const r = await f(`${base}/v1/pc/file`, { method: "POST", headers, body: JSON.stringify({ path: name }), signal: AbortSignal.timeout(30_000) });
            if (!r.ok) { notes.push(`${path.win32.basename(name)}: the PC did not give it (${r.status})`); continue; }
            const bytes = Buffer.from(await r.arrayBuffer());
            if (bytes.length > MAX_PC_FILE) { notes.push(`${path.win32.basename(name)}: too large for the chat`); continue; }
            fs.mkdirSync(o.saveDir!, { recursive: true });
            const target = path.join(o.saveDir!, `pc-${Date.now().toString(36)}-${savedName(name)}`);
            fs.writeFileSync(target, bytes, { mode: 0o600 });
            saved.push(target);
          } catch { notes.push(`${path.win32.basename(name)}: could not be fetched`); }
        }
        // Before the report: the chat sends the files a step's output names, and it reads only the start of the output.
        const fileLines = saved.length || notes.length
          ? `${saved.length ? `Files from the PC, saved here and sent to Michael with your reply:\n${saved.join("\n")}\n` : ""}${notes.length ? `Not fetched: ${notes.join("; ")}\n` : ""}`
          : "";
        // The PC's own words are its claim, not proof: say how it ended, and pass it on as its report.
        const head = finished ? `The PC's IMPEX finished${count}. Its report:` : `The PC's IMPEX stopped before finishing (${status === "done" ? "it hit a limit" : status})${count}. Its report:`;
        return { text: `${head}\n${fileLines}${reply?.text ?? "(no reply)"}`, failed: !finished };
      } finally {
        if (poll) clearInterval(poll);
        unregister?.();
        const steps = reply?.steps ?? seenTools.map((tool) => ({ tool, ok: true }));
        o.control?.audit({
          event: "job", outcome, steps: steps.length, failed: steps.filter((st) => !st.ok).length,
          tools: [...new Set(steps.map((st) => st.tool))].slice(0, 20), ms: Date.now() - started,
          taskChars: i.task.length, taskHash: fingerprint(i.task), approvals, files: saved.length, ...(narrowed ? { scopes: [...narrowed] } : {}),
        });
      }
    },
  };
}

/** On the server: run a shell command on the server itself (ADR-0057). */
/**
 * IMPEX's own code is changed only through the self-edit tools (edit_code, self_check, self_restart, self_undo),
 * which test it, check that it starts and can undo it. Twice (2026-11-20 and 2026-11-21) an edit made with sed
 * through server_shell broke the phone app. So a shell command that writes into ~/impex/src or ~/impex/test is
 * refused, with the way to do it instead; reading them (cat, grep, sed -n, node --check) is fine.
 */
export function editsOwnCode(command: string): boolean {
  // A path is IMPEX's own only at the start of a word (not workspace/app/test/, a project's own tests), and a
  // relative one only when the command has not moved into the workspace (cd workspace/app && ... > test/x).
  const inWorkspace = /\bcd\s+["']?[^&;|\n]*workspace\b/.test(command);
  const own = inWorkspace
    ? /(^|[\s'"=])((~|\$HOME|\/home\/ubuntu)\/impex\/)(src|test)\/[\w./-]*/
    : /(^|[\s'"=])(\.\/)?((~|\$HOME|\/home\/ubuntu)\/impex\/)?(src|test)\/[\w./-]*/;
  const parts = command.split(/&&|\|\||;|\n|\|(?!\|)/);
  return parts.some((p) => {
    if (!own.test(p) && !/\bcd\s+(~\/impex\/)?(src|test)\b/.test(command)) return false;
    return /\bsed\b[^]*?\s-[a-zA-Z]*i/.test(p) || /\bperl\b[^]*?\s-[a-zA-Z]*i/.test(p) || /\btee\b/.test(p) ||
      />{1,2}\s*["']?[\w./~$-]*(src|test)\//.test(p) || /\b(cp|mv|rm|truncate|patch|install|ln|dd|rsync|unzip)\b/.test(p) ||
      /\btar\b[^]*?\s-?[a-zA-Z]*x/.test(p) || /\bgit\s+(checkout|apply|reset|restore|stash|merge|pull|am|cherry-pick|revert)\b/.test(p) ||
      /\b(python3?|node)\b[^]*?\b(writeFile|open\([^)]*['"][wa])/.test(p);
  });
}

/** Why a shell command that edits IMPEX's own code is refused on the server, and the way to do it instead. */
export const OWN_CODE_REFUSAL =
  "Shell commands do not change IMPEX's own code (src/, test/): unchecked edits broke the app twice. Use edit_code (or write_code), then self_check and self_restart: " +
  "they work here on the server too, test the change and can undo it. Reading the files with the shell is fine.";

/** `guard`: IMPEX's own folder and data folder on this server, whose safety code and permission state no command changes (ADR-0281). */
export function serverShellTool(guard: ProtectedOptions = {}): Tool<any> {
  // Free models often send the arguments as a JSON string, or call the command "cmd"; both are read as meant.
  const input = z.preprocess((v) => {
    if (typeof v === "string") {
      try {
        v = JSON.parse(v);
      } catch { /* the schema error says what is wrong */ }
    }
    if (v && typeof v === "object" && !Array.isArray(v) && "cmd" in v && !("command" in v)) {
      const { cmd, ...rest } = v as Record<string, unknown>;
      return { ...rest, command: cmd };
    }
    return v;
  }, z.object({
    command: z.string().min(1).max(40_000).describe("A bash command for the Oracle server (Ubuntu). IMPEX lives in ~/impex."),
    timeout_s: z.number().int().min(1).max(1800).optional().describe("Time limit in SECONDS, not milliseconds (120 means 2 minutes). Default 300; at most 1800. IMPEX's full test suite takes about 5 minutes here."),
  }).strict());
  return {
    name: "server_shell",
    description: "Run a command on IMPEX's own cloud server (Ubuntu, always on): check its health, logs, disk, services, install tools. IMPEX lives in ~/impex. Never print or send secrets from .env. It does not edit IMPEX's own code (src/, test/): for that use edit_code, then self_check and self_restart (they work here too).",
    risk: "consequential",
    // Its output is read like the PC's shell: a command that fetches from the network or works where others' text lands taints the task (E-435).
    untrustedOutput: true,
    untrustedFor: (i) => commandIsThirdParty(i.command),
    input,
    async run(i, ctx) {
      if (editsOwnCode(i.command)) throw new Error(OWN_CODE_REFUSAL);
      return runGuarded(i.command, undefined, guard, () => keepingScratch(i.command, undefined, ctx, async () => {
        const r = await runProcess("bash", ["-lc", i.command], { signal: ctx.signal, timeoutMs: (i.timeout_s ?? 300) * 1000, env: programEnv() });
        const out = `${r.stdout}${r.stderr ? `\n${r.stderr}` : ""}`.trim();
        return { text: `exit ${r.code}\n${out.length > 6000 ? `...${out.slice(-6000)}` : out || "(no output)"}`, failed: r.code !== 0 };
      }), { tainted: ctx.tainted });
    },
  };
}

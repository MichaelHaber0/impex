// Mocked: the PC is a stub fetch (no tunnel, no PC), the phone is a stub `ask`. Checks the owner's PC control from the
// phone (ADR-0181): the switch and its commands, the consent record, the audit log that keeps no words, a job that
// stops when it is switched off or stopped, a question the PC asks that goes to the phone, files that come back, and
// that the files a PC will give are only the ones its report named.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { pcBridgeTool } from "../../src/bridge.ts";
import { createPcControl, CONSENT_BASIS } from "../../src/pc-control.ts";
import { createPhoneFiles, forbiddenPcFile, ownDirSpellings, pcFilesIn } from "../../src/pc-files.ts";
import { whatFor } from "../../src/shared/approval.ts";
import { NotAttempted } from "../../src/tools/outcome.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "impex-pc-control-"));
const ctx = (signal: AbortSignal = new AbortController().signal) => ({ signal }) as never;
const after = (tainted: boolean) => ({ signal: new AbortController().signal, tainted }) as never; // a task that has, or has not, read outside text
const text = (o: string | { text: string }) => typeof o === "string" ? o : o.text;

// ---- the switch ----------------------------------------------------------------------------------------------------

test("it starts on with the owner's written authorization recorded, and the record is kept", () => {
  const dir = tmp();
  const c = createPcControl({ dataDir: dir, now: () => Date.parse("2026-12-10T10:00:00Z") });
  assert.equal(c.gate(), undefined);
  assert.equal(c.state().consent?.basis, CONSENT_BASIS);
  assert.equal(createPcControl({ dataDir: dir }).state().consent?.at, "2026-12-10T10:00:00.000Z");
});

test("'disconnect' and its plain-word forms switch it off, for good, across a restart", () => {
  for (const words of ["disconnect", "Disconnect.", "disconnect my pc", "stop computer control", "stop controlling my computer", "turn off pc control"]) {
    const dir = tmp();
    const c = createPcControl({ dataDir: dir });
    assert.match(String(c.command(words)), /Computer control is off/, words);
    assert.match(c.gate()!, /switched off/, words);
    assert.match(createPcControl({ dataDir: dir }).gate()!, /switched off/, "still off after a restart");
  }
});

test("a sentence that merely contains those words is an ordinary request, never the switch", () => {
  const c = createPcControl({ dataDir: tmp() });
  for (const words of ["disconnect the database from the app", "please stop computer control of the lights in my demo", "how do I disconnect my pc from wifi?", "what does /pc do", "/pc on", "/pc off", "/pc", "/pc pause 30", "I will disconnect later", "stop"]) {
    assert.equal(c.command(words), undefined, words);
  }
  assert.equal(c.gate(), undefined);
});

test("only his own plain words turn it back on; slash commands for it no longer exist", () => {
  const c = createPcControl({ dataDir: tmp() });
  c.command("disconnect");
  assert.ok(c.gate());
  assert.equal(c.command("/pc on"), undefined, "no /pc commands");
  assert.ok(c.gate(), "still off");
  assert.match(String(c.command("turn on computer control")), /Computer control from the phone is on/);
  assert.equal(c.gate(), undefined);
  assert.match(c.state().consent!.basis, /said so in his own chat/);
  assert.match(String(c.command("turn on computer control")), /already on/);
});

test("switching off tells every running job to stop, and says how many", () => {
  const c = createPcControl({ dataDir: tmp() });
  let stopped = 0;
  c.register(() => { stopped++; });
  c.register(() => { stopped++; });
  assert.match(String(c.command("disconnect")), /stop the 2 jobs/);
  assert.equal(stopped, 2);
});

test("status says on, paused or off, whether the PC answers, and the consent; the log keeps no words", async () => {
  const c = createPcControl({ dataDir: tmp(), reachable: async () => false });
  c.audit({ event: "job", outcome: "done", steps: 2, tools: ["screenshot", "shell"], ms: 4000, taskChars: 30, taskHash: "abc" });
  const status = await c.command("is my PC connected?");
  assert.match(String(status), /Computer control from the phone: ON/);
  assert.match(String(status), /PC: not reachable/);
  assert.match(String(status), /written authorization/);
  assert.match(String(status), /Last: .* job done/);
  const log = String(await c.command("what did you do on my PC"));
  assert.match(log, /job done \(2 steps; screenshot, shell; 4s\)/);
  assert.doesNotMatch(log, /abc/, "no job text or fingerprint is shown");
});

test("the one-time notice is sent once, and never when it is off", () => {
  const dir = tmp();
  const c = createPcControl({ dataDir: dir });
  assert.match(c.takeNotice()!, /disconnect/i);
  assert.equal(c.takeNotice(), undefined);
  assert.equal(createPcControl({ dataDir: dir }).takeNotice(), undefined, "kept across a restart");
  const off = createPcControl({ dataDir: tmp() });
  off.command("disconnect");
  assert.equal(off.takeNotice(), undefined);
});

// ---- pc_do ---------------------------------------------------------------------------------------------------------

interface Pc { calls: string[]; bodies: Record<string, unknown[]>; fetch: typeof fetch }
/** A PC behind the bridge: a streamed job that can wait for something, questions, stop and a file route. */
function fakePc(o: {
  events?: object[];
  hold?: Promise<void>;
  pending?: () => Array<{ id: string; session: string; tool: string; risk: string; reason: string; input: unknown; controls?: string[] }>;
  files?: Record<string, Buffer>;
  legacy?: boolean;
  reply?: object;
}): Pc {
  const calls: string[] = [];
  const bodies: Record<string, unknown[]> = {};
  const enc = new TextEncoder();
  const f = async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const u = new URL(String(url instanceof Request ? url.url : url));
    const key = `${init?.method ?? "GET"} ${u.pathname}`;
    calls.push(key);
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    (bodies[key] ??= []).push(body);
    if (key === "POST /v1/messages") {
      if (o.legacy && (body.stream || body.via)) return Response.json({ error: "Unrecognized key(s) in object: 'via'" }, { status: 400 });
      if (o.legacy) return Response.json({ session: "s1", reply: o.reply ?? { text: "Done on the old PC.", status: "done", stopReason: "end", steps: [] } });
      return new Response(new ReadableStream({
        async start(controller) {
          const line = (e: object) => controller.enqueue(enc.encode(JSON.stringify(e) + "\n"));
          line({ type: "session", session: "pcs1" });
          const abort = () => { try { controller.error(Object.assign(new Error("aborted"), { name: "AbortError" })); } catch { /* closed */ } };
          init?.signal?.addEventListener("abort", abort, { once: true });
          if (o.hold) await o.hold;
          if (init?.signal?.aborted) return;
          for (const e of o.events ?? []) line(e);
          line({ type: "reply", session: "pcs1", reply: o.reply ?? { text: "Done.", status: "done", stopReason: "end", steps: [{ tool: "screenshot", ok: true }] } });
          controller.close();
        },
      }), { headers: { "content-type": "application/x-ndjson" } });
    }
    if (key === "GET /v1/approvals") return Response.json({ pending: o.pending?.() ?? [] });
    if (key === "POST /v1/approvals") return Response.json({ ok: true });
    if (key === "POST /v1/stop") return Response.json({ stopped: true });
    if (key === "POST /v1/pc/file") {
      const bytes = o.files?.[(body as { path: string }).path];
      return bytes ? new Response(bytes) : Response.json({ error: "no" }, { status: 404 });
    }
    return new Response("?", { status: 404 });
  };
  return { calls, bodies, fetch: f as typeof fetch };
}

test("a job runs, is reported, and is audited without any of its words", async () => {
  const dir = tmp();
  const control = createPcControl({ dataDir: dir });
  const pc = fakePc({ events: [{ type: "step", step: { tool: "screenshot", ok: true } }] });
  const tool = pcBridgeTool({ token: "t", fetch: pc.fetch, control });
  assert.equal(tool.untrustedOutput, true, "what the PC read comes back as third-party text");
  const out = await tool.run({ task: "take a screenshot of my secret-project-x screen" }, ctx());
  assert.match(text(out), /^The PC's IMPEX finished \(1 step\)/);
  assert.equal((pc.bodies["POST /v1/messages"]![0] as { via: string }).via, "phone");
  const row = control.recent(1)[0]!;
  assert.deepEqual([row.event, row.outcome, row.steps, row.tools], ["job", "done", 1, ["screenshot"]]);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, "pc-audit.jsonl"), "utf8"), /secret-project-x|screenshot of my/, "the audit holds no job text");
});

test("switched off: nothing is sent to the PC, the refusal is a not-attempted, and it is logged", async () => {
  const control = createPcControl({ dataDir: tmp() });
  control.command("disconnect");
  const pc = fakePc({});
  const tool = pcBridgeTool({ token: "t", fetch: pc.fetch, control });
  await assert.rejects(tool.run({ task: "open notepad" }, ctx()), (e: Error) => e instanceof NotAttempted && /switched off/.test(e.message));
  assert.deepEqual(pc.calls, []);
  assert.equal(control.recent(1)[0]!.event, "refused");
});

test("switching off while the PC works stops the PC's job and says its outcome is unknown", async () => {
  const control = createPcControl({ dataDir: tmp() });
  let release!: () => void;
  const pc = fakePc({ hold: new Promise<void>((r) => { release = r; }) });
  const tool = pcBridgeTool({ token: "t", fetch: pc.fetch, control });
  const job = tool.run({ task: "clean my downloads folder" }, ctx());
  const failed = assert.rejects(job, /switched off while the PC was working.*UNKNOWN/s);
  await new Promise((r) => setTimeout(r, 30));
  assert.match(String(control.command("disconnect")), /stop the job/);
  await failed;
  release();
  assert.deepEqual(pc.bodies["POST /v1/stop"], [{ session: "pcs1" }], "the PC was told to stop that session");
  assert.equal(control.recent(2).at(-1)!.outcome, "stopped: switched off");
});

test("his own /stop ends the PC's job too", async () => {
  const control = createPcControl({ dataDir: tmp() });
  const pc = fakePc({ hold: new Promise<void>(() => {}) });
  const tool = pcBridgeTool({ token: "t", fetch: pc.fetch, control });
  const stop = new AbortController();
  const job = tool.run({ task: "defragment everything" }, ctx(stop.signal));
  const failed = assert.rejects(job);
  await new Promise((r) => setTimeout(r, 30));
  stop.abort();
  await failed;
  assert.deepEqual(pc.bodies["POST /v1/stop"], [{ session: "pcs1" }]);
  assert.equal(control.recent(1)[0]!.outcome, "stopped by Michael");
});

test("a question the PC asks goes to the phone, and the PC gets his answer", async () => {
  const control = createPcControl({ dataDir: tmp() });
  let answered = false;
  let release!: () => void;
  const hold = new Promise<void>((r) => { release = r; });
  const pc = fakePc({
    hold,
    pending: () => answered ? [] : [{ id: "ap1", session: "pcs1", tool: "web_act", risk: "consequential", reason: "press it", input: { action: "click", ref: "e5" }, controls: ["Pay now"] },
      { id: "other", session: "somebody-else", tool: "shell", risk: "consequential", reason: "x", input: {} }],
  });
  const asked: Array<{ question: string; ctx: string }> = [];
  const tool = pcBridgeTool({
    token: "t", fetch: pc.fetch, control, pollMs: 10,
    ask: async (req, context) => { asked.push({ question: whatFor(req), ctx: context }); answered = true; release(); return true; },
  });
  const out = await tool.run({ task: "delete a.txt from my desktop" }, ctx());
  assert.match(text(out), /finished/);
  assert.deepEqual(asked, [{ question: 'OK to click "Pay now" on the web page that is open on your PC?', ctx: 'the job on your PC: "delete a.txt from my desktop"' }], "only this job's question, once, and with the button's name (E-1997)");
  assert.deepEqual(pc.bodies["POST /v1/approvals"], [{ id: "ap1", approve: true }]);
  assert.deepEqual(control.recent(1)[0]!.approvals, { asked: 1, approved: 1 });
});

test("an id in a question of the PC is said in his words here too (E-2324)", async () => {
  let release!: () => void, open = true;
  const hold = new Promise<void>((r) => { release = r; }), asked: string[] = [];
  const pc = fakePc({ hold, pending: () => open ? [{ id: "ap3", session: "pcs1", tool: "obligation_set", risk: "reversible", reason: "x", input: { as: "paid", which: ["b_7f2"] }, named: { as: "mark as paid", which: "Acme Gym $50.00" } }] : [] });
  const tool = pcBridgeTool({ token: "t", fetch: pc.fetch, control: createPcControl({ dataDir: tmp() }), pollMs: 10, ask: async (req) => { asked.push(whatFor(req)); open = false; release(); return false; } });
  await tool.run({ task: "mark the gym bill as paid" }, ctx());
  assert.deepEqual(asked, ["OK to change your list of bills (mark as paid: Acme Gym $50.00) on your PC?"]);
});

test("a 'no' on the phone is a 'no' on the PC, and with no way to ask nothing is approved", async () => {
  const control = createPcControl({ dataDir: tmp() });
  let release!: () => void;
  const hold = new Promise<void>((r) => { release = r; });
  let open = true;
  const pc = fakePc({ hold, pending: () => open ? [{ id: "ap2", session: "pcs1", tool: "run_command", risk: "consequential", reason: "format", input: {} }] : [] });
  const tool = pcBridgeTool({ token: "t", fetch: pc.fetch, control, pollMs: 10, ask: async () => { open = false; release(); return false; } });
  await tool.run({ task: "format d:" }, ctx());
  assert.deepEqual(pc.bodies["POST /v1/approvals"], [{ id: "ap2", approve: false }]);
  assert.deepEqual(control.recent(1)[0]!.approvals, { asked: 1, approved: 0 });
  // No ask given: the tool never answers the PC's question itself.
  const quiet = fakePc({ pending: () => [{ id: "ap3", session: "pcs1", tool: "run_command", risk: "consequential", reason: "x", input: {} }] });
  await pcBridgeTool({ token: "t", fetch: quiet.fetch, control, pollMs: 10 }).run({ task: "do something" }, ctx());
  assert.equal(quiet.bodies["POST /v1/approvals"], undefined);
});

test("a file or screenshot the PC names is brought here and offered by its saved path; secrets are never asked for", async () => {
  const saveDir = path.join(tmp(), "screenshots");
  const shot = Buffer.from("PNGDATA");
  const pc = fakePc({
    files: { "C:\\Users\\Mikej\\Desktop\\IMPEX\\shot 1.png": shot },
    reply: { text: "Here it is: C:\\Users\\Mikej\\Desktop\\IMPEX\\shot 1.png. Also C:\\Users\\Mikej\\.ssh\\id_rsa.txt and C:\\Users\\Mikej\\Documents\\gone.pdf", status: "done", stopReason: "end", steps: [] },
  });
  const out = text(await pcBridgeTool({ token: "t", fetch: pc.fetch, saveDir }).run({ task: "screenshot" }, ctx()));
  const saved = fs.readdirSync(saveDir);
  assert.equal(saved.length, 1);
  assert.match(saved[0]!, /^pc-[a-z0-9]+-shot_1\.png$/);
  assert.equal(fs.readFileSync(path.join(saveDir, saved[0]!)).toString(), "PNGDATA");
  assert.match(out, new RegExp(`Files from the PC, saved here and sent to Michael[^]*${saveDir.replace(/[\\/.]/g, ".")}`));
  assert.match(out, /Not fetched: gone\.pdf: the PC did not give it \(404\)/);
  assert.equal((pc.bodies["POST /v1/pc/file"] ?? []).length, 2, "the key file was never even asked for");
});

test("a PC that has not been updated gets the plain request it always did", async () => {
  const pc = fakePc({ legacy: true });
  const out = text(await pcBridgeTool({ token: "t", fetch: pc.fetch, control: createPcControl({ dataDir: tmp() }) }).run({ task: "open notepad" }, ctx()));
  assert.match(out, /Done on the old PC\./);
  assert.deepEqual(pc.bodies["POST /v1/messages"]!.map((b) => Object.keys(b as object).sort()), [["interactive", "stream", "text", "via"], ["text"]]);
});

test("E-1690, E-1691: background work and text written after outside text say so on the PC; a PC that cannot be told gets nothing", async () => {
  const control = createPcControl({ dataDir: tmp() });
  const marks = (b: unknown) => { const m = b as { unattended?: boolean; outside?: boolean; said?: string }; return [m.unattended, m.outside, m.said]; };
  let attended = true;
  const pc = fakePc({});
  const tool = pcBridgeTool({ token: "t", fetch: pc.fetch, control, attended: () => attended });
  await tool.run({ task: "open notepad" }, ctx());
  await tool.run({ task: "open notepad" }, { ...(after(true) as object), said: "read that page, then open notepad on my pc" } as never);
  attended = false;
  await tool.run({ task: "open notepad" }, ctx());
  assert.deepEqual(pc.bodies["POST /v1/messages"]!.map(marks), [[undefined, undefined, undefined], [undefined, true, "read that page, then open notepad on my pc"], [true, undefined, undefined]]);
  // An older PC would take the plain request for his own message, so it is not sent one.
  for (const [own, tainted] of [[false, false], [true, true]] as const) {
    attended = own;
    const old = fakePc({ legacy: true });
    const job = pcBridgeTool({ token: "t", fetch: old.fetch, control, attended: () => attended }).run({ task: "open notepad" }, after(tainted));
    await assert.rejects(job, (e: Error) => e instanceof NotAttempted && /needs updating/.test(e.message));
    assert.equal(old.bodies["POST /v1/messages"]!.length, 1);
  }
});

test("a link that drops mid-job is an unknown outcome, never a failure that says nothing happened", async () => {
  const control = createPcControl({ dataDir: tmp() });
  const f = (async () => new Response(new ReadableStream({
    start(c) { c.enqueue(new TextEncoder().encode('{"type":"session","session":"pcs1"}\n')); c.error(new TypeError("terminated")); },
  }), { headers: { "content-type": "application/x-ndjson" } })) as typeof fetch;
  await assert.rejects(pcBridgeTool({ token: "t", fetch: f, control }).run({ task: "x job" }, ctx()), /link to Michael's PC dropped.*UNKNOWN/s);
  assert.equal(control.recent(1)[0]!.outcome, "unknown: link dropped");
});

// ---- the files a PC will give --------------------------------------------------------------------------------------

test("paths in a report: spaces inside, a sentence after, never a key or a credential", () => {
  assert.deepEqual(pcFilesIn("Saved C:\\Users\\Me\\My Docs\\Report final.pdf and then I opened it."), ["C:\\Users\\Me\\My Docs\\Report final.pdf"]);
  assert.deepEqual(pcFilesIn("see C:\\a\\b.png, C:\\a\\c.png; C:\\a\\d.png C:\\a\\e.png", 3), ["C:\\a\\b.png", "C:\\a\\c.png", "C:\\a\\d.png"]);
  assert.deepEqual(pcFilesIn("C:\\Users\\M\\.ssh\\config.txt D:\\x\\passwords.csv C:\\p\\.env.json C:\\impex-core\\data\\vault.json C:\\ok\\fine.txt"), ["C:\\ok\\fine.txt"]);
  assert.ok(forbiddenPcFile("C:\\Users\\M\\OneDrive\\Desktop\\impex-core\\data\\log.jsonl"));
  assert.ok(!forbiddenPcFile("C:\\Users\\M\\OneDrive\\Desktop\\impex-core\\data\\screenshots\\a.png"));
  assert.ok(forbiddenPcFile("C:\\a\\..\\b.png"));
});

test("E-1011: IMPEX's own data folder is forbidden by where it is, not by what its parent is called", async () => {
  // The rule by name (`impex*\\data\\`) missed a data folder moved elsewhere (IMPEX_DATA_DIR, the S-06 "off OneDrive" move).
  const own = ["D:\\Stores\\agent-state"];
  assert.ok(!forbiddenPcFile("D:\\Stores\\agent-state\\tasks.jsonl"), "name rule alone cannot know the folder");
  assert.ok(forbiddenPcFile("D:\\Stores\\agent-state\\tasks.jsonl", own));
  assert.ok(forbiddenPcFile("d:/stores/Agent-State/sub/notes.txt".replace(/\//g, "\\"), own), "case and slash spelling do not matter");
  assert.ok(!forbiddenPcFile("D:\\Stores\\agent-state\\screenshots\\a.png", own), "screenshots stay sendable");
  assert.ok(!forbiddenPcFile("D:\\Stores\\agent-state-old\\a.png", own), "a folder that only starts with the same letters is not inside it");
  assert.ok(!forbiddenPcFile("D:\\Stores\\agent-statement.pdf", own));
  const files = createPhoneFiles({
    ownDirs: own,
    realpath: async (p) => p.includes("shortcut") ? "D:\\Stores\\agent-state\\vault.json" : p,
    stat: async () => ({ isFile: () => true, size: 5 }),
    read: async () => Buffer.from("x"),
  });
  // `.json` is an extension a report's path can carry (`.jsonl` is not matched at all), so this really tests the folder rule.
  assert.equal(files.offer("see D:\\Stores\\agent-state\\tasks.json and D:\\Desk\\shortcut.txt and D:\\Desk\\fine.txt"), 2, "the own-folder file is not offered, the other two are");
  assert.equal((await files.take("D:\\Stores\\agent-state\\tasks.json")).status, 404, "never even offered");
  assert.equal((await files.take("D:\\Desk\\fine.txt")).status, 200);
  assert.equal((await files.take("D:\\Desk\\shortcut.txt")).status, 403, "a link into the data folder is refused");
});

test("E-1013: a data folder reached through a junction is forbidden under both spellings", async () => {
  // `ownDirSpellings` gives the folder as configured and as the disk resolves it (a leftover OneDrive link, a junction).
  const resolved = ownDirSpellings("C:\\Users\\M\\impex\\data", () => "D:\\Stores\\agent-state");
  assert.deepEqual(resolved, ["C:\\Users\\M\\impex\\data", "D:\\Stores\\agent-state"]);
  assert.deepEqual(ownDirSpellings("C:\\x\\data", () => { throw new Error("gone"); }), ["C:\\x\\data"], "an unreadable folder keeps the configured spelling");
  assert.deepEqual(ownDirSpellings("C:\\x\\data", (d) => d), ["C:\\x\\data"], "no duplicate when both are the same");
  assert.ok(forbiddenPcFile("D:\\Stores\\agent-state\\notes.txt", resolved), "the real path is forbidden although the config names the link");
  assert.ok(forbiddenPcFile("C:\\Users\\M\\impex\\data\\notes.txt", resolved));
});

test("the PC gives only a file its report named, only for a while, and never a forbidden or a huge one", async () => {
  let now = 1_000_000;
  const reads: string[] = [];
  const files = createPhoneFiles({
    now: () => now, ttlMs: 60_000,
    realpath: async (p) => p.includes("link") ? "C:\\Users\\M\\.ssh\\id.png" : p,
    stat: async (p) => ({ isFile: () => true, size: p.includes("big") ? 11 * 1024 * 1024 : 5 }),
    read: async (p) => { reads.push(p); return Buffer.from("x"); },
  });
  assert.equal((await files.take("C:\\Users\\M\\Desktop\\a.png")).status, 404, "nobody named it");
  assert.equal(files.offer("It is at C:\\Users\\M\\Desktop\\a.png and C:\\Users\\M\\Desktop\\big.png and C:\\Users\\M\\Desktop\\link.png"), 3);
  assert.equal((await files.take("c:/users/m/desktop/a.png".replace(/\//g, "\\"))).status, 200, "same file, other spelling");
  assert.equal((await files.take("C:\\Users\\M\\Desktop\\big.png")).status, 413);
  assert.equal((await files.take("C:\\Users\\M\\Desktop\\link.png")).status, 403, "a link into a key folder is refused");
  assert.equal((await files.take("C:\\Users\\M\\Desktop\\other.png")).status, 404);
  now += 61_000;
  assert.equal((await files.take("C:\\Users\\M\\Desktop\\a.png")).status, 404, "expired");
  assert.deepEqual(reads, ["c:\\users\\m\\desktop\\a.png"]);
});

// ---- the consent in the governor -----------------------------------------------------------------------------------

test("his consent lets a PC job run without a question only in a task he started and that has read no outside text", async () => {
  const { checkTool } = await import("../../src/governor.ts");
  const control = createPcControl({ dataDir: tmp() });
  let attended = true;
  const tool = pcBridgeTool({ token: "t", control, attended: () => attended });
  assert.equal(tool.risk, "consequential", "the risk is never lowered");
  for (const autonomy of ["ask", "auto", "full"] as const) assert.equal(checkTool(tool, new Set(), { autonomy, input: { task: "x" } }).decision, "allow", autonomy);
  assert.equal(checkTool(tool, new Set(), { autonomy: "ask", tainted: true, input: { task: "x" } }).decision, "ask", "after outside text the usual rules apply");
  attended = false;
  assert.equal(checkTool(tool, new Set(), { autonomy: "ask", input: { task: "x" } }).decision, "ask", "a schedule or goal does not ride his consent");
  assert.equal(checkTool(pcBridgeTool({ token: "t" }), new Set(), { autonomy: "ask", input: { task: "x" } }).decision, "ask", "without the control file nothing changes");
});

test("a job that never reached the PC keeps the real cause in the record, not only 'not reachable' (E-2045)", async () => {
  const control = createPcControl({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), "impex-pc-cause-")) });
  const asked: string[] = [];
  const fails = (e: Error) => pcBridgeTool({ token: "t", control, fetch: (async (url: string) => { asked.push(new URL(url).pathname); throw e; }) as unknown as typeof fetch }).run({ task: "x" }, { signal: new AbortController().signal } as never);
  await assert.rejects(fails(new TypeError("fetch failed", { cause: Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }) })), /not reachable/);
  assert.equal(control.recent(1)[0]!.outcome, "unreachable (ECONNREFUSED)");
  await assert.rejects(fails(new TypeError("fetch failed")), /not reachable/);
  assert.equal(control.recent(1)[0]!.outcome, "unreachable");
  assert.deepEqual(asked, ["/health", "/health"], "no job is sent to a PC that does not answer");
  // The PC is there, takes the job, and the link breaks before its first line: nobody knows what it did.
  const taken = (code: string) => pcBridgeTool({ token: "t", control, fetch: (async (url: string) => {
    if (url.endsWith("/health")) return new Response('{"ok":true}');
    throw new TypeError("fetch failed", { cause: Object.assign(new Error("x"), { code }) });
  }) as unknown as typeof fetch }).run({ task: "x" }, { signal: new AbortController().signal } as never);
  for (const code of ["UND_ERR_HEADERS_TIMEOUT", "UND_ERR_SOCKET", "ECONNRESET"]) {
    await assert.rejects(taken(code), /outcome is UNKNOWN/, code);
    assert.equal(control.recent(1)[0]!.outcome, `unknown: no answer (${code})`);
  }
  await assert.rejects(taken("ECONNREFUSED"), /nothing was done there/);
});

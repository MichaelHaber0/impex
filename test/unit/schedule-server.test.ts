// One schedule on the always-on server (2026-11-26): the server's command, the PC's service with its fallback and
// one-time move, and the Scheduled panel's API.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSchedule, type Job } from "../../src/scheduler/store.ts";
import { handleScheduleCommand, localScheduleService, remoteScheduleService, serviceScheduleTools, Unreachable, type ScheduleCommand, type ScheduleTransport } from "../../src/scheduler/remote.ts";
import { startHttpServer } from "../../src/http/server.ts";
import { testApp } from "./helpers.ts";

const NOW = Date.UTC(2026, 10, 26, 15, 0); // 10:00 in New York
const file = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-sched-")), "schedule.json");
const ctx = () => ({ signal: new AbortController().signal, now: () => NOW, fetch: globalThis.fetch });

/** A server schedule reached through a transport that can be switched off. */
function server() {
  const remote = createSchedule(file(), () => NOW);
  const sent: ScheduleCommand[] = [];
  let up = true;
  const send: ScheduleTransport = async (cmd) => {
    sent.push(cmd);
    if (!up) throw new Unreachable("ssh: connect to host timed out");
    return handleScheduleCommand(remote, JSON.parse(JSON.stringify(cmd)) as ScheduleCommand, () => NOW);
  };
  return { remote, sent, send, down: () => (up = false), upAgain: () => (up = true) };
}

test("the store takes in jobs made elsewhere once, keeping their ids", () => {
  const s = createSchedule(file(), () => NOW);
  const job: Job = { id: "j_abc12345", objective: "Remind Michael: stretch", message: "stretch", repeat: "none", nextRunAt: new Date(NOW + 60_000).toISOString(), createdAt: new Date(NOW).toISOString() };
  assert.deepEqual(s.importJobs([job]), ["j_abc12345"]);
  assert.deepEqual(s.importJobs([job]), ["j_abc12345"]); // sent again: no copy
  assert.equal(s.list().length, 1);
  assert.deepEqual(s.importJobs([{ ...job, id: "bad id" }, { ...job, id: "j_x", nextRunAt: "never" }]), []);
  assert.equal(s.list().length, 1);
});

test("the server's command lists, schedules, cancels and refuses bad requests plainly", async () => {
  const s = createSchedule(file(), () => NOW);
  const add = await handleScheduleCommand(s, { op: "tool", name: "schedule_task", input: { message: "Drink water", in_seconds: 600 } }, () => NOW);
  assert.ok(add.ok);
  assert.match(add.text!, /^Scheduled \[j_\w+\] once at .*: I will send "Drink water"/);
  const id = add.jobs[0]!.id;
  const list = await handleScheduleCommand(s, { op: "list" });
  assert.ok(list.ok && list.jobs.length === 1 && list.jobs[0]!.message === "Drink water");
  const past = await handleScheduleCommand(s, { op: "tool", name: "schedule_task", input: { message: "x", at: "2020-01-01T10:00" } }, () => NOW);
  assert.ok(!past.ok && /in the past/.test(past.error));
  const bad = await handleScheduleCommand(s, { op: "tool", name: "shell", input: {} });
  assert.ok(!bad.ok && /Unknown schedule tool/.test(bad.error));
  const invalid = await handleScheduleCommand(s, { op: "tool", name: "schedule_task", input: { message: "x", in_seconds: 1 } });
  assert.ok(!invalid.ok && /in_seconds/.test(invalid.error));
  const gone = await handleScheduleCommand(s, { op: "tool", name: "cancel_schedule", input: { id } });
  assert.ok(gone.ok && gone.jobs.length === 0);
});

test("on the PC the tools write to the server's schedule, so tasks run while the PC is off", async () => {
  const srv = server();
  const pc = createSchedule(file(), () => NOW);
  const svc = remoteScheduleService({ local: pc, send: srv.send, now: () => NOW });
  const tools = serviceScheduleTools(pc, svc);
  assert.deepEqual(tools.map((t) => t.name), ["schedule_task", "list_schedules", "cancel_schedule", "reschedule_reminder"]);
  const out = String(await tools[0]!.run({ message: "Stretch", in_seconds: 300 }, ctx()));
  assert.match(out, /I will send "Stretch".*runs even while the PC is off/);
  assert.equal(srv.remote.list().length, 1);
  assert.equal(pc.list().length, 0);
  assert.match(String(await tools[1]!.run({}, ctx())), /Stretch/);
  const { jobs, server: state } = await svc.jobs();
  assert.equal(state, "ok");
  assert.deepEqual(jobs.map((j) => [j.message, j.where]), [["Stretch", "server"]]);
  // A refusal from the server is an error, not a reason to keep it on the PC.
  await assert.rejects(() => svc.tool("schedule_task", { message: "x", at: "2020-01-01T10:00" }, ctx()), /in the past/);
  assert.equal(pc.list().length, 0);
  await svc.tool("cancel_schedule", { id: srv.remote.list()[0]!.id }, ctx());
  assert.equal(srv.remote.list().length, 0);
});

test("with the server unreachable the PC keeps the job, then moves it over once, never running it twice", async () => {
  const srv = server();
  const pc = createSchedule(file(), () => NOW);
  let clock = NOW;
  const svc = remoteScheduleService({ local: pc, send: srv.send, now: () => clock, retryMs: 60_000 });
  srv.down();
  const out = await svc.tool("schedule_task", { message: "Call mom", in_seconds: 3600 }, ctx());
  assert.match(out, /could not be reached, so this PC keeps it for now/);
  assert.equal(pc.list().length, 1);
  const seen = await svc.jobs();
  assert.equal(seen.server, "unreachable");
  assert.deepEqual(seen.jobs.map((j) => j.where), ["pc"]);
  assert.equal(await svc.migrate(), 0); // still down: it stays here, and is not retried at once
  const tries = srv.sent.length;
  assert.equal(await svc.migrate(), 0);
  assert.equal(srv.sent.length, tries);
  srv.upAgain();
  clock += 61_000;
  const id = pc.list()[0]!.id;
  assert.equal(await svc.migrate(), 1);
  assert.deepEqual(srv.remote.list().map((j) => j.id), [id]); // same id on the server
  assert.equal(pc.list().length, 0); // and gone from the PC, so only the server runs it
  assert.equal(await svc.migrate(), 0);
  // A job the server already has (an earlier move whose answer was lost) is not copied.
  pc.importJobs(srv.remote.list());
  assert.equal(await svc.migrate(), 1);
  assert.equal(srv.remote.list().length, 1);
});

test("the PC's own self-improvement routine and its workflows stay on the PC", async () => {
  const srv = server();
  const pc = createSchedule(file(), () => NOW);
  pc.add({ objective: "Run self-improvement routine: review lessons and improve your own code", at: NOW + 3_600_000, repeat: "none", cron: "0 2 * * *" });
  const wf = pc.add({ objective: "Daily digest workflow", at: NOW + 3_600_000, repeat: "daily" });
  pc.add({ objective: "Remind Michael: water", message: "water", at: NOW + 60_000, repeat: "none" });
  const svc = remoteScheduleService({ local: pc, send: srv.send, now: () => NOW, keepLocal: (j) => j.id === wf.id });
  assert.equal(await svc.migrate(), 1);
  assert.deepEqual(srv.remote.list().map((j) => j.message), ["water"]);
  assert.equal(pc.list().length, 2);
  // Cancelling one that is still on the PC works there.
  assert.match(await svc.tool("cancel_schedule", { id: wf.id }, ctx()), /Cancelled/);
  assert.equal(pc.list().length, 1);
});

test("the server (or a PC without one) keeps its own schedule", async () => {
  const s = createSchedule(file(), () => NOW);
  const svc = localScheduleService(s);
  assert.equal(svc.remote, false);
  await svc.tool("schedule_task", { message: "hi", in_seconds: 60 }, ctx());
  assert.deepEqual((await svc.jobs()).jobs.map((j) => [j.message, j.where]), [["hi", "server"]]);
  assert.equal(await svc.migrate(), 0);
});

test("the Scheduled panel's API: list with local times, add a reminder or a repeating task, cancel", async (t) => {
  const TOKEN = "t".repeat(32);
  const { app } = testApp({});
  const srv = await startHttpServer(app, { token: TOKEN, port: 0 });
  t.after(() => srv.close());
  const base = `http://127.0.0.1:${srv.port}`;
  const headers = { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" };
  const call = async (p: string, body?: unknown) => {
    const res = await fetch(base + p, { method: body === undefined ? "GET" : "POST", headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: res.status, data: (await res.json()) as any }; // eslint-disable-line @typescript-eslint/no-explicit-any
  };
  assert.equal((await fetch(`${base}/v1/schedules`)).status, 401);
  const before = (await call("/v1/schedules")).data.jobs.length;
  const a = await call("/v1/schedules", { message: "Stretch", in_seconds: 900 });
  assert.equal(a.status, 200);
  assert.match(a.data.text, /I will send "Stretch"/);
  const b = await call("/v1/schedules", { objective: "Brief me on my day", cron: "0 8 * * 1-5" });
  assert.equal(b.status, 200);
  const list = await call("/v1/schedules");
  assert.equal(list.status, 200);
  assert.equal(list.data.remote, false);
  const mine = list.data.jobs.slice(-2 - before).filter((j: { text: string }) => ["Stretch", "Brief me on my day"].includes(j.text));
  const stretch = mine.find((j: { text: string }) => j.text === "Stretch");
  const brief = mine.find((j: { text: string }) => j.text === "Brief me on my day");
  assert.equal(stretch.kind, "reminder");
  assert.equal(stretch.repeat, "once");
  assert.match(stretch.nextLocal, /\d{1,2}:\d{2}/);
  assert.equal(brief.kind, "task");
  assert.equal(brief.cron, "0 8 * * 1-5");
  assert.match(brief.repeat, /weekday|Monday|1-5|8:00/i);
  assert.equal((await call("/v1/schedules", { message: "x", at: "2020-01-01T10:00" })).status, 400);
  assert.equal((await call("/v1/schedules", { message: "x", trigger: {} })).status, 400); // only the panel's fields
  assert.equal((await call("/v1/schedules/cancel", { id: stretch.id })).status, 200);
  assert.equal((await call("/v1/schedules/cancel", { id: stretch.id })).status, 400); // already gone
  assert.equal((await call("/v1/schedules")).data.jobs.some((j: { id: string }) => j.id === stretch.id), false);
  app.close();
});

test("B-05: a schedule_task the server saved but answered too late is not created twice", async () => {
  const remote = createSchedule(file(), () => NOW);
  const pc = createSchedule(file(), () => NOW);
  let slow = true;
  const sent: ScheduleCommand[] = [];
  // The server runs the command, but its answer never arrives (the SSH timeout fired).
  const send: ScheduleTransport = async (cmd) => {
    sent.push(cmd);
    const r = await handleScheduleCommand(remote, JSON.parse(JSON.stringify(cmd)) as ScheduleCommand, () => NOW);
    if (slow) throw new Unreachable("The server took too long to answer.");
    return r;
  };
  const svc = remoteScheduleService({ local: pc, send, now: () => NOW });
  const out = await svc.tool("schedule_task", { message: "Call mom", in_seconds: 3600 }, ctx());
  assert.match(out, /could not be reached/);
  assert.equal(remote.list().length, 1);
  assert.equal(pc.list().length, 1);
  assert.equal(pc.list()[0]!.id, remote.list()[0]!.id); // the PC minted the id and both sides used it
  assert.equal((sent[0] as { id?: string }).id, pc.list()[0]!.id);
  slow = false;
  assert.equal(await svc.migrate(), 1);
  assert.equal(remote.list().length, 1); // moved, found already there: still one
  assert.equal(pc.list().length, 0);
});

test("B-05: the same minted id sent twice makes one job; a bad id is refused", async () => {
  const s = createSchedule(file(), () => NOW);
  const cmd: ScheduleCommand = { op: "tool", name: "schedule_task", input: { message: "Stretch", in_seconds: 600 }, id: "j_minted01" };
  assert.ok((await handleScheduleCommand(s, cmd, () => NOW)).ok);
  assert.ok((await handleScheduleCommand(s, cmd, () => NOW)).ok);
  assert.deepEqual(s.list().map((j) => j.id), ["j_minted01"]);
  const bad = await handleScheduleCommand(s, { ...cmd, id: "../etc" }, () => NOW);
  assert.ok(!bad.ok);
});

test("E-1696: a job written after outside text is kept on the server with its mark and his own words", async () => {
  const srv = server(), pc = createSchedule(file(), () => NOW);
  let at = NOW;
  const service = remoteScheduleService({ local: pc, send: srv.send, now: () => at });
  const after = { ...ctx(), tainted: true, said: "read their news and look again every day" };
  const daily = { objective: "Read the shop's news and tell Michael what is new", cron: "0 9 * * *" };
  assert.match(await service.tool("schedule_task", daily, after), /^Scheduled .*Kept on the IMPEX server/s);
  assert.deepEqual(srv.remote.list().map((j) => [j.objective, j.outside, j.said]), [[daily.objective, true, after.said]]);
  assert.match(await service.tool("schedule_task", daily, after), /^Already scheduled/);
  srv.down();
  assert.match(await service.tool("schedule_task", { ...daily, objective: "Count the reviews of the shop" }, after), /this PC keeps it for now/);
  srv.upAgain();
  at += 600_000;
  await service.migrate();
  assert.deepEqual([pc.list().length, srv.remote.list().map((j) => j.outside)], [0, [true, true]]);
});

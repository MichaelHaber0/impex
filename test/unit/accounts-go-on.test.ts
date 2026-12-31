// A job that stopped because a service ended the sign-in goes on by itself once he has signed in again (ADR-0514, part 3).
// Fakes stand for the conversation store, the model run and the notifier; the file on disk and the deciding code are real.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createGoOn, WAIT_MS, type GoOnDeps } from "../../src/accounts/go-on.ts";
import type { StepRecord, TaskRecord } from "../../src/brain/agent.ts";
import type { ChatMessage } from "../../src/models/types.ts";

const T0 = Date.parse("2026-12-31T10:00:00Z");
const iso = (ms: number) => new Date(ms).toISOString();
const step = (o: Partial<StepRecord>): StepRecord => ({ tool: "youtube_mine", input: {}, ok: false, output: "", latencyMs: 5, ...o });
const record = (o: Partial<TaskRecord> = {}): TaskRecord => ({
  id: "t1", sessionId: "s1", objective: "add the three videos to my playlist Cooking", status: "failed", startedAt: iso(T0), endedAt: iso(T0 + 60_000),
  modelCalls: 2, tokens: { input: 1, output: 1 }, costUsd: 0, steps: [step({ output: "Google no longer accepts this sign-in (invalid_grant). connect_service {\"name\":\"google\"} gives him the link." })], ...o,
} as TaskRecord);

function world(more: Partial<GoOnDeps> = {}, file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-goon-")), "accounts-waiting.json")) {
  const w = {
    file, clock: T0 + 61_000, ended: { google: iso(T0 + 30_000) } as Record<string, string | undefined>, told: [] as string[], runs: [] as string[], asked: [] as string[],
    messages: [{ role: "user", text: "add the three videos to my playlist Cooking", at: iso(T0) }] as ChatMessage[], halted: undefined as string | undefined,
    reply: async (): Promise<{ text: string }> => ({ text: "Added all three to Cooking." }),
  };
  const goOn = createGoOn({
    file, now: () => w.clock, signal: new AbortController().signal, endedAt: (id) => w.ended[id], title: (id) => (id === "google" ? "Google Account" : id),
    load: (id) => (id === "s1" ? { id, messages: w.messages } : undefined),
    carryOn: async (session, o) => { w.runs.push(session.id); await o.approve({ tool: "youtube_playlist_change" } as never); return w.reply(); },
    ask: async (_req, context) => { w.asked.push(context); return true; },
    tell: async (text, title) => void w.told.push(`${title} | ${text}`), halted: () => w.halted, ...more,
  });
  return { ...w, w, goOn };
}

test("only a job that a step record and the account's state both say stopped at an ended sign-in waits", () => {
  const { goOn, w } = world();
  assert.equal(goOn.taskEnded(record({ steps: [...record().steps, step({ ok: true, output: "Mike's kitchen" })] }), ["google"]), undefined, "the same tool worked later in the job");
  assert.equal(goOn.taskEnded(record({ steps: [step({ output: "HTTP 500 from the service" })] }), ["google"]), undefined, "another failure");
  assert.equal(goOn.taskEnded(record({ steps: [step({ ok: true, output: "the page says invalid_grant" })] }), ["google"]), undefined, "words in a result that worked");
  assert.equal(goOn.taskEnded(record({ sessionId: "sub-1" }), ["google"]), undefined, "part of another job");
  w.ended.google = iso(T0 - 3_600_000);
  assert.equal(goOn.taskEnded(record(), ["google"]), undefined, "the sign-in ended long before this job");
  w.ended.google = undefined;
  assert.equal(goOn.taskEnded(record(), ["google"]), undefined, "the account is fine: the words alone decide nothing");
  w.ended.google = iso(T0 + 30_000);
  // A read that failed and was reported honestly counts as done (ADR-0094): he still waits for its answer.
  assert.deepEqual(goOn.taskEnded(record({ status: "done" }), ["github", "google"]), { account: "google", sessionId: "s1", objective: "add the three videos to my playlist Cooking", at: iso(T0 + 61_000), tries: 0 });
  if (process.platform !== "win32") assert.equal(fs.statSync(w.file).mode & 0o077, 0, "his words in the file are his alone"); // Windows has no such bits
});

test("after he signed in again the job goes on once in its own conversation, and he is told with the result", async () => {
  const { goOn, w } = world();
  goOn.taskEnded(record(), ["google"]);
  assert.equal(goOn.signedIn("github"), 0, "another account's sign-in starts nothing");
  w.messages[0]!.at = iso(w.clock + 40); // the orchestrator stamps the stopped turn's messages a moment after the task record
  w.clock += 600_000;
  assert.equal(goOn.signedIn("google"), 1);
  assert.equal(goOn.signedIn("google"), 0, "not twice while it runs");
  assert.deepEqual(w.runs, [], "not in the same moment: the tools of the new sign-in are made right after it");
  await goOn.idle();
  assert.deepEqual(w.runs, ["s1"]);
  assert.match(w.told[0]!, /^IMPEX: went on after the sign-in \| Google Account is signed in again, so I went on with "add the three videos to my playlist Cooking":\n\nAdded all three to Cooking\.$/);
  assert.match(w.asked[0]!, /after the sign-in/); // a change that needs his yes is asked of him, with what it belongs to
  assert.deepEqual(goOn.waiting(), []);
  assert.equal(goOn.signedIn("google"), 0, "it is over");
});

test("a restart in between loses nothing: the job is on disk", async () => {
  const a = world();
  a.goOn.taskEnded(record(), ["google"]);
  const b = world({}, a.file);
  assert.equal(b.goOn.waiting().length, 1);
  assert.equal(b.goOn.signedIn("google"), 1);
  await b.goOn.idle();
  assert.deepEqual(b.runs, ["s1"]);
});

test("it does not go on by itself when he wrote there since, after hours, or while the emergency stop is on", async () => {
  const wrote = world();
  wrote.goOn.taskEnded(record(), ["google"]);
  wrote.w.messages.push({ role: "user", text: "never mind, I did it by hand", at: iso(wrote.w.clock + 60_000) });
  wrote.goOn.signedIn("google");
  await wrote.goOn.idle();
  assert.deepEqual([wrote.runs, wrote.told, wrote.goOn.waiting()], [[], [], []]);

  const stopped = world({ runner: (_id, work) => work(AbortSignal.abort()) }); // his Stop of that conversation, while the job waited behind another there
  stopped.goOn.taskEnded(record(), ["google"]);
  stopped.goOn.signedIn("google");
  await stopped.goOn.idle();
  assert.deepEqual([stopped.runs, stopped.told, stopped.goOn.waiting()], [[], [], []]);

  const added = world();
  added.w.messages.push({ role: "user", text: "and make it public please", at: iso(T0 + 20_000) }); // while the job ran, so it is part of it
  added.goOn.taskEnded(record(), ["google"]);
  added.goOn.signedIn("google");
  await added.goOn.idle();
  assert.deepEqual(added.runs, ["s1"]);

  const late = world();
  late.goOn.taskEnded(record(), ["google"]);
  late.w.clock += WAIT_MS;
  late.goOn.signedIn("google");
  await late.goOn.idle();
  assert.deepEqual(late.runs, []);
  assert.match(late.told[0]!, /stopped for it hours ago, so I did not go on by myself.*Say "continue" there/);

  const stop = world();
  stop.goOn.taskEnded(record(), ["google"]);
  stop.w.halted = "The emergency stop is on.";
  stop.goOn.signedIn("google");
  await stop.goOn.idle();
  assert.deepEqual(stop.runs, []);
  assert.match(stop.told[0]!, /the emergency stop is on, so it waits/);
});

test("a job that stops at the same sign-in again is carried on twice at most, and a failure of the run is said plainly", async () => {
  const { goOn, w } = world();
  goOn.taskEnded(record(), ["google"]);
  // The new sign-in is refused again while the job runs: the run ends as a new unfinished task at the same sign-in.
  w.reply = async () => { w.clock += 5000; w.ended.google = iso(w.clock); goOn.taskEnded(record({ id: "t2", startedAt: iso(w.clock - 4000), endedAt: iso(w.clock) }), ["google"]); return { text: "Google refused again." }; };
  goOn.signedIn("google"); await goOn.idle();
  assert.equal(goOn.waiting()[0]?.tries, 1, "it waits again");
  goOn.signedIn("google"); await goOn.idle();
  assert.deepEqual(goOn.waiting(), [], "not a third time");
  assert.equal(w.runs.length, 2);

  const broken = world();
  broken.goOn.taskEnded(record(), ["google"]);
  broken.w.reply = async () => { throw new Error("no model answered"); };
  broken.goOn.signedIn("google"); await broken.goOn.idle();
  assert.match(broken.told[0]!, /could not go on with .* by myself\. What was done stays done\. Say "continue" there to try again\./);
  assert.deepEqual(broken.goOn.waiting(), []);
});

// ---------- the whole app: the real registry, tools, agent loop and conversation store; Google and the model are pretend ----------
import { GMAIL_SCOPE } from "../../src/email/gmail.ts";
import { testApp } from "./helpers.ts";

test("in the app: a YouTube job stops when Google ends the sign-in, waits, and goes on by itself when the account works again", async (t) => {
  let ended = true;
  const asked: string[] = [];
  const google = (async (url: string | URL) => {
    const u = String(url);
    asked.push(u.split("?")[0]!);
    if (u.startsWith("https://oauth2.googleapis.com/token")) return ended ? Response.json({ error: "invalid_grant", error_description: "Token has been expired or revoked." }, { status: 400 }) : Response.json({ access_token: "ya29.back", expires_in: 3600 });
    if (u.startsWith("https://www.googleapis.com/youtube/v3/channels")) return Response.json({ items: [{ id: "UC1", snippet: { title: "Mike's kitchen" }, statistics: { subscriberCount: "12", videoCount: "3" } }] });
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  const call = (id: string) => ({ reply: "", toolCalls: [{ id, name: "youtube_mine", input: { what: "channel" } }], stopReason: "tool_use" as const });
  const script = () => [call("c1"), { reply: "Google ended the sign-in. Please sign in again." }, call("c2"), { reply: "Your channel is Mike's kitchen." }, { reply: "spare" }, { reply: "spare" }];
  const x = testApp({ gemini: script(), groq: script() }, { IMPEX_AUTONOMY: "auto" }, { fetch: google }); // whichever is asked: his account's data goes only to a provider that keeps it private
  t.after(() => x.app.close());
  x.app.vault.create("a long vault passphrase");
  x.app.vault.put("account.google", JSON.stringify({ clientId: "web.apps.googleusercontent.com", clientSecret: "GOCSPX-GOON-SECRET", refreshToken: "1//GOON-REFRESH", scope: `${GMAIL_SCOPE} https://www.googleapis.com/auth/youtube.readonly`, address: "mike@example.com" }));
  await x.app.activateVaultKeys(); // the tools of the sign-in in the vault come up, as after an unlock
  const session = x.app.orchestrator.createSession();
  const first = await x.app.orchestrator.handle(session, "load the youtube tools and tell me the name of my YouTube channel", {});
  const waiting = JSON.parse(fs.readFileSync(path.join(x.dataDir, "accounts-waiting.json"), "utf8")) as { jobs: Array<{ account: string; sessionId: string }> };
  assert.deepEqual(waiting.jobs.map((j) => [j.account, j.sessionId]), [["google", session.id]], `the job waits for Google (it answered: ${first.text})`);
  assert.equal(x.app.accounts.list().find((a) => a.id === "google")?.status, "needs_sign_in");
  // He signs in again on Google's page; the first request that works says so.
  ended = false;
  x.app.accounts.worked("google");
  for (let i = 0; i < 1200 && !x.app.inbox.after(0).some((n) => /went on with/.test(n.text)); i++) await new Promise((r) => setTimeout(r, 25));
  const note = x.app.inbox.after(0).find((n) => /went on with/.test(n.text));
  assert.ok(note, `he is told: ${JSON.stringify(x.app.inbox.after(0).map((n) => n.text))}`);
  assert.match(note!.text, /Google Account is signed in again, so I went on with "load the youtube tools and tell me the name of my YouTube channel"/);
  assert.match(note!.text, /Mike's kitchen/);
  assert.ok(asked.some((u) => u.includes("/youtube/v3/channels")), "YouTube itself was asked after the sign-in");
  assert.deepEqual((JSON.parse(fs.readFileSync(path.join(x.dataDir, "accounts-waiting.json"), "utf8")) as { jobs: unknown[] }).jobs, []);
  const all = fs.readFileSync(path.join(x.dataDir, "accounts-waiting.json"), "utf8") + JSON.stringify(x.app.inbox.after(0));
  assert.doesNotMatch(all, /GOCSPX|GOON-REFRESH|ya29/);
});

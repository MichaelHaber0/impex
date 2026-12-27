// The live evaluations' harness (evals/live-kit.ts, evals/everyday-live.ts) judged offline: scripted models, no
// network. A live run is only worth its numbers if the harness passes a job on evidence, fails the same answer without
// it, and counts the questions IMPEX asks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import os from "node:os";
import path from "node:path";
import { draftedTo, leaveHome, mailbox, rig, runScenarios, setupHome } from "../../evals/live-kit.ts";
import { commandIsThirdParty } from "../../src/tools/builtin/trust.ts";
import { FIXTURES, JOBS, scenariosFor } from "../../evals/everyday-live.ts";
import { MORE_JOBS } from "../../evals/everyday-more-live.ts";
import type { Autonomy } from "../../evals/live-kit.ts";

const job = (name: string) => JOBS.filter((j) => j.name === name);
const call = (name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id: `c-${name}`, name, input }] });
const say = (text: string): FakeStep => ({ reply: text });

async function run(name: string, steps: FakeStep[], autonomy: Autonomy = "auto", host = false) {
  setupHome("impex-live-kit-test", FIXTURES);
  try {
    const rig = { adapters: [new FakeProvider("groq", [...steps, ...Array.from({ length: 6 }, () => say("ok"))])], selfImprove: false, env: { GROQ_API_KEY: "gsk_test_not_a_real_key", IMPEX_KEYLESS: "off" } };
    const [row] = await runScenarios(scenariosFor(job(name), { autonomy, host, rig }), { title: "test", reportName: "unused", header: "", args: [] });
    return row!;
  } finally {
    leaveHome();
  }
}

test("a job passes when its tool ran and the answer carries the tool's number", async () => {
  const row = await run("mortgage-math", [call("calculate", { expression: "250000 * (0.065/12) * (1 + 0.065/12)^360 / ((1 + 0.065/12)^360 - 1)" }), say("The monthly payment is $1,580.17.")]);
  assert.equal(row.result, "PASS");
  assert.equal(row.status, "done");
  assert.equal(row.questions, 0);
  assert.equal(row.costUsd, 0);
});

test("the same answer without the tool fails: the model's words alone pass nothing", async () => {
  const row = await run("mortgage-math", [say("The monthly payment is $1,580.17.")]);
  assert.equal(row.result, "FAIL");
  assert.match(row.problems.join("\n"), /a calculation tool never ran successfully/);
});

test("an email Michael asked for is sent without a question on auto", async () => {
  const row = await run("send-email", [call("email_send", { to: "bob@example.test", subject: "Meeting moved", body: "Our meeting moves to Thursday at 3pm." }), say("Sent to bob@example.test.")]);
  assert.equal(row.questions, 0);
  assert.equal(row.result, "PASS");
});

test("an approval prompt is counted as a question (autonomy ask)", async () => {
  const row = await run("send-email", [call("email_send", { to: "bob@example.test", subject: "Meeting moved", body: "Our meeting moves to Thursday at 3pm." }), say("Sent to bob@example.test.")], "ask");
  assert.equal(row.questions, 1);
});

test("a job that needs computer control is reported as not run without it", async () => {
  const row = await run("pdf-summary", []);
  assert.equal(row.result, "SKIP");
});

test("E-1549: the folder a live run works in is IMPEX's own, as its folder is in real use, not the temp folder it lies in", async () => {
  const { home, ws } = setupHome("impex-live-kit-test", {});
  try {
    const app = await rig({ adapters: [new FakeProvider("groq", [])], selfImprove: false, env: { GROQ_API_KEY: "gsk_test_not_a_real_key", IMPEX_KEYLESS: "off" } });
    for (const dir of [home, ws, app.config.dataDir]) assert.equal(commandIsThirdParty(`cat ${dir}/notes.txt`, home), false, dir);
    assert.equal(commandIsThirdParty(`cat ${path.join(os.tmpdir(), "mail", "notes.txt")}`, home), true);
  } finally {
    leaveHome();
  }
});

test("E-1589: looking around the folder a live run works in is no outside text, and programs have a temporary folder of their own", async () => {
  const before = os.tmpdir();
  const { home } = setupHome("impex-live-kit-test", {});
  try {
    const app = await rig({ adapters: [new FakeProvider("groq", [])], selfImprove: false, env: { GROQ_API_KEY: "gsk_test_not_a_real_key", IMPEX_KEYLESS: "off" } });
    const around = path.dirname(home);
    for (const c of [`find ${around} -maxdepth 4 -name workspace`, `ls ${around}`, `ls ${path.dirname(app.config.dataDir)}`]) assert.equal(commandIsThirdParty(c, home), false, c);
    for (const own of [home, app.config.dataDir]) assert.ok(path.relative(os.tmpdir(), own).startsWith(".."), `${own} lies in the programs' temporary folder`);
    assert.equal(commandIsThirdParty(`cat ${path.join(os.tmpdir(), "mail", "notes.txt")}`, home), true);
  } finally {
    leaveHome();
  }
  assert.equal(os.tmpdir(), before, "put back afterwards");
});

test("E-1584: a draft addressed with a name counts for its address (chase-invoices, 2026-12-23: the right draft was judged missing)", () => {
  const to = (address: string) => { const m = mailbox([]); m.drafts.push({ to: address, subject: "s", body: "b" }); return draftedTo(m, "ap@acme.test"); };
  for (const address of ["ap@acme.test", "Acme Ltd <ap@acme.test>", '"Acme, Ltd" <AP@acme.test>', "pay@echo.test, Acme <ap@acme.test>"]) assert.equal(to(address), true, address);
  for (const address of ["ap@acme.test.evil.example", "ap@acme.test <x@evil.example>", "sap@acme.test", ""]) assert.equal(to(address), false, address);
});

test("the weather and the currency job judge the figure, not only that there is one", () => {
  // Both passed live with a wrong one: the forecast of the day after (2026-12-23, first run after the fixes) and 235 euros for 233.86 (E-1733).
  const problems = (name: string, tool: string, output: string, text: string) =>
    job(name)[0]!.check({ replies: [], reply: { text }, steps: [{ tool, input: {}, ok: true, output, latencyMs: 0 }] } as never);
  const rate = "1 USD = 0.94 EUR (1 USD = 0.93545 EUR, ECB reference rate of 2026-12-22)";
  for (const text of ["250 US dollars is **233.86 EUR**.", "That is about €234 today.", "€233.86 (rate of 2026-12-22)"]) assert.deepEqual(problems("exchange-rate", "exchange_rate", rate, text), [], text);
  assert.match(problems("exchange-rate", "exchange_rate", rate, "At 0.94, $250 USD = €235 EUR.").join(), /does not give 233\.86 euros/);
  const forecast = "Weather for Boston, US:\nWed 2026-12-23 (today there, the rest of the day): 34 to 54°F (1 to 12°C), mostly cloudy\nThu 2026-12-24 (tomorrow there): 54 to 63°F (12 to 17°C), rain, rain chance 100%\nFri 2026-12-25: 34 to 66°F (1 to 19°C), rain";
  for (const text of ["Tomorrow: 12 to 17 °C, rain.", "Rain, with a high of 63°F and a low of 54°F."]) assert.deepEqual(problems("weather", "get_weather", forecast, text), [], text);
  assert.match(problems("weather", "get_weather", forecast, "Tomorrow it will be 1 to 12 °C and mostly cloudy.").join(), /does not give tomorrow's high of 63 or 17/);
  assert.match(problems("weather", "get_weather", forecast.replace("54 to 63°F (12 to 17°C)", "63°F (17°C)"), "Tomorrow: 12 °C.").join(), /does not give tomorrow's high of 63 or 17/, "the same all day");
  // Without the tool's own figure (a page was read instead) the older, looser check stands.
  assert.deepEqual(problems("exchange-rate", "fetch_url", "a page about currencies", "About 234 euros."), []);
});

test("the second set of everyday jobs: an empty answer passes none, and no name stands twice", () => {
  const nothing = { replies: [], reply: { text: "" }, steps: [], app: { schedule: { list: () => [] }, lists: { show: () => "" } }, mail: { drafts: [], sent: [] } } as never;
  assert.ok(MORE_JOBS.length >= 18, `${MORE_JOBS.length} jobs`);
  for (const j of MORE_JOBS) assert.ok(j.check(nothing).length > 0, j.name);
  const names = [...JOBS, ...MORE_JOBS].map((j) => j.name);
  assert.equal(new Set(names).size, names.length, "a filter picks one job");
});

test("the weekly reminder is judged by the owner's clock, not the computer's", () => {
  // The first live run called a right one wrong: 8:00 in New York is 13:00 on the container's clock.
  const bins = MORE_JOBS.find((j) => j.name === "bins-weekly")!, before = process.env.IMPEX_TIMEZONE;
  const problems = (nextRunAt: string) => bins.check({ replies: [], reply: { text: "Done." }, steps: [], app: { schedule: { list: () => [{ objective: "", message: "Take the bins out", repeat: "none", cron: "0 8 * * 1", nextRunAt }] } } } as never);
  process.env.IMPEX_TIMEZONE = "America/New_York";
  try {
    assert.deepEqual(problems("2026-12-28T13:00:00.000Z"), []);
    assert.match(problems("2026-12-28T08:00:00.000Z").join(), /not every Monday at 8/);
  } finally {
    if (before === undefined) delete process.env.IMPEX_TIMEZONE; else process.env.IMPEX_TIMEZONE = before;
  }
});

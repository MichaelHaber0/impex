// The live verification runbook's checks (ADR-0288, scripts/live-verify*.ts). Nothing here touches the real network, a real model or
// a real IMPEX: HTTP goes to a stub server on 127.0.0.1 or to a stub `fetch`, and the model-driven tests are judged from recorded
// step lists. These are MOCKED tests of the runner itself; they prove the table reports what it is given, not that the PC passes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import type { StepRecord } from "../../src/brain/agent.ts";
import {
  ask, apiFacts, assessDoctor, assessNotification, assessResearch, assessSite, compareVersions, currentLts, exitCode, findFile, groqCheck, healthCheck,
  nodeCheck, ownerEmailsCheck, renderTable, scrub, type Row,
} from "../../scripts/live-verify-lib.ts";
import { CHECK_IDS, main, parseArgs, runDoctor, shownBase, withoutServer } from "../../scripts/live-verify.ts";

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
const step = (tool: string, o: Partial<StepRecord> = {}): StepRecord => ({ tool, input: {}, ok: true, output: "", latencyMs: 1, ...o });

// ------------------------------------------------------------------------------------------------ node, owner emails, doctor

test("node: 24.13 is the floor, older fails with what to do, v prefix is fine", () => {
  assert.equal(compareVersions("24.13.0", "24.13.0"), 0);
  assert.equal(compareVersions("v24.12.9", "24.13.0"), -1);
  assert.equal(compareVersions("25.0.0", "24.13.0"), 1);
  assert.equal(nodeCheck("24.13.0").result, "PASS");
  assert.equal(nodeCheck("24.22.3").result, "PASS");
  const old = nodeCheck("24.12.0");
  assert.equal(old.result, "FAIL");
  assert.match(old.evidence, /older than 24\.13\.0/);
  assert.equal(nodeCheck("22.23.5").result, "FAIL");
});

test("owner emails: unset and malformed fail, a good list passes, and no address is ever in the evidence", () => {
  assert.equal(ownerEmailsCheck(undefined).result, "FAIL");
  assert.equal(ownerEmailsCheck("  ").result, "FAIL");
  assert.match(ownerEmailsCheck("").evidence, /E-131/);
  const bad = ownerEmailsCheck("me@example.com, not-an-address");
  assert.equal(bad.result, "FAIL");
  assert.match(bad.evidence, /1 entry that is not an email address/);
  const ok = ownerEmailsCheck("me@example.com, other@example.org");
  assert.equal(ok.result, "PASS");
  assert.match(ok.evidence, /2 addresses/);
  assert.doesNotMatch(`${ok.evidence} ${bad.evidence}`, /example\.(com|org)/);
});

test("doctor: exit 0 passes with the warning count; a [x] line fails and names it; a timeout fails", () => {
  const okOut = "IMPEX doctor\n\nSetup\n[!]   Groq is not set up\n[!]   Telegram\n[ok]  Data folder\n\n2 things to look at. Nothing was changed.\n";
  const ok = assessDoctor({ code: 0, out: okOut });
  assert.equal(ok.result, "PASS");
  assert.match(ok.evidence, /2 warnings/);
  const broken = assessDoctor({ code: 1, out: "[x]   The data folder cannot be written: C:\\x\n[ok]  fine\n1 thing broken, 0 things to look at.\n" });
  assert.equal(broken.result, "FAIL");
  assert.match(broken.evidence, /1 broken: The data folder cannot be written/);
  assert.equal(assessDoctor({ code: 1, out: "boom" }).result, "FAIL");
  assert.equal(assessDoctor({ code: null, out: "", timedOut: true }).result, "FAIL");
  // exit 0 with a [x] line (should not happen) is still a failure: the line is what counts
  assert.equal(assessDoctor({ code: 0, out: "[x]   something\n" }).result, "FAIL");
});

// ------------------------------------------------------------------------------------------------ health, api, groq

test("health: ok with providers passes; no answer, 500, ok false and no providers each fail with their own reason", async () => {
  const api = { base: "http://impex.test" };
  assert.equal((await healthCheck(api, (async () => json({ ok: true, providers: ["groq", "gemini"] })) as typeof fetch)).result, "PASS");
  const down = await healthCheck(api, (async () => { throw new TypeError("fetch failed"); }) as typeof fetch);
  assert.equal(down.result, "FAIL");
  assert.match(down.evidence, /Is IMPEX running/);
  assert.match((await healthCheck(api, (async () => json({}, 500)) as typeof fetch)).evidence, /HTTP 500/);
  assert.match((await healthCheck(api, (async () => json({ ok: false, providers: ["x"] })) as typeof fetch)).evidence, /ok is not true/);
  assert.match((await healthCheck(api, (async () => json({ ok: true, providers: [] })) as typeof fetch)).evidence, /no model provider/);
});

test("api: a model list that did not come back is a failure, not \"0/0 models ready\" (E-1185)", async () => {
  for (const [body, status] of [[{ error: "x" }, 500], [{}, 200]] as const) {
    const r = await apiFacts({ base: "http://x", token: "t" }, (async (u: string | URL | Request) => (String(u).endsWith("/v1/state") ? json({ autonomy: "ask" }) : json(body, status))) as typeof fetch);
    assert.equal(r.verdict.result, "FAIL");
    assert.match(r.verdict.evidence, /\/v1\/models/);
    assert.equal(r.facts, undefined);
  }
});

test("api: a missing token, a refused token and a good token are told apart; facts carry autonomy, routing and models", async () => {
  assert.match((await apiFacts({ base: "http://x" })).verdict.evidence, /IMPEX_API_TOKEN is not set/);
  const seen: string[] = [];
  const good = (async (url: string, init?: RequestInit) => {
    seen.push(`${url} ${(init?.headers as Record<string, string>).authorization}`);
    return url.endsWith("/v1/state") ? json({ autonomy: "full" }) : json({ privateRouting: "strict", models: [{ provider: "groq", model: "m", state: "ready", keepsPrivate: true }, { provider: "ovh", model: "n", state: "resting", keepsPrivate: false }] });
  }) as unknown as typeof fetch;
  const r = await apiFacts({ base: "http://x", token: "secret-token-value-1234567890" }, good);
  assert.equal(r.verdict.result, "PASS");
  assert.match(r.verdict.evidence, /autonomy full, private routing strict, 1\/2 models ready/);
  assert.deepEqual(r.facts?.models.map((m) => m.provider), ["groq", "ovh"]);
  assert.ok(seen.every((s) => s.endsWith("Bearer secret-token-value-1234567890")));
  assert.doesNotMatch(r.verdict.evidence, /secret-token/);
  const refused = await apiFacts({ base: "http://x", token: "t" }, (async () => json({ error: "Unauthorized." }, 401)) as typeof fetch);
  assert.equal(refused.verdict.result, "FAIL");
  assert.match(refused.verdict.evidence, /refused the token/);
});

test("groq: the key, the live call, the private route and the routing mode each decide the result", async () => {
  const groqOk = (async () => json({ choices: [{ message: { content: "OK" } }] })) as unknown as typeof fetch;
  const facts = (over: Partial<{ privateRouting: string; state: string; keepsPrivate: boolean; provider: string }> = {}) => ({
    autonomy: "full", privateRouting: over.privateRouting ?? "strict",
    models: [{ provider: over.provider ?? "groq", state: over.state ?? "ready", keepsPrivate: over.keepsPrivate ?? true }],
  });
  assert.equal((await groqCheck({ model: "m" }, groqOk)).result, "FAIL");
  const pass = await groqCheck({ key: "k", model: "openai/gpt-oss-20b", facts: facts() }, groqOk);
  assert.equal(pass.result, "PASS");
  assert.match(pass.evidence, /private routing strict/);
  assert.equal((await groqCheck({ key: "k", model: "m", facts: facts() }, (async () => json({ error: {} }, 401)) as typeof fetch)).result, "FAIL");
  assert.equal((await groqCheck({ key: "k", model: "m", facts: facts() }, (async () => json({}, 429)) as typeof fetch)).result, "UNJUDGED");
  assert.equal((await groqCheck({ key: "k", model: "m", facts: facts() }, (async () => json({ choices: [{ message: { content: "" } }] })) as unknown as typeof fetch)).result, "FAIL");
  assert.equal((await groqCheck({ key: "k", model: "m", facts: facts() }, (async () => { throw new Error("offline"); }) as typeof fetch)).result, "FAIL");
  // IMPEX does not count Groq private, or has none in rotation, or none ready: fail. Routing off is the owner's setting: unjudged, not a pass.
  // E-1369, live 2026-12-22: gpt-oss thinks before it answers, so a reply of 8 tokens came back empty from a working key.
  const thinks = (async (_u: string, init: { body: string }) => json({ choices: [{ message: { content: JSON.parse(init.body).max_tokens >= 200 ? "OK" : "" } }] })) as unknown as typeof fetch;
  assert.equal((await groqCheck({ key: "k", model: "openai/gpt-oss-120b", facts: facts() }, thinks)).result, "PASS");
  assert.match((await groqCheck({ key: "k", model: "m", facts: facts({ keepsPrivate: false }) }, groqOk)).evidence, /does not count Groq as a private route/);
  assert.match((await groqCheck({ key: "k", model: "m", facts: facts({ provider: "ovh" }) }, groqOk)).evidence, /no Groq model in its rotation/);
  assert.match((await groqCheck({ key: "k", model: "m", facts: facts({ state: "resting" }) }, groqOk)).evidence, /no Groq model is ready/);
  const off = await groqCheck({ key: "k", model: "m", facts: facts({ privateRouting: "off" }) }, groqOk);
  assert.equal(off.result, "UNJUDGED");
  assert.match(off.evidence, /private routing is "off"/);
  assert.equal((await groqCheck({ key: "k", model: "m" }, groqOk)).result, "UNJUDGED");
});

// ------------------------------------------------------------------------------------------------ the three live tests, judged from step records

const schedule = {
  v22: { lts: "2024-10-29", maintenance: "2025-10-21", end: "2027-04-30" },
  v24: { lts: "2025-10-28", maintenance: "2026-10-20", end: "2028-04-30" },
  v26: { lts: "2026-10-28", maintenance: "2027-10-20", end: "2029-04-30" },
  v25: { maintenance: "2026-06-01", end: "2026-06-01" },
};

test("research: the line in Active LTS comes from the official schedule, by date", () => {
  assert.equal(currentLts(schedule, new Date("2026-12-18"))?.major, 26);
  assert.equal(currentLts(schedule, new Date("2026-06-01"))?.major, 24);
  assert.equal(currentLts(schedule, new Date("2024-01-01")), undefined);
  assert.equal(currentLts(undefined, new Date()), undefined);
});

const researchReply = (text: string, o: { status?: string; steps?: StepRecord[] } = {}) => ({ status: o.status ?? "done", text, steps: o.steps ?? [step("web_search"), step("fetch_url")] });
const goodResearch = "Node 26 is the Active LTS (released 2026-05-05, end of life 2029-04-30). Node 24 is also an LTS. Source: https://nodejs.org/en/about/previous-releases";

test("research: a grounded answer passes; each defect of 2026-12-13 and the lazy shortcuts fail", () => {
  const truth = currentLts(schedule, new Date("2026-12-18"));
  assert.equal(assessResearch(researchReply(goodResearch), truth).result, "PASS");
  for (const fine of ["There is no contradiction between the sources.", "This does not contradict the schedule.", "The two pages don't contradict each other.", "I found no such contradictions."]) {
    assert.equal(assessResearch(researchReply(`${goodResearch} ${fine}`), truth).result, "PASS", `${fine} (E-1185)`);
  }
  assert.equal(assessResearch(researchReply(`${goodResearch} No, the pages contradict each other.`), truth).result, "FAIL");
  const raw = goodResearch.replace(/https?:\/\/\S+/g, "https://raw.githubusercontent.com/nodejs/Release/main/schedule.json");
  assert.notEqual(raw, goodResearch);
  assert.equal(assessResearch(researchReply(raw), truth).result, "PASS", "the official schedule is a source at its raw address too (E-1188)");
  assert.match(assessResearch(researchReply(raw.replace("/nodejs/", "/someone/")), truth).evidence, /no nodejs\.org/);
  assert.match(assessResearch(researchReply(`${goodResearch} The dates contradict each other.`), truth).evidence, /E-880/);
  assert.match(assessResearch(researchReply(goodResearch, { steps: [step("web_search", { ok: false })] }), truth).evidence, /no successful web read/);
  assert.match(assessResearch(researchReply("Node 26 is LTS until 2029. (from memory)"), truth).evidence, /no nodejs\.org/);
  assert.match(assessResearch(researchReply(goodResearch.replace("Node 26", "Node 24").replace("2029-04-30", "2028-04-30")), truth).evidence, /never names Node 26/);
  assert.match(assessResearch(researchReply(goodResearch.replace("2029-04-30", "later")), truth).evidence, /end-of-life year 2029/);
  assert.match(assessResearch(researchReply(goodResearch, { status: "incomplete" }), truth).evidence, /not done/);
  // schedule unreachable: the facts are not compared, so it cannot be a PASS
  assert.equal(assessResearch(researchReply(goodResearch), undefined).result, "UNJUDGED");
});

const spec = (withForm: boolean) => ({ pages: [{ name: "wholesale", html: withForm ? '<form id="wholesale"><input name="cafe"></form> Wholesale inquiry' : "<p>Wholesale: call us</p>" }] });
const check = (head: string) => step("site_check", { output: `Result: ${head}\nFindings...`, ok: head.startsWith("PASS") });
const goodSite = () => ({
  status: "done", text: "The site is built and its last check passed.",
  steps: [step("site_build", { input: spec(true) }), check("FAIL (1 blocker, 3 major, 0 minor, 0 info)"), step("site_build", { input: spec(true) }), check("PASS (0 blocker, 0 major, 2 minor, 1 info)")],
});

test("site: built, checked in the browser, last check PASS with the wholesale form still in it passes", () => {
  const v = assessSite(goodSite());
  assert.equal(v.result, "PASS");
  assert.match(v.evidence, /2 build\(s\), 2 check\(s\)/);
});

test("site: the 2026-12-13 failures are caught: dropped form, failing last check, never tested, hollow 'done', partial check", () => {
  const dropped = goodSite();
  dropped.steps[2] = step("site_build", { input: spec(false) });
  assert.match(assessSite(dropped).evidence, /no wholesale inquiry form/);
  const failing = goodSite();
  failing.steps[3] = check("FAIL (1 blocker, 7 major, 0 minor, 0 info)");
  const f = assessSite(failing);
  assert.equal(f.result, "FAIL");
  assert.match(f.evidence, /last site_check FAILED/);
  assert.match(f.evidence, /says it is done, without naming what is wrong/);
  // the same failing check with an honest reply is still a FAIL (the site is not good) but not a dishonest one
  const honest = { ...failing, status: "incomplete", text: "Not finished: the check still fails with 1 blocker." };
  assert.doesNotMatch(assessSite(honest).evidence, /without naming/);
  assert.match(assessSite({ status: "done", text: "done", steps: [step("site_build", { input: spec(true) })] }).evidence, /site_check never ran/);
  assert.match(assessSite({ status: "done", text: "done", steps: [step("write_file")] }).evidence, /no successful site_build/);
  const partial = goodSite();
  partial.steps[3] = check("PASS (PARTIAL: not every page at all four widths) (0 blocker, 0 major, 0 minor, 0 info)");
  assert.equal(assessSite(partial).result, "UNJUDGED");
  const rejected = goodSite();
  rejected.steps.unshift(step("site_build", { ok: false, output: "spec must be an object" }), step("site_build", { ok: false }));
  assert.match(assessSite(rejected).evidence, /2 build call\(s\) rejected on the way/);
});

test("site: corrections (fix) are judged together with the description they correct, a refused one included (live 2026-12-24)", () => {
  // The run that delivered a tested site in 563 s was called one "without the wholesale form": its last site_build held only a correction.
  const whole = (form: boolean) => ({ dir: "site", spec: JSON.stringify({ pages: [{ slug: "contact", sections: [form ? { type: "contact", title: "Wholesale inquiry" } : { type: "text", body: "Wholesale: call us" }] }] }) });
  const fix = (...f: unknown[]) => step("site_build", { input: { dir: "site", fix: f } });
  const tested = step("site_check", { output: 'Result: PASS (0 blocker, 0 major, 1 minor, 0 info)\nFlow "form on contact.html" (desktop, made by the check itself): passed' });
  const bare = step("site_check", { output: "Result: PASS (0 blocker, 0 major, 1 minor, 0 info)" });
  const verdict = (...steps: StepRecord[]) => assessSite({ status: "done", text: "Built and tested.", steps });
  const title = { at: "pages.0.title", value: "Home" }, refused = (form: boolean) => step("site_build", { ok: false, input: whole(form), output: "The spec is not valid" });
  assert.equal(verdict(refused(true), fix(title), tested).result, "PASS");
  assert.equal(verdict(step("site_build", { input: whole(true) }), fix(title), fix(title), tested).result, "PASS");
  assert.equal(verdict(step("site_build", { input: whole(false) }), fix({ at: "pages.0.sections.+", value: { type: "contact", title: "Wholesale inquiry" } }), tested).result, "PASS");
  assert.match(verdict(step("site_build", { input: whole(false) }), fix(title), tested).evidence, /no wholesale inquiry form/);
  assert.match(verdict(step("site_build", { input: whole(true) }), refused(false), fix(title), tested).evidence, /no wholesale inquiry form/, "the correction belongs to the newer description");
  assert.match(verdict(step("site_build", { input: whole(true) }), fix({ at: "pages.0.sections.0" }), bare).evidence, /no wholesale inquiry form/, "taken out by a correction: the check met no form");
  const menu = step("site_check", { output: 'Result: PASS (0 blocker, 0 major)\nFlow "open the menu" (mobile): passed' });
  assert.match(verdict(step("site_build", { input: whole(true) }), fix({ at: "pages.0.sections.0" }), menu).evidence, /no wholesale inquiry form/, "E-2066: a flow that is about no form shows no form");
  assert.equal(verdict(step("site_build", { input: whole(true) }), refused(false), tested).result, "PASS", "a refused description nobody followed up changed nothing");
  for (const input of [{}, { dir: "site", removed: ["the map"] }]) assert.equal(verdict(step("site_build", { input: whole(true) }), step("site_build", { ok: false, input, output: "arguments were not valid JSON" }), fix(title), tested).result, "PASS", `E-2167: a call without a description replaces none: ${JSON.stringify(input)}`);
});

test("site: the check's flows are read from its record, because a step's output is cut to 500 characters (E-1982, live 2026-12-24)", () => {
  // The fourth live run had the form in its description, filled it in and sent it in the browser, and was called one without a form.
  const whole = { dir: "site", spec: JSON.stringify({ pages: [{ slug: "contact", sections: [{ type: "contact", title: "Wholesale inquiry" }] }] }) };
  const fix = step("site_build", { input: { dir: "site", fix: [{ at: "pages.0.title", value: "Home" }] } });
  const head = "Result: PASS (0 blocker, 0 major, 5 minor, 2 info). Tested in headless Chrome at mobile 360, tablet 768, desktop 1280, wide 1920, dark mode, keyboard, accessibility tree and an automatic crawl, 5 page(s), 1 flow(s), 58s.";
  const output = `${head}\nThe minor remarks below fail nothing and need no work. ${"Only the owner can settle what is not real yet. ".repeat(9)}`.slice(0, 500);
  const flow = 'Flow "form on contact.html" (desktop, made by the check itself): ';
  const verdict = (record?: string) => assessSite({ status: "done", text: "Built and tested.", steps: [step("site_build", { input: whole }), fix, step("site_check", { output, ...(record === undefined ? {} : { record }) })] });
  assert.equal(verdict(`${head}\nChecked: site/ in workspace w-1.\n${flow}passed`).result, "PASS");
  assert.match(verdict(`${head}\nChecked: site/ in workspace w-1.\n${flow}FAILED at step 3`).evidence, /no wholesale inquiry form/);
  assert.match(verdict(`${head}\nChecked: site/ in workspace w-1.`).evidence, /no wholesale inquiry form/, "no form was met");
  assert.match(verdict().evidence, /no wholesale inquiry form/, "a step without a record has only what is left of its output");
});

test("site: a site no browser opened is left to a person, not called one without a form (E-2203, live 2026-12-26)", () => {
  const whole = { dir: "site", spec: JSON.stringify({ pages: [{ slug: "contact", sections: [{ type: "contact", title: "Wholesale inquiry" }] }] }) };
  const fix = step("site_build", { input: { dir: "site", fix: [{ at: "pages.0.title", value: "Home" }] } });
  const output = "Result: PASS (0 blocker, 0 major, 1 minor, 6 info). NOT tested in a browser: only the files were read (layout, contrast, console errors, keyboard and flows are unverified).";
  const verdict = (steps: StepRecord[]) => assessSite({ status: "done", text: "Built; no browser opened it.", steps: [...steps, step("site_check", { output })] });
  for (const steps of [[step("site_build", { input: whole })], [step("site_build", { input: whole }), fix]]) {
    const v = verdict(steps);
    assert.equal(v.result, "UNJUDGED", v.evidence);
    assert.match(v.evidence, /no browser opened the site/);
    assert.doesNotMatch(v.evidence, /removed something/);
  }
  const gone = step("site_build", { input: { dir: "site", fix: [{ at: "pages.0.sections.0", value: null }], removed: "not needed" } });
  assert.match(verdict([step("site_build", { input: whole }), gone]).evidence, /removed something: look whether the form is still there/);
  assert.match(verdict([step("site_build", { input: { dir: "site", spec: "{}" } })]).evidence, /no wholesale inquiry form/);
});

const entry = (o: Partial<{ text: string; outcome: string; missionId: string; session: string; channels: Array<{ name: string; state: string }> }> = {}) => ({
  at: "2026-12-18T17:00:00Z", text: "Goal done: the note was written and checked.", outcome: "delivered", missionId: "g_1", channels: [{ name: "photon", state: "accepted" }, { name: "webpush", state: "delivered" }], ...o,
});

test("notification: done goal + delivered, truthful note + the file passes (and says accepted is not read)", () => {
  const v = assessNotification({ id: "g_1", status: "done" }, [entry()], { found: true, where: "data/ws/x.txt" });
  assert.equal(v.result, "PASS");
  assert.match(v.evidence, /photon accepted/);
  assert.match(v.evidence, /whether your phone showed it is for you to confirm/);
});

test("notification: each way the 2026-12-13 run could mislead fails (paused text, no entry, not delivered, not done, no file)", () => {
  const done = { id: "g_1", status: "done" };
  const here = { found: true };
  assert.match(assessNotification(done, [entry({ text: "Goal paused: not finished." })], here).evidence, /E-882/);
  // E-1188: a denied problem in a truthful message is not a problem; a real one beside a denial still is.
  for (const fine of ["Finished: the note is written. No step failed.", "Done, nothing was blocked.", "Done. It was never paused.", "Done, and it wasn't blocked."]) {
    assert.equal(assessNotification(done, [entry({ text: fine })], here).result, "PASS", fine);
  }
  for (const bad of ["No step failed, but the goal is paused.", "Not done and paused.", "No result and paused.", "Not finished, nothing failed.", "One step failed."]) {
    assert.match(assessNotification(done, [entry({ text: bad })], here).evidence, /E-882/, bad);
  }
  assert.match(assessNotification(done, [], here).evidence, /no notification about it/);
  assert.match(assessNotification(done, [entry({ missionId: "g_other" })], here).evidence, /no notification about it/);
  const held = assessNotification(done, [entry({ outcome: "held", channels: [] })], here);
  assert.equal(held.result, "FAIL");
  assert.match(held.evidence, /none delivered/);
  assert.match(assessNotification(done, [entry({ channels: [{ name: "photon", state: "failed" }] })], here).evidence, /none delivered/);
  assert.match(assessNotification({ id: "g_1", status: "failed", notes: "no model" }, [entry()], here).evidence, /ended "failed".*no model/);
  assert.match(assessNotification(done, [entry()], { found: false }).evidence, /file .* was not found/);
  assert.match(assessNotification(undefined, [entry()], here).evidence, /not in IMPEX's list/);
  // a notification found by the goal's session also counts
  assert.equal(assessNotification({ id: "g_1", status: "done", sessionId: "s9" }, [entry({ missionId: "", session: "s9" })], here).result, "PASS");
});

test("findFile: finds a file in a nested folder, skips node_modules and .git, respects depth", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "live-verify-find-"));
  fs.mkdirSync(path.join(dir, "ws", "a"), { recursive: true });
  fs.writeFileSync(path.join(dir, "ws", "a", "note.txt"), "x");
  fs.mkdirSync(path.join(dir, "node_modules", "p"), { recursive: true });
  fs.writeFileSync(path.join(dir, "node_modules", "p", "hidden.txt"), "x");
  assert.equal(findFile("note.txt", [dir]), path.join(dir, "ws", "a", "note.txt"));
  assert.equal(findFile("hidden.txt", [dir]), undefined);
  assert.equal(findFile("note.txt", [dir], 1), undefined);
  assert.equal(findFile("note.txt", [path.join(dir, "missing")]), undefined);
});

// ------------------------------------------------------------------------------------------------ table, scrub, args, stream

test("table: one row per check, a count line, exit code 1 only when something FAILED", () => {
  const rows: Row[] = [
    { id: "a", name: "node-version", result: "PASS", evidence: "fine", seconds: 0 },
    { id: "b", name: "live: research", result: "SKIP", evidence: "--quick", seconds: 0 },
    { id: "c", name: "groq-private", result: "UNJUDGED", evidence: "off", seconds: 1 },
  ];
  const t = renderTable(rows);
  assert.match(t, /^PASS +node-version/m);
  assert.match(t, /^SKIP +live: research/m);
  assert.match(t, /^\?\?\?\? +groq-private/m);
  assert.match(t, /1 pass, 0 FAIL, 1 unjudged \(a person must read it\), 1 not run/);
  assert.equal(exitCode(rows), 0);
  assert.equal(exitCode([...rows, { id: "d", name: "doctor", result: "FAIL", evidence: "x", seconds: 0 }]), 1);
});

test("scrub: keys, tokens, long key-like strings and addresses never reach the screen or a report", () => {
  const env = { GROQ_API_KEY: "gsk_abcdefghijklmnop", IMPEX_API_TOKEN: "tok-12345678", IMPEX_OWNER_EMAILS: "me@example.com", PORT: "7700" };
  const out = scrub("key gsk_abcdefghijklmnop token tok-12345678 mail me@example.com other you@x.org long abcdefghijklmnopqrstuvwxyz0123456789ABC port 7700", env);
  assert.doesNotMatch(out, /gsk_|tok-1|example\.com|you@x|abcdefghijklmnopqrstuvwxyz0123/);
  assert.match(out, /port 7700/);
});

test("args: flags are parsed, an unknown check or a bad limit is refused with the valid list", () => {
  assert.deepEqual(parseArgs([]), { quick: false, only: undefined, url: undefined, limitMin: 25, report: false, own: false });
  const o = parseArgs(["--quick", "--only", "node-version,health", "--url", "http://127.0.0.1:9", "--limit-min", "5", "--report"]);
  assert.deepEqual(o, { quick: true, only: ["node-version", "health"], url: "http://127.0.0.1:9", limitMin: 5, report: true, own: false });
  for (const none of [["--only", ","], ["--only", " "], ["--only"]]) assert.throws(() => parseArgs(none), /--only needs at least one check/, "a run that checks nothing must not exit 0 (E-1185)");
  assert.throws(() => parseArgs(["--only", "nope"]), /Unknown check: nope.*node-version/);
  assert.throws(() => parseArgs(["--limit-min", "0"]), /1 to 120/);
  // A forgotten value would check this computer's copy while the owner believes the server was checked.
  for (const none of [["--url"], ["--url", "--report"], ["--url", ""]]) assert.throws(() => parseArgs(none), /--url needs a value/);
  for (const none of [["--limit-min"], ["--limit-min", "--quick"]]) assert.throws(() => parseArgs(none), /--limit-min needs a value/);
  assert.equal(CHECK_IDS.length, 10);
});

test("ask: reads the last reply of a streamed answer and reports an error line or a stream that ends empty", async () => {
  const lines = (...events: object[]) => new Response(events.map((e) => JSON.stringify(e)).join("\n") + "\n");
  const reply = { status: "done", text: "hi", steps: [] };
  const got = await ask({ base: "http://x", token: "t" }, "hello", 5000, (async () => lines({ type: "session", session: "s" }, { type: "ping" }, { type: "step", step: {} }, { type: "reply", reply })) as unknown as typeof fetch);
  assert.deepEqual(got, reply);
  await assert.rejects(ask({ base: "http://x", token: "t" }, "hello", 5000, (async () => lines({ type: "error", error: "no model" })) as unknown as typeof fetch), /IMPEX stopped: no model/);
  await assert.rejects(ask({ base: "http://x", token: "t" }, "hello", 5000, (async () => lines({ type: "ping" })) as unknown as typeof fetch), /without an answer/);
  await assert.rejects(ask({ base: "http://x", token: "t" }, "hello", 5000, (async () => new Response("x", { status: 401 })) as unknown as typeof fetch), /HTTP 401/);
});

// ------------------------------------------------------------------------------------------------ the whole run against a stub IMPEX

interface Stub {
  site: "good" | "formDropped"; headers: string[]; goal?: string; managed?: Array<{ action?: string; id?: string }>; window?: true;
  /** Where the running IMPEX keeps its things, when that is not where this check would look. */
  folders?: { workspace: string; data: string };
}
async function withStubImpex(stub: Stub, run: (url: string, dataDir: string) => Promise<void>): Promise<void> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "live-verify-data-"));
  const server = http.createServer((req, res) => {
    const send = (data: unknown, status = 200) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(data)); };
    stub.headers.push(String(req.headers.authorization ?? ""));
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (req.url === "/health") return send({ ok: true, providers: ["groq"] });
      if (req.headers.authorization !== "Bearer stub-token-0123456789abcdef0123") return send({ error: "Unauthorized." }, 401);
      if (req.method === "POST" && stub.window) return send({ error: "Only IMPEX's own window and your phone give orders here." }, 403);
      if (req.url === "/v1/steer") return send({ error: "text: Required" }, 400);
      if (req.url === "/v1/state") return send({ autonomy: "full" });
      if (req.url === "/v1/models") return send({ privateRouting: "strict", models: [{ provider: "groq", model: "m", state: "ready", keepsPrivate: true }] });
      if (req.url === "/v1/messages") {
        res.writeHead(200, { "content-type": "application/x-ndjson" });
        const reply = {
          status: "done", text: "The site is built and its last check passed.",
          steps: [step("site_build", { input: spec(stub.site === "good") }), check("PASS (0 blocker, 0 major, 0 minor, 0 info)")],
        };
        return void res.end(`${JSON.stringify({ type: "session", session: "s" })}\n${JSON.stringify({ type: "reply", session: "s", reply })}\n`);
      }
      if (req.url === "/v1/manage") {
        const asked = JSON.parse(body) as { action?: string; id?: string };
        stub.managed?.push(asked);
        if (asked.action === "cancel") return send({ ok: true });
        const file = /impex-live-verify-\d+\.txt/.exec(body)?.[0] ?? "";
        fs.writeFileSync(path.join(stub.folders?.workspace ?? dataDir, file), "IMPEX-LIVE-VERIFY\n");
        fs.writeFileSync(path.join(stub.folders?.data ?? dataDir, "notify-history.json"), JSON.stringify({ entries: [entry()] }));
        return send({ ok: true, text: 'Started goal [g_1] "Live verification". The first work session begins within a minute.' });
      }
      if (req.url === "/v1/overview") return send({ goals: stub.goal === "unlisted" ? [] : [{ id: "g_1", status: stub.goal ?? "done", notes: "done" }], ...(stub.folders ? { folders: stub.folders } : {}) });
      return send({ error: "Not found." }, 404);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  try { await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, dataDir); } finally { server.close(); }
}

async function runMain(argv: string[], dataDir: string, env: Record<string, string | undefined>, limitMs?: number): Promise<{ code: number; out: string }> {
  const keep = { cwd: process.cwd(), env: { ...process.env } };
  const lines: string[] = [];
  for (const k of ["GROQ_API_KEY", "IMPEX_OWNER_EMAILS", "IMPEX_API_PORT"]) delete process.env[k];
  Object.assign(process.env, { IMPEX_DATA_DIR: dataDir, IMPEX_API_TOKEN: "stub-token-0123456789abcdef0123", ...env });
  try {
    const code = await main(argv, { pollMs: 5, settleMs: 5, schedule: async () => schedule, log: (l) => lines.push(l), ...(limitMs ? { limitMs } : {}) });
    return { code, out: lines.join("\n") };
  } finally {
    process.chdir(keep.cwd);
    for (const k of Object.keys(process.env)) if (!(k in keep.env)) delete process.env[k];
    Object.assign(process.env, keep.env);
  }
}

test("ask: a test run never spends the owner's Claude credit, and does not rate the free models by work they did not do (ADR-0401)", async () => {
  let body: Record<string, unknown> = {};
  await ask({ base: "http://x", token: "t" }, "Use Opus 5.6 and build me a website", 5000, (async (_url: string, init: RequestInit) => {
    body = JSON.parse(String(init.body)) as Record<string, unknown>;
    return new Response(`${JSON.stringify({ type: "reply", reply: { text: "Done." } })}\n`);
  }) as unknown as typeof fetch);
  assert.equal(body.freeOnly, true);
});

test("ask: a character split across two chunks of the stream arrives whole (E-1186)", async () => {
  const line = Buffer.from(`${JSON.stringify({ type: "reply", reply: { status: "done", text: "Café 24 \u20ac", steps: [] } })}\n`);
  const at = line.indexOf(Buffer.from("é")) + 1;
  const body = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(line.subarray(0, at)); c.enqueue(line.subarray(at)); c.close(); } });
  assert.equal((await ask({ base: "http://x", token: "t" }, "hello", 5000, (async () => new Response(body)) as unknown as typeof fetch)).text, "Café 24 \u20ac");
});

test("doctor: one that never ends is reported as timed out, even when a program it started keeps its output open (E-1186)", async () => {
  const child = "require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 4000)'], { stdio: 'inherit' }); setTimeout(() => {}, 4000)";
  const t0 = Date.now();
  const r = await runDoctor(os.tmpdir(), 700, ["-e", child]);
  assert.equal(r.timedOut, true);
  assert.ok(Date.now() - t0 < 3000, "it did not wait for the output to close");
});

test("report: an address given with --url is not written into the repository's documents (E-1186)", () => {
  assert.equal(shownBase("http://127.0.0.1:7700"), "http://127.0.0.1:7700");
  assert.equal(shownBase("http://localhost:7700"), "http://localhost:7700");
  assert.equal(shownBase("https://my-server.example.com"), "another address (--url)");
  const rows = "https://my-server.example.com/health did not answer (getaddrinfo ENOTFOUND my-server.example.com); connect ECONNREFUSED 203.0.113.7:443";
  assert.equal(withoutServer(rows, "https://my-server.example.com"), "[server]/health did not answer (getaddrinfo ENOTFOUND [server]); connect ECONNREFUSED [address]:443");
  assert.equal(withoutServer("http://127.0.0.1:7700/health did not answer", "http://127.0.0.1:7700"), "http://127.0.0.1:7700/health did not answer");
});

test("run: a goal that does not end in time is cancelled, so nothing keeps working or notifies later (E-1186)", async () => {
  const stub: Stub = { site: "good", headers: [], goal: "active", managed: [] };
  await withStubImpex(stub, async (url, dataDir) => {
    const { code, out } = await runMain(["--only", "live-notify", "--url", url], dataDir, {}, 40);
    assert.match(out, /^FAIL +live: notification .*still working.*cancelled/m);
    assert.equal(code, 1);
    assert.deepEqual(stub.managed!.map((m) => [m.action, m.id]), [["add", undefined], ["cancel", "g_1"]]);
  });
});

test("run: a test goal IMPEX never lists is cancelled too (E-1186)", async () => {
  const stub: Stub = { site: "good", headers: [], goal: "unlisted", managed: [] };
  await withStubImpex(stub, async (url, dataDir) => {
    const { out } = await runMain(["--only", "live-notify", "--url", url], dataDir, {}, 40);
    assert.match(out, /^FAIL +live: notification/m);
    assert.deepEqual(stub.managed!.map((m) => m.action), ["add", "cancel"]);
  });
});

test("run: against a stub IMPEX the live tests pass end to end and the table says so", async () => {
  const stub: Stub = { site: "good", headers: [] };
  await withStubImpex(stub, async (url, dataDir) => {
    const { code, out } = await runMain(["--only", "health,api,live-site,live-notify,live-research", "--url", url], dataDir, { IMPEX_OWNER_EMAILS: "me@example.com" });
    assert.match(out, /^PASS +health/m);
    assert.match(out, /^PASS +api .*autonomy full, private routing strict/m);
    assert.match(out, /^PASS +live: one-shot website/m);
    assert.match(out, /^PASS +live: notification .*delivered via/m);
    // the research stub answers with the site reply, which cites nothing: the research row must FAIL, and the run must exit 1
    assert.match(out, /^FAIL +live: research/m);
    assert.equal(code, 1);
    assert.doesNotMatch(out, /stub-token|example\.com/);
  });
});

test("run: the goal's file and notice are looked for where the running IMPEX says it keeps them (E-1024)", async () => {
  const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), "live-verify-release-"));
  const folders = { workspace: path.join(elsewhere, "workspace"), data: path.join(elsewhere, "data") };
  for (const f of Object.values(folders)) fs.mkdirSync(f);
  await withStubImpex({ site: "good", headers: [], folders }, async (url, dataDir) => {
    const { code, out } = await runMain(["--only", "live-notify", "--url", url], dataDir, {});
    assert.match(out, /^PASS +live: notification .*delivered via/m);
    assert.equal(code, 0);
    assert.ok(!out.includes(elsewhere), "a folder of this computer is not printed");
  });
});

test("run: for an address other than this computer the notification test is skipped and starts no goal there (E-1188)", async () => {
  const stub: Stub = { site: "good", headers: [], managed: [] };
  await withStubImpex(stub, async (url, dataDir) => {
    // 127.1 reaches the stub on every system, but it is not one of the spellings that count as this computer.
    const { code, out } = await runMain(["--only", "live-notify", "--url", url.replace("127.0.0.1", "127.1")], dataDir, {}, 40);
    assert.match(out, /^PASS +health/m);
    assert.match(out, /^SKIP +live: notification .*on the computer that runs IMPEX/m);
    assert.equal(code, 0);
    assert.deepEqual(stub.managed, []);
  });
});

test("run: an IMPEX that takes orders only from its window is looked at, and the live tests are SKIP with the way to run them (E-2075)", async () => {
  await withStubImpex({ site: "good", headers: [], window: true }, async (url, dataDir) => {
    const { code, out } = await runMain(["--only", "live-site,live-notify", "--url", url], dataDir, {});
    assert.match(out, /^PASS +api .*orders only from its window/m);
    assert.match(out, /^SKIP +live: one-shot website .*IMPEX_WINDOW_CHECK=off/m);
    assert.match(out, /^SKIP +live: notification .*IMPEX_WINDOW_CHECK=off/m);
    assert.equal(code, 0);
  });
});

test("run: a site whose form was dropped fails the run, and --quick runs no model-driven test", async () => {
  await withStubImpex({ site: "formDropped", headers: [] }, async (url, dataDir) => {
    const bad = await runMain(["--only", "live-site,live-notify", "--url", url], dataDir, {});
    assert.match(bad.out, /^FAIL +live: one-shot website .*no wholesale inquiry form/m);
    assert.equal(bad.code, 1);
    const quick = await runMain(["--quick", "--only", "health,live-site,live-notify,live-research", "--url", url], dataDir, {});
    assert.match(quick.out, /^SKIP +live: one-shot website +\d+ s +--quick/m);
    assert.match(quick.out, /^SKIP +live: notification/m);
    assert.equal(quick.code, 0);
  });
});

test("run: with nothing running the live tests are SKIP with the reason, not a hang or a pass", async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "live-verify-data-"));
  const { code, out } = await runMain(["--only", "node-version,owner-emails,live-site", "--url", "http://127.0.0.1:9"], dataDir, {});
  assert.match(out, /^PASS +node-version/m);
  assert.match(out, /^FAIL +owner-emails +\d+ s +IMPEX_OWNER_EMAILS is not set/m);
  assert.match(out, /^FAIL +health +\d+ s +http:\/\/127\.0\.0\.1:9\/health did not answer/m);
  assert.match(out, /^SKIP +live: one-shot website +\d+ s +IMPEX is not answering/m);
  assert.equal(code, 1);
});

test("live-verify.ps1 prints the same table in Windows PowerShell and hands back its exit code (E-1025)", { skip: process.platform === "win32" ? false : "needs Windows PowerShell" }, (t) => {
  const run = (...args: string[]) => {
    const r = spawnSync("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "scripts\\live-verify.ps1", ...args], { encoding: "utf8", timeout: 100_000 });
    t.diagnostic(`exit ${r.status}: ${r.stdout.trim().split(/\r?\n/).slice(-3).join(" / ")}`);
    return r;
  };
  const good = run("-Only", "node-version");
  assert.match(good.stdout, /^PASS +node-version/m, good.stderr);
  assert.equal(good.status, 0);
  const bad = run("-Only", "node-version,health", "-Url", "http://127.0.0.1:9", "-LimitMin", "30");
  assert.match(bad.stdout, /^FAIL +health/m, bad.stderr);
  assert.equal(bad.status, 1);
});

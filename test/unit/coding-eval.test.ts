// The coding evaluation (evals/coding-live.ts) judged offline: its hidden tests accept a reference solution and reject
// the seeded bug, and the workspace folder is named to the model on a coding task (E-321).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { HERE, score, TASKS } from "../../evals/coding/tasks.ts";
import { FakeProvider } from "../../src/models/providers/fake.ts";
import { ask, leaveHome, rig, setupHome } from "../../evals/live-kit.ts";

const task = (id: string) => TASKS.find((t) => t.id === id)!;

test("the hidden suite of the CLI task accepts the reference solution and rejects an empty workspace", () => {
  const ok = score(task("t1"), path.join(HERE, "oracle", "t1"));
  assert.equal(ok.passed, ok.total);
  assert.equal(ok.total, task("t1").expected);
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), "coding-empty-"));
  assert.ok(score(task("t1"), empty).hidden < 1);
});

test("the seeded bug fails the hidden suite, the reference feature passes it, and the given tests are unchanged", () => {
  assert.ok(score(task("t2"), path.join(HERE, "fixtures", "t2-invoice-bug")).hidden < 1);
  const ref = score(task("t3"), path.join(HERE, "oracle", "t3"));
  assert.equal(ref.passed, ref.total);
  assert.deepEqual(ref.tampered, []);
});

test("a coding task's system prompt names the workspace folder", async () => {
  const home = setupHome("impex-coding-prompt-test", {});
  try {
    const fake = new FakeProvider("groq", [{ reply: "ok" }, { reply: "ok" }]);
    const app = await rig({ adapters: [fake], host: true, selfImprove: false, env: { GROQ_API_KEY: "gsk_test_not_a_real_key", IMPEX_KEYLESS: "off" } });
    try {
      await ask(app, "Fix the failing test in the invoice project's code and run npm test.");
      assert.ok(fake.calls[0]!.system.includes(`Your workspace folder, where "your workspace" and new projects live: ${home.ws}`), "workspace path missing from the system prompt");
    } finally {
      app.close();
    }
  } finally {
    leaveHome();
  }
});

test("E-1641: any job on a file in his workspace is told once where that folder is", async () => {
  const home = setupHome("impex-workspace-prompt-test", {});
  const line = `Your workspace folder, where "your workspace" and new projects live: ${home.ws}`;
  try {
    for (const [text, host, times] of [
      ["orders.csv in your workspace is my list of customer orders. Make overdue.csv with every unpaid order, longest overdue first.", true, 1],
      ["Fix the failing test in the invoice project of your workspace and run npm test.", true, 1], // the coding prompt names it already
      ["orders.csv in your workspace is my list of customer orders. Make overdue.csv with every unpaid order.", false, 0], // no such folder without the computer's tools
      ["What is 18% of 2,450 plus 300?", true, 0],
    ] as const) {
      const fake = new FakeProvider("groq", [{ reply: "ok" }, { reply: "ok" }]);
      const app = await rig({ adapters: [fake], host, selfImprove: false, env: { GROQ_API_KEY: "gsk_test_not_a_real_key", IMPEX_KEYLESS: "off" } });
      try {
        await ask(app, text);
        const sent = [fake.calls[0]!.system, ...fake.calls[0]!.messages.map((m) => ("text" in m ? m.text : ""))].join("\n");
        assert.equal(sent.split(line).length - 1, times, text);
      } finally {
        app.close();
      }
    }
  } finally {
    leaveHome();
  }
});

// E-324: everyday words in a coding request loaded the data, lookup, goals and machines tools: half of every call.
import { groupsFor } from "../../src/brain/intent.ts";
const allGroups = ["code", "data", "lookup", "goals", "machines", "browser", "pc", "workspace", "contacts"].map((name) => ({ name, description: name }));
test("a coding request does not load the data, lookup, goals, machines or browser tools on everyday words", () => {
  for (const t of TASKS) {
    const g = groupsFor(t.prompt, allGroups as never);
    assert.ok(g.includes("code"), `${t.id} keeps the code tools`);
    for (const dropped of ["data", "lookup", "goals", "machines", "browser"]) assert.ok(!g.includes(dropped), `${t.id} must not load ${dropped}`);
  }
});
test("their own words still load those groups, in a coding request and in a business one", () => {
  const g = groupsFor("Write a script in invoice.js that reads orders.csv and fix the failing tests, then translate the README into Spanish.", allGroups as never);
  assert.ok(g.includes("data") && g.includes("lookup") && g.includes("code"), g.join(","));
  // No coding signal: unchanged (a word list match loads the group as before).
  assert.ok(groupsFor("Total up the overdue invoices in my spreadsheet and chart them", allGroups as never).includes("data"));
  assert.ok(groupsFor("Which customers owe me money? Use the invoice list.", allGroups as never).includes("data"));
});

test("a request about a folder of code does not open the managed project workspaces on the word 'workspace' (E-322)", () => {
  for (const t of TASKS) assert.ok(!groupsFor(t.prompt, allGroups as never).includes("workspace"), t.id);
  assert.ok(groupsFor("Fix the bug in app.js and build me a website for the bakery with tests.", allGroups as never).includes("workspace"));
  assert.ok(groupsFor("Continue building the bakery site in my workspace", allGroups as never).includes("workspace")); // no coding signal: as before
});

// E-407: "checkout", "login" and "sign up" name code (a checkout function, a login bug) as often as a website.
test("a coding request about a checkout or login function does not load the browser tools", () => {
  for (const t of ["Refactor the checkout function and run the unit tests", "Fix the login bug in auth.ts and run the failing tests", "Debug the sign up form validation function and add a test"]) {
    const g = groupsFor(t, allGroups as never);
    assert.ok(g.includes("code"), t);
    assert.ok(!g.includes("browser"), `${t} -> ${g.join(",")}`);
  }
  // The browser's own words still load it in a coding request, and without one the broad words are unchanged.
  assert.ok(groupsFor("Fix the failing tests, then open the website in the browser and check the page", allGroups as never).includes("browser"));
  assert.ok(groupsFor("Sign me up for a free account on linkedin", allGroups as never).includes("browser"));
  assert.ok(groupsFor("Go to the checkout and pay for my order", allGroups as never).includes("browser"));
});

// E-1540..E-1542: what a coding request sends to the free models. The live coding run of 2026-12-22 (main 04699b3) sent 21
// dashboard tools with every call of "a tool that reads a web server log", and the model then wrote the user's program into
// IMPEX's own sandbox, copied it out with shell commands and asked 13 times on the way.
import assert from "node:assert/strict";
import { test } from "node:test";
import { TASKS } from "../../evals/coding/tasks.ts";
import { ask, leaveHome, rig, setupHome } from "../../evals/live-kit.ts";
import { groupsFor } from "../../src/brain/intent.ts";
import { FakeProvider } from "../../src/models/providers/fake.ts";

const NAMES = ["code", "pc", "dashboard", "schedule", "connections", "contacts", "rules", "models", "learning", "library", "business", "research", "world", "observe", "delegation", "toolmaker", "web", "pet", "workspace", "data", "lookup", "goals", "machines", "browser", "bizops"];
const groups = NAMES.map((name) => ({ name, description: name, tools: [] }));
const extra = (text: string) => groupsFor(text, groups).filter((g) => g !== "code" && g !== "pc");

test("E-1540: everyday words of a coding request load no other tool group", () => {
  for (const t of TASKS) assert.deepEqual(extra(t.prompt), [], t.id);
  const requests: Array<[string, string]> = [
    ["log, status", "Write a Python script nginx_stats.py that parses access logs and prints the status codes, with unit tests"],
    ["settings", "Fix the bug on the settings page in app.ts: saving a new profile throws. Run the tests."],
    ["workflow", "Debug the release workflow in .github/build.sh and run the test suite"],
    ["events, calendar", "Refactor the event handling in calendar.js so listeners are removed, and run npm test"],
    ["scheduled, every hour", "Debug worker.js: scheduled jobs run twice every hour. Add a regression test."],
    ["connection", "Debug db.js: the connection pool is never released when a query fails. Add a test."],
    ["plugin", "Fix the plugin loader in loader.js, it loads each plugin twice. Run the failing tests."],
    ["customers", "Add a function to customers.ts that returns the customers with no orders, with unit tests"],
    ["rules", "Refactor rules.ts: the validation rules should be pure functions. Run the test suite."],
    ["model", "Write unit tests for the user model in models/user.py"],
    ["rate limits", "Add rate limits to the API in server.js and write tests"],
    ["learning", "Fix the bug in train.py: the learning rate is never updated"],
    ["business", "Move the business logic out of order.ts and run the unit tests"],
    ["verify", "Fix the rounding bug in money.js and verify it with npm test"],
    ["currency", "Fix the failing tests in price.js: the currency is rounded down"],
    ["canvas", "Debug game.js: the canvas is cleared too late. Run the tests."],
    ["compare", "Write tests for compare() in version.js"],
    ["write a script", "Write a script sum.py that adds the numbers in a file, and add tests"],
  ];
  for (const [word, text] of requests) assert.deepEqual(extra(text), [], `"${word}": ${text}`);
});

test("E-1540: a second job in the same message still brings its own tools", () => {
  const both: Array<[string, string]> = [
    ["schedule", "Fix the failing test in cart.js and remind me tomorrow at 9 to deploy it"],
    ["schedule", "Run npm test every night at 2am and tell me when it fails"],
    ["schedule", "Refactor auth.ts, then put a review meeting in my calendar"],
    ["connections", "Connect my Notion, then write a script sync.py with unit tests"],
    ["contacts", "Fix the bug in invoice.js, then email the customer that it is fixed"],
    ["rules", "Fix the failing tests in api.ts. From now on always run them before you say done."],
    ["dashboard", "Fix the bug in app.ts and set quiet hours from 10pm"],
    ["research", "Research which date library is best, then refactor dates.ts to use it"],
    ["world", "Write a script rates.py and tell me the exchange rate it should print today"],
    ["models", "Fix llm.py and tell me which free models are at their limit"],
    ["library", "Debug parser.js the way we discussed last time"],
    ["delegation", "Refactor these five modules with sub-agents in parallel and run the test suite"],
    ["toolmaker", "Create a custom tool for yourself that runs the unit tests"],
    ["business", "Debug report.py, then show me how my business did this week"],
  ];
  for (const [group, text] of both) assert.ok(groupsFor(text, groups).includes(group), `${group}: ${text} -> ${groupsFor(text, groups).join(",")}`);
});

test("E-1540: a request that is not about code loads its groups as before", () => {
  for (const [group, text] of [["dashboard", "show me the logs"], ["schedule", "what events do I have"], ["contacts", "which customers owe me money"], ["connections", "integrate with stripe"], ["rules", "what rules do you follow"], ["models", "which models are resting"], ["world", "any news today"], ["business", "how is the business doing"]] as const) {
    assert.ok(groupsFor(text, groups).includes(group), `${group}: ${text}`);
  }
});

test("E-1541: a request that names a source file or a failing test starts with the code tools", () => {
  for (const text of ["Fix the failing tests in feed.js", "Why is main.go so slow? Make it faster", "Run npm test and tell me what is red", "worker.rs panics on empty input, fix it"]) {
    assert.ok(groupsFor(text, groups).includes("code"), text);
  }
  assert.ok(!groupsFor("what is on my mind today", groups).includes("code"));
});

const env = { GROQ_API_KEY: "gsk_test_not_a_real_key", IMPEX_KEYLESS: "off" };
const load = (id: string, group: string) => ({ reply: "", stopReason: "tool_use" as const, toolCalls: [{ id, name: "load_tools", input: { group } }] });
const answers = (fake: FakeProvider, call: number) => fake.calls[call]!.messages.filter((m) => m.role === "tool").map((m) => m.text);

test("E-1542: a coding request that asks for IMPEX's sandbox is told where the user's folder is, once", async () => {
  const home = setupHome("impex-coding-sandbox-test", {});
  try {
    const fake = new FakeProvider("groq", [load("a", "workspace"), load("b", "workspace"), { reply: "ok" }]);
    const app = await rig({ autonomy: "auto", adapters: [fake], host: true, selfImprove: false, env });
    try {
      await ask(app, TASKS[0]!.prompt);
      const first = answers(fake, 1).at(-1)!;
      assert.match(first, /^Not loaded: /);
      assert.ok(first.includes(home.ws), first);
      assert.match(first, /write_code/);
      assert.ok(!fake.calls[1]!.tools!.some((t) => t.name === "workspace_open"), "the sandbox tools were loaded anyway");
      // It knows better (a slide deck about the code, say): the second time they are there.
      assert.match(answers(fake, 2).at(-1)!, /^Loaded workspace\./);
      assert.ok(fake.calls[2]!.tools!.some((t) => t.name === "workspace_open"));
    } finally {
      app.close();
    }
  } finally {
    leaveHome();
  }
});

test("E-1542: where there is no such folder, or the request wants a document or a site, the group loads at once", async () => {
  setupHome("impex-coding-sandbox-test", {});
  try {
    for (const [text, host] of [[TASKS[0]!.prompt, false], ["Fix the bug in totals.js, then make me a PowerPoint about it", true], ["Write me a poem and keep it in a safe place", true]] as const) {
      const fake = new FakeProvider("groq", [load("a", "workspace"), { reply: "ok" }]);
      const app = await rig({ autonomy: "auto", adapters: [fake], host, selfImprove: false, env });
      try {
        await ask(app, text);
        assert.match(answers(fake, 1).at(-1)!, /^Loaded workspace\./, text);
      } finally {
        app.close();
      }
    }
  } finally {
    leaveHome();
  }
});

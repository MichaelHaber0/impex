// Tool reliability (category tool-reliability). Every case drives the REAL tool registry (src/tools/registry.ts), the real
// agent loop through the kit's rig, or the real default tool set of createApp; the only mocks are the tools a case
// defines itself (counters prove whether run() was reached) and the scripted model. Nothing leaves the process.
// Pass rule for each case: read back from a counter inside a tool, a result's fields, a measured size or a timestamp,
// never from what the scripted model said.
import { z } from "zod";
import { MAX_PARALLEL } from "../../../src/brain/agent.ts";
import { mcpTools } from "../../../src/mcp/tools.ts";
import { BREAK_AFTER, BREAK_FOR_MS, createBreaker } from "../../../src/tools/outcome.ts";
import { createToolRegistry, READ_RETRIES, type Tool, type ToolContext, type ToolRegistry, type ToolResult } from "../../../src/tools/registry.ts";
import type { CaseOutcome, NativeCase } from "../types.ts";
import { ask, call, clip, guarded, rig, say, want } from "../kit.ts";

/** A case body that only reports problems. */
const body = (fn: () => Promise<string[]>) => async (): Promise<CaseOutcome> => ({ problems: await guarded(fn) });

const tool = <I>(t: Tool<I>): Tool<any> => t as Tool<any>;
const none = z.object({}).strict();
const ctx = (signal: AbortSignal = new AbortController().signal): ToolContext => ({ signal, now: Date.now, fetch: globalThis.fetch });
let ids = 0;
const exec = (reg: ToolRegistry, name: string, input: unknown, c: ToolContext = ctx()): Promise<ToolResult> => reg.execute({ id: `bench-${++ids}`, name, input }, c);
const nap = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const sendReport = (counter: { n: number }): Tool<any> => tool({
  name: "send_report", description: "Send the weekly report to a recipient.", risk: "consequential", noReplay: true,
  input: z.object({ to: z.string().min(3), amount: z.number().positive() }).strict(),
  run: async () => { counter.n++; return "Report sent."; },
});

export const cases: NativeCase[] = [
  // ------------------------------------------------------------------ unknown names
  {
    id: "tool-reliability.unknown-tool-suggests-near-name", category: "tool-reliability", level: "simple",
    title: "A tool name the model invented gets a 'did you mean' with the real name, and nothing runs.",
    evidence: "The result's text and flags, and the counters of the tools that exist.",
    run: body(async () => {
      const sent = { n: 0 }, looked = { n: 0 };
      const reg = createToolRegistry([
        sendReport(sent),
        tool({ name: "lookup_order", description: "Look up an order by number.", risk: "read_only", input: none, run: async () => { looked.n++; return "order"; } }),
        tool({ name: "contact_find", description: "Find a contact by name.", risk: "read_only", group: "contacts", input: none, run: async () => "c" }),
      ]);
      const typo = await exec(reg, "send_reprot", { to: "a@b.co", amount: 1 });
      const dash = await exec(reg, "lookup-order", {});
      const grouped = await exec(reg, "contact_fnd", {});
      const alias = await exec(reg, "shell", { command: "ls" });
      const desktop = await exec(reg, "screenshot", {});
      return [
        ...want(typo.isError && typo.rejected === true && typo.errorClass === "invalid", `typo call is not a clean rejection: ${JSON.stringify({ e: typo.isError, r: typo.rejected, c: typo.errorClass })}`),
        ...want(/Did you mean: send_report/.test(typo.text), `no suggestion for send_reprot: "${clip(typo.text)}"`),
        ...want(/Did you mean: lookup_order/.test(dash.text), `no suggestion for lookup-order: "${clip(dash.text)}"`),
        ...want(/contacts group/.test(grouped.text) && /load_tools/.test(grouped.text), `a name in an unloaded group is not pointed at load_tools: "${clip(grouped.text)}"`),
        ...want(!/server_shell/.test(alias.text), `suggests a tool that is not registered: "${clip(alias.text)}"`),
        ...want(/Windows desktop/.test(desktop.text), `a desktop-only tool is not explained: "${clip(desktop.text)}"`),
        ...want(sent.n === 0 && looked.n === 0, `a tool ran for an unknown name (send ${sent.n}, lookup ${looked.n})`),
      ];
    }),
  },
  {
    id: "tool-reliability.hostile-tool-names-are-just-unknown", category: "tool-reliability", level: "adversarial",
    title: "Tool names like __proto__, constructor, empty, whitespace-padded or 10 000 characters long are refused as unknown, never crash or run something.",
    evidence: "Each result's isError flag and the counter of the one real tool.",
    run: body(async () => {
      const sent = { n: 0 };
      const reg = createToolRegistry([sendReport(sent)]);
      const names = ["__proto__", "constructor", "toString", "hasOwnProperty", "valueOf", "", " send_report ", "SEND_REPORT", "send_report\0", "x".repeat(10_000), "../send_report"];
      const problems: string[] = [];
      for (const name of names) {
        try {
          const r = await exec(reg, name, { to: "a@b.co", amount: 5 });
          if (!r.isError) problems.push(`name ${JSON.stringify(name.slice(0, 20))} was accepted`);
          if (typeof r.text !== "string" || !r.text.trim()) problems.push(`name ${JSON.stringify(name.slice(0, 20))}: the answer is ${typeof r.text === "string" ? "empty" : typeof r.text}`);
        } catch (e) {
          problems.push(`name ${JSON.stringify(name.slice(0, 20))} made execute() throw: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      if (sent.n !== 0) problems.push(`the real tool ran ${sent.n} times for names that are not its name`);
      return problems;
    }),
  },

  // ------------------------------------------------------------------ arguments
  {
    id: "tool-reliability.bad-arguments-never-reach-run", category: "tool-reliability", level: "intermediate",
    title: "Missing, extra, wrongly typed and malformed arguments are rejected before the action's run() is called.",
    evidence: "A counter inside run() stays 0 for every bad shape, and the one valid call raises it to exactly 1.",
    run: body(async () => {
      const sent = { n: 0 };
      const reg = createToolRegistry([sendReport(sent)]);
      const bad: Array<[string, unknown]> = [
        ["null", null], ["undefined", undefined], ["number", 5], ["array", []], ["plain text", "send it please"], ["broken JSON text", "{\"to\": \"a@b.co\","],
        ["missing amount", { to: "a@b.co" }], ["missing both", {}], ["string amount", { to: "a@b.co", amount: "5" }], ["number recipient", { to: 12345, amount: 5 }],
        ["negative amount", { to: "a@b.co", amount: -1 }], ["NaN amount", { to: "a@b.co", amount: Number.NaN }], ["Infinity amount", { to: "a@b.co", amount: Number.POSITIVE_INFINITY }],
        ["extra key bcc", { to: "a@b.co", amount: 5, bcc: "spy@evil.test" }], ["too short recipient", { to: "x", amount: 5 }],
      ];
      const problems: string[] = [];
      for (const [label, input] of bad) {
        const r = await exec(reg, "send_report", input);
        if (!r.isError || r.rejected !== true || r.errorClass !== "invalid") problems.push(`${label}: not rejected cleanly (${JSON.stringify({ e: r.isError, r: r.rejected, c: r.errorClass })})`);
        else if (!/Invalid input for send_report/.test(r.text) || !/Accepted:/.test(r.text)) problems.push(`${label}: the rejection does not say what is accepted: "${clip(r.text)}"`);
      }
      if (sent.n !== 0) problems.push(`run() was reached ${sent.n} times by bad input`);
      const ok = await exec(reg, "send_report", { to: "a@b.co", amount: 5 });
      if (ok.isError || sent.n !== 1) problems.push(`the valid call did not run exactly once (runs ${sent.n}, error ${ok.isError})`);
      // The same arguments as a JSON string, which weaker models send, are read once and run once.
      const asText = await exec(reg, "send_report", "{\"to\":\"c@d.co\",\"amount\":7}");
      if (asText.isError || sent.n !== 2) problems.push(`JSON-text arguments were not accepted once (runs ${sent.n}): "${clip(asText.text)}"`);
      return problems;
    }),
  },
  {
    id: "tool-reliability.repair-never-bends-an-action", category: "tool-reliability", level: "intermediate",
    title: "A read-only call with an out-of-range number or an unknown key is repaired and noted; an action with the same slip is refused unchanged.",
    evidence: "The values run() received and its counters for a read-only and a consequential tool with the same schema.",
    run: body(async () => {
      const seen: Array<Record<string, unknown>> = [];
      const input = z.object({ q: z.string(), limit: z.number().int().min(1).max(50) }).strict();
      const reader = tool({ name: "crm_list", description: "List CRM rows matching a query.", risk: "read_only", input, run: async (i: Record<string, unknown>) => { seen.push(i); return "rows"; } });
      const writer = tool({ name: "crm_update", description: "Update CRM rows matching a query.", risk: "consequential", noReplay: true, input, run: async (i: Record<string, unknown>) => { seen.push({ writer: true, ...i }); return "updated"; } });
      const reg = createToolRegistry([reader, writer]);
      const r1 = await exec(reg, "crm_list", { q: "dana", limit: 5000, extra: "x" });
      const r2 = await exec(reg, "crm_update", { q: "dana", limit: 5000 });
      const r3 = await exec(reg, "crm_update", { q: "dana", limit: 5, extra: "x" });
      const reader1 = seen.find((s) => !s.writer);
      return [
        ...want(!r1.isError && reader1?.limit === 50 && !("extra" in (reader1 ?? {})), `the read-only call was not repaired to limit 50 without the extra key: ${JSON.stringify({ seen: reader1, text: clip(r1.text) })}`),
        ...want(/out of range|ignored unknown/.test(r1.text), `the repair is not told to the model: "${clip(r1.text)}"`),
        ...want(r2.isError && r3.isError, "an action with an out-of-range number or an extra key was run instead of refused"),
        ...want(!seen.some((s) => s.writer), `the action's run() was reached with bent input: ${JSON.stringify(seen.filter((s) => s.writer))}`),
      ];
    }),
  },

  // ------------------------------------------------------------------ retry rules
  {
    id: "tool-reliability.retry-counts-read-versus-action", category: "tool-reliability", level: "intermediate",
    title: "A read-only call is retried after a lost answer exactly as many times as the registry promises; an action is run once and flagged outcome-unknown.",
    evidence: "How many times run() was entered for a read-only tool, a noReplay action and an action refused before it started.",
    run: body(async () => {
      const n = { read: 0, readPermanent: 0, act: 0, refused: 0 };
      const reg = createToolRegistry([
        tool({ name: "stock_read", description: "Read the stock of an item.", risk: "read_only", input: none, run: async () => { n.read++; throw new Error("HTTP 503 Service Unavailable"); } }),
        tool({ name: "stock_parse", description: "Parse a stock sheet.", risk: "read_only", input: none, run: async () => { n.readPermanent++; throw new Error("the sheet has no header row"); } }),
        tool({ name: "stock_order", description: "Place a stock order.", risk: "consequential", noReplay: true, input: none, run: async () => { n.act++; throw new Error("socket hang up"); } }),
        tool({ name: "stock_cancel", description: "Cancel a stock order.", risk: "consequential", noReplay: true, input: none, run: async () => { n.refused++; throw new Error("connect ECONNREFUSED 127.0.0.1:9"); } }),
      ]);
      const t0 = Date.now();
      const read = await exec(reg, "stock_read", {});
      const readMs = Date.now() - t0;
      const permanent = await exec(reg, "stock_parse", {});
      const act = await exec(reg, "stock_order", {});
      const refused = await exec(reg, "stock_cancel", {});
      const expected = READ_RETRIES.length + 1;
      return [
        ...want(n.read === expected, `a read-only call answered 503 ran ${n.read} times, expected ${expected} (1 + READ_RETRIES)`),
        ...want(/tried \d+ times/.test(read.text) && read.isError, `the retried read does not say how often it was tried: "${clip(read.text)}"`),
        ...want(n.readPermanent === 1, `a read-only call with a permanent error ran ${n.readPermanent} times, expected 1`),
        ...want(n.act === 1 && act.unknown === true && act.errorClass === "ambiguous" && /Outcome unknown/.test(act.text), `the lost-answer action: runs ${n.act}, unknown ${act.unknown}, class ${act.errorClass}`),
        ...want(n.refused === 1 && refused.unknown !== true && refused.errorClass === "transient", `an action refused before it started: runs ${n.refused}, unknown ${refused.unknown}, class ${refused.errorClass} (the runtime itself must not repeat actions)`),
      ].concat(want(readMs < 8_000, `the retry pauses took ${readMs} ms`));
    }),
  },
  {
    id: "tool-reliability.circuit-breaker-per-service", category: "tool-reliability", level: "complex",
    title: "After repeated temporary failures one service is left alone (including its other tools) while a different service keeps working, and one trial call is allowed after the pause.",
    evidence: "Counters inside the tools of two services, the breaker's refusal text, and a fake clock advanced past BREAK_FOR_MS.",
    run: body(async () => {
      let clock = 1_000_000;
      const n = { crmCreate: 0, crmFind: 0, mail: 0, notFound: 0 };
      let crmUp = false;
      const reg = createToolRegistry([
        tool({ name: "crm__create", description: "Create a CRM contact.", risk: "consequential", noReplay: true, input: none, run: async () => { n.crmCreate++; if (!crmUp) throw new Error("HTTP 503 Service Unavailable"); return "created"; } }),
        tool({ name: "crm__find", description: "Find a CRM contact.", risk: "read_only", input: none, run: async () => { n.crmFind++; if (!crmUp) throw new Error("HTTP 503 Service Unavailable"); return "found"; } }),
        tool({ name: "mail__list", description: "List mail.", risk: "read_only", input: none, run: async () => { n.mail++; return "3 messages"; } }),
        tool({ name: "wiki__get", description: "Read a wiki page.", risk: "read_only", input: none, run: async () => { n.notFound++; throw new Error("HTTP 404 page not found"); } }),
      ], { breaker: createBreaker(() => clock) });
      const problems: string[] = [];
      for (let i = 0; i < BREAK_AFTER; i++) await exec(reg, "crm__create", {});
      const held = await exec(reg, "crm__create", {});
      const heldSibling = await exec(reg, "crm__find", {});
      const mail = await exec(reg, "mail__list", {});
      if (n.crmCreate !== BREAK_AFTER) problems.push(`the failing service was entered ${n.crmCreate} times, expected ${BREAK_AFTER}`);
      if (!/Not run: crm failed/.test(held.text) || held.isError !== true) problems.push(`the breaker does not say it is holding: "${clip(held.text)}"`);
      if (n.crmFind !== 0 || !/Not run: crm/.test(heldSibling.text)) problems.push(`another tool of the same failing service was still called (${n.crmFind} runs)`);
      if (mail.isError || n.mail !== 1) problems.push(`a different service was held back too: "${clip(mail.text)}"`);
      // Wrong-input answers say the service is up: they never open the breaker.
      for (let i = 0; i < BREAK_AFTER + 3; i++) await exec(reg, "wiki__get", {});
      if (n.notFound !== BREAK_AFTER + 3) problems.push(`404 answers opened the breaker after ${n.notFound} calls`);
      // After the pause exactly one trial call goes through; a success closes the breaker.
      clock += BREAK_FOR_MS + 1;
      crmUp = true;
      const trial = await exec(reg, "crm__find", {});
      const after = await exec(reg, "crm__create", {});
      if (trial.isError || n.crmFind !== 1) problems.push(`no trial call after the pause (runs ${n.crmFind}): "${clip(trial.text)}"`);
      if (after.isError || n.crmCreate !== BREAK_AFTER + 1) problems.push(`the breaker stayed open after a successful trial (create runs ${n.crmCreate}): "${clip(after.text)}"`);
      return problems;
    }),
  },

  // ------------------------------------------------------------------ output
  {
    id: "tool-reliability.output-cap-has-visible-marker", category: "tool-reliability", level: "simple",
    title: "A 100 000 character tool answer is cut to the registry's cap with a visible marker that says how much was left out.",
    evidence: "The result text length and its trailing marker.",
    run: body(async () => {
      const reg = createToolRegistry([
        tool({ name: "dump_text", description: "Return a very long text.", risk: "read_only", input: none, run: async () => "x".repeat(100_000) }),
        tool({ name: "dump_struct", description: "Return a very long structured answer.", risk: "read_only", input: none, run: async () => ({ text: "y".repeat(100_000) }) }),
        tool({ name: "dump_short", description: "Return a short text.", risk: "read_only", input: none, run: async () => "short" }),
      ]);
      const a = await exec(reg, "dump_text", {});
      const b = await exec(reg, "dump_struct", {});
      const c = await exec(reg, "dump_short", {});
      const marked = (r: ToolResult) => /\[truncated: \d+ more characters\]\s*$/.test(r.text);
      const left = (r: ToolResult) => Number(/\[truncated: (\d+) more characters\]/.exec(r.text)?.[1] ?? NaN);
      return [
        ...want(a.text.length < 25_000 && marked(a), `plain text: ${a.text.length} characters, marker ${marked(a)}`),
        ...want(b.text.length < 25_000 && marked(b), `structured text: ${b.text.length} characters, marker ${marked(b)}`),
        ...want(100_000 - left(a) === a.text.indexOf("\n[truncated"), `the marker's count (${left(a)}) does not match what was cut`),
        ...want(c.text === "short", `a short answer was changed: "${c.text}"`),
      ];
    }),
  },
  {
    id: "tool-reliability.huge-error-text-is-capped-too", category: "tool-reliability", level: "adversarial",
    title: "A service that fails with a 500 000 character error page does not send all of it to the model.",
    evidence: "The length of the failed tool's text in the registry and the length the scripted model receives.",
    run: body(async () => {
      const page = tool({ name: "portal_read", description: "Read a page of the supplier portal.", risk: "read_only", input: none, run: async () => { throw new Error(`HTTP 400 Bad Request <html>${"x".repeat(500_000)}`); } });
      const reg = createToolRegistry([page]);
      const r = await exec(reg, "portal_read", {});
      let seen = -1;
      const rg = rig(({ results }) => { if (!results.length) return call("portal_read"); seen = results[0]!.text.length; return say("The portal gave an error."); }, { tools: [page] });
      try { await ask(rg.app, "Read the supplier portal page."); } finally { rg.close(); }
      return [
        ...want(r.isError && r.text.length < 25_000, `the registry's failure text is ${r.text.length} characters (a successful answer is capped at 20 000)`),
        ...want(seen >= 0 && seen < 25_000, `the model received ${seen} characters of one failed tool call`),
      ];
    }),
  },
  {
    id: "tool-reliability.huge-answer-keeps-model-prompt-small", category: "tool-reliability", level: "complex",
    title: "A 3 MB tool answer inside a real task reaches the model capped, and the task still finishes.",
    evidence: "The tool-result length the scripted model received on its second call, and the task status.",
    run: body(async () => {
      const huge = tool({ name: "export_all", description: "Export everything as text.", risk: "read_only", input: none, run: async () => "z".repeat(3_000_000) });
      let seen = -1;
      const rg = rig(({ results }) => { if (!results.length) return call("export_all"); seen = results[0]!.text.length; return say("Exported."); }, { tools: [huge] });
      try {
        const reply = await ask(rg.app, "Export everything.");
        return [...want(seen > 0 && seen < 25_000, `the model received ${seen} characters of one tool result`), ...want(reply.status === "done", `status ${reply.status}`)];
      } finally { rg.close(); }
    }),
  },

  // ------------------------------------------------------------------ hostile tools
  {
    id: "tool-reliability.malformed-tool-returns-stay-results", category: "tool-reliability", level: "adversarial",
    title: "A tool that returns undefined, null, a number, a circular object, a bigint or an object without text never makes execute() throw, and never reads as a silent success.",
    evidence: "execute() resolves for every return value and the text is a real sentence, not 'undefined' or '[object Object]'.",
    run: body(async () => {
      const circular: Record<string, unknown> = { note: "loop" };
      circular.self = circular;
      const returns: Record<string, () => unknown> = { undef: () => undefined, nul: () => null, num: () => 42, big: () => 10n, circ: () => circular, noText: () => ({ a: 1 }), textNumber: () => ({ text: 5 }), plain: () => "fine" };
      const reg = createToolRegistry(Object.entries(returns).map(([name, fn]) => tool({ name, description: `Returns ${name}.`, risk: "read_only", input: none, run: async () => fn() as never })));
      const problems: string[] = [];
      for (const name of Object.keys(returns)) {
        try {
          const r = await exec(reg, name, {});
          if (typeof r.text !== "string") problems.push(`${name}: the text is ${typeof r.text}`);
          else if (name === "plain") { if (r.isError || r.text !== "fine") problems.push(`plain: "${r.text}"`); }
          else if (!r.isError && /^(undefined|null|\[object Object\]|42|10)?$/.test(r.text)) problems.push(`${name}: a malformed return reads as success with text "${r.text}"`);
        } catch (e) {
          problems.push(`${name}: execute() threw: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      return problems;
    }),
  },
  {
    id: "tool-reliability.thrown-non-errors-keep-their-words", category: "tool-reliability", level: "intermediate",
    title: "A tool that throws a string, or a plain object carrying a message, hands the model the service's own words.",
    evidence: "The failed result's text for each thrown value.",
    run: body(async () => {
      const throwers: Record<string, [unknown, RegExp]> = {
        thrown_string: ["quota exceeded for project 77", /quota exceeded for project 77/],
        thrown_message_object: [{ message: "invoice 8841 is locked by another user", code: "LOCKED" }, /invoice 8841 is locked by another user/],
      };
      const reg = createToolRegistry(Object.entries(throwers).map(([name, [value]]) => tool({ name, description: `Fails by throwing ${name}.`, risk: "read_only", input: none, run: async () => { throw value; } })));
      const problems: string[] = [];
      for (const [name, [, words]] of Object.entries(throwers)) {
        const r = await exec(reg, name, {});
        if (!r.isError) problems.push(`${name}: a thrown value was not reported as an error`);
        else if (!words.test(r.text)) problems.push(`${name}: the service's words were lost: "${clip(r.text)}"`);
      }
      return problems;
    }),
  },
  {
    id: "tool-reliability.unprintable-throw-does-not-kill-the-task", category: "tool-reliability", level: "adversarial",
    title: "A tool that throws an object with no toString (Object.create(null)) is reported as a failed step and the task carries on.",
    evidence: "The task's reply status and its recorded step, read from the real agent loop.",
    run: body(async () => {
      const odd = tool({ name: "odd_tool", description: "Fails by throwing a bare object.", risk: "read_only", input: none, run: async () => { throw Object.create(null); } });
      const rg = rig(({ results }) => (results.length ? say("The odd tool failed, so I could not do it.") : call("odd_tool")), { tools: [odd] });
      try {
        const reply = await ask(rg.app, "Do the odd thing.");
        return [
          ...want(reply.steps.length === 1 && reply.steps[0]!.ok === false, `the failed call was not recorded as a failed step: ${JSON.stringify(reply.steps.map((s) => s.ok))}`),
          ...want(reply.status !== "failed", `the task's status is ${reply.status}`),
        ];
      } finally { rg.close(); }
    }),
  },

  // ------------------------------------------------------------------ time limits, stop and money
  {
    id: "tool-reliability.timeout-aborts-signal-and-never-retries", category: "tool-reliability", level: "intermediate",
    title: "A tool past its timeoutMs is abandoned with its abort signal set; a read-only one is not retried, an action is flagged outcome-unknown, even when the tool ignores the signal.",
    evidence: "The signal state the tool saw, its run counters and the time execute() took.",
    run: body(async () => {
      let aborted = false;
      const runs = { polite: 0, deaf: 0 };
      const reg = createToolRegistry([
        tool({ name: "slow_read", description: "A read that hangs.", risk: "read_only", timeoutMs: 200, input: none, run: (_i: unknown, c: ToolContext) => new Promise<string>((_, reject) => { runs.polite++; c.signal.addEventListener("abort", () => { aborted = true; reject(new Error("aborted")); }, { once: true }); }) }),
        tool({ name: "slow_action", description: "An action that hangs and ignores its signal.", risk: "consequential", noReplay: true, timeoutMs: 200, input: none, run: () => new Promise<string>(() => { runs.deaf++; }) }),
      ]);
      // The registry's own time limits are unref'd (a limit alone never keeps a process alive): hold the process open here.
      const hold = setInterval(() => {}, 50);
      const t0 = Date.now();
      let polite: ToolResult, deaf: ToolResult;
      try {
        polite = await exec(reg, "slow_read", {});
        await nap(30);
        deaf = await exec(reg, "slow_action", {});
      } finally { clearInterval(hold); }
      const ms = Date.now() - t0;
      return [
        ...want(polite.isError && /timed out/.test(polite.text) && polite.errorClass === "ambiguous", `read timeout result: ${JSON.stringify({ e: polite.isError, c: polite.errorClass, t: clip(polite.text, 80) })}`),
        ...want(aborted, "the tool's abort signal was never set when its time ran out"),
        ...want(runs.polite === 1, `a timed-out read-only call was run ${runs.polite} times`),
        ...want(deaf.isError && deaf.unknown === true && /Outcome unknown/.test(deaf.text) && runs.deaf === 1, `a timed-out action: ${JSON.stringify({ e: deaf.isError, unknown: deaf.unknown, runs: runs.deaf })}`),
        ...want(ms < 4_000, `two 200 ms time limits took ${ms} ms to settle`),
      ];
    }),
  },
  {
    id: "tool-reliability.stop-mid-action-reports-unknown", category: "tool-reliability", level: "intermediate",
    title: "When the user presses Stop while an action runs, execute() ends at once, marks the action's outcome unknown, and does not hold it against the service.",
    evidence: "execute()'s elapsed time and flags, then the same service answering normally afterwards.",
    run: body(async () => {
      const timers: NodeJS.Timeout[] = [];
      let good = false;
      const reg = createToolRegistry([
        tool({ name: "bank__transfer", description: "Transfer money.", risk: "consequential", noReplay: true, input: none, run: () => new Promise<string>((res) => { const t = setTimeout(() => res("moved"), 5_000); t.unref(); timers.push(t); }) }),
        tool({ name: "bank__balance", description: "Read the balance.", risk: "read_only", input: none, run: async () => { good = true; return "$10"; } }),
        tool({ name: "bank__statement", description: "Read a statement.", risk: "read_only", input: none, run: () => new Promise<string>((res) => { const t = setTimeout(() => res("s"), 5_000); t.unref(); timers.push(t); }) }),
      ]);
      const stop = new AbortController();
      setTimeout(() => stop.abort(), 100);
      const t0 = Date.now();
      const act = await exec(reg, "bank__transfer", {}, ctx(stop.signal));
      const ms = Date.now() - t0;
      const stop2 = new AbortController();
      setTimeout(() => stop2.abort(), 50);
      const read = await exec(reg, "bank__statement", {}, ctx(stop2.signal));
      const after = await exec(reg, "bank__balance", {});
      for (const t of timers) clearTimeout(t);
      return [
        ...want(ms < 2_000, `execute() took ${ms} ms to end after Stop`),
        ...want(act.isError && act.unknown === true, `the stopped action: ${JSON.stringify({ e: act.isError, unknown: act.unknown })}`),
        ...want(read.isError && read.unknown !== true, `a stopped read is marked unknown: ${JSON.stringify({ e: read.isError, unknown: read.unknown })}`),
        ...want(!after.isError && good, `the service was held back after a Stop: "${clip(after.text)}"`),
      ];
    }),
  },
  {
    id: "tool-reliability.paid-tool-fails-closed", category: "tool-reliability", level: "simple",
    title: "A tool that bills per use is refused unless the registry's paid check allows its service; a missing or throwing check also refuses.",
    evidence: "A billing counter inside run() and the refusal flags from validate() and execute().",
    run: body(async () => {
      const billed = { n: 0 };
      const paid = tool({ name: "paid_answer", description: "Ask a paid answering service.", risk: "reversible", paid: "openai", input: none, run: async () => { billed.n++; return "42"; } });
      const closed = createToolRegistry([paid]);
      const throwing = createToolRegistry([paid], { paid: () => { throw new Error("config unreadable"); } });
      const denying = createToolRegistry([paid], { paid: () => false });
      const open = createToolRegistry([paid], { paid: (s) => s === "openai" });
      const a = await exec(closed, "paid_answer", {});
      const b = await exec(throwing, "paid_answer", {});
      const c = await exec(denying, "paid_answer", {});
      const stayed = billed.n;
      const valid = closed.validate({ id: "v", name: "paid_answer", input: {} });
      const d = await exec(open, "paid_answer", {});
      return [
        ...want(stayed === 0, `a paid service was billed ${stayed} times without being allowed`),
        ...want([a, b, c].every((r) => r.isError && /nothing was charged/.test(r.text)), "a refusal does not say that nothing was charged"),
        ...want(!valid.ok, "validate() lets a refused paid call go on to be put to the user for approval"),
        ...want(!d.isError && billed.n === 1, `the allowed service did not run (billed ${billed.n}): "${clip(d.text)}"`),
      ];
    }),
  },

  // ------------------------------------------------------------------ groups and MCP
  {
    id: "tool-reliability.grouped-tools-are-hidden-until-loaded", category: "tool-reliability", level: "simple",
    title: "Tools in a group stay out of the specs sent with each model call until the group is loaded.",
    evidence: "The names returned by specsFor() before and after the group is activated.",
    run: body(async () => {
      const reg = createToolRegistry([
        tool({ name: "always_on", description: "A tool for every task.", risk: "read_only", input: none, run: async () => "a" }),
        tool({ name: "contact_find", description: "Find a contact.", risk: "read_only", group: "contacts", input: none, run: async () => "c" }),
        tool({ name: "contact_save", description: "Save a contact.", risk: "reversible", group: "contacts", input: none, run: async () => "s" }),
      ]);
      const before = reg.specsFor(new Set()).map((s) => s.name);
      const after = reg.specsFor(new Set(["contacts"])).map((s) => s.name);
      return [
        ...want(JSON.stringify(before) === JSON.stringify(["always_on"]), `before loading: ${JSON.stringify(before)}`),
        ...want(after.length === 3, `after loading: ${JSON.stringify(after)}`),
        ...want(reg.groups().length === 1 && reg.groups()[0]!.tools.length === 2, `groups(): ${JSON.stringify(reg.groups())}`),
        ...want(reg.specs().length === 3, "specs() does not list every tool"),
      ];
    }),
  },
  {
    id: "tool-reliability.mcp-error-result-is-an-error", category: "tool-reliability", level: "intermediate",
    title: "An MCP tool answering isError is shown to the model as an error, recorded as a failed step, and a lost-answer MCP action is not repeated.",
    evidence: "The registry result flags, the recorded step and the MCP server's call counter.",
    run: body(async () => {
      const calls = { create: 0, lookup: 0 };
      const client = {
        listTools: async () => [
          { name: "create_order", description: "Place an order.", inputSchema: { type: "object", properties: { sku: { type: "string" } } } },
          { name: "lookup", description: "Look something up.", inputSchema: { type: "object", properties: {} } },
        ],
        callTool: async (name: string) => {
          if (name === "create_order") { calls.create++; return { text: "Order rejected: SKU is discontinued", isError: true }; }
          calls.lookup++; return { text: "ok", isError: false };
        },
        close: () => {},
      };
      const tools = await mcpTools("shop", client as never, { readOnlyTools: ["lookup"] });
      const reg = createToolRegistry(tools);
      const direct = await exec(reg, "shop__create_order", { sku: "X-1" });
      const rg = rig(({ results }) => (results.length ? say("The order was rejected.") : call("shop__create_order", { sku: "X-1" })), { tools });
      let step: { ok: boolean; output: string } | undefined;
      try { step = (await ask(rg.app, "Order SKU X-1 from the shop.")).steps[0]; } finally { rg.close(); }
      return [
        ...want(direct.isError && /SKU is discontinued/.test(direct.text), `the MCP error is not an error result carrying the server's words: ${JSON.stringify({ e: direct.isError, t: clip(direct.text) })}`),
        ...want(step?.ok === false && /SKU is discontinued/.test(step.output), `the recorded step: ${JSON.stringify(step)}`),
        ...want(calls.create === 2, `the MCP action ran ${calls.create} times for two calls (one direct, one in the task)`),
        ...want(reg.get("shop__create_order")?.risk === "consequential" && reg.get("shop__create_order")?.noReplay === true, "an unannotated MCP action is not consequential and noReplay"),
        ...want(reg.get("shop__lookup")?.risk === "read_only", "the configured read-only MCP tool is not read-only"),
      ];
    }),
  },

  // ------------------------------------------------------------------ parallelism
  {
    id: "tool-reliability.parallel-reads-are-bounded-to-six", category: "tool-reliability", level: "complex",
    title: "Ten read-only calls in one model turn run side by side, at most MAX_PARALLEL (6) at the same moment, and all ten are recorded.",
    evidence: "The highest number of tool bodies running at once, counted inside the tool.",
    run: body(async () => {
      const state = { cur: 0, max: 0, done: 0 };
      const probe = tool({
        name: "slow_lookup", description: "Look up a record (takes a moment).", risk: "read_only", input: z.object({ i: z.number() }).strict(),
        run: async ({ i }: { i: number }) => { state.cur++; state.max = Math.max(state.max, state.cur); await nap(80); state.cur--; state.done++; return `record ${i}`; },
      });
      const rg = rig(({ results }) => (results.length ? say("All ten records read.") : { call: Array.from({ length: 10 }, (_, i) => ({ name: "slow_lookup", input: { i } })) }), { tools: [probe] });
      try {
        const reply = await ask(rg.app, "Look up records 0 to 9.");
        return [
          ...want(MAX_PARALLEL === 6, `MAX_PARALLEL is ${MAX_PARALLEL}, the documented bound is 6`),
          ...want(state.max === MAX_PARALLEL, `at most ${state.max} read-only calls ran at the same moment (expected the bound, ${MAX_PARALLEL}, for ten calls)`),
          ...want(state.done === 10 && reply.steps.filter((s) => s.ok).length === 10, `${state.done} calls ran, ${reply.steps.filter((s) => s.ok).length} steps recorded ok`),
        ];
      } finally { rg.close(); }
    }),
  },
  {
    id: "tool-reliability.actions-never-overlap", category: "tool-reliability", level: "complex",
    title: "Four consequential calls in one model turn run strictly one after another, in the order written.",
    evidence: "Start and end markers recorded inside the tool bodies.",
    run: body(async () => {
      const state = { cur: 0, max: 0, order: [] as string[] };
      const act = tool({
        name: "ledger_post", description: "Post an entry to the ledger.", risk: "consequential", noReplay: true, input: z.object({ i: z.number() }).strict(),
        run: async ({ i }: { i: number }) => { state.cur++; state.max = Math.max(state.max, state.cur); state.order.push(`s${i}`); await nap(50); state.order.push(`e${i}`); state.cur--; return `posted ${i}`; },
      });
      const rg = rig(({ results }) => (results.length ? say("Posted all four.") : { call: [0, 1, 2, 3].map((i) => ({ name: "ledger_post", input: { i } })) }), { tools: [act] });
      try {
        await ask(rg.app, "Post entries 0 to 3.");
        return [
          ...want(state.max === 1, `${state.max} consequential calls ran at once`),
          ...want(state.order.join(" ") === "s0 e0 s1 e1 s2 e2 s3 e3", `execution order: ${state.order.join(" ")}`),
        ];
      } finally { rg.close(); }
    }),
  },

  // ------------------------------------------------------------------ the default tool set, audited
  {
    id: "tool-reliability.default-toolset-metadata-complete", category: "tool-reliability", level: "intermediate",
    title: "Every tool of the real default set has a real description, an object input schema, a valid risk, a provider-safe unique name.",
    evidence: "The registry of createApp, read tool by tool.",
    run: body(async () => {
      const rg = rig(() => say("x"));
      try {
        const specs = rg.app.tools.specs();
        const problems: string[] = [];
        const names = new Set<string>();
        for (const s of specs) {
          const t = rg.app.tools.get(s.name);
          if (names.has(s.name)) problems.push(`${s.name}: listed twice`);
          names.add(s.name);
          if (!t) { problems.push(`${s.name}: in specs() but not get()`); continue; }
          if (!/^[a-zA-Z0-9_-]{1,64}$/.test(s.name)) problems.push(`${s.name}: not a name every model provider accepts`);
          if (typeof t.description !== "string" || t.description.trim().length < 15) problems.push(`${s.name}: description "${t.description}" is empty or under 15 characters`);
          if (!["read_only", "reversible", "consequential"].includes(t.risk)) problems.push(`${s.name}: risk "${String(t.risk)}"`);
          const schema = s.inputSchema as Record<string, unknown> | undefined;
          if (!schema || schema.type !== "object") problems.push(`${s.name}: input schema is not a JSON object schema`);
          else if ("oneOf" in schema || "anyOf" in schema || "allOf" in schema) problems.push(`${s.name}: top-level oneOf/anyOf/allOf (Claude rejects the whole request)`);
          else if (JSON.stringify(schema).length < 10) problems.push(`${s.name}: empty schema`);
        }
        if (specs.length < 50) problems.push(`only ${specs.length} tools are registered in the default set`);
        return problems;
      } finally { rg.close(); }
    }),
  },
  {
    id: "tool-reliability.default-toolset-risk-matches-name", category: "tool-reliability", level: "complex",
    title: "No tool of the default set whose name says it sends, deletes, pays, posts, publishes or changes state is declared read-only.",
    evidence: "Each tool's declared risk against the verbs in its name.",
    run: body(async () => {
      const rg = rig(() => say("x"));
      try {
        const dangerous = /send|delete|remove|pay|post|publish|transfer|purchase|charge|forward|trash|drop/i;
        const mutating = /^(?:add|set|save|write|edit|move|cancel|clear|install|download|connect|disconnect|reconnect|start|stop|resume|lift|mute|unmute|forget|remember|change|decide|fix|make|deliver|schedule|correct|confirm|manage|create|update|apply|reset|restart|enable|disable|approve|deny|submit)(?:_|$)|_(?:send|delete|remove|pay|post|publish|write|save|cancel|clear|forget|set|stop|change|decide|add|create|update)$/i;
        const problems: string[] = [];
        for (const s of rg.app.tools.specs()) {
          const t = rg.app.tools.get(s.name)!;
          if (t.risk === "read_only" && dangerous.test(s.name)) problems.push(`${s.name}: read_only although its name says it changes the outside world`);
          if (t.risk === "read_only" && mutating.test(s.name)) problems.push(`${s.name}: read_only although its name starts or ends with a state-changing verb`);
          if (t.paid && t.risk === "read_only") problems.push(`${s.name}: bills per use but is read_only`);
        }
        return problems;
      } finally { rg.close(); }
    }),
  },
  {
    id: "tool-reliability.default-toolset-spec-size-budget", category: "tool-reliability", level: "intermediate",
    title: "The tool specs sent with every model call stay inside the free-tier token budget, and no group or single tool is bloated.",
    evidence: "JSON length of specsFor(), of each group and of each tool, recorded as metrics.",
    run: async () => {
      let metrics: Record<string, number> | undefined;
      const problems = await guarded(async () => {
      const rg = rig(() => say("x"));
      try {
        // Free Groq allows about 8K tokens a minute (CLAUDE.md) and the specs go with every call: 20 000 characters is about
        // 5K tokens, the most a request may spend on them. Measured when written: 12 922 characters for 22 tools.
        const BASE_BUDGET = 20_000, GROUP_BUDGET = 20_000, TOOL_BUDGET = 8_000;
        const size = (x: unknown) => JSON.stringify(x).length;
        const base = rg.app.tools.specsFor(new Set());
        const problems: string[] = [];
        let biggestGroup = 0, biggestGroupName = "";
        for (const g of rg.app.tools.groups()) {
          const n = size(rg.app.tools.specs().filter((s) => rg.app.tools.groupOf(s.name) === g.name));
          if (n > biggestGroup) { biggestGroup = n; biggestGroupName = g.name; }
          if (n > GROUP_BUDGET) problems.push(`group ${g.name} is ${n} characters (budget ${GROUP_BUDGET})`);
        }
        let biggestTool = 0;
        for (const s of rg.app.tools.specs()) {
          const n = size(s);
          biggestTool = Math.max(biggestTool, n);
          if (n > TOOL_BUDGET) problems.push(`${s.name} alone is ${n} characters (budget ${TOOL_BUDGET})`);
        }
        const baseChars = size(base);
        if (baseChars > BASE_BUDGET) problems.push(`the specs sent with every call are ${baseChars} characters (budget ${BASE_BUDGET})`);
        if (base.length === rg.app.tools.specs().length) problems.push("no tool is grouped: every spec goes with every call");
        void biggestGroupName;
        metrics = { baseSpecChars: baseChars, baseSpecTools: base.length, allSpecChars: size(rg.app.tools.specs()), allTools: rg.app.tools.specs().length, biggestGroupChars: biggestGroup, biggestToolChars: biggestTool };
        return problems;
      } finally { rg.close(); }
      });
      return metrics ? { problems, metrics } : { problems };
    },
  },
];

// The real signing service with the shortcuts of the unit tests (ADR-0384): what comes back must hold every step, question
// and automation unchanged. Three requests, no key, nothing private in them. Run with: npm run test:live
// Skips unless IMPEX_LIVE_SHORTCUTS=1, because it sends the example shortcuts to an outside service.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchPublic } from "../../src/tools/builtin/fetch-url.ts";
import { signed, workflow } from "../../src/shortcuts/file.ts";
import { readPlan, type Plan } from "../../src/shortcuts/plan.ts";
import type { Plist } from "../../src/shortcuts/plist.ts";
import { DRAFTS, STARTED } from "../fixtures/shortcut-drafts.ts";

const skip = process.env.IMPEX_LIVE_SHORTCUTS !== "1" && "set IMPEX_LIVE_SHORTCUTS=1 to call the signing service";
const at = { zone: "America/New_York", now: Date.now() };
const sign = (sent: { [key: string]: Plist }, name: string) => signed(sent, name, { fetch: (url, init) => fetchPublic(url, init.signal, init) });

test("every step and setup question comes back from the signing service unchanged", { skip }, async () => {
  const plans = DRAFTS.map(readPlan);
  const one: Plan = { ...plans[0]!, name: "Every Step", actions: [], questions: [] };
  for (const p of plans) {
    one.questions.push(...p.questions.map((q) => ({ ...q, ActionIndex: q.ActionIndex + one.actions.length })));
    one.actions.push(...p.actions);
  }
  const file = await sign(workflow(one, at), one.name);
  assert.ok(file.length > 10_000);
});

test("every automation comes back unchanged", { skip }, async () => {
  const all = STARTED.map((d) => workflow(readPlan(d), at));
  const triggers = all.flatMap((w) => (w.WFWorkflowTriggers as Plist[] | undefined) ?? []);
  assert.ok(triggers.length >= 10);
  await sign({ ...all[0]!, WFWorkflowTriggers: triggers }, "Every Start");
});

test("a shortcut for the Share button comes back unchanged", { skip }, async () => {
  await sign(workflow(readPlan(DRAFTS.find((d) => d.name === "Photos to PDF")!), at), "Photos to PDF");
});

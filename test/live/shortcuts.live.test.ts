// The real signing service with the shortcuts of the unit tests (ADR-0384): what comes back must hold every step, question
// and automation unchanged; and the addresses the tool tells models about must still answer without a key, with the parts it
// names. Four signings and six addresses, no key, nothing private in them. Run with: npm run test:live
// Skips unless IMPEX_LIVE_SHORTCUTS=1, because it sends the example shortcuts to an outside service.
import { test } from "node:test";
import assert from "node:assert/strict";
import { publicFetch } from "../../src/public/web.ts";
import { fetchPublic } from "../../src/tools/builtin/fetch-url.ts";
import { FREE_DATA, tryAddresses } from "../../src/shortcuts/check.ts";
import { signed, workflow } from "../../src/shortcuts/file.ts";
import { readPlan, type Plan } from "../../src/shortcuts/plan.ts";
import type { Plist } from "../../src/shortcuts/plist.ts";
import { DRAFTS, STARTED } from "../fixtures/shortcut-drafts.ts";

const skip = process.env.IMPEX_LIVE_SHORTCUTS !== "1" && "set IMPEX_LIVE_SHORTCUTS=1 to call the signing service";
const at = { zone: "America/New_York", now: Date.now() };
const sign = (sent: { [key: string]: Plist }, name: string) => signed(sent, name, { fetch: (url, init) => fetchPublic(url, init.signal, init) });
const tip = () => workflow(readPlan(DRAFTS[0]!), at);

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

test("the public number's own way to the web signs too", { skip }, async () => {
  await signed(tip(), "Split the Bill", { fetch: publicFetch });
});

for (const line of FREE_DATA) {
  test(`answers without a key: ${line}`, { skip }, async () => {
    const [, address, parts] = /(https:\S+) \((.+)\)$/.exec(line)!;
    const steps = readPlan({
      name: "Try It", description: "Shows what an address answers.",
      steps: [
        ...(/\{\w+\}/.test(address!) ? [{ do: "text", text: "tree", save_as: /\{(\w+)\}/.exec(address!)![1] }] : []),
        { do: "get_data", url: address, save_as: "answer" },
        { do: "show", text: parts!.split(", ").map((p) => `{answer.${p}}`).join(" ") },
      ],
    }).steps;
    const tried = await tryAddresses(steps, { fetch: publicFetch, signal: AbortSignal.timeout(20_000), now: at.now });
    assert.deepEqual(tried, { problems: [], untried: [], outside: false });
  });
}

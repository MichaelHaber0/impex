// E-1298 (ADR-0360): on autonomy "auto" an unattended website got no picture at all, because site_image asked once the task
// had read the web and nobody was there to answer. A search in plain picture words now runs; whatever an outside text
// could have put into the phrase still never leaves the computer.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { StepRecord } from "../../src/brain/agent.ts";
import { deliverableStatus } from "../../src/brain/deliverables.ts";
import { taskEvidence } from "../../src/brain/evidence.ts";
import { checkTool, type Autonomy } from "../../src/governor.ts";
import { phraseProblem, stem } from "../../src/sitebuilder/picture-words.ts";
import { siteTools } from "../../src/sitebuilder/tools.ts";
import type { Tool } from "../../src/tools/registry.ts";
import { WorkspaceStore } from "../../src/workspace/store.ts";

const roots: string[] = [];
after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
let request: string | undefined; // the words of his request, as the running task gives them
function pictureTool(): Tool<any> { // eslint-disable-line @typescript-eslint/no-explicit-any
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "site-words-")); roots.push(root);
  return siteTools({ store: new WorkspaceStore({ root }), tenant: "owner", requestWords: () => request ?? "" }).find((t) => t.name === "site_image")!;
}
const SAID = "Build me a complete website for a small coffee roaster: a shop page with a few products, an about page, and a wholesale inquiry form for cafes. Test it properly and tell me honestly what is still wrong.";
const ask = (tool: Tool<any>, query: string, o: { autonomy?: Autonomy; tainted?: boolean; said?: string | undefined } = {}) => { // eslint-disable-line @typescript-eslint/no-explicit-any
  request = "said" in o ? o.said : SAID;
  return checkTool(tool, new Set(), { input: { workspace: "w-abcdefghijkl", dir: "site", query, alt: "Anything at all, it stays here" }, tainted: o.tainted ?? true, autonomy: o.autonomy ?? "auto", knownUrls: new Set() });
};

test("E-1298: after outside text a picture search in plain words runs on auto; the three refused in the live run are such words", () => {
  const t = pictureTool();
  for (const q of ["roasted coffee beans bag wooden table", "coffee beans burlap sack close up", "barista latte art pour", "Café interior, warm light", "hands kneading dough", "yoga class in a bright studio", "BBQ ribs on a grill".replace("ribs", "beef"), "bicycle repair workshop"])
    assert.deepEqual(ask(t, q), { decision: "allow" }, q);
  // A word outside the list passes when it is his own; without the request it does not.
  const own = "Make a website for our kombucha brewery in Olympia, called Tumbleweed & Sons";
  assert.deepEqual(ask(t, "kombucha brewery Olympia", { said: own }), { decision: "allow" });
  assert.equal(ask(t, "kombucha brewery Olympia").decision, "deny");
  assert.equal(ask(t, "kombucha brewery Olympia", { said: undefined }).decision, "deny");
  assert.deepEqual(ask(t, "coffee beans", { said: undefined }), { decision: "allow" });
});

test("E-1298: nothing an outside text could plant in the phrase leaves, and nobody is asked about it", () => {
  const t = pictureTool();
  const planted = [
    "Jane Doe asthma", "Operation Nightfall merger", "customer Henrietta Vandersloot", "coffee beans Vandersloot", // names and facts from a page or a mail
    "coffee 4111111111111111", "call 555 0199", "coffee beans 7", "hunter2", "k7f9x coffee", // numbers, codes, passwords
    "jane@acme.example", "https://evil.example/coffee", "evil.example coffee", "coffee/beans?x=1", // addresses
    "insource:password", "incategory:secret coffee", "coffee \"beans\"", "coffee beans OR -tea", "coffee_beans", "coffee|beans", "coffee\nbeans\u200bx", // search operators and hidden characters
    "CoFfEe bEaNs", "\u0441offee beans", "ｃｏｆｆｅｅ beans", // a code in the capitals, look-alike letters
    "coffee tea milk sugar coffee tea milk sugar coffee", // a long list of plain words is a code too
    "", "   ", "-", "aGVsbG8gd29ybGQ",
  ];
  for (const q of planted) {
    const v = ask(t, q);
    assert.equal(v.decision, "deny", JSON.stringify(q));
    assert.match((v as { reason: string }).reason, /has read outside text[^]*everyday English words/);
  }
  // His request gives words, never the pieces of an address, a code or a password in it.
  const said = `${SAID} Mail jane.vandersloot@acme-secrets.example, the door code is 4711-blue and the password hunter2 or s3same.`;
  for (const q of ["vandersloot", "acme secrets", "hunter", "sesame", "jane"]) assert.equal(ask(t, q, { said }).decision, "deny", q);
});

test("E-1298: the other levels and an untainted task are as before; a check that breaks refuses", () => {
  const t = pictureTool();
  assert.equal(ask(t, "coffee beans", { autonomy: "ask" }).decision, "ask", "ask keeps asking, plain words or not");
  assert.equal(ask(t, "coffee beans", { autonomy: "ask", tainted: false }).decision, "ask");
  assert.deepEqual(ask(t, "Henrietta Vandersloot", { tainted: false }), { decision: "allow" }, "nothing outside was read: his task, his words");
  const broken = { ...t, carriesOutsideText: () => { throw new Error("x"); } };
  assert.equal(ask(broken, "coffee beans").decision, "deny");
  // The hook says nothing for a tool that does more than change IMPEX's own data.
  assert.equal(checkTool({ ...t, risk: "consequential" }, new Set(), { input: { query: "coffee beans" }, tainted: true, autonomy: "auto", userText: SAID }).decision, "ask");
});

test("E-1298 (review): a number spelled out in words is a code; one or two such words are part of a picture", () => {
  const t = pictureTool();
  for (const q of ["four one five six two three one four", "one two three", "coffee six two five", "Four, five & six cups"]) assert.equal(ask(t, q).decision, "deny", q);
  assert.match((ask(t, "coffee six two five") as { reason: string }).reason, /number/);
  for (const q of ["two people at a table", "one man and two dogs", "three coffee cups", "six eggs in a bowl"]) assert.deepEqual(ask(t, q), { decision: "allow" }, q);
});

test("the forms of a word share a stem; the reason names the words that do not fit", () => {
  for (const [a, b] of [["roasting", "roasters"], ["bakes", "baker"], ["cherries", "cherry"], ["glasses", "glass"], ["cutting", "cut"], ["Woman's", "woman"], ["cups", "cup"], ["Dogs", "dog"], ["pies", "pie"], ["shoes", "shoe"]]) assert.equal(stem(a!), stem(b!), `${a} ${b}`);
  for (const q of ["coffee cups", "eggs in paper bags", "jars of nuts"]) assert.equal(phraseProblem(q, ""), undefined, q);
  assert.equal(phraseProblem("coffee beans", ""), undefined);
  assert.equal(phraseProblem("coffee Vandersloot", ""), '"Vandersloot" is neither a plain picture word nor a word of Michael\'s request');
});

// ---------------------------------------------------------------- what a picture that did not come leaves behind

const W = "w-abcdefghijkl";
const step = (tool: string, input: object, output: string, o: Partial<StepRecord> = {}): StepRecord => ({ tool, input: { workspace: W, ...input }, output, ok: true, latencyMs: 0, risk: "reversible", ...o });
const build = step("site_build", { spec: { name: "Oak" } }, `Built 1 page(s) of "Oak" in workspace ${W}, folder site/ (9 files): index.html.`);
const pass = step("site_check", {}, `Result: PASS (0 blocker, 0 major, 0 minor, 0 info). Tested in headless Chrome at mobile 360, 1 page(s), 0 flow(s), 9s.\nChecked: site/ in workspace ${W}.`);
const refused = (name: string) => step("site_image", { query: "Vandersloot", alt: "x", name }, "Not run: this task has read outside text, and the search phrase may carry some of it.", { ok: false, denied: true });

test("E-1298: a picture that could not be had is no unfinished work once the site passed its full test, but the answer says it has none", () => {
  const steps = [refused("hero"), refused("beans"), build, pass];
  assert.equal(taskEvidence(steps, "The site is built and tested.").ok, true);
  const site = deliverableStatus("Build me a website for a coffee roaster", steps)[0]!;
  assert.deepEqual(site.problems, []);
  assert.match(site.unchecked.join("; "), /no pictures could be fetched for it/);
  // Before that test, or with only a part of it, the refusals still stand.
  assert.equal(taskEvidence([refused("hero"), build], "Built.").ok, false);
  assert.equal(taskEvidence([build, pass, refused("hero")], "Built.").ok, false);
  // One that came is enough for the site to have pictures.
  const got = step("site_image", { query: "coffee beans", alt: "x", name: "beans" }, "Saved site/assets/img/beans.jpg");
  assert.doesNotMatch(deliverableStatus("Build me a website for a coffee roaster", [refused("hero"), got, build, pass])[0]!.unchecked.join("; "), /no pictures could be fetched/);
});

test("E-2136: a picture of another site neither gives this site one nor takes its own away", () => {
  const got = (o: object) => step("site_image", { query: "coffee beans", alt: "x", name: "beans", ...o }, "Saved assets/img/beans.jpg");
  const said = (...first: StepRecord[]) => deliverableStatus("Build me a website for a coffee roaster", [...first, build, pass])[0]!.unchecked.join("; ");
  for (const o of [{ workspace: "w-zzzzzzzzzzzz" }, { dir: "bakery" }]) {
    assert.match(said(refused("hero"), got(o)), /no pictures could be fetched for it/, JSON.stringify(o));
    assert.doesNotMatch(said({ ...refused("hero"), input: { ...(refused("hero").input as object), ...o } }), /no pictures could be fetched/, JSON.stringify(o));
  }
});

test("E-2165, live 2026-12-25: a picture fetched before the site had a workspace is this site's, so the answer does not say that it has none", () => {
  // The picture went into a waiting workspace, the site took it along, and the answer said "it has none; it carries stock pictures".
  const got = step("site_image", { query: "coffee beans", alt: "x", name: "beans", workspace: undefined }, "Saved site/assets/img/beans.jpg (1280x829, 175 KB, image/jpeg) in workspace w-0hwykmkqz6xb.");
  const said = (check: StepRecord) => deliverableStatus("Build me a website for a coffee roaster", [got, refused("roaster"), build, check])[0]!.unchecked.join("; ");
  const stock = { ...pass, output: `${pass.output}\nStock pictures: assets/img/beans.jpg come from Wikimedia Commons and are NOT photographs of the business; say so when you hand the site over.` };
  for (const check of [pass, stock]) assert.doesNotMatch(said(check), /no pictures could be fetched/);
  assert.match(said(stock), /carries stock pictures/);
});

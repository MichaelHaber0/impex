// E-1399: a message box (alert, confirm, prompt, "leave this page?") held the test browser until the check gave up, and a flow
// that had failed could be left out of the next check. Real headless Chrome; the browser can open only the preview.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkSite } from "../../src/sitebuilder/check.ts";
import { runFlow, type Flow, type FlowResult } from "../../src/sitebuilder/flows.ts";
import { DEFAULT_VIEWPORTS, SiteBrowser } from "../../src/sitebuilder/runner.ts";
import { startPreview } from "../../src/sitebuilder/serve.ts";

const have = SiteBrowser.available();
const opts = { skip: have.ok ? false : `no browser here: ${have.reason}`, timeout: 240_000 };
const roots: string[] = [];
after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
const desktop = DEFAULT_VIEWPORTS.filter((v) => v.name === "desktop");

function site(body: string, script: string, more: Record<string, string> = {}): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "site-box-")); roots.push(dir);
  const page = (title: string, inner: string) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><link rel="icon" href="data:,"><link rel="stylesheet" href="s.css"></head><body><main><h1>${title}</h1><p>${"We roast small batches of coffee twice a week and send them out the same day. ".repeat(4)}</p>${inner}</main><script src="x.js"></script></body></html>`;
  fs.writeFileSync(path.join(dir, "s.css"), "body{font:16px/1.5 sans-serif;color:#111;background:#fff}a,button,input,textarea{display:block;min-height:44px;min-width:44px}");
  fs.writeFileSync(path.join(dir, "index.html"), page("Order beans", body));
  for (const [f, inner] of Object.entries(more)) fs.writeFileSync(path.join(dir, f), page(f, inner));
  fs.writeFileSync(path.join(dir, "x.js"), script);
  return dir;
}
async function run(dir: string, steps: Flow["steps"]): Promise<FlowResult> {
  const preview = await startPreview(dir);
  const browser = await SiteBrowser.launch({ ports: [preview.port] });
  try { const p = await browser.newPage({ isolated: true }); return await runFlow(p, preview.url, { name: "t", steps }, DEFAULT_VIEWPORTS); } finally { await browser.close(); await preview.close(); }
}
const detail = (r: FlowResult) => r.steps.map((s) => s.detail).join(" | ");
const wire = (id: string, js: string) => `document.getElementById(${JSON.stringify(id)}).addEventListener("click", () => { ${js} });`;

test("E-1399: a click that opens a message box goes on, and the step says what the box said", opts, async () => {
  const dir = site(`<button type="button" id="a">Say hello</button><button type="button" id="c">Delete</button><button type="button" id="p">Rename</button><ul><li id="i">Buy milk</li></ul><p id="o"></p>`,
    wire("a", `alert("Welcome to the roastery"); document.getElementById("o").textContent = "after the box";`)
    + wire("c", `if (confirm("Really delete Buy milk?")) document.getElementById("i").remove();`)
    + wire("p", `document.getElementById("o").textContent = "Now called " + prompt("New name?", "Old beans");`));
  const r = await run(dir, [
    { do: "click", target: "Say hello" }, { do: "expect", text: "Welcome to the roastery" }, { do: "expect", text: "after the box" },
    { do: "click", target: "Delete" }, { do: "expect", absent: "Buy milk" },
    { do: "click", target: "Rename" }, { do: "expect", text: "Now called Old beans" },
  ]);
  assert.equal(r.ok, true, detail(r));
  assert.match(r.steps[0]!.detail, /a message box said "Welcome to the roastery"/);
  assert.match(r.steps[3]!.detail, /a box asked "Really delete Buy milk\?" and was answered OK/);
});

test("E-1399: what a box said counts for the step that opened it only", opts, async () => {
  const dir = site(`<button type="button" id="a">Save</button><button type="button" id="b">Other</button>`, wire("a", `alert("Saved");`) + wire("b", `document.title = "x";`));
  const later = await run(dir, [{ do: "click", target: "Save" }, { do: "expect", text: "Saved" }, { do: "click", target: "Other" }, { do: "expect", text: "Saved" }]);
  assert.deepEqual([later.ok, later.steps.at(-1)!.index], [false, 4], "a box of an earlier click is gone");
  const again = await run(dir, [{ do: "click", target: "Save" }, { do: "reload" }, { do: "expect", text: "Saved" }]);
  assert.deepEqual([again.ok, again.steps.at(-1)!.index], [false, 3], "nothing was kept over the reload");
});

test("E-1399: a page that asks before it is left, one that opens a box while loading, and one that never stops asking are all tested to the end", opts, async () => {
  const leave = await run(site(`<label for="n">Name</label><input id="n"><a href="two.html">Shop</a>`, `window.addEventListener("beforeunload", (e) => { e.preventDefault(); e.returnValue = "x"; });`, { "two.html": "<p>The shop</p>" }),
    [{ do: "type", target: "Name", text: "x" }, { do: "click", target: "Shop" }, { do: "expect", text: "The shop" }]);
  assert.equal(leave.ok, true, detail(leave));
  const endless = await run(site(`<button type="button" id="q">Quiz</button><button type="button" id="z">Loop</button><p id="o"></p>`,
    wire("q", `let n = 0; while (confirm("Another round?")) n++; document.getElementById("o").textContent = "Played " + n;`) + wire("z", `while (true) alert("again");`)),
    [{ do: "click", target: "Quiz" }, { do: "expect", text: "Played" }, { do: "click", target: "Loop" }, { do: "expect", text: "Quiz" }]);
  assert.equal(endless.ok, true, detail(endless));
  assert.match(endless.errors.join(" "), /one message box after another/);
});

test("E-1399: a form whose script answers with a message box is tested; the crawl does not call such a button dead; a box on opening is noted", opts, async () => {
  const form = `<form action="#"><label for="n">Name</label><input id="n" name="n" required><button type="submit">Send order</button></form><button type="button" id="h">Opening hours</button>`;
  const dir = site(form, `alert("Cookies!"); document.querySelector("form").addEventListener("submit", (e) => { e.preventDefault(); alert("Thank you, we got your order"); });` + wire("h", `alert("Mon to Fri");`));
  const send: Flow["steps"] = [{ do: "type", target: "Name", text: "x" }, { do: "click", target: "Send order" }];
  const good = await run(dir, [...send, { do: "expect", text: "Thank you" }]);
  assert.deepEqual([good.ok, good.sent, good.answered], [true, ["/"], ["/"]], detail(good));
  const blind = await run(dir, send);
  assert.match(blind.unsent[0]?.why ?? "", /the page then shows "Thank you, we got your order"/);
  const r = await checkSite({ root: dir, viewports: desktop, a11yTree: false, flows: [{ name: "order", steps: [...send, { do: "expect", text: "Thank you" }] }] });
  assert.equal(r.verification, "browser", r.notes.join(" "));
  assert.equal(r.crawl?.deadButtons, 0, r.findings.map((f) => f.message).join("\n"));
  assert.ok(r.crawl!.clicks >= 1);
  const note = r.findings.find((f) => f.id === "box-on-load");
  assert.deepEqual([note?.severity, /Cookies!/.test(note?.message ?? "")], ["minor", true]);
});

// ---------------------------------------------------------------- flows that were left out, and forms the check tests by itself
const quick = (root: string, o: Partial<Parameters<typeof checkSite>[0]> = {}) => checkSite({ root, viewports: desktop, crawl: false, a11yTree: false, ...o });
const flow = (name: string, ...steps: Flow["steps"]): Flow => ({ name, steps });
const ids = (r: { findings: Array<{ id: string; severity: string }> }) => r.findings.filter((f) => f.severity !== "info" && (f.severity !== "minor" || /^(?:flow|form)-/.test(f.id))).map((f) => `${f.severity} ${f.id}`);
const CART = `<button type="button" id="add">Add to cart</button><p id="cart">Cart is empty</p>`;
const works = wire("add", `document.getElementById("cart").textContent = "1 bag in the cart";`);
const buy = flow("cart", { do: "click", target: "Add to cart" }, { do: "expect", text: "1 bag in the cart" });

test("E-1399: a flow that failed and is left out runs again, and goes on failing the check until the site or the flow is right", opts, async () => {
  const broken = site(CART, wire("add", `document.title = "Nothing else";`));
  const first = await quick(broken, { flows: [buy] });
  assert.deepEqual([first.ok, first.remember], [false, [{ flow: buy, passed: false }]]);
  const second = await quick(broken, { earlier: first.remember! });
  assert.equal(second.ok, false, "leaving it out does not pass the site");
  assert.match(second.findings.find((f) => f.id === "flow-failed")?.message ?? "", /failed at an earlier check, was left out of this one, and still fails\. Step 2 \(expect\)/);
  // Another flow with the same steps that passes, or one of the same name, takes its place; one that only looks at something else does not.
  const looks = await quick(broken, { flows: [flow("look", { do: "expect", text: "Order beans" })], earlier: first.remember! });
  assert.equal(looks.ok, false);
  const same = flow("cart again", { do: "click", target: "Add to cart" }, { do: "expect", text: "Cart is empty" });
  const covered = await quick(broken, { flows: [same], earlier: first.remember! });
  assert.deepEqual([covered.ok, covered.remember], [true, [{ flow: same, passed: true }]]);
  // Repaired, the flow passes by itself and stays remembered as one that worked.
  const fixed = await quick(site(CART, works), { earlier: first.remember! });
  assert.deepEqual([fixed.ok, fixed.remember, fixed.flows[0]?.from], [true, [{ flow: buy, passed: true }], "earlier"], ids(fixed).join());
});

test("E-1399: what worked at an earlier check must still be there; a flow that never fitted the site is only noted", opts, async () => {
  const without = site(`<p>Our beans</p>`, "");
  const lost = await quick(without, { earlier: [{ flow: buy, passed: true }] });
  assert.equal(lost.ok, false);
  assert.match(lost.findings.find((f) => f.id === "flow-failed")?.message ?? "", /worked at an earlier check and does not any more\. Step 1 \(click\) failed: No visible control named "Add to cart"/);
  const never = await quick(without, { earlier: [{ flow: buy, passed: false }] });
  assert.deepEqual([never.ok, ids(never)], [true, ["minor flow-left-out"]]);
  assert.equal(never.remember?.length, 1, "it is said again next time");
});

const FIELDS = `<label for="c">Cafe name</label><input id="c" name="c" required><label for="m">Your message</label><textarea id="m" name="m" required></textarea><button type="submit">Ask for prices</button>`;
const mail = `<form action="mailto:a@b.test" method="post" enctype="text/plain">${FIELDS}</form>`;

test("E-1400: a form no flow was given for is filled in and sent by the check itself", opts, async () => {
  const r = await quick(site(mail, ""));
  assert.deepEqual([r.ok, ids(r)], [true, []], JSON.stringify(r.flows));
  assert.deepEqual(r.flows.map((f) => [f.name, f.ok, f.from]), [["form on index.html", true, "check"]]);
  assert.equal(r.remember, undefined, "nothing to repeat: the check makes it again");
  // A flow that guessed a wrong name says nothing against that form.
  const guess = flow("inquiry", { do: "type", target: "Company", text: "x" }, { do: "click", target: "Ask for prices" }, { do: "expect", sent: true });
  const wrong = await quick(site(mail, ""), { flows: [guess] });
  assert.deepEqual([wrong.ok, ids(wrong)], [true, ["minor flow-wrong"]]);
  assert.match(wrong.findings.find((f) => f.id === "flow-wrong")!.message, /No visible field named "Company"[^]*The form itself works/);
  // ... and one that a script stops is not made good by a wrong flow.
  const swallowed = await quick(site(mail, `document.querySelector("form").addEventListener("submit", (e) => e.preventDefault());`), { flows: [guess] });
  assert.equal(swallowed.ok, false);
  assert.ok(ids(swallowed).includes("major flow-failed"), ids(swallowed).join());
});

test("E-1400: where a script answers, the check says what the page showed and hands over the finished flow; it never decides that by itself", opts, async () => {
  const form = `<form action="https://forms.example/f" method="post">${FIELDS}</form><p id="o"></p>`;
  const answers = (send: string, says: string) => `document.querySelector("form").addEventListener("submit", async (e) => { e.preventDefault(); ${send} document.getElementById("o").textContent = ${JSON.stringify(says)}; });`;
  const dir = site(form, answers(`await fetch(e.target.action, { method: "POST", body: new FormData(e.target) }).catch(() => {});`, "Thanks, we will write within two days."));
  const r = await quick(dir);
  assert.deepEqual([r.ok, ids(r)], [false, ["major form-not-proven"]]);
  const said = r.findings.find((f) => f.id === "form-not-proven")!;
  assert.match(said.message, /The check filled it in and sent it by itself: a script on the page cancelled the sending[^]*"Thanks, we will write within two days\."/);
  const ready = JSON.parse(/to pass in flows: (\{.*\]\})/.exec(said.fix)![1]!) as Flow;
  assert.deepEqual(ready.steps.at(-1), { do: "expect", text: "Thanks, we will write within two days." });
  assert.equal((await quick(dir, { flows: [ready] })).ok, true);
  // A thank-you without any sending loses the message, silence is a defect too, and a form the check cannot get through is said with the reason.
  const lost = await quick(site(form, answers("", "Thank you!")));
  assert.deepEqual(ids(lost), ["major form-not-sent"]);
  assert.match(lost.findings.find((f) => f.id === "form-not-sent")!.message, /The check filled in the form, but the form was never sent: .*nothing was sent to https:\/\/forms\.example\/f/);
  assert.deepEqual(ids(await quick(site(form, answers("", "")))), ["major form-not-sent"]);
  const covered = await quick(site(`${mail}<div style="position:fixed;inset:0;background:#fff"></div>`, ""));
  assert.match(covered.findings.find((f) => f.id === "form-not-exercised")?.message ?? "", /tried it by itself on index\.html and got stuck at step 2 \(type\): Something covers the field "Cafe name"/);
});

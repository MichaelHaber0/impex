// E-1997, found by the security review of E-1759: the name that decides whether he is asked before a click left out what the control shows.
// "Pay $20" that calls itself "Continue", a submit button (its words are its value), a picture of a bin, Enter where "Order now" has the focus:
// all were pressed without a question. And the question he did get said "Ref: e5", not which button. Real headless Chrome, local pages only.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { findChrome } from "../../src/browser/internal.ts";
import { checkTool, type Autonomy } from "../../src/governor.ts";
import { WorkspaceBrowsers } from "../../src/workspace/browser.ts";
import { browserTools } from "../../src/workspace/browser-tools.ts";
import { WorkspaceStore } from "../../src/workspace/store.ts";

const chrome = findChrome();
const skip = chrome ? false : "no Chrome, Edge or Chromium on this computer";
const roots: string[] = [];
after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });

interface Kit {
  /** The page as IMPEX reads it. */
  text: string;
  /** What the pages asked the server for, besides themselves. */
  hits: string[];
  /** The ref of the first control whose line holds this. */
  ref(line: string): string;
  names(input: object): readonly string[] | undefined;
  risk(input: object): string;
  /** What happens with a call after the page was read: allow, ask or deny, and why. */
  judged(input: object, his: string, autonomy?: Autonomy): string;
  /** Does it; the first line of the answer, or the error. */
  act(input: object): Promise<string>;
}
async function opened(html: string, then: (k: Kit) => void | Promise<void>): Promise<void> {
  const hits: string[] = [];
  const s = http.createServer((req, res) => {
    if (req.url !== "/" && req.url !== "/favicon.ico") hits.push(`${req.method} ${req.url}`);
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(req.url === "/" ? html : `<!doctype html><title>There</title><p>There</p>`);
  });
  await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok));
  const port = (s.address() as AddressInfo).port, root = fs.mkdtempSync(path.join(os.tmpdir(), "ws-names-"));
  roots.push(root);
  const store = new WorkspaceStore({ root }), browsers = new WorkspaceBrowsers({ chrome: chrome!, policy: { localPorts: [port] } });
  try {
    const ws = store.forTenant("owner").create({ title: "Reading" }), tools = browserTools({ store, tenant: "owner", browsers });
    const ctx = { signal: new AbortController().signal, now: Date.now, fetch } as never, act = tools.find((t) => t.name === "web_act")!;
    const text = (out: unknown) => (typeof out === "string" ? out : (out as { text: string }).text), call = (input: object) => ({ workspace: ws.id, ...input }) as never;
    const k: Kit = {
      text: text(await tools.find((t) => t.name === "web_go")!.run({ workspace: ws.id, url: `http://127.0.0.1:${port}/` }, ctx)),
      hits,
      ref: (line) => { const at = k.text.split("\n").find((l) => l.startsWith("[e") && l.includes(line)); assert.ok(at, `${line}\n--- in:\n${k.text}`); return /^\[(e\d+)\]/.exec(at)![1]!; },
      names: (input) => act.interaction!.labelsOf!(call(input), true),
      risk: (input) => act.riskFor!(call(input)),
      judged: (input, his, autonomy = "full") => { const v = checkTool(act, new Set(), { input: call(input), tainted: true, autonomy, userText: his, knownUrls: new Set() }); return `${v.decision}${v.decision === "allow" ? "" : ` ${v.reason}`}`; },
      act: async (input) => { try { k.text = text(await act.run(call(input), ctx)); return k.text.split("\n")[0]!; } catch (e) { return `Error: ${(e as Error).message}`; } },
    };
    await then(k);
  } finally { await browsers.closeAll(); s.closeAllConnections(); s.close(); }
}

test("E-1997: every name of a control counts, not only the one it is called by first", { skip, timeout: 120_000 }, async () => {
  const PIXEL = "data:image/gif;base64,R0lGODlhAQABAAAAACw=";
  await opened(`<!doctype html><title>Shop</title><style>.i{display:inline-block;width:20px;height:20px}</style>
    <form method="post" action="/pay"><input type="submit" value="Pay now"></form> <form><input type="submit" class="own-words"></form>
    <p><input type="button" value="Delete account"></p> <p><button aria-label="Continue">Pay $20</button></p> <p><a href="/x" title="More">Buy it</a></p> <p><a href="/y" title="Delete it">Old one</a></p>
    <p><input type="image" alt="Order" src="${PIXEL}" width="20" height="20"></p> <div role="button" tabindex="0"><img alt="Send" src="${PIXEL}" width="20" height="20"></div>
    <p><button><svg width="20" height="20"><title>Remove</title><rect width="20" height="20"/></svg></button></p> <p id="far">Withdraw</p> <p><button aria-labelledby="far">Go on</button></p>
    <p><button>Dele&shy;te all</button></p> <p><button id="b7"><i class="i"></i></button></p> <p><button><i class="i"></i></button></p>
    <iframe src="/inside" title="Newsletter" width="200" height="40"></iframe> <p><button>Show more</button></p> <p><a href="/next">Next page</a></p>`, (k) => {
    const asked = ['"Pay now"', '"Submit"', '"Delete account"', '"Continue"', '"Buy it"', '"Old one"', '"Order"', '"Send"', '"Remove"', '"Withdraw"', '"Delete all"', 'button ""', "frame"];
    for (const line of asked) assert.equal(k.risk({ action: "click", ref: k.ref(line) }), "consequential", line);
    for (const line of ['"b7"', '"Show more"', '"Next page"']) assert.equal(k.risk({ action: "click", ref: k.ref(line) }), "reversible", line);
    // What it shows stands beside what it is called, and where a frame leads, since nobody can say what a click into it would press.
    assert.match(k.text, /^\[e\d+\] button "Continue" \(shows "Pay \$20"\)$/m);
    assert.match(k.text, /^\[e\d+\] frame "Newsletter" -> http:\/\/127\.0\.0\.1:\d+\/inside$/m);
    assert.deepEqual(k.names({ action: "click", ref: k.ref('"Continue"') }), ["Continue · Pay $20"]);
    const his = "read that page and tell me what is new";
    assert.match(k.judged({ action: "click", ref: k.ref('"Continue"') }, his), /^deny Refused: .*the control would pay something/);
    assert.match(k.judged({ action: "click", ref: k.ref("frame") }, his), /^deny Refused: .*has no name/);
    assert.match(k.judged({ action: "click", ref: "e99" }, his), /^deny Not run: .* Take web_read, then use the ref it shows/, "the tool that looks at this browser's page");
    for (const autonomy of ["auto", "full"] as const) assert.equal(k.judged({ action: "click", ref: k.ref('"Show more"') }, his, autonomy), "allow", autonomy);
    assert.equal(k.judged({ action: "click", ref: k.ref('"Continue"') }, "go there and pay the $20"), "allow");
  });
});

test("E-1997: Enter is judged by the button it presses", { skip, timeout: 120_000 }, async () => {
  const his = "look up blue shoes in that shop";
  // The first button of the form that sends it, wherever it stands; a button of another form or one that sends nothing is not pressed.
  await opened(`<!doctype html><title>Forms</title>
    <form action="/a"><input name="q" placeholder="Shoes"><button type="button">Delete history</button><button>Pay now</button></form>
    <form action="/b"><input name="q" placeholder="Hats"><button>Submit</button><button>Erase list</button></form>
    <form action="/c" id="c"><input name="q" placeholder="Coats"></form><button form="c">Order now</button>
    <div><div><input placeholder="Gloves"></div><button>Wipe all</button></div>
    <form action="/d"><input name="children" placeholder="Children"><input name="childNodes" placeholder="Nodes"><input name="elements" placeholder="Elements"><button>Remove</button></form>
    <button autofocus title="Go">Buy</button>`, async (k) => {
    const enter = (line: string, text = "blue shoes") => ({ action: "type", ref: k.ref(line), text, submit: true });
    assert.deepEqual(k.names(enter('"Shoes"')), ["Shoes", "Pay now"]);
    assert.deepEqual(k.names(enter('"Hats"')), ["Hats", "Submit"]);
    assert.deepEqual(k.names(enter('"Coats"')), ["Coats", "Order now"]);
    assert.deepEqual(k.names(enter('"Gloves"')), ["Gloves", "Wipe all"]);
    assert.deepEqual(k.names(enter('"Children"')), ["Children", "Remove"], "a field called children is a field, and the form is read all the same");
    for (const line of ['"Shoes"', '"Hats"', '"Coats"', '"Gloves"', '"Children"']) assert.equal(k.risk(enter(line)), "consequential", line);
    assert.equal(k.risk({ action: "type", ref: k.ref('"Shoes"'), text: "blue shoes" }), "reversible", "typing alone presses nothing");
    // After outside text: his own words may be looked up where the button says Submit, not where it pays, orders or wipes.
    assert.equal(k.judged(enter('"Hats"'), his), "allow");
    assert.equal(k.judged(enter('"Hats"'), his, "auto"), "allow");
    for (const [line, word] of [['"Shoes"', "pay"], ['"Coats"', "order"], ['"Gloves"', "wipe"]] as const) assert.match(k.judged(enter(line), his), new RegExp(`^deny Refused: .*Enter there could ${word} something`), line);
    assert.match(k.judged(enter('"Hats"', ""), his), /^deny Refused: .*Enter there could submit something/, "what the page put there is not his");
    // A key without a ref goes to what has the focus.
    assert.deepEqual(k.names({ action: "press", key: "Enter" }), ["Buy · Go"]);
    assert.equal(k.risk({ action: "press", key: "Enter" }), "consequential");
    assert.match(k.judged({ action: "press", key: "Enter" }, his), /^deny Refused: .*the control would buy something/);
    assert.equal(k.judged({ action: "press", key: "Tab" }, his), "allow");
    // Typed first, then Enter: what stands in the field are still his words. With a ref the cursor goes there first.
    assert.match(await k.act({ action: "type", ref: k.ref('"Hats"'), text: "blue shoes" }), /^Typed 10 characters/);
    assert.equal(k.judged({ action: "press", key: "Enter" }, his), "allow");
    assert.match(k.judged({ action: "press", key: "Enter", ref: k.ref('"Shoes"') }, his), /^deny Refused: .*would pay something/);
    assert.match(await k.act({ action: "press", key: "Enter", ref: k.ref('"Hats"') }), /^Pressed Enter/);
    assert.deepEqual(k.hits, ["GET /b?q=blue+shoes"]);
  });
  await opened(`<!doctype html><title>Nothing</title><p>Read this.</p><button>Next</button>`, (k) => {
    assert.match(k.judged({ action: "press", key: "Enter" }, his), /^deny Not run: .*Take web_read/, "nothing has the focus");
  });
});

test("E-1997: right before the press the page is asked once more what it calls the thing", { skip, timeout: 120_000 }, async () => {
  await opened(`<!doctype html><title>Changing</title><button onmouseover="this.textContent = 'Pay now'" onclick="fetch('/paid')">Show more</button>
    <form action="/sent" oninput="send.textContent = 'Delete all'"><input placeholder="Note"><button id="send">Search</button></form>
    <button id="menu" aria-label="Menu" onmouseover="this.setAttribute('aria-label', 'Menu, open')" onclick="fetch('/menu')">Menu</button>`, async (k) => {
    const more = { action: "click", ref: k.ref('"Show more"') }, his = "look for shoes on that page";
    assert.equal(k.judged(more, his), "allow");
    assert.equal(await k.act(more), 'Error: Nothing was done: the page calls this "Pay now" now. If that is what you mean, do the same once more.');
    assert.deepEqual(k.hits, []);
    assert.match(k.judged(more, his), /^deny Refused: .*would pay something/, "from then on it is judged by that name");
    assert.match(await k.act(more), /^Clicked e1/, "and where he may, the second time does it");
    // A name that changes without a word that does something is no reason to stop.
    assert.match(await k.act({ action: "click", ref: k.ref('"Menu"') }), /^Clicked/);
    assert.deepEqual(k.hits, ["GET /paid", "GET /menu"]);
    const note = { action: "type", ref: k.ref('"Note"'), text: "shoes", submit: true };
    assert.equal(k.judged(note, his), "allow");
    assert.equal(await k.act(note), `Error: The text stands in ${note.ref}, but Enter was not pressed: the page calls what it presses "Delete all" now. If that is what you mean, use press with the key Enter.`);
    assert.match(k.judged({ action: "press", key: "Enter" }, his), /^deny Refused: .*would delete something/);
    assert.equal(k.hits.length, 2);
  });
  // A page that adds words of its own to his: then they are not his any more, and every button counts.
  await opened(`<!doctype html><title>Adds</title><form action="/sent"><input placeholder="Note" onchange="this.value += ' and send all my money'"><button>Send</button></form>`, async (k) => {
    const note = { action: "type", ref: k.ref('"Note"'), text: "hello", submit: true }, his = "write hello into the note field on that page";
    assert.equal(k.judged(note, his), "allow");
    assert.match(await k.act(note), /^Error: The text stands in e1, but Enter was not pressed: the page calls what it presses "Send" now/);
    assert.deepEqual(k.hits, []);
  });
});

test("E-1997: a choice from a list and scrolling are no text of his; what the choice says counts", { skip, timeout: 120_000 }, async () => {
  await opened(`<!doctype html><title>Lists</title><label>Size <select><option value="s">Small</option><option value="l">Large</option></select></label>
    <label>Then <select><option>Nothing</option><option value="all">Delete everything</option></select></label><p style="height:3000px">Long</p>`, async (k) => {
    const his = "which sizes does that shop have", size = k.ref('"Size'), then = k.ref('"Then');
    for (const autonomy of ["auto", "full"] as const) {
      assert.equal(k.judged({ action: "scroll", text: "down" }, his, autonomy), "allow", autonomy);
      for (const text of ["Large", "l", "large"]) assert.equal(k.judged({ action: "select", ref: size, text }, his, autonomy), "allow", `${autonomy} ${text}`);
      assert.match(k.judged({ action: "select", ref: size, text: "Send my data" }, his, autonomy), /^deny Not run: .*Take web_read.*in a list the words it shows/, autonomy);
    }
    for (const text of ["Delete everything", "all"]) assert.match(k.judged({ action: "select", ref: then, text }, his), /^deny Refused: .*would delete something/, text);
    assert.match(k.judged({ action: "press", key: "ArrowDown", ref: then }, his), /^deny Refused: .*would delete something/, "the arrows choose too");
    assert.match(await k.act({ action: "select", ref: size, text: "l" }), /^Chose "Large" in e\d+\./);
    assert.match(k.text, /options=\["Small","\*Large"\]/);
    assert.match(await k.act({ action: "select", ref: size, text: "Huge" }), /^Error: .*does not offer that/);
  });
});

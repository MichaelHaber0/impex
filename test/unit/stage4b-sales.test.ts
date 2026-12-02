// Stage 4b: the sales engine over three weeks with restarts, a lost send, opt-outs and a damaged file. The point:
// however the process dies, nobody gets the same email twice and nobody who asked to stop is mailed again (B-02, B-03).
// Piece-by-piece tests are in sales.test.ts; these run a whole campaign against a fake Gmail that keeps its own SENT folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { emptyState, isSuppressed, loadSales, saveSales, type Lead } from "../../src/business/sales.ts";
import { createSalesEngine } from "../../src/business/engine.ts";

const DAY = 86_400_000;
const THU_10AM = Date.parse("2026-11-19T15:00:00Z"); // Thursday 10:00 in New York
const file = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-4b-sales-")), "business", "sales.json");
const lead = (email: string, o: Partial<Lead> = {}): Lead => ({ email, company: email.split("@")[1]!.split(".")[0]!, domain: email.split("@")[1]!, kind: "linen store", place: "Columbus, OH", status: "new", foundAt: new Date(THU_10AM).toISOString(), ...o });

/** A Gmail with a real SENT folder: everything that was handed to it is in the folder, even when the answer was lost. */
function world() {
  const folder: Array<{ id: string; to: string; threadId: string; subject: string; at: number }> = [];
  const inbox: Array<{ id: string; threadId: string; from: string; subject: string; text: string }> = [];
  const w = {
    folder, inbox, loseNextSendTo: undefined as string | undefined, sends: 0,
    count: (to: string) => folder.filter((m) => m.to === to).length,
    async profile() { return { emailAddress: "saunderswholesalesales@gmail.com" }; },
    async listIds(q: string) {
      if (q.startsWith("in:sent")) { const to = /to:(\S+)/.exec(q)?.[1]; return folder.filter((m) => m.to === to).map((m) => m.id); }
      return [];
    },
    async search() { return inbox.map((m) => ({ ...m, date: "", snippet: "", unread: true })); },
    async read(id: string) {
      const m = inbox.find((x) => x.id === id);
      const s = folder.find((x) => x.id === id);
      return { id, threadId: m?.threadId ?? s?.threadId ?? `t-${id}`, from: m?.from ?? "", to: s?.to ?? "", cc: "", subject: m?.subject ?? s?.subject ?? "", date: "", text: m?.text ?? "", attachments: [], labels: [], messageId: `<${id}@mail>` };
    },
    async send(mail: Record<string, any>) { // eslint-disable-line @typescript-eslint/no-explicit-any
      w.sends++;
      const id = `s${folder.length + 1}`;
      const threadId = mail.replyTo?.threadId ?? `t-${id}`;
      folder.push({ id, to: mail.to, threadId, subject: mail.subject, at: 0 });
      if (w.loseNextSendTo === mail.to) { w.loseNextSendTo = undefined; throw new Error("Gmail send request failed: socket hang up"); }
      return { id, threadId };
    },
  };
  return w;
}

/** Every tick builds a NEW engine: a restart each time, so nothing may live only in memory. */
function tick(f: string, gmail: unknown, now: number, complete: (s: string, t: string) => Promise<string> = async () => "") {
  return createSalesEngine({
    file: f, gmail: gmail as any, address: "123 Main St, Elizabeth, NJ 07201", maxPerDay: 25, waitingFor: [], now: () => now, rand: () => 0.9, log: () => {}, // eslint-disable-line @typescript-eslint/no-explicit-any
    complete, notify: async () => {}, fetch: (async () => new Response("")) as typeof fetch, sleep: async () => {},
  });
}

test("three weeks, a restart at every step, a send whose answer is lost and an opt-out: no one is mailed twice, the opt-out is never mailed again", async () => {
  const f = file();
  const st = emptyState(THU_10AM);
  const addrs = ["a@alpha.com", "b@beta.com", "c@gamma.com", "d@delta.com", "e@epsilon.com"];
  st.leads.push(...addrs.map((a) => lead(a)));
  saveSales(f, st);
  const g = world();
  g.loseNextSendTo = "c@gamma.com";
  let optedOut = false;
  const mailedAfterOptOut: string[] = [];

  for (let day = 0; day < 21; day++) {
    const at = THU_10AM + day * DAY;
    // A few ticks a day, each from a fresh process; a crashed send only surfaces as an error from that tick.
    for (let i = 0; i < 6; i++) {
      const e = tick(f, g, at + i * 20 * 60_000, async (_s, text) => (text.includes("remove me") ? '{"items":[{"kind":"stop","summary":"wants off"}]}' : ""));
      try { await e.sendNext(); } catch { /* the lost answer: the next tick settles it from the SENT folder */ }
    }
    if (day === 3 && !optedOut) {
      // b replies "remove me" after its first email went out.
      const b = loadSales(f, at).leads.find((l) => l.email === "b@beta.com")!;
      assert.ok(b.status === "sent" || b.status === "followed_up", `b was mailed by day 3 (${b.status})`);
      g.inbox.push({ id: "r1", threadId: b.threadId ?? "x", from: "b@beta.com", subject: "Re: hello", text: "remove me please" });
      await tick(f, g, at + 3 * 3_600_000, async () => '{"items":[{"kind":"stop","summary":"wants off"}]}').checkReplies();
      optedOut = true;
    }
    if (optedOut) mailedAfterOptOut.push(String(g.count("b@beta.com")));
  }

  for (const a of addrs) assert.ok(g.count(a) >= 1 && g.count(a) <= 2, `${a} got ${g.count(a)} emails (one intro, at most one follow-up)`);
  const firsts = g.folder.filter((m) => !m.subject.startsWith("Re:"));
  assert.equal(new Set(firsts.map((m) => m.to)).size, firsts.length, "one intro email per business");
  assert.equal(g.count("c@gamma.com") <= 2, true, "the lost send was found in the SENT folder, not repeated");
  assert.ok(new Set(mailedAfterOptOut).size === 1, `b's email count never changed after the opt-out: ${mailedAfterOptOut}`);
  const final = loadSales(f, THU_10AM + 22 * DAY);
  assert.equal(final.leads.find((l) => l.email === "b@beta.com")!.status, "unsubscribed");
  assert.ok(isSuppressed(final, "b@beta.com"));
  assert.ok(isSuppressed(final, "someone-else@beta.com"), "the opt-out covers the company's domain");
  assert.equal(final.leads.filter((l) => l.pending).length, 0, "nothing is left half-sent");
});

test("a damaged sales file stops the engine; nobody is mailed and the opt-out list is still there when the file is back", async () => {
  const f = file();
  const st = emptyState(THU_10AM);
  st.leads.push(lead("a@alpha.com"), lead("z@zeta.com", { status: "unsubscribed" }));
  saveSales(f, st);
  const g = world();
  await tick(f, g, THU_10AM).sendNext(); // a@alpha gets its intro
  assert.equal(g.count("a@alpha.com"), 1);
  const good = fs.readFileSync(f, "utf8");
  // A half-synced read (the folder lives in OneDrive): the file is cut off.
  fs.writeFileSync(f, good.slice(0, Math.floor(good.length / 2)));
  const before = g.sends;
  for (let i = 0; i < 3; i++) await assert.rejects(tick(f, g, THU_10AM + (i + 1) * 3_600_000).sendNext(), /unreadable/);
  await assert.rejects(tick(f, g, THU_10AM).checkReplies(), /unreadable/);
  assert.equal(g.sends, before, "no mail while the state cannot be read");
  assert.equal(fs.readFileSync(f, "utf8"), good.slice(0, Math.floor(good.length / 2)), "the damaged file is left as it is");
  assert.ok(fs.readdirSync(path.dirname(f)).some((n) => n.includes(".corrupt-")), "and a copy is set aside for repair");
  fs.writeFileSync(f, good); // Michael (or OneDrive) puts the file back
  const back = loadSales(f, THU_10AM);
  assert.equal(back.leads.find((l) => l.email === "z@zeta.com")!.status, "unsubscribed");
  assert.equal(back.leads.find((l) => l.email === "a@alpha.com")!.status, "sent");
  assert.equal(await tick(f, g, THU_10AM + 3_600_000).sendNext(), "nothing to send");
  assert.equal(g.count("a@alpha.com"), 1);
  assert.equal(g.count("z@zeta.com"), 0);
});

test("a reply handled before a crash is not answered twice; a model error on a later reply keeps what was already done", async () => {
  const f = file();
  const sentAt = new Date(THU_10AM - DAY).toISOString();
  const st = emptyState(THU_10AM);
  st.leads.push(lead("q@qq.com", { status: "sent", sentAt, threadId: "tq" }), lead("n@nn.com", { status: "sent", sentAt, threadId: "tn" }), lead("x@xx.com", { status: "sent", sentAt, threadId: "tx" }));
  saveSales(f, st);
  const g = world();
  g.inbox.push(
    { id: "1", threadId: "tq", from: "q@qq.com", subject: "Re: x", text: "How many sets in a case?" },
    { id: "2", threadId: "tn", from: "n@nn.com", subject: "Re: x", text: "unsubscribe" },
    { id: "3", threadId: "tx", from: "x@xx.com", subject: "Re: x", text: "hmm what" },
  );
  const answer = '{"items":[{"kind":"question","summary":"case size","answer":"Hi, each case of our bamboo 6-piece sheet sets holds 12 sets, at $180 a case ($15 a set). You can order online at saunderswholesale.com/products."}]}';
  const model = async (_s: string, text: string) => {
    if (text.includes("How many sets")) return answer;
    if (text.includes("unsubscribe")) return '{"items":[{"kind":"stop"}]}';
    throw new Error("model overloaded");
  };
  await assert.rejects(tick(f, g, THU_10AM, model).checkReplies(), /overloaded/);
  for (let i = 0; i < 3; i++) await assert.rejects(tick(f, g, THU_10AM, model).checkReplies(), /overloaded/); // each retry is a restart
  assert.equal(g.count("q@qq.com"), 1, "the question was answered once, not once per retry");
  assert.ok(isSuppressed(loadSales(f, THU_10AM), "n@nn.com"));
  assert.equal(g.count("n@nn.com"), 0);
});

test("timers that fire together are run one after the other (the caller's chain), so a lead is mailed once", async () => {
  const f = file();
  const st = emptyState(THU_10AM);
  st.leads.push(lead("a@alpha.com"));
  saveSales(f, st);
  const g = world();
  const slow = Object.assign(Object.create(g), { send: async (m: Record<string, unknown>) => { await new Promise((r) => setTimeout(r, 15)); return g.send(m as never); } });
  // The runner in engine.ts chains every step on one promise: 'one step at a time: the steps share one state file'.
  // The engine itself is not re-entrant (two overlapping sendNext on one file would both send), so this is the contract.
  let chain: Promise<unknown> = Promise.resolve();
  const results: string[] = [];
  const run = (fn: () => Promise<string>) => { chain = chain.then(async () => void results.push(await fn())); };
  for (let i = 0; i < 3; i++) run(() => tick(f, slow, THU_10AM + i * 60_000).sendNext());
  await chain;
  assert.equal(g.count("a@alpha.com"), 1, results.join(", "));
  assert.deepEqual(results.slice(1), ["nothing to send", "nothing to send"]);
});

test("an answer whose send fails is handed to Michael and saved even when the notice fails too (audit P9)", async () => {
  const f = file();
  const st = emptyState(THU_10AM);
  st.leads.push(lead("q@qq.com", { status: "sent", sentAt: new Date(THU_10AM - DAY).toISOString(), threadId: "tq" }));
  saveSales(f, st);
  const g = world();
  g.inbox.push({ id: "1", threadId: "tq", from: "q@qq.com", subject: "Re: x", text: "How many sets in a case?" });
  g.send = async () => { g.sends++; throw new Error("Gmail send request failed: socket hang up"); };
  const answer = '{"items":[{"kind":"question","summary":"case size","answer":"Hi, each case of our bamboo 6-piece sheet sets holds 12 sets, at $180 a case ($15 a set). You can order online at saunderswholesale.com/products."}]}';
  const engine = createSalesEngine({
    file: f, gmail: g as any, address: "123 Main St, Elizabeth, NJ 07201", maxPerDay: 25, waitingFor: [], now: () => THU_10AM, rand: () => 0.9, log: () => {}, // eslint-disable-line @typescript-eslint/no-explicit-any
    complete: async () => answer, notify: async () => { throw new Error("push service down"); }, fetch: (async () => new Response("")) as typeof fetch, sleep: async () => {},
  });
  await assert.rejects(engine.checkReplies(), /push service down/);
  const saved = loadSales(f, THU_10AM).leads[0]!;
  assert.equal(saved.status, "handed_off");
  assert.match(saved.note ?? "", /could not be confirmed/);
  // The next run does not answer again.
  await tick(f, g, THU_10AM, async () => answer).checkReplies();
  assert.equal(g.sends, 1);
});

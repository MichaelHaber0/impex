import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  addLeads, bouncedAddress, checkBody, controlFile, dailyCap, emptyState, extractEmails, fallbackBody, followUpBody, footer, inSendWindow, isBounce, isSalesSendDay,
  isSuppressed, loadSales, nextAction, nextQuery, nyTime, parseTriage, pickVariant, saveSales, suppress, tooManyBounces, weeklyReport, type Lead,
} from "../../src/business/sales.ts";
import { createSalesEngine } from "../../src/business/engine.ts";
import { salesTools } from "../../src/business/tools.ts";
import { groupsFor } from "../../src/brain/intent.ts";

const THU_10AM = Date.parse("2026-11-19T15:00:00Z"); // Thursday 10:00 in New York
const DAY = 86_400_000;
const lead = (o: Partial<Lead> = {}): Lead => ({ email: "owner@corner-linens.com", company: "Corner Linens", domain: "corner-linens.com", kind: "linen store", place: "Columbus, OH", status: "new", foundAt: new Date(THU_10AM).toISOString(), ...o });
const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-sales-")), "business", "sales.json");

test("leads: one per address and per company domain; suppressed addresses and domains never come back", () => {
  const st = emptyState(THU_10AM);
  const base = { company: "A", kind: "linen store", place: "Columbus, OH" };
  assert.equal(addLeads(st, [{ ...base, email: "Owner@Corner-Linens.com", domain: "corner-linens.com" }, { ...base, email: "sales@corner-linens.com", domain: "corner-linens.com" }], THU_10AM), 1);
  assert.equal(st.leads[0]!.email, "owner@corner-linens.com");
  suppress(st, "boss@shop.com");
  assert.ok(isSuppressed(st, "other@shop.com")); // a company domain is suppressed as a whole
  suppress(st, "joe@gmail.com");
  assert.ok(isSuppressed(st, "joe@gmail.com"));
  assert.ok(!isSuppressed(st, "ann@gmail.com")); // ...but never all of Gmail
  assert.equal(addLeads(st, [{ ...base, email: "x@shop.com", domain: "shop.com" }, { ...base, email: "not-an-email", domain: "z.com" }], THU_10AM), 0);
});

test("hours and limits: Sunday through Friday 9 to 4 New York time; 10 a day the first week, 5 more each week, capped", () => {
  assert.deepEqual(nyTime(THU_10AM), { day: 4, hour: 10, date: "2026-11-19" });
  assert.ok(inSendWindow(THU_10AM));
  assert.ok(!inSendWindow(Date.parse("2026-11-19T21:00:00Z"))); // 16:00
  assert.ok(!inSendWindow(Date.parse("2026-11-21T15:00:00Z"))); // Saturday
  assert.ok(inSendWindow(Date.parse("2026-11-22T14:00:00Z"))); // Sunday 09:00 EST
  assert.ok(inSendWindow(Date.parse("2026-07-05T13:00:00Z"))); // Sunday 09:00 EDT
  assert.ok(isSalesSendDay(Date.parse("2026-11-21T04:59:59.999Z"))); // Friday 23:59 EST
  assert.ok(!isSalesSendDay(Date.parse("2026-11-21T05:00:00.000Z"))); // Saturday midnight EST
  assert.ok(!isSalesSendDay(Date.parse("2026-07-05T03:59:59.999Z"))); // Saturday 23:59 EDT
  assert.ok(isSalesSendDay(Date.parse("2026-07-05T04:00:00.000Z"))); // Sunday midnight EDT
  const st = emptyState(THU_10AM);
  assert.equal(dailyCap(st, THU_10AM, 25), 10);
  assert.equal(dailyCap(st, THU_10AM + 15 * DAY, 25), 20);
  assert.equal(dailyCap(st, THU_10AM + 70 * DAY, 25), 25);
});

test("next email: a due follow-up (5 days on) before a new store; never a second follow-up", () => {
  const st = emptyState(THU_10AM);
  st.leads.push(lead({ email: "a@a.com", status: "sent", sentAt: new Date(THU_10AM - 3 * DAY).toISOString() }), lead({ email: "b@b.com" }));
  assert.equal(nextAction(st, THU_10AM)?.lead.email, "b@b.com");
  assert.deepEqual(nextAction(st, THU_10AM + 2 * DAY)?.type, "follow");
  st.leads[0]!.status = "followed_up";
  st.leads[1]!.status = "sent";
  st.leads[1]!.sentAt = new Date(THU_10AM).toISOString();
  assert.equal(nextAction(st, THU_10AM + DAY), undefined);
});

test("wording checks: the fallback and follow-up pass; invented numbers, other links, hype and health claims fail", () => {
  assert.deepEqual(checkBody(fallbackBody(lead())), []);
  assert.deepEqual(checkBody(followUpBody(lead()), { minWords: 15 }), []);
  const ok = "Hi Corner Linens team, I saw you carry home goods in Columbus. Saunders Wholesale is a family-run bedding wholesaler shipping from NJ since the 1980s. Our bamboo 6-piece sheet sets are $180 a case of 12, and plush blankets are $200 a case of 10. Email support@saunderswholesale.com or see saunderswholesale.com/products. Do you carry bedding today?";
  assert.deepEqual(checkBody(ok), []);
  assert.ok(checkBody(ok.replace("$180", "$99")).some((p) => p.includes("99")));
  assert.ok(checkBody(`${ok} See bedding-deals.com.`).some((p) => p.includes("link")));
  assert.ok(checkBody(`${ok} Guaranteed to sell!`).length);
  assert.ok(checkBody(`${ok} The pillow helps snoring.`).length);
  assert.ok(checkBody(`${ok} Hi [Name]`).length);
  assert.ok(checkBody("Hi, buy sheets.").includes("too short"));
  const f = footer("123 Main St, Elizabeth, NJ 07201");
  assert.match(f, /no thanks/);
  assert.match(f, /123 Main St/);
});

test("finding emails on a store's page: obfuscated ones too, junk dropped, the store's own domain first", () => {
  const html = `<a href="mailto:hello@gmail.com">x</a> info [at] cornerlinens.com <img src="logo@2x.png"> no-reply@cornerlinens.com u@sentry.io sales&#64;cornerlinens.com`;
  const got = extractEmails(html, "www.cornerlinens.com");
  assert.deepEqual(got.slice(0, 2).sort(), ["info@cornerlinens.com", "sales@cornerlinens.com"]);
  assert.ok(got.includes("hello@gmail.com"));
  assert.ok(!got.some((e) => /no-reply|png|sentry/.test(e)));
});

test("answers: sorted from model JSON (junk is 'other'); bounces recognised with the address that failed", () => {
  assert.equal(parseTriage('{"items":[{"kind":"stop","summary":"No thanks"}]}').kind, "stop");
  assert.equal(parseTriage("I think this is a question").kind, "other");
  assert.equal(parseTriage('{"items":[{"kind":"buy now"}]}').kind, "other");
  assert.ok(isBounce("Mail Delivery Subsystem <mailer-daemon@googlemail.com>", "Delivery Status Notification (Failure)"));
  assert.ok(!isBounce("Ann <ann@shop.com>", "Re: Wholesale bamboo sheets"));
  assert.equal(bouncedAddress("Your message wasn't delivered to owner@corner-linens.com because the address couldn't be found"), "owner@corner-linens.com");
});

test("learning: the subject and store kind with the best answers are used most; bounces pause sending", () => {
  const st = emptyState(THU_10AM);
  for (let i = 0; i < 6; i++) st.leads.push(lead({ email: `c${i}@c.com`, variant: "c", kind: "dollar store", sentAt: "2026-11-01T00:00:00Z", status: i < 4 ? "handed_off" : "sent" }));
  for (let i = 0; i < 6; i++) st.leads.push(lead({ email: `a${i}@a.com`, variant: "a", sentAt: "2026-11-01T00:00:00Z", status: "sent" }));
  assert.equal(pickVariant(st, () => 0.9), "c");
  assert.equal(nextQuery(st, () => 0.1).kind, "dollar store");
  assert.ok(!tooManyBounces(st, THU_10AM));
  for (let i = 0; i < 3; i++) st.leads.push(lead({ email: `b${i}@b.com`, status: "bounced", sentAt: new Date(THU_10AM).toISOString(), repliedAt: new Date(THU_10AM).toISOString() }));
  assert.ok(tooManyBounces(st, THU_10AM));
});

test("weekly report: numbers, the stores handed to Michael, and what it still waits for", () => {
  const st = emptyState(THU_10AM);
  st.leads.push(lead({ status: "handed_off", sentAt: new Date(THU_10AM - DAY).toISOString(), repliedAt: new Date(THU_10AM).toISOString() }));
  st.sends.push({ at: new Date(THU_10AM - DAY).toISOString(), kind: "first" });
  const r = weeklyReport(st, THU_10AM, ["the Saunders Gmail sign-in"], { paused: { reason: "paused by Michael" } });
  assert.match(r, /1 intro emails/);
  assert.match(r, /Corner Linens \(owner@corner-linens.com\)/);
  assert.match(r, /waiting for: the Saunders Gmail sign-in/);
  assert.match(r, /Paused: paused by Michael/);
});

function fakeGmail(inbox: Array<{ id: string; threadId: string; from: string; subject: string; text: string }> = [], existing: string[] = []) {
  const sent: Array<Record<string, any>> = []; // eslint-disable-line @typescript-eslint/no-explicit-any
  return {
    sent,
    async profile() { return { emailAddress: "saunderswholesalesales@gmail.com" }; },
    async listIds(q: string) { return existing.some((e) => q.includes(e)) ? ["old"] : []; },
    async search() { return inbox.map((m) => ({ ...m, date: "", snippet: "", unread: true })); },
    async read(id: string) {
      const m = inbox.find((x) => x.id === id);
      return { id, threadId: m?.threadId ?? `t-${id}`, from: m?.from ?? "", to: "", cc: "", subject: m?.subject ?? "", date: "", text: m?.text ?? "", attachments: [], labels: [], messageId: `<${id}@mail>` };
    },
    async send(mail: Record<string, any>) { sent.push(mail); return { id: `s${sent.length}`, threadId: mail.replyTo?.threadId ?? `t-s${sent.length}` }; }, // eslint-disable-line @typescript-eslint/no-explicit-any
  };
}

function engine(o: { file: string; gmail?: ReturnType<typeof fakeGmail>; now: number; reply?: string; waitingFor?: string[]; fetch?: typeof fetch }) {
  const notes: string[] = [];
  const e = createSalesEngine({
    file: o.file, ...(o.gmail ? { gmail: o.gmail as any } : {}), address: "123 Main St, Elizabeth, NJ 07201", // eslint-disable-line @typescript-eslint/no-explicit-any
    complete: async () => o.reply ?? "", notify: async (t) => void notes.push(t), fetch: o.fetch ?? (async () => new Response("")),
    maxPerDay: 25, waitingFor: o.waitingFor ?? [], now: () => o.now, rand: () => 0.9, log: () => {}, sleep: async () => {},
  });
  return { e, notes };
}

test("engine: sends one email in hours with the footer; skips existing Saunders contacts; waits for setup; follow-up stays in the thread", async () => {
  const file = tmpFile();
  const st = emptyState(THU_10AM);
  st.leads.push(lead({ email: "known@oldcustomer.com", domain: "oldcustomer.com" }), lead());
  saveSales(file, st);
  const gmail = fakeGmail([], ["known@oldcustomer.com"]);
  assert.equal(await engine({ file, gmail, now: THU_10AM, waitingFor: ["the sign-in"] }).e.sendNext(), "waiting");
  assert.equal(await engine({ file, gmail, now: Date.parse("2026-11-21T15:00:00Z") }).e.sendNext(), "outside hours");
  const { e } = engine({ file, gmail, now: THU_10AM, reply: "Sure! Buy now, 50% off" }); // fails the checks: the fallback goes out
  assert.equal(await e.sendNext(), "existing contact skipped");
  assert.equal(await e.sendNext(), "sent first");
  assert.equal(gmail.sent.length, 1);
  assert.equal(gmail.sent[0]!.to, "owner@corner-linens.com");
  assert.match(gmail.sent[0]!.from, /^Saunders Wholesale <saunderswholesalesales@gmail.com>$/);
  assert.match(gmail.sent[0]!.body, /\$180 a case of 12[\s\S]*123 Main St[\s\S]*no thanks/);
  assert.ok(isSuppressed(loadSales(file, THU_10AM), "anyone@oldcustomer.com"));
  const later = engine({ file, gmail, now: THU_10AM + 6 * DAY });
  assert.equal(await later.e.sendNext(), "sent follow");
  assert.equal(gmail.sent[1]!.replyTo.threadId, "t-s1");
  assert.match(gmail.sent[1]!.subject, /^Re: /);
  assert.equal(await later.e.sendNext(), "nothing to send");
  // Paused by Michael: nothing goes out.
  fs.writeFileSync(controlFile(file), JSON.stringify({ paused: { reason: "x" } }));
  assert.equal(await later.e.sendNext(), "paused");
});

test("engine: replies — no thanks ends it, bounces suppress, simple questions are answered, interested stores go to Michael", async () => {
  const file = tmpFile();
  const st = emptyState(THU_10AM);
  const sentAt = new Date(THU_10AM - DAY).toISOString();
  st.leads.push(
    lead({ email: "no@a.com", domain: "a.com", company: "A", status: "sent", sentAt, threadId: "ta" }),
    lead({ email: "q@b.com", domain: "b.com", company: "B", status: "sent", sentAt, threadId: "tb" }),
    lead({ email: "buy@c.com", domain: "c.com", company: "C", status: "sent", sentAt, threadId: "tc" }),
    lead({ email: "gone@d.com", domain: "d.com", company: "D", status: "sent", sentAt, threadId: "td" }),
  );
  saveSales(file, st);
  const gmail = fakeGmail([
    { id: "1", threadId: "ta", from: "no@a.com", subject: "Re: x", text: "Please remove me." },
    { id: "2", threadId: "tb", from: "q@b.com", subject: "Re: x", text: "How many sets in a case?" },
    { id: "3", threadId: "tc", from: "buy@c.com", subject: "Re: x", text: "Send me 10 cases, net 30?" },
    { id: "4", threadId: "zz", from: "Mail Delivery Subsystem <mailer-daemon@googlemail.com>", subject: "Delivery Status Notification (Failure)", text: "wasn't delivered to gone@d.com because" },
    { id: "5", threadId: "other", from: "friend@x.com", subject: "hi", text: "unrelated" },
  ]);
  const answers: Record<string, string> = {
    "Please remove me.": '{"items":[{"kind":"stop","summary":"wants off"}]}',
    "How many sets in a case?": '{"items":[{"kind":"question","summary":"asks case size","answer":"Hi, each case of our bamboo 6-piece sheet sets holds 12 sets, at $180 a case ($15 a set). You can order online at saunderswholesale.com/products."}]}',
    "Send me 10 cases, net 30?": '{"items":[{"kind":"interested","summary":"wants 10 cases on terms"}]}',
  };
  const notes: string[] = [];
  const e = createSalesEngine({
    file, gmail: gmail as any, address: "123 Main St, Elizabeth, NJ 07201", maxPerDay: 25, waitingFor: [], now: () => THU_10AM, log: () => {}, fetch: async () => new Response(""), // eslint-disable-line @typescript-eslint/no-explicit-any
    complete: async (_s, text) => Object.entries(answers).find(([k]) => text.includes(k))?.[1] ?? "{}",
    notify: async (t) => void notes.push(t),
  });
  assert.equal(await e.checkReplies(), 4);
  const after = loadSales(file, THU_10AM);
  const status = (m: string) => after.leads.find((l) => l.email === m)!.status;
  assert.equal(status("no@a.com"), "unsubscribed");
  assert.ok(isSuppressed(after, "no@a.com"));
  assert.equal(status("q@b.com"), "answered");
  assert.equal(gmail.sent.length, 1);
  assert.equal(gmail.sent[0]!.to, "q@b.com");
  assert.equal(gmail.sent[0]!.replyTo.threadId, "tb");
  assert.equal(status("buy@c.com"), "handed_off");
  assert.equal(notes.length, 1);
  assert.match(notes[0]!, /C \(buy@c.com\)[\s\S]*wants 10 cases/);
  assert.equal(status("gone@d.com"), "bounced");
  assert.equal(await e.checkReplies(), 0); // each message is handled once
});

test("engine holds Saturday prospecting emails and customer replies, records opt-outs, then sends Sunday", async () => {
  const file = tmpFile();
  const st = emptyState(THU_10AM);
  st.leads.push(lead({ status: "sent", threadId: "question" }), lead({ email: "opt@example.com", domain: "example.com", status: "sent", threadId: "opt" }),
    lead({ email: "new@linen.example", domain: "linen.example" }));
  saveSales(file, st);
  const gmail = fakeGmail([
    { id: "question", threadId: "question", from: st.leads[0]!.email, subject: "Re: x", text: "How many sets in each case?" },
    { id: "opt-out", threadId: "opt", from: "opt@example.com", subject: "Re: x", text: "Please remove me." },
  ]);
  let now = Date.parse("2026-11-21T15:00:00Z");
  const e = createSalesEngine({
    file, gmail: gmail as any, address: "123 Main St, Elizabeth, NJ 07201", maxPerDay: 25, waitingFor: [], now: () => now,
    log: () => {}, fetch: async () => new Response(""), notify: async () => assert.fail("No outreach notification was expected"),
    complete: async (_system, input) => input.includes("Please remove me.") ? JSON.stringify({ items: [{ kind: "stop" }] }) :
      JSON.stringify({ items: [{ kind: "question", answer: "Hi, each case of our bamboo 6-piece sheet sets holds 12 sets and you can order online at saunderswholesale.com/products." }] }),
  });
  assert.equal(await e.sendNext(), "outside hours");
  assert.equal(await e.checkReplies(), 1);
  assert.equal(gmail.sent.length, 0);
  assert.deepEqual(loadSales(file, now).processed, ["opt-out"]);
  assert.ok(isSuppressed(loadSales(file, now), "opt@example.com"));
  now += DAY;
  assert.equal(await e.checkReplies(), 1);
  assert.equal(await e.checkReplies(), 0);
  assert.equal(await e.sendNext(), "sent first");
  assert.equal(gmail.sent.length, 2);
});

test("bounce recovery honors the last delivery failure, rechecks addresses, caps sends and holds again on a new bounce", async () => {
  const file = tmpFile();
  const friday = Date.parse("2026-11-20T20:00:00Z");
  const st = emptyState(friday - 9 * DAY);
  st.leads = Array.from({ length: 20 }, (_unused, i) => lead({ email: "owner@recent" + i + ".example", domain: "recent" + i + ".example",
    foundAt: new Date(friday - DAY).toISOString(), sentAt: new Date(friday - DAY + i * 1000).toISOString(),
    status: i < 5 ? "bounced" : "answered", ...(i < 5 ? { repliedAt: new Date(friday - i * 1800000).toISOString() } : {}) }));
  st.leads.push(...Array.from({ length: 6 }, (_unused, i) => lead({ email: "owner@new" + i + ".example", domain: "new" + i + ".example" })));
  saveSales(file, st);
  const gmail = fakeGmail();
  let now = Date.parse("2026-11-22T14:00:00Z");
  const e = createSalesEngine({ file, gmail: gmail as any, address: "123 Main St, Elizabeth, NJ 07201", maxPerDay: 25, waitingFor: [],
    now: () => now, log: () => {}, fetch: async () => assert.fail("No real requests were expected"), notify: async () => {}, complete: async () => "",
    verifyRecoveryContact: async (candidate) => candidate.domain !== "new0.example",
  });
  assert.equal(await e.sendNext(), "bounces");
  const resumeAt = friday + 2 * DAY;
  assert.equal(JSON.parse(fs.readFileSync(controlFile(file), "utf8")).paused.until, new Date(resumeAt).toISOString());
  now = resumeAt - 1;
  assert.equal(await e.sendNext(), "paused");
  assert.equal(gmail.sent.length, 0);
  now = resumeAt;
  assert.equal(await e.sendNext(), "contact verification failed");
  for (let i = 0; i < 3; i++) assert.equal(await e.sendNext(), "sent first");
  assert.equal(await e.sendNext(), "daily cap");
  assert.equal(gmail.sent.length, 3);
  const after = loadSales(file, now);
  const bounced = after.leads.find((item) => item.domain === "new1.example")!;
  bounced.status = "bounced";
  bounced.repliedAt = new Date(++now).toISOString();
  saveSales(file, after);
  assert.equal(await e.sendNext(), "bounces");
  assert.equal(gmail.sent.length, 3);
});

test("engine: finds independent stores near the next city on OpenStreetMap, reads their sites, keeps what the model calls a fit", async () => {
  const file = tmpFile();
  const osm = {
    elements: [
      { tags: { shop: "household_linen", name: "Corner Linens", website: "https://www.cornerlinens.com/" } },
      { tags: { shop: "variety_store", name: "Big Chain", website: "bigchain.com", email: "press@bigchain.com" } },
      { tags: { shop: "furniture", name: "On Yelp", website: "https://www.yelp.com/biz/x" } },
      { tags: { shop: "car", name: "Not a fit", website: "https://cars.com" } },
      { tags: { shop: "general", name: "Mail only", email: "hello@mailonly.com" } },
    ],
  };
  const pages: Record<string, string> = {
    "cornerlinens.com": `<title>Corner Linens | Home</title><p>Family linen shop since 1990</p><a href="/contact-us">Contact</a>`,
    "bigchain.com": `<title>Big Chain</title>`,
  };
  let query = "";
  const fetchStub = (async (u: string | URL, init?: RequestInit) => {
    const url = new URL(String(u));
    if (url.hostname === "overpass-api.de") {
      query = new URLSearchParams(String(init?.body)).get("data") ?? "";
      assert.match(new Headers(init?.headers).get("user-agent") ?? "", /^IMPEX/);
      return Response.json(osm);
    }
    if (url.pathname.startsWith("/contact")) return new Response("Write to owner@cornerlinens.com");
    const page = pages[url.hostname.replace(/^www\./, "")];
    return new Response(page ?? "", { status: page ? 200 : 404 });
  }) as typeof fetch;
  const { e } = engine({ file, now: THU_10AM, fetch: fetchStub, reply: '{"items":[{"host":"cornerlinens.com","fit":true,"company":"Corner Linens","hook":"a family linen shop since 1990"},{"host":"bigchain.com","fit":false},{"host":"mailonly.com","fit":true,"company":"Mail Only"}]}' });
  assert.equal(await e.prospect(), 2);
  assert.match(query, /\(40\.515,-74\.1279,40\.785,-73\.7721\)/); // a box around the first place: Brooklyn
  const st = loadSales(file, THU_10AM);
  assert.deepEqual(st.leads.map((l) => [l.email, l.company, l.kind]), [["owner@cornerlinens.com", "Corner Linens", "linen store"], ["hello@mailonly.com", "Mail Only", "general store"]]);
  assert.equal(st.leads[0]!.hook, "a family linen shop since 1990");
  assert.ok(st.tried.includes("bigchain.com") && !st.tried.includes("yelp.com") && !st.tried.includes("cars.com"));
  assert.equal(st.queryCursor, 1);
});

test("engine: the weekly report goes out Monday from 8:00 New York time, once", async () => {
  const file = tmpFile();
  saveSales(file, emptyState(THU_10AM));
  const mon7 = Date.parse("2026-11-23T12:00:00Z");
  const mon9 = Date.parse("2026-11-23T14:00:00Z");
  assert.equal(await engine({ file, now: mon7 }).e.maybeReport(), false);
  const r = engine({ file, now: mon9, waitingFor: ["the sign-in"] });
  assert.equal(await r.e.maybeReport(), true);
  assert.match(r.notes[0]!, /Saunders outreach, last 7 days/);
  assert.equal(await r.e.maybeReport(), false);
});

test("sales tools: status reads the numbers; pause and resume write the control file", async () => {
  const dir = path.dirname(path.dirname(tmpFile()));
  const [status, control] = salesTools({ dataDir: dir, hasGmailClient: false, maxPerDay: 25, now: () => THU_10AM });
  const ctx = {} as any; // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.match(String(await status!.run({}, ctx)), /Today: 0 of 10 emails sent/);
  assert.match(String(await control!.run({ action: "pause", days: 3 }, ctx)), /paused for 3 days/);
  assert.match(String(await status!.run({}, ctx)), /Paused: paused by Michael \(until 2026-11-22\)/);
  await control!.run({ action: "resume" }, ctx);
  assert.match(String(await status!.run({}, ctx)), /Running\./);
  assert.ok(groupsFor("how is the saunders outreach going?", [{ name: "sales", description: "", tools: [] }]).includes("sales"));
});

test("engine: a refused search is an error to retry later; Brave's API is used when its key is set", async () => {
  const file = tmpFile();
  const limited = engine({ file, now: THU_10AM, fetch: (async () => new Response("busy", { status: 429 })) as typeof fetch });
  await assert.rejects(limited.e.prospect(), /Overpass\) answered HTTP 429/);
  const seen: string[] = [];
  const e = createSalesEngine({
    file, braveKey: "k", maxPerDay: 25, waitingFor: [], now: () => THU_10AM, log: () => {}, notify: async () => {}, complete: async () => "{}",
    fetch: (async (u: string | URL, init?: RequestInit) => {
      seen.push(`${new URL(String(u)).hostname} ${new Headers(init?.headers).get("x-subscription-token") ?? ""}`);
      return String(u).includes("brave") ? Response.json({ web: { results: [] } }) : new Response("");
    }) as typeof fetch,
  });
  assert.equal(await e.prospect(), 0);
  assert.deepEqual(seen, ["api.search.brave.com k"]);
});

test("setup page API: Michael connects the Saunders Gmail by pasting the 127.0.0.1 address; address and keys are checked and saved", async () => {
  const { createSalesApi } = await import("../../src/business/web.ts");
  const { loadSalesSettings } = await import("../../src/business/sales.ts");
  const dir = path.dirname(path.dirname(tmpFile()));
  let changes = 0;
  const brevoCalls: string[] = [];
  const fetchStub = (async (u: string | URL, options?: RequestInit) => {
    const url = new URL(u);
    if (url.hostname === "api.brevo.com") {
      assert.equal(options?.method, "GET");
      assert.equal(options?.redirect, "error");
      const key = new Headers(options?.headers).get("api-key");
      brevoCalls.push(url.pathname);
      if (key?.startsWith("xkeysib-b") && url.pathname === "/v3/emailCampaigns") return Response.json({ message: key }, { status: 403 });
      return Response.json({ count: 0 });
    }
    if (String(u).includes("oauth2.googleapis.com/token")) return Response.json(String(u) && { refresh_token: "r-1", access_token: "a-1", expires_in: 3600 });
    if (String(u).includes("/profile")) return Response.json({ emailAddress: "saunderswholesalesales@gmail.com" });
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  const api = createSalesApi({ dataDir: dir, client: { clientId: "id", clientSecret: "secret" }, on: true, onChange: () => void changes++, fetch: fetchStub });
  const first = (await api("/v1/sales", "GET", undefined)).data as { waitingFor: string[]; gmail: unknown };
  assert.equal(first.gmail, null);
  assert.equal(first.waitingFor.length, 2);
  const start = (await api("/v1/sales/google", "POST", {})).data as { url: string };
  const auth = new URL(start.url);
  assert.equal(auth.searchParams.get("redirect_uri"), "http://127.0.0.1:53682/");
  assert.equal(auth.searchParams.get("scope"), "https://www.googleapis.com/auth/gmail.modify");
  assert.equal((await api("/v1/sales/google/finish", "POST", { pasted: "http://127.0.0.1:53682/?state=wrong&code=c" })).status, 400);
  assert.equal((await api("/v1/sales/google/finish", "POST", { pasted: "not a url" })).status, 400);
  const done = await api("/v1/sales/google/finish", "POST", { pasted: `http://127.0.0.1:53682/?state=${auth.searchParams.get("state")}&code=c&scope=x` });
  assert.equal(done.status, 200);
  assert.equal((done.data as { gmail: string }).gmail, "saunderswholesalesales@gmail.com");
  assert.equal(loadSalesSettings(dir, {}).gmailRefreshToken, "r-1");
  assert.equal((await api("/v1/sales/google/finish", "POST", { pasted: `http://127.0.0.1:53682/?state=${auth.searchParams.get("state")}&code=c` })).status, 400); // used once
  assert.equal((await api("/v1/sales/settings", "POST", { address: "Elizabeth" })).status, 400);
  assert.equal((await api("/v1/sales/settings", "POST", { brevoKey: "password123" })).status, 400);
  assert.equal((await api("/v1/sales/brevo/check", "POST", {})).status, 409);
  const saved = await api("/v1/sales/settings", "POST", { address: "PO Box 12, Elizabeth, NJ 07201", brevoKey: `xkeysib-${"a".repeat(64)}-abc` });
  assert.equal(saved.status, 200);
  assert.deepEqual((saved.data as { waitingFor: string[] }).waitingFor, []);
  assert.equal((saved.data as { brevoVerified: boolean }).brevoVerified, true);
  assert.deepEqual(brevoCalls, ["/v3/contacts", "/v3/emailCampaigns"]);
  const valid = loadSalesSettings(dir, {}).brevoKey;
  const rejected = "xkeysib-" + "b".repeat(45);
  const failed = await api("/v1/sales/settings", "POST", { brevoKey: rejected });
  assert.equal(failed.status, 422);
  assert.match(JSON.stringify(failed.data), /Email campaigns access/);
  assert.ok(!JSON.stringify(failed.data).includes(rejected));
  assert.equal(loadSalesSettings(dir, {}).brevoKey, valid);
  assert.equal((await api("/v1/sales/brevo/check", "POST", {})).status, 200);
  assert.equal(changes, 2);
  if (process.platform !== "win32") assert.equal(fs.statSync(path.join(dir, "business", "settings.json")).mode & 0o777, 0o600);
});

test("tell Claude: every message is saved for Claude; fixes run only where Claude Code may run; network trouble is not a bug", async () => {
  const { tellClaudeTool } = await import("../../src/self/claude.ts");
  const { isTransient } = await import("../../src/business/engine.ts");
  const dir = path.dirname(path.dirname(tmpFile()));
  const tool = tellClaudeTool({ root: dir, dataDir: dir, restart: () => {}, canRun: () => false });
  const ctx = { signal: new AbortController().signal } as any; // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.match(String(await tool.run({ message: "The outreach emails look great", fix: false }, ctx)), /Saved for Claude/);
  assert.match(String(await tool.run({ message: "The report shows 0 sent but 3 went out", fix: true }, ctx)), /can't run here right now/);
  const reports = fs.readdirSync(path.join(dir, "claude-reports"));
  assert.equal(reports.length, 2);
  assert.match(fs.readFileSync(path.join(dir, "claude-reports", reports.sort()[1]!), "utf8"), /# Fix request from Michael[\s\S]*0 sent but 3 went out/);
  assert.ok(isTransient("OpenStreetMap (Overpass) answered HTTP 504"));
  assert.ok(isTransient("fetch failed"));
  assert.ok(!isTransient("Cannot read properties of undefined (reading 'email')"));
  assert.ok(groupsFor("tell claude the weekly report is wrong", [{ name: "self", description: "", tools: [] }]).includes("self"));
});

test("busy outside services: a down Overpass server falls back to a mirror; Gmail's 429 is waited out, other errors are not", async () => {
  const { patientGmail, OVERPASS_SERVERS } = await import("../../src/business/engine.ts");
  const file = tmpFile();
  const hit: string[] = [];
  const { e } = engine({
    file, now: THU_10AM,
    fetch: (async (u: string | URL) => {
      const s = String(u);
      if (s.includes("/api/interpreter")) {
        hit.push(new URL(s).hostname);
        return s === OVERPASS_SERVERS[0] ? new Response("bad gateway", { status: 502 }) : Response.json({ elements: [] });
      }
      return new Response("");
    }) as typeof fetch,
  });
  assert.equal(await e.prospect(), 0);
  assert.deepEqual(hit, ["overpass-api.de", "overpass-api.de", "maps.mail.ru"]); // the main server is asked once more first
  let calls = 0;
  const waits: number[] = [];
  const g = patientGmail({
    async search() {
      calls++;
      if (calls < 3) throw new Error("Gmail search failed: HTTP 429 Too many concurrent requests for user.");
      return ["ok"];
    },
    async read() { throw new Error("Gmail read failed: HTTP 404"); },
  }, async (ms) => void waits.push(ms), () => 0.5);
  assert.deepEqual(await g.search(), ["ok"]);
  assert.deepEqual(waits, [2000, 6000]);
  await assert.rejects(g.read(), /404/);
  assert.equal(waits.length, 2);
});

test("overpass: one light statement over a box; chains and stores with no website or email are dropped in code", async () => {
  const { overpassQuery, osmStores } = await import("../../src/business/sales.ts");
  const q = overpassQuery(40.65, -73.95);
  assert.ok(!q.includes("around:"));
  assert.equal(q.match(/nwr/g)?.length, 1);
  assert.match(q, /^\[out:json\]\[timeout:25\];nwr\["shop"~"\^\(bed\|[^"]+\)\$"\]\["name"\]\([\d.,-]+\);out tags 500;$/);
  const stores = osmStores({
    elements: [
      { tags: { shop: "bed", name: "Indie Beds", website: "indiebeds.com" } },
      { tags: { shop: "bed", name: "Mattress Chain", brand: "Chain", website: "chain.com" } },
      { tags: { shop: "furniture", name: "Wikidata Chain", "brand:wikidata": "Q1", email: "a@wchain.com" } },
      { tags: { shop: "general", name: "No contact" } },
      { tags: { shop: "general", name: "Contact email", "contact:email": "Hi@Shop.com" } },
    ],
  });
  assert.deepEqual(stores.map((s) => s.host), ["indiebeds.com", "shop.com"]);
  assert.equal(stores[1]!.email, "hi@shop.com");
});

test("engine: a city's OpenStreetMap stores are cached for 7 days; a cut-off empty draft is asked again once with more room", async () => {
  const file = tmpFile();
  let overpass = 0;
  const fetchStub = (async (u: string | URL) => {
    if (String(u).includes("/api/interpreter")) {
      overpass++;
      return Response.json({ elements: [] });
    }
    return new Response("");
  }) as typeof fetch;
  const st = emptyState(THU_10AM);
  saveSales(file, st);
  await engine({ file, now: THU_10AM, fetch: fetchStub }).e.prospect();
  const s2 = loadSales(file, THU_10AM);
  s2.queryCursor = 0; // the same place again
  saveSales(file, s2);
  await engine({ file, now: THU_10AM + DAY, fetch: fetchStub }).e.prospect();
  assert.equal(overpass, 1);
  const s3 = loadSales(file, THU_10AM);
  s3.queryCursor = 0;
  saveSales(file, s3);
  await engine({ file, now: THU_10AM + 8 * DAY, fetch: fetchStub }).e.prospect();
  assert.equal(overpass, 2);

  const mail = tmpFile();
  const ms = emptyState(THU_10AM);
  ms.leads.push(lead());
  saveSales(mail, ms);
  const gmail = fakeGmail([], []);
  const budgets: number[] = [];
  const logs: Array<[string, Record<string, unknown> | undefined]> = [];
  const e = createSalesEngine({
    file: mail, gmail: gmail as any, address: "123 Main St, Elizabeth, NJ 07201", // eslint-disable-line @typescript-eslint/no-explicit-any
    complete: async (_s, _t, max) => (budgets.push(max), { text: "", stopReason: "max_tokens" }),
    notify: async () => {}, fetch: (async () => new Response("")) as typeof fetch,
    maxPerDay: 25, waitingFor: [], now: () => THU_10AM, rand: () => 0.9, log: (ev, d) => void logs.push([ev, d]),
  });
  assert.equal(await e.sendNext(), "sent first");
  assert.deepEqual(budgets, [4000, 8000]);
  assert.deepEqual(logs.find(([ev]) => ev === "sales_draft_rejected")?.[1], { problems: ["too short", "cut off at the token limit"], stopReason: "max_tokens" });
  assert.match(gmail.sent[0]!.body, /\$180 a case of 12/); // the template went out
});

test("engine: a draft cut off at the token limit is never sent, even when it passes the word checks", async () => {
  const mail = tmpFile();
  const ms = emptyState(THU_10AM);
  ms.leads.push(lead());
  saveSales(mail, ms);
  const gmail = fakeGmail([], []);
  const cut = "Hi Corner Linens team, I am writing from Saunders Wholesale, a family bedding wholesaler in New Jersey. We sell bamboo sheet sets, plush blankets and bamboo pillows to independent stores like yours, and we ship nationwide. Would bedding be a good fit for your shelves this season? I would be glad to send our";
  const e = createSalesEngine({
    file: mail, gmail: gmail as any, address: "123 Main St, Elizabeth, NJ 07201", // eslint-disable-line @typescript-eslint/no-explicit-any
    complete: async () => ({ text: cut, stopReason: "max_tokens" }),
    notify: async () => {}, fetch: (async () => new Response("")) as typeof fetch,
    maxPerDay: 25, waitingFor: [], now: () => THU_10AM, rand: () => 0.9, log: () => {},
  });
  assert.deepEqual(checkBody(cut), []);
  assert.equal(await e.sendNext(), "sent first");
  assert.equal(gmail.sent.length, 1);
  assert.ok(!gmail.sent[0]!.body.includes("glad to send our"));
  assert.match(gmail.sent[0]!.body, /\$180 a case of 12/);
});

test("an unreadable sales file is kept and refused, never replaced by an empty state that forgets opt-outs (audit B-03)", () => {
  const file = tmpFile();
  assert.equal(loadSales(file, THU_10AM).leads.length, 0); // no file yet: a fresh start
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{"leads": [');
  assert.throws(() => loadSales(file, THU_10AM), /unreadable/);
  assert.equal(fs.readFileSync(file, "utf8"), '{"leads": [');
  assert.ok(fs.readdirSync(path.dirname(file)).some((n) => n.includes(".corrupt-")));
});

// --- B-02: a send is recorded before it happens, and an unknown outcome is checked, never resent blindly ---

function flakyGmail(o: { sendError?: string; sentFolder?: string[] }) {
  const g = fakeGmail();
  const base = g.send;
  let fail = o.sendError;
  return Object.assign(g, {
    sentFolder: o.sentFolder ?? [],
    queries: [] as string[],
    async listIds(q: string) { this.queries.push(q); return q.startsWith("in:sent") ? this.sentFolder : []; },
    async send(mail: Record<string, any>) { // eslint-disable-line @typescript-eslint/no-explicit-any
      if (fail) { const m = fail; fail = undefined; g.sent.push({ ...mail, lost: true }); throw new Error(m); }
      return base(mail);
    },
  });
}

function salesEngine(file: string, gmail: unknown, now: () => number, extra: Partial<Parameters<typeof createSalesEngine>[0]> = {}) {
  return createSalesEngine({
    file, gmail: gmail as any, address: "123 Main St, Elizabeth, NJ 07201", maxPerDay: 25, waitingFor: [], now, rand: () => 0.9, log: () => {}, // eslint-disable-line @typescript-eslint/no-explicit-any
    complete: async () => "", notify: async () => {}, fetch: (async () => new Response("")) as typeof fetch, sleep: async () => {}, ...extra,
  });
}

test("B-02: a send whose answer is lost is found in the SENT folder and recorded, not sent again", async () => {
  const file = tmpFile();
  const st = emptyState(THU_10AM);
  st.leads.push(lead());
  saveSales(file, st);
  const gmail = flakyGmail({ sendError: "Gmail send request failed: socket hang up" });
  let now = THU_10AM;
  const e = salesEngine(file, gmail, () => now);
  await assert.rejects(e.sendNext(), /socket hang up/);
  const mid = loadSales(file, now).leads[0]!;
  assert.equal(mid.pending?.kind, "first"); // saved before the send
  assert.equal(await e.sendNext(), "checking an earlier send"); // SENT folder empty, too soon to call it lost
  gmail.sentFolder = ["s-lost"]; // Gmail did send it
  now += 15 * 60_000;
  assert.notEqual(await e.sendNext(), "sent first");
  const after = loadSales(file, now).leads[0]!;
  assert.equal(after.status, "sent");
  assert.equal(after.pending, undefined);
  assert.equal(gmail.sent.length, 1); // only the lost attempt; nothing went out twice
  assert.ok(gmail.queries.some((q) => q.includes("to:owner@corner-linens.com")));
});

test("B-02: a send that never reached Gmail is tried again after the check; a refusal (HTTP 4xx) is retried at once", async () => {
  const file = tmpFile();
  const st = emptyState(THU_10AM);
  st.leads.push(lead());
  saveSales(file, st);
  let now = THU_10AM;
  const lost = flakyGmail({ sendError: "Gmail send request failed: fetch failed" });
  const e = salesEngine(file, lost, () => now);
  await assert.rejects(e.sendNext());
  now += 15 * 60_000; // still not in SENT: it never left
  assert.equal(await e.sendNext(), "sent first");
  assert.equal(loadSales(file, now).leads[0]!.sendFailures, 1);

  const file2 = tmpFile();
  saveSales(file2, { ...emptyState(THU_10AM), leads: [lead()] });
  const refused = flakyGmail({ sendError: "Gmail send failed: HTTP 400 Invalid To header" });
  const e2 = salesEngine(file2, refused, () => THU_10AM);
  await assert.rejects(e2.sendNext(), /HTTP 400/);
  assert.equal(loadSales(file2, THU_10AM).leads[0]!.pending, undefined);
  assert.equal(await e2.sendNext(), "sent first");
});

test("B-02: an error on one reply does not lose an opt-out handled in the same run", async () => {
  const file = tmpFile();
  const st = emptyState(THU_10AM);
  const sentAt = new Date(THU_10AM - DAY).toISOString();
  st.leads.push(
    lead({ email: "no@a.com", domain: "a.com", company: "A", status: "sent", sentAt, threadId: "ta" }),
    lead({ email: "q@b.com", domain: "b.com", company: "B", status: "sent", sentAt, threadId: "tb" }),
  );
  saveSales(file, st);
  const gmail = fakeGmail([
    { id: "1", threadId: "ta", from: "no@a.com", subject: "Re: x", text: "Please remove me." },
    { id: "2", threadId: "tb", from: "q@b.com", subject: "Re: x", text: "How many?" },
  ]);
  const e = salesEngine(file, gmail, () => THU_10AM, {
    complete: async (_s, text) => { if (text.includes("How many?")) throw new Error("model exploded"); return '{"items":[{"kind":"stop"}]}'; },
  });
  await assert.rejects(e.checkReplies(), /model exploded/);
  const after = loadSales(file, THU_10AM);
  assert.ok(isSuppressed(after, "no@a.com"));
  assert.deepEqual(after.processed, ["1"]); // the failed one is tried again next time
});

test("B-02: a failed answer is never re-sent; the store goes to Michael", async () => {
  const file = tmpFile();
  const st = emptyState(THU_10AM);
  st.leads.push(lead({ email: "q@b.com", domain: "b.com", company: "B", status: "sent", sentAt: new Date(THU_10AM - DAY).toISOString(), threadId: "tb" }));
  saveSales(file, st);
  const gmail = fakeGmail([{ id: "2", threadId: "tb", from: "q@b.com", subject: "Re: x", text: "How many sets in a case?" }]);
  gmail.send = async () => { throw new Error("Gmail send request failed: timeout"); };
  const notes: string[] = [];
  const e = salesEngine(file, gmail, () => THU_10AM, {
    complete: async () => '{"items":[{"kind":"question","summary":"case size","answer":"Hi, each case of our bamboo 6-piece sheet sets holds 12 sets, at $180 a case ($15 a set). You can order online at saunderswholesale.com/products."}]}',
    notify: async (t) => void notes.push(t),
  });
  assert.equal(await e.checkReplies(), 1);
  assert.equal(loadSales(file, THU_10AM).leads[0]!.status, "handed_off");
  assert.equal(notes.length, 1);
  assert.equal(await e.checkReplies(), 0);
});

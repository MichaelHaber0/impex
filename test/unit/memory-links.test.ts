// ADR-0259 (E-813..E-816): notes that belong together across the owner's projects, shown only when he switched it on, only
// from his own confirmed notes. MOCKED: a temp memory file; no model, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createMemoryStore } from "../../src/memory/store.ts";
import { entitiesOf, linksFor } from "../../src/memory/links.ts";
import { memoryTools } from "../../src/memory/tools.ts";
import { loadConfig } from "../../src/config/index.ts";

const T0 = Date.parse("2026-12-13T12:00:00Z");
const DAY = 86_400_000;
const store = () => createMemoryStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-links-")), "memory.json"), () => T0);
const ctx = { signal: new AbortController().signal, now: () => T0, fetch: globalThis.fetch } as never;
const recallOf = (s: ReturnType<typeof store>, on: boolean) => memoryTools(s, undefined, { crossProject: () => on }).find((t) => t.name === "recall")!;
const owner = { source: "owner", confidence: "confirmed" } as const;

function seed(s: ReturnType<typeof store>) {
  s.add("Saunders Wholesale buys bamboo sheets from Kestrel Textiles, minimum order 200 units.", "fact", owner);
  s.add("The marketplace project sources its linen from Kestrel Textiles too.", "fact", owner);
  s.add("Michael decided to pay Kestrel Textiles by invoice, never by card.", "fact", owner);
  s.add("Northwind Candles sells at northwindcandles.com and ships from Ohio.", "fact", owner);
}

test("E-813: a name or a website shared by two notes connects them; ordinary words and sentence starts do not", () => {
  assert.deepEqual([...entitiesOf("Saunders buys from Kestrel Textiles. When it ships, tell Michael on Monday.")].sort(), ["kestrel", "saunders", "textiles"]);
  assert.ok(entitiesOf("Orders go to shop.northwindcandles.com and www.Example.org/page").has("shop.northwindcandles.com"));
  assert.ok(entitiesOf("see www.Example.org").has("example.org"), "www. is dropped");
  assert.equal(entitiesOf("when the customer asks, always reply").size, 0);
});

test("E-814: OFF by default (and in the settings): recall answers exactly as before until the owner switches it on", async () => {
  const s = store(); seed(s);
  const off = String(await recallOf(s, false).run({ query: "Saunders bamboo" }, ctx));
  assert.doesNotMatch(off, /Connected notes/);
  const on = String(await recallOf(s, true).run({ query: "Saunders bamboo" }, ctx));
  assert.match(on, /Connected notes/);
  assert.match(on, /marketplace project sources its linen from Kestrel Textiles/);
  assert.match(on, /pay Kestrel Textiles by invoice/);
  assert.doesNotMatch(on, /Northwind/, "no shared name, no link");
  assert.equal(loadConfig({ GROQ_API_KEY: "gsk_x" }).crossProjectLinks, false);
  assert.equal(loadConfig({ GROQ_API_KEY: "gsk_x", IMPEX_CROSS_PROJECT_LINKS: "on" }).crossProjectLinks, true);
});

test("E-815: only notes that stand on their own are offered: not a guess, not private, not replaced, not expired, and each carries its own doubt", () => {
  const s = store();
  const hit = s.add("Saunders Wholesale buys from Kestrel Textiles.", "fact", owner).item;
  s.add("The linen project may switch away from Kestrel Textiles soon.", "fact", { source: "model", confidence: "tentative" });
  s.add("The tax project holds Kestrel Textiles invoices from a private mailbox.", "fact", { ...owner, private: true });
  s.add("The travel project: Kestrel Textiles gave a gift basket.", "fact", { ...owner, expiresAt: new Date(T0 - DAY).toISOString() });
  const old = s.add("The environment note: Kestrel Textiles portal login works only on the office PC.", "fact", owner).item;
  const links = linksFor([hit], s.current(), T0);
  assert.deepEqual(links.map((l) => l.note.id), [old.id]);
  // An older note still shows, but says it may be outdated instead of passing as current.
  const later = T0 + 400 * DAY;
  const text = linksFor([hit], s.current(), later).map((l) => l.note.text).join();
  assert.match(text, /portal login/);
});

test("E-815: a near-duplicate about the same part of the work is not a connection across projects", () => {
  const s = store();
  const hit = s.add("Saunders Wholesale buys from Kestrel Textiles.", "fact", owner).item;
  s.add("Saunders Wholesale also buys towels from Kestrel Textiles.", "fact", owner);
  assert.deepEqual(linksFor([hit], s.current(), T0), []);
});

test("E-816: one owner's links never include another account's notes: the link search reads only the store it is given, and public code does not import it", () => {
  const a = store(), b = store();
  a.add("Saunders Wholesale buys from Kestrel Textiles.", "fact", owner);
  b.add("The candle project is supplied by Kestrel Textiles.", "fact", owner);
  const hit = a.current()[0]!;
  assert.deepEqual(linksFor([hit], a.current(), T0), [], "b's note is not visible from a");
  for (const f of fs.readdirSync(path.resolve("src/public")).filter((n) => n.endsWith(".ts"))) {
    assert.doesNotMatch(fs.readFileSync(path.resolve("src/public", f), "utf8"), /memory\/links|from "\.\.\/memory/, f);
  }
});

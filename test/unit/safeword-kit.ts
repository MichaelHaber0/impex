// Shared by the tests of the owner's safeword (ADR-0404): the service alone, in a folder of its own and with a clock that only the
// test moves. No network, no model; every word is made up.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSafeword, type Place, type SafewordOptions } from "../../src/override/safeword.ts";

export const WORD = "Blue7Canoe!";
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
export const secret = /blue\W*7\W*canoe/i;
export const masked = (text: string) => text.replace(secret, "<word>");
export type Entry = Record<string, unknown> & { id: string; updatedAt: string };

export function setup(o: Partial<SafewordOptions> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-safeword-"));
  let t = Date.parse("2026-12-24T20:00:00Z"); // 3:00 PM in New York
  const alerts: string[] = [];
  /** The chat that was left out of each alert, because he reads the answer there. */
  const skipped: Array<Place | undefined> = [];
  const forgotten: Array<{ word: string; since: number }> = [];
  const make = () => createSafeword({ dataDir: dir, now: () => t, zone: () => "America/New_York", home: true, alert: (text, place) => { alerts.push(text); skipped.push(place); }, forget: (word, since) => { forgotten.push({ word, since }); }, ...o });
  let s = make();
  const file = path.join(dir, "safeword.json");
  const text = () => { try { return fs.readFileSync(file, "utf8"); } catch { return undefined; } };
  return {
    dir, file, alerts, skipped, forgotten, text,
    get s() { return s; },
    now: () => t,
    restart() { s = make(); },
    pass(ms: number) { t += ms; },
    say(words: string, place: Place = "imessage", chat?: string) {
      const h = s.hear(words, place, chat);
      const answer = h.act?.();
      assert.doesNotMatch(`${h.text}\n${answer ?? ""}`, secret, `the word came back for: ${masked(words)}`);
      return { text: h.text, answer };
    },
    /** The alerts since the last call. */
    told: () => alerts.splice(0),
    entry: (id: string) => ((JSON.parse(text() ?? '{"words":[]}') as { words: Entry[] }).words).find((w) => w.id === id),
    /** Somebody else writes the file: a command, another program, or the sync that his PC runs on the server. */
    put(what: string | object) { fs.writeFileSync(file, typeof what === "string" ? what : JSON.stringify(what, null, 2)); },
    files: () => fs.readdirSync(dir).sort(),
    onDisk: () => fs.readdirSync(dir).map((f) => fs.readFileSync(path.join(dir, f), "utf8")).join("\n"),
    audit: () => { try { return fs.readFileSync(path.join(dir, "safeword-audit.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as Record<string, unknown>); } catch { return []; } },
  };
}
export type Computer = ReturnType<typeof setup>;

/** He has a word already, set in his iMessage chat unless another place is given. */
export function withWord(o: Partial<SafewordOptions> = {}, word = WORD, place: Place = "imessage"): Computer {
  const x = setup(o);
  x.say(`set my safeword to ${word}`, place);
  x.say(word, place);
  assert.ok(x.s.isSet(), "the word is set");
  x.told();
  return x;
}
export const open = (o: Partial<SafewordOptions> = {}) => { const x = withWord(o); x.say(WORD); return x; };

/** What the sync on his PC does (src/cli/sync.ts): the PC fetches the server's file, takes in what counts and writes back what the server should have. */
export function sync(server: Computer, pc: Computer): void {
  const theirs = server.text();
  const next = JSON.stringify(pc.s.exchange(theirs === undefined ? undefined : JSON.parse(theirs)), null, 2);
  if (next !== theirs) server.put(next);
  server.s.check();
}

/** The server with his iMessage line, and his PC, after the word he set on his phone has reached both. */
export function pair() {
  const server = withWord({ home: false, other: "pc" }), pc = setup({ other: "server" });
  sync(server, pc);
  assert.ok(pc.s.isSet(), "the PC knows it");
  pc.told(); server.told();
  return { server, pc, sync: () => sync(server, pc), pass(ms: number) { server.pass(ms); pc.pass(ms); } };
}

/** A fingerprint that somebody made himself, as an entry of the file. */
export const forged = (print: object, updatedAt: string, more: object = {}) => ({ id: "owner", updatedAt, ...print, ...more });

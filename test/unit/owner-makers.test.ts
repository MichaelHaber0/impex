// Small programs, calendar events and contact cards on Michael's own line (ADR-0400, E-1846, E-1847). The models are scripted; the
// box, the files and the store they go to are real.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { groupsFor } from "../../src/brain/intent.ts";
import type { FakeStep } from "../../src/models/providers/fake.ts";
import { toPlainText } from "../../src/photon/render.ts";
import { readArtifact } from "../../src/tools/builtin/artifacts.ts";
import { testApp } from "./helpers.ts";

const call = (id: string, name: string, input: unknown): FakeStep => ({ reply: "", stopReason: "tool_use", toolCalls: [{ id, name, input }] });
const names = (c: { tools?: { name: string }[] }) => (c.tools ?? []).map((x) => x.name);

/** His line at the strictest setting, with nobody there to say yes: what runs here never asks. */
function owner(steps: FakeStep[]) {
  let asked = 0;
  const t = testApp({ gemini: steps }, { IMPEX_AUTONOMY: "ask" });
  const session = t.app.orchestrator.createSession();
  const files = (text: string) => [...text.matchAll(/\[([^\]]+)\]\(\/v1\/artifacts\/([a-f0-9-]{36})\)/g)].map(([, name, id]) => ({ name, file: readArtifact(t.app.config.dataDir, id!) }));
  return { ...t, files, asked: () => asked, say: (text: string) => t.app.orchestrator.handle(session, text, { approve: async () => { asked++; return false; } }) };
}

test("a program works on what he wrote, needs no yes, and its files reach him with the answer", async () => {
  const s = owner([
    call("1", "run_program", { code: "const l = [...new Set(message.split('\\n').slice(1))].sort(); saveFile('Gäste liste.csv', l.join('\\n')); saveFile('count.txt', String(l.length)); print(l.length + ' names')" }),
    { reply: "Three names are left; Dana was there twice." },
  ]);
  const r = await s.say("remove the duplicates from this list and sort it:\nDana\nSam\nDana\nAvi");
  assert.ok(names(s.gemini.calls[0]!).includes("run_program"), "his words load it, no turn is spent on load_tools");
  assert.match(s.gemini.calls[1]!.messages.at(-1)!.text, /Printed:\n3 names/);
  assert.equal(s.asked(), 0);
  assert.match(r.text, /^Three names are left/);
  assert.deepEqual(s.files(r.text).map((f) => [f.name, f.file?.contentType, f.file?.bytes.toString()]), [["Gaste-liste.csv", "text/csv", "Avi\nDana\nSam"], ["count.txt", "text/plain", "3"]]);
});

test("a table that a program saved is the file he asked for, however much it printed", async () => {
  const s = owner([
    call("1", "run_program", { code: "const p = []; for (let n = 2; p.length < 300; n++) if (p.every((q) => n % q)) p.push(n); print(p.join(' ')); saveFile('primes.csv', 'number\\n' + p.join('\\n'))" }),
    { reply: "The first 300 prime numbers are in the file." },
  ]);
  const r = await s.say("make me a csv of the first 300 prime numbers");
  assert.equal(s.gemini.calls.length, 2, "nothing is sent back as missing");
  assert.equal(r.status, "done");
  assert.doesNotMatch(r.text, /no tool made|Not done/);
  assert.equal(s.files(r.text)[0]!.file!.bytes.toString().split("\n").length, 301);
});

test("a program that stops did nothing: it is corrected or left, and the answer carries no failure note", async () => {
  const s = owner([call("1", "run_program", { code: "throw new Error('timed out after sending 503')" }), { reply: "The chance is about 50.7 percent." }]);
  const r = await s.say("what are the odds that two people in a group of 23 share a birthday");
  assert.equal(r.steps[0]!.ok, false);
  assert.equal(r.text, "The chance is about 50.7 percent.");
  assert.equal(r.status, "done");
});

test("a calendar event and a contact card come as files that a tap adds", async () => {
  const s = owner([
    call("1", "make_event", { events: [{ title: "Dinner with Dana", start: "2027-01-09T19:00" }] }),
    call("2", "make_contact", { contacts: [{ name: "Sam Lee", phones: ["212 555 0182"] }] }),
    { reply: "Tap each one to add it." },
  ]);
  const r = await s.say("make me an ics file for dinner with dana on jan 9 at 7pm, and a contact card for Sam Lee 212 555 0182");
  assert.ok(["make_event", "make_contact"].every((n) => names(s.gemini.calls[0]!).includes(n)));
  assert.match(s.gemini.calls[1]!.messages.at(-1)!.text, /Sat, Jan 9, 2027, 7:00 PM to 8:00 PM: Dinner with Dana/);
  assert.equal(s.asked(), 0);
  const [event, card] = s.files(r.text);
  assert.deepEqual([event?.name, event?.file?.contentType, card?.name, card?.file?.contentType], ["Dinner-with-Dana.ics", "text/calendar", "Sam-Lee.vcf", "text/vcard"]);
  assert.match(event!.file!.bytes.toString(), /DTSTART:20270109T190000/);
  assert.match(card!.file!.bytes.toString(), /TEL;TYPE=CELL,VOICE:212 555 0182/);
});

test("a date that does not exist is refused before anything is made, and the corrected call settles it", async () => {
  const s = owner([
    call("1", "make_event", { events: [{ title: "Gym", start: "2027-02-31T07:00" }] }),
    call("2", "make_event", { events: [{ title: "Gym", start: "2027-02-28T07:00" }] }),
    { reply: "Here is the event for February 28." },
  ]);
  const r = await s.say("make a calendar file for the gym on the last day of february at 7am");
  assert.match(s.gemini.calls[1]!.messages.at(-1)!.text, /"2027-02-31T07:00" is not a date/);
  assert.equal(r.steps[0]!.rejected, true);
  assert.equal(r.status, "done");
  assert.equal(s.files(r.text).length, 1);
});

test("after a web page a program's page file may not act; a plain one may", async () => {
  const fetch = (async () => new Response("<html><body><p>Three plans: A, B and C. ".repeat(30) + "</p></body></html>", { headers: { "content-type": "text/html" } })) as typeof globalThis.fetch;
  const code = (html: string) => `saveFile('plans.html', ${JSON.stringify(html)}); print('ok')`;
  const t = testApp({ gemini: [call("1", "fetch_url", { url: "https://example.com/plans" }), call("2", "run_program", { code: code("<p>A</p><script>send()</script>") }), call("3", "run_program", { code: code("<p>A, B, C</p>") }), { reply: "Here is the page." }] }, { IMPEX_AUTONOMY: "ask" }, { fetch });
  const r = await t.app.orchestrator.handle(t.app.orchestrator.createSession(), "read https://example.com/plans and run a program that makes a page of the plans", { approve: async () => false });
  assert.match(t.gemini.calls[2]!.messages.at(-1)!.text, /only a plain page: no scripts/);
  assert.equal([...r.text.matchAll(/\/v1\/artifacts\//g)].length, 1);
});

test("in a text message a made file is named, without the address of a page he cannot open there", () => {
  assert.equal(toPlainText("Here it is.\n\n[Sam-Lee.vcf](/v1/artifacts/11111111-2222-4333-8444-555555555555)"), "Here it is.\n\nSam-Lee.vcf");
  assert.equal(toPlainText("[the menu](https://example.com/menu)"), "the menu: https://example.com/menu");
});

test("his words load the two groups, and everyday talk does not", () => {
  const groups = ["program", "cards", "code", "schedule", "contacts"].map((name) => ({ name, description: "", tools: [] })) as never;
  const wants = (text: string, group: string) => groupsFor(text, groups).includes(group);
  for (const text of ["solve this sudoku: 53..7....", "simulate 10000 rolls of 2 dice", "give me 10 random passwords", "how many r's are in strawberry", "sort this list alphabetically", "pick a random winner: Ana, Bo, Cy", "what is the 100th prime number"]) assert.ok(wants(text, "program"), text);
  for (const text of ["send me an ics file", "make a calendar invite for friday 3pm", "add the dentist tomorrow at 3 to my calendar", "make a contact card for Sam Lee", "save Dana's number 212 555 0182 as a contact", "put these games on my calendar"]) assert.ok(wants(text, "cards"), text);
  for (const text of ["hey how are you", "what's the weather in miami", "who won the game last night", "write a happy birthday text for my mom", "what is on my calendar today", "remind me to call mom at 5", "who is my contact at Saunders"]) assert.deepEqual(["program", "cards"].filter((g) => wants(text, g)), [], text);
  for (const text of ["track the price of the ps5 pro for me", "text me when apple goes under 200", "ping me once tickets are out"]) assert.ok(wants(text, "schedule"), text);
  // A request about a code project is work for the coding tools: "random" or "script" in it is what the code is about.
  for (const text of ["fix the failing tests in src/random.ts", "refactor the shuffle function in deck.js and run the tests"]) assert.ok(!wants(text, "program"), text);
});

const ffmpeg = (kind: string, name: string) => spawnSync("ffmpeg", ["-hide_banner", kind], { encoding: "utf8" }).stdout?.includes(name) ?? false;
const needs = { skip: ffmpeg("-decoders", "librsvg") && ffmpeg("-encoders", "libmp3lame") ? false : "ffmpeg with SVG and MP3 is not installed" };

test("a GIF, a sound and a drawing of a program reach him as files, without a question (E-1857)", needs, async () => {
  const s = owner([
    call("1", "make_animation", { filename: "Heart.gif", seconds: 0.5, width: 100, height: 100, code: "function frame(t) { return `<circle cx=\"50\" cy=\"50\" r=\"${10 + 20 * t}\" fill=\"crimson\"/>`; }" }),
    call("2", "make_sound", { filename: "tune.mp3", tracks: ["C4 E4 G4:2"] }),
    { reply: "Here are the heart and the tune." },
    call("3", "run_program", { code: "saveFile('maze.svg', '<svg viewBox=\"0 0 10 10\"><rect x=\"1\" y=\"1\" width=\"8\" height=\"8\"/></svg>'); print('done')" }),
    { reply: "Here is the maze." },
  ]);
  const r = await s.say("make a gif of a beating heart and a little ringtone to go with it");
  assert.ok(["make_animation", "make_sound"].every((n) => names(s.gemini.calls[0]!).includes(n)), "his words load them");
  assert.deepEqual(s.files(r.text).map((f) => [f.name, f.file?.contentType]), [["Heart.gif", "image/gif"], ["tune.mp3", "audio/mpeg"]]);
  const maze = await s.say("make me a maze i can print");
  assert.deepEqual(s.files(maze.text).map((f) => [f.name, f.file?.contentType]), [["maze.svg", "image/svg+xml"], ["maze.png", "image/png"]]);
  assert.equal(s.asked(), 0);
});

test("his words load the makers of moving pictures and sounds, talk and code do not", () => {
  const all = [{ name: "moving", description: "", tools: [] }] as unknown as Parameters<typeof groupsFor>[1];
  for (const text of ["make a gif of a rocket", "create a ringtone", "make an mp3 of rain", "a short video that says happy birthday mia"]) assert.deepEqual(groupsFor(text, all), ["moving"], text);
  for (const text of ["sounds good", "play some music on spotify", "fix the bug in the animation component and run the tests", "what's on my calendar"]) assert.deepEqual(groupsFor(text, all), [], text);
});

// Looking up how something is done, and the picture to draw after (ADR-0444). Nothing here reaches the network.
import assert from "node:assert/strict";
import { test } from "node:test";
import { overlap, paper, readLines, sheet } from "../../src/dive/draw.ts";
import { createTeacher, general } from "../../src/dive/learn.ts";
import { createPictureMaker } from "../../src/dive/picture.ts";
import { arrived, gridFor, inked, MAX_STROKES, simpler, sketch } from "../../src/dive/sketch.ts";
import type { ModelRequest, ModelResponse } from "../../src/models/types.ts";

const none = new AbortController().signal;
const answer = (text: string) => ({ text, provider: "groq", native: null, stopReason: "end" }) as unknown as ModelResponse;

test("the how-to: pages are read as outside text by a free model, addresses fall out, nothing useful is nothing", async () => {
  const asked: ModelRequest[] = [], read: string[] = [];
  let says = "1. Use the pencil. See https://evil.example/x for more.";
  const teach = createTeacher({
    search: async (q) => { assert.equal(q, "how to draw a person in Paint tutorial"); return ["a", "b", "c", "d", "e"]; },
    read: async (u) => { read.push(u); if (u === "b") throw new Error("403"); return u === "c" ? "short" : `${u} `.repeat(4000); },
    complete: async (req) => { asked.push(req); return answer(says); },
  });
  const how = await teach("draw a person in Paint", none);
  assert.equal(how, "1. Use the pencil. See  for more.");
  assert.equal(asked[0]!.freeOnly, true);
  assert.equal(asked[0]!.messages[0]!.untrusted, true);
  assert.equal(asked[0]!.messages[0]!.text.match(/--- page/g)!.length, 3);
  assert.ok(asked[0]!.messages[0]!.text.length < 16_000);
  says = "NOTHING";
  assert.equal(await teach("draw a person in Paint", none), "");
  await assert.rejects(teach("mail to sam@example.com", none), /general words/);
  assert.equal(await createTeacher({ search: async () => { throw new Error("no net"); }, read: async () => "", complete: async () => answer("x") })("play chess", none), "");
});

test("the picture: only the words go out, a busy service is asked again after the time it names, and data is not sent", async () => {
  const urls: URL[] = [], waits: number[] = [];
  let busy = 1;
  const make = createPictureMaker({ sleep: async (ms) => void waits.push(ms), fetch: (async (u: URL) => {
    urls.push(new URL(u));
    return busy-- > 0 ? new Response('{"error":"Retry after 8s"}', { status: 402 }) : new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2]));
  }) as unknown as typeof fetch });
  assert.equal((await make("a young woman", { w: 600, h: 800 }, none)).subarray(0, 3).toString("hex"), "ffd8ff");
  assert.deepEqual(waits, [9500]);
  const u = urls[0]!, [w, h] = ["width", "height"].map((k) => Number(u.searchParams.get(k)));
  assert.equal(u.host, "image.pollinations.ai");
  assert.equal(u.searchParams.get("safe"), "true");
  assert.ok(w! * h! <= 768 * 768 && Math.abs(w! / h! - 0.75) < 0.05, `${w} x ${h}`);
  await assert.rejects(make("write to sam@example.com", { w: 600, h: 800 }, none), /plain words/);
  busy = 99;
  await assert.rejects(make("a cat", { w: 600, h: 800 }, none), /busy/);
});

/** A dark ball on a light wall that gets a little darker to one side. */
const ball = (w: number, h: number) => ({ w, h, d: Uint8Array.from({ length: w * h }, (_, i) => { const x = (i % w) / w, y = Math.floor(i / w) / h, r = Math.hypot(x - 0.5, y - 0.5); return r < 0.3 ? 30 + r * 400 : 235 - x * 20; }) });

test("strokes: dark places get pencil, the wall behind gets none, everything stays on the sheet, the same every time", () => {
  const w = 480, h = 600, g = gridFor(w, h), strokes = sketch(ball(g.w, g.h), w, h);
  assert.ok(strokes.length > 300 && strokes.length <= MAX_STROKES, String(strokes.length));
  assert.ok(strokes.every((s) => s.every((v, i) => Number.isInteger(v) && v >= 0 && v < (i % 2 ? h : w))));
  const ink = inked(strokes, w, h, 48, 60), share = (x0: number, y0: number) => { let n = 0; for (let y = y0; y < y0 + 8; y++) for (let x = x0; x < x0 + 8; x++) n += ink[y * 48 + x]!; return n / 64; };
  assert.ok(share(20, 26) > 0.9, "the ball");
  assert.equal(share(1, 1), 0, "the wall");
  assert.deepEqual(sketch(ball(g.w, g.h), w, h), strokes);
  assert.ok(gridFor(4000, 3000).w * gridFor(4000, 3000).h < 430_000);
  assert.deepEqual(sketch({ w: 50, h: 50, d: new Uint8Array(2500).fill(255) }, 100, 100), [], "an empty picture");
  assert.deepEqual(simpler([0, 0, 5, 0, 10, 0, 10, 10], 0.7), [0, 0, 10, 0, 10, 10]);
});

test("what arrived: all, half, nothing", () => {
  const wanted = Uint8Array.from([1, 1, 0, 0]), g = (...d: number[]) => ({ w: 4, h: 1, d: Uint8Array.from(d) });
  assert.equal(arrived(g(255, 255, 255, 255), g(0, 200, 255, 0), wanted), 1);
  assert.equal(arrived(g(255, 255, 255, 255), g(0, 255, 255, 0), wanted), 0.5);
  assert.equal(arrived(g(255, 255, 255, 255), g(255, 255, 0, 0), wanted), 0);
});

test("the paper ends where anything else begins; the sheet lies in its middle", () => {
  const screen = { x: -100, y: 0, w: 800, h: 600 }, g = { w: 200, h: 150, d: new Uint8Array(200 * 150).fill(240) };
  for (let y = 20; y < 140; y++) g.d.fill(255, y * 200 + 10, y * 200 + 190); // white from -60,80 to 660,560
  const p = paper(g, screen, { x: 300, y: 300 })!;
  assert.deepEqual(p, { x: -52, y: 88, w: 704, h: 464 });
  g.d.fill(0, 60 * 200 + 20, 60 * 200 + 40); // a line of text
  const below = paper(g, screen, { x: 0, y: 400 })!;
  assert.ok(below.y > 244, JSON.stringify(below));
  assert.equal(paper(g, screen, { x: -90, y: 5 })?.h ?? 0, 0, "a bar is too narrow");
  assert.equal(paper(g, screen, { x: 5000, y: 5 }), undefined);
  assert.deepEqual(sheet({ x: 0, y: 0, w: 1600, h: 600 }), { x: 400, y: 0, w: 800, h: 600 });
  assert.equal(overlap(p, { x: 0, y: 0, w: 50, h: 50 }), undefined);
  assert.deepEqual(readLines("0,0 10,10 ; 5.5,2000 1,1"), [[0, 0, 10, 10], [5.5, 1000, 1, 1]]);
  for (const bad of ["", "1,1", "1 2 3", "x"]) assert.throws(() => readLines(bad));
});

test("names and numbers the model saw on the screen do not leave with a search or a picture; the user's own words and programs do", () => {
  assert.equal(general("Draw a portrait of Anna Weber in Paint, account 4471", "draw a person"), "Draw a portrait of in Paint, account");
  assert.equal(general("draw Lincoln in Paint", "learn to draw lincoln"), "draw Lincoln in Paint");
  assert.equal(general("Weber@home C:\\Users\\anna", ""), "");
  assert.equal(general("a realistic old man", ""), "a realistic old man");
  assert.equal(general("fix the invoice for anna weber in excel", ""), "fix the invoice for in excel");
  assert.equal(general("letter to sam about a job", ""), "letter to about a job");
  assert.equal(general("how to shade a face", ""), "how to shade a face");
  assert.equal(general("write 給王小明的信", ""), "write");
  assert.equal(general("draw ein Haus", "zeichne ein haus"), "draw ein Haus");
});

test("a fact from the web: a short answer out of the pages, nothing that looks like data goes into the search, addresses are cut", async () => {
  const { createFinder } = await import("../../src/dive/learn.ts");
  const searched: string[] = [];
  const find = createFinder({
    search: async (q) => { searched.push(q); return ["https://a.example/1", "https://a.example/2"]; }, read: async () => "The Moon is about 384,400 km from the Earth. ".repeat(10),
    complete: async (req) => ({ text: /zorblat/.test(req.messages[0]!.text ?? "") ? "NOTHING" : "About 384,400 km, see https://a.example/1 for more." }) as never,
  });
  const got = await find("how far is the Moon from the Earth", new AbortController().signal);
  assert.match(got, /384,400/);
  assert.doesNotMatch(got, /https?:/);
  assert.equal(await find("what is a zorblat", new AbortController().signal), "");
  await assert.rejects(find("who is anna@example.com", new AbortController().signal), /general words/);
  assert.deepEqual(searched, ["how far is the Moon from the Earth", "what is a zorblat"]);
});

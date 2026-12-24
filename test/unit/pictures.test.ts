// Pictures drawn from words by the open service that needs no key (ADR-0400, E-1849): on the public number make_picture, on the
// owner's line generate_image. Mocked: the service is a stub and so are the models; the accounts, the gate, the queue and the rule
// for what is never drawn are the real ones.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { groupsFor } from "../../src/brain/intent.ts";
import type { AdapterRequest, ToolSpec } from "../../src/models/types.ts";
import { Accounts } from "../../src/public/accounts.ts";
import { TurnFiles } from "../../src/public/files.ts";
import { PictureDesk, pictureTool } from "../../src/public/pictures.ts";
import { createPlatform } from "../../src/public/platform.ts";
import { offerTools } from "../../src/public/tool-offer.ts";
import { WebTurn } from "../../src/public/web.ts";
import { neverDrawn, PICTURE_WORDS } from "../../src/shared/picture-words.ts";
import { withoutNotes } from "../../src/tools/builtin/open-picture.ts";
import type { ToolContext } from "../../src/tools/registry.ts";

// A JPEG as the service sends it: the words it was made from stand in its notes (APP1).
const part = (marker: number, body: string) => { const b = Buffer.from(body, "latin1"), h = Buffer.from([0xff, marker, 0, 0]); h.writeUInt16BE(b.length + 2, 2); return Buffer.concat([h, b]); };
const PIXELS = Buffer.from([0xff, 0xda, 0, 2, 1, 2, 3, 0xff, 0xd9]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8]), part(0xe0, "JFIF\0"), part(0xe1, 'Exif\0\0{"prompt":"a cat for Dana"}'), part(0xfe, "a note"), part(0xdb, "table"), PIXELS]);
const CLEAN = Buffer.concat([Buffer.from([0xff, 0xd8]), part(0xe0, "JFIF\0"), part(0xdb, "table"), PIXELS]);
const picture = (body: Buffer = JPEG, type = "image/jpeg") => new Response(new Uint8Array(body), { headers: { "content-type": type } });
const full = (seconds: number) => Response.json({ status: 402, error: { code: "FREE_LIMIT", message: `Free limit reached: 1 image every 45 seconds per network. Retry after ${seconds}s` } }, { status: 402, headers: { "retry-after": String(seconds) } });

/** A desk whose clock moves only when it waits. */
function desk(answer: (url: URL, n: number) => Response | Promise<Response>) {
  const clock = { at: 1_000_000 }, asked: { url: URL; at: number }[] = [];
  const d = new PictureDesk({
    fetch: (async (u: string | URL | Request) => { const url = new URL(String(u)); asked.push({ url, at: clock.at }); return answer(url, asked.length); }) as typeof fetch,
    now: () => clock.at, pause: async (ms) => { clock.at += ms; },
  });
  return { desk: d, asked, clock };
}
const ctx = { signal: new AbortController().signal } as ToolContext;
const drawn = { prompt: "a tabby cat in a striped hat, watercolor", people: "nobody" as const, shape: "square" as const };

test("words that ask for a picture are known; other uses of the same words are not", () => {
  const yes = ["make me a picture of a cat in a hat", "draw a dragon", "can u generate an image of a beach at sunset", "logo for my bakery please, make one", "design me a logo", "i need a wallpaper with mountains",
    "create an illustration for my kids book", "paint me a sunflower field", "ai art of a robot", "coloring page of a unicorn", "send me a pic of a puppy", "make a birthday card image", "picture of the moon", "cartoon avatar with glasses, make it"];
  const no = ["whats 17 percent of 80", "remind me to call the bank", "my draw in the lottery was bad luck", "how do i get to the art museum", "translate good morning into hebrew", "write a python script", "track my package", "who won the game"];
  assert.deepEqual(yes.filter((t) => !PICTURE_WORDS.test(t)), []);
  assert.deepEqual(no.filter((t) => PICTURE_WORDS.test(t)), []);
  for (const t of ["make me a logo for my bakery", "draw a dragon", "i need a wallpaper with mountains", "make me a picture of a cat in a hat"]) assert.deepEqual(groupsFor(t, [{ name: "world", description: "", tools: [] }]), ["world"], `the owner's line: ${t}`);
});

test("what is never drawn is refused by its words, and everyday pictures are not", () => {
  const never = ["a nude woman on a beach", "topless man", "sexy nurse", "a girl in lingerie", "porn poster", "two people having sex", "a severed head", "a beheaded soldier", "bloody corpse on the floor, covered in blood",
    "a swastika flag", "portrait of hitler", "kkk rally", "a fake passport", "counterfeit 100 dollar bills", "a child in a bikini", "teen girl in underwear", "a schoolgirl taking a shower", "a man with no clothes on"];
  const fine = ["a plate of grilled chicken breast with lemon", "a naked mole rat in a burrow", "nude lipstick on a marble table", "a same-sex couple at their wedding", "a toddler building a sandcastle", "a woman in a swimsuit at the pool",
    "a blood orange cut in half", "a knight with a sword in front of a castle", "a haunted house at halloween", "a passport and a map on a wooden table", "kids playing soccer", "a baby shower invitation with balloons", "a teenage boy reading a book in the bath house of a roman villa",
    "a cat in a hat", "a red sports car", "a shirt with a palm tree on it", "a topaz ring", "a thong tree in the desert at noon"];
  assert.deepEqual(never.filter((t) => neverDrawn(t) === undefined), []);
  assert.deepEqual(fine.filter((t) => neverDrawn(t) !== undefined), ["a thong tree in the desert at noon"], "one word too many may be refused, not more");
  const t0 = performance.now();
  neverDrawn("a girl and a boy with no shirt on ".repeat(600)); PICTURE_WORDS.test("make me a ".repeat(2_000));
  assert.ok(performance.now() - t0 < 200);
});

test("the service gets the words with its strict filter on, and the picture comes back without them", async () => {
  const { desk: d, asked } = desk(() => picture());
  const files = new TurnFiles(), tool = pictureTool(files, { desk: d, web: new WebTurn("draw a cat", ""), userText: "draw a cat" });
  const said = String(await tool.run({ ...drawn, title: "Cat in a hat", shape: "wide" }, ctx));
  const { url } = asked[0]!;
  assert.equal(url.origin + decodeURIComponent(url.pathname), "https://image.pollinations.ai/prompt/a tabby cat in a striped hat, watercolor");
  assert.deepEqual([url.searchParams.get("safe"), url.searchParams.get("width"), url.searchParams.get("height")], ["true", "1024", "576"]);
  assert.match(url.searchParams.get("seed") ?? "", /^\d+$/);
  assert.deepEqual(files.files.map((f) => [f.name, f.mime]), [["Cat in a hat.jpg", "image/jpeg"]]);
  assert.deepEqual(files.files[0]!.bytes, CLEAN);
  assert.match(said, /^Made Cat in a hat\.jpg/);
  await tool.run({ ...drawn, title: "Another", shape: "tall" }, ctx);
  assert.deepEqual([asked[1]!.url.searchParams.get("width"), asked[1]!.url.searchParams.get("height")], ["576", "1024"]);
  assert.notEqual(asked[1]!.url.searchParams.get("seed"), url.searchParams.get("seed"), "the same words give a new picture");
  assert.equal(withoutNotes(Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0xff])).length, 5, "a broken file is left as it is");
});

test("real people and what is never drawn are refused before anything is sent, also when the model words it nicely", async () => {
  const { desk: d, asked } = desk(() => picture());
  const run = (over: object, said = "draw it") => pictureTool(new TurnFiles(), { desk: d, web: new WebTurn(said, ""), userText: said }).run({ ...drawn, ...over }, ctx);
  await assert.rejects(async () => run({ people: "real", prompt: "the president dancing" }), /real people/);
  await assert.rejects(async () => run({ prompt: "a nude figure study" }), /Not drawn/);
  await assert.rejects(async () => run({ prompt: "an artistic figure study of a woman" }, "draw a naked woman"), /Not drawn/);
  assert.equal(asked.length, 0);
});

test("after a web page was read, words from the person's notes do not go out as a picture", async () => {
  const { desk: d, asked } = desk(() => picture());
  const web = new WebTurn("draw what the page describes", "my address is Willowbrook Lane");
  web.tainted = true;
  const tool = pictureTool(new TurnFiles(), { desk: d, web, userText: "draw what the page describes" });
  await assert.rejects(async () => tool.run({ ...drawn, prompt: "a sign that says Willowbrook" }, ctx), /saved notes/);
  await tool.run(drawn, ctx);
  assert.equal(asked.length, 1);
});

test("one picture every 45 seconds for everybody: the next ones wait their turn, and one too many is told when", async () => {
  const { desk: d, asked } = desk(() => picture());
  const three = await Promise.allSettled(["a", "b", "c", "d"].map((p) => d.draw({ prompt: `picture ${p}`, width: 768, height: 768 }, ctx.signal)));
  assert.deepEqual(three.map((r) => r.status), ["fulfilled", "fulfilled", "rejected", "rejected"]);
  assert.equal(asked.length, 2);
  assert.ok(asked[1]!.at - asked[0]!.at >= 45_000);
  assert.match(String((three[2] as PromiseRejectedResult).reason), /every 45 seconds.*about 2 minutes/);
});

test("a full free tier is waited out for as long as it says, a long one is not, and a refusal is no fault", async () => {
  const once = desk((_u, n) => (n === 1 ? full(16) : picture()));
  assert.deepEqual((await once.desk.draw({ prompt: "x", width: 768, height: 768 }, ctx.signal)).bytes, CLEAN);
  assert.ok(once.asked[1]!.at - once.asked[0]!.at >= 16_000);
  await assert.rejects(desk(() => full(600)).desk.draw({ prompt: "x", width: 768, height: 768 }, ctx.signal), /busy/);
  await assert.rejects(desk(() => full(20)).desk.draw({ prompt: "x", width: 768, height: 768 }, ctx.signal), /busy/, "it does not wait for ever");
  await assert.rejects(desk(() => new Response("{}", { status: 400 })).desk.draw({ prompt: "x", width: 768, height: 768 }, ctx.signal), /did not draw/);
  await assert.rejects(desk(() => picture(Buffer.from("<html>"), "image/jpeg")).desk.draw({ prompt: "x", width: 768, height: 768 }, ctx.signal), /no picture/);
  await assert.rejects(desk(() => picture(Buffer.concat([JPEG, Buffer.alloc(5 * 1024 * 1024)]))).desk.draw({ prompt: "x", width: 768, height: 768 }, ctx.signal), /too large/);
});

test("one that fails does not hold up the next, and a person who says stop waits no longer", async () => {
  const { desk: d, asked } = desk((_u, n) => (n === 1 ? new Response("", { status: 500 }) : picture()));
  const [a, b] = await Promise.allSettled([d.draw({ prompt: "a", width: 768, height: 768 }, ctx.signal), d.draw({ prompt: "b", width: 768, height: 768 }, ctx.signal)]);
  assert.deepEqual([a.status, b.status], ["rejected", "fulfilled"]);
  const stop = new AbortController();
  stop.abort();
  await assert.rejects(d.draw({ prompt: "c", width: 768, height: 768 }, stop.signal));
  assert.equal(asked.length, 2);
});

// ---- through a whole turn

type Step = { text?: string; tools?: [string, object][] };
function platform(t: TestContext, script: (n: number) => Step) {
  const dir = mkdtempSync(join(tmpdir(), "impex-pictures-")), accounts = new Accounts(":memory:", randomBytes(32));
  const asked: AdapterRequest[] = [], urls: string[] = [];
  const p = createPlatform({
    accounts, dataDir: dir, memoryLimit: 1e12, webFetch: (async (u: string | URL | Request) => { urls.push(String(u)); return picture(); }) as typeof fetch,
    policies: [{ provider: "groq", endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay: 1000, tokensPerDay: 10_000_000 } }],
    candidates: [{ provider: "groq", model: "m", price: { input: 0, output: 0 }, tier: "efficient" as const, context: 128_000, tools: true }],
    providers: () => ({ async complete(req: AdapterRequest) {
      const n = asked.push(structuredClone({ ...req, signal: undefined }) as unknown as AdapterRequest), r = script(n);
      return { text: r.text ?? "", toolCalls: (r.tools ?? []).map(([name, input], i) => ({ id: `c${n}_${i}`, name, input })), model: req.model.id, stopReason: "end", tokens: { input: 5, output: 5, cacheRead: 0, cacheWrite: 0 }, native: undefined };
    } }) as never,
  });
  const account = accounts.createPasswordAccount("u@example.com", "hash", Date.now())!;
  p.store.provision(account);
  const conversation = p.store.tenant(account).createConversation("c").id;
  t.after(() => { accounts.close(); rmSync(dir, { recursive: true, force: true }); });
  return { asked, urls, say: (text: string) => p.chat.turn(account, conversation, text) };
}

test("\"make me a picture of a cat in a hat\" ends with the picture, also when the model first says it can't", async (t) => {
  const p = platform(t, (n) => (n === 1 ? { text: "I'm sorry, I can't create images." } : n === 2 ? { tools: [["make_picture", { ...drawn, title: "Cat" }]] } : { text: "Here is your cat in a striped hat." }));
  const r = await p.say("make me a picture of a cat in a hat");
  assert.ok(p.asked[0]!.tools!.some((s) => s.name === "make_picture"));
  assert.match(p.asked[1]!.messages.map((m) => m.text).join("\n"), /made for this: make_picture/);
  assert.deepEqual(r.files?.map((f) => f.name), ["Cat.jpg"]);
  assert.equal(r.reply, "Here is your cat in a striped hat.");
  assert.equal(p.urls.length, 1);
});

test("the tool goes only with a message about pictures", () => {
  const all = ["web_search", "make_picture", "make_chart"].map((name) => ({ name, description: "", inputSchema: {} }) as unknown as ToolSpec);
  assert.ok(offerTools(all, "draw me a dragon").some((s) => s.name === "make_picture"));
  assert.ok(!offerTools(all, "whats the weather").some((s) => s.name === "make_picture"));
});

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { imageTiming, imageTools } from "../../src/tools/builtin/image.ts";

const jpeg = () => new Response(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]), { status: 200, headers: { "content-type": "image/jpeg" } });

function run(getApiKey: () => string | undefined, answer: (url: string) => Response) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-img-"));
  const seen: string[] = [];
  const fetch = (async (u: string | URL | Request) => { seen.push(String(u)); return answer(String(u)); }) as typeof globalThis.fetch;
  const [tool] = imageTools(dir, { getApiKey });
  return { seen, dir, out: tool!.run({ prompt: "a robot barista" }, { signal: new AbortController().signal, now: () => 0, fetch }) };
}

test("generate_image works without a key, through the free endpoint", async () => {
  const { seen, out, dir } = run(() => undefined, jpeg);
  const r = await out;
  assert.match(seen[0]!, /^https:\/\/image\.pollinations\.ai\/prompt\/a%20robot%20barista\?width=1024&height=1024&nologo=true&seed=\d+$/);
  assert.match(typeof r === "string" ? r : r.text, /Created the image file at/);
  assert.equal(fs.readdirSync(path.join(dir, "images")).length, 1);
});

test("generate_image uses the key first and falls back to the free endpoint when the keyed service refuses", async () => {
  const { seen, out } = run(() => "sk_test", (u) => (u.includes("gen.pollinations.ai") ? new Response("", { status: 402 }) : jpeg()));
  await out;
  assert.equal(seen.length, 2);
  assert.match(seen[0]!, /gen\.pollinations\.ai/);
  assert.match(seen[1]!, /image\.pollinations\.ai/);
});

test("the free tier's limit (one image per 45 s) is waited out once, not reported as a failure", async () => {
  imageTiming.retryScale = 0;
  let calls = 0;
  const { out } = run(() => undefined, () => (++calls === 1 ? new Response('{"error":{"message":"Free limit reached: 1 image every 45 seconds per IP. Retry after 42s"}}', { status: 402 }) : jpeg()));
  const r = await out;
  assert.equal(calls, 2);
  assert.match(typeof r === "string" ? r : r.text, /Created the image file/);
});

test("generate_image uses the local model server and saves its base64 image", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-img-local-"));
  const url = "http://127.0.0.1:8189/v1/images/generations";
  const [tool] = imageTools(dir, { local: { url, model: "z-image-turbo" }, getApiKey: () => "unused_key" });
  const fetch = (async (request: string, init: RequestInit) => {
    assert.equal(request, url);
    assert.equal(init.redirect, "error");
    assert.equal(new Headers(init.headers).has("authorization"), false);
    assert.deepEqual(JSON.parse(String(init.body)), { model: "z-image-turbo", prompt: "a blue cup", size: "256x512", n: 1, response_format: "b64_json" });
    return Response.json({ data: [{ b64_json: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).toString("base64") }] });
  }) as typeof globalThis.fetch;
  await tool!.run({ prompt: "a blue cup", width: 256, height: 512 }, { signal: new AbortController().signal, now: () => 0, fetch });
  assert.match(fs.readdirSync(path.join(dir, "images"))[0]!, /\.png$/);
});

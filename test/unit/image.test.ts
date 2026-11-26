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
  assert.match(seen[0]!, /^https:\/\/image\.pollinations\.ai\/prompt\/a%20robot%20barista\?width=1024&height=1024&nologo=true$/);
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

// A local voice that is installed but broken (E-1224). The engines are small scripts; nothing speaks and nothing leaves the machine.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createVoice } from "../../src/voice/voice.ts";

const warnings: string[] = [];
const logger = { info() {}, error() {}, warn: (e: string) => void warnings.push(e), redact: (s: string) => s } as never;
const base = { sttModel: "w", ttsModel: "m", ttsVoice: "troy", logger };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-spare-"));
const broken = path.join(dir, "broken.mjs"), works = path.join(dir, "works.mjs");
fs.writeFileSync(broken, "process.stdin.resume(); process.exit(1);");
fs.writeFileSync(works, `import fs from "node:fs"; process.stdin.resume(); process.stdin.on("end", () => fs.writeFileSync(process.argv[process.argv.indexOf("-f") + 1], "RIFFok"));`);
const voice = (file: string) => ({ exe: process.execPath, pre: [file], model: "x" });

test("a broken Kokoro is skipped after two failures, and the free service speaks", async () => {
  const asked: string[] = [];
  const v = createVoice({ ...base, piper: voice(broken), groqApiKey: "k", fetch: (async (url: string) => { asked.push(String(url)); return new Response("RIFFgroq"); }) as never });
  assert.equal((await v.speak("Hello.")).audio.toString(), "RIFFgroq", "the first failure costs no answer");
  assert.equal(v.speechEngine(), "piper");
  assert.equal((await v.speak("Hello.")).audio.toString(), "RIFFgroq");
  assert.equal(v.speechEngine(), "groq"); assert.equal(asked.length, 2);
  assert.deepEqual(warnings, ["local_voice_broken"]);
});

test("without accepted terms at the service, the second local voice speaks", async () => {
  const v = createVoice({ ...base, piper: voice(broken), spare: { exe: process.execPath, pre: [works], model: "x" } as never, groqApiKey: "k",
    fetch: (async () => Response.json({ error: { message: "terms", code: "model_terms_required" } }, { status: 400 })) as never });
  for (const _ of [1, 2, 3]) assert.equal((await v.speak("Hello.")).audio.toString(), "RIFFok");
});

test("a working local voice stays first, also after one failure", async () => {
  const v = createVoice({ ...base, piper: voice(works), groqApiKey: "k", fetch: (async () => { throw new Error("not asked"); }) as never });
  assert.equal((await v.speak("Hello.")).audio.toString(), "RIFFok");
  assert.equal(v.speechEngine(), "piper");
});

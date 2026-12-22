import assert from "node:assert/strict";
import { test } from "node:test";
import { joinWav, speakWhole } from "../../src/voice/speak-long.ts";
import { MAX_SPEAK_CHARS } from "../../src/voice/voice.ts";

const wav = (samples: number, value: number, streamed = false) => {
  const b = Buffer.alloc(44 + samples * 2);
  b.write("RIFF", 0); b.writeUInt32LE(36 + samples * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(16000, 24); b.writeUInt32LE(32000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36);
  b.writeUInt32LE(streamed ? 0xffffffff : samples * 2, 40);
  for (let i = 0; i < samples; i++) b.writeInt16LE(value, 44 + i * 2);
  return b;
};

test("E-1221: a reply longer than the engine's limit is spoken to its last word", async () => {
  const said: string[] = [];
  const text = Array.from({ length: 12 }, (_, i) => `This is sentence number ${i} of the answer.`).join(" ");
  const out = await speakWhole({ speechEngine: () => "groq", speak: async (t) => { said.push(t); return { audio: wav(10, said.length, true), mime: "audio/wav" }; } }, text);
  assert.ok(said.length > 1 && said.every((s) => s.length <= MAX_SPEAK_CHARS));
  assert.equal(said.join(" "), text);
  assert.equal(out.audio.readUInt32LE(40), said.length * 20);
  assert.equal(out.audio.readInt16LE(out.audio.length - 2), said.length);
});

test("pieces in different formats are refused rather than joined into noise", async () => {
  const other = wav(10, 1); other.writeUInt32LE(24000, 24);
  assert.throws(() => joinWav([wav(10, 1), other]), /format/);
  let n = 0;
  await assert.rejects(speakWhole({ speechEngine: () => "cloudflare", speak: async () => ({ audio: wav(4, 1), mime: n++ ? "audio/wav" : "audio/mpeg" }) }, "One sentence here. ".repeat(30)), /changed half way/);
});

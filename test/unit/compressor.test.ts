import test from "node:test";
import assert from "node:assert";
import { NativeContextCompressor } from "../../src/memory/compressor.ts";
import type { MessageTurn } from "../../src/memory/compressor.ts";

test("NativeContextCompressor elides middle turns when budget exceeded", () => {
  const compressor = new NativeContextCompressor({ targetMaxTokens: 50, preserveHeadTurns: 2, preserveTailTurns: 2 });
  
  const turns: MessageTurn[] = [
    { role: "system", content: "You are IMPEX." },
    { role: "user", content: "Hello" },
    { role: "assistant", content: "Hi there!" },
    { role: "tool", content: "Some long tool output that takes up a lot of tokens in the middle of the conversation..." },
    { role: "assistant", content: "Working on it..." },
    { role: "user", content: "Status update?" },
    { role: "assistant", content: "All done!" }
  ];

  const compressed = compressor.compressTrajectory(turns);
  assert.strictEqual(compressed.length, 5); // 2 head + 1 summary + 2 tail
  assert.ok(compressed[2] && compressed[2].content.includes("Context Elided"));
});

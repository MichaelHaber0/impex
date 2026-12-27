// Builds src/shared/meaning.br, the table behind src/shared/meaning.ts (ADR-0387), from the open set of word vectors
// potion-base-8M by the Minish Lab (MIT, made from BAAI/bge-base-en-v1.5, MIT), revision bf8b056651a2c21b8d2565580b8569da283cab23:
//   https://huggingface.co/minishlab/potion-base-8M: model.safetensors and vocab.txt
// Run: node scripts/build-meaning.ts <folder with both>
// Kept are the words and word pieces of Latin letters and digits, and of their 256 numbers the 128 that say most (they are
// sorted that way), each in 4 bits with one scale per word: a sixteenth of the size at nearly the same quality (measured, ADR-0387).
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { brotliCompressSync, constants } from "node:zlib";
import { SIZE } from "../src/shared/meaning.ts";

const dir = process.argv[2];
if (!dir) throw new Error("Give the folder with model.safetensors and vocab.txt.");
const model = readFileSync(join(dir, "model.safetensors"));
const sum = createHash("sha256").update(model).digest("hex");
if (sum !== "f65d0f325faadc1e121c319e2faa41170d3fa07d8c89abd48ca5358d9a223de2") throw new Error(`This is another revision of the set (${sum}): measure it before it is used.`);
const head = Number(model.readBigUInt64LE(0)), { shape: [rows, wide], data_offsets: [from] } = (JSON.parse(model.toString("utf8", 8, 8 + head)) as { embeddings: { shape: [number, number]; data_offsets: [number, number] } }).embeddings;
const vocabulary = readFileSync(join(dir, "vocab.txt"), "utf8").replace(/\n$/, "").split("\n");
if (vocabulary.length !== rows) throw new Error(`${vocabulary.length} words for ${rows} rows.`);

const kept = vocabulary.map((word, row) => ({ word, row })).filter(({ word }) => /^(?:##)?[a-z0-9]+$/.test(word));
const words = Buffer.from(kept.map((k) => k.word).join("\n")), scales = Buffer.alloc(kept.length * 4), halves = Buffer.alloc(kept.length * SIZE / 2), length = Buffer.alloc(4);
length.writeUInt32LE(words.length);
for (const [i, { row }] of kept.entries()) {
  const numbers = Array.from({ length: SIZE }, (_, k) => model.readFloatLE(8 + head + from + (row * wide + k) * 4)), scale = Math.max(...numbers.map(Math.abs)) / 7 || 1;
  scales.writeFloatLE(scale, i * 4);
  for (let k = 0; k < SIZE; k += 2) halves[(i * SIZE + k) / 2] = Math.round(numbers[k]! / scale) + 8 << 4 | Math.round(numbers[k + 1]! / scale) + 8;
}
const all = Buffer.concat([length, words, scales, halves]);
const out = brotliCompressSync(all, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: all.length } });
writeFileSync(new URL("../src/shared/meaning.br", import.meta.url), out);
console.log(`${kept.length} words and pieces, ${all.length} bytes, packed ${out.length}`);

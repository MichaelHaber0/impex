// The server's own ffmpeg and pdftotext under the new limits, with made-up files (never anybody's). Run from the new line folder inside a
// unit with the line's memory limit. Prints one line per file; exit code 1 when one gives no result.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
const media = await import(pathToFileURL(join(process.cwd(), "src/public/media.ts")).href);
const dir = mkdtempSync(join(tmpdir(), "impex-media-try-"));
let bad = 0;
const make = (name, ...args) => { const f = join(dir, name), r = spawnSync("ffmpeg", ["-nostdin", "-hide_banner", "-loglevel", "error", "-threads", "1", "-f", "lavfi", ...args, "-y", f], { encoding: "utf8" }); if (r.status !== 0) throw new Error(`could not make ${name}: ${r.stderr}`); return readFileSync(f); };
const tryOne = async (what, run) => { const t = Date.now(); let size = 0, why = ""; try { size = await run() ?? 0; } catch (e) { why = String(e?.message ?? e).slice(0, 200); } if (!size) bad++; console.log(`${size ? "ok  " : "FAIL"} ${what}: ${size} in ${Date.now() - t} ms ${why}`); };
try {
  console.log("memory limit MB", Math.round((process.constrainedMemory?.() ?? 0) / 1048576), "warnings", media.memoryWarnings(process.env).length);
  for (const s of [15, 300]) {
    const caf = make(`note${s}.caf`, "-i", `anoisesrc=d=${s}:a=0.05:r=48000`, "-ac", "1", "-c:a", "libopus", "-b:a", "24k");
    await tryOne(`voice note of ${s} s to WAV`, async () => (await media.toSpeechWav(caf))?.length);
    await tryOne(`voice note of ${s} s to AAC`, async () => (await media.convert(caf, { ext: "m4a", args: ["-t", "300", "-vn", "-ac", "1", "-ar", "16000", "-c:a", "aac", "-aac_coder", "fast", "-b:a", "48k", "-f", "ipod"] }))?.length);
  }
  const jpg = make("photo.jpg", "-i", "testsrc2=s=4032x3024", "-frames:v", "1");
  await tryOne("picture of 12 megapixels", async () => (await media.toJpeg(jpg))?.length);
  const text = "BT /F1 24 Tf 72 700 Td (Hello from a made up file) Tj ET";
  const parts = ["<</Type/Catalog/Pages 2 0 R>>", "<</Type/Pages/Kids[3 0 R]/Count 1>>", "<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>", `<</Length ${text.length}>>stream\n${text}\nendstream`, "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>"];
  let pdf = "%PDF-1.4\n"; const at = parts.map((p, i) => { const o = pdf.length; pdf += `${i + 1} 0 obj${p}endobj\n`; return o; }); const x = pdf.length;
  pdf += `xref\n0 6\n0000000000 65535 f \n${at.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer<</Size 6/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`;
  await tryOne("small PDF", async () => { const r = await media.documentText({ name: "a.pdf", mime: "application/pdf", bytes: Buffer.from(pdf) }); return r && "text" in r && r.text.includes("made up file") ? r.text.length : 0; });
} finally { rmSync(dir, { recursive: true, force: true }); }
process.exitCode = bad ? 1 : 0;

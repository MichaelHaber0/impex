// Drawings, moving pictures and sounds that a small program makes (ADR-0400, E-1857), for both of IMPEX's lines. No network and no
// model. The programs run in the real sealed box, and the pictures and sounds are made by the ffmpeg of this computer (as on the
// server); those tests are skipped where it is not installed.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { convert } from "../../src/shared/convert.ts";
import { checkedSvg, pictureOf } from "../../src/shared/svg-check.ts";
import { animationTool } from "../../src/tools/builtin/animation.ts";
import type { ToolContext } from "../../src/tools/registry.ts";

const ctx = {} as ToolContext;
const draws = spawnSync("ffmpeg", ["-hide_banner", "-decoders"], { encoding: "utf8" }).stdout?.includes("librsvg") ?? false;
const needs = { skip: draws ? false : "ffmpeg with SVG is not installed" };

test("a drawing may hold shapes, text and colours; what names a file, an address or a program is refused by name", () => {
  const ok = checkedSvg(`<?xml version="1.0"?><!DOCTYPE svg><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><!-- a note --><defs><linearGradient id="g"><stop offset="0" stop-color="red"/></linearGradient></defs><rect width="10" height="10" fill="url(#g)"/><text x="1" y="5">Tom &amp; Dana</text></svg>`);
  assert.match(ok, /^<svg viewBox="0 0 10 10"><defs>.*fill="url\(#g\)"\/><text x="1" y="5">Tom &amp; Dana<\/text><\/svg>$/);
  for (const [svg, name] of [
    [`<image href="file:///etc/passwd"/>`, /<image>/], [`<image href="data:image/png;base64,AAAA"/>`, /<image>/], [`<script>1</script>`, /<script>/], [`<foreignObject><p>x</p></foreignObject>`, /<foreignObject>/],
    [`<xi:include href="file:///etc/passwd"/>`, /<xi:include>/], [`<feImage href="x.png"/>`, /<feImage>/], [`<use href="other.svg#a"/>`, /other\.svg/], [`<rect fill="url(http://x.example/a.svg#b)"/>`, /x\.example/],
    [`<rect style="fill:url('file:///a#b')"/>`, /file:/], [`<style>@import url(http://x.example/a.css);</style>`, /@import/], [`<style>rect{fill:url(//x.example/b)}</style>`, /x\.example/],
    [`<!DOCTYPE svg [<!ENTITY a "aaaa">]><text>&a;</text>`, /ENTITY|DOCTYPE/],
  ] as const) assert.throws(() => checkedSvg(svg), name, svg);
});

test("small slips are put right, a drawing that cannot be read is refused with the place", () => {
  assert.equal(checkedSvg(`<circle cx=50 cy='60' r="5" strokeWidth="2" onclick="x()">`), `<circle cx="50" cy="60" r="5" stroke-width="2"/>`);
  assert.equal(checkedSvg(`<g><circle r="1"><rect width="2"></g>`), `<g><circle r="1"/><rect width="2"/></g>`, "a shape that was not closed ends where it stands");
  assert.equal(checkedSvg(`<text>Q&A for 5 > 3, "ok"</text>`), `<text>Q&amp;A for 5 &gt; 3, "ok"</text>`);
  assert.equal(checkedSvg(`<text>&copy; 2026 &#9731;</text>`), `<text>&amp;copy; 2026 &#9731;</text>`);
  assert.throws(() => checkedSvg(`<g><text>Hi</g>`), /<text> is not closed/);
  assert.throws(() => checkedSvg(`<rect width="5`), /<rect width="5/);
  assert.throws(() => checkedSvg(`a circle, red`), /no shape/);
  assert.throws(() => checkedSvg(``), /no shape/);
});

test("a long broken drawing is read in no time (one line of the public number waits for it)", () => {
  for (const text of ["<!--".repeat(20_000), "<rect ".repeat(20_000), `<g a="`.repeat(20_000), "<g>".repeat(20_000), "&".repeat(100_000), `<rect ${`a="b" `.repeat(20_000)}`, `<rect ${"a= ".repeat(20_000)}/>`, `<text>${"<".repeat(50_000)}`]) {
    const t = performance.now();
    try { checkedSvg(text); } catch { /* the time counts */ }
    assert.ok(performance.now() - t < 400, `${text.slice(0, 12)}: ${Math.round(performance.now() - t)} ms`);
  }
});

test("a picture is made as large as a phone shows it, whatever size the drawing names", needs, async () => {
  const size = async (svg: string) => { const png = await convert(Buffer.from(pictureOf(svg)), { ext: "png", args: ["-frames:v", "1", "-f", "image2"] }); assert.ok(png, svg); return [png.readUInt32BE(16), png.readUInt32BE(20)]; };
  assert.deepEqual(await size(`<svg viewBox="0 0 24 12"><rect width="24" height="12" fill="teal"/></svg>`), [1024, 512]);
  assert.deepEqual(await size(`<svg width="300px" height="600"><rect width="300" height="600"/></svg>`), [512, 1024]);
  assert.deepEqual(await size(`<svg><circle cx="50" cy="50" r="40"/></svg>`), [1024, 1024]);
  assert.deepEqual(await size(`<svg viewBox="0 0 100000 1"><rect width="100000" height="1"/></svg>`), [1024, 64], "a line stays a picture");
});

const BALL = `const W = 200, H = 200;
function frame(t) {
  const y = 30 + 140 * Math.abs(Math.cos(t * Math.PI));
  return \`<svg width="\${W}" height="\${H}"><rect width="100%" height="100%" fill="#eef6ff"/><circle cx="100" cy="\${200 - y}" r="20" fill="tomato"/></svg>\`;
}`;
function studio(o: { room?: boolean } = {}) {
  const made: { name: string; mime: string; bytes: Buffer }[] = [];
  const keep = (f: { name: string; mime: string; bytes: Buffer }) => { made.push(f); return `Made ${f.name}.`; };
  return { made, animation: animationTool({ keep, room: () => o.room ?? true }) };
}
const frames = (gif: Buffer) => { let n = 0; for (let i = 0; i < gif.length - 3; i++) if (gif[i] === 0x21 && gif[i + 1] === 0xf9 && gif[i + 2] === 4) n++; return n; };

test("a moving picture: the program draws every moment, and the file is a GIF that goes round, or a video", needs, async () => {
  const s = studio();
  const said = String(await s.animation.run({ filename: "bouncing ball", seconds: 2, width: 200, height: 200, code: BALL }, ctx));
  assert.match(said, /^Made bouncing ball\.gif\./);
  assert.match(said, /2 seconds, 40 pictures/);
  await s.animation.run({ filename: "ball.mp4", seconds: 1, width: 200, height: 201, code: BALL }, ctx);
  assert.deepEqual(s.made.map((f) => [f.name, f.mime]), [["bouncing ball.gif", "image/gif"], ["ball.mp4", "video/mp4"]]);
  const [gif, mp4] = s.made.map((f) => f.bytes) as [Buffer, Buffer];
  assert.equal(gif.subarray(0, 6).toString(), "GIF89a");
  assert.deepEqual([gif.readUInt16LE(6), gif.readUInt16LE(8), frames(gif)], [200, 200, 40]);
  assert.ok(gif.includes("NETSCAPE2.0"), "it goes round");
  assert.equal(mp4.subarray(4, 8).toString(), "ftyp");
});

test("the longest and largest GIF is made within the memory a drawing gets on the public line (E-1861)", needs, async () => {
  const s = studio();
  assert.match(String(await s.animation.run({ filename: "long.gif", seconds: 12, width: 640, height: 640, code: BALL }, ctx)), /^Made long\.gif[^]*640 x 640/);
});

test("the ways a model writes the program all work: a function, an arrow, only the arrow, only the inside", needs, async () => {
  for (const code of [
    "const frame = (t, i) => `<circle cx=\"${t * 100}\" cy=\"50\" r=\"9\"/>`;",
    "(t) => `<circle cx=\"${t * 100}\" cy=\"50\" r=\"9\"/>`",
    "t => '<circle cx=\"' + t * 100 + '\" cy=\"50\" r=\"9\"/>'",
    "function (t) { return `<circle cx=\"${t * 100}\" cy=\"50\" r=\"9\"/>` }",
    "const x = t * WIDTH;\nreturn `<circle cx=\"${x}\" cy=\"${HEIGHT / 2}\" r=\"9\"/>`;",
    "let stars = [1, 2, 3];\nfunction frame(t) { return stars.map((s) => `<circle cx=\"${s * 20 * t}\" cy=\"${s * 30}\" r=\"4\"/>`); }",
  ]) {
    const s = studio();
    await s.animation.run({ filename: "a.gif", seconds: 0.5, width: 100, height: 100, code }, ctx);
    assert.equal(frames(s.made[0]!.bytes), 10, code);
  }
});

test("a program that fails, draws nothing, stands still or draws what it may not is told so, and no file is made", needs, async () => {
  const s = studio(), run = (code: string, more = {}) => s.animation.run({ filename: "a.gif", seconds: 1, width: 100, height: 100, code, ...more }, ctx);
  await assert.rejects(run("function frame(t) {\n  return circle(t);\n}"), /circle is not defined.*line 2/s);
  await assert.rejects(run("function frame(t) { }"), /frame\(0\) gave undefined/);
  await assert.rejects(run("const frame = () => `<circle r=\"5\"/>`"), /nothing moves/i);
  await assert.rejects(run("const frame = (t) => `<image href=\"x.png\" x=\"${t}\"/>`"), /<image>/);
  await assert.rejects(run("const frame = (t) => `<g><text x=\"${t}\">Hi</g>`"), /<text> is not closed/);
  await assert.rejects(run("function frame(t) { while (true) {} }"), /longer than 5 seconds/);
  await assert.rejects(run(BALL, { filename: "ball.mov" }), /\.gif or \.mp4/);
  await assert.rejects(studio({ room: false }).animation.run({ filename: "a.gif", seconds: 1, code: BALL }, ctx), /no room/i);
  assert.equal(s.made.length, 0);
});

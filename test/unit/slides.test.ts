// PowerPoint files (E-1855, ADR-0400): a deck people can show and go on editing. That LibreOffice and python-pptx open it, with the
// text where it belongs, was checked by hand on 2026-12-24; here the parts are read back.
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ToolSpec } from "../../src/models/types.ts";
import { TurnFiles } from "../../src/public/files.ts";
import { makerTools } from "../../src/public/makers.ts";
import { offerTools } from "../../src/public/tool-offer.ts";
import { SLIDE_COLORS, toPptx } from "../../src/tools/builtin/slides.ts";
import type { ToolContext } from "../../src/tools/registry.ts";
import { readZip, validateFile } from "../../src/workspace/artifacts.ts";

const parts = (b: Buffer) => { const z = readZip(b); return { names: [...z.keys()], xml: (n: string) => z.get(n)!.toString("utf8"), slides: [...z.keys()].filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)) }; };
const said = (xml: string) => [...xml.matchAll(/<a:p>(.*?)<\/a:p>/gs)].map((p) => [...p[1]!.matchAll(/<a:t>(.*?)<\/a:t>/gs)].map((t) => t[1]).join(""));

test("a deck has a title slide, slides with their points in the places PowerPoint knows, and the speaker's notes", () => {
  const deck = toPptx([{ title: "Volcanoes & <fire>", bullets: ["A talk for class 7"] }, { title: "How one forms", bullets: ["Plates **collide**", "- magma rises", "See [the map](https://maps.example/v)"], notes: "Show the picture first.\nThen ask who has seen one." }], { color: "red" });
  assert.deepEqual({ ...validateFile("v.pptx", deck), detail: "" }, { ok: true, kind: "pptx", detail: "" });
  const p = parts(deck);
  assert.equal(p.slides.length, 2);
  assert.match(p.xml("ppt/presentation.xml"), /<p:sldSz cx="12192000" cy="6858000"\/>/, "wide, as screens are");
  assert.match(p.xml("ppt/slides/slide1.xml"), /<p:ph type="ctrTitle"\/>[^]*Volcanoes &amp; &lt;fire&gt;[^]*<p:ph type="subTitle" idx="1"\/>[^]*A talk for class 7/);
  const two = p.xml("ppt/slides/slide2.xml");
  assert.match(two, /<p:ph type="title"\/>[^]*How one forms[^]*<p:ph idx="1"\/>/);
  assert.match(two, /<a:rPr[^>]* b="1"[^>]*>(?:(?!<a:t>).)*<\/a:rPr><a:t>collide<\/a:t>|<a:rPr[^>]* b="1"[^>]*\/><a:t>collide<\/a:t>/);
  assert.match(two, /<a:pPr lvl="1"[^>]*\/?>(?:(?!<a:t>).)*<a:t>magma rises<\/a:t>/, "a point under a point");
  assert.match(two, /<a:hlinkClick r:id="(rId\d+)"\/>/); assert.match(p.xml("ppt/slides/_rels/slide2.xml.rels"), /Target="https:\/\/maps\.example\/v" TargetMode="External"/);
  assert.match(p.xml("ppt/notesSlides/notesSlide2.xml"), /Show the picture first\.[^]*Then ask who has seen one\./);
  assert.ok(!p.names.includes("ppt/notesSlides/notesSlide1.xml"));
  assert.ok(p.xml("ppt/theme/theme1.xml").includes(SLIDE_COLORS.red[1]));
  // Every part that is named is there, and every part that is there is named.
  const types = p.xml("[Content_Types].xml"), named = [...types.matchAll(/PartName="\/([^"]+)"/g)].map((m) => m[1]!).sort();
  assert.deepEqual(named, p.names.filter((n) => n.endsWith(".xml") && n !== "[Content_Types].xml").sort());
  for (const n of p.names.filter((x) => x.endsWith(".rels"))) for (const m of p.xml(n).matchAll(/Target="([^"]+)"(?! TargetMode)/g)) {
    const base = n.replace(/_rels\/[^/]*$/, ""), at = new URL(m[1]!, `https://x/${base}`).pathname.slice(1);
    assert.ok(p.names.includes(at), `${n} names ${at}`);
  }
});

test("what does not fit on one slide goes on on the next, and letters get smaller before that", () => {
  const size = (xml: string) => Number(/<p:ph idx="1"\/>[^]*?sz="(\d+)"/.exec(xml)![1]);
  const few = parts(toPptx([{ title: "T" }, { title: "Few", bullets: ["One", "Two"] }])), many = parts(toPptx([{ title: "T" }, { title: "Many", bullets: Array.from({ length: 9 }, (_, i) => `Point ${i} with some more words, so many that the line wraps when letters are big`) }]));
  assert.equal(size(few.xml("ppt/slides/slide2.xml")), 2800);
  assert.ok(size(many.xml("ppt/slides/slide2.xml")) < 2400); assert.equal(many.slides.length, 2);
  const flood = parts(toPptx([{ title: "T" }, { title: "Flood", bullets: Array.from({ length: 40 }, (_, i) => `Point number ${i}: ${"words ".repeat(20)}`) }]));
  assert.ok(flood.slides.length >= 4); assert.deepEqual(said(flood.xml("ppt/slides/slide3.xml"))[0], "Flood (2)");
  const all = flood.slides.flatMap((n) => said(flood.xml(n))).filter((t) => t.startsWith("Point number")); assert.equal(all.length, 40);
});

test("Hebrew runs from right to left, a first slide full of points stays a slide of points, and no slides are no deck", () => {
  assert.match(parts(toPptx([{ title: "T" }, { title: "שלום", bullets: ["הרי געש"] }])).xml("ppt/slides/slide2.xml"), /<a:pPr[^>]*rtl="1"[^>]*>[^]*הרי געש/);
  const straight = parts(toPptx([{ title: "Agenda", bullets: ["a", "b", "c", "d"] }]));
  assert.match(straight.xml("ppt/slides/slide1.xml"), /<p:ph type="title"\/>/);
  assert.throws(() => toPptx([]), /at least one slide/);
});

test("the public number makes the deck and sends it; a request for slides brings the tool", async () => {
  const files = new TurnFiles(), { slides } = makerTools(files, { tainted: () => false, now: Date.now });
  assert.match(String(await slides.run({ filename: "Volcanoes.pptx", slides: [{ title: "Volcanoes" }, { title: "Lava", bullets: ["Hot"] }] }, {} as ToolContext)), /^Made Volcanoes\.pptx \(\d+ KB\)\. It goes to the user with your reply[^]*2 slides/);
  assert.equal(files.files[0]!.mime, "application/vnd.openxmlformats-officedocument.presentationml.presentation");
  await assert.rejects(async () => slides.run({ filename: "x", slides: [{ title: "Only titles" }, { title: "Two" }, { title: "Three" }] }, {} as ToolContext), /without a single point/);
  const offered = (t: string) => offerTools(["web_search", "make_slides"].map((name) => ({ name, description: "", inputSchema: {} }) as unknown as ToolSpec), t).some((s) => s.name === "make_slides");
  for (const yes of ["make me a powerpoint about volcanoes, 5 slides", "i need a presentation for class on the civil war", "a slide deck for my pitch", "make it a pptx", "slideshow about cats", "תכין לי מצגת על הרי געש", "hazme una presentación sobre volcanes"]) assert.equal(offered(yes), true, yes);
  for (const no of ["whats 5 plus 5", "present for my mom", "remind me to call bob", "make a word doc"]) assert.equal(offered(no), false, no);
});

// PowerPoint files without a dependency (E-1855, ADR-0400), for both of IMPEX's lines: a title slide, slides with points in the
// places PowerPoint knows (so its outline, its designs and its screen reader work), the speaker's notes, one colour through the
// whole deck. Letters get smaller until a slide's points fit; what still does not goes on on the next slide.
import { zip } from "./data.ts";
import { runs } from "./docs.ts";

/** Dark for the title slide and the headings, bright for the bar. */
export const SLIDE_COLORS = {
  blue: ["1E3A5F", "2563EB"], green: ["14532D", "16A34A"], red: ["7F1D1D", "DC2626"], orange: ["7C2D12", "EA580C"], purple: ["4C1D95", "7C3AED"], teal: ["134E4A", "0D9488"], gray: ["1F2937", "6B7280"],
} as const;
export type SlideColor = keyof typeof SLIDE_COLORS;
export interface Slide { title: string; bullets?: readonly string[]; notes?: string }

const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", PACKAGE = "http://schemas.openxmlformats.org/package/2006";
const NS = `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${OFFICE}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"`;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
const RTL = /^[^\p{L}]*[\p{Script=Hebrew}\p{Script=Arabic}]/u;
type Rel = [id: string, type: string, target: string, outside?: boolean];
const rels = (items: readonly Rel[]) => `${HEAD}<Relationships xmlns="${PACKAGE}/relationships">${items.map(([id, type, target, outside]) => `<Relationship Id="${id}" Type="${type.startsWith("http") ? type : `${OFFICE}/${type}`}" Target="${esc(target)}"${outside ? ' TargetMode="External"' : ""}/>`).join("")}</Relationships>`;

// Where things stand on a 13.33 x 7.5 inch slide, in the format's own unit (914,400 to an inch).
const WIDE = 12_192_000, HIGH = 6_858_000, BODY = { x: 838_200, y: 1_825_625, w: 10_515_600, h: 4_351_338 }, POINT = 12_700;
const frame = (x: number, y: number, w: number, h: number) => `<a:xfrm><a:off x="${x}" y="${y}"/><a:ext cx="${w}" cy="${h}"/></a:xfrm>`;
const GROUP = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
/** A place for text that the deck's design knows (`ph`). `at` only where the design defines it; a slide takes it over. */
const place = (id: number, name: string, ph: string, paras: string, at = "", body = "<a:bodyPr/>") =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph ${ph}/></p:nvPr></p:nvSpPr><p:spPr>${at}</p:spPr><p:txBody>${body}<a:lstStyle/>${paras}</p:txBody></p:sp>`;
const bar = (id: number, x: number, y: number, w: number, h: number, color: string) =>
  `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Bar ${id}"/><p:cNvSpPr/><p:nvPr userDrawn="1"/></p:nvSpPr><p:spPr>${frame(x, y, w, h)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:schemeClr val="${color}"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>`;

/** A line of text with its bold, slanted and linked words. `link` gives an address its number in the slide's list. */
function para(text: string, size: number, link: (url: string) => string, level = 0): string {
  const words = runs(text).map((r) => {
    const inside = r.link ? `<a:hlinkClick r:id="${link(r.link)}"/>` : r.code ? '<a:latin typeface="Consolas"/>' : "";
    const about = `lang="en-US" sz="${size * 100}"${r.bold ? ' b="1"' : ""}${r.italic ? ' i="1"' : ""} dirty="0"`;
    return `<a:r>${inside ? `<a:rPr ${about}>${inside}</a:rPr>` : `<a:rPr ${about}/>`}<a:t>${esc(r.text)}</a:t></a:r>`;
  }).join("");
  const about = `${level ? ` lvl="${level}"` : ""}${RTL.test(text) ? ' algn="r" rtl="1"' : ""}`;
  return `<a:p>${about ? `<a:pPr${about}/>` : ""}${words}</a:p>`;
}

const SIZES = [28, 24, 20, 18], under = (b: string) => /^(?:\s{2,}|\s*[-–•*]\s+)/.test(b);
/** The height of these points in letters of `size`: a letter of Calibri is 0.44 of its size wide (measured on a page of LibreOffice). */
const tall = (points: readonly string[], size: number) => points.reduce((sum, b) => sum + Math.ceil((b.length + 2) / ((BODY.w / POINT - 60 - (under(b) ? 36 : 0)) / (size * 0.45))) * size * 1.12 + 9, 0);
const ROOM = BODY.h / POINT - 10;

/** The slides as they will be shown: too many points go on on further ones. */
function laidOut(slides: readonly Slide[]): (Slide & { size: number; opening: boolean })[] {
  return slides.flatMap((s, i): (Slide & { size: number; opening: boolean })[] => {
    const rest = (s.bullets ?? []).map((b) => b.replace(/\s*\n\s*/g, " ").trimEnd()).filter((b) => b.trim());
    if (i === 0 && rest.length <= 2 && rest.join("").length <= 200) return [{ ...s, bullets: rest, size: 24, opening: true }];
    // As many slides as it takes, each with about as many points, all in letters of one size.
    let pages = [rest], size = SIZES.find((z) => tall(rest, z) <= ROOM);
    for (let n = 2; !size; n++) {
      const each = Math.ceil(rest.length / n);
      pages = Array.from({ length: Math.ceil(rest.length / each) }, (_, k) => rest.slice(k * each, (k + 1) * each));
      size = SIZES.slice(0, 3).find((z) => pages.every((p) => tall(p, z) <= ROOM)) ?? (each === 1 ? 14 : undefined);
    }
    return pages.map((bullets, k) => ({ title: k ? `${s.title} (${k + 1})` : s.title, bullets, size: size!, opening: false, ...(s.notes && !k ? { notes: s.notes } : {}) }));
  });
}

const paint = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>', stroke = `<a:ln w="9525">${paint}</a:ln>`, effect = "<a:effectStyle><a:effectLst/></a:effectStyle>";
const theme = ([dark, bright]: readonly [string, string]) => `${HEAD}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="IMPEX"><a:themeElements><a:clrScheme name="IMPEX">${
  Object.entries({ dk1: "1F2937", lt1: "FFFFFF", dk2: dark, lt2: "F3F4F6", accent1: bright, accent2: "F59E0B", accent3: "10B981", accent4: "8B5CF6", accent5: "EC4899", accent6: "0EA5E9", hlink: bright, folHlink: dark }).map(([n, v]) => `<a:${n}><a:srgbClr val="${v}"/></a:${n}>`).join("")
}</a:clrScheme><a:fontScheme name="IMPEX"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="IMPEX"><a:fillStyleLst>${paint.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${stroke.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${effect.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${paint.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;

const COLORS = '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';
const ground = (color: string) => `<p:bg><p:bgPr><a:solidFill><a:schemeClr val="${color}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>`;
const sample = (text: string) => `<a:p><a:r><a:rPr lang="en-US"/><a:t>${text}</a:t></a:r></a:p>`;
const letters = (size: number, color: string, more = "") => `<a:defRPr sz="${size * 100}"${more}><a:solidFill><a:schemeClr val="${color}"/></a:solidFill><a:latin typeface="+mn-lt"/></a:defRPr>`;
const NUMBER = '<a:p><a:pPr algn="r"/><a:fld id="{5B1D3A4E-0F62-4C0B-9C55-1B1F6E1C9A01}" type="slidenum"><a:rPr lang="en-US" sz="1200"/><a:t>‹#›</a:t></a:fld></a:p>';
const numberAt = frame(8_610_600, 6_356_350, 2_743_200, 365_125), titleAt = frame(838_200, 365_125, 10_515_600, 1_190_000), bodyAt = frame(BODY.x, BODY.y, BODY.w, BODY.h);

const master = `${HEAD}<p:sldMaster ${NS}><p:cSld>${ground("bg1")}<p:spTree>${GROUP}${place(2, "Title", 'type="title"', sample("Title"), titleAt, '<a:bodyPr anchor="b"><a:normAutofit/></a:bodyPr>')}${place(3, "Text", 'type="body" idx="1"', sample("Text"), bodyAt, "<a:bodyPr><a:normAutofit/></a:bodyPr>")}${place(4, "Slide Number", 'type="sldNum" sz="quarter" idx="4"', NUMBER, numberAt)}</p:spTree></p:cSld>${COLORS}<p:sldLayoutIdLst><p:sldLayoutId id="${2 ** 31 + 1}" r:id="rId1"/><p:sldLayoutId id="${2 ** 31 + 2}" r:id="rId2"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle><a:lvl1pPr algn="l"><a:lnSpc><a:spcPct val="90000"/></a:lnSpc>${letters(38, "tx2", ' b="1"')}</a:lvl1pPr></p:titleStyle><p:bodyStyle>${
  [28, 24, 20].map((size, i) => `<a:lvl${i + 1}pPr marL="${285_750 + i * 457_200}" indent="-285750"><a:lnSpc><a:spcPct val="100000"/></a:lnSpc><a:spcBef><a:spcPts val="900"/></a:spcBef><a:buClr><a:schemeClr val="accent1"/></a:buClr><a:buFont typeface="Arial"/><a:buChar char="${i % 2 ? "–" : "•"}"/>${letters(size, "tx1")}</a:lvl${i + 1}pPr>`).join("")
}</p:bodyStyle><p:otherStyle/></p:txStyles></p:sldMaster>`;
const opening = `${HEAD}<p:sldLayout ${NS} type="title" preserve="1" showMasterSp="0"><p:cSld name="Title Slide">${ground("tx2")}<p:spTree>${GROUP}${bar(5, 0, HIGH - 228_600, WIDE, 228_600, "accent1")}${place(2, "Title", 'type="ctrTitle"', sample("Title"), frame(1_066_800, 1_500_000, 10_058_400, 2_200_000), `<a:bodyPr anchor="b"><a:normAutofit/></a:bodyPr>`).replace("<a:lstStyle/>", `<a:lstStyle><a:lvl1pPr algn="l">${letters(54, "bg1", ' b="1"')}</a:lvl1pPr></a:lstStyle>`)}${place(3, "Subtitle", 'type="subTitle" idx="1"', sample("Subtitle"), frame(1_066_800, 3_850_000, 10_058_400, 1_500_000)).replace("<a:lstStyle/>", `<a:lstStyle><a:lvl1pPr marL="0" indent="0" algn="l"><a:buNone/>${letters(24, "bg2")}</a:lvl1pPr></a:lstStyle>`)}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
const content = `${HEAD}<p:sldLayout ${NS} type="obj" preserve="1"><p:cSld name="Title and Content"><p:spTree>${GROUP}${bar(5, 0, 0, 228_600, HIGH, "accent1")}${bar(6, 929_640, 1_620_000, 10_332_720, 19_050, "accent1")}${place(2, "Title", 'type="title"', sample("Title"))}${place(3, "Content", 'idx="1"', sample("Text"))}${place(4, "Slide Number", 'type="sldNum" sz="quarter" idx="12"', NUMBER)}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
const notesMaster = `${HEAD}<p:notesMaster ${NS}><p:cSld>${ground("bg1")}<p:spTree>${GROUP}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg" idx="2"/></p:nvPr></p:nvSpPr><p:spPr>${frame(685_800, 1_143_000, 5_486_400, 3_086_100)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr></p:sp>${place(3, "Notes", 'type="body" sz="quarter" idx="3"', sample("Notes"), frame(685_800, 4_400_550, 5_486_400, 3_600_450))}</p:spTree></p:cSld>${COLORS}<p:notesStyle><a:lvl1pPr>${letters(12, "tx1")}</a:lvl1pPr></p:notesStyle></p:notesMaster>`;

/** The whole file. The first slide opens the deck unless it holds more than two points. */
export function toPptx(slides: readonly Slide[], o: { title?: string; color?: SlideColor } = {}): Buffer {
  if (!slides.length) throw new Error("A presentation needs at least one slide.");
  const shown = laidOut(slides), title = o.title ?? slides[0]!.title, noted = shown.some((s) => s.notes?.trim());
  const files: [string, string][] = [], types: [string, string][] = [];
  const add = (name: string, type: string, xml: string, links?: readonly Rel[]) => {
    files.push([name, xml]); types.push([name, type]);
    if (links) files.push([name.replace(/([^/]+)$/, "_rels/$1.rels"), rels(links)]);
  };
  const SHOW = "application/vnd.openxmlformats-officedocument.presentationml";
  const list = shown.map((_, i): Rel => [`rId${i + 10}`, "slide", `slides/slide${i + 1}.xml`]);
  add("ppt/presentation.xml", `${SHOW}.presentation.main+xml`, `${HEAD}<p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="${2 ** 31}" r:id="rId1"/></p:sldMasterIdLst>${noted ? '<p:notesMasterIdLst><p:notesMasterId r:id="rId3"/></p:notesMasterIdLst>' : ""}<p:sldIdLst>${list.map(([id], i) => `<p:sldId id="${256 + i}" r:id="${id}"/>`).join("")}</p:sldIdLst><p:sldSz cx="${WIDE}" cy="${HIGH}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
    [["rId1", "slideMaster", "slideMasters/slideMaster1.xml"], ["rId2", "theme", "theme/theme1.xml"], ...(noted ? [["rId3", "notesMaster", "notesMasters/notesMaster1.xml"] as Rel] : []), ...list]);
  add("ppt/slideMasters/slideMaster1.xml", `${SHOW}.slideMaster+xml`, master, [["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"], ["rId2", "slideLayout", "../slideLayouts/slideLayout2.xml"], ["rId3", "theme", "../theme/theme1.xml"]]);
  for (const [i, xml] of [opening, content].entries()) add(`ppt/slideLayouts/slideLayout${i + 1}.xml`, `${SHOW}.slideLayout+xml`, xml, [["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"]]);
  const colors = theme(SLIDE_COLORS[o.color ?? "blue"]);
  add("ppt/theme/theme1.xml", "application/vnd.openxmlformats-officedocument.theme+xml", colors);
  if (noted) { add("ppt/theme/theme2.xml", "application/vnd.openxmlformats-officedocument.theme+xml", colors); add("ppt/notesMasters/notesMaster1.xml", `${SHOW}.notesMaster+xml`, notesMaster, [["rId1", "theme", "../theme/theme2.xml"]]); }
  for (const [i, s] of shown.entries()) {
    const n = i + 1, links: Rel[] = [["rId1", "slideLayout", `../slideLayouts/slideLayout${s.opening ? 1 : 2}.xml`]], notes = s.notes?.trim();
    if (notes) links.push(["rId2", "notesSlide", `../notesSlides/notesSlide${n}.xml`]);
    const link = (url: string) => { const id = `rId${links.length + 2}`; links.push([id, "hyperlink", url, true]); return id; };
    const long = s.title.length, heading = para(s.title, s.opening ? (long <= 50 ? 54 : long <= 100 ? 44 : 32) : long <= 45 ? 38 : long <= 100 ? 32 : 24, link);
    const points = (s.bullets ?? []).map((b) => (s.opening ? para(b.trim(), s.size, link) : under(b) ? para(b.replace(/^\s*(?:[-–•*]\s+)?/, ""), Math.max(14, s.size - 4), link, 1) : para(b.trim(), s.size, link))).join("") || '<a:p><a:endParaRPr lang="en-US"/></a:p>';
    const body = s.opening ? place(3, "Subtitle", 'type="subTitle" idx="1"', points) : s.bullets?.length ? place(3, "Content", 'idx="1"', points) : "";
    add(`ppt/slides/slide${n}.xml`, `${SHOW}.slide+xml`, `${HEAD}<p:sld ${NS}><p:cSld><p:spTree>${GROUP}${place(2, "Title", s.opening ? 'type="ctrTitle"' : 'type="title"', heading)}${body}${s.opening ? "" : place(4, "Slide Number", 'type="sldNum" sz="quarter" idx="12"', NUMBER.replace("‹#›", String(n)))}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`, links);
    if (notes) add(`ppt/notesSlides/notesSlide${n}.xml`, `${SHOW}.notesSlide+xml`, `${HEAD}<p:notes ${NS}><p:cSld><p:spTree>${GROUP}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp>${place(3, "Notes", 'type="body" idx="1"', notes.split(/\n+/).map((t) => `<a:p><a:r><a:rPr lang="en-US"/><a:t>${esc(t)}</a:t></a:r></a:p>`).join(""))}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`,
      [["rId1", "notesMaster", "../notesMasters/notesMaster1.xml"], ["rId2", "slide", `../slides/slide${n}.xml`]]);
  }
  add("docProps/core.xml", "application/vnd.openxmlformats-package.core-properties+xml", `${HEAD}<cp:coreProperties xmlns:cp="${PACKAGE}/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${esc(title)}</dc:title><dc:creator>IMPEX</dc:creator></cp:coreProperties>`);
  const named = `${HEAD}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${types.map(([n, t]) => `<Override PartName="/${n}" ContentType="${t}"/>`).join("")}</Types>`;
  return zip([["[Content_Types].xml", named], ["_rels/.rels", rels([["rId1", "officeDocument", "ppt/presentation.xml"], ["rId2", `${PACKAGE}/relationships/metadata/core-properties`, "docProps/core.xml"]])], ...files].map(([n, text]) => [n!, Buffer.from(text!)] as [string, Buffer]));
}

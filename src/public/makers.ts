// Files a public turn can make besides Word and Excel (ADR-0400, E-1846): any text file, calendar events, contacts, QR codes,
// charts, slides, moving pictures and sounds. The model gives plain fields or the text itself; the formats are written here by rule, on this server, with no
// service asked. Everything goes to the user's own chat through TurnFiles and nowhere else.
import { z } from "zod";
import { contactFile, contactsInput, eventFile, eventsInput, fileNameOf, type CardFile } from "../shared/cards.ts";
import { svgPng } from "../shared/convert.ts";
import { ONLY_SVG, pictureFor } from "../shared/svg-check.ts";
import { textFile as textFileOf } from "../shared/text-files.ts";
import { animationTool, type StudioOptions } from "../tools/builtin/animation.ts";
import { chartSvg } from "../tools/builtin/chart.ts";
import { qrPng } from "../tools/builtin/qr-png.ts";
import { SLIDE_COLORS, toPptx, type SlideColor } from "../tools/builtin/slides.ts";
import { soundTool } from "../tools/builtin/sounds.ts";
import type { Tool } from "../tools/registry.ts";
import { FILE_LIMITS, MIME, type TurnFiles } from "./files.ts";

const INSTEAD: Record<string, string> = { docx: "make_document", doc: "make_document", pdf: "make_document", xlsx: "make_spreadsheet", xls: "make_spreadsheet", ics: "make_event", vcf: "make_contact", png: "make_picture, make_qr or make_chart", jpg: "make_picture, make_qr or make_chart",
  pptx: "make_slides", ppt: "make_slides", gif: "make_animation", mp4: "make_animation", mov: "make_animation", mp3: "make_sound", wav: "make_sound", m4a: "make_sound" };

const fileInput = z.object({
  filename: z.string().trim().min(3).max(90).describe("With its ending: index.html, guests.csv, script.py."),
  content: z.string().min(1).max(200_000).describe("The whole text of the file."),
}).strict();
const qrInput = z.object({
  text: z.string().min(1).max(1000).describe("A link or text, at most 213 bytes. For Wi-Fi: WIFI:T:WPA;S:network name;P:password;;"),
  filename: z.string().trim().max(60).optional(),
}).strict();
const slidesInput = z.object({
  filename: z.string().trim().min(1).max(80),
  slides: z.array(z.object({
    title: z.string().trim().min(1).max(200),
    bullets: z.array(z.string().max(600)).max(40).optional().describe("3 to 6 short points with real content; one that starts with \"- \" stands under the one before."),
    notes: z.string().max(3_000).optional().describe("What the speaker says; only when asked for."),
  }).strict()).min(1).max(40).describe("The first is the title slide: the title, and at most a line below it."),
  color: z.enum(Object.keys(SLIDE_COLORS) as [SlideColor, ...SlideColor[]]).optional(),
}).strict();
const chartInput = z.object({
  type: z.enum(["bar", "line", "pie"]), title: z.string().trim().min(1).max(100),
  labels: z.array(z.string().max(60)).min(1).max(40), values: z.array(z.number()).min(1).max(40).describe("One number for each label, in the same order."),
  label_name: z.string().trim().max(40).optional().describe("What the labels are, such as Month."),
}).strict();

/** `linked` puts the links of source marks into a text or Markdown file; in code "[1]" is a place in a list. */
export function makerTools(out: TurnFiles, o: { tainted: () => boolean; now: () => number; linked?: (text: string) => string; png?: (svg: string) => Promise<Buffer | undefined>; /** Whether this server has room for a program, and the memory of one. */ box?: Pick<StudioOptions, "room" | "bytes"> }) {
  /** A text file by its ending; what a program saved comes in here too. */
  const textFile = async (filename: string, content: string): Promise<string> => {
    const text = o.linked && /\.(?:md|txt)$/i.test(filename) ? o.linked(content) : content;
    const f = textFileOf(filename, text, { tainted: o.tainted(), who: "the user", instead: INSTEAD });
    const picture = f.mime === "image/svg+xml" && out.files.length + 2 <= FILE_LIMITS.perTurn ? await pictureFor(content, o.png) : undefined;
    const said = out.add({ ...f, text });
    return picture ? `${said}\n${out.add({ name: f.name.replace(/svg$/, "png"), mime: "image/png", bytes: picture, text: `The drawing ${f.name} as a picture` })}` : f.mime === "image/svg+xml" ? `${said}\n${ONLY_SVG}` : said;
  };
  const card = (f: CardFile) => `${out.add({ name: f.name, mime: f.mime, bytes: f.bytes, text: f.said })}\n${f.said}`;
  const file: Tool<z.infer<typeof fileInput>> = {
    name: "make_file", description: "Make a text file of any kind for the user: a web page or small app (.html), CSV, source code, JSON, SVG, plain text. It is sent with your reply.",
    risk: "reversible", input: fileInput,
    async run({ filename, content }) { return textFile(filename, content); },
  };
  const event: Tool<z.infer<typeof eventsInput>> = {
    name: "make_event", description: "Make a calendar file (.ics) with one or more events, also repeating ones. A tap adds them to the user's calendar; no connected iPhone is needed. It keeps the time as the user said it, so no city or time zone is needed.",
    risk: "reversible", input: eventsInput, async run(i) { return card(eventFile(i, o.now())); },
  };
  const contact: Tool<z.infer<typeof contactsInput>> = {
    name: "make_contact", description: "Make a contact card (.vcf) for people or companies. A tap adds them to the user's contacts.",
    risk: "reversible", input: contactsInput, async run(i) { return card(contactFile(i)); },
  };
  const qr: Tool<z.infer<typeof qrInput>> = {
    name: "make_qr", description: "Make a QR code picture that holds a link, a text or a Wi-Fi sign-in. It is sent with your reply.",
    risk: "reversible", input: qrInput,
    async run({ text, filename }) { return out.add({ name: fileNameOf((filename ?? "QR code").replace(/\.png$/i, ""), "png"), mime: "image/png", bytes: qrPng(text, 600), text: `QR code for: ${text}` }); },
  };
  const chart: Tool<z.infer<typeof chartInput>> = {
    name: "make_chart", description: "Draw a bar, line or pie chart as a picture from labels and numbers. It is sent with your reply.",
    risk: "reversible", input: chartInput,
    async run({ type, title, labels, values, label_name }) {
      if (labels.length !== values.length) throw new Error(`Give as many labels as values: there are ${labels.length} labels and ${values.length} values.`);
      const x = label_name || " ", svg = chartSvg({ columns: [x, "Value"], rows: labels.map((l, i) => [l, values[i]!]) }, { type, x, y: "Value", title });
      const bytes = await (o.png ?? svgPng)(svg);
      if (!bytes) throw new Error("No picture can be drawn here right now. Send the numbers with make_spreadsheet or as a short list, and say so.");
      return out.add({ name: fileNameOf(title, "png"), mime: "image/png", bytes, text: `${type} chart “${title}”\n${labels.map((l, i) => `${l}: ${values[i]}`).join("\n")}` });
    },
  };
  const slides: Tool<z.infer<typeof slidesInput>> = {
    name: "make_slides", description: "Make a PowerPoint presentation (.pptx) for the user. It is sent with your reply.",
    risk: "reversible", input: slidesInput,
    async run(i) {
      if (i.slides.length > 2 && !i.slides.some((s) => s.bullets?.length)) throw new Error("Not made: these slides are titles without a single point. Give every slide after the first its bullets.");
      return `${out.add({ name: fileNameOf(i.filename.replace(/\.pptx?$/i, ""), "pptx"), mime: MIME.pptx, bytes: toPptx(i.slides, i.color ? { color: i.color } : {}) })}\n${i.slides.length} slides: ${i.slides.map((s) => s.title.slice(0, 60)).join(" / ").slice(0, 600)}`;
    },
  };
  const studio: StudioOptions = { keep: (f) => out.add(f), ...o.box };
  return { file, event, contact, qr, chart, slides, animation: animationTool(studio), sound: soundTool(studio), textFile };
}

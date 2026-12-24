// Files a public turn can make besides Word and Excel (ADR-0400, E-1846): any text file, calendar events, contacts, QR codes and
// charts. The model gives plain fields or the text itself; the formats are written here by rule, on this server, with no
// service asked. Everything goes to the user's own chat through TurnFiles and nowhere else.
import { z } from "zod";
import { contactFile, contactsInput, eventFile, eventsInput, fileNameOf, type CardFile } from "../shared/cards.ts";
import { chartSvg } from "../tools/builtin/chart.ts";
import { qrPng } from "../tools/builtin/qr-png.ts";
import type { Tool } from "../tools/registry.ts";
import type { TurnFiles } from "./files.ts";
import { toChartPng } from "./media.ts";

/** What a text file may be, with the type that tells a phone how to open it. Nothing a computer runs at a double click. */
const TEXT_FILES: Record<string, string> = {
  txt: "text/plain", md: "text/markdown", html: "text/html", htm: "text/html", css: "text/css", csv: "text/csv", tsv: "text/tab-separated-values",
  json: "application/json", xml: "application/xml", svg: "image/svg+xml", yaml: "text/yaml", yml: "text/yaml", toml: "text/plain", ini: "text/plain", log: "text/plain",
  js: "text/javascript", mjs: "text/javascript", jsx: "text/plain", ts: "text/plain", tsx: "text/plain", py: "text/x-python", sql: "text/plain", sh: "text/plain",
  java: "text/plain", c: "text/plain", h: "text/plain", cpp: "text/plain", cs: "text/plain", go: "text/plain", rs: "text/plain", rb: "text/plain", php: "text/plain",
  swift: "text/plain", kt: "text/plain", lua: "text/plain", r: "text/plain", tex: "text/plain", srt: "text/plain", vtt: "text/vtt",
};
const INSTEAD: Record<string, string> = { docx: "make_document", doc: "make_document", pdf: "make_document", xlsx: "make_spreadsheet", xls: "make_spreadsheet", ics: "make_event", vcf: "make_contact", png: "make_qr or make_chart", jpg: "make_qr or make_chart" };
/** What a page can act with. After web pages were read, one of them may have dictated it. */
const ACTS = /<\s*(?:script|iframe|object|embed|form|foreignObject|base)\b|\son\w{3,}\s*=|\btype\s*=\s*["']?password|\bhttp-equiv\b|\bjavascript\s*:/i;
/** A cell that a spreadsheet would run as a formula, as text. A plain number keeps its sign. */
const plainCells = (csv: string) => csv.replace(/(^|[,;\t\n]"?)(?=[=@]|[+-](?!\d[\d.,]*"?(?:[,;\t\r\n]|$)))/g, "$1'");

const fileInput = z.object({
  filename: z.string().trim().min(3).max(90).describe("With its ending: index.html, guests.csv, script.py."),
  content: z.string().min(1).max(200_000).describe("The whole text of the file."),
}).strict();
const qrInput = z.object({
  text: z.string().min(1).max(1000).describe("A link or text, at most 213 bytes. For Wi-Fi: WIFI:T:WPA;S:network name;P:password;;"),
  filename: z.string().trim().max(60).optional(),
}).strict();
const chartInput = z.object({
  type: z.enum(["bar", "line", "pie"]), title: z.string().trim().min(1).max(100),
  labels: z.array(z.string().max(60)).min(1).max(40), values: z.array(z.number()).min(1).max(40).describe("One number for each label, in the same order."),
  label_name: z.string().trim().max(40).optional().describe("What the labels are, such as Month."),
}).strict();

export function makerTools(out: TurnFiles, o: { tainted: () => boolean; now: () => number; png?: (svg: string) => Promise<Buffer | undefined> }) {
  /** A text file by its ending; what a program saved comes in here too. */
  const textFile = (filename: string, content: string): string => {
    const ending = /\.([A-Za-z0-9]{1,12})$/.exec(filename)?.[1]?.toLowerCase() ?? "", mime = TEXT_FILES[ending];
    if (!mime) throw new Error(INSTEAD[ending] ? `A .${ending} is made with ${INSTEAD[ending]}.` : `"${filename.slice(-20)}" is not a kind of text file IMPEX makes. Use one of: ${Object.keys(TEXT_FILES).join(", ")}.`);
    if (o.tainted() && /^(?:html?|svg|xml)$/.test(ending) && ACTS.test(content)) throw new Error("After reading web pages IMPEX makes only a plain page: no scripts, forms, frames or sign-in fields. Leave them out, or ask the user to ask for it in a new message.");
    const text = o.tainted() && /^[ct]sv$/.test(ending) ? plainCells(content) : content;
    return out.add({ name: fileNameOf(filename.replace(/\.[A-Za-z0-9]+$/, ""), ending), mime, bytes: Buffer.from(text, "utf8") });
  };
  const card = (f: CardFile) => `${out.add({ name: f.name, mime: f.mime, bytes: f.bytes })}\n${f.said}`;
  const file: Tool<z.infer<typeof fileInput>> = {
    name: "make_file", description: "Make a text file of any kind for the user: a web page or small app (.html), CSV, source code, JSON, SVG, plain text. It is sent with your reply.",
    risk: "reversible", input: fileInput,
    async run({ filename, content }) { return textFile(filename, content); },
  };
  const event: Tool<z.infer<typeof eventsInput>> = {
    name: "make_event", description: "Make a calendar file (.ics) with one or more events, also repeating ones. A tap adds them to the user's calendar; no connected iPhone is needed.",
    risk: "reversible", input: eventsInput, async run(i) { return card(eventFile(i, o.now())); },
  };
  const contact: Tool<z.infer<typeof contactsInput>> = {
    name: "make_contact", description: "Make a contact card (.vcf) for people or companies. A tap adds them to the user's contacts.",
    risk: "reversible", input: contactsInput, async run(i) { return card(contactFile(i)); },
  };
  const qr: Tool<z.infer<typeof qrInput>> = {
    name: "make_qr", description: "Make a QR code picture that holds a link, a text or a Wi-Fi sign-in. It is sent with your reply.",
    risk: "reversible", input: qrInput,
    async run({ text, filename }) { return out.add({ name: fileNameOf((filename ?? "QR code").replace(/\.png$/i, ""), "png"), mime: "image/png", bytes: qrPng(text, 600) }); },
  };
  const chart: Tool<z.infer<typeof chartInput>> = {
    name: "make_chart", description: "Draw a bar, line or pie chart as a picture from labels and numbers. It is sent with your reply.",
    risk: "reversible", input: chartInput,
    async run({ type, title, labels, values, label_name }) {
      if (labels.length !== values.length) throw new Error(`Give as many labels as values: there are ${labels.length} labels and ${values.length} values.`);
      const x = label_name || " ", svg = chartSvg({ columns: [x, "Value"], rows: labels.map((l, i) => [l, values[i]!]) }, { type, x, y: "Value", title });
      const bytes = await (o.png ?? toChartPng)(svg);
      if (!bytes) throw new Error("No picture can be drawn here right now. Send the numbers with make_spreadsheet or as a short list, and say so.");
      return out.add({ name: fileNameOf(title, "png"), mime: "image/png", bytes });
    },
  };
  return { file, event, contact, qr, chart, textFile };
}

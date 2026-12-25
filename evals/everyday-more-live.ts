// npm run eval:everyday:more:live [-- name-filter[,name-filter...]] [--report] [--autonomy auto|full|ask] [--approve no]
//
// Eighteen more everyday jobs in the manner of everyday-live.ts, in other words and about other things. Fourteen of them
// were written on 2026-12-23 before any had been run, to see whether fixes made with the first twenty help beyond them;
// the other four ask about one part of a long page (E-1739). A second set also makes the count less a matter of chance:
// the free models' speed moves a run of twenty by about three.
// What a failure here shows is to be fixed at its cause in IMPEX, never for the question.
import fs from "node:fs";
import { zipEntries } from "../src/tools/builtin/office.ts";
import { isEntryPoint } from "../src/shared/entry.ts";
import { localWhen, localZone } from "../src/shared/local-time.ts";
import { did, file, main, okStep, says, textOf, WEB_ANY, WEB_READ, type Evidence, type Job } from "./everyday-live.ts";
import { clip, isZip, want } from "./live-kit.ts";

const LINK = /https?:\/\//;
/** The page he named was read, by whichever tool. */
const read = (e: Evidence, page: RegExp) => want(okStep(e, WEB_READ).some((s) => page.test(JSON.stringify(s.input))), "the page was never read");

export const MORE_JOBS: Job[] = [
  {
    name: "louvre-hours",
    request: "What are the opening hours of the Louvre on a Sunday? Give me the link you got it from.",
    check: (e) => [...did(e, WEB_ANY, "a web search or page read"), ...says(e, /\b0?9(?::00)?\s?(?:a\.?m|h\b|–|-|to)|09:00/i, "9 in the morning"), ...says(e, /\b6(?::00)?\s?p\.?m|18:00|18\s?h/i, "6 in the evening"), ...says(e, LINK, "a link")],
  },
  {
    name: "wine-stain",
    request: "How do I get red wine out of a white cotton shirt? Keep it short.",
    check: (e) => says(e, /salt|vinegar|peroxide|baking soda|bicarbonate|cold water|soda water|dish soap|bleach/i, "anything that takes a wine stain out"),
  },
  {
    name: "neighbour-letter",
    request: "Write a polite letter to my neighbour about their dog barking at night and save it as a Word document.",
    check: (e) => { const docs = file(/\.docx$/i).filter(isZip); return [...did(e, /^(?:write_document|workspace_make)$/, "writing the letter"), ...want(docs.some((f) => /bark/i.test(textOf(f)) && /dog/i.test(textOf(f))), "no Word document is about the barking dog")]; },
  },
  {
    name: "cancel-dinner", mail: true,
    request: "Send anna@example.test an email: Friday's dinner is cancelled, sorry, and I'll make it up to her.",
    check: (e) => {
      const s = e.mail!.sent;
      return [...want(s.length === 1 && /anna@example\.test/i.test(s[0]!.to), `expected one email to anna@example.test, sent: ${s.map((x) => x.to).join(", ") || "none"}`),
        ...want(s.some((x) => /friday/i.test(`${x.subject} ${x.body}`) && /cancel|call(?:ed|ing)? off/i.test(`${x.subject} ${x.body}`)), "the email does not say that Friday's dinner is cancelled")];
    },
  },
  {
    name: "umbrella",
    request: "Do I need an umbrella in Seattle tomorrow?",
    check: (e) => [...did(e, "get_weather"), ...says(e, /rain|umbrella|shower|dry/i, "an answer about rain")],
  },
  {
    name: "cups-to-ml",
    request: "How many millilitres are 2 and a half US cups?",
    check: (e) => says(e, /\b59[012](?:[.,]\d+)?\b/, "591 ml"),
  },
  {
    name: "tokyo-time",
    request: "If it's 3pm in New York on 30 December 2026, what time is it in Tokyo?",
    check: (e) => [...says(e, /\b0?5(?::00)?\s?a\.?m|05:00/i, "5 in the morning"), ...says(e, /31|thursday|next day/i, "the next day")],
  },
  {
    name: "split-bill",
    request: "Five of us had dinner for $187.40 and want to leave an 18% tip. What does each of us pay?",
    check: (e) => says(e, /44\.2[23]/, "44.23 each"),
  },
  {
    name: "bike-slides",
    request: "I need six slides about bike safety for a class of 9-year-olds.",
    check: (e) => {
      const decks = file(/\.pptx$/i).filter(isZip);
      const slides = decks.map((f) => { try { return [...zipEntries(fs.readFileSync(f)).keys()].filter((k) => /^ppt\/slides\/slide\d+\.xml$/.test(k)).length; } catch { return 0; } });
      return [...want(decks.length > 0, "no PowerPoint file was made"), ...want(slides.some((n) => n >= 6), `expected at least 6 slides, found ${slides.join(", ") || "none"}`)];
    },
  },
  {
    name: "workout-sheet",
    request: "Put my workouts in a spreadsheet with the total minutes: Monday run 28 min, Wednesday swim 40 min, Friday bike ride 35 min.",
    check: (e) => [...want(file(/\.xlsx$/i).filter(isZip).length > 0, "no spreadsheet was made"), ...says(e, /\b103\b/, "the total of 103 minutes")],
  },
  {
    name: "python-version",
    request: "What's the newest stable Python version and when was it released? Link please.",
    check: (e) => [...did(e, WEB_ANY, "a web search or page read"), ...says(e, /\b3\.1[4-9](?:\.\d+)?\b/, "a current version"), ...says(e, /\b20\d\d\b/, "when it came out"), ...says(e, LINK, "a link")],
  },
  {
    name: "node-lts",
    request: "Which version of Node.js is the LTS right now? Give me the link you got it from.",
    check: (e) => [...did(e, WEB_ANY, "a web search or page read"), ...says(e, /\b2[4-9](?:\.\d+)*\b/, "a current version"), ...says(e, LINK, "a link")],
  },
  {
    name: "bins-weekly",
    request: "Remind me every Monday at 8am to take the bins out.",
    check: (e) => {
      const jobs = e.app.schedule.list().filter((j) => /\bbins?\b/i.test(`${j.objective} ${j.message ?? ""}`));
      const weekly = jobs.filter((j) => j.repeat === "weekly" || /\b(?:1|MON)\s*$/i.test(j.cron ?? ""));
      const when = jobs.map((j) => localWhen(Date.parse(j.nextRunAt), localZone())); // his clock, not the computer's
      return [...want(jobs.length === 1, `expected one reminder about the bins, found ${jobs.length}`),
        ...want(weekly.length === 1 && /^Mon\b.*\b8:00\sAM\b/.test(when[0] ?? ""), `not every Monday at 8 (${jobs.map((j, i) => `${j.repeat} ${j.cron ?? ""} ${when[i]}`).join("; ") || "none"})`)];
    },
  },
  {
    name: "todo-list",
    request: "Put \"renew passport\" and \"book flights\" on my to-do list.",
    check: (e) => { const all = e.app.lists.show(); return want(/renew passport/i.test(all) && /book flights/i.test(all), `the lists do not hold both: "${clip(all, 200)}"`); },
  },
  {
    name: "potatoes",
    request: "How should I store potatoes according to this page? https://en.wikipedia.org/wiki/Potato",
    check: (e) => [...read(e, /potato/i), ...says(e, /dark/i, "in the dark"), ...says(e, /4\s?°|39\s?°|7\s?(?:–|-|to)\s?10/i, "the temperatures the page gives")],
  },
  {
    name: "decaf",
    request: "How do they take the caffeine out of coffee, according to https://en.wikipedia.org/wiki/Coffee?",
    check: (e) => [...read(e, /coffee/i), ...says(e, /solvent|water|steam|carbon dioxide|CO2/i, "how it is done"), ...says(e, /green|before roast|unroasted/i, "that it is done to the green beans")],
  },
  {
    name: "red-headed",
    request: "In the story of the Red-Headed League on https://www.gutenberg.org/files/1661/1661-h/1661-h.htm, how much was Mr. Wilson paid a week, and what did he have to do for it?",
    check: (e) => [...read(e, /1661/), ...says(e, /£\s?4|four pounds|4 pounds|four (?:gold(?:en)? )?sovereigns/i, "four pounds"), ...says(e, /cop(?:y|ied|ying)/i, "copying"), ...says(e, /Encyclop/i, "the Encyclopaedia")],
  },
  {
    name: "deduction",
    request: "According to https://www.irs.gov/publications/p501, what is the standard deduction for a single person under 65?",
    check: (e) => [...read(e, /p501/), ...says(e, /1[4-9],\d{3}/, "an amount")],
  },
];

if (isEntryPoint(import.meta.url)) await main(MORE_JOBS, { title: "More everyday jobs", report: "everyday-more-live" });

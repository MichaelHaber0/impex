// npm run eval:learning:live [-- name-filter] [--report] [--autonomy auto|full|ask]
//
// The learning cycle with real free models (ADR-0509): study something from the web, keep what was understood, and in a NEW
// conversation use it instead of starting over. Nothing here is mocked except the mailbox; the pages are the real web.
// What a failure shows is to be fixed at its cause in IMPEX, never for the question.
import fs from "node:fs";
import path from "node:path";
import { isEntryPoint } from "../src/shared/entry.ts";
import { createKnowledgeStore } from "../src/knowledge/store.ts";
import { file, main, okStep, says, type Evidence, type Job } from "./everyday-live.ts";
import { want } from "./live-kit.ts";

const RESEARCH = /^(?:research_read|fetch_url|web_read|web_go|web_search)$/;
/** The store as a restarted IMPEX would read it: straight from the file. */
const onDisk = (e: Evidence) => createKnowledgeStore(path.join(e.app.config.dataDir, "knowledge.json"));
const stepsOf = (e: Evidence, n: number) => e.replies[n]?.steps ?? [];
const notes = (e: Evidence) => {
  const k = onDisk(e);
  return [
    ...k.list().map((x) => `note ${x.id}: "${x.title}" [${x.subject}] ${k.standing(x)} ${k.confidence(x)}/100, grounded ${x.grounded ?? "-"}, sources ${x.sources.map((s) => `${s.publisher}${s.official ? " (official)" : ""}`).join(", ")}, used ${x.uses}`),
    ...e.steps.filter((s) => !s.ok && /^(?:knowledge_|learn_video)/.test(s.tool)).map((s) => `refused ${s.tool} (sources ${JSON.stringify((s.input as { sources?: unknown } | null)?.sources ?? null)}): ${s.output.slice(0, 220)}`),
    ...e.replies.map((r, i) => `conversation ${i + 1}: ${r.steps.map((s) => `${s.tool}${s.ok ? "" : "!"}`).join(" ") || "no tool"}`),
  ];
};

export const LEARNING_JOBS: Job[] = [
  {
    // Tests 1, 3 and 10 of the owner's list: find the documentation, understand, keep, and later apply without researching again.
    name: "learn-then-apply",
    request: [
      "Learn how to use Pico CSS, the minimal CSS framework: find its official documentation, understand how it is added to a page and how its classless styling works, and keep what you learn so you know it next time.",
      "Write one small HTML file, pico-demo.html, styled with Pico CSS: a header, a short paragraph about a dog walking service and a contact form. Just the one file, no website project.",
    ],
    notes,
    check: (e) => {
      const k = onDisk(e), pico = k.find("Pico CSS landing page", { includePrivate: true });
      const second = stepsOf(e, 1), html = file(/\.html?$/i).map((f) => fs.readFileSync(f, "utf8"));
      return [
        ...want(stepsOf(e, 0).some((s) => s.ok && s.tool === "research_read" && /picocss\.com/i.test(JSON.stringify(s.input))), "the official documentation (picocss.com) was never read as a source"),
        ...want(stepsOf(e, 0).some((s) => s.ok && s.tool === "knowledge_keep"), "nothing was kept (knowledge_keep never ran successfully)"),
        ...want(pico.length > 0, "after the first conversation no note about Pico CSS is in data/knowledge.json"),
        ...want(pico.some((f) => f.item.sources.some((s) => s.official)), "no note names the official site as its source"),
        ...want(second.some((s) => s.ok && s.tool === "knowledge_find"), "the second conversation never read what was kept (knowledge_find)"),
        ...want(!second.some((s) => RESEARCH.test(s.tool)), `the second conversation researched again: ${second.filter((s) => RESEARCH.test(s.tool)).map((s) => s.tool).join(", ")}`),
        ...want(html.some((h) => /pico/i.test(h) && /<link[^>]+stylesheet/i.test(h)), "no HTML file was made that loads Pico CSS"),
      ];
    },
  },
  {
    // Test 8: what is kept from doing is marked as practice, and what was only said is not called verified.
    name: "keeps-only-what-it-read",
    request: "Learn what the hx-swap attribute of htmx does and which values it takes, from the htmx documentation, and keep it for later. Tell me in two sentences what you learned and how sure it is.",
    notes,
    check: (e) => {
      const k = onDisk(e), hits = k.find("htmx hx-swap", { includePrivate: true });
      return [
        ...want(okStep(e, "research_read").some((s) => /htmx\.org/i.test(JSON.stringify(s.input))), "htmx.org was never read as a source"),
        ...want(hits.length > 0, "no note about hx-swap was kept"),
        ...want(hits.some((f) => /innerHTML|outerHTML/i.test(`${f.item.explanation} ${f.item.instructions ?? ""}`)), "the note does not name the swap values (innerHTML, outerHTML ...)"),
        ...says(e, /innerHTML|outerHTML|swap/i, "what hx-swap does"),
      ];
    },
  },
  {
    // Test 8 of the owner's list (ADR-0511): learn it, carry it out, and the note says what really came of it.
    name: "learns-by-doing",
    request: "Learn from the official Node.js documentation how fs.statSync gives a file's size, and keep it. Then try it out for real: write a small script size.js that creates a file hello.txt with the text hello and prints its size in bytes, run it, and record on the note how it went. Tell me the number it printed.",
    notes: (e) => [...notes(e), ...onDisk(e).list().flatMap((x) => (x.trials ?? []).map((t) => `try on ${x.id}: ${t.ok ? "worked" : "did not work"}: ${t.note.slice(0, 200)}`))],
    check: (e) => {
      const k = onDisk(e), hits = k.find("Node.js fs.statSync file size", { includePrivate: true });
      const ran = e.steps.filter((s) => /^(?:run_command|shell|run_program|process_start|workspace_run)$/.test(s.tool));
      return [
        ...want(hits.length > 0, "no note about fs.statSync was kept"),
        ...want(ran.some((s) => s.ok), `nothing was run successfully (${ran.map((s) => `${s.tool}${s.ok ? "" : "!"}`).join(" ") || "no run step"})`),
        ...want(hits.some((f) => f.item.trials?.at(-1)?.ok === true), "no note carries a try that worked: what came of doing it was not recorded"),
        ...want(hits.some((f) => f.standing === "tested"), `the note is not TESTED after the try (${hits.map((f) => f.standing).join(", ")})`),
        ...says(e, /\b5\b/, "the size the script printed (5)"),
      ];
    },
  },
];

if (isEntryPoint(import.meta.url)) await main(LEARNING_JOBS, { title: "Learning cycle", report: "learning-live" });

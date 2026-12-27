// The tools of the website and app builder (ADR-0245, ADR-0247): plan, build, preview, check, package. One group, loaded
// by words ("build me a website"), so the always-sent tool list stays small. All of it happens inside a project workspace
// (files under files/, reports under reports/site/); nothing leaves the computer: the preview listens on 127.0.0.1 only,
// the test browser can reach nothing else, and packaging makes a ZIP, it does not publish. Publishing is the owner's.
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { noteWritten } from "../tools/builtin/trust.ts";
import type { Tool, ToolOutput } from "../tools/registry.ts";
import { makeZip } from "../workspace/artifacts.ts";
import type { CapabilityRegistry } from "../workspace/capabilities.ts";
import { cleanRelative } from "../workspace/paths.ts";
import { QuotaError, workspaceId, type TenantWorkspaces, type Workspace, type WorkspaceStore } from "../workspace/store.ts";
import { ownerFacts, type OwnerWords } from "./facts.ts";
import { afterPass, checkSite, fromElsewhere, notReady, type Measured, type Remembered, type SiteReport } from "./check.ts";
import { CREDITS_FILE, creditsOf, handWrittenCredits, readyFor, sealProblems, siteImageTool, sniffImage, takeAlong } from "./images.ts";
import { onThePages, tooLittle } from "./inventory.ts";
import { scanSite, siteDigest, siteTakes, thinPages } from "./check-static.ts";
import { lineOf, perFinding } from "./findings.ts";
import { changedSince, handWritten, lastBuild, manifestOf, notesTakenOff } from "./hand-edits.ts";
import { applyFixes, inValueOf, readFixes } from "./fix.ts";
import { flowSchema, givenFlow, namedFlow, sameName } from "./flows.ts";
import { askedFormsStay, owedForm } from "./asked-forms.ts";
import { asksSomebody } from "./own-form.ts";
import { moodFromWords } from "./design.ts";
import { describePlan, planSite, spaced } from "./kinds.ts";
import { nobodysAddress, renderSite } from "./render.ts";
import { DEFAULT_VIEWPORTS, SiteBrowser } from "./runner.ts";
import { startPreview, type Preview } from "./serve.ts";
import { parseLooseJson } from "../models/providers/tool-args.ts";
import { readSpec, type Held, type Reading } from "./spec-read.ts";
import { featuresOf, hasForm, lostFeatures, markupTargets, pageFile, reachesNobody, sectionFields, specProblems, specSchema, unconnected, type Features, type Spec } from "./spec.ts";

export const SITE_GROUP = "site";
export const SITE_DESCRIPTION = "website and web app builder";

/** How to work when this group is loaded: short, because it is sent with every call of the task. */
export const SITE_PROMPT = `Website or app work: ask nothing the request already answers; decide the kind, the look and the pages yourself.
1. site_plan: what a complete one needs. Take the facts (name, offer, address, hours, prices, contact) from the request, and look on the web only for the owner's own business by its name; another company's name, people, story, prices or reviews never go on the site. Every contact detail says where it came from (contact.source: owner, research with sourceUrl, or sample). A fact you do not have is made up as an example in a section marked sample: true, which says so on the page.
2. A few pictures where they help: site_image, in plain English words; use the paths it answers in the spec. None found is fine.
3. site_build from a spec (words and facts; the design system, layout, accessibility and security headers are generated). Your own styles and code go in assets/custom.css and assets/main.js.
4. site_check. It opens every page and fills in and sends every form by itself; add flows for other behaviour (click, type, expect). Fix the cause of its findings (site_build with fix alone: only the places that change) and check again until it passes with no blocker and no major finding.
5. Say what the check measured and what it did not (the report says). A site tested only on its files, or with sample content left, is not finished: say so.
6. site_package, then workspace_deliver. Never publish unasked: it needs the owner's own hosting account.`;

export interface SiteToolOptions {
  store: WorkspaceStore;
  tenant: string;
  /** Ports of live previews, shared with the workspace browser's egress policy so web_go can open them (E-490). */
  previewPorts?: number[];
  registry?: CapabilityRegistry;
  /** Receives a function that stops every running preview; the host calls it on shutdown. */
  closers?: Array<() => void>;
  /** The host folder finished work is copied to (workspace/outputs); where a staged site goes so site_publish can read it. */
  outputsDir?: string;
  now?: () => Date;
  /** What the owner is known to have said (E-1414): which facts on a site are theirs. Undefined: not known here, nothing is claimed. */
  ownerWords?: () => OwnerWords | undefined;
  /** The words of his own request for the running task (E-1298): what a picture search may carry after outside text. */
  requestWords?: () => string;
  /** How site_image waits between tries of a busy search; a test passes one that returns at once. */
  pause?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

const wsId = z.string().max(200).optional().describe("The workspace id; leave out to use (or create) the one for this site.");
const wsLast = z.string().max(200).optional().describe("The workspace id; leave out for the site this conversation built last.");
/** The flows of the last checks, kept with the site (E-1399). Not part of it: scanSite leaves .site/ out of the digest and the package. */
const FLOWS_FILE = ".site/flows.json", MAX_FLOWS = 12;
const keptFlows = z.object({ flows: z.array(z.object({ flow: flowSchema, passed: z.boolean() })).max(MAX_FLOWS) });
function rememberedFlows(ws: Workspace, dir: string): Remembered[] {
  try { const r = keptFlows.safeParse(JSON.parse(ws.read(`${dir}/${FLOWS_FILE}`).toString("utf8"))); return r.success ? r.data.flows : []; } catch { return []; }
}
function rememberFlows(ws: Workspace, dir: string, flows: Remembered[]): void {
  try { if (flows.length || ws.exists(`${dir}/${FLOWS_FILE}`)) ws.write(`${dir}/${FLOWS_FILE}`, JSON.stringify({ flows: flows.slice(0, MAX_FLOWS) })); } catch (e) { if (!(e instanceof QuotaError)) throw e; }
}
/** What the last build knew about the owner's facts (E-1414): that they named the business, and which facts are not in their words. */
const FACTS_FILE = ".site/facts.json";
const factsSchema = z.object({ named: z.string().optional(), unsaid: z.array(z.string()).default([]) });
function factsOf(ws: Workspace, dir: string): z.infer<typeof factsSchema> {
  try { const r = factsSchema.safeParse(JSON.parse(ws.read(`${dir}/${FACTS_FILE}`).toString("utf8"))); if (r.success) return r.data; } catch { /* no build yet */ }
  return { unsaid: [] };
}
/** Something stands on at least one page or view: `pages: []` and `pages: [{}]` are the empty form of a description, not one. */
const holdsPages = (v: unknown): boolean => {
  const o = v as Record<string, unknown> | undefined, filled = (x: unknown): boolean => typeof x === "string" ? x.trim() !== "" : Array.isArray(x) ? x.some((y) => filled(y) || (typeof y === "object" && y !== null)) : false;
  if (typeof o !== "object" || o === null) return false;
  if (filled(o.sections)) return true;
  const pages = o.pages ?? o.views, all = Array.isArray(pages) ? pages : typeof pages === "object" && pages !== null ? Object.values(pages) : [];
  return all.some((p) => typeof p === "string" || (typeof p === "object" && p !== null && Object.entries(p).some(([k, x]) => !/^(?:slug|title|name|path|id|nav|description)$/i.test(k) && filled(x))));
};
/** What a description says and the site does not have, or has in another way: the model must know, in a refusal too. */
const differently = (read: Reading): string[] => (read.notes.length ? [`Read differently from what you sent:\n${read.notes.map((n) => `- ${n}`).join("\n")}`] : []);
/** What to do about a page or a form that is gone (E-1987): "only if the owner asked for it to go" made a model put back what nobody had asked for. */
const LET_GO = 'If the owner asked for it, put it back. If it was your own idea, call site_build with nothing but removed: "why it went".';
const aForm = (lost: string): boolean => lost.startsWith("a form ");
/** What to do about it. A form the owner asked for comes back; the same advice once more would send a model round in circles (E-2055). */
const wayBack = (lost: readonly string[], owed?: string, reason = false): string => [...(!owed || lost.some((x) => !aForm(x)) ? [LET_GO] : []), ...(owed && lost.some(aForm) ? [`The owner asked for the "${owed}" form: put it back${reason ? ". They want it, so no reason lets it go" : ""}.`] : [])].join(" ");
const dirIn = z.string().min(1).max(100).default("site").describe("The folder in the workspace that holds the site (default site).");
const tail = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}\n[...cut]` : s);

const DEPLOY = (name: string) => `# Publishing ${name}

This folder is a complete static site: no build step, no server, no dependencies. It was tested before packaging (see TEST-REPORT.md).
Nothing has been published. Publishing needs an account of yours, so it is your decision; every option below is free:

- **GitHub Pages**: put the folder's contents in a repository, then Settings > Pages > Deploy from a branch. GitHub Pages ignores \`_headers\`: the site then has no content security policy or other security headers, so prefer Cloudflare Pages or Netlify.
- **Cloudflare Pages**: Workers & Pages > Create > Pages > Upload assets, drop this folder (the \`_headers\` file is honoured).
- **Netlify**: drop the folder on app.netlify.com/drop (\`_headers\` is honoured).

After publishing, set \`baseUrl\` in the site spec and rebuild so canonical links and the sitemap carry the real address, and run the check again against the live address.
Before publishing, read every page once: the facts, prices and claims are yours to confirm, and any section marked "Sample content" must be replaced.
`;

const FIELDS_HEAD = "The fields of each section type (? = may be left out). Every section also takes title?, id?, sample?: true|false; all but hero and cta also intro? and actions?: [{ label, href }]. The home page has slug \"\"; the page with slug \"about\" is linked as about.html:";

export function siteTools(o: SiteToolOptions): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const mine: TenantWorkspaces = o.store.forTenant(o.tenant);
  const ports = o.previewPorts ?? [];
  const now = o.now ?? (() => new Date());
  o.registry?.add({ id: "site:test-browser", kind: "browser", cost: "free", does: "tests a built website or app in headless Chrome at four widths", status: () => { const a = SiteBrowser.available(); return { state: a.ok ? "available" : "unavailable", reason: a.reason }; } });

  const titleOf = (site: string): string => `Site: ${site}`.slice(0, 80);
  const named = (title: string): string | undefined => mine.list().find((m) => m.status === "active" && m.title === title)?.id;
  const find = (wid: string | undefined, title: string): Workspace => {
    if (wid) {
      const ws = mine.get(wid);
      if (!ws) throw new Error(`No workspace ${wid} here. Use workspace_open to find or create one.`);
      if (ws.meta.status === "archived") mine.reopen(wid);
      return ws;
    }
    const hit = named(title);
    return hit ? mine.get(hit)! : mine.create({ title, objective: `Build and test: ${title}` });
  };
  // The site each conversation built last in a folder (E-1286). A rebuild that leaves the workspace out and changes the
  // site's name opened a new, empty workspace: live one site ended up scattered over three of them, none complete.
  const lastBuilt = new Map<string, { id: string; name: string }>();
  /** The folder of a site. "." is the workspace itself, where an app written by hand mostly stands (E-2062). */
  const siteDir = (dir: string, ws?: Workspace): string => (/^\s*(?:\.?\/)*\.?\s*$/.test(dir) ? "." : ws ? ws.rel(dir) : cleanRelative(dir));
  /** The workspace a call means: the one it names, else the one this conversation built its last site in (E-1405). */
  const siteAt = (wid: string | undefined, dir: string, sessionId: string | undefined): Workspace => {
    const id = wid ?? lastBuilt.get(`${sessionId ?? ""}\n${dir}`)?.id, ws = id ? mine.get(id) : undefined;
    if (ws) return ws;
    if (wid) throw new Error(`No workspace ${wid} here.`);
    const others = mine.list().filter((m) => /^Site: /.test(m.title) && m.title !== PICTURES_FIRST).slice(0, 4).map((m) => `${m.id} ("${m.title}")`);
    throw new Error(`No site was built in ${dir === "site" ? "" : `${dir}/ in `}this conversation yet${others.length ? `. Say which one with workspace: ${others.join(", ")}.` : ": run site_build first."}`);
  };
  // Pictures are often fetched before the first build: the workspace they went into is where that build goes (E-1405).
  const PICTURES_FIRST = "Site: not built yet", pictured = new Map<string, string>(), lookedFor = new Set<string>();
  const forPictures = (wid: string | undefined, dir: string, sessionId: string | undefined): Workspace => {
    const here = `${sessionId ?? ""}\n${dir}`, first = !lastBuilt.has(here), waiting = pictured.get(here);
    lookedFor.add(here); if (lookedFor.size > 200) lookedFor.delete(lookedFor.values().next().value as string);
    const ws = wid || !first ? siteAt(wid, dir, sessionId) : (waiting && mine.get(waiting)) || mine.create({ title: PICTURES_FIRST, objective: "Pictures for a website that is about to be built" });
    if (first) { pictured.delete(here); pictured.set(here, ws.id); if (pictured.size > 200) pictured.delete(pictured.keys().next().value as string); }
    return ws;
  };
  const abs = (ws: Workspace, dir: string): string => path.join(ws.filesDir, ...siteDir(dir, ws).split("/"));
  // The description a conversation sent last and had refused (E-1406): the next call corrects it instead of sending all of it again.
  // It never stands for another site (E-1418): `site` is the workspace it was sent for, `named` says that only its name was refused.
  interface Draft { value: unknown; site?: string | undefined; named?: boolean; stage?: "schema" | "rules"; open?: string[]; outside?: boolean | undefined }
  const drafts = new Map<string, Draft>();
  const keep = (here: string, draft: Draft): boolean => {
    // Without a page there is nothing to correct: a description that was cut off must not take the place of a whole one.
    if (!holdsPages(draft.value)) return false;
    drafts.delete(here);
    if (JSON.stringify(draft.value).length > 200_000) return false;
    drafts.set(here, draft);
    if (drafts.size > 30) drafts.delete(drafts.keys().next().value as string);
    return true;
  };
  const refuse = (here: string, outside: boolean, sent: Sent, read: Reading, text: string, stage: "schema" | "rules", problems: ReadonlyArray<{ at: string }>): ToolOutput => {
    const open = problems.map((p) => p.at.replace(/\[(\d+)\]/g, ".$1")), before = sent.from;
    // Corrections are kept when they bring a refused description forward. Ones that bring a new fault are not: every later one would fail with them.
    const forward = !sent.fixed || (before !== undefined && ((before.stage === "schema" && stage === "rules") || (before.stage === stage && open.every((at) => before.open?.includes(at)))));
    const kept = forward && keep(here, { value: read.value, site: sent.workspace ?? sameSite(here, read.value), stage, open, outside });
    const call = `"fix": [{ "at": "${open.find(Boolean) ?? "pages.0.sections.0.title"}", "value": ... }] (one entry for each place; without a value the place is removed)`;
    const inside = open.map((at) => inValueOf(sent.given, sent.parts ?? new Map(), at)), wrong = inside[0];
    const next = kept ? [`What you sent is kept: do not send it again. Call site_build with the corrections only, no spec: ${call}. site_plan lists the fields of every section type.`]
      : sent.fixed ? [`Nothing was changed, by none of these corrections. ${wrong ? `Send all of them again, with ${[...new Set(inside.flatMap((x) => (x?.at === wrong.at && x.rest ? [x.rest] : [])))].slice(0, 6).join(", ") || "it"} put right in the value of "${wrong.at}"` : `Send them again with the wrong one put right: ${call}`}.`] : [];
    return { text: [text, ...differently(read), ...next].join("\n"), failed: true };
  };
  /** Links to pages nobody described: a model that sends one page at a time is told how to send the others (E-1976). */
  const missingPages = (problems: ReadonlyArray<{ message: string }>): string => {
    const files = [...new Set(problems.flatMap((p) => /^The link "[./]*([a-z0-9][a-z0-9-]{0,60})(?:\.html)?\/?(?:#[^"]*)?" goes to no page of this site/i.exec(p.message)?.[1] ?? []))].slice(0, 8);
    const page = (slug: string) => ({ at: "pages.+", value: { slug, title: slug.charAt(0).toUpperCase() + slug.slice(1).replace(/-/g, " "), sections: [{ type: "text", body: "..." }] } });
    return files.length ? `\nThe site has no ${files.map((f) => `${f}.html`).join(", ")} yet. Describe ${files.length === 1 ? "that page" : "those pages"}, for example fix: ${spaced(files.map(page))} (the sections are yours to write), or let the links go to a page there is.` : "";
  };
  /** The site at hand, when a description carries its name. */
  const sameSite = (here: string, value: unknown): string | undefined => { const last = lastBuilt.get(here); return last && last.name === (value as { name?: unknown } | undefined)?.name ? last.id : undefined; };
  /** The pictures a site folder holds, by their path or their name alone (E-1406). */
  const pictureOf = (ws: Workspace, dir: string, src: string): Held | undefined => {
    const files = ws.list(dir).map((f) => f.path.slice(dir.length + 1)).filter((f) => /\.(?:jpe?g|png|webp|gif|avif|svg)$/i.test(f) && !f.startsWith("."));
    const want = src.trim().replace(/[?#].*$/, "").replace(/^(?:\.?\/)+/, ""), alike = files.filter((f) => path.posix.basename(f) === path.posix.basename(want));
    const file = files.find((f) => f === want) ?? (alike.length === 1 ? alike[0] : undefined);
    if (!file) return undefined;
    const credit = creditsOf(ws, dir).find((c) => c.file === file), size = sniffImage(ws.read(`${dir}/${file}`));
    return { src: file, alt: credit?.alt, width: size?.width, height: size?.height };
  };

  // ---------------------------------------------------------------- plan
  const plan: Tool<{ request: string }> = {
    name: "site_plan",
    description: "Before building a website or app: what a genuinely complete one of this kind needs (pages, sections, facts only the owner can give, legal pieces, the stack that fits at $0, the quality bar the check enforces). Read it, research and gather the facts, then site_build.",
    risk: "read_only",
    group: SITE_GROUP,
    input: z.object({ request: z.string().min(3).max(2000).describe("What the owner asked for, in their words.") }).strict(),
    async run({ request }) { return `${describePlan(planSite(request), request)}\n\n${FIELDS_HEAD}\n${sectionFields().join("\n")}`; },
  };

  // ---------------------------------------------------------------- build
  /** What a call describes, and from what: `from` is the refused description it corrects, `fixed` that it holds corrections, `outside` that a part of it was written after outside text was read. */
  interface Sent { outside?: boolean; given: unknown; workspace: string | undefined; fixed?: boolean; parts?: ReadonlyMap<object, string>; from?: Draft | undefined; notes: string[] }
  /** A whole spec, or corrections of the one sent before or of the site that was built. A text says why it describes nothing. */
  const described = (i: { workspace?: string | undefined; spec?: unknown; fix?: unknown; removed?: string | undefined }, dir: string, here: string, sessionId: string | undefined): Sent | string => {
    // Small models fill in every field they are shown: an empty one says nothing.
    const blank = (v: unknown): boolean => v === undefined || v === null || (typeof v === "string" ? /^(?:\[\s*\]|\{\s*\}|null)?$/.test(v.trim()) : typeof v === "object" && !Object.keys(v).length);
    let given = blank(i.spec) ? undefined : i.spec, workspace = i.workspace;
    const notes: string[] = [];
    // Some models send the spec as a JSON string (six rejected builds in a row when run live, E-885).
    if (typeof given === "string") {
      const read = parseLooseJson(given.trim(), { ends: true });
      if (!read.ok) return `The spec is not valid, nothing was written:\n- (spec): it was sent as text and that text is not valid JSON (${read.why}). Send the spec as JSON object fields, not as a string.`;
      given = read.value;
      if (read.added) notes.push(`The text ended ${read.added} bracket${read.added === 1 ? "" : "s"} too early; ${read.added === 1 ? "it was" : "they were"} added. If a page or a section is missing, add it with "fix".`);
      if (read.early) notes.push("One of its brackets closed too early; what stood behind it is read as going on there. If a section is on the wrong page, move it with \"fix\".");
    }
    const fixes = blank(i.fix) ? undefined : readFixes(i.fix);
    if (typeof fixes === "string") return fixes;
    if (given === undefined && i.fix !== undefined && !fixes && !i.removed) return String(readFixes([])); // beside a reason, an empty list says nothing (E-2052)
    // A description without any page can only mean the rest of the one at hand: its contact, its design, its tagline.
    const some = typeof given === "object" && given !== null && !Array.isArray(given) ? given as Record<string, unknown> : undefined;
    const partly = some !== undefined && !holdsPages(some);
    let base: unknown = partly ? undefined : given, from: Draft | undefined, outside = false;
    const marked = (ws: Workspace) => ws.isUntrusted(`${dir}/.site/spec.json`);
    if (base === undefined) {
      const at = workspace ?? lastBuilt.get(here)?.id, built = at !== undefined && mine.get(at)?.exists(`${dir}/.site/spec.json`) === true, nothingElse = !fixes && !some;
      let draft = drafts.get(here);
      if (!draft && nothingElse && !i.removed && !built) { // another folder and nothing else: the one refused over its name goes there
        const waiting = [...drafts].find(([k, d]) => d.named && k.startsWith(`${sessionId ?? ""}\n`));
        if (waiting) { draft = waiting[1]; drafts.delete(waiting[0]); }
      }
      const theirs = draft !== undefined && (!built ? true
        : nothingElse ? i.workspace !== undefined && !i.removed && (draft.site ?? i.workspace) === i.workspace
          : draft.named ? fixes?.some((f) => /^\W*(?:spec\.)?name$/i.test(f.at.trim())) === true
            : i.workspace === undefined || draft.site === i.workspace);
      if (draft && theirs) { base = draft.value; workspace ??= draft.site; from = draft; outside = draft.outside === true; }
      else if (fixes || (nothingElse && i.removed && built) || (partly && at)) {
        const ws = siteAt(workspace, dir, sessionId);
        let site: Record<string, unknown>;
        try { site = JSON.parse(ws.read(`${dir}/.site/spec.json`).toString("utf8")) as Record<string, unknown>; } catch { return `There is no description of a site in ${dir}/ of workspace ${ws.id}: send spec, the whole one.`; }
        // Another name and no page: another site, or a description that was cut off. This site must not be renamed by it (E-1286).
        if (!fixes && some?.name !== undefined && some.name !== site.name) return { given, workspace, notes };
        base = site;
        workspace = ws.id;
        outside = marked(ws);
      } else if (!partly) {
        // Pages somebody changed since are written anew from the description, which is what the answers about them say (E-1978).
        const ws = built ? siteAt(at, dir, sessionId) : undefined, other = ws ? changedSince(ws, dir) : [];
        if (!ws || !other.length) return "Nothing was sent: send spec (the whole description), or fix to change the site built last.";
        try { base = JSON.parse(ws.read(`${dir}/.site/spec.json`).toString("utf8")); } catch { return `There is no description of a site in ${dir}/ of workspace ${ws.id}: send spec, the whole one.`; }
        workspace = ws.id;
        outside = marked(ws);
        notes.push(`Nothing new was sent: the site was written anew from its description as it stands (${other.slice(0, 8).join(", ")} had been changed or taken away since).`);
      }
      if (partly && base !== undefined) {
        const { pages: _p, views: _v, sections: _s, name, ...rest } = some, parts = Object.entries(rest).map(([at, value]) => ({ at, value }));
        const more = applyFixes(base, [...(name !== undefined && from ? [{ at: "name", value: name }] : []), ...parts]);
        if ("problems" in more) return `Nothing was changed:\n${more.problems.slice(0, 12).map((p) => `- ${p}`).join("\n")}`;
        base = more.value;
      } else if (partly) base = given;
    }
    if (!fixes) return { given: base, workspace, from, notes, outside };
    const done = applyFixes(base, fixes, { gone: i.removed !== undefined });
    return "problems" in done ? `Nothing was changed:\n${done.problems.slice(0, 12).map((p) => `- ${p}`).join("\n")}` : { given: done.value, workspace, fixed: true, parts: done.parts, from, notes: done.notes, outside };
  };
  const live = new Map<string, Preview>();
  const timers = new Map<string, NodeJS.Timeout>();
  const build: Tool<{ workspace?: string | undefined; dir: string; spec?: unknown; fix?: unknown; removed?: string | undefined }> = {
    name: "site_build",
    description: "Generate a website or app into a workspace folder from a structured spec: pages made of sections (hero, features, steps, stats, pricing, testimonials, faq, gallery, cta, contact, text, team, list, info, html), or kind \"app\" with views. It owns structure, accessibility, a tested design system (light and dark, AA contrast), security headers and responsive layout; you supply real words and facts. Errors list every problem in the spec at once. A refused spec and a built site are changed with fix alone, never by sending the whole spec again; your assets/custom.css and assets/main.js are never overwritten.",
    risk: "reversible",
    contained: true,
    group: SITE_GROUP,
    input: z.object({ workspace: wsId, dir: dirIn, spec: z.unknown().optional().describe("The site spec: { name, tagline?, description?, lang?, baseUrl?, design?: { mood?, brand?, scheme?, fonts?, radius? }, contact?: { email?, phone?, address?, hours?, formEndpoint?, source: \"owner\"|\"research\"|\"sample\" (required with any detail; research also needs sourceUrl), sourceUrl? }, headerAction?, footer?, pages: [{ slug, title, description?, sections: [{ type: ... }] }] } or { kind: \"app\", name, views: [{ slug, title, html }] }."), fix: z.unknown().optional().describe("Instead of spec: the changes to the spec just refused or to the site built last, everything else stays: [{ \"at\": \"pages.1.sections.0.title\", \"value\": \"New title\" }]. No value removes the place; \"pages.1.sections.+\" adds one at the end."), removed: z.string().max(300).optional().describe("Why a page or a form the last build had is gone, in a sentence: the owner asked for that, or it was your own idea. Without it such a build is flagged and site_check fails it until it is back; a form the owner asked for stays owed.")}).strict(),
    async run(i, ctx): Promise<string | ToolOutput> {
      const dir = siteDir(i.dir), here = `${ctx.sessionId ?? ""}\n${dir}`;
      const sent = described(i, dir, here, ctx.sessionId);
      if (typeof sent === "string") return { text: sent, failed: true };
      const { given, workspace } = sent, outside = ctx.tainted === true || sent.outside === true;
      const theirs = o.ownerWords?.(), waiting = pictured.get(here), pictures = waiting && mine.get(waiting)?.meta.status === "active" ? waiting : undefined;
      const siteId = (site: string): string | undefined => workspace ?? lastBuilt.get(here)?.id ?? named(titleOf(site));
      const read = readSpec(given, theirs ? `${theirs.said}\n${theirs.noted ?? ""}` : "", (src, site) => {
        for (const id of [pictures, siteId(site)]) { const ws = id ? mine.get(id) : undefined, held = ws && pictureOf(ws, dir, src); if (held) return held; }
        return undefined;
      }, (site) => { const id = siteId(site), ws = id ? mine.get(id) : undefined, file = `${dir}/assets/main.js`; return ws?.exists(file) ? ws.read(file).toString("utf8") : ""; });
      if (!read.spec) {
        const lines = read.problems.slice(0, 12).map((e) => `- ${e.at || "(spec)"}: ${e.message}`);
        // The fields of the section types that were wrong (all of them when a type itself is unknown), so the next spec can be right.
        const wrong = new Set<string>();
        for (const e of read.problems) {
          const at = /^(pages\.\d+\.sections\.\d+)(?:\.|$)/.exec(e.at)?.[1];
          if (!at) continue;
          const section = at.split(".").reduce<unknown>((v, k) => (v && typeof v === "object" ? (v as Record<string, unknown>)[k] : undefined), read.value);
          wrong.add(String((section as { type?: unknown } | undefined)?.type));
        }
        const fields = wrong.size ? sectionFields(wrong) : [];
        const shown = wrong.size > fields.length ? sectionFields() : fields;
        return refuse(here, outside, sent, read, `The spec is not valid, nothing was written:\n${lines.join("\n")}${shown.length ? `\n${FIELDS_HEAD}\n${shown.join("\n")}` : ""}\nSection types: hero, features, steps, stats, pricing, testimonials, faq, gallery, cta, contact, text, team, list, info, html.`, "schema", read.problems);
      }
      const spec: Spec = read.spec;
      // No look named: the one that suits the request, kept with the description, so that later builds do not change it (E-1977).
      if (!spec.design?.mood) {
        const mood = moodFromWords([theirs?.said, spec.name, spec.tagline, spec.description].filter(Boolean).join("\n")), kept = read.value as { design?: object };
        spec.design = { ...spec.design, mood };
        kept.design = { ...kept.design, mood };
      }
      const built = workspace ? undefined : lastBuilt.get(here);
      const prior = built && mine.get(built.id)?.meta.status === "active" ? built : undefined;
      if (prior && prior.name !== spec.name) {
        const other = ["site2", "site3", "site4", "site5"].find((d) => d !== dir && !lastBuilt.has(`${ctx.sessionId ?? ""}\n${d}`)) ?? "another-site";
        const kept = keep(here, { value: read.value, named: true, outside });
        return { text: `Nothing was written: this conversation already built "${prior.name}" in ${dir} of workspace ${prior.id}, and what you sent is called "${spec.name}". ${kept ? `It is kept, do not send it again. If "${spec.name}" is another site, call site_build with dir "${other}" and nothing else. If it is the same site under a new name, call site_build with workspace "${prior.id}" and nothing else.` : `For another site send it with dir "${other}"; for the same site under a new name with workspace "${prior.id}".`}`, failed: true };
      }
      const siteTitle = titleOf(spec.name);
      // Pictures fetched first in a new conversation belong to the site of that name, where there is one (E-1405).
      const ws = find(workspace ?? prior?.id ?? named(siteTitle) ?? pictures, siteTitle), from = pictures && pictures !== ws.meta.id ? mine.get(pictures) : undefined;
      const ready = from && readyFor(from, dir);
      let credits = [...creditsOf(ws, dir), ...(ready ? [...ready.values()].filter((c) => c !== undefined) : [])];
      const problems = specProblems(spec, { fileExists: (rel) => ws.exists(`${dir}/${rel}`) || ready?.has(rel) === true, stock: new Set(credits.map((c) => c.file)), ...(theirs ? { said: `${theirs.said}\n${theirs.noted ?? ""}` } : {}) });
      if (problems.length) return refuse(here, outside, sent, read, `The spec has ${problems.length} problem(s), nothing was written:\n${problems.slice(0, 20).map((p) => `- ${p.at || "(spec)"}: ${p.message}`).join("\n")}${problems.some((p) => /html section|view/i.test(p.message)) ? "\nFix the markup; do not delete the section or its form to get past a rule. For a message form use a contact section (it renders a real labelled form), and put code in assets/main.js." : ""}${missingPages(problems)}`, "rules", problems);
      // A workspace goes by the name of its site: under the old one another site of that name would be built over it (E-1418).
      let was: Spec | undefined;
      try { was = JSON.parse(ws.read(`${dir}/.site/spec.json`).toString("utf8")) as Spec; } catch { /* the first build */ }
      const wasNamed: unknown = was?.name;
      if (ws.meta.title === PICTURES_FIRST || (typeof wasNamed === "string" && wasNamed !== spec.name && ws.meta.title === titleOf(wasNamed))) ws.saveMeta({ title: siteTitle, objective: `Build and test: ${siteTitle}` });
      pictured.delete(here);
      if (from) {
        takeAlong(from, ws, dir);
        credits = creditsOf(ws, dir);
        if (from.meta.title === PICTURES_FIRST) mine.archive(from.meta.id);
      }
      // One refused only over its name waits on for its own word; built, under whatever folder, it waits no longer.
      for (const [k, d] of drafts) if (k.startsWith(`${ctx.sessionId ?? ""}\n`) && (d.named ? (d.value as { name?: unknown }).name === spec.name : k === here)) drafts.delete(k);
      lastBuilt.delete(here);
      lastBuilt.set(here, { id: ws.meta.id, name: spec.name });
      if (lastBuilt.size > 200) lastBuilt.delete(lastBuilt.keys().next().value as string);
      // A picture with a credit written by hand that the site no longer shows goes, with that credit: its licence is not known,
      // it must not end up in the package, and site_check would fail for it with no way back (E-1295).
      const shown = JSON.stringify(spec);
      const unproven = handWrittenCredits(ws, dir).filter((f) => !shown.includes(f));
      if (unproven.length) {
        credits = credits.filter((c) => !unproven.includes(c.file));
        const doc = JSON.parse(ws.read(`${dir}/${CREDITS_FILE}`).toString("utf8")) as Record<string, unknown>;
        ws.write(`${dir}/${CREDITS_FILE}`, JSON.stringify({ ...doc, pictures: credits }, null, 2));
        for (const f of unproven) if (/^assets\/img\/[\w.-]+$/.test(f) && ws.exists(`${dir}/${f}`)) ws.remove(`${dir}/${f}`);
      }
      // A long conversation is shortened: a name the last build found in it stays the owner's.
      const known = theirs && factsOf(ws, dir).named === spec.name;
      const facts = theirs ? ownerFacts(spec, known ? { ...theirs, said: `${theirs.said}\n${spec.name}` } : theirs) : { example: false, named: false, unsaid: [] };
      const out = renderSite(spec, { now: now(), credits, example: facts.example });
      // Files written before and no longer generated (a page dropped from the spec) are removed.
      const { files: previous } = lastBuild(ws, dir);
      // A generated file somebody has changed since is kept aside before it is written anew (E-1418): a model that had rewritten
      // its pages by hand lost all of it to one small correction, without a word.
      const byHand: string[] = [];
      for (const rel of changedSince(ws, dir)) if (ws.exists(`${dir}/${rel}`)) { const now = ws.read(`${dir}/${rel}`); if (out.files.get(rel) !== now.toString("utf8")) { ws.write(`${dir}/.site/edited/${rel}`, now); ws.noteWritten(`${dir}/.site/edited/${rel}`, ws.isUntrusted(`${dir}/${rel}`)); byHand.push(rel); } }
      // A correction that shows nowhere said "Built" like any other, and a model sent it eight times in other words (E-2201).
      const asBefore = sent.fixed === true && [...out.starters].every(([rel]) => ws.exists(`${dir}/${rel}`)) && previous.length > 0 && previous.every((f) => out.files.has(f)) && [...out.files].every(([rel, content]) => ws.exists(`${dir}/${rel}`) && ws.read(`${dir}/${rel}`).equals(Buffer.from(content)));
      for (const old of previous) if (!out.files.has(old) && ws.exists(`${dir}/${old}`)) ws.remove(`${dir}/${old}`);
      const put = (rel: string, content: string | Buffer) => { ws.write(`${dir}/${rel}`, content); ws.noteWritten(`${dir}/${rel}`, outside); };
      for (const [rel, content] of out.files) put(rel, content);
      const kept: string[] = [];
      for (const [rel, content] of out.starters) { if (ws.exists(`${dir}/${rel}`)) kept.push(rel); else put(rel, content); }
      ws.write(`${dir}/.site/manifest.json`, JSON.stringify(manifestOf(out.files)));
      put(".site/spec.json", JSON.stringify(read.value, null, 2));
      if (theirs) ws.write(`${dir}/${FACTS_FILE}`, JSON.stringify({ ...(facts.named ? { named: spec.name } : {}), unsaid: facts.unsaid }));
      // The owner asked for a form that is not there: said with a correction that works as it stands (E-1416).
      const owed = theirs ? owedForm(spec, theirs.said) : undefined;
      // What this build lost that the last one had (E-881): said now, kept in .site/dropped.json, and failed by site_check until it is back.
      const nowFeatures = featuresOf(spec);
      let before: Features | undefined;
      try { before = JSON.parse(ws.read(`${dir}/.site/features.json`).toString("utf8")) as Features; } catch { /* first build */ }
      // A reason lets go of what nobody asked for. A form the owner asked for goes on their word alone, and that is in `theirs` (E-1987).
      const all = before ? lostFeatures(before, nowFeatures) : [];
      // Two forms made one, and the one they asked for is there: nothing is lost. A loss that is still open stays one.
      const old = was && specSchema.safeParse(was), spare = theirs && old?.success && !ws.exists(`${dir}/.site/dropped.json`) && askedFormsStay(old.data as Spec, spec, theirs.said) ? all.filter(aForm) : [];
      const went = all.filter((x) => !spare.includes(x)), lost = i.removed ? went.filter((x) => owed && aForm(x)) : went, gone = went.filter((x) => !lost.includes(x));
      ws.write(`${dir}/.site/features.json`, JSON.stringify({ pages: i.removed || !before ? nowFeatures.pages : [...new Set([...before.pages, ...nowFeatures.pages])], forms: before && lost.some(aForm) ? before.forms : nowFeatures.forms }));
      if (lost.length) ws.write(`${dir}/.site/dropped.json`, JSON.stringify({ lost, ...(owed ? { owed: owed.name } : {}), at: now().toISOString() }));
      else if (ws.exists(`${dir}/.site/dropped.json`)) ws.remove(`${dir}/.site/dropped.json`);
      // What went for a reason is not silent: it stays on record and site_check lists it in every report.
      // What worked with the part that went is not owed any more; a flow that never worked keeps its say.
      if (i.removed && !lost.length) rememberFlows(ws, dir, rememberedFlows(ws, dir).map((f) => ({ ...f, passed: false })));
      const record = `${dir}/.site/removed.json`;
      if (gone.length || spare.length) ws.write(record, JSON.stringify({ removed: [...gone, ...spare], said: i.removed ?? "the form the owner asked for is still there", forms: nowFeatures.forms.length, at: now().toISOString() }));
      else if (ws.exists(record)) {
        // What came back is not gone.
        let still: { removed?: string[]; forms?: number } = {};
        try { still = JSON.parse(ws.read(record).toString("utf8")) as typeof still; } catch { /* unreadable: nothing to say */ }
        const left = before ? (still.removed ?? []).filter((x) => (aForm(x) ? nowFeatures.forms.length <= (still.forms ?? 0) : !nowFeatures.pages.includes(x.replace(/^the page /, "")))) : [];
        if (!left.length) ws.remove(record); else if (left.length < still.removed!.length) ws.write(record, JSON.stringify({ ...still, removed: left }));
      }
      // One without an address may be answered by the page itself (a calculator); it needs one when it asks who is writing (E-2054).
      const loose = spec.kind === "site" ? [...markupTargets(spec, asksSomebody).filter((t) => t.to === ""), ...markupTargets(spec).filter((t) => t.to !== "" && (reachesNobody(t.to) || siteTakes(t.file, t, { has: (f) => out.files.has(f) || ws.exists(`${dir}/${f}`) }) === false))].map((t) => t.file) : [];
      const nobody = spec.kind === "site" ? [...new Set([...spec.pages.filter((p) => p.sections.some((x) => unconnected(spec, x))).map((p) => pageFile(p.slug)), ...loose])] : [];
      // A site of words alone looks unfinished, and a model that is not told so seldom thinks of a picture (E-1974).
      const bare = spec.kind === "site" && !credits.length && !lookedFor.has(here) && !/"images?":|<(?:img|picture|video)\b/i.test(JSON.stringify(spec.pages)) && !/\b(?:no|without|skip|don.?t (?:want|need|use|add))\s+(?:(?:any|the|stock|more)\s+){0,2}(?:pictures?|images?|photos?|photograph\w*)\b/i.test(theirs?.said ?? "");
      const thin = tooLittle(spec, new Set(thinPages(out.files)));
      const weakest = out.tokens.pairs.filter((p) => p.ratio < p.min);
      ws.record("completed", `Built ${out.pages.length} page(s) of "${spec.name}" into ${dir}/`, { evidence: `${out.files.size} generated files, design mood ${out.tokens.mood}, ${out.tokens.pairs.length} colour pairs checked${weakest.length ? `, ${weakest.length} below AA` : ", all AA"}`, by: "tool" });
      const lines = [
        `Built ${spec.kind === "app" ? "the app" : `${out.pages.length} page(s)`} of "${spec.name}" in workspace ${ws.id}, folder ${dir}/ (${out.files.size} files): ${out.pages.map((p) => p.file).join(", ")}.`,
        ...(asBefore ? ["NOTHING CHANGED on the site: every file is as it was before this correction, so sending it again, or the same thing at another place, changes nothing either. If it is not needed, leave it and go on."] : []),
        `Design: ${out.tokens.mood}, ${out.tokens.scheme === "auto" ? "light and dark" : out.tokens.scheme} (every text colour pair meets WCAG AA).`,
        ...(lost.length ? [`WARNING: this build LOST what the last build had: ${lost.join("; ")}. ${wayBack(lost, owed?.name, i.removed !== undefined)} site_check fails the site until then, and it must not be described as having it.`] : []),
        ...spare.map((x) => `One form fewer than before ${x.slice(7)}. The one the owner asked for is there, so nothing has to be put back.`),
        ...(unproven.length ? [`Taken out with their hand-written credits, because the site no longer shows them and site_image never recorded their licence: ${unproven.join(", ")}.`] : []),
        ...(i.removed && before && !lost.length ? [`Removed on purpose, as you said: ${i.removed}.`] : []),
        ...(kept.length ? [`Kept your files: ${kept.join(", ")}.`] : []),
        ...(byHand.length ? [`Changed by hand since the last build and now written anew: ${byHand.slice(0, 8).join(", ")}. The changed ones are kept as ${byHand.slice(0, 8).map((f) => `${dir}/.site/edited/${f}`).join(", ")}: put what is still needed into the spec (an html section takes your own markup) or into assets/custom.css.`] : []),
        ...sent.notes,
        ...(out.sample.length ? [`Sample content on: ${[...out.sample.slice(0, 15), ...(out.sample.length > 15 ? [`${out.sample.length - 15} more places`] : [])].join("; ")}. The site is not publish-ready until the owner gives the real information.`] : []),
        ...(facts.example ? [`Example business: the owner named none, so every page says that "${spec.name}" is an example. Invent what it needs; take no name, people, story, prices or reviews from a real company's pages. Tell the owner that it needs their real facts.`] : []),
        ...(facts.unsaid.length ? [`Not from the owner: ${facts.unsaid.join("; ")}. Where you made them up, mark the section sample: true or take them out; where you read them on this business's own pages, ask the owner to confirm them.`] : []),
        ...(nobody.length ? [`Form not connected: ${nobody.join(", ")}. It can be filled in, but nothing sent there reaches anybody until contact.email or contact.formEndpoint holds the owner's real address${spec.contact?.formEndpoint ? "" : `. Until then the form of a contact section names ${nobodysAddress(spec.contact)}, an example address: that is right, no made-up one is better`}${loose.length ? " (a form in your own markup needs it as its action; the form of a contact section does this by itself)" : ""}. Do not invent one; tell the owner.`] : []),
        ...(owed ? [`${owed.say}, for example fix: ${spaced(owed.fix)}`] : []),
        ...differently(read),
        ...out.notes,
        ...(thin.length ? [`Too little on ${thin.join("; ")}: besides the menu and the footer there is nothing to read, and site_check fails such a page. Say there what a visitor came for, before the check, with fix; what you make up for it is an example (sample: true on its section).`] : []),
        ...(bare ? ["No page has a picture yet: call site_image with two or three plain words for what the top of the home page should show; its answer says how to put it in. If none fits, go on without."] : []),
        spec.kind === "app" ? `Write the app's logic in ${dir}/assets/main.js (App.store keeps data in the browser, App.toast, App.on) and its views in the spec; then site_check with flows that use it.` : `Next: site_preview to look at it, then site_check; fix what it reports (site_build with fix alone: only the places that change; or ${dir}/assets/custom.css) and check again until no blocker or major finding is left.`,
      ];
      // Warnings can stand below what the task's record keeps of an answer: they are what the owner must be told (E-1413, E-1414).
      return { text: lines.join("\n"), record: lines.filter((l) => /^(?:Built|WARNING: this build LOST|Sample content on:|Example business:|Not from the owner:|Form not connected:) /.test(l)).join("\n") };
    },
  };

  // ---------------------------------------------------------------- preview
  const preview: Tool<{ workspace?: string | undefined; dir: string; action: "start" | "stop" | "status" }> = {
    name: "site_preview",
    description: "Serve a workspace site on this computer (127.0.0.1 only, with the host's security headers) so it can be opened: with web_go (the workspace browser can open it) and checked with web_read screenshots, or by the owner on this computer. start, stop or status.",
    risk: "reversible",
    contained: true,
    group: SITE_GROUP,
    input: z.object({ workspace: wsLast, dir: dirIn, action: z.enum(["start", "stop", "status"]).default("start") }).strict(),
    async run(i, ctx): Promise<string> {
      const ws = siteAt(i.workspace, siteDir(i.dir), ctx?.sessionId);
      const key = `${ws.dir}|${siteDir(i.dir, ws)}`;
      const have = live.get(key);
      if (i.action === "status") return have ? `Preview running: ${have.url}/ (serving ${siteDir(i.dir, ws)}/).` : "No preview running.";
      if (i.action === "stop") {
        if (!have) return "No preview was running.";
        clearTimeout(timers.get(key)); timers.delete(key);
        await have.close(); live.delete(key); const k = ports.indexOf(have.port); if (k >= 0) ports.splice(k, 1);
        return "Preview stopped.";
      }
      if (have) return `Preview already running: ${have.url}/index.html`;
      if (live.size >= 3) throw new Error("Three previews are already running; stop one first.");
      const dirAbs = abs(ws, i.dir);
      if (!scanSite(dirAbs).files.size) throw new Error(`There is nothing in ${siteDir(i.dir, ws)}/ to show; run site_build first.`);
      const p = await startPreview(dirAbs, { spa: scanSite(dirAbs).files.has("assets/app.js") });
      live.set(key, p); ports.push(p.port);
      const timer = setTimeout(() => { timers.delete(key); void p.close(); live.delete(key); const k = ports.indexOf(p.port); if (k >= 0) ports.splice(k, 1); }, 30 * 60_000);
      timer.unref(); timers.set(key, timer);
      return `Preview running at ${p.url}/index.html (this computer only; it stops by itself after 30 minutes). Open it with web_go to look at it, or give the owner that address if they are on this computer.`;
    },
  };

  // ---------------------------------------------------------------- check
  let busy = false;
  // The page part of the last complete check of each site, kept in memory with a digest of the files it measured (E-1390):
  // a second check that only tries another flow took the full 80 seconds again, 18 times in one task on the owner's PC.
  const measured = new Map<string, { digest: string; part: Measured }>();
  const check: Tool<{ workspace?: string | undefined; dir: string; flows?: unknown; pages?: string[] | undefined; kind?: string | undefined; staticOnly?: boolean | undefined; viewports?: Array<"mobile" | "tablet" | "desktop" | "wide"> | undefined }> = {
    name: "site_check",
    description: "Test a built site or app like a strict reviewer: opens every page in a real headless browser at mobile 360, tablet 768, desktop 1280 and wide 1920 (plus dark mode and a keyboard walk), measures overflow, text contrast, broken pictures, tap targets, text size, overlap, empty bands, console errors, failed requests, load speed on emulated Slow 4G and layout shift, reads every page's source (labels, alt text, headings, links, files, security), runs your flows (click, type, expect) for behaviour, each in a fresh private browser context, then crawls every reachable page by itself at mobile and desktop width, clicking every safe control (dead buttons, dead links, click errors), and reads the browser's accessibility tree (names, headings, landmarks, labels; automated, not a screen-reader pass). Returns findings with fixes, screenshots, and writes reports/site/site-report.md. PASS means no blocker and no major finding. Re-run after every fix; when only the flows changed it takes seconds. Without Chrome only the file checks run, and it says so.",
    risk: "reversible",
    contained: true,
    timeoutMs: 15 * 60_000,
    group: SITE_GROUP,
    untrustedOutput: true, // page text, console errors and field values come from the site under test
    // Without a workspace it is one of the sites built last (the hook is not told which conversation asks): one with outside files is enough.
    untrustedFor: (i: { workspace?: string | undefined; dir: string }) => {
      try {
        const ids = i.workspace ? [i.workspace] : [...lastBuilt].filter(([k]) => k.endsWith(`\n${siteDir(i.dir)}`)).map(([, v]) => v.id);
        return !ids.length || ids.some((id) => { const ws = mine.get(id); return !ws || ws.untrusted().size > 0; });
      } catch { return true; }
    },
    input: z.object({
      workspace: wsLast, dir: dirIn,
      flows: z.array(givenFlow).max(MAX_FLOWS).optional().describe("Behaviour to test: [{ name, viewport?, steps: [{ do: \"click\", target: \"Add item\" }, { do: \"type\", target: \"Task\", text: \"Buy milk\", submit: true }, { do: \"expect\", text: \"Buy milk\" }] }]. Steps: goto, click, type, select, check, press, wait, expect, reload. They are kept and run again at every later check; send only new or corrected ones."),
      pages: z.array(z.string().max(100)).max(20).optional().describe("Only these pages (default all)."),
      kind: z.string().max(30).optional().describe("The kind from site_plan (restaurant, local-service, saas, portfolio, shop, event, nonprofit, blog, web-app) to check completeness against."),
      staticOnly: z.boolean().optional().describe("Skip the browser (fast, but nothing is tested for real)."),
      viewports: z.array(z.enum(["mobile", "tablet", "desktop", "wide"])).optional(),
    }).strict(),
    async run(i, ctx): Promise<ToolOutput> {
      const ws = siteAt(i.workspace, siteDir(i.dir), ctx?.sessionId), dir = siteDir(i.dir, ws);
      const root = abs(ws, dir);
      if (!scanSite(root).files.size) throw new Error(`There is nothing in ${dir}/ to check; ${ws.exists("index.html") ? 'index.html stands in the workspace itself: call it with dir ".".' : "run site_build first or write the files."}`);
      if (ctx?.signal?.aborted) return { text: "Stopped: the task was stopped before the site check began. Nothing was tested.", failed: true };
      if (busy) throw new Error("Another site check is running; wait for it to finish.");
      busy = true;
      try {
        const flows = i.flows === undefined ? undefined : z.array(givenFlow).parse(i.flows).map(namedFlow);
        const spa = scanSite(root).files.has("assets/app.js");
        // The report and its screenshots live in the workspace and count toward its quota (E-741): the last run's files are
        // removed first, screenshots are saved only while room is left for the report, and every write goes through ws.write.
        const place = `${ws.id}/${dir}`, files = siteDigest(root), digest = measurable(files, root, i.kind);
        const had = measured.get(place);
        const whole = !i.pages && !i.viewports && !i.staticOnly;
        // The flows of earlier checks this call says nothing about (E-1399): a whole check runs them again, a partial one leaves them alone.
        const earlier = rememberedFlows(ws, dir).filter((f) => !flows?.some((g) => sameName(g, f.flow)));
        const keep = whole && digest !== undefined && had?.digest === digest && Date.now() - had.part.at < 60 * 60_000
          && had.part.screenshots.every((s) => ws.exists(`reports/site/${s.file}`)) ? had.part : undefined;
        let browserFaults: Array<import("./findings.ts").Finding> = [];
        try {
          const was = JSON.parse(ws.read("reports/site/site-report.json").toString("utf8")) as Partial<SiteReport>;
          if (files !== undefined && was.digest === files && was.dir === dir) browserFaults = was.browserFaults ?? (was.verification === "browser" ? (was.findings ?? []).filter((f) => f.severity === "blocker" || f.severity === "major") : []);
        } catch { /* no check before this one */ }
        const kept = new Set(keep?.screenshots.map((s) => `reports/site/${s.file}`));
        for (const f of ws.list("reports/site")) if (/\.(?:png|json|md)$/i.test(f.path) && !kept.has(f.path)) ws.remove(f.path);
        const room = 256 * 1024;
        const saveFile = (name: string, data: Buffer | string): boolean => {
          const bytes = typeof data === "string" ? Buffer.byteLength(data) : data.length;
          if (/\.png$/i.test(name)) { const u = ws.usage(); if (u.bytes + bytes + room > ws.quotas.workspaceBytes || u.files + 3 > ws.quotas.workspaceFiles) return false; }
          try { ws.write(`reports/site/${name}`, data); return true; } catch (e) { if (e instanceof QuotaError) return false; throw e; }
        };
        let known: Array<import("./findings.ts").Finding> = [];
        const altered = sealProblems(ws, dir);
        const byHand = handWrittenCredits(ws, dir);
        if (altered.length) known.push({ id: "picture-credit-altered", severity: "major", category: "content", message: `The picture credits do not match what site_image saved: ${altered.slice(0, 4).join("; ")}. A changed licence or author could hide a credit the licence requires.`, fix: `${byHand.length ? `Not saved by site_image: ${byHand.slice(0, 6).join(", ")}. Editing credits.json cannot fix that. Run site_build again with a spec that leaves these pictures out (it then removes them), or that uses a picture site_image saves now.` : ""}${altered.length > byHand.length ? `${byHand.length ? " For the others: put" : "Put"} assets/img/credits.json back as site_image wrote it, or fetch the picture again with site_image.` : ""}` });
        try { const d = JSON.parse(ws.read(`${dir}/.site/dropped.json`).toString("utf8")) as { lost?: string[]; owed?: string }; if (d.lost?.length) known = [...known, { id: "feature-dropped", severity: "major", category: "completeness", message: `The last build lost what the build before it had: ${d.lost.join("; ")}.`, fix: wayBack(d.lost, d.owed) }]; } catch { /* nothing dropped */ }
        try { const d = JSON.parse(ws.read(`${dir}/.site/removed.json`).toString("utf8")) as { removed?: string[]; said?: string }; if (d.removed?.length) known = [...known, { id: "feature-removed", severity: "info", category: "completeness", message: `Taken out on purpose: ${d.removed.join("; ")}. The reason given: "${String(d.said ?? "").slice(0, 120)}". Nobody has asked the owner.`, fix: "Say in your answer that it went, and why." }]; } catch { /* nothing removed */ }
        const silent = notesTakenOff(ws, dir);
        if (silent.length) known = [...known, { id: "notice-removed", severity: "major", category: "content", message: `Since the build these pages no longer say what is not real on them: ${silent.slice(0, 8).join("; ")}. A visitor would take it for real.`, fix: `Call site_build with workspace "${ws.id}", dir "${dir}" and nothing else: it writes them as they were. Such a note goes only when the owner has given the real information; until then say in your answer what they have to send.` }];
        const unsaid = factsOf(ws, dir).unsaid;
        if (unsaid.length) known = [...known, { id: "facts-unconfirmed", severity: "info", category: "content", message: `Not in the owner's words: ${unsaid.slice(0, 12).join("; ")}.`, fix: "Name them in your answer for the owner to confirm; do not put other invented ones in their place." }];
        const said = o.ownerWords?.()?.said;
        const r: SiteReport = await checkSite({ root, dir, kind: i.kind, ...(files !== undefined ? { digest: files } : {}), ...(said ? { said } : {}), ...(known.length ? { known } : {}), ...(browserFaults.length ? { browserFaults } : {}), ...(keep ? { measured: keep } : {}), ...(flows ? { flows } : {}), ...(whole && earlier.length ? { earlier } : {}), ...(i.pages ? { pages: i.pages } : {}), saveFile, spa, ...(ctx?.signal ? { signal: ctx.signal } : {}), ...(i.staticOnly ? { browser: false } : {}), ...(i.viewports ? { viewports: DEFAULT_VIEWPORTS.filter((v) => i.viewports!.includes(v.name as never)) } : {}) });
        // Kept only if nothing changed while it was measured; a partial check of the same files leaves the older one alone.
        if (r.measured && digest !== undefined && measurable(siteDigest(root), root, i.kind) === digest) measured.set(place, { digest, part: r.measured });
        else if (had && had.digest !== digest) measured.delete(place);
        if (r.stopped) {
          ws.record("attempted", `Site check of ${dir}/ (stopped)`, { evidence: "the task was stopped during the check; the browser was closed", by: "tool" });
          return { text: `Stopped: the task was stopped during the site check, so the browser was closed and nothing is called tested. Partial findings so far: ${r.counts.blocker} blocker, ${r.counts.major} major, ${r.counts.minor} minor.`, failed: true };
        }
        if (r.verification === "browser" && (whole || flows?.length)) rememberFlows(ws, dir, [...(r.remember ?? []), ...(whole ? [] : earlier)]);
        const saved = ws.exists("reports/site/site-report.json");
        const evidence = `${r.verification === "browser" ? "headless Chrome" : "files only"}: ${r.counts.blocker} blocker, ${r.counts.major} major, ${r.counts.minor} minor; ${r.pages.length} page(s), ${r.viewports.length} widths, ${r.flows.length} flow(s)`;
        ws.record(r.ok ? (r.complete ? "verified" : "completed") : "failed", `Site check of ${dir}/`, { evidence, by: "tool" });
        const listed = perFinding(r.findings.filter((f) => f.severity !== "info"));
        const lines = listed.slice(0, 40).map((f) => `- ${lineOf(f)}`);
        const more = listed.length - lines.length;
        const head = `Result: ${r.ok ? "PASS" : "FAIL"}${r.verification === "browser" && !r.complete ? " (PARTIAL: not every page at all four widths with the full crawl and accessibility tree, so not a full test)" : ""} (${r.counts.blocker} blocker, ${r.counts.major} major, ${r.counts.minor} minor, ${r.counts.info} info). ${r.verification === "browser" ? `Tested in headless Chrome at ${r.viewports.join(", ")}, dark mode, keyboard, accessibility tree${r.crawl ? " and an automatic crawl" : ""}, ${r.pages.length} page(s), ${r.flows.length} flow(s), ${(r.durationMs / 1000).toFixed(0)}s.` : "NOT tested in a browser: only the files were read (layout, contrast, console errors, keyboard and flows are unverified)."}`;
        const checked = `Checked: ${dir}/ in workspace ${ws.id}.`, elsewhere = fromElsewhere(r.findings);
        const by = (f: SiteReport["flows"][number]) => `Flow "${f.name}" (${f.viewport}${f.from ? (f.from === "check" ? ", made by the check itself" : ", from an earlier check") : ""}): ${f.ok ? "passed" : "FAILED"}`;
        const delivery = r.findings.filter((f) => f.id === "form-delivery-unknown").map((f) => `${f.id}: ${f.message}`); // an info finding that must be known (E-1397)
        const stock = r.findings.some((f) => f.id === "stock-picture") ? [`Stock pictures: ${r.findings.filter((f) => f.id === "stock-picture").map((f) => f.where).join(", ")} come from Wikimedia Commons and are NOT photographs of the business; say so when you hand the site over.`] : [];
        // What a judge of the finished task must know, wherever it stands in the answer; no words of the pages.
        const record = [head, checked, ...(elsewhere ? [`Not tested: what the pages load from other sites (${elsewhere}).`] : []), ...delivery, ...stock, ...r.flows.map(by)].join("\n");
        const text = [
          head,
          checked,
          ...known.filter((f) => f.id === "feature-removed" || f.id === "facts-unconfirmed").map((f) => `${f.id}: ${f.message}`),
          r.publishReady ? "Publish-ready: no blocker or major finding, tested in a browser, no sample content." : r.ok ? `Passes, but not publish-ready yet: ${notReady(r)}.` : "Fix the blockers and majors, then run site_check again.",
          ...[afterPass(r)].filter(Boolean),
          ...(r.ok && r.verification === "browser" && r.complete ? holds(ws, dir) : []),
          // The flows first: they are the evidence of behaviour, and a long list of findings must not push them out of view.
          ...r.flows.map((f) => (f.ok ? by(f) : `${by(f)} at step ${f.steps.find((s) => !s.ok)?.index}: ${f.steps.find((s) => !s.ok)?.detail}`)),
          ...delivery,
          ...(lines.length ? ["", ...lines, ...(more > 0 ? [`...and ${more} more in reports/site/site-report.md`] : [])] : []),
          ...stock,
          ...(r.crawl ? [`Automatic crawl: ${r.crawl.pages.length} page(s) at ${r.crawl.viewports.join(" and ")}, ${r.crawl.clicks} control(s) clicked, ${r.crawl.linksChecked} link(s) checked; ${r.crawl.deadButtons} dead button(s), ${r.crawl.deadLinks} dead link(s), ${r.crawl.jsErrors} click error(s)${r.crawl.limited.length ? `; LIMITED: ${r.crawl.limited.slice(0, 2).join("; ")}` : ""}.`] : []),
          ...r.notes.map((n) => `Note: ${n}`),
          saved ? `Report: reports/site/site-report.md (and screenshots in reports/site/) in workspace ${ws.id}.` : `The report could NOT be saved: workspace ${ws.id} is out of space. Free some space and run site_check again; nothing can be packaged without it.`,
        ].join("\n");
        const images = r.look.slice(0, 3).map((l) => ({ mediaType: "image/png" as const, data: l.png.toString("base64") }));
        return { text: tail(text, 9000), record, ...(images.length ? { images } : {}), ...(r.ok ? {} : { failed: true }) };
      } finally { busy = false; }
    },
  };

  // ---------------------------------------------------------------- package
  const pack: Tool<{ workspace?: string | undefined; dir: string; name?: string | undefined; stage?: boolean | undefined }> = {
    name: "site_package",
    description: "Package a tested site as a ZIP (the site, TEST-REPORT.md, key screenshots, and free-hosting steps) at dist/<name>.zip in the workspace; hand it over with workspace_deliver. With stage: true the tested files are also copied, as a plain folder, to the host's outputs folder, where site_publish or cloudflare_pages_publish (both ask first) can publish them. Refuses a site that has not passed site_check since it last changed (where no browser works, the check of its files is enough, and the package says so). Packaging does not publish anything.",
    risk: "reversible",
    contained: true,
    group: SITE_GROUP,
    input: z.object({ workspace: wsLast, dir: dirIn, name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/).optional(), stage: z.boolean().optional() }).strict(),
    async run(i, ctx): Promise<string> {
      const ws = siteAt(i.workspace, siteDir(i.dir), ctx?.sessionId), dir = siteDir(i.dir, ws);
      let report: { ok?: boolean; verification?: string; dir?: string; complete?: boolean; noBrowser?: string; publishReady?: boolean; digest?: string; counts?: { blocker: number; major: number }; findings?: Array<{ id: string; where?: string }> } | undefined;
      try { report = JSON.parse(ws.read("reports/site/site-report.json").toString("utf8")); } catch { /* none */ }
      if (!report) throw new Error("There is no test report: run site_check first. A site is not packaged untested.");
      if (!report.ok) throw new Error(`The last site_check failed (${report.counts?.blocker} blocker, ${report.counts?.major} major). Fix them and check again.`);
      if (report.dir !== dir) throw new Error(`The last site_check was of ${report.dir}/, not ${dir}/: run site_check on ${dir}/ first.`);
      if (!report.complete && !report.noBrowser) throw new Error("The last site_check was not a complete test (every page, all four widths, in a real browser). A site is not packaged on a partial or files-only test: run site_check again without pages, viewports or staticOnly, on a computer with Chrome.");
      // Exactly the files the check read (scanSite): no reports/, node_modules/, .site/ or other dot folders, nothing past
      // the scan's limit (E-741). They must be the very files it read: one that was deleted since leaves no newer file behind.
      const scanned = scanSite(abs(ws, dir));
      if (scanned.truncated) throw new Error(`The site folder has more than ${scanned.files.size} files, more than the check reads: remove what the site does not use and check again.`);
      const siteFiles = [...scanned.files.keys()].map((rel) => ({ path: `${dir}/${rel}` }));
      const newer = () => Math.max(0, ...siteFiles.map((f) => mtimeOf(ws, f.path))) > mtimeOf(ws, "reports/site/site-report.json") + 1000;
      if (report.digest !== undefined ? siteDigest(abs(ws, dir)) !== report.digest : newer()) throw new Error("The site changed after its last check: run site_check again.");
      const name = i.name ?? (dir === "." ? "app" : path.basename(dir) || "site");
      const files: Array<[string, Buffer]> = siteFiles.map((f) => [f.path.slice(dir.length + 1), ws.read(f.path)]);
      let spec: Spec | undefined;
      try { spec = JSON.parse(ws.read(`${dir}/.site/spec.json`).toString("utf8")) as Spec; } catch { /* not generated */ }
      files.push(["TEST-REPORT.md", ws.read("reports/site/site-report.md")]);
      files.push(["PUBLISHING.md", Buffer.from(DEPLOY(spec?.name ?? name))]);
      let shotBytes = 0;
      for (const f of ws.list("reports/site")) if (/-(?:mobile|desktop)-\d+\.png$/.test(f.path) && shotBytes + f.bytes < 3_000_000) { shotBytes += f.bytes; files.push([`screenshots/${path.basename(f.path)}`, ws.read(f.path)]); }
      const zip = makeZip(files);
      const outside = files.some(([rel]) => ws.isUntrusted(`${dir}/${rel}`));
      ws.write(`dist/${name}.zip`, zip);
      ws.noteWritten(`dist/${name}.zip`, outside);
      let staged = "";
      if (i.stage) {
        if (!o.outputsDir) throw new Error("This setup has no outputs folder to stage into.");
        const target = path.join(o.outputsDir, `${(ws.meta.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "site").slice(0, 40)}-${ws.id.slice(2, 8)}`, `${name}-site`);
        fs.rmSync(target, { recursive: true, force: true });
        for (const [rel, bytes] of files) if (!/^(?:TEST-REPORT\.md|PUBLISHING\.md|screenshots\/)/.test(rel)) { const dest = path.join(target, ...rel.split("/")); fs.mkdirSync(path.dirname(dest), { recursive: true }); fs.writeFileSync(dest, bytes); }
        noteWritten(target, outside);
        const rootWs = path.dirname(path.resolve(o.outputsDir));
        staged = ` The tested files are also in ${target}; to publish for free, the owner can approve site_publish (IMPEX's own address) or cloudflare_pages_publish with folder "${path.relative(rootWs, target).split(path.sep).join("/")}". Nothing was published.`;
      }
      ws.record("completed", `Packaged ${dir}/ as dist/${name}.zip`, { evidence: `${files.length} files, ${zip.length} bytes; tested ${report.verification}`, by: "tool" });
      return `Packaged ${files.length} files (${Math.round(zip.length / 1024)} KB) as dist/${name}.zip in workspace ${ws.id}. Deliver it with workspace_deliver. It has the site, TEST-REPORT.md, screenshots and PUBLISHING.md. Nothing was published: that needs the owner's hosting account.${staged}${report.publishReady ? "" : ` Not publish-ready: ${notReady(report)}; say so when you hand it over.`}${holds(ws, dir).map((l) => `\n${l}`).join("")}`;
    },
  };

  o.closers?.push(() => { for (const t of timers.values()) clearTimeout(t); timers.clear(); for (const p of live.values()) void p.close(); live.clear(); ports.length = 0; });
  // A model that knows no id yet makes one up from the site's name, and its whole description came back as invalid (E-1983): what cannot
  // be an id counts as left out, for every one of these tools and before anything is asked about the call.
  const byId = (t: Tool<any>): Tool<any> => { // eslint-disable-line @typescript-eslint/no-explicit-any
    const known = (i: { workspace?: unknown }) => ({ ...i, workspace: workspaceId(i.workspace) }), { run, untrustedFor } = t;
    return { ...t, run: (i, ctx) => run.call(t, known(i), ctx), ...(untrustedFor ? { untrustedFor: (i) => untrustedFor.call(t, known(i)) } : {}) };
  };
  return [plan, ...[build, preview, check, pack, siteImageTool({ at: forPictures, taken: (file, ws) => ws.meta.title === PICTURES_FIRST && mine.list().some((m) => m.id !== ws.meta.id && /^Site: /.test(m.title) && mine.get(m.id)?.exists(file) === true), group: SITE_GROUP, now, ...(o.requestWords ? { said: o.requestWords } : {}), ...(o.pause ? { pause: o.pause } : {}) })].map(byId)];
}

/** For whoever writes the answer: what is on the pages, by the description they were built from (E-1981). Nothing for a site IMPEX did not build. */
function holds(ws: Workspace, dir: string): string[] {
  let there: string;
  try { there = onThePages(specSchema.parse(JSON.parse(ws.read(`${dir}/.site/spec.json`).toString("utf8")))); } catch { return []; }
  const byHand = handWritten(ws, dir);
  return [`For your answer, this is what the pages hold; say of nothing else that it is there: ${there}${byHand.length ? ` Written by hand since: ${byHand.slice(0, 12).join(", ")}; of those, say what you wrote there.` : ""}`];
}

/** The same for the pages a check measured: it also says which files it left out, and looks for what this kind of site needs. */
const measurable = (files: string | undefined, root: string, kind: string | undefined): string | undefined => (files === undefined || scanSite(root).skipped.length ? undefined : `${kind ?? ""}:${files}`);

/** The modification time of a workspace file, in ms. */
function mtimeOf(ws: Workspace, rel: string): number {
  return fs.statSync(path.join(ws.filesDir, ...rel.split("/"))).mtimeMs;
}

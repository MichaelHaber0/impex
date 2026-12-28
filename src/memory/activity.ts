// "What did you do today?" from IMPEX's own records, never from a model's memory (GitHub 304, E-2300). The task log says which tools ran
// and how each ended; the journal of changes says what was undone or redone by his words alone.
import type { StepRecord, TaskRecord } from "../brain/agent.ts";
import { pastSpan } from "../shared/days.ts";
import { localWhen, localZone, parseLocal } from "../shared/local-time.ts";
import { linesFromEnd } from "../shared/tail.ts";
import type { Change } from "../undo/changes.ts";

export const KINDS = ["sent", "files", "reminders", "memory", "lists", "records", "calendar", "goals", "settings", "other"] as const;
export type Kind = (typeof KINDS)[number];
export type Outcome = "done" | "failed" | "declined" | "held" | "unclear";
export interface Activity {
  at: number; kind: Kind; words: string; outcome: Outcome;
  /** How often the same was done in that task. */
  times: number;
  session?: string;
  /** Started by a schedule, a goal or a watch, not by a message of his. */
  alone?: true;
  private?: true;
  /** The task read text of others, which may stand in its words. */
  outside?: true;
}

/** By tool: its kind, what it does in the past tense, and the inputs that say to what. */
const SAID: Readonly<Record<string, readonly [Kind, string, ...string[]]>> = {
  email_send: ["sent", "Sent an email", "to", "subject"], email_draft: ["files", "Wrote an email draft", "to", "subject"], notify_michael: ["sent", "Sent you a message", "text", "message"],
  public_email_send: ["sent", "Sent an email", "to", "subject"], cloudflare_pages_publish: ["sent", "Published a website", "name"],
  write_file: ["files", "Wrote", "path"], write_document: ["files", "Made a document", "path", "title", "name"], data_table: ["files", "Changed a table", "file", "path"], edit_code: ["files", "Changed", "path"], write_code: ["files", "Wrote", "path"],
  create_artifact: ["files", "Made a file", "name"], workspace_write: ["files", "Wrote", "path"], workspace_edit: ["files", "Changed", "path"], workspace_move: ["files", "Moved", "path", "to"], workspace_make: ["files", "Made a document", "title", "path"], site_build: ["files", "Built a website", "workspace"], site_package: ["files", "Packed a website", "name"], download_file: ["files", "Downloaded", "url"], install_repo: ["files", "Downloaded a program", "repo"], make_animation: ["files", "Made an animation", "filename"], make_sound: ["files", "Made a sound", "filename"],
  edit_pdf: ["files", "Worked on a PDF", "filename", "files"], edit_photo: ["files", "Changed a photo", "filename", "files"], bring_memory: ["memory", "Took over what another assistant knew"],
  make_event: ["files", "Made a calendar file"], make_contact: ["files", "Made a contact card"], make_shortcut: ["files", "Made a shortcut", "name"], generate_image: ["files", "Made a picture", "prompt"], qr_code: ["files", "Made a QR code"],
  schedule_task: ["reminders", "Set a reminder", "message", "objective"], leave_by: ["reminders", "Reminder to leave", "about", "event", "to"], cancel_schedule: ["reminders", "Cancelled a reminder"], reschedule_reminder: ["reminders", "Moved a reminder"], followup_set: ["reminders", "Set a look at who has not answered"],
  remember: ["memory", "Noted", "text"], forget: ["memory", "Forgot a note"], memory_correct: ["memory", "Corrected a note", "text"], memory_confirm: ["memory", "Confirmed a note"],
  contact_save: ["memory", "Saved a contact", "name"], contact_note: ["memory", "Noted about a contact", "who", "note"], contact_link: ["memory", "Linked two contacts", "a", "b"], contact_forget: ["memory", "Deleted a contact", "who"],
  save_skill: ["memory", "Saved a skill", "name"], delete_skill: ["memory", "Deleted a skill", "name"],
  list_add: ["lists", "Added to a list", "list", "items"], list_done: ["lists", "Ticked off or removed", "list", "item"], list_clear: ["lists", "Cleared a list", "list"],
  google_calendar_add: ["calendar", "Added to your calendar", "title", "summary"], google_calendar_update: ["calendar", "Changed in your calendar", "title", "summary"], google_calendar_delete: ["calendar", "Deleted from your calendar", "title", "summary"],
  start_goal: ["goals", "Started a goal", "title", "objective"], cancel_goal: ["goals", "Cancelled a goal"], pause_goal: ["goals", "Paused a goal"], resume_goal: ["goals", "Went on with a goal"],
  settings_change: ["settings", "Changed a setting", "changes"], quiet_hours: ["settings", "Set quiet hours", "hours"], notification_preferences: ["settings", "Changed what you are told of"], set_timezone: ["settings", "Set your time zone", "zone"],
  rule_set: ["settings", "Set a standing rule", "text", "rule"], rule_lift: ["settings", "Lifted a standing rule"], authorize: ["settings", "Kept a permission", "scope"], revoke_authorization: ["settings", "Took back a permission"], connect_service: ["settings", "Connected a service", "service"], disconnect_service: ["settings", "Disconnected a service", "service"],
  owed: ["records", "Money owed"], spending: ["records", "Spending"], habit: ["records", "Habit"], time_log: ["records", "Time worked"], saved_links: ["records", "Saved link"], journal: ["records", "Journal"], writing_style: ["memory", "Writing style", "rule"], meeting_keep: ["records", "Kept meeting notes", "title"], meeting_notes: ["records", "Meeting notes", "words", "item"],
  web_act: ["other", "Acted on a website"], undo_change: ["other", "Took back a change", "about"], data_backup: ["other", "Backup", "action"], run_command: ["other", "Ran a command", "command"], computer_run: ["other", "Ran a command on its own computer", "command"], computer_state: ["other", "Started its own computer fresh"], shell: ["other", "Ran a command", "command"], server_shell: ["other", "Ran a command on the server", "command"], git: ["other", "Ran git", "args"],
};
/** How IMPEX works on a task: no result he would ask for. */
const INNER = new Set(["update_plan", "load_tools", "run_checks", "project_memory", "workspace_open", "workspace_claim", "workspace_checkpoint", "workspace_progress", "workspace_run", "workspace_deliver", "workspace_unzip", "process_stop", "run_program", "site_preview", "site_check", "site_image", "business_review", "bizops_pricing", "bizops_inventory", "bizops_orders", "bizops_suppliers", "bizops_reconcile", "bizops_competitors", "stress_test_models"]);
const BOTH = new Set(["list_add", "list_done", "workspace_move", "contact_note", "contact_link"]);
/** Asked in the words a person uses for them. */
const KIND_WORDS: ReadonlyArray<readonly [Kind, RegExp]> = [
  ["sent", /^(?:send|sent|e-?mail(?:ed)?|text(?:ed)?|message(?:d)?)$/], ["files", /^(?:files?|write|wrote|written|documents?|save(?:d)?|ma[dk]e|created?)$/], ["reminders", /^(?:reminders?|remind|schedule(?:d)?)$/],
  ["memory", /^(?:memory|notes?|noted|remember(?:ed)?)$/], ["lists", /^lists?$/], ["records", /^(?:records?|money|spending|habits?|hours|journal)$/], ["calendar", /^calendar$/], ["goals", /^goals?$/], ["settings", /^settings?$/], ["other", /^other$/],
];
export const kindOf = (word: string): Kind | undefined => KIND_WORDS.find(([, re]) => re.test(word.toLowerCase()))?.[0];

const flat = (v: unknown): string => (typeof v === "string" ? v : typeof v === "number" ? String(v) : Array.isArray(v) ? v.map(flat).filter(Boolean).join(", ") : v && typeof v === "object" ? Object.entries(v).map(([k, x]) => `${k} ${flat(x)}`).join(", ") : "").replace(/\s+/g, " ").trim();
const short = (s: string, n = 100): string => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/** `changed`: what the journal of changes wrote down for this very tool in this task, for a call that names an id only. */
function words(s: StepRecord, changed: () => string | undefined): [Kind, string] {
  const input = (s.input && typeof s.input === "object" ? s.input : {}) as Record<string, unknown>, [kind, did, ...keys] = SAID[s.tool] ?? ["other", s.tool.replace(/^mcp__/, "").replace(/_+/g, " "), "to", "path", "name", "title", "url"] as const;
  if (s.tool === "email_send" || s.tool === "email_draft") {
    const later = s.tool === "email_send" && s.ok && /\bgoes out\b|^Scheduled\b/i.test(s.output) ? flat(input.at) : "";
    return [kind, `${later ? "Planned an email" : did}${input.to ? ` to ${short(flat(input.to))}` : ""}${input.subject ? `: "${short(flat(input.subject))}"` : ""}${later ? ` (${later})` : ""}`];
  }
  // "Clicked e5 (Place order)." is the tool's own line; what the page says stands below it.
  if (s.tool === "web_act") return [kind, s.ok ? `${did}: ${short(flat(s.output.split("\n")[0]))}` : did];
  if (s.tool === "schedule_task") {
    const when = /^(?:Scheduled|Already scheduled as) \[[\w-]+\] (.{3,120}?)(?: \(\d{4}-\d\d-\d\dT|: )/.exec(s.output)?.[1];
    return [kind, `${did}: ${short(flat(input.message ?? input.objective))}${when ? ` (${when})` : ""}`];
  }
  if (s.tool === "leave_by" && s.ok) {
    const when = /^(?:Scheduled|Already scheduled as) \[[\w-]+\] (.{3,120}?)(?: \(\d{4}-\d\d-\d\dT|: )/.exec(s.output)?.[1];
    if (!when) return [kind, input.home !== undefined || input.work !== undefined ? "Changed the saved home or work address" : "Worked out when to leave"];
  }
  // A list and what went on it are both worth saying, of all else the first thing that is there.
  const found = keys.filter((k) => flat(input[k])), about = BOTH.has(s.tool) ? found : found.slice(0, 1);
  if (!about.length && s.ok) { const was = changed(); if (was) return [kind, `${did}: ${short(was, 160)}`]; }
  return [kind, about.length ? `${did}: ${about.map((k) => short(flat(input[k]))).join(": ")}` : did];
}

function outcome(s: StepRecord): Outcome {
  if (s.ok) return "done";
  if (s.unknown) return "unclear";
  if (s.approved === false && !s.unanswered) return "declined";
  return s.denied || s.unanswered ? "held" : "failed";
}

/** What one task changed or tried to: a failed try that worked later in the same task is one thing done. */
function ofTask(r: TaskRecord, changes: readonly Change[]): Activity[] {
  const from = Date.parse(r.startedAt), to = Date.parse(r.endedAt), left = changes.filter((c) => c.session === r.sessionId && c.at >= from && c.at <= to);
  const changed = (tool: string) => { const i = left.findIndex((c) => c.tool === tool); return i < 0 ? undefined : left.splice(i, 1)[0]!.words; };
  const out = new Map<string, Activity>();
  for (const s of r.steps) {
    if (!s || typeof s.tool !== "string" || INNER.has(s.tool) || (s.tool === "web_act" && s.risk !== "consequential") || s.rejected || s.risk === "read_only" || (!s.risk && !SAID[s.tool])) continue;
    const [kind, text] = words(s, () => changed(s.tool)), how = s.madeGood ? "done" : outcome(s), was = out.get(text);
    out.set(text, {
      at: Date.parse(r.endedAt) || Date.parse(r.startedAt), kind, words: text, outcome: was?.outcome === "done" ? "done" : how, times: how === "done" && was?.outcome === "done" ? was.times + 1 : 1,
      session: r.sessionId, ...(r.unattended ? { alone: true as const } : {}), ...(r.private ? { private: true as const } : {}), ...(r.tainted ? { outside: true as const } : {}),
    });
  }
  // "Sent an email to Bob" must not be read as done when it was not.
  return [...out.values()].map((a) => (a.outcome === "done" ? a : { ...a, words: `${a.outcome === "unclear" ? "Unclear" : "Not done"}: ${a.words[0]!.toLowerCase()}${a.words.slice(1)}` }));
}

export interface ActivityQuery { from: number; to: number; kind?: Kind | undefined; query?: string | undefined; limit?: number }
export interface ActivityFound { found: Activity[]; more: number; /** The log starts later than what he asks about, or cannot be read. */ since?: number; noLog?: true }

/** A task is written down when it ends, so a line that ended long before the time asked for ends the search. */
const SLACK = 2 * 86_400_000;

export function findActivity(file: string, q: ActivityQuery, changes: readonly Change[] = []): ActivityFound {
  const all: Activity[] = [], tasks: Array<{ session: string; from: number; to: number }> = [], ws = (q.query ?? "").toLowerCase().split(/[^\p{L}\p{N}@.]+/u).filter(Boolean);
  let oldest = Infinity, reached = false;
  for (const line of linesFromEnd(file)) {
    let r: TaskRecord;
    try { r = JSON.parse(line) as TaskRecord; } catch { continue; }
    const end = Date.parse(r?.endedAt);
    if (!Array.isArray(r?.steps) || !Number.isFinite(end)) continue;
    oldest = Math.min(oldest, end);
    if (end < q.from - SLACK) { reached = true; break; }
    if (end < q.from || end > q.to) continue;
    if (r.steps.some((s) => s?.tool === "undo_change")) tasks.push({ session: r.sessionId, from: Date.parse(r.startedAt), to: end });
    all.push(...ofTask(r, changes).reverse());
  }
  // "Undo that" is done without a model, so no task was written down for it.
  for (const c of changes) {
    if (!c.undoOf || c.at < q.from || c.at > q.to || tasks.some((t) => t.session === c.session && c.at >= t.from && c.at <= t.to)) continue;
    all.push({ at: c.at, kind: "other", words: `Undone or redone: ${c.words}`, outcome: "done", times: 1, ...(c.session ? { session: c.session } : {}), ...(c.private ? { private: true as const } : {}) });
  }
  const found = all.filter((a) => (!q.kind || a.kind === q.kind) && ws.every((w) => a.words.toLowerCase().includes(w))).sort((a, b) => b.at - a.at), limit = q.limit ?? 50;
  return { found: found.slice(0, limit), more: Math.max(0, found.length - limit), ...(oldest === Infinity ? { noLog: true as const } : !reached && oldest > q.from ? { since: oldest } : {}) };
}

/** "today", "yesterday", "this week", "2026-12-26" or a time; a day given as the end is meant to its end. */
export function spanOf(since: string | undefined, until: string | undefined, now: number): { from: number; to: number } | undefined {
  const zone = localZone(), one = (t: string, end: boolean): { from: number; to: number } | undefined => {
    const day = /^\d{4}-\d\d-\d\d$/.test(t.trim()), at = /^\d{4}-/.test(t.trim()) ? parseLocal(day ? `${t.trim()}T00:00` : t, zone) : NaN;
    if (Number.isFinite(at)) return { from: at, to: end && day ? parseLocal(`${t.trim()}T23:59:59`, zone) : at };
    return pastSpan(t, now, zone);
  };
  const a = one(since?.trim() || "today", false), b = until?.trim() ? one(until, true) : undefined;
  if (!a || (until?.trim() && !b)) return undefined;
  const dated = /^\d{4}-/.test((since ?? "").trim());
  return { from: a.from, to: Math.min(now, b ? b.to : dated ? now : a.to) };
}

const HOW: Record<Outcome, string> = { done: "", failed: " - it failed", declined: " - you said no", held: " - it needed your yes", unclear: " - I do not know whether it went through" };

/** The list as he reads it, newest first, with a line a day. */
export function activityText(r: ActivityFound, when: string): string {
  const zone = localZone(), day = (t: number) => new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "long", month: "short", day: "numeric" }).format(t), clock = (t: number) => new Intl.DateTimeFormat("en-US", { timeZone: zone, hour: "numeric", minute: "2-digit" }).format(t);
  const gap = r.noLog ? "\nMy log of tasks is empty or cannot be read, so this may not be all." : r.since ? `\nMy log starts ${localWhen(r.since, zone)}, so anything before that is missing here.` : "";
  if (!r.found.length) return `I find nothing that I sent, saved or changed ${when}.${gap}`;
  const lines: string[] = [];
  let last = "";
  for (const a of r.found) {
    const d = day(a.at);
    if (d !== last) lines.push(`${last ? "\n" : ""}${d}`);
    last = d;
    lines.push(`- ${clock(a.at)}: ${a.words}${a.times > 1 ? ` (${a.times} times)` : ""}${HOW[a.outcome]}${a.alone ? " (on my own: a plan, goal or watch)" : ""}`);
  }
  return `${lines.join("\n")}${r.more ? `\n\nAnd ${r.more} more. Ask for one day or one kind to see them.` : ""}${gap}`;
}

const DAYS = "(today|yesterday|this morning|last night|this week|last week|(?:on |last )?(?:mon|tues|wednes|thurs|fri|satur|sun)day)";
const ASKED = new RegExp(`^\\W*(?:(?:hey|hi|so|ok(?:ay)?|impex)[\\s,]+)*what (?:did you|have you|all did you|else did you)(?: (?:actually|even))? (?:do|done|been doing|been up to)(?: for me)?(?: ${DAYS})?(?: for me)?\\s*[?.!]*$`, "i");

/** His whole message is that question: answered without a model. "What did you do?" alone speaks of the last answer and goes to the model. */
export function askedActivity(text: string, now: number): { span: { from: number; to: number }; when: string } | undefined {
  const m = text.length <= 100 ? ASKED.exec(text) : null, when = m?.[1]?.toLowerCase();
  const span = when ? pastSpan(when, now, localZone()) : undefined;
  return span && when ? { span, when } : undefined;
}

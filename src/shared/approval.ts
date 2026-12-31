// The question he gets before IMPEX does something that needs his yes: in a chat, by mail, in the window and on a linked PC.
// It says what would happen in his words, shows everything the call carries, and says why he is asked when that is not plain
// (E-1536, ADR-0379). Before, it was the call as the code has it: IMPEX wants to run email_send (consequential): {"to":…}.
import type { ApprovalRequest } from "../orchestrator.ts";
export { almostAnswers, answersWithMore, confirms, yesOrNo } from "./yes-no.ts";

/**
 * What a yes lets IMPEX do, and the field that is the text itself (shown as a quote). {field} is filled in, and of the wordings
 * between "|" the first whose fields are all there is used; {where} is the computer. A tool that is not here is asked about by its
 * name, with its own description. What a tool does is not taken from that description: it is written for the model.
 */
const DOES: Record<string, readonly [does: string, text?: string]> = {
  email_send: ["send this email to {to} ({at}) | send this email to {to}", "body"],
  email_draft: ["save this email to {to} as a draft", "body"],
  iphone_send_text: ["text {to} from your number", "message"],
  iphone_do: ["do this on your iPhone"],
  notify_michael: ["send you this message", "text"],
  google_calendar_add: ['put "{title}" in your calendar'],
  google_calendar_update: ['change "{about}" in your calendar | change this event in your calendar'],
  reschedule_reminder: ['move "{which}" to another time | remind you again later'],
  google_calendar_delete: ["delete this event from your calendar"],
  schedule_task: ["set this up to run by itself", "objective"],
  cancel_schedule: ["cancel the scheduled task {id}"],
  start_goal: ['work on "{title}" in the background', "objective"],
  cancel_goal: ["stop the background goal {id}"],
  pause_goal: ["pause the background goal {id}"],
  resume_goal: ["go on with the background goal {id}"],
  list_add: ["add {items} to the list {list}"],
  list_done: ["tick off {item} on the list {list}"],
  list_clear: ["clear the list {list}"],
  data_backup: ['put back the backup "{which}" over what IMPEX knows now | back up what IMPEX knows'],
  undo_change: ['take back the change "{about}" | take back what was changed last'],
  owed: ["change what is written down between you and {who} | change what you wrote down about money owed"],
  spending: ["change what you wrote down about your spending", "note"],
  habit: ['change your habit "{name}" | change your habits'],
  time_log: ["change your hours on {project} | change your hours"],
  saved_links: ["change your saved links", "url"],
  flashcards: ['delete the flashcard deck "{deck}" with all its cards | change your flashcards'],
  quiz: ["mark a flashcard of the quiz"],
  journal: ["write or change something in your journal", "text"],
  contact_save: ["save {name} in your contacts"],
  important_dates: ["change the birthdays and yearly days IMPEX keeps"],
  keep_in_touch: ["change whom IMPEX reminds you to stay in touch with"],
  meeting_keep: ['keep the notes of the meeting "{title}" | keep the notes of a meeting'],
  meeting_notes: ['change your meeting notes about "{words}" | change your meeting notes'],
  leave_by: ['set a reminder to leave in time for {about} | set a reminder to leave in time'],
  writing_style: ["change what IMPEX knows about how you write emails"],
  meeting_brief: ["change whether you get a brief before each meeting"],
  obligation_set: ["change your list of bills ({as}: {which}) | change your list of bills ({as})"],
  contact_import: ['add the contacts in {file} to yours | take the last import of contacts away again'],
  contact_export: ["make a file of your contacts"],
  contact_note: ["add this note to {who} in your contacts", "note"],
  contact_link: ["note how {a} and {b} are connected"],
  contact_forget: ["delete the contact {who}"],
  remember: ["keep this in memory", "text"],
  forget: ["delete the note {id} from memory"],
  memory_correct: ["change the note {id} in memory to this", "text"],
  memory_confirm: ["mark the note {id} in memory as right"],
  save_skill: ['keep a way of working as the skill "{name}"'],
  delete_skill: ['delete the skill "{name}"'],
  knowledge_forget: ['remove the note {id} from what I learned'],
  proposal_decide: ["answer the suggestion {id}"],
  rule_set: ["keep this as a standing rule of yours"],
  rule_lift: ["lift your standing rule {rule}"],
  authorize: ["keep this as a standing permission of yours"],
  revoke_authorization: ["take back the standing permission {authorization} | take back a standing permission"],
  alert_mute: ['stop telling you about "{term}"'],
  alert_unmute: ['tell you about "{term}" again'],
  quiet_hours: ["change your quiet hours"],
  notification_preferences: ["change how IMPEX reaches you"],
  settings_change: ["change IMPEX's settings"],
  setup_fix: ["do this setup chore"],
  workflow_manage: ["change your workflows"],
  automation_preset: ["switch on the automation {preset}"],
  email_accounts: ["change your mail accounts"],
  connect_service: ["connect {name}"],
  connection_reconnect: ["connect {id} again"],
  disconnect_service: ["disconnect {name}"],
  observe_remove: ["disconnect {source}"],
  add_model_key: ["switch the free models of {provider} on with this key"],
  refresh_models: ["look up the list of free models again"],
  business_setup: ["set up the business {name}"],
  business_configure: ["change what IMPEX knows about the business {business}"],
  business_review: ["check the leads of {business} and prepare them for your review"],
  business_stop: ["stop all work for the business {business} | stop all work for your businesses"],
  business_spend: ["set money aside from the budget of {business}"],
  run_command: ["run this command {where}", "command"],
  computer_run: ["run this command on IMPEX's own cloud computer", "command"],
  computer_files: ["work with the file {path} on IMPEX's own cloud computer"],
  computer_screen: ["work on the screen of IMPEX's own cloud computer"],
  computer_state: ["delete everything on IMPEX's own cloud computer and start it fresh"],
  shell: ["run this command {where}", "command"],
  server_shell: ["run this command on IMPEX's server", "command"],
  process_start: ["start this {where} and leave it running", "command"],
  process_stop: ["stop the program {id} that IMPEX started"],
  run_checks: ["run a project's own checks {where}"],
  git: ["run this git command {where}", "args"],
  write_file: ["write the file {path}", "content"],
  write_code: ["write the file {path}", "content"],
  edit_code: ["change the file {path}"],
  workspace_edit: ["change the file {path} in this project"],
  read_file: ["read the file {path}"],
  read_code: ["read the file {path}"],
  write_document: ["write the document {path}", "content"],
  make_shortcut: ["make the iPhone shortcut {name}", "steps"],
  create_artifact: ["make the file {name}", "content"],
  edit_pdf: ["work on the PDF {files} | work on this PDF"], edit_photo: ["change the photo {files} | change this photo"], bring_memory: ["keep what another assistant knew about you"], watch_video: ["look at the video {path}"],
  transcribe_audio: ["write down what is said in {path}"],
  compare_documents: ['save the changes marked as "{save_as}" | compare {older} with {newer} | compare two documents'],
  data_table: ["work with the table {file} | work with this table"],
  download_file: ["download {url}"],
  install_repo: ["download and install the GitHub project {repo}"],
  qr_code: ["make a QR code"],
  run_program: ["run this small program in a closed box", "code"], stress_test_models: ["stress test all my own free AI models"],
  generate_image: ["make this picture", "prompt"],
  open_app: ["open {target} {where}"],
  focus_window: ['bring the window "{title}" to the front'],
  clipboard: ["use the clipboard {where}"],
  speak: ["say this out loud {where}", "text"],
  spotify: ["use Spotify {where}"],
  keyboard: ["type this {where}", "text"],
  mouse: ["use the mouse {where}"],
  screen_act: ['use "{name}" on the screen'],
  web_act: ["do this on the web page that is open", "text"],
  pc_do: ["do this on your PC", "task"],
  cloud_do: ["do this on the server", "task"],
  claude_fix: ["let Claude change IMPEX's own code", "task"],
  tell_claude: ["pass this on to Claude", "message"],
  self_check: ["test IMPEX's own changed code"],
  self_undo: ["undo the last change to IMPEX's own code"],
  self_restart: ["restart IMPEX on its changed code"],
  self_restore: ["put IMPEX's own code back to an earlier state"],
  create_tool: ['keep this small program as the new tool "{name}"', "code"],
  run_tool: ['run "{name}", a small program IMPEX wrote'],
  delete_tool: ['delete "{name}", a small program IMPEX wrote'],
  adapter_build: ['build the small program "{name}"', "code"],
  adapter_run: ['run "{name}", a small program IMPEX wrote'],
  adapter_revoke: ['delete "{name}", a small program IMPEX wrote'],
  site_publish: ["put the website {name} online, where anyone with the link can see it"],
  site_unpublish: ["take the website {name} offline"],
  site_image: ["fetch a free photograph for the website"],
  cloudflare_pages_publish: ["put the website {name} online at Cloudflare, where anyone with the link can see it"],
  maintenance_watch: ["change what IMPEX watches and keeps working"],
};

/** What he is told about the question that waits when he opens full access (ADR-0404). */
export const OPENED = { answered: "I took it as your yes.", stays: "My question above still needs your own yes or no." } as const;

const LABELS: Record<string, string> = { cwd: "Folder", timeout_s: "Time limit in seconds", replyto: "Answers the message", args: "With" };
/** What the server puts behind the name of a tool that his PC asks about. */
const ON_PC = " on your PC";
/** Characters of one value that are shown when nobody says otherwise; how many are left is said. */
const SHOWN = 3000;

/** A name of the code in words: "send_note" and "sendNote" are "send note". */
const words = (name: string) => name.replace(/([a-z\d])([A-Z])/g, "$1 $2").replace(/[_\-.\s]+/g, " ").trim().toLowerCase();
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** Without signs that print nothing or turn the reading direction round: they could make a file or an address read as another. */
const visible = (s: string) => s.replace(/\r\n?/g, "\n").replace(/[\u0000-\u0008\u000b-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "");
const oneLine = (s: string) => visible(s).replace(/\s+/g, " ").trim();
const isSecret = (key: string, value: unknown) => typeof value === "string" && (/pass(?:word|phrase|code)|secret|token|credential/i.test(key) || (/key/i.test(key) && /^\S{8,}$/.test(value)));

/** A value in one line: "9, 17", "day Monday, hours 9, 17", "yes". */
function flat(value: unknown, key = ""): string {
  if (isSecret(key, value)) return "(not shown here)";
  if (typeof value === "string") return oneLine(value);
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (value === null || value === undefined) return "none";
  if (Array.isArray(value)) return value.map((v) => flat(v, key)).join(value.some((v) => v !== null && typeof v === "object") ? "; " : ", ");
  if (typeof value === "object") return Object.entries(value).map(([k, v]) => `${words(k)} ${flat(v, k)}`).join(", ");
  return String(value);
}

/** Text exactly as it would go out. Every line of a longer one is marked, so no line of it reads as part of the question. */
function quoted(text: string, most: number): string {
  const whole = visible(text), cut = whole.length > most ? whole.slice(0, most).toWellFormed() : whole;
  const shown = !cut.includes("\n") && cut.length <= 300 ? `"${cut}"` : cut.split("\n").map((line) => `> ${line}`).join("\n");
  return cut === whole ? shown : `${shown}\n(${(whole.length - most).toLocaleString("en-US")} more characters are not shown here)`;
}

function field(key: string, value: unknown, most: number): string {
  const label = LABELS[key.toLowerCase()] ?? capital(words(key));
  const text = typeof value === "string" && !isSecret(key, value) ? visible(value) : flat(value, key);
  return text.includes("\n") || text.length > 300 ? `${label}:\n${quoted(text, most)}` : `${label}: ${text}`;
}

const SAME: Record<string, string> = { has: "have", is: "are", was: "were", does: "do", goes: "go" };
/** A sentence about him, said to him: "Michael wrote" is "you wrote", "the owner's yes" is "your yes". */
export function toYou(text: string): string {
  return text
    .replace(/\bIMPEX wants to set one up on its own\b/g, "I would like to set one up on my own").replace(/\bIts reason:/g, "My reason:")
    .replace(/\b(?:Michael|the owner)['’]s\b/gi, "your")
    .replace(/\b(?:Michael|the owner) (has|is|was|does|goes)\b/gi, (_m, verb: string) => `you ${SAME[verb.toLowerCase()]!}`)
    .replace(/\b(?:Michael|the owner)\b/gi, "you")
    .replace(/(^|[.!?]\s+)(you|your)\b/g, (_m, before: string, w: string) => before + capital(w));
}

/** The first sentence of what a tool says about itself. */
const saysOfItself = (about: string) => { const first = oneLine(about).split(/(?<=[.!?])\s/)[0]!; return toYou(first.length > 200 ? `${first.slice(0, 200).toWellFormed()}…` : first); };

/** What a page calls the things a step presses: its own words, so each is cut and stands in quotes. */
function pressed(controls: readonly string[] = []): string {
  const names = controls.map((name) => { const n = oneLine(name); return n ? `"${n.length > 100 ? `${n.slice(0, 100).toWellFormed()}…` : n}"` : "something without a name"; });
  return names.slice(0, 4).join(", ") + (names.length > 4 ? ` and ${names.length - 4} more` : "");
}
/** A step on a web page, by what the page calls the thing it presses: the number IMPEX gave that says nothing to him (E-1997). */
function step(i: Record<string, unknown>, controls: readonly string[] | undefined): { does: string; used: string[] } | undefined {
  const page = "the web page that is open", it = pressed(controls), own = "IMPEX's own browser";
  const short = (v: unknown) => { const s = flat(v); return s.length > 160 ? `${s.slice(0, 150).toWellFormed()}…` : s; }, whole = (key: string) => (flat(i[key]).length > 160 ? [] : [key]); // a longer one is given whole below
  switch (i.action) {
    case "click": return { does: `click ${it || "something"} on ${page}`, used: [] };
    case "check": return { does: `tick ${it || "a box"} on ${page}`, used: [] };
    case "uncheck": return { does: `take the tick off ${it || "a box"} on ${page}`, used: [] };
    case "type": return { does: `type this on ${page}${i.submit ? ` and press Enter there${it && ` (${it})`}` : ""}`, used: ["submit"] };
    case "press": return { does: `press ${short(i.key ?? "a key")} on ${page}${it && ` (${it})`}`, used: ["key"] };
    case "select": return { does: `choose ${it || `"${short(i.text)}"`} from a list on ${page}`, used: whole("text") };
    case "scroll": return { does: `scroll ${i.text === "up" ? "up" : "down"} on ${page}`, used: ["text"] };
    case "upload": return { does: `give the file ${short(i.path)} to ${page}${it && ` (${it})`}`, used: whole("path") };
    case "new_tab": return { does: i.url ? `open ${short(i.url)} in ${own}` : `open a new tab in ${own}`, used: whole("url") };
    case "switch_tab": return { does: `go to another tab of ${own}`, used: ["tab"] };
    case "close_tab": return { does: `close a tab of ${own}`, used: ["tab"] };
    default: return undefined;
  }
}

/** The question itself, the fields it does not name yet, and the text it is about. */
function put(req: ApprovalRequest, most = SHOWN): { head: string; rest: string[]; text: string } {
  const on = req.tool.endsWith(ON_PC), tool = on ? req.tool.slice(0, -ON_PC.length) : req.tool;
  const given = req.input !== null && typeof req.input === "object" && !Array.isArray(req.input) ? req.input as Record<string, unknown> : undefined, input = given && req.named ? { ...given, ...req.named } : given;
  const known = Object.hasOwn(DOES, tool) ? DOES[tool] : undefined;
  const used = new Set<string>();
  const filled = (wording: string): string | undefined => {
    const taken: string[] = [];
    let whole = true;
    const text = wording.replace(/\{(\w+)\}/g, (_m, key: string) => {
      if (key === "where") return on ? ON_PC.trim() : "on the computer";
      const said = input?.[key] === undefined || isSecret(key, input[key]) ? "" : flat(input[key]);
      if (!said) whole = false;
      if (said.length <= 160) taken.push(key); // a longer one is given whole below
      return said.length <= 160 ? said : `${said.slice(0, 150).toWellFormed()}…`;
    });
    if (!whole) return undefined;
    for (const key of taken) used.add(key);
    return text;
  };
  const onPage = tool === "web_act" && input ? step(input, req.controls) : undefined;
  let does = onPage?.does;
  for (const key of onPage ? ["workspace", "action", "ref", ...onPage.used] : []) used.add(key);
  for (const wording of known?.[0].split(" | ") ?? []) does ??= filled(wording);
  const rest: string[] = [];
  if (!does) {
    // What a connected service says about its own tool is somebody else's text: only the name is shown.
    const [service, ...action] = tool.split("__");
    does = action.length ? `use "${words(action.join(" "))}" in ${words(service!)}` : `use "${words(tool)}"`;
    if (!action.length && req.about) rest.push(`What it does: ${saysOfItself(req.about)}`);
  }
  if (!onPage && req.controls?.length) rest.push(`On the page: ${pressed(req.controls)}`);
  if (on && !does.includes(ON_PC)) does += ON_PC;
  const about = known?.[1], text = about && !used.has(about) && typeof input?.[about] === "string" ? input[about] : undefined;
  for (const [key, v] of Object.entries(input ?? {})) if (v !== undefined && !used.has(key) && !(key === about && text !== undefined)) rest.push(field(key, v, most));
  return { head: `OK to ${does}?`, rest, text: text !== undefined ? quoted(text, most) : input || req.input === undefined ? "" : quoted(flat(req.input), most) };
}

/** Why he is asked, when it is more than that this kind of action always asks. */
function why(reason: string): string {
  if (!reason || /\bis an? \S+ action and needs explicit approval\.$/.test(reason)) return "";
  if (/\buntrusted content\b/.test(reason)) return "I read something from outside for this (a page, a mail or a file), so I ask you first.";
  return toYou(visible(reason));
}

/** The question in one line, for a list and for a notification. */
export const whatFor = (req: ApprovalRequest): string => put(req).head;

export interface Question {
  /** "OK to send this email to bob@x.com?" */
  head: string;
  /** Everything the call carries. */
  details: string;
  /** Why he is asked, when that is not plain. */
  why: string;
  /** What it is for, when he is not in the conversation that asks. */
  context: string;
}
/** `most`: characters of one value that are shown. */
export function questionOf(req: ApprovalRequest, most = SHOWN): Question {
  const { head, rest, text } = put(req, most);
  return { head, details: [...rest, text].filter(Boolean).join("\n"), why: req.against ? `Before I do this: ${toYou(visible(req.against))}` : why(req.reason), context: req.context ? `This is for: ${oneLine(req.context)}` : "" };
}

/** The question as one message. `end`: how he answers. */
export const asText = (q: Question, end = ""): string => [q.head, q.details, q.why, q.context, end].filter(Boolean).join("\n\n");
export const approvalQuestion = (req: ApprovalRequest): string => asText(questionOf(req), req.against ? "Reply yes to do it anyway, or no." : "Reply yes or no.");

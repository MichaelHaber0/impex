// Which files in IMPEX's data folder are read back as its own word (ADR-0408): what Michael said, planned or allowed, whom he
// knows, what waits for him, and what IMPEX set up. While a program IMPEX started may run they stay what IMPEX itself wrote
// (own-files.ts). Every other file the program names there is in LEFT_OUT with its reason; own-state.test.ts reads the source
// and fails on a name that is in neither list, so a new store cannot be forgotten.
import fs from "node:fs";
import path from "node:path";
import type { OwnFile, OwnFolder } from "./own-files.ts";

/** The emergency stop may always be switched on from outside, never off. */
const switchedOn = (now: Buffer): boolean => {
  try { return (JSON.parse(now.toString("utf8")) as { halted?: unknown }).halted === true; } catch { return false; }
};
/** The paid Claude models (ADR-0401) may always be switched off from outside, never on. */
const switchedOff = (now: Buffer): boolean => {
  try { return (JSON.parse(now.toString("utf8")) as { on?: unknown }).on === false; } catch { return false; }
};
/** The same for the businesses' stop: another process may stop more, never less. */
const stopsNoLess = (now: Buffer, was: Buffer | undefined): boolean => {
  type Stops = { global?: unknown; businesses?: Record<string, unknown> };
  try {
    const a = JSON.parse(now.toString("utf8")) as Stops, b = (was ? JSON.parse(was.toString("utf8")) : {}) as Stops;
    return Boolean(a.global) || (!b.global && Object.keys(b.businesses ?? {}).every((id) => Boolean(a.businesses?.[id])));
  } catch { return false; }
};

/** What says what IMPEX may do: also refused by name to every tool that writes (protected.ts). */
export const PERMISSION_STATE: readonly string[] = [
  "authorizations.json", "directives.json", "directives-held.json", "alert-mutes.json", "pc-control.json", "playbook-go-aheads.json",
  "playbook-go-ahead-counts.json", "halt.json", "settings.json", "hooks.json", "task-resume.json", "tasks-open.jsonl", "iphone-shortcuts.json",
  "dive.json", // who may look at his screen, and his wishes for it (ADR-0393)
  "safeword.json", "safeword-local.json", // the fingerprint of his safeword (ADR-0404)
];

export const OWN_STATE: readonly string[] = [
  ...PERMISSION_STATE,
  "schedule.json", "goals.json", "workflows.json", "opportunities.json", "observers.json", "initiative.json", "recovery.json", "followups.json", "rehearsals.json", // what is planned
  "memory.json", "learning.json", "skills.json", "skill-proposals.json", "insights.json", "knowledge.json", "contacts.json", "lists.json", "people.json", "obligations.json", "records.json", "flashcards.json", "meetings.json", "writing-style.json", "places.json", "forgotten-talk.json", "memory-import.json", // what IMPEX knows of him, and what it is not to bring up again
  "photon-queue.json", "telegram-queue.json", "whatsapp-queue.json", "photon-chats.json", "imessage-link.json", "imessage-link-queue.json", "imessage-link-chats.json", "telegram.json", "whatsapp.json", "email.json", // his messages
  "inbox.json", "quiet-held.json", "quiet-hours.json", "email-wish.json", "notify-prefs.json", "push.json", "email-sent.json", // what reaches him, and what was sent
  "connections.json", "connections.device.json", "accounts-health.json", "accounts-waiting.json", "model-keys.json", "vault.json", "vault.json.sealed", "reminders-widget.key", "pc-bridge.key", "pc-bridge.ready", // what IMPEX is connected to
  "account.json", "account.key", // his IMPEX account and this computer's login to it (ADR-0424)
  "paid-claude.json", // the locked key and the switch of the paid Claude models
  "backups/index.json", "restore/ready.json", // which backups are IMPEX's own, and the one that is put back at the next start (ADR-0419)
  "changes.json", // what "undo that" puts back (ADR-0418); the copies beside it are checked against it
  "outside-text.json", "private-files.json", // which files hold text from outside, and which hold something private
  "maintenance/products.json", "adapters/index.json", "tools/index.json", "businesses/stop.json", "businesses/constitution.json",
  "self-heal/last-good.stamp", // the fingerprint that says which copy of IMPEX's source may be put back
];

/** What the owner's computer writes into the server's data folder over ssh (cli/sync.ts, cli/schedules.ts, bridge.ts). */
const FROM_THE_PC = new Set(["schedule.json", "memory.json", "skills.json", "insights.json", "knowledge.json", "contacts.json", "directives.json", "alert-mutes.json", "connections.json", "vault.json", "safeword.json", "pc-bridge.key"]);

/** Files in the data folder a change of which says nothing in his name, or that others write on purpose. */
export const LEFT_OUT: Readonly<Record<string, string>> = {
  "dive-phone.json": "IMPEX's window alone writes it (ADR-0457); put back, a phone that was forgotten could see the screen again",
  "dive.key": "IMPEX's window writes it anew at each start, from its own process (ADR-0393); put back, Dive would refuse its own window",
  "log.jsonl": "record", "usage.jsonl": "record", "tasks.jsonl": "record", "strategy.jsonl": "record", "pc-audit.jsonl": "record", "safeword-audit.jsonl": "record", "notify-history.json": "record",
  "claude-spend.jsonl": "a count that only grows, checked against its second copy and the other computer", "claude-spend.json": "the same",
  "code-scores.json": "measured", "model-limits.json": "measured", "model-stress.json": "measured", "model-rotation.json": "measured", "model-scout.json": "measured", "model-speed.json": "measured",
  "health.json": "last run", "automations.json": "last run", "telegram-offset.json": "last seen", "second-opinion.json": "count of a day", "photon-welcomed.json": "said once",
  "research-cache.json": "text from outside, read as such", "observer-hooks": "text from outside, read as such",
  "voice-replies.json": "how an answer is spoken", "window-look.json": "how the window looks", "account-before": "copies of what a login replaced; nothing reads them back", "pet.json": "shown or not",
  "self-update.json": "written by the helper that restarts IMPEX", "relaunch-last.log": "written by the helper that restarts IMPEX", "impex.lock": "this process's lock",
  "photon-receipts.sqlite": "a database: its waiting rows are checked one by one (photon/receipts.ts)", "business.db": "a database", "engineering.sqlite": "a database",
};

/** .env and hooks.json he also edits in an editor. */
const HIS = new Set(["hooks.json"]);

/** Every file of IMPEX's own state, there or not, as they are now. `linked`: this is the server his computer writes to. `settings`: where his .env lies. */
export function ownStateFiles(selfRoot: string, dataDir: string, linked = false, settings: string[] = [path.join(selfRoot, ".env")]): OwnFile[] {
  const at = (name: string): OwnFile => ({
    file: path.join(dataDir, name), name: `data/${name}`,
    ...(HIS.has(name) ? { his: true } : {}), ...(name === "halt.json" ? { accept: switchedOn } : name === "paid-claude.json" ? { accept: switchedOff } : name === "businesses/stop.json" ? { accept: stopsNoLess } : {}),
  });
  let businesses: string[] = [];
  try { businesses = fs.readdirSync(path.join(dataDir, "businesses"), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => `businesses/${e.name}/profile.json`); } catch { /* none */ }
  return [...settings.map((file) => ({ file, name: ".env", his: true })), ...[...OWN_STATE.filter((n) => !linked || !FROM_THE_PC.has(n)), ...businesses].map(at)];
}

/** His conversations, the scripts IMPEX wrote itself as tools, and the copies its own changes are undone from. */
export function ownStateFolders(dataDir: string): OwnFolder[] {
  return [
    { dir: path.join(dataDir, "sessions"), name: "data/sessions", newest: 60, maxBytes: 24 * 1024 * 1024, foreign: "aside" },
    { dir: path.join(dataDir, "tools"), name: "data/tools", newest: 200, maxBytes: 8 * 1024 * 1024, foreign: "leave", reread: true },
    { dir: path.join(dataDir, "self-backups"), name: "data/self-backups", newest: 400, maxBytes: 16 * 1024 * 1024, foreign: "aside", deep: true, reread: true },
  ];
}

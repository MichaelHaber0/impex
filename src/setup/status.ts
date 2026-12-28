// What works, what is missing and how sure we are (ADR-0103). One report for the status page, the first-run banner
// and `npm run doctor`: pure, built from what the app already knows plus the live checks of doctor.ts. It never holds
// a key, a token or an address; only names, counts and the words a person needs.
//
// States say how we know, not just whether:
//   verified  a real request succeeded (a model answered, or a live check passed just now)
//   assumed   set up, but nothing has proven it works yet
//   fact      a setting IMPEX enforces itself (autonomy, budget); nothing to prove
//   off       not set up, and fine without it
//   missing   not set up, and a real gap
//   broken    set up, and failing
import type { Config } from "../config/index.ts";
import { showUsd } from "../config/paid.ts";
import type { Finding } from "../cli/doctor.ts";
import type { DiveStatus } from "../dive/dive.ts";
import type { Chore } from "./chores.ts";
import type { ClaudeStatus } from "../models/paid/claude.ts";
import type { PrivateRoutesReport } from "../models/private-routes.ts";

export type State = "verified" | "assumed" | "fact" | "off" | "missing" | "broken";

export interface Fix {
  text: string;
  /** Where to get it (a link the page shows). */
  url?: string;
  /** The provider whose key box the page should show. */
  provider?: string;
  /** A command to run in the IMPEX folder. */
  command?: string;
  /** A setup chore IMPEX does itself on one press (POST /v1/status/fix): its id and what the button says. */
  action?: { id: string; label: string };
}

export interface Item {
  id: string;
  group: "Thinking" | "The window" | "Reaching you" | "Voice" | "This computer" | "Safety" | "Storage" | "Housekeeping";
  title: string;
  state: State;
  detail: string;
  /** Needs no action when it is missing. */
  optional: boolean;
  fix?: Fix;
}

export interface StatusReport {
  /** IMPEX can answer a message right now. */
  ready: boolean;
  headline: string;
  /** The single most useful next step, if any. */
  next?: Fix & { why: string };
  counts: Record<State, number>;
  items: Item[];
  /** When the live checks ran; absent when the report is only what is configured. */
  checkedAt?: string;
}

export interface ProviderInfo { id: string; name: string; on: boolean; keyless: boolean; takesKey: boolean; keyUrl: string; free: string; models: string[] }
export interface ModelInfo { provider: string; model: string; state: "ready" | "resting" | "off"; calls: number; reason?: string }

export interface StatusInput {
  config: Pick<Config, "secrets" | "ownerName" | "dailyBudgetUsd" | "paidServices" | "apiPort" | "dataDir" | "telegramChats" | "sms" | "ntfyTopic" | "keyless" | "email">;
  platform: NodeJS.Platform;
  nodeVersion: string;
  providers: ProviderInfo[];
  models: ModelInfo[];
  /** The effective level (the window's setting wins over .env). */
  autonomy: "ask" | "auto" | "full";
  pcControl: boolean;
  /** IMPEX Dive (ADR-0393): what it can do here, and whether the window got its keys. */
  dive?: DiveStatus;
  gmail: boolean;
  voice: { transcribe: boolean; speech: string | null; problem: string | null };
  /** Names of the channels that can reach the owner's phone or desktop (notifier.channels()). */
  channels: string[];
  dataWritable: boolean;
  /** The paid Claude help (ADR-0401), once a key was entered or anything was spent. */
  claude?: ClaudeStatus;
  /** The sync service whose folder holds the data folder (OneDrive, ...), if any: then something is sent somewhere. */
  dataSynced?: string;
  /** Setup chores (src/setup/chores.ts): what IMPEX can tidy itself, and what needs a person. */
  chores?: Chore[];
  /** Results of the live checks (doctor.ts checkServices), by id. */
  probes?: Finding[];
  /** Which model route can take mail, contacts and customer records (E-610, ADR-0221). */
  privateRoutes?: PrivateRoutesReport;
  checkedAt?: string;
}

/** The order in which a free key is suggested: the best free brain for IMPEX first. */
export const KEY_ORDER = ["gemini", "groq", "cerebras", "mistral", "openrouter"];

const href = (keyUrl: string): string => `https://${keyUrl.split(/\s/)[0]!.replace(/^https?:\/\//, "")}`;

export function recommendedProvider(providers: ProviderInfo[]): ProviderInfo | undefined {
  const open = providers.filter((p) => p.takesKey && !p.on);
  return KEY_ORDER.map((id) => open.find((p) => p.id === id)).find(Boolean) ?? open[0];
}

function brain(i: StatusInput): Item {
  const probes = new Map((i.probes ?? []).filter((f) => f.id).map((f) => [f.id!, f]));
  const keyed = i.providers.filter((p) => p.on && !p.keyless);
  const open = i.providers.filter((p) => p.on && p.keyless);
  const rows = (ids: string[]) => i.models.filter((m) => ids.includes(m.provider) && m.state !== "off");
  const proven = (ids: string[]) => ids.some((id) => probes.get(id)?.level === "ok") || rows(ids).some((m) => m.calls > 0);
  const failed = keyed.map((p) => ({ id: p.id, finding: probes.get(p.id) })).filter((f) => f.finding?.level === "fail");
  const suggest = recommendedProvider(i.providers);
  const getKey: Fix | undefined = suggest ? { text: `Get a free ${suggest.name} key (about two minutes) and paste it here. ${suggest.free}.`, url: href(suggest.keyUrl), provider: suggest.id } : undefined;

  if (keyed.length) {
    const ids = keyed.map((p) => p.id);
    const names = keyed.map((p) => p.name).join(", ");
    const n = rows(ids).length;
    if (failed.length === keyed.length) {
      return { id: "brain", group: "Thinking", title: "Thinking: the key was refused or the service is down", state: "broken", optional: false,
        detail: `${failed.map((f) => (f.finding!.title.includes(":") ? `${f.finding!.title}.` : `${f.finding!.title} did not answer.`)).join(" ")} IMPEX still has the open endpoints as a backup.`, fix: { text: "Make a new key at the service and paste it on the Models page; it replaces the old one.", provider: failed[0]!.id } };
    }
    if (proven(ids)) return { id: "brain", group: "Thinking", title: `Thinking: ${names}`, state: "verified", optional: false, detail: `${n} model${n === 1 ? "" : "s"} in rotation. A real request has succeeded.${open.length ? " The open endpoints are the backup." : ""}` };
    return { id: "brain", group: "Thinking", title: `Thinking: ${names}`, state: "assumed", optional: false, detail: `${n} model${n === 1 ? "" : "s"} in rotation. A key is set, but nothing has been asked yet: press "Check now".` };
  }
  if (open.length) {
    const ids = open.map((p) => p.id);
    return { id: "brain", group: "Thinking", title: "Thinking: open endpoints only (no key yet)", state: proven(ids) ? "verified" : "assumed", optional: false,
      detail: "These need no sign-up, but they are slower, can be busy or disappear, and your messages go to those services: do not put private things in until you have a key of your own.", ...(getKey ? { fix: getKey } : {}) };
  }
  return { id: "brain", group: "Thinking", title: "Thinking: nothing to think with", state: "missing", optional: false, detail: "No model is set up and the open endpoints are switched off.", ...(getKey ? { fix: getKey } : {}) };
}

/** Mail, contacts and customer records go only to models that keep them private (S-02): is there one, and what can be added for free? */
function privateData(r: PrivateRoutesReport): Item {
  const [first, ...more] = r.add;
  const routes = r.routes.filter((x) => x.state !== "not-set-up").map((x) => `${x.name}: ${x.detail}`).join(" ");
  const fixBox = r.routes.find((x) => x.keyProvider && (x.state === "not-set-up" || x.state === "off") && x.add);
  if (r.mode === "off") return { id: "private", group: "Thinking", title: "Business data: private routing is off", state: "off", optional: true, detail: r.summary };
  if (r.ready) return { id: "private", group: "Thinking", title: "Business data stays on private models", state: r.live ? "assumed" : "fact", optional: true, detail: `${r.summary} ${routes}`.trim() };
  if (!r.blocked) return { id: "private", group: "Thinking", title: "Business data: only short steps can stay private", state: "assumed", optional: true, detail: `${r.summary} ${routes}`.trim(), ...(first ? { fix: { text: first, ...(fixBox?.url ? { url: fixBox.url } : {}) } } : {}) };
  return { id: "private", group: "Thinking", title: "Business data: no private model can answer", state: "missing", optional: true,
    detail: `${r.summary} ${routes}${more.length ? ` More: ${more.join(" ")}` : ""}`.trim(),
    ...(first ? { fix: { text: first, ...(fixBox?.keyProvider && first === fixBox.add ? { provider: fixBox.keyProvider, ...(fixBox.url ? { url: fixBox.url } : {}) } : {}) } } : {}) };
}

/** Can the user press the keys and talk (ADR-0393)? If not, what is missing. */
function dive(d: DiveStatus, i: StatusInput): Item | undefined {
  if (i.platform !== "win32" && !d.keys) return undefined; // a server has no screen to work on
  const row = { id: "dive", group: "This computer", optional: true } as const;
  const words = (d.keys?.shortcut ?? d.settings.shortcut).replaceAll("Control", "Ctrl").replaceAll("Super", i.platform === "darwin" ? "Command" : "Windows");
  const gemini = i.providers.find((p) => p.id === "gemini");
  const noLive = !d.live && d.settings.mode !== "private", mac = i.platform === "darwin", noHands = !d.hands && (mac || i.platform === "win32");
  const lacks = [
    noLive ? "Live, where it sees and hears you, needs a free Gemini key; Private works without one, but slower and without pictures." : "",
    noHands ? "It can look and explain, but not click or type: computer control is off (IMPEX_PC_CONTROL=on in the file called .env, then restart IMPEX)." : "",
  ].filter(Boolean);
  const fix: { fix?: Fix } = noLive && gemini ? { fix: { text: "Get a free Gemini key and paste it here. Leave billing off at Google, then it stays free.", url: href(gemini.keyUrl), provider: gemini.id } } : {};
  if (d.keys && !d.keys.ok) return { ...row, title: `Dive: another program uses ${words}`, state: "broken", ...fix,
    detail: [`Those keys do not open it now. ${mac ? "Click the IMPEX icon in the menu bar" : "Right-click the IMPEX icon by the clock"}, choose Open Dive, and set other keys in its settings; or close the other program, and IMPEX takes the keys by itself.`, ...lacks].join(" ") };
  if (!d.keys) return { ...row, title: "Dive waits for the IMPEX window", state: "off", detail: [`No IMPEX desktop window has reported in the last minutes. Open it once; it can stay ${mac ? "in the menu bar" : "by the clock"}.`, ...lacks].join(" "), ...fix };
  if (lacks.length) return { ...row, title: `Dive opens with ${words}, but something is missing`, state: "missing", detail: lacks.join(" "), ...fix };
  return { ...row, title: `Dive is ready: press ${words}`, state: "assumed", detail: `${d.settings.mode ? `It is set to ${d.settings.mode === "live" ? "Live" : "Private"}.` : "The first time it asks who may see your screen."} The first real talk proves it.` };
}

export function buildStatus(i: StatusInput): StatusReport {
  const probes = new Map((i.probes ?? []).filter((f) => f.id).map((f) => [f.id!, f]));
  const items: Item[] = [brain(i), ...(i.privateRoutes ? [privateData(i.privateRoutes)] : [])];

  const nodeOk = Number(i.nodeVersion.split(".")[0]) >= 24;
  items.push({ id: "window", group: "The window", title: "The chat window", state: i.config.secrets.apiToken ? "verified" : "broken", optional: false,
    detail: i.config.secrets.apiToken ? `You are looking at it: it answers on this computer at port ${i.config.apiPort}. Node.js ${i.nodeVersion}${nodeOk ? "" : " is too old: IMPEX needs 24 or newer"}.` : "It has no sign-in code yet.",
    ...(i.config.secrets.apiToken ? {} : { fix: { text: "Run once in the IMPEX folder.", command: "npm run setup" } }) });

  const phone = i.channels.filter((c) => c !== "desktop" && c !== "inbox");
  const telegramLocked = Boolean(i.config.secrets.telegramToken) && i.config.telegramChats.length === 0;
  items.push(telegramLocked
    ? { id: "reach", group: "Reaching you", title: "Telegram is connected, but nobody is allowed to talk to it yet", state: "missing", optional: false,
      detail: "IMPEX no longer assumes whose phone it is. Until you say, the bot only tells each sender their own chat id and does nothing else.",
      fix: { text: "Send your bot any message: it replies with your chat id. Then add the line IMPEX_TELEGRAM_CHAT_IDS=<that number> to the file called .env and restart IMPEX." } }
    : phone.length
    ? { id: "reach", group: "Reaching you", title: `IMPEX can message you on: ${phone.join(", ")}`, state: (probes.get("telegram")?.level === "ok" || probes.get("sms")?.level === "ok") ? "verified" : probes.get("telegram")?.level === "fail" ? "broken" : "assumed", optional: true, detail: probes.get("telegram")?.level === "fail" ? "Telegram refused the bot token: make a new one with @BotFather." : "When it finishes something while the window is closed, it tells you there." }
    : { id: "reach", group: "Reaching you", title: "IMPEX cannot message your phone yet", state: "off", optional: true, detail: "Its own messages reach the chat window and, on Windows, a desktop notification. Fine to skip.", fix: { text: "Telegram is the quickest way to add the phone: make a bot with @BotFather (a minute), then tell IMPEX in the chat \"set up Telegram\".", url: "https://t.me/BotFather" } });
  items.push(i.gmail
    ? { id: "email", group: "Reaching you", title: "Gmail is connected", state: "assumed", optional: true, detail: "Checked when IMPEX starts; the first real mail it reads or drafts proves it." }
    : { id: "email", group: "Reaching you", title: "Email is not connected", state: "off", optional: true, detail: "IMPEX works without it. Add it when you want it to read and draft your mail.", fix: { text: "Tell IMPEX in the chat: \"connect my Gmail\" and it walks you through it.", command: "npm run gmail:auth" } });

  items.push(i.voice.transcribe || i.voice.speech
    ? { id: "voice", group: "Voice", title: "Voice", state: i.voice.problem ? "broken" : i.voice.transcribe ? "assumed" : "fact", optional: true,
      detail: `${i.voice.transcribe ? "Speech-to-text is on. " : "Speech-to-text needs a free Groq key. "}${i.voice.speech ? `It speaks with: ${i.voice.speech}.` : ""}${i.voice.problem ? ` Problem: ${i.voice.problem}` : ""}`.trim() }
    : { id: "voice", group: "Voice", title: "Voice is off", state: "off", optional: true, detail: "Typing works everywhere. A free Groq key turns on speech-to-text." });

  if (i.platform === "darwin" && i.pcControl) items.push({ id: "pc", group: "This computer", title: "IMPEX works on this Mac", state: "fact", optional: true, detail: "It runs commands, reads and writes files, opens apps and browses. IMPEX Dive clicks and types in other apps; for that macOS asks you once to switch on IMPEX under Accessibility and Screen Recording. It follows the autonomy level below." });
  else if (i.platform !== "win32") items.push({ id: "pc", group: "This computer", title: "Computer control is for Windows", state: "off", optional: true, detail: "IMPEX still reads files, runs commands and browses here; clicking and typing in other apps is Windows-only." });
  else items.push(i.pcControl
    ? { id: "pc", group: "This computer", title: "Computer control is on", state: "fact", optional: true, detail: "IMPEX can run commands, open apps, read and operate windows. It follows the autonomy level below." }
    : { id: "pc", group: "This computer", title: "Computer control is off", state: "off", optional: true, detail: "Switch it on when you want IMPEX to work in your apps.", fix: { text: "Add the line IMPEX_PC_CONTROL=on to the file called .env, then restart IMPEX.", command: "npm run setup:desktop" } });

  const d = i.dive && dive(i.dive, i);
  if (d) items.push(d);

  const levels = { ask: "asks before anything that sends, deletes, pays or changes something outside", auto: "acts without asking, and asks again once a task has read outside text (web, email) that could be trying to steer it", full: "does not ask; the few dangerous actions your own words did not ask for are still refused" } as const;
  items.push({ id: "autonomy", group: "Safety", title: `Autonomy: ${i.autonomy}`, state: "fact", optional: true, detail: `IMPEX ${levels[i.autonomy]}. ${i.config.ownerName ? "Change it under Settings." : i.autonomy === "full" ? "The chat window keeps this level on purpose each time it opens." : "Set with IMPEX_AUTONOMY in the .env file; the chat window raises it to full access each time it opens."}` });
  const paid = i.config.dailyBudgetUsd > 0;
  const c = i.claude;
  items.push({ id: "budget", group: "Safety", title: `${paid ? `Spending limit: $${i.config.dailyBudgetUsd} a day` : "Spending limit: $0"}${c ? ", apart from Claude" : ""}`, state: "fact", optional: true,
    // Services billed per use run only when named, whatever the budget (E-89).
    detail: `${paid ? "Paid models may be used up to that amount a day." : `${c ? "Apart from Claude (below), no" : "No"} paid model ${i.config.paidServices.length ? "" : "or service "}is used.`} ${i.config.paidServices.length ? `Allowed by you, per use: ${i.config.paidServices.join(", ")}.` : "Services that bill per use stay off."}` });
  if (c) {
    const { spent } = c;
    items.push({ id: "claude", group: "Safety", optional: true, state: c.state === "on" ? "fact" : c.state === "blocked" ? "broken" : c.state === "none" || c.state === "off" ? "off" : "assumed",
      title: c.counted ? `Claude Opus 5.6 and Sonnet 5.6: ${showUsd(spent.totalUsd)} spent of at most ${showUsd(spent.limitUsd)}, ever` : "Claude Opus 5.6 and Sonnet 5.6: stopped",
      detail: [c.note ?? (c.state === "none" ? "No key is entered, so they are not used." : "IMPEX asks them only when coding went wrong with the free models, for a very hard task, or when you name one."),
        c.organization ? `Billed to your organization ${c.organization}.` : "",
        c.counted ? `Today ${showUsd(spent.todayUsd)} of ${showUsd(spent.dayLimitUsd)} on this computer.` : "",
        "The switch is on the Models page."].filter(Boolean).join(" ") });
  }

  items.push(i.dataWritable
    ? { id: "data", group: "Storage", title: "Memory and settings are saved on this computer", state: "fact", optional: true, detail: i.dataSynced ? `In ${i.config.dataDir}, which ${i.dataSynced} also uploads to the cloud (see Housekeeping below).` : `In ${i.config.dataDir}. Nothing is sent anywhere to keep it.` }
    : { id: "data", group: "Storage", title: "IMPEX cannot save anything", state: "broken", optional: false, detail: "The data folder cannot be written, so memory, keys and settings would be lost.", fix: { text: "Move the IMPEX folder somewhere you can write (for example your Documents folder), or fix its permissions." } });

  const CHORE_STATE = { warn: "missing", fail: "broken", info: "assumed" } as const;
  (i.chores ?? []).forEach((c, n) => items.push({
    id: `chore-${c.id}-${n}`, group: "Housekeeping", title: c.title, state: CHORE_STATE[c.level], optional: true, detail: c.detail,
    ...(c.action ? { fix: { text: "", action: { id: c.id, label: c.action } } } : {}),
  }));

  const counts: Record<State, number> = { verified: 0, assumed: 0, fact: 0, off: 0, missing: 0, broken: 0 };
  for (const it of items) counts[it.state] += 1;

  const b = items[0]!;
  const ready = (b.state === "verified" || b.state === "assumed") && i.dataWritable && Boolean(i.config.secrets.apiToken);
  const blocker = items.find((it) => it.fix && !it.optional && it.state !== "verified" && it.state !== "assumed" && it.state !== "fact")
    ?? (b.fix ? b : undefined);
  const headline = !ready ? "IMPEX is not ready yet."
    : b.fix ? "IMPEX works, on open endpoints. One free key makes it reliable."
    : b.state === "assumed" ? "IMPEX is ready. Nothing has been asked yet, so press Check now to prove it."
    : "IMPEX is ready.";
  return {
    ready, headline, counts, items,
    ...(blocker?.fix ? { next: { ...blocker.fix, why: blocker.title } } : {}),
    ...(i.checkedAt ? { checkedAt: i.checkedAt } : {}),
  };
}

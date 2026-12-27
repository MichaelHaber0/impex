// The two paid Claude models as one thing (ADR-0401): the key and its switch (`key.ts`), the count (`spend.ts`), the gate
// every request passes (`gate.ts`) and the lane the task loop asks (`lane.ts`), put together once for this machine; what
// Michael sees of it; and what the PC and the server hand each other. Nothing here can raise a limit.
import fs from "node:fs";
import path from "node:path";
import { CLAUDE_HELPERS, microToUsd, showUsd, type ClaudeHelper, type SpendRole } from "../../config/paid.ts";
import type { Logger } from "../../shared/logger.ts";
import type { UsageTracker } from "../usage.ts";
import { createGate, type GateAlarm, type KeyCheck } from "./gate.ts";
import { createKeyStore, isClaudeKey, isOrganizationId, pasted } from "./key.ts";
import type { KeyLock } from "./lock.ts";
import { createLane, type LaneClosed, type LaneProblem, type PaidLane } from "./lane.ts";
import { createSpend } from "./spend.ts";

/** The files in a machine's data folder. `mark`: the highest the count ever was. `*.peer.*`: what the PC left there for the server, which cannot fetch it. */
export const CLAUDE_FILES = { spend: "claude-spend.jsonl", mark: "claude-spend.json", key: "paid-claude.json", spendInbox: "claude-spend.peer.jsonl", keyInbox: "paid-claude.peer.json" } as const;

export interface ClaudeStatus {
  /** "waiting": the two machines have not compared their counts since this one started. "resting": on, but not used just now (`note`). "blocked": the count cannot be read. */
  state: "none" | "off" | "on" | "waiting" | "resting" | "blocked";
  /** In plain words, why it is not used. */
  note?: string;
  organization?: string;
  models: Array<{ id: string; name: string; usable: boolean; usd: number }>;
  /** False: the count cannot be read, and the amounts say nothing. */
  counted: boolean;
  spent: { totalUsd: number; limitUsd: number; hereUsd: number; hereLimitUsd: number; otherUsd: number; todayUsd: number; dayLimitUsd: number; taskLimitUsd: number; openUsd: number; calls: number };
}

export type ClaudeAnswer = { ok: true } | { ok: false; error: string };

export interface PaidClaude {
  lane: PaidLane;
  /** Never holds the key. */
  status(): ClaudeStatus;
  /** One line for the reports; undefined when there is no key and nothing was ever spent. */
  line(): string | undefined;
  /** He entered a key and the ID of the organization it is to bill: checked free of charge, kept only when they match. */
  enter(key: string, organization: string): Promise<ClaudeAnswer>;
  turnOn(): Promise<ClaudeAnswer>;
  turnOff(): void;
  remove(): void;
  /** The PC read these files on the server ("" for one that is not there): take them in, and say what to leave there. */
  meet(there: { spend: string; key: string }): { spend: string; key: string };
  /** The server's side of it: take in what the PC left. */
  refresh(): void;
  /** Called after a change made on this machine. */
  onChange(fn: () => void): void;
}

export interface PaidClaudeOptions {
  dataDir: string;
  /** "pc": this machine reaches a server and does the exchange. "server": the other one, or the only one. */
  role: SpendRole;
  /** There is another machine whose count belongs to the total, and a way to it is set up here. */
  linked: boolean;
  /** A folder outside the data folder that keeps a second copy of the count. */
  copyDir?: string;
  /** How the key is locked in this machine's file, and on its way to the other one when that is another way. */
  lock: KeyLock;
  link?: KeyLock;
  usage: Pick<UsageTracker, "record">;
  logger: Logger;
  now?: () => number;
  fetch?: typeof globalThis.fetch;
  /** Reaches Michael. */
  tell: (text: string) => void;
  /** What one task may spend on one model (IMPEX_TASK_BUDGET_USD). */
  taskUsd: number;
}

const HELPERS = Object.entries(CLAUDE_HELPERS) as Array<[ClaudeHelper, (typeof CLAUDE_HELPERS)[ClaudeHelper]]>;
const BOTH = HELPERS.map(([, h]) => h.name.replace("Claude ", "")).reverse().join(" and "); // "Opus 5.6 and Sonnet 5.6"
const GO_ON = "I go on with the free models.";

const OFF: Record<GateAlarm, string> = {
  organization: "the key answered for another organization than the one you confirmed",
  cost: "a call cost more than the most I had reckoned with, so my price list no longer fits",
  key: "Claude refused the key: it was deleted, replaced or has expired",
};
const ALARM: Record<GateAlarm, string> = {
  organization: `I switched ${BOTH} off: ${OFF.organization}. Nothing more is spent. ${GO_ON} Look at the Models page.`,
  cost: `I switched ${BOTH} off: ${OFF.cost}. The call is counted at what it really cost. Nothing more is spent. ${GO_ON}`,
  key: `${BOTH} are off: ${OFF.key}. ${GO_ON} To use them again, enter a new key on the Models page.`,
};
/** `limit`: what may ever be spent on this computer. */
const PROBLEM: Record<LaneProblem, (limit: number) => string> = {
  credit: () => `The Claude credit of your organization is used up, so ${BOTH} rest. ${GO_ON} To have them help again, buy credit at platform.claude.com/spending/billing (a small amount, with auto-reload off).`,
  "console-limit": () => `The spending limit you set for your organization at Claude is reached, so ${BOTH} rest. ${GO_ON} You find it at platform.claude.com/spending/spend-limits.`,
  lifetime: (limit) => `What ${BOTH} may ever cost on this computer (${showUsd(limit)}) is used up. They stay off here for good, so that it never comes to $100. ${GO_ON}`,
  count: () => `I cannot read my count of what ${BOTH} have cost so far, so I don't use them until I can. ${GO_ON}`,
  locked: () => `I cannot open the key of your organization on this computer, so ${BOTH} rest here. ${GO_ON} I try again every hour. If this message comes again, enter it again on the Models page.`,
};
/** Why nothing is asked just now, for the Models page. */
const REST: Record<Exclude<LaneClosed, "off" | "task" | "declined">, string> = {
  credit: "The credit of the organization is used up. I ask again every few hours.",
  "console-limit": "The spending limit set for the organization at Claude is reached. I ask again once a day.",
  lifetime: "What may ever be spent on this computer is used up.",
  count: "The count of what was spent could not be read a moment ago.",
  locked: "This computer cannot open the key it keeps for you. I try again every hour; you can also enter it again.",
  day: "Today's limit on this computer is used up. It goes on tomorrow.",
  peer: "What was spent here has to reach your other computer first. That happens by itself while IMPEX runs on both.",
  busy: "Claude is busy or could not be reached a moment ago.",
  model: "The key cannot use either model right now. I ask again tomorrow.",
};

/** What it waits for after a start, when two machines share one count. */
const WAIT = {
  pc: "After every start I first compare with your server what was spent. That takes a minute while the server can be reached.",
  server: "After every start I first have to hear from IMPEX on your PC what was spent. That comes within a quarter of an hour while your PC is on.",
  nowhere: "This computer shares one count with your other one, but no link to it is set up here. Nothing is spent until the two have compared again.",
};

const failure = (error: string): ClaudeAnswer => ({ ok: false, error });
const uncheckable = (why: Extract<KeyCheck, { ok: false }>["why"]): string => ({
  key: "Claude refused this key. Copy it again, or make a new one at platform.claude.com/keys/api-keys.",
  workspace: "This key is made for the whole organization, and Claude then wants a workspace named with every call. Make a key whose scope is one workspace.",
  offline: "Claude could not be reached to check the key, so nothing was changed. Try again in a minute.",
  unknown: "Claude's answer did not say which organization the key belongs to, so I don't use it.",
})[why];

export function createPaidClaude(o: PaidClaudeOptions): PaidClaude {
  const file = (name: string) => path.join(o.dataDir, name);
  const inboxes = o.role === "server";
  const keys = createKeyStore({ file: file(CLAUDE_FILES.key), lock: o.lock, ...(o.link ? { link: o.link } : {}), ...(inboxes ? { inbox: file(CLAUDE_FILES.keyInbox) } : {}), ...(o.now ? { now: o.now } : {}) });
  const spend = createSpend({
    file: file(CLAUDE_FILES.spend), mark: file(CLAUDE_FILES.mark), role: o.role, needsPeer: () => o.linked, ...(inboxes ? { inbox: file(CLAUDE_FILES.spendInbox) } : {}),
    ...(o.copyDir ? { copy: path.join(o.copyDir, CLAUDE_FILES.spend) } : {}), ...(o.now ? { now: o.now } : {}),
  });
  const listeners: Array<() => void> = [];
  const changed = () => { for (const fn of listeners) fn(); };
  const gate = createGate({
    account: keys.account, spend, ...(o.fetch ? { fetch: o.fetch } : {}), ...(o.now ? { now: o.now } : {}),
    onAlarm: (why) => {
      if (!keys.get()?.on) return; // two calls were out at once
      try { keys.stop(why); } catch { /* it holds in this program; the next start asks whose key it is again */ }
      o.logger.warn("paid_claude_off", { why });
      o.tell(ALARM[why]);
      changed();
    },
  });
  const lane = createLane({
    ready: keys.ready, gate, usage: o.usage, logger: o.logger, ...(o.now ? { now: o.now } : {}),
    onProblem: (p) => { if (keys.tellNow(p)) o.tell(PROBLEM[p](microToUsd(spend.state().share))); },
  });

  /** Whose key is this? The answer only when it is the organization he named and the key can be used. */
  const check = async (key: string, organization: string): Promise<{ organization: string; models: Record<ClaudeHelper, boolean> } | string> => {
    const said = await gate.whose(key);
    if (!said.ok) return uncheckable(said.why);
    if (said.organization.toLowerCase() !== organization.toLowerCase()) {
      return `This key belongs to another organization (${said.organization}) than the one you named (${organization}), so I don't use it. Choose the right organization in the Claude Console, then copy its Organization ID and a key you make there.`;
    }
    if (!said.models.sonnet && !said.models.opus) return `This key can use neither ${HELPERS.map(([, h]) => h.name).join(" nor ")}.`;
    return said;
  };

  const status = (): ClaudeStatus => {
    const r = keys.get();
    const has = Boolean(r?.key);
    const s = has || fs.existsSync(file(CLAUDE_FILES.spend)) ? spend.state() : undefined;
    const dollars = (n: number | undefined) => microToUsd(n ?? 0);
    const caps = s?.caps ?? spend.caps;
    const shut = r?.on ? HELPERS.map(([h]) => lane.closed(h, "")) : [];
    const why = shut.every(Boolean) ? shut[0] : undefined;
    const [state, note]: [ClaudeStatus["state"], string?] = !has ? ["none"]
      : !r!.on ? ["off", r!.off && r!.off !== "owner" ? `Switched off by itself: ${OFF[r!.off]}.` : "You switched it off."]
        : !s!.ok ? ["blocked", s!.problem]
          : s!.waiting ? ["waiting", WAIT[o.linked ? o.role : "nowhere"]]
            : why ? ["resting", REST[why as keyof typeof REST] ?? ""] : ["on"];
    return {
      state, ...(note ? { note } : {}), ...(r?.organization ? { organization: r.organization } : {}),
      models: HELPERS.map(([h, m]) => ({ id: m.id, name: m.name, usable: r?.models?.[h] ?? false, usd: dollars(s?.byModel[m.id]) })),
      counted: s?.ok ?? true,
      spent: {
        totalUsd: dollars(s?.total), limitUsd: dollars(caps.total), hereUsd: dollars(s?.mine), hereLimitUsd: dollars(s?.share ?? (o.linked ? caps.share[o.role] : caps.alone)), otherUsd: dollars(s?.other),
        todayUsd: dollars(s?.today), dayLimitUsd: dollars(caps.day), taskLimitUsd: o.taskUsd, openUsd: dollars(s?.open), calls: s?.calls ?? 0,
      },
    };
  };

  /** Written down, switched on and told to the other machine; or nothing of it, in words. */
  const kept = (save: () => void): ClaudeAnswer => {
    try {
      save();
    } catch (e) {
      return failure(`IMPEX could not save this on the computer (${o.logger.redact(e instanceof Error ? e.message : String(e)).slice(0, 160)}), so nothing was switched on.`);
    }
    lane.wake();
    changed();
    return { ok: true };
  };

  return {
    lane,
    status,

    line() {
      const s = status();
      if (s.state === "none" && !s.spent.totalUsd && s.counted) return undefined;
      const how = { none: "no key", off: "off", on: "on", waiting: "waiting for the other computer", resting: "resting", blocked: "stopped" }[s.state];
      return s.counted ? `Claude (paid, ${how}): ${showUsd(s.spent.todayUsd)} today of ${showUsd(s.spent.dayLimitUsd)}, ${showUsd(s.spent.totalUsd)} of ${showUsd(s.spent.limitUsd)} in all.` : `Claude (paid, ${how}): the count of what it cost cannot be read, so nothing is spent.`;
    },

    async enter(first, second) {
      let [key, organization] = [pasted(first), pasted(second)];
      if (isOrganizationId(key) && isClaudeKey(organization)) [key, organization] = [organization, key]; // the boxes were swapped
      if (/^sk-ant-(?:oat|ort|sid)/.test(key)) return failure("This is a personal sign-in to Claude, not an API key, and I must not use it. Make an API key in your organization at platform.claude.com/keys/api-keys.");
      if (/^sk-ant-admin/.test(key)) return failure("This is an admin key, which can change your organization. I only need an API key: platform.claude.com/keys/api-keys.");
      if (/^sk-ant-.*(?:\.\.\.|…|\*\*)/.test(key)) return failure("This is only the short form of the key that the Console shows in its list. The whole key is shown once, when you make it: make a new one at platform.claude.com/keys/api-keys and copy it there.");
      if (!isClaudeKey(key)) return failure("That is not a whole Claude API key: one starts with sk-ant- and is much longer. You make it at platform.claude.com/keys/api-keys.");
      if (!isOrganizationId(organization)) return failure("The Organization ID is missing or not whole. You find it at platform.claude.com/settings/organization; it looks like 12345678-1234-1234-1234-123456789012.");
      const said = await check(key, organization);
      if (typeof said === "string") return failure(said);
      const done = kept(() => {
        spend.begin(); // only here: a count that is lost does not begin again with a press of the switch
        keys.enter({ key, organization: said.organization, models: said.models });
      });
      if (done.ok) o.logger.info("paid_claude_key_entered", { sonnet: said.models.sonnet, opus: said.models.opus });
      return done;
    },

    async turnOn() {
      const r = keys.get();
      if (!r?.key || !r.organization) return failure("There is no key yet. Enter one first.");
      const key = keys.key();
      if (!key) return failure("This computer cannot open the key it keeps for you. Enter it again.");
      const said = await check(key, r.organization);
      if (typeof said === "string") return failure(said);
      const done = kept(() => keys.enter({ key, organization: said.organization, models: said.models }));
      if (done.ok) o.logger.info("paid_claude_on", {});
      return done;
    },

    turnOff() {
      if (!keys.get()?.on) return;
      keys.stop("owner");
      o.logger.info("paid_claude_off", { why: "owner" });
      changed();
    },

    remove() {
      if (!keys.get()?.key) return;
      keys.remove();
      o.logger.info("paid_claude_key_removed", {});
      changed();
    },

    meet(there) {
      spend.merge(there.spend);
      keys.merge(there.key);
      try { spend.met(there.spend); } catch { /* there is no count here yet: it begins with the key */ }
      return { spend: spend.export(there.spend), key: keys.export(there.key) };
    },

    refresh() {
      if (fs.existsSync(file(CLAUDE_FILES.keyInbox))) keys.get();
      if (fs.existsSync(file(CLAUDE_FILES.spendInbox))) spend.state();
    },

    onChange: (fn) => void listeners.push(fn),
  };
}

// Owner control of Michael's PC from his phone (ADR-0181). The server's IMPEX can hand a job to his PC through the
// bridge (ADR-0057, `pc_do`). This is the part that makes that safe to leave on:
//   - one switch (on / paused / off) kept on disk, that only commands typed in his own chat can change (never a tool,
//     never the model: a page or a mail cannot switch it back on), and that stops a job already running on the PC;
//   - the consent behind it, recorded once with its basis and date;
//   - an audit log of what ran (tools, counts, times, outcome), never the words of a job or of its result.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { jsonFile, objectOf } from "./shared/json-store.ts";
import { SCOPES, SCOPE_HELP, type Scope } from "./pc-scopes.ts";

const State = z.object({
  enabled: z.boolean().default(true),
  /** When he allowed it and on what basis (his own words, or the command he typed). */
  consent: z.object({ at: z.string(), basis: z.string() }).optional(),
  changedAt: z.string().optional(),
  changedBy: z.string().optional(),
  /** The one-time message about computer control was sent to him. */
  noticeSentAt: z.string().optional(),
  /**
   * What a job may touch (ADR-0254). A scope with no entry is on, as computer control always was; an entry says he turned it
   * off, or allowed it only until a time (after which it is off again).
   */
  scopes: z.record(z.string(), z.object({ on: z.boolean(), until: z.string().optional() }).strip()).default({}),
}).strip();
export type PcControlState = z.infer<typeof State>;

export interface PcAuditEntry {
  at: string;
  event: "job" | "refused" | "control";
  /** job: how it ended. refused: why nothing ran. control: what he switched. */
  outcome: string;
  steps?: number;
  failed?: number;
  tools?: string[];
  ms?: number;
  /** The job's length and a short fingerprint, so entries can be matched with what he remembers; never its words. */
  taskChars?: number;
  taskHash?: string;
  approvals?: { asked: number; approved: number };
  files?: number;
  /** The scopes the job was allowed (names only), when it was not all of them. */
  scopes?: string[];
}

export interface PcControl {
  state(): PcControlState;
  /** Why a job may not run now (switched off, or every scope off), or undefined when it may. */
  gate(): string | undefined;
  /** The scopes a job may use right now (ADR-0254). */
  activeScopes(): Scope[];
  enable(by: string): string;
  disable(by: string): string;
  /** A running PC job: switching off or pausing calls `stop` for it. Returns the way to unregister. */
  register(stop: () => void): () => void;
  running(): number;
  audit(entry: Omit<PcAuditEntry, "at">): void;
  recent(count?: number): PcAuditEntry[];
  /** The one-time notice that this is on and how to cut it, once, or undefined when it was already sent. */
  takeNotice(): string | undefined;
  /** A command from his own chat, answered without a model, or undefined when the text is not one. */
  command(text: string): string | Promise<string> | undefined;
}

export const CONSENT_BASIS = "Michael's written authorization on 2026-12-10 (project thread: \"Allow IMPEX to use my computer from iMessages\")";
const MAX_AUDIT_BYTES = 512 * 1024;

export const fingerprint = (task: string): string => createHash("sha256").update(task).digest("hex").slice(0, 10);

export function createPcControl(o: { dataDir: string; now?: () => number; warn?: (detail: string) => void; /** Is the PC answering through the bridge? */ reachable?: () => Promise<boolean | undefined> }): PcControl {
  const now = o.now ?? Date.now;
  const stateFile = jsonFile<PcControlState>(path.join(o.dataDir, "pc-control.json"), {
    parse: (data) => State.parse(objectOf(data)),
    empty: () => State.parse({}),
    indent: 2,
    holds: "computer-control settings",
    ...(o.warn ? { warn: o.warn } : {}),
    now,
  });
  const auditFile = path.join(o.dataDir, "pc-audit.jsonl");
  const stops = new Set<() => void>();
  let cache: PcControlState | undefined;

  const load = (): PcControlState => {
    if (cache) return cache;
    let s = stateFile.read();
    // Never written yet: it starts on, on the basis of his written authorization, and that is kept from now on.
    if (!s.consent) {
      s = { ...s, consent: { at: new Date(now()).toISOString(), basis: CONSENT_BASIS } };
      try { stateFile.write(s); } catch (e) { o.warn?.(`pc-control.json could not be written (${e instanceof Error ? e.message : String(e)})`); }
    }
    return (cache = s);
  };
  const save = (s: PcControlState) => { cache = s; stateFile.write(s); };
  const stopAll = () => { for (const stop of [...stops]) { try { stop(); } catch { /* the job ends anyway */ } } };

  const audit: PcControl["audit"] = (entry) => {
    try {
      fs.mkdirSync(o.dataDir, { recursive: true });
      try {
        if (fs.statSync(auditFile).size > MAX_AUDIT_BYTES) {
          const keep = fs.readFileSync(auditFile, "utf8").split("\n").filter(Boolean).slice(-500);
          fs.writeFileSync(auditFile, keep.join("\n") + "\n");
        }
      } catch { /* no file yet */ }
      fs.appendFileSync(auditFile, JSON.stringify({ at: new Date(now()).toISOString(), ...entry }) + "\n", { mode: 0o600 });
    } catch (e) { o.warn?.(`pc-audit.jsonl could not be written (${e instanceof Error ? e.message : String(e)})`); }
  };
  const recent = (count = 10): PcAuditEntry[] => {
    try {
      return fs.readFileSync(auditFile, "utf8").split("\n").filter(Boolean).slice(-count).flatMap((l) => { try { return [JSON.parse(l) as PcAuditEntry]; } catch { return []; } });
    } catch { return []; }
  };

  const gate = (): string | undefined => {
    const s = load();
    if (!s.enabled) return "Computer control from the phone is switched off (Michael said disconnect). Nothing was done on the PC. Tell him it is off; only he can switch it on again, by saying \"turn on computer control\" himself.";
    if (!activeScopes().length) return "Every part of computer control is switched off (files, apps, input, screen, commands, browser, phone). Nothing was done on the PC. Tell him; he allows one from his own chat, e.g. \"allow pc files\", or all with \"turn on computer control\".";
    return undefined;
  };
  const activeScopes = (): Scope[] => {
    const s = load();
    const t = now();
    return SCOPES.filter((sc) => {
      const e = s.scopes[sc];
      return !e || (e.on && (!e.until || Date.parse(e.until) > t));
    });
  };
  const setScope = (scope: Scope, patch: { on: boolean; until?: string }, by: string, what: string): void => {
    const s = load();
    const scopes = { ...s.scopes };
    if (patch.on && !patch.until) delete scopes[scope]; // on for good is the default: no entry
    else scopes[scope] = patch;
    save({ ...s, scopes, changedAt: new Date(now()).toISOString(), changedBy: by });
    audit({ event: "control", outcome: what });
  };
  const scopeLine = (): string => {
    const s = load();
    const t = now();
    return SCOPES.map((sc) => {
      const e = s.scopes[sc];
      const on = !e || (e.on && (!e.until || Date.parse(e.until) > t));
      return `- ${sc}: ${on ? "allowed" : "off"}${e?.on && e.until && Date.parse(e.until) > t ? ` until ${e.until.slice(11, 16)} UTC` : ""} (${SCOPE_HELP[sc]})`;
    }).join("\n");
  };

  const control = (action: string, by: string, patch: Partial<PcControlState>): void => {
    const s = load();
    const next: PcControlState = { ...s, ...patch, changedAt: new Date(now()).toISOString(), changedBy: by };
    save(next);
    audit({ event: "control", outcome: action });
  };

  const self: PcControl = {
    state: () => load(),
    gate,
    activeScopes,
    enable(by) {
      const was = load();
      control("on", by, { enabled: true, consent: { at: new Date(now()).toISOString(), basis: `${by} said so in his own chat` } });
      return was.enabled ? "Computer control from the phone was already on." : "Computer control from the phone is on. Text disconnect any time to cut it.";
    },
    disable(by) {
      const had = stops.size;
      control("off", by, { enabled: false });
      stopAll();
      return had
        ? `Computer control is off. I told the PC to stop the ${had === 1 ? "job" : `${had} jobs`} it was doing; what it had already done stays done. Say \"turn on computer control\" to allow it again.`
        : "Computer control is off. Nothing runs on the PC from the phone until you say \"turn on computer control\".";
    },
    register(stop) {
      stops.add(stop);
      return () => { stops.delete(stop); };
    },
    running: () => stops.size,
    audit,
    recent,
    takeNotice() {
      const s = load();
      if (s.noticeSentAt || !s.enabled) return undefined;
      try { save({ ...s, noticeSentAt: new Date(now()).toISOString() }); } catch { return undefined; }
      return "Heads up: you can now control your PC from this chat (you allowed it). I will ask here before anything destructive, such as deleting files, installing software, sending messages or money, or changing security settings. Say disconnect any time to cut it, or ask whether your PC is connected.";
    },
    command(text) {
      const t = text.trim().replace(/\s+/g, " ").replace(/[.!?]+$/, "").toLowerCase();
      if (!t || t.length > 60) return undefined;
      const sc = SCOPE_OFF.exec(t);
      if (sc) { setScope(sc[1] as Scope, { on: false }, "Michael", `${sc[1]} off`); return `Computer control no longer includes ${sc[1]} (${SCOPE_HELP[sc[1] as Scope]}). A job running now keeps what it started with; the next one cannot use it. Say "allow pc ${sc[1]}" to allow it again.\n${scopeLine()}`; }
      const on = SCOPE_ON.exec(t);
      if (on) {
        const scope = on[1] as Scope;
        const mins = on[2] ? Math.round(Number(on[2]) * (/^h/.test(on[3]!) ? 60 : 1)) : undefined;
        if (mins !== undefined && (mins < 1 || mins > 24 * 60)) return "Say a time between 1 minute and 24 hours, for example \"allow pc shell for 2 hours\".";
        const e = load().scopes[scope];
        if (mins !== undefined && !e) return `${scope} is already allowed with no time limit. Say "revoke pc ${scope}" to turn it off.`;
        setScope(scope, mins === undefined ? { on: true } : { on: true, until: new Date(now() + mins * 60_000).toISOString() }, "Michael", mins === undefined ? `${scope} on` : `${scope} on for ${mins} min`);
        return `Computer control includes ${scope} (${SCOPE_HELP[scope]})${mins === undefined ? "" : ` for the next ${mins >= 60 && mins % 60 === 0 ? `${mins / 60} hour${mins === 60 ? "" : "s"}` : `${mins} minutes`}, then it turns itself off`}.\n${scopeLine()}`;
      }
      if (SCOPE_LIST.test(t)) return `What a job on your PC may do:\n${scopeLine()}\nChange it with "revoke pc shell" or "allow pc files for 2 hours".`;
      if (OFF.test(t)) return self.disable("Michael's chat");
      if (ON.test(t)) return self.enable("Michael");
      if (LOG.test(t)) {
        const rows = recent(10);
        if (!rows.length) return "Nothing has run on the PC from the phone yet.";
        return `Last ${rows.length} on the PC (times are UTC; no job text is kept):\n` + rows.map((r) => {
          const bits = [r.event === "job" ? `${r.steps ?? 0} steps${r.failed ? `, ${r.failed} failed` : ""}` : "", r.tools?.length ? [...new Set(r.tools)].slice(0, 5).join(", ") : "", r.approvals?.asked ? `asked ${r.approvals.asked}, approved ${r.approvals.approved}` : "", r.files ? `${r.files} file${r.files === 1 ? "" : "s"}` : "", r.ms ? `${Math.round(r.ms / 1000)}s` : ""].filter(Boolean);
          return `${r.at.slice(5, 16).replace("T", " ")} ${r.event} ${r.outcome}${bits.length ? ` (${bits.join("; ")})` : ""}`;
        }).join("\n");
      }
      if (STATUS.test(t)) {
        return (async () => {
          const s = load();
          const live = o.reachable ? await o.reachable().catch(() => undefined) : undefined;
          const state = s.enabled ? "ON" : "OFF";
          const last = recent(1)[0];
          return [
            `Computer control from the phone: ${state}.`,
            live === undefined ? "" : `PC: ${live ? "reachable" : "not reachable (off, asleep or offline)"}.`,
            `Running now: ${stops.size}.`,
            s.consent ? `Allowed: ${s.consent.at.slice(0, 10)}, ${s.consent.basis}.` : "",
            last ? `Last: ${last.at.slice(5, 16).replace("T", " ")} UTC, ${last.event} ${last.outcome}.` : "Nothing has run yet.",
            "Say disconnect to cut it, or what did you do on my PC for the log.",
          ].filter(Boolean).join("\n");
        })();
      }
      return undefined;
    },
  };
  return self;
}

// The whole message, never part of a sentence: "disconnect the database" is an ordinary request.
const SCOPE_NAMES = SCOPES.join("|");
const SCOPE_OFF = new RegExp(`^(?:revoke|turn off|disable|stop|block|disallow) (?:the |my )?(?:pc|computer) (${SCOPE_NAMES})(?: access| control)?$`);
const SCOPE_ON = new RegExp(`^(?:allow|enable|turn on|grant|permit) (?:the |my )?(?:pc|computer) (${SCOPE_NAMES})(?: access| control)?(?: for (\\d{1,4}(?:\\.\\d)?) ?(minutes?|mins?|hours?|hrs?|h|m))?$`);
const SCOPE_LIST = /^(?:(?:pc|computer) (?:permissions|scopes|access)|what (?:can|may) you do on my (?:pc|computer))$/;
const OFF = /^(?:disconnect(?: (?:my |the )?(?:pc|computer|laptop))?|stop (?:the |my )?(?:pc|computer) control|stop controlling (?:my |the )?(?:pc|computer)|(?:disable|turn off|switch off|cut) (?:the |my )?(?:pc|computer)(?: control| access)?|(?:pc|computer) control off)$/;
const ON = /^(?:(?:allow|enable|turn on|switch on|resume|restore) (?:the |my )?(?:pc|computer)(?: control| access)?|reconnect (?:my |the )?(?:pc|computer)|(?:pc|computer) control on)$/;
const STATUS = /^(?:(?:pc|computer) (?:control )?status|is my (?:pc|computer) (?:connected|on|online|reachable)|(?:pc|computer) control)$/;
const LOG = /^(?:(?:pc|computer) log|what (?:did|have) you (?:do|done) on my (?:pc|computer)(?: today| lately| so far)?)$/;

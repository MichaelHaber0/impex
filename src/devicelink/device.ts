// The IMPEX app on a person's own Windows PC (ADR-0180, milestone 2): their own data folder, their own name, autonomy
// "ask" with every approval asked on the PC itself (E-302: a chat "yes" travels the same channel as the request, so it
// never approves anything here), an audit log of what IMPEX did (tool names and outcomes, never message text), and the
// owner's features off. The person's texts arrive through the device link (client.ts).
import fs from "node:fs";
import path from "node:path";
import type { ApprovalRequest, Reply, Session } from "../orchestrator.ts";
import { asText, questionOf } from "../shared/approval.ts";
import { plainNotes } from "../shared/plain-notes.ts";
import { OWNER_NAME } from "../config/index.ts";

/** What the installer's consent screen wrote (`device.json` in the app folder). */
export interface DeviceSettings {
  /** The relay's origin (https). */
  relay: string;
  /** The iMessage address people text (shown with the pairing code). */
  line: string;
  /** What IMPEX calls the person. */
  name: string;
  /** The person allowed control of the whole desktop (PC control tools). Off: files, terminal and web only through the normal tools. */
  fullAccess: boolean;
  /** The consent text version the person accepted; IMPEX does not start without it. */
  consent: number;
}

/** Raised whenever the consent screen says something new (2: desktop control is part of full access): an update then asks again. */
export const CONSENT_VERSION = 2;

/** How the device calls somebody who gave no name at setup. */
const NO_NAME = "you";

export function readSettings(file: string): DeviceSettings {
  const v = JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/, "")) as Partial<DeviceSettings>;
  if (typeof v.relay !== "string" || typeof v.line !== "string") throw new Error("device.json is missing relay or line.");
  if (v.consent !== CONSENT_VERSION) throw new Error("The consent screen has not been accepted. Open IMPEX from the Start menu.");
  const name = typeof v.name === "string" && v.name.trim() ? v.name.trim().slice(0, 40) : NO_NAME;
  return { relay: v.relay, line: v.line, name, fullAccess: v.fullAccess === true, consent: v.consent };
}

/**
 * The environment `loadConfig` reads on a device: built from scratch, never the process environment or a `.env`, so no
 * owner setting or key can leak in. Provider keys the person added themselves come from the device's own data folder.
 */
export function deviceEnv(home: string, settings: DeviceSettings, extra: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    ...extra,
    IMPEX_DATA_DIR: path.join(home, "data"),
    IMPEX_OWNER_NAME: settings.name !== NO_NAME && OWNER_NAME.test(settings.name) ? settings.name : "the owner",
    IMPEX_AUTONOMY: "ask",
    IMPEX_SELF_IMPROVE: "off",
    IMPEX_BUSINESS_OS: "off",
    IMPEX_PC_CONTROL: settings.fullAccess ? "on" : "off",
    IMPEX_DESKTOP_APP: "off",
    IMPEX_DESKTOP_NOTIFY: "off",
    IMPEX_EMAIL_ALERTS: "off",
    IMPEX_BRIDGE: "off",
    IMPEX_SCHEDULE_ON_SERVER: "off",
    IMPEX_HEALTH: "off",
    IMPEX_KEYLESS: "on",
  };
}

/**
 * A local Ollama with at least one model, offered as a free private model (checked live 2026-12-09: the keyless public
 * endpoints alone failed on a fresh install, E-304). Never throws; undefined when none answers within the time limit.
 */
export async function detectOllama(f: typeof globalThis.fetch = globalThis.fetch, timeoutMs = 1500): Promise<string | undefined> {
  try {
    const r = await f("http://127.0.0.1:11434/api/tags", { signal: AbortSignal.timeout(timeoutMs) });
    const v = await r.json() as { models?: unknown[] };
    return r.ok && Array.isArray(v.models) && v.models.length > 0 ? "http://127.0.0.1:11434/v1" : undefined;
  } catch { return undefined; }
}

/** The reply when no free model answered: where the person can fix it, without ever sending a key by text. */
export const NO_MODEL_HINT = "No free AI model answered on your PC. Right-click the IMPEX icon near the clock, choose \"Add a free AI key\" and paste a free key from Google AI Studio or Groq there (never by text). Then text me again.";

/**
 * Operating instructions for every task on a device. IMPEX's instructions, tools and notes say this person's name
 * (IMPEX_OWNER_NAME, E-301); a tool's answer or an error may still say "Michael".
 */
export function deviceHint(name: string): string {
  return [
    `You run on the Windows PC of ${name}, who installed IMPEX and talks to you by iMessage.`,
    `"He" and "him" in your instructions mean ${name}, whatever their pronouns. A tool's own answer may call the owner of this IMPEX "Michael"; that is ${name} too: address them as ${name}, never as Michael.`,
    "Replies go out as plain iMessage text: short, no Markdown tables, no code blocks unless asked.",
    `Anything that sends, deletes, pays, installs or changes settings is approved by ${name} on the PC itself; a "yes" in the chat does not approve it.`,
    "You have no access to any other person's data and no business or owner tools.",
  ].join("\n");
}

/** One line per event, for the person to read: what IMPEX did, never what was said. */
export function createAuditLog(file: string, now: () => number = Date.now) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  return (event: string, data: Record<string, string | number | boolean | string[] | undefined> = {}) => {
    fs.appendFileSync(file, `${JSON.stringify({ at: new Date(now()).toISOString(), event, ...data })}\n`, { mode: 0o600 });
  };
}

export type Audit = ReturnType<typeof createAuditLog>;

/** Shows a Yes/No box on top of everything on the PC; no answer within the time limit is a no. */
export type AskOnPc = (title: string, question: string, signal: AbortSignal) => Promise<boolean>;

/** A PowerShell script for a topmost Yes/No box; prints YES or NO. The texts travel as base64, never inside the script. */
export function askScript(title: string, question: string): string {
  const b = (s: string) => Buffer.from(s, "utf8").toString("base64");
  return [
    "Add-Type -AssemblyName System.Windows.Forms",
    `$t=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b(title)}'))`,
    `$q=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${b(question)}'))`,
    "$f=New-Object System.Windows.Forms.Form -Property @{TopMost=$true;ShowInTaskbar=$false;WindowState='Minimized'}",
    "$f.Show();$f.Hide()",
    "$r=[System.Windows.Forms.MessageBox]::Show($f,$q,$t,'YesNo','Question','Button2')",
    "if($r -eq 'Yes'){'YES'}else{'NO'}",
  ].join(";");
}

/** Clips an approval to what fits a dialog; the request's own text is data shown to the person, never run. */
export function approvalText(req: ApprovalRequest, name: string): string {
  const q = asText(questionOf(req, 500));
  return `${q.length > 900 ? `${q.slice(0, 900).toWellFormed()}… (there is more that does not fit here)` : q}\n\nIMPEX asks because this was requested by iMessage, ${name}. Allow it?`;
}

export interface DeviceRunnerOptions {
  orchestrator: { createSession(): Session; handle(session: Session, text: string, opts: { signal?: AbortSignal; systemHint?: string; approve?: (req: ApprovalRequest) => Promise<boolean> }): Promise<Reply> };
  sessions: { load(id: string): Session | undefined };
  /** Where the current conversation's id is kept. */
  sessionFile: string;
  name: string;
  ask: AskOnPc;
  audit: Audit;
}

const NEW = /^(new|\/new|new chat|start over)$/i;

/** Runs one text from the person as an IMPEX task and returns the answer to text back. */
export function createDeviceRunner(o: DeviceRunnerOptions) {
  const hint = deviceHint(o.name);
  function session(): Session {
    try {
      const id = (JSON.parse(fs.readFileSync(o.sessionFile, "utf8")) as { id?: string }).id;
      const s = id ? o.sessions.load(id) : undefined;
      if (s) return s;
    } catch { /* first run */ }
    return fresh();
  }
  function fresh(): Session {
    const s = o.orchestrator.createSession();
    fs.mkdirSync(path.dirname(o.sessionFile), { recursive: true });
    fs.writeFileSync(o.sessionFile, JSON.stringify({ id: s.id }));
    return s;
  }
  return async (text: string, signal: AbortSignal): Promise<string> => {
    if (NEW.test(text.trim())) { fresh(); o.audit("new_conversation"); return "Started a fresh conversation."; }
    o.audit("request");
    const approve = async (req: ApprovalRequest) => {
      o.audit("approval_asked", { tool: req.tool, risk: req.risk });
      const yes = await o.ask("IMPEX wants your OK", approvalText(req, o.name), signal).catch(() => false);
      o.audit("approval_answered", { tool: req.tool, allowed: yes });
      return yes;
    };
    let reply: Reply;
    try { reply = await o.orchestrator.handle(session(), text, { signal, systemHint: hint, approve }); }
    catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      o.audit("failed", { reason: /model providers failed|at its limit/i.test(msg) ? "no_model" : "error" });
      if (/model providers failed|at its limit/i.test(msg)) return NO_MODEL_HINT;
      throw e;
    }
    o.audit("done", { status: reply.status, tools: reply.steps.map((s) => `${s.tool}:${s.ok ? "ok" : s.denied ? "denied" : "failed"}`) });
    const notices = plainNotes(reply.notices);
    // A slip in the model's own words is put right; a Michael in the request, a calendar or a mail is somebody else.
    const theirs = [text, ...reply.steps.map((s) => s.output)].some((t) => /\bMichael\b/.test(t));
    return [theirs ? reply.text : reply.text.replace(/\bMichael\b/g, o.name), notices].filter(Boolean).join("\n\n") || "Done.";
  };
}

/** The state the tray shows (status.json in the app folder). */
export type DeviceStatus =
  | { state: "starting" }
  | { state: "pairing"; code: string; expires: number; line: string }
  | { state: "linked"; label?: string }
  | { state: "unlinked" }
  | { state: "error"; message: string };

export function writeStatus(file: string, s: DeviceStatus) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ ...s, at: Date.now() }));
  fs.renameSync(tmp, file);
}

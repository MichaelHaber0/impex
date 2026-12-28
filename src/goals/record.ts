// What a goal's work sessions have really done (ADR-0363): read from the tool results in the goal's conversation, kept on
// the goal, and looked up again on the disk when a session starts. Each session's answer used to be judged by that session
// alone, so the one that finished a goal by checking the finished work said "I wrote the lessons", had no writing step of its
// own, and was refused, session after session (E-1423). The record is what later sessions are told and judged by. It is
// deterministic (never the model's account of itself) and outlives a shortened conversation, a restart and a small window.
import fs from "node:fs";
import path from "node:path";
import type { Plan, PlanStep } from "../brain/plan.ts";
import type { ChatMessage } from "../models/types.ts";
import type { Workspace } from "../workspace/store.ts";

/** One thing a tool did for the goal: the tool, and the few short fields that say to what. */
export interface Deed { tool: string; input: Record<string, string> }

const SAYS_WHAT = ["workspace", "path", "to", "file", "file_path", "filename", "save_as", "dir", "name", "title", "id", "action"] as const;
const MAX_DEEDS = 150;
const MAX_PAGES = 100;
const MAX_FIELD = 160;
const MAX_RECIPIENTS = 600; // the answer checks compare every address with this field, so it may not lose one early

export const oneLine = (s: string, max = MAX_FIELD): string => s.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim().slice(0, max);

/** Every tool call in these messages that ran, succeeded and changed something, oldest first. */
export function deedsIn(messages: readonly ChatMessage[], changes: (tool: string, input: unknown) => boolean): Deed[] {
  const ok = new Set(messages.flatMap((m) => (m.role === "tool" && !m.isError && m.toolCallId ? [m.toolCallId] : [])));
  return messages.flatMap((m) => (m.toolCalls ?? []).filter((c) => ok.has(c.id) && changes(c.name, c.input)).map((c) => {
    const given = (c.input ?? {}) as Record<string, unknown>;
    const input: Record<string, string> = {};
    for (const key of SAYS_WHAT) {
      const v = given[key];
      const text = typeof v === "string" ? v : Array.isArray(v) && v.every((x) => typeof x === "string") ? v.join(", ") : "";
      if (text.trim()) input[key] = oneLine(text, key === "to" ? MAX_RECIPIENTS : MAX_FIELD);
    }
    return { tool: c.name, input };
  }));
}

/** The two together, each deed once, at the place it was last done. */
export function mergeDeeds(known: readonly Deed[] | undefined, added: readonly Deed[]): Deed[] {
  const all = new Map<string, Deed>();
  for (const d of [...(known ?? []), ...added]) {
    const key = JSON.stringify([d.tool, d.input]);
    all.delete(key);
    all.set(key, d);
  }
  return [...all.values()].slice(-MAX_DEEDS);
}

export const mergePages = (known: readonly string[] | undefined, added: readonly string[]): string[] => [...new Set([...(known ?? []), ...added])].slice(-MAX_PAGES);

/**
 * The request's own requirements as the next session starts with them (E-1425): a finished one stays finished, with its
 * evidence, so no later session has to do or prove it again; the rest is open. The session's other steps were its own plan.
 */
export function carriedRequirements(plan: Plan | undefined): Plan | undefined {
  if (!plan?.requirements?.length) return undefined;
  const steps: PlanStep[] = plan.steps.filter((s) => s.req?.length && s.status !== "superseded").map((s) => (s.status === "done"
    ? { title: s.title, status: "done", ...(s.note ? { note: s.note } : {}), req: s.req! }
    : { title: s.title, status: "pending", ...(s.check ? { check: s.check } : {}), req: s.req! }));
  return steps.length ? { steps, requirements: plan.requirements, version: 1 } : undefined;
}

/** The project workspaces these deeds worked in, the latest last. */
export const workspacesOf = (deeds: readonly Deed[]): string[] => [...new Set(deeds.map((d) => d.input.workspace).filter((w): w is string => Boolean(w)).reverse())].reverse();

// Steps that prepare or check: true, but nothing the next session needs to be told.
const QUIET = /^(?:workspace_(?:open|run|progress|checkpoint|claim|capabilities)|run_command|computer_run|run_checks|shell|remember|notify_michael|ask_michael)$/;
const FILE_TOOL = /^(?:write_file|write_code|edit_code|edit_file|write_document|data_table)$/;
const MAX_FILES = 60;

/**
 * What is there now, for the start of a session: the files of the goal's workspaces and the other files it wrote, read from
 * the disk, and what else its tools did. Names come from tools and files, so the caller marks the text as data.
 */
export function whatIsThere(deeds: readonly Deed[], workspace: (id: string) => Workspace | undefined): string {
  const lines: string[] = [];
  for (const id of workspacesOf(deeds).slice(-3)) {
    let ws: Workspace | undefined;
    try { ws = workspace(id); } catch { ws = undefined; }
    if (!ws) { lines.push(`- workspace ${id}: no longer there`); continue; }
    const files = ws.list();
    const shown = files.slice(0, MAX_FILES).map((f) => `${oneLine(f.path)} (${f.bytes} B)`).join(", ");
    lines.push(`- workspace ${id} "${oneLine(ws.meta.title)}": ${shown || "no files"}${files.length > MAX_FILES ? ` and ${files.length - MAX_FILES} more (workspace_files lists them)` : ""}`);
  }
  const written = [...new Set(deeds.filter((d) => FILE_TOOL.test(d.tool) && !d.input.workspace).map((d) => d.input.path ?? d.input.file_path ?? d.input.file ?? d.input.filename ?? d.input.save_as).filter((p): p is string => Boolean(p)))].slice(-30);
  if (written.length) {
    lines.push(`- files: ${written.map((p) => {
      const info = fs.statSync(path.resolve(p), { throwIfNoEntry: false });
      return `${p} (${info ? `${info.size} B` : "not there now"})`;
    }).join(", ")}`);
  }
  const other = new Map<string, number>();
  for (const d of deeds) {
    if (d.input.workspace || QUIET.test(d.tool) || FILE_TOOL.test(d.tool)) continue;
    const what = d.input.to ?? d.input.title ?? d.input.name ?? d.input.path ?? d.input.id ?? d.input.action;
    const key = what ? `${d.tool} (${oneLine(what)})` : d.tool;
    other.set(key, (other.get(key) ?? 0) + 1);
  }
  if (other.size) lines.push(`- done by other tools: ${[...other.keys()].slice(-15).join(", ")}`);
  return lines.join("\n");
}

// The project a task works in (E-1429). Free models leave the workspace out of a call now and then (four times in the first
// hundred calls of one live goal, once with the id under another name), and each time the whole call, with the file they had
// written in it, came back as an error and was written again. A task that has worked in exactly one project means that one:
// the call is completed before it is checked, run and recorded, so the gates that read the record see which project it was,
// and the answer to the call says so. Never with two projects in play, and never a project of an earlier request in the
// same chat: the new request may be about something else. The workspace the browser works in is not a second project, and an
// id written together with the path is read apart (E-1706: eleven more refusals in one live goal, none of them in doubt).
import type { ToolCall } from "../models/types.ts";
import { isPlainObject } from "../tools/registry.ts";

const ID = /^w-[a-z0-9]{12}$/;
/** "w-…/notes/a.md": the project and the file in it, as one text. */
const WITH_PATH = /^(w-[a-z0-9]{12})\/+([^/].*)$/;
/** Tools that find or make the project themselves; their own answer names it ("Created workspace w-…", "Workspace w-…: "). */
const NAMES_IT = /^(?:workspace_open|site_build)$/;
const BROWSER = /^web_/;

export class ProjectInUse {
  readonly #files = new Set<string>(); // the projects whose files this task works with
  readonly #pages = new Set<string>(); // the workspaces its browser works in
  readonly #notes = new Map<string, string>(); // call id -> what the answer to a completed call adds

  /** A call that did what it was asked to. */
  saw(tool: string, input: unknown, output = ""): void {
    const given = isPlainObject(input) ? input.workspace : undefined;
    const id = typeof given === "string" ? given : NAMES_IT.test(tool) ? /\bworkspace (w-[a-z0-9]{12})\b/i.exec(output)?.[1] : undefined;
    if (id && ID.test(id)) (BROWSER.test(tool) ? this.#pages : this.#files).add(id);
  }

  /** The one a call of this tool means when it names none: the one its kind of tool has used, or the only one there is. */
  #meant(tool: string, path: unknown): string | undefined {
    const named = typeof path === "string" ? WITH_PATH.exec(path)?.[1] : undefined;
    if (named && (this.#files.has(named) || this.#pages.has(named))) return named;
    const [own, other] = BROWSER.test(tool) ? [this.#pages, this.#files] : [this.#files, this.#pages];
    const used = own.size ? own : other;
    return used.size === 1 ? [...used][0] : undefined;
  }

  /** The call as it is to run: with the project, when the tool needs one, the model named none and there is no doubt which. */
  complete(call: ToolCall, schema: Record<string, unknown> | undefined): ToolCall {
    const fields = schema?.properties;
    if (!isPlainObject(call.input) || !isPlainObject(fields)) return call;
    const field = fields.workspace;
    if (!isPlainObject(field) || field.pattern !== ID.source || !Array.isArray(schema?.required) || !schema.required.includes("workspace")) return call;
    const { workspace, ...rest } = call.input;
    if (workspace !== undefined && workspace !== null && workspace !== "") {
      const both = typeof workspace === "string" && rest.path === undefined && Object.hasOwn(fields, "path") ? WITH_PATH.exec(workspace) : null;
      if (!both) return call;
      this.#notes.set(call.id, `\n(Read as ${both[2]} in ${both[1]}: give the workspace and the path apart.)`);
      return { ...call, input: { workspace: both[1], path: both[2], ...rest } };
    }
    const id = this.#meant(call.name, rest.path);
    if (!id) return call;
    // The id under a name the tool does not have ("workdir") is the same slip, not another field.
    const others = Object.entries(rest).filter(([k, v]) => v !== id || Object.hasOwn(fields, k));
    this.#notes.set(call.id, `\n(No workspace was named: this used ${id}, the one this task works in.)`);
    return { ...call, input: { workspace: id, ...Object.fromEntries(others) } };
  }

  /** What the answer to a completed call adds, so the model knows where it ran. */
  noteFor(callId: string): string { return this.#notes.get(callId) ?? ""; }
}

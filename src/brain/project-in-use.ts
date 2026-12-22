// The project a task works in (E-1429). Free models leave the workspace out of a call now and then (four times in the first
// hundred calls of one live goal, once with the id under another name), and each time the whole call, with the file they had
// written in it, came back as an error and was written again. A task that has worked in exactly one project means that one:
// the call is completed before it is checked, run and recorded, so the gates that read the record see which project it was,
// and the answer to the call says so. Never with two projects in play, and never a project of an earlier request in the
// same chat: the new request may be about something else.
import type { ToolCall } from "../models/types.ts";
import { isPlainObject } from "../tools/registry.ts";

const ID = /^w-[a-z0-9]{12}$/;
/** Tools that find or make the project themselves; their own answer names it ("Created workspace w-…", "Workspace w-…: "). */
const NAMES_IT = /^(?:workspace_open|site_build)$/;

export class ProjectInUse {
  readonly #ids = new Set<string>();
  readonly #filled = new Map<string, string>(); // call id -> the project it was given

  /** A call that did what it was asked to. */
  saw(tool: string, input: unknown, output = ""): void {
    const given = isPlainObject(input) ? input.workspace : undefined;
    const id = typeof given === "string" ? given : NAMES_IT.test(tool) ? /\bworkspace (w-[a-z0-9]{12})\b/i.exec(output)?.[1] : undefined;
    if (id && ID.test(id)) this.#ids.add(id);
  }

  /** The call as it is to run: with the project, when the tool needs one, the model named none and there is only one. */
  complete(call: ToolCall, schema: Record<string, unknown> | undefined): ToolCall {
    const fields = schema?.properties;
    if (this.#ids.size !== 1 || !isPlainObject(call.input) || !isPlainObject(fields)) return call;
    const field = fields.workspace;
    if (!isPlainObject(field) || field.pattern !== ID.source || !Array.isArray(schema?.required) || !schema.required.includes("workspace")) return call;
    const { workspace, ...rest } = call.input;
    if (workspace !== undefined && workspace !== null && workspace !== "") return call;
    const [id] = this.#ids as Set<string>;
    // The id under a name the tool does not have ("workdir") is the same slip, not another field.
    const others = Object.entries(rest).filter(([k, v]) => v !== id || Object.hasOwn(fields, k));
    this.#filled.set(call.id, id!);
    return { ...call, input: { workspace: id, ...Object.fromEntries(others) } };
  }

  /** What the answer to a completed call adds, so the model knows where it ran. */
  noteFor(callId: string): string {
    const id = this.#filled.get(callId);
    return id ? `\n(No workspace was named: this used ${id}, the one this task works in.)` : "";
  }
}

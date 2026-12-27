// A conversation as it is kept on the disk. Everything that could be a credential is blacked out (E-457): key shapes,
// passwords said in words, any "name = value" with a name like key, token or secret. But what is kept is also what the model
// reads again after a restart and in each later session of a goal, and in code that last rule hits ordinary lines:
// `const key = a.slice(2);` came back as `const key = [REDACTED]);` (E-1560, live). So the code of a project, which lies on
// this same disk as it is, keeps those lines; known secrets, key shapes, logins inside addresses and generated-looking
// tokens are blacked out there too. A command, a page, a file of the computer and the talk itself keep the strict rule.
import type { ChatMessage } from "../models/types.ts";
import { namedSecrets, redactValue } from "../shared/logger.ts";

/** Tools whose input or answer is the text of a project's own files, or of a run of them. */
const PROJECT_CODE = /^(?:workspace_\w+|site_\w+|(?:read|write|edit)_code|code_search|code_outline|run_checks|self_check)$/;

export function savedForm<S extends { messages: ChatMessage[] }>(session: S, strict: (text: string) => string, code: (text: string) => string): S {
  const calls = new Set(session.messages.flatMap((m) => (m.toolCalls ?? []).filter((c) => PROJECT_CODE.test(c.name)).map((c) => c.id)));
  // A password he named as one, said again without the word: a model's thoughts quoted it bare, and there it was kept (GitHub 246).
  const named = [...new Set(session.messages.filter((m) => m.role === "user").flatMap((m) => namedSecrets(m.text)))];
  const plain = (text: string) => (/^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(text) ? text : named.reduce((t, s) => t.replaceAll(s, "[REDACTED]"), strict(text))); // the time of a message is no text
  return redactValue(session, named.length ? plain : strict, undefined, (node) => {
    if (node.role === "tool" && typeof node.toolCallId === "string") return calls.has(node.toolCallId) ? code : undefined;
    // A call, in IMPEX's own form or in a provider's ({ function: { name, arguments } }, { type: "tool_use", name, input }).
    return typeof node.name === "string" && PROJECT_CODE.test(node.name) && ("input" in node || "arguments" in node || "args" in node) ? code : undefined;
  });
}

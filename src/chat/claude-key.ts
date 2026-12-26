// A Claude key that Michael sent as a message instead of entering it in its box (ADR-0401). Every channel comes through
// here before the task loop: the message goes to no model, the conversation keeps it without the key, and the reply says
// where a key belongs. It is not taken from the chat either: he has not said there which organization it is to bill.
import { hideClaudeKeys } from "../models/paid/key.ts";
import type { Orchestrator, Reply, Session } from "../orchestrator.ts";
import type { Logger } from "../shared/logger.ts";

export const KEY_IN_CHAT = 'That message holds a Claude key, so no model got to see it and I did not keep it. A key has its own box: open the IMPEX window, go to the Models page, "Paid help from Claude", and enter it there with the ID of your organization. If you sent it by iMessage, Telegram, WhatsApp or email, delete that key at platform.claude.com/keys/api-keys and make a new one, because those services keep what they carry.';

/** The same in a copy that belongs to somebody else (ADR-0412): it has no such box. */
export const KEY_IN_COPY = "That message holds a Claude key, so no model got to see it and I did not keep it. This IMPEX works with free models only and has no use for it. If you sent it by iMessage, Telegram, WhatsApp or email, delete that key at platform.claude.com/keys/api-keys, because those services keep what they carry.";

/** `handle` for every channel. `save` writes the conversation down. */
export function keepClaudeKeysOut(handle: Orchestrator["handle"], o: { save: (s: Session) => void; logger: Logger; now: () => number; copy?: boolean }): Orchestrator["handle"] {
  return async (session, text, h) => {
    const hidden = hideClaudeKeys(text);
    // Sent while a task runs: the rest of the message still steers it.
    if (hidden === text) return handle(session, text, h?.inbox ? { ...h, inbox: () => h.inbox!().map(hideClaudeKeys) } : h);
    const answer = o.copy ? KEY_IN_COPY : KEY_IN_CHAT;
    const at = new Date(o.now()).toISOString();
    session.messages.push({ role: "user", text: hidden, at }, { role: "assistant", text: answer, at });
    o.save(session);
    o.logger.warn("claude_key_in_chat", { sessionId: session.id });
    return { text: answer, provider: "custom", model: "", stopReason: "end", status: "done", tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, costUsd: 0, latencyMs: 0, notices: [], steps: [] } satisfies Reply;
  };
}

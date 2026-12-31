// What he texts in his linked iMessage chat, answered by this IMPEX (ADR-0519). Only while he has switched that on from the
// phone itself ("use my app"); the line then hands his texts to this IMPEX, and the answers go back into the same chat. It is
// his conversation like any other chat channel: the same hub, queue and approvals. His safeword opens nothing here.
import path from "node:path";
import type { App } from "../app.ts";
import { createChatHub } from "../chat/hub.ts";

const CHAT = "imessage";
const BRIEF = "This conversation is by iMessage on his phone. Answer in plain text without Markdown, short enough to read on a phone. Files cannot be sent here: say where a file is instead.";

export function startAppChat(app: App) {
  const stop = new AbortController();
  const hub = createChatHub<string>(app, {
    ...(app.sessionLog ? { sessionLog: app.sessionLog } : {}),
    name: "imessage_link", signal: stop.signal, maxLength: 1900,
    mapFile: path.join(app.config.dataDir, "imessage-link-chats.json"),
    queueFile: path.join(app.config.dataDir, "imessage-link-queue.json"),
    taskInstructions: BRIEF,
    sendOne: (_chat, text) => app.imessageLink.say(text),
  });
  app.imessageLink.onInbound((text) => hub.onMessage(CHAT, text));
  return {
    idle: () => hub.idle(),
    stop() { app.imessageLink.onInbound(() => {}); stop.abort(); },
  };
}

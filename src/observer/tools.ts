// The observer tools (ADR-0186): connect a service for reading, list what is connected, read, forget. None can change
// anything outside IMPEX: `observe_read` reaches the outside only through guard.ts / imap.ts, which can only read.
import { z } from "zod";
import type { Tool } from "../tools/registry.ts";
import type { Observer } from "./observer.ts";
import { readInput } from "./observer.ts";
import { KINDS } from "./pairing.ts";
import { PRESETS, presetByWords } from "./presets.ts";

export const OBSERVE_GROUP = "observe";
export const OBSERVE_DESCRIPTION = "Connect a service in watch-only mode (Canvas school account, GitHub, calendar or RSS feeds, a mailbox, a webhook) and read it: courses, due dates, grades, events, mail headers; never changes anything there";
export const OBSERVE_GRANTED = ["observe_sources"] as const;

export function observerTools(observer: Observer, deps: { canSetup: () => boolean }): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const connectInput = z.object({
    service: z.string().max(60).optional().describe(`What to connect: ${PRESETS.map((p) => p.id).join(", ")}, or "feed", "mailbox", "webhook", "page"/"generic" for any other service with an API.`),
    host: z.string().max(253).optional().describe("The service's own address when it has one per customer, e.g. a school's Canvas: school.instructure.com."),
    name: z.string().max(40).optional().describe("A short name to call this connection."),
  }).strict();
  const connect: Tool<z.infer<typeof connectInput>> = {
    name: "observe_connect",
    group: OBSERVE_GROUP,
    description: "Make a one-time private setup link (and QR code on that page) to connect a service in watch-only mode. Michael enters the token there, never in chat. Include the exact link in the reply.",
    risk: "read_only",
    input: connectInput,
    async run({ service, host, name }) {
      if (!deps.canSetup()) throw new Error("Start the IMPEX web app to open the private setup page.");
      const word = (service ?? "").trim().toLowerCase();
      const kind = /feed|rss|atom|ical|ics|calendar link/.test(word) ? "feed" : /mail|imap/.test(word) ? "imap" : /hook/.test(word) ? "webhook" : /^(page|generic|api|other)$/.test(word) ? (word === "page" ? "page" : "api") : undefined;
      const preset = kind ? undefined : presetByWords(word);
      const link = observer.pair({ ...(kind ? { kind } : preset ? { kind: "api" as const, preset: preset.id } : {}), ...(host ? { host } : {}), ...(name ? { name } : {}) });
      return { text: `Open this one-time setup link, or scan the QR code shown on it with a phone: ${link.url}\nMichael pastes the token there (IMPEX only ever reads with it) and it is kept in the vault. The link expires in 15 minutes.${preset ? `\nWhere to make the token: ${preset.keyUrl}` : ""}`, urls: [link.url] };
    },
  };

  const sources: Tool<Record<string, never>> = {
    name: "observe_sources",
    group: OBSERVE_GROUP,
    description: "List the watch-only connections, what each can show (its views) and whether it is working.",
    risk: "read_only",
    input: z.object({}).strict() as unknown as z.ZodType<Record<string, never>>,
    async run() {
      const list = observer.list();
      if (!list.length) return `Nothing is connected in watch-only mode yet. Kinds: ${KINDS.join(", ")}; services: ${PRESETS.map((p) => p.id).join(", ")}. Use observe_connect.`;
      return list.map((s) => `- ${s.id} (${s.kind}): ${s.title}. ${s.about}. ${s.verified ? "Working" : "Not yet proven by a read"}${s.lastError ? `; last problem: ${s.lastError}` : ""}${s.needsVault ? "; the vault is locked" : ""}.${s.views.length ? ` Views: ${s.views.map((v) => `${v.id} (${v.about})`).join("; ")}.` : ""}`).join("\n");
    },
  };

  const read: Tool<z.infer<typeof readInput>> = {
    name: "observe_read",
    group: OBSERVE_GROUP,
    description: "Read from a watch-only connection (never changes anything). API sources: a named `view` (with `args` such as course_id) or a GET `path`. Feeds: upcoming events/tasks and newest articles. Mailbox: unread headers (`unread`, `sender`, `subject`, `since`) or one message by `uid`; mail is not marked read. Webhook: the latest events received.",
    risk: "read_only",
    untrustedOutput: true, // what a service, feed or sender wrote is not Michael's text
    privateOutput: true, // courses, grades, mail: private to Michael (S-02)
    serviceFor: (i) => `observe:${i.source}`,
    input: readInput,
    run: (input, ctx) => observer.read(input.source, input, ctx.signal),
  };

  const removeInput = z.object({ source: z.string().min(2).max(40) }).strict();
  const remove: Tool<z.infer<typeof removeInput>> = {
    name: "observe_remove",
    group: OBSERVE_GROUP,
    description: "Disconnect a watch-only connection and delete its saved credential from the vault.",
    risk: "reversible",
    input: removeInput,
    async run({ source }) {
      if (!observer.remove(source)) throw new Error(`No observer called "${source.slice(0, 40)}".`);
      return `Disconnected ${source}.`;
    },
  };
  return [connect, sources, read, remove];
}

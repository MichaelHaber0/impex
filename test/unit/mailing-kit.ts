// For the tests about whom IMPEX writes to: an app with a mail tool that only writes down whom it wrote to. Both scripted
// models answer from one list, so it does not matter which of them is asked. Mocked: no network, nothing is sent.
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";
import { testApp } from "./helpers.ts";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
export const photo = { images: [{ mediaType: "image/png" as const, data: PNG }] };
export const step = (id: string, name: string, input: unknown) => ({ reply: "", stopReason: "tool_use" as const, toolCalls: [{ id, name, input }] });
export const mail = (id: string, to: string) => step(id, "email_send", { to, subject: "Hello", body: "Hi" });
export const saves = (id: string, name: string, address: string) => [step(`${id}g`, "load_tools", { group: "contacts" }), step(id, "contact_save", { name, emails: [address] })];

export async function mailing(script: FakeStep[] = [], autonomy = "auto", more: unknown[] = [], seen: string[] = []) {
  const sent: string[] = [], asked: string[] = [], queue = [...script];
  const adapter = (id: "gemini" | "groq") => ({ id, complete: (req: never) => (seen.push([(req as { system: string }).system, ...(req as { messages: { text: string }[] }).messages.map((m) => m.text)].join("\n")), new FakeProvider(id, [queue.shift() ?? { reply: "Done." }]).complete(req)) });
  const { app, dataDir } = testApp({}, { IMPEX_AUTONOMY: autonomy }, { adapters: [adapter("gemini"), adapter("groq")] } as never);
  app.tools.add([{ name: "email_send", description: "Send a mail", risk: "consequential", input: z.object({ to: z.string(), subject: z.string(), body: z.string() }).strict(), run: async ({ to }: { to: string }) => (sent.push(to), "Sent.") }, ...more] as never);
  let yes = true;
  const session = () => app.orchestrator.createSession();
  const say = (text: string, o: object = {}, s = session()) => app.orchestrator.handle(s, text, { ...o, approve: async (r: { reason?: string }) => (asked.push(r.reason ?? ""), yes) } as never);
  return {
    app, dataDir, sent, asked, say, session, answers: (v: boolean) => { yes = v; }, contacts: () => fs.readFileSync(path.join(dataDir, "contacts.json"), "utf8"),
    /** What the models do next, with the tool groups these calls need loaded first. */
    next(...steps: FakeStep[]) {
      const groups = new Set(steps.flatMap((s) => ("toolCalls" in s ? s.toolCalls ?? [] : []).flatMap((c) => app.tools.get(c.name)?.group ?? [])));
      queue.splice(0, queue.length, ...[...groups].map((group, i) => step(`load${i}`, "load_tools", { group })), ...steps);
    },
  };
}

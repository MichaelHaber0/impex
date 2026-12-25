// The owner's line and the public line behind one small interface, so one test says how both have to answer (ADR-0378, ADR-0379).
// Models are scripted (FakeProvider and a stub adapter), the web is a stub fetch: no test here touches the network.
import { mock } from "node:test";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AdapterRequest } from "../../src/models/types.ts";
import { Accounts } from "../../src/public/accounts.ts";
import { createPlatform } from "../../src/public/platform.ts";
import { plainNotes } from "../../src/shared/plain-notes.ts";
import { replyContextLine } from "../../src/shared/quoted.ts";
import { testApp } from "./helpers.ts";

/** What a scripted model answers: words, or tool calls. */
export interface Says { text?: string; calls?: { name: string; input: unknown }[] }
export interface Asked { model: string; system: string; tools: string[]; messages: { role: string; text: string }[] }
/** `replyTo`: the message is an inline reply to this one of IMPEX's. */
export type Ask = (text: string, o?: { voice?: "line" | "note" | true; spoken?: boolean; replyTo?: string }) => Promise<string>;
export type Line = (script: Says[], body: (ask: Ask, calls: Asked[]) => Promise<void>, o?: { fetch?: typeof fetch }) => Promise<void>;

const NO_WEB = (async () => { throw new Error("no web in this test"); }) as unknown as typeof fetch;
const seen = (req: AdapterRequest): Asked => ({ model: req.model.id, system: req.system, tools: (req.tools ?? []).map((t) => t.name), messages: req.messages.map((m) => ({ role: m.role, text: m.text })) });

/** The owner's line: `ask` sends one message of one conversation. */
export const ownersLine: Line = async (script, body, o = {}) => {
  const stub = mock.method(globalThis, "fetch", o.fetch ?? NO_WEB);
  try {
    let n = 0;
    const { app, groq } = testApp({
      groq: script.map((s) => (s.calls ? { reply: s.text ?? "", stopReason: "tool_use" as const, toolCalls: s.calls.map((c) => ({ id: `c${n++}`, name: c.name, input: c.input })) } : { reply: s.text ?? "" })) as never,
    }, { GEMINI_API_KEY: "" });
    const session = app.orchestrator.createSession();
    const calls: Asked[] = [];
    await body(async (text, w = {}) => {
      const before = groq.calls.length;
      const r = await app.orchestrator.handle(session, text, { ...(w.spoken ? { spoken: true } : {}), ...(w.replyTo ? { quoted: [{ said: w.replyTo }] } : {}) });
      calls.push(...groq.calls.slice(before).map(seen));
      return [r.text, plainNotes(r.notices)].filter(Boolean).join("\n\n"); // as every chat shows it
    }, calls);
  } finally { stub.mock.restore(); }
};

/** The public line the same way, with one strong and one small free model. */
export const publicLine: Line = async (script, body, o = {}) => {
  const dir = mkdtempSync(join(tmpdir(), "impex-line-"));
  const accounts = new Accounts(":memory:", randomBytes(32));
  const calls: Asked[] = [];
  const steps = [...script];
  try {
    const platform = createPlatform({
      accounts, dataDir: dir, backupDir: join(dir, "bk"), memoryLimit: 1e12,
      policies: [{ provider: "groq", endUsers: "allowed", trainsOnPrompts: false, pool: { requestsPerDay: 1000, tokensPerDay: 10_000_000 } }],
      candidates: (["small", "strong"] as const).map((m) => ({ provider: "groq", model: m, price: { input: 0, output: 0 }, tier: m === "strong" ? "strong" as const : "efficient" as const, context: 64_000, tools: true })),
      sendCode: async () => true, webFetch: o.fetch ?? NO_WEB,
      providers: () => ({ complete: (async (req: AdapterRequest) => {
        calls.push(seen(req));
        const s = steps.shift();
        if (!s) throw new Error("no more answers in this test");
        return { text: s.text ?? "", model: "m", stopReason: s.calls ? "tool_use" : "end", tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }, native: null, ...(s.calls ? { toolCalls: s.calls.map((c, i) => ({ id: `c${i}`, ...c })) } : {}) };
      }) as never }),
    });
    platform.control.update("test", { userRequestsPerDay: 50 });
    const account = accounts.createPasswordAccount("u@example.com", "hash", Date.now())!;
    platform.store.provision(account, Date.now());
    const conversation = platform.store.tenant(account).createConversation("c", Date.now()).id;
    await body(async (text, w = {}) => (await platform.chat.turn(account, conversation, text, { ...(w.voice ? { voice: w.voice } : {}), ...(w.replyTo ? { quoted: [replyContextLine(w.replyTo)] } : {}) })).reply, calls);
  } finally { accounts.close(); rmSync(dir, { recursive: true, force: true }); }
};

export const LINES: readonly (readonly [name: string, run: Line])[] = [["owner's line", ownersLine], ["public line", publicLine]];

// IMPEX as an MCP server over stdio (newline-delimited JSON-RPC 2.0), so other MCP clients
// (Claude Code, Claude Desktop, ...) can hand work to IMPEX. One more interface onto the same
// engine (READ.md §8, ADR-0016). Like the HTTP API it has no approval channel: actions that
// need a confirmation are refused unless Michael raised IMPEX_AUTONOMY.
import readline from "node:readline";
import { z } from "zod";
import type { App } from "../app.ts";
import { ModelError } from "../orchestrator.ts";
import { statusReport } from "../cli/commands.ts";
import { MCP_PROTOCOL_VERSION } from "./client.ts";

export interface McpServerIO {
  input: NodeJS.ReadableStream;
  output: { write(s: string): unknown };
}

interface Rpc {
  jsonrpc?: string;
  id?: number | string | null;
  method?: string;
  params?: Record<string, unknown>;
}

interface ServedTool<I> {
  description: string;
  input: z.ZodType<I>;
  run(input: I, signal: AbortSignal): Promise<string>;
}

const tool = <I>(t: ServedTool<I>) => t as ServedTool<unknown>;

function tools(app: App): Record<string, ServedTool<unknown>> {
  let queue: Promise<unknown> = Promise.resolve(); // one task at a time: tasks share the files in data/
  return {
    impex_ask: tool({
      description:
        "Give IMPEX (Michael's personal agent) a message or a task. It plans, uses its own tools (web, memory, email, schedule, MCP) and answers. " +
        "Pass the `session` id from an earlier answer to continue that conversation.",
      input: z.object({ text: z.string().min(1).max(20_000), session: z.string().regex(/^[\w-]+$/).optional() }).strict(),
      run({ text, session: id }, signal) {
        const run = queue.catch(() => {}).then(async () => {
          // Its own kind of id: what a program wrote is never recalled as Michael's words (ADR-0387).
          const fresh = app.orchestrator.createSession(), session = id ? app.sessions.load(id) : { ...fresh, id: `mcp-${fresh.id}` };
          if (!session) throw new Error(`Unknown session ${id}.`);
          const r = await app.orchestrator.handle(session, text, { signal, noResume: true, freeOnly: true }); // the program that asked is told, and may ask again; it does not spend his money
          return [r.text, ...r.notices.map((n) => `! ${n}`), `[session ${session.id} | ${r.model} | $${r.costUsd.toFixed(4)}]`].filter(Boolean).join("\n");
        });
        queue = run;
        return run;
      },
    }),
    impex_memory: tool({
      description: "Read IMPEX's long-term memory (facts, preferences, standing instructions). With `query`, only the most relevant items.",
      input: z.object({ query: z.string().min(1).max(300).optional() }).strict(),
      async run({ query }) {
        const items = query ? app.memory.search(query, 10) : app.memory.current();
        return items.length ? items.map((m) => `[${m.id}] (${m.kind}) ${m.text}`).join("\n") : "No memories.";
      },
    }),
    impex_tasks: tool({
      description: "IMPEX's recent tasks, newest first: when, status, session id and objective.",
      input: z.object({ limit: z.number().int().min(1).max(50).optional() }).strict(),
      async run({ limit = 10 }) {
        const list = app.recentTasks(limit);
        return list.length
          ? list.map((t) => `${t.startedAt.slice(0, 16).replace("T", " ")}  ${t.status}  ${t.sessionId}  ${t.objective.replace(/\s+/g, " ").slice(0, 120)}`).join("\n")
          : "No tasks yet.";
      },
    }),
    impex_status: tool({
      description: "IMPEX's status: model providers, today's spend and budget, autonomy level, interfaces, tools, memory and schedule counts.",
      input: z.object({}).strict(),
      run: async () => statusReport(app),
    }),
  };
}

function jsonSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema) as Record<string, unknown>;
  return rest;
}

/** Serve until the input stream ends. Only JSON-RPC lines are ever written to `output`. */
export function serveMcp(app: App, io: McpServerIO): Promise<void> {
  const served = tools(app);
  const running = new Map<number | string, AbortController>();
  const send = (msg: Record<string, unknown>) => void io.output.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
  const text = (s: string, isError = false) => ({ content: [{ type: "text", text: s }], isError });

  async function call(params: Record<string, unknown> | undefined, signal: AbortSignal) {
    const name = typeof params?.name === "string" ? params.name : "";
    const t = Object.hasOwn(served, name) ? served[name] : undefined;
    if (!t) return text(`Unknown tool: ${name}`, true);
    const parsed = t.input.safeParse(params?.arguments ?? {});
    if (!parsed.success) return text(parsed.error.issues.map((i) => `${i.path.join(".") || "(input)"}: ${i.message}`).join("; "), true);
    try {
      return text(await t.run(parsed.data, signal));
    } catch (e) {
      if (!(e instanceof ModelError) && !(e instanceof Error)) throw e;
      return text(app.logger.redact(e.message), true);
    }
  }

  async function onLine(raw: string): Promise<void> {
    const line = raw.replace(/^﻿/, ""); // some shells prefix piped input with a byte-order mark
    if (!line.trim()) return;
    let msg: Rpc;
    try {
      msg = JSON.parse(line) as Rpc;
    } catch {
      return send({ id: null, error: { code: -32700, message: "Parse error" } });
    }
    const { id, method, params } = msg;
    if (method === "notifications/cancelled") {
      const target = params?.requestId;
      if (typeof target === "number" || typeof target === "string") running.get(target)?.abort();
      return;
    }
    if (id === undefined || id === null || typeof method !== "string") return; // other notifications, stray responses
    switch (method) {
      case "initialize":
        return send({ id, result: { protocolVersion: MCP_PROTOCOL_VERSION, capabilities: { tools: {} }, serverInfo: { name: "impex", version: "0.1.0" } } });
      case "ping":
        return send({ id, result: {} });
      case "tools/list":
        return send({ id, result: { tools: Object.entries(served).map(([name, t]) => ({ name, description: t.description, inputSchema: jsonSchema(t.input) })) } });
      case "tools/call": {
        const ac = new AbortController();
        running.set(id, ac);
        try {
          return send({ id, result: await call(params, ac.signal) });
        } catch (e) {
          app.logger.error("mcp_server_error", { detail: e instanceof Error ? e.message : String(e) });
          return send({ id, error: { code: -32603, message: "Internal error" } });
        } finally {
          running.delete(id);
        }
      }
      default:
        return send({ id, error: { code: -32601, message: `Method not found: ${method}` } });
    }
  }

  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: io.input });
    const inFlight = new Set<Promise<void>>();
    rl.on("line", (line) => {
      const p = onLine(line).finally(() => inFlight.delete(p));
      inFlight.add(p);
    });
    rl.on("close", () => {
      for (const ac of running.values()) ac.abort(); // the client went away: stop working
      void Promise.allSettled([...inFlight]).then(() => resolve());
    });
  });
}

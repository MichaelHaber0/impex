// How IMPEX connects itself to services (ADR-0024). It may add hosted connectors only: an https address,
// talked to over MCP. Programs that run on this PC are never started from here; those stay in impex.mcp.json.
import { z } from "zod";
import type { Tool } from "../tools/registry.ts";
import { CATALOG, searchRegistry } from "./catalog.ts";
import type { ConnectionView, Connections } from "./manager.ts";

export const CONNECTIONS_GROUP = "connections";
export const CONNECTIONS_DESCRIPTION = "connect yourself to outside services (Higgsfield, Notion, Slack and others)";
export const CONNECTIONS_GRANTED = ["disconnect_service"] as const;

export function describeConnection(c: ConnectionView): string {
  const state =
    c.status === "connected" ? `connected, ${c.tools} tools in the group "${c.name}"${c.hidden ? ` (${c.hidden} more left out)` : ""}`
    : c.status === "sign_in" ? "waiting for Michael to sign in"
    : `not working: ${c.error ?? "unknown error"}`;
  return `${c.name} (${c.title}): ${state}. ${c.about}`;
}

export function connectionTools(connections: Connections, deps: { fetch?: typeof globalThis.fetch } = {}): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const findInput = z.object({ query: z.string().min(2).max(80).describe('The service or the kind of thing wanted, e.g. "notion", "calendar", "image generation".') }).strict();
  const find: Tool<z.infer<typeof findInput>> = {
    name: "find_connectors",
    description: "Look for a connector to an outside service: first among the ones IMPEX knows by name, then in the public MCP registry. Use it when a task needs a service you have no tools for.",
    risk: "read_only",
    untrustedOutput: true, // registry descriptions are written by third parties
    input: findInput,
    async run({ query }, ctx) {
      const q = query.toLowerCase();
      const known = CATALOG.filter((c) => `${c.id} ${c.title} ${c.about} ${c.keywords.join(" ")}`.toLowerCase().includes(q) || q.split(/\s+/).some((w) => w.length > 3 && c.about.toLowerCase().includes(w)));
      const lines = known.map((c) => `- ${c.id}: ${c.title} - ${c.about}. Connect with connect_service {"name":"${c.id}"}${c.open ? " (no sign-in needed)" : " (Michael signs in once)"}`);
      try {
        const hits = (await searchRegistry(query, deps.fetch ?? ctx.fetch)).filter((h) => !known.some((k) => k.url.replace(/\/+$/, "") === h.url.replace(/\/+$/, "")));
        for (const h of hits) lines.push(`- ${h.title} (${h.name}): ${h.description || "no description"} Address: ${h.url}${h.needsKey ? " (needs an API key header: IMPEX cannot connect to it by itself)" : ""}`);
      } catch (e) {
        lines.push(`(The public registry could not be searched: ${e instanceof Error ? e.message : String(e)})`);
      }
      return lines.length ? lines.join("\n") : `No connector found for "${query}". Try other words, or do the task with web_search and fetch_url instead.`;
    },
  };

  const connectInput = z
    .object({
      name: z.string().min(2).max(40).describe('A known connector ("higgsfield", "notion", "linear", "slack", "canva", "stripe", "context7"), or a short name for a new one.'),
      url: z.string().url().max(300).optional().describe("The connector's https address, for one that is not known by name (from find_connectors)."),
      about: z.string().max(200).optional().describe("One line: what this connection is for."),
      tools: z.array(z.string().min(1).max(64)).max(40).optional().describe("Offer only these of its tools (keeps a large connector small)."),
    })
    .strict();
  const connect: Tool<z.infer<typeof connectInput>> = {
    name: "connect_service",
    description:
      "Connect IMPEX to an outside service through its hosted connector. If the service needs a sign-in, the sign-in page opens in Michael's browser on the PC: tell him, and carry on once he says it is done. " +
      "After connecting, its tools are a group you load with load_tools.",
    risk: "reversible", // asks at the default autonomy; the new tools are themselves checked one by one
    input: connectInput,
    async run({ name, url, about, tools }) {
      const c = await connections.add({ name, ...(url ? { url } : {}), ...(about ? { about } : {}), ...(tools ? { tools } : {}) });
      if (c.status === "connected") return `Connected ${c.title}: ${c.tools} tools. Load them with load_tools {"group":"${c.name}"}.`;
      if (c.status === "sign_in") return `${c.title} needs a sign-in. Open this one-time sign-in link on any trusted device: ${c.signInUrl ?? "no link is available; start IMPEX with its HTTP API and try again"}. After authorizing, return to IMPEX and continue.`;
      throw new Error(`Could not connect ${c.title}: ${c.error ?? "unknown error"}`);
    },
  };

  const none = z.object({}).strict();
  const list: Tool<z.infer<typeof none>> = {
    name: "list_connections",
    description: "List the services IMPEX is connected to and their state.",
    risk: "read_only",
    input: none,
    async run() {
      const all = connections.list();
      return all.length ? all.map((c) => `- ${describeConnection(c)}`).join("\n") : `No connections yet. Known connectors: ${CATALOG.map((c) => c.id).join(", ")}.`;
    },
  };

  const byName = z.object({ name: z.string().min(2).max(40) }).strict();
  const disconnect: Tool<z.infer<typeof byName>> = {
    name: "disconnect_service",
    description: "Remove a connection (its tools and its stored sign-in).",
    risk: "reversible",
    input: byName,
    async run({ name }) {
      if (!connections.remove(name)) throw new Error(`No connection named ${name}.`);
      return `Disconnected ${name}.`;
    },
  };

  return [find, connect, list, disconnect].map((t) => ({ ...t, group: CONNECTIONS_GROUP }));
}

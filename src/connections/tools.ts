// Connection discovery and setup. Local MCP programs are configured in impex.mcp.json.
import { z } from "zod";
import { nearest } from "../shared/typos.ts";
import { NotAttempted } from "../tools/outcome.ts";
import type { Tool } from "../tools/registry.ts";
import { CATALOG, findInCatalog, searchRegistry } from "./catalog.ts";
import { slug, type ConnectionView, type Connections } from "./manager.ts";
import { GOOGLE_CONNECTOR, isGoogle, type SetupSpec } from "./setup.ts";
import { discoverService } from "./discover.ts";
import { findApi } from "./apis.ts";

export const CONNECTIONS_GROUP = "connections";
export const CONNECTIONS_DESCRIPTION = "Connect Google accounts and outside services by sign-in or API key";
export const CONNECTIONS_GRANTED = ["disconnect_service"] as const;

export function describeConnection(c: ConnectionView): string {
  const state =
    c.status === "connected" ? `connected, ${c.tools} tools in the group "${c.name}"${c.hidden ? ` (${c.hidden} more left out)` : ""}${c.evidence ? `, observed ${c.evidence.kind === "operation" ? "successful operation" : c.evidence.kind === "sign_in_seen" ? "a sign-in completed in IMPEX's browser" : "tool discovery"} at ${c.evidence.at}${c.evidence.credentialPresented ? " with a credential presented; account identity was not independently checked" : ""}` : ""}`
    : c.status === "configured" ? "configured, access will be checked on the first request"
    : c.status === "sign_in" ? "waiting for Michael to sign in"
    : `not working: ${c.error ?? "unknown error"}`;
  return `${c.name} (${c.title}): ${state}. ${c.about}`;
}

/** "Not working: ..." can hold the other server's own words: such an answer counts as read from outside (E-2860). */
const theirWords = { untrustedOutput: true, trustedResult: (text: string) => !text.includes("not working: ") } as const;

export function connectionTools(connections: Connections, deps: { fetch?: typeof globalThis.fetch; setup?: (spec: SetupSpec) => ConnectionView; canSetup?: () => boolean } = {}): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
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
      const lines = known.map((c) => `- ${c.id}: ${c.title} - ${c.about}. Connect with connect_service {"name":"${c.id}"}${c.keySetup ? " (private token setup)" : c.open ? " (no sign-in needed)" : " (Michael signs in once)"}`);
      if (isGoogle(query) || /\bgoogle\b/i.test(query)) lines.unshift(`- google: ${GOOGLE_CONNECTOR.about} Use connect_service {"name":"google"}.`);
      try {
        const hits = (await searchRegistry(query, deps.fetch ?? ctx.fetch)).filter((h) => !known.some((k) => k.url.replace(/\/+$/, "") === h.url.replace(/\/+$/, "")));
        for (const h of hits) lines.push(`- ${h.title} (${h.name}): ${h.description || "no description"} Address: ${h.url}${h.needsKey ? " (use connect_service with apiKeySetup: true; the user enters the key on the setup page)" : ""}`);
      } catch (e) {
        lines.push(`(The public registry could not be searched: ${e instanceof Error ? e.message : String(e)})`);
      }
      return lines.length ? lines.join("\n") : `No hosted connector found for "${query}". Use connect_service by name to find API documentation and offer website sign-in.`;
    },
  };

  const connectInput = z
    .object({
      name: z.string().min(2).max(40).describe('Use "google" for a Google account or a service name for a hosted MCP connector.'),
      url: z.string().url().max(300).optional().describe("The connector's https address, for one that is not known by name (from find_connectors)."),
      about: z.string().max(200).optional().describe("One line: what this connection is for."),
      tools: z.array(z.string().min(1).max(64)).max(40).optional().describe("Offer only these of its tools (keeps a large connector small)."),
      apiKeySetup: z.boolean().optional().describe("Request a private setup link for a connector that uses an API key. Never put the key in a tool call or chat."),
      directApiSetup: z.boolean().optional().describe("Request a setup link for a documented HTTPS API endpoint that does not use MCP."),
      websiteSetup: z.boolean().optional().describe("Offer sign-in using the IMPEX browser when the service only has a website. Use its official website URL if known."),
      permissions: z.array(z.enum(["youtube", "youtube_manage"])).max(2).optional().describe("For google: one more permission to ask him for. youtube reads his YouTube account; youtube_manage also changes his playlists and subscriptions."),
      route: z.enum(["api", "connector"]).optional().describe("For a service with an official API IMPEX knows: api (default: its own API with a key, works from the server with the PC off) or connector (its hosted MCP connector, signed in on this computer)."),
    })
    .strict();
  const connect: Tool<z.infer<typeof connectInput>> = {
    name: "connect_service",
    description:
      "Connect a service by name. For an unfamiliar name, this finds hosted connectors and API documentation and provides a setup link with a website sign-in option. Pass a URL only when the endpoint or official website is known. Include the exact setup link in the reply. Never ask for passwords or keys in chat.",
    risk: "reversible", // asks at the default autonomy; the new tools are themselves checked one by one
    riskFor: ({ name, url, apiKeySetup, directApiSetup, websiteSetup, route }) => apiKeySetup || directApiSetup || websiteSetup || (!url && route !== "connector" && findApi(name)) || (!url && !findInCatalog(name)) ? "read_only" : "reversible",
    input: connectInput,
    async run({ name, url, about, tools, apiKeySetup, directApiSetup, websiteSetup, route, permissions }, ctx) {
      // ADR-0092: a service with an official API IMPEX knows goes through that API first, with a key entered on the private setup page.
      const officialApi = !url && !apiKeySetup && !directApiSetup && !websiteSetup && route !== "connector" && !isGoogle(name) && !findInCatalog(name)?.keySetup ? findApi(name) : undefined;
      if (officialApi) {
        const have = connections.get(officialApi.id);
        if (have?.route === "api" && have.status === "connected") return `Connected ${have.title} through its API: load_tools {"group":"${have.name}"}.`;
        const setup = deps.canSetup?.() ? deps.setup : undefined;
        if (!setup) throw new Error("Start the IMPEX web app to open the private setup page.");
        const c = setup({ name: officialApi.id, url: officialApi.base, api: { probe: officialApi.probe }, ...(about ? { about } : {}) });
        return { text: `Open this one-time setup link to connect ${officialApi.title} through its own API: ${c.signInUrl}\nMichael pastes his ${officialApi.keyLabel} there (made at ${officialApi.keyUrl}); IMPEX checks it with one harmless read and keeps it in the vault. The link expires in 15 minutes.${findInCatalog(name) ? ` Its hosted connector is the other way: connect_service with route "connector".` : ""}`, urls: c.signInUrl ? [c.signInUrl] : [] };
      }
      const spec: SetupSpec = { name, ...(url ? (websiteSetup ? { websiteUrl: url } : { url }) : {}), ...(about ? { about } : {}), ...(tools ? { tools } : {}), ...(directApiSetup ? { preferApi: true } : {}), ...(permissions?.length && isGoogle(name) && !url ? { permissions } : {}) };
      const setup = deps.canSetup?.() ? deps.setup : undefined;
      const unknown = !url && !isGoogle(name) && !findInCatalog(name);
      const useForm = apiKeySetup || directApiSetup || websiteSetup || unknown || Boolean(findInCatalog(url ?? name)?.keySetup);
      const known = findInCatalog(url ?? name);
      const current = known?.keySetup && connections.get(known.id);
      if (current && current.status === "connected" && current.url === known?.url) return `Connected ${current.title}: ${current.tools} tools. Load them with load_tools {"group":"${current.name}"}.`;
      if (unknown && !apiKeySetup && !directApiSetup && !websiteSetup) {
        const existing = connections.get(slug(name));
        if (existing?.status === "connected") return `Connected ${existing.title}: ${existing.tools} tools. Load them with load_tools {"group":"${existing.name}"}.`;
      }
      if (useForm && !setup) throw new Error("Start the IMPEX web app to open the private setup page.");
      if (unknown) Object.assign(spec, await discoverService(name, { ...ctx, fetch: deps.fetch ?? ctx.fetch }));
      let c = setup && useForm ? setup(spec) : await connections.add(spec);
      if (c.status === "error" && setup) c = setup(spec);
      if (c.status === "connected" && !url && isGoogle(name)) return "Google Account is connected. Gmail and Drive tools are in the email group, Google Calendar tools in the schedule group and YouTube tools in the youtube group, according to the permissions granted (my_accounts lists them).";
      if (c.status === "connected") return `Connected ${c.title}: ${c.tools} tools. Load them with load_tools {"group":"${c.name}"}.${c.groups && c.groups.length > 1 ? ` More groups: ${c.groups.slice(1).join(", ")}.` : ""}`;
      if (c.status === "configured") return `${c.title} is configured. Access will be checked on the first request.`;
      if (c.status === "sign_in" && c.signInUrl?.includes("/connect/setup?")) return {
        text: `Open this one-time setup link for ${c.title}: ${c.signInUrl}\nThe link expires in 15 minutes. Continue in IMPEX when setup is complete.${spec.choices?.length ? `\nThe page lists ${spec.choices.length} matching hosted connector options for review.` : ""}${spec.docs?.length ? "\nThe page includes possible API documentation. For a specific requested API action, read the provider’s documentation to identify the endpoint and use directApiSetup with the documented URL." : ""}${unknown ? "\nThe page also offers website sign-in through the IMPEX browser." : ""}`, urls: [c.signInUrl],
      };
      if (c.status === "sign_in" && c.signInUrl) return {
        text: `${c.title} needs a sign-in. Open this one-time sign-in link on any trusted device: ${c.signInUrl}\nAfter authorizing, return to IMPEX and continue.`, urls: [c.signInUrl],
      };
      throw new Error(`Could not connect ${c.title}: ${c.error ?? "unknown error"}`);
    },
  };

  /** The connection of this id or title. A near name is good enough to look at one (the answer names it), never to remove one (E-1538). */
  const called = (name: string) => connections.list().find((c) => c.name === name || c.name === slug(name) || c.title.toLowerCase() === name.trim().toLowerCase());
  const noConnection = (name: string, so = "") => {
    const titles = connections.list().map((c) => c.title);
    return new NotAttempted(`There is no connection called “${name}”${so}. ${titles.length ? `The connections are: ${titles.join(", ")}.` : "No service is connected yet."}`);
  };

  const checkInput = z.object({ name: z.string().min(2).max(40) }).strict();
  const check: Tool<z.infer<typeof checkInput>> = {
    name: "check_connection",
    description: "Check a connection now instead of repeating its last known state: one harmless read with its key, or a look at the open tab for a website sign-in. Says what only Michael can do when something is missing.",
    risk: "read_only",
    ...theirWords,
    input: checkInput,
    async run({ name }) {
      const all = connections.list(), near = called(name) ?? all.find((c) => c.title === nearest(name, all.map((x) => x.title)));
      if (!near) throw noConnection(name);
      const c = await connections.check(near.name);
      return `- ${describeConnection(c)}${c.route ? ` Route: ${c.route}.` : ""}${c.needs ? ` Needs Michael: ${c.needs}` : ""}`;
    },
  };

  const none = z.object({}).strict();
  const list: Tool<z.infer<typeof none>> = {
    name: "list_connections",
    description: "List the services IMPEX is connected to and their state.",
    risk: "read_only",
    ...theirWords,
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
      const c = called(name);
      if (!c || !connections.remove(c.name)) throw noConnection(name, ", so nothing was removed");
      // Google keeps the permission until he takes it back there; IMPEX does not do it for him, because that ends the sign-in on every computer of his at once (E-2864).
      return `Disconnected ${c.title}.${c.name === "google" ? " Its sign-in is deleted from the vault. Google still lists IMPEX as allowed until he removes it at https://myaccount.google.com/permissions (that ends it for every computer of his with IMPEX)." : ""}`;
    },
  };

  return [find, connect, check, list, disconnect].map((t) => ({ ...t, group: CONNECTIONS_GROUP }));
}

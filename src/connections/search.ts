// A connected search service as web_search's second source (E-95). Search engines' own pages refuse a server or answer it
// with pages about something else; Exa's hosted connector works from there, costs nothing and needs no account. It is used
// only after Michael connected it, because Exa may keep the words it is asked for to improve its service.
import { parseSearchService, type WebSearchOptions } from "../tools/builtin/web-search.ts";
import type { Tool } from "../tools/registry.ts";

const EXA_SEARCH = "exa__web_search_exa";

export const connectedSearch: (tools: { get(name: string): Tool | undefined }) => ReturnType<NonNullable<WebSearchOptions["connected"]>> = (tools) => {
  const tool = tools.get(EXA_SEARCH);
  if (tool?.risk !== "read_only") return undefined; // read-only by IMPEX's own list (catalog.ts), never by the server's word
  return async (query, maxResults, ctx) => {
    const found = await tool.run({ query, numResults: maxResults }, ctx);
    return parseSearchService(typeof found === "string" ? found : found.text);
  };
};

/** Why the connected service was not asked: its words would be kept, and the task holds his private business data (E-93). */
export const SEARCH_HELD_BACK = "Exa was not asked: it may keep the words searched for, and this task holds private business data.";
/** The same for Exa's own tools, which a model can call without web_search. */
export const heldBackFrom = (tool: string): string | undefined => (tool.startsWith("exa__") ? `${SEARCH_HELD_BACK} Use web_search or fetch_url instead.` : undefined);

/** What the model may offer when search is down and no search service is connected. */
export const SEARCH_OFFER = 'What would fix it: offer Michael once to connect Exa, a free search service (no account; it may keep the words searched for). After a yes: connect_service {"name":"exa"}.';

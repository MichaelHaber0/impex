import { isPublicApiUrl } from "./api.ts";
import { searchRegistry, type RegistryHit } from "./catalog.ts";
import type { ToolContext, ToolOutput } from "../tools/registry.ts";
import { webSearch } from "../tools/builtin/web-search.ts";

const normalize = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

export type ConnectorChoice = Pick<RegistryHit, "name" | "title" | "url" | "needsKey" | "headerName">;

export function publicConnectorUrl(value: string): boolean {
  try { return isPublicApiUrl(value); } catch { return false; }
}

export async function discoverService(name: string, ctx: ToolContext): Promise<{ choices: ConnectorChoice[]; docs: string[]; websiteUrl?: string }> {
  const query = name.trim();
  const normalized = normalize(query);
  if (!normalized) return { choices: [], docs: [] };
  const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(10_000)]);
  const names = new Set([query, query.replace(/\s+/g, "-"), query.replace(/\s+/g, "")]);
  const searches = await Promise.allSettled([...names].map((name) => searchRegistry(name, ctx.fetch, 30, signal)));
  if (ctx.signal.aborted) throw ctx.signal.reason;
  const hits = [...new Map(searches.flatMap((result) => result.status === "fulfilled" ? result.value : [])
    .map((hit) => [hit.url, hit])).values()];
  const rank = (s: RegistryHit) => {
    const title = normalize(s.title);
    const packageName = normalize(s.name.split("/").at(-1) ?? "");
    if (title === normalized || packageName === normalized) return 2;
    if (title.includes(normalized) || packageName.includes(normalized) || normalize(s.name.split("/")[0] ?? "").includes(normalized)) return 1;
    return 0;
  };
  const choices = hits.filter((hit) => publicConnectorUrl(hit.url) && rank(hit) > 0)
    .sort((a, b) => rank(b) - rank(a) || Number(a.needsKey) - Number(b.needsKey)).slice(0, 6)
    .map(({ name, title, url, needsKey, headerName }) => ({ name, title, url, needsKey, headerName }));
  if (choices.length && hits.some((h) => h.url === choices[0]!.url && rank(h) === 2)) return { choices, docs: [] };
  const result = await webSearch.run({ query: `${query} official API developer documentation integrations`, maxResults: 4 }, { ...ctx, signal }).catch(() => undefined);
  if (ctx.signal.aborted) throw ctx.signal.reason;
  const docs = ((result as ToolOutput | undefined)?.urls ?? []).filter(publicConnectorUrl);
  const site = docs.map((url) => new URL(url)).find((url) => normalize(url.hostname.split(".").at(-2) ?? "") === normalized);
  return { choices, docs, ...(!choices.length && site ? { websiteUrl: site.origin } : {}) };
}

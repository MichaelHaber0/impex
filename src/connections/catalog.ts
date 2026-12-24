// Connectors IMPEX knows by name (ADR-0024). Every address here was checked against the public MCP
// connector directory on 2026-11-14; anything else is found at run time with find_connectors, which asks
// the official registry (registry.modelcontextprotocol.io).
// `tools` keeps a large server affordable: only these are offered to the model (Higgsfield alone has ~170).

export interface CatalogEntry {
  id: string;
  title: string;
  url: string;
  /** One line for the model and for the Connections page: what the connection is for. */
  about: string;
  /** Words in a request that mean this connection is wanted (loads its tools up front). */
  keywords: string[];
  tools?: string[];
  readOnlyTools?: string[];
  /** Needs no account: connects without a sign-in. */
  open?: boolean;
  /**
   * What it returns is designs, code, hosting or public data, never Michael's customers, messages, money or documents: it
   * may go to any model. Every other service he signs in to is private business data (E-93), one IMPEX does not know included.
   */
  notPrivate?: true;
  /** Provider-specific setup on a fixed first-party MCP endpoint. */
  keySetup?: { label: string; url: string; help: string };
  /**
   * A harmless read that needs the sign-in: called once after connecting to prove the account works, so "connected"
   * is not claimed from the tool list alone. Skipped when the server does not offer the tool.
   */
  probe?: { tool: string; args?: Record<string, unknown> };
}

export const CATALOG: readonly CatalogEntry[] = [
  {
    id: "higgsfield",
    notPrivate: true,
    title: "Higgsfield",
    url: "https://mcp.higgsfield.ai/mcp",
    about: "create images, video and audio with Higgsfield's AI models (uses Michael's Higgsfield credits)",
    keywords: ["higgsfield", "generate an image", "generate a video", "make a video", "make an image", "create a video", "create an image", "ai video", "ai image", "picture of", "animation of"],
    tools: ["balance", "models_explore", "generate_image", "generate_video", "generate_audio", "jobs_wait", "job_display", "show_generations", "media_import_url", "upscale_image", "remove_background"],
    readOnlyTools: ["balance", "models_explore", "jobs_wait", "job_display", "show_generations"],
    probe: { tool: "balance" },
  },
  {
    id: "notion",
    title: "Notion",
    url: "https://mcp.notion.com/mcp",
    about: "search, read, create and update pages and databases in Michael's Notion workspace",
    keywords: ["notion"],
    tools: ["notion-search", "notion-fetch", "notion-create-pages", "notion-update-page", "notion-query-data-sources", "notion-create-comment", "notion-get-comments"],
    readOnlyTools: ["notion-search", "notion-fetch", "notion-query-data-sources", "notion-get-comments"],
  },
  {
    id: "linear",
    title: "Linear",
    url: "https://mcp.linear.app/mcp",
    about: "read and manage issues, projects and documents in Linear",
    keywords: ["linear"],
    tools: ["list_issues", "get_issue", "create_issue", "list_comments", "create_comment", "list_documents", "get_document", "list_cycles"],
    readOnlyTools: ["list_issues", "get_issue", "list_comments", "list_documents", "get_document", "list_cycles"],
  },
  {
    id: "slack",
    title: "Slack",
    url: "https://mcp.slack.com/mcp",
    about: "search and read Slack channels and threads, and send messages as Michael",
    keywords: ["slack"],
    tools: ["slack_send_message", "slack_search_public_and_private", "slack_search_users", "slack_search_channels", "slack_read_channel", "slack_read_thread"],
    readOnlyTools: ["slack_search_public_and_private", "slack_search_users", "slack_search_channels", "slack_read_channel", "slack_read_thread"],
  },
  {
    id: "canva",
    notPrivate: true,
    title: "Canva",
    url: "https://mcp.canva.com/mcp",
    about: "find, read, create and export Canva designs",
    keywords: ["canva"],
  },
  {
    id: "stripe",
    title: "Stripe",
    url: "https://mcp.stripe.com/",
    about: "look up Stripe documentation, the account's balance and its API data (read-only: IMPEX is not given the write tool)",
    keywords: ["stripe"],
    tools: ["search_stripe_documentation", "stripe_api_search", "stripe_api_details", "stripe_api_read", "get_balance_summary"],
    readOnlyTools: ["search_stripe_documentation", "stripe_api_search", "stripe_api_details", "stripe_api_read", "get_balance_summary"],
  },
  {
    id: "context7",
    title: "Context7",
    url: "https://mcp.context7.com/mcp",
    about: "current documentation and code examples for programming libraries and frameworks",
    keywords: ["context7", "library docs", "documentation for"],
    tools: ["resolve-library-id", "query-docs"],
    readOnlyTools: ["resolve-library-id", "query-docs"],
    open: true,
  },
  // ADR-0034: addresses as each vendor publishes them, not each one tested; a wrong one fails to connect.
  { id: "github", notPrivate: true, title: "GitHub", url: "https://api.githubcopilot.com/mcp/", about: "Repositories, issues, pull requests, actions and other tools your GitHub token permits.", keywords: ["github", "pull request", "repo"], probe: { tool: "get_me" },
    keySetup: { label: "GitHub personal access token", url: "https://github.com/settings/personal-access-tokens/new", help: "Choose the repositories and read or write permissions IMPEX needs. Organization approval or SSO may also be required." } },
  { id: "brevo", title: "Brevo", url: "https://mcp.brevo.com/v1/brevo/mcp", about: "Use Brevo’s own MCP tools for contacts, campaigns, deals and other account operations.", keywords: ["brevo"], probe: { tool: "accounts_get_account" },
    keySetup: { label: "Brevo MCP key", url: "https://app.brevo.com/settings/keys/api", help: "When generating a key, turn on Create MCP server API key. That key grants access to your Brevo tools. Saunders Sales setup uses its own REST API key." } },
  { id: "atlassian", title: "Jira & Confluence", url: "https://mcp.atlassian.com/v1/mcp", about: "Jira issues and Confluence pages", keywords: ["jira","confluence","atlassian"] },
  { id: "asana", title: "Asana", url: "https://mcp.asana.com/v2/mcp", about: "Asana tasks and projects", keywords: ["asana"] },
  { id: "monday", title: "monday.com", url: "https://mcp.monday.com/mcp", about: "monday.com boards and items", keywords: ["monday"] },
  { id: "clickup", title: "ClickUp", url: "https://mcp.clickup.com/mcp", about: "ClickUp tasks and docs", keywords: ["clickup"] },
  { id: "todoist", title: "Todoist", url: "https://ai.todoist.net/mcp", about: "Todoist to-do lists", keywords: ["todoist","to-do list","todo list"] },
  { id: "miro", title: "Miro", url: "https://mcp.miro.com/", about: "Miro boards", keywords: ["miro","whiteboard"] },
  { id: "figma", notPrivate: true, title: "Figma", url: "https://mcp.figma.com/mcp", about: "Figma designs and components", keywords: ["figma"] },
  { id: "box", title: "Box", url: "https://mcp.box.com", about: "files in Box", keywords: ["box.com","box files"] },
  { id: "intercom", title: "Intercom", url: "https://mcp.intercom.com/mcp", about: "Intercom conversations and contacts", keywords: ["intercom"] },
  { id: "hubspot", title: "HubSpot", url: "https://mcp.hubspot.com/anthropic", about: "HubSpot CRM contacts, deals and companies", keywords: ["hubspot","crm"] },
  { id: "attio", title: "Attio", url: "https://mcp.attio.com/mcp", about: "Attio CRM records", keywords: ["attio"] },
  { id: "close", title: "Close", url: "https://mcp.close.com/mcp", about: "Close CRM leads and calls", keywords: ["close crm"] },
  { id: "fireflies", title: "Fireflies", url: "https://api.fireflies.ai/mcp", about: "meeting transcripts from Fireflies", keywords: ["fireflies","meeting transcript"] },
  { id: "granola", title: "Granola", url: "https://mcp.granola.ai/mcp", about: "meeting notes from Granola", keywords: ["granola","meeting notes"] },
  { id: "paypal", title: "PayPal", url: "https://mcp.paypal.com/mcp", about: "PayPal invoices, orders and transactions", keywords: ["paypal"] },
  { id: "mercury", title: "Mercury", url: "https://mcp.mercury.com/mcp", about: "Mercury bank accounts and transactions (read)", keywords: ["mercury bank"] },
  { id: "sentry", title: "Sentry", url: "https://mcp.sentry.dev/mcp", about: "errors and issues in Sentry", keywords: ["sentry","error tracking"] },
  { id: "vercel", notPrivate: true, title: "Vercel", url: "https://mcp.vercel.com", about: "Vercel projects, deployments and logs", keywords: ["vercel","deploy"] },
  { id: "netlify", title: "Netlify", url: "https://netlify-mcp.netlify.app/mcp", about: "Netlify sites and deploys", keywords: ["netlify"] },
  { id: "supabase", title: "Supabase", url: "https://mcp.supabase.com/mcp", about: "Supabase databases and projects", keywords: ["supabase"] },
  { id: "neon", title: "Neon", url: "https://mcp.neon.tech/mcp", about: "Neon Postgres databases", keywords: ["neon","postgres"] },
  { id: "prisma", title: "Prisma", url: "https://mcp.prisma.io/mcp", about: "Prisma Postgres databases", keywords: ["prisma"] },
  { id: "render", notPrivate: true, title: "Render", url: "https://mcp.render.com/mcp", about: "Render services and logs", keywords: ["render.com"] },
  { id: "cloudflare", title: "Cloudflare", url: "https://bindings.mcp.cloudflare.com/mcp", about: "Cloudflare Workers, KV, R2 and D1", keywords: ["cloudflare","workers"] },
  { id: "cloudflare-docs", title: "Cloudflare Docs", url: "https://docs.mcp.cloudflare.com/mcp", about: "Cloudflare documentation search", keywords: ["cloudflare docs"], open: true },
  { id: "gitlab", notPrivate: true, title: "GitLab", url: "https://gitlab.com/api/v4/mcp", about: "GitLab projects, issues and merge requests", keywords: ["gitlab"] },
  { id: "postman", notPrivate: true, title: "Postman", url: "https://mcp.postman.com/mcp", about: "Postman collections and APIs", keywords: ["postman"] },
  { id: "huggingface", notPrivate: true, title: "Hugging Face", url: "https://huggingface.co/mcp", about: "models, datasets and Spaces on Hugging Face", keywords: ["hugging face","huggingface"] },
  { id: "exa", title: "Exa search", url: "https://mcp.exa.ai/mcp", about: "web search and page content through Exa; web_search uses it by itself once connected", keywords: ["exa"], open: true, tools: ["web_search_exa", "web_fetch_exa"], readOnlyTools: ["web_search_exa"] },
  { id: "deepwiki", title: "DeepWiki", url: "https://mcp.deepwiki.com/mcp", about: "questions about any public GitHub repository", keywords: ["deepwiki","how does this repo"], open: true },
  { id: "semgrep", title: "Semgrep", url: "https://mcp.semgrep.ai/mcp", about: "security scanning of code with Semgrep", keywords: ["semgrep","security scan"], open: true },
  { id: "ms-learn", title: "Microsoft Learn", url: "https://learn.microsoft.com/api/mcp", about: "Microsoft and Azure documentation", keywords: ["microsoft docs","azure docs","windows docs"], open: true },
  { id: "aws-knowledge", title: "AWS Knowledge", url: "https://knowledge-mcp.global.api.aws", about: "AWS documentation and guidance", keywords: ["aws"], open: true },
  { id: "webflow", notPrivate: true, title: "Webflow", url: "https://mcp.webflow.com/mcp", about: "Webflow sites and CMS", keywords: ["webflow"] },
  { id: "wix", title: "Wix", url: "https://mcp.wix.com/mcp", about: "Wix sites", keywords: ["wix"] },
  { id: "jam", title: "Jam", url: "https://mcp.jam.dev/mcp", about: "bug reports from Jam", keywords: ["jam.dev"] },
  { id: "ahrefs", notPrivate: true, title: "Ahrefs", url: "https://api.ahrefs.com/mcp/mcp", about: "SEO data from Ahrefs", keywords: ["ahrefs","seo"] },
  { id: "posthog", title: "PostHog", url: "https://mcp.posthog.com/mcp", about: "product analytics in PostHog", keywords: ["posthog","analytics"] },
  { id: "mixpanel", title: "Mixpanel", url: "https://mcp.mixpanel.com/mcp", about: "product analytics in Mixpanel", keywords: ["mixpanel"] },
  { id: "amplitude", title: "Amplitude", url: "https://mcp.amplitude.com/mcp", about: "product analytics in Amplitude", keywords: ["amplitude"] },
  { id: "pagerduty", title: "PagerDuty", url: "https://mcp.pagerduty.com/mcp", about: "incidents and on-call in PagerDuty", keywords: ["pagerduty","incident"] },
  { id: "apify", notPrivate: true, title: "Apify", url: "https://mcp.apify.com", about: "web scrapers and automations on Apify", keywords: ["apify","scrape"] },
  { id: "invideo", notPrivate: true, title: "invideo", url: "https://mcp.invideo.io/mcp", about: "AI video creation with invideo", keywords: ["invideo"] },
];

export function findInCatalog(idOrUrl: string): CatalogEntry | undefined {
  const key = idOrUrl.trim().toLowerCase().replace(/\/+$/, "");
  return CATALOG.find((c) => c.id === key || c.title.toLowerCase() === key || c.url.toLowerCase().replace(/\/+$/, "") === key);
}

export interface RegistryHit {
  name: string;
  title: string;
  description: string;
  url: string;
  /** The registry says a key or token header is required: IMPEX cannot connect to it by itself. */
  needsKey: boolean;
  headerName?: string;
}

interface RegistryServer {
  name?: string;
  title?: string;
  description?: string;
  remotes?: Array<{ type?: string; url?: string; headers?: Array<{ name?: string; isRequired?: boolean; isSecret?: boolean }> }>;
}

/** Hosted (Streamable HTTP) servers in the official MCP registry that match the words. */
export async function searchRegistry(query: string, fetchFn: typeof globalThis.fetch = globalThis.fetch, limit = 8, signal?: AbortSignal): Promise<RegistryHit[]> {
  const url = `https://registry.modelcontextprotocol.io/v0.1/servers?search=${encodeURIComponent(query)}&version=latest&limit=30`;
  const timeout = AbortSignal.timeout(8_000);
  const res = await fetchFn(url, { headers: { accept: "application/json" }, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  if (!res.ok) throw new Error(`The connector registry answered HTTP ${res.status}.`);
  const data = (await res.json()) as { servers?: Array<{ server?: RegistryServer }> };
  const hits: RegistryHit[] = [];
  const seen = new Set<string>();
  for (const entry of data.servers ?? []) {
    const s = entry.server;
    const remote = s?.remotes?.find((r) => r.type === "streamable-http" && typeof r.url === "string" && r.url.startsWith("https://") && !r.url.includes("{"));
    if (!s?.name || !remote?.url || seen.has(remote.url)) continue;
    seen.add(remote.url);
    const headers = (remote.headers ?? []).filter((h) => h.isRequired || h.isSecret);
    const headerName = headers.length === 1 ? headers[0]?.name : undefined;
    hits.push({
      name: s.name,
      title: s.title ?? s.name.split("/").pop() ?? s.name,
      description: (s.description ?? "").replace(/\s+/g, " ").slice(0, 200),
      url: remote.url,
      needsKey: headers.length > 0,
      ...(headerName && /^[a-z0-9][a-z0-9-]{0,79}$/i.test(headerName) ? { headerName } : {}),
    });
  }
  // The ones IMPEX can actually connect to by itself come first.
  return hits.sort((a, b) => Number(a.needsKey) - Number(b.needsKey)).slice(0, limit);
}

// Official APIs IMPEX knows by name (ADR-0092): the first route of "connect to this".
// Each entry is the vendor's own documented base address, the header its key goes in, and one harmless read that
// proves a key works. Checked on 2026-12-02: every `probe` answered 401, 403 or 400 "authorization required" without
// a key (the address exists and wants one), and every `keyUrl` opened or led to the vendor's sign-in. Whether a key is
// accepted is proven per key by the probe when Michael enters it, never assumed from this list.
// Not here on purpose: services whose own key-based MCP endpoint is in catalog.ts (GitHub, Brevo), APIs that answer
// HTTP 200 on a bad key (Slack), APIs with a per-account address (Shopify, Zendesk, Mailchimp: connect those with their
// address), OAuth-only APIs (Google has its own connector) and pay-per-call AI model APIs (models go through the router).

export interface ApiEntry {
  id: string;
  title: string;
  /** The API's base address: every request stays under it. */
  base: string;
  /** One line for the model and the Connections page. */
  about: string;
  keywords: string[];
  /** The header the key travels in, and what comes before the key in its value ("Bearer "). */
  header: string;
  prefix?: string;
  /** Fixed, non-secret headers the API wants on every request (a version, an Accept type). */
  headers?: Record<string, string>;
  /** A read that needs the key and changes nothing: path under the base, optional query. */
  probe: string;
  /** What Michael pastes, where he makes it, and one line of advice. */
  keyLabel: string;
  keyUrl: string;
  help: string;
  /** Where the endpoints are documented, for the model to read when it needs one. */
  docs: string;
  /** The API can move or spend money: every request that is not a read asks first, whatever the autonomy level. */
  money?: boolean;
  /** Designs, code, hosting or public data only: see CatalogEntry.notPrivate (E-93). */
  notPrivate?: true;
}

const bearer = { header: "authorization", prefix: "Bearer " } as const;

export const API_CATALOG: readonly ApiEntry[] = [
  { id: "stripe", title: "Stripe", base: "https://api.stripe.com", ...bearer, probe: "/v1/balance", money: true,
    about: "Stripe payments, customers, invoices and balance through Stripe's own API", keywords: ["stripe"],
    keyLabel: "Stripe restricted API key", keyUrl: "https://dashboard.stripe.com/apikeys", docs: "https://docs.stripe.com/api",
    help: "Create a restricted key with only the permissions IMPEX needs. Read-only is safest: with a write permission IMPEX still asks you before anything that moves money." },
  { id: "notion", title: "Notion", base: "https://api.notion.com", ...bearer, headers: { "notion-version": "2022-06-28" }, probe: "/v1/users/me",
    about: "pages, databases and comments in Michael's Notion workspace through Notion's own API", keywords: ["notion"],
    keyLabel: "Notion integration secret", keyUrl: "https://www.notion.so/profile/integrations", docs: "https://developers.notion.com/reference/intro",
    help: "Create an internal integration, copy its secret, then share the pages or databases IMPEX should see with that integration." },
  { id: "airtable", title: "Airtable", base: "https://api.airtable.com", ...bearer, probe: "/v0/meta/whoami",
    about: "Airtable bases, tables and records", keywords: ["airtable"],
    keyLabel: "Airtable personal access token", keyUrl: "https://airtable.com/create/tokens", docs: "https://airtable.com/developers/web/api/introduction",
    help: "Choose the scopes and the bases IMPEX may use when you create the token." },
  { id: "hubspot", title: "HubSpot", base: "https://api.hubapi.com", ...bearer, probe: "/account-info/v3/details",
    about: "HubSpot CRM contacts, companies, deals and tickets", keywords: ["hubspot"],
    keyLabel: "HubSpot private app access token", keyUrl: "https://developers.hubspot.com/docs/apps/legacy-apps/private-apps/overview", docs: "https://developers.hubspot.com/docs/api/overview",
    help: "In HubSpot: Settings, Integrations, Private Apps. Create an app with the scopes IMPEX needs and copy its access token." },
  { id: "calendly", title: "Calendly", base: "https://api.calendly.com", ...bearer, probe: "/users/me",
    about: "Calendly event types, scheduled events and invitees", keywords: ["calendly"],
    keyLabel: "Calendly personal access token", keyUrl: "https://calendly.com/integrations/api_webhooks", docs: "https://developer.calendly.com/api-docs",
    help: "Generate a personal access token under Integrations, API and webhooks." },
  { id: "asana", title: "Asana", base: "https://app.asana.com/api/1.0", ...bearer, probe: "/users/me",
    about: "Asana tasks, projects and workspaces", keywords: ["asana"],
    keyLabel: "Asana personal access token", keyUrl: "https://app.asana.com/0/my-apps", docs: "https://developers.asana.com/reference/rest-api-reference",
    help: "Create a personal access token in the developer console." },
  { id: "clickup", title: "ClickUp", base: "https://api.clickup.com/api/v2", header: "authorization", probe: "/user",
    about: "ClickUp tasks, lists, spaces and docs", keywords: ["clickup"],
    keyLabel: "ClickUp personal API token", keyUrl: "https://app.clickup.com/settings/apps", docs: "https://developer.clickup.com/reference",
    help: "Settings, Apps: generate the API token (it starts with pk_)." },
  { id: "todoist", title: "Todoist", base: "https://api.todoist.com/api/v1", ...bearer, probe: "/projects",
    about: "Todoist projects and tasks", keywords: ["todoist"],
    keyLabel: "Todoist API token", keyUrl: "https://app.todoist.com/app/settings/integrations/developer", docs: "https://developer.todoist.com/api/v1/",
    help: "Settings, Integrations, Developer: copy the API token." },
  { id: "cal", title: "Cal.com", base: "https://api.cal.com/v2", ...bearer, probe: "/me",
    about: "Cal.com bookings, event types and schedules", keywords: ["cal.com"],
    keyLabel: "Cal.com API key", keyUrl: "https://app.cal.com/settings/developer/api-keys", docs: "https://cal.com/docs/api-reference/v2/introduction",
    help: "Settings, Developer, API keys: create a key (it starts with cal_)." },
  { id: "sendgrid", title: "SendGrid", base: "https://api.sendgrid.com", ...bearer, probe: "/v3/scopes",
    about: "SendGrid email sending, templates and statistics", keywords: ["sendgrid"],
    keyLabel: "SendGrid API key", keyUrl: "https://app.sendgrid.com/settings/api_keys", docs: "https://www.twilio.com/docs/sendgrid/api-reference",
    help: "Create a key with restricted access: only what IMPEX should do." },
  { id: "postmark", title: "Postmark", base: "https://api.postmarkapp.com", header: "x-postmark-server-token", headers: { accept: "application/json" }, probe: "/server",
    about: "Postmark transactional email, templates and delivery statistics", keywords: ["postmark"],
    keyLabel: "Postmark server API token", keyUrl: "https://account.postmarkapp.com/servers", docs: "https://postmarkapp.com/developer",
    help: "Open the server, then API Tokens." },
  { id: "klaviyo", title: "Klaviyo", base: "https://a.klaviyo.com/api", header: "authorization", prefix: "Klaviyo-API-Key ", headers: { revision: "2024-10-15", accept: "application/vnd.api+json" }, probe: "/accounts",
    about: "Klaviyo profiles, lists, campaigns and flows", keywords: ["klaviyo"],
    keyLabel: "Klaviyo private API key", keyUrl: "https://www.klaviyo.com/settings/account/api-keys", docs: "https://developers.klaviyo.com/en/reference/api_overview",
    help: "Create a private key and choose read-only or the scopes IMPEX needs." },
  { id: "kit", title: "Kit (ConvertKit)", base: "https://api.kit.com/v4", header: "x-kit-api-key", probe: "/account",
    about: "Kit (ConvertKit) subscribers, forms, tags and broadcasts", keywords: ["convertkit", "kit.com"],
    keyLabel: "Kit API key (v4)", keyUrl: "https://developers.kit.com/", docs: "https://developers.kit.com/",
    help: "In Kit: Settings, Developer: create a v4 API key." },
  { id: "beehiiv", title: "beehiiv", base: "https://api.beehiiv.com/v2", ...bearer, probe: "/publications",
    about: "beehiiv publications, posts and subscribers", keywords: ["beehiiv"],
    keyLabel: "beehiiv API key", keyUrl: "https://app.beehiiv.com/settings/workspace/api", docs: "https://developers.beehiiv.com/",
    help: "Settings, API: create a key." },
  { id: "mailerlite", title: "MailerLite", base: "https://connect.mailerlite.com/api", ...bearer, probe: "/subscribers?limit=1",
    about: "MailerLite subscribers, groups and campaigns", keywords: ["mailerlite"],
    keyLabel: "MailerLite API token", keyUrl: "https://dashboard.mailerlite.com/integrations/api", docs: "https://developers.mailerlite.com/docs/",
    help: "Integrations, API: generate a token." },
  { id: "pipedrive", title: "Pipedrive", base: "https://api.pipedrive.com/v1", header: "x-api-token", probe: "/users/me",
    about: "Pipedrive deals, people, organizations and activities", keywords: ["pipedrive"],
    keyLabel: "Pipedrive personal API token", keyUrl: "https://app.pipedrive.com/settings/api", docs: "https://developers.pipedrive.com/docs/api/v1",
    help: "Personal preferences, API: copy your token." },
  { id: "intercom", title: "Intercom", base: "https://api.intercom.io", ...bearer, headers: { accept: "application/json" }, probe: "/me",
    about: "Intercom conversations, contacts and articles", keywords: ["intercom"],
    keyLabel: "Intercom access token", keyUrl: "https://app.intercom.com/a/apps/_/developer-hub", docs: "https://developers.intercom.com/docs/references/rest-api/api.intercom.io",
    help: "Developer Hub: create an app for your workspace and copy its access token." },
  { id: "typeform", title: "Typeform", base: "https://api.typeform.com", ...bearer, probe: "/me",
    about: "Typeform forms and responses", keywords: ["typeform"],
    keyLabel: "Typeform personal access token", keyUrl: "https://admin.typeform.com/user/tokens", docs: "https://www.typeform.com/developers/",
    help: "Create a token with the scopes IMPEX needs." },
  { id: "webflow", title: "Webflow", base: "https://api.webflow.com/v2", ...bearer, probe: "/token/introspect",
    about: "Webflow sites, CMS collections and items", keywords: ["webflow"],
    keyLabel: "Webflow site API token", keyUrl: "https://developers.webflow.com/data/reference/authentication/site-token", docs: "https://developers.webflow.com/data/reference/rest-introduction",
    help: "In the site's settings: Apps and integrations, API access, generate a token." },
  { id: "figma", notPrivate: true, title: "Figma", base: "https://api.figma.com", header: "x-figma-token", probe: "/v1/me",
    about: "Figma files, comments and components (read)", keywords: ["figma"],
    keyLabel: "Figma personal access token", keyUrl: "https://www.figma.com/settings", docs: "https://www.figma.com/developers/api",
    help: "Settings, Security: generate a personal access token." },
  { id: "discord", title: "Discord bot", base: "https://discord.com/api/v10", header: "authorization", prefix: "Bot ", probe: "/users/@me",
    about: "a Discord bot's servers, channels and messages", keywords: ["discord"],
    keyLabel: "Discord bot token", keyUrl: "https://discord.com/developers/applications", docs: "https://discord.com/developers/docs/reference",
    help: "Create an application, add a bot, copy the bot token and invite the bot to your server." },
  { id: "bitly", notPrivate: true, title: "Bitly", base: "https://api-ssl.bitly.com/v4", ...bearer, probe: "/user",
    about: "Bitly short links and click statistics", keywords: ["bitly", "bit.ly"],
    keyLabel: "Bitly access token", keyUrl: "https://app.bitly.com/settings/api/", docs: "https://dev.bitly.com/api-reference",
    help: "Settings, API: generate an access token." },
  { id: "gitlab", notPrivate: true, title: "GitLab", base: "https://gitlab.com/api/v4", ...bearer, probe: "/user",
    about: "GitLab projects, issues, merge requests and pipelines", keywords: ["gitlab"],
    keyLabel: "GitLab personal access token", keyUrl: "https://gitlab.com/-/user_settings/personal_access_tokens", docs: "https://docs.gitlab.com/api/rest/",
    help: "Choose read_api for reading only, or api for full access." },
  { id: "sentry", title: "Sentry", base: "https://sentry.io/api/0", ...bearer, probe: "/organizations/",
    about: "Sentry issues, events and projects", keywords: ["sentry"],
    keyLabel: "Sentry auth token", keyUrl: "https://sentry.io/settings/account/api/auth-tokens/", docs: "https://docs.sentry.io/api/",
    help: "Create a user auth token with the scopes IMPEX needs." },
  { id: "pagerduty", title: "PagerDuty", base: "https://api.pagerduty.com", header: "authorization", prefix: "Token token=", probe: "/abilities",
    about: "PagerDuty incidents, services and on-call schedules", keywords: ["pagerduty"],
    keyLabel: "PagerDuty API key", keyUrl: "https://docs.pagerduty.com/account-admin/api-access-keys", docs: "https://developer.pagerduty.com/api-reference/",
    help: "Integrations, API Access Keys: create a key (read-only if IMPEX should only look)." },
  { id: "cloudflare", notPrivate: true, title: "Cloudflare", base: "https://api.cloudflare.com/client/v4", ...bearer, probe: "/user/tokens/verify",
    about: "Cloudflare zones, DNS records, Workers and settings", keywords: ["cloudflare"],
    keyLabel: "Cloudflare API token", keyUrl: "https://dash.cloudflare.com/profile/api-tokens", docs: "https://developers.cloudflare.com/api/",
    help: "Create a token from a template or with only the permissions and zones IMPEX needs." },
  { id: "vercel", notPrivate: true, title: "Vercel", base: "https://api.vercel.com", ...bearer, probe: "/v2/user",
    about: "Vercel projects, deployments, domains and logs", keywords: ["vercel"],
    keyLabel: "Vercel access token", keyUrl: "https://vercel.com/account/settings/tokens", docs: "https://vercel.com/docs/rest-api",
    help: "Create a token scoped to your account or one team." },
  { id: "netlify", title: "Netlify", base: "https://api.netlify.com/api/v1", ...bearer, probe: "/user",
    about: "Netlify sites, deploys and forms", keywords: ["netlify"],
    keyLabel: "Netlify personal access token", keyUrl: "https://app.netlify.com/user/applications", docs: "https://open-api.netlify.com/",
    help: "User settings, Applications: new access token." },
  { id: "render", notPrivate: true, title: "Render", base: "https://api.render.com/v1", ...bearer, probe: "/owners",
    about: "Render services, deploys and logs", keywords: ["render.com"],
    keyLabel: "Render API key", keyUrl: "https://dashboard.render.com/u/settings", docs: "https://api-docs.render.com/reference/introduction",
    help: "Account settings, API Keys: create a key." },
  { id: "supabase", title: "Supabase", base: "https://api.supabase.com", ...bearer, probe: "/v1/projects",
    about: "Supabase projects and their settings (the management API)", keywords: ["supabase"],
    keyLabel: "Supabase access token", keyUrl: "https://supabase.com/dashboard/account/tokens", docs: "https://supabase.com/docs/reference/api/introduction",
    help: "Account, Access Tokens: generate a token." },
  { id: "digitalocean", notPrivate: true, title: "DigitalOcean", base: "https://api.digitalocean.com", ...bearer, probe: "/v2/account", money: true,
    about: "DigitalOcean droplets, apps, domains and billing", keywords: ["digitalocean", "digital ocean"],
    keyLabel: "DigitalOcean personal access token", keyUrl: "https://cloud.digitalocean.com/account/api/tokens", docs: "https://docs.digitalocean.com/reference/api/",
    help: "Choose read scope unless IMPEX should create things: new droplets cost money, so IMPEX asks you before any change." },
  { id: "apify", notPrivate: true, title: "Apify", base: "https://api.apify.com/v2", ...bearer, probe: "/users/me", money: true,
    about: "Apify actors, runs and datasets", keywords: ["apify"],
    keyLabel: "Apify API token", keyUrl: "https://console.apify.com/settings/integrations", docs: "https://docs.apify.com/api/v2",
    help: "Settings, API and Integrations: copy a token. Actor runs use your Apify credits, so IMPEX asks you before starting one." },
  { id: "square", title: "Square", base: "https://connect.squareup.com/v2", ...bearer, probe: "/merchants/me", money: true,
    about: "Square payments, orders, customers and catalog", keywords: ["square", "squareup"],
    keyLabel: "Square access token", keyUrl: "https://developer.squareup.com/apps", docs: "https://developer.squareup.com/reference/square",
    help: "Open your application and copy the production access token. IMPEX asks you before anything that moves money." },
  { id: "wise", title: "Wise", base: "https://api.wise.com", ...bearer, probe: "/v2/profiles", money: true,
    about: "Wise balances, statements and transfers", keywords: ["wise", "transferwise"],
    keyLabel: "Wise API token", keyUrl: "https://wise.com/settings/", docs: "https://docs.wise.com/api-docs/api-reference",
    help: "Settings, API tokens: choose read only. IMPEX asks you before anything that moves money." },
  { id: "lemonsqueezy", title: "Lemon Squeezy", base: "https://api.lemonsqueezy.com/v1", ...bearer, headers: { accept: "application/vnd.api+json" }, probe: "/users/me", money: true,
    about: "Lemon Squeezy stores, products, orders and subscriptions", keywords: ["lemon squeezy", "lemonsqueezy"],
    keyLabel: "Lemon Squeezy API key", keyUrl: "https://app.lemonsqueezy.com/settings/api", docs: "https://docs.lemonsqueezy.com/api",
    help: "Settings, API: create a key." },
  { id: "printful", title: "Printful", base: "https://api.printful.com", ...bearer, probe: "/stores", money: true,
    about: "Printful stores, products and orders", keywords: ["printful"],
    keyLabel: "Printful private token", keyUrl: "https://developers.printful.com/tokens", docs: "https://developers.printful.com/docs/",
    help: "Create a private token for your store with the scopes IMPEX needs. Orders cost money, so IMPEX asks you before placing one." },
  { id: "printify", title: "Printify", base: "https://api.printify.com/v1", ...bearer, probe: "/shops.json", money: true,
    about: "Printify shops, products and orders", keywords: ["printify"],
    keyLabel: "Printify personal access token", keyUrl: "https://printify.com/app/account/api", docs: "https://developers.printify.com/",
    help: "My account, Connections: generate a token. Orders cost money, so IMPEX asks you before placing one." },
  { id: "shippo", title: "Shippo", base: "https://api.goshippo.com", header: "authorization", prefix: "ShippoToken ", probe: "/addresses", money: true,
    about: "Shippo shipping rates, labels and tracking", keywords: ["shippo"],
    keyLabel: "Shippo API token", keyUrl: "https://apps.goshippo.com/settings/api", docs: "https://docs.goshippo.com/shippoapi/public-api/",
    help: "Settings, API: use the test token to try it. Labels cost money, so IMPEX asks you before buying one." },
];

const norm = (s: string) => s.trim().toLowerCase().replace(/\/+$/, "");

/** The official API for a service name, a title or an address under its base. */
export function findApi(nameOrUrl: string): ApiEntry | undefined {
  const key = norm(nameOrUrl);
  if (!key) return undefined;
  const byName = API_CATALOG.find((a) => a.id === key || a.title.toLowerCase() === key || a.keywords.includes(key));
  if (byName) return byName;
  if (!/^https?:\/\//.test(key)) return undefined;
  return API_CATALOG.find((a) => key === norm(a.base) || key.startsWith(`${norm(a.base)}/`));
}

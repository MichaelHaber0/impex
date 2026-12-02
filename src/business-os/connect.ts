// The real services behind a business (ADR-0091), each only when the owner connected it: Brevo with the business's
// own key, its own Gmail account, a model for wording answers, and web research. Anything missing is simply absent:
// the runtime reports it and the rest keeps working.
import { braveDiscovery } from "../business/sales-discovery.ts";
import { gmailSalesInbox } from "../business/sales-adapters.ts";
import { SalesScheduleHold, SalesUnidentified, type Query } from "../business/sales-operations.ts";
import type { Segment } from "../business/sales-qualification.ts";
import type { MailAccounts } from "../email/accounts.ts";
import { brevoProvider, MockMarketing, type MarketingProvider } from "./marketing.ts";
import { NotSent, Unsendable, type Composer, type Inbound, type InboxProvider } from "./support.ts";
import { ownsSecret } from "./registry.ts";
import type { LeadCandidate, LeadSource } from "./leads.ts";
import type { Providers } from "./runtime.ts";
import type { BusinessContext } from "./index.ts";

export interface ConnectDeps {
  /** A secret from the vault by name; undefined when absent or the vault is locked. */
  secret(name: string): string | undefined;
  mail?: MailAccounts;
  compose?: Composer;
  /** Web search returning result addresses. */
  search?: (query: string) => Promise<string[]>;
  fetch?: typeof fetch;
}

interface Verified { name: string; website: string; source: string; contactSource: string; locationSource: string; city: string; state: string; category: string; email?: string; phone?: string; productEvidence?: string; bulkEvidence?: string; independenceEvidence?: string }

/** Retailers found by search and then checked on their own website (the checks the Saunders outreach proved). */
export function webLeadSource(o: { search: (query: string) => Promise<string[]>; verify: (url: string, query: Query) => Promise<unknown> }): LeadSource {
  return {
    name: "web research",
    async find(q, signal) {
      const query: Query = { category: "bedding" as Segment, market: q.market, term: `${q.segment} ${q.market} contact` };
      const out: LeadCandidate[] = [];
      for (const url of (await o.search(query.term)).slice(0, Math.min(q.limit, 8))) {
        if (signal?.aborted) break;
        let v: Verified | undefined;
        try { v = (await o.verify(url, query)) as Verified | undefined; } catch { continue; }
        if (!v) continue;
        out.push({
          name: v.name, website: v.website, ...(v.email ? { email: v.email } : {}), ...(v.phone ? { phone: v.phone } : {}), city: v.city, state: v.state,
          description: [q.segment, v.category, v.productEvidence, v.bulkEvidence, v.independenceEvidence].filter(Boolean).join(". "),
          evidence: [...new Set([v.source, v.contactSource, v.locationSource])], verified: true,
        });
      }
      return out;
    },
  };
}

/** More pages than this in one window is not read in part: the read fails and says so. */
const MAX_PAGES = 200;

function gmailInbox(mail: MailAccounts, label: string, fetcher: typeof fetch): InboxProvider | undefined {
  const account = mail.list().find((a) => a.label === label && a.address);
  if (!account) return undefined;
  const make = (startAt: number) => gmailSalesInbox(account.client, { label: "INBOX", address: account.address!.toLowerCase(), startAt }, fetcher);
  return {
    name: "gmail", live: true,
    async list(since) {
      const inbox = make(since);
      const out: Inbound[] = [];
      let cursor: string | undefined;
      // Gmail lists newest first, so a window read in part would skip its oldest messages for good.
      for (let page = 0; ; page++) {
        if (page === MAX_PAGES) throw new Error("Too much unread mail to read safely in one go");
        const r = await inbox.pull(cursor);
        for (const m of r.records) {
          const subject = (await account.client.read(m.id, AbortSignal.timeout(20_000))).subject;
          out.push({ id: m.id, thread: m.thread, from: m.email, subject, text: m.text, receivedAt: m.receivedAt, authenticated: m.authenticated });
        }
        cursor = r.next;
        if (!cursor || !(JSON.parse(cursor) as { token?: string }).token) break;
      }
      return out;
    },
    async reply(to, text) {
      try {
        return { id: await make(to.receivedAt).reply({ id: to.id, thread: to.thread ?? "", email: to.from, text: to.text, authenticated: to.authenticated, receivedAt: to.receivedAt }, text) };
      } catch (e) {
        if (e instanceof SalesScheduleHold) throw new NotSent(e.message);
        if (e instanceof SalesUnidentified) throw new Unsendable(e.message);
        throw e;
      }
    },
  };
}

export function connectProviders(d: ConnectDeps): (ctx: BusinessContext) => Providers {
  const mocks = new Map<string, MockMarketing>();
  return (ctx) => {
    const p = ctx.profile();
    const own = (name: string): string | undefined => {
      const ref = p.integrations[name]?.secretRef;
      return ref && ownsSecret(ctx.id, ref) ? d.secret(ref) : undefined;
    };
    let marketing: MarketingProvider | undefined;
    if (p.marketing.provider === "brevo") {
      const key = own("brevo");
      if (key) marketing = brevoProvider(() => key);
    } else if (p.marketing.provider === "mock") {
      if (!mocks.has(ctx.id)) mocks.set(ctx.id, new MockMarketing());
      marketing = mocks.get(ctx.id);
    }
    const sources: LeadSource[] = [];
    if (p.integrations.leads?.kind === "bedding-retail-web" && d.search) {
      const checker = braveDiscovery(() => "");
      sources.push(webLeadSource({ search: d.search, verify: (url, q) => checker.verify(url, q) }));
    }
    const inbox = p.support.mailAccount && d.mail ? gmailInbox(d.mail, p.support.mailAccount, d.fetch ?? fetch) : undefined;
    return { ...(marketing ? { marketing } : {}), ...(inbox ? { inbox } : {}), ...(d.compose ? { compose: d.compose } : {}), sources };
  };
}

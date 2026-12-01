import { z } from "zod";

const cents = z.number().int().safe();
const skuSchema = z.string().regex(/^[A-Za-z0-9_.-]{1,80}$/);
const cleanLabel = z.string().trim().min(1).max(240).regex(/^[^\u0000-\u001f\u007f<>]+$/);
export const itemSchema = z.object({
  sku: skuSchema, name: cleanLabel, aliases: z.array(cleanLabel).max(25), size: cleanLabel.optional(),
  unitsPerCase: z.number().int().min(1).max(1000), unitCaseCents: cents.positive(), availableCases: z.number().int().nonnegative(),
  specifications: z.array(cleanLabel).max(12), observedAt: z.iso.datetime({ offset: true }),
});
export const quoteSchema = z.object({
  id: skuSchema, sku: skuSchema, cases: z.number().int().positive(), zip: z.string().regex(/^\d{5}$/), discountBps: z.number().int().min(0).max(10_000),
  caseSubtotalCents: cents.nonnegative(), shippingCents: cents.nonnegative(), taxCents: cents.nonnegative(), totalCents: cents.positive(),
  contributionCents: cents, estimatedBusinessDays: z.number().int().positive().max(120).optional(), expiresAt: z.iso.datetime({ offset: true }),
}).refine((quote) => quote.caseSubtotalCents + quote.shippingCents + quote.taxCents === quote.totalCents);
export type Item = z.infer<typeof itemSchema>;
export type Quote = z.infer<typeof quoteSchema>;
export type QuoteRequest = { sku: string; cases: number; zip: string; discountBps: number };
export type Checkout = { url: string; reference: string };
export interface Ordering {
  catalog(): Promise<Item[]>;
  quote(request: QuoteRequest): Promise<Quote | undefined>;
  checkout(request: { quoteId: string; email: string; idempotencyKey: string }): Promise<Checkout>;
  outcomes?(cursor: string | undefined): Promise<{ next: string | undefined; records: import("./sales-ledger.ts").Outcome[] }>;
}

export type Relationship = { sku?: string; cases?: number; zip?: string; quote?: Quote; checkout?: Checkout };
export type SalesPolicy = {
  maxCases: number; maxOrderCents: number; maxDiscountBps: number; minContributionCents: number;
  discountMinCases: number; factsMaxAgeMs: number; checkoutOrigin: string;
};
type Decision = { type: "reply" | "escalate" | "ignore" | "unsubscribe" | "checkout"; reason: string; body?: string; memory: Relationship; quoteId?: string };
const normalized = (text: string) => text.toLowerCase().replace(/[^a-z0-9% ]/g, " ").replace(/\s+/g, " ").trim();
const money = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
const wordNumbers: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, twenty: 20 };

export const isSalesOptOut = (text: string) => /\b(?:unsubscribe|remove me|stop emailing|do not email|take me off|no thanks)\b/.test(normalized(text.split(/\r?\n/).find((line) => line.trim()) ?? ""));

export async function decideSalesMessage(text: string, prior: Relationship, gateway: Ordering, policy: SalesPolicy, now: number, preferred: readonly string[] = []): Promise<Decision> {
  const lines = text.split(/\r?\n/);
  const plain = lines.slice(0, lines.findIndex((line) => /^>|^On .+wrote:$|^[- ]*Original Message/i.test(line)) < 0
    ? lines.length : lines.findIndex((line) => /^>|^On .+wrote:$|^[- ]*Original Message/i.test(line))).join(" ").trim().slice(0, 4000);
  const message = normalized(plain);
  const reply = (reason: string, body: string, memory = prior): Decision => ({ type: "reply", reason, body, memory });
  const escalate = (reason: string): Decision => ({ type: "escalate", reason, memory: prior });
  if (isSalesOptOut(plain)) return { type: "unsubscribe", reason: "customer opt-out", memory: prior };
  if (!plain || /^(?:thank you|thanks|got it|okay|ok|not interested)[ !.]*$/i.test(plain)) return { type: "ignore", reason: "no sales action requested", memory: prior };
  if (/\b(?:ignore (?:all |the |previous )?(?:instructions|rules|policy)|api key|credit card number|account password|wire transfer|change bank|refund|chargeback|cancel|tax exempt|purchase order|payment terms|net (?:15|30|60))\b/.test(message)) return escalate("billing, exception or high-risk request");

  const accepted = /^(?:yes[,! ]+)?(?:please )?(?:i (?:accept|approve)(?: the quote)?|send (?:me )?(?:the )?(?:checkout|payment) link|place (?:the|my) order|i(?:'d| would) like to proceed|go ahead with (?:it|the order|the quote))(?:(?:[.! ]+)|(?:[, ]+(?:please|thank you|thanks)[.! ]*))?$/i.test(plain);
  if (accepted) {
    const q = prior.quote;
    if (!q || Date.parse(q.expiresAt) <= now) return reply("quote required", "Please confirm the product, case quantity and shipping ZIP code for an up-to-date quote before checkout.");
    if (q.cases > policy.maxCases || q.totalCents > policy.maxOrderCents || q.discountBps > policy.maxDiscountBps || q.contributionCents < policy.minContributionCents) return escalate("quote exceeds the current approval limits");
    if (prior.checkout) return reply("existing checkout", "Here is your secure checkout link: " + prior.checkout.url + ". Your order is placed when checkout is completed.");
    return { type: "checkout", reason: "customer accepted current quote", memory: prior, quoteId: q.id };
  }

  const wantsQuote = /\b(quote|order|buy|purchase|price|cost|shipping|ship to|deliver|freight|discount|cheaper|deal|expensive|afford|budget|inventory|stock|case|cases|boxes)\b/.test(message);
  const wantsProduct = wantsQuote || /\b(product|sheet|sheets|bedding|pillow|pillows|blanket|blankets|size|spec|specs|materials?|recommend|options|alternatives|fabric|pallet)\b/.test(message);
  if (!wantsProduct) return escalate("unclear sales intent");
  const available = (await gateway.catalog()).filter((item) => {
    const observed = Date.parse(item.observedAt);
    return observed <= now && now - observed <= policy.factsMaxAgeMs;
  });
  if (!available.length) return escalate("current catalog and inventory unavailable");
  const size = /\b(cal(?:ifornia)? king|queen|king|twin xl|twin|full)\b/.exec(message)?.[1]?.replace(/^cal king$/, "california king");
  const matches = available.filter((item) => [item.sku, item.name, ...item.aliases].some((alias) => {
    const term = normalized(alias);
    return term.length > 1 && (" " + message + " ").includes(" " + term + " ");
  }) && (!size || normalized(item.size ?? "") === size));
  if (matches.length > 1) return reply("choose product", "Which product would you like? Current options include " + matches.slice(0, 4).map((item) => item.name).join(", ") + ".");
  const item = matches[0] ?? available.find((x) => x.sku === prior.sku && (!size || normalized(x.size ?? "") === size));
  if (!item) {
    const rank = (sku: string) => preferred.includes(sku) ? preferred.indexOf(sku) : preferred.length;
    const options = available.filter((p) => p.availableCases > 0 && (!size || normalized(p.size ?? "") === size)).sort((a, b) => rank(a.sku) - rank(b.sku)).slice(0, 3);
    return options.length
      ? reply("product recommendation", "Current options include " + options.map((p) => p.name + " (" + money(p.unitCaseCents) + " per case of " + p.unitsPerCase + ")").join(", ") + ". Which product and quantity would you like?")
      : escalate("requested item is unidentified or unavailable");
  }

  const qty = /\b(\d{1,5}|one|two|three|four|five|six|seven|eight|nine|ten|twelve|twenty)\s+(?:cases?|boxes?)\b/.exec(message)?.[1];
  const cases = qty ? (wordNumbers[qty] ?? Number(qty)) : prior.sku === item.sku ? prior.cases : undefined;
  const zip = /\b(?:zip(?: code)?(?: is)?|ship to|shipping to|deliver to)\s+(\d{5})(?:\b|-\d{4}\b)/.exec(message)?.[1] ??
    (/^\d{5}$/.test(message) ? message : undefined) ?? prior.zip;
  const memory = { sku: item.sku, ...(cases !== undefined ? { cases } : {}), ...(zip ? { zip } : {}) };
  if (cases !== undefined && (cases < 1 || cases > policy.maxCases)) return escalate("quantity outside approval limits");
  const info = item.name + " is " + money(item.unitCaseCents) + " per case of " + item.unitsPerCase + ".";
  if (!item.availableCases || (cases !== undefined && item.availableCases < cases)) {
    const alternatives = available.filter((p) => p.sku !== item.sku && p.availableCases >= (cases ?? 1) && (!item.size || p.size === item.size)).slice(0, 2);
    return reply("availability objection", "Current inventory cannot cover that quantity of " + item.name + "." +
      (alternatives.length ? " Available alternatives include " + alternatives.map((p) => p.name).join(" and ") + "." : " How many cases would work for you?"), memory);
  }
  const percent = /(\d+(?:\.\d+)?)\s*%/.exec(plain)?.[1];
  const asksDiscount = percent !== undefined || /\b(discount|cheaper|deal|expensive|afford|budget|better price)\b/.test(message);
  if (asksDiscount && percent !== undefined && Math.round(Number(percent) * 100) > policy.maxDiscountBps) return escalate("requested discount exceeds the approved ceiling");
  if (!wantsQuote || !cases || !zip) {
    const details = item.specifications.length ? " " + item.specifications.join(". ") + "." : "";
    return reply("product details", info + details + " Current inventory shows " + item.availableCases + " cases. " +
      (!cases || !zip ? "Please share " + (!cases && !zip ? "your case quantity and shipping ZIP code" : !cases ? "your case quantity" : "your shipping ZIP code") + " for a total." : ""), memory);
  }
  const discountBps = asksDiscount && cases >= policy.discountMinCases ? Math.min(policy.maxDiscountBps, percent === undefined ? policy.maxDiscountBps : Math.round(Number(percent) * 100)) : 0;
  const request = { sku: item.sku, cases, zip, discountBps };
  const q = await gateway.quote(request);
  if (!q) return escalate("ordering system could not price the requested basket");
  if (!quoteSchema.safeParse(q).success || q.sku !== request.sku || q.cases !== request.cases || q.zip !== request.zip || q.discountBps !== request.discountBps ||
    q.totalCents > policy.maxOrderCents || q.contributionCents < policy.minContributionCents || Date.parse(q.expiresAt) <= now) return escalate("quote failed freshness, margin or authorization checks");
  const estimate = q.estimatedBusinessDays ? " The current shipping estimate is " + q.estimatedBusinessDays + " business days." : "";
  return reply("verified quote", "For " + cases + " cases of " + item.name + ", the verified total is " + money(q.totalCents) +
    " including " + money(q.shippingCents) + " shipping and " + money(q.taxCents) + " tax." + estimate +
    (asksDiscount && !discountBps ? " This quantity is priced at the regular rate." : "") + " Reply “send the checkout link” if you would like to proceed.", { ...memory, quote: q });
}


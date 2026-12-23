// Supplier research support (ADR-0270): landed unit cost per quote at a chosen order quantity, the cheapest valid
// supplier per item, risk notes, the questions to ask each supplier about what the quote leaves out, and UNVERIFIED on
// every quote without a source. It compares and ranks; it never contacts a supplier.
import { formatMoney, parseMoney, parseNumber } from "./money.ts";
import { clean, md, table, UNKNOWN, type Report, type Skipped } from "./report.ts";
import type { ColumnSpec, Table } from "./table.ts";

/** Supplier quotes (E-851), from a sheet the owner or a connector made; common other names are read too. */
export const SUPPLIER_COLUMNS: ColumnSpec = {
  required: ["supplier", "item", "unit_price", "currency"],
  optional: ["moq", "from_qty", "lead_time_days", "shipping", "shipping_per_unit", "duties_pct", "payment_terms", "reliability", "source_url"],
  aliases: {
    supplier: ["vendor", "supplier_name", "vendor_name", "manufacturer", "factory"], item: ["product", "item_name", "product_name", "sku", "description"],
    unit_price: ["price", "unit_cost", "price_per_unit", "cost", "fob_price"], currency: ["ccy", "currency_code"],
    moq: ["minimum_order_quantity", "min_order_qty", "min_qty", "minimum_order", "min_order"], lead_time_days: ["lead_time", "lead_days"],
    // Price breaks (E-855): one row for each quantity from which a supplier's price changes.
    from_qty: ["price_break", "price_break_qty", "quantity_break", "break_qty", "tier_qty", "tier_min_qty", "tier_from", "qty_from", "from_quantity"],
    shipping: ["shipping_cost", "freight", "freight_cost", "delivery_cost"],
    shipping_per_unit: ["freight_per_unit", "unit_shipping", "unit_freight", "per_unit_shipping", "shipping_cost_per_unit", "delivery_per_unit"], duties_pct: ["duty_pct", "duties", "duty", "tariff_pct", "duty_rate"],
    payment_terms: ["terms"], source_url: ["url", "link", "source", "quote_url"],
  },
};

export interface SupplierOptions {
  /** Order quantity for every item; per-item quantities override it. Default: the smallest order every supplier of the item takes. */
  quantity?: number;
  quantities?: Record<string, number>;
  /** Compare only quotes in this currency (default: the currency most quotes for the item use). */
  currency?: string;
}

export interface Quote {
  line: number; supplier: string; item: string; currency: string;
  /** Unit price in 1/10000 of the currency unit. */
  unitPrice4: number;
  moq?: number; leadTimeDays?: number; dutiesPct?: number;
  /** The quantity from which this row's price applies (a price break). */
  fromQty?: number;
  /** Shipping for the whole order in cents, and for each unit in 1/10000 of the currency unit; a quote may have either or both. */
  shipping?: number; shippingPerUnit4?: number;
  paymentTerms?: string; reliability?: string; sourceUrl?: string;
  verified: boolean;
  missing: string[];
  /** Order quantity used for this quote's item. */
  qty: number;
  belowMoq: boolean;
  /** Landed unit cost at qty in 1/10000 units: complete only when shipping and duties are known. */
  landed4?: number;
  /** With unknown shipping or duties counted as nothing: a lower bound, never shown as the cost. */
  lowerBound4: number;
  compared: boolean;
  notCompared?: string;
}

export interface ItemSummary {
  item: string; qty: number; qtyAssumed: boolean; currency: string; quotes: Quote[];
  cheapest?: Quote; cheapestIncomplete?: Quote; median4?: number; risks: string[];
}

export interface SupplierResult { items: ItemSummary[]; quotes: Quote[]; skipped: Skipped[] }

const ASK: Record<string, string> = {
  moq: "What is the minimum order quantity?",
  lead_time_days: "What is the lead time in days from order to dispatch, and to delivery?",
  shipping: "What does shipping cost for this quantity, to our address, and which incoterm applies?",
  duties_pct: "Which import duties and taxes apply (HS code), and are they included in the price?",
  payment_terms: "What are the payment terms (deposit, net days, accepted methods)?",
  reliability: "Can you give references or a record of on-time delivery and defect rate?",
  source_url: "Can you send the quote in writing (a document or a page we can keep)?",
};

const median = (xs: number[]): number | undefined => {
  if (!xs.length) return undefined;
  const s = [...xs].sort((a, b) => a - b), m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : Math.round((s[m - 1]! + s[m]!) / 2);
};

export function analyseSuppliers(t: Table, o: SupplierOptions = {}): SupplierResult {
  const skipped: Skipped[] = [...t.skipped];
  const skip = (line: number, reason: string) => { skipped.push({ file: t.name, line, reason }); };
  const quotes: Quote[] = [];
  for (const { line, cells } of t.rows) {
    const supplier = cells.supplier ?? "", item = cells.item ?? "";
    if (!supplier || !item) { skip(line, "supplier or item missing"); continue; }
    const price = parseMoney(cells.unit_price, 4);
    if (price.kind !== "ok") { skip(line, `unit_price: ${price.kind === "empty" ? "missing" : price.reason}`); continue; }
    if (price.value <= 0) { skip(line, "unit_price is zero or negative"); continue; }
    const currency = (cells.currency ?? "").toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) { skip(line, `currency ${JSON.stringify(clean(cells.currency, 10))} is not a 3-letter code`); continue; }
    const missing: string[] = [];
    const num = (key: string, integer = false): number | undefined | null => {
      const v = parseNumber(cells[key], { integer, percent: key === "duties_pct" });
      if (v.kind === "empty") { missing.push(key); return undefined; }
      if (v.kind === "bad" || v.value < 0) { skip(line, `${key}: ${v.kind === "bad" ? v.reason : "negative"}`); return null; }
      return v.value;
    };
    const moq = num("moq", true); if (moq === null) continue;
    const lead = num("lead_time_days"); if (lead === null) continue;
    const duties = num("duties_pct"); if (duties === null) continue;
    const ship = parseMoney(cells.shipping);
    if (ship.kind === "bad" || (ship.kind === "ok" && ship.value < 0)) { skip(line, `shipping: ${ship.kind === "bad" ? ship.reason : "negative"}`); continue; }
    const each = parseMoney(cells.shipping_per_unit, 4);
    if (each.kind === "bad" || (each.kind === "ok" && each.value < 0)) { skip(line, `shipping_per_unit: ${each.kind === "bad" ? each.reason : "negative"}`); continue; }
    if (ship.kind === "empty" && each.kind === "empty") missing.push("shipping");
    const from = parseNumber(cells.from_qty, { integer: true });
    if (from.kind === "bad" || (from.kind === "ok" && from.value < 0)) { skip(line, `from_qty: ${from.kind === "bad" ? from.reason : "negative"}`); continue; }
    for (const key of ["payment_terms", "reliability"]) if (!cells[key]) missing.push(key);
    const url = cells.source_url ?? "";
    const verified = /^https?:\/\/[^\s]+$/i.test(url);
    if (!verified) missing.push("source_url");
    quotes.push({
      line, supplier, item, currency, unitPrice4: price.value, verified, missing, qty: 0, belowMoq: false, lowerBound4: 0, compared: false,
      ...(moq !== undefined ? { moq } : {}), ...(lead !== undefined ? { leadTimeDays: lead } : {}),
      ...(from.kind === "ok" ? { fromQty: from.value } : {}),
      ...(ship.kind === "ok" ? { shipping: ship.value } : {}), ...(each.kind === "ok" ? { shippingPerUnit4: each.value } : {}), ...(duties !== undefined ? { dutiesPct: duties } : {}),
      ...(cells.payment_terms ? { paymentTerms: cells.payment_terms } : {}), ...(cells.reliability ? { reliability: cells.reliability } : {}),
      ...(url ? { sourceUrl: url } : {}),
    });
  }

  const byItem = new Map<string, Quote[]>();
  for (const q of quotes) { const k = q.item.toLowerCase(); byItem.set(k, [...(byItem.get(k) ?? []), q]); }
  const items: ItemSummary[] = [];
  for (const [key, qs] of [...byItem].sort((a, b) => a[0].localeCompare(b[0]))) {
    const name = qs[0]!.item;
    const given = o.quantities ? Object.entries(o.quantities).find(([k]) => k.toLowerCase() === key)?.[1] : undefined;
    // The smallest quantity each supplier sells at, over its rows: a price break is a better price, not a larger minimum.
    const least = new Map<string, number>();
    for (const q of qs) { const s = q.supplier.toLowerCase(); least.set(s, Math.min(least.get(s) ?? Infinity, Math.max(q.moq ?? 1, q.fromQty ?? 1))); }
    const qty = given ?? o.quantity ?? Math.max(1, ...least.values());
    const counts = new Map<string, number>();
    for (const q of qs) counts.set(q.currency, (counts.get(q.currency) ?? 0) + 1);
    const currency = o.currency?.toUpperCase() ?? [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]![0];
    for (const q of qs) {
      q.qty = qty;
      q.belowMoq = q.moq !== undefined && qty < q.moq;
      // landed unit = ((unit price + shipping per unit) x qty + shipping) x (1 + duties%) / qty, in 1/10000 units, rounded half up
      const goods = (q.unitPrice4 + (q.shippingPerUnit4 ?? 0)) * qty + (q.shipping ?? 0) * 100;
      const dutyBp = Math.round((q.dutiesPct ?? 0) * 100);
      q.lowerBound4 = Math.round((goods * (10_000 + dutyBp)) / 10_000 / qty);
      if ((q.shipping !== undefined || q.shippingPerUnit4 !== undefined) && q.dutiesPct !== undefined) q.landed4 = q.lowerBound4;
      if (q.currency !== currency) q.notCompared = `quoted in ${q.currency}, compared in ${currency} (no exchange rate is used)`;
      else if (q.belowMoq) q.notCompared = `order quantity ${qty} is below the MOQ of ${q.moq}`;
      else if (q.fromQty !== undefined && qty < q.fromQty) q.notCompared = `this price starts at ${q.fromQty} units, the order is ${qty}`;
      q.compared = !q.notCompared;
    }
    const valid = qs.filter((q) => q.compared);
    const complete = valid.filter((q) => q.landed4 !== undefined).sort((a, b) => a.landed4! - b.landed4! || a.line - b.line);
    const incomplete = valid.filter((q) => q.landed4 === undefined).sort((a, b) => a.lowerBound4 - b.lowerBound4 || a.line - b.line);
    // One offer per supplier, its best: price breaks of one supplier are not several opinions about the price.
    const best = new Map<string, number>();
    for (const q of complete) if (!best.has(q.supplier.toLowerCase())) best.set(q.supplier.toLowerCase(), q.landed4!);
    const med = median([...best.values()]);
    const risks: string[] = [];
    const suppliers = new Set(qs.map((q) => q.supplier.toLowerCase()));
    if (suppliers.size === 1) risks.push("only one supplier quoted: no comparison and no fallback source");
    const cheapest = complete[0];
    if (cheapest && med !== undefined && best.size >= 3 && cheapest.landed4! * 2 < med) risks.push(`the cheapest landed cost (${formatMoney(cheapest.landed4!, 4)}) is less than half the median (${formatMoney(med, 4)}): check the quote for an error or a catch before trusting it`);
    if (cheapest && !cheapest.verified) risks.push("the cheapest quote has no source: UNVERIFIED");
    if (incomplete[0] && (!cheapest || incomplete[0].lowerBound4 < cheapest.landed4!)) risks.push(`${clean(incomplete[0].supplier, 40)} could be cheaper but its quote lacks ${incomplete[0].missing.filter((m) => m === "shipping" || m === "duties_pct").join(" and ")}`);
    if (!valid.length) risks.push("no quote can be compared at this quantity and currency");
    items.push({ item: name, qty, qtyAssumed: given === undefined && o.quantity === undefined, currency, quotes: qs, ...(cheapest ? { cheapest } : {}), ...(incomplete[0] ? { cheapestIncomplete: incomplete[0] } : {}), ...(med !== undefined ? { median4: med } : {}), risks });
  }
  return { items, quotes, skipped };
}

/** The questions to put to each supplier about what their quotes leave out, as text for the owner to review (nothing is sent). */
export function supplierQuestions(r: SupplierResult): string {
  const per = new Map<string, { name: string; asks: Set<string>; items: Set<string> }>();
  for (const q of r.quotes) {
    if (!q.missing.length) continue;
    const k = q.supplier.toLowerCase();
    const e = per.get(k) ?? { name: q.supplier, asks: new Set<string>(), items: new Set<string>() };
    for (const m of q.missing) e.asks.add(m);
    e.items.add(q.item);
    per.set(k, e);
  }
  if (!per.size) return "Every quote has every field: no questions to ask.";
  const order = Object.keys(ASK);
  return ["Questions for the owner to review and send (or not). IMPEX sends nothing.", ...[...per.values()].sort((a, b) => a.name.localeCompare(b.name)).map((e) =>
    [`\n${clean(e.name, 60)} (about ${[...e.items].map((i) => clean(i, 40)).join(", ")}):`, ...order.filter((k) => e.asks.has(k)).map((k) => `- ${ASK[k]}`)].join("\n"))].join("\n");
}

const money4 = (v: number | undefined) => (v === undefined ? UNKNOWN : formatMoney(v, 4));
const shippingText = (q: Quote): string => [q.shipping === undefined ? "" : formatMoney(q.shipping), q.shippingPerUnit4 === undefined ? "" : `${formatMoney(q.shippingPerUnit4, 4)}/unit`].filter(Boolean).join(" + ") || UNKNOWN;
const minimumText = (q: Quote): string => [q.moq === undefined ? "" : String(q.moq), q.fromQty === undefined ? "" : `price from ${q.fromQty}`].filter(Boolean).join(", ") || UNKNOWN;

export function suppliersReport(r: SupplierResult): Report {
  const unverified = r.quotes.filter((q) => !q.verified);
  return {
    title: "Supplier comparison",
    summary: [
      `${r.quotes.length} quote(s) for ${r.items.length} item(s); ${r.skipped.length} row(s) skipped.`,
      `${r.items.filter((i) => i.cheapest).length} item(s) with a cheapest complete quote; ${r.items.filter((i) => i.risks.length).length} item(s) with a risk note.`,
      `${unverified.length} quote(s) UNVERIFIED (no source_url). Nothing was sent to any supplier.`,
    ],
    sections: [
      ...r.items.map((i) => ({
        heading: `${md(i.item, 50)} at ${i.qty} unit(s)${i.qtyAssumed ? " (the smallest order every supplier takes, assumed)" : ""}, in ${i.currency}`,
        lines: [
          ...table(["Rank", "Supplier", "Unit price", "MOQ", "Shipping", "Duties", "Landed unit", "Lead time", "Source"], [...i.quotes].sort((a, b) => (a.compared === b.compared ? (a.landed4 ?? a.lowerBound4 + 1e12) - (b.landed4 ?? b.lowerBound4 + 1e12) || a.line - b.line : a.compared ? -1 : 1)).map((q, n) => [
            q.compared ? String(n + 1) : "-", md(q.supplier, 40), `${formatMoney(q.unitPrice4, 4)} ${q.currency}`, minimumText(q),
            shippingText(q), q.dutiesPct === undefined ? UNKNOWN : `${q.dutiesPct}%`,
            q.landed4 !== undefined ? money4(q.landed4) : `${UNKNOWN} (at least ${money4(q.lowerBound4)})`,
            q.leadTimeDays === undefined ? UNKNOWN : `${q.leadTimeDays}d`, q.verified ? "has source" : "UNVERIFIED",
          ])),
          i.cheapest ? `Cheapest complete quote: ${md(i.cheapest.supplier, 40)} at ${money4(i.cheapest.landed4)} ${i.currency} landed per unit${i.cheapest.verified ? "" : " (UNVERIFIED)"}.` : "No complete quote: the cheapest cannot be named.",
          ...i.quotes.filter((q) => q.notCompared).map((q) => `Not compared: ${md(q.supplier, 40)}: ${q.notCompared}.`),
          ...i.risks.map((x) => `Risk: ${md(x, 240)}.`),
        ],
      })),
    ],
    skipped: r.skipped,
    assumptions: [
      "Landed unit cost = ((unit price + shipping per unit) x order quantity + shipping) x (1 + duties %) / order quantity: shipping is one charge per order, a quote may give either or both, and duties apply to goods plus shipping.",
      "Price breaks are one row each with the quantity the price starts at (from_qty, or the MOQ of that row); a price is used only when the order reaches it.",
      "A quote missing shipping or duties has no landed cost (shown as unknown with a lower bound) and is not named cheapest.",
      "Quotes in another currency are not converted; quotes whose MOQ is above the order quantity are not compared.",
      "A quote is verified only when it has a source_url (not checked online); the cheapest is flagged when under half the median of 3+ complete quotes.",
    ],
    notes: [],
  };
}

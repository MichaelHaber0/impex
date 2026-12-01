import { hashKey } from "./sales.ts";
import { isEmailAddress } from "../shared/address.ts";

type Row = Record<string, string>;
type Product = { family: string; size: string; quantity: number; pack: number; test: boolean };
type Count = Record<string, number>;
const FULFILLED = new Set(["shipped", "delivered"]);
const STATE = /\b([A-Z]{2})\s+\d{5}(?:-\d{4})?\b/i;
const STATES = new Set("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY PR VI GU AS MP".split(" "));
const increment = (counts: Count, label: string, amount = 1) => { counts[label] = (counts[label] ?? 0) + amount; };
const phone = (value: string) => value.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
const clean = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ");
const amount = (value: string) => /^\$?\d[\d,]*(?:\.\d{1,2})?$/.test(value)
  ? Math.round(Number(value.replace(/[$,]/g, "")) * 100) : undefined;

/** Quoted delimiters, escaped quotes, BOM and embedded newlines are valid CSV. Invalid rows fail the import. */
export function readSalesCsv(input: string, required: string[]): Row[] {
  const records: string[][] = [];
  let row: string[] = [];
  let field = "";
  const source = input.replace(/^\uFEFF/, "");
  const finish = () => {
    row.push(field);
    if (row.some(Boolean)) records.push(row);
    row = [];
    field = "";
  };
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (char === '"' && !field.length) {
      let closed = false;
      while (++i < source.length) {
        if (source[i] !== '"') field += source[i];
        else if (source[i + 1] === '"') { field += '"'; i++; }
        else { closed = true; break; }
      }
      if (!closed || (source[i + 1] && !/[,\r\n]/.test(source[i + 1]!))) throw new Error("Malformed CSV quote");
      const next = source[++i];
      if (next === "\r" && source[i + 1] === "\n") i++;
      if (next === ",") { row.push(field); field = ""; }
      else finish();
    } else if (char === ",") { row.push(field); field = ""; }
    else if (char === "\r" || char === "\n") {
      finish();
      if (char === "\r" && source[i + 1] === "\n") i++;
    } else if (char === '"') throw new Error("Malformed CSV field");
    else field += char;
  }
  if (row.length || field) finish();
  const header = records.shift() ?? [];
  if (new Set(header).size !== header.length || !required.every((key) => header.includes(key))) throw new Error("Unexpected sales CSV headers");
  return records.map((cells, i) => {
    if (cells.length !== header.length) throw new Error(`Unexpected sales CSV column count at data row ${i + 1}`);
    return Object.fromEntries(header.map((key, col) => [key, cells[col]!.trim()]));
  });
}

function date(value: string): string {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(value);
  if (!m) return "";
  const d = new Date(Date.UTC(Number(m[3]), Number(m[1]) - 1, Number(m[2])));
  return d.getUTCDate() === Number(m[2]) && d.getUTCMonth() + 1 === Number(m[1]) ? d.toISOString().slice(0, 10) : "";
}

function product(line: string): Product {
  const name = clean(line);
  const test = /\b(test product|test order)\b/.test(name);
  const family = /^(?:\d+x\s+)?(?:build.a.pallet|half.pallet|full.pallet|custom order|invoice|solid$|sheets partial)/.test(name) ? "Mixed or custom"
    : /pillow/.test(name) && !/sheet/.test(name) ? "Pillows"
    : /blanket|comforter|quilt/.test(name) ? "Blankets and comforters"
    : /egyptian comfort/.test(name) ? "Egyptian Comfort"
    : /printed bamboo/.test(name) ? "Printed Bamboo 1800"
    : /ashley taylor/.test(name) ? "Ashley Taylor"
    : /bamboo.*2000|2000.*bamboo/.test(name) ? "Bamboo 2000"
    : /sheet/.test(name) ? "Other sheets" : "Other";
  const size = /\b(queen|king|full|twin|california king|cal king)\b/i.exec(name)?.[1] ?? "unspecified";
  return { family, size, quantity: Number(/^(\d+)x\s/.exec(name)?.[1] ?? 0), pack: Number(/\bcase of (\d+)/.exec(name)?.[1] ?? 0), test };
}

function distribution(values: number[]) {
  const sorted = values.sort((a, b) => a - b);
  const p = (q: number) => sorted.length ? sorted[Math.floor((sorted.length - 1) * q)]! : null;
  return { count: sorted.length, min: p(0), median: p(0.5), p75: p(0.75), p90: p(0.9), max: p(1), total: values.reduce((a, b) => a + b, 0) };
}

export function analyzeSalesHistory(orderCsv: string, signupCsv: string) {
  const orders = readSalesCsv(orderCsv, ["Date", "Name", "Email", "Phone", "Status", "Items", "Total", "Shipping Paid", "Tracking", "Ship To"]);
  const signups = readSalesCsv(signupCsv, ["Date", "Phone", "Email", "Name"]);
  const keyed = new Map<string, Row[]>();
  const rawStatus: Count = {};
  const anomalies: Count = {};
  const historicalIdentities = new Set<string>();
  for (const row of [...orders, ...signups]) {
    const email = clean(row.Email!);
    const digits = phone(row.Phone!);
    if (isEmailAddress(email)) historicalIdentities.add(hashKey(`email:${email}`));
    if (digits.length === 10) historicalIdentities.add(hashKey(`phone:${digits}`));
  }
  for (const row of orders) {
    increment(rawStatus, clean(row.Status!));
    if (!date(row.Date!)) increment(anomalies, "Unparsed order dates");
    // The export has no order ID. Collapse only matching customer, date, basket, amounts and destination.
    const email = clean(row.Email!);
    const digits = phone(row.Phone!);
    const identity = isEmailAddress(email) ? email : digits.length === 10 ? digits : "";
    const key = identity ? JSON.stringify([
      identity, row.Date, clean(row.Items!).split(/;\s*(?=\d+x\s)/).sort(), amount(row.Total!), amount(row["Shipping Paid"]!), clean(row["Ship To"]!),
    ]) : JSON.stringify(row);
    const candidate = keyed.get(key) ?? [];
    candidate.push(row);
    keyed.set(key, candidate);
  }
  const deduped: Row[] = [];
  const priority: Count = { pending_payment: 0, shipped: 1, delivered: 2 };
  for (const candidates of keyed.values()) {
    // Separate tracking numbers can represent separate legitimate orders. Conflicting refunds need the order ledger.
    const tracks = new Set(candidates.map((r) => r.Tracking!).filter(Boolean));
    if (tracks.size > 1 || (candidates.some((r) => r.Status === "refunded") && candidates.some((r) => FULFILLED.has(r.Status!)))) {
      increment(anomalies, "Ambiguous order groups excluded from analysis");
      increment(anomalies, "Rows in ambiguous groups", candidates.length);
      continue;
    }
    for (const r of candidates.slice(1)) increment(anomalies, `Duplicate order rows (${r.Status})`);
    deduped.push(candidates.sort((a, b) => (priority[b.Status!] ?? 3) - (priority[a.Status!] ?? 3) || Number(Boolean(b.Tracking)) - Number(Boolean(a.Tracking)))[0]!);
  }
  const status: Count = {};
  const statusValues = new Map<string, number[]>();
  const states: Record<string, { orders: number; totalCents: number; buyers: Set<string> }> = {};
  const families: Record<string, { orders: number; lineQuantity: number; explicitCases: number; explicitPackUnits: number }> = {};
  const sizes: Count = {};
  const buyers = new Map<string, { orders: number; cents: number; businessHint: boolean }>();
  const fulfilledEmails = new Set<string>();
  const orderDates: string[] = [];
  const signupDates: string[] = [];
  const allOrderEmails = new Set<string>();
  const fulfilledAmounts: number[] = [];
  const basketCases: number[] = [];
  const explicitCasesByBasket: Count = {};
  let lessThan10Dollars = 0;
  let largeOrderGrossCents = 0;
  let largeOrders = 0;
  const signupBeforeByEmail = new Map<string, string>();
  let partialBasketOrders = 0;
  let shippingCents = 0;
  let fulfilled = 0;
  let withTracking = 0;
  let delivered = 0;
  for (const row of deduped) {
    const at = date(row.Date!);
    if (at) orderDates.push(at);
    const email = clean(row.Email!);
    if (isEmailAddress(email)) allOrderEmails.add(email);
    const products = row.Items!.split(/;\s*(?=\d+x\s)/).map(product);
    if (products.some((p) => p.test)) { increment(anomalies, "Test-product orders excluded"); continue; }
    const key = clean(row.Status!);
    increment(status, key);
    const cents = amount(row.Total!);
    if (cents === undefined) increment(anomalies, "Unparsed order totals");
    else {
      const values = statusValues.get(key) ?? [];
      values.push(cents);
      statusValues.set(key, values);
    }
    if (!FULFILLED.has(key)) continue;
    fulfilled++;
    if (key === "delivered") delivered++;
    if (row.Tracking) withTracking++;
    const shipping = amount(row["Shipping Paid"]!);
    if (shipping === undefined) increment(anomalies, "Unparsed fulfilled shipping amounts");
    shippingCents += shipping ?? 0;
    if (cents !== undefined) {
      fulfilledAmounts.push(cents);
      if (cents < 1000) lessThan10Dollars++;
      if (cents >= 500_000) { largeOrders++; largeOrderGrossCents += cents; }
    }
    const digits = phone(row.Phone!);
    const buyerKey = isEmailAddress(email) ? `email:${email}` : digits.length === 10 ? `phone:${digits}` : undefined;
    if (isEmailAddress(email)) {
      fulfilledEmails.add(email);
      if (at && (!signupBeforeByEmail.get(email) || at < signupBeforeByEmail.get(email)!)) signupBeforeByEmail.set(email, at);
    }
    if (buyerKey) {
      const buyer = buyers.get(buyerKey) ?? { orders: 0, cents: 0, businessHint: false };
      buyer.orders++;
      buyer.cents += cents ?? 0;
      buyer.businessHint ||= /\b(llc|inc|ltd|corp|wholesale|distributors?|bedding|linens?|mattress|furniture|outlet|retail|trading|imports?|resale|store|supplies)\b/i.test(row.Name!);
      buyers.set(buyerKey, buyer);
    } else increment(anomalies, "Fulfilled orders without a buyer identity");
    const shipState = STATE.exec(row["Ship To"]!)?.[1]?.toUpperCase() ?? "";
    const region = STATES.has(shipState) ? shipState : "Unresolved";
    const geo = states[region] ??= { orders: 0, totalCents: 0, buyers: new Set() };
    geo.orders++;
    geo.totalCents += cents ?? 0;
    if (buyerKey) geo.buyers.add(buyerKey);
    const seen = new Set<string>();
    let cases = 0;
    for (const p of products) {
      const sku = families[p.family] ??= { orders: 0, lineQuantity: 0, explicitCases: 0, explicitPackUnits: 0 };
      if (!seen.has(p.family)) sku.orders++;
      seen.add(p.family);
      sku.lineQuantity += p.quantity;
      if (p.pack && p.quantity) {
        sku.explicitCases += p.quantity;
        sku.explicitPackUnits += p.quantity * p.pack;
        cases += p.quantity;
        if (p.family.includes("Bamboo") || /sheets|Egyptian|Ashley/.test(p.family)) increment(sizes, p.size, p.quantity);
      }
    }
    if (products.some((p) => !p.pack || !p.quantity)) partialBasketOrders++;
    else {
      basketCases.push(cases);
      increment(explicitCasesByBasket, cases <= 2 ? "1–2" : cases <= 5 ? "3–5" : cases <= 12 ? "6–12" : "13+");
    }
  }
  const signupEmails = new Map<string, string>();
  const signupKeys = new Set<string>();
  for (const row of signups) {
    const email = clean(row.Email!);
    const at = date(row.Date!);
    if (at) signupDates.push(at);
    else increment(anomalies, "Unparsed signup dates");
    const digits = phone(row.Phone!);
    const key = isEmailAddress(email) ? `email:${email}` : digits.length === 10 ? `phone:${digits}` : JSON.stringify(row);
    if (signupKeys.has(key)) increment(anomalies, "Repeated signup identities");
    signupKeys.add(key);
    if (isEmailAddress(email)) {
      if (!signupEmails.has(email) || (at && at < signupEmails.get(email)!)) signupEmails.set(email, at);
    } else increment(anomalies, "Signup rows without valid email");
  }
  const buyerData = [...buyers.values()];
  const repeated = buyerData.filter((buyer) => buyer.orders > 1);
  const linked = [...signupEmails].filter(([email]) => fulfilledEmails.has(email));
  const range = (dates: string[]) => { dates.sort(); return [dates[0] ?? null, dates.at(-1) ?? null]; };
  return {
    report: {
      orderRange: range(orderDates), signupRange: range(signupDates), rawOrders: orders.length, rawStatus, analyzedOrders: deduped.length - (anomalies["Test-product orders excluded"] ?? 0),
      status, valuesByStatus: Object.fromEntries([...statusValues].map(([k, v]) => [k, distribution(v)])), anomalies,
      fulfilled, delivered, withTracking, fulfilledValues: distribution(fulfilledAmounts), shippingCents,
      grossSensitivity: { lessThan10Dollars, largeOrders, largeOrderGrossCents, excludingLargestCents: fulfilledAmounts.reduce((sum, value) => sum + value, 0) - Math.max(0, ...fulfilledAmounts) },
      buyers: buyers.size, repeats: repeated.length, repeatOrders: repeated.reduce((sum, buyer) => sum + buyer.orders, 0),
      repeatGrossCents: repeated.reduce((sum, buyer) => sum + buyer.cents, 0),
      businessNameHints: buyerData.filter((buyer) => buyer.businessHint).length,
      buyerValues: distribution(buyerData.map((buyer) => buyer.cents)), partialBasketOrders,
      basketCases: distribution(basketCases), explicitCasesByBasket, sizes, families,
      states: Object.fromEntries(Object.entries(states).map(([k, v]) => [k, { ...v, buyers: v.buyers.size }])),
      signups: { raw: signups.length, unique: signupKeys.size, uniqueEmails: signupEmails.size, matchedAnyOrderEmail: [...signupEmails.keys()].filter((email) => allOrderEmails.has(email)).length,
        matchedFulfilledEmail: linked.length, signupOnOrBeforeFirstFulfilled: linked.filter(([email, at]) => at && at <= (signupBeforeByEmail.get(email) ?? "")).length },
    },
    historicalIdentities: [...historicalIdentities].sort(),
  };
}

export type SalesHistory = ReturnType<typeof analyzeSalesHistory>["report"];

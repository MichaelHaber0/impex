// Order reporting (ADR-0270): counts and totals by status, late and stuck orders, refunds, duplicate order ids,
// suspicious rows and customers with repeated problems. `today` is an input, so a report is reproducible.
import { dayToIso, formatMoney, parseDate, parseMoney } from "./money.ts";
import { md, table, type Report, type Skipped } from "./report.ts";
import type { ColumnSpec, Table } from "./table.ts";

/** A shop's orders export (E-851); a Shopify-style export's further line-item rows of an order are folded into it. */
export const ORDER_COLUMNS: ColumnSpec = {
  required: ["order_id", "date", "customer", "status", "total"], optional: ["promised_date", "shipped_date", "refund", "status_date", "cancelled_date"],
  aliases: {
    // A shop export names the order number "Name" (#1001); only read so when it also has line-item columns.
    order_id: ["order_number", "order_no", "order", "order_name", "order_reference", "order_ref", { name: "name", when: "lineitem_name" }, "id"],
    date: ["created_at", "order_date", "date_created", "created", "placed_at", "purchase_date", "ordered_at"],
    customer: ["customer_name", "customer_email", "email", "billing_name", "buyer", "client", "shipping_name"],
    status: ["fulfillment_status", "order_status", "state", "financial_status"],
    total: ["order_total", "grand_total", "total_amount", "total_price", "amount"],
    promised_date: ["promised_at", "ship_by", "ship_by_date", "due_date", "expected_ship_date", "estimated_delivery_date"],
    shipped_date: ["fulfilled_at", "shipped_at", "ship_date", "date_shipped", "dispatched_at", "dispatch_date"],
    refund: ["refunded_amount", "refund_amount", "refunded", "refunds", "amount_refunded"],
    status_date: ["updated_at", "status_updated_at", "last_updated"],
    cancelled_date: ["canceled_at", "cancelled_at", "cancel_date", "canceled_date", "cancellation_date"],
  },
  dates: ["date", "promised_date", "shipped_date", "status_date", "cancelled_date"],
  continuation: { key: "order_id", whenEmpty: ["total", "status"], fold: true },
};

export interface OrderOptions { today: number; stuckDays?: number }

const SHIPPED = /^(?:shipped|delivered|completed|complete|fulfilled|closed|dispatched)$/;
const ENDED = /^(?:cancel+ed|refunded|void(?:ed)?|returned)$/;

export interface OrderRow {
  line: number; id: string; date: number; customer: string; status: string; total: number;
  promised?: number; shipped?: number; refund?: number; statusSince: number; statusSinceAssumed: boolean;
}
export interface Problem { line: number; id: string; customer: string; kind: "late" | "stuck" | "refund" | "suspicious" | "shipped late"; detail: string }

export interface OrderResult {
  orders: OrderRow[]; byStatus: Array<{ status: string; count: number; total: number }>;
  late: Problem[]; stuck: Problem[]; refunds: Problem[]; suspicious: Problem[]; shippedLate: Problem[];
  duplicates: Array<{ id: string; lines: number[]; identical: boolean }>;
  repeatCustomers: Array<{ customer: string; problems: number; kinds: string[] }>;
  skipped: Skipped[]; today: number; stuckDays: number; refundTotal: number;
}

export function analyseOrders(t: Table, o: OrderOptions): OrderResult {
  const stuckDays = o.stuckDays ?? 7;
  const skipped: Skipped[] = [...t.skipped];
  const skip = (line: number, reason: string) => { skipped.push({ file: t.name, line, reason }); };
  const orders: OrderRow[] = [];
  const firstSeen = new Map<string, { line: number; key: string }>();
  const dups = new Map<string, { lines: number[]; identical: boolean }>();
  const suspicious: Problem[] = [];
  for (const { line, cells } of t.rows) {
    const id = cells.order_id ?? "";
    if (!id) { skip(line, "no order_id"); continue; }
    const key = JSON.stringify([cells.date, cells.customer, cells.status, cells.total, cells.refund ?? ""]);
    const prior = firstSeen.get(id);
    if (prior) {
      const d = dups.get(id) ?? { lines: [prior.line], identical: true };
      d.lines.push(line); d.identical = d.identical && prior.key === key;
      dups.set(id, d);
      continue; // the first row of an id is the one analysed
    }
    const date = parseDate(cells.date);
    if (date.kind !== "ok") { skip(line, `date: ${date.kind === "empty" ? "missing" : date.reason}`); continue; }
    const total = parseMoney(cells.total);
    if (total.kind !== "ok") { skip(line, `total: ${total.kind === "empty" ? "missing" : total.reason}`); continue; }
    const extra: Partial<OrderRow> = {};
    let bad = "";
    for (const [key, field] of [["promised_date", "promised"], ["shipped_date", "shipped"], ["status_date", "statusSince"]] as const) {
      const d = parseDate(cells[key]);
      if (d.kind === "bad") { bad = `${key}: ${d.reason}`; break; }
      if (d.kind === "ok") extra[field] = d.value;
    }
    const refund = parseMoney(cells.refund);
    if (!bad && refund.kind === "bad") bad = `refund: ${refund.reason}`;
    if (bad) { skip(line, bad); continue; }
    firstSeen.set(id, { line, key });
    const customer = cells.customer || "(no customer)";
    const row: OrderRow = {
      line, id, date: date.value, customer, status: cells.cancelled_date ? "cancelled" : (cells.status ?? "").toLowerCase() || "(no status)", total: total.value,
      ...(extra.promised !== undefined ? { promised: extra.promised } : {}),
      ...(extra.shipped !== undefined ? { shipped: extra.shipped } : {}),
      ...(refund.kind === "ok" ? { refund: refund.value } : {}),
      statusSince: extra.statusSince ?? date.value, statusSinceAssumed: extra.statusSince === undefined,
    };
    orders.push(row);
    const sus = (detail: string) => suspicious.push({ line, id, customer, kind: "suspicious", detail });
    if (row.total < 0) sus(`negative total ${formatMoney(row.total)}`);
    if (row.date > o.today) sus(`order date ${dayToIso(row.date)} is in the future`);
    if (row.shipped !== undefined && row.shipped < row.date) sus(`shipped ${dayToIso(row.shipped)} before it was ordered ${dayToIso(row.date)}`);
    if (row.shipped !== undefined && row.shipped > o.today) sus(`shipped date ${dayToIso(row.shipped)} is in the future`);
    if (row.refund !== undefined && row.refund < 0) sus(`negative refund ${formatMoney(row.refund)}`);
    if (row.refund !== undefined && row.total >= 0 && row.refund > row.total) sus(`refund ${formatMoney(row.refund)} is more than the total ${formatMoney(row.total)}`);
  }

  const late: Problem[] = [], stuck: Problem[] = [], refunds: Problem[] = [], shippedLate: Problem[] = [];
  let refundTotal = 0;
  const status = new Map<string, { count: number; total: number }>();
  for (const r of orders) {
    const s = status.get(r.status) ?? { count: 0, total: 0 };
    s.count++; s.total += r.total; status.set(r.status, s);
    const done = SHIPPED.test(r.status) || r.shipped !== undefined;
    const ended = ENDED.test(r.status);
    if (r.promised !== undefined && r.promised < o.today && !done && !ended) late.push({ line: r.line, id: r.id, customer: r.customer, kind: "late", detail: `promised ${dayToIso(r.promised)}, not shipped (${o.today - r.promised} day(s) late)` });
    if (r.promised !== undefined && r.shipped !== undefined && r.shipped > r.promised) shippedLate.push({ line: r.line, id: r.id, customer: r.customer, kind: "shipped late", detail: `promised ${dayToIso(r.promised)}, shipped ${dayToIso(r.shipped)}` });
    if (!done && !ended && o.today - r.statusSince > stuckDays) stuck.push({ line: r.line, id: r.id, customer: r.customer, kind: "stuck", detail: `"${md(r.status, 30)}" for ${o.today - r.statusSince} days${r.statusSinceAssumed ? " (counted from the order date: no status_date)" : ""}` });
    if (r.refund !== undefined && r.refund > 0) { refunds.push({ line: r.line, id: r.id, customer: r.customer, kind: "refund", detail: `refund ${formatMoney(r.refund)} of ${formatMoney(r.total)}` }); refundTotal += r.refund; }
    else if (/^refunded$/.test(r.status)) refunds.push({ line: r.line, id: r.id, customer: r.customer, kind: "refund", detail: `status refunded, amount not given` });
  }
  const per = new Map<string, { ids: Set<string>; kinds: Set<string> }>();
  for (const p of [...late, ...stuck, ...refunds, ...suspicious, ...shippedLate]) {
    const k = p.customer.toLowerCase();
    const e = per.get(k) ?? { ids: new Set(), kinds: new Set() };
    e.ids.add(p.id); e.kinds.add(p.kind); per.set(k, e);
  }
  const names = new Map(orders.map((r) => [r.customer.toLowerCase(), r.customer]));
  const repeatCustomers = [...per].filter(([k, e]) => e.ids.size >= 2 && k !== "(no customer)").map(([k, e]) => ({ customer: names.get(k) ?? k, problems: e.ids.size, kinds: [...e.kinds].sort() }))
    .sort((a, b) => b.problems - a.problems || a.customer.localeCompare(b.customer));
  return {
    orders, byStatus: [...status].map(([s, v]) => ({ status: s, ...v })).sort((a, b) => b.count - a.count || a.status.localeCompare(b.status)),
    late, stuck, refunds, suspicious, shippedLate, duplicates: [...dups].map(([id, d]) => ({ id, ...d })), repeatCustomers, skipped, today: o.today, stuckDays, refundTotal,
  };
}

const plines = (ps: Problem[]) => ps.map((p) => `- ${md(p.id, 30)} (line ${p.line}, ${md(p.customer, 40)}): ${p.detail}.`);

export function ordersReport(r: OrderResult): Report {
  const total = r.orders.reduce((s, o) => s + o.total, 0);
  return {
    title: "Order report",
    summary: [
      `${r.orders.length} order(s) analysed as of ${dayToIso(r.today)}, total ${formatMoney(total)}; ${r.skipped.length} row(s) skipped.`,
      `${r.late.length} late (promised date passed, not shipped), ${r.stuck.length} stuck (same open status over ${r.stuckDays} days), ${r.shippedLate.length} shipped after the promised date.`,
      `${r.refunds.length} refund(s), ${formatMoney(r.refundTotal)} refunded; ${r.duplicates.length} duplicate order id(s); ${r.suspicious.length} suspicious row(s).`,
      `${r.repeatCustomers.length} customer(s) with problems on two or more orders.`,
    ],
    sections: [
      { heading: "By status", lines: table(["Status", "Orders", "Total"], r.byStatus.map((s) => [md(s.status, 30), String(s.count), formatMoney(s.total)])) },
      { heading: "Late", lines: plines(r.late) },
      { heading: "Stuck", lines: plines(r.stuck) },
      { heading: "Shipped after the promised date", lines: plines(r.shippedLate) },
      { heading: "Refunds", lines: plines(r.refunds) },
      { heading: "Duplicate order ids", lines: r.duplicates.map((d) => `- ${md(d.id, 30)}: lines ${d.lines.join(", ")} (${d.identical ? "identical rows" : "rows DIFFER: check which is right"}); only line ${d.lines[0]} was counted.`) },
      { heading: "Suspicious rows", lines: plines(r.suspicious) },
      { heading: "Customers with repeated problems", lines: r.repeatCustomers.map((c) => `- ${md(c.customer, 40)}: ${c.problems} order(s) with problems (${c.kinds.join(", ")}).`) },
    ],
    skipped: r.skipped,
    assumptions: [
      "Shipped means status shipped/delivered/completed/fulfilled/closed/dispatched or a shipped_date; cancelled/refunded/void/returned orders (or a cancelled date) are never late or stuck.",
      `Stuck: an open status unchanged for more than ${r.stuckDays} days, counted from status_date, or from the order date where there is none.`,
      "The first row of a repeated order_id is analysed; the others are listed as duplicates.",
      "Totals are in the file's own currency; statuses are compared without case.",
    ],
    notes: [],
  };
}

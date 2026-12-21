// Inventory reporting (ADR-0270): daily sales velocity over a stated window, days of cover, an estimated stock-out
// date, a proposed reorder quantity, dead stock and impossible stock levels. A dry run: it proposes a reorder list and
// orders nothing. Velocity that was never measured is "unknown", never zero.
import { dayToIso, formatMoney, parseDate, parseMoney, parseNumber } from "./money.ts";
import { md, table, UNKNOWN, type Report, type Skipped } from "./report.ts";
import type { ColumnSpec, Table } from "./table.ts";

const SKU_ALIASES = ["variant_sku", "item_sku", "product_sku", "item_code", "product_code", "item_number", "item_no", "part_number"];
/** A stock export (E-851), such as a shop's inventory export (SKU, Title, On hand, Incoming). */
export const STOCK_COLUMNS: ColumnSpec = {
  required: ["sku", "name", "on_hand"], optional: ["reorder_point", "lead_time_days", "unit_cost", "on_order", "units_per_day"],
  aliases: {
    sku: SKU_ALIASES, name: ["title", "product_name", "item_name", "product", "item", "description"],
    on_hand: ["quantity_on_hand", "qty_on_hand", "on_hand_qty", "in_stock", "stock", "available", "quantity", "qty", "inventory"],
    reorder_point: ["reorder_level", "min_stock", "minimum_stock", "reorder_at"], lead_time_days: ["lead_time", "lead_days"],
    unit_cost: ["cost", "cost_per_item", "average_cost", "avg_cost", "cost_price"], on_order: ["incoming", "on_order_qty", "qty_on_order"],
  },
};
/** A sales export (E-851): sku, date, quantity per row; a shop's orders export works (Lineitem SKU, Created at, Lineitem quantity). */
export const SALES_COLUMNS: ColumnSpec = {
  required: ["sku", "date", "qty"], optional: ["order_id", "cancelled_date"],
  aliases: {
    sku: ["lineitem_sku", ...SKU_ALIASES], date: ["created_at", "order_date", "sale_date", "sold_at", "date_sold", "transaction_date", "paid_at"],
    qty: ["lineitem_quantity", "quantity", "qty_sold", "units_sold", "quantity_sold", "units", "sold"],
    order_id: [{ name: "name", when: "lineitem_name" }, "order_number", "order_no", "order"],
    cancelled_date: ["canceled_at", "cancelled_at", "cancel_date", "canceled_date", "cancellation_date"],
  },
  dates: ["date", "cancelled_date"],
  // Further line items of one order may leave the order's date (and cancellation) blank: they take them from the row above.
  continuation: { key: "order_id", whenEmpty: [], fill: ["date", "cancelled_date"] },
};

export interface InventoryOptions {
  /** Day number (days since 1970-01-01 UTC) of "today"; the window ends on it, inclusive. */
  today: number;
  windowDays?: number;
  defaultLeadTimeDays?: number;
  reviewDays?: number;
  safetyDays?: number;
}

export interface StockItem {
  line: number; sku: string; name: string; onHand: number; onOrder: number;
  reorderPoint?: number; leadTimeDays: number; leadTimeAssumed: boolean; unitCost?: number;
  /** Units sold in the window (sales file) or undefined when velocity came from units_per_day or is unknown. */
  unitsInWindow?: number;
  /** Units per day, or undefined when unknown. */
  velocity?: number;
  velocitySource: "sales" | "units_per_day" | "unknown";
  daysOfCover?: number; // undefined: unknown or no sales (see velocity)
  stockOutDate?: string;
  reorderQty?: number;
  atOrBelowReorderPoint?: boolean;
  dead: boolean;
  deadValue?: number;
}

export interface InventoryResult {
  items: StockItem[]; impossible: Array<{ line: number; sku: string; reason: string }>;
  skipped: Skipped[]; windowDays: number; reviewDays: number; safetyDays: number; defaultLeadTimeDays: number;
  today: number; salesGiven: boolean; unknownSkus: string[]; outsideWindow: number;
}

/** Round up to a whole unit with a small tolerance, so 8.0000000001 from float division is 8, not 9. */
const ceilQty = (x: number) => Math.ceil(x - 1e-9);

export function analyseInventory(stock: Table, sales: Table | undefined, o: InventoryOptions): InventoryResult {
  const windowDays = o.windowDays ?? 30, reviewDays = o.reviewDays ?? 7, safetyDays = o.safetyDays ?? 7, defLead = o.defaultLeadTimeDays ?? 14;
  const skipped: Skipped[] = [...stock.skipped, ...(sales?.skipped ?? [])]; // rows the reader could not use come first
  const impossible: InventoryResult["impossible"] = [];
  const skip = (file: string, line: number, reason: string) => { skipped.push({ file, line, reason }); };
  const first = o.today - windowDays + 1;

  const sold = new Map<string, number>();
  const unknownSkus = new Set<string>();
  let outsideWindow = 0;
  const stockSkus = new Set(stock.rows.map((r) => (r.cells.sku ?? "").toLowerCase()).filter(Boolean));
  if (sales) {
    for (const { line, cells } of sales.rows) {
      const sku = (cells.sku ?? "").toLowerCase();
      if (!sku) { skip(sales.name, line, "no sku"); continue; }
      if (cells.cancelled_date) { skip(sales.name, line, "the order was cancelled; not counted as a sale"); continue; }
      const d = parseDate(cells.date);
      if (d.kind !== "ok") { skip(sales.name, line, `date: ${d.kind === "empty" ? "missing" : d.reason}`); continue; }
      const q = parseNumber(cells.qty);
      if (q.kind !== "ok") { skip(sales.name, line, `qty: ${q.kind === "empty" ? "missing" : q.reason}`); continue; }
      if (q.value < 0) { skip(sales.name, line, "qty is negative (a return?); returns are not counted as sales"); continue; }
      if (d.value > o.today) { skip(sales.name, line, `date ${dayToIso(d.value)} is after today (${dayToIso(o.today)})`); continue; }
      if (!stockSkus.has(sku)) { unknownSkus.add(cells.sku!); continue; }
      if (d.value < first) { outsideWindow++; continue; }
      sold.set(sku, (sold.get(sku) ?? 0) + q.value);
    }
  }

  const items: StockItem[] = [];
  const seen = new Set<string>();
  for (const { line, cells } of stock.rows) {
    const sku = cells.sku ?? "";
    if (!sku) { skip(stock.name, line, "no sku"); continue; }
    if (seen.has(sku.toLowerCase())) { skip(stock.name, line, `sku ${sku} appears again (the first row was used)`); continue; }
    seen.add(sku.toLowerCase());
    const oh = parseNumber(cells.on_hand);
    if (oh.kind !== "ok") { impossible.push({ line, sku, reason: `on_hand ${oh.kind === "empty" ? "is missing" : oh.reason}` }); continue; }
    if (oh.value < 0) { impossible.push({ line, sku, reason: `on_hand is negative (${oh.value}): a counting or booking error` }); continue; }
    if (oh.value > 1e9) { impossible.push({ line, sku, reason: `on_hand ${oh.value} is not a plausible stock level` }); continue; }
    const fields: Record<string, number | undefined> = {};
    let bad = "";
    for (const key of ["reorder_point", "lead_time_days", "on_order", "units_per_day"] as const) {
      const v = parseNumber(cells[key]);
      if (v.kind === "bad") { bad = `${key}: ${v.reason}`; break; }
      if (v.kind === "ok" && v.value < 0) { bad = `${key} is negative`; break; }
      fields[key] = v.kind === "ok" ? v.value : undefined;
    }
    const uc = parseMoney(cells.unit_cost);
    if (!bad && uc.kind === "bad") bad = `unit_cost: ${uc.reason}`;
    if (!bad && uc.kind === "ok" && uc.value < 0) bad = "unit_cost is negative";
    if (bad) { skip(stock.name, line, bad); continue; }

    const lead = fields.lead_time_days ?? defLead;
    const item: StockItem = {
      line, sku, name: cells.name ?? "", onHand: oh.value, onOrder: fields.on_order ?? 0, leadTimeDays: lead,
      leadTimeAssumed: fields.lead_time_days === undefined, velocitySource: "unknown", dead: false,
      ...(fields.reorder_point !== undefined ? { reorderPoint: fields.reorder_point, atOrBelowReorderPoint: oh.value <= fields.reorder_point } : {}),
      ...(uc.kind === "ok" ? { unitCost: uc.value } : {}),
    };
    // demand over a horizon of h days = units * h / window (sales file) or units_per_day * h
    let demand: ((h: number) => number) | undefined;
    if (sales) {
      const units = sold.get(sku.toLowerCase()) ?? 0;
      item.unitsInWindow = units;
      item.velocity = units / windowDays;
      item.velocitySource = "sales";
      demand = (h) => (units * h) / windowDays;
      if (units === 0) {
        item.dead = oh.value > 0;
        if (item.dead && item.unitCost !== undefined) item.deadValue = Math.round(oh.value * item.unitCost);
      }
    } else if (fields.units_per_day !== undefined) {
      const v = fields.units_per_day;
      item.velocity = v; item.velocitySource = "units_per_day";
      demand = (h) => v * h;
    }
    if (demand && item.velocity! > 0) {
      item.daysOfCover = Math.floor((oh.value / item.velocity!) * 10 + 1e-9) / 10;
      const outDay = o.today + Math.floor(oh.value / item.velocity! + 1e-9);
      // Past the calendar (a slow mover with a huge stock): no date, not a RangeError that stops the whole analysis.
      if (Number.isSafeInteger(outDay) && outDay < 2_932_896) item.stockOutDate = dayToIso(outDay);
      const need = demand(lead + reviewDays) + demand(safetyDays);
      item.reorderQty = Math.max(0, ceilQty(need - oh.value - item.onOrder));
    } else if (demand) {
      item.reorderQty = 0; // no sales in the window: nothing to replace
    }
    items.push(item);
  }
  return { items, impossible, skipped, windowDays, reviewDays, safetyDays, defaultLeadTimeDays: defLead, today: o.today, salesGiven: Boolean(sales), unknownSkus: [...unknownSkus], outsideWindow };
}

const qty = (n: number | undefined) => (n === undefined ? UNKNOWN : Number.isInteger(n) ? String(n) : n.toFixed(2));

export function inventoryReport(r: InventoryResult): Report {
  const reorder = r.items.filter((i) => (i.reorderQty ?? 0) > 0);
  const dead = r.items.filter((i) => i.dead);
  const deadKnown = dead.filter((i) => i.deadValue !== undefined).reduce((s, i) => s + i.deadValue!, 0);
  const deadUnknown = dead.filter((i) => i.deadValue === undefined).length;
  const unknownVel = r.items.filter((i) => i.velocitySource === "unknown");
  const atPoint = r.items.filter((i) => i.atOrBelowReorderPoint);
  const fromIso = dayToIso(r.today - r.windowDays + 1), toIso = dayToIso(r.today);
  return {
    title: "Inventory report",
    summary: [
      `${r.items.length} item(s) analysed; sales window ${fromIso} to ${toIso} (${r.windowDays} days)${r.salesGiven ? "" : ": no sales file, velocity from units_per_day where given"}.`,
      `${reorder.length} item(s) on the proposed reorder list; ${atPoint.length} at or below their reorder point. This is a proposal: nothing was ordered.`,
      `${dead.length} dead-stock item(s) (no sales in the window), ${formatMoney(deadKnown)} tied up${deadUnknown ? ` plus ${deadUnknown} item(s) of unknown value (no unit_cost)` : ""}.`,
      `${r.impossible.length} impossible stock level(s); ${unknownVel.length} item(s) with unknown velocity.`,
    ],
    sections: [
      { heading: "Items", lines: table(["SKU", "Name", "On hand", "On order", "Units/day", "Days of cover", "Stock-out (est.)", "Lead time", "Reorder qty"], r.items.map((i) => [
        md(i.sku, 30), md(i.name, 40), qty(i.onHand), qty(i.onOrder),
        i.velocity === undefined ? UNKNOWN : i.velocity.toFixed(2),
        i.velocity === undefined ? UNKNOWN : i.velocity === 0 ? "no sales" : i.daysOfCover!.toFixed(1),
        i.stockOutDate ?? (i.velocity === 0 ? "none (no sales)" : UNKNOWN),
        `${i.leadTimeDays}d${i.leadTimeAssumed ? " (assumed)" : ""}`,
        qty(i.reorderQty),
      ])) },
      { heading: "Proposed reorder list (not ordered)", lines: reorder.map((i) => `- ${md(i.sku, 30)} ${md(i.name, 40)}: ${i.reorderQty} unit(s)${i.unitCost !== undefined ? `, about ${formatMoney(Math.round(i.reorderQty! * i.unitCost))} at unit cost` : ", cost unknown"}; stock-out estimated ${i.stockOutDate ?? UNKNOWN}${i.leadTimeAssumed ? `; lead time assumed ${i.leadTimeDays} days` : ""}.`) },
      { heading: "At or below the reorder point", lines: atPoint.map((i) => `- ${md(i.sku, 30)}: on hand ${qty(i.onHand)}, reorder point ${qty(i.reorderPoint)}, on order ${qty(i.onOrder)}; proposed reorder ${qty(i.reorderQty)}.`) },
      { heading: "Dead stock (no sales in the window)", lines: dead.map((i) => `- ${md(i.sku, 30)} ${md(i.name, 40)}: ${qty(i.onHand)} on hand, value ${i.deadValue === undefined ? UNKNOWN : formatMoney(i.deadValue)}.`) },
      { heading: "Impossible or missing stock levels (not analysed)", lines: r.impossible.map((i) => `- line ${i.line} ${md(i.sku, 30)}: ${md(i.reason, 120)}.`) },
    ],
    skipped: r.skipped,
    assumptions: [
      `Velocity = units sold from ${fromIso} to ${toIso} / ${r.windowDays} days${r.salesGiven ? "" : " (or units_per_day from the stock file)"}; an item with no velocity data is unknown, not zero.`,
      `Reorder qty = ceil(velocity x (lead time + ${r.reviewDays} review days) + safety stock (velocity x ${r.safetyDays} days) - on hand - on order), at least 0.`,
      `Lead time ${r.defaultLeadTimeDays} days where the file gives none (marked "assumed").`,
      "Stock-out date = today + whole days of cover, if sales continue at the window's rate. An estimate, not a forecast.",
    ],
    notes: [
      ...(r.unknownSkus.length ? [`Sales rows for SKUs not in the stock file were not counted: ${r.unknownSkus.slice(0, 10).map((s) => md(s, 30)).join(", ")}${r.unknownSkus.length > 10 ? ", ..." : ""}.`] : []),
      ...(r.outsideWindow ? [`${r.outsideWindow} sales row(s) before the window were not counted.`] : []),
    ],
  };
}

/** The proposed reorder list as CSV rows (sku, name, reorder_qty, unit_cost, est_cost, stock_out_estimate). */
export function reorderRows(r: InventoryResult): Array<Array<string | number | undefined>> {
  return r.items.filter((i) => (i.reorderQty ?? 0) > 0).map((i) => [i.sku, i.name, i.reorderQty, i.unitCost === undefined ? UNKNOWN : formatMoney(i.unitCost), i.unitCost === undefined ? UNKNOWN : formatMoney(Math.round(i.reorderQty! * i.unitCost)), i.stockOutDate ?? UNKNOWN]);
}

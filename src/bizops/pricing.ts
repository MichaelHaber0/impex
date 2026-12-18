// Pricing analysis (ADR-0270): margin and markup per item, items under the owner's minimum margin, the position against
// a competitor's price, and a SUGGESTED price inside explicit bounds. Deterministic integer-cent arithmetic; it applies
// nothing. Without elasticity data the effect on units sold is "unknown" and no revenue forecast is given.
import { formatMoney, parseMoney, parseNumber, pct } from "./money.ts";
import { md, pctText, table, UNKNOWN, type Report, type Skipped } from "./report.ts";
import type { ColumnSpec, Table } from "./table.ts";

/** A products export (E-851), such as a shop's products export (Variant SKU, Title, Cost per item, Variant Price). */
export const PRICING_COLUMNS: ColumnSpec = {
  required: ["sku", "name", "cost", "price"], optional: ["competitor_price", "units_sold", "min_margin_pct"],
  aliases: {
    sku: ["variant_sku", "item_sku", "product_sku", "item_code", "product_code", "item_number"],
    name: ["title", "product_name", "item_name", "product", "item"],
    cost: ["cost_per_item", "unit_cost", "cost_price", "purchase_price", "cogs", "average_cost"],
    price: ["variant_price", "sale_price", "selling_price", "retail_price", "unit_price", "list_price"],
    competitor_price: ["competitor", "comp_price", "competitor_prices", "market_price"],
    units_sold: ["qty_sold", "quantity_sold", "sold", "sales_qty", "units"], min_margin_pct: ["min_margin", "minimum_margin", "target_margin"],
  },
};

export interface PricingOptions {
  /** The owner's minimum margin in percent of price, for rows without their own min_margin_pct. Undefined: unknown. */
  minMarginPct?: number;
  /** The largest change a suggestion may make, in percent of the current price (default 10). */
  maxChangePct?: number;
}

export interface PricedItem {
  line: number; sku: string; name: string;
  cost: number; price: number; competitor?: number; unitsSold?: number; minMarginPct?: number;
  marginPct: number; markupPct?: number;
  underMinimum?: boolean;
  /** Against the competitor: "above" | "below" | "equal", with the difference in percent of the competitor's price. */
  vsCompetitor?: { position: "above" | "below" | "equal"; diffPct: number };
  /** Lowest price that meets the minimum margin (or cost when no minimum is known). */
  floor: number;
  suggested?: number;
  /** Why the suggestion is what it is, or why there is none. */
  reason: string;
  /** Margin per unit at the suggested price minus today's. */
  marginChangePerUnit?: number;
  suggestedMarginPct?: number;
}

export interface PricingResult { items: PricedItem[]; skipped: Skipped[]; maxChangePct: number; minMarginDefault?: number }

/** ceil(a / b) for positive integers, exact. */
const ceilDiv = (a: number, b: number) => Math.floor((a + b - 1) / b);

export function analysePricing(t: Table, o: PricingOptions = {}): PricingResult {
  const maxChange = o.maxChangePct ?? 10;
  const skipped: Skipped[] = [...t.skipped];
  const items: PricedItem[] = [];
  const seen = new Set<string>();
  const skip = (line: number, reason: string) => { skipped.push({ file: t.name, line, reason }); };
  for (const { line, cells } of t.rows) {
    const sku = cells.sku ?? "";
    if (!sku) { skip(line, "no sku"); continue; }
    if (seen.has(sku.toLowerCase())) { skip(line, `sku ${sku} appears again (the first row was used)`); continue; }
    const cost = parseMoney(cells.cost), price = parseMoney(cells.price);
    if (cost.kind !== "ok") { skip(line, `cost: ${cost.kind === "empty" ? "missing" : cost.reason}`); continue; }
    if (price.kind !== "ok") { skip(line, `price: ${price.kind === "empty" ? "missing" : price.reason}`); continue; }
    if (cost.value < 0) { skip(line, "cost is negative"); continue; }
    if (price.value <= 0) { skip(line, "price is zero or negative"); continue; }
    const comp = parseMoney(cells.competitor_price);
    if (comp.kind === "bad") { skip(line, `competitor_price: ${comp.reason}`); continue; }
    if (comp.kind === "ok" && comp.value <= 0) { skip(line, "competitor_price is zero or negative"); continue; }
    const units = parseNumber(cells.units_sold);
    if (units.kind === "bad") { skip(line, `units_sold: ${units.reason}`); continue; }
    if (units.kind === "ok" && units.value < 0) { skip(line, "units_sold is negative"); continue; }
    const minRow = parseNumber(cells.min_margin_pct, { percent: true });
    if (minRow.kind === "bad") { skip(line, `min_margin_pct: ${minRow.reason}`); continue; }
    const minMargin = minRow.kind === "ok" ? minRow.value : o.minMarginPct;
    if (minMargin !== undefined && (minMargin < 0 || minMargin >= 100)) { skip(line, "min_margin_pct must be at least 0 and below 100"); continue; }
    seen.add(sku.toLowerCase());

    const c = cost.value, p = price.value;
    const marginPct = pct(p - c, p)!;
    const item: PricedItem = {
      line, sku, name: cells.name ?? "", cost: c, price: p, marginPct, floor: c, reason: "",
      ...(comp.kind === "ok" ? { competitor: comp.value } : {}),
      ...(units.kind === "ok" ? { unitsSold: units.value } : {}),
      ...(minMargin !== undefined ? { minMarginPct: minMargin } : {}),
      ...(c > 0 ? { markupPct: pct(p - c, c)! } : {}),
    };
    // The floor: the lowest whole-cent price whose margin is at least the minimum. Basis points keep it exact.
    if (minMargin !== undefined) {
      const bp = Math.min(9999, Math.ceil(minMargin * 100 - 1e-9)); // percent to basis points; rounded up, so the floor is never below the owner's minimum
      item.floor = Math.max(c, ceilDiv(c * 10_000, 10_000 - bp));
      item.underMinimum = p < item.floor;
    }
    if (comp.kind === "ok") {
      const d = pct(p - comp.value, comp.value)!;
      item.vsCompetitor = { position: p > comp.value ? "above" : p < comp.value ? "below" : "equal", diffPct: d };
    }
    const lo = ceilDiv(p * (100 - maxChange), 100), hi = Math.floor((p * (100 + maxChange)) / 100);
    let target = p, why = "no change: nothing in the data argues for one";
    if (item.underMinimum) { target = item.floor; why = `raise to the minimum-margin price ${formatMoney(item.floor)}`; }
    else if (comp.kind === "ok" && p > comp.value) { target = Math.max(comp.value, item.floor); why = target === comp.value ? "move toward the competitor's price" : "move toward the competitor, stopped at the minimum-margin price"; }
    else if (comp.kind === "ok" && p < comp.value) { target = comp.value; why = "room to move up toward the competitor's price"; }
    else if (minMargin === undefined) why = "no change: no competitor price and no minimum margin given";
    if (item.floor > hi) {
      item.reason = `no suggestion within ±${maxChange}%: the minimum margin needs ${formatMoney(item.floor)} (${pctText(pct(item.floor - p, p))} change)`;
    } else {
      const s = Math.max(Math.min(target, hi), lo, item.floor);
      item.suggested = s;
      item.reason = s !== target ? `${why} (limited to ±${maxChange}%)` : why;
      item.marginChangePerUnit = s - p;
      item.suggestedMarginPct = pct(s - c, s)!;
    }
    items.push(item);
  }
  return { items, skipped, maxChangePct: maxChange, ...(o.minMarginPct !== undefined ? { minMarginDefault: o.minMarginPct } : {}) };
}

export function pricingReport(r: PricingResult): Report {
  const under = r.items.filter((i) => i.underMinimum);
  const unknownMin = r.items.filter((i) => i.minMarginPct === undefined);
  const changes = r.items.filter((i) => i.suggested !== undefined && i.suggested !== i.price);
  const none = r.items.filter((i) => i.suggested === undefined);
  const rows = r.items.map((i) => [
    md(i.sku, 30), md(i.name, 40), formatMoney(i.cost), formatMoney(i.price), pctText(i.marginPct), pctText(i.markupPct),
    i.minMarginPct === undefined ? UNKNOWN : `${i.minMarginPct}%`,
    i.competitor === undefined ? UNKNOWN : `${formatMoney(i.competitor)} (${i.vsCompetitor!.position}${i.vsCompetitor!.position === "equal" ? "" : ` ${pctText(Math.abs(i.vsCompetitor!.diffPct))}`})`,
    i.suggested === undefined ? "none" : formatMoney(i.suggested),
    md(i.reason, 120),
  ]);
  return {
    title: "Pricing analysis",
    summary: [
      `${r.items.length} item(s) analysed, ${r.skipped.length} row(s) skipped.`,
      `${under.length} item(s) under the minimum margin${unknownMin.length ? `; the minimum margin is unknown for ${unknownMin.length} item(s)` : ""}.`,
      `${r.items.filter((i) => i.vsCompetitor?.position === "above").length} priced above the competitor, ${r.items.filter((i) => i.vsCompetitor?.position === "below").length} below, ${r.items.filter((i) => i.competitor === undefined).length} without a competitor price.`,
      `${changes.length} suggested price change(s)${none.length ? `; ${none.length} item(s) cannot reach the minimum margin within ±${r.maxChangePct}%` : ""}. These are suggestions only: nothing was changed.`,
    ],
    sections: [
      { heading: "Items", lines: table(["SKU", "Name", "Cost", "Price", "Margin", "Markup", "Min margin", "Competitor", "Suggested", "Why"], rows) },
      { heading: "Under the minimum margin", lines: under.map((i) => `- ${md(i.sku, 30)} ${md(i.name, 40)}: margin ${pctText(i.marginPct)}, minimum ${i.minMarginPct}%, needs at least ${formatMoney(i.floor)}.`) },
      { heading: "Expected effect of the suggestions (estimates)", lines: changes.map((i) => `- ${md(i.sku, 30)}: ${formatMoney(i.price)} -> ${formatMoney(i.suggested!)}; margin per unit ${i.marginChangePerUnit! >= 0 ? "+" : ""}${formatMoney(i.marginChangePerUnit!)} (margin ${pctText(i.marginPct)} -> ${pctText(i.suggestedMarginPct)}); effect on units sold: ${UNKNOWN} (no elasticity data), so no revenue forecast.`) },
    ],
    skipped: r.skipped,
    assumptions: [
      "Margin = (price - cost) / price; markup = (price - cost) / cost; amounts in the file's own currency.",
      `A suggestion never goes below the minimum-margin price (or below cost when no minimum is known) and never moves more than ±${r.maxChangePct}% from today's price; prices are whole cents.`,
      "Rule: under the minimum margin -> raise to it; above the competitor -> move toward it; below the competitor -> move up toward it; otherwise no change.",
      r.minMarginDefault !== undefined ? `Rows without min_margin_pct use the owner's minimum of ${r.minMarginDefault}%.` : "Rows without min_margin_pct have no minimum margin (shown as unknown); their floor is cost.",
      "No elasticity data: how many units would sell at another price is unknown.",
    ],
    notes: [],
  };
}

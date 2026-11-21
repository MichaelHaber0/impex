// Charts (ADR-0072): a bar, line or pie chart of a table, drawn as SVG by hand (no library), saved as .svg or as a
// small .html page that looks right on a phone. Part of data_table: group and sum first, then chart the result.
import type { Cell, Table } from "./data.ts";

export interface ChartSpec { type: "bar" | "line" | "pie"; x: string; y: string; title?: string }

const COLORS = ["#2563eb", "#f59e0b", "#10b981", "#ef4444", "#8b5cf6", "#06b6d4", "#ec4899", "#84cc16", "#f97316", "#64748b"];
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const num = (v: Cell): number | undefined => (typeof v === "number" ? v : v !== null && /^-?\d+(\.\d+)?$/.test(String(v).trim()) ? Number(v) : undefined);

/** Round numbers for the axis: 0, 25, 50 ... */
function niceMax(max: number): { top: number; step: number } {
  if (max <= 0) return { top: 1, step: 0.25 };
  const raw = max / 5;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  return { top: step * Math.ceil(max / step), step };
}
const fmt = (n: number) => (Math.abs(n) >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : Math.abs(n) >= 1e4 ? `${+(n / 1e3).toFixed(1)}k` : `${+n.toFixed(2)}`);

export function chartSvg(t: Table, spec: ChartSpec): string {
  const xi = t.columns.findIndex((c) => c.toLowerCase() === spec.x.toLowerCase());
  const yi = t.columns.findIndex((c) => c.toLowerCase() === spec.y.toLowerCase());
  if (xi < 0 || yi < 0) throw new Error(`Chart columns not found: x "${spec.x}", y "${spec.y}". The columns are: ${t.columns.join(", ")}.`);
  const points = t.rows.map((r) => ({ label: r[xi] === null ? "(blank)" : String(r[xi]), value: num(r[yi] ?? null) })).filter((p): p is { label: string; value: number } => p.value !== undefined).slice(0, 40);
  if (!points.length) throw new Error(`"${spec.y}" has no numbers to chart.`);
  const W = 800, H = 460, title = spec.title ?? `${spec.y} by ${spec.x}`;
  const head = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="Helvetica, Arial, sans-serif"><rect width="${W}" height="${H}" fill="#fff"/><text x="${W / 2}" y="30" text-anchor="middle" font-size="20" font-weight="600" fill="#0f172a">${esc(short(title, 70))}</text>`;
  if (spec.type === "pie") {
    const pos = points.filter((p) => p.value > 0);
    const total = pos.reduce((s, p) => s + p.value, 0);
    if (!total) throw new Error("A pie chart needs positive numbers.");
    const cx = 260, cy = 250, r = 170;
    let a = -Math.PI / 2;
    const slices = pos.map((p, i) => {
      const da = (p.value / total) * Math.PI * 2;
      const x1 = cx + r * Math.cos(a), y1 = cy + r * Math.sin(a);
      a += da;
      const x2 = cx + r * Math.cos(a), y2 = cy + r * Math.sin(a);
      const d = pos.length === 1 ? `M${cx - r},${cy}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0` : `M${cx},${cy}L${x1.toFixed(1)},${y1.toFixed(1)}A${r},${r} 0 ${da > Math.PI ? 1 : 0},1 ${x2.toFixed(1)},${y2.toFixed(1)}Z`;
      return `<path d="${d}" fill="${COLORS[i % COLORS.length]}" stroke="#fff" stroke-width="2"/>`;
    }).join("");
    const legend = pos.slice(0, 14).map((p, i) => `<rect x="480" y="${80 + i * 24}" width="14" height="14" rx="3" fill="${COLORS[i % COLORS.length]}"/><text x="502" y="${92 + i * 24}" font-size="14" fill="#334155">${esc(short(p.label, 24))}: ${fmt(p.value)} (${Math.round((p.value / total) * 100)}%)</text>`).join("");
    return `${head}${slices}${legend}</svg>`;
  }
  const L = 70, R = 30, T = 60, B = 100, pw = W - L - R, ph = H - T - B;
  const max = Math.max(0, ...points.map((p) => p.value)), min = Math.min(0, ...points.map((p) => p.value));
  // The axis reaches only as far below zero as the data does: one small negative must not halve the chart.
  const { step } = niceMax(max - min);
  const top = Math.max(step, Math.ceil(max / step) * step);
  const lo = Math.floor(min / step) * step;
  const yOf = (v: number) => T + ph - ((v - lo) / (top - lo)) * ph;
  let grid = "";
  for (let v = lo; v <= top + 1e-9; v += step) grid += `<line x1="${L}" x2="${W - R}" y1="${yOf(v).toFixed(1)}" y2="${yOf(v).toFixed(1)}" stroke="#e2e8f0"/><text x="${L - 8}" y="${(yOf(v) + 4).toFixed(1)}" text-anchor="end" font-size="12" fill="#64748b">${fmt(v)}</text>`;
  const band = pw / points.length;
  const labels = points.map((p, i) => {
    const x = L + band * (i + 0.5);
    return `<text x="${x.toFixed(1)}" y="${T + ph + 16}" font-size="12" fill="#334155" text-anchor="end" transform="rotate(-35 ${x.toFixed(1)} ${T + ph + 16})">${esc(short(p.label, 16))}</text>`;
  }).join("");
  let marks: string;
  if (spec.type === "bar") {
    marks = points.map((p, i) => {
      const x = L + band * i + band * 0.15, w = band * 0.7, y0 = yOf(0), y1 = yOf(p.value);
      return `<rect x="${x.toFixed(1)}" y="${Math.min(y0, y1).toFixed(1)}" width="${w.toFixed(1)}" height="${Math.abs(y0 - y1).toFixed(1)}" rx="3" fill="${COLORS[0]}"/>` +
        (points.length <= 15 ? `<text x="${(x + w / 2).toFixed(1)}" y="${(p.value < 0 ? Math.max(y0, y1) + 15 : Math.min(y0, y1) - 5).toFixed(1)}" text-anchor="middle" font-size="12" fill="#0f172a">${fmt(p.value)}</text>` : "");
    }).join("");
  } else {
    const pts = points.map((p, i) => `${(L + band * (i + 0.5)).toFixed(1)},${yOf(p.value).toFixed(1)}`);
    marks = `<polyline points="${pts.join(" ")}" fill="none" stroke="${COLORS[0]}" stroke-width="3" stroke-linejoin="round"/>` + pts.map((p) => `<circle cx="${p.split(",")[0]}" cy="${p.split(",")[1]}" r="4" fill="${COLORS[0]}"/>`).join("");
  }
  return `${head}${grid}<line x1="${L}" x2="${W - R}" y1="${yOf(0).toFixed(1)}" y2="${yOf(0).toFixed(1)}" stroke="#94a3b8"/>${marks}${labels}<text x="${L + pw / 2}" y="${H - 8}" text-anchor="middle" font-size="13" fill="#64748b">${esc(spec.x)}</text></svg>`;
}

/** The chart as a page: readable on a phone, the SVG scales to the screen. */
export function chartPage(svg: string, title: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title><style>body{margin:0;padding:16px;background:#f8fafc;font-family:Helvetica,Arial,sans-serif}svg{width:100%;height:auto;max-width:900px;display:block;margin:auto;border-radius:12px;box-shadow:0 2px 12px rgba(0,0,0,.08)}</style></head><body>${svg}</body></html>`;
}

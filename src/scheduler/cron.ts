// Cron schedules (ADR-0049): the standard five fields, minute hour day-of-month month day-of-week, read in the
// process's local time zone (IMPEX runs on Michael's, so "0 7 * * *" stays 7:00 across daylight saving).
// Supports *, lists (1,3), ranges (1-5), steps (*/15, 0-30/10) and names (mon-fri, jan-dec). No dependency.

const NAMES: Record<string, number> = {
  sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6,
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};
const FIELDS = [
  { name: "minute", min: 0, max: 59 },
  { name: "hour", min: 0, max: 23 },
  { name: "day of month", min: 1, max: 31 },
  { name: "month", min: 1, max: 12 },
  { name: "day of week", min: 0, max: 7 },
] as const;

export interface Cron { minute: Set<number>; hour: Set<number>; dom: Set<number>; month: Set<number>; dow: Set<number>; domAny: boolean; dowAny: boolean }

const ALIASES: Record<string, string> = { "@hourly": "0 * * * *", "@daily": "0 0 * * *", "@midnight": "0 0 * * *", "@weekly": "0 0 * * 0", "@monthly": "0 0 1 * *", "@yearly": "0 0 1 1 *", "@annually": "0 0 1 1 *" };

function field(text: string, f: (typeof FIELDS)[number]): Set<number> {
  const out = new Set<number>();
  const num = (s: string) => {
    const n = NAMES[s.toLowerCase()] ?? (/^\d+$/.test(s) ? Number(s) : NaN);
    if (!Number.isInteger(n) || n < f.min || n > f.max) throw new Error(`Bad ${f.name} in cron: "${s}" (allowed ${f.min}-${f.max}).`);
    return n;
  };
  for (const part of text.split(",")) {
    const [range, stepText] = part.split("/");
    const step = stepText === undefined ? 1 : Number(stepText);
    if (!Number.isInteger(step) || step < 1) throw new Error(`Bad step in cron: "${part}".`);
    let lo: number, hi: number;
    if (range === "*") [lo, hi] = [f.min, f.max];
    else if (range!.includes("-")) { const [a, b] = range!.split("-"); lo = num(a!); hi = num(b!); }
    else { lo = num(range!); hi = stepText === undefined ? lo : f.max; }
    if (lo > hi) throw new Error(`Bad range in cron: "${part}".`);
    for (let v = lo; v <= hi; v += step) out.add(v);
  }
  return out;
}

export function parseCron(expr: string): Cron {
  const text = ALIASES[expr.trim().toLowerCase()] ?? expr.trim();
  const parts = text.split(/\s+/);
  if (parts.length !== 5) throw new Error(`A cron schedule has 5 fields (minute hour day month weekday), got "${expr}".`);
  const [m, h, dom, mon, dow] = parts.map((p, i) => field(p, FIELDS[i]!));
  if (dow!.has(7)) dow!.add(0); // 7 is Sunday too
  return { minute: m!, hour: h!, dom: dom!, month: mon!, dow: dow!, domAny: parts[2] === "*", dowAny: parts[4] === "*" };
}

/** The first moment strictly after `after` (ms) that the schedule matches, in local time. */
export function nextCron(expr: string | Cron, after: number): number {
  const c = typeof expr === "string" ? parseCron(expr) : expr;
  const d = new Date(after);
  d.setSeconds(0, 0);
  d.setMinutes(d.getMinutes() + 1);
  const limit = after + 4 * 366 * 86_400_000;
  while (d.getTime() <= limit) {
    if (!c.month.has(d.getMonth() + 1)) { d.setMonth(d.getMonth() + 1, 1); d.setHours(0, 0, 0, 0); continue; }
    // Standard cron: when both day fields are restricted, either one matching is enough.
    const domOk = c.dom.has(d.getDate()), dowOk = c.dow.has(d.getDay());
    const dayOk = c.domAny && c.dowAny ? true : c.domAny ? dowOk : c.dowAny ? domOk : domOk || dowOk;
    if (!dayOk) { d.setDate(d.getDate() + 1); d.setHours(0, 0, 0, 0); continue; }
    if (!c.hour.has(d.getHours())) { d.setHours(d.getHours() + 1, 0, 0, 0); continue; }
    if (!c.minute.has(d.getMinutes())) { d.setMinutes(d.getMinutes() + 1, 0, 0); continue; }
    return d.getTime();
  }
  throw new Error("That cron schedule never runs.");
}

/** A cron schedule in plain words, for the common shapes; otherwise the expression itself. */
export function describeCron(expr: string): string {
  const parts = (ALIASES[expr.trim().toLowerCase()] ?? expr.trim()).split(/\s+/);
  const [m, h, dom, mon, dow] = parts;
  const at = /^\d+$/.test(m ?? "") && /^\d+$/.test(h ?? "") ? `${Number(h) % 12 || 12}:${String(m).padStart(2, "0")} ${Number(h) < 12 ? "AM" : "PM"}` : undefined;
  if (at && dom === "*" && mon === "*") {
    if (dow === "*") return `every day at ${at}`;
    if (dow === "1-5" || /^mon-fri$/i.test(dow ?? "")) return `weekdays at ${at}`;
    if (dow === "0,6" || dow === "6,0" || /^(sat,sun|sun,sat)$/i.test(dow ?? "")) return `weekends at ${at}`;
  }
  return `cron "${expr}"`;
}

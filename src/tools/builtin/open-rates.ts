// What money is worth in other money (E-1852, ADR-0400): Frankfurter's daily rates, taken from the central banks. No key, no price,
// free for commercial use too, over 200 currencies, the large coins, and gold and silver by the ounce. The older list both lines
// knew had 30. The answer is numbers and IMPEX's own words, never the service's, so it does not taint a task.
import { moneyCode } from "../../shared/money-words.ts";
import { NotAttempted } from "../outcome.ts";
import { readCapped } from "./fetch-url.ts";

const SERVICE = "https://api.frankfurter.dev/v2/rate";
const OUNCES: Record<string, string> = { XAU: " (troy ounce of gold)", XAG: " (troy ounce of silver)", XPT: " (troy ounce of platinum)", XPD: " (troy ounce of palladium)" };
/** Twelve digits first: 250 × 0.9357 is 233.92499999999998 in the machine, and 233.93 on paper. */
const money = (v: number) => Number(v.toPrecision(12)).toLocaleString("en-US", v >= 1 ? { maximumFractionDigits: 2 } : { maximumSignificantDigits: 4 });

export async function convert(i: { from: string; to: string; amount?: number | undefined }, via: typeof fetch, signal: AbortSignal): Promise<string> {
  const code = (said: string) => { const c = moneyCode(said); if (!c) throw new NotAttempted(`“${said}” is no currency I know. Give the three-letter currency code, such as USD, EUR or ILS.`); return c; };
  const from = code(i.from), to = code(i.to), amount = i.amount ?? 1, much = amount.toLocaleString("en-US", { maximumFractionDigits: 8 });
  if (from === to) return `${much} ${from}: both are the same currency.`;
  const res = await via(`${SERVICE}/${from}/${to}`, { headers: { "user-agent": "IMPEX/1.0 (personal assistant)", accept: "application/json" }, signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]) });
  if (!res.ok && res.status !== 404 && res.status !== 422) throw new Error(`The rate service answered HTTP ${res.status}.`);
  const a = (res.ok ? JSON.parse((await readCapped(res, 20_000)).text) : {}) as { date?: unknown; rate?: unknown };
  if (typeof a.rate !== "number" || !(a.rate > 0)) throw new Error(`There is no rate for ${from} to ${to}. Check both currency codes.`);
  const rate = a.rate.toLocaleString("en-US", { maximumSignificantDigits: 6 }), one = amount === 1 ? "" : `1 ${from} = ${rate} ${to}, `;
  return `${much} ${from}${OUNCES[from] ?? ""} = ${amount === 1 ? rate : money(amount * a.rate)} ${to}${OUNCES[to] ?? ""} (${one}daily rate${/^\d{4}-\d\d-\d\d$/.test(String(a.date)) ? ` of ${String(a.date)}` : ""}). Not a live price; a bank or card takes a little more.`;
}

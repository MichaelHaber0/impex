// Money in other money (E-1852, ADR-0400). The rate service is a stand-in, in the shape of its real answers of 2026-12-24.
import { test } from "node:test";
import assert from "node:assert/strict";
import { convert } from "../../src/tools/builtin/open-rates.ts";
import { MONEY_WORDS, moneyCode } from "../../src/shared/money-words.ts";

const signal = new AbortController().signal;
function rates(answer: Record<string, unknown>, status = 200) {
  const asked: string[] = [];
  const via = (async (u: string | URL) => { asked.push(String(u)); return new Response(JSON.stringify(answer), { status, headers: { "content-type": "application/json" } }); }) as typeof fetch;
  return { asked, via };
}

test("an amount in another currency, with the rate, its day and what it is not", async () => {
  const r = rates({ date: "2026-12-24", base: "USD", quote: "EUR", rate: 0.9357 });
  assert.equal(await convert({ from: "usd", to: "euros", amount: 250 }, r.via, signal), "250 USD = 233.93 EUR (1 USD = 0.9357 EUR, daily rate of 2026-12-24). Not a live price; a bank or card takes a little more.");
  assert.deepEqual(r.asked, ["https://api.frankfurter.dev/v2/rate/USD/EUR"]);
  const gold = rates({ date: "2026-12-24", base: "XAU", quote: "USD", rate: 3611.02 });
  assert.match(await convert({ from: "gold", to: "$" }, gold.via, signal), /^1 XAU \(troy ounce of gold\) = 3,611\.02 USD \(daily rate of 2026-12-24\)/);
  const one = rates({ date: "2026-12-24", base: "USD", quote: "ILS", rate: 3.3151 });
  assert.match(await convert({ from: "USD", to: "ILS" }, one.via, signal), /^1 USD = 3\.3151 ILS \(daily/, "a question for the rate gets the rate, not cents: people and models reckon with it (E-1733)");
  const coin = rates({ date: "2026-12-23", base: "USD", quote: "BTC", rate: 0.0000215054 });
  assert.match(await convert({ from: "dollars", to: "bitcoin", amount: 100 }, coin.via, signal), /^100 USD = 0\.002151 BTC \(1 USD = 0\.0000215054 BTC, daily rate of 2026-12-23\)/);
});

test("one currency twice needs no question; an unknown one is said, and so is an answer without a number", async () => {
  const none = rates({});
  assert.match(await convert({ from: "USD", to: "dollars", amount: 5 }, none.via, signal), /same currency/); assert.equal(none.asked.length, 0);
  await assert.rejects(convert({ from: "schrute bucks", to: "USD" }, none.via, signal), /currency code.*USD/); assert.equal(none.asked.length, 0);
  await assert.rejects(convert({ from: "XYZ", to: "USD" }, rates({ status: 422, message: "invalid currency: XYZ" }, 422).via, signal), /no rate for XYZ to USD/i);
  for (const rate of ["1e3", null, 0, -2]) await assert.rejects(convert({ from: "USD", to: "EUR" }, rates({ rate, date: "2026-12-24" }).via, signal), /no rate/i);
  await assert.rejects(convert({ from: "USD", to: "EUR" }, rates({}, 503).via, signal), /HTTP 503/);
});

test("the words people use for money", () => {
  for (const [said, code] of [["euros", "EUR"], ["Pounds", "GBP"], ["yen", "JPY"], ["NIS", "ILS"], ["shekels", "ILS"], ["canadian dollars", "CAD"], ["US dollars", "USD"], ["€", "EUR"], ["swiss francs", "CHF"], ["rmb", "CNY"], ["Bitcoin", "BTC"], ["gold", "XAU"], ["pln", "PLN"]] as const) assert.equal(moneyCode(said), code, said);
  for (const no of ["", "money", "constructor", "us", "a lot"]) assert.equal(moneyCode(no), undefined, no);
});

test("a question about rates brings the converter, one that only names a sum does not", () => {
  const yes = ["250 usd to euros", "how much is 5000 yen in dollars", "what's bitcoin at", "convert 40 pounds to usd", "exchange rate shekel dollar", "whats the euro worth today", "price of gold today", "how many pesos is 100 dollars", "€30 in dollars", "is the dollar up against the yen", "eth price", "1200 ils in usd pls"];
  const no = ["remind me to bring 20 dollars", "i paid 50 euros for shoes", "convert this pdf to word", "split 84 dollars between 3", "tip on 62 dollars", "hotel under 150 euros", "she won the game", "gold medal count usa", "invoice for 300 dollars to Dana", "real talk", "silver lining", "how do i convert to judaism", "a pound of flour in grams"];
  assert.deepEqual(yes.filter((t) => !MONEY_WORDS.test(t)), []); assert.deepEqual(no.filter((t) => MONEY_WORDS.test(t)), []);
  const at = performance.now(); MONEY_WORDS.test("100 dollars and ".repeat(1_300)); MONEY_WORDS.test("in dollars in ".repeat(1_500)); assert.ok(performance.now() - at < 150);
});

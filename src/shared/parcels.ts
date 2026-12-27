// Whose parcel is it (E-1856, ADR-0400): a tracking number says by its shape and its check digit which carrier has it. The shapes and
// the check digits follow the open collection github.com/jkeen/tracking_number_data (MIT). By rule, no model, no request.

const sum = (body: string, by: (i: number) => number): number => [...body].reduce((n, c, i) => n + (c > "9" ? (c.charCodeAt(0) - 3) % 10 : Number(c)) * by(i), 0);
/** The digit that lifts the weighed sum to a round ten; `even` weighs the first, third, fifth ... */
const ten = (body: string, even: number, odd: number): number => (10 - (sum(body, (i) => (i % 2 ? odd : even)) % 10)) % 10;
const last = (n: string, check: (body: string) => number): boolean => check(n.slice(0, -1)) === Number(n.at(-1));
const post = (n: string) => last(n, (b) => ten(b, 3, 1));
const s10 = (n: string) => { const r = sum(n.slice(2, 10), (i) => [8, 6, 4, 2, 3, 5, 9, 7][i]!) % 11; return (r === 0 ? 5 : r === 1 ? 0 : 11 - r) === Number(n[10]); };

interface Kind { name: string; shape: RegExp; fits: (n: string) => boolean }
const KINDS: readonly Kind[] = [
  { name: "UPS", shape: /^1Z[A-Z0-9]{15}\d$/, fits: (n) => last(n.slice(2), (b) => ten(b, 1, 2)) },
  { name: "FedEx", shape: /^\d{12}$/, fits: (n) => last(n, (b) => sum(b, (i) => [3, 1, 7][i % 3]!) % 11 % 10) },
  { name: "FedEx", shape: /^\d{15}$/, fits: (n) => last(n, (b) => ten(b, 1, 3)) },
  { name: "FedEx", shape: /^96\d{20}$/, fits: (n) => last(n.slice(7), (b) => ten(b, 1, 3)) },
  { name: "FedEx", shape: /^(?:92)?61\d{18}$/, fits: (n) => post(n.startsWith("92") ? n : `92${n}`) },
  { name: "USPS", shape: /^9[1-5]\d{20}(?:\d{4})?$/, fits: post },
  // Certified and registered mail; a number that begins with 61 is FedEx's own.
  { name: "USPS", shape: /^(?!9[1-6]|61)\d{20}$/, fits: (n) => post(n) || post(`91${n}`) },
  { name: "USPS", shape: /^[A-Z]{2}\d{9}US$/, fits: s10 },
  { name: "DHL Express", shape: /^\d{10,11}$/, fits: (n) => last(n, (b) => Number(b) % 7) },
  { name: "OnTrac", shape: /^C\d{14}$/, fits: (n) => last(n.slice(1), (b) => ten(`4${b}`, 1, 2)) },
  { name: "Amazon", shape: /^TB[ACM]\d{12}$/, fits: () => true },
];
const PAGE: Record<string, string> = {
  UPS: "https://www.ups.com/track?tracknum=", USPS: "https://tools.usps.com/go/TrackConfirmAction?tLabels=", FedEx: "https://www.fedex.com/fedextrack/?trknbr=",
  "DHL Express": "https://www.dhl.com/us-en/home/tracking/tracking-express.html?submit=1&tracking-id=", OnTrac: "https://www.ontrac.com/tracking/?number=", Amazon: "https://track.amazon.com/tracking/",
};

export interface Carriers {
  number: string;
  /** Those whose check digit fits, each with the page of this parcel. */
  fits: { name: string; link: string }[];
  /** The carrier it looks like although the check digit is wrong: most likely one character was misread. */
  looks?: string;
  /** The page of a site that asks every carrier. */
  any: string;
}

export function carriersOf(raw: string): Carriers {
  const typed = raw.toUpperCase().replace(/[\s-]+/g, "");
  if (!/^(?=(?:.*\d){6})[A-Z0-9]{8,40}$/.test(typed)) throw new Error("That is not a tracking number. Ask the user for the number of the parcel; it stands in the shop's or the carrier's message.");
  // A barcode holds more than the number: the post's begins with 420 and the ZIP code, FedEx's long one ends with the number.
  const n = typed.replace(/^420\d{5}(?:\d{4})?(?=9[1-5]\d{20}$)/, "").replace(/^(?:100|96)\d{19,20}(?=\d{12}$)/, ""), shaped = KINDS.filter((k) => k.shape.test(n));
  const fits = shaped.filter((k) => k.fits(n)).map((k) => ({ name: k.name, link: PAGE[k.name]! + n }));
  return { number: n, fits, ...(!fits.length && shaped[0] ? { looks: shaped[0].name } : {}), any: `https://t.17track.net/en#nums=${n}` };
}

/** A number in a message that can only be a parcel's: what needs a word beside it (ten or twelve digits) is not here. */
export const PARCEL_NUMBER = /(?<![\w-])(?:1Z(?:[ -]?[A-Z0-9]){16}|TB[ACM]\d{12}|[A-Z]{2} ?\d{9} ?[A-Z]{2}|(?:420(?:[ -]?\d){5} ?)?9[1-5](?:[ -]?\d){20}(?:(?:[ -]?\d){4})?)(?![\w-])/i;

// The words people use for money (E-1852, ADR-0400): a currency's code for what was said, and whether a message asks what money is
// worth in other money. Read by rule on both lines, no model call.

const NAMES: Record<string, string> = {
  USD: "$|us$|dollar|us dollar|u.s. dollar|american dollar|buck", EUR: "€|euro", GBP: "£|pound|british pound|pound sterling|sterling|quid", JPY: "¥|yen|japanese yen", CAD: "canadian dollar", AUD: "australian dollar|aussie dollar", NZD: "new zealand dollar|kiwi dollar",
  HKD: "hong kong dollar", SGD: "singapore dollar", TWD: "taiwan dollar|taiwanese dollar", CHF: "franc|swiss franc", CNY: "yuan|chinese yuan|rmb|renminbi", INR: "₹|rupee|indian rupee", PKR: "pakistani rupee", ILS: "₪|shekel|new shekel|israeli shekel|nis",
  MXN: "peso|mexican peso", COP: "colombian peso", ARS: "argentine peso|argentinian peso", CLP: "chilean peso", PHP: "philippine peso|filipino peso", DOP: "dominican peso", BRL: "brazilian real|reais|real", PEN: "peruvian sol", KRW: "₩|won|korean won", TRY: "lira|turkish lira", RUB: "ruble|rouble|russian ruble", UAH: "hryvnia",
  ZAR: "rand|south african rand", NGN: "naira", KES: "kenyan shilling", EGP: "egyptian pound", MAD: "moroccan dirham", AED: "dirham|uae dirham", SAR: "riyal|saudi riyal", QAR: "qatari riyal", JOD: "jordanian dinar", SEK: "swedish krona|swedish kronor", NOK: "norwegian krone|norwegian kroner", DKK: "danish krone|danish kroner",
  PLN: "zloty|zlotys", CZK: "czech koruna|koruna", HUF: "forint", RON: "romanian leu", THB: "baht|thai baht", VND: "dong|vietnamese dong", IDR: "indonesian rupiah|rupiah", MYR: "ringgit", BTC: "bitcoin", ETH: "ethereum|ether", SOL: "solana", DOGE: "dogecoin", XRP: "ripple", LTC: "litecoin", USDT: "tether",
  XAU: "gold", XAG: "silver", XPT: "platinum", XPD: "palladium",
};
const CODES = new Map(Object.entries(NAMES).flatMap(([code, names]) => names.split("|").map((n) => [n, code] as const)));

/** The three-letter code for a currency, a coin or a metal as it was said ("euros", "NIS", "gold", "PLN"). */
export function moneyCode(said: string): string | undefined {
  const w = said.slice(0, 40).trim().toLowerCase().replace(/\s+/g, " ").replace(/^(?:the|an ounce of|ounces? of) /, "");
  return CODES.get(w) ?? CODES.get(w.replace(/s$/, "")) ?? CODES.get(w.replace(/s(?= )/, "")) ?? (/^(?!us$)[a-z]{3,4}$/.test(w) && (w.length === 3 || Object.hasOwn(NAMES, w.toUpperCase())) ? w.toUpperCase() : undefined);
}

/** Names that mean something else too ("real", "won", "gold", "pound of flour") count only beside another currency. */
const ALONE = "euros?|dollars?|yen|shekels?|pesos?|rupees?|yuan|rmb|francs?|z[lł]oty|zlotys|rubles?|usd|eur|gbp|jpy|cad|aud|nzd|chf|cny|inr|ils|nis|mxn|brl|krw|sek|nok|dkk|pln|czk|huf|thb|aed|sgd|hkd|php|zar";
const ANY = `(?:(?:us|american|canadian|australian|british|hong kong|singapore|swiss|mexican|israeli|indian|japanese|chinese|turkish) )?(?:${ALONE}|pounds?|quid|sterling|won|lira|rand|reais|baht|dirhams?|riyals?|bitcoins?|btc|ethereum|eth)|[$€£¥₪₹₩]`;
const COIN = "bitcoins?|btc|ethereum|eth(?:er)?|dogecoins?|doge|solana|litecoins?|xrp|crypto\\w*";
export const MONEY_WORDS = new RegExp([
  "\\b(?:exchange|conversion|currency) rates?\\b|\\bcurrenc(?:y|ies)\\b|\\bforex\\b",
  // One money in another: "250 usd to euros", "how many pesos is 100 dollars", "€30 in dollars".
  `(?:\\b|(?<=\\s|^)|(?=[$€£¥₪₹₩]))(?:${ANY})[\\d.,]{0,12}(?: (?:is|are|to|into|in|as|worth|=|vs\\.?|versus|against|for|per|the|a|an|up|down|falling|rising|\\d[\\d.,]*k?)){1,5} (?:${ANY})(?!\\w)`,
  // What one is worth now.
  `\\b(?:the )?(?:${ALONE}|pound) (?:worth|rate|value|price|doing|at)\\b(?! (?:the|a|my|his|her|our)\\b)`,
  `\\b(?:${COIN}|gold|silver|platinum|palladium)(?:'?s)? (?:price|worth|at|doing|trading|rate|value)\\b`,
  `\\b(?:price|worth|value|rate|cost) of (?:an? )?(?:ounce of )?(?:${COIN}|gold|silver|platinum|palladium|the ${ALONE})\\b`,
  `\\b(?:how much is|what(?:'?s| is)) (?:an? |one |1 )?(?:ounce of )?(?:${COIN}|gold|silver)(?: (?:now|today|right now|at|worth))?\\s*(?:[?.!]|$)`,
].join("|"), "i");

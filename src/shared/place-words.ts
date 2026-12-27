// The words people use for a kind of place, and for a question about places, ways and money abroad (E-1851, ADR-0400). The open map
// files a place under its own names ("amenity=cafe"), and asked for a "coffee shop" or a "gym" it finds nothing; free models kept
// asking in the user's words and then said there was none. Read by rule on both lines, no model call.

/** The map's name for a kind, and what people call it (one, not many). */
const KINDS: Record<string, string> = {
  "amenity=cafe": "cafe|café|coffee|coffee shop|coffee house|coffee place|tea house",
  "amenity=restaurant": "restaurant|place to eat|dinner|lunch|dinner place|lunch place|eatery|diner",
  "amenity=fast_food": "fast food|fast food place|takeaway|takeout|take out",
  "amenity=bar": "bar|cocktail bar|sports bar|wine bar", "amenity=pub": "pub|beer garden|brewery", "amenity=nightclub": "nightclub|night club|club|dance club",
  "amenity=ice_cream": "ice cream|ice cream shop|ice cream parlor|gelato", "shop=bakery": "bakery|bake shop", "shop=butcher": "butcher|butcher shop",
  "shop=supermarket": "supermarket|grocery|grocery store|grocery shop|groceries|food store", "shop=convenience": "convenience store|corner store|bodega|deli|mini market|corner shop",
  "shop=alcohol": "liquor store|wine shop|wine store|bottle shop|off licence", "amenity=marketplace": "farmers market|farmer's market|flea market",
  "amenity=pharmacy": "pharmacy|drugstore|drug store|chemist", "amenity=hospital": "hospital|emergency room|er|a&e", "amenity=clinic": "clinic|urgent care|urgent care center|walk in clinic|walk-in clinic|medical center",
  "amenity=doctors": "doctor|doctor's office|physician|gp", "amenity=dentist": "dentist|dental office|dental clinic", "amenity=veterinary": "vet|veterinarian|animal hospital|animal clinic", "shop=optician": "optician|eye doctor|glasses store|optometrist",
  "amenity=fuel": "gas station|petrol station|fuel station|filling station|gas|petrol", "amenity=charging_station": "ev charger|ev charging|charging station|ev charging station|electric car charger|car charger|supercharger",
  "amenity=parking": "parking|parking lot|parking garage|car park|garage parking", "shop=car_repair": "mechanic|auto repair|auto repair shop|car repair|car repair shop|auto shop|tire shop", "amenity=car_wash": "car wash", "amenity=car_rental": "car rental|rental car|car hire", "shop=bicycle": "bike shop|bicycle shop|bike store",
  "amenity=atm": "atm|cash machine|cash point", "amenity=bank": "bank", "amenity=bureau_de_change": "currency exchange|money exchange|exchange office", "amenity=post_office": "post office", "shop=copyshop": "copy shop|print shop|printing shop",
  "amenity=toilets": "restroom|bathroom|toilet|public toilet|public restroom|public bathroom|washroom|wc", "amenity=drinking_water": "water fountain|drinking fountain",
  "tourism=hotel": "hotel", "tourism=motel": "motel", "tourism=hostel": "hostel", "tourism=camp_site": "campground|campsite|camp site|camping",
  "tourism=museum": "museum", "tourism=attraction": "attraction|tourist attraction|sight|thing to see", "tourism=zoo": "zoo", "tourism=gallery": "art gallery|gallery", "amenity=theatre": "theater|theatre|playhouse", "amenity=cinema": "movie theater|movie theatre|cinema|movies|movie",
  "leisure=fitness_centre": "gym|fitness center|fitness centre|fitness studio|yoga studio|crossfit gym", "leisure=park": "park", "leisure=playground": "playground", "leisure=swimming_pool": "swimming pool|pool", "leisure=golf_course": "golf course", "leisure=bowling_alley": "bowling alley|bowling", "leisure=dog_park": "dog park", "natural=beach": "beach",
  "shop=hairdresser": "barber|barber shop|barbershop|hairdresser|hair salon|haircut|hair stylist", "shop=beauty": "nail salon|beauty salon|nail bar|spa", "shop=massage": "massage|massage place", "shop=tattoo": "tattoo shop|tattoo parlor|tattoo studio",
  "shop=laundry": "laundromat|laundry|launderette|coin laundry", "shop=dry_cleaning": "dry cleaner|dry cleaning", "shop=hardware": "hardware store|hardware shop", "shop=doityourself": "home improvement store|diy store", "shop=mall": "mall|shopping mall|shopping center|shopping centre",
  "shop=mobile_phone": "phone store|phone shop|cell phone store|phone repair|phone repair shop", "shop=electronics": "electronics store|electronics shop", "shop=computer": "computer store|computer repair", "shop=books": "bookstore|book store|bookshop", "shop=toys": "toy store|toy shop", "shop=pet": "pet store|pet shop",
  "shop=clothes": "clothing store|clothes store|clothes shop", "shop=shoes": "shoe store|shoe shop", "shop=furniture": "furniture store|furniture shop", "shop=florist": "florist|flower shop", "shop=jewelry": "jeweler|jewelry store", "shop=second_hand": "thrift store|thrift shop|second hand store", "shop=gift": "gift shop",
  "amenity=library": "library|public library", "amenity=police": "police station|police", "amenity=fire_station": "fire station", "amenity=townhall": "city hall|town hall", "amenity=courthouse": "courthouse|court house", "amenity=school": "school", "amenity=kindergarten": "daycare|day care|kindergarten|preschool|nursery school", "amenity=university": "university|college",
  "railway=station": "train station|railway station|subway station|metro station|tube station", "amenity=bus_station": "bus station|bus terminal", "highway=bus_stop": "bus stop", "aeroway=aerodrome": "airport", "amenity=ferry_terminal": "ferry|ferry terminal", "amenity=taxi": "taxi stand|taxi rank",
  "amenity=place_of_worship": "place of worship", "amenity=social_facility": "homeless shelter|food bank|shelter",
};
const WORSHIP: Record<string, string> = { synagogue: "jewish", shul: "jewish", church: "christian", mosque: "muslim", masjid: "muslim" };
const TAGS = new Map(Object.entries(KINDS).flatMap(([tag, names]) => names.split("|").map((n) => [n, tag] as const)));

/** Kitchens, with the map's word where it is another one. */
const KITCHENS: Record<string, string> = { taco: "taco|mexican", bbq: "barbecue|bbq", barbecue: "barbecue|bbq", pho: "vietnamese|pho", steak: "steak", steakhouse: "steak", "dim sum": "dim_sum|chinese", "soul food": "soul|southern", shawarma: "shawarma|kebab|middle_eastern|lebanese", falafel: "falafel|middle_eastern|israeli", kebab: "kebab|turkish",
  ...Object.fromEntries("italian thai sushi japanese ramen chinese indian mexican burger pizza korean vietnamese greek turkish lebanese mediterranean french spanish tapas seafood breakfast brunch bagel sandwich salad noodle chicken wings ethiopian cuban peruvian brazilian caribbean jamaican southern american german polish russian ukrainian israeli persian pakistani filipino indonesian malaysian moroccan african hawaiian poke cajun crepe donut dessert vegan vegetarian kosher halal".split(" ").map((k) => [k, k])), "middle eastern": "middle_eastern|lebanese" };
/** Not a kitchen but a rule a kitchen keeps: the map has it as its own mark. */
export const DIETS: ReadonlySet<string> = new Set(["vegan", "vegetarian", "kosher", "halal"]);
/** What the map writes under "cuisine" for a kitchen. */
export const kitchenWords = (kitchen: string): RegExp => new RegExp(`(?:^|[;_ ])(?:${KITCHENS[kitchen] ?? kitchen})`, "i");

const BEFORE = /^(?:(?:a|an|the|some|any|really|very|good|great|best|nice|cheap(?:er|est)?|affordable|inexpensive|decent|top|near(?:est|by)|closest|local|open|quiet|clean|small|big|new|late[- ]night|24[- ]?(?:h|hours?|hrs?)|24\/7|all[- ]night|kid[- ]friendly|family|public(?= (?:parking|library)))\s+)+/;
const AFTER = /(?:\s+(?:near(?:by)?(?: me| here)?|around(?: here| me)?|close by|open(?: late| now| today| tonight| 24 hours)?|that(?:'s| is| are) open(?: late| now| today| tonight)?))+$/;
const PLACE_AFTER = /\s+(?:restaurants?|food|places?|spots?|joints?|takeaway|take ?out|eater(?:y|ies)|cuisine|shops?|houses?|bars?)$/;
/** One from many: "pharmacies", "coffee shops", "churches", "places to eat". */
const ones = (w: string): string[] => [w, w.replace(/s$/, ""), w.replace(/(?:ch|sh|x|ss)es$/, (m) => m.slice(0, -2)), w.replace(/ies$/, "y"), w.replace(/^places /, "place "), w.replace(/^things /, "thing ")];

/** The map's kind for what was said ("a good 24 hour pharmacy"), or undefined when it is a name of its own ("Bank of America"). */
export function tagOf(what: string): { tag: string; kitchen?: string; religion?: string } | undefined {
  const said = what.slice(0, 200).toLowerCase().replace(/[’‘]/g, "'").replace(/[.,!?"“”]+/g, " ").replace(/\s+/g, " ").trim().replace(BEFORE, "").replace(AFTER, "");
  for (const w of ones(said)) {
    const tag = TAGS.get(w);
    if (tag) return { tag };
    if (Object.hasOwn(WORSHIP, w)) return { tag: "amenity=place_of_worship", religion: WORSHIP[w]! };
  }
  for (const w of ones(said.replace(PLACE_AFTER, ""))) if (Object.hasOwn(KITCHENS, w)) return { tag: "amenity=restaurant", kitchen: w };
  return undefined;
}

// ---- which messages are about a place or a way

/** Kinds that mean something else as often as a place. They count only beside words such as "nearest" or "what time does ... close". */
const LOOSE = new Set("gas petrol club bar er gp wc movie movies bowling camping lunch dinner sight attraction groceries laundry massage college university school police shelter ferry doctor spa pool pub bank park mall library museum gallery hospital".split(" "));
const spelled = (words: Iterable<string>) => [...words].map((w) => w.replace(/[&.'-]/g, "[&.' -]?").replace(/ /g, "[ -]?")).join("|"); // "a&e" is no "are"
const FOODS = "sushi|ramen|pizzas?|burgers?|tacos?|pho|bbq|barbecue|shawarma|falafel|kebabs?|dim sum|steak|bagels?|wings|tapas|poke|gelato|brunch";
const PLACES = `(?:${spelled([...TAGS.keys()].filter((w) => !LOOSE.has(w)))}|${spelled(Object.keys(WORSHIP))}|(?:${spelled(Object.keys(KITCHENS))}) (?:restaurant|food|place|spot|joint|cuisine)|${FOODS})(?:e?s)?`;
const WANTED = "near|around|in|at|by|open|find|where|best|good|cheap|any|some|looking for|recommend|book|reserve|order|deliver\\w*|get(?: me)?|go(?:ing)? (?:to|for)|close to|need|want|show me|list(?: of)?|what|which|a|the";
const ASKED = [
  // A kind of place and a word that wants one: "good sushi around union square", "hotels in lisbon", "order me a pizza".
  `(?:\\b(?:${WANTED})\\b[^.!?\\n]{0,40}?\\b(?:${PLACES})\\b|\\b(?:${PLACES})\\b[^.!?\\n]{0,30}?\\b(?:near|around|in|at|by|open|with|close|under|that|for)\\b)`,
  // Words that ask for a place whatever it is.
  "\\b(?:nearest|closest|near(?:by)? (?:me|here)|around (?:here|me)|close by|near (?!future|miss|perfect|impossible|death|the end|term|real|zero|100)(?=\\S))",
  "\\b(?:address|phone number|opening hours|hours|location|number) (?:of|for|at) (?!(?:me|my|this|that|it|a|an)\\b)\\w",
  "\\b(?:is|are) [^.!?\\n]{2,50}? open (?:now|late|today|tonight|tomorrow|on|at|this|right now|24)\\b",
  "\\b(?:what time|when|how late) (?:does|do|will|is|are) [^.!?\\n]{2,50}? (?:opens?|closes?|closed|closing|shut)\\b",
  "\\bwhere (?:should|can|could|to|do|would) (?:(?:i|we|you|one) )?(?:eat|go|get|buy|find|stay|park|swim|drink|watch|rent|fix|repair)\\b",
  // Ways.
  "\\bhow (?:far|long)\\b[^.!?\\n]{0,60}?\\b(?:(?:drive|walk|ride|trip|train|bus|bike) (?:from|to|is|take|between)|(?:is|to) (?:the )?(?:drive|walk|ride|trip|get (?:to|from|there))|from (?:here|\\w[^.!?\\n]{1,40}? to)|(?:is it|is) (?:to|from))\\b",
  "\\b(?:drive|driving|walk|walking|bike|cycle|ride|train|bus|subway|distance|miles|route|trip) (?:from|between)\\b|\\b(?:walk|drive|ride|travel|driving|walking) (?:times?|distance)\\b|\\bdirections? (?:to|from|for)\\b|\\bhow (?:do|can|to|would|should) (?:(?:i|we|you) )?get (?:to|from|there)\\b|\\bnavigate to\\b",
  "\\b(?:cerca de|d[oó]nde (?:est[aá]n?|hay|queda)|c[oó]mo (?:llego|llegar)|farmacias?|gasolineras?|perto d[aeo]|onde (?:fica|tem|h[aá])|pr[eè]s d[eu']|o[uù] (?:est|sont|se trouve|trouver)|in der n[aä]he|wo (?:ist|gibt es|finde)|n[aä]chste[nrs]?|vicino a|dove (?:si trova|[eè])|ristoranti?)\\b",
].map((r) => new RegExp(r, "i"));
const HEBREW = /(?:איפה|היכן|הכי קרוב|קרוב ל|ליד |איך (?:מגיעים|להגיע)|כמה זמן נסיעה|פתוח (?:עכשיו|היום|בשבת))/;

/** Whether a message asks for a place, what is near one, its hours or number, or a way. `test`, so that it can stand where a RegExp does. */
export const PLACE_WORDS = { test: (text: string): boolean => { const t = text.slice(0, 4_000); return ASKED.some((r) => r.test(t)) || HEBREW.test(t) || (t.length <= 60 && tagOf(t) !== undefined); } };

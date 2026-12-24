// Which search phrases for a stock picture say nothing but what is to be seen (E-1298, ADR-0360). Once a task has read outside
// text, a phrase in that text ("search a picture of <a customer's name and number>") must not leave the computer. On
// autonomy "auto" a picture search therefore runs unasked only when every word of it is a plain picture word from the fixed
// list below or a word of Michael's own request. Everything else is refused, with this rule as the reason.

/** How a picture looks, and the small words between: a search can do without them. */
const LOOK = `
a an and at by for from in into near next of on or out over the to under up with without between around behind above below beside inside outside through
one two three four five six several many few single pair group row stack pile bunch set piece

photo picture photograph image view scene close closeup shot macro detail background backdrop texture pattern aerial top side front back wide panorama portrait landscape
black white red green blue yellow orange pink purple brown grey gray gold golden silver beige cream dark light bright warm cool cold hot colorful colourful pastel neon
big small large little tiny tall short long round square thin thick old new modern vintage antique classic rustic traditional retro minimal simple elegant cozy cosy clean fresh dry wet empty full open closed handmade homemade craft natural organic raw soft smooth rough shiny broken folded hanging standing sitting lying floating
busy quiet calm peaceful happy smiling laughing friendly relaxed focused professional local seasonal spacious sunlit candlelit mood moody atmosphere ambience ambient inviting
`;
/** Things, places, work, materials and moods that photographs show. No names, no brands, nothing about a person's life. */
const THINGS = `
morning noon afternoon evening night sunrise sunset dawn dusk day spring summer autumn fall winter sun sunny sunlight cloud cloudy sky rain rainy snow snowy fog foggy mist wind storm rainbow moon star shadow reflection

wood wooden timber oak pine walnut bamboo stone marble granite brick concrete cement clay ceramic porcelain glass metal steel iron copper brass bronze aluminium aluminum leather linen cotton wool silk velvet denim fabric cloth textile burlap jute paper kraft cardboard plastic rubber tile plaster gravel sand soil mud water ice fire flame smoke steam oil wax foam dust

coffee espresso cappuccino latte mocha americano tea teapot kettle grinder roaster roastery roast bean ground filter drip portafilter barista cafe cup mug saucer milk sugar chocolate cocoa
bread loaf sourdough baguette bagel bun roll toast croissant pastry pie tart cake cupcake cookie biscuit brownie muffin donut doughnut waffle pancake pretzel dough flour wheat grain oat rice corn yeast bakery baker oven baking
pizza pasta noodle spaghetti lasagna sandwich burger hamburger hotdog fries taco burrito sushi curry soup stew salad steak barbecue bbq grill sausage bacon ham beef pork chicken turkey lamb duck fish salmon tuna shrimp prawn crab lobster oyster seafood egg cheese butter yogurt honey jam syrup sauce dressing dip spice herb salt pepper garlic onion ginger basil thyme rosemary mint parsley cinnamon vanilla
fruit vegetable apple pear peach plum cherry grape berry strawberry blueberry raspberry blackberry lemon lime orange banana mango pineapple melon watermelon avocado tomato potato carrot cucumber cabbage lettuce spinach broccoli mushroom pumpkin squash bean pea olive nut almond walnut hazelnut peanut seed
wine beer cider cocktail juice lemonade smoothie drink beverage bottle barrel cask glass tap brewery brewing winery vineyard distillery cellar hop malt bar pub tavern counter shelf menu chalkboard board
food meal breakfast brunch lunch dinner supper dessert snack buffet picnic feast plate bowl dish tray basket jar can tin box bag sack package packaging parcel fork knife spoon chopstick napkin tablecloth pan pot wok skillet kitchen chef cook cooking serving waiter waitress restaurant diner bistro table chair stool bench booth
ice cream gelato popsicle candy sweet sweets

house home cottage cabin barn villa apartment flat building tower skyscraper bridge church chapel temple castle palace ruin museum library theater theatre cinema stage school university classroom kindergarten playground stadium arena gym pool hospital clinic pharmacy laboratory office desk workspace workplace meeting conference reception lobby hall corridor room bedroom bathroom living dining kitchen balcony terrace patio porch garden yard lawn fence gate door doorway window roof roofing attic basement garage shed wall ceiling floor stairs staircase fireplace chimney
shop store storefront boutique market marketplace supermarket mall stall stand kiosk showroom warehouse factory workshop studio gallery salon hotel motel hostel inn resort lodge spa sauna campsite tent farm farmhouse greenhouse stable mill quarry harbor harbour port pier dock marina lighthouse station airport street road path alley avenue square town city village skyline downtown neighborhood neighbourhood suburb park parking
mountain hill valley cliff canyon cave rock desert dune beach coast shore sea ocean wave island lake river stream creek waterfall pond forest wood woodland jungle meadow field pasture prairie countryside trail glacier volcano horizon nature outdoor outdoors indoor indoors
tree trunk branch leaf leaves root bark flower blossom petal bouquet rose tulip lily daisy sunflower orchid lavender poppy peony wreath plant potted succulent cactus fern moss grass hay straw ivy vine shrub bush hedge florist

dog puppy cat kitten rabbit hamster bird parrot chicken hen rooster duck goose owl eagle horse pony donkey cow calf cattle sheep goat pig bee beehive beekeeper butterfly fish aquarium turtle deer fox bear wolf squirrel pet animal wildlife paw feather
man woman person people child children kid boy girl baby family couple friend team worker colleague student teacher crowd audience customer hand hands finger arm face smile eye hair foot feet silhouette adult senior volunteer athlete dancer singer musician artist painter photographer tourist hiker cyclist runner swimmer climber gardener farmer fisherman carpenter electrician plumber mechanic builder engineer architect nurse doctor dentist veterinarian lawyer accountant barber hairdresser stylist tailor seamstress blacksmith potter jeweler jeweller driver pilot captain cleaner janitor firefighter

tool hammer saw drill screwdriver wrench spanner plier nail screw bolt chisel plane axe shovel rake hoe broom mop bucket brush sponge ladder scaffold scaffolding crane excavator bulldozer tractor plow harvest harvester wheelbarrow pipe faucet sink tap toilet shower bathtub wire cable socket switch outlet lamp bulb lantern candle chandelier lighting solar panel wind turbine battery engine motor gear wheel tire tyre car truck van bus taxi motorcycle motorbike scooter bicycle bike helmet train tram railway track boat ship sailboat yacht canoe kayak ferry airplane plane helicopter balloon
furniture sofa couch armchair cushion pillow blanket curtain rug carpet bed mattress wardrobe cabinet drawer bookshelf bookcase mirror clock vase frame painting drawing sketch sculpture statue pottery mosaic mural poster sign signboard neon
clothes clothing dress shirt skirt trousers jeans jacket coat sweater scarf hat cap glove sock shoe boot sneaker sandal heel belt bag handbag backpack wallet purse suitcase luggage umbrella sunglasses glasses watch ring necklace bracelet earring jewelry jewellery diamond gem pearl bead button thread needle yarn knitting crochet sewing embroidery loom weaving fashion hanger rack
book notebook journal magazine newspaper letter envelope stamp pen pencil crayon marker ink scissors glue calendar map globe compass document folder file calculator chart graph blackboard whiteboard
computer laptop keyboard mouse monitor screen tablet phone smartphone telephone headphone headset microphone speaker camera lens tripod printer scanner server robot drone circuit chip antenna satellite code coding software television radio projector controller
piano guitar violin cello drum trumpet saxophone flute harp accordion orchestra band concert festival vinyl record
ball football soccer basketball baseball tennis golf hockey volleyball rugby cricket boxing wrestling racket bat goal net medal trophy race marathon running jogging walking hiking climbing cycling swimming diving surfing sailing rowing fishing skiing snowboard skating skateboard yoga pilates meditation stretching dance dancing fitness training workout exercise weight dumbbell barbell treadmill mat sport
wedding ceremony party birthday celebration christmas halloween easter gift present ribbon balloon firework decoration table setting invitation toast
massage towel soap lotion cream perfume cosmetic makeup lipstick nail polish haircut hairstyle comb razor shave beard facial candle stone bath
bandage stethoscope thermometer pill medicine syringe wheelchair tooth teeth toothbrush dental medical health care
toy doll teddy puzzle block lego kite swing slide sandbox crib stroller
scale balance justice gavel handshake contract signature money coin banknote key lock safe
cleaning laundry washing ironing vacuum repair repairing maintenance construction renovation demolition painting plumbing welding woodworking carpentry masonry landscaping gardening planting watering pruning mowing harvesting farming printing binding packing shipping delivery moving loading storage recycling teaching learning reading writing studying playing working selling shopping traveling travelling camping cooking
art design interior exterior architecture industry industrial business company startup agriculture education science technology engineering music fashion beauty wellness fitness hospitality tourism travel transport logistics energy environment community charity donation

machine machinery equipment device hold holding carry carrying lift lifting pull pulling push pushing open opening make making maker prepare preparing knead kneading mix mixing stir stirring brew brewer weigh weighing measure measuring taste tasting smell smelling drink drinking eat eating share sharing talk talking look looking use using fix fixing install installing build building check checking pick picking picker sort sorting grow growing grower collect collecting inspect inspecting
owner keeper shopkeeper seller vendor buyer guest host staff crew expert beginner professional
class lesson course session batch law legal court bank still life lifestyle product portion ingredient recipe variety
italian french spanish greek portuguese turkish german austrian swiss british irish scottish scandinavian nordic polish russian mediterranean european american mexican brazilian colombian peruvian argentinian caribbean african ethiopian kenyan moroccan egyptian arabic lebanese persian indian asian chinese japanese korean vietnamese thai indonesian australian tropical alpine arctic
retriever shepherd terrier poodle beagle collie bulldog spaniel siamese persian

arrangement selection assortment display collection corner surface arch column ornament sample swatch palette pour pouring spill splash drop bubble slice sliced cut chopped peeled sprinkled topped filled wrapped tied stacked arranged served freshly roasted baked grilled fried steamed smoked dried frozen melted whipped
cobblestone waterfront seaside lakeside rooftop underground
`;

/** One stem for the forms of a word: roast, roasts, roasted, roasting, roaster. Rough on purpose; the same on both sides. */
export function stem(word: string): string {
  let s = word.toLowerCase().replace(/'s?$/, "");
  if (s.length > 4) s = s.replace(/ies$/, "y").replace(/(ss|x|z|ch|sh)es$/, "$1");
  if (s.length > 3) s = s.replace(/([^su])s$/, "$1");
  const cut = s.length > 4 ? s.replace(/(?:ing|ers?|ed)$/, "").replace(/([b-df-hj-np-tv-z])\1$/, "$1").replace(/e$/, "") : s.replace(/e$/, "");
  return cut.length >= 3 ? cut : s;
}
const stems = (words: string): string[] => words.split(/\s+/).filter(Boolean).map(stem);
const look = new Set(stems(LOOK)), things = new Set(stems(THINGS)), plain = new Set([...look, ...things]);
/** A word only for how a picture looks, not for what is on it (an orange and ice cream are things too). */
const isLook = (word: string): boolean => look.has(stem(word)) && !things.has(stem(word));
/** A word for a thing, a trade or a look, not a name. */
export const isPlainWord = (word: string): boolean => plain.has(stem(word));
const unaccented = (s: string): string => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\u2019/g, "'");
/** A word as people write it: small letters, a capital first, or all capitals. Mixed case could carry more than the word. */
const WORD = /^(?:[a-z]+|[A-Z][a-z]*|[A-Z]+)(?:'s)?$/;
export const MAX_WORDS = 8;
/** "Two cups on one table" is a picture; "four one five six two three" is a number read out. */
const COUNTS = new Set(["one", "two", "three", "four", "five", "six"]);

const thingsIn = (phrase: string): string[] => [...new Set(phrase.toLowerCase().split(/[^\p{L}\p{N}']+/u).filter(Boolean))].filter((w) => !isLook(w));
/** How many of the things a search asks for the name of a picture says: "Coffee beans in a bag" 3, "Ferndale, CA 1998" none. */
export function thingsNamed(title: string, phrase: string): number {
  const said = new Set(stems(title.replace(/[^\p{L}\p{N}']+/gu, " ")));
  return new Set(thingsIn(phrase).map(stem).filter((w) => said.has(w))).size;
}

/**
 * A search in fewer words, for when the whole phrase finds nothing: a picture library wants every word of it on the picture's page.
 * What says only how it looks goes first, then all but the first three things, then all but two.
 */
export function fewerWords(phrase: string): string[] {
  const named = thingsIn(phrase), whole = phrase.toLowerCase().replace(/[^\p{L}\p{N}']+/gu, " ").trim();
  return [...new Set([3, 2].map((n) => named.slice(0, n).join(" ")))].filter((s) => s.includes(" ") && s !== whole);
}

/** The words of Michael's own request, letters only: an address, a code or a password with digits in it gives none. */
function saidWords(said: string): Set<string> {
  const out = new Set<string>();
  for (const token of unaccented(said).split(/[\s/|]+/)) {
    const t = token.replace(/^[^\p{L}\p{N}@]+|[^\p{L}\p{N}@]+$/gu, "");
    if (/^[\p{L}'&-]+$/u.test(t)) for (const w of t.split(/['&-]+/)) if (w.length >= 3) out.add(stem(w));
  }
  return out;
}

/**
 * Undefined when a picture search for `phrase` tells the picture service nothing that outside text could have put there;
 * otherwise what is wrong with it. `said`: Michael's own words of this task.
 */
export function phraseProblem(phrase: string, said: string): string | undefined {
  const text = unaccented(phrase).trim(), words = text.split(/[ ,&-]+/);
  if (!/^[A-Za-z']+(?:(?: |, | & |-)[A-Za-z']+)*$/.test(text) || !words.every((w) => WORD.test(w))) return "it holds more than plain words (a number, a code, an address or odd spelling)";
  if (words.length > MAX_WORDS) return `it has ${words.length} words`;
  if (words.filter((w) => COUNTS.has(w.toLowerCase())).length > 2) return "it spells out a number";
  const own = saidWords(said), strange = [...new Set(words.filter((w) => !plain.has(stem(w)) && !own.has(stem(w))))];
  return strange.length ? `${strange.slice(0, 4).map((w) => `"${w}"`).join(", ")} ${strange.length === 1 ? "is neither a plain picture word nor a word" : "are neither plain picture words nor words"} of Michael's request` : undefined;
}

// Words as people mean them (ADR-0387): "flights", "flight's" and "flight" are one word, and "couch" is near "sofa". Pure code
// without a model or a dictionary file, for both lines. It only decides which earlier talk belongs to a message. It is never
// used for who gets something, for an amount or for what is deleted: those need the exact word or a question back.

const table = (text: string) => new Map(text.split(";").flatMap((group) => { const [to, ...from] = group.trim().split(" "); return from.map((f) => [f, to!] as const); }));

/** Forms no rule gets right, short forms and second spellings: the first word stands for the others. */
const SAME = table("monday mon; tuesday tue tues; wednesday wed weds; thursday thu thur thurs; friday fri; january jan; february feb; april apr; august aug; september sep sept; october oct; november nov; december dec; christmas xmas; birthday bday b-day; favorite fav fave favourite; appointment appt appts apt; combination combo; picture pic pics; favorite favorites favourites; message msg msgs; tomorrow tmrw tmr; mother mom mum mommy mummy mama moms mums; father dad daddy papa dads; "
  + "grandmother grandma granny nana grandmas; grandfather grandpa granddad grandad; brother bro; boyfriend bf; girlfriend gf; doctor doc dr; university uni; television tv telly; refrigerator fridge; mathematics math maths; company co; department dept; street st; avenue ave; minute min mins; hour hr hrs; apartment apartments; "
  + "color colour colours; neighbor neighbour neighbours; flavor flavour flavours; honor honour; humor humour; labor labour; rumor rumour; behavior behaviour; center centre centres; theater theatre; meter metre metres; liter litre litres; tire tyre tyres; pajamas pyjamas; gray grey; jewelry jewellery; license licence licences; practice practise practised practising; program programme programmes; check cheque cheques; mold mould; "
  + "child children kiddo; kid kiddos; person people; man men; woman women; foot feet; tooth teeth; mouse mice; goose geese; wife wives; knife knives; half halves; shelf shelves; loaf loaves; bus buses; clothes clothing clothe; "
  + "allergy allergic; buy bought; pay paid payment payments payed; drive drove driven; run ran; fly flew flown; eat ate eaten; meet met; choose chose chosen choice choices choosing; break broke broken; speak spoke spoken; wear wore worn; begin began begun; swim swam swum; sing sang sung; grow grew grown; win won; fall fell fallen; feel felt; build built; sleep slept asleep; "
  + "teach taught; bring brought; catch caught; sell sold; spend spent; lose lost; owe owed owing; steal stole stolen; ride rode ridden; hide hid hidden; bite bitten; throw threw thrown; draw drew drawn; rise rose risen; shake shook shaken; wake woke woken; forget forgot forgotten; send sent; write wrote written; "
  + "tell told; say said; think thought; know knew known; give gave given; take took taken; find found; get got gotten; make made; see saw seen; go went gone; keep kept; hold held; leave left; stand stood; understand understood; become became; come came; show shown; hear heard; read reading; "
  + "decide decision decisions; arrive arrival arrivals; marry marriage; graduate graduation; translate translation; change changed changing; agree agreed; waste wasted wasting; taste tasted tasting; paste pasted pasting; die dying; lie lying; wifi wi-fi; ecommerce e-commerce; tshirt t-shirt t-shirts tee tees; ok okay");
/** Words that only look like another word with an ending. */
const WHOLE = new Set("news wedding james christmas always perhaps series species texas kansas athens sunday monday tuesday wednesday thursday friday saturday lens gas united hundred hourly".split(" "));

const VOWEL = /[aeiouy]/;
const beats = (w: string) => (w.replace(/qu/g, "q").match(/[aeiouy]+/g) ?? []).length;

/** What was before "-ed" or "-ing": "stopp" (stop), "mov" (move), "park". */
function base(rest: string): string {
  if (/([^aeiouy])\1$/.test(rest) || beats(rest) > 1) return rest;
  const e = /[cvz]$|(?:[aeiouy]|r|d)g$|(?:[aeiouy]{2}|[rnl])s$|[^aeiouyrl]l$|(?:^|[^aeiouy])[aeiouy][bdfklmnprst]$/.test(rest.replace(/qu/g, "q"));
  return e ? `${rest}e` : rest;
}

const cache = new Map<string, string>();
/** One spelling for the forms of a word: plural, "-ed", "-ing", "'s", second spellings, "15th". Not a word to show to anyone. */
export function stem(word: string): string {
  const known = cache.get(word);
  if (known !== undefined) return known;
  if (cache.size > 20_000) cache.clear();
  const made = cut(word.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase().replace(/['’](?:s|re|ve|ll|d|m)?$/, "").replace(/['’]/g, ""));
  cache.set(word, made);
  return made;
}

function cut(word: string): string {
  let w = SAME.get(word) ?? word;
  if (/^\d/.test(w)) return w.replace(/(\d),(?=\d{3})/g, "$1").replace(/^(\d+)(?:st|nd|rd|th)$/, "$1");
  if (w.length > 3 && /s$/.test(w) && !/(?:ss|us|is)$/.test(w) && !WHOLE.has(w)) {
    if (/(?:ss|x|ch|sh|zz)es$/.test(w) || /[aeiouy].*oes$/.test(w)) w = w.slice(0, -2);
    else if (/ies$/.test(w) && w.length > 4) w = `${w.slice(0, -3)}y`;
    else w = w.slice(0, -1);
    w = SAME.get(w) ?? w;
  }
  if (!WHOLE.has(w)) {
    if (/ied$/.test(w)) w = w.length > 4 ? `${w.slice(0, -3)}y` : w.slice(0, -1);
    else if (/ed$/.test(w) && !/eed$/.test(w) && VOWEL.test(w.slice(0, -2))) w = base(w.slice(0, -2));
    else if (/ing$/.test(w) && VOWEL.test(w.slice(0, -3))) w = base(w.slice(0, -3));
    else if (/.{4}ation$/.test(w)) w = w.slice(0, -5);
    else if (/.{3}(?:ct|pt|st)ion$/.test(w)) w = w.slice(0, -3);
    else if (/.{3}[^aeiouyp]ly$/.test(w)) w = w.slice(0, -2);
    w = SAME.get(w) ?? w;
  }
  if (/[^aeiou]y$/.test(w) && w.length > 2) return `${w.slice(0, -1)}i`;
  if (/ie$/.test(w) && w.length > 4) return w.slice(0, -1);
  if (/e$/.test(w) && beats(w.slice(0, -1)) > 1) return w.slice(0, -1);
  return w.length > 3 && /([^aeiouy])\1$/.test(w) ? w.slice(0, -1) : w;
}

/** Words that never say what a message is about. */
const EMPTY = new Set(("a an the and or but nor so if then than that this these those there here it its i im ive id ill me my mine myself we us our ours you your yours youre u ur he him his she her hers shes hes they them their theirs who whos whom whose what whats which when where wheres why how hows "
  + "is isnt are arent was wasnt were werent be been being am do does did didnt dont doesnt done doing have has had havent hasnt having can cant could couldnt will wont would wouldnt should shouldnt shall may might must not no nope yes yeah yep ok of to in on at for from by with without about into onto over under up down out off as "
  + "just only also too very really even ever never always any some all both each every either neither such own same else etc please pls plz thanks thank hi hey hello oh well lol um uh hmm gonna wanna gotta lets let because cause while until till since though although between during before after again still yet already now via per vs "
  + "thats theres theyre were r y n s t re ve ll d m amp impex").split(" "));
/**
 * The small words of Spanish, Portuguese, Italian, French and German, but for those that mean something in English (son, war,
 * die, bin, comment) or are names (Mia, Ella). Written with a capital inside a sentence they are one after all: "to LA", "at MIT".
 */
const EMPTY_ELSEWHERE = new Set(("el la los las lo un una unos unas del al que qué quien quién cual cuál cuales cuando cuándo donde dónde como cómo porque es está estoy están era fue ser estar hay ha en con por para sobre entre hasta desde muy más mas pero también si sí ya yo tú él ellos ellas nosotros usted ustedes mi mis tu tus su sus se te le les nos este esta esto ese esa eso "
  + "um uns umas os da dos das na nas ao aos em com não sim eu você ele ela eles elas meu minha seu sua isso isto quando onde qual quem foi são il gli dei degli della delle nel nella che chi perché è sono sei siamo ho hai abbiamo mio tuo tua suo questo questa quello più non anche "
  + "des du de et ou où dans sur avec pour par sans est sont était suis êtes je ils elle elles nous vous mon ma mes ton ta tes sa ses ce cet cette ces ça qui quoi quel quelle quels quelles pourquoi quand ne pas plus très mais aussi avons avez ont "
  + "der den dem ein eine einen einem einer und oder aber nicht auch mit für auf aus bei nach von vom zu zum zur ist sind bist sein haben habe ich er sie wir ihr mich mir dich dir uns euch ihm ihn ihnen mein meine meinen meiner dein deine wer wie wo wann warum welche welcher welches dass daß wenn weil noch schon sehr").split(" "));
/** Words that say a little: they add to a match and never make one. */
const LIGHT = new Set(("good great nice best better bad worse new old big small large little long short high low right left full whole real different other another first second third last next few many much more most less enough "
  + "find get give make take put want need like know think look see go come say tell ask help use try keep start stop seem mean bring turn feel leave become happen hold follow show let run set add change check update open close remind remember recommend suggest explain describe create generate translate convert summarize "
  + "write send draft message text note reply answer question thing stuff way lot bit kind type sort place time day date week month year today tomorrow yesterday tonight morning afternoon evening night hour minute second moment number amount people person man woman guy one two three four five six seven eight nine ten "
  + "idea info information detail example reason part side end point case fact life world word sentence line list name sure maybe probably actually currently exactly basically literally pretty quite almost later soon early late ago once twice sometimes often usually today everything something anything nothing everyone someone anyone "
  + "work job home house call talk speak say plan able possible important easy hard happy sorry fine cool okay free recent quick fast slow simple ready back away around near far together instead maybe yours tip option today monday tuesday wednesday thursday friday saturday sunday "
  + "january february march april may june july august september october november december").split(" ").map(stem));

export interface Word { stem: string; /** Says little by itself. */ weak: boolean; /** Written like a name: a capital inside a sentence. */ name: boolean; /** Digits only. */ number: boolean }

const TOKEN = /\d+(?:st|nd|rd|th)(?![\p{L}\p{N}])|\d[\d,.:]*\d|[\p{L}\p{N}]+(?:['’-]\p{L}+)*/gu;
const UNSPACED = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/u;
let segmenter: Intl.Segmenter | undefined;

/** The words of a text that say something, each once, in the order they were written. */
export function wordsOf(text: string): Word[] {
  const found = new Map<string, Word>();
  for (const m of text.matchAll(TOKEN)) {
    const parts = UNSPACED.test(m[0]) ? [...(segmenter ??= new Intl.Segmenter(undefined, { granularity: "word" })).segment(m[0])].map((s) => s.segment)
      : /-/.test(m[0]) && !/^(?:b-day|wi-fi|e-commerce|t-shirts?)$/i.test(m[0]) ? m[0].split("-") : [m[0]];
    for (const raw of parts) {
      const low = raw.toLowerCase().replace(/['’]/g, "");
      if (EMPTY.has(low) || EMPTY.has(raw.toLowerCase().replace(/['’].*$/, "")) || low.length < 2 && !UNSPACED.test(raw)) continue;
      const name = /^\p{Lu}/u.test(raw) && !/(?:^|[.!?:\n"“])\s*$/.test(text.slice(Math.max(0, m.index - 3), m.index)) && m.index > 0;
      if (!name && EMPTY_ELSEWHERE.has(low)) continue;
      const s = stem(raw), number = /^\d[\d.:]*$/.test(s);
      if (!s) continue;
      const had = found.get(s);
      if (had) { if (name) had.name = true; continue; }
      found.set(s, { stem: s, weak: LIGHT.has(s) || number && s.replace(/\D/g, "").length < 4, name, number });
    }
  }
  return [...found.values()];
}

/** Near in meaning: any word of a group stands for the others. A group with ":" ties the words after it to the one before it, not to each other. */
const NEAR = "couch sofa; shoe: sneaker boot trainer sandal heel; car: vehicle auto truck suv van; fly: flight plane; flight: plane airline airport ticket; hotel: airbnb accommodation lodging motel resort; trip travel vacation journey getaway; trip: flight hotel; vacation holiday; gift present; "
  + "supplier vendor distributor wholesaler; client customer; boss manager supervisor; colleague coworker teammate; job: position role career interview; doctor: physician gp clinic hospital; dentist: tooth dental; medicine medication pill prescription meds; sick ill flu fever; hospital: surgery operation; surgery operation; salary wage income; rent: lease landlord; "
  + "apartment flat condo; house home; address: street avenue road; phone cell mobile iphone smartphone; laptop computer macbook pc; movie film; show: series episode season watch; book: novel read author; song: music track playlist album band; music: playlist band album concert; garbage trash rubbish; store shop; meeting: appointment; "
  + "wedding: marry bride groom engaged honeymoon reception vow bridesmaid bachelorette; engaged: propose fiance; anniversary: marry wedding; birthday: born; food: meal dinner lunch breakfast; dinner supper; restaurant: dinner lunch eat; price cost quote fee; budget: spend cost; contract agreement; invoice bill; money: dollar cash owe pay loan; debt: owe loan borrow; owe: borrow lend; email mail; repair fix; purchase buy; buy: order; order: buy purchase; "
  + "arrive: deliver ship; deliver: arrive ship; begin start; finish complete; school: grade teacher class kindergarten; teacher: tutor instructor professor; lesson class course; exam test quiz; exam: midterm final; homework assignment; dog: puppy pet; cat: kitten pet; pet: vet; vet: pet; jog run; run: marathon; workout exercise gym fitness; language: spanish french german italian portuguese english chinese japanese hebrew arabic russian korean; "
  + "color: red blue green yellow black white purple orange pink brown gray gold silver beige; password passcode pin; code password; wifi internet router; insurance: policy; lawyer attorney; accountant bookkeeper; accountant: tax; party celebration; website site; restaurant cafe; hurt pain ache injury sore; university college campus; deadline due; schedule: shift calendar; employee staff worker; hire employee; quote estimate; garden yard lawn; "
  + "clothes: shirt jacket dress pants jeans sweater coat shoe suit; size: wear fit; favorite: love prefer best; hate dislike; hair haircut; hair: barber salon; key lock; car: drive; truck: drive pickup; park: parking; child kid; child: son daughter baby toddler twin; kid: son daughter baby toddler twin girl boy; daughter: girl; son: boy; twin: girl boy; parent: mother father; wife husband: spouse partner; spouse partner; partner: wife husband boyfriend girlfriend fiance fiancee; "
  + "stove oven cooktop; faucet tap sink; plumber: pipe drain leak toilet sink faucet; leak: drip; toilet bathroom restroom; laundry: washer dryer washing detergent; heater furnace boiler heating radiator; roof: gutter shingle; basement cellar; attic loft; mortgage: loan; contractor builder; handyman: repair; electrician: wiring outlet breaker; lawn: grass mow; plant: flower garden; curtain blinds; rug carpet; mattress bed; "
  + "glasses: eye optometrist; optometrist: eye; therapist: therapy counselor psychologist; physio physiotherapy physiotherapist; vaccine shot jab; cough: cold; insomnia: sleep; sleep: nap asleep; asleep: sleep insomnia; tired exhausted sleepy; stress anxiety anxious nervous worried; scared afraid fear; tobacco cigarette cigar vape; smoke: tobacco cigarette cigar vape; alcohol: beer wine liquor whiskey drunk; asthma: inhaler; diabetes: insulin; funeral: die death; die death dead; "
  + "popular: bestseller seller; ex: boyfriend girlfriend husband wife; baby: due; appointment: doctor dentist; complaint: review; nanny babysitter sitter; roommate flatmate housemate; salary: raise earn; bank: account loan; discount coupon promo; deposit: pay; subscription membership; refund: return; presentation slides deck pitch; resume cv; quit resign; inventory stock; shipment package parcel; package: ship deliver arrive; warehouse: storage; logo: brand branding rebrand; rebrand: logo brand; flyer leaflet brochure poster; review: rating star; company: firm business; "
  + "paper essay thesis; professor prof; semester sem term; major: degree study; scholarship: grant; grade: score gpa; kindergarten daycare preschool nursery; recital concert performance; practice: training rehearsal; game match; team: club; coach trainer; tryouts audition; learn study; teach: tutor lesson; "
  + "dessert: cake cookie pie chocolate candy; cake: bake dessert; bread: loaf sourdough; soda: coke cola; grocery supermarket; barbecue bbq grill; meat: beef pork chicken steak; seafood: fish shrimp crab lobster; shellfish: shrimp crab lobster; fish: salmon tuna; nut: peanut almond walnut cashew pecan; dairy: milk cheese yogurt butter; coffee: espresso latte cappuccino; vegetarian: vegan meat; "
  + "luggage suitcase baggage; pack: suitcase luggage; train: station rail; taxi cab uber lyft; beach: ocean sea; camp: tent; hike: trail; cruise: ship boat; boat: sail; abroad overseas; reserve: book; bike bicycle; motorcycle motorbike; tire: flat wheel; gas fuel petrol; mechanic: garage car repair; truck: semi rig; license: dmv; "
  + "printer: print ink toner; screen monitor display; charger: battery; headphones earbuds airpods; software app program; game: playstation xbox nintendo; pants trousers jeans; hat cap beanie; jewelry: ring necklace earring bracelet; "
  + "wife spouse; husband spouse; sibling: brother sister; grandparent: grandmother grandfather; baby newborn; baby: pregnant; photo picture image; photographer: photo picture; license permit; diet: eat food; weight: kilo pound diet; name: called; drink: beer wine coffee tea; cup mug; subscription: subscribe; renew: renewal; delivery: courier; team: colleague; friend buddy; move: relocate; delay postpone; cancel: refund; tax: irs";
const nearby = new Map<string, Set<string>>();
const tie = (a: string, b: string) => { if (a !== b) { (nearby.get(a) ?? nearby.set(a, new Set()).get(a)!).add(b); (nearby.get(b) ?? nearby.set(b, new Set()).get(b)!).add(a); } };
for (const group of NEAR.split(";")) {
  const [heads, tails] = group.split(":").map((part) => part.trim().split(/\s+/).map(stem));
  if (tails) for (const h of heads!) for (const t of tails) tie(h, t);
  else for (const [i, a] of heads!.entries()) for (const b of heads!.slice(i + 1)) tie(a, b);
}
/** It is one of the words above, so what it means is known: "street", "blue". */
export const isOrdinary = (s: string): boolean => nearby.has(s);
/** Words that only look as if someone does it: a mother is not one who moths. */
const NOT_DOERS = new Set("mother brother father sister daughter corner number flower tower shower counter master letter poster proper tender factor matter butter offer layer order paper dinner summer winter weather water river silver bother center color doctor motor border cover power super finger under never ever over other either whether together rather".split(" ").map(stem));

/** The words close to this one: same meaning ("sofa"), the general for the special ("shoe", "sneaker"), the doer for the deed ("roofer", "roof"). */
export function near(s: string): ReadonlySet<string> {
  const found = new Set(nearby.get(s));
  const doer = /^(.{4,})(?:er|or)$/.exec(s);
  if (doer && !NOT_DOERS.has(s)) for (const deed of [doer[1]!, stem(`${doer[1]}e`), stem(`${doer[1]}ing`)]) { found.add(deed); for (const n of nearby.get(deed) ?? []) found.add(n); }
  if (/^[a-z]{4,}$/.test(s)) for (const who of [`${s}er`, `${s}or`]) if (!NOT_DOERS.has(who)) found.add(who);
  found.delete(s);
  return found;
}

const KEYS: Record<string, string> = { q: "wa", w: "qeas", e: "wrsd", r: "etdf", t: "ryfg", y: "tugh", u: "yijh", i: "uokj", o: "iplk", p: "ol", a: "qwsz", s: "awedxz", d: "serfcx", f: "drtgvc", g: "ftyhbv", h: "gyujnb", j: "huikmn", k: "jiolm", l: "kop", z: "asx", x: "zsdc", c: "xdfv", v: "cfgb", b: "vghn", n: "bhjm", m: "njk" };
const LETTERS = "abcdefghijklmnopqrstuvwxyz";
/** The words one slip of the finger away: a letter missing, doubled, swapped, or the key or vowel next to it. Never the first or last letter alone. */
export function slipsOf(word: string): string[] {
  if (!/^[a-z]{5,14}$/.test(word)) return [];
  const made = new Set<string>();
  for (let i = 0; i < word.length; i++) {
    const a = word.slice(0, i), c = word[i]!, b = word.slice(i + 1);
    if (i && b) made.add(a + b);
    if (b) made.add(a + b[0] + c + b.slice(1));
    if (i) {
      for (const l of LETTERS) made.add(a + l + c + b);
      for (const l of KEYS[c]! + (/[aeiou]/.test(c) ? "aeiou" : "")) made.add(a + l + b);
    }
  }
  made.delete(word);
  return [...made].filter((w) => w.length >= 5);
}

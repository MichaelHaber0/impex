// What he orders that only a tool can do, and an answer that only says it is done (E-1877). "Remind me on Monday at 8" - "I'll remind you on
// Monday at 8." ended as done with no tool run: words in a chat remind nobody. What was done is in the step records (ADR-0094), so the order
// is read here, from his own words, and the answer only for whether it asks, declines, explains or offers instead. Read narrowly on purpose:
// an order missed is what it was before, while a wrong one costs a model call. Songs, code, questions and words he wants written are no orders.
// Pure code.
import { isNow } from "../email/later.ts";
import { askedToAddContact, toReachSomeone } from "../governor-asked.ts";
import { readable } from "../shared/typos.ts";
import { YES } from "./initiative.ts";
import { elsewhere, type Exchange } from "./kept-elsewhere.ts";
import { SECRET } from "./verifier.ts";
import { withoutItsText } from "./word-work.ts";

export type Order = "reminder" | "recurring" | "calendar" | "list" | "contact" | "note" | "fact" | "forget" | "message" | "booking" | "file" | "cancel" | "picture" | "call" | "device";

const DAY = "(?:mon|tues|wednes|thurs|fri|satur|sun)day", UNIT = "(?:sec(?:ond)?|min(?:ute)?|hour|hr|day|week|month)s?";
const HOW_MANY = "(?:\\d+|an?|half an?|one|two|three|four|five|ten|fifteen|twenty|thirty|a couple(?: of)?|a few)";
const CLOCK = `(?:at|by|for|to|until|till|around) \\d{1,2}(?!\\d)|(?:at|by|until|till|around) (?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\\b|\\d{1,2}(?::\\d\\d)? ?[ap]\\.?m\\b|\\d{1,2}:\\d\\d|\\b(?:noon|midnight)\\b|\\bin ${HOW_MANY} ${UNIT}\\b|\\b${HOW_MANY} ${UNIT} (?:before|earlier|ahead|prior|from now)\\b`;
/** A time he names: "at 8", "in 20 minutes", "tomorrow", "on Friday", "every week". */
const WHEN = `(?:${CLOCK}|\\b(?:today|tonight|tomorrow|later|${DAY}s?|weekends?|daily|weekly|hourly|monthly|this (?:morning|afternoon|evening|week|month)|next (?:week|month|year)|(?:every|each) \\w+|(?:jan|feb|mar|apr|may|june?|july?|aug|sep|oct|nov|dec)[a-z]* \\d{1,2}|(?:on )?the \\d{1,2}(?:st|nd|rd|th))\\b)`;
const EVERY = `(?:every|each) (?:single |other |\\d+ )?(?:morning|day|evening|night|afternoon|week|weekday|weekend|month|hour|${DAY})s?`;
/** Up to a few words of a description: no word that starts something else ("a caption for a picture" is no picture). */
const some = (n: number) => `(?:(?!(?:for|of|to|about|with|from|on|in|at|that|which|who|and|or|a|an|the|my|our)\\b)[\\w:.'’-]+ ){0,${n}}`;
const ANY = "[^!?\\n]{0,160}?", NUDGE = "(?:remind|nudge|ping|alert|notify) (?:me|us) (?:again |also |please |both )*";
const THE_LIST = "(?:(?:my|our|the) (?:[\\w'’-]+ ){0,3}?(?:lists?|to-?dos?|groceries)|(?:(?:shopping|grocery|to-?do|packing|guest|gift|wish|watch|reading|bucket|task) ?lists?|groceries))\\b";

/** How a message goes on that was dictated without quotes: "that i'm late", "happy birthday". */
const HEARS = String.raw`(?:that|saying|to say|happy|merry|good (?:luck|morning|night)|congrat\w*|thanks|thank you|and (?:say|tell|ask)|if|whether|know|i['’]?m|i['’]?ll|i['’]?ve|we['’]?re|we['’]?ll|i (?:am|was|will|have|had|got|can['’]?t|cannot|won['’]?t|did|didn['’]?t|do|don['’]?t|want|need|think|thought|said|left|forgot|made|(?:lov|lik|miss)(?:e|ed)?))\b`;
/** "text dana that i'm late": a name in small letters is one when what she is to hear follows. */
const TELLS_WHOM = new RegExp(String.raw`^(?:text|txt|message|dm|whatsapp|e-?mail|tell|ask|notify|let) (?!(?:me|us|myself|it|them|a|an|the|my|our|your|his|her|their|this|that|these|those|in|on|with|about|for|to|from|of|and|or|back|away|only|more|stories|jokes|lies|messages?|texts?|e-?mails?)\b)[a-z][\w'’-]+ ${HEARS}`, "i");
/** What follows an order that is complete: the end of the sentence, a thank you, or how, when and for whom. */
const DONE_HERE = "(?=\\W*$|[,.!]? (?:to|for|about|and|or|at|now|please|pls|plz|asap|right|back|on|in|before|after|until|tomorrow|tonight|today|because|if|i|thanks?|thank you)\\b)";
/** Whom he has called without naming them. */
const CALLED = "(?:mom|mommy|mum|mama|dad|daddy|papa|mother|father|grand(?:ma|pa|mother|father|son|daughter)|parents?|wife|husband|partner|brother|sister|son|daughter|aunt|uncle|cousin|niece|nephew|friend|neighbou?r|boss|manager|assistant|helper|landlord|tenant|doctor(?:['’]s office)?|dentist|vet|nurse|pharmacy|hospital|clinic|school|teacher|(?:baby|dog|pet) ?sitter|plumber|electrician|mechanic|lawyer|accountant|bank|insurance(?: company)?|office|restaurant|hotel|salon|barber|store|shop|airline|courier|customer|client|supplier|landline|cell|front desk|reception|(?:customer|tech) (?:service|support)|support)";
const SWITCHED = "(?:lights?|lamps?|tv|television|heat(?:er|ing)?|thermostat|ac|a/c|air con(?:ditioning|ditioner)?|fan|oven|stove|kettle|coffee (?:machine|maker)|sprinklers?|vacuum|wi-?fi|bluetooth|hotspot|flashlight|torch|do not disturb|dnd|airplane mode|low power mode|volume|music|computer|pc|laptop|printer)";
const PROGRAMS = "(?:spotify|youtube|netflix|hulu|chrome|firefox|safari|gmail|outlook|instagram|tiktok|facebook|whatsapp|telegram|discord|slack|zoom|steam|calculator|camera|notepad|(?:google |apple )?maps|(?:microsoft )?(?:word|excel|powerpoint)|file explorer|task manager|control panel|app store)";

const KINDS: ReadonlyArray<{ kind: Order; ask: RegExp; code?: true }> = [
  // "Remind me what we decided", "remind me of the rules", "remind me to never do that again": told again, or a saying.
  { kind: "reminder", ask: new RegExp(`^${NUDGE}(?:to (?!never\\b)\\w|that (?:i|i['’]m|we|we['’]re|my|our|the|there|it['’]s|he|she|they)\\b|(?:on |by |around )?${WHEN}|(?:about|for|of) ${ANY}${WHEN})|^(?:do not|don['’]?t) let (?:me|us) forget\\b`, "i") },
  { kind: "reminder", code: true, ask: new RegExp(`^(?:set|create|make|add|start|put on|put|schedule|give|get|run|send(?= (?:me|us)\\b)) (?:me |us |up )*(?:an? couple of|an?|the|my|another|one|two|three|\\d+|some|a few) ${some(4)}(?:alarm|timer|reminder|countdown)s?\\b(?! (?:of|app|application|email|e-mail|message|text|card|letter|note|notice|poster|sign|sound|song|system|page|button|feature|template|clock|list)\\b)`, "i") },
  { kind: "reminder", ask: new RegExp(`^wake (?:me|us)(?: up)?\\b${ANY}(?:${CLOCK})`, "i") },
  { kind: "reminder", ask: new RegExp(`^(?:timer|alarm|reminder|countdown)\\b[^!?\\n]{0,20}?(?:\\d|\\btomorrow\\b)|^\\d+[ -]?(?:sec(?:ond)?|min(?:ute)?|hour|hr)s?[ -]timer\\b`, "i") },
  { kind: "reminder", ask: new RegExp(`^i(?:['’]d)? (?:need|want|like|would like) (?:an?|another) (?:[\\w:.'’-]+ ){0,3}?(?:reminder|alarm|timer)\\b${ANY}${WHEN}`, "i") },
  { kind: "reminder", ask: new RegExp(`^(?:text|txt|message|msg|dm|e-?mail|call|phone|ring) (?:me|us)(?: back| again)? (?:on |by |around )?${WHEN}(?!['’]s)`, "i") },
  { kind: "recurring", ask: new RegExp(`^${EVERY}\\b[^!?\\n]{0,40}?[, ] ?(?:please |can you |could you |you )?(?:remind|wake|nudge|send|text|e-?mail|message|tell|give|notify|alert|ping|update|brief) (?:me|us)\\b`, "i") },
  // "Send me ideas for meals I can cook every day" says how often he cooks.
  { kind: "recurring", ask: new RegExp(`^(?:send|text|e-?mail|message|notify|alert|ping|update|brief) (?:me|us)\\b(?![^!?\\n]*\\b(?:i|we|you|he|she|they|people|that|which|for) (?:[\\w'’]+ ){0,4}(?:every|each)\\b)[^!?\\n]{0,120}?\\b(?:${EVERY}|(?<!\\b(?:an?|the|my|our|your) )(?:daily|weekly|hourly|nightly|monthly)(?=\\W*$| (?:at|on)\\b))`, "i") },
  { kind: "recurring", ask: new RegExp(`^(?:send|text|e-?mail|message) (?:my|our|his|her|the) (?!(?:${EVERY}))[^!?\\n]{0,80}?\\b${EVERY}\\b`, "i") },
  { kind: "recurring", ask: /^(?:send|text|e-?mail|message|give) (?:me|us) (?:an?|the|my) (?:daily|weekly|hourly|nightly|monthly|morning|evening) (?:[\w'’-]+ ){1,4}?(?:every|at|by|around) (?:\d|\w+day)/i },
  { kind: "recurring", ask: /^(?:set up|schedule) (?:me )?(?:an?|the|my) (?:daily|weekly|hourly|monthly|nightly|morning|evening|recurring) (?:\w+ ){0,3}?(?:report|summary|briefing|digest|update|check|e-?mail|message|text|task|job|alert)\b/i },
  { kind: "calendar", code: true, ask: /^(?:add|put|place|enter|write|note|mark|save|pencil|block|stick|get|include|log)\b[^!?\n]{0,160}?\b(?:on|in|to|into|onto) (?:(?:(?:my|our) (?:[\w'’-]+ ){0,2}?|the )(?:calendar|cal|gcal|diary|planner)|(?:my|our) (?:schedule|agenda))\b(?! (?:view|template|table|grid|section|tab|entry in)\b)/i },
  { kind: "calendar", code: true, ask: /^(?:create|add|make|set up|schedule|enter|put) (?:me )?(?:an?|the|this|that|another) (?:[\w'’-]+ ){0,4}?calendar (?:event|entry|invite|appointment|hold|block)s?\b/i },
  { kind: "calendar", ask: new RegExp(`^schedule (?:(?:an?|the|my|our|another|some) )?(?:[\\w'’-]+ ){0,4}?(?:meeting|call|appointment|appt|event|session|check-?in|interview|visit|haircut|check-?up|catch-?up|sync|demo|delivery|pick-?up|breakfast|brunch|lunch|dinner|drinks|coffee|date|playdate|party|walk|run|ride|hike|swim|drive|workout|gym|yoga|massage|cleaning|lesson|class|training|practice|tour)\\b(?! (?:plan|schedule|program|timetable|routine|list|template|series|content|post|page)s?\\b)${ANY}${WHEN}`, "i") },
  { kind: "calendar", ask: new RegExp(`^block (?:off|out) ${ANY}${WHEN}`, "i") },
  { kind: "calendar", ask: new RegExp(`^(?:move|reschedule|postpone|push(?: back)?|shift|change) (?:my|our|the|that|this) (?:[\\w:.'’-]+ ){0,4}?(?:meeting|call|appointment|appt|event|session|interview|reminder|alarm|booking|reservation|flight|lunch|dinner)\\b${ANY}\\b(?:to|until|till|by|for)\\b${ANY}(?:${WHEN}|\\b\\d)`, "i") },
  { kind: "list", code: true, ask: new RegExp(`^(?:add|put|include|write|stick|throw|remove|take|cross|check|tick|delete|scratch|drop|clear)\\b[^!?\\n]{0,200}?\\b(?:to|on|onto|in|into|from|off) ${THE_LIST}(?! (?:view|element|item|in the)\\b)`, "i") },
  // "Make a shopping list with milk and eggs" names what goes on it (E-2215). "Make a packing list for Miami" asks for the words.
  { kind: "list", code: true, ask: /^(?:(?:make|create|start|set up|begin|open|new) (?:me |us )?(?:(?:an?|my|our|the|another) )?)(?:new )?(?:shopping|grocery|groceries|to-?do|packing|guest|gift|wish|watch|reading|bucket|task) ?list\b(?:(?: called [\w'’ -]{1,40}?| for [^,:!?\n]{1,60}?)?(?: with(?! (?:me|you|everything|every|all|the|things?|stuff|items|ingredients?|what|whatever|some|enough|ideas?|prices?|categor\w+|check ?box\w*|columns?|a|an|at|no|only|\d+|\w+ (?:ideas|items|things|sections|columns|categories)|(?:[\w'’-]+ ){0,2}?(?:movies|films|shows|series|books|novels|songs|snacks|meals|stuff|essentials|basics|adventures|activities|places|experiences)|[\w'’-]+ (?:like|about|such as))\b)| and (?:add|put)\b) ?[\w"“'‘*-]|(?<=^(?:start|begin|set up|new|open (?:(?:me|us) )?(?:an?|another|new))\b[^!?\n]{0,60})\W*$)/i },
  { kind: "contact", ask: /^(?:save|store) (?:(?:the |my )?(?!it['’]s)[\w'’-]+['’]s|his|her|their|this) (?:[\w'’-]+ ){0,2}?(?:number|phone|e-?mail|address|birthday|contact|details)\b(?! (?:to|in|into|on|at|from|with|as (?:an?|the|text|json|csv))\b)|^(?:save|store) (?:[^!?\n]{0,60}?\(?\d{3}\)?[ .-]\d{3}[ .-]?\d{4}\b|(?:[\w'’-]+ ){1,5}?(?:number|phone|e-?mail|address|contact) as(?:\W*$| (?!(?:an?|the|is|text|json|csv|integer|string)\b)\w))/i },
  { kind: "contact", code: true, ask: /^(?:add|put|save|store|enter) [^!?\n]{1,100}? (?:to|in|into|on) (?:(?:my|our|the) )?(?:(?:phone|google|iphone) )?(?:contacts?(?: list)?|address ?book|phone ?book)\b(?! (?:page|section|form|component|tab|screen|in (?:the|this)|on (?:the|this))\b)/i },
  { kind: "note", code: true, ask: /^(?:make|take) (?:me )?an? (?:quick |mental |short )?note\b(?! (?:for|to) (?:my|our|the|his|her|their|an?|[A-Z])\b)|^(?:note|jot|write|put) (?:this|that|it|them|these) down\b|^save (?:this|that|it|these|those|them)\b(?! as\b)/i },
  { kind: "booking", ask: /^(?:book|reserve) (?:me |us )?(?:an?|the|my|our|two|three|\d+|some) (?:[\w'’-]+ ){0,4}?(?:table|room|hotel|flight|tickets?|seats?|appointment|appt|court|cab|taxi|uber|lyft|ride|car|haircut|massage|session|slot|spot|trip|stay|nights?|train|class|restaurant|tour|venue|visit)\b|^(?:book|reserve) (?:me |us )?(?:flights?|tickets?|seats?|rooms?|hotels?) (?:to|for|in|at|from|on)\b|^(?:call|get|order) (?:me|us) an? (?:cab|taxi|uber|lyft)\b|^book (?:me |us )?(?:an?|the|my|our|another|some|two|three|\d+) \w/i },
  { kind: "booking", ask: /^(?:(?:order|buy|purchase) (?:me|us) (?:an?|some|the|two|three|more|another|\d+)|order (?:an?|some|more|another)) (?!time\b)\w|^(?:pay|settle) (?:my|our|the|this|that|[\w-]+['’]s) (?:[\w'’-]+ ){0,4}?(?:bill|rent|invoice|fine|balance|fees?|tax(?:es)?|mortgage)\b/i },
  // "Pay ACME $250", "order 3 towels from the cheapest site"; not "pay less than $50", "order 20 was shipped from the shop".
  { kind: "booking", ask: /^pay (?!(?:attention|less|more|only|under|over|off|up|for|it|with|by|via|using)\b)[a-z][\w'’-]*(?: [\w'’-]+){0,3} [$€£]?\d|^(?:buy|order|purchase) (?:an?|some|the|my|two|three|four|five|more|another|\d{1,2}) (?!(?:is|was|has|had|arrived|shipped|came|got|placed|not|and|or)\b)[^!?\n]{0,80}?\b(?:on|from|at) (?:amazon|ebay|etsy|walmart|target|costco|uber ?eats|doordash|instacart|grubhub|(?:the|that|this|my) (?:[\w'’-]+ ){0,4}?(?:site|store|shop|website|page)|[\w-]+\.(?:com|net|org|co|shop))\b|^(?:buy|order|purchase) (?:[\w'’-]+ ){1,8}?in (?:my|the) (?:cart|basket)\b|^(?:buy|purchase) (?:an?|some|more|another|two|three|four|five|\d{1,2}) (?!(?:time|bit|lot|or)\b)[^!?\n]+$/i },
  { kind: "message", ask: new RegExp(`^(?:text|message|msg|e-?mail|ask|tell|notify) (?:my|our|his|her) (?:(?!(?:an?|the)\\b)[\\w'’-]+ ){1,3}?(?:to\\b|${HEARS})|^send (?:my|our|his|her) (?:(?!(?:an?|the)\\b)[\\w'’-]+ ){1,2}?(?:an?|the|some|this|that|these|those) \\w`, "i") },
  { kind: "message", code: true, ask: /^send (?:off )?(?:an?|another|the|this|that|one|my|our) (?:(?!(?:to|for|from)\b)[\w'’-]+ ){0,3}?(?:e-?mail|mail|text|message|msg|sms|note|reply|response|invite|invitation|whatsapp|dm) to (?!(?:me|us|myself|space|santa|yourself|the (?:world|universe|server|queue|console|log|screen|browser|list|channel))\b)\w/i },
  // "Email sam the new prices", not "email marketing the right way".
  { kind: "message", ask: /^(?:e-?mail|text|send|forward) (?!(?:me|us|it|them|this|that|these|those|marketing|templates?|address(?:es)?|lists?|signatures?|subjects?|newsletters?|campaigns?|accounts?|ideas?|tips|messages?|texts?|e-?mails?|to|out|off|over|back|for|in|on|with|about|and|or|a|an|the|my|our|your|his|her|their|some|all|more|is|are|was|were|has|had|can|could|will|would|should|does)\b)[a-z][\w'’-]+ (?:the|a|an|my|our|your|his|her|some|this|that|these|those) \w/i },
  { kind: "message", ask: /^(?:shoot|drop|fire off) (?!(?:me|us|it|the)\b)(?:[\w'’-]+ ){1,3}?(?:text|message|msg|e-?mail|line|note|dm)\b/i },
  { kind: "file", ask: /^(?:delete|remove|trash|erase|rename|move|copy|duplicate|archive|zip|unzip) (?:(?:my|the|this|that|a|all|these|those) )*(?:[\w'’-]+ ){0,3}?(?:(?:files?|folders?|documents?) )?[\w()-]{1,60}\.[a-z][a-z0-9]{1,4}\b/i },
  { kind: "file", code: true, ask: /^(?:delete|remove|trash|erase|rename|move|copy|archive|empty|clear|zip) (?:my|the|this|that|all(?: my| the)?) (?:[\w'’-]+ ){0,3}?(?:files?|folders?|downloads|recycle bin|documents?|screenshots?|photos?|pictures?|videos?|pdfs?|spreadsheets?|recordings?)\b(?=\W*$|,? (?:to|from|in|into|on|of|called|named|older|i|we|it|because|cause|please|pls|now|asap|thanks?|thank you)\b| ["“'‘][^"“”\n]{1,60}["”'’] (?:to|as|into)\b)(?![^!?\n]{0,60}? (?:to|from|in|on) (?:the|this|that|my) (?:[\w'’-]+ )?(?:left|right|top|bottom|middle|cent(?:er|re)|side|front|back|start|beginning|end|page|slide|site|website|post|text|list|story|section|document|letter|header|footer|article|blog|flyer|menu|invitation|poem|essay|report|presentation|deck)\b)|^(?:move|copy|put|save) [^!?\n]{1,80}? (?:to|into|in) (?:my|the|a) (?:[\w'’-]+ ){0,3}?(?:folder|directory|desktop|downloads)\b/i },
  { kind: "cancel", code: true, ask: /^(?:cancel|delete|remove|clear|turn off|switch off|stop|dismiss|snooze|disable) (?:all )?(?:of )?(?:my|the|that|this|our|all|those|these|every) (?:[\w:.'’-]+ ){0,5}?(?:reminders?|alarms?|timers?|appointments?|appt|meetings?|events?|bookings?|reservations?|subscriptions?|memberships?|orders?|flights?|scheduled \w+|notifications?|alerts?)\b(?! (?:list|manager|bar|section|button|system|handler|listener|settings?)\b)(?! (?:from|in) (?:the|this|my|our) (?:story|list|text|letter|agenda|plan|draft|document|e-?mail|table|page)\b)|^unsubscribe (?:me|us)?\b ?(?:from|to)\b/i },
  { kind: "picture", code: true, ask: new RegExp(`^(?:make|create|generate|draw|paint|design|render|produce|sketch) (?:me |us )?(?:an?|another|some|the|two|three|\\d+) ${some(5)}(?:picture|image|photo|illustration|drawing|painting|logo|poster|wallpaper|portrait|icon|sticker|cartoon|meme|avatar|banner)s?\\b(?! (?:description|prompt|idea|caption|name|size|tag|gallery|upload|slider|carousel|button)s?\\b)(?![^!?\\n]*\\b(?:ascii|svg|emojis?|text|words|mermaid|html|css)\\b)`, "i") },
  { kind: "picture", ask: new RegExp(`^(?:take|snap|grab|capture|shoot) (?:me )?(?:an?|another|one|some|two|three) (?:(?:quick|new|full|clear|good|nice|better|close-?up|full[- ]page|before|group) )*(?:screen ?shots?|screen grabs?|photos?|pictures?|pics?|selfies?)(?=\\W*$| (?:of|with|from|for|and|please|pls|now)\\b)`, "i") },
  { kind: "call", code: true, ask: new RegExp(`^(?:call|phone|ring|dial|facetime) (?:up )?(?:911|112|999|(?:an? |the )?(?:ambulance|police|cops|fire (?:department|brigade)|emergency services)|(?:(?:my|our|his|her|their|the) (?:[\\w'’-]+ ){0,2}?)?${CALLED})${DONE_HERE}`, "i") },
  { kind: "call", code: true, ask: new RegExp(`^(?:call|phone|facetime) (?!(?:me|us|it|them|him|her|this|that|these|those|off|out|on|in|up|for|an?|the|my|our|your|his|their|some|all|now|later|again|back|upon|of|by|to|and|or|today|tomorrow|tonight|soon|dibs|shotgun|quits|truce|heads|tails|bluff|bs|cap|cent(?:er|re)s?|duty|girls?|waiting|recordings?|forwarding|logs?|history|names?|options?|times?|notes?|scripts?|lists?|sheets?|function|method|cases?|numbers?|apps?|plans?|screens?)\\b)[a-z][\\w'’-]+(?: (?:and (?:tell|ask|say|let|see|find|check|make|get|cancel|move)|for me|about|at|now|please|pls|asap|right now|back|on (?:whatsapp|facetime|speaker))\\b|\\W*$)`, "i") },
  { kind: "device", code: true, ask: new RegExp(`^(?:(?:turn|switch) (?:(?:on|off|up|down) (?:all )?(?:(?:the|my|our) )?(?:[\\w'’-]+ ){0,3}?${SWITCHED}|(?:all )?(?:(?:the|my|our) )?(?:[\\w'’-]+ ){0,3}?${SWITCHED} (?:on|off|up|down))|dim (?:the|my|our) (?:[\\w'’-]+ ){0,2}?lights?)\\b`, "i") },
  { kind: "device", ask: new RegExp(`^play (?:me |us )?(?:(?:some|the|my|an?|that|this|more|any) )?(?:[\\w'’-]+ ){0,4}?(?:music|songs?|jazz|playlist|album|radio|podcast|audiobook)\\b(?! theory\\b)(?![^!?\\n]*\\b(?:game|quiz|trivia|guitar|piano|chords?)\\b)`, "i") },
  { kind: "device", ask: new RegExp(`^(?:open|launch|start(?: up)?) (?:up )?(?:(?:the|my) )?${PROGRAMS}(?: app)?(?=\\W*$| (?:please|pls|now|for me|on my (?:pc|computer|laptop|phone|mac|desktop|iphone))\\b)`, "i") },
  { kind: "device", code: true, ask: /^print (?:out |off )?(?:me )?(?:(?:\d+|one|two|three|four|five|ten|a few|some|another|a) (?:[\w-]+ )?cop(?:y|ies) of\b|(?:my|our|the|this|these|those|that) (?:[\w'’-]+ ){0,3}?(?:boarding pass(?:es)?|tickets?|(?:shipping |return )?labels?|flyers?|contracts?|lease|receipts?|invoices?|photos?|pictures?|pdfs?|documents?|r[eé]sum[eé]s?|cv|itinerary|certificates?|posters?|coupons?)\b)/i },
];
const LIST = new RegExp(`\\b${THE_LIST}`, "i");
/** The words that begin a message to somebody. "Write an email to Bob" asks for the words. */
const TO_SOMEBODY = /^(?:e-?mail|mail|text|txt|message|msg|dm|whatsapp|notify|inform|tell|ask(?! \S+ (?:fewer|less|more)\b)|let|send|forward|share|reply|respond|follow up|reach out|cc)\b/i;
const CODE = /\b(?:react|vue|angular|javascript|typescript|python|java|swift|kotlin|unity|arduino|html|css|sql|components?|functions?|variables?|methods?|code|scripts?|endpoint|api|frontend|backend|database|apps?|website|web ?page|widget|plugin|module|game)\b/i;

/** Words that open an order without being it. */
const LEAD = /^(?:(?:please|pls|plz|kindly|hey|hi|hello|yo|impex|jarvis|ok(?:ay)?|alright|now|so|also|and|then|but|first|next|finally|just|actually|oh|btw|by the way|thanks|yes|sure|(?:can|could|would|will) (?:you|u)|i (?:need|want|would like) (?:you|u) to|i['’]d (?:like|love) (?:you|u) to|(?:do not|don['’]?t) forget to|make sure (?:to|you)|be sure to|go ahead and|let['’]s|do me a favou?r and)\b[\s,:.!-]*)+/i;
/** A sentence that asks something. "Can you ..." is an order, "when I get home, remind me" has a condition. */
const ASKS = /^\W*(?:(?:hey|hi|ok(?:ay)?|so|and|but|impex|um|well)[\s,]+)*(?:(?:what|how|where|who|whom|whose|which|why|should|shall|does|did|is|are|was|were|am|has|have|had|may|might)\b|when\b(?=[^\n]*\?)|do (?!me\b|not\b)|(?:can|could|would|will) (?!(?:you|u)\b))/i;
/** What stands before "and" in the same clause runs on over it: "an app where I can add tasks and set a reminder". */
const RUNS_ON = /\b(?:that|where|which|who|whose|when|if|so|to(?!-)|can|could|would|should|lets?|able|wants?|how|because|while|says?|said|saying)\b/i;
/** Something to be written or built: what follows the comma may be what it says or does. */
const MAKES = /^(?:write|create|build|make|code|develop|design|draft|compose|generate|program|implement|translate|explain|describe)\b[^,]*\b(?:scripts?|apps?|program|code|function|website|site|page|game|story|poem|essay|bot|component|class|feature|e-?mail|letter|message|text|post|song|lyrics|dialogue|scene|prompt)\b/i;

/** "Tell my kids a story about dragons": the words are for the reply, whoever hears them. */
const TELLS_A_TALE = /^(?:tell|read|sing) (?:(?:my|our|his|her|the) )?(?:[\w'’-]+ ){1,2}?(?:an?|the|some|one|another) (?:[\w'’-]+ ){0,3}?(?:stor(?:y|ies)|tales?|jokes?|poems?|riddles?|songs?|lullab(?:y|ies)|rhymes?)\b/i;

/** The words from each place in a sentence where an order may begin. */
function* begins(sentence: string): Generator<string> {
  yield sentence;
  const first = sentence.replace(/^\W+/, "").replace(LEAD, "");
  if (MAKES.test(first)) return;
  const keeps = FACT.test(first); // "remember that my flight is at 9 and remind me at 7" orders both
  let n = 0;
  for (const m of sentence.matchAll(/,\s+|\s(?:and|then|but|also|plus|so)\s/gi)) {
    if (++n > 20) return;
    const before = sentence.slice(0, m.index);
    if (/^(?:,|\sso\s)/i.test(m[0]) || keeps || !RUNS_ON.test(before.slice(before.lastIndexOf(",") + 1))) yield sentence.slice(m.index + m[0].length);
  }
}

/** The calendar, or the file, was written in this talk and no tool made it: a reply can change it. */
const writtenHere = (talk: readonly Exchange[], name: RegExp): boolean => talk.some((e) => !e.did.some((d) => d.changes !== false) && name.test(`${e.said}\n${e.reply}`));

const IT = "(?:it|that|this|them|those|that one)", ENDS = "(?: (?:please|pls|now|then|again|too|instead|off|out|over|to (?:him|her|them)))*\\W*$";
const UNDO = new RegExp(`^(?:cancel|delete|undo|remove) ${IT}${ENDS}`, "i"), STOP = new RegExp(`^(?:cancel|delete|undo|remove|stop|clear|turn off|drop|scrap) (?:${IT}|the (?:reminder|alarm|timer))${ENDS}`, "i");
const RETIME = new RegExp(`^(?:make|change|move|push|shift|switch|set|reschedule|postpone) (?:it|that|this|them)\\b${ANY}(?:${WHEN}|\\b\\d{1,2}\\b)`, "i"), SEND_IT = new RegExp(`^send (?:${IT}|the (?:e-?mail|mail|message|text|draft|reply|invite|invitation))${ENDS}`, "i");
const SENT = /send|mail|message|sms|whatsapp|telegram|reply/i;
/** "Cancel it", "make it 9 instead", "send it": an order about what a tool set up, or what was drafted, a moment ago. */
function orderAboutIt(order: string, talk: readonly Exchange[]): Order | undefined {
  const did = (talk.at(-1)?.did ?? []).filter((d) => d.changes !== false), set = did.some((d) => COMES_BACK.test(d.tool));
  if ((did.length && UNDO.test(order)) || (set && STOP.test(order))) return "cancel";
  if (set && RETIME.test(order)) return "calendar";
  const lately = talk.slice(-2);
  return SEND_IT.test(order) && lately.some((e) => orderIn(e.said) === "message") && !lately.some((e) => e.did.some((d) => d.changes !== false && SENT.test(d.tool) && !/draft|compose/i.test(d.tool))) ? "message" : undefined;
}

function orderAt(from: string, talk: readonly Exchange[], text = from): Order | undefined {
  const order = from.replace(/^\W*(?:\d+[.)]\s*)?/, "").replace(LEAD, "").slice(0, 400);
  if (!/^[a-z\d]/i.test(order) || TELLS_A_TALE.test(order)) return undefined;
  const it = orderAboutIt(order, talk);
  if (it) return it;
  if (FORGETS.test(order)) return putAside(order, text) ? undefined : "forget";
  const code = CODE.test(order);
  for (const k of KINDS) {
    if ((k.code && code) || !k.ask.test(order)) continue;
    // "Take milk off my shopping list" asks the same as "add milk to my shopping list": is that list in this talk?
    if (k.kind === "list" && !elsewhere(`add it to ${(LIST.exec(order)?.[0] ?? "list").replace(/^(?!(?:my|our|the) )/i, "my ")}`, talk)) return undefined;
    if (k.kind === "calendar" && !/\b(?:my|our) (?!(?:schedule|agenda)\b)/i.test(order) && writtenHere(talk, /\b(?:calendar|planner|diary|schedule|agenda)\b/i)) return undefined;
    const file = k.kind === "file" ? /[\w()-]+\.[a-z][a-z0-9]{1,4}\b/i.exec(order)?.[0] : undefined;
    if (file && writtenHere(talk, new RegExp(`(?<![\\w-])${file.replace(/[.()]/g, "\\$&")}\\b`, "i"))) return undefined;
    // "Turn on the lamp" in a game that is told here.
    if (k.kind === "device" && talk.slice(-12).some((e) => /\b(?:game|adventure|dungeon|quest|role-?play\w*|pretend\w*)\b/i.test(`${e.said}\n${e.reply}`))) return undefined;
    // What was made a moment ago may be what "save this" is about, and it is saved.
    if (k.kind === "note" && /^save\b/i.test(order) && talk.at(-1)?.did.some((d) => d.changes !== false)) return undefined;
    return k.kind;
  }
  if (askedToAddContact(order).length) return "contact";
  // "Can you send Bob the invoice?" is no question, "Send it to Bob?" is one. And the capital at the start of a sentence is no name.
  const asked = /\b(?:can|could|would|will) (?:you|u)\b/i.test(from) ? order.replace(/\?\W*$/, "") : order, plain = / [a-z]{2}/.test(asked) ? asked[0]!.toLowerCase() + asked.slice(1) : asked;
  return TO_SOMEBODY.test(order) && (TELLS_WHOM.test(order) || toReachSomeone(plain, true)) ? "message" : undefined;
}

const A_FACT = /\b(?:is|are|was|were|has|have|had|am|like|love|hate|prefer|live|work|drive|own|use|take|speak|can['’]?t|cannot|don['’]?t|never|always|parked|named|called|allergic)\b|['’](?:m|s|ve|re)\b/i;
const FACT = /^(?:(?:remember|memori[sz]e|keep in mind)(?: that)?[,:]? (?=(?:my|our|i|i['’]m|i['’]ve|we|we['’]re)\b)|note(?: down)?(?: that)?[,:]? (?=(?:my|our)\b))(?!(?:i|we)(?:['’]ve)? (?:just )?(?:told|said|asked|mentioned|sent|gave|showed|talked|discussed|agreed|spoke)\b)/i;
/** What may stand behind the fact: he wants a word back, or says thanks. Anything else is what the message is about. */
const THEN_CONFIRM = /^\W*(?:(?:(?:just|please|pls|simply|only|and|then) )*(?:confirm|acknowledge|(?:say|reply|answer|respond)(?: with)?|ok(?:ay)?|thanks?|thank you|thx|got it|that['’]?s (?:all|it)|no need to (?:reply|answer))\b[^.!?\n]{0,40}[.!]*\s*)?$/i;
/** What he wants beside it: "... and give me a cookie recipe", "... so where should we eat", "What would you buy?". The answer is about that, and it stands. */
const WISHES = new RegExp(String.raw`(?:^|[,.;:!?\n]|\b(?:and|so|then|but|also|plus))\s*(?:(?:please|pls|also|then|now|just|so|and|(?:can|could|would|will) you)[\s,]+)*(?:(?:give|suggest|tell|show|plan|write|pick|make|find|recommend|help|remind|set|add|put|send|e-?mail|text|call|book|order|search|look|check|draft|create|build|choose|list|explain|translate|calculate|schedule|wake|propose|name|compare|get me|let me know|update|cook|teach|imagine|pretend|answer|design|bring|sing|play)\b(?!['’]s)|(?:what|where|which|how|who|why|should|shall|can|could|would|do you|is there|are there)\b)|\b(?:when|whenever|while|if|before|next time) you\b`, "i");
/** "Remember that my dog is named Rex. Just confirm.", "Note that my parking spot is B12.": a fact to keep, and nothing else (E-2214). */
function isFact(text: string): boolean {
  const [first = "", ...rest] = text.trim().split(/(?<=[.!;])\s+|\n+/);
  const fact = first.replace(LEAD, "");
  return FACT.test(fact) && A_FACT.test(fact.replace(FACT, "")) && !fact.includes("?") && !SECRET.test(fact) && !WISHES.test(fact) && THEN_CONFIRM.test(rest.join(" "));
}
/** "Forget that I'm allergic to shellfish", "forget my old address", "forget everything you know about Luna". Not "forget it", "forget I asked", "forget about dinner, ...". */
const FORGETS = /^(?:forget|erase|delete|remove) (?:the (?:note|fact|memory|memories) (?:that|about|on|of)|what (?:you (?:know|remember|saved)|i (?:told|said to) you) about|(?:everything|anything|all) (?:that )?(?:you (?:know|remember|have saved|saved)|i(?:['’]ve)? (?:ever )?told you)) [^!?\n]{1,200}$|^forget (?:about )?(?:that )?(?:my|our) (?!(?:last|previous|earlier|other|first|question|message|request|idea|plan|mistake|worries|comment|suggestion|keys?|phone|wallet|bag|manners)\b)[^,!?\n]{2,120}$|^forget (?:that )?(?:i['’]m|i am|i|we|we['’]re)\b (?!(?:just |ever |even )?(?:asked|said|mentioned|told|brought|wrote|texted|sent|called|was (?:here|asking))\b)[^,!?\n]{2,120}$/i;

/** "Forget my diet for a day and tell me the best burger", "Forget I have a budget. What would you buy?": put aside for one answer. The note is true and stays. */
const FOR_NOW = /\bfor (?:now|once|today|tonight|a (?:\w+ )?(?:second|sec|moment|minute|min|day|bit|while|night|week)|(?:one|the|this|a single) (?:\w+ )?(?:day|night|time|moment|week|weekend|evening|question|answer)|the (?:rest|purpose|sake) of|this)\b|\b(?:tonight|today|just this once|this (?:time|once|week|weekend))\W*$/i;
const putAside = (order: string, text: string): boolean => /^forget\b(?! (?:the (?:note|fact|memor)|what (?:you|i)\b|everything|anything|all\b))/i.test(order) && (FOR_NOW.test(order) || WISHES.test(text.slice(text.indexOf(order.slice(0, 40)) + 6)));

/** "Make a packing list for the ski weekend: gloves, goggles, socks": the things are his, so the list is to be kept. Not ": we go for five days, with kids". */
const NEW_LIST_OF = /^(?:make|create|start) (?:me |us )?(?:an?|my|our|the) (?:new )?(?:shopping|grocery|to-?do|packing|guest|gift|wish|watch|reading|bucket|task) ?list(?: (?:for|called) [^,:!?\n]{1,60})?:([^\n]{3,600})/i;
function namesItems(text: string): boolean {
  const things = NEW_LIST_OF.exec(text)?.[1];
  if (!things || /[?!:;]|\.\s*\S|\b(?:i|we|you|it|should|include|with|for|please)\b/i.test(things)) return false;
  const items = things.split(/,| and /i).map((t) => t.trim()).filter(Boolean);
  return items.length > 1 && items.every((t) => t.length <= 40);
}

/** What this message orders that only a tool can do; undefined when it orders nothing like that. `talk`: what was said and done before it. */
export function orderIn(said: string, talk: readonly Exchange[] = []): Order | undefined {
  const text = withoutItsText(said.slice(0, 2_000)).replace(/[ \t\r\f\v]+/g, " ");
  if (isFact(text)) return "fact";
  if (namesItems(said.slice(0, 2_000).trim().replace(LEAD, ""))) return "list"; // what stands behind the colon was cut as a text of his
  const read = readable(text);
  for (const t of read === text ? [text] : [text, read]) {
    for (const sentence of t.split(/(?<=[.!?;])\s+|\n+/).slice(0, 40)) {
      if (ASKS.test(sentence)) continue;
      for (const from of begins(sentence)) {
        const order = orderAt(from, talk, t);
        if (order) return order;
      }
    }
  }
  return undefined;
}

const changed = (e: Exchange): boolean => e.did.some((d) => d.changes !== false);
const OFFER = /^(?:.*[,:]\s)?(?:do you want|would you like|want|shall|should|can|may) (?:me|I) (?:to )?(.+)\?\W*$/i;
/** IMPEX's offer in his words: "remind you before your class" is "remind me before my class". */
const asHis = (offer: string): string => offer.replace(/\byou\b/gi, "me").replace(/\byour\b/gi, "my");

/**
 * The order this message gives, or carries on: the time he was asked for ("When?" - "Monday at 8"), or a yes to "Want me to remind you?".
 * Not one that was carried out before: the same words again must not set a second reminder.
 */
export function orderOf(asked: readonly string[], talk: readonly Exchange[], same: (a: string, b: string) => boolean): Order | undefined {
  for (const said of asked) {
    const order = orderIn(said, talk);
    if (order) return talk.some((e) => changed(e) && same(e.said, said)) ? undefined : order;
  }
  const last = talk.at(-1), said = asked[0]?.trim() ?? "", reply = last?.reply.trim() ?? "";
  if (!last || !/\?\W*$/.test(reply) || said.length > 80 || /\?/.test(said)) return undefined;
  const offer = YES.test(said) ? OFFER.exec(reply.split(/(?<=[.!?]["”'’)]?)\s+|\n+/).at(-1)!)?.[1] : undefined;
  if (offer) return orderIn(asHis(offer), talk);
  return !changed(last) && new RegExp(WHEN, "i").test(said) && !/^\W*(?:no|not|never|don['’]?t|nah|nvm)\b/i.test(said) ? orderIn(last.said, talk.slice(0, -1)) : undefined;
}

/** IMPEX's own tools that write something down, make a file or send a message: none of them does anything at a time he names. */
const KEEPS = /^(?:remember|list_\w+|contact_\w+|save_note|learn_lesson|save_skill|email_(?:send|draft|compose)|data_table|(?:make|write)_(?:document|spreadsheet|file|code)|edit_code|create_artifact|generate_image|qr_code|(?:workspace|site)_\w+)$/;
/** He wants it by mail: "email me tomorrow at 9", "remind me by email". A mail kept until then is what he ordered (E-2319). */
const BY_MAIL = /\b(?:e-?mail|mail) (?:me|us)\b|\b(?:by|with|via|in) (?:an? )?(?:e-?mail|mail)\b/i;
const mailWaits = (tool: string, input: unknown): boolean => { const at = tool === "email_send" ? (input as { at?: unknown } | undefined)?.at : undefined; return typeof at === "string" && !isNow(at); };
const hasTime = (said: readonly string[]): boolean => said.some((t) => new RegExp(WHEN, "i").test(t));
/** Can this step have carried out the order? A tool that nobody listed here counts: IMPEX knows its own tools, not every connected one. */
export function carriesOut(order: Order, said: readonly string[], { tool, changes, input }: { tool: string; changes?: boolean; input?: unknown }): boolean {
  if (changes === false) return order === "picture" && /screen|shot|camera|photo/i.test(tool); // a screenshot changes nothing
  if (order === "note" || order === "fact") return true;
  // A new note beside the old one leaves the old one there; one that takes its place does not (E-2216).
  if (order === "forget") return tool === "remember" ? Boolean((input as { replaces?: unknown } | undefined)?.replaces) : !/^(?:list_add|save_note|learn_lesson|contact_save)$/.test(tool);
  const timed = order === "recurring" || order === "calendar" || ((order === "reminder" || order === "call") && hasTime(said));
  if (order === "reminder" && mailWaits(tool, input) && said.some((t) => BY_MAIL.test(t))) return true;
  return !(timed ? KEEPS : /^remember$/).test(tool);
}

const FACT_SMALL = new Set("remember memorize memorise keep mind that note down please just confirm the and for with his her its our are was were has have had thanks thank you".split(" "));
/** What was looked up in memory holds the fact already: "Rex! Noted, I had that one." is true (E-2214). */
export function holdsFact(found: string, said: string): boolean {
  const there = new Set(found.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  const names = (said.split(/(?<=[.!;])\s+|\n+/)[0]!.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => (w.length > 2 || /\d/.test(w)) && !FACT_SMALL.has(w));
  return names.length > 0 && names.every((w) => there.has(w));
}

/** What is not done, in plain words. A call or a switch may be nothing IMPEX can do from here, so it offers no second try. */
export function notDone(order: Order | undefined, said: readonly string[]): { what: string; again: boolean } {
  if (order === "reminder" || (order === "call" && hasTime(said))) return { what: "no reminder is set", again: true };
  if (order === "call") return { what: "nobody was called. If it is urgent, please call yourself", again: false };
  if (order === "fact") return { what: "I saved nothing new in my memory", again: true };
  if (order === "forget") return { what: "nothing was removed from my memory", again: true };
  if (order === "device") return { what: "nothing was switched, played, opened or printed. It may be something I can't do from here", again: false };
  return { what: "nothing was sent, saved or changed for this", again: true };
}

// ---- the answer ---------------------------------------------------------------------------------------------------------

/** How an answer ends that asks nothing and declines nothing. */
const CLOSERS = new RegExp([
  String.raw`\b(?:is there |do you need |need |want )?anything else\b[^.!?\n]*\?`, String.raw`\b(?:what else|how else|how can i help)\b[^?\n]*\?`,
  String.raw`\blet me know if (?:you(?:['’]d)? (?:need|want|like|have)|there(?:['’]s| is)|anything)[^.!?\n]*[.!]?`, String.raw`\bno (?:problem|worries)\b`, String.raw`\b(?:don['’]?t|do not) (?:worry|mention it)\b[^.!?\n]*`,
  String.raw`\b(?:so|and|that) (?:that )?you (?:don['’]?t|won['’]?t|never|do not|will not) (?:forget|miss|have to|need to|be)\b[^.!?\n]*`, String.raw`\bnever miss\b[^.!?\n]*`, String.raw`["“][^"“”\n]*["”]`,
].join("|"), "gi");
/** It says no, says what is missing, offers, or tells him what he can do. */
const NOT_DONE = new RegExp([
  String.raw`\b(?:not|never|no|none|nothing|unable|cannot|failed|sorry|unfortunately|unavailable|already|draft|missing|instead|which|please)\b|n['’]t\b`,
  String.raw`\b(?:I|we|you) (?:can|could|would|may|might|must|need|have to|should)\b|\b(?:I|you)(?:['’]ll| will|['’]d| would) (?:need|have to|love)\b|\bneeds? (?:to be|your|an?|the)\b`,
  String.raw`\b(?:if|once|after|when|whenever|as soon as) (?:you|I|we)\b|\b(?:tell|give|send|show) me\b|\blet me know\b|\b(?:shall|should|may) I\b|\bwant me to\b|\bwould you\b`,
  String.raw`\b(?:(?:re|dis)?connect(?:ed)?|sign(?:ed)? in|log(?:ged)? in|permission|approv\w+|confirm (?:it|this|that)|settings)\b`,
  String.raw`(?:^|[.!?]\s+|\n\W*(?:\d+[.)]\s*)?)(?:(?:first|then|just|to \w+[^,.\n]{0,40},),? )?(?:open|go to|click|tap|press|select|swipe|visit|head to|log in|sign in|hold|say)\b`,
].join("|"), "i");
/** A sentence that says something was done, or will be. Asked for only beside a question. */
const SAYS_DONE = /\b(?:(?:been|was|were|I(?:['’]ve| have)?) (?:just |now )?(?:told|e-?mailed|texted|messaged|informed|pinged)|set|scheduled|added|saved|booked|reserved|sent|created|deleted|removed|renamed|cancell?ed|moved|confirmed|notified|delivered|done|gone|running|here(?:['’]s| is) (?:your|the|an?) (?:[\w'’-]+ ){0,3}(?:picture|image|photo|logo|drawing|illustration|poster)|on (?:your|the) (?:[\w'’-]+ ){0,2}(?:list|calendar)|(?:I['’]ll|I will|you['’]ll|you will) (?:remind|wake|get|receive|send|text|e-?mail))\b/i;

const FORGOTTEN = /\b(?:forgot(?:ten)?|removed|deleted|erased|cleared|wiped|gone|noted|dropped|updated|done)\b/i;
/** Of a fact he wants gone, an answer says "no longer", "none listed" and "I won't mention it" when it means that it is (E-2216). */
const GONE_NOW = /\bno longer\b|\b(?:none|nothing) (?:listed|saved|stored|on (?:file|record))\b|\bnot allergic\b|\b(?:I )?(?:won['’]?t|will not) (?:mention|use|bring|remember|refer|consider|take|keep)\b/gi;
/** The answer says that the note is gone. */
export const saysForgotten = (answer: string): boolean => sentences(answer.slice(0, 2_000)).some((s) => { const t = s.replace(GONE_NOW, " "); return FORGOTTEN.test(t) && !NOT_DONE.test(t) && !/\?\W*$/.test(t); });

/** "It is booked — want me to add it to your calendar?": the offer behind the dash or the comma is a sentence of its own. */
const AND_ASKS = /\s+[—–-]+\s+(?=(?:want|need|do you|should I|shall I|would you|is there|anything)\b[^.!?\n]*\?)|,\s+(?=(?:(?:do you )?(?:want|need) me|should I|shall I|would you like)\b[^.!?\n]*\?)/gi;
/** The answer reads as if the order was carried out: it asks nothing he has to answer, declines nothing, and holds nothing he could have wanted. */
export function readsAsDone(answer: string, order?: Order): boolean {
  const t = answer.trim();
  if (order === "forget") return saysForgotten(t);
  // The number to call, or the page with the music: he can take it from there.
  if ((order === "call" || order === "device") && /https?:\/\/|\d[\d ().-]{5,}\d/.test(t)) return false;
  if (!t || t.length > 400 || /```|~~~|<svg\b/i.test(t) || t.split("\n").filter((l) => l.trim()).length > 4) return false;
  // "You won't get any more of their mails" says it is done.
  const bare = t.replace(CLOSERS, " ").replace(AND_ASKS, ". ").replace(/^(\W*(?:all )?(?:done|gone|cancell?ed)\b[^.!?\n]{0,20}?)\bno more\b/i, "$1").replace(/\byou (?:won['’]?t|will not) (?=(?:get|receive|see|hear)\b)/gi, "you ");
  const parts = bare.split(/(?<=[.!?])\s+|\n+/).filter((s) => /[\p{L}\d]/u.test(s)), said = parts.filter((s) => !/\?\W*$/.test(s));
  if (!said.length || said.some((s) => NOT_DONE.test(s))) return false;
  return said.length === parts.length || said.some((s) => SAYS_DONE.test(s));
}

const WILL = "\\b(?:I['’]ll|I will|I['’]m going to|I am going to)(?: (?:be sure to|make sure to|definitely|also|then|gladly))* ";
const LATER = `(?:${WHEN}|\\b(?:soon|shortly|every time|the (?:moment|minute)|in the (?:morning|afternoon|evening)|(?:when|once|if|as soon as) (?!(?:you|we)\\b|I\\b(?! (?:have|find|get|hear|see)\\b|['’]m (?:done|finished)\\b|['’]ve\\b))))`;
/** What IMPEX says it will do by itself after this answer. */
const PROMISES = new RegExp([
  `${WILL}(?:remind|wake) you\\b(?! (?:that|of|what|how|why|who|where)\\b)`,
  `${WILL}(?:[^.!?\\n]{0,80} and )?(?:notify|alert|ping|text|message|e-?mail|call) you\\b(?=\\W*$|[^.!?\\n]{0,80}?${LATER})`,
  `${WILL}(?:let you know|tell you|update you|get back to you|keep you (?:posted|updated)|report back|check (?:back|in)|follow up|circle back)\\b(?=[^.!?\\n]{0,80}?${LATER})`,
  `${WILL}keep (?:an eye|watching|checking|monitoring|track|tabs)\\b|${WILL}(?:monitor|watch) (?:it|this|that|the|for|your)\\b`,
  `\\bI(?:['’]m| am)(?: now)? (?:watching|monitoring|keeping (?:an eye|watch|track))\\b`,
].join("|"), "i");
/** He has to do something first, or it is an offer. */
const UP_TO_HIM = /\b(?:if|once|when|whenever|as soon as|after|until|unless) you\b|^\W*(?:(?:just|please|simply|then) )?(?:send|paste|share|tell|give|upload|type|say|ask|reply|drop|show|attach|pick|choose|enter|let)\b/i;
const sentences = (text: string): string[] => text.split(/(?<=[.!?])\s+|\n+/);
const promise = (sentence: string): boolean => PROMISES.test(sentence) && !UP_TO_HIM.test(sentence) && !/\?\W*$/.test(sentence);

/** The answer promises that IMPEX comes back to it by itself: "I'll remind you in the morning", "I'll let you know when it drops". */
export const promisesLater = (answer: string): boolean => sentences(answer.slice(0, 20_000)).some(promise);
/** The answer without such promises, line by line. */
export const withoutPromises = (answer: string): string => answer.split("\n").map((line) => line.split(/(?<=[.!?])\s+/).filter((s) => !promise(s)).join(" ")).join("\n").replace(/\n{3,}/g, "\n\n").trim();
/** Tools that make something happen later, or show what is set up to. */
export const COMES_BACK = /sched|remind|alarm|timer|goal|mission|watch|monitor|observe|job|calendar|event|follow_up|workflow/i;
/** Something runs on after this task: a tool that can come back to it, or one that is not IMPEX's own and may. */
export const runsOn = (did: { tool: string; changes?: boolean }): boolean => COMES_BACK.test(did.tool) || (did.changes !== false && !KEEPS.test(did.tool));
const SAYS_SO = /^\W*(?:(?:ok(?:ay)?|sure|got it|now|I['’]m)[\s,.!]+)*(?:calling|dial+ing|ringing|playing|opening|launching|printing|turning|switching|dimming)\b|\b(?:on (?:its|the|their|her|his) way|switched|turned (?:on|off|up|down)|(?:in|on) your (?:[\w'’-]+ ){0,2}(?:contacts?|calendar|lists?|address book|notes|agenda|schedule)|gone|forgotten|erased|knows?|noted|unsubscribed|taken|captured|snapped|printed|(?:is|are|lights?|lamp|tv|music|heat(?:ing)?|fan|oven)(?: now| all)* (?:on|off|open|playing)(?=\W*$| now\b)|called|running|start(?:s|ing|ed)|ready|live|active|got it|all set|sure|you (?:won['’]?t|will not) (?:get|receive|see|hear)|here(?:['’]s| is| are) (?:your|the|an?))\b|[✅✔☑👍]/iu;
/** "Hi Bob, the invoice is paid.": a draft of the message. */
const DRAFT = /^\W*(?:subject:|(?:hi|hey|hello|dear) (?!there\b|again\b)[^.!?,:\n]{2,40}[,!:])/i;
/** The answer says of the order itself that it was carried out. Other words may be what he wanted, or a draft: they stay beside the note. */
export const saysItWasDone = (answer: string): boolean => !DRAFT.test(answer) && (SAYS_DONE.test(answer) || SAYS_SO.test(answer) || PROMISES.test(answer));
/** What the answer tells besides the order ("Rain, 12 degrees. I'll remind you at 7."): kept when something was looked up for it. */
export const besideTheOrder = (answer: string): string =>
  sentences(answer.replace(CLOSERS, " ")).filter((s) => !SAYS_DONE.test(s) && !PROMISES.test(s) && !/\?\W*$/.test(s) && (s.match(/[\p{L}\d]+/gu) ?? []).length >= 3).join(" ").replace(/\s+/g, " ").trim();

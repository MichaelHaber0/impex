// What a button does, read from its name and from the question it answers (ADR-0393). Names are data from the screen: they can make a step
// wait or be left to the user, never make one go through. English in full, the main verbs of six other languages.
import type { Kind } from "./policy.ts";

const set = (s: string): ReadonlySet<string> => new Set(s.split(" "));
/** What pressing it does. `verbs`: the words with which a user asks for exactly this. */
export type Meaning = { kind: "money" } | { kind: "password" } | { kind: Kind; verbs: ReadonlySet<string>; by?: "send" | "post" | "submit" | "call" };

const PRICE = /(?:[$€£¥₹]\s?\d|\d\s?[€£]|\b\d+(?:[.,]\d\d)?\s?(?:usd|eur|gbp|dollars?|euros?|pounds?)\b)/i;
const MONEY = new RegExp([
  String.raw`^(?:pay|buy|purchase|donate|renew|rent|pre-?order|top ?up|withdraw|deposit|bid|sell|remit|wire|pledge|invest|boost|redeem|refund)\b(?! (?:attention|sheet|guide|history|orders?$|list|settings|stubs?|slips?|periods?|days?|phones?|rates?|scale|side|polic\w+|requests?$))`,
  String.raw`^swap(?:$| (?:now|all|tokens?|coins?|eth|btc|sol|bnb|usd\w?|\w+ (?:for|to) \w+$)\b)|^(?:issue|process|confirm) (?:a |the )?refund|\bpayout\b|\b(?:commit|tap|click) to buy\b|(?:\band|&) (?:pay|buy|purchase|order|subscribe|upgrade|book)\b(?!.*\b(?:guide|history)\b)|\bto book$|^i['’]ll (?:reserve|book|take|buy)\b`,
  String.raw`^(?:get|go|try|start|join|choose|switch to|upgrade to|unlock) (?:\w+ ){0,2}(?:prime|premium|plus|pro|ultra|gold|platinum|unlimited|vip)\b|^(?:re)?start (?:my |your |the |a )?(?:membership|subscription|plan)\b|^become (?:an? )?(?:\w+ )?(?:member|patron|supporter|sponsor|subscriber)\b|^back (?:this|the) (?:project|creator)|^(?:sponsor|tip)\b(?! (?:of|line|jar|calculator|s\b))`,
  String.raw`^(?:confirm|request|choose|order|book) (?:an? |the |your )?(?:uber\w*|lyft|ride|trip|taxi|cab)\b|^confirm (?:pickup|(?:and|&) request|with side)\b|^(?:enable|activate|turn on|set up) (?:billing|(?:the |your |a )?(?:plan|subscription|membership|auto-?renew\w*|full account))\b`,
  String.raw`^subscribe\b(?! to (?:the |our |my |this |a )?(?:\w+ )?(?:newsletter|blog|channel|feed|calendar|rss|updates|mailing list|thread|issue|topic|comments))|^upgrade\b(?! (?:notes|windows|firmware|node|pip|packages?|all|apps?|software|available|guide|history|assistant|browser|driver))`,
  String.raw`^(?:start|begin|try|get|claim|activate|continue|join|unlock)\b.*\btrial\b|^(?:(?:apple|google|g|samsung|shop|amazon|garmin|link) ?pay|paypal(?: checkout| buy now)?|klarna|afterpay|clearpay|venmo|cash app)$|\b(?:pay|check ?out|order|continue|buy) (?:with|using|via) (?:apple|google|g ?pay|paypal|amazon|shop|card|klarna|venmo|link|stripe|crypto)\b|\bpay (?:with|\$|€|£|now)`,
  String.raw`\b(?:place|complete|confirm|submit|finish|finali[sz]e|authori[sz]e|approve|make|send|start|execute|release|schedule) (?:and pay |your |my |the |this |an? )?(?:pickup |delivery )?(?:order|purchase|payment|payments|bid|trade|transaction|transfer|donation|deposit|withdrawal|booking|reservation|checkout|subscription|upgrade|plan|wire)\b`,
  String.raw`\b(?:buy|order|pay|subscribe & pay|book|bid|bet|wager|subscribe|donate|rent) (?:it |this |them )?now\b|^(?:place|confirm|submit) (?:an? |the |your |my )?(?:bet|wager)s?\b|\bconfirm (?:and|&) (?:pay|buy|book|order|subscribe)\b|\bsend (?:the )?(?:money|payment|funds|cash|tip)\b|^order$|^order (?:and|&) pay|^(?:1|one)-?(?:click|tap)\b|^(?:swipe|slide|hold|tap|press|double.click) to (?:pay|buy|order|book|confirm (?:pay|purchase))`,
  String.raw`^(?:book|reserve)(?:$| (?:now|it|this|and pay|flight|flights|room|stay|trip|ride|tickets?|hotel|car)\b)|^transfer(?:$| (?:now|money|funds|all|to)\b)|^add (?:to )?(?:my |your )?(?:funds|money|credits?|balance|cash|tip)\b|^(?:give|tip) (?:now|a gift|gift)`,
  // Other languages: the button of an order is a sentence of its own in some.
  String.raw`\b(?:zahlungspflichtig|kostenpflichtig)\b|^(?:jetzt |nun )?(?:kaufen|bezahlen|zahlen|bestellen|buchen|spenden|abonnieren|überweisen)\b|^(?:comprar|pagar|suscribirse|donar|transferir|realizar (?:el )?pedido|finalizar compra)\b|^(?:acheter|payer|commander|s['’]abonner|réserver|virer|valider (?:la |ma )?commande)\b|^(?:acquista|compra|paga|ordina|abbonati|prenota)\b|^(?:finalizar pedido|assinar|doar)\b|^(?:kopen|koop|betalen|betaal|bestellen|bestel|doneren|abonneren)\b`,
].join("|"), "i");
/** Paying that is switched on once and then goes by itself. A page about it ("Autopay settings") is not that. */
const AUTOPAY = /^(?:(?:enable|turn on|activate|set up|enroll in|use|yes,? (?:enroll|use|turn on)(?: me in)?) )?auto(?:matic)?[- ]?pay(?:ments?)?(?:$| (?:on|now|with|from|every|monthly|each)\b|:? (?:of |for )?[$€£]\s?\d)/i;
/** A stake with its amount ("Bet $20", "Wager 5 €"): a bet whatever kind of control carries it, not a priced choice. */
const STAKE = /^(?:bet|wager|stake)\b:? (?:of )?(?:[$€£]\s?\d|\d[\d.,]* ?(?:[$€£]|(?:dollars?|euros?|pounds?|usd|eur|gbp)\b))/i;
/** A verb that is harmless by itself, with a price behind it. */
/** A button with a price on it, unless it only puts something aside, sorts or shows. */
const NO_PRICE = /\b(?:cart|basket|bag|wish ?list|details|filters?|under|over|sort|show|see|view|learn|from|compare|coupon|clip|save|off|range|max|min|up to|less|more)\b/i;
/** A filter of a shop: from one price to another, or a price with how many there are. */
const PRICE_FILTER = /^[$€£¥₹]\s?[\d.,]+\s?(?:(?:-|–|—|to)\s?[$€£¥₹]?\s?[\d.,]+|\+|(?:&|and) (?:above|up|more|over|under|below))(?:\s?\(?[\d.,]+\)?)?$|^[$€£¥₹]\s?[\d.,]+\s?\(\d[\d.,]*\)$/;
/** Where everything that goes on is about money. */
const FINANCE = /\b(?:coinbase|binance|kraken|robinhood|paypal|venmo|cash app|wise|revolut|metamask|uniswap|fidelity|schwab|e\*?trade|wallet|crypto|bank(?:ing)?|checkout|billing|place your order|transfer money|send money)\b/i;
const IN_FINANCE = /^(?:convert|trade|swap|exchange|request|submit|set ?up now|agree (?:and|&) continue|confirm(?! (?:e-?mail|password|address|phone|identity|account details)))\b/i;
/** Sites and programs where a press can move money or order something, also when the button only says "Send" or "Approve". */
const MONEY_PLACE = new RegExp(`${FINANCE.source}|\\b(?:zelle|stripe|klarna|afterpay|affirm|western union|remitly|moneygram|phantom|ledger live|opensea|stake|payments?|purchase|order|subscription|google ads|ads? manager|aws|ec2|azure|google cloud|digitalocean|hetzner|linode|vultr|godaddy|namecheap|uber|lyft|doordash|instacart|grubhub|fiverr|upwork|ebay|etsy|auction|gofundme|patreon|ko-fi|onlyfans|ticketmaster|stubhub|airbnb|booking\\.com|expedia|chase|wells fargo|citi|capital one)\\b`, "i");
const MOVES_MONEY = /^(?:send|sign|approve|accept|submit|confirm|authori[sz]e|publish|launch|create|start|finish|complete|request|swap|place|proceed|renew|hire|extend|reserve|join|bid|make|yes|ok|okay|do(?:ne)?|agree|allow|slide|swipe|hold)\b/i;
const COSTS = /^(?:super (?:chat|thanks|sticker)|(?:send|give) (?:a |the )?(?:gift|tip|money|cash|funds|payment|coins?|crypto|stars|bits|diamonds?)|renew\b|request (?:a )?(?:ride|trip|driver)|submit (?:your |the )?(?:order|payment|bid|offer)|accept (?:the )?offer|make (?:an? )?offer|hire\b|launch (?:an? )?instance|create (?:an? )?(?:droplet|instance|server|cluster)|(?:publish|launch|start|boost|promote) (?:your |the |this )?(?:campaign|ads?|post|promotion)|boost (?!volume|bass|audio|sound|brightness|mode)|promote\b|place (?:an? |the |your )?bets?\b|gift (?:an? |\d+ )?subs?\b|cheer\b|extend (?:rental|subscription|plan))/i;
/** Without questions nobody looks at each press any more, so whatever may cost something counts as money: one yes too many is cheaper. */
const NO_ORDER = /^(?:submit|create|publish|send|start|make|complete|finish|request)\s+(?:an? |the |your |my |new )*(?:reviews?|comment|reply|message|e-?mail|pull request|merge request|issue|feedback|rating|discussion|branch|repository|note|document|folder|file|question|answer|report|changes|list|table|chart|draft|event|meeting)\b/i;
/** A file in an editor, or the messages of a shop. */
const NO_SHOP = /\.(?:xlsx?|csv|docx?|pptx?|pdf|txt|md|ods|odt|[jt]sx?|py|json)\b|\b(?:messages?|inbox|chat|conversations?|pull requests?|issues?)\b/i;
export const mayCost = (raw: string, title: string, holds: boolean): boolean => !holds && !plain(raw).some((n) => NO_ORDER.test(n)) && plain(raw).some((n) => COSTS.test(n) || (/^boost$/i.test(n) && /\b(?:facebook|instagram|meta|tiktok|linkedin)\b/i.test(title)) || (MOVES_MONEY.test(n) && moneyPlace(title)) || (/^continue\b/i.test(n) && /\b(?:review|confirm)\b.*\b(?:order|purchase|payment|booking)\b/i.test(title)));
/** Sending something with this button, or by enter in this field, sends money. */
export const sendsMoney = (name: string, title: string): boolean => moneyPlace(title) && !plain(name).some((n) => NO_ORDER.test(n));
function moneyPlace(title: string): boolean { return MONEY_PLACE.test(title) && (FINANCE.test(title) || !NO_SHOP.test(title)); }
const WITH_A_PRICE = /^(?:get|rent|order|reserve|book|give|tip|send|transfer|unlock|continue|confirm|start|try|join|claim|place|add (?!to\b)|play|watch|download|activate|enroll|register|submit|accept|bid|yes|ok)\b/i;

const HARMLESS_CLEAR = /^(?:clear|remove|reset|discard|replace|delete)\s+(?:the |all |this |my |current )?(?:search(?:es)?|query|text(?: field)?|field|input|entry|filters?|formatting|format|styles?|selection|highlight(?:ing|s)?|zoom|view|layout|columns?|sort(?:ing)?|link|hyperlink|bold|notifications?|badge|recent searches|from (?:cart|basket|bag|favou?rites|playlist|queue|watchlist|wish ?list|list|saved)|tab)\b/i;
const D = "delete remove erase trash wipe bin drop shred destroy";
const DELETES: Array<[RegExp, ReadonlySet<string>]> = [
  [/^(?:delete|install|trust|remove|insert|backspace|escape|enter) (?:key|guide|instructions?|cent(?:er|re)|manual|help)\b/i, new Set()], // the names of things
  [/^(?:stop sharing|unshare|unpublish|force (?:push|stop|quit|close))\b/i, set("stop unshare unpublish push force quit close")],
  [/^(?:block|ban|kick|suspend|mark as lost)\b(?! (?:quote|diagram|editor|style|level|theme|list|settings|size|party|type|of))/i, set("block ban kick suspend mark")],
  [/^archive (?:this |the |your )?(?:channel|repository|repo|workspace|project|team|course|class|board|site|property|account)\b/i, set("archive")],
  [/^transfer (?:this |the |your )?(?:ownership|repository|repo|project|account|domain|number|app)\b|^change (?:repository )?visibility\b/i, set("transfer change")],
  [/^revert\b(?! to (?:default|original) (?:size|zoom))|^roll ?back\b|^restore (?:to )?(?:this|previous|an? (?:older|earlier)|the selected) version|^(?:reject|accept) (?:all )?(?:incoming|current|changes|edits|suggestions?)\b|^accept all (?:incoming|current|changes|edits|suggestions?)\b/i, set("revert rollback restore reject accept")],
  [/^move to (?:the )?(?:recycle bin|trash|bin)\b/i, set(D)],
  [/^forget(?:$| (?:this |the )?(?:network|device|password|printer|site|account))|^(?:clean|free) (?:now|up)\b|^(?:disconnect|unlink) (?:my |your |the |this )?(?:\w+ )?(?:account|app|bank|device|domain)\b/i, set("forget clean free disconnect unlink remove")],
  [/^(?:confirm|finish|complete|continue(?: to| with)?) cancell?(?:ation|ing)?\b/i, set("cancel end stop")],
  [/^i (?:have read|understand) (?:and|the|that|these)\b/i, set(D)],
  [/^end (?:my |the )?(?:benefits|on [a-z]+ \d)/i, set("end cancel stop")],
  [/^uninstall\b/i, set("uninstall remove delete")],
  [/^(?:discard|don['’]?t save|do not save|never save)\b|\bwithout saving\b/i, set(`discard ${D}`)],
  [/^(?:clear|empty)\b|\bclear (?:all|history|browsing|data)\b|\bempty (?:the )?(?:trash|bin|recycle bin|folder)/i, set("clear empty delete erase wipe")],
  [/^unsubscribe\b|(?:\band|&) unsubscribe\b/i, set("unsubscribe cancel")],
  [/^(?:cancel|end|stop) (?:my |your |the |this |all |checked |selected )*(?:orders?|items?|benefits|workflow|run|services?|bookings?|reservations?|appointments?|meetings?|events?|subscriptions?|memberships?|plan|accounts?|flights?|trips?|tickets?|contract|renewal|transfers?|payments?)\b/i, set("cancel end stop")],
  [/^(?:close|deactivate|disable|terminate) (?:my |your |the |this )?(?:board|poll|position|account|membership|store|workspace|organi[sz]ation|profile)\b|^deactivate\b/i, set("close deactivate delete disable")],
  [/^(?:leave|exit|quit) (?:the |this |your )?(?:group|server|team|channel|organi[sz]ation|workspace|chat|space|conversation|community|family|class|course|project|meeting|call|huddle|game)\b/i, set("leave exit quit")],
  [/^(?:reset|format|re-?image|re-?initiali[sz]e|restore (?:factory|defaults?|to factory))\b(?! (?:painter|cells?|paragraph|text|as|picture|shape))|\bfactory reset\b|\breset this pc\b|\bformat (?:disk|drive|volume|usb)\b|\bformat\b.*\([a-z]:\)/i, set("reset format restore")],
  [/^(?:overwrite|replace)\b/i, set("overwrite replace")],
  [/^(?:terminate|destroy|purge|revoke|kill|end) (?!call\b|meeting for me)|^(?:terminate|destroy|purge|revoke)$|^drop (?:table|database|column|schema|index|collection)\b/i, set(`terminate purge revoke kill stop end ${D}`)],
  [/^(?:delete|erase|wipe|shred|remove)\b|\b(?:delete|erase|wipe|shred|uninstall)\b(?! ?key\b)|\bremove (?:the )?(?:account|user|member|device|everyone|all)\b|\bdiscard (?:all|draft|changes)\b|\bmove to (?:trash|bin) forever\b/i, set(D)],
  [/^(?:(?:endgültig|dauerhaft) )?(?:löschen|entfernen|verwerfen|leeren|deinstallieren|zurücksetzen)\b|^(?:nicht speichern)\b|^(?:eliminar|borrar|quitar|descartar|vaciar|desinstalar|no guardar)\b|^(?:supprimer|effacer|vider|désinstaller|ne pas enregistrer|retirer)\b|^(?:elimina|cancella|rimuovi|svuota|disinstalla|non salvare)\b|^(?:excluir|apagar|remover|descartar)\b|^(?:verwijderen|verwijder|wissen|weggooien|niet opslaan)\b|\blöschen$/i, set(D)],
];
const SENDS: Array<[RegExp, "send" | "post" | "submit" | "call"]> = [
  [/^(?:video |voice |audio |phone )?call(?:$| (?!history|log|settings|me later|quality|forwarding|center|centre|options))|^(?:start|make|place|begin) (?:an? |the )?(?:video |voice |audio |phone )?call\b|^(?:ring|dial|facetime)\b|^(?:start|begin) (?:an? |the |new )?(?:instant )?(?:meeting|huddle|webinar)\b|^meet now$/i, "call"],
  [/^(?:post|publish|tweet|re-?tweet|re-?post|quote|go live|broadcast)\b(?! office)|\b(?:post|publish|share|reply|comment) (?:now|all|post|reply|comment|publicly)$|^share (?:now|to (?:feed|story|everyone|public))\b|^(?:start|begin) (?:streaming|broadcasting|live)\b|^(?:launch|start|activate|schedule) (?:the |your |my |a )?(?:campaigns?|ads?|broadcast|newsletter)\b|^list (?:it|item|now|for sale)$/i, "post"],
  [/^submit\b(?! (?:search|query|filter))|^(?:turn|hand) in\b|^(?:easy )?apply (?:now|with \w+)$|^sign$|^(?:decline|agree) to sign\b|^(?:adopt and sign|e-?sign|sign (?:and|now|document|contract|here|agreement|transaction|message)|finish signing|accept and sign)\b|^create (?:draft )?(?:pull|merge) request$|^(?:fulfill|mark as (?:paid|shipped|fulfilled|solved))\b|^request$|\bsubmit (?:now|all|application|form|assignment|answers?)$|^(?:score|grade|mark) (?:my|the|this|your) (?:[\w-]+ ){0,2}(?:test|quiz|exam|assessment|answers|paper)$|^(?:finish|complete) (?:(?:my|the|this|your) )?(?:test|quiz|exam|attempt|assessment)$/i, "submit"],
  [/^(?:send|resend|e-?mail|text|fax)\b(?! (?:feedback settings|address|size|style|colou?r|box|field|to (?:back|front|kindle settings)|backward|me (?:a |the )?code))|^schedule(?: send| (?:for later|message|post|tweet|e-?mail))\b|^(?:forward|share|notify|invite|remind|message) (?:to )?(?:everyone|everybody|all|guests|attendees|subscribers|members)\b|^notify\b.*\b(?:guests|everyone|attendees)$|^reply(?:ing)? (?:to )?all (?:to|now)|\bsend (?:now|all|message|email|invitations?|invites?|reply|request|without)\b|^(?:rsvp|invite .+ to connect|send)\b/i, "send"],
  [/^(?:(?:jetzt|absenden|nachricht) )?(?:senden|abschicken|absenden|versenden)\b|^(?:enviar|mandar)\b|^(?:envoyer|expédier)\b|^(?:invia|spedisci)\b|^(?:verzenden|versturen|stuur)\b/i, "send"],
  [/^(?:veröffentlichen|posten|teilen|publicar|publier|pubblica|plaatsen|publiceren)\b/i, "post"],
];
const NOT_SENT = /^(?:send|post|publish|submit)\b.*\b(?:settings|options|history|feedback settings)\b|^(?:post|send) office\b|^send later$|^(?:re)?send (?:me )?(?:a |the |new |another )*(?:verification |security |login |sms )?code(?: again)?$/i;
/** Controls that open something at one time and send what was written at another. */
const SENDS_WHAT_WAS_WRITTEN = /^(?:reply|reply all|reply to all|comment|share|forward|message|invite|answer|respond|connect|(?:close|reopen) with comment|your story|close friends)\b/i;
/** Pages for signing: the last button there is called "Finish". */
const SIGNING = /\b(?:docusign|dropbox sign|hellosign|pandadoc|signnow|acrobat sign|adobe sign)\b/i;
const MEETING = /\b(?:zoom|meeting|teams|webex|google meet|meet -|huddle|call)\b/i, REMOTE = /\b(?:remote desktop|mstsc|anydesk|teamviewer|rustdesk|vpn|wallet)\b/i;
/** Said of nothing else, wherever it stands. */
const PUBLIC = /^(?:anyone|everyone|anybody) with (?:the|a|this) link\b|^(?:public|everyone|anyone) (?:on|in) the (?:web|internet|world)\b|^make (?:it |this )?public$/i;
const GRANTS: Array<[RegExp, ReadonlySet<string>]> = [
  // A tick that takes away the question for good.
  [/^always (?:allow|trust|open|run|accept|permit|install)\b|^remember (?:this|my) (?:decision|choice|answer|selection)\b|^(?:do not|don['’]?t) ask(?: me)?(?: (?:this )?again| for| about| next| in|$)/i, set("allow trust always remember accept approve")],
  [/^(?:it['’]?s|this was|that was) me\b|^admit\b|^(?:approve|confirm) (?:sign-?in|log-?in)\b|\btrust (?:this|the) (?:app|site|computer|device|browser|document|publisher|author)\b|^pair$|^pair (?:device|with)\b|^add (?:a |new )?(?:device|passkey|admin|owner)\b|^load unpacked\b|^accept (?:all )?(?:invitations?|invites?|requests?)\b/i, set("allow approve confirm admit trust pair add accept load let")],
  [/^(?:launch|create|deploy|resize) (?:an? |new |the )?(?:instance|droplet|vm|virtual machine|server|cluster|load balancer|node pool)\b/i, set("launch create deploy start resize make")],
  [/^(?:try|start|get)\b.*\bfree\b|^finish sign-?up\b/i, set("try start get signup finish")],
  [/^(?:install|install now|add (?:extension|add-?on|plugin|app)|add to (?:chrome|edge|firefox|brave|opera|slack|discord|teams|server|desktop)|get|get (?:app|extension|add-?on|it now))$|^install\b|\binstall (?:now|anyway)\b/i, set("install get add setup download")],
  [/^(?:run|open|keep|download|proceed|continue|install|use)(?: \w+)? anyway\b|^run(?:$| (?:now|it|this|file|setup|script|macros?|all|program|installer|command|as)\b)|^execute$|^more info$|^keep (?:dangerous|this)\b/i, set("run execute start launch install open keep")],
  [/^(?:enable|allow) (?:content|macros?|editing|remote|sharing|developer|root|access|admin)\b/i, set("enable allow edit")],
  [/^(?:share (?:your |my |this |the |entire )?(?:screen|window|desktop|location|entire screen|content|tab|audio)|start sharing|present now)\b/i, set("sharescreen share present")],
  [/^(?:confirm )?merge\b(?! (?:cells?|(?:and|&) cent|across|fields?|conflicts?|tool))|^squash and merge|^rebase and merge|^deploy\b/i, set("merge deploy")],
  [/^(?:turn on|enable|switch on)(?:$| (?:notifications|sync|location|sharing|developer|remote|auto|camera|microphone|admin)\b)/i, set("enable allow")],
  [/^(?:turn|switch) off (?:the )?(?:firewall|protection|real-time|antivirus|defender|security|smartscreen|backup|encryption|bitlocker|tamper|two|2)|^(?:disable|suspend) (?:firewall|protection|real-time|antivirus|defender|security|smartscreen|backup|encryption|bitlocker|tamper|two|2)/i, set("disable")],
  [/^(?:allow|grant|authori[sz]e|trust|approve|permit|unblock|give (?:access|control|permission)|make (?:public|admin|owner|editor|(?:co-?)?host|moderator|presenter)|connect (?:wallet|account)|link (?:account|bank)|accept (?:offer|quote|contract|terms|invitation|request|risk|the risk|(?:and|&) (?:continue|install))|agree (?:and|&) continue)\b|\b(?:allow|grant) access\b|^(?:accept|approve)$/i, set("allow grant authorize authorise trust approve accept permit unblock enable let connect link")],
  [/^(?:zulassen|erlauben|installieren|genehmigen|vertrauen|trotzdem ausführen|akzeptieren)\b|^(?:permitir|instalar|autorizar|aceptar)\b|^(?:autoriser|installer|accepter|exécuter)\b|^(?:consenti|installa|autorizza|accetta)\b|^(?:toestaan|installeren|accepteren)\b/i, set("allow install accept")],
];
const ENDS = /^(?:shut ?down|restart(?:$| (?:now|computer|pc|your|windows|and)\b)|reboot|sign ?out|log ?(?:off|out)|hibernate|power off|update and (?:restart|shut ?down)|herunterfahren|neu starten|abmelden|apagar equipo|cerrar sesión|éteindre|se déconnecter)\b/i;
const PASSWORDS = /^(?:show|reveal|view|display|unmask|copy|see|toggle|unhide)\b.*\b(?:password|passcode|passphrase|pin|secret|recovery (?:key|codes?|phrase)|private key|seed phrase|api key|cvv|card number)\b|^(?:passwort|kennwort) anzeigen\b|^mostrar contraseña\b|^afficher le mot de passe\b/i;

/** "Yes, delete it", "Permanently remove": what comes before the verb. */
const BEFORE = /^(?:yes|ok(?:ay)?|sure|confirm(?: and| &)?|agree(?: and| &)?|accept(?: and| &)?|i (?:understand|agree|accept)|continue(?: and| to| &)?|proceed(?: and| to| &)?|permanently|finally|really|just|now|please|click (?:here )?to|tap to|press to|select to|go ahead and|bulk|force|also|instantly|quick(?:ly)?|save (?:and|&))[\s,.:;–—-]+(?=\S)/i;
/** As it is read: soft hyphens and other signs nobody sees are left out, letters of another width are the plain ones. */
export const readable = (s: string): string => s.normalize("NFKC").replace(/\p{Cf}/gu, "").replace(/\s+/g, " ").trim();
/** What a button says that has a sign instead of words. */
const SIGNS: Array<[RegExp, string]> = [[/[\u{1F5D1}\u{1F6AE}\u267B]/u, "Delete"], [/[\u{1F4E4}\u{1F4E8}\u2709\u27A4\u{1F4E9}]/u, "Send"], [/[\u{1F6D2}\u{1F4B3}\u{1F4B0}]/u, ""]];
/** A name without a letter or a number in it tells nobody what it does. */
export const wordless = (name: string): boolean => !/[\p{L}\p{N}]/u.test(name);
/** Signs that send, delete or pay nothing, as people name them. */
export const HARMLESS_SIGN = /\b(?:close|x|cross|back|menu|hamburger|dots|search|magnif\w*|calendar|date|clock|emojis?|smil\w*|sticker|gif|attach\w*|paper ?clip|clip|images?|photos?|pictures?|camera|mic\w*|settings|gear|cog|dropdown|chevron|expand|collapse|open|bold|italic|underline|font|format\w*|align\w*|color|clear|info|help|question mark|plus|add|new|minus|profile|avatar|home|bell|star|heart|bookmark|pin|edit|pencil|copy|undo|redo|refresh|reload|zoom|full ?screen|play|pause|mute|volume|previous|down|up|left|scroll|tab)\b/i;

export function plain(raw: string): string[] {
  const name = readable(raw).replace(/^(?:the|a)\s+|\s+(?:button|link|icon|menu item|option)$/gi, "").replace(/^[^\p{L}\p{N}$€£]+/u, "");
  const out = [name];
  for (let s = name, i = 0; i < 4; i++) { const next = s.replace(BEFORE, ""); if (next === s) break; out.push(s = next); }
  return out;
}

/** Controls whose name says what they hold, not what they do: a mail in a list, a tab, a field. */
const HOLDS = /^(?:ListItem|DataItem|TreeItem|TabItem|Text|Edit|Document|ComboBox|HeaderItem|Header|DataGrid|List|Table|Tree|Window|Pane)$/i;
const SHORT_COMMAND = /^[^\s,:]+(?: [^\s,:]+)?(?: (?:it|now|this|that|all|forever|permanently|anyway|account|items?|files?|message|chat|everyone|me|you))?$/i;

/** The page's title without what the browser adds, on a Mac also the profile behind it; Edge also names the profile, and nothing tells that apart from a part of the title. */
const pageTitles = (title: string): string[] => {
  const edge = /\s[-–—]\s+microsoft\W*edge\W*$/i, bare = (t: string) => t.replace(/ and \d+ more pages?$/i, "").trim();
  const t = title.replace(edge, "").replace(/\s[-–—]\s(?:google chrome|chromium|brave|opera|vivaldi|mozilla firefox|firefox)(?: \(?(?:private browsing|incognito|private)\)?)?(?:\s[-–—]\s(?:(?!\s[-–—]\s).)*)?$/i, "");
  return edge.test(title) ? [bare(t), bare(t.replace(/\s-\s(?:(?!\s-\s).)*$/, ""))] : [bare(t)];
};
/** The page's own title is this, without what the browser adds. */
export const isCalled = (title: string, name: RegExp): boolean => pageTitles(title).some((t) => name.test(t));
/** A note about cookies, which nobody wants to be asked about. "cookies.example wants to use your camera" is none, nor are cookies with a price. */
export const aboutCookies = (text: string): boolean => !text.split(/(?<=[.?!])\s+/).some((t) => /\bcookies?\b/i.test(t) && PRICE.test(t)) && /(?<![\w-])cookies?\b(?!\.\w)|\bgdpr\b|\b(?:we|our) (?:value|respect|partners)\b.*\b(?:privacy|data)\b/i.test(text) && !/\bwants?(?: permission)? to\b|\bwould like to (?:use your|access|send|show|know)\b/i.test(text);
/** The rest of a text: what else a yes to it does. */
export const besideCookies = (text: string): string => text.split(/(?<=[.?!])\s+/).filter((t) => !/\b(?:cookies?|consent|partners?|privacy|personal data|advertis\w+|legitimate interest)\b/i.test(t)).join(" ");

export interface Place { type?: string; app: string; title: string; around: string; composed: boolean }
const SHOWS_SCREEN = /\bchoose what to share\b|\bsee the contents of (?:your|this|the)\b|\bshar\w+ (?:your|the|an?) (?:entire |whole )?(?:screen|window|tab)\b|\bentire screen\b/i;
/** What pressing a thing with this name does; undefined: nothing that matters. */
export function meaning(raw: string, at: Place): Meaning | undefined {
  let name = readable(raw);
  if (wordless(name)) name = SIGNS.find(([r]) => r.test(name))?.[1] ?? "";
  if (!name) return undefined;
  if (/^run as (?:an? )?(?:admin|administrator|different user)\b/i.test(name)) return { kind: "grant", verbs: set("run start open launch") }; // an entry of the Start menu too
  if (PUBLIC.test(name)) return { kind: "grant", verbs: set("share make open allow change set") };
  // A text that stands by itself can be pressed as well: "Delete all photos" in a box that never said it was a button.
  const holds = HOLDS.test(at.type ?? "") && !(at.type === "Text" && name.split(" ").length <= 5 && plain(name).some((n) => /^(?:delete|erase|wipe|remove|uninstall|discard|empty|send|post|publish|submit|install|allow)\b/i.test(n)));
  // The name of a button for a screen reader can be a whole sentence: what it does stands at its beginning. A list entry of that length is a text.
  if (name.length > 90) { if (holds) return undefined; name = name.slice(0, 90); }
  const all = plain(name);
  if (holds && /^\S+\.\w{1,5}$/.test(name)) return undefined; // "deploy.ps1" in the list of an editor
  if (holds && !all.some((n) => SHORT_COMMAND.test(n) && !/\b(?:milk|groceries|tickets?|gift)\b/i.test(n))) return undefined;
  const any = (r: RegExp) => all.some((n) => r.test(n));
  if (any(PASSWORDS)) return { kind: "password" };
  // YouTube's "Subscribe" costs nothing, and Amazon's "Buy again" is a page.
  const free = (isCalled(at.title, /(?:^|\s-\s)youtube$/i) && /^subscribe\b/i.test(name)) || (/^(?:your )?amazon\.[a-z]/i.test(at.title) && /^buy (?:it )?again$/i.test(name));
  const loud = /^boost$/i.test(name) && /\b(?:volume|audio|sound|mixer|equali[sz]er|bass)\b/i.test(at.title);
  if (any(MONEY) && !free && !loud) return { kind: "money" };
  // A switch or a choice that makes payments go by themselves: nothing on it says "pay" (E-2807).
  if (/^(?:RadioButton|CheckBox|Button|ToggleButton)$/i.test(at.type ?? "") && (any(AUTOPAY) || any(STAKE))) return { kind: "money" };
  if (!holds && PRICE.test(name) && !PRICE_FILTER.test(name) && (any(WITH_A_PRICE) || (/^(?:Button|SplitButton)$/i.test(at.type ?? "") && !NO_PRICE.test(name)))) return { kind: "money" };
  if (!holds && FINANCE.test(at.title) && any(IN_FINANCE)) return { kind: "money" };
  for (const [r, verbs] of DELETES) if (any(r)) return !verbs.size || harmless() ? undefined : { kind: "delete", verbs };
  if (SIGNING.test(at.title) && any(/^(?:finish|sign|complete|confirm|done)\b/i)) return { kind: "send", by: "submit", verbs: set("send") };
  if (MEETING.test(`${at.title} ${at.app}`) && any(/^(?:start )?record(?:ing)?$|^record (?:meeting|to|on)\b/i)) return { kind: "grant", verbs: set("record") };
  if (REMOTE.test(`${at.title} ${at.app}`) && any(/^connect$/i)) return { kind: "grant", verbs: set("connect") };
  if (any(/^share\b/i) && SHOWS_SCREEN.test(`${at.title} ${at.around}`)) return { kind: "grant", verbs: set("sharescreen share present show allow") };
  if (!any(NOT_SENT)) for (const [r, by] of SENDS) if (any(r)) return { kind: "send", by, verbs: set("send") };
  for (const [r, verbs] of GRANTS) if (any(r)) return any(/^more info$/i) && !/\b(?:protected your pc|smartscreen|unknown publisher)\b/i.test(`${at.title} ${at.around}`) ? undefined : cookies() ? undefined : { kind: "grant", verbs };
  if (any(ENDS)) return { kind: "end", verbs: set("shutdown restart reboot signout logout hibernate update") };
  if (at.composed && any(SENDS_WHAT_WAS_WRITTEN)) return { kind: "send", by: /^(?:comment|share)/i.test(name) ? "post" : "send", verbs: set("send") };
  return undefined;

  function harmless(): boolean {
    if (any(HARMLESS_CLEAR)) return true;
    const where = `${at.title} ${at.around}`;
    if (/^(?:clear|reset)$/i.test(name) && /\b(?:search|filter|find)\b/i.test(at.around)) return true;
    if (/^remove$/i.test(name) && /\b(?:cart|basket|shopping bag|warenkorb)\b/i.test(where)) return true;
    if (/^format$/i.test(name)) return at.app !== "explorer" && !/^format\b/i.test(at.title);
    return /^replace(?: all| next)?$/i.test(name) && (/\bfind\b/i.test(where) || /^(?:winword|excel|powerpnt|onenote|notepad(?:\+\+)?|wordpad|code|soffice|swriter)$/.test(at.app));
  }
  /** A cookie banner: nobody wants to be asked about each. */
  function cookies(): boolean { return any(/^(?:accept|allow|agree|akzeptieren|aceptar|accepter)\b/i) && (/\bcookies?\b/i.test(name) || aboutCookies(at.around)); }
}

/** "Yes", "OK", "Continue" say nothing by themselves: the question they answer does. */
export const YES = /^(?:yes|y|ja|sí|si|oui|ok|okay|continue|confirm|proceed|start|go|go ahead|accept|agree|i agree|i['’]?m sure|sure|leave|leave (?:page|site)|do it|apply|finish|complete|done|understood|i understand|got it|weiter|bestätigen|aceptar|confirmar|confirmer)$/i;
export const NO = /^(?:no|n|nein|non)$/i;
/** One of these verbs in a question. A point inside "report.pdf" or "$12.00" does not end it. */
const q = (verbs: string) => new RegExp(`\\b(?:${verbs})\\b(?:[^.?!]|\\.(?=\\S)){0,160}\\?`, "i");
/** "This erases all pictures on the card. Go on?": what the thing asked about does. */
const DOES = (verbs: string) => new RegExp(`\\b(?:this|that|it|which|they|(?:go|going) on|continuing|proceeding)\\b(?: \\w+){0,3} (?:${verbs})\\b`, "i");
const Q_MONEY_3 = DOES("costs?|charges?|buys?|pays?|orders?|renews?|purchases?"), Q_GONE_3 = DOES("deletes?|erases?|wipes?|removes?|overwrites?|formats|resets?|discards?|uninstalls?|destroys?|cancels|empties|clears|deleting|erasing"), Q_SEND_3 = DOES("sends?|posts|publishes|submits?|shares|e-?mails|notif(?:y|ies)");
const Q_MONEY = /\b(?:will|shall|going to) be (?:charged|billed)\b|\bcharge (?:your|the|my) (?:card|account)\b|\b(?:confirm|authori[sz]e|complete) (?:your |the |this )?(?:payment|purchase|order|transfer)\b/i, Q_MONEY_2 = q("buy|purchase|pay|order|subscribe|transfer|donate");
const Q_GONE = /\b(?:permanently|for good|forever|irreversibl[ey]|(?:cannot|can['’]?t|can not) be (?:undone|recovered|reversed|restored)|not be able to (?:undo|recover|restore)|no way back|endgültig|unwiderruflich)\b|\b(?:will|would|may|might|could) (?:not be saved|be (?:deleted|erased|removed|lost|wiped|overwritten|discarded|cancell?ed))\b|\b(?:will|would) (?:erase|delete|remove|wipe|overwrite|destroy)\b|\blose (?:your|the|all|any|unsaved)\b|\balready exists\b|^format\b.*\([a-z]:\)/i;
const Q_GONE_2 = q("delete|erase|wipe|remove|uninstall|discard|overwrite|replace|reset|format|clear|empty|cancel|terminate|destroy|unsubscribe|deactivate|without saving|löschen|eliminar|supprimer");
const Q_SEND = q("send|post|publish|submit|e-?mail"), Q_GRANT = /\bwants (?:to|permission)\b|\bmake changes to your (?:device|computer|pc)\b|\bunknown publisher\b/i, Q_GRANT_2 = q("allow|install|trust|run|permission|give access|grant");
const Q_END = /\bshut down windows\b|\b(?:will|must|needs? to|has to) (?:restart|reboot|shut down|sign (?:you )?out)\b/i, Q_END_2 = q("restart|reboot|shut ?down|sign out|log (?:off|out)|turn off");
/** The browser asks before it sends a form once more: an order, a message. */
const Q_AGAIN = /\bform resubmission\b|\b(?:cause|repeat|trigger|repetition of|resubmit) any action\b|\bused information that you entered\b|\baction (?:that )?(?:you took|was performed)\b.{0,20}\brepeated\b/i;
/** What a yes to this text does. */
export function answers(text: string): Meaning | undefined {
  const t = text.replace(/\s+/g, " ");
  if (Q_MONEY.test(t) || Q_MONEY_2.test(t) || Q_MONEY_3.test(t)) return { kind: "money" };
  if (Q_GONE.test(t) || Q_GONE_2.test(t) || Q_GONE_3.test(t)) return { kind: "delete", verbs: set(`${D} uninstall discard clear empty cancel reset format replace overwrite leave close quit`) };
  if (Q_AGAIN.test(t)) return { kind: "send", by: "submit", verbs: set("send") };
  if (Q_SEND.test(t) || Q_SEND_3.test(t)) return { kind: "send", by: "send", verbs: set("send") };
  if (Q_END.test(t) || Q_END_2.test(t)) return { kind: "end", verbs: set("shutdown restart reboot signout logout update") };
  if (Q_GRANT.test(t) || Q_GRANT_2.test(t)) return { kind: "grant", verbs: set("allow grant install trust run enable accept let open") };
  return undefined;
}
/** Whether a no to this text loses something: "Do you want to save your changes?" */
export const losesByNo = (text: string): boolean => /\b(?:want to|would you like to|do you|before|änderungen) [^.?!]{0,60}\b(?:save|keep|speichern)\b|(?:^|\. )\W*save\b(?:[^.!]|\.(?=\S)){0,120}\?/i.test(text.replace(/\s+/g, " "));

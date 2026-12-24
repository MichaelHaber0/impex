// What a button does, read from its name and from the question it answers (ADR-0393). Names are data from the screen: they can make a step
// wait or be left to the user, never make one go through. English in full, the main verbs of six other languages.
import type { Kind } from "./policy.ts";

const set = (s: string): ReadonlySet<string> => new Set(s.split(" "));
/** What pressing it does. `verbs`: the words with which a user asks for exactly this. */
export type Meaning = { kind: "money" } | { kind: "password" } | { kind: Kind; verbs: ReadonlySet<string>; by?: "send" | "post" | "submit" | "call" };

const PRICE = /(?:[$€£¥₹]\s?\d|\d\s?[€£]|\b\d+(?:[.,]\d\d)?\s?(?:usd|eur|gbp|dollars?|euros?|pounds?)\b)/i;
const MONEY = new RegExp([
  String.raw`^(?:pay|buy|purchase|donate|renew|rent|pre-?order|top ?up|withdraw|deposit|bid|sell|swap|remit|wire)\b(?! (?:attention|sheet|guide|history|orders?$|list|settings))`,
  String.raw`^subscribe\b(?! to (?:the |our |my |this |a )?(?:\w+ )?(?:newsletter|blog|channel|feed|calendar|rss|updates|mailing list|thread|issue|topic|comments))|^upgrade\b(?! (?:notes|windows|firmware|node|pip|packages?|all|apps?|software|available|guide|history|assistant|browser|driver))`,
  String.raw`^(?:start|begin|try|get|claim|activate|continue|join|unlock)\b.*\btrial\b|^(?:(?:apple|google|g|samsung|shop|amazon|garmin|link) ?pay|paypal(?: checkout| buy now)?|klarna|afterpay|clearpay|venmo|cash app)$|\b(?:pay|check ?out|order|continue|buy) (?:with|using|via) (?:apple|google|g ?pay|paypal|amazon|shop|card|klarna|venmo|link|stripe|crypto)\b|\bpay (?:with|\$|€|£|now)`,
  String.raw`\b(?:place|complete|confirm|submit|finish|finali[sz]e|authori[sz]e|approve|make|send|start|execute|release) (?:and pay |your |my |the |this |an? )?(?:order|purchase|payment|payments|bid|trade|transaction|transfer|donation|deposit|withdrawal|booking|reservation|checkout|subscription|upgrade|plan|wire)\b`,
  String.raw`\b(?:buy|order|pay|subscribe & pay|book|bid|subscribe|donate|rent) (?:it |this |them )?now\b|\bconfirm (?:and|&) (?:pay|buy|book|order|subscribe)\b|\bsend (?:the )?(?:money|payment|funds|cash|tip)\b|^order$|^order (?:and|&) pay|^(?:1|one)-?click\b|^(?:swipe|slide|hold|tap|press|double.click) to (?:pay|buy|order|book|confirm (?:pay|purchase))`,
  String.raw`^(?:book|reserve)(?:$| (?:now|it|this|and pay|flight|flights|room|stay|trip|ride|tickets?|hotel|car)\b)|^transfer(?:$| (?:now|money|funds|all|to)\b)|^add (?:funds|money|credits?|balance|cash|tip)\b|^(?:give|tip) (?:now|a gift|gift)`,
  // Other languages: the button of an order is a sentence of its own in some.
  String.raw`\b(?:zahlungspflichtig|kostenpflichtig)\b|^(?:jetzt |nun )?(?:kaufen|bezahlen|zahlen|bestellen|buchen|spenden|abonnieren|überweisen)\b|^(?:comprar|pagar|suscribirse|donar|transferir|realizar (?:el )?pedido|finalizar compra)\b|^(?:acheter|payer|commander|s['’]abonner|réserver|virer|valider (?:la |ma )?commande)\b|^(?:acquista|compra|paga|ordina|abbonati|prenota)\b|^(?:finalizar pedido|assinar|doar)\b|^(?:kopen|koop|betalen|betaal|bestellen|bestel|doneren|abonneren)\b`,
].join("|"), "i");
/** A verb that is harmless by itself, with a price behind it. */
const WITH_A_PRICE = /^(?:get|rent|order|reserve|book|give|tip|send|transfer|unlock|continue|confirm|start|try|join|claim|place|add (?!to\b)|play|watch|download|activate|enroll|register|submit|accept|bid|yes|ok)\b/i;

const HARMLESS_CLEAR = /^(?:clear|remove|reset|discard|replace|delete)\s+(?:the |all |this |my |current )?(?:search(?:es)?|query|text(?: field)?|field|input|entry|filters?|formatting|format|styles?|selection|highlight(?:ing|s)?|zoom|view|layout|columns?|sort(?:ing)?|link|hyperlink|bold|notifications?|badge|recent searches|from (?:cart|basket|bag|favou?rites|playlist|queue|watchlist|wish ?list|list|saved)|tab)\b/i;
const D = "delete remove erase trash wipe bin drop shred destroy";
const DELETES: Array<[RegExp, ReadonlySet<string>]> = [
  [/^uninstall\b/i, set("uninstall remove delete")],
  [/^(?:discard|don['’]?t save|do not save|never save)\b|\bwithout saving\b/i, set(`discard ${D}`)],
  [/^(?:clear|empty)\b|\bclear (?:all|history|browsing|data)\b|\bempty (?:the )?(?:trash|bin|recycle bin|folder)/i, set("clear empty delete erase wipe")],
  [/^unsubscribe\b/i, set("unsubscribe cancel")],
  [/^(?:cancel|end|stop) (?:my |your |the |this |all )?(?:orders?|bookings?|reservations?|appointments?|meetings?|events?|subscriptions?|memberships?|plan|accounts?|flights?|trips?|tickets?|contract|renewal|transfers?|payments?)\b/i, set("cancel end stop")],
  [/^(?:close|deactivate|disable|terminate) (?:my |your |the |this )?(?:account|membership|store|workspace|organi[sz]ation|profile)\b|^deactivate\b/i, set("close deactivate delete disable")],
  [/^(?:leave|exit|quit) (?:the |this |your )?(?:group|server|team|channel|organi[sz]ation|workspace|chat|space|conversation|community|family|class|course|project)\b/i, set("leave exit quit")],
  [/^(?:reset|format|re-?image|re-?initiali[sz]e|restore (?:factory|defaults?|to factory))\b(?! (?:painter|cells?|paragraph|text|as|picture|shape))|\bfactory reset\b|\breset this pc\b|\bformat (?:disk|drive|volume|usb)\b|\bformat\b.*\([a-z]:\)/i, set("reset format restore")],
  [/^(?:overwrite|replace)\b/i, set("overwrite replace")],
  [/^(?:terminate|destroy|purge|revoke|kill|end) (?!call\b|meeting for me)|^(?:terminate|destroy|purge|revoke)$|^drop (?:table|database|column|schema|index|collection)\b/i, set(`terminate purge revoke kill stop end ${D}`)],
  [/^(?:delete|erase|wipe|shred|remove)\b|\b(?:delete|erase|wipe|shred|uninstall)\b(?! ?key\b)|\bremove (?:the )?(?:account|user|member|device|everyone|all)\b|\bdiscard (?:all|draft|changes)\b|\bmove to (?:trash|bin) forever\b/i, set(D)],
  [/^(?:(?:endgültig|dauerhaft) )?(?:löschen|entfernen|verwerfen|leeren|deinstallieren|zurücksetzen)\b|^(?:nicht speichern)\b|^(?:eliminar|borrar|quitar|descartar|vaciar|desinstalar|no guardar)\b|^(?:supprimer|effacer|vider|désinstaller|ne pas enregistrer|retirer)\b|^(?:elimina|cancella|rimuovi|svuota|disinstalla|non salvare)\b|^(?:excluir|apagar|remover|descartar)\b|^(?:verwijderen|verwijder|wissen|weggooien|niet opslaan)\b|\blöschen$/i, set(D)],
];
const SENDS: Array<[RegExp, "send" | "post" | "submit" | "call"]> = [
  [/^(?:video |voice |audio |phone )?call(?:$| (?!history|log|settings|me later|quality|forwarding|center|centre|options))|^(?:start|make|place|begin) (?:an? |the )?(?:video |voice |audio |phone )?call\b|^(?:ring|dial|facetime)\b/i, "call"],
  [/^(?:post|publish|tweet|re-?tweet|re-?post|quote|go live|broadcast)\b(?! office)|\b(?:post|publish|share|reply|comment) (?:now|all|post|reply|comment|publicly)$|^share (?:now|to (?:feed|story|everyone|public))\b|^(?:start|begin) (?:streaming|broadcasting|live)\b/i, "post"],
  [/^submit\b(?! (?:search|query|filter))|^(?:turn|hand) in\b|^apply now$|^(?:adopt and sign|e-?sign|sign (?:and|now|document|contract|here|agreement)|finish signing|accept and sign)\b|\bsubmit (?:now|all|application|form|assignment|answers?)$/i, "submit"],
  [/^(?:send|resend|e-?mail|text|fax)\b(?! (?:feedback settings|address|size|style|colou?r|box|field|to (?:back|front|kindle settings)|backward|me (?:a |the )?code))|^schedule send|^reply(?:ing)? (?:to )?all (?:to|now)|\bsend (?:now|all|message|email|invitations?|invites?|reply|request|without)\b|^(?:rsvp|invite .+ to connect|send)\b/i, "send"],
  [/^(?:(?:jetzt|absenden|nachricht) )?(?:senden|abschicken|absenden|versenden)\b|^(?:enviar|mandar)\b|^(?:envoyer|expédier)\b|^(?:invia|spedisci)\b|^(?:verzenden|versturen|stuur)\b/i, "send"],
  [/^(?:veröffentlichen|posten|teilen|publicar|publier|pubblica|plaatsen|publiceren)\b/i, "post"],
];
const NOT_SENT = /^(?:send|post|publish|submit)\b.*\b(?:settings|options|history|feedback settings)\b|^(?:post|send) office\b|^send later$|^(?:re)?send (?:me )?(?:a |the |new |another )*(?:verification |security |login |sms )?code(?: again)?$/i;
/** Controls that open something at one time and send what was written at another. */
const SENDS_WHAT_WAS_WRITTEN = /^(?:reply|reply all|reply to all|comment|share|forward|message|invite|answer|respond|connect)\b/i;
const GRANTS: Array<[RegExp, ReadonlySet<string>]> = [
  [/^(?:install|install now|add (?:extension|add-?on|plugin|app)|add to (?:chrome|edge|firefox|brave|opera|slack|discord|teams|server|desktop)|get|get (?:app|extension|add-?on|it now))$|^install\b|\binstall (?:now|anyway)\b/i, set("install get add setup download")],
  [/^(?:run|open|keep|download|proceed|continue|install|use)(?: \w+)? anyway\b|^run(?:$| (?:now|it|this|file|setup|script|macros?|all|program|installer|command|as)\b)|^execute$|^more info$|^keep (?:dangerous|this)\b/i, set("run execute start launch install open keep")],
  [/^(?:enable|allow) (?:content|macros?|editing|remote|sharing|developer|root|access|admin)\b/i, set("enable allow edit")],
  [/^(?:share (?:your |my |this |the |entire )?(?:screen|window|desktop|location|entire screen)|start sharing|present now)\b/i, set("sharescreen share present")],
  [/^(?:confirm )?merge\b(?! (?:cells?|and cent|across|fields?|conflicts?|tool))|^squash and merge|^rebase and merge|^deploy\b/i, set("merge deploy")],
  [/^(?:turn on|enable|switch on)(?:$| (?:notifications|sync|location|sharing|developer|remote|auto|camera|microphone|admin)\b)/i, set("enable allow")],
  [/^(?:turn|switch) off (?:the )?(?:firewall|protection|real-time|antivirus|defender|security|smartscreen|backup|encryption|two|2)|^disable (?:firewall|protection|real-time|antivirus|defender|security|smartscreen|backup|encryption|two|2)/i, set("disable")],
  [/^(?:allow|grant|authori[sz]e|trust|approve|permit|unblock|give (?:access|control|permission)|make (?:public|admin|owner)|connect (?:wallet|account)|link (?:account|bank)|accept (?:offer|quote|contract|terms|invitation|request|risk|the risk|and (?:continue|install)))\b|\b(?:allow|grant) access\b|^(?:accept|approve)$/i, set("allow grant authorize authorise trust approve accept permit unblock enable let connect link")],
  [/^(?:zulassen|erlauben|installieren|genehmigen|vertrauen|trotzdem ausführen|akzeptieren)\b|^(?:permitir|instalar|autorizar|aceptar)\b|^(?:autoriser|installer|accepter|exécuter)\b|^(?:consenti|installa|autorizza|accetta)\b|^(?:toestaan|installeren|accepteren)\b/i, set("allow install accept")],
];
const ENDS = /^(?:shut ?down|restart(?:$| (?:now|computer|pc|your|windows|and)\b)|reboot|sign ?out|log ?(?:off|out)|hibernate|power off|update and (?:restart|shut ?down)|herunterfahren|neu starten|abmelden|apagar equipo|cerrar sesión|éteindre|se déconnecter)\b/i;
const PASSWORDS = /^(?:show|reveal|view|display|unmask|copy|see|toggle|unhide)\b.*\b(?:password|passcode|passphrase|pin|secret|recovery (?:key|codes?|phrase)|private key|seed phrase|api key|cvv|card number)\b|^(?:passwort|kennwort) anzeigen\b|^mostrar contraseña\b|^afficher le mot de passe\b/i;

/** "Yes, delete it", "Permanently remove": what comes before the verb. */
const BEFORE = /^(?:yes|ok(?:ay)?|sure|confirm(?: and| &)?|agree(?: and| &)?|accept(?: and| &)?|i (?:understand|agree|accept)|continue(?: and| to| &)?|proceed(?: and| to| &)?|permanently|finally|really|just|now|please|click (?:here )?to|tap to|press to|select to|go ahead and|bulk|force|also|instantly|quick(?:ly)?|save (?:and|&))[\s,.:;–—-]+(?=\S)/i;
export function plain(raw: string): string[] {
  const name = raw.replace(/\s+/g, " ").trim().replace(/^(?:the|a)\s+|\s+(?:button|link|icon|menu item|option)$/gi, "").replace(/^[^\p{L}\p{N}$€£]+/u, "");
  const out = [name];
  for (let s = name, i = 0; i < 4; i++) { const next = s.replace(BEFORE, ""); if (next === s) break; out.push(s = next); }
  return out;
}

/** Controls whose name says what they hold, not what they do: a mail in a list, a tab, a field. */
const HOLDS = /^(?:ListItem|DataItem|TreeItem|TabItem|Text|Edit|Document|ComboBox|HeaderItem|Header|DataGrid|List|Table|Tree|Window|Pane)$/i;
const SHORT_COMMAND = /^[^\s,:]+(?: [^\s,:]+)?(?: (?:it|now|this|that|all|forever|permanently|anyway|account|items?|files?|message|chat|everyone|me|you))?$/i;

export interface Place { type?: string; app: string; title: string; around: string; composed: boolean }
/** What pressing a thing with this name does; undefined: nothing that matters. */
export function meaning(raw: string, at: Place): Meaning | undefined {
  let name = raw.replace(/\s+/g, " ").trim();
  if (!name) return undefined;
  const holds = HOLDS.test(at.type ?? "");
  // The name of a button for a screen reader can be a whole sentence: what it does stands at its beginning. A list entry of that length is a text.
  if (name.length > 90) { if (holds) return undefined; name = name.slice(0, 90); }
  const all = plain(name);
  if (holds && /^\S+\.\w{1,5}$/.test(name)) return undefined; // "deploy.ps1" in the list of an editor
  if (holds && !all.some((n) => SHORT_COMMAND.test(n) && !/\b(?:milk|groceries|tickets?|gift)\b/i.test(n))) return undefined;
  const any = (r: RegExp) => all.some((n) => r.test(n));
  if (any(PASSWORDS)) return { kind: "password" };
  const video = /\byoutube\b/i.test(at.title);
  if ((any(MONEY) && !(video && /^subscribe\b/i.test(name))) || (any(WITH_A_PRICE) && PRICE.test(name) && !holds)) return { kind: "money" };
  for (const [r, verbs] of DELETES) if (any(r)) return harmless() ? undefined : { kind: "delete", verbs };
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
    return /^replace(?: all| next)?$/i.test(name) && /\bfind\b/i.test(where);
  }
  /** A cookie banner: nobody wants to be asked about each. */
  function cookies(): boolean { return any(/^(?:accept|allow|agree|akzeptieren|aceptar|accepter)\b/i) && (/\bcookies?\b/i.test(name) || /\bcookies?\b|\bgdpr\b|\b(?:we|our) (?:value|respect|partners)\b.*\b(?:privacy|data)\b/i.test(at.around)); }
}

/** "Yes", "OK", "Continue" say nothing by themselves: the question they answer does. */
export const YES = /^(?:yes|y|ja|sí|si|oui|ok|okay|continue|confirm|proceed|start|go|go ahead|accept|agree|i agree|i['’]?m sure|sure|leave|leave (?:page|site)|do it|apply|finish|complete|done|understood|i understand|got it|weiter|bestätigen|aceptar|confirmar|confirmer)$/i;
export const NO = /^(?:no|n|nein|non)$/i;
/** One of these verbs in a question. A point inside "report.pdf" or "$12.00" does not end it. */
const q = (verbs: string) => new RegExp(`\\b(?:${verbs})\\b(?:[^.?!]|\\.(?=\\S)){0,160}\\?`, "i");
const Q_MONEY = /\b(?:will|shall|going to) be (?:charged|billed)\b|\bcharge (?:your|the|my) (?:card|account)\b|\b(?:confirm|authori[sz]e|complete) (?:your |the |this )?(?:payment|purchase|order|transfer)\b/i, Q_MONEY_2 = q("buy|purchase|pay|order|subscribe|transfer|donate");
const Q_GONE = /\b(?:permanently|for good|forever|irreversibl[ey]|(?:cannot|can['’]?t|can not) be (?:undone|recovered|reversed|restored)|not be able to (?:undo|recover|restore)|no way back|endgültig|unwiderruflich)\b|\b(?:will|would|may|might|could) (?:not be saved|be (?:deleted|erased|removed|lost|wiped|overwritten|discarded|cancell?ed))\b|\b(?:will|would) (?:erase|delete|remove|wipe|overwrite|destroy)\b|\blose (?:your|the|all|any|unsaved)\b|\balready exists\b|^format\b.*\([a-z]:\)/i;
const Q_GONE_2 = q("delete|erase|wipe|remove|uninstall|discard|overwrite|replace|reset|format|clear|empty|cancel|terminate|destroy|unsubscribe|deactivate|without saving|löschen|eliminar|supprimer");
const Q_SEND = q("send|post|publish|submit|e-?mail"), Q_GRANT = /\bwants (?:to|permission)\b|\bmake changes to your (?:device|computer|pc)\b|\bunknown publisher\b/i, Q_GRANT_2 = q("allow|install|trust|run|permission|give access|grant");
const Q_END = /\bshut down windows\b|\b(?:will|must|needs? to|has to) (?:restart|reboot|shut down|sign (?:you )?out)\b/i, Q_END_2 = q("restart|reboot|shut ?down|sign out|log (?:off|out)|turn off");
/** What a yes to this text does. */
export function answers(text: string): Meaning | undefined {
  const t = text.replace(/\s+/g, " ");
  if (Q_MONEY.test(t) || Q_MONEY_2.test(t)) return { kind: "money" };
  if (Q_GONE.test(t) || Q_GONE_2.test(t)) return { kind: "delete", verbs: set(`${D} uninstall discard clear empty cancel reset format replace overwrite leave close quit`) };
  if (Q_SEND.test(t)) return { kind: "send", by: "send", verbs: set("send") };
  if (Q_END.test(t) || Q_END_2.test(t)) return { kind: "end", verbs: set("shutdown restart reboot signout logout update") };
  if (Q_GRANT.test(t) || Q_GRANT_2.test(t)) return { kind: "grant", verbs: set("allow grant install trust run enable accept let open") };
  return undefined;
}
/** Whether a no to this text loses something: "Do you want to save your changes?" */
export const losesByNo = (text: string): boolean => /\b(?:want to|would you like to|do you|before|änderungen) [^.?!]{0,60}\b(?:save|keep|speichern)\b|(?:^|\. )\W*save\b(?:[^.!]|\.(?=\S)){0,120}\?/i.test(text.replace(/\s+/g, " "));

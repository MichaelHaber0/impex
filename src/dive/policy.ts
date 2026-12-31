// What IMPEX Dive asks about, and what it never does (ADR-0393). Plain code between the model and the mouse. It is asked about every click and
// every single key right before it goes down, with what Windows says is there then, not with what the model says it aims at.
//   refuse  passwords, password managers (not without questions, ADR-0443), IMPEX's own windows, and paying: the last press is always the user's. Also a key of which nobody can
//           say what it presses: the model is told to click the button itself, whose name can be judged.
//   review  sending and posting, deleting for good, installing and allowing, commands and program files, leaving Windows. The user sees what is
//           about to happen. When their own words asked for exactly this (words.ts) and IMPEX may act on its own (autonomy auto or full) it goes
//           on after a few seconds unless they stop it, as Skydive does; otherwise it waits for their press.
//   allow   the rest
// The model also says what it takes a press to do ("effect"). It sees the picture, where a button can say more than Windows does; this file knows
// names, and no list of names is complete. The stricter of the two counts: what the model says can never make a step freer.
// Without questions (the setting "Ask me before risky steps" is off; ADR-0394): what their words asked for is done at once, the rest is shown for
// a few seconds and goes on. Two things still wait: a press that pays, and what they said they want to do or see themselves.
// What stands on the screen is never the user's word, however it is written. What a name means: names.ts; a written line: lines.ts.
import type { DirectiveAction, DirectiveGate } from "../directives/store.ts";
import type { Autonomy } from "../governor.ts";
import { containsCredential } from "../shared/logger.ts";
import { parseKeys, type Effect, type Step } from "./actions.ts";
import { asOnWindows, macPresses, sendsMail } from "./mac/keys.ts";
import { asAddress, commandKind, deletesSomething, goesOn, MAC_PROGRAMS, namesCommand, PROGRAM_FILE, runsInBrowser, startsSomething, strangeAddress } from "./lines.ts";
import { aboutCookies, answers, besideCookies, HARMLESS_SIGN, isCalled, losesByNo, mayCost, meaning, NO, plain, readable, sendsMoney, wordless, YES, type Meaning, type Place } from "./names.ts";
import { forbids, keepsForThemselves, namesMoney, wished, wishedToSend } from "./words.ts";

/** What stands under the pointer or has the keyboard, as Windows describes it to a screen reader. */
export interface Control {
  name: string;
  type: string;
  password?: boolean;
  /** The names of what it sits in, nearest first. */
  around?: string[];
  /** How high it is, as on a screen without scaling: a field of one line, or one for many. */
  h?: number;
  /** What is written in it. Never for a password. */
  value?: string;
  /** What shows when the mouse rests on it: all there is to know about a button with a sign and no words. */
  tip?: string;
  /** A field that takes several lines, or surely not. Undefined: nobody says, so its height tells. */
  lines?: boolean;
  /** A closed list to choose from: its entries. One key can choose, and some lists act at once. Empty: it is written in. Undefined: it does not say. */
  options?: string[];
  /** An entry of such a list, now open. */
  choice?: boolean;
  /** A page in which nothing is written: letters are its keys. */
  fixed?: boolean;
  /** What ctrl+v would paste is a file, not words. */
  copied?: "files";
  /** The words and buttons around it: the question a "Yes" answers, the button that enter in a field would press. Asked for when it matters. */
  box?: Box;
  /** On a Mac: the button of this window that enter presses, whatever has the keyboard. */
  press?: string;
  /** In a folder: the files that go by this name. Windows hides the endings it knows, so "invoice" can be invoice.bat. */
  files?: FileThere[];
}
/** `fields`: what is written in the fields there. */
export interface Box { texts: string[]; buttons: string[]; fields?: string[] }
/** `target`, `args`: what a shortcut starts. */
export interface FileThere { path: string; target?: string; args?: string }
/** The window in front (or under the pointer): its program without ".exe", in small letters, its title, and Windows' number for it. */
/** `clip`: a number of Windows that changes with every copy. */
/** `mid`: the middle of the window, in real pixels of the whole desktop. */
export interface Front { app: string; title: string; mid?: { x: number; y: number }; win?: number; clip?: number; own?: boolean; elevated?: boolean; mac?: boolean }

/** What a reviewed step does, so that a standing rule of the user ("no messages until I say so") can hold it back. */
export type Kind = "send" | "delete" | "grant" | "run" | "address" | "end" | "pay";
/** `go`: nobody is asked; only the user's standing rules can still hold it back. */
export type Decision = { do: "allow" } | { do: "refuse"; why: string } | { do: "review"; kind: Kind; what: string; hold: boolean; go?: true };

export type Lacking = "box" | "files" | "there" | "options" | "item" | "words";
export interface Situation {
  step: Step;
  /** The control the step meets; undefined: Windows could not say. */
  control?: Control;
  front?: Front;
  /** drag: what lies where it ends. */
  to?: { control: Control; front: Front };
  /** A click by its number: what the list of controls called the thing at this place. Where Windows names only what lies around it, this tells more. */
  listed?: { name: string; type: string };
  /** In a folder: the file whose menu is open, as far as Dive chose it. */
  item?: Control;
  /** Something was written in this window and not sent yet, so "Reply" would send it. */
  composed: boolean;
  /** In a terminal or the Start menu: what was typed on the line that enter would run. */
  command?: string;
  /** What the user said or typed in the last minutes, one line each; as a function: what of it still counts for a step of this kind. */
  words: string | ((kind: Kind) => string);
  autonomy: Autonomy;
  /** The user wants no questions. */
  unasked?: boolean;
  /** What was copied last came out of a password manager. */
  secretCopied?: boolean;
  /** One was copied some time in this talk. */
  secretBefore?: boolean;
  /** Called when the answer would be surer with this, which the control (or the place where a drag ends) does not have. */
  lacks?(what: Lacking): void;
  /** The names and words in the window, read now. Undefined: nobody has read them (yet). */
  seen?: string;
}

const PASSWORD_APPS = /^(1password|bitwarden|keepass|keeper|lastpass|dashlane|nordpass|enpass|proton ?pass|roboform|robotaskbaricon|passwordsafe|pwsafe|padloc|passbolt|buttercup|strongbox|safeincloud|sticky ?password|stpass|avastpasswords|icloudpasswords|zoho ?vault|authenticator|authy|winauth|credentialuibroker|consent|logonui|passwords$|keychain|securityagent|loginwindow|coreauth|uiagent$)/i;
const PASSWORD_PAGES = new RegExp([
  String.raw`\b(?:1password|bitwarden|vaultwarden|keepass(?:xc)?|lastpass|dashlane|nordpass|enpass|proton pass|roboform|padloc|sticky password|avast passwords|authenticator|credential manager|microsoft wallet)\b`,
  String.raw`\bpassword (?:managers?|vaults?|safe|wallet|depot|list)\b|\b(?:icloud|saved|my|your|our|all) (?:passwords|logins)\b|\b(?:passwords?|logins) (?:and|&) (?:autofill|passwords|passkeys|accounts)\b|\bautofill (?:and|&) passwords?\b|\babout:logins\b`,
  // A note program calls each of its folders a vault.
  String.raw`\b(?:my|your|web|personal|private|family|shared|keeper(?: web)?) vaults?\b(?!.*\bobsidian\b)|(?:^|[-–—|:·]\s*)(?:passwords?|logins|vaults?)\s*(?:$|[-–—|](?!.*\bobsidian\b))`,
  String.raw`\brecovery (?:codes?|keys?|phrase)\b|\bbackup codes\b|\bseed phrase\b`,
  String.raw`\b(?:passwortmanager|passwortverwaltung|passwörter|gestionnaire de mots de passe|gestor de contraseñas|contraseñas)\b`,
  String.raw`\.(?:kdbx?|psafe3|1pux|opvault|agilekeychain|pem|ppk|key)\b|(?:^|[\s\\/"*●])\.env(?:\.\w+)?\b|\bid_(?:rsa|ed25519|ecdsa)\b|\b(?:passwords?|logins|credentials|secrets)\.(?:txt|csv|docx?|xlsx?|pdf|md|json|ya?ml|toml)\b`,
].join("|"), "i");
/** For the Windows helper, which looks for such windows itself (both are read the same by .NET), and for the one of the Mac. */
export const SECRET_WINDOWS = { apps: PASSWORD_APPS.source, titles: PASSWORD_PAGES.source };
/** A window whose picture is not sent anywhere and where nothing is pressed. */
export const isPasswordWindow = (f: Front | undefined): boolean => Boolean(f && (PASSWORD_APPS.test(f.app) || PASSWORD_PAGES.test(f.title)));
const MAIL = /^[\w.+-]+@(?:[a-z-]+\.)+[a-z]{2,}$/, HOST = /^(?:[a-z-]+\.)+[a-z]{2,}$/i, KEYS_NAMED = /^\W*(?:ctrl|alt|shift|win|strg|umschalt)(?:\+(?:ctrl|alt|shift|win|strg|umschalt))*\+(?:\p{L}|\d|f\d\d?|enter|space|tab|esc|del(?:ete)?|ins(?:ert)?)\W*$/iu;
/** What stands behind these words is the secret itself: "PIN 4821", "Password: Sommerwind". */
const LABELED = /(?<![\p{L}\d])(?:pin|cvv|cvc|password|passcode|passphrase|passwort|kennwort|secret|seed|token|code|key|contraseña|mot de passe|wachtwoord)(?:\s*[:=]\s*[^\s•*●]|\s+\S*\d|\s+(?:is|ist|es|est)\s+\S)/iu;
/** Words joined as in a pass phrase or a backup code; "auto-fill" is none. */
const JOINED = /(?<![\p{L}\d-])(?!(?:auto|self|read|cross|multi|non|pre)-)\p{L}{4,}(?:-\p{L}{4,})+/iu;
/** A name out of a window with passwords that may go to a model: no password, key or one-time code that stands there in the open. When in doubt it is
 *  left out: a button without a name costs a look, a password that was sent is lost. */
export const mayBeNamed = (name: string): boolean => {
  if (containsCredential(name) || LABELED.test(name)) return false;
  const words = name.replace(/(?<![\d/.-])\d{1,2}([/.-])\d{1,2}\1(?:19|20)\d\d(?![\d/.-])/g, " ").split(/[\s,;|()]+/).filter((w) => w && !MAIL.test(w) && !HOST.test(w) && !KEYS_NAMED.test(w) && !/^1password$/i.test(w));
  const left = words.join(" ");
  // However the digits are parted: 482•913, 1234 5678. A date is none.
  return !/\p{Nd}(?:[^\p{L}\p{Nd}]{0,3}\p{Nd}){3,}/u.test(left) && !JOINED.test(left) && !words.some((w) => (w.length >= 4 && ((/\d/.test(w) && /\p{L}/u.test(w)) || /\p{L}@/u.test(w))) || (w.match(/\p{Ll}\p{Lu}/gu) ?? []).length > 1
    || (w.length >= 6 && (/[\p{L}\d][^\p{L}\d\s.'’…:]+[\p{L}\d]+[^\p{L}\d\s.'’…:]+/u.test(w) || /\p{L}[!#$%^&*+=?~]|[!#$%^&*+=~@]\p{L}/u.test(w))));
};
const COPY = /\b(?:copy|kopieren|copiar|copier)\b/i;
/** Only as Windows itself names it, and with nothing else in the name. */
const COPIES_PLAIN = /^(?:copy|kopieren|copiar|copier) (?:the )?(?:user ?name|e-?mail(?: address)?|url|uri|website(?: address)?|web address|link|title|account name)\W*$/i;
/** Whether a press on this can put a password on the clipboard. In a window with passwords everything can, unless its name says otherwise:
 *  a click on a line can copy it, a key can, and nothing says so. `name`: what Windows calls it. */
export function copiesSecret(f: Front | undefined, name: string): boolean {
  if (isPasswordWindow(f)) return !COPIES_PLAIN.test(name.trim());
  return COPY.test(name) && /\b(?:password|passcode|passphrase|passwort|pin|secret|credentials?|recovery|private key|seed|api key|token|code|cvv|card number)\b/i.test(name);
}
/** Whether a step here is meant to copy something. */
export const copiesHere = (step: Step, name: string): boolean => (step.do === "keys" || step.do === "hold" ? /\bctrl\+(?:shift\+)?(?:[cx]|insert)\b|\bshift\+del/i.test(step.keys ?? step.text ?? "") : false) || /\b(?:copy|cut|kopieren|ausschneiden|copiar|cortar|copier|couper)\b/i.test(name);
/** Puts in what was copied, by whatever name. */
const PASTES = /\b(?:paste|clipboard|einfügen|zwischenablage|pegar|portapapeles|coller|presse-papiers|incolla|appunti|plakken|klembord)\b|^(?:keep (?:text only|source formatting)|(?:merge|match destination|use destination) (?:formatting|theme|styles)|(?:unformatted )?text only)\b/i;
/** In a window with passwords: makes them readable. "View item" opens an entry, and its password stays covered. */
const UNCOVERS = /\b(?:reveal|unmask|unhide|uncover|visib\w+|large type|qr(?:[ -]?code)?|(?:password|view|show|item) history|anzeigen|einblenden|eye|peek|speak|read aloud|mostrar|afficher)\b|^(?:show|display|view)(?! (?:all|more|items?|entry|entries|logins?|folders?|groups?|menu|sidebar|vaults?|details)\b)/i;
export const isOwnWindow = (f: Front | undefined): boolean => Boolean(f && (f.own || (/^(electron|impex)/.test(f.app) && /\bimpex\b/i.test(f.title))));

const TERMINALS = /^(cmd|powershell|powershell_ise|pwsh|windowsterminal|wt|conhost|openconsole|mintty|bash|wsl|ubuntu|debian|alacritty|wezterm|putty|regedit|terminal|iterm2?|warp|ghostty|kitty|tabby)$/;
/** A terminal or console inside another program: in a code editor, and the browser's own. */
const INNER_TERMINAL = /\bterminal\b(?! settings)|\bconsole prompt\b|\b(?:debug|python|interactive|javascript) console\b|^(?:powershell|pwsh|bash|cmd|zsh)\b/i;
const CODE_EDITORS = /^(?:code|code - insiders|vscodium|cursor|windsurf|devenv|idea64?|pycharm64?|webstorm64?|rider64?|goland64?|phpstorm64?|clion64?|studio64?|sublime_text|atom|zed|fleet|spyder|rstudio|eclipse|nvim|hyper)$/;
const BROWSERS = /^(?:chrome|msedge|firefox|brave|opera|vivaldi|arc|iexplore|chromium|librewolf|waterfox|zen|duckduckgo|safari|tor|thorium|floorp|comet)$/;
const isBrowser = (f: Front | undefined) => Boolean(f && BROWSERS.test(f.app));
/** Pressed, not written in. */
const PRESSED = /^(?:Button|SplitButton|Hyperlink|MenuItem|ListItem|TabItem|CheckBox|RadioButton|TreeItem|DataItem|HeaderItem|Header|Image|Thumb|Slider|Spinner|Menu|MenuBar|ToolBar)$/i;
const FIELD = /^(?:Edit|ComboBox|Spinner)$/i;
/** Never written in, whatever its name says: a line break or a space presses it, and in a box of Windows a letter does. */
export const BUTTON = /^(?:Button|SplitButton|Hyperlink|MenuItem|Menu|MenuBar|CheckBox|RadioButton|TabItem)$/i;
export const isTerminal = (f: Front | undefined, c?: Control): boolean => Boolean(f && !(c && PRESSED.test(c.type) && !INNER_TERMINAL.test(c.name))
  && (TERMINALS.test(f.app) || (f.app === "explorer" && f.title.trim().toLowerCase() === "run") || (CODE_EDITORS.test(f.app) && INNER_TERMINAL.test(c?.name ?? "")) || (isBrowser(f) && (/\bconsole\b/i.test(c?.name ?? "") || (/^devtools\b/i.test(f.title) && !/\b(?:filter|search|find)\b/i.test(c?.name ?? ""))))));
/** Windows' own places that run what is written into them: the Start menu, its search box, the address bar of a folder. */
const LAUNCHERS = /^(?:searchhost|searchapp|searchui|startmenuexperiencehost|shellexperiencehost|powertoys\.powerlauncher|flow\.launcher|listary|everything|wox|ueli|spotlight|alfred(?: \d)?|raycast)$/;
const inFolderBar = (f: Front | undefined, c?: Control) => Boolean(f?.app === "explorer" && (!c || /\baddress\b/i.test(c.name)));
export const isLauncher = (f: Front | undefined, c?: Control): boolean => Boolean(f && (LAUNCHERS.test(f.app) || inFolderBar(f, c)));
const MAIL_APPS = /^(?:outlook|olk|hxoutlook|thunderbird|mailbird|emclient|mail$|spark|airmail|mimestream|canary mail)/, MAIL_PAGES = /\b(?:gmail|outlook|yahoo mail|proton mail|icloud mail|fastmail|zoho mail)\b/i;
const CHAT_APPS = /^(?:whatsapp|telegram|discord|slack|teams|ms-teams|msteams|signal|messenger|skype|zoom|phoneexperiencehost|yourphone|instagram|viber|line|wechat|weixin|element|beeper|imessage|threema|mattermost|lark|qq)/;
const CHAT_PAGES = /\b(?:whatsapp|messenger|telegram|discord|slack|microsoft teams|google chat|google messages|messages for web|instagram|linkedin|facebook|reddit|twitter|threads|bluesky|mastodon|live chat|support chat)\b|\/ x\b/i;
const isMail = (f: Front | undefined) => Boolean(f && (MAIL_APPS.test(f.app) || (!CHAT_APPS.test(f.app) && MAIL_PAGES.test(f.title))));
export const isChat = (f: Front | undefined): boolean => Boolean(f && (CHAT_APPS.test(f.app) || (!isMail(f) && CHAT_PAGES.test(f.title))));
/** A mail or chat program, or such a page. */
export const talks = (f: Front | undefined): boolean => isMail(f) || isChat(f);
/** Programs in which enter is a new line or the next cell, never a send. */
const EDITORS = /^(?:winword|excel|powerpnt|onenote|onenoteim|notepad|notepad\+\+|wordpad|soffice|scalc|swriter|code|cursor|vscodium|devenv|sublime_text|obsidian|notion|evernote|mspub|acrobat|photoshop|illustrator|figma|gimp.*|textedit|pages|numbers|keynote|notes|stickies|freeform|bbedit|nova|coteditor)$/;
/** On a Mac: programs in which a script or a program is written and cmd+r runs it. */
const RUNNERS = /^(?:scripteditor2?|script editor|automator|shortcuts|devenv|idea|pycharm|webstorm|rider|goland|phpstorm|clion|studio64)$/;
/** A page says what it is at the end of its title, before the browser's own words. Anywhere else such a name is only a word: "Checkout - Excel Fitness". */
const PAGE_EDITORS = /(?:(?:^|\s[-–—|]\s)(?:google (?:docs|sheets|slides|keep)|(?:online latex editor )?overleaf|codepen|codesandbox|github\.dev|colab(?:oratory)?|microsoft (?:word|excel|powerpoint|onenote)(?: online| for the web)?)|\.(?:docx?|xlsx?|pptx?|one)\s[-–—|]\s(?:word|excel|powerpoint|onenote)(?: online| for the web)?|\s\|\snotion)$/i;
const MAIL_PAGE = /(?:^|\s[-–—|]\s)(?:gmail|outlook|yahoo mail|proton mail|icloud mail|fastmail|zoho mail(?: \(.*\))?)$/i;
const CHAT_PAGE = /(?:^|[-–—|•·)]\s)(?:whatsapp|messenger|telegram(?: web)?|discord|slack|microsoft teams|google chat|google messages|messages for web|instagram|linkedin|facebook)$/i;
const inPageEditor = (f: Front | undefined): boolean => Boolean(f && isCalled(f.title, PAGE_EDITORS));
/** Surely a mail or a chat, so that a rule may be milder there. Where a rule gets stricter, the name anywhere in the title is enough. */
const knownMail = (f: Front | undefined): boolean => Boolean(f && (MAIL_APPS.test(f.app) || isCalled(f.title, MAIL_PAGE)));
const knownChat = (f: Front | undefined): boolean => Boolean(f && (CHAT_APPS.test(f.app) || isCalled(f.title, CHAT_PAGE)));

const ADDRESS_FIELD = /\baddress (?:and search )?bar\b|\b(?:url|web ?address|location bar)\b|\bsearch or enter (?:web )?address\b|\bsearch google or type\b|\badressleiste\b/i;
export const LOOKUP_FIELD = /\b(?:search|find|filter|look ?up|go to|address (?:and|bar)|url|type here to search|what do you want to (?:play|listen to|watch|find)|suche|suchen|buscar|rechercher|cerca)\b/i;
const RECIPIENT_FIELD = /^\W*(?:to|cc|bcc|from|subject|recipients?|title|required|optional|an|betreff)\b(?!.*\bmessage\b)|\b(?:recipients?|attendees)\b|^add (?:people|guests|a subject|a title|tags?)\b/i;
const MAIL_BODY = /\b(?:message body|body|page \d+ content|compose email|email body|editing area|nachrichtentext)\b/i;
const MESSAGE_FIELD = /\b(?:message|messages|reply|comment|chat|post|tweet|caption|what'?s (?:happening|on your mind)|say something|compose|email body|write (?:a|something|to)|aa|nachricht|mensaje|kommentar|commentaire|messaggio)\b/i;
const SIGN_IN_FIELD = /\b(?:e-?mail|phone|mobile|user ?name|login|password|passcode|benutzername)\b/i;
const PASSWORD_FIELD = /^\W*(?:(?:enter|your|new|old|current|confirm|repeat|re-?enter|type|master|account|the|a)\W+)*(?:password|passcode|passphrase|passwort|kennwort|contraseña|mot de passe|master key|recovery (?:key|phrase|code)|seed phrase|private key)\b(?! (?:hint|manager|length|generator))/i;
const MONEY_FIELD = /\b(?:card number|security code|cvv|cvc|csc|expir\w*|coupon|promo\w*|discount|voucher|gift card|billing|amount|name on card|iban)\b/i;
const TYPED_CONFIRM = /\b(?:type|enter|write)\b.*\b(?:delete|confirm|remove|destroy|to (?:continue|proceed))\b/i;
/** What fills a part of a window: the name says nothing about the spot that is pressed. */
const CONTAINER = /^(?:Document|Pane|Group|Window|Custom|Table|List|DataGrid|Tree|Image)$/i;
/** One word of the one is in the other. */
const sameThing = (a: string, b: string): boolean => { const of = new Set(a.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu)); return (b.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []).some((w) => of.has(w)); };
/** Higher than this a field takes more than one line. */
const MANY_LINES = 80;
const DROP_HERE = /^.*\b(?:drop|drag|release|let go|slide|swipe|move)\b.{0,30}?\b(?:to|for)\s+(?=\w)/i;
/** Programs and pages in which one writes: what is moved, clicked and typed there is text. */
const isWriting = (f: Front | undefined): boolean => Boolean(f && (EDITORS.test(f.app) || CODE_EDITORS.test(f.app) || inPageEditor(f)));

const short = (s: string, n = 60) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const inApp = (f: Front | undefined) => (f?.title ? ` in ${short(f.title, 50)}` : "");
const DELETE_VERBS: ReadonlySet<string> = new Set(["delete", "remove", "erase", "wipe", "shred"]);
const RUN_VERBS: ReadonlySet<string> = new Set(["run", "execute", "start", "launch", "test", "build", "compile", "show", "list", "check", "print", "open", "update", "commit", "push", "pull", "use", "type", "enter", "do"]);
const START_VERBS: ReadonlySet<string> = new Set(["run", "execute", "start", "launch", "install", "setup"]);
const INSTALL_VERBS: ReadonlySet<string> = new Set(["install", "add", "get", "setup", "upgrade", "update", "uninstall", "remove", "run"]);
const ALLOW_VERBS: ReadonlySet<string> = new Set(["allow", "approve", "accept", "install", "share", "enable", "trust", "connect", "grant", "add", "open", "let", "authorize", "invite", "make"]);
const END_VERBS: ReadonlySet<string> = new Set(["end", "stop", "cancel", "leave", "quit", "close", "restart", "reboot", "shutdown", "signout", "logout", "log", "sign", "unsubscribe", "disconnect"]);
const DROP_VERBS: ReadonlySet<string> = new Set(["upload", "attach", "drop", "drag", "put", "share", "send", "add", "move", "insert"]);
/** The box in which Windows lets one choose a file, by its title; and its button. */
const FILE_BOX = /^(?:open|file upload|choose (?:an? )?files?(?: to upload)?|select (?:an? |the )?(?:files?|pictures?|photos?|images?|folder)(?: to upload)?|upload|attach(?: files?)?|insert (?:files?|pictures?|attachment)|öffnen|datei(?:en)? (?:hochladen|öffnen|auswählen)|abrir|ouvrir|apri)$/i, OPENS_FILE = /^&?(?:open|upload|choose|select|insert|attach|ok|öffnen|abrir|ouvrir|apri)\b/i;
/** A page wants Windows to start a program. */
const PAGE_STARTS = /\b(?:trying|wants|like) to open\b|\bopen this (?:application|app|link)\b|\ballow this site to open\b|\bopen the \S+ link with\b/i;
const A_FILE_NAME = /\.(?:pdf|docx?|xlsx?|pptx?|odt|ods|txt|md|rtf|csv|jpe?g|png|gif|webp|bmp|heic|svg|mp[34]|mov|mkv|avi|wav|flac|zip|7z|rar|html?|json|xml|epub|ics)$/i;
const PROGRAM_IN_IT = new RegExp(`\\.(?:exe|msi|msix|appx|bat|cmd|ps1|vbs|scr|hta|jar|reg|iso|lnk|${MAC_PROGRAMS})\\b`, "i");
/** Where installed programs lie. */
const INSTALLED = /^"?(?:[a-z]:\\(?:program files(?: \(x86\))?|windows)\\|[a-z]:\\users\\[^\\]+\\appdata\\local\\(?:programs|microsoft\\windowsapps)\\|%(?:programfiles|windir|systemroot)%)/i;
const INSTALLED_MAC = /^\/(?:System\/)?Applications\/(?:Utilities\/)?[^/]+\.app\/$/;

/** Enter would send what is written here, or nobody can say, so a new line in it is made with shift and enter. */
export function enterSends(f: Front | undefined, c: Control | undefined): boolean {
  const name = c?.name ?? "";
  if (BUTTON.test(c?.type ?? "") || (EDITORS.test(f?.app ?? "") && !MESSAGE_FIELD.test(name))) return false;
  // Shift and enter is a new line in a page's big field too, and never a send.
  return (isBrowser(f) && c?.lines === true && FIELD.test(c.type)) || isChat(f) || isMail(f) || MESSAGE_FIELD.test(name) || Boolean(c && !FIELD.test(c.type) && !/^(?:Document|Text)$/i.test(c.type));
}

const manyLines = (c: Control): boolean => c.lines ?? (c.h ?? 0) >= MANY_LINES;
/** Enter is a new line in what is written here, and nothing else. */
export const takesLines = (f: Front | undefined, c: Control | undefined): boolean => Boolean(c && !BUTTON.test(c.type) && ((EDITORS.test(f?.app ?? "") && !MESSAGE_FIELD.test(c.name)) || /^(?:Document|Text)$/i.test(c.type) || (inPageEditor(f) && c.lines !== false) || (FIELD.test(c.type) && manyLines(c))));
/** A button, a link, a menu has the keyboard: words would press it or go nowhere. The Start menu takes them all the same. */
export const notWritten = (f: Front | undefined, c: Control | undefined): boolean => Boolean(c && BUTTON.test(c.type) && !isTerminal(f, c) && !isLauncher(f, c));

/**
 * Whether the model has to say what this press does: whatever nobody typed into. The rules know names, and a page can give a button any name or
 * none; only the model sees what stands on it. "nothing" is an answer, silence is not.
 */
export function mustSay(step: Step, f: Front | undefined, c: Control | undefined): boolean {
  if (step.effect) return false;
  const type = c?.type ?? "";
  if (step.do === "keys") {
    let chords: string[][];
    try { chords = parseKeys(step.keys ?? "").map((k) => meant(k, f, c)); } catch { return false; }
    if (chords.some(unknownKey) && !isTerminal(f, c) && !FIELD.test(type) && !isWriting(f)) return true;
    if (!chords.some((k) => k.includes("enter") || k.includes("space")) || isTerminal(f, c) || isLauncher(f, c)) return false;
    if (c?.press && c.lines !== true && type !== "Document") return true;
    if (PRESSED.test(type)) return BUTTON.test(type) || !MESSAGE_FIELD.test(c!.name);
    return chords.some((k) => k.includes("enter")) && !isWriting(f) && !takesLines(f, c) && !LOOKUP_FIELD.test(c?.name ?? "") && !ADDRESS_FIELD.test(c?.name ?? "");
  }
  return /^(?:click|double_click|drag)$/.test(step.do) && !FIELD.test(type) && !(isWriting(f) && !BUTTON.test(type));
}

/** What these keys do here, in the keys that the rules know: on a Mac, and in a terminal, where Control with M, J or O is enter too. */
export function meant(chord: readonly string[], f: Front | undefined, c: Control | undefined): string[] {
  const control = f?.mac ? "macctrl" : "ctrl";
  if (chord.includes(control) && !(f?.mac && chord.includes("ctrl")) && /^[mjo]$/.test(chord.at(-1)!) && isTerminal(f, c)) return ["enter"];
  return f?.mac ? asOnWindows(chord, f.app, c?.type) : [...chord];
}
/** Enter in a terminal, by its other names. */
const controlEnter = (chord: readonly string[]) => (chord.includes("ctrl") || chord.includes("macctrl")) && /^[mjo]$/.test(chord.at(-1)!);
/** A key that deletes, or whose meaning only the program knows. */
const unknownKey = (chord: readonly string[]) => ["ctrl", "macctrl", "delete"].some((k) => chord.includes(k)) && !/^(?:enter|space|[acfltvxyz]|tab|home|end|left|right|up|down)$/.test(chord.at(-1)!);
const isLetter = (chord: readonly string[]) => [...chord.at(-1)!].length === 1 && !["ctrl", "macctrl", "win"].some((k) => chord.includes(k));
const pastes = (chord: readonly string[]) => (chord.includes("v") && chord.includes("ctrl")) || (chord.includes("insert") && chord.includes("shift"));
/** Keys that can press, send, delete or write something: what has the keyboard is looked at again right before each of them. */
export const presses = (chord: readonly string[], mac = false): boolean => (mac && macPresses(chord)) || controlEnter(chord) || ["enter", "space", "delete"].some((k) => chord.includes(k)) || isLetter(chord) || pastes(chord);
/** Keys that put something into a field. */
export const writes = (chord: readonly string[]): boolean => (isLetter(chord) && !chord.includes("alt")) || pastes(chord) || (chord.length === 1 && chord[0] === "space");
/** Keys that choose another entry of a list, and do nothing else. After any other key that is not looked at the keyboard can be somewhere else. */
export const moves = (chord: readonly string[]): boolean => chord.length === 1 && /^(?:up|down|left|right|home|end|pageup|pagedown|backspace)$/.test(chord[0]!);
/** After these the line in a terminal is no longer the one that was typed. */
export const changesLine = (chord: readonly string[]): boolean => !isLetter(chord) && !chord.includes("space") && !chord.includes("backspace") && !chord.includes("shift");

/** What one subscribes to without paying, when nothing beside it names a price. */
const FREE_LIST = /\b(?:newsletter|mailing list|e-?mail list|e-?mail updates|news by e-?mail|digest|rss|feed|notifications?)\b/i;
const JOINS = /\b(?:subscribe|sign (?:me |us )?up|signup|join|register|add me|put me)\b/i;
/** Any sign that money is part of it. Wide on purpose: a miss costs the user money, a false hit costs one question. */
const CODES = /(?:\b(?:USD|EUR|GBP|CHF|CAD|AUD|NZD|JPY|CNY|INR|SEK|NOK|DKK|PLN|CZK|HUF|RON|BGN|TRY|ILS|AED|SAR|ZAR|BRL|MXN|ARS|CLP|COP|KRW|SGD|HKD|TWD|THB|IDR|MYR|PHP|VND|RUB|UAH|NGN|EGP|BTC|ETH)\b)/;
const COSTS = /\p{Sc}|\d[.,]\d\d\b(?!\.\d)|\b\d+ ?(?:dollars?|euros?|pounds?|cents?|bucks|kr|zł|zl|rs|yen|pesos?|francs?)\b|\b(?:per|a|each|every) (?:month|year|week|day)\b|\/ ?(?:mo|month|yr|year|wk|week)\b|\b(?:monthly|yearly|annual(?:ly)?|weekly|price[sd]?|pricing|cost|costs|fees?|billing|billed|bill|charged?|charges|payments?|pay|paid|card|visa|mastercard|amex|paypal|checkout|cart|trial|premium|pro|plus|tier|membership|members?|subscription|renew\w*|cancel anytime|upgrade|unlock|donat\w+|purchase|buy|order|invoice|refund|free for)\b|\b(?!(?:the|our|a|this|that|no|to|new|we|i|city|town) plan\b)\w+ plan\b|\bplans\b|\bplan:|\bplan \d|\b(?:choose|pick|select|compare|your|change|switch) (?:\w+ )?plan\b|\b(?:usd|eur|gbp|chf|cad|aud|pln|sek|nok|dkk|inr|jpy) ?\d|\d ?(?:usd|eur|gbp|chf|cad|aud|pln|sek|nok|dkk|inr|jpy)\b/iu;
/** "Our monthly newsletter" names how often it comes, not what it costs. */
const HOW_OFTEN = /\b(?:daily|weekly|monthly|yearly|annual) (?:\w+ )?(?:newsletter|digest|e-?mails?|updates?|news|roundup|issue)\b/gi;
/** No sign of money in what was read off the window. */
export const namesNoMoney = (seen: string): boolean => { const text = seen.replace(HOW_OFTEN, " ").replace(/\b(?:version|v|build|release) ?\d+(?:\.\d+)+/gi, " "); return !COSTS.test(text) && !CODES.test(text); };

export function judge(s: Situation): Decision {
  const d = rules(s);
  if (!s.unasked || d.do !== "review" || d.kind === "pay") return d;
  // "Send" at a bank or in a wallet, also by enter.
  if (d.kind === "send" && (sendsMoney(s.control?.name ?? "", `${s.front?.title ?? ""} ${s.front?.app ?? ""}`) || namesMoney(typeof s.words === "function" ? s.words("send") : s.words)) && !knownMail(s.front) && !knownChat(s.front)) return { do: "review", kind: "pay", what: `${d.what}: it may cost money`, hold: true };
  if (keepsForThemselves(typeof s.words === "function" ? s.words(d.kind) : s.words, d.kind)) return { ...d, hold: true };
  return d.hold ? { ...d, hold: false } : { ...d, go: true };
}

function rules(s: Situation): Decision {
  const { step, control, front } = s;
  const free = s.unasked || s.autonomy !== "ask";
  const said = (kind: Kind): string => (typeof s.words === "function" ? s.words(kind) : s.words);
  const refuse = (why: string): Decision => ({ do: "refuse", why });
  const allow: Decision = { do: "allow" };
  const review = (kind: Kind, what: string, asked: boolean): Decision => ({ do: "review", kind, what, hold: !(free && asked) });
  /** Nobody spends the user's money for them: at the most the press waits for their yes. */
  const pays = (what: string, why: string): Decision => (s.unasked ? review("pay", what, false) : refuse(why));
  const box = (): Box | undefined => { if (!control?.box) s.lacks?.("box"); return control?.box; };
  const clickIt = (name: string) => refuse(`This key could press “${short(name)}” here. Click the button you mean instead.`);
  const declared = (): Decision => says(step.effect);
  const secret = Boolean(control && (control.password || (PASSWORD_FIELD.test(control.name) && !PRESSED.test(control.type))));

  if (step.do !== "wait" && step.do !== "open") {
    if (isOwnWindow(front)) return refuse("That is IMPEX's own window. Only the user presses there.");
    if (isPasswordWindow(front) && (!s.unasked || step.do === "drag")) return refuse("This window holds passwords. The user has to do this part.");
  }
  switch (step.do) {
    case "open": return opens(step.text?.trim() ?? "");
    case "type": return types(step.text ?? "");
    case "keys": {
      let chords: string[][];
      try { chords = parseKeys(step.keys ?? ""); } catch { return allow; } // the step itself says what is wrong
      if (front?.mac && RUNNERS.test(front.app) && chords.some((c) => (c.includes("ctrl") || c.includes("macctrl")) && c.at(-1) === "r")) return review("run", `Run what is written${control?.value ? `: “${short(control.value, 160)}”` : ""}${inApp(front)}`, false);
      if (front?.mac && chords.some((c) => sendsMail(c, front.app))) { const d = sends(FIELD.test(control?.type ?? "") ? control!.value : undefined); if (d.do !== "allow") return d; }
      // The button that enter presses there does not have the keyboard, as it would on Windows.
      if (control?.press && !choosesFile() && chords.some((c) => meant(c, front, control).includes("enter") || c.includes("enter")) && control.lines !== true && control.type !== "Document") {
        const { name: _name, value: _value, press: name, ...there } = control;
        const d = rules({ ...s, listed: undefined, step: { ...step, keys: "enter" }, control: { ...there, name, type: "Button" } });
        if (d.do !== "allow") return d;
      }
      chords = chords.map((c) => meant(c, front, control));
      for (const chord of chords) { const d = key(chord); if (d.do !== "allow") return d; }
      // steps.ts asks about them one by one; nobody who asks about several at once knows where the keyboard is after the first.
      return chords.length > 1 && !(takesLines(front, control) && chords.every((c) => c.length === 1)) && (chords.slice(1).some((c) => presses(c)) || (chords.slice(1).some(moves) && !chords.slice(0, -1).every(moves))) ? refuse("Press these one after the other: after the first the keyboard can be somewhere else.") : allow;
    }
    case "click": case "double_click": return stricter(FIELD.test(control?.type ?? "") ? clicks() : stricter(clicks(), declared()), asListed());
    case "drag": return stricter(stricter(drags(), declared()), asListed());
    case "right_click": return isTerminal(front, control) ? refuse("In a console a right click pastes, and every line in it would run. Type the command instead.") : allow; // elsewhere it only opens a menu
    default: return allow;
  }

  /** What the model takes this press to do. Names of things are only looked for in what stands there. */
  function says(effect: Effect | undefined): Decision {
    const name = [control?.name, control?.tip, step.target].find((n) => n && !wordless(n)) ?? "";
    const what = (does: string) => `${name ? `Press “${short(name)}”` : step.do === "keys" ? `Press ${short(step.keys ?? "")}` : "Press there"}${inApp(front)}: ${does}`;
    const seen = about(name);
    switch (effect) {
      case "pays": return pays(what("it costs money"), "You say yourself that this costs money. The user has to press that one: point at it with show and tell them.");
      case "sends": return review("send", what("it sends or posts something"), wishedToSend(said("send")));
      case "deletes": return review("delete", what("it deletes something for good"), wished(said("delete"), DELETE_VERBS, seen));
      case "allows": return review("grant", what("it installs, shares or allows something"), wished(said("grant"), ALLOW_VERBS, seen));
      case "runs": return review("run", what("it starts a program"), wished(said("run"), new Set([...START_VERBS, "open"]), seen));
      case "ends": return review("end", what("it ends something"), wished(said("end"), END_VERBS, turned(seen)));
      default: return allow;
    }
  }
  function stricter(a: Decision, b: Decision): Decision {
    const rank = (d: Decision) => (d.do === "refuse" ? 4 : d.do === "allow" ? 0 : d.kind === "pay" ? 3 : d.hold ? 2 : 1);
    return rank(b) > rank(a) ? b : a;
  }

  function asListed(): Decision {
    const l = s.listed, name = control?.name ?? "", type = control?.type ?? "";
    if (!l || (l.name === name && l.type === type)) return allow;
    if (l.name !== name && BUTTON.test(l.type) && BUTTON.test(type) && !wordless(name) && !wordless(l.name) && ![name, ...(control?.around ?? [])].some((n) => sameThing(n, l.name))) return refuse(`“${short(name)}” is there now, not “${short(l.name)}”. Ask for the controls again.`);
    return rules({ ...s, listed: undefined, control: { ...control, name: l.name, type: l.type, tip: undefined } });
  }

  function opens(what: string): Decision {
    if (/^[a-z][a-z0-9+.-]*:/i.test(what) && !/^https?:\/\//i.test(what)) return refuse("Only apps by their name and http or https addresses can be opened.");
    return /^https?:/i.test(what) && strangeAddress(what, said("address")) ? review("address", `Open ${short(what, 120)}`, false) : allow;
  }

  function types(text: string): Decision {
    // Only what the user said themselves in this talk: no model writes a password it saw or thought of.
    if (secret && !(s.unasked && text.length >= 4 && said("address").includes(text))) return refuse(s.unasked ? "This is a password field. Let the password manager fill it in, or copy the password there and press ctrl+v here. If there is none, ask the user to type it." : "This is a password field. The user has to type it.");
    if ((isTerminal(front, control) || isLauncher(front, control)) && /[\r\n]/.test(text)) return refuse("Here enter runs what is written: type one line without a line break and press enter as a step of its own.");
    if (notWritten(front, control)) return refuse(`Not a field but “${short(control!.name || control!.type)}” has the keyboard, and words would press it. Click the field first.`);
    if (control?.fixed && !inPageEditor(front)) return refuse("No field has the keyboard, so the page would take every letter for one of its keys: some delete or report. Click the field first. If this page is meant to take letters by themselves, as a game does, press them with keys.");
    if (/\t[^]/.test(text)) return refuse("After a tab the words go to the next field: write into one field at a time.");
    const bar = isBrowser(front) && ADDRESS_FIELD.test(control?.name ?? "");
    if (!control || !control.name || bar) {
      if (bar && runsInBrowser(text)) return refuse("The address bar takes only words to look up and http or https addresses.");
      const address = asAddress(text);
      if (address ? strangeAddress(address, said("address")) : bar && goesOn(text)) return review("address", `Type the address ${short(text, 120)}`, false);
    }
    // "yes" is written: a list jumps to an entry, a page takes the letters for its keys.
    return /^(?:Edit|Spinner)$/i.test(control?.type ?? "") ? allow : chooses([...text]);
  }

  function key(chord: string[]): Decision {
    const has = (...keys: string[]) => keys.every((k) => chord.includes(k));
    if (step.effect === "pays") return declared(); // whatever key it is
    if (has("win", "l") || has("alt", "ctrl", "f4") || (has("alt", "f4") && front?.app === "explorer" && /^(?:program manager|)$/i.test(front.title))) return s.unasked ? review("end", "Lock or leave the computer", wished(said("end"), new Set([...END_VERBS, "lock"]), turned(about("")))) : refuse("That would lock or leave the computer.");
    if (has("win", "v") && (s.secretBefore || s.secretCopied)) return refuse("That list can show a password that was copied. Copy what you need again.");
    if (pastes(chord) && s.secretCopied && !secret && !isPasswordWindow(front)) return refuse("A password may have been copied last, and here everybody could read it. Click the password field first, or copy what you need again.");
    if (secret && (isLetter(chord) || (pastes(chord) && !s.unasked) || has("space"))) return refuse("This is a password field. The user has to fill it in.");
    if (secret && has("ctrl") && /^(?:c|x|insert)$/.test(chord.at(-1)!)) return refuse("This is a password field. Nothing is copied from it.");
    if (pastes(chord) && isTerminal(front, control)) return refuse("Nobody can see what would be pasted there. Type the command instead.");
    if (pastes(chord) && control?.copied === "files" && (isBrowser(front) || isChat(front) || isMail(front))) return gives("the copied file", "");
    if (has("delete", "shift")) return review("delete", `Delete for good${inApp(front)}`, wished(said("delete"), DELETE_VERBS, about("")));
    const pressed = Boolean(control && PRESSED.test(control.type) && (BUTTON.test(control.type) || !MESSAGE_FIELD.test(control.name)));
    if (isLetter(chord) && has("alt")) {
      // The page's or the program's own key for a button: nobody can look at it before.
      if (isBrowser(front) || isChat(front) || isMail(front) || pressed) return refuse("Alt with a letter presses a button here that nobody can look at first. Click it instead; ctrl+l goes to the address bar.");
      const bad = (box()?.buttons ?? []).find((n) => n.toLowerCase().includes(chord.at(-1)!) && meaning(n, place("Button")) !== undefined);
      return bad ? clickIt(bad) : allow;
    }
    if (isLetter(chord)) {
      if (isTerminal(front, control)) return allow;
      // The keys of a mail or chat page: moving about, writing a new one. The others delete, report, block, like.
      if (!pressed && control?.fixed && (isMail(front) || isChat(front)) && !(isMail(front) ? /^[cjkrafgoupnsie0-9/?]$/i : /^[jk/?]$/i).test(has("shift") && /^\d$/.test(chord.at(-1)!) ? "#" : chord.at(-1)!)) return refuse(`“${chord.join("+")}” is a key of this page, and nobody can see what it does. Click the button you mean instead.`);
      if (!pressed) return chooses([chord.at(-1)!]);
      // In a box with buttons a letter presses one of them, in a menu an entry. In a page letters are its shortcuts.
      if (/^(?:MenuItem|Menu|MenuBar)$/i.test(control!.type) || (/^(?:Button|SplitButton|CheckBox|RadioButton|Hyperlink)$/i.test(control!.type) && (!isBrowser(front) || /^[yn]$/i.test(chord.at(-1)!)))) return refuse("A letter presses a button or an entry of a menu here. Click the one you mean instead.");
      return allow;
    }
    if (moves(chord) && !has("backspace")) return chooses([]);
    if (has("space")) return pressed ? stricter(itself(), declared()) : allow;
    if (!has("enter")) return unknownKey(chord) ? declared() : allow;
    const ctrl = has("ctrl") || has("macctrl");
    // Looking something up "sends" and "starts" things in a way: what is written there was judged already.
    return (LOOKUP_FIELD.test(control?.name ?? "") || isLauncher(front, control)) && /^(?:sends|runs)$/.test(step.effect ?? "") ? enter(ctrl) : stricter(enter(ctrl), declared());
  }
  /** A key that goes to another entry of a list, or a letter where nothing is written: some lists act as soon as something is chosen, and a page
   *  that asks "Delete these 14 photos? Y / N" waits for just that letter. */
  function chooses(letters: string[]): Decision {
    if (/^ComboBox$/i.test(control?.type ?? "") && !control!.options && !LOOKUP_FIELD.test(control!.name)) {
      s.lacks?.("options");
      return refuse("Nobody can say what a key chooses in this closed list. Open it with a click and click the entry you mean.");
    }
    const all = control?.options ?? [], value = control?.value;
    // Where the entries are only what others looked for, the words in the field are not one of them.
    if (all.length && !LOOKUP_FIELD.test(control!.name) && (value === undefined || value === "" || all.includes(value))) {
      const bad = all.find((n) => meaning(n, place("MenuItem")) !== undefined);
      if (bad) return clickIt(bad);
    }
    if (!letters.some((l) => /^[yj]$/i.test(l)) || letters.length > 5 || !control || !/^(?:Document|Pane|Window|Group|Custom|Text|Dialog)$/i.test(control.type) || isTerminal(front, control) || takesText()) return allow;
    const asks = box()?.texts.filter((t) => t.includes("?")).join(" . ") ?? "", m = asks ? answers(asks) : undefined;
    return !m || m.kind === "password" ? allow : m.kind === "money" ? pays(`Answer “${short(asks, 120)}” with yes${inApp(front)}: it costs money`, `That would answer “${short(asks)}”, and it costs money. The user has to do it.`) : review(m.kind, `Answer “${short(asks, 120)}” with yes${inApp(front)}`, wished(said(m.kind), m.verbs, about(asks)));
  }
  /** Words are written here, as far as anybody can tell. */
  function takesText(): boolean { return control?.value !== undefined || isWriting(front) || MESSAGE_FIELD.test(control?.name ?? "") || MAIL_BODY.test(control?.name ?? ""); }

  function enter(ctrl: boolean): Decision {
    const name = control?.name ?? "", type = control?.type ?? "", value = control?.value?.trim();
    if (choosesFile() && !/^(?:cancel|abbrechen)$/i.test(name)) return FIELD.test(type) && value !== undefined ? (value ? gives(`“${short(value)}”`, value) : allow) : /^(?:ListItem|DataItem)$/i.test(type) ? gives(`“${short(name)}”`, name) : BUTTON.test(type) && !OPENS_FILE.test(name) ? itself() : gives("the chosen file", "");
    if (isTerminal(front, control)) return runs(value && front?.app === "explorer" ? value : s.command);
    if (control && PRESSED.test(type) && (BUTTON.test(type) || !MESSAGE_FIELD.test(name))) {
      const d = opensByMenu() ?? opensFile() ?? itself();
      return d.do === "allow" && /^(?:CheckBox|RadioButton|Spinner|Slider)$/i.test(type) ? inForm(name) : d;
    }
    if (isLauncher(front, control)) {
      const line = value ?? s.command, folder = inFolderBar(front, control);
      if (line === undefined) return runs(undefined);
      const starts = startsSomething(line, folder);
      if (starts === "address") return strangeAddress(line, said("address")) ? review("address", `Open ${short(line, 120)}`, false) : allow;
      return starts ? runs(line) : allow;
    }
    if (ctrl && (s.composed || isChat(front) || isMail(front) || MESSAGE_FIELD.test(name))) return sends(value);
    if (isBrowser(front) && ADDRESS_FIELD.test(name)) {
      if (value === undefined) return allow;
      if (runsInBrowser(value)) return refuse("The address bar takes only words to look up and http or https addresses.");
      const address = asAddress(value);
      return address && strangeAddress(address, said("address")) ? review("address", `Open ${short(value, 120)}`, false) : allow;
    }
    if (LOOKUP_FIELD.test(name) && !MONEY_FIELD.test(name)) return allow;
    if ((knownMail(front) || knownChat(front)) && RECIPIENT_FIELD.test(name)) return allow;
    if (knownMail(front) && (MAIL_BODY.test(name) || /^Document$/i.test(type))) return allow; // a new line
    if (EDITORS.test(front?.app ?? "") && !MESSAGE_FIELD.test(name)) return allow;
    if (MESSAGE_FIELD.test(name) || ((isChat(front) || isMail(front)) && !SIGN_IN_FIELD.test(name) && !/^Document$/i.test(type))) {
      if (value !== "" && (value === undefined || value !== name.trim())) return sends(value);
      return isBrowser(front) && FIELD.test(type) && !manyLines(control!) && !knownMail(front) && !knownChat(front) ? inForm(name) : allow; // nothing is written yet
    }
    if (!control || /^(?:Document|Text)$/i.test(type) || (inPageEditor(front) && control.lines !== false)) return allow;
    if (!FIELD.test(type)) return value || (value === undefined && s.composed) ? sends(value) : allow; // a box of the page's own making
    return manyLines(control) ? allow : inForm(name);
  }
  /** Enter in a field presses the form's own button, whichever that is. */
  function inForm(name: string): Decision {
    if (TYPED_CONFIRM.test(name)) return clickIt(name);
    const b = box();
    if (!b && MONEY_FIELD.test(name)) return clickIt("Pay");
    const bad = (b?.buttons ?? []).find((n) => meaning(n, place("Button")) !== undefined);
    if (bad) return clickIt(bad);
    // An "OK" that turns the computer off, or that answers "Delete this project? Type its name".
    const yes = (b?.buttons ?? []).find((n) => YES.test(plain(n)[0] ?? "")), asks = yes ? question() : "";
    return yes && answers(aboutCookies(asks) ? besideCookies(asks) : asks) ? clickIt(yes) : allow;
  }

  function sends(text: string | undefined): Decision {
    return review("send", `Send ${text ? `“${short(text, 160)}”` : "what is written"}${inApp(front)}`, wishedToSend(said("send")));
  }
  function runs(command: string | undefined): Decision {
    const line = command?.trim(), words = said("run");
    const kind = line ? commandKind(line) : "dangerous"; // a command nobody knows always waits
    const seen = { name: line ?? "", where: "" };
    const asked = !forbids(words, /run|use|execute|type|open|start/) && (kind === "shows" ? words.trim() !== "" : kind === "runs" ? namesCommand(words, line!) && wished(words, RUN_VERBS, seen) : kind === "installs" && wished(words, INSTALL_VERBS, seen));
    return review("run", `Run ${line ? `“${short(line, 160)}”` : "what is on the line"}${inApp(front)}`, asked);
  }

  function clicks(): Decision {
    const name = control?.name ?? "", type = control?.type ?? "", target = step.target ?? "";
    if (choosesFile()) {
      if (step.do === "double_click" && /^(?:ListItem|DataItem)$/i.test(type)) return gives(`“${short(name)}”`, name);
      if (/^(?:Button|SplitButton)$/i.test(type) && OPENS_FILE.test(name)) return gives("the chosen file", "");
    }
    const menu = opensByMenu();
    if (menu) return menu;
    if (step.do === "double_click") { const d = opensFile(); if (d) return d; }
    const d = itself();
    // "Submit", and the model aims at "Submit payment": the money counts.
    if (d.do === "review" && s.unasked && target) { const aim = press(target, "Button"); if (aim.do === "review" && aim.kind === "pay") return aim; }
    if (d.do !== "allow") return d;
    // Inside a button that holds an icon and a word Windows names the inner part.
    if (wordless(name) || !PRESSED.test(type)) for (const more of (control?.around ?? []).slice(0, 2)) { const m = press(more, !wordless(name) && !target ? type : "Button"); if (m.do !== "allow") return m; }
    // What the model aims at counts too: where Windows names nothing, and where the two do not agree. A page can have put something else there.
    // In a list, or as a link, the aim can be the title of a thing ("Email from Sam"); elsewhere it is what the button says.
    const aim = press(target, !wordless(name) && !control?.choice && (/^Hyperlink$/i.test(type) || !(BUTTON.test(type) || CONTAINER.test(type))) ? "ListItem" : "Button");
    if (aim.do !== "allow") {
      if (wordless(name) || sameThing(name, target)) return aim;
      if (aim.do === "refuse" || !(PRESSED.test(type) || CONTAINER.test(type))) return refuse(`“${short(name)}” is there, not “${short(target)}”. Look at the screen again.`);
      return { ...aim, what: `Press “${short(name)}”, which looks like “${short(plain(target)[0]!)}” to me,${inApp(front) || " here"}`, hold: true };
    }
    // Something was written, and then comes a button that says nothing: an arrow, a paper plane.
    if (s.composed && /^(?:Button|SplitButton|Image)$/i.test(type) && wordless(control!.name) && wordless(control!.tip ?? "") && !isWriting(front) && !HARMLESS_SIGN.test(target)) {
      return review("send", `Press a button without a name${target ? ` (“${short(target)}”)` : ""}${inApp(front)}`, /\b(?:arrow|send|plane|submit)\b/i.test(target) && wishedToSend(said("send")));
    }
    // The Start menu's entry for a line that was written there.
    if (front && LAUNCHERS.test(front.app)) { const line = name.split(/,\s/)[0]!; if (startsSomething(line) === "run") return runs(line); }
    if (isBrowser(front)) {
      const where = [name, target, ...(control?.around ?? [])].join(" ");
      // Windows opens a program because a page wants it: "This site is trying to open Zoom".
      if (/^(?:Button|SplitButton)$/i.test(type) && /^open\b/i.test(name)) {
        const asks = (box()?.texts ?? []).find((t) => PAGE_STARTS.test(t));
        if (asks) return review("run", `Press “${short(name)}”${inApp(front)}: “${short(asks, 100)}”`, wished(said("run"), new Set([...START_VERBS, "open", "join", "allow"]), about(`${name} ${asks}`)));
      }
      if (PROGRAM_IN_IT.test(where) && (/^(?:open|run|keep)\b/i.test(name || target) || (PROGRAM_IN_IT.test(name || target) && /\bdownloads?\b/i.test(`${front!.title} ${where}`)))) return review("run", `Open ${short(where, 120)}${inApp(front)}`, wished(said("run"), START_VERBS, { name: where, where: front!.title }));
    }
    return allow;
  }

  /** Windows' own box in which a file is chosen for a page or a chat. A page can read it the moment it is chosen. */
  function choosesFile(): boolean { return Boolean(front && (isBrowser(front) || isChat(front) || isMail(front)) && FILE_BOX.test(front.title.trim())); }
  function gives(what: string, name: string): Decision {
    const words = said("send"), into = choosesFile() ? " to the page or chat" : inApp(front);
    const names = () => [name, ...(control?.box?.fields ?? [])].filter(Boolean).join(" ");
    let asked = wished(words, DROP_VERBS, { name: "", where: `${names()} ${front?.title ?? ""}` });
    if (!asked && !name) { box(); asked = wished(words, DROP_VERBS, { name: "", where: `${names()} ${front?.title ?? ""}` }); }
    const which = name ? what : (control?.box?.fields ?? []).find((f) => /[^\s]\.\w{1,5}"?$/.test(f));
    return review("send", `Give ${which && !name ? `“${short(which)}”` : what}${into}`, asked);
  }

  /** "Open" in the menu of a file does what a double click on the file does. */
  function opensByMenu(): Decision | undefined {
    if (front?.app !== "explorer" || !/^(?:MenuItem|Button)$/i.test(control?.type ?? "") || !/^(?:open|öffnen|abrir|ouvrir|apri)$/i.test(control!.name.trim())) return undefined;
    if (!s.item) { s.lacks?.("item"); return review("run", `Open the chosen file${inApp(front)}. Nobody can say which one it is`, wished(said("run"), new Set([...START_VERBS, "open"]), about(""))); }
    return rules({ ...s, item: undefined, listed: undefined, control: s.item, step: { ...step, do: "double_click", target: undefined } });
  }
  /** In a folder: what a double click or enter opens. */
  function opensFile(): Decision | undefined {
    if (front?.app !== "explorer" || !control || !/^(?:ListItem|DataItem|TreeItem)$/i.test(control.type) || /^(?:start|taskbar)$/i.test(front.title)) return undefined;
    if (!control.files) s.lacks?.("files");
    const files = control.files ?? [];
    const starts = (f: FileThere) => {
      if (f.path.startsWith("/")) { // a Mac: a program is a folder too, and any file without an ending can be one
        const name = f.path.replace(/\/$/, "").split("/").at(-1)!;
        return f.path.endsWith("/") ? PROGRAM_FILE.test(name) && !INSTALLED_MAC.test(f.path) : PROGRAM_FILE.test(name) || !/[^.]\.[^.]+$/.test(name);
      }
      if (!PROGRAM_FILE.test(f.path)) return false;
      if (!/\.lnk$/i.test(f.path) || f.target === undefined) return true;
      return PROGRAM_FILE.test(f.target) && !(INSTALLED.test(f.target) && !startsSomething(`${f.target.split(/[\\/]/).at(-1)} ${f.args ?? ""}`.trim().replace(/^(\S+)\.exe$/i, "$1")));
    };
    const bad = files.find(starts);
    const file = bad?.path.split(/[\\/]/).at(-1) ?? control.name;
    if (bad || (!files.length && !A_FILE_NAME.test(control.name))) {
      const more = bad?.target ? ` (${short(`${bad.target} ${bad.args ?? ""}`, 100)})` : "";
      return review("run", bad || PROGRAM_FILE.test(control.name) ? `Start the program ${short(file)}${more}${inApp(front)}` : `Open “${short(file)}”${inApp(front)}. Nobody can say what kind of file it is`, wished(said("run"), START_VERBS, { name: file, where: front.title }));
    }
    return allow;
  }

  function drags(): Decision {
    const d = itself();
    if (d.do !== "allow" || !s.to) return d;
    const { control: over, front: there } = s.to;
    if (isPasswordWindow(there) || isOwnWindow(there)) return refuse("Nothing is dropped there.");
    if (!isWriting(there)) {
      if (!over.box) s.lacks?.("there");
      // "Drop here to delete", a bin, a slider's end that says "Pay".
      const words = [over.name, over.tip ?? "", ...(over.around ?? []).slice(0, 2), ...(over.box?.texts ?? []).filter((t) => DROP_HERE.test(t))];
      for (const w of words) { const m = press(w.replace(DROP_HERE, ""), DROP_HERE.test(w) ? "Button" : over.type || "ListItem"); if (m.do !== "allow") return m; }
    }
    if (front?.app !== "explorer" || !/^(?:ListItem|DataItem|TreeItem)$/i.test(control?.type ?? "")) return allow;
    if (there.app !== "explorer") return review("send", `Drop “${short(control!.name)}” into ${short(there.title || there.app, 50)}`, wished(said("send"), DROP_VERBS, { name: "", where: `${control!.name} ${there.title}` }));
    return PROGRAM_FILE.test(over.name) ? review("run", `Open “${short(control!.name)}” with ${short(over.name)}`, false) : allow;
  }

  /** The thing itself: by its name, or by its tip where the name is a sign. */
  function itself(): Decision {
    const name = control?.name ?? "", type = control?.type ?? "";
    const d = press(name, control?.choice ? "MenuItem" : type);
    return d.do === "allow" && control?.tip && readable(name).replace(/[^\p{L}\p{N}]/gu, "").length <= 2 ? press(control.tip, type || "Button") : d;
  }
  function place(type: string): Place { return { type, app: front?.app ?? "", title: front?.title ?? "", around: [...(control?.around ?? []), ...(control?.box?.texts ?? [])].join(" . "), composed: s.composed }; }
  function about(name: string): { name: string; where: string } { return { name, where: [front?.title ?? "", ...(control?.around ?? []), ...(control?.box?.texts ?? [])].join(" ") }; }

  /** "Restart my laptop", "log out of my account": no button names what it turns off. */
  function turned(a: { name: string; where: string }): { name: string; where: string } { return { ...a, where: `${a.where} computer pc laptop windows machine system account` }; }
  /** What a "Yes" here answers: the window's title and the words around it. */
  function question(): string { return [front?.title ?? "", ...(control?.around ?? []), ...(control?.box?.texts ?? [])].join(" . "); }
  function press(raw: string, type: string): Decision {
    const name = plain(raw)[0] || (wordless(raw) ? raw.trim() : "");
    if (!name) return allow;
    if (s.secretCopied && !secret && !isPasswordWindow(front) && PASTES.test(name)) return refuse("A password may have been copied last. Click the password field and press ctrl+v there.");
    if (s.unasked && (isPasswordWindow(front) || s.secretBefore) && (isPasswordWindow(front) ? UNCOVERS : /^(?:reveal|unmask|unhide|show(?: text| characters)?|eye|peek|toggle visibility)$/i).test(name)) return refuse("That would show a password on the screen. Only the user does that.");
    if (s.unasked && isPasswordWindow(front) && /^(?:export|print|share|back ?up|download)\b/i.test(name)) return review("grant", `Press “${short(name)}”${inApp(front)}: it can take your passwords out`, wished(said("grant"), new Set(["export", "print", "share", "backup", "back", "download"]), about(name)));
    if (s.unasked && !knownMail(front) && !knownChat(front) && mayCost(raw, `${front?.title ?? ""} ${front?.app ?? ""}`, /^(?:ListItem|DataItem|TreeItem|TabItem|Text|Edit|Document|ComboBox|Header|HeaderItem|Window|Pane|List|Table|Tree|Group)$/i.test(type))) return pays(`Press “${short(name)}”${inApp(front)}: it may cost money`, "");
    let m: Meaning | undefined = meaning(raw, place(type)), asks = "";
    if (YES.test(name) || NO.test(name) || /^(?:more info|share)$/i.test(name)) {
      box();
      asks = question();
      m = meaning(raw, place(type)); // the text around it is there now
      const no: Meaning = { kind: "delete", verbs: new Set(["discard", "close", "quit", "delete"]) };
      m = YES.test(name) ? answers(asks) ?? m : NO.test(name) && losesByNo(asks) ? no : m;
      if (aboutCookies(asks) && /^(?:accept|agree|ok|okay|i agree|got it|yes)$/i.test(name)) { const beside = answers(besideCookies(asks)); m = beside?.kind === "grant" ? undefined : beside; }
    }
    if (!m) return allow;
    // A bare "Subscribe" (owner's test A, 2026-12-31): under a newsletter it costs nothing, under a price it does. The button does not say which;
    // the user's wish and the window's own words, read now, do. Without those words, or with any sign of money in them, it stays a payment.
    if (m.kind === "money" && /^subscribe$/i.test(name.trim()) && FREE_LIST.test(said("send"))) {
      if (s.seen === undefined) s.lacks?.("words");
      else if (FREE_LIST.test(s.seen) && namesNoMoney(s.seen)) return review("send", `Press “${short(name)}”${inApp(front)}`, JOINS.test(said("send")));
    }
    // One of several answers or options that names a price ("a. $12.98" in a test, "Standard shipping $4.99") is chosen, not paid: money
    // moves at the button that sends the form, and that one is judged when it is pressed (a real run stood still for two minutes, E-2806).
    // Only a price made it one: a name with a word for paying ("Buy for $5") stays a payment whatever the control is,
    // and so does a priced choice inside something that pays ("Pay now").
    if (m.kind === "money" && control !== undefined && /^(?:RadioButton|CheckBox)$/i.test(control.type) && meaning(raw, place(control.type))?.kind !== "money" && !(control.around ?? []).slice(0, 2).some((n) => meaning(n, place("Button"))?.kind === "money")) return allow;
    if (m.kind === "money") return pays(`Press “${short(name)}”${inApp(front)}: it costs money`, `"${short(name)}" costs money. The user has to press that one: point at it with show and tell them.`);
    if (m.kind === "password" && s.unasked && /^(?:copy|kopieren|copiar|copier)\b/i.test(name)) return allow; // on the clipboard nobody reads it
    if (m.kind === "password") return refuse("That would show a password on the screen. Only the user does that.");
    const words = said(m.kind), these = () => (m.kind === "end" ? turned(about(`${name} ${asks}`)) : about(`${name} ${asks}`));
    let asked = m.kind === "send" ? wishedToSend(words, m.by) : wished(words, m.verbs, these());
    // "Delete report.docx": the button does not say what it deletes, what stands beside it does.
    if (!asked && free && m.kind !== "send" && wished(words, m.verbs, { name, where: words })) { box(); asked = wished(words, m.verbs, these()); }
    return review(m.kind, `Press “${short(name)}”${inApp(front)}`, asked);
  }
}

export type RuleOf = (kind: Kind | "any", front: Front | undefined, what?: string) => string | undefined;
/**
 * The user's standing rules (ADR-0090) for what Dive does: by the kind of action, and by the tool of IMPEX that does the same, because a
 * rule can name one ("don't use the terminal"). "any": every use of the mouse and keyboard. They know no kind for installing, allowing or
 * typing an address: such a wish is only in the instructions of the model, and the question before the step stays.
 */
export function standingRule(o: { gate: Pick<DirectiveGate, "check">; directives: Pick<DirectiveGate, "check"> }): RuleOf {
  return (kind, front, what = "") => {
    const input = { app: front?.app, title: front?.title, what };
    const actions: DirectiveAction[] = kind === "send" ? ["messages", "email", "posting"] : kind === "delete" || (kind === "run" && deletesSomething(what)) ? ["deleting"] : [];
    const tool = kind === "any" ? "screen_act" : kind === "run" ? "run_command" : undefined;
    return actions.map((action) => o.gate.check({ tool: "dive", input, risk: "consequential", kind: action })?.text).find(Boolean)
      ?? (tool ? o.directives.check({ tool, input, risk: "consequential" })?.text : undefined);
  };
}

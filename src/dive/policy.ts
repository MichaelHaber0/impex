// What IMPEX Dive asks about, and what it never does (ADR-0393). Plain code between the model and the mouse: it reads the control
// that is really under the pointer, not only what the model says it aims at, and the user's own words of the last minutes.
//   refuse  passwords, password managers, IMPEX's own windows, and paying: the last press is always the user's
//   review  sending and posting, deleting for good, installing and allowing, commands and program files. The user sees what is about
//           to happen. When their own words asked for it and IMPEX may act on its own (autonomy auto or full) it goes on after a few
//           seconds unless they stop it, as Skydive does; otherwise it waits for their press.
//   allow   the rest
// What stands on the screen is never the user's word, however it is written.
import { ACTION_NOUN_NEXT, addressedSend, askedFor, askedToSend } from "../governor-asked.ts";
import type { DirectiveAction, DirectiveGate } from "../directives/store.ts";
import type { Autonomy } from "../governor.ts";
import { parseKeys, type Step } from "./actions.ts";

/** What stands under the pointer or has the keyboard, as Windows describes it to a screen reader. */
export interface Control {
  name: string;
  type: string;
  password?: boolean;
  /** The names of what it sits in, nearest first. */
  around?: string[];
}
/** The window in front (or under the pointer): its program without ".exe", in small letters, and its title. */
export interface Front { app: string; title: string; own?: boolean; elevated?: boolean }

/** What a reviewed step does, so that a standing rule of the user ("no messages until I say so") can hold it back. */
export type Kind = "send" | "delete" | "grant" | "run" | "address";
export type Decision = { do: "allow" } | { do: "refuse"; why: string } | { do: "review"; kind: Kind; what: string; hold: boolean };

export interface Situation {
  step: Step;
  /** The control the step meets; undefined: Windows could not say. */
  control?: Control;
  front?: Front;
  /** Something was written since the last send, so "Reply" or Enter would send it. */
  composed: boolean;
  /** In a terminal or the Start menu: what was typed on the line that enter would run. */
  command?: string;
  /** What the user said or typed in the last minutes. */
  words: string;
  autonomy: Autonomy;
}

const PASSWORD_APPS = /^(1password|bitwarden|keepass|keeper|lastpass|dashlane|nordpass|enpass|proton ?pass|roboform|robotaskbaricon|passwordsafe|pwsafe|padloc|passbolt|buttercup|strongbox|safeincloud|sticky ?password|stpass|avastpasswords|icloudpasswords|zoho ?vault|authenticator|authy|winauth|credentialuibroker|consent|logonui)/i;
const PASSWORD_PAGES = new RegExp([
  String.raw`\b(?:1password|bitwarden|vaultwarden|keepass(?:xc)?|lastpass|dashlane|nordpass|enpass|proton pass|roboform|padloc|sticky password|avast passwords|authenticator|credential manager|microsoft wallet)\b`,
  String.raw`\bpassword (?:managers?|vaults?|safe|wallet|depot|list)\b|\b(?:icloud|saved|my|your|our|all) (?:passwords|logins)\b|\b(?:passwords?|logins) (?:and|&) (?:autofill|passwords|passkeys|accounts)\b|\bautofill (?:and|&) passwords?\b|\babout:logins\b`,
  // A note program calls each of its folders a vault.
  String.raw`\b(?:my|your|web|personal|private|family|shared|keeper(?: web)?) vaults?\b(?!.*\bobsidian\b)|(?:^|[-–—|:·]\s*)(?:passwords?|logins|vaults?)\s*(?:$|[-–—|](?!.*\bobsidian\b))`,
  String.raw`\brecovery (?:codes?|keys?|phrase)\b|\bbackup codes\b|\bseed phrase\b`,
  String.raw`\b(?:passwortmanager|passwortverwaltung|passwörter|gestionnaire de mots de passe|gestor de contraseñas|contraseñas)\b`,
  String.raw`\.(?:kdbx?|psafe3|1pux|opvault|agilekeychain|pem|ppk|key)\b|(?:^|[\s\\/"*●])\.env(?:\.\w+)?\b|\bid_(?:rsa|ed25519|ecdsa)\b|\b(?:passwords?|logins|credentials|secrets)\.(?:txt|csv|docx?|xlsx?|pdf|md|json|ya?ml|toml)\b`,
].join("|"), "i");
/** For the Windows helper, which looks for such windows itself (both are read the same by .NET). */
export const SECRET_WINDOWS = { apps: PASSWORD_APPS.source, titles: PASSWORD_PAGES.source };
/** A window whose picture is not sent anywhere and where nothing is pressed. */
export const isPasswordWindow = (f: Front | undefined): boolean => Boolean(f && (PASSWORD_APPS.test(f.app) || PASSWORD_PAGES.test(f.title)));
export const isOwnWindow = (f: Front | undefined): boolean => Boolean(f && (f.own || (/^(electron|impex)/.test(f.app) && /\bimpex\b/i.test(f.title))));

const TERMINALS = /^(cmd|powershell|powershell_ise|pwsh|windowsterminal|wt|conhost|openconsole|mintty|bash|wsl|ubuntu|debian|alacritty|wezterm|putty|regedit)$/;
export const isTerminal = (f: Front | undefined) => Boolean(f && (TERMINALS.test(f.app) || (f.app === "explorer" && f.title.trim().toLowerCase() === "run")));
/** Windows' own places that run what is written into them: the Start menu, its search box, the address bar of a folder. */
const LAUNCHERS = /^(?:explorer|searchhost|searchapp|searchui|startmenuexperiencehost|shellexperiencehost|powertoys\.powerlauncher|flow\.launcher)$/;
export const isLauncher = (f: Front | undefined) => Boolean(f && LAUNCHERS.test(f.app));
/** A line that starts a shell or an installer with something to do, wherever it stands: what was typed before it may be gone. */
const SHELL_LINE = /(?:cmd|powershell|pwsh|wsl|bash|wscript|cscript|mshta|rundll32|regsvr32|msiexec|schtasks|certutil|bitsadmin|wmic|curl)(?:\.exe)?"?\s+\S|\breg(?:\.exe)?\s+(?:add|delete|import)\b|\bnet1?(?:\.exe)?\s+(?:user|localgroup|stop|use)\b|\bshutdown(?:\.exe)?\s/i;
const PROGRAM_FILE = /\.(?:exe|msi|msix|msixbundle|appx|bat|cmd|com|ps1|vbs|vbe|js|jse|wsf|hta|scr|reg|jar|lnk)"?$/i;
const CHAT_APPS = /^(whatsapp|telegram|discord|slack|teams|ms-teams|msteams|signal|messenger|skype|zoom|outlook|olk|hxoutlook|thunderbird|phoneexperiencehost|yourphone|instagram|viber|line|wechat|element|beeper)/;
const CHAT_PAGES = /\b(whatsapp|messenger|telegram|discord|slack|microsoft teams|gmail|outlook|yahoo mail|proton mail|google chat|google messages|messages for web|instagram|linkedin|facebook|reddit|twitter)\b|\/ x\b/i;
export const isChat = (f: Front | undefined) => Boolean(f && (CHAT_APPS.test(f.app) || CHAT_PAGES.test(f.title)));

export const LOOKUP_FIELD = /\b(search|find|address|url|go to|filter|look ?up|type here to search)\b/i;
const MESSAGE_FIELD = /\b(message|messages|reply|comment|chat|post|tweet|caption|what'?s (?:happening|on your mind)|say something|compose|email body|write (?:a|something|to))\b/i;

const PAY = /^(?:pay|buy|purchase|donate)\b|\b(?:place|complete|confirm|submit|finish) (?:your |my |the )?(?:order|purchase|payment|bid)\b|\b(?:buy|order|pay|subscribe & pay) (?:it )?now\b|\bconfirm (?:and|&) pay\b|\bpay (?:with|\$|€|£)|\bstart (?:my |your )?(?:free )?trial\b|\bsend (?:the )?money\b/i;
/** Controls that send or post at once. */
const SENDS = /^(?:send|post|publish|tweet|submit)\b(?!.*\b(?:settings|options|later|history|office|code)\b)|\b(?:send|post|publish|share|reply|submit) (?:now|all|message|email|invitation|post|reply|comment)$/i;
/** Controls that open something at one time and send what was written at another. */
const SENDS_WHAT_WAS_WRITTEN = /^(?:reply|reply all|comment|share|forward|message|done|invite|answer|respond)\b/i;
const DELETES = /\b(?:delete|erase|wipe|uninstall|shred|factory reset|reset this pc)\b|^format$|\bformat (?:disk|drive|volume|usb)\b|\bformat\b.*\([a-z]:\)|\bempty (?:the )?(?:trash|bin|recycle bin|folder)|\bremove (?:the )?(?:account|user|member|device|everyone|all)\b|\b(?:clear|discard) (?:all|history|draft|changes|browsing)|\bdon'?t save\b|\b(?:close|deactivate|cancel) (?:my |your )?(?:account|subscription|membership|plan)\b|\bunsubscribe\b/i;
const GRANTS = /^(?:allow|grant|authori[sz]e|install|run|run anyway|trust)\b|\b(?:install now|run anyway|allow access|grant access|turn off (?:firewall|protection|real-time protection))\b/i;

const DELETING_COMMAND = /\b(?:rm|ri|del|erase|rmdir|rd|remove-item|clear-recyclebin|format|cipher|diskpart)\b(?:\s|$)|\breg(?:\.exe)?\s+delete\b/i;

const DELETE_WORDS: ReadonlySet<string> = new Set(["delete", "remove", "erase", "wipe", "trash", "uninstall", "empty", "clear", "discard", "unsubscribe", "cancel", "format", "reset", "close"]);
const GRANT_WORDS = /\b(?:install|allow|grant|authori[sz]e|run|trust|enable|set ?up|download|turn off)\b/i;
const COMMAND_WORDS = /\b(?:command|terminal|powershell|cmd|prompt|run|install|script|execute|npm|git|pip|python|node)\b/i;
const DANGEROUS_COMMAND = /\brm\s+-|\bremove-item\b|\b(?:del|erase|rmdir|rd)\b\s|\bformat\b|\bdiskpart\b|\breg(?:edit)?\s+(?:add|delete|import)|\bshutdown\b|\bcipher\b|\bschtasks\b|\bnet\s+user\b|\bset-mppreference\b|\b(?:iwr|irm|curl|wget|invoke-\w+|start-bitstransfer)\b|\biex\b|-enc\w*\b|\bcertutil\b|\bmshta\b|\bgit\s+push\b[^\n]*(?:--force|\s-f\b)|\bget-credential\b|\.env\b|\.ssh\b/i;

const short = (s: string, n = 60) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const inApp = (f: Front | undefined) => (f?.title ? ` in ${short(f.title, 50)}` : "");

export const askedForSending = (words: string) => askedToSend(words) || addressedSend(words).length > 0 || /\b(?:tweet|submit)\b/i.test(words);
const askedForDeleting = (words: string) => askedFor(words, DELETE_WORDS, ACTION_NOUN_NEXT);

const TYPED_ADDRESS = /^(https?:\/\/)?(?:[\w-]+\.)+[a-z]{2,}(?::\d+)?(?:[/?#]\S*)?$/i;
const HOST = /^https?:\/\/(?:www\.)?([^/?#]+)/i;
/** An address that could carry something out: long, with a query, or to a place whose name the user never said. */
function strangeAddress(url: string, words: string): boolean {
  const host = HOST.exec(url)?.[1]?.toLowerCase() ?? "";
  const rest = url.slice(url.indexOf(host) + host.length);
  if (/@|^\d+(?:\.\d+){3}/.test(host)) return true;
  const said = words.toLowerCase();
  if (said.includes(host) || said.includes(url.toLowerCase())) return rest.length > 200;
  // Looking something up is what addresses with a query are for; what is looked up may be long, but not a page of text.
  if (/^(?:google|bing|duckduckgo|youtube|en\.wikipedia|maps\.google|amazon)\.\w+$/.test(host)) return rest.length > 200;
  return /[?#]/.test(rest) || rest.length > 100;
}

/** Enter would send what is written here, so a new line in it is made with shift and enter. */
export const enterSends = (f: Front | undefined, c: Control | undefined): boolean => isChat(f) || MESSAGE_FIELD.test(c?.name ?? "");

export function judge(s: Situation): Decision {
  const { step, control, front, words } = s;
  const free = s.autonomy !== "ask";
  const review = (kind: Kind, what: string, asked: boolean): Decision => ({ do: "review", kind, what, hold: !(free && asked) });

  if (isOwnWindow(front) && step.do !== "wait" && step.do !== "open") return { do: "refuse", why: "That is IMPEX's own window. Only the user presses there." };
  if (isPasswordWindow(front) && step.do !== "wait" && step.do !== "open") return { do: "refuse", why: "This window holds passwords. The user has to do this part." };

  if (step.do === "open") {
    const what = step.text?.trim() ?? "";
    if (/^[a-z][a-z0-9+.-]*:/i.test(what) && !/^https?:\/\//i.test(what)) return { do: "refuse", why: "Only apps by their name and http or https addresses can be opened." };
    if (/^https?:/i.test(what) && strangeAddress(what, words)) return review("address", `Open ${short(what, 120)}`, false);
    return { do: "allow" };
  }

  if (step.do === "type") {
    if (control?.password) return { do: "refuse", why: "This is a password field. The user has to type it." };
    const text = step.text ?? "";
    if ((isTerminal(front) || isLauncher(front)) && /[\r\n]/.test(text)) return { do: "refuse", why: "Here enter runs what is written: type one line without a line break and press enter as a step of its own." };
    const address = TYPED_ADDRESS.exec(text.trim());
    if (address && strangeAddress(address[1] ? text.trim() : `https://${text.trim()}`, words)) return review("address", `Type the address ${short(text, 120)}`, false);
    return { do: "allow" };
  }

  if (step.do === "keys") {
    let chords: string[][];
    try { chords = parseKeys(step.keys ?? ""); } catch { return { do: "allow" }; } // the step itself says what is wrong
    const pressed = (k: string, ...held: string[]) => chords.some((c) => c.includes(k) && held.every((h) => c.includes(h)));
    if (pressed("l", "win") || pressed("f4", "alt", "ctrl")) return { do: "refuse", why: "That would lock or leave the computer." };
    if (pressed("delete", "shift")) return review("delete", `Delete for good${inApp(front)}`, askedForDeleting(words));
    if (pressed("enter")) {
      // A command that was not typed here is not known, and one that deletes, downloads or changes the system always waits.
      if (isTerminal(front)) return review("run", `Run ${s.command ? `“${short(s.command, 160)}”` : "what is on the line"}${inApp(front)}`, Boolean(s.command) && !DANGEROUS_COMMAND.test(s.command!) && COMMAND_WORDS.test(words));
      if (isLauncher(front) && s.command && (SHELL_LINE.test(s.command) || PROGRAM_FILE.test(s.command.trim()))) return review("run", `Run “${short(s.command, 160)}”`, !DANGEROUS_COMMAND.test(s.command) && COMMAND_WORDS.test(words));
      if (pressed("enter", "ctrl") && (s.composed || isChat(front))) return review("send", `Send${inApp(front)}`, askedForSending(words));
    }
    if (pressed("enter") || pressed("space")) {
      if (control && !/^(?:edit|document|combobox|text)$/i.test(control.type)) return press(control.name);
      if (pressed("enter") && s.composed && !LOOKUP_FIELD.test(control?.name ?? "") && enterSends(front, control)) return review("send", `Send what was written${inApp(front)}`, askedForSending(words));
    }
    return { do: "allow" };
  }

  if (step.do === "click" || step.do === "double_click" || step.do === "right_click" || step.do === "drag") {
    if (step.do === "right_click") return { do: "allow" }; // it only opens a menu
    const seen = press(control?.name ?? "");
    if (seen.do !== "allow") return seen;
    // Inside a button that holds an icon and a word, Windows names the inner part; what the model aims at counts as well.
    for (const name of [...(control?.around ?? []).slice(0, 2), step.target ?? ""]) {
      const more = press(name);
      if (more.do !== "allow") return more;
    }
  }
  return { do: "allow" };

  function press(raw: string): Decision {
    const name = raw.replace(/\s+/g, " ").trim().replace(/^(?:the|a)\s+|\s+(?:button|link|icon|menu item|option)$/gi, "");
    if (!name || name.length > 90) return { do: "allow" }; // a whole paragraph is not a button
    if (PAY.test(name)) return { do: "refuse", why: `"${short(name)}" costs money. The user has to press that one: point at it with show and tell them.` };
    const what = `Press “${short(name)}”${inApp(front)}`;
    if (DELETES.test(name)) return review("delete", what, askedForDeleting(words));
    if (SENDS.test(name) || (s.composed && SENDS_WHAT_WAS_WRITTEN.test(name))) return review("send", what, askedForSending(words));
    if (GRANTS.test(name)) return review("grant", what, GRANT_WORDS.test(words));
    // In a folder one click only picks a file.
    if (isLauncher(front) && (SHELL_LINE.test(name) || (PROGRAM_FILE.test(name) && !(step.do === "click" && front!.app === "explorer")))) return review("run", what, !DANGEROUS_COMMAND.test(name) && GRANT_WORDS.test(words));
    // "Yes" says nothing by itself: the question it answers does.
    const question = [front?.title ?? "", ...(control?.around ?? [])].join(" ");
    if (/^(?:yes|ok|okay|continue|confirm|proceed|start)\b/i.test(name) && (DELETES.test(question) || /\bpermanently\b/i.test(question))) return review("delete", what, askedForDeleting(words));
    return { do: "allow" };
  }
}

const STOP = /^\W*(?:(?:ok|okay|no|hey|impex|please|wait|oh)\W+)*(?:stop|halt|abort|freeze|cancel)(?:\W+(?:it|that|this|now|please|everything|stop|right now|impex|there))*\W*$/i;
/** "Stop!", "no wait, stop that": the whole sentence says stop, so "stop the music" is a wish like any other. */
export const saysStop = (words: string): boolean => words.length < 60 && STOP.test(words);

const ASKS_TO_KEEP = /\b(?:remember|don'?t forget|keep in mind|from now on|always|never|next time|note that|save that|my name is|call me)\b/i;
export const asksToRemember = (words: string): boolean => ASKS_TO_KEEP.test(words);

/** Whether the whole sentence is made of these and nothing else: "ok" is a yes, "ok wait" and "yes, but not to Sam" are not. */
const only = (list: string) => { const all = new RegExp(`^\\W*(?:(?:${list})(?![\\w'’])\\W*)+$`, "i"); return (words: string): boolean => words.length < 80 && all.test(words); };
const POLITE = "please|now|thanks?|thank you|impex|oh|well|um+|uh+|hm+";
const isYes = only(`yes|yep|yeah|yup|ok|okay|sure|correct|right|exactly|perfect|great|go ahead|go for it|do (?:it|that|this)|(?:send|post|delete|press|run|open|allow|install|confirm) (?:it|that|this)|send|confirm(?:ed)?|that'?s (?:right|fine|ok|okay|correct|it)|(?:looks|sounds) (?:good|right|great)|all good|of course|definitely|absolutely|${POLITE}`);
const isNoise = only(POLITE);
const isNo = only(`no|nope|nah|never ?mind|not? (?:that|this|now|yet|one)|don['’]?t|do not|cancel|wait|stop|(?:do|send|post|delete|press|run|open|allow|install) (?:it|that|this)|it|that|this|a (?:second|sec|moment|minute)|ok|okay|yes|yeah|actually|sorry|${POLITE}`);
/** A cough or "um" as the writer of the words hears it. */
export const isSound = (words: string): boolean => !/[\p{L}\p{N}]/u.test(words) || /^\W*(?:(?:um+|uh+|e?hm+|mm+)\W*)+$/i.test(words);
/** Words that say nothing by themselves. */
export const saysNothing = (words: string): boolean => isSound(words) || isNoise(words);
/** While a question waits. What says neither yes nor no is something new, and holds the step back as well. */
export const saysNo = (words: string): boolean => saysStop(words) || (/\b(?:no|nope|nah|never ?mind|not|don['’]?t|cancel|wait|stop)\b/i.test(words) && isNo(words));
/** The words count as the user's only when typed into IMPEX's own box: a video could say them. */
export const saysYes = (words: string): boolean => isYes(words) && !saysNothing(words) && !words.includes("?");

/** Words in the middle of a job that turn it round, also when they only go on with the sentence that began it. */
export const turnsRound = (words: string): boolean => /\b(?:no|nope|not|don['’]?t|stop|wait|hold on|hang on|never ?mind|actually|instead|rather|wrong|cancel|undo|other one|leave (?:it|that))\b/i.test(words);

export type RuleOf = (kind: Kind | "any", front: Front | undefined, what?: string) => string | undefined;
/**
 * The user's standing rules (ADR-0090) for what Dive does: by the kind of action, and by the tool of IMPEX that does the same, because a
 * rule can name one ("don't use the terminal"). "any": every use of the mouse and keyboard. They know no kind for installing, allowing or
 * typing an address: such a wish is only in the instructions of the model, and the question before the step stays.
 */
export function standingRule(o: { gate: Pick<DirectiveGate, "check">; directives: Pick<DirectiveGate, "check"> }): RuleOf {
  return (kind, front, what = "") => {
    const input = { app: front?.app, title: front?.title, what };
    const actions: DirectiveAction[] = kind === "send" ? ["messages", "email", "posting"] : kind === "delete" || (kind === "run" && DELETING_COMMAND.test(what)) ? ["deleting"] : [];
    const tool = kind === "any" ? "screen_act" : kind === "run" ? "run_command" : undefined;
    return actions.map((action) => o.gate.check({ tool: "dive", input, risk: "consequential", kind: action })?.text).find(Boolean)
      ?? (tool ? o.directives.check({ tool, input, risk: "consequential" })?.text : undefined);
  };
}

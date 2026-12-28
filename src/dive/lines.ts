// What a written line does once enter is pressed (ADR-0393): in a terminal, in Windows' Start menu and Run box, in a folder's address bar
// and in a browser's. Read from what really stands there where Windows says it, so a pasted line counts like a typed one.
import { mayCarryOut } from "../tools/builtin/exfil.ts";

/** Of a Mac: programs, scripts, and files that point to them. None of these is an everyday word or the end of many addresses. */
export const MAC_PROGRAMS = "app|pkg|mpkg|dmg|command|tool|workflow|scptd?|applescript|terminal|prefpane|mobileconfig|shortcut|inetloc|fileloc|webloc|afploc|ftploc|saver|qlgenerator|kext|osax|jnlp|xip|sparseimage|sparsebundle";
export const PROGRAM_FILE = new RegExp(`\\.(?:exe|msi|msix|msixbundle|appx|appxbundle|appinstaller|bat|cmd|com|pif|cpl|msc|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|hta|scr|reg|inf|jar|py|pyw|lnk|url|website|chm|application|gadget|iso|img|vhdx?|action|sh|zsh|bash|csh|tcsh|ksh|fish|plugin|bundle|service|wdgt|ipa|cdr|smi|toast|safariextz|crx|xpi|${MAC_PROGRAMS})"?$`, "i");
/** Programs that nobody means as plain words: with anything behind them they are a command. */
const SURE = "cmd|powershell|pwsh|wsl|bash|wscript|cscript|mshta|rundll32|regsvr32|msiexec|schtasks|certutil|bitsadmin|wmic|winget|choco|scoop|npm|npx|pip3?|ssh|scp|sftp|conhost|forfiles|sc|netsh|taskkill|tskill|shutdown|reg|diskpart|vssadmin|wbadmin|bcdedit|robocopy|xcopy|rmdir|takeown|icacls|runas|psexec|cipher|fsutil|curl|wget|pcalua|installutil|msbuild|cmstp|odbcconf|cmdkey|setx|mklink|iexpress|wevtutil|dism|sfc|regedit|gpupdate|powercfg|osascript|launchctl|diskutil|killall|dscl|csrutil|tccutil|brew";
const SHELL_LINE = new RegExp(`(?:^|[\\s"'\\\\/&|(]|\\w)(?:cmd|powershell|pwsh|mshta|rundll32|regsvr32|msiexec|certutil|bitsadmin|wscript|cscript|schtasks|wmic)(?:\\.exe)?"?\\s+\\S|^\\W*(?:${SURE})(?:\\.exe)?"?\\s+\\S`, "i");
/** Everyday words too, so only with something behind them that no plain sentence has. */
const MAYBE = /^\W*(?:python[\d.]*w?|py|node|deno|bun|java|javaw|ruby|perl|php|git|docker|net1?|explorer|start|control|format|copy|move|del|erase|rd|rm|call|at|code|hh|attrib|ftp|telnet|ncat?|go|dotnet|cargo|wt|notepad|calc|open|zsh|sh|security|defaults)(?:\.exe)?"?\s+(?:\S.*)?(?:[\\/:=%$|<>&;]|\s-|\.\w{1,4}\b)/i;
const NET = /^\W*net1?(?:\.exe)?\s+(?:user|localgroup|group|stop|start|use|share|accounts|session|view)\b/i;
const FOLDER = /^"?[a-z]:(?:[\\/][^<>:"|?*]*)?"?$/i, RISKY_FOLDER = /[\\/](?:downloads|temp|tmp|public|appdata)[\\/]/i, LIKE_A_PROGRAM = /(?:setup|install|update|run|start|launch|invoice|crack)[^\\/]*$/i;
const PLACES = /^(?:this pc|computer|desktop|documents|downloads|pictures|music|videos|network|home|onedrive|recycle bin|control panel|quick access|libraries|gallery|cmd|powershell|pwsh|wt)(?:[\\/].*)?$/i;

/** Does this line start more than an app by its name? `folder`: a folder's address bar, where a bare word can be a file that lies there. */
export function startsSomething(raw: string, folder = false): "run" | "address" | undefined {
  const line = raw.trim();
  if (!line) return undefined;
  if (/^https?:\/\//i.test(line)) return "address";
  if (/^(?:ms-settings|shell):[\w:-]*$/i.test(line)) return undefined;
  if (FOLDER.test(line)) return PROGRAM_FILE.test(line) || (RISKY_FOLDER.test(line) && LIKE_A_PROGRAM.test(line)) ? "run" : undefined;
  if (/^[a-z][a-z0-9+.-]+:/i.test(line) || /\\\\|%\w+%|[|<>&^]/.test(line) || PROGRAM_FILE.test(line)) return "run";
  if (SHELL_LINE.test(line) || MAYBE.test(line) || NET.test(line)) return "run";
  if (folder) return PLACES.test(line) ? undefined : "run";
  return undefined;
}

const DELETING = /\b(?:rm|ri|del|erase|rmdir|rd|remove-item|clear-recyclebin|clear-content|clear-disk|format|format-volume|cipher|diskpart|sdelete|vssadmin|srm)\b(?:\s|$)|\bdiskutil\s+(?:\w*erase\w*|partition\w*|reformat|apfs\s+delete\w*)\b|\breg(?:\.exe)?\s+delete\b|\brobocopy\b.*\/(?:mir|purge)\b|\bgit\s+clean\b/i;
export const deletesSomething = (command: string): boolean => DELETING.test(command);

const COMMAND = String.raw`(?:^|[\s;&|("'{\x60\\/])`;
/** What deletes, downloads, sends, changes the system or writes over a file waits for a press whatever was said. */
const DANGEROUS = new RegExp([
  `${COMMAND}(?:rm|ri|del|erase|rmdir|rd|remove-\\w+|clear-\\w+|format|format-volume|diskpart|cipher|sdelete|shred|dd|mkfs\\S*|vssadmin|wbadmin|bcdedit|robocopy|xcopy|move|mv|move-item|ren|rename-item|regsvr32|rundll32|mshta|wmic|msiexec|certutil|bitsadmin|schtasks|sc|net1?|netsh|taskkill|tskill|kill|stop-\\w+|restart-\\w+|shutdown|iwr|irm|iex|curl|wget|invoke-\\w+|start-bitstransfer|start-process|scp|sftp|ftp|ssh|ncat?|telnet|set-\\w+|new-itemproperty|new-service|register-\\w+|get-credential|cmdkey|runas|takeown|icacls|attrib|chmod|chown|sudo|doas|setx|crontab|out-file|add-content|tee|srm|osascript|launchctl|diskutil|hdiutil|installer|softwareupdate|killall|pkill|dscl|dseditgroup|csrutil|tccutil|xattr|spctl|security|defaults|networksetup|systemsetup|pmset|nvram|pbpaste|shortcuts|automator)(?:\\.exe)?(?=\\s|$|;|\\))`,
  String.raw`\breg(?:edit)?(?:\.exe)?\s+(?:add|delete|import|save|export|load)\b|-e(?:nc?\w*)?\s+[A-Za-z0-9+/=]{12,}|-enc\w*\b|\bdownloadstring\b|\bfrombase64string\b|(?<![-=])>|\.env\b|\.ssh\b|\bid_rsa\b`,
  // A program written on the line itself, and one that is started from the net or by its path.
  String.raw`\b(?:node|deno|bun|python[\d.]*w?|py|perl|ruby|php|bash|sh)(?:\.exe)?\s+(?:-\S+\s+)*(?:-[ecpr]|--eval|--print)\b|^\s*&|\b(?:start\S*|open)\s+\S*:\/\/|\bopen\s.*\.(?:app|pkg|dmg|command|terminal)\b|\bstart\S*\s.*\.(?:exe|msi|bat|cmd|ps1|scr)\b|\b(?:npm|yarn|pnpm|cargo|gem|twine)\s+publish\b`,
  String.raw`\bgit\s+(?:push\b.*(?:--force|\s-f\b|--delete|--mirror)|reset\b.*--hard|clean\b|checkout\s+(?:--|\.)|restore\b|branch\s+-D\b|stash\s+(?:drop|clear)|filter-\w+)|\bdocker\s+(?:system|volume|image|container)?\s*(?:prune|rm|rmi)\b`,
].join("|"), "i");
const INSTALLING = /\b(?:winget|choco|scoop|pip3?|npm|npx|yarn|pnpm|bun|apt|apt-get|brew|cargo|gem|go|dotnet|code|uv|uvx|pipx|install-module|add-appxpackage)\b.*\b(?:install|i|add|upgrade|update|uninstall|remove|dlx|exec|--install-extension|get)\b|\b(?:npx|uvx|install-module|add-appxpackage)\b/i;
/** Commands that only show something. */
const SHOWS = /^\s*(?:dir|ls|cd|chdir|pwd|cls|clear|ver|whoami|hostname|ipconfig|systeminfo|tree|date|time|where|get-(?:childitem|location|date|process|service|command|help)|git\s+(?:status|log|diff|branch|show|remote -v)|npm\s+(?:ls|list|outdated|--?v\w*)|(?:node|python3?|py|java|dotnet|git|npm)\s+--?v\w*|echo\s+[^>|;&]*)(?:\s+[^>|;&]*)?$/i;
/** Did they speak of this command? "Run git status" does not cover "npm publish". Without a name ("run it", "start the command") it is the one they see. */
export function namesCommand(words: string, line: string): boolean {
  const said = words.toLowerCase(), last = said.split(/\n+/).filter(Boolean);
  if (last.some((l) => /\b(?:run|execute|enter|do|start)\s+(?:it|this|that|(?:the|this|that) (?:command|line|script))\b(?!\s+\w+ing\b)/.test(l))) return true;
  const parts = line.toLowerCase().replace(/^\W+/, "").split(/\s+/);
  const bare = (w = "") => w.replace(/^.*[\\/](?=.)/, "").replace(/\.\w{1,4}$/, "");
  const second = bare(parts[1]), which = !parts[1] || parts[1].startsWith("-") || parts[1].startsWith("/") || second.length < 3 ? bare(parts[0]) : second;
  const scripts = parts.slice(1).filter((w) => /\.(?:ps1|bat|cmd|py|m?js|ts|sh|rb|pl)$/.test(w)).map(bare);
  return [which, ...scripts].some((w) => w.length > 1 && new RegExp(`(?:^|[^\\w])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w])`).test(said));
}

export type Command = "shows" | "runs" | "installs" | "dangerous";
export function commandKind(command: string): Command {
  if (DANGEROUS.test(command)) return "dangerous";
  if (INSTALLING.test(command)) return "installs";
  return SHOWS.test(command) ? "shows" : "runs";
}

// ---------- addresses ----------
const TYPED_ADDRESS = /^(?:https?:\/\/)?(?:[\w-]+\.)+[a-z]{2,}(?::\d+)?(?:[/?#].*)?$/i;
/** The line as an address, when a browser would take it for one. */
export function asAddress(line: string): string | undefined {
  const s = line.trim();
  if (/^https?:\/\//i.test(s)) return s;
  // "evil.example/?d=my code is 1": the browser writes the blanks into the address.
  return TYPED_ADDRESS.test(s) && !/^\S+\s/.test(s.replace(/[/?#].*$/, "")) ? `https://${s}` : undefined;
}
/** A line in the address bar that runs in the open page, or reads the disk. */
export const runsInBrowser = (line: string): boolean => /^\W*(?:javascript|data|file|view-source|vbscript|blob|about:(?!blank)|(?:chrome|edge|brave|opera|about|ms-[\w-]+|search-ms))\s*:/i.test(line);
/** The end of an address, typed behind the start of one. */
export const goesOn = (line: string): boolean => /^[/?#&]\S*[=?#/]/.test(line.trim());

/** An address that could carry something out: with a query, long, with numbers or data in it, to a place whose name the user never said. */
export function strangeAddress(url: string, words: string): boolean {
  let u: URL;
  try { u = new URL(url); } catch { return true; }
  const host = u.hostname.toLowerCase().replace(/^www\./, ""), rest = url.slice(url.toLowerCase().indexOf(host) + host.length);
  if (u.username || u.password || /^\d+(?:\.\d+){3}$|^\[/.test(host)) return true;
  if (PROGRAM_FILE.test(u.pathname) && !/\.(?:js|com|py|url)$/i.test(u.pathname)) return true;
  // Said in full: "open gmail.com" does not say ail.com.
  const said = new RegExp(`(?:^|[^\\w.-])(?:www\\.)?${host.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-]|\\.\\w)`, "i").test(words);
  if (said) return rest.length > 200;
  // Looking something up is what addresses with a query are for; what is looked up may be long, but not a page of text.
  if (/^(?:google|bing|duckduckgo|youtube|(?:[a-z]{2}\.)?wikipedia|maps\.google|amazon|ecosia|startpage|search\.brave)\.\w+(?:\.\w{2})?$/.test(host) && /^\/(?:$|search|results|maps|images|wiki\/|w\/|s$|s\/|html)/.test(u.pathname)) return rest.length > 200;
  return mayCarryOut(url, new Set()) || rest.length > 100 || host.split(".").some((l) => /\d{4,}/.test(l) || l.split("-").length > 4)
    || u.pathname.split("/").some((p) => p.split(/[-_]/).length > 3 && (p.match(/\d+/g) ?? []).some((n) => n.length > 3 && !/^(?:19|20)\d\d$/.test(n)));
}

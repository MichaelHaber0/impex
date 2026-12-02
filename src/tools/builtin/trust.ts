// What counts as third-party text on this computer (ADR-0085). The injection guard (READ.md §7) makes a task that
// has read third-party text ask Michael before every further action. It used to treat every command's output and
// every file outside IMPEX's own source as third-party, so in any coding task the first `shell` call made every
// later one ask: 126 shell questions in 250 tasks at autonomy "full". Michael, 2026-12-01: "IMPEX decides, IMPEX
// does, no asking me."
// The guard stays for what really comes from others: the web, email, connectors, the screen, the clipboard,
// sub-agent reports, and here: commands that fetch from the network and files in the places where other people's
// text lands. Michael's own projects and the output of local commands are his computer, not a stranger.
const LANDS_HERE = /(?:^|\/)(?:downloads?|node_modules|site-packages|\.git|temp|tmp|attachments?|screenshots|workspace\/repos)(?:\/|$)/i;

/** A path where text written by others lands: downloads, dependencies, cloned repositories, temporary files, attachments. */
export function thirdPartyPath(p: string): boolean {
  return LANDS_HERE.test(p.replace(/\\/g, "/"));
}

const FETCHES = /(?:^|[\s;|&(`"'])(?:curl|wget|iwr|irm|invoke-webrequest|invoke-restmethod|start-bitstransfer|gh|ssh|scp|sftp|ftp|nc|ncat|telnet|lynx|w3m|aria2c|yt-dlp)(?:\.exe)?(?=\s|$)|\bgit\s+(?:clone|pull|fetch|submodule|ls-remote)\b|https?:\/\/|\b(?:WebClient|DownloadString|DownloadFile|HttpClient|urllib|urlopen)\b|requests\.(?:get|post)\(|\bfetch\(/i;

/** A command whose output can carry text from the network (it downloads, or talks to another machine). */
export function fetchesRemote(command: string): boolean {
  return FETCHES.test(command);
}

/** Whether a shell command's output is third-party text: it fetches from the network, or works in or on a place where others' text lands. */
export function commandIsThirdParty(command: string, cwd?: string): boolean {
  return fetchesRemote(command) || thirdPartyPath(command) || (cwd ? thirdPartyPath(cwd) : false);
}

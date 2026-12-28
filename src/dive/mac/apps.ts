// The rules of IMPEX Dive know programs by the names they have on Windows. A Mac names the same ones differently (ADR-0463); its own
// programs (Mail, Notes, Terminal ...) stand under their own names in the lists of policy.ts.
const BY_ID: Record<string, string> = {
  "com.apple.finder": "explorer", "com.apple.mobilesms": "imessage", "com.apple.dt.xcode": "devenv",
  "com.google.chrome": "chrome", "com.google.chrome.beta": "chrome", "com.google.chrome.canary": "chrome", "org.chromium.chromium": "chromium",
  "com.microsoft.edgemac": "msedge", "com.microsoft.edgemac.beta": "msedge", "com.brave.browser": "brave", "com.operasoftware.opera": "opera", "com.operasoftware.operagx": "opera",
  "com.vivaldi.vivaldi": "vivaldi", "company.thebrowser.browser": "arc", "company.thebrowser.dia": "chromium", "ai.perplexity.comet": "comet", "com.openai.atlas": "chromium", "app.zen-browser.zen": "zen",
  "org.mozilla.firefox": "firefox", "org.mozilla.firefoxdeveloperedition": "firefox", "org.mozilla.nightly": "firefox", "org.torproject.torbrowser": "tor", "com.duckduckgo.macos.browser": "duckduckgo",
  "com.microsoft.word": "winword", "com.microsoft.excel": "excel", "com.microsoft.powerpoint": "powerpnt", "com.microsoft.onenote.mac": "onenote", "com.microsoft.outlook": "outlook",
  "com.microsoft.teams": "teams", "com.microsoft.teams2": "ms-teams", "com.microsoft.vscode": "code", "com.microsoft.vscodeinsiders": "code - insiders",
  "com.sublimetext.4": "sublime_text", "com.sublimetext.3": "sublime_text", "com.google.android.studio": "studio64", "com.jetbrains.intellij": "idea", "com.jetbrains.intellij.ce": "idea", "com.jetbrains.pycharm": "pycharm", "com.jetbrains.pycharm.ce": "pycharm",
  "com.tinyspeck.slackmacgap": "slack", "net.whatsapp.whatsapp": "whatsapp", "ru.keepcoder.telegram": "telegram", "com.googlecode.iterm2": "iterm", "org.libreoffice.script": "soffice",
};
/** `app`: the file name of the program or, for Apple's own, the end of its id; `bundle`: its id. Both in small letters. */
export const macApp = (app: string, bundle: string): string => BY_ID[bundle] ?? app.replace(/[^\p{L}\p{N} ._+-]/gu, "").trim();

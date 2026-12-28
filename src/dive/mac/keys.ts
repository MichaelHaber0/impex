// Keys on a Mac (ADR-0463). What is Ctrl on Windows is Command here, and models and people mix the two. Inside Dive "ctrl" is therefore the
// key for shortcuts (the helper presses Command), and "macctrl" is the Mac's real Control key, where only that one can be meant.
const COMMAND = /^(?:cmd|command|⌘|meta|super|win|windows|start)$/, CONTROL = /^(?:ctrl|control|ctl|⌃)$/;
/** With these Control does something of its own: the next tab, the other desktop, the menu bar. */
const OWN = /^(?:tab|space|spacebar|up|down|left|right|arrow\w+|f\d+)$/;

/** `terminal`: Control stops and ends programs there, and Command copies and pastes. */
export function macKeys(text: string, terminal = false): string {
  return text.trim().toLowerCase().split(/([\s,]+)/).map((chord) => {
    if (!/\+./.test(chord)) return chord;
    const parts = chord.endsWith("++") ? [...chord.slice(0, -2).split("+"), "+"] : chord.split("+");
    const command = parts.some((k) => COMMAND.test(k)), last = parts.at(-1)!;
    if (parts.includes("alt") && !command) { // as on Windows: close the window, go to another one
      if (last === "f4") return "ctrl+w";
      if (last === "tab" && !parts.some((k) => CONTROL.test(k))) return ["ctrl", ...parts.filter((k) => k !== "alt")].join("+");
    }
    return parts.map((k) => (COMMAND.test(k) ? "ctrl" : CONTROL.test(k) ? (command || terminal || OWN.test(last) ? "macctrl" : "ctrl") : k)).join("+");
  }).join("");
}

const MAILS = /^(?:mail$|spark|airmail|mimestream|canary mail|outlook|thunderbird)/;
/** Command, shift and D sends the mail, whatever has the keyboard. */
export const sendsMail = (chord: readonly string[], app: string): boolean => ["ctrl", "shift", "d"].every((k) => chord.includes(k)) && MAILS.test(app);
/** What these keys do on a Mac, in the keys that do the same on Windows: for the rules only. */
export function asOnWindows(chord: readonly string[], app: string, type = ""): string[] {
  const has = (...keys: string[]) => keys.every((k) => chord.includes(k));
  if (has("ctrl", "macctrl", "q") || has("ctrl", "shift", "q")) return ["win", "l"]; // locks it, logs out
  if (app === "explorer") {
    if (has("ctrl", "backspace") || has("ctrl", "delete")) return has("alt") || has("shift") ? ["shift", "delete"] : ["delete"]; // for good, the whole bin; into the bin
    if (has("ctrl", "o") || has("ctrl", "down")) return ["enter"];
    if (has("enter") && /^(?:ListItem|DataItem|TreeItem|Edit)$/i.test(type)) return ["f2"]; // it only gives a new name
  }
  if (sendsMail(chord, app)) return ["ctrl", "enter"];
  return [...chord];
}
/** Keys that open or delete the chosen thing in a folder, send a mail or run a script, so it is looked at again right before. */
export const macPresses = (chord: readonly string[]): boolean => (chord.includes("ctrl") && /^(?:backspace|delete|o|down|r)$/.test(chord.at(-1)!)) || (chord.includes("ctrl") && chord.includes("shift") && chord.at(-1) === "d") || (chord.includes("macctrl") && chord.at(-1) === "r");

// IMPEX's own keyboard and mouse never operate IMPEX's own window (ADR-0408): what is typed or clicked there counts as Michael's
// own word. The script that presses looks first, in the same moment, which window it would reach (`lookFirst`); keys go out in
// pieces, with a look before each, so that none can bring IMPEX's window forward for the ones behind it (`keyPieces`); and what
// arrives in IMPEX's window while it was pressing keys itself is not taken as his (`createHands`).
// IMPEX's window is known by the program that shows it, or by the mark in its title (own-window.ts): never by its name.
import path from "node:path";
import { OWN_MARK } from "../../shared/own-window.ts";
import { realish } from "../../shared/realpath.ts";

export interface Hands {
  /** Runs one action of the keyboard or the mouse. */
  at<T>(work: () => Promise<T>): Promise<T>;
  /** Did IMPEX press a key or a button within this time, or is it doing so now? */
  lately(ms?: number): boolean;
  /** The same, once an action that is still running has had a moment to end. */
  justNow(ms?: number): Promise<boolean>;
}

const HANDS_MS = 2000;
const WAIT_MS = 1500;
const UNTOUCHED = "Nothing was pressed";

export function createHands(now: () => number = () => performance.now()): Hands {
  let last = -Infinity;
  const running = new Set<Promise<unknown>>();
  const lately = (ms = HANDS_MS) => running.size > 0 || now() - last < ms;
  return {
    async at(work) {
      const p = work();
      running.add(p);
      try {
        const r = await p;
        last = now();
        return r;
      } catch (e) {
        if (!(e instanceof Error && e.message.includes(UNTOUCHED))) last = now();
        throw e;
      } finally {
        running.delete(p);
      }
    },
    lately,
    async justNow(ms) {
      let timer: NodeJS.Timeout | undefined;
      await Promise.race([Promise.allSettled([...running]), new Promise<void>((r) => { timer = setTimeout(r, WAIT_MS); })]);
      clearTimeout(timer);
      return lately(ms);
    },
  };
}

/** What Michael is told when a message came in then. */
export const TYPED_MYSELF = "That arrived while I was typing on this PC myself, so I can't tell whether you wrote it. Please send it again.";

const NAMES = new Set([..."BACKSPACE BS BKSP BREAK CAPSLOCK CLEAR DELETE DEL DOWN END ENTER ESC ESCAPE HELP HOME INSERT INS LEFT NUMLOCK PGDN PGUP PRTSC RIGHT SCROLLLOCK TAB UP ADD SUBTRACT MULTIPLY DIVIDE".split(" "),
  ...Array.from({ length: 16 }, (_, i) => `F${i + 1}`)]);
/** Sends a form, closes or opens something: another window may be in front afterwards. */
const ALONE = /^(?:ENTER|ESC|ESCAPE|BREAK|HELP|F\d+)$/;
const MOST_ALONE = 200;

/** SendKeys notation in pieces that are each sent in one go. `alone`: a key that may bring another window forward. */
export function keyPieces(notation: string): { send: string; alone: boolean }[] {
  const bad = (why: string) => new Error(`These keys are not in SendKeys notation: ${why}.`);
  const out: { send: string; alone: boolean }[] = [];
  let lone = 0;
  const add = (held: string, key: string, alone: boolean, times = 1) => {
    if (alone || /[%^]/.test(held)) {
      if ((lone += times) > MOST_ALONE) throw new Error(`These are too many keys in one go: at most ${MOST_ALONE} of the kind that sends or opens something.`);
      for (let n = 0; n < times; n++) out.push({ send: held + key, alone: true });
      return;
    }
    const last = out.at(-1);
    if (last && !last.alone) last.send += held + key; else out.push({ send: held + key, alone: false });
  };
  let i = 0;
  const read = (held: string, group: boolean): void => {
    while (i < notation.length) {
      if (notation[i] === ")") {
        if (!group) throw bad('a ")" without its "("');
        i++;
        return;
      }
      let mods = held;
      while (i < notation.length && "+^%".includes(notation[i]!)) { if (!mods.includes(notation[i]!)) mods += notation[i]; i++; }
      const c = i < notation.length ? String.fromCodePoint(notation.codePointAt(i)!) : "";
      if (!c || c === ")" || c === "}") throw bad(c === "}" ? 'a "}" without its "{"' : "+, ^ or % without a key behind it");
      if (c === "(") { i++; read(mods, true); continue; }
      if (c !== "{") {
        i += c.length;
        add(mods, c, c === "~" || (c < " " && c !== "\t"));
        continue;
      }
      const end = notation.indexOf("}", i + 2); // the key itself may be "}"
      const m = end < 0 ? null : /^(\S+|\s)(?: (\d{1,4}))?$/u.exec(notation.slice(i + 1, end));
      if (!m) throw bad('a "{" without its "}", or nothing in between');
      const name = m[1]!, times = m[2] === undefined ? 1 : Number(m[2]);
      if ([...name].length > 1 && !NAMES.has(name.toUpperCase())) throw bad(`there is no key {${name.slice(0, 20)}}`);
      if (times < 1) throw bad("a key pressed 0 times");
      i = end + 1;
      if (ALONE.test(name.toUpperCase()) || /[%^]/.test(mods)) add(mods, `{${name}}`, true, times);
      else add(mods, m[2] === undefined ? `{${name}}` : `{${name} ${times}}`, false);
    }
    if (group) throw bad('a "(" without its ")"');
  };
  read("", false);
  return out;
}

const quote = (s: string) => `'${s.replace(/'/g, "''")}'`;

// C# 5, as the PowerShell of Windows compiles it. 3: the window that owns a menu or a list, not the menu itself.
const WINDOWS = `
public static string Mark = "";
public static string[] Homes = new string[0];
[StructLayout(LayoutKind.Sequential)] public struct Pt { public int X; public int Y; }
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Pt p);
[DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint f);
[DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint id);
[DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
static bool Marked(IntPtr h) { StringBuilder s = new StringBuilder(2048); GetWindowText(h, s, 2048); return Mark.Length > 0 && s.ToString().Contains(Mark); }
public static bool Own(IntPtr h) {
  if (h == IntPtr.Zero) return false;
  IntPtr top = GetAncestor(h, 3);
  if (top == IntPtr.Zero) top = h;
  if (Marked(h) || Marked(top)) return true;
  uint id; string file = "";
  GetWindowThreadProcessId(top, out id);
  try { using (Process p = Process.GetProcessById((int)id)) { file = p.MainModule.FileName; } } catch { }
  foreach (string home in Homes) { if (file.StartsWith(home, StringComparison.OrdinalIgnoreCase)) return true; }
  return false;
}
public static bool OwnAt(int x, int y) { Pt p = new Pt(); p.X = x; p.Y = y; return Own(WindowFromPoint(p)); }`.trim();

/**
 * PowerShell that lets a script look before it presses: `LookFront n` (the window that gets the keys), `LookAt x y` (the one under
 * the pointer), `LookWindow handle`. IMPEX's own window ends the script there and then; n: how many pieces were sent before.
 */
export function lookFirst(selfRoot?: string): string {
  const electron = selfRoot ? path.join(selfRoot, "node_modules", "electron") : undefined;
  const homes = electron ? [...new Set([electron, realish(electron)])].map((d) => d + path.sep) : [];
  return (
    `Add-Type -Namespace Impex -Name W -UsingNamespace System.Text,System.Diagnostics -MemberDefinition ${quote(WINDOWS)};` +
    `[Impex.W]::Mark=${quote(OWN_MARK)};[Impex.W]::Homes=[string[]]@(${homes.map(quote).join(",")});` +
    "function LookStop([int]$n){$w=if($n){\"Only the first $n parts were typed, before it came forward.\"}else{'" + UNTOUCHED + ".'};" +
    "[Console]::Error.WriteLine(\"IMPEX's own window is there. $w What is typed or clicked in it counts as Michael's own word, so this never happens there. Bring the window you mean to the front with focus_window first; to tell Michael something, just answer.\");exit 3};" +
    "function LookFront([int]$n){if([Impex.W]::Own([Impex.W]::GetForegroundWindow())){LookStop $n}};" +
    "function LookAt([int]$x,[int]$y){if([Impex.W]::OwnAt($x,$y)){LookStop 0}};" +
    "function LookWindow([IntPtr]$h){if([Impex.W]::Own($h)){LookStop 0}};"
  );
}

/** The script that sends these keys, a look before each piece. `settle`: a window that opens gets a moment to come forward. */
export function keysScript(notation: string, o: { selfRoot?: string | undefined; settle: boolean }): { script: string; pieces: number } {
  const p = keyPieces(notation).map((x) => x.send);
  const start = `Add-Type -AssemblyName System.Windows.Forms;${lookFirst(o.selfRoot)}`;
  const script = p.length === 1
    ? `${start}LookFront 0;[System.Windows.Forms.SendKeys]::SendWait(${quote(p[0]!)})`
    : `${start}$p=@(${p.map(quote).join(",")});for($i=0;$i -lt $p.Count;$i++){${o.settle ? "if($i){Start-Sleep -Milliseconds 250};" : ""}LookFront $i;[System.Windows.Forms.SendKeys]::SendWait($p[$i])}`;
  return { script, pieces: p.length };
}

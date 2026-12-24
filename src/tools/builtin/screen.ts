// Reading and operating what is on screen as text (ADR-0023). Two sources, merged into one list:
// - Windows UI Automation, the accessibility tree a screen reader uses: modern apps (browsers, Office, Store
//   and Electron apps) describe their buttons, fields, links and menus there.
// - The window's classic child controls (Win32: Button, Edit, Static, ComboBox), which the managed UI
//   Automation client in PowerShell reports only as nameless panes; they are read and operated with window messages.
// So even a model that cannot see pictures can work an app, and acting on a control by name is more exact than by pixel.
// These functions only build PowerShell; pc.ts runs it through the injected exec, so unit tests start nothing.
import { lookFirst } from "./hands.ts";
import { psQuote } from "./pc.ts";

const WIN32 = `
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public class ImpexUi {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  public struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr p, EnumProc cb, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "SendMessageTimeoutW")] static extern IntPtr GetText(IntPtr h, uint m, IntPtr w, StringBuilder l, uint flags, uint ms, out IntPtr res);
  [DllImport("user32.dll", CharSet = CharSet.Unicode, EntryPoint = "SendMessageTimeoutW")] static extern IntPtr SetTextMsg(IntPtr h, uint m, IntPtr w, string l, uint flags, uint ms, out IntPtr res);
  [DllImport("user32.dll", EntryPoint = "SendMessageTimeoutW")] static extern IntPtr Send(IntPtr h, uint m, IntPtr w, IntPtr l, uint flags, uint ms, out IntPtr res);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  // Each line: class, text, centre x, centre y, enabled, handle. A hung window gives up after half a second.
  public static List<string> Children(IntPtr parent) {
    var list = new List<string>();
    EnumChildWindows(parent, (h, l) => {
      if (list.Count >= 400 || !IsWindowVisible(h)) return true;
      var c = new StringBuilder(128); GetClassName(h, c, 128);
      var t = new StringBuilder(4096); IntPtr res; GetText(h, 0x000D, (IntPtr)4096, t, 2, 500, out res);
      RECT r; GetWindowRect(h, out r);
      if (r.R - r.L < 2 || r.B - r.T < 2) return true;
      list.Add(c + "\\t" + t.ToString().Replace("\\r", " ").Replace("\\n", " ").Replace("\\t", " ") + "\\t" + ((r.L + r.R) / 2) + "\\t" + ((r.T + r.B) / 2) + "\\t" + (IsWindowEnabled(h) ? "1" : "0") + "\\t" + h.ToInt64());
      return true;
    }, IntPtr.Zero);
    return list;
  }
  public static void Click(IntPtr h) { IntPtr res; Send(h, 0x00F5, IntPtr.Zero, IntPtr.Zero, 2, 3000, out res); }
  public static void SetText(IntPtr h, string s) { IntPtr res; SetTextMsg(h, 0x000C, IntPtr.Zero, s, 2, 3000, out res); }
  public static void MouseClick(int x, int y) { SetCursorPos(x, y); mouse_event(2, 0, 0, 0, UIntPtr.Zero); mouse_event(4, 0, 0, 0, UIntPtr.Zero); }
}`;

const PRELUDE =
  "Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes;" +
  `Add-Type -TypeDefinition @'\n${WIN32.trim()}\n'@;\n` +
  // Positions must be real screen pixels on scaled displays too, so they agree with the mouse tool.
  "[void][ImpexUi]::SetProcessDPIAware();" +
  "$AE = [System.Windows.Automation.AutomationElement]; $TS = [System.Windows.Automation.TreeScope];";

/** $root = the window to work in: the one whose title contains `window`, or the one in front. */
function findWindow(window: string | undefined): string {
  if (!window) return "$root = $AE::FromHandle([ImpexUi]::GetForegroundWindow());";
  return (
    `$want = ${psQuote(window)}; $root = $null;` +
    "foreach ($w in $AE::RootElement.FindAll($TS::Children, [System.Windows.Automation.Condition]::TrueCondition)) { if ($w.Current.Name -and $w.Current.Name.ToLower().Contains($want.ToLower())) { $root = $w; break } };" +
    "if ($root -eq $null) { throw \"No window with a title containing '$want'. Use list_windows to see the titles.\" };"
  );
}

// The kinds of control worth telling the model about; panes, groups and scroll bars are noise.
const KINDS = ["Button", "Edit", "Hyperlink", "MenuItem", "TabItem", "CheckBox", "RadioButton", "ComboBox", "ListItem", "TreeItem", "Text", "Document", "SplitButton", "Slider", "DataItem", "HeaderItem"];

// $items: one object per control. E = its UI Automation element, or H = its window handle (classic control).
const COLLECT =
  "$cr = New-Object System.Windows.Automation.CacheRequest;" +
  "foreach ($p in $AE::NameProperty, $AE::ControlTypeProperty, $AE::BoundingRectangleProperty, $AE::IsOffscreenProperty, $AE::IsEnabledProperty) { $cr.Add($p) };" +
  "$cr.Add([System.Windows.Automation.ValuePattern]::Pattern); $cr.Add([System.Windows.Automation.ValuePattern]::ValueProperty);" +
  "$cr.TreeScope = $TS::Element; $h = $cr.Activate();" +
  "try { $all = $root.FindAll($TS::Descendants, [System.Windows.Automation.Condition]::TrueCondition) } finally { $h.Dispose() };" +
  `$kinds = ${KINDS.map((k) => `'${k}'`).join(",")};` +
  "$items = New-Object System.Collections.Generic.List[object];" +
  "foreach ($e in $all) { try { $c = $e.Cached; $t = $c.ControlType.ProgrammaticName -replace '^ControlType\\.','';" +
  "if ($kinds -notcontains $t -or $c.IsOffscreen) { continue }; $r = $c.BoundingRectangle; if ($r.IsEmpty -or $r.Width -lt 2 -or $r.Height -lt 2) { continue };" +
  "$n = ([string]$c.Name) -replace '\\s+',' '; $v = ''; if ($t -eq 'Edit' -or $t -eq 'Document' -or $t -eq 'ComboBox') { try { $v = ([string]$e.GetCachedPattern([System.Windows.Automation.ValuePattern]::Pattern).Cached.Value) -replace '\\s+',' ' } catch {} };" +
  "if (-not $n -and -not $v -and $t -ne 'Edit') { continue };" +
  "$items.Add([pscustomobject]@{ T = $t; N = $n; V = $v; X = [int]($r.X + $r.Width / 2); Y = [int]($r.Y + $r.Height / 2); On = $c.IsEnabled; E = $e; H = [IntPtr]::Zero }) } catch {} };" +
  // Classic controls. Their text is the caption for buttons and labels, the content for text boxes.
  "$classic = @{ 'Button' = 'Button'; 'Edit' = 'Edit'; 'Static' = 'Text'; 'ComboBox' = 'ComboBox'; 'ListBox' = 'List'; 'SysLink' = 'Hyperlink' };" +
  "foreach ($line in [ImpexUi]::Children([IntPtr]$root.Current.NativeWindowHandle)) { $f = $line -split \"`t\"; $k = $classic[$f[0]]; if (-not $k -and $f[0] -match '^RICHEDIT|^RichEdit') { $k = 'Edit' }; if (-not $k) { continue };" +
  "$isBox = $k -eq 'Edit' -or $k -eq 'ComboBox'; if (-not $isBox -and -not $f[1]) { continue };" +
  "$items.Add([pscustomobject]@{ T = $k; N = $(if ($isBox) { 'text box' } else { $f[1] }); V = $(if ($isBox) { $f[1] } else { '' }); X = [int]$f[2]; Y = [int]$f[3]; On = ($f[4] -eq '1'); E = $null; H = [IntPtr][long]$f[5] }) };";

/** Lists the window's controls: one line each with kind, name, centre point and, for fields, their text. */
export function screenReadScript(window: string | undefined, max = 150): string {
  return (
    PRELUDE + findWindow(window) + COLLECT +
    "$cut = { param($s, $n) if ($s.Length -gt $n) { $s.Substring(0, $n) + '...' } else { $s } };" +
    "\"WINDOW`t\" + $root.Current.Name; \"COUNT`t\" + $items.Count;" +
    `$items | Select-Object -First ${max} | ForEach-Object { $_.T + "\`t" + (& $cut $_.N 90) + "\`t" + $_.X + "," + $_.Y + "\`t" + $(if ($_.On) { '' } else { 'disabled' }) + "\`t" + (& $cut $_.V 200) }`
  );
}

export interface ScreenAct {
  window?: string;
  action: "click" | "set_text" | "focus";
  name: string;
  kind?: string;
  nth?: number;
  text?: string;
  /** The text stands in this environment variable instead of in the script. */
  textIn?: string;
}

/** Finds one control by name (exact match first, then "contains") and operates it, never in IMPEX's own window (hands.ts). Prints what it did. */
export function screenActScript(a: ScreenAct, look: string = lookFirst()): string {
  const kind = a.kind ? `$items = @($items | Where-Object { $_.T -eq ${psQuote(a.kind)} });` : "";
  const front = "[void][ImpexUi]::SetForegroundWindow([IntPtr]$root.Current.NativeWindowHandle); Start-Sleep -Milliseconds 150;";
  const act =
    a.action === "focus"
      ? `if ($el.E) { $el.E.SetFocus() } else { ${front} LookAt $el.X $el.Y; [ImpexUi]::MouseClick($el.X, $el.Y) }; $did = 'focused'`
      : a.action === "set_text"
        ? `$text = ${a.textIn ? `$env:${a.textIn}` : psQuote(a.text ?? "")};` +
          "if (-not $el.E) { [ImpexUi]::SetText($el.H, $text); $did = 'set the text of' } else {" +
          " try { $el.E.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($text); $did = 'set the text of' } catch {" +
          " $el.E.SetFocus(); Add-Type -AssemblyName System.Windows.Forms; LookFront 0; [System.Windows.Forms.SendKeys]::SendWait('^a'); [System.Windows.Forms.Clipboard]::SetText($text); LookFront 0; [System.Windows.Forms.SendKeys]::SendWait('^v'); $did = 'pasted the text into' } }"
        : "$did = $null;" +
          "if (-not $el.E) { if ($el.T -eq 'Button') { [ImpexUi]::Click($el.H); $did = 'clicked' } } else {" +
          " foreach ($p in [System.Windows.Automation.InvokePattern]::Pattern, [System.Windows.Automation.TogglePattern]::Pattern, [System.Windows.Automation.SelectionItemPattern]::Pattern, [System.Windows.Automation.ExpandCollapsePattern]::Pattern) {" +
          "  if ($did) { break }; try { $o = $el.E.GetCurrentPattern($p);" +
          "  if ($o -is [System.Windows.Automation.InvokePattern]) { $o.Invoke(); $did = 'clicked' }" +
          "  elseif ($o -is [System.Windows.Automation.TogglePattern]) { $o.Toggle(); $did = 'toggled' }" +
          "  elseif ($o -is [System.Windows.Automation.SelectionItemPattern]) { $o.Select(); $did = 'selected' }" +
          "  else { $o.Expand(); $did = 'opened' } } catch {} } };" +
          // Nothing took it (a custom-drawn control): a real mouse click at its centre.
          `if (-not $did) { ${front} LookAt $el.X $el.Y; [ImpexUi]::MouseClick($el.X, $el.Y); $did = 'clicked (with the mouse) on' }`;
  return (
    PRELUDE + look + findWindow(a.window) + COLLECT + kind +
    `$want = ${psQuote(a.name)};` +
    "$hits = @($items | Where-Object { $_.N -and $_.N.ToLower() -eq $want.ToLower() });" +
    "if ($hits.Count -eq 0) { $hits = @($items | Where-Object { $_.N -and $_.N.ToLower().Contains($want.ToLower()) }) };" +
    "if ($hits.Count -eq 0) { $near = ($items | Where-Object { $_.N } | Select-Object -First 25 | ForEach-Object { $_.T + ' \"' + $_.N + '\"' }) -join ', '; throw \"Nothing named '$want' in this window. It has: $near\" };" +
    `$i = ${Math.max(1, a.nth ?? 1)}; if ($i -gt $hits.Count) { throw "Only $($hits.Count) control(s) match '$want'." }; $el = $hits[$i - 1];` +
    "if (-not $el.On) { throw \"'$($el.N)' is disabled.\" };" +
    "LookWindow ([IntPtr]$root.Current.NativeWindowHandle);" +
    act + ";" +
    "\"$did $($el.T) '$($el.N)' at $($el.X),$($el.Y)\" + $(if ($hits.Count -gt 1) { \" ($($hits.Count) controls match; this was number $i)\" } else { '' })"
  );
}

/** The script's tab-separated lines as text for the model. */
export function renderScreen(out: string, max: number): string {
  const lines = out.split(/\r?\n/).filter(Boolean);
  const title = lines.find((l) => l.startsWith("WINDOW\t"))?.slice(7) ?? "";
  const count = Number(lines.find((l) => l.startsWith("COUNT\t"))?.slice(6)) || 0;
  const rows = lines.filter((l) => !l.startsWith("WINDOW\t") && !l.startsWith("COUNT\t")).map((l) => {
    const [kind = "", name = "", at = "", state = "", value = ""] = l.split("\t");
    return `${kind} "${name}" at ${at}${state ? ` (${state})` : ""}${value ? ` = "${value}"` : ""}`;
  });
  if (rows.length === 0) return `Window "${title}" exposes no readable controls. Take a screenshot instead, or use the keyboard tool (menus open with Alt and the underlined letter).`;
  const more = count > max ? `\n[${count - max} more controls not shown]` : "";
  return `Window "${title}" (${count} controls; positions are screen pixels):\n${rows.join("\n")}${more}`;
}

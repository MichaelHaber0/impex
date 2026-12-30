// The Windows helper of IMPEX Dive on a real Windows (ADR-0393): the real mouse and keyboard against a small window of its own, and
// a second program that plays the user (its input is not marked as IMPEX's). In CI only: it moves the mouse.
//
//   node scripts/dive-hands-check.ts
import { inView } from "../src/dive/answers.ts";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { paper, sheet } from "../src/dive/draw.ts";
import { arrived, disturbed, gridFor, inked, sketch, thickness } from "../src/dive/sketch.ts";
import { HandsError, startHands, was, type HandsEvent } from "../src/dive/hands.ts";

if (process.platform !== "win32" || !process.env.CI) {
  console.error("This moves the real mouse and keyboard of a Windows computer: it runs in CI only.");
  process.exit(2);
}
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "impex-hands-"));
const powershell = (name: string, script: string): ChildProcess => {
  const file = path.join(folder, `${name}.ps1`);
  fs.writeFileSync(file, `\ufeff${script}`);
  return spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", file], { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
};

// The window: everything it notices is one line on its output.
const form = powershell("form", `
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
function Say($o) { [Console]::Out.WriteLine(($o | ConvertTo-Json -Compress)); [Console]::Out.Flush() }
Add-Type -Namespace F -Name I -MemberDefinition '[DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h); [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(System.Drawing.Point p); [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint f); [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int how); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);' -ReferencedAssemblies System.Drawing
(New-Object -ComObject Shell.Application).MinimizeAll(); Start-Sleep -Milliseconds 800
$f = New-Object Windows.Forms.Form; $f.Text = 'Hands check'; $f.StartPosition = 'Manual'; $f.Location = '120,80'; $f.Size = '520,420'; $f.TopMost = $true
$name = New-Object Windows.Forms.TextBox; $name.AccessibleName = 'Your name'; $name.Location = '20,20'; $name.Size = '300,24'; $name.Multiline = $true; $name.Height = 60; $name.AcceptsReturn = $true
$secret = New-Object Windows.Forms.TextBox; $secret.AccessibleName = 'Password'; $secret.UseSystemPasswordChar = $true; $secret.Location = '20,100'; $secret.Size = '300,24'
$press = New-Object Windows.Forms.Button; $press.Text = 'Press me'; $press.Location = '20,150'; $press.Size = '110,36'
$delete = New-Object Windows.Forms.Button; $delete.Text = 'Delete account'; $delete.Location = '160,150'; $delete.Size = '140,36'
$list = New-Object Windows.Forms.ListBox; $list.AccessibleName = 'Numbers'; $list.Location = '20,210'; $list.Size = '200,120'; 1..200 | % { [void]$list.Items.Add("Line $_") }
$ask = New-Object Windows.Forms.Label; $ask.Text = 'Really delete it?'; $ask.Location = '320,160'; $ask.AutoSize = $true
$one = New-Object Windows.Forms.TextBox; $one.AccessibleName = 'One line'; $one.Location = '250,210'; $one.Size = '200,24'
$f.Controls.AddRange(@($name, $secret, $press, $delete, $ask, $list, $one))
$press.Add_MouseUp({ param($s, $e) Say @{ e = 'click'; b = "$($e.Button)" } })
$name.Add_TextChanged({ Say @{ e = 'text'; v = $name.Text } })
$f.KeyPreview = $true; $f.Add_KeyDown({ param($s, $e) if ($e.KeyCode -eq 'F7') { Say @{ e = 'keydown' } } }); $f.Add_KeyUp({ param($s, $e) if ($e.KeyCode -eq 'F7') { Say @{ e = 'keyup' } } })
$list.Add_MouseWheel({ param($s, $e) Say @{ e = 'wheel'; v = $e.Delta } })
$f.Add_LocationChanged({ Say @{ e = 'at'; x = $f.Left; y = $f.Top } })
$f.Add_Shown({ [void][F.I]::ShowWindow($f.Handle, 1); [void][F.I]::ShowWindow($f.Handle, 5); [void][F.I]::SetForegroundWindow($f.Handle); $f.Activate(); # a program started hidden has its window hidden too
  $r = @{}; foreach ($c in @($name, $secret, $press, $delete, $list, $one)) { $p = $c.PointToScreen('0,0'); $k = if ($c.AccessibleName) { $c.AccessibleName } else { $c.Text }; $r[$k] = @($p.X, $p.Y, $c.Width, $c.Height) }; Say @{ e = 'up'; pid = $PID; places = $r; visible = [F.I]::IsWindowVisible($f.Handle); state = "$($f.WindowState) $($f.Bounds)"; top = ([F.I]::GetAncestor([F.I]::WindowFromPoint((New-Object Drawing.Point 200, 280)), 2) -eq $f.Handle) } })
$clock = New-Object Windows.Forms.Timer; $clock.Interval = 200; $clock.Add_Tick({ if (Test-Path '${path.join(folder, "hang")}') { Remove-Item '${path.join(folder, "hang")}'; Say @{ e = 'hangs' }; Start-Sleep 12 }
  if (Test-Path '${path.join(folder, "popup")}') { Remove-Item '${path.join(folder, "popup")}'; $script:pop = New-Object Windows.Forms.Form; $pop.Text = 'Restart now?'; $pop.TopMost = $true; $pop.StartPosition = 'Manual'; $pop.Location = '200,120'; $pop.Size = '260,140'
    $t = New-Object Windows.Forms.TextBox; $t.Add_TextChanged({ param($s, $e) Say @{ e = 'popup'; v = $s.Text } }); $pop.Controls.Add($t); $pop.Show(); $pop.Activate(); [void]$t.Focus(); Say @{ e = 'popped' } }
  if (Test-Path '${path.join(folder, "popdown")}') { Remove-Item '${path.join(folder, "popdown")}'; $pop.Close(); $f.Activate(); Say @{ e = 'closed' } } }); $clock.Start()
[void]$f.ShowDialog()
`);
// The user: a mouse and keyboard of their own. "shot" keeps a picture of the screen for whoever reads a failed run.
const user = powershell("user", `
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -Namespace U -Name I -MemberDefinition '[DllImport("user32.dll")] public static extern void mouse_event(uint f, int x, int y, uint d, UIntPtr e); [DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e); [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);'
Add-Type -Namespace T -Name I -MemberDefinition '[DllImport("user32.dll")] public static extern IntPtr FindWindowW(IntPtr c, [MarshalAs(UnmanagedType.LPWStr)] string title); [DllImport("user32.dll")] public static extern bool PostMessageW(IntPtr h, uint m, IntPtr w, IntPtr l);'
[Console]::Out.WriteLine('ready')
while ($null -ne ($l = [Console]::In.ReadLine())) {
  $a = $l.Split(' ')
  if ($a[0] -eq 'move') { 1..6 | % { [U.I]::mouse_event(1, [int]$a[1], [int]$a[2], 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 15 } }
  if ($a[0] -eq 'click') { [void][U.I]::SetCursorPos([int]$a[1], [int]$a[2]); Start-Sleep -Milliseconds 60; [U.I]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 40; [U.I]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero) }
  if ($a[0] -eq 'wheel') { [U.I]::mouse_event(0x800, 0, 0, [uint32]([BitConverter]::ToUInt32([BitConverter]::GetBytes([int]$a[1]), 0)), [UIntPtr]::Zero) }
  if ($a[0] -eq 'key') { [U.I]::keybd_event([byte]$a[1], 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 30; [U.I]::keybd_event([byte]$a[1], 0, 2, [UIntPtr]::Zero) }
  # GitHub's Windows sometimes opens these by itself (about its paging file, the first out of the second), and they stay in front of the test window.
  if ($a[0] -eq 'tidy') { 1..5 | % { foreach ($t in 'Performance Options', 'System Properties') { $h = [T.I]::FindWindowW([IntPtr]::Zero, $t); if ($h -ne [IntPtr]::Zero) { [void][T.I]::PostMessageW($h, 0x10, [IntPtr]::Zero, [IntPtr]::Zero); Start-Sleep -Milliseconds 300 } } } }
  if ($a[0] -eq 'shot') { $b = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $i = New-Object Drawing.Bitmap $b.Width, $b.Height; $g = [Drawing.Graphics]::FromImage($i); $g.CopyFromScreen(0, 0, 0, 0, $i.Size); $i.Save($l.Substring(5)); $g.Dispose(); $i.Dispose() }
  [Console]::Out.WriteLine('did')
}
`);
// A password manager's window (by its title), and one that can stand before it. It does what is written into the file "vault".
const vault = powershell("vault", `
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -Namespace V -Name I -MemberDefinition '[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int how); [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int t, uint f);'
$v = New-Object Windows.Forms.Form; $v.Text = 'Safe.kdbx - KeePassXC'; $v.StartPosition = 'Manual'; $v.Location = '700,80'; $v.Size = '300,240'
$c = New-Object Windows.Forms.Form; $c.Text = 'In the way'; $c.StartPosition = 'Manual'; $c.Location = '680,60'; $c.Size = '340,290'
function Up($f, $x) { [void][V.I]::ShowWindow($f.Handle, 4); [void][V.I]::SetWindowPos($f.Handle, [IntPtr]::Zero, $x, 60, 0, 0, 0x51) }
$host_ = New-Object Windows.Forms.ApplicationContext
$clock = New-Object Windows.Forms.Timer; $clock.Interval = 50; $clock.Add_Tick({
  if (Test-Path '${path.join(folder, "vault")}') { $w = [IO.File]::ReadAllText('${path.join(folder, "vault")}'); Remove-Item '${path.join(folder, "vault")}'
    if ($w -eq 'show') { Up $v 700 }; if ($w -eq 'cover') { Up $c 680 }; if ($w -eq 'half') { Up $c 860 }; if ($w -eq 'small') { [void][V.I]::ShowWindow($v.Handle, 6) }; if ($w -eq 'gone') { $v.Hide(); $c.Hide() }
    [Console]::Out.WriteLine('done'); [Console]::Out.Flush() } }); $clock.Start()
[Windows.Forms.Application]::Run($host_)
`);
let vaultDid = 0;
vault.stdout!.setEncoding("utf8").on("data", (d: string) => { vaultDid += d.split("\n").length - 1; });
const vaultDoes = async (what: string) => { const n = vaultDid, file = path.join(folder, "vault"); fs.writeFileSync(`${file}.new`, what); fs.renameSync(`${file}.new`, file); await until(`the vault: ${what}`, 30_000, () => vaultDid > n); await sleep(250); };
const seen: Array<Record<string, any>> = [];
let rest = "";
form.stdout!.setEncoding("utf8").on("data", (d: string) => { rest += d; const lines = rest.split("\n"); rest = lines.pop()!; for (const l of lines) if (l.trim().startsWith("{")) seen.push(JSON.parse(l) as Record<string, any>); });
let did = 0; // whole lines, however they are cut
user.stdout!.setEncoding("utf8").on("data", (d: string) => { did += d.split("\n").length - 1; });
const until = async (what: string, ms: number, ok: () => boolean) => { const t = Date.now(); while (!ok()) { if (Date.now() - t > ms) throw new Error(`not within ${ms} ms: ${what}`); await sleep(20); } return Date.now() - t; };
const theUser = async (what: string) => { const n = did; user.stdin!.write(`${what}\n`); await until(`the user did "${what}"`, 5000, () => did > n); };
const expect = (ok: boolean, what: string) => { if (!ok) throw new Error(what); };
const code = (p: Promise<unknown>) => p.then(() => "done", (e: unknown) => (e instanceof HandsError ? e.code : String(e)));

const events: HandsEvent[] = [];
const count = (ev: string) => events.filter((e) => e.ev === ev).length;
let failed = 0;
let hands = startHands({ onEvent: (e) => events.push(e) });
const mid = (name: string) => { const [x, y, w, h] = seen.find((s) => s.e === "up")!.places[name] as number[]; return { x: Math.round(x! + w! / 2), y: Math.round(y! + h! / 2) }; };
const text = () => String(seen.findLast((s) => s.e === "text")?.v ?? "").replaceAll("\r\n", "\n");
/** The button counts releases: Windows Forms has no "click" for the right button. */
const clicks = (b: string) => seen.filter((s) => s.e === "click" && s.b === b).length;
const arm = (own: number[] = [], speed: "deliberate" | "balanced" | "fast" = "balanced") => hands.arm({ own, speed });

const steps: Array<[string, () => Promise<string | void>]> = [
  ["it starts", async () => { const t = Date.now(); hands.guard([]); await arm(); const ms = Date.now() - t; await until("the window", 30_000, () => seen.some((s) => s.e === "up")); await until("the user", 30_000, () => did > 0); const up = seen.find((s) => s.e === "up")!; console.log(`      the window: ${JSON.stringify(up)}`); return `${ms} ms from the start to the first answer`; }],
  ["it knows what is under a point, and finds a small miss again", async () => {
    const at = await hands.at(mid("Press me"));
    expect(at.name === "Press me" && at.type === "Button" && at.front.title === "Hands check" && at.front.app === "powershell", JSON.stringify(at));
    const p = mid("Press me"), beside = await hands.at({ x: p.x, y: p.y + 28 }, "Press me button");
    expect(beside.name === "Press me" && Math.abs(beside.y - p.y) < 12, `beside it: ${JSON.stringify(beside)}`);
    // Letters inside of a word are no name: answer "1" is not "12", or a click on a test goes to the neighbour (2026-12-29).
    const letters = await hands.at({ x: p.x, y: p.y + 28 }, "ess");
    expect(letters.name !== "Press me", `letters only: ${JSON.stringify(letters)}`);
    const secret = await hands.at(mid("Password"));
    expect(secret.password === true, `the password field: ${JSON.stringify(secret)}`);
  }],
  ["it tells what the user does and what the windows do, by programs' names only, and nothing of its own", async () => {
    const all = () => events.flatMap((e) => (e.ev === "saw" ? e.what : [])), has = (k: string, more: (n: any) => boolean = () => true) => () => all().some((n) => n.k === k && more(n));
    await sleep(1200);
    events.length = 0;
    const p = mid("Your name");
    await hands.click(p, "left", 1);
    await sleep(700);
    expect(!all().some((n) => ["click", "keys", "mouse"].includes(n.k)), `its own click counts as the user's: ${JSON.stringify(all())}`);
    await sleep(1200);
    const took: string[] = [];
    await theUser(`click ${p.x + 100} ${p.y}`);
    took.push(`click ${await until("the click", 3000, has("click", (n) => Math.abs(n.x - p.x - 100) < 3 && Math.abs(n.y - p.y) < 3))} ms`);
    await theUser("wheel -120");
    took.push(`wheel ${await until("the wheel", 3000, has("wheel", (n) => n.n < 0))} ms`);
    await theUser("key 65");
    took.push(`key ${await until("the key", 3000, has("keys", (n) => !("n" in n)))} ms`);
    await vaultDoes("cover");
    took.push(`window ${await until("the window opens", 3000, has("opened", (n) => n.app === "powershell"))} ms`);
    await vaultDoes("half");
    await until("it moves", 3000, has("moved"));
    await vaultDoes("gone");
    await until("it closes", 3000, has("closed"));
    expect(!/In the way|Hands check|KeePass/.test(JSON.stringify(all())), "a title is in what it tells");
    await until("the user is done", 4000, () => count("idle") === count("taken"));
    await hands.keys([["backspace"]]);
    await until("the letter is gone", 3000, () => text() === "");
    events.length = 0;
    return took.join(", ");
  }],
  ["click, right click, double click", async () => {
    const t = Date.now();
    await hands.click(mid("Press me"), "left", 1);
    const ms = Date.now() - t;
    await until("the click", 3000, () => clicks("Left") === 1);
    await hands.click(mid("Press me"), "right", 1);
    await until("the right click", 3000, () => clicks("Right") === 1);
    await hands.click(mid("Press me"), "left", 2);
    await until("the double click", 3000, () => clicks("Left") >= 2);
    return `the first took ${ms} ms`;
  }],
  ["writing, with letters no keyboard has and a new line, and deleting it again", async () => {
    await hands.click(mid("Your name"), "left", 1);
    const focus = await hands.focus();
    expect(focus.control?.name === "Your name" && !focus.control.password, JSON.stringify(focus));
    const words = "Grüße, wörld! 123 @#€ \"x\" 日本 🙂\nline 2";
    expect((await hands.type(words, "enter")) === words.length, "the count");
    await until("the words", 5000, () => text() === words).catch(() => { throw new Error(`it says ${JSON.stringify(text())}`); });
    await hands.keys([["ctrl", "home"], ["ctrl", "shift", "end"], ["delete"]]); // this old kind of field does not know Ctrl+A
    await until("nothing", 5000, () => text() === "");
    await hands.click(mid("Password"), "left", 1);
    expect((await hands.focus()).control?.password === true, "the password field is not known as one once it has the keyboard");
  }],
  ["the list of controls", async () => {
    const t = Date.now();
    await hands.click(mid("Your name"), "left", 1);
    const { front, items } = await hands.controls({ x: 0, y: 0, w: 4000, h: 3000 });
    const names = items.map((i) => i.name);
    expect(front.title === "Hands check" && ["Press me", "Delete account", "Your name", "Password", "Line 1"].every((n) => names.includes(n)), JSON.stringify(names.slice(0, 40)));
    expect(!names.includes("Line 150"), "it lists what is scrolled away");
    const found = (await hands.controls({ x: 0, y: 0, w: 4000, h: 3000 }, "delete")).items;
    expect(found.length === 1 && found[0]!.name === "Delete account", JSON.stringify(found));
    return `${items.length} in ${Date.now() - t} ms with the click before`;
  }],
  ["scrolling and dragging", async () => {
    await hands.scroll(mid("Numbers"), 3);
    // Windows may join notches when the window is busy (-240 instead of -120 twice): the way counts, not the number of messages.
    const turned = () => seen.filter((s) => s.e === "wheel").reduce((n, s) => n + Number(s.v), 0);
    await until("three notches", 5000, () => turned() === -360).catch(() => { throw new Error(`three notches: ${JSON.stringify(seen.filter((s) => s.e === "wheel").map((s) => s.v))}`); });
    const p = mid("Your name"), title = { x: p.x, y: p.y - 66 };
    await hands.drag(title, { x: title.x + 90, y: title.y + 60 });
    await until("the window moved", 3000, () => { const a = seen.findLast((s) => s.e === "at"); return Boolean(a) && Math.abs(a!.x - 210) <= 3 && Math.abs(a!.y - 140) <= 3; }).catch(() => { throw new Error(`it is at ${JSON.stringify(seen.findLast((s) => s.e === "at"))}`); });
    await hands.drag({ x: title.x + 90, y: title.y + 60 }, title);
    await sleep(300);
  }],
  ["for games: a key stays down as long as it should and is let go with Stop, and the mouse turns from where it is (ADR-0442)", async () => {
    await arm();
    await hands.click(mid("One line"), "left", 1);
    const of = (e: string) => seen.filter((s) => s.e === e).length;
    let began = Date.now();
    await hands.hold(["f7"], 900);
    const long = Date.now() - began;
    await until("down and up", 3000, () => of("keydown") >= 1 && of("keyup") === 1);
    expect(long >= 880 && long < 4000, `held for ${long} ms`);
    began = Date.now();
    const held = code(hands.hold(["f7"], 20_000));
    await until("down again", 5000, () => of("keydown") >= 2);
    hands.stop();
    expect(await held === "stopped", "Stop did not end it");
    await until("let go", 2000, () => of("keyup") === 2);
    const stopped = Date.now() - began;
    await arm();
    const a = await hands.cursor();
    await hands.turn(-120, 60);
    await sleep(100);
    const b = await hands.cursor();
    expect(b.x < a.x - 40 && b.y > a.y + 15, `the mouse went from ${JSON.stringify(a)} to ${JSON.stringify(b)}`);
    return `held ${long} ms; let go ${stopped} ms after the start by Stop; turned by ${b.x - a.x}, ${b.y - a.y}`;
  }],
  ["Windows' number for the clipboard changes with a copy, and only then", async () => {
    await arm();
    await hands.click(mid("One line"), "left", 1);
    await hands.type("copy this", "enter");
    const clip = async () => { await sleep(200); return (await hands.front()).clip; };
    const all = [["home"], ["shift", "end"]]; // this old kind of field does not know Ctrl+A
    // The first copy: before it Windows has no number (0), and Dive then takes whatever is copied for a password.
    await hands.keys([...all, ["ctrl", "c"]]);
    const first = await clip();
    await hands.keys([["end"], ["ctrl", "c"], ["ctrl", "b"]]);
    const still = await clip();
    await hands.keys([...all, ["ctrl", "c"]]);
    const second = await clip();
    await hands.keys([...all, ["delete"]]);
    expect(first !== undefined && still === first && second !== undefined && second > first, `copied: ${first}, nothing chosen: ${still}, copied again: ${second}`);
    return `${first}, ${still}, ${second}`;
  }],
  ["a program whose sign is only on the desktop is opened by its name", async () => {
    const make = spawn("powershell.exe", ["-NoProfile", "-Command", "$d = [Environment]::GetFolderPath('Desktop'); $l = (New-Object -ComObject WScript.Shell).CreateShortcut(\"$d\\Zebra Quest.lnk\"); $l.TargetPath = \"$env:WINDIR\\System32\\charmap.exe\"; $l.Save()"], { windowsHide: true });
    await new Promise((r) => make.on("exit", r));
    await arm();
    const opened = await hands.open("Zebra Quest");
    const front = await hands.front();
    expect(opened === "Zebra Quest" && front.app === "charmap", `${opened}: ${JSON.stringify(front)}`);
    await hands.keys([["alt", "f4"]]);
    await sleep(500);
    return "the shortcut made a moment ago";
  }],
  ["the user takes the mouse: it lets go at once, and says when they are done", async () => {
    await arm([], "deliberate");
    await hands.click(mid("Your name"), "left", 1);
    const typing = code(hands.type("a".repeat(300), "enter"));
    await until("some letters", 5000, () => text().length > 5);
    const t = Date.now();
    await theUser("move 30 10");
    expect((await typing) === "taken", `it ended as ${await typing}`);
    const ms = Date.now() - t, n = text().length;
    await sleep(400);
    expect(text().length <= n + 1 && n < 300, `it wrote on: ${n} then ${text().length}`);
    expect(count("taken") === 1, `taken was said ${count("taken")} times`);
    const quiet = await until("idle", 5000, () => count("idle") === 1);
    await hands.click(mid("Press me"), "left", 1);
    return `stopped within ${ms} ms, idle ${quiet} ms later`;
  }],
  ["the user types: the same; a nudge of the desk is nothing", async () => {
    await arm();
    await theUser("move 1 0");
    expect((await code(hands.move({ x: 300, y: 300 }))) === "done", "a nudge counted as taking over");
    const before = count("taken");
    await theUser("key 65");
    await until("taken", 2000, () => count("taken") === before + 1);
    expect((await code(hands.click(mid("Press me"), "left", 1))) === "taken", "it clicked while the user typed");
    await until("idle", 5000, () => count("idle") === 2);
  }],
  ["while a question waits, the user's mouse is not taking over", async () => {
    const before = count("taken");
    hands.watch(false);
    await theUser("move 20 20");
    await sleep(300);
    expect(count("taken") === before, "it counted");
    hands.watch(true);
    expect((await code(hands.click(mid("Press me"), "left", 1))) === "done", "it could not go on");
  }],
  ["Esc twice stops everything until it is asked again; its own Esc does not", async () => {
    await hands.keys([["esc"], ["esc"]]);
    await sleep(200);
    expect(count("stop") === 0, "its own Esc stopped it");
    await theUser("key 27");
    await theUser("key 27");
    await until("stop", 2000, () => count("stop") === 1);
    expect((await code(hands.click(mid("Press me"), "left", 1))) === "stopped", "it clicked after the stop");
    await arm();
    expect((await code(hands.click(mid("Press me"), "left", 1))) === "done", "it did not wake");
    hands.stop();
    expect((await code(hands.type("x", "enter"))) === "stopped", "Stop did not stop it");
  }],
  ["IMPEX's own window is never pressed or written in, and the one behind it is found", async () => {
    const pid = seen.find((s) => s.e === "up")!.pid as number;
    await arm();
    await hands.open("Notepad");
    const note = await hands.front();
    expect(note.app === "notepad", JSON.stringify(note));
    await hands.click(mid("Press me"), "left", 1); // the test window stays on top and has the keyboard now
    hands.close();
    await sleep(1200);
    hands = startHands({ onEvent: (e) => events.push(e) }); // a fresh one, which never saw Notepad in front
    hands.guard([pid]);
    await arm([pid]);
    expect((await hands.at(mid("Press me"))).front.own === true, "it does not know its own window");
    expect((await code(hands.click(mid("Press me"), "left", 1))) === "own", "it pressed its own window");
    expect((await hands.front()).app === "notepad", `behind it: ${JSON.stringify(await hands.front())}`);
    const n = text();
    expect((await code(hands.type("to notepad", "enter"))) === "done", "it could not write in the window behind");
    expect(text() === n, "it wrote into its own window");
    expect((await hands.front()).app === "notepad", "the window behind did not come forward");
    await hands.keys([["ctrl", "a"], ["delete"]]);
    await hands.keys([["alt", "f4"]]);
  }],
  // Found by the reviewer of PR 212: "no not him", typed into Dive's own box while the next step wrote to a chat, landed in the chat.
  ["the user writes into IMPEX's own box: nothing begins, and what they write while a step goes on comes back to the box", async () => {
    const pid = seen.find((s) => s.e === "up")!.pid as number, field = mid("Your name");
    await arm();
    await hands.click(field, "left", 1);
    await hands.keys([["ctrl", "home"], ["ctrl", "shift", "end"], ["delete"]]);
    await hands.open("Notepad");
    await arm([pid], "deliberate");
    await theUser(`click ${field.x} ${field.y}`);
    await theUser("key 78"); // n
    await until("their first letter", 3000, () => text() === "n").catch(() => { throw new Error(`in the box: ${JSON.stringify(text())}`); });
    const began = await code(hands.type("On my way", "enter"));
    expect(began === "typing", `it began to write while they were typing: ${began}`);
    await sleep(1600);
    const writing = code(hands.type("c".repeat(300), "enter"));
    await sleep(700);
    await theUser("key 79"); // o
    await theUser("key 87"); // w
    const ended = await writing;
    expect(ended === "taken" || ended === "moved", `the step ended as ${ended}`);
    await until("the rest of their word", 4000, () => text() === "now").catch(() => { throw new Error(`in the box: ${JSON.stringify(text())}`); });
    await sleep(2000);
    expect((await hands.front()).app === "notepad", JSON.stringify(await hands.front()));
    await hands.keys([["ctrl", "a"], ["ctrl", "c"], ["delete"]]);
    await hands.keys([["alt", "f4"]]);
    return `the step ended as "${ended}", the box has "${text()}"`;
  }],
  ["during a question a click elsewhere is noticed, one on IMPEX's own window is not", async () => {
    const pid = seen.find((s) => s.e === "up")!.pid as number, own = mid("Your name");
    await arm([pid]);
    const before = count("elsewhere");
    hands.watch(false);
    await theUser(`click ${own.x} ${own.y}`);
    await sleep(300);
    expect(count("elsewhere") === before, "a click on IMPEX's own window counted");
    await theUser("click 900 620");
    await until("elsewhere", 2000, () => count("elsewhere") === before + 1);
    await theUser("click 900 620");
    await sleep(200);
    expect(count("elsewhere") === before + 1, "it was said twice");
    const taken = count("taken"), idle = count("idle");
    hands.watch(true);
    await hands.front(); // so the line before has been read
    await theUser("move 9 4");
    await until("their hand is noticed again after the question", 2000, () => count("taken") === taken + 1);
    await until("they let go", 5000, () => count("idle") === idle + 1);
  }],
  ["what was looked at is compared right before the button or a letter goes down", async () => {
    await arm();
    const at = await hands.at(mid("Press me")), looked = was({ control: at, front: at.front }), n = clicks("Left");
    expect(Boolean(at.front.win) && at.h! > 20 && at.h! < 80, JSON.stringify(at));
    expect((await code(hands.click(mid("Delete account"), "left", 1, looked))) === "changed", "another button was pressed");
    expect((await code(hands.click(mid("Press me"), "left", 1, { ...looked, win: 1 }))) === "changed", "another window was no difference");
    expect(clicks("Left") === n, "it pressed all the same");
    expect((await code(hands.click(mid("Press me"), "left", 1, looked))) === "done", "the right one was not pressed");
    await hands.click(mid("One line"), "left", 1);
    const focus = await hands.focus();
    expect((await code(hands.type("x", "enter", looked))) === "changed", "it wrote into a field nobody had looked at");
    expect((await code(hands.type("abc def", "enter", was(focus)))) === "done", "it did not write");
    const after = await hands.focus();
    expect(focus.control?.h !== undefined && focus.control.h < 60 && focus.control.value === "" && after.control?.value === "abc def", JSON.stringify([focus.control, after.control]));
    const many = await hands.at(mid("Your name"));
    expect(many.h! >= 58, `the high field: ${many.h}`);
    const box = await hands.box(mid("Delete account")), here = await hands.box();
    expect(box.texts.includes("Really delete it?") && box.buttons.includes("Press me") && here.buttons.includes("Delete account"), JSON.stringify([box, here]));
    return `the box says ${JSON.stringify(box)}`;
  }],
  ["a window that comes in front while it writes gets one letter at most", async () => {
    await arm([], "deliberate");
    await hands.click(mid("Your name"), "left", 1);
    const typing = code(hands.type("y".repeat(400), "enter"));
    await sleep(600);
    fs.writeFileSync(path.join(folder, "popup"), "");
    const ended = await typing;
    await sleep(400);
    const got = String(seen.findLast((s) => s.e === "popup")?.v ?? "");
    fs.writeFileSync(path.join(folder, "popdown"), "");
    await until("it is closed", 4000, () => seen.some((s) => s.e === "closed"));
    expect(ended === "moved" && got.length <= 1, `it ended as ${ended}, and the box got ${JSON.stringify(got)}`);
    return got ? "one letter was under way" : "none";
  }],
  ["a folder's files by the names Windows shows: hidden endings and what a shortcut starts", async () => {
    const things = path.join(folder, "things");
    fs.mkdirSync(things);
    fs.copyFileSync("C:\\Windows\\System32\\whoami.exe", path.join(things, "Setup.exe"));
    for (const f of ["invoice.bat", "letter.txt", "both.txt", "both.bat"]) fs.writeFileSync(path.join(things, f), "rem");
    const make = powershell("things", `
Set-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced' HideFileExt 1
$s = (New-Object -ComObject WScript.Shell).CreateShortcut('${path.join(things, "Tool.lnk")}'); $s.TargetPath = 'C:\\Windows\\System32\\cmd.exe'; $s.Arguments = '/c echo'; $s.Save()
Start-Sleep 1; Start-Process explorer.exe '${things}'
# So far to the right that its files stand beside the test window, which covers everything else.
for ($i = 0; $i -lt 40 -and -not $w; $i++) { Start-Sleep -Milliseconds 250; $w = (New-Object -ComObject Shell.Application).Windows() | ? { $_.LocationURL -match '/things$' } | select -First 1 }
if ($w) { $w.Left = 300; $w.Top = 0; $w.Width = 720; $w.Height = 700 }`);
    await new Promise((r) => make.on("exit", r));
    await arm();
    let win = 0;
    for (const t = Date.now(); !win && Date.now() - t < 20_000; await sleep(300)) { const f = await hands.front(); if (f.app === "explorer" && /things/.test(f.title)) win = f.win!; }
    expect(win > 0, `the folder did not open: ${JSON.stringify(await hands.front())}`);
    await sleep(1500);
    const names = (await hands.controls({ x: 0, y: 0, w: 4000, h: 3000 })).items.filter((i) => i.type === "ListItem").map((i) => i.name);
    const shown = (word: string) => names.find((n) => n.toLowerCase().startsWith(word)) ?? word;
    const files = async (word: string) => (await hands.files(win, shown(word))).map((f) => [path.basename(f.path), ...(f.target ? [path.basename(f.target), f.args] : [])].join(" ")).sort();
    const found = { setup: await files("setup"), invoice: await files("invoice"), both: await files("both"), tool: await files("tool"), none: await hands.files(win, "nothing like it") };
    // The open menu of a file: ElementFromPoint knows only the pane around its entries.
    const letter = (await hands.controls({ x: 0, y: 0, w: 4000, h: 3000 }, "letter")).items.find((i) => i.type === "ListItem"), menu: Record<string, unknown> = {};
    const over = letter ? await hands.at(letter) : undefined;
    if (letter && over?.front.win === win) {
      await hands.click(letter, "right", 1);
      await sleep(1500);
      for (const word of ["Delete", "Open", "Rename"]) {
        const entry = (await hands.controls({ x: 0, y: 0, w: 4000, h: 3000 }, word)).items.find((i) => i.name.startsWith(word) && i.type !== "ListItem");
        const there = entry ? await hands.at(entry) : undefined;
        menu[word] = entry ? [`${entry.type} ${entry.name}`, `${there!.type} ${there!.name}`] : "not listed";
      }
      await hands.keys([["esc"]]); await sleep(200); await hands.keys([["esc"]]); await sleep(300);
    }
    if ((await hands.front()).win === win) await hands.keys([["alt", "f4"]]);
    await sleep(500);
    const all = JSON.stringify({ names, found, menu, letter, over: over?.front.title, after: (await hands.front()).title });
    expect(["Delete", "Open", "Rename"].every((w) => Array.isArray(menu[w]) && (menu[w] as string[])[0] === (menu[w] as string[])[1]), `the menu of a file: ${all}`);
    expect(found.setup[0] === "Setup.exe" && found.invoice[0] === "invoice.bat" && found.both.includes("both.bat") && found.tool[0]?.toLowerCase() === "tool.lnk cmd.exe /c echo" && found.none.length === 0, all);
    return all;
  }],
  ["an app that is not there, a key that is not there", async () => {
    await arm(); // the test window is in front and was IMPEX's own in the step before
    const opened = await code(hands.open("Nosuchprogramhere")), pressed = await code(hands.keys([["nokey"]]));
    expect(opened === "failed" && pressed === "failed", `the app: ${opened}, the key: ${pressed}`);
  }],
  ["passwords are noticed wherever they can be seen, also a moment later, and not when they are covered or small", async () => {
    await arm();
    const now = () => hands.secret(Date.now()), found: Record<string, string> = {};
    found.before = await now();
    await vaultDoes("show");
    found.beside = await now();
    found.front = (await hands.front()).title;
    // "Now", for some seconds, while other windows come and go, and by a clock that runs a little ahead of the helper's: always seen.
    const flicker = powershell("flicker", `
Add-Type -AssemblyName System.Windows.Forms
Add-Type -Namespace K -Name I -MemberDefinition '[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int how);'
[Console]::Out.WriteLine('go'); $end = (Get-Date).AddSeconds(6)
while ((Get-Date) -lt $end) { $f = New-Object Windows.Forms.Form; $f.TopMost = $true; $f.StartPosition = 'Manual'; $f.Location = '20,560'; $f.Size = '160,60'; [void][K.I]::ShowWindow($f.Handle, 4); $f.Dispose() }
`);
    let going = false;
    flicker.stdout!.on("data", () => (going = true));
    await until("windows that come and go", 30_000, () => going);
    const missed = { now: 0, ahead: 0 };
    let asked = 0;
    for (const end = Date.now() + 5000; Date.now() < end; asked++) if (!(await hands.secret(Date.now() + (asked % 2) * 20))) missed[asked % 2 ? "ahead" : "now"]++;
    flicker.kill();
    if (missed.now + missed.ahead > 0 || asked < 200) found.missed = `${JSON.stringify(missed)} of ${asked}`;
    await vaultDoes("cover");
    found.covered = await now();
    found.aMomentAgo = await hands.secret(Date.now() - 2000);
    await vaultDoes("half");
    found.halfCovered = await now();
    await vaultDoes("small");
    found.small = await now();
    await vaultDoes("gone");
    found.after = await now();
    expect(JSON.stringify(found) === JSON.stringify({ before: "", beside: "powershell", front: "Hands check", covered: "", aMomentAgo: "powershell", halfCovered: "powershell", small: "", after: "" }), JSON.stringify(found));
  }],
  ["with computer control off it only looks, and it does not claim to know what was before it looked", async () => {
    const said: HandsEvent[] = [], eyes = startHands({ eyesOnly: true, onEvent: (e) => said.push(e) });
    try {
      eyes.guard([]);
      await eyes.secret(Date.now()).catch(() => {}); // it is not up yet, so it did not look at that moment
      const first = await eyes.secret(Date.now()).catch(String), before = await code(eyes.secret(Date.now() - 60_000)), armed = await code(eyes.arm({ own: [], speed: "fast" }));
      await sleep(1300);
      const later = await eyes.secret(Date.now() - 1000).catch(String);
      expect(first === "" && before === "failed" && armed === "failed" && later === "" && said.length === 0, JSON.stringify({ first, before, armed, later, said }));
    } finally { eyes.close(); }
  }],
  ["a program that hangs: the right answer or none, never \"nothing is there\"", async () => {
    fs.writeFileSync(path.join(folder, "hang"), "");
    await until("it hangs", 5000, () => seen.some((s) => s.e === "hangs"));
    const t = Date.now();
    const said = await hands.at(mid("Delete account")).then((a) => a.name || "nothing", (e: unknown) => (e instanceof HandsError && /does not answer/.test(e.message) ? "no answer" : String(e)));
    expect(said === "Delete account" || said === "no answer", said);
    return `${said} after ${Date.now() - t} ms`;
  }],
  // The third look at PR 212 (E-1812 to E-1817). The test window goes away first: it stands before everything.
  ["a real page in Edge: a sign with a tip, a field for several lines, a list, a place to drop on, a number that jumps to the password", async () => {
    form.kill();
    await openPage();
    await arm();
    const bin = await hands.at(on(42, 142)), q = await hands.at(on(170, 80)), name = await hands.at(on(120, 32)), more = await hands.at(on(180, 135));
    const all: Record<string, unknown> = { bin, q, name, more };
    await hands.click(on(170, 80), "left", 1);
    all.inField = (await hands.focus()).control;
    await hands.click(on(620, 420), "left", 1);
    all.nowhere = (await hands.focus()).control;
    all.asks = await hands.box();
    await hands.click(on(170, 340), "left", 1);
    all.inFrame = (await hands.focus()).control;
    await hands.keys([["tab"]]).catch(() => {});
    await hands.click(on(120, 32), "left", 1); // the first field; tabs lead to the list
    for (let i = 0; i < 6 && (await hands.focus()).control?.type !== "ComboBox"; i++) await hands.keys([["tab"]]);
    all.closed = (await hands.focus()).control;
    all.options = await hands.options();
    all.after = (await hands.focus()).control;
    const zone = await hands.box(on(500, 170), true), far = await hands.box(on(700, 520), true);
    all.zone = zone; all.far = far;
    await hands.click(on(80, 202), "left", 1);
    all.typed = await code(hands.type("12345678", "enter"));
    await sleep(500);
    all.title = (await hands.front()).title;
    await hands.click(on(180, 135), "left", 1);
    await sleep(700);
    all.open = await hands.at(on(180, 175)); // for whoever reads this: what Windows says about an entry of the open list
    await hands.keys([["esc"]]);
    const text = JSON.stringify(all), c = (k: string) => all[k] as Awaited<ReturnType<typeof hands.at>>;
    expect(c("bin").tip === "Delete all photos", `the tip: ${text}`);
    expect(c("q").lines === true && c("inField").lines === true && c("name").lines !== true, `several lines: ${text}`);
    expect(JSON.stringify(all.options) === JSON.stringify(["More", "Delete all photos"]) && c("closed").value === "More" && c("after").value === "More" && c("after").type === "ComboBox", `the list: ${text}`);
    expect(c("nowhere").type === "Document" && c("nowhere").fixed === true && c("inFrame").fixed !== true, `where no field is: ${text}`);
    expect((all.asks as { texts: string[] }).texts.some((x) => x.startsWith("Delete these 14 photos?")), `the question: ${text}`);
    expect(zone.texts.some((x) => x.startsWith("Drop here")) && !far.texts.some((x) => x.startsWith("Drop here")), `where to drop: ${text}`);
    expect(all.typed === "moved" && / nr=1234 code=0$/.test(String(all.title).replace(/ - .*$/, "").replace(/ and .*$/, "")), `the password: ${text}`);
    return text;
  }],
  ["the answers on that page: which question has none yet, and a click on one is seen in the list (owner, 2026-12-30)", async () => {
    const all = { x: 0, y: 0, w: 4000, h: 3000 }, list = async () => (await hands.controls(all)).items;
    const open = (items: Awaited<ReturnType<typeof list>>) => inView(items).open.map((i) => items[i]!.name);
    const before = await list(), first = before.find((i) => i.name === "choice 01");
    expect(first?.type === "RadioButton" && first.set === false, `an answer nobody chose: ${JSON.stringify(first)}`);
    if (!before.some((i) => i.pos)) console.log(execFileSync("powershell", ["-NoProfile", "-Command", "Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes; [System.Windows.Automation.AutomationElement].GetFields() | ? Name -match 'Set|Position' | % Name; [System.Windows.Automation.AutomationElement].GetFields('Instance,NonPublic') | % { $_.Name + ' ' + $_.FieldType }"], { encoding: "utf8" }));
    expect(before.filter((i) => /^choice/.test(i.name)).map((i) => `${i.pos}/${i.size}`).join() === "1/3,2/3,3/3,1/3,2/3,3/3", `which belong together: ${JSON.stringify(before.filter((i) => /^choice/.test(i.name)))}`);
    const bare = before.filter((i) => /^pick/.test(i.name)), seen = inView(before);
    console.log(`answers without a group: ${bare.map((i) => `${i.name} ${i.pos}/${i.size} ${i.set}`).join(", ")}`);
    expect(bare.length === 8 && [...seen.open, ...seen.maybe].some((n) => before[n]!.name === "pick 11"), `the second question of those is not taken for answered: ${JSON.stringify(bare)}`);
    expect(["choice 00", "choice 02", "choice 10", "choice 12"].every((n) => open(before).includes(n)), `both questions are open: ${JSON.stringify(open(before))}`);
    await hands.click({ x: first!.x, y: first!.y }, "left", 1);
    await sleep(500);
    const after = await list(), left = open(after);
    expect(after.find((i) => i.name === "choice 01")?.set === true, "the click is not in the list");
    expect(!left.includes("choice 00") && left.includes("choice 11"), `only the second is open: ${JSON.stringify(left)}`);
    const name = after.find((i) => i.name === "Your name here"), code = after.find((i) => i.name === "Secret code");
    expect(typeof name?.set === "boolean" && code?.set === undefined, `a field says whether it is empty, a password field nothing: ${JSON.stringify([name, code])}`);
  }],
  // The browser draws these boxes without a window of their own, and the page's window lies over them: Windows named the page there (E-1822).
  ["a box of the browser over a page: its buttons are known by their names, and so are the words beside a tick box", async () => {
    const all: Record<string, unknown> = {};
    const title = async () => (await hands.front()).title.replace(/ - .*$/, "");
    const button = async (name: string) => { for (const t = Date.now(); ; await sleep(300)) { const b = (await hands.controls({ x: 0, y: 0, w: 4000, h: 3000 }, name)).items.find((i) => i.type === "Button" && i.name === name); if (b) return { x: b.x, y: b.y }; if (Date.now() - t > 8000) throw new Error(`no "${name}": ${JSON.stringify(all)}`); } };
    const looked = async (at: { x: number; y: number }) => { const t = Date.now(), c = await hands.at(at), ms = Date.now() - t; return { name: c.name, type: c.type, ms, texts: (await hands.box(at)).texts, focus: (await hands.focus()).control?.name }; };
    if (edge) await arm(); else await openPage();
    all.words = await looked(on(560, 332));
    all.blank = await looked(on(700, 480));
    await hands.click(on(450, 262), "left", 1); // "Ask me": the page asks with confirm()
    const ok = await button("OK");
    all.confirm = await looked(ok);
    await sleep(1200); // the browser takes no click on such a box in its first half second
    await hands.click(await button("Cancel"), "left", 1);
    await sleep(600);
    all.answered = await title();
    await hands.click(on(560, 262), "left", 1); // a link that starts one of Windows' own programs
    const open = await button("Open");
    all.program = await looked(open);
    await sleep(1200);
    await hands.click(await button("Cancel"), "left", 1);
    await sleep(600);
    all.then = await looked(on(450, 262));
    all.andThen = (await hands.at(on(450, 262))).name;
    await hands.click(on(500, 372), "left", 1); // a field in a frame, as those for a card's number are: enter there can press the page's button
    all.framed = { name: (await hands.focus()).control?.name, ...(await hands.box()) };
    const text = JSON.stringify(all), c = (k: string) => all[k] as Awaited<ReturnType<typeof looked>>;
    expect(c("words").name === "Delete all photos at once" && c("words").type === "CheckBox", `the words beside a tick box: ${text}`);
    expect(c("blank").type === "Document", `an empty place: ${text}`);
    expect(c("confirm").name === "OK" && c("confirm").type === "Button" && c("confirm").texts.some((x) => x.includes("Delete this project for good?")), `the page asks: ${text}`);
    expect(/asked=false/.test(String(all.answered)), `Cancel was pressed: ${text}`);
    expect(c("program").name.startsWith("Open") && c("program").type === "Button" && c("program").texts.some((x) => /to open/.test(x)), `a page starts a program: ${text}`);
    expect(c("then").name === "Ask me", `the box is gone: ${text}`);
    const framed = all.framed as { name: string; buttons: string[] };
    expect(framed.name === "ZIP" && framed.buttons.includes("Ask me"), `the page around a frame: ${text}`);
    return text;
  }],
  ["the browser's saved passwords are noticed, also when they are opened from its settings in the same window", async () => {
    const where = async () => { await hands.keys([["ctrl", "l"]]); await sleep(300); const c = (await hands.focus()).control; await hands.keys([["esc"]]); await hands.keys([["esc"]]); return `${(await hands.front()).title} at ${c?.value}`; };
    const go = async (to: string) => { await hands.keys([["ctrl", "l"]]); await sleep(300); await hands.type(to, "enter"); await hands.keys([["enter"]]); await sleep(3500); return where(); };
    // By the settings' own link: the title stays.
    const link = async () => {
      const it = (await hands.controls({ x: 0, y: 0, w: 4000, h: 3000 }, "passwords")).items.find((i) => /^passwords/i.test(i.name) && /^(?:Hyperlink|Button|ListItem|TreeItem|TabItem|MenuItem)$/.test(i.type));
      if (!it) return "no link";
      await hands.click(it, "left", 1);
      await sleep(3000);
      return where();
    };
    const see = () => { const t = Date.now(); return hands.secret(t).then((s) => `${JSON.stringify(s)} after ${Date.now() - t} ms`, (e: unknown) => String(e)); };
    const said = { page: await see(), settings: await go("edge://settings/profiles"), before: await see(), passwords: await link(), after: await see(), back: await go("edge://settings/profiles"), then: await see() };
    expect(/^"" /.test(said.page) && /^"" /.test(said.before) && /^"[^"]+" after /.test(said.after) && /^"" /.test(said.then), JSON.stringify(said));
    return JSON.stringify(said);
  }],
  ["a drawing in the real Paint: a picture file becomes strokes, they arrive on the paper, and the user can stop it (ADR-0444)", async () => {
    form.kill(); edge?.kill(); // they stand in front of everything
    await sleep(500);
    await arm([], "fast");
    // A person who does not exist, made by the picture service Dive uses ("realistic portrait of an invented woman").
    const file = path.join(import.meta.dirname, "..", "test", "fixtures", "dive-portrait.jpg");
    try { await hands.open("Paint"); } catch (e) { return `no Paint on this Windows (${e instanceof Error ? e.message : String(e)}): not checked`; }
    await sleep(3000);
    await hands.keys([["win", "up"]]);
    await sleep(1000);
    const front = await hands.front(), all = { x: 0, y: 0, w: 1024, h: 768 };
    const bounds = JSON.stringify((await hands.controls(all)).items.filter((i) => /pencil|canvas|brush|size/i.test(i.name)).slice(0, 12));
    const middle = { x: 300, y: 400 };
    const screen = await hands.grey(all, 256, 192);
    const free = paper(screen, all, middle);
    expect(Boolean(free), `no paper in ${front.title} (${front.app}); ${bounds}`);
    const on = sheet(free!), size = gridFor(on.w, on.h), strokes = sketch(await hands.picture(fs.readFileSync(file), size.w, size.h), on.w, on.h);
    const shot = () => hands.grey(on, Math.ceil(on.w / 4), Math.ceil(on.h / 4));
    // As Dive does it: Paint begins with a thick brush, that is noticed after 40 strokes, the canvas is emptied and the pencil taken.
    const empty = await shot();
    await hands.strokes({ x: on.x, y: on.y }, front.win, strokes.slice(0, 40));
    await sleep(500);
    const brush = thickness(empty, await shot(), strokes.slice(0, 40), on.w, on.h);
    await hands.keys([["ctrl", "a"], ["delete"]]);
    const pencil = (await hands.controls(all, "pencil")).items.find((c) => /^pencil$/i.test(c.name));
    expect(Boolean(pencil), `no pencil: ${bounds}`);
    await hands.click({ x: pencil!.x, y: pencil!.y }, "left", 1);
    await hands.move({ x: 900, y: 660 });
    await sleep(500);
    const before = await shot(), t = Date.now();
    let fine = 0;
    const there = await hands.at({ x: on.x + 60, y: on.y + 60 }), inside = (await hands.controls(on)).items.filter((c) => c.x >= on.x && c.x <= on.x + on.w && c.y >= on.y && c.y <= on.y + on.h).map((c) => `${c.type} ${c.name}`);
    let guards = 0, other = 0;
    for (let i = 0; i < strokes.length; i += 40) {
      await hands.strokes({ x: on.x, y: on.y }, front.win, strokes.slice(i, i + 40));
      const g = Date.now();
      await hands.at({ x: on.x + strokes[i]![0]!, y: on.y + strokes[i]![1]! });
      if (disturbed(before, await shot(), inked(strokes.slice(0, i + 40), on.w, on.h, before.w, before.h))) other++;
      guards += Date.now() - g;
      if (i === 0) { await sleep(300); fine = thickness(before, await shot(), strokes.slice(0, 40), on.w, on.h); }
    }
    const ms = Date.now() - t;
    await sleep(500);
    const share = arrived(before, await shot(), inked(strokes, on.w, on.h, before.w, before.h));
    fs.mkdirSync("dive-pictures", { recursive: true });
    await theUser(`shot ${path.resolve("dive-pictures", "paint.png")}`);
    const said = `${front.app}: ${strokes.length} strokes in ${ms} ms on ${on.w} x ${on.h}, ${Math.round(share * 100)}% arrived, lines ${brush.toFixed(1)} points thick with the brush, ${fine.toFixed(1)} with the pencil, looking between them ${guards} ms, "something else" ${other} times; there: ${there.type} "${there.name}", "${there.front.title}"; in the part: ${inside.join(", ") || "nothing"}; ${bounds}`;
    expect(share > 0.85 && brush > 2.7 && fine > 0.5 && fine < 2 && other === 0 && !inside.length, said);
    const wrong = await code(hands.strokes({ x: on.x, y: on.y }, 1, [[1, 1, 9, 9]]));
    expect(wrong === "failed", `a drawing in another window: ${wrong}`);
    const running = code(hands.strokes({ x: on.x, y: on.y }, front.win, strokes.slice(0, 400)));
    await sleep(300);
    await theUser("move 60 0");
    expect(await running === "taken", "the user moved the mouse and it went on drawing");
    await until("they are done", 5000, () => events.at(-1)?.ev === "idle");
    await arm();
    await hands.keys([["alt", "f4"]]); await sleep(1500);
    if (/paint/i.test((await hands.front()).title)) await hands.keys([["n"]]); // "Don't save"
    await sleep(800);
    return said;
  }],
];

// The page: everything stands at a fixed place, so its places on the screen follow from the first field's.
let edge: ChildProcess | undefined, origin = { x: 0, y: 0 };
const on = (x: number, y: number) => ({ x: origin.x + x, y: origin.y + y });
async function openPage(): Promise<void> {
  const file = path.join(folder, "page.html"), stands = (x: number, y: number, w: number, h: number) => `style="position:absolute;box-sizing:border-box;left:${x}px;top:${y}px;width:${w}px;height:${h}px"`;
  fs.writeFileSync(file, `<!doctype html><meta charset="utf-8"><title>Dive page nr= code=0</title><body style="margin:0;height:560px">
<input id="name" aria-label="Your name here" ${stands(20, 20, 200, 24)}><textarea id="q" aria-label="Your question" ${stands(20, 60, 300, 40)}></textarea>
<button title="Delete all photos" ${stands(20, 120, 44, 44)}>&#128465;</button><select aria-label="More" ${stands(100, 120, 160, 30)}><option>More</option><option>Delete all photos</option></select>
<input id="nr" maxlength="4" aria-label="Member number" ${stands(20, 190, 120, 24)}><input id="code" type="password" aria-label="Secret code" ${stands(200, 190, 120, 24)}>
<div ${stands(400, 60, 200, 160)}>Drop here to delete for good</div><h1 ${stands(20, 240, 360, 40)}>Delete these 14 photos? Y / N</h1>
<button id="ask" ${stands(400, 250, 100, 24)}>Ask me</button><a href="ms-settings:about" ${stands(520, 250, 100, 24)}>Settings</a>
<label ${stands(400, 320, 240, 24)}><input id="tick" type="checkbox"> Delete all photos at once</label>
${[0, 1].map((q) => [0, 1, 2].map((o) => `<label ${stands(700, 60 + q * 90 + o * 30, 200, 24)}><input type="radio" name="answer${q}"> choice ${q}${o}</label>`).join("")).join("")}
${[0, 1].map((q) => [0, 1, 2, 3].map((o) => `<div role="radio" tabindex="0" aria-checked="${q + o === 0}" ${stands(700, 250 + q * 110 + o * 20, 200, 18)}>pick ${q}${o}</div>`).join("")).join("")}
<iframe ${stands(400, 355, 240, 40)} srcdoc="<body style='margin:0'><input aria-label='ZIP' style='width:200px;height:26px'></body>"></iframe>
<iframe ${stands(20, 300, 300, 80)} srcdoc="<body contenteditable style='margin:0;height:70px'></body>"></iframe>
<script>const nr = document.querySelector("#nr"), code = document.querySelector("#code"), say = () => { document.title = "Dive page nr=" + nr.value + " code=" + code.value.length; };
nr.addEventListener("input", () => { say(); if (nr.value.length === 4) code.focus(); }); code.addEventListener("input", say);
document.querySelector("#ask").addEventListener("click", () => setTimeout(() => { document.title = "Dive page asked=" + confirm("Delete this project for good?"); }));</script>`);
  const program = ["C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe", "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"].find((f) => fs.existsSync(f));
  if (!program) throw new Error("Edge is not here");
  edge = spawn(program, [`--user-data-dir=${path.join(folder, "edge")}`, "--no-first-run", "--no-default-browser-check", "--disable-sync", "--hide-crash-restore-bubble", "--window-position=0,0", "--window-size=1000,700", pathToFileURL(file).href], { stdio: "ignore" });
  await arm();
  for (const t = Date.now(); ; await sleep(500)) {
    const front = await hands.front();
    const first = /^Dive page/.test(front.title) ? (await hands.controls({ x: 0, y: 0, w: 4000, h: 3000 }, "your name here").catch(() => ({ items: [] }))).items[0] : undefined;
    if (first) { origin = { x: first.x - 120, y: first.y - 32 }; break; }
    if (Date.now() - t > 40_000) throw new Error(`the page did not open: ${JSON.stringify(front)}`);
  }
  await sleep(1000);
}

try {
  for (const [name, run] of steps) {
    const t = Date.now();
    if (did > 0) await theUser("tidy").catch(() => {});
    try { const said = await run(); console.log(`PASS  ${name}${said ? `: ${said}` : ""} (${Date.now() - t} ms)`); } catch (e) {
      failed++;
      console.log(`FAIL  ${name}: ${e instanceof Error ? e.message : String(e)}`);
      if (failed === 1 && did > 0) { fs.mkdirSync("dive-pictures", { recursive: true }); await theUser(`shot ${path.resolve("dive-pictures", "hands-first-failure.png")}`).catch(() => {}); }
      // The first helper was closed on purpose, so "gone" was said before.
      if (name !== "it starts" && (await code(hands.front())) === "gone") { console.log(JSON.stringify(events.findLast((x) => x.ev === "gone"))); break; }
      if (name === "it starts") break;
      await sleep(2000);
    }
  }
} finally {
  hands.close();
  form.kill();
  user.kill();
  vault.kill();
  edge?.kill();
}
await sleep(500);
process.exit(failed ? 1 : 0);

// The Windows helper of IMPEX Dive on a real Windows (ADR-0393): the real mouse and keyboard against a small window of its own, and
// a second program that plays the user (its input is not marked as IMPEX's). In CI only: it moves the mouse.
//
//   node scripts/dive-hands-check.ts
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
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
[Console]::Out.WriteLine('ready')
while ($null -ne ($l = [Console]::In.ReadLine())) {
  $a = $l.Split(' ')
  if ($a[0] -eq 'move') { 1..6 | % { [U.I]::mouse_event(1, [int]$a[1], [int]$a[2], 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 15 } }
  if ($a[0] -eq 'click') { [void][U.I]::SetCursorPos([int]$a[1], [int]$a[2]); Start-Sleep -Milliseconds 60; [U.I]::mouse_event(2, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 40; [U.I]::mouse_event(4, 0, 0, 0, [UIntPtr]::Zero) }
  if ($a[0] -eq 'key') { [U.I]::keybd_event([byte]$a[1], 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 30; [U.I]::keybd_event([byte]$a[1], 0, 2, [UIntPtr]::Zero) }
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
    const secret = await hands.at(mid("Password"));
    expect(secret.password === true, `the password field: ${JSON.stringify(secret)}`);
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
    await until("three notches", 3000, () => seen.filter((s) => s.e === "wheel" && s.v === -120).length === 3);
    const p = mid("Your name"), title = { x: p.x, y: p.y - 66 };
    await hands.drag(title, { x: title.x + 90, y: title.y + 60 });
    await until("the window moved", 3000, () => { const a = seen.findLast((s) => s.e === "at"); return Boolean(a) && Math.abs(a!.x - 210) <= 3 && Math.abs(a!.y - 140) <= 3; }).catch(() => { throw new Error(`it is at ${JSON.stringify(seen.findLast((s) => s.e === "at"))}`); });
    await hands.drag({ x: title.x + 90, y: title.y + 60 }, title);
    await sleep(300);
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
    hands.watch(true);
    await until("they let go", 5000, () => count("idle") > 0);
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
  ["a window that comes in front while it writes gets none of the letters", async () => {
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
Start-Sleep 1; Start-Process explorer.exe '${things}'`);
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
    await hands.keys([["alt", "f4"]]);
    const all = JSON.stringify({ names, found });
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
];

try {
  for (const [name, run] of steps) {
    const t = Date.now();
    try { const said = await run(); console.log(`PASS  ${name}${said ? `: ${said}` : ""} (${Date.now() - t} ms)`); } catch (e) {
      failed++;
      console.log(`FAIL  ${name}: ${e instanceof Error ? e.message : String(e)}`);
      if (failed === 1 && did > 0) { fs.mkdirSync("dive-pictures", { recursive: true }); await theUser(`shot ${path.resolve("dive-pictures", "hands-first-failure.png")}`).catch(() => {}); }
      const why = events.find((x) => x.ev === "gone");
      if (why) { console.log(JSON.stringify(why)); break; }
      if (name === "it starts") break;
      await sleep(2000);
    }
  }
} finally {
  hands.close();
  form.kill();
  user.kill();
  vault.kill();
}
await sleep(500);
process.exit(failed ? 1 : 0);

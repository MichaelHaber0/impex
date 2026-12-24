// The hands of IMPEX Dive (ADR-0393). Started by src/dive/hands.ts through Windows PowerShell 5.1, so this is C# 5: no string
// interpolation, no "?.", no expression bodies. JSON lines in, JSON lines out; it ends when its input ends.
//
// What it does: moves the mouse, clicks, types, presses keys, reads the controls Windows describes to screen readers, starts apps.
// What it watches: whether a mouse move or a key came from the user and not from here (then it lets go at once), and Esc pressed twice
// within a second (then nothing moves until IMPEX is asked again). It never keeps or passes on which key was pressed.
using System;
using System.Collections;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Automation;

public class HandsProblem : Exception
{
    public readonly string Code;
    public HandsProblem(string message, string code) : base(message) { Code = code; }
}

public static class ImpexHands
{
    // ---------- Windows ----------
    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X, Y; }
    [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx, dy; public uint data, flags, time; public IntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort vk, scan; public uint flags, time; public IntPtr extra; }
    [StructLayout(LayoutKind.Explicit)] struct UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
    [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public UNION u; }
    [StructLayout(LayoutKind.Sequential)] struct MSLL { public POINT pt; public uint data, flags, time; public IntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] struct KBLL { public uint vk, scan, flags, time; public IntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] struct MSG { public IntPtr hwnd; public uint message; public IntPtr w, l; public uint time; public POINT pt; }
    delegate IntPtr HookProc(int code, IntPtr w, IntPtr l);
    [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetTopWindow(IntPtr h);
    [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
    [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int index);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int what, out int value, int size);
    [DllImport("dwmapi.dll", EntryPoint = "DwmGetWindowAttribute")] static extern int DwmGetWindowBounds(IntPtr h, int what, out RECT value, int size);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("gdi32.dll")] static extern IntPtr CreateRectRgn(int l, int t, int r, int b);
    [DllImport("gdi32.dll")] static extern int CombineRgn(IntPtr into, IntPtr a, IntPtr b, int how);
    [DllImport("gdi32.dll")] static extern int GetRgnBox(IntPtr rgn, out RECT box);
    [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr o);
    [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern short VkKeyScan(char c);
    [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint type);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
    [DllImport("user32.dll", SetLastError = true)] static extern IntPtr SetWindowsHookEx(int id, HookProc p, IntPtr mod, uint thread);
    [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr h, int code, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern int GetMessage(out MSG m, IntPtr h, uint min, uint max);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr c);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr GetModuleHandle(string name);
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
    [DllImport("advapi32.dll", SetLastError = true)] static extern bool OpenProcessToken(IntPtr p, uint access, out IntPtr token);
    [DllImport("advapi32.dll", SetLastError = true)] static extern bool GetTokenInformation(IntPtr t, int cls, out int value, int size, out int returned);

    const uint MOVE = 1, L_DOWN = 2, L_UP = 4, R_DOWN = 8, R_UP = 16, WHEEL = 0x800, VIRTUALDESK = 0x4000, ABSOLUTE = 0x8000;
    const uint KEY_EXTENDED = 1, KEY_UP = 2, KEY_UNICODE = 4;
    /** Written into every input sent from here: how the watchers know it from the user's, also from a remote-control program's. */
    static readonly IntPtr MINE = new IntPtr(0x1D1BE);

    // ---------- state ----------
    static volatile bool armed, stopped, taken, watching = true;
    static int speed = 1; // 0 deliberate, 1 balanced, 2 fast
    static HashSet<uint> own = new HashSet<uint>();
    static IntPtr lastOutside = IntPtr.Zero; // the last window in front that is not IMPEX's
    static long lastUser; // when the user last moved or typed (Stopwatch ticks)
    static readonly BlockingCollection<string> output = new BlockingCollection<string>();
    static readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 8000000 };

    static long Now() { return Stopwatch.GetTimestamp() * 1000 / Stopwatch.Frequency; }
    static Dictionary<string, object> Map(params object[] kv)
    {
        var d = new Dictionary<string, object>();
        for (int i = 0; i + 1 < kv.Length; i += 2) d[(string)kv[i]] = kv[i + 1];
        return d;
    }
    static void Say(Dictionary<string, object> m) { output.Add(json.Serialize(m)); }

    /** Without the hands (the user has computer control switched off) it only says whether passwords can be seen: no hooks, no input. */
    static bool eyesOnly;
    public static void RunEyes() { eyesOnly = true; Run(); }
    public static void Run()
    {
        PerMonitor(true);
        var writer = new Thread(delegate()
        {
            var o = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true, NewLine = "\n" };
            foreach (string line in output.GetConsumingEnumerable()) { try { o.WriteLine(line); } catch (IOException) { return; } }
        }) { IsBackground = true };
        writer.Start();
        var watcher = new Thread(Watch) { IsBackground = true, Priority = ThreadPriority.AboveNormal };
        if (!eyesOnly) watcher.Start();
        var pulse = new Thread(Pulse) { IsBackground = true };
        pulse.Start();
        var work = new BlockingCollection<Dictionary<string, object>>();
        var worker = new Thread(delegate()
        {
            PerMonitor(false);
            foreach (var m in work.GetConsumingEnumerable()) Answer(m);
        }) { IsBackground = true };
        worker.Start();
        Say(Map("ev", "ready"));
        var input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
        string text;
        while ((text = input.ReadLine()) != null)
        {
            if (text.Trim().Length == 0) continue;
            Dictionary<string, object> m;
            try { m = json.Deserialize<Dictionary<string, object>>(text); } catch (Exception) { continue; }
            // These two must not wait for a step that is running.
            string op = Str(m, "op");
            if (op == "stop") { stopped = true; continue; }
            if (op == "see") { var asked = m; ThreadPool.QueueUserWorkItem(delegate(object o) { PerMonitor(false); Answer(asked); }); continue; }
            if (op == "guard") { own = Pids(m); Guard(Str(m, "apps"), Str(m, "titles")); continue; }
            if (op == "watch") { watching = Bool(m, "on"); if (!watching) taken = false; continue; }
            work.Add(m);
        }
        stopped = true; // the other side is gone: let go of the mouse
        Thread.Sleep(60);
        Environment.Exit(0);
    }

    static void PerMonitor(bool process)
    {
        // Real pixels on every screen, also with different scaling. Older Windows: the best it can.
        try { if (process) { if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) SetProcessDPIAware(); } } catch (EntryPointNotFoundException) { SetProcessDPIAware(); }
        try { SetThreadDpiAwarenessContext(new IntPtr(-4)); } catch (EntryPointNotFoundException) { }
    }

    // ---------- the user takes over, or presses Esc twice ----------
    static HookProc mouseProc, keyProc; // kept, or they are collected while Windows still calls them
    static long escAt, moveFrom;
    static bool escDown;
    static int movedX, movedY; static bool haveMoved;

    static void Watch()
    {
        PerMonitor(false);
        mouseProc = OnMouse; keyProc = OnKey;
        IntPtr mod = GetModuleHandle(null);
        IntPtr a = SetWindowsHookEx(14, mouseProc, mod, 0), b = SetWindowsHookEx(13, keyProc, mod, 0);
        if (a == IntPtr.Zero || b == IntPtr.Zero) Say(Map("ev", "nohook", "error", Marshal.GetLastWin32Error()));
        MSG m;
        while (GetMessage(out m, IntPtr.Zero, 0, 0) > 0) { }
    }

    static void Taken()
    {
        lastUser = Now();
        if (!armed || stopped || !watching || taken) return;
        Say(Map("ev", "taken")); // said first, so it is read before the step that fails because of it
        taken = true;
    }

    static IntPtr OnMouse(int code, IntPtr w, IntPtr l)
    {
        if (code >= 0 && armed && watching)
        {
            var h = (MSLL)Marshal.PtrToStructure(l, typeof(MSLL));
            if (h.extra != MINE)
            {
                int what = w.ToInt32();
                if (what == 0x200)
                {
                    // A nudge of the desk is not taking over: 12 pixels within half a second are.
                    long t = Now();
                    if (!haveMoved || t - moveFrom > 500) { haveMoved = true; moveFrom = t; movedX = h.pt.X; movedY = h.pt.Y; }
                    if (Math.Abs(h.pt.X - movedX) + Math.Abs(h.pt.Y - movedY) > 12 || taken) { haveMoved = false; if (!IsOwn(OwnerAt(h.pt))) Taken(); }
                }
                else if (!IsOwn(OwnerAt(h.pt))) Taken();
            }
        }
        return CallNextHookEx(IntPtr.Zero, code, w, l);
    }

    static IntPtr OnKey(int code, IntPtr w, IntPtr l)
    {
        if (code >= 0 && armed)
        {
            var h = (KBLL)Marshal.PtrToStructure(l, typeof(KBLL));
            bool down = w.ToInt32() == 0x100 || w.ToInt32() == 0x104;
            if (h.extra != MINE && !IsOwn(PidOf(GetForegroundWindow())))
            {
                if (h.vk == 0x1B)
                {
                    if (!down) escDown = false;
                    else if (!escDown)
                    {
                        escDown = true;
                        long t = Now();
                        if (escAt != 0 && t - escAt < 1000) { escAt = 0; if (!stopped) { stopped = true; Say(Map("ev", "stop")); } }
                        else escAt = t;
                    }
                }
                if (down) Taken();
            }
        }
        return CallNextHookEx(IntPtr.Zero, code, w, l);
    }

    // ---------- passwords on the screen ----------
    // A picture shows the whole screen, not only the window in front. So this looks many times a second whether a window that holds
    // passwords can be seen anywhere, and remembers when it last could: a picture was taken a moment before anybody asks about it.
    static Regex secretApps, secretTitles;
    static readonly object secretLock = new object();
    static long secretSince = -1, secretAt = -1, scannedAt = -1; // the first look, the last time one was there, the last look
    static string secretName = "";

    static void Guard(string forApps, string forTitles)
    {
        var how = RegexOptions.IgnoreCase | RegexOptions.CultureInvariant;
        secretTitles = new Regex(forTitles, how);
        secretApps = new Regex(forApps, how);
        new Thread(delegate() { PerMonitor(false); for (int i = 1; ; i++) { try { Scan(); } catch (Exception) { } if (i % 50 == 0) names.Clear(); Thread.Sleep(100); } }) { IsBackground = true }.Start(); // a process number is given out again
    }
    static void Scan()
    {
        lock (secretLock)
        {
            string found = SecretInSight();
            long now = Now();
            if (secretSince < 0 || now - scannedAt > 1000) secretSince = now; // the computer slept, or this did not run: nobody knows
            scannedAt = now;
            if (found != null) { secretAt = now; secretName = found; }
        }
    }
    static bool Sees(RECT r) { return r.R - r.L > 12 && r.B - r.T > 12; }
    /** The first window with passwords of which a part can be seen: from the front to the back, less what stands before it. */
    static string SecretInSight()
    {
        IntPtr covered = CreateRectRgn(0, 0, 0, 0);
        try
        {
            for (IntPtr h = GetTopWindow(IntPtr.Zero); h != IntPtr.Zero; h = GetWindow(h, 2))
            {
                if (!IsWindowVisible(h) || IsIconic(h)) continue;
                int cloaked;
                if (DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && cloaked != 0) continue;
                RECT r;
                if (DwmGetWindowBounds(h, 9, out r, 16) != 0 && !GetWindowRect(h, out r)) continue;
                if (!Sees(r)) continue;
                string app = NameOf(PidOf(h)), title = TitleOf(h);
                IntPtr mine = CreateRectRgn(r.L, r.T, r.R, r.B);
                try
                {
                    if (secretApps.IsMatch(app) || secretTitles.IsMatch(title))
                    {
                        IntPtr rest = CreateRectRgn(0, 0, 0, 0);
                        RECT box;
                        bool seen = CombineRgn(rest, mine, covered, 4) > 1 && GetRgnBox(rest, out box) > 1 && Sees(box);
                        DeleteObject(rest);
                        if (seen) return app.Length > 0 ? app : title;
                    }
                    // Only a window that is surely not see-through hides what is behind it: not layered, not drawn by itself, not IMPEX's glass pane.
                    if ((GetWindowLong(h, -20) & (0x80000 | 0x20 | 0x200000)) == 0 && !IsOwn(PidOf(h))) CombineRgn(covered, covered, mine, 2);
                }
                finally { DeleteObject(mine); }
            }
            return null;
        }
        finally { DeleteObject(covered); }
    }
    /** Could passwords be seen at any time from `since` (milliseconds since 1970) until now? Only somebody who looked all that time can say. */
    static Dictionary<string, object> See(double since)
    {
        if (secretApps == null) throw new HandsProblem("It was not told what to look for.", "failed");
        Scan();
        lock (secretLock)
        {
            double from = Now() - Math.Max(0, (DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalMilliseconds - since);
            if (secretAt >= 0 && secretAt >= from) return Map("secret", secretName);
            if (secretSince < 0 || secretSince > from) throw new HandsProblem("It has not looked for that long.", "failed");
            return Map("secret", "");
        }
    }

    /** Remembers the window the user works in, and says when they have let go for a moment. */
    static void Pulse()
    {
        PerMonitor(false);
        while (true)
        {
            Thread.Sleep(120);
            IntPtr f = GetForegroundWindow();
            if (f != IntPtr.Zero && !IsOwn(PidOf(f))) lastOutside = f;
            if (taken && Now() - lastUser > 1500 && GetAsyncKeyState(1) >= 0 && GetAsyncKeyState(2) >= 0) { Say(Map("ev", "idle")); taken = false; }
        }
    }

    // ---------- windows ----------
    static uint PidOf(IntPtr h) { uint pid = 0; if (h != IntPtr.Zero) GetWindowThreadProcessId(h, out pid); return pid; }
    static uint OwnerAt(POINT p) { return PidOf(GetAncestor(WindowFromPoint(p), 2)); }
    static bool IsOwn(uint pid) { return pid != 0 && own.Contains(pid); }
    static readonly ConcurrentDictionary<uint, string> names = new ConcurrentDictionary<uint, string>();
    static string NameOf(uint pid)
    {
        string known;
        if (names.TryGetValue(pid, out known)) return known;
        try { known = Process.GetProcessById((int)pid).ProcessName; } catch (Exception) { return ""; }
        if (names.Count > 500) names.Clear();
        names[pid] = known;
        return known;
    }
    static string TitleOf(IntPtr h) { var s = new StringBuilder(512); GetWindowText(h, s, 512); return s.ToString(); }
    /** Windows drops input for a window with administrator rights without a word. */
    static bool Elevated(uint pid)
    {
        IntPtr p = OpenProcess(0x1000, false, pid), t;
        if (p == IntPtr.Zero) return false;
        try
        {
            if (!OpenProcessToken(p, 8, out t)) return Marshal.GetLastWin32Error() == 5;
            int value, size;
            bool ok = GetTokenInformation(t, 20, out value, 4, out size);
            CloseHandle(t);
            return ok && value != 0;
        }
        finally { CloseHandle(p); }
    }
    static readonly bool selfElevated = Elevated((uint)Process.GetCurrentProcess().Id);
    static void Describe(Dictionary<string, object> m, IntPtr h)
    {
        IntPtr root = GetAncestor(h, 2);
        if (root != IntPtr.Zero) h = root;
        uint pid = PidOf(h);
        m["app"] = NameOf(pid); m["title"] = TitleOf(h);
        if (IsOwn(pid)) m["own"] = true;
        if (pid != 0 && !selfElevated && Elevated(pid)) m["elevated"] = true;
    }
    /** The window the user works in: the one in front, or the nearest one behind IMPEX's own. */
    static IntPtr Outside()
    {
        IntPtr f = GetForegroundWindow();
        if (f != IntPtr.Zero && !IsOwn(PidOf(f))) return f;
        if (lastOutside != IntPtr.Zero && IsWindow(lastOutside) && IsWindowVisible(lastOutside) && !IsOwn(PidOf(lastOutside))) return lastOutside;
        for (IntPtr h = GetTopWindow(IntPtr.Zero); h != IntPtr.Zero; h = GetWindow(h, 2))
        {
            if (!IsWindowVisible(h) || IsIconic(h) || IsOwn(PidOf(h)) || TitleOf(h).Length == 0) continue;
            if ((GetWindowLong(h, -20) & (0x80 | 0x08000000)) != 0) continue; // a tool window, or one that never takes the keyboard
            int cloaked;
            if (DwmGetWindowAttribute(h, 14, out cloaked, 4) == 0 && cloaked != 0) continue; // on another desktop, or asleep
            return h;
        }
        return IntPtr.Zero;
    }
    static bool Bring(IntPtr h)
    {
        if (h == IntPtr.Zero || !IsWindow(h) || !IsWindowVisible(h)) return false;
        if (IsIconic(h)) ShowWindow(h, 9);
        for (int i = 0; i < 4; i++)
        {
            if (GetForegroundWindow() == h) return true;
            // Windows lets a program change the window in front only right after input of its own; a key without a meaning counts.
            Send(Key(0xFF, 0), Key(0xFF, KEY_UP));
            SetForegroundWindow(h);
            Thread.Sleep(60);
        }
        return GetForegroundWindow() == h;
    }

    // ---------- input ----------
    static INPUT Key(ushort vk, uint flags)
    {
        var i = new INPUT { type = 1 };
        i.u.ki = new KEYBDINPUT { vk = vk, scan = (ushort)MapVirtualKey(vk, 0), flags = flags | (IsExtended(vk) ? KEY_EXTENDED : 0), extra = MINE };
        return i;
    }
    static INPUT Letter(char c, uint flags)
    {
        var i = new INPUT { type = 1 };
        i.u.ki = new KEYBDINPUT { vk = 0, scan = c, flags = KEY_UNICODE | flags, extra = MINE };
        return i;
    }
    static INPUT Mouse(uint flags, int x, int y, int data)
    {
        var i = new INPUT { type = 0 };
        i.u.mi = new MOUSEINPUT { dx = x, dy = y, data = unchecked((uint)data), flags = flags, extra = MINE };
        return i;
    }
    static bool IsExtended(ushort vk) { return (vk >= 0x21 && vk <= 0x2E && vk != 0x2C) || vk == 0x5B || vk == 0x5C || (vk >= 0xAD && vk <= 0xB3); }
    static void Send(params INPUT[] inputs)
    {
        if (SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT))) != inputs.Length)
            throw new HandsProblem("Windows did not let IMPEX use the mouse or keyboard here (a sign-in or administrator screen).", "elevated");
    }
    static void Go(int x, int y)
    {
        double vx = GetSystemMetrics(76), vy = GetSystemMetrics(77), vw = GetSystemMetrics(78), vh = GetSystemMetrics(79);
        Send(Mouse(MOVE | ABSOLUTE | VIRTUALDESK, (int)Math.Ceiling((x - vx) * 65536.0 / vw), (int)Math.Ceiling((y - vy) * 65536.0 / vh), 0));
    }

    static void Check()
    {
        if (!armed || stopped) throw new HandsProblem("Stopped.", "stopped");
        if (taken) throw new HandsProblem("The user took over.", "taken");
    }
    static void Pause(int ms)
    {
        long until = Now() + ms;
        while (true) { Check(); long left = until - Now(); if (left <= 0) return; Thread.Sleep((int)Math.Min(left, 15)); }
    }
    /** Along a soft line, so the user sees where it goes and can stop it. */
    static void Glide(int x, int y)
    {
        POINT from; GetCursorPos(out from);
        double way = Math.Sqrt(Math.Pow(x - from.X, 2) + Math.Pow(y - from.Y, 2));
        double ms = way < 3 ? 0 : (speed == 0 ? 420 : speed == 1 ? 180 : 40) + Math.Min(way, 1600) * (speed == 0 ? 0.35 : speed == 1 ? 0.16 : 0.03);
        long start = Now();
        while (ms > 0)
        {
            Check();
            double t = (Now() - start) / ms;
            if (t >= 1) break;
            double k = t * t * (3 - 2 * t);
            Go((int)Math.Round(from.X + (x - from.X) * k), (int)Math.Round(from.Y + (y - from.Y) * k));
            Thread.Sleep(8);
        }
        Check();
        Go(x, y);
        Thread.Sleep(speed == 0 ? 120 : 25);
    }
    /** The last look before a button goes down: nothing of IMPEX's own, and nothing Windows would swallow. */
    static void Allowed(int x, int y)
    {
        Check();
        uint pid = OwnerAt(new POINT { X = x, Y = y });
        if (IsOwn(pid)) throw new HandsProblem("IMPEX's own window is in the way there.", "own");
        if (pid != 0 && !selfElevated && Elevated(pid)) throw new HandsProblem("That program runs with administrator rights, and Windows lets only the user press there.", "elevated");
    }
    /** Words and keys go to the window the user worked in, not to IMPEX's own text box. */
    static void KeysOutside()
    {
        Check();
        IntPtr f = GetForegroundWindow();
        if (f == IntPtr.Zero || IsOwn(PidOf(f)))
        {
            if (!Bring(Outside())) throw new HandsProblem("No other window is in front. Click into one first.", "own");
        }
        uint pid = PidOf(GetForegroundWindow());
        if (IsOwn(pid)) throw new HandsProblem("IMPEX's own window is in front.", "own");
        if (!selfElevated && Elevated(pid)) throw new HandsProblem("That program runs with administrator rights, and Windows lets only the user type there.", "elevated");
    }

    static readonly Dictionary<string, ushort> vks = new Dictionary<string, ushort> {
        { "ctrl", 0x11 }, { "alt", 0x12 }, { "shift", 0x10 }, { "win", 0x5B }, { "enter", 0x0D }, { "esc", 0x1B }, { "tab", 0x09 }, { "space", 0x20 },
        { "backspace", 0x08 }, { "delete", 0x2E }, { "insert", 0x2D }, { "home", 0x24 }, { "end", 0x23 }, { "pageup", 0x21 }, { "pagedown", 0x22 },
        { "up", 0x26 }, { "down", 0x28 }, { "left", 0x25 }, { "right", 0x27 }, { "printscreen", 0x2C }, { "volumeup", 0xAF }, { "volumedown", 0xAE },
        { "volumemute", 0xAD }, { "playpause", 0xB3 }, { "nexttrack", 0xB0 }, { "prevtrack", 0xB1 } };
    static List<ushort> KeysOf(string name)
    {
        ushort vk;
        int f;
        if (vks.TryGetValue(name, out vk)) return new List<ushort> { vk };
        if (name.Length > 1 && name[0] == 'f' && int.TryParse(name.Substring(1), out f) && f >= 1 && f <= 24) return new List<ushort> { (ushort)(0x6F + f) };
        if (name.Length == 1)
        {
            short s = VkKeyScan(name[0]);
            if (s != -1)
            {
                var list = new List<ushort>();
                int with = (s >> 8) & 0xFF;
                if ((with & 1) != 0) list.Add(0x10);
                if ((with & 2) != 0) list.Add(0x11);
                if ((with & 4) != 0) list.Add(0x12);
                list.Add((ushort)(s & 0xFF));
                return list;
            }
        }
        throw new HandsProblem("There is no key \"" + name + "\" on this keyboard.", "failed");
    }

    // ---------- what is on the screen ----------
    static readonly ControlType[] pressable = { ControlType.Button, ControlType.SplitButton, ControlType.Hyperlink, ControlType.MenuItem, ControlType.TabItem, ControlType.CheckBox,
        ControlType.RadioButton, ControlType.ComboBox, ControlType.ListItem, ControlType.TreeItem, ControlType.Edit, ControlType.DataItem, ControlType.HeaderItem, ControlType.Slider, ControlType.Spinner };
    static readonly ControlType[] worthListing = pressable.Concat(new[] { ControlType.Document }).ToArray();

    static T Within<T>(int ms, Func<T> f, bool must = false) where T : class
    {
        // A program that hangs must not hang the hands.
        var t = Task.Run(delegate() { PerMonitor(false); try { return f(); } catch (Exception) { return null; } });
        if (t.Wait(ms)) return t.Result;
        // "No answer yet" is not "nothing there": what may be pressed is decided by what stands there, so nothing is pressed.
        if (must) throw new HandsProblem("The program there does not answer Windows at the moment, so it is not known what would be pressed. Wait a second and look again.", "failed");
        return null;
    }
    /** The first question to Windows about a control takes seconds on a slow computer, so it is asked before anyone waits for it. */
    static void WarmUp() { ThreadPool.QueueUserWorkItem(delegate(object o) { try { PerMonitor(false); Read(AutomationElement.FocusedElement); } catch (Exception) { } }); }
    static string Clean(string s) { return s == null ? "" : string.Join(" ", s.Split(new[] { ' ', '\t', '\r', '\n', '\u00a0' }, StringSplitOptions.RemoveEmptyEntries)); }
    static string Cut(string s, int n) { return s.Length > n ? s.Substring(0, n) : s; }
    static string TypeName(ControlType t) { string n = t.ProgrammaticName; int dot = n.IndexOf('.'); return dot < 0 ? n : n.Substring(dot + 1); }

    /** The control at a point: the nearest one up the tree that can be pressed, with the names around it. */
    static Dictionary<string, object> Read(AutomationElement e)
    {
        if (e == null) return null;
        AutomationElement hit = e, best = null;
        var above = new List<AutomationElement>();
        for (int i = 0; i < 6 && e != null; i++)
        {
            above.Add(e);
            if (best == null && Array.IndexOf(pressable, e.Current.ControlType) >= 0 && (i == 0 || Small(e))) best = e;
            if (best != null && above.Count - above.IndexOf(best) > 3) break;
            try { e = TreeWalker.ControlViewWalker.GetParent(e); } catch (ElementNotAvailableException) { e = null; }
        }
        AutomationElement c = best ?? hit;
        var around = new List<string>();
        foreach (var x in above) { if (x == c) continue; string n = Clean(x.Current.Name); if (n.Length > 0 && n.Length <= 200) around.Add(n); }
        var r = c.Current.BoundingRectangle;
        var m = Map("name", Cut(Clean(c.Current.Name), 200), "type", TypeName(c.Current.ControlType), "around", around);
        if (c.Current.IsPassword || hit.Current.IsPassword) m["password"] = true;
        if (!r.IsEmpty) { m["left"] = r.Left; m["top"] = r.Top; m["w"] = (int)r.Width; m["h"] = (int)r.Height; }
        m["pressable"] = best != null;
        return m;
    }
    static bool Small(AutomationElement e) { var r = e.Current.BoundingRectangle; return !r.IsEmpty && r.Height < 260; }

    static bool Alike(string name, string aim)
    {
        name = name.ToLowerInvariant(); aim = aim.ToLowerInvariant();
        if (name.Length == 0) return false;
        if (aim.Contains(name) || name.Contains(aim)) return true;
        var words = aim.Split(' ', '-', '"', '\'').Where(delegate(string w) { return w.Length > 2 && !filler.Contains(w); }).ToList();
        return words.Count > 0 && words.Count(delegate(string w) { return name.Contains(w); }) * 2 > words.Count;
    }
    static readonly HashSet<string> filler = new HashSet<string> { "the", "button", "link", "icon", "field", "box", "tab", "menu", "item", "entry", "text", "bar", "row", "and", "for", "with" };

    static Dictionary<string, object> At(int x, int y, string near)
    {
        var here = Within(5000, delegate() { return Read(AutomationElement.FromPoint(new System.Windows.Point(x, y))); }, true);
        var m = here ?? Map("name", "", "type", "", "around", new List<string>(), "pressable", false);
        m["x"] = x; m["y"] = y;
        // The model points a few pixels beside a small thing now and then: look for what it named, close by.
        if (!string.IsNullOrEmpty(near) && here != null && !((bool)here["pressable"] && Alike((string)here["name"], near)))
        {
            var found = Within(900, delegate()
            {
                foreach (int r in new[] { 14, 28, 44 }) foreach (int d in new[] { 0, 1, 2, 3, 4, 5, 6, 7 })
                {
                    int px = x + (int)Math.Round(r * Math.Cos(d * Math.PI / 4)), py = y + (int)Math.Round(r * Math.Sin(d * Math.PI / 4));
                    if (IsOwn(OwnerAt(new POINT { X = px, Y = py }))) continue;
                    var c = Read(AutomationElement.FromPoint(new System.Windows.Point(px, py)));
                    if (c == null || !(bool)c["pressable"] || !Alike((string)c["name"], near)) continue;
                    int w = c.ContainsKey("w") ? (int)c["w"] : 0, h = c.ContainsKey("h") ? (int)c["h"] : 0;
                    bool center = w > 0 && w <= 400 && h <= 120;
                    c["x"] = center ? (int)((double)c["left"] + w / 2.0) : px; c["y"] = center ? (int)((double)c["top"] + h / 2.0) : py;
                    return c;
                }
                return null;
            });
            if (found != null) m = found;
        }
        m.Remove("left"); m.Remove("top");
        Describe(m, WindowFromPoint(new POINT { X = Convert.ToInt32(m["x"]), Y = Convert.ToInt32(m["y"]) }));
        return m;
    }

    static Dictionary<string, object> List(int sx, int sy, int sw, int sh, string find)
    {
        IntPtr f = Outside();
        var items = Within(9000, delegate()
        {
            var cache = new CacheRequest { TreeScope = TreeScope.Element };
            foreach (var p in new[] { AutomationElement.NameProperty, AutomationElement.ControlTypeProperty, AutomationElement.BoundingRectangleProperty, AutomationElement.IsEnabledProperty }) cache.Add(p);
            var kinds = new OrCondition(worthListing.Select(delegate(ControlType t) { return (Condition)new PropertyCondition(AutomationElement.ControlTypeProperty, t); }).ToArray());
            var seen = new AndCondition(kinds, new PropertyCondition(AutomationElement.IsOffscreenProperty, false));
            AutomationElementCollection all;
            using (cache.Activate()) all = AutomationElement.FromHandle(f).FindAll(TreeScope.Descendants, seen);
            var list = new List<Dictionary<string, object>>();
            foreach (AutomationElement e in all)
            {
                var r = e.Cached.BoundingRectangle;
                if (r.IsEmpty || r.Width < 3 || r.Height < 3) continue;
                double cx = r.X + r.Width / 2, cy = r.Y + r.Height / 2;
                if (cx < sx || cy < sy || cx >= sx + sw || cy >= sy + sh) continue;
                string name = Clean(e.Cached.Name), type = TypeName(e.Cached.ControlType);
                if (name.Length == 0 && type != "Edit" && type != "ComboBox") continue;
                if (!string.IsNullOrEmpty(find) && !Alike(name, find)) continue;
                list.Add(Map("name", Cut(name, 90), "type", type, "x", (int)cx, "y", (int)cy, "on", e.Cached.IsEnabled));
                if (list.Count >= 150) break;
            }
            return list;
        });
        if (items == null) throw new HandsProblem("This window does not tell Windows about its controls. Go by the picture.", "failed");
        var m = Map("items", items);
        Describe(m, f);
        return m;
    }

    // ---------- apps ----------
    static List<KeyValuePair<string, string>> apps;
    static object Ask(object o, string member, System.Reflection.BindingFlags how, params object[] args) { return o.GetType().InvokeMember(member, how, null, o, args); }
    /** Everything in the Start menu, Store apps too: name and the id Windows starts it by. */
    static List<KeyValuePair<string, string>> StartMenu()
    {
        var list = new List<KeyValuePair<string, string>>();
        var t = new Thread(delegate()
        {
            try
            {
                object shell = Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application"));
                object folder = Ask(shell, "NameSpace", System.Reflection.BindingFlags.InvokeMethod, "shell:AppsFolder");
                var items = (IEnumerable)Ask(folder, "Items", System.Reflection.BindingFlags.InvokeMethod);
                foreach (object i in items)
                    list.Add(new KeyValuePair<string, string>(Clean((string)Ask(i, "Name", System.Reflection.BindingFlags.GetProperty)), (string)Ask(i, "Path", System.Reflection.BindingFlags.GetProperty)));
            }
            catch (Exception) { }
        });
        t.SetApartmentState(ApartmentState.STA);
        t.IsBackground = true;
        t.Start();
        t.Join(15000);
        return list;
    }
    static string Open(string what)
    {
        Check();
        what = Clean(what);
        IntPtr before = GetForegroundWindow();
        string opened;
        if (what.StartsWith("http://", StringComparison.OrdinalIgnoreCase) || what.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
        {
            Process.Start(new ProcessStartInfo(what) { UseShellExecute = true });
            opened = what;
        }
        else
        {
            if (apps == null || apps.Count == 0) apps = StartMenu();
            string w = what.ToLowerInvariant();
            var ranked = apps.Select(delegate(KeyValuePair<string, string> a)
            {
                string n = a.Key.ToLowerInvariant();
                int score = n == w ? 0 : n.StartsWith(w) ? 1 : (" " + n).Contains(" " + w) ? 2 : w.Contains(n) && n.Length > 3 ? 3 : n.Contains(w) ? 4 : 9;
                if (score < 9 && n.Contains("uninstall") && !w.Contains("uninstall")) score = 9;
                return new { a, score };
            }).Where(r => r.score < 9);
            var best = ranked.OrderBy(r => r.score).ThenBy(r => r.a.Key.Length).FirstOrDefault();
            if (best == null) throw new HandsProblem("No app called \"" + Cut(what, 80) + "\" is installed.", "failed");
            Process.Start(new ProcessStartInfo("explorer.exe", "shell:AppsFolder\\" + best.a.Value) { UseShellExecute = false });
            opened = best.a.Key;
        }
        // Until its window is there, at most a few seconds; an app that was open already comes to the front.
        for (int i = 0; i < 50; i++) { Pause(100); IntPtr f = GetForegroundWindow(); if (f != before && f != IntPtr.Zero && !IsOwn(PidOf(f)) && TitleOf(f).Length > 0) break; }
        Pause(300);
        return opened;
    }

    // ---------- the requests ----------
    static string Str(Dictionary<string, object> m, string k) { object v; return m.TryGetValue(k, out v) && v != null ? Convert.ToString(v) : ""; }
    static int Int(Dictionary<string, object> m, string k) { object v; return m.TryGetValue(k, out v) && v != null ? (int)Math.Round(Convert.ToDouble(v, System.Globalization.CultureInfo.InvariantCulture)) : 0; }
    static bool Bool(Dictionary<string, object> m, string k) { object v; return m.TryGetValue(k, out v) && v is bool && (bool)v; }

    static HashSet<uint> Pids(Dictionary<string, object> m)
    {
        var mine = new HashSet<uint>();
        object pids;
        if (m.TryGetValue("own", out pids) && pids is IEnumerable) foreach (object p in (IEnumerable)pids) mine.Add(Convert.ToUInt32(p));
        return mine;
    }

    static void Answer(Dictionary<string, object> m)
    {
        Dictionary<string, object> r;
        try { r = Do(m) ?? new Dictionary<string, object>(); r["ok"] = true; }
        catch (HandsProblem e) { r = Map("ok", false, "error", e.Message, "code", e.Code); }
        catch (Exception e) { r = Map("ok", false, "error", e.Message, "code", "failed"); }
        r["id"] = Int(m, "id");
        Say(r);
    }

    static Dictionary<string, object> Do(Dictionary<string, object> m)
    {
        int x = Int(m, "x"), y = Int(m, "y");
        if (eyesOnly && Str(m, "op") != "see") throw new HandsProblem("Computer control is off: this only looks for passwords on the screen.", "failed");
        if (Str(m, "op") == "see") return See(Convert.ToDouble(m["since"], System.Globalization.CultureInfo.InvariantCulture));
        if (eyesOnly) throw new HandsProblem("Computer control is off.", "failed");
        switch (Str(m, "op"))
        {
            case "arm":
                own = Pids(m);
                speed = Str(m, "speed") == "deliberate" ? 0 : Str(m, "speed") == "fast" ? 2 : 1;
                taken = false; stopped = false; armed = true;
                if (apps == null) WarmUp();
                if (apps == null) { apps = new List<KeyValuePair<string, string>>(); ThreadPool.QueueUserWorkItem(delegate(object o) { apps = StartMenu(); }); }
                return null;
            case "front":
            {
                var a = new Dictionary<string, object>();
                Describe(a, Outside());
                return a;
            }
            case "focus":
            {
                IntPtr f = GetForegroundWindow();
                bool outside = f != IntPtr.Zero && !IsOwn(PidOf(f));
                if (!outside) { Check(); outside = Bring(Outside()); f = GetForegroundWindow(); }
                var a = (outside ? Within(5000, delegate() { return Read(AutomationElement.FocusedElement); }, true) : null) ?? new Dictionary<string, object>();
                a.Remove("left"); a.Remove("top");
                Describe(a, f);
                return a;
            }
            case "at": return At(x, y, Str(m, "near"));
            case "controls": return List(x, y, Int(m, "w"), Int(m, "h"), Str(m, "find"));
            case "move": Glide(x, y); return null;
            case "click":
            {
                bool right = Str(m, "button") == "right";
                Glide(x, y);
                for (int i = 0; i < Math.Max(1, Math.Min(3, Int(m, "count"))); i++)
                {
                    Allowed(x, y);
                    Send(Mouse(right ? R_DOWN : L_DOWN, 0, 0, 0));
                    Thread.Sleep(28);
                    Send(Mouse(right ? R_UP : L_UP, 0, 0, 0));
                    Thread.Sleep(45);
                }
                return null;
            }
            case "drag":
            {
                int tx = Int(m, "to_x"), ty = Int(m, "to_y");
                Glide(x, y);
                Allowed(x, y);
                Send(Mouse(L_DOWN, 0, 0, 0));
                try { Pause(120); int was = speed; try { if (speed == 2) speed = 1; Glide(tx, ty); } finally { speed = was; } Pause(100); }
                finally { Send(Mouse(L_UP, 0, 0, 0)); }
                return null;
            }
            case "scroll":
            {
                if (!Bool(m, "here")) Glide(x, y);
                int n = Int(m, "notches");
                for (int i = 0; i < Math.Min(30, Math.Abs(n)); i++) { Check(); Send(Mouse(WHEEL, 0, 0, n > 0 ? -120 : 120)); Thread.Sleep(speed == 2 ? 12 : 35); }
                return null;
            }
            case "type":
            {
                KeysOutside();
                string text = Str(m, "text").Replace("\r\n", "\n");
                bool soft = Str(m, "newline") == "shift";
                int done = 0;
                foreach (char c in text)
                {
                    Check();
                    if (done % 40 == 39 && IsOwn(PidOf(GetForegroundWindow()))) throw new HandsProblem("IMPEX's own window came in front after " + done + " characters.", "own");
                    if (c == '\n') { if (soft) Send(Key(0x10, 0)); Send(Key(0x0D, 0), Key(0x0D, KEY_UP)); if (soft) Send(Key(0x10, KEY_UP)); }
                    else if (c == '\t') Send(Key(0x09, 0), Key(0x09, KEY_UP));
                    else Send(Letter(c, 0), Letter(c, KEY_UP));
                    done++;
                    // Some programs lose letters that come faster than they draw.
                    if (speed == 0) Thread.Sleep(30); else if (speed == 1 && text.Length < 400) Thread.Sleep(8); else if (done % 12 == 0) Thread.Sleep(10);
                }
                return Map("typed", done);
            }
            case "keys":
            {
                KeysOutside();
                foreach (object chord in (IEnumerable)m["chords"])
                {
                    Check();
                    var held = new List<ushort>();
                    foreach (object k in (IEnumerable)chord) foreach (ushort vk in KeysOf(Convert.ToString(k))) if (!held.Contains(vk)) held.Add(vk);
                    try { foreach (ushort vk in held) { Send(Key(vk, 0)); Thread.Sleep(12); } }
                    finally { for (int i = held.Count - 1; i >= 0; i--) Send(Key(held[i], KEY_UP)); }
                    Thread.Sleep(speed == 0 ? 160 : 60);
                }
                return null;
            }
            case "open": return Map("opened", Open(Str(m, "what")));
            default: throw new HandsProblem("Unknown request.", "failed");
        }
    }
}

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
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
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
    [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr h);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint flags);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] static extern int GetWindowRgn(IntPtr h, IntPtr rgn);
    [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr h);
    [DllImport("user32.dll")] static extern bool IsClipboardFormatAvailable(uint format);
    [DllImport("user32.dll")] static extern uint GetClipboardSequenceNumber();
    [StructLayout(LayoutKind.Sequential)] struct GUITHREADINFO { public int size, flags; public IntPtr active, focus, capture, menuOwner, moveSize, caret; public RECT caretAt; }
    [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint thread, ref GUITHREADINFO i);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr h, uint message, IntPtr w, IntPtr l, uint flags, uint ms, out IntPtr result);
    [DllImport("UIAutomationCore.dll", EntryPoint = "UiaGetPropertyValue", CharSet = CharSet.Unicode)] static extern int UiaGetPropertyValue(IntPtr node, int id, [MarshalAs(UnmanagedType.Struct)] out object value);
    [StructLayout(LayoutKind.Sequential)] struct LASTINPUT { public uint size, time; }
    [DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LASTINPUT i);
    [DllImport("user32.dll")] static extern bool UnhookWindowsHookEx(IntPtr h);
    [DllImport("user32.dll")] static extern bool PostThreadMessage(uint thread, uint message, IntPtr w, IntPtr l);
    [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
    delegate void WinEventProc(IntPtr hook, uint what, IntPtr h, int id, int child, uint thread, uint time);
    [DllImport("user32.dll")] static extern IntPtr SetWinEventHook(uint from, uint to, IntPtr mod, WinEventProc p, uint pid, uint thread, uint flags);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern short VkKeyScan(char c);
    [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint type);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int vk);
    [DllImport("user32.dll", SetLastError = true)] static extern IntPtr SetWindowsHookEx(int id, HookProc p, IntPtr mod, uint thread);
    [DllImport("user32.dll")] static extern IntPtr CallNextHookEx(IntPtr h, int code, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] static extern int GetMessage(out MSG m, IntPtr h, uint min, uint max);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr c);
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr c);
    [DllImport("winmm.dll")] static extern uint timeBeginPeriod(uint ms);
    [DllImport("winmm.dll")] static extern uint timeEndPeriod(uint ms);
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
    static bool person = false; // letters come as from somebody's fingers
    static bool slow = false; // and those of somebody who types slowly and stops to think
    static readonly Random finger = new Random();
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
        if (!eyesOnly) { watcher.Start(); new Thread(HandBack) { IsBackground = true }.Start(); }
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
            if (op == "watch") { watching = Bool(m, "on"); elsewhere = false; if (!watching) taken = false; continue; }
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
    static WinEventProc focusProc;
    static long escAt, moveFrom;
    static bool escDown;
    static int movedX, movedY; static bool haveMoved;
    static volatile int focusMoves; // counts up whenever something else gets the keyboard, in any window
    static volatile int seenAt; // when the watchers were last called (Environment.TickCount)
    static uint watchThread;

    static void Watch()
    {
        PerMonitor(false);
        mouseProc = OnMouse; keyProc = OnKey;
        focusProc = delegate(IntPtr hook, uint what, IntPtr h, int id, int child, uint thread, uint time) { focusMoves++; };
        watchThread = GetCurrentThreadId();
        IntPtr mod = GetModuleHandle(null);
        IntPtr a = SetWindowsHookEx(14, mouseProc, mod, 0), b = SetWindowsHookEx(13, keyProc, mod, 0);
        // Without them nobody would notice that the user takes over or presses Esc: then nothing may move.
        if (a == IntPtr.Zero || b == IntPtr.Zero) Say(Map("ev", "nohook", "error", Marshal.GetLastWin32Error()));
        SetWinEventHook(0x8005, 0x8005, IntPtr.Zero, focusProc, 0, 0, 2);
        seenAt = Environment.TickCount;
        MSG m;
        while (GetMessage(out m, IntPtr.Zero, 0, 0) > 0)
        {
            if (m.message != 0x8001 || m.hwnd != IntPtr.Zero) continue;
            // Windows takes a watcher away without a word when it once answered too slowly.
            UnhookWindowsHookEx(a); UnhookWindowsHookEx(b);
            a = SetWindowsHookEx(14, mouseProc, mod, 0); b = SetWindowsHookEx(13, keyProc, mod, 0);
            if (a == IntPtr.Zero || b == IntPtr.Zero) Say(Map("ev", "nohook", "error", Marshal.GetLastWin32Error()));
            seenAt = Environment.TickCount;
        }
    }
    static uint inputAt; static int missed; static long hookedAt;
    /** Somebody moved or typed and the watchers were not called: they are put in place again. */
    static void StillWatching()
    {
        var i = new LASTINPUT { size = 8 };
        if (!GetLastInputInfo(ref i) || i.time == inputAt) return;
        inputAt = i.time;
        if (unchecked((int)i.time - seenAt) < 1000) { missed = 0; return; }
        if (++missed < 3 || Now() - hookedAt < 5000) return;
        missed = 0; hookedAt = Now();
        PostThreadMessage(watchThread, 0x8001, IntPtr.Zero, IntPtr.Zero);
    }

    // While a question stands there the user may move about. When they click or type elsewhere they are at something else.
    static bool elsewhere;
    static void Elsewhere() { if (armed && !stopped && !watching && !elsewhere) { elsewhere = true; Say(Map("ev", "elsewhere")); } }

    // The user types into IMPEX's own box, and a step brings another window to the front in the middle of a word: the keys that
    // follow are theirs to IMPEX. They are kept from the other window, IMPEX's comes back, and then it gets them.
    static IntPtr tookFrom = IntPtr.Zero; static long tookAt = -1, ownKeyAt = -100000;
    static readonly BlockingCollection<KBLL> back = new BlockingCollection<KBLL>();
    static int going; // so many keys are on their way back
    static void HandBack()
    {
        PerMonitor(false);
        foreach (KBLL k in back.GetConsumingEnumerable())
        {
            try
            {
                IntPtr to = tookFrom;
                for (int i = 0; i < 20 && GetForegroundWindow() != to; i++) if (!Bring(to)) Thread.Sleep(20);
                uint flags = ((k.flags & 1) != 0 ? KEY_EXTENDED : 0) | ((k.flags & 0x80) != 0 ? KEY_UP : 0);
                var one = new INPUT { type = 1 };
                one.u.ki = new KEYBDINPUT { vk = (ushort)k.vk, scan = (ushort)k.scan, flags = flags, extra = MINE };
                if (GetForegroundWindow() == to) Send(one);
            }
            catch (Exception) { }
            finally { Interlocked.Decrement(ref going); }
        }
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
        seenAt = Environment.TickCount;
        if (code >= 0) Noted(w.ToInt32(), l);
        if (code >= 0 && armed && w.ToInt32() != 0x200)
        {
            var c = (MSLL)Marshal.PtrToStructure(l, typeof(MSLL));
            if (c.extra != MINE) { tookAt = -1; if (!watching && w.ToInt32() != 0x20A && !IsOwn(OwnerAt(c.pt))) Elsewhere(); }
        }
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
        seenAt = Environment.TickCount;
        if (code >= 0 && (w.ToInt32() == 0x100 || w.ToInt32() == 0x104) && ((KBLL)Marshal.PtrToStructure(l, typeof(KBLL))).extra != MINE) Interlocked.Increment(ref keysSeen);
        if (code >= 0 && armed)
        {
            var h = (KBLL)Marshal.PtrToStructure(l, typeof(KBLL));
            bool down = w.ToInt32() == 0x100 || w.ToInt32() == 0x104;
            bool inOwn = IsOwn(PidOf(GetForegroundWindow()));
            if (h.extra != MINE && inOwn && going == 0) ownKeyAt = Now();
            if (h.extra != MINE && h.vk != 0x1B && (going > 0 || (!inOwn && tookAt >= 0 && Now() - tookAt < 4000 && Now() - ownKeyAt < 8000)))
            {
                Interlocked.Increment(ref going);
                back.Add(h);
                ownKeyAt = Now();
                Taken();
                return new IntPtr(1);
            }
            if (h.extra != MINE && !inOwn)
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
                if (down) { Taken(); Elsewhere(); }
            }
        }
        return CallNextHookEx(IntPtr.Zero, code, w, l);
    }

    // ---------- what happens on the screen (ADR-0472) ----------
    // Told four times a second at most, and only that something happened: a program's name, a place, that keys were pressed. Never a title, never which keys or how many.
    static int keysSeen, wheelSeen;
    static bool noticing; static long mineAt = -100000; // when the mouse last moved from here
    static readonly ConcurrentQueue<Dictionary<string, object>> clicks = new ConcurrentQueue<Dictionary<string, object>>();
    /** In the hook, so it does next to nothing. */
    static void Noted(int what, IntPtr l)
    {
        if (what != 0x20A && what != 0x201 && what != 0x204) return;
        var h = (MSLL)Marshal.PtrToStructure(l, typeof(MSLL));
        if (h.extra == MINE) return;
        if (what == 0x20A) { Interlocked.Add(ref wheelSeen, (short)((uint)h.data >> 16)); return; }
        if (clicks.Count > 10 || IsOwn(OwnerAt(h.pt))) return;
        clicks.Enqueue(what == 0x204 ? Map("k", "click", "x", h.pt.X, "y", h.pt.Y, "right", true) : Map("k", "click", "x", h.pt.X, "y", h.pt.Y));
    }
    class Win { public string App, Title; public RECT At; public bool Small, Moving; public long PageAt; }
    static bool Same(RECT a, RECT b) { return a.L == b.L && a.T == b.T && a.R == b.R && a.B == b.B; }
    static void Notice()
    {
        PerMonitor(false);
        Dictionary<IntPtr, Win> before = null;
        IntPtr front = IntPtr.Zero;
        POINT rest = new POINT(), was = new POINT();
        GetCursorPos(out rest); was = rest;
        while (true)
        {
            Thread.Sleep(250);
            try
            {
                var what = new List<object>();
                var now = new Dictionary<IntPtr, Win>();
                foreach (IntPtr h in Windows())
                {
                    if (!IsWindowVisible(h) || Cloaked(h)) continue;
                    uint pid = PidOf(h);
                    if (IsOwn(pid)) continue;
                    RECT r;
                    string title = TitleOf(h);
                    if (title.Length == 0 || !GetWindowRect(h, out r)) continue;
                    bool small = IsIconic(h);
                    if (!small && (r.R - r.L < 100 || r.B - r.T < 60)) continue;
                    var w = new Win { App = NameOf(pid), Title = title, At = r, Small = small };
                    now[h] = w;
                    Win old;
                    if (before == null) continue;
                    if (!before.TryGetValue(h, out old)) { what.Add(Map("k", "opened", "app", w.App)); continue; }
                    w.PageAt = old.PageAt;
                    if (small != old.Small) { what.Add(Map("k", small ? "minimized" : "back", "app", w.App)); continue; }
                    if (small) continue;
                    // Said once it stands still again.
                    if (!Same(r, old.At)) { w.Moving = true; continue; }
                    if (old.Moving) what.Add(Map("k", "moved", "app", w.App));
                    if (title != old.Title && Now() - old.PageAt > 2000) { w.PageAt = Now(); if (h == front) what.Add(Map("k", "page", "app", w.App)); }
                }
                if (before != null) foreach (var gone in before) if (!now.ContainsKey(gone.Key)) what.Add(Map("k", "closed", "app", gone.Value.App));
                IntPtr f = GetForegroundWindow();
                Win top;
                if (f != front && now.TryGetValue(f, out top)) { if (before != null && before.ContainsKey(f)) what.Add(Map("k", "front", "app", top.App)); front = f; }
                before = now;
                Dictionary<string, object> click;
                while (clicks.TryDequeue(out click)) what.Add(click);
                int wheel = Interlocked.Exchange(ref wheelSeen, 0), keys = Interlocked.Exchange(ref keysSeen, 0);
                if (wheel != 0) what.Add(Map("k", "wheel", "n", wheel));
                if (keys != 0 && !IsOwn(PidOf(f))) what.Add(Map("k", "keys")); // no number: it would be the length of a password
                POINT p;
                // Where the mouse came to rest, when it was the user's way there.
                if (GetCursorPos(out p)) { if (p.X == was.X && p.Y == was.Y && Math.Abs(p.X - rest.X) + Math.Abs(p.Y - rest.Y) > 60) { rest = p; if (Now() - mineAt > 1500) what.Add(Map("k", "mouse", "x", p.X, "y", p.Y)); } was = p; }
                if (what.Count > 0) Say(Map("ev", "saw", "what", what.Take(20).ToArray()));
            }
            catch (Exception) { } // the windows did not stand still: the next look
        }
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
        if (!noticing) { noticing = true; new Thread(Notice) { IsBackground = true, Priority = ThreadPriority.BelowNormal }.Start(); }
        new Thread(delegate() { PerMonitor(false); for (int i = 1; ; i++) { try { Scan(); } catch (Exception) { } if (i % 50 == 0) { names.Clear(); foreach (IntPtr h in pages.Keys) { Page old; if (!IsWindowVisible(h)) pages.TryRemove(h, out old); } } Thread.Sleep(100); } }) { IsBackground = true }.Start(); // a process number is given out again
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
    static string ClassOf(IntPtr h) { var c = new StringBuilder(128); GetClassName(h, c, 128); return c.ToString(); }
    static bool Cloaked(IntPtr h) { int on; return DwmGetWindowAttribute(h, 14, out on, 4) == 0 && on != 0; }

    // A browser's little window for an extension has no title, and its page of saved passwords can be called only "Settings", like the page
    // before it: which page it is says the document in it. It is asked beside the looking, again and again, because nothing tells when it
    // changes, and once more for each picture.
    class Page { public string Title; public string Says; public long First, Asked = -100000, Took; public volatile bool Busy; } // Says: null while nobody knows, "" nothing with passwords
    static readonly ConcurrentDictionary<IntPtr, Page> pages = new ConcurrentDictionary<IntPtr, Page>();
    static readonly Regex settingsPage = new Regex(@"^\W*(?:Settings|Einstellungen|Configuraci|Param|Impostazioni|Instellingen|Configura|Extensions?\b|New Tab)", RegexOptions.CultureInvariant);
    /** The browsers' own pages, and the password managers' little windows by their numbers in the browsers' stores. */
    static readonly Regex passwordAddress = new Regex(@"^(?:edge|chrome|brave|opera|vivaldi|about):(?://)?(?:settings/.*(?:password|payment|wallet)|password-manager|wallet|logins)"
        + "|^(?:chrome-)?extension://(?:nngceckbapebfimnlniiiahkandclblb|jbkfoedolllekgbhcbcoahefnbanhhlh|aeblfdkhhhdcdjpifhhbdiojplfjncoa|dppgmdbiimibapkepcbdbmkaabgiofem|hdokiejnpimakedhajhdlcegeplioahd|bbcinlkgjjkejfdpemiealijmmooekmp|fdjamakpfbbddfjaooikfcpapjohcfmg|bfogiafebfohielmmehodmfbbebbbpei|fooolghllnmhmmndgjiamiiodkpenpbb|pnlccmojcmeohlpggmfnbbiapkmbliob|ghmbeldphafepmbegfdlkpapadhbakde|oboonakemofpalcgghocfoadofidjkkk)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    static Page PageIn(IntPtr h, string title, RECT r)
    {
        if (title.Length == 0 ? r.R - r.L < 140 || r.B - r.T < 100 : !settingsPage.IsMatch(title)) return null;
        string kind = ClassOf(h);
        if (!kind.StartsWith("Chrome_WidgetWin") && !kind.StartsWith("Mozilla")) return null;
        Page p;
        if (!pages.TryGetValue(h, out p) || p.Title != title) { p = new Page { Title = title, First = Now() }; pages[h] = p; }
        if (!p.Busy && Now() - p.Asked > Math.Max(p.Says == null ? 100 : 700, p.Took * 4)) AskPage(h, p);
        return p;
    }
    static void AskPage(IntPtr h, Page p)
    {
        lock (p) { if (p.Busy) return; p.Busy = true; }
        long began = Now();
        Task.Factory.StartNew(delegate()
        {
            string says = "?"; // it does not answer: then nobody can say that there are none
            try { says = Within(4000, delegate() { return Passwords(h); }) ?? "?"; } catch (Exception) { }
            // A browser wakes up with the first question, and its page is there a moment later.
            if (says == "...") says = Now() - p.First < 3000 ? null : "";
            lock (secretLock) { p.Says = says; if (!string.IsNullOrEmpty(says)) { if (secretAt < Now()) secretAt = Now(); secretName = says; } }
            p.Took = Now() - began; p.Asked = began; p.Busy = false;
        }, TaskCreationOptions.LongRunning);
    }
    /** The name of the page with passwords in this window, "" when there is none, "..." when its page is not there yet. */
    static string Passwords(IntPtr h)
    {
        var window = AutomationElement.FromHandle(h);
        bool blank = true;
        foreach (AutomationElement d in window.FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document)))
        {
            string name = Clean(d.Current.Name), at = "";
            object p;
            if (d.TryGetCurrentPattern(ValuePattern.Pattern, out p)) at = ((ValuePattern)p).Current.Value ?? "";
            if (secretTitles.IsMatch(name) || secretApps.IsMatch(name) || passwordAddress.IsMatch(at)) return name.Length > 0 ? name : "passwords";
            if (name.Length + at.Length > 0) blank = false;
        }
        if (!blank) return "";
        // A menu, a tip, a question of the browser itself has no page, but buttons or words of its own.
        var empty = new[] { ControlType.Pane, ControlType.Window, ControlType.Group, ControlType.Custom, ControlType.Document };
        return window.FindFirst(TreeScope.Descendants, new NotCondition(new OrCondition(empty.Select(delegate(ControlType t) { return (Condition)new PropertyCondition(AutomationElement.ControlTypeProperty, t); }).ToArray()))) != null ? "" : "...";
    }
    /** Alt and tab, Windows and tab, and the little pictures above the taskbar show windows that are minimized or behind others. */
    static readonly Regex switcher = new Regex("^(?:XamlExplorerHostIslandWindow|MultitaskingViewFrame|TaskSwitcherWnd|TaskListThumbnailWnd|TaskSwitcherOverlayWnd)$");
    /** Every window from the front to the back. A walk ends early when the window it stands on is closed or put behind the others, and then says
     *  nothing about the rest (E-1837): only two walks that are the same count. */
    static List<IntPtr> Windows()
    {
        List<IntPtr> before = null;
        for (int i = 0; i < 100; i++)
        {
            var all = new List<IntPtr>();
            for (IntPtr h = GetTopWindow(IntPtr.Zero); h != IntPtr.Zero && all.Count < 20000; h = GetWindow(h, 2)) all.Add(h);
            if (before != null && all.SequenceEqual(before)) return all;
            before = all;
        }
        throw new HandsProblem("The windows do not stand still.", "failed");
    }
    static string SecretInPreview()
    {
        // Windows and tab: that window is in no list of windows, but it is the one in front.
        bool open = switcher.IsMatch(ClassOf(GetForegroundWindow()));
        string secret = null;
        foreach (IntPtr h in Windows())
        {
            if (!IsWindowVisible(h)) continue;
            string title = TitleOf(h);
            if (!open && switcher.IsMatch(ClassOf(h)) && !Cloaked(h)) { RECT r; open = GetWindowRect(h, out r) && Sees(r); }
            if (secret == null && title.Length > 0) { string app = NameOf(PidOf(h)); if (secretApps.IsMatch(app) || secretTitles.IsMatch(title)) secret = app.Length > 0 ? app : title; }
            if (open && secret != null) return secret;
        }
        return null;
    }
    static bool Sees(RECT r) { return r.R - r.L > 12 && r.B - r.T > 12; }
    /** The first window with passwords of which a part can be seen: from the front to the back, less what stands before it. */
    static string SecretInSight()
    {
        IntPtr covered = CreateRectRgn(0, 0, 0, 0), rgn = CreateRectRgn(0, 0, 0, 0);
        try
        {
            foreach (IntPtr h in Windows())
            {
                if (!IsWindowVisible(h) || IsIconic(h)) continue;
                if (Cloaked(h)) continue;
                RECT r;
                if (DwmGetWindowBounds(h, 9, out r, 16) != 0 && !GetWindowRect(h, out r)) continue;
                if (!Sees(r)) continue;
                string app = NameOf(PidOf(h)), title = TitleOf(h);
                IntPtr mine = CreateRectRgn(r.L, r.T, r.R, r.B);
                try
                {
                    Page page = PageIn(h, title, r);
                    if (secretApps.IsMatch(app) || secretTitles.IsMatch(title) || (page != null && !string.IsNullOrEmpty(page.Says)))
                    {
                        IntPtr rest = CreateRectRgn(0, 0, 0, 0);
                        RECT box;
                        bool seen = CombineRgn(rest, mine, covered, 4) > 1 && GetRgnBox(rest, out box) > 1 && Sees(box);
                        DeleteObject(rest);
                        if (seen) return page != null && !string.IsNullOrEmpty(page.Says) ? page.Says : app.Length > 0 ? app : title;
                    }
                    // Only a window that is surely not see-through hides what is behind it: not layered, not drawn by itself, without a shape of
                    // its own (a frame with a hole), and not IMPEX's glass pane.
                    if ((GetWindowLong(h, -20) & (0x80000 | 0x20 | 0x200000)) == 0 && GetWindowRgn(h, rgn) == 0 && !IsOwn(PidOf(h))) CombineRgn(covered, covered, mine, 2);
                }
                finally { DeleteObject(mine); }
            }
            return SecretInPreview();
        }
        finally { DeleteObject(covered); DeleteObject(rgn); }
    }
    /** Could passwords be seen at any time from `since` (milliseconds since 1970) until now? Only somebody who looked all that time can say. */
    static Dictionary<string, object> See(double since)
    {
        if (secretApps == null) throw new HandsProblem("It was not told what to look for.", "failed");
        long asked = Now();
        Scan();
        // The picture was taken before this question: each page says once more, from now on, what it shows.
        while (true)
        {
            var open = pages.Where(delegate(KeyValuePair<IntPtr, Page> x) { return (x.Value.Says == null || x.Value.Asked < asked) && IsWindowVisible(x.Key) && !IsIconic(x.Key) && !Cloaked(x.Key); }).ToList();
            if (open.Count == 0) break;
            if (Now() - asked > 3500) throw new HandsProblem("A window did not say yet what it shows.", "failed");
            foreach (var x in open) if (!x.Value.Busy && (x.Value.Asked < asked || Now() - x.Value.Asked > 100)) AskPage(x.Key, x.Value);
            Thread.Sleep(10);
        }
        lock (secretLock)
        {
            double from = Now() - Math.Max(0, (DateTime.UtcNow - new DateTime(1970, 1, 1)).TotalMilliseconds - since);
            // What was seen since the question came always counts: the two clocks can be some milliseconds apart, or one was just set back (E-1837).
            if (secretAt >= 0 && secretAt >= Math.Min(from, asked)) return Map("secret", secretName);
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
            if (armed) StillWatching();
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
        m["app"] = NameOf(pid); m["title"] = TitleOf(h); m["win"] = h.ToInt64(); m["clip"] = (long)GetClipboardSequenceNumber();
        RECT r;
        if (GetWindowRect(h, out r)) { m["mid_x"] = (r.L + r.R) / 2; m["mid_y"] = (r.T + r.B) / 2; }
        object high;
        if (m.TryGetValue("h", out high)) { uint dpi = 96; try { dpi = GetDpiForWindow(h); } catch (EntryPointNotFoundException) { } m["high"] = (int)high * 96 / (int)Math.Max(96, dpi); }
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
        mineAt = Now();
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
    /** The mouse is where it was sent. Something can hold it back: a game that has caught it, another program, a screen that has just changed. */
    static void Arrived(int x, int y)
    {
        POINT p = new POINT();
        for (int i = 0; i < 4; i++)
        {
            if (GetCursorPos(out p) && Math.Abs(p.X - x) <= 1 && Math.Abs(p.Y - y) <= 1) return;
            Thread.Sleep(15);
            Check();
            Go(x, y);
        }
        GetCursorPos(out p);
        if (Math.Abs(p.X - x) > 1 || Math.Abs(p.Y - y) > 1) throw new HandsProblem("The mouse did not get there (it is at " + p.X + ", " + p.Y + " instead of " + x + ", " + y + "), so nothing was pressed. Look again.", "changed");
    }
    /** The last look before a button goes down: nothing of IMPEX's own, and nothing Windows would swallow. */
    static void Allowed(int x, int y)
    {
        Check();
        uint pid = OwnerAt(new POINT { X = x, Y = y });
        if (IsOwn(pid)) throw new HandsProblem("IMPEX's own window is in the way there.", "own");
        if (pid != 0 && !selfElevated && Elevated(pid)) throw new HandsProblem("That program runs with administrator rights, and Windows lets only the user press there.", "elevated");
    }
    /** From IMPEX's own box to the window the user worked in, but not while they type into the box. */
    static void LeaveOwn()
    {
        IntPtr f = GetForegroundWindow();
        if (f != IntPtr.Zero && !IsOwn(PidOf(f))) return;
        if (going > 0 || Now() - ownKeyAt < 1200) throw new HandsProblem("The user is typing to IMPEX.", "typing");
        if (f != IntPtr.Zero) { tookFrom = f; tookAt = Now(); }
        if (!Bring(Outside())) throw new HandsProblem("No other window is in front. Click into one first.", "own");
        tookAt = f != IntPtr.Zero ? Now() : -1;
    }
    /** Words and keys go to the window the user worked in, not to IMPEX's own text box. */
    static void KeysOutside()
    {
        Check();
        LeaveOwn();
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

    static readonly object uia = new object();
    static volatile bool uiaReady;
    /** The part of Windows that knows the older kinds of buttons is loaded with the first question, and who asks meanwhile hears "Pane"
     *  instead of "Button": so the first one is asked alone. */
    static void Ready()
    {
        if (uiaReady) return;
        lock (uia)
        {
            if (uiaReady) return;
            try { ClientSettings.RegisterClientSideProviderAssembly(new System.Reflection.AssemblyName("UIAutomationClientsideProviders, Version=4.0.0.0, Culture=neutral, PublicKeyToken=31bf3856ad364e35")); } catch (Exception) { }
            try { object n = AutomationElement.FromHandle(GetForegroundWindow()).Current.Name; } catch (Exception) { }
            uiaReady = true;
        }
    }
    static T Within<T>(int ms, Func<T> f, bool must = false) where T : class
    {
        Ready();
        // A program that hangs must not hang the hands.
        var t = Task.Run(delegate() { PerMonitor(false); try { return f(); } catch (Exception) { return null; } });
        if (t.Wait(ms)) return t.Result;
        // "No answer yet" is not "nothing there": what may be pressed is decided by what stands there, so nothing is pressed.
        if (must) throw new HandsProblem("The program there does not answer Windows at the moment, so it is not known what would be pressed. Wait a second and look again.", "failed");
        return null;
    }
    /** The first question to Windows about a control takes seconds on a slow computer, so it is asked before anyone waits for it. */
    static void WarmUp() { ThreadPool.QueueUserWorkItem(delegate(object o) { try { PerMonitor(false); Ready(); Read(AutomationElement.FocusedElement); } catch (Exception) { } }); }
    static string Clean(string s) { return s == null ? "" : string.Join(" ", s.Split(new[] { ' ', '\t', '\r', '\n', '\u00a0' }, StringSplitOptions.RemoveEmptyEntries)); }
    static string Cut(string s, int n) { return s.Length > n ? s.Substring(0, n) : s; }
    static string TypeName(ControlType t) { string n = t.ProgrammaticName; int dot = n.IndexOf('.'); return dot < 0 ? n : n.Substring(dot + 1); }

    /** The control at a point: the nearest one up the tree that can be pressed, and what it sits in. */
    static AutomationElement Pick(AutomationElement e, out List<AutomationElement> above, out bool canPress)
    {
        AutomationElement hit = e, best = null;
        above = new List<AutomationElement>();
        for (int i = 0; i < 6 && e != null; i++)
        {
            above.Add(e);
            if (best == null && Array.IndexOf(pressable, e.Current.ControlType) >= 0 && (i == 0 || Small(e))) best = e;
            if (best != null && above.Count - above.IndexOf(best) > 3) break;
            try { e = TreeWalker.ControlViewWalker.GetParent(e); } catch (ElementNotAvailableException) { e = null; }
        }
        canPress = best != null;
        return best ?? hit;
    }
    static Dictionary<string, object> Read(AutomationElement e, bool written = false)
    {
        if (e == null) return null;
        AutomationElement hit = e;
        List<AutomationElement> above;
        bool canPress;
        AutomationElement c = Pick(e, out above, out canPress);
        var around = new List<string>();
        foreach (var x in above) { if (x == c) continue; string n = Clean(x.Current.Name); if (n.Length > 0 && n.Length <= 200) around.Add(n); }
        var r = c.Current.BoundingRectangle;
        var m = Map("name", Cut(Clean(c.Current.Name), 200), "type", TypeName(c.Current.ControlType), "around", around);
        bool secret = c.Current.IsPassword || hit.Current.IsPassword;
        if (secret) m["password"] = true;
        if (!r.IsEmpty) { m["left"] = r.Left; m["top"] = r.Top; m["w"] = (int)r.Width; m["h"] = (int)r.Height; }
        m["pressable"] = canPress;
        More(m, c, above);
        if (written && !secret) { string v = Written(c); if (v != null) m["value"] = Cut(v, 2000); }
        return m;
    }
    /** What this Windows' own library for .NET has no name for: the number of the property, asked where that library asks. */
    static object Property(AutomationElement e, int id)
    {
        try
        {
            var f = typeof(AutomationElement).GetField("_hnode", System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic);
            var node = f == null ? null : f.GetValue(e) as SafeHandle;
            object v;
            return node == null || UiaGetPropertyValue(node.DangerousGetHandle(), id, out v) != 0 ? null : v;
        }
        catch (Exception) { return null; }
    }
    /** What a sign without words says when the mouse rests on it, whether a field takes several lines, and what can be chosen in a closed list. */
    static void More(Dictionary<string, object> m, AutomationElement c, List<AutomationElement> above)
    {
        ControlType t = c.Current.ControlType;
        if (((string)m["name"]).Count(char.IsLetterOrDigit) <= 2 && t != ControlType.Document)
        {
            string tip = Clean(c.Current.HelpText);
            foreach (int id in new[] { 30159, 30094 }) if (tip.Length == 0) tip = Clean(Property(c, id) as string); // its description, in the new way and in the old
            if (tip.Length > 0) m["tip"] = Cut(tip, 200);
        }
        if (t == ControlType.Document)
        {
            // A page, or a text box in a frame of its own: that one can be changed.
            object p;
            if (c.TryGetCurrentPattern(ValuePattern.Pattern, out p) && ((ValuePattern)p).Current.IsReadOnly) m["fixed"] = true;
        }
        if (t == ControlType.Edit)
        {
            string says = Property(c, 30102) as string ?? ""; // what a page says about it
            int h = c.Current.NativeWindowHandle;
            if (says.IndexOf("multiline=true", StringComparison.OrdinalIgnoreCase) >= 0) m["lines"] = true;
            else if (says.IndexOf("multiline=false", StringComparison.OrdinalIgnoreCase) >= 0) m["lines"] = false;
            else if (h != 0 && ClassOf(new IntPtr(h)).IndexOf("edit", StringComparison.OrdinalIgnoreCase) >= 0) m["lines"] = (GetWindowLong(new IntPtr(h), -16) & 4) != 0;
        }
        if (t == ControlType.ComboBox)
        {
            // One that is written in only suggests: no key chooses there by itself.
            object p;
            var list = c.TryGetCurrentPattern(TextPattern.Pattern, out p) || c.FindFirst(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Edit)) != null ? new List<string>() : Entries(c);
            if (list != null) m["options"] = list;
        }
        if (t == ControlType.ListItem) foreach (var x in above) if (x != c && (x.Current.ControlType == ControlType.ComboBox || x.Current.ClassName == "ComboLBox")) m["choice"] = true;
    }
    /** The entries of a list to choose from; null: it does not say while it is closed. */
    static List<string> Entries(AutomationElement c)
    {
        var list = c.FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.ListItem));
        return list.Count == 0 ? null : list.Cast<AutomationElement>().Take(60).Select(delegate(AutomationElement x) { return Cut(Clean(x.Current.Name), 200); }).ToList();
    }
    /** A list in a page shows its entries only while it is open, so it is opened and closed again. Nothing is chosen by that. */
    static List<string> Opened()
    {
        var c = AutomationElement.FocusedElement;
        object p;
        if (c == null || c.Current.ControlType != ControlType.ComboBox || !c.TryGetCurrentPattern(ExpandCollapsePattern.Pattern, out p)) return null;
        var how = (ExpandCollapsePattern)p;
        var list = Entries(c);
        if (list != null || how.Current.ExpandCollapseState == ExpandCollapseState.LeafNode) return list;
        bool closed = how.Current.ExpandCollapseState == ExpandCollapseState.Collapsed;
        Check();
        try
        {
            if (closed) how.Expand();
            for (int i = 0; i < 25 && list == null; i++) { Thread.Sleep(40); list = Entries(c); }
        }
        finally { if (closed) { how.Collapse(); for (int i = 0; i < 12 && how.Current.ExpandCollapseState != ExpandCollapseState.Collapsed; i++) Thread.Sleep(40); } }
        return list;
    }
    /** What stands in a field; null: it does not say. A document says its address or everything in it, so it is not asked. */
    static string Written(AutomationElement c)
    {
        ControlType t = c.Current.ControlType;
        if (t == ControlType.Document || c.Current.Name.IndexOf("passw", StringComparison.OrdinalIgnoreCase) >= 0) return null;
        object p;
        if (c.TryGetCurrentPattern(ValuePattern.Pattern, out p)) return Clean(((ValuePattern)p).Current.Value);
        if (t != ControlType.Group && t != ControlType.Custom && t != ControlType.Pane) return null;
        var words = c.FindAll(TreeScope.Descendants, new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Text));
        return Clean(string.Join(" ", words.Cast<AutomationElement>().Take(40).Select(delegate(AutomationElement x) { return x.Current.Name; })));
    }
    /** The words and the buttons around a control, the nearest ones: what a "Yes" there answers, and which button enter in a field would press.
     *  `near`: only the words at this place, whatever they belong to. Throws when nobody can say: "nothing there" would be a promise. */
    static Dictionary<string, object> Box(AutomationElement e, POINT? near)
    {
        List<AutomationElement> above;
        bool canPress;
        AutomationElement c = Pick(e, out above, out canPress);
        int[] me = c.GetRuntimeId();
        var cache = new CacheRequest { TreeScope = TreeScope.Element };
        foreach (var p in new[] { AutomationElement.NameProperty, AutomationElement.ControlTypeProperty, AutomationElement.IsOffscreenProperty, AutomationElement.RuntimeIdProperty, AutomationElement.BoundingRectangleProperty }) cache.Add(p);
        var kinds = new[] { ControlType.Text, ControlType.Button, ControlType.SplitButton, ControlType.Hyperlink, ControlType.Edit, ControlType.ComboBox, ControlType.CheckBox, ControlType.RadioButton, c.Current.ControlType };
        var wanted = new OrCondition(kinds.Select(delegate(ControlType t) { return (Condition)new PropertyCondition(AutomationElement.ControlTypeProperty, t); }).ToArray());
        var texts = new List<string>(); var buttons = new List<string>(); var fields = new List<string>();
        AutomationElement up = c;
        // A page, or a box without a name: the words in it, not those around it.
        bool holds = Array.IndexOf(new[] { ControlType.Document, ControlType.Pane, ControlType.Window, ControlType.Group, ControlType.Custom }, c.Current.ControlType) >= 0;
        // A field in a frame of another site, as those for a card's number are: enter there can press the button of the page around it.
        int frame = near == null && Array.IndexOf(new[] { ControlType.Edit, ControlType.ComboBox, ControlType.CheckBox, ControlType.RadioButton, ControlType.Spinner, ControlType.Group }, c.Current.ControlType) >= 0 ? Frame(c) : -1;
        for (int i = 0; i < 13 + frame; i++)
        {
            if (i > 0 || !holds) up = TreeWalker.ControlViewWalker.GetParent(up);
            if (up == null || up == AutomationElement.RootElement) break;
            if ((holds ? i : i + 1) <= frame) continue;
            AutomationElementCollection found;
            using (cache.Activate()) found = up.FindAll(TreeScope.Descendants, wanted);
            var list = found.Cast<AutomationElement>().Where(delegate(AutomationElement x) { return !x.Cached.IsOffscreen; }).ToList();
            int here = list.FindIndex(delegate(AutomationElement x) { return Automation.Compare((int[])x.GetCachedPropertyValue(AutomationElement.RuntimeIdProperty), me); });
            texts.Clear(); buttons.Clear(); fields.Clear();
            foreach (var x in list.Where(delegate(AutomationElement q) { return q.Cached.ControlType == ControlType.Edit || q.Cached.ControlType == ControlType.ComboBox; }).Take(6))
                try { string v = x.Current.IsPassword ? null : Written(x); if (!string.IsNullOrEmpty(v)) fields.Add(Cut(v, 200)); } catch (ElementNotAvailableException) { }
            // The nearest words come before a button, the small print behind it.
            for (int k = Math.Max(here, 0) - 1; k >= 0 && texts.Count < 6; k--) if (list[k].Cached.ControlType == ControlType.Text) Put(texts, list[k], 0);
            for (int k = here + 1, n = texts.Count + 4; k < list.Count && texts.Count < n; k++) if (list[k].Cached.ControlType == ControlType.Text) Put(texts, list[k], texts.Count);
            for (int k = here + 1; k < list.Count && buttons.Count < 12; k++) if (IsButton(list[k])) Put(buttons, list[k], buttons.Count);
            for (int k = here - 1, n = buttons.Count + 6; k >= 0 && buttons.Count < n; k--) if (IsButton(list[k])) Put(buttons, list[k], buttons.Count);
            bool window = up.Current.ControlType == ControlType.Window || up.Current.ControlType == ControlType.Document;
            if (here < 0) foreach (var x in list.Where(delegate(AutomationElement q) { return q.Cached.ControlType == ControlType.Text && q.Cached.Name.IndexOf('?') >= 0; }).Take(8)) Put(texts, x, 0);
            if (near != null)
            {
                texts.Clear();
                int far = 160; try { far = far * (int)GetDpiForWindow(GetForegroundWindow()) / 96; } catch (EntryPointNotFoundException) { }
                foreach (var x in list)
                {
                    var r = x.Cached.BoundingRectangle;
                    if (r.IsEmpty || texts.Count >= 12) continue;
                    double dx = Math.Max(0, Math.Max(r.Left - near.Value.X, near.Value.X - r.Right)), dy = Math.Max(0, Math.Max(r.Top - near.Value.Y, near.Value.Y - r.Bottom));
                    if (x.Cached.ControlType == ControlType.Text && dx * dx + dy * dy <= far * far) Put(texts, x, texts.Count);
                }
                if (!window) continue;
            }
            if (window || (texts.Count > 0 && buttons.Count > 0)) break;
        }
        return Map("texts", texts, "buttons", buttons, "fields", fields);
    }
    /** How far up the last page lies that is inside another one; -1: there is none. */
    static int Frame(AutomationElement e)
    {
        int page = -1, inner = -1;
        for (int i = 0; i < 60 && e != null && e != AutomationElement.RootElement; i++)
        {
            if (e.Current.ControlType == ControlType.Document) { if (page >= 0) inner = page; page = i; }
            e = TreeWalker.ControlViewWalker.GetParent(e);
        }
        return inner;
    }
    static bool IsButton(AutomationElement x) { ControlType t = x.Cached.ControlType; return t == ControlType.Button || t == ControlType.SplitButton; }
    static void Put(List<string> list, AutomationElement x, int at) { string n = Cut(Clean(x.Cached.Name), 300); if (n.Length > 1 && !list.Contains(n)) list.Insert(Math.Min(at, list.Count), n); }

    /** The first letter into the Start menu opens its search, which is a window of its own. */
    static readonly Regex StartMenu = new Regex("^(?:startmenuexperiencehost|searchhost|searchapp|searchui|shellexperiencehost|explorer)$", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    /** Something else got the keyboard while words are written: a suggestion below the field, the next box of a code, or a button? */
    static bool StillWriting()
    {
        var pressed = new[] { ControlType.Button, ControlType.SplitButton, ControlType.Hyperlink, ControlType.MenuItem, ControlType.CheckBox, ControlType.RadioButton, ControlType.TabItem };
        var said = Within(3000, delegate() { var e = AutomationElement.FocusedElement; return e == null || !(e.Current.IsPassword || Array.IndexOf(pressed, e.Current.ControlType) >= 0) ? "yes" : "no"; }, true);
        return said == "yes";
    }
    /** The program has dealt with everything before. While it opens a box it does not answer, and what is typed meanwhile presses the buttons of
     *  that box: so each letter waits for this. */
    static bool Follows(IntPtr window)
    {
        uint pid; IntPtr r;
        var g = new GUITHREADINFO(); g.size = Marshal.SizeOf(typeof(GUITHREADINFO));
        IntPtr to = GetGUIThreadInfo(GetWindowThreadProcessId(window, out pid), ref g) && g.focus != IntPtr.Zero ? g.focus : window;
        return SendMessageTimeout(to, 0, IntPtr.Zero, IntPtr.Zero, 2, 3000, out r) != IntPtr.Zero || !IsWindow(window);
    }
    /** The box that this program is about to open: it is already the active one of the program, or the window behind it already takes no more input,
     *  a moment before Windows calls it the one in front. */
    static IntPtr Coming(IntPtr window)
    {
        uint pid;
        var g = new GUITHREADINFO(); g.size = Marshal.SizeOf(typeof(GUITHREADINFO));
        if (!GetGUIThreadInfo(GetWindowThreadProcessId(window, out pid), ref g)) return window;
        return g.active != IntPtr.Zero && GetAncestor(g.active, 2) != GetAncestor(window, 2) ? g.active : IsWindowEnabled(window) ? window : IntPtr.Zero;
    }
    static readonly Regex digits = new Regex(@"\d+", RegexOptions.CultureInvariant);
    /** What was judged must be what is there when the key or the button goes down. */
    static void StillThere(Dictionary<string, object> m, Func<AutomationElement> look, IntPtr window)
    {
        object v;
        var was = m.TryGetValue("was", out v) ? v as Dictionary<string, object> : null;
        if (was == null) return;
        IntPtr root = GetAncestor(window, 2);
        if (was.ContainsKey("win") && Convert.ToInt64(was["win"]) != (root == IntPtr.Zero ? window : root).ToInt64()) throw new HandsProblem("Another window is there now.", "changed");
        if (!was.ContainsKey("type")) return;
        var now = Within(5000, delegate() { return Read(look()); }, true) ?? Map("name", "", "type", "");
        string name = (string)now["name"], before = Str(was, "name");
        // "Pause 0:12" is "Pause 0:13" by now. That counts as the same only where nothing had to be asked.
        if (Bool(was, "loose")) { name = digits.Replace(name, "0"); before = digits.Replace(before, "0"); }
        if (name != before || (string)now["type"] != Str(was, "type")) throw new HandsProblem("Something else is there now.", "changed");
    }
    static bool Small(AutomationElement e) { var r = e.Current.BoundingRectangle; return !r.IsEmpty && r.Height < 260; }

    static bool Alike(string name, string aim)
    {
        // Whole words, never letters inside of one: "1" is not "12" and "2x + 3" is not "2x - 3", or a click on one answer of a test goes to its neighbour.
        name = name.Trim(); aim = aim.Trim();
        List<string> n = WordsOf(name), a = WordsOf(aim);
        if (name.Length == 0 || aim.Length == 0) return false;
        if (n.Count == 0 || a.Count == 0) return name == aim || aim.Split(' ').Contains(name);
        // Chinese and Japanese write no spaces between words.
        if (name.Length > 1 && aim.Length > 1 && name.Any(delegate(char c) { return c >= 0x2E80; }) && (aim.Contains(name) || name.Contains(aim))) return true;
        var numbers = a.Where(IsNumber).ToList();
        // "answer 3 of question 2" says two numbers: which one is on the button nobody knows.
        if (n.Count == 1 && IsNumber(n[0]) && numbers.Distinct().Count() > 1) return false;
        if (Holds(a, n) || Holds(n, a)) return true;
        if (numbers.Any(delegate(string w) { return !n.Contains(w); }) || !n.Where(IsSign).SequenceEqual(a.Where(IsSign))) return false;
        var words = a.Where(delegate(string w) { return w.Length > 2 && !IsNumber(w) && !filler.Contains(w); }).ToList();
        return words.Count > 0 && words.Count(delegate(string w) { return n.Any(delegate(string x) { return x == w || (w.Length > 3 && x.StartsWith(w, StringComparison.Ordinal)); }); }) * 2 > words.Count;
    }
    /** Words, numbers ("2x" is one) and the signs of a formula; "A" is an answer, "a" only a word. */
    static readonly Regex wordly = new Regex(@"[×÷≤≥≠√±²³¹⁰⁴-⁹]|(?<!(?:[Cc]trl|[Aa]lt|[Ss]hift|[Cc]md)\s?)[+^=<>*](?=\s{0,2}(?:[\p{N}(√=+-]|\p{L}(?!\p{L})))|(?<=(?:[\p{N})²³]|\p{N}\p{L}{1,3}|(?<!\p{L})\p{L})\s{0,2})[-/](?=\s{0,2}(?:[\p{N}(√=+-]|\p{L}(?!\p{L})))|(?<![\p{L}\p{N}])-(?=[\p{N}(√]|\p{L}(?!\p{L}))|(?<=\d\s?)%|(?<=[\p{N})]|(?<!\p{L})\p{L})\(|\d+(?:[.,/:]\d+)*\p{L}{0,3}(?!\p{L})|\d+(?:[.,/:]\d+)*|\p{L}+");
    static List<string> WordsOf(string s)
    {
        return wordly.Matches(s.Replace('\u2212', '-').Replace('\u2013', '-')).Cast<Match>().Select(delegate(Match m) { return m.Value == "A" ? m.Value : m.Value.ToLowerInvariant(); }).ToList();
    }
    static bool IsNumber(string w) { return char.IsDigit(w[0]); }
    static bool IsSign(string w) { return !char.IsDigit(w[0]) && !char.IsLetter(w[0]); }
    /** All of `part` in one piece. A formula is no part of a longer one; only what stands behind its "=" is. */
    static bool Holds(List<string> all, List<string> part)
    {
        int more = all.Count(IsSign) - part.Count(IsSign);
        for (int i = 0; i + part.Count <= all.Count; i++)
        {
            int k = 0; while (k < part.Count && all[i + k] == part[k]) k++;
            if (k == part.Count && (more == 0 || (more == 1 && i > 0 && all[i - 1] == "=" && i + k == all.Count))) return true;
        }
        return false;
    }
    static readonly HashSet<string> filler = new HashSet<string> { "the", "button", "link", "icon", "field", "box", "tab", "menu", "item", "entry", "text", "bar", "row", "and", "for", "with" };

    static AutomationElement FromPoint(int x, int y) { return AutomationElement.FromPoint(new System.Windows.Point(x, y)); }
    /** What a click there meets. In Chromium's windows Windows names the page for two places where something else is pressed: a box of the browser
     *  itself ("This site is trying to open ...", a page's "OK / Cancel"), over which the page's own window lies, and the words beside a tick box.
     *  In a folder's open menu it names only the pane around the entries. */
    static AutomationElement Under(int x, int y, bool words = true)
    {
        var hit = FromPoint(x, y);
        IntPtr root = GetAncestor(WindowFromPoint(new POINT { X = x, Y = y }), 2);
        string kind = ClassOf(root);
        // Chromium first gives what it found the last time, as long as that lies there too (often the whole page), and asks the page meanwhile.
        if (words && kind.StartsWith("Chrome_WidgetWin", StringComparison.Ordinal)) { Thread.Sleep(40); hit = FromPoint(x, y); }
        if (hit == null) return null;
        if (!kind.StartsWith("Chrome_WidgetWin", StringComparison.Ordinal))
            return kind.StartsWith("Mozilla", StringComparison.Ordinal) || Array.IndexOf(holders, hit.Current.ControlType) < 0 ? hit : Inside(hit, x, y, true) ?? Entry(x, y, root) ?? hit;
        var over = Inside(AutomationElement.FromHandle(root), x, y, false);
        return over ?? (words && hit.Current.ControlType == ControlType.Document ? TickBeside(x, y, root) : null) ?? hit;
    }
    static readonly ControlType[] holders = { ControlType.Pane, ControlType.Document, ControlType.Window, ControlType.Group, ControlType.Custom, ControlType.Menu };
    /** The entry at this place of a menu that belongs to the window in front, where the menu is a window of its own. */
    static AutomationElement Entry(int x, int y, IntPtr root)
    {
        IntPtr f = Outside();
        if (f == IntPtr.Zero || f == root || ClassOf(f).StartsWith("Chrome_WidgetWin", StringComparison.Ordinal) || ClassOf(f).StartsWith("Mozilla", StringComparison.Ordinal)) return null;
        var entries = new AndCondition(new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.MenuItem), new PropertyCondition(AutomationElement.IsOffscreenProperty, false));
        foreach (AutomationElement e in AutomationElement.FromHandle(f).FindAll(TreeScope.Descendants, entries)) { var r = e.Current.BoundingRectangle; if (!r.IsEmpty && r.Contains(x, y)) return e; }
        return null;
    }
    /** The smallest thing in here that can be pressed at this place. A page in it is left out, however large it is, and only what holds the point is followed.
     *  `empties`: also what has no size of its own and counts as off the screen, as the panes do in which Windows 11 keeps a folder's menu. */
    static AutomationElement Inside(AutomationElement from, int x, int y, bool empties)
    {
        var cache = new CacheRequest { TreeScope = TreeScope.Element | TreeScope.Children };
        foreach (var p in new[] { AutomationElement.ControlTypeProperty, AutomationElement.BoundingRectangleProperty, AutomationElement.IsOffscreenProperty }) cache.Add(p);
        AutomationElement best = null;
        double size = 0;
        var left = new Stack<AutomationElement>();
        left.Push(from);
        for (int n = 0; left.Count > 0 && n < 200; n++)
            foreach (AutomationElement k in left.Pop().GetUpdatedCache(cache).CachedChildren)
            {
                var r = k.Cached.BoundingRectangle;
                if (k.Cached.ControlType == ControlType.Document || (k.Cached.IsOffscreen && !(empties && r.IsEmpty)) || (!r.IsEmpty && !r.Contains(x, y))) continue;
                left.Push(k);
                if (r.IsEmpty || Array.IndexOf(pressable, k.Cached.ControlType) < 0 || (best != null && r.Width * r.Height > size)) continue;
                best = k;
                size = r.Width * r.Height;
            }
        return best;
    }
    /** A click on the words of a tick box ticks it, and for Windows nothing stands there but the page. */
    static AutomationElement TickBeside(int x, int y, IntPtr root)
    {
        foreach (int side in new[] { -1, 1 }) for (int d = 16; d <= 240; d += 16)
        {
            if (GetAncestor(WindowFromPoint(new POINT { X = x + side * d, Y = y }), 2) != root) break;
            var e = FromPoint(x + side * d, y);
            ControlType t = e == null ? null : e.Current.ControlType;
            if (t == ControlType.CheckBox || t == ControlType.RadioButton) return e;
            if (t != ControlType.Document) break;
        }
        return null;
    }

    static Dictionary<string, object> At(int x, int y, string near)
    {
        var here = Within(5000, delegate() { return Read(Under(x, y)); }, true);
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
                    var c = Read(Under(px, py, false));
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

    /** Whether this field holds an answer; null: it takes none. Only yes or no goes out, never what stands in it. */
    static object Answered(AutomationElement e, string type)
    {
        if (type == "RadioButton") { object on = e.GetCachedPropertyValue(SelectionItemPattern.IsSelectedProperty, true); return on is bool ? on : null; }
        if (type == "CheckBox") { object how = e.GetCachedPropertyValue(TogglePattern.ToggleStateProperty, true); return how is ToggleState ? (object)((ToggleState)how != ToggleState.Off) : null; }
        if (type != "Edit" && type != "ComboBox") return null;
        object secret = e.GetCachedPropertyValue(AutomationElement.IsPasswordProperty, true);
        if (secret is bool && (bool)secret) return null;
        object only, value;
        // Asked one by one: an old program refuses to say what stands in its password field, and in one question for all that would lose the whole list.
        try { only = e.GetCurrentPropertyValue(ValuePattern.IsReadOnlyProperty, true); value = e.GetCurrentPropertyValue(ValuePattern.ValueProperty, true); } catch (Exception) { return null; }
        if (!(value is string) || (type == "Edit" && only is bool && (bool)only)) return null;
        string v = ((string)value).Trim();
        return v.Length > 0 && !(type == "ComboBox" && Regex.IsMatch(v, @"^(?:[-\u2013\u2026. ]+|(?:please )?(?:select|choose|pick)\b.*)$", RegexOptions.IgnoreCase));
    }
    /** Which radio buttons belong together: "the 2nd of 4", as a browser and most programs say it. Without it only the distances are left. */
    static void Placed(AutomationElement e, Dictionary<string, object> one)
    {
        object at = Property(e, 30152), of = Property(e, 30153); // position in set, size of set
        if (at is int && of is int && (int)at > 0 && (int)of >= (int)at) { one["pos"] = at; one["size"] = of; }
    }
    static Dictionary<string, object> List(int sx, int sy, int sw, int sh, string find, bool words)
    {
        IntPtr f = Outside();
        var items = Within(9000, delegate()
        {
            var cache = new CacheRequest { TreeScope = TreeScope.Element };
            foreach (var p in new[] { AutomationElement.NameProperty, AutomationElement.ControlTypeProperty, AutomationElement.BoundingRectangleProperty, AutomationElement.IsEnabledProperty, AutomationElement.IsPasswordProperty, AutomationElement.RuntimeIdProperty, SelectionItemPattern.IsSelectedProperty, TogglePattern.ToggleStateProperty }) cache.Add(p);
            var kinds = new OrCondition((words ? worthListing.Concat(new[] { ControlType.Text }) : worthListing).Select(delegate(ControlType t) { return (Condition)new PropertyCondition(AutomationElement.ControlTypeProperty, t); }).ToArray());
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
                if (name.Length == 0 && type != "Edit" && type != "ComboBox" && type != "RadioButton" && type != "CheckBox") continue;
                if (!string.IsNullOrEmpty(find) && !Alike(name, find)) continue;
                var one = Map("name", Cut(name, 90), "type", type, "x", (int)cx, "y", (int)cy, "w", (int)r.Width, "h", (int)r.Height, "on", e.Cached.IsEnabled);
                if (type == "Text") { one["name"] = Cut(name, 300); list.Add(one); if (list.Count >= 400) break; continue; }
                object set = Answered(e, type);
                if (set != null) { one["set"] = set; int[] id = e.GetRuntimeId(); if (id != null) one["id"] = string.Join(".", id.Select(delegate(int n) { return n.ToString(); }).ToArray()); }
                if (set != null && type == "RadioButton") Placed(e, one);
                list.Add(one);
                if (list.Count >= (words ? 400 : 150)) break;
            }
            return list;
        });
        if (items == null) throw new HandsProblem("This window does not tell Windows about its controls. Go by the picture.", "failed");
        var m = Map("items", items);
        Describe(m, f);
        return m;
    }

    // ---------- words on the screen ----------
    /** Windows' own reader of words in pictures (Windows 10 and later). It is asked by the names of its parts, so that an older Windows still compiles this. */
    static List<Dictionary<string, object>> ReadWords(int x, int y, int w, int h)
    {
        try
        {
            if (w < 8 || h < 8) return new List<Dictionary<string, object>>();
            int k = Math.Max(w, h) <= 1200 ? 2 : 1; // small letters are read better when they are larger
            var bytes = new byte[w * k * h * k * 4];
            using (var shot = new Bitmap(w, h, PixelFormat.Format32bppArgb))
            using (var big = new Bitmap(w * k, h * k, PixelFormat.Format32bppArgb))
            {
                using (var g = Graphics.FromImage(shot)) g.CopyFromScreen(x, y, 0, 0, shot.Size);
                using (var g = Graphics.FromImage(big)) { g.InterpolationMode = InterpolationMode.HighQualityBicubic; g.DrawImage(shot, 0, 0, w * k, h * k); }
                var lockedBits = big.LockBits(new Rectangle(0, 0, w * k, h * k), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
                try { for (int row = 0; row < h * k; row++) Marshal.Copy(new IntPtr(lockedBits.Scan0.ToInt64() + (long)row * lockedBits.Stride), bytes, row * w * k * 4, w * k * 4); } finally { big.UnlockBits(lockedBits); }
            }
            const string from = ", Windows.Foundation, ContentType=WindowsRuntime";
            var net = System.Reflection.Assembly.Load("System.Runtime.WindowsRuntime, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b77a5c561934e089");
            Type engine = Type.GetType("Windows.Media.Ocr.OcrEngine" + from, true), picture = Type.GetType("Windows.Graphics.Imaging.SoftwareBitmap" + from, true), format = Type.GetType("Windows.Graphics.Imaging.BitmapPixelFormat" + from, true), result = Type.GetType("Windows.Media.Ocr.OcrResult" + from, true);
            Type aLine = Type.GetType("Windows.Media.Ocr.OcrLine" + from, true), aWord = Type.GetType("Windows.Media.Ocr.OcrWord" + from, true);
            object reader = engine.GetMethod("TryCreateFromUserProfileLanguages").Invoke(null, null);
            if (reader == null) throw new HandsProblem("Windows has no reader for the language of this computer.", "failed");
            object buffer = net.GetType("System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeBufferExtensions", true).GetMethod("AsBuffer", new[] { typeof(byte[]) }).Invoke(null, new object[] { bytes });
            object bitmap = picture.GetMethods().First(delegate(System.Reflection.MethodInfo i) { return i.Name == "CreateCopyFromBuffer" && i.GetParameters().Length == 4; }).Invoke(null, new object[] { buffer, Enum.ToObject(format, 87), w * k, h * k });
            object asked = engine.GetMethod("RecognizeAsync").Invoke(reader, new[] { bitmap });
            var asTask = net.GetType("System.WindowsRuntimeSystemExtensions", true).GetMethods().First(delegate(System.Reflection.MethodInfo i) { return i.Name == "AsTask" && i.GetParameters().Length == 1 && i.GetParameters()[0].ParameterType.Name == "IAsyncOperation`1"; }).MakeGenericMethod(result);
            var task = (Task)asTask.Invoke(null, new[] { asked });
            if (!task.Wait(5000)) throw new HandsProblem("Reading the words took too long.", "failed");
            object read = task.GetType().GetProperty("Result").GetValue(task, null);
            var list = new List<Dictionary<string, object>>();
            foreach (object l in (IEnumerable)result.GetProperty("Lines").GetValue(read, null))
            {
                double left = double.MaxValue, top = double.MaxValue, right = 0, bottom = 0;
                var each = new List<Dictionary<string, object>>(); // every word with its own place: a circle goes around one word, not its neighbour
                foreach (object word in (IEnumerable)aLine.GetProperty("Words").GetValue(l, null))
                {
                    object r = aWord.GetProperty("BoundingRect").GetValue(word, null);
                    Func<string, double> of = delegate(string n) { return Convert.ToDouble(r.GetType().GetProperty(n).GetValue(r, null)); };
                    left = Math.Min(left, of("X")); top = Math.Min(top, of("Y")); right = Math.Max(right, of("X") + of("Width")); bottom = Math.Max(bottom, of("Y") + of("Height"));
                    if (each.Count < 60) each.Add(Map("text", Cut(Clean((string)aWord.GetProperty("Text").GetValue(word, null)), 60), "x", x + (int)(of("X") / k), "y", y + (int)(of("Y") / k), "w", (int)(of("Width") / k), "h", (int)(of("Height") / k)));
                }
                if (right > left) list.Add(Map("words", each, "text", Cut(Clean((string)aLine.GetProperty("Text").GetValue(l, null)), 300), "x", x + (int)(left / k), "y", y + (int)(top / k), "w", (int)((right - left) / k), "h", (int)((bottom - top) / k)));
            }
            return list;
        }
        catch (HandsProblem) { throw; }
        catch (Exception e) { throw new HandsProblem("Windows cannot read the words here: " + (e.InnerException ?? e).Message, "failed"); }
    }

    // ---------- what lies in a folder ----------
    /** The files that go by this name in the folder window (or on the desktop). Windows hides the endings it knows: "invoice" can be
     *  invoice.pdf, invoice.bat or both. For a shortcut also what it starts. */
    static List<Dictionary<string, object>> Files(IntPtr window, string name)
    {
        var list = new List<Dictionary<string, object>>();
        var get = System.Reflection.BindingFlags.GetProperty; var call = System.Reflection.BindingFlags.InvokeMethod;
        var t = new Thread(delegate()
        {
            try
            {
                object shell = Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application"));
                var folders = new List<object>();
                foreach (object w in (IEnumerable)Ask(shell, "Windows", call))
                {
                    // Each tab of a folder window is one of these, with the same number.
                    try { if (Convert.ToInt64(Ask(w, "HWND", get)) == window.ToInt64()) folders.Add(Ask(Ask(w, "Document", get), "Folder", get)); } catch (Exception) { }
                }
                if (folders.Count == 0) folders.Add(Ask(shell, "NameSpace", call, 0));
                foreach (object folder in folders)
                {
                    int n = 0;
                    foreach (object i in (IEnumerable)Ask(folder, "Items", call))
                    {
                        if (++n > 4000) break;
                        if (Clean((string)Ask(i, "Name", get)) != name) continue;
                        var one = Map("path", (string)Ask(i, "Path", get));
                        try { if ((bool)Ask(i, "IsLink", get)) { object link = Ask(i, "GetLink", get); one["target"] = (string)Ask(link, "Path", get); one["args"] = (string)Ask(link, "Arguments", get); } } catch (Exception) { }
                        lock (list) list.Add(one);
                    }
                }
            }
            catch (Exception) { }
        });
        t.SetApartmentState(ApartmentState.STA);
        t.IsBackground = true;
        t.Start();
        t.Join(4000);
        lock (list) return list.ToList();
    }

    // ---------- apps ----------
    static List<KeyValuePair<string, string>> apps;
    static object Ask(object o, string member, System.Reflection.BindingFlags how, params object[] args) { return o.GetType().InvokeMember(member, how, null, o, args); }
    /** Everything in the Start menu, Store apps too: name and the id Windows starts it by. */
    static List<KeyValuePair<string, string>> InStartMenu()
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
        list.AddRange(OnDesktop());
        return list;
    }
    /** Games and programs whose sign is only on the desktop. A link to a page or anything else than a program is left out. */
    static List<KeyValuePair<string, string>> OnDesktop()
    {
        var list = new List<KeyValuePair<string, string>>();
        foreach (var place in new[] { Environment.SpecialFolder.DesktopDirectory, Environment.SpecialFolder.CommonDesktopDirectory })
        {
            try
            {
                foreach (string f in Directory.GetFiles(Environment.GetFolderPath(place)))
                {
                    string end = Path.GetExtension(f).ToLowerInvariant();
                    if (end == ".lnk" || (end == ".url" && Regex.IsMatch(File.ReadAllText(f), @"(?im)^URL=(?:steam://rungameid/|com\.epicgames\.launcher://apps/)"))) list.Add(new KeyValuePair<string, string>(Clean(Path.GetFileNameWithoutExtension(f)), f));
                }
            }
            catch (Exception) { }
        }
        return list;
    }
    /** The program that goes by this name best, in the list as it is now; without a key: none. */
    static KeyValuePair<string, string> Best(string w)
    {
        return apps.Select(delegate(KeyValuePair<string, string> a)
        {
            string n = a.Key.ToLowerInvariant();
            int score = n == w ? 0 : n.StartsWith(w) ? 1 : (" " + n).Contains(" " + w) ? 2 : w.Contains(n) && n.Length > 3 ? 3 : n.Contains(w) ? 4 : 9;
            if (score < 9 && n.Contains("uninstall") && !w.Contains("uninstall")) score = 9;
            return new { a, score };
        }).Where(r => r.score < 9).OrderBy(r => r.score).ThenBy(r => r.a.Key.Length).Select(r => r.a).FirstOrDefault();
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
            if (apps == null || apps.Count == 0) apps = InStartMenu();
            string w = what.ToLowerInvariant();
            var best = Best(w);
            if (best.Key == null) { apps = InStartMenu(); best = Best(w); } // installed meanwhile
            if (best.Key == null) throw new HandsProblem("No app called \"" + Cut(what, 80) + "\" is installed.", "failed");
            // What stands on the desktop is a file, what stands in the Start menu an id.
            Process.Start(new ProcessStartInfo("explorer.exe", Path.IsPathRooted(best.Value) && File.Exists(best.Value) ? "\"" + best.Value + "\"" : "shell:AppsFolder\\" + best.Value) { UseShellExecute = false });
            opened = best.Key;
        }
        // Until its window is there, at most a few seconds; an app that was open already comes to the front.
        for (int i = 0; i < 50; i++) { Pause(100); IntPtr f = GetForegroundWindow(); if (f != before && f != IntPtr.Zero && !IsOwn(PidOf(f)) && TitleOf(f).Length > 0) break; }
        Pause(300);
        return opened;
    }

    // ---------- drawing (ADR-0444) ----------
    /** A part of a picture as grey values, row by row: enough to compare with, and small. */
    static string Grey(Image from, Rectangle part, int cols, int rows)
    {
        cols = Math.Max(1, Math.Min(1600, cols)); rows = Math.Max(1, Math.Min(1600, rows));
        using (var small = new Bitmap(cols, rows, PixelFormat.Format24bppRgb))
        {
            using (var g = Graphics.FromImage(small)) using (var edges = new ImageAttributes())
            {
                edges.SetWrapMode(WrapMode.TileFlipXY);
                g.InterpolationMode = InterpolationMode.HighQualityBilinear;
                g.PixelOffsetMode = PixelOffsetMode.HighQuality;
                g.DrawImage(from, new Rectangle(0, 0, cols, rows), part.X, part.Y, part.Width, part.Height, GraphicsUnit.Pixel, edges);
            }
            var bits = small.LockBits(new Rectangle(0, 0, cols, rows), ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
            var line = new byte[bits.Stride];
            var grey = new byte[cols * rows];
            try
            {
                for (int y = 0; y < rows; y++)
                {
                    Marshal.Copy(new IntPtr(bits.Scan0.ToInt64() + (long)y * bits.Stride), line, 0, line.Length);
                    for (int x = 0; x < cols; x++) grey[y * cols + x] = (byte)((line[x * 3] * 29 + line[x * 3 + 1] * 150 + line[x * 3 + 2] * 77) >> 8);
                }
            }
            finally { small.UnlockBits(bits); }
            return Convert.ToBase64String(grey);
        }
    }
    /** What stands on the screen there. It stays in IMPEX: no picture, only how light each spot is. */
    static string OnScreen(int x, int y, int w, int h, int cols, int rows)
    {
        if (w < 1 || h < 1 || w > 20000 || h > 20000) throw new HandsProblem("There is no such place.", "failed");
        using (var all = new Bitmap(w, h, PixelFormat.Format24bppRgb))
        {
            using (var g = Graphics.FromImage(all)) g.CopyFromScreen(x, y, 0, 0, new Size(w, h));
            return Grey(all, new Rectangle(0, 0, w, h), cols, rows);
        }
    }
    /** A picture file, cut to the shape that is asked for. Its lowest strip, where the service writes its name, is left out. */
    static string Decode(byte[] file, int cols, int rows)
    {
        using (var s = new MemoryStream(file)) using (var p = Image.FromStream(s, false, true))
        {
            if (p.Width < 16 || p.Height < 16 || (long)p.Width * p.Height > 16000000) throw new HandsProblem("That picture cannot be used.", "failed");
            int high = (int)(p.Height * 0.955);
            double shape = Math.Min((double)p.Width / cols, (double)high / rows);
            int w = Math.Max(1, (int)(cols * shape)), h = Math.Max(1, (int)(rows * shape));
            return Grey(p, new Rectangle((p.Width - w) / 2, (high - h) / 2, w, h), cols, rows);
        }
    }
    /** Lines with the button down, one after the other, all in the one window that was looked at. */
    static int Strokes(int x, int y, long win, IEnumerable strokes)
    {
        int n = 0;
        IntPtr root = IntPtr.Zero;
        timeBeginPeriod(1);
        try
        {
            foreach (object one in strokes)
            {
                var p = new List<int>();
                foreach (object v in (IEnumerable)one) p.Add(Convert.ToInt32(v, System.Globalization.CultureInfo.InvariantCulture));
                if (p.Count < 2) continue;
                Check();
                var start = new POINT { X = x + p[0], Y = y + p[1] };
                IntPtr there = GetAncestor(WindowFromPoint(start), 2);
                if (n == 0) root = there;
                if (there != root || (win != 0 && there.ToInt64() != win)) throw new HandsProblem("Another window is in the way of the drawing.", "failed");
                Go(start.X, start.Y);
                if (n == 0) { Pause(80); Allowed(start.X, start.Y); }
                Thread.Sleep(1);
                Send(Mouse(L_DOWN, 0, 0, 0));
                try
                {
                    Thread.Sleep(1);
                    for (int i = 2; i + 1 < p.Count; i += 2) { Check(); Go(x + p[i], y + p[i + 1]); Thread.Sleep(speed == 0 ? 8 : 1); }
                }
                finally { Send(Mouse(L_UP, 0, 0, 0)); }
                Thread.Sleep(speed == 0 ? 8 : 1);
                n++;
            }
        }
        finally { timeEndPeriod(1); }
        return n;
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
                slow = Str(m, "typing") == "slow"; person = slow || Str(m, "typing") == "person";
                taken = false; stopped = false; armed = true;
                if (apps == null) WarmUp();
                if (apps == null) { apps = new List<KeyValuePair<string, string>>(); ThreadPool.QueueUserWorkItem(delegate(object o) { apps = InStartMenu(); }); }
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
                if (!outside) { Check(); LeaveOwn(); outside = true; f = GetForegroundWindow(); }
                var a = (outside ? Within(5000, delegate() { return Read(AutomationElement.FocusedElement, true); }, true) : null) ?? new Dictionary<string, object>();
                a.Remove("left"); a.Remove("top");
                if (IsClipboardFormatAvailable(15)) a["copied"] = "files";
                Describe(a, f);
                return a;
            }
            case "at": return At(x, y, Str(m, "near"));
            case "box":
            {
                Func<Dictionary<string, object>> box = delegate() { return Box(Bool(m, "focus") ? AutomationElement.FocusedElement : Under(x, y), Bool(m, "close") ? new POINT { X = x, Y = y } : (POINT?)null); };
                var b = Within(5000, box, true);
                if (b == null) { Thread.Sleep(150); b = Within(5000, box, true); } // something changed while it was read
                if (b == null) throw new HandsProblem("Windows cannot say what stands around it, so it is not known what this would do. Look again.", "failed");
                return b;
            }
            case "options":
            {
                KeysOutside();
                var list = Within(5000, Opened, true);
                return list == null ? null : Map("options", list);
            }
            case "files": return Map("files", Files(new IntPtr(Convert.ToInt64(m["win"])), Str(m, "name")));
            case "controls": return List(x, y, Int(m, "w"), Int(m, "h"), Str(m, "find"), Bool(m, "words"));
            case "read": return Map("lines", ReadWords(x, y, Int(m, "w"), Int(m, "h")));
            case "move": Glide(x, y); return null;
            case "click":
            {
                bool right = Str(m, "button") == "right";
                Glide(x, y);
                Arrived(x, y);
                StillThere(m, delegate() { return Under(x, y); }, WindowFromPoint(new POINT { X = x, Y = y }));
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
                StillThere(m, delegate() { return Under(x, y); }, WindowFromPoint(new POINT { X = x, Y = y }));
                Allowed(x, y);
                Send(Mouse(L_DOWN, 0, 0, 0));
                try { Pause(120); int was = speed; try { if (speed == 2) speed = 1; Glide(tx, ty); } finally { speed = was; } Pause(100); }
                finally { Send(Mouse(L_UP, 0, 0, 0)); }
                return null;
            }
            case "strokes": return Map("drawn", Strokes(x, y, Convert.ToInt64(m["win"]), (IEnumerable)m["strokes"]));
            case "grey": return Map("grey", OnScreen(x, y, Int(m, "w"), Int(m, "h"), Int(m, "cols"), Int(m, "rows")));
            case "picture": return Map("grey", Decode(Convert.FromBase64String(Str(m, "data")), Int(m, "cols"), Int(m, "rows")));
            case "scroll":
            {
                if (!Bool(m, "here")) Glide(x, y);
                int n = Int(m, "notches");
                for (int i = 0; i < Math.Min(100, Math.Abs(n)); i++) { Check(); Send(Mouse(WHEEL, 0, 0, n > 0 ? -120 : 120)); Thread.Sleep(speed == 2 ? 12 : 35); }
                return null;
            }
            case "type":
            {
                KeysOutside();
                StillThere(m, delegate() { return AutomationElement.FocusedElement; }, GetForegroundWindow());
                string text = Str(m, "text").Replace("\r\n", "\n");
                bool soft = Str(m, "newline") == "shift";
                int done = 0, moves = focusMoves;
                IntPtr start = GetForegroundWindow();
                // A number, a code: a page can go on to the next field by itself, and that one can be for a password.
                bool code = text.Length <= 24 && text.Count(char.IsDigit) * 2 >= text.Length;
                foreach (char c in text)
                {
                    Check();
                    if (code && done > 0) Pause(60);
                    if (!Follows(start)) throw new HandsProblem("The program does not answer after " + done + " characters, so the rest was not written.", done == 0 ? "failed" : "moved");
                    // A box that pops up in the middle would take the rest of the words for its buttons.
                    IntPtr f = GetForegroundWindow();
                    if (f == start) f = Coming(start);
                    for (int i = 0; i < 15 && f == IntPtr.Zero; i++) { Thread.Sleep(10); f = GetForegroundWindow(); }
                    if (f != start && !(StartMenu.IsMatch(NameOf(PidOf(start))) && StartMenu.IsMatch(NameOf(PidOf(f)))))
                        throw new HandsProblem((IsOwn(PidOf(f)) ? "The user turned to IMPEX's own box" : "Another window came in front (" + Cut(TitleOf(f), 80) + ")") + " after " + done + " characters, so the rest was not written.", done == 0 ? "changed" : "moved");
                    start = f;
                    if (focusMoves != moves)
                    {
                        moves = focusMoves;
                        if (!StillWriting()) throw new HandsProblem("Something else got the keyboard after " + done + " characters, so the rest was not written. Look at the screen.", done == 0 ? "changed" : "moved");
                    }
                    if (c == '\n') { if (soft) Send(Key(0x10, 0)); Send(Key(0x0D, 0), Key(0x0D, KEY_UP)); if (soft) Send(Key(0x10, KEY_UP)); }
                    else if (c == '\t') Send(Key(0x09, 0), Key(0x09, KEY_UP));
                    else Send(Letter(c, 0), Letter(c, KEY_UP));
                    done++;
                    // Some programs lose letters that come faster than they draw.
                    // About five letters a second, never two alike, a breath after a sentence (owner, 2026-12-30: "like a normal human (normal speed)").
                    if (person && !code) Pause((slow ? 260 + finger.Next(340) + (c == ' ' && finger.Next(6) == 0 ? 500 + finger.Next(900) : 0) : 110 + finger.Next(130)) + (c == '\n' || ((c == '.' || c == '?' || c == '!' || c == ',') && done < text.Length) ? (slow ? 2 : 1) * (180 + finger.Next(220)) : 0));
                    else if (speed == 0) Thread.Sleep(30); else if (speed == 1 && text.Length < 400) Thread.Sleep(8); else if (done % 12 == 0) Thread.Sleep(10);
                }
                return Map("typed", done);
            }
            case "keys":
            {
                KeysOutside();
                Follows(GetForegroundWindow());
                StillThere(m, delegate() { return AutomationElement.FocusedElement; }, GetForegroundWindow());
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
            case "hold":
            {
                KeysOutside();
                Follows(GetForegroundWindow());
                StillThere(m, delegate() { return AutomationElement.FocusedElement; }, GetForegroundWindow());
                IntPtr where = GetForegroundWindow();
                var down = new List<ushort>();
                try
                {
                    foreach (object k in (IEnumerable)m["chord"]) foreach (ushort vk in KeysOf(Convert.ToString(k))) if (!down.Contains(vk)) { down.Add(vk); Send(Key(vk, 0)); }
                    // Another window that comes up must not get the key.
                    for (long until = Now() + Math.Min(60000, Int(m, "ms")); Now() < until && GetForegroundWindow() == where; ) Pause((int)Math.Max(1, Math.Min(30, until - Now())));
                }
                finally { for (int i = down.Count - 1; i >= 0; i--) Send(Key(down[i], KEY_UP)); }
                return null;
            }
            case "turn":
            {
                KeysOutside();
                int dx = Int(m, "dx"), dy = Int(m, "dy"), parts = Math.Max(1, Math.Min(60, (Math.Abs(dx) + Math.Abs(dy)) / 25)), atX = 0, atY = 0;
                for (int i = 1; i <= parts; i++) { Check(); int nx = dx * i / parts, ny = dy * i / parts; Send(Mouse(MOVE, nx - atX, ny - atY, 0)); atX = nx; atY = ny; Thread.Sleep(8); }
                return null;
            }
            case "cursor": { POINT c; GetCursorPos(out c); return Map("x", c.X, "y", c.Y); }
            case "open": return Map("opened", Open(Str(m, "what")));
            default: throw new HandsProblem("Unknown request.", "failed");
        }
    }
}

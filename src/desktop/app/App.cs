// IMPEX for Windows (ADR-0412): one small program that is the installer, the thing the icon starts, and the uninstaller.
//   from anywhere else   installs the newest release into %LOCALAPPDATA%\Programs\IMPEX (no administrator) and opens it
//   from there           looks for a newer release, puts it in place, sees that it runs, else goes back; then opens the window
//   --hidden             the same without a window (Start with Windows)
//   --check              ends with 10 when there is a newer release, 0 when not (the tray's "Check for updates")
//   --end                ends IMPEX and its window (the tray's "Quit IMPEX")
//   --after <pid>        waits for that program to end first
//   --uninstall [--wipe] [--quiet]
//   --quiet [--name X]   installs without questions
// Built by scripts/build-pc-app.ts with the C# 5 compiler that comes with Windows. Unsigned: a certificate costs money.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

internal static class Program
{
    private const string UninstallKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\IMPEXApp";
    private const int NewerExit = 10;
    /** What IMPEX ends with when the reason lies outside its code (src/shared/stopping.ts): older code would not help. */
    private const int TurnedAway = 69;
    private const int StartMs = 5 * 60 * 1000;

    private static readonly string Home = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "IMPEX");
    private static readonly string Exe = Path.Combine(Home, "IMPEX.exe");
    private static readonly string Self = Assembly.GetExecutingAssembly().Location;
    private static readonly Updates Files = new Updates(Home);
    private static string[] args;
    private static bool quiet;

    [STAThread]
    public static int Main(string[] given)
    {
        args = given;
        quiet = Has("--quiet");
        try { ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12 | (SecurityProtocolType)12288; } // 1.3 where Windows has it
        catch (NotSupportedException) { ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12; }
        Application.EnableVisualStyles();
        try
        {
            if (Has("--remove-files")) { RemoveFiles(); return 0; }
            if (Has("--check")) return Check();
            if (Has("--end")) { EndImpex(); return 0; }
            WaitFor(After("--after"));
            using (var one = new Mutex(false, @"Local\IMPEX.App"))
            {
                bool mine;
                try { mine = one.WaitOne(0); } catch (AbandonedMutexException) { mine = true; }
                if (!mine) return 0; // it is being opened already
                try
                {
                    if (Has("--uninstall")) return Uninstall();
                    return String.Equals(Self, Exe, StringComparison.OrdinalIgnoreCase) ? Open() : Install();
                }
                finally { one.ReleaseMutex(); }
            }
        }
        catch (Stopped) { return 1; }
        catch (Exception e)
        {
            Log("failed: " + e);
            if (!quiet) MessageBox.Show(Plain(e), "IMPEX", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    private static bool Has(string name) { return Array.IndexOf(args, name) >= 0; }
    private static string After(string name) { int i = Array.IndexOf(args, name); return i >= 0 && i + 1 < args.Length ? args[i + 1] : null; }
    private static string Quote(string s) { return "\"" + s + "\""; }

    private static string Plain(Exception e)
    {
        if (e is NotFromImpex) return "The download could not be proven to come from IMPEX, so it was not used (" + e.Message + ").\n\nIf this stays, download IMPEX again from its website.";
        if (e is WebException) return "IMPEX could not be downloaded. Check the internet connection and start it again.\n\n" + e.Message;
        return e.Message;
    }

    private static void Log(string line)
    {
        try
        {
            string file = Path.Combine(Home, "launcher.log");
            Directory.CreateDirectory(Home);
            if (File.Exists(file) && new FileInfo(file).Length > 256 * 1024) File.Delete(file);
            File.AppendAllText(file, DateTime.UtcNow.ToString("s") + "Z " + line + Environment.NewLine);
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
    }

    // ---- open, with the newest version ----

    private static int Check()
    {
        Installed now = Files.State();
        Release r = Updates.Newest(15000);
        return now != null && Updates.Newer(r.version, now.version) && r.version != now.bad ? NewerExit : 0;
    }

    private static int Open()
    {
        if (Ours("electron").Any()) { OpenWindow(); return 0; } // it runs: only bring its window forward
        Stage("Starting IMPEX\u2026", "Start without updating", Update);
        if (Files.State() == null) throw new Exception("IMPEX is not complete. Download it again from its website; your chats and settings stay.");
        OpenWindow();
        return 0;
    }

    /** Never stands in the way of a start: whatever goes wrong here, the version that is there is opened. */
    private static void Update(Progress ui)
    {
        try
        {
            if (File.Exists(Path.Combine(Home, "change.json")))
            {
                EndImpex();
                if (Files.TakeBack(null)) Log("an update was cut off; the old version is back");
            }
            Installed now = Files.State();
            Release r = Updates.Newest(8000);
            if (now != null && (!Updates.Newer(r.version, now.version) || r.version == now.bad)) return;
            ui.Say("Getting the newest IMPEX\u2026");
            Files.Fetch(r, ui.At, () => ui.Stopped);
            ui.Busy("Updating IMPEX\u2026");
            EndImpex();
            Files.Apply(r);
            string why = TryIt();
            if (why == null)
            {
                Files.Keep(r);
                Log("updated to " + r.version);
                RenewSelf();
                Register(r.version);
                return;
            }
            Log(r.version + " did not start: " + why);
            ui.Busy("The update did not start. Going back\u2026");
            EndImpex();
            Files.TakeBack(r.version);
        }
        catch (Stopped) { Log("started without updating"); }
        catch (Exception e)
        {
            Log("no update: " + (e is WebException || e is NotFromImpex ? e.Message : e.ToString()));
            if (File.Exists(Path.Combine(Home, "change.json"))) { EndImpex(); Files.TakeBack(null); }
        }
    }

    /** Starts the new version and waits until it answers. Null when it does, else why it is taken back. */
    private static string TryIt()
    {
        int port = Port();
        try { Updates.Get("http://127.0.0.1:" + port + "/health", 2000); return null; } // another IMPEX has this port: no fault of the new version
        catch (WebException) { } catch (IOException) { }
        var info = new ProcessStartInfo(Node, Quote(Path.Combine(Files.App, "src", "cli", "app.ts"))) { WorkingDirectory = Files.App, UseShellExecute = false, CreateNoWindow = true };
        Surroundings(info);
        info.EnvironmentVariables["IMPEX_NO_WINDOW"] = "1";
        using (Process p = Process.Start(info))
        {
            Stopwatch since = Stopwatch.StartNew();
            int answers = 0;
            while (since.ElapsedMilliseconds < StartMs)
            {
                if (p.WaitForExit(1000)) return p.ExitCode == TurnedAway ? null : "it ended with " + p.ExitCode;
                try { Updates.Get("http://127.0.0.1:" + port + "/health", 2000); answers++; } catch (WebException) { answers = 0; } catch (IOException) { answers = 0; }
                if (answers >= 5) return null; // five seconds in a row
            }
            return "it did not answer for " + StartMs / 60000 + " minutes";
        }
    }

    private static string Node { get { return Path.Combine(Files.App, "runtime", "node.exe"); } }

    /** IMPEX finds the Node (and npx) that came with it first, and nothing on this PC changes how that runs. */
    private static void Surroundings(ProcessStartInfo info)
    {
        info.EnvironmentVariables["PATH"] = Path.Combine(Files.App, "runtime") + ";" + info.EnvironmentVariables["PATH"];
        foreach (string name in new[] { "NODE_OPTIONS", "ELECTRON_RUN_AS_NODE", "IMPEX_STARTED_BY" }) info.EnvironmentVariables.Remove(name);
    }

    private static void OpenWindow()
    {
        string window = Path.Combine(Files.App, "src", "desktop", "electron");
        var info = new ProcessStartInfo(Path.Combine(Files.App, "node_modules", "electron", "dist", "electron.exe"), Quote(window) + " " + Quote("--node=" + Node) + (Has("--hidden") ? " --hidden" : ""))
        { WorkingDirectory = Files.App, UseShellExecute = false };
        Surroundings(info);
        Process.Start(info).Dispose();
    }

    private static int Port()
    {
        string env = Path.Combine(Files.App, ".env");
        Match m = File.Exists(env) ? Regex.Match(File.ReadAllText(env), "^\\s*IMPEX_API_PORT\\s*=\\s*[\"']?(\\d+)", RegexOptions.Multiline | RegexOptions.RightToLeft) : Match.Empty;
        return m.Success ? Int32.Parse(m.Groups[1].Value) : 7700;
    }

    // ---- processes: only those whose program lies in this installation ----

    private static IEnumerable<Process> Ours(string name)
    {
        return Process.GetProcesses().Where(p =>
        {
            try { return (name == null || p.ProcessName.Equals(name, StringComparison.OrdinalIgnoreCase)) && Mine(p.MainModule.FileName); }
            catch (Exception) { return false; } // gone, or another user's
        });
    }

    /** Not what the person made and runs in the workspace. */
    private static bool Mine(string file)
    {
        return new[] { "runtime", "node_modules", "src" }.Any(d => file.StartsWith(Path.Combine(Files.App, d) + "\\", StringComparison.OrdinalIgnoreCase));
    }

    private static void EndImpex()
    {
        for (int i = 0; i < 20; i++) // the window starts IMPEX again, and IMPEX starts helpers: until none is left
        {
            Process[] all = Ours(null).ToArray();
            if (all.Length == 0) return;
            foreach (Process p in all) { try { p.Kill(); p.WaitForExit(5000); } catch (Exception) { } }
            Thread.Sleep(200);
        }
    }

    private static void WaitFor(string pid)
    {
        int id;
        if (!Int32.TryParse(pid, out id)) return;
        try { Process.GetProcessById(id).WaitForExit(20000); } catch (ArgumentException) { }
    }

    // ---- install ----

    private static int Install()
    {
        bool again = Files.State() != null;
        string name = After("--name") ?? Environment.UserName;
        if (!quiet && !again)
            using (var ask = new WelcomeForm(name))
            {
                if (ask.ShowDialog() != DialogResult.OK) return 1;
                name = ask.PersonName;
            }
        Stage("Getting IMPEX\u2026", "Cancel", ui =>
        {
            EndImpex();
            Files.TakeBack(null);
            Release r = Updates.Newest(30000);
            Files.Fetch(r, ui.At, () => ui.Stopped);
            ui.Busy("Installing IMPEX\u2026");
            Files.Apply(r);
            Settings(name);
            Files.Keep(r);
            PutSelf(Self);
            Register(r.version);
            Log("installed " + r.version);
        });
        foreach (string folder in Icons()) MakeIcon(folder);
        Process.Start(new ProcessStartInfo(Exe) { WorkingDirectory = Home, UseShellExecute = false }).Dispose();
        return 0;
    }

    /** The first settings; IMPEX adds its own at its first start (src/setup/first-run.ts). Settings that are there stay. */
    private static void Settings(string name)
    {
        string env = Path.Combine(Files.App, ".env");
        if (File.Exists(env)) return;
        string clean = Regex.Replace(Regex.Replace(name, @"[^\p{L}\p{M} '\-]", " "), @"\s+", " ").Trim();
        if (clean.Length > 40) clean = clean.Substring(0, 40).Trim();
        var lines = new List<string> { "# Made when IMPEX was installed. Keys do not go here: add them in IMPEX, under Models." };
        lines.Add("IMPEX_OWNER_NAME=\"" + (Regex.IsMatch(clean, @"\p{L}") ? clean : "friend") + "\"");
        int port = new[] { 7700 }.Concat(Enumerable.Range(7720, 40)).FirstOrDefault(Free);
        if (port != 7700 && port != 0) lines.Add("IMPEX_API_PORT=" + port);
        File.WriteAllText(env, String.Join("\r\n", lines) + "\r\n", new UTF8Encoding(false));
    }

    private static bool Free(int port)
    {
        try { var l = new TcpListener(IPAddress.Loopback, port) { ExclusiveAddressUse = true }; l.Start(); l.Stop(); return true; }
        catch (SocketException) { return false; }
    }

    /** A running program can be renamed, not replaced. */
    private static void PutSelf(string from)
    {
        string old = Exe + ".old";
        File.Copy(from, Exe + ".new", true); // whole before anything moves: a power cut leaves a program that runs
        try { File.Delete(old); } catch (Exception) { }
        if (File.Exists(Exe)) File.Move(Exe, old + (File.Exists(old) ? DateTime.UtcNow.Ticks.ToString() : ""));
        File.Move(Exe + ".new", Exe);
    }

    private static void RenewSelf()
    {
        string fresh = Path.Combine(Files.App, "launcher", "IMPEX.exe");
        try
        {
            if (File.Exists(fresh) && !File.ReadAllBytes(fresh).SequenceEqual(File.ReadAllBytes(Exe))) PutSelf(fresh);
        }
        catch (Exception e)
        {
            Log("the launcher stays as it was: " + e.Message);
            if (!File.Exists(Exe)) File.Copy(Self + ".old", Exe);
        }
    }

    private static void Register(string version)
    {
        using (RegistryKey u = Registry.CurrentUser.CreateSubKey(UninstallKey))
        {
            u.SetValue("DisplayName", "IMPEX");
            u.SetValue("DisplayVersion", version);
            u.SetValue("Publisher", "IMPEX");
            u.SetValue("DisplayIcon", Exe);
            u.SetValue("InstallLocation", Home);
            u.SetValue("UninstallString", Quote(Exe) + " --uninstall");
            u.SetValue("QuietUninstallString", Quote(Exe) + " --uninstall --quiet");
            u.SetValue("NoModify", 1);
            u.SetValue("NoRepair", 1);
        }
    }

    private static string[] Icons()
    {
        return new[] { Environment.SpecialFolder.DesktopDirectory, Environment.SpecialFolder.Programs }.Select(Environment.GetFolderPath).ToArray();
    }

    private static T WithIcon<T>(string file, Func<dynamic, T> act)
    {
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell", true));
        try
        {
            dynamic icon = shell.CreateShortcut(file);
            try { return act(icon); } finally { Marshal.FinalReleaseComObject(icon); }
        }
        finally { Marshal.FinalReleaseComObject(shell); }
    }

    private static bool OurIcon(string file)
    {
        return File.Exists(file) && WithIcon(file, i => String.Equals((string)i.TargetPath, Exe, StringComparison.OrdinalIgnoreCase));
    }

    /** An icon called IMPEX that opens something else stays: a copy of IMPEX that was set up by hand. */
    private static void MakeIcon(string folder)
    {
        string file = Path.Combine(folder, "IMPEX.lnk");
        if (File.Exists(file) && !OurIcon(file)) file = Path.Combine(folder, "IMPEX app.lnk");
        WithIcon<object>(file, i => { i.TargetPath = Exe; i.WorkingDirectory = Home; i.Description = "IMPEX - You dream. IMPEX builds."; i.Save(); return null; });
    }

    // ---- uninstall ----

    private static int Uninstall()
    {
        bool wipe = Has("--wipe");
        if (!quiet)
        {
            if (MessageBox.Show("Remove IMPEX from this PC?", "IMPEX", MessageBoxButtons.OKCancel, MessageBoxIcon.Question) != DialogResult.OK) return 1;
            wipe = MessageBox.Show("Also delete your chats, your settings and the files IMPEX made?\n\nWith No they stay, and IMPEX finds them if you install it again.", "IMPEX", MessageBoxButtons.YesNo, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) == DialogResult.Yes;
        }
        EndImpex();
        Files.TakeBack(null);
        foreach (string folder in Icons().Concat(new[] { Environment.GetFolderPath(Environment.SpecialFolder.Startup) }))
            foreach (string name in new[] { "IMPEX.lnk", "IMPEX app.lnk" }) if (OurIcon(Path.Combine(folder, name))) File.Delete(Path.Combine(folder, name));
        using (RegistryKey run = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run", true))
            if (run != null) foreach (string v in run.GetValueNames()) if (Convert.ToString(run.GetValue(v)).IndexOf(Exe, StringComparison.OrdinalIgnoreCase) >= 0) run.DeleteValue(v);
        Registry.CurrentUser.DeleteSubKeyTree(UninstallKey, false);
        // A program cannot delete itself: a copy in the folder for temporary files does it once this one has ended.
        string copy = Path.Combine(Path.GetTempPath(), "IMPEX-remove-" + Guid.NewGuid().ToString("N") + ".exe");
        File.Copy(Self, copy);
        Process.Start(new ProcessStartInfo(copy, "--remove-files --quiet --after " + Process.GetCurrentProcess().Id + (wipe ? " --wipe" : "")) { WorkingDirectory = Path.GetTempPath(), UseShellExecute = false }).Dispose();
        return 0;
    }

    private static void RemoveFiles()
    {
        WaitFor(After("--after"));
        if (Has("--wipe")) { Updates.Remove(Home); return; }
        Installed now = Files.State();
        if (now != null) foreach (string e in now.parts.SelectMany(p => p.entries)) Updates.Remove(Path.Combine(Files.App, e));
        foreach (string f in Directory.GetFiles(Home)) Updates.Remove(f);
    }

    // ---- what is on the screen meanwhile ----

    /** Runs `work` beside a small window (none when nobody is to be bothered). What it throws is thrown here. */
    private static void Stage(string title, string wayOut, Action<Progress> work)
    {
        if (quiet || Has("--hidden")) { work(new Progress(null)); return; }
        Exception error = null;
        using (var form = new ProgressForm(title, wayOut))
        {
            var ui = new Progress(form);
            var thread = new Thread(() =>
            {
                try { work(ui); } catch (Exception e) { error = e; }
                form.Done();
            });
            form.Load += delegate { thread.Start(); };
            Application.Run(form);
            thread.Join();
        }
        if (error is Stopped) throw new Stopped();
        if (error != null) throw new Exception(Plain(error), error);
    }
}

/** What the work says about itself; without a window nobody hears it. */
internal sealed class Progress
{
    private readonly ProgressForm form;
    internal Progress(ProgressForm form) { this.form = form; }
    internal bool Stopped { get { return form != null && form.Stopped; } }
    internal void Say(string text) { if (form != null) form.Say(text, true); }
    /** From here on it cannot be stopped. */
    internal void Busy(string text) { if (Stopped) throw new Stopped(); if (form != null) form.Say(text, false); }
    internal void At(int percent) { if (form != null) form.At(percent); }
}

internal sealed class ProgressForm : Form
{
    private readonly Label label = new Label { AutoSize = false, Location = new Point(24, 22), Size = new Size(372, 24) };
    private readonly ProgressBar bar = new ProgressBar { Location = new Point(24, 54), Size = new Size(372, 14), Style = ProgressBarStyle.Marquee };
    private readonly Button stop = new Button { Location = new Point(236, 84), Size = new Size(160, 30), FlatStyle = FlatStyle.System };
    private readonly System.Windows.Forms.Timer appear = new System.Windows.Forms.Timer { Interval = 700 };
    private bool done;
    internal volatile bool Stopped;

    internal ProgressForm(string text, string wayOut)
    {
        Look.Apply(this, new Size(420, 130));
        label.Text = text;
        stop.Text = wayOut;
        stop.Click += delegate { Stopped = true; stop.Enabled = false; };
        Controls.AddRange(new Control[] { label, bar, stop });
        Opacity = 0; // a quick look for updates shows nothing
        appear.Tick += delegate { appear.Stop(); Opacity = 1; };
        appear.Start();
        FormClosing += (s, e) => { if (!done) { e.Cancel = true; if (stop.Enabled) stop.PerformClick(); } };
    }

    private void On(Action act) { if (IsHandleCreated && !IsDisposed) BeginInvoke(act); }
    internal void Say(string text, bool stoppable) { On(() => { label.Text = text; stop.Enabled = stoppable && !Stopped; bar.Style = ProgressBarStyle.Marquee; }); }
    internal void At(int percent) { On(() => { bar.Style = ProgressBarStyle.Continuous; bar.Value = percent; }); }
    internal void Done() { On(() => { done = true; Close(); }); }
}

internal sealed class WelcomeForm : Form
{
    private readonly TextBox name = new TextBox { Location = new Point(28, 268), Size = new Size(230, 26), MaxLength = 40 };
    internal string PersonName { get { return name.Text; } }

    internal WelcomeForm(string suggestion)
    {
        Look.Apply(this, new Size(500, 370));
        var title = new Label { Text = "Install IMPEX", Font = new Font("Segoe UI Semibold", 17), Location = new Point(24, 18), AutoSize = true };
        var text = new Label
        {
            Location = new Point(28, 62), Size = new Size(446, 176),
            Text = "IMPEX is a free AI assistant that works on this PC.\n\n" +
                   "\u2022  It can read and change your files, run programs and use websites to do what you ask.\n" +
                   "\u2022  What you write to it goes to free AI services on the internet. Do not give it anything secret.\n" +
                   "\u2022  Your chats and settings are kept on this PC.\n" +
                   "\u2022  Each time you start it, it gets the newest version by itself.",
        };
        var ask = new Label { Text = "What should IMPEX call you?", Location = new Point(26, 244), AutoSize = true };
        name.Text = suggestion;
        var install = new Button { Text = "Install", DialogResult = DialogResult.OK, Location = new Point(374, 318), Size = new Size(98, 32), FlatStyle = FlatStyle.System };
        var cancel = new Button { Text = "Cancel", DialogResult = DialogResult.Cancel, Location = new Point(268, 318), Size = new Size(98, 32), FlatStyle = FlatStyle.System };
        Controls.AddRange(new Control[] { title, text, ask, name, install, cancel });
        AcceptButton = install;
        CancelButton = cancel;
        ActiveControl = install;
    }
}

internal static class Look
{
    internal static void Apply(Form f, Size size)
    {
        f.Text = "IMPEX";
        f.Font = new Font("Segoe UI", 9.75f);
        f.BackColor = Color.White;
        f.ClientSize = size;
        f.AutoScaleMode = AutoScaleMode.None;
        f.FormBorderStyle = FormBorderStyle.FixedDialog;
        f.MaximizeBox = f.MinimizeBox = false;
        f.StartPosition = FormStartPosition.CenterScreen;
        try { f.Icon = Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location); } catch (ArgumentException) { }
    }
}

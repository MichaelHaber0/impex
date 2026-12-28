// IMPEX from the Microsoft Store (ADR-0460): the small program that Windows starts. The Store installs, updates and removes IMPEX, so this
// one only asks at the first start what to call the person, and opens the window.
//   (nothing)   opens IMPEX, or brings its window forward
//   --hidden    the same without a window; also when it runs as IMPEX-Startup.exe, which Windows starts at sign-in when the person wants that
//   --dive      opens IMPEX Dive
//   --end       ends IMPEX and its window (the tray's "Quit IMPEX")
//   --quiet [--name X]   the first start without questions
// Nobody can write into the folder of a Store app, so settings, chats and work lie in %LOCALAPPDATA%\IMPEX (homeOf in installed.cjs).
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

internal static class Program
{
    private static readonly string Local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
    private static readonly string Home = Path.Combine(Local, "IMPEX");
    private static readonly string Self = Assembly.GetExecutingAssembly().Location;
    private static readonly string App = Path.Combine(Path.GetDirectoryName(Self), "app");
    private static readonly string Node = Path.Combine(App, "runtime", "node.exe");
    /** Node and npm once more, where every program may start them: Windows lets only the app itself into its folder, not a command it runs. */
    private static readonly string Tools = Path.Combine(OwnFolder(), "runtime-" + FileVersionInfo.GetVersionInfo(Node).FileVersion);
    private static string[] args;

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetCurrentPackageFamilyName(ref int length, StringBuilder name);

    [STAThread]
    public static int Main(string[] given)
    {
        args = given;
        Application.EnableVisualStyles();
        try
        {
            if (Has("--end")) { End(); return 0; }
            using (var one = new Mutex(false, @"Local\IMPEX.Store"))
            {
                bool mine;
                try { mine = one.WaitOne(0); } catch (AbandonedMutexException) { mine = true; }
                if (!mine) return 0; // it is being opened already
                try
                {
                    if (!FirstStart()) return 1;
                    if (!Directory.Exists(Tools)) Prepare();
                    Open();
                    return 0;
                }
                finally { one.ReleaseMutex(); }
            }
        }
        catch (Exception e)
        {
            if (!Hidden) MessageBox.Show(e.Message, "IMPEX", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    private static bool Has(string name) { return Array.IndexOf(args, name) >= 0; }
    private static string After(string name) { int i = Array.IndexOf(args, name); return i >= 0 && i + 1 < args.Length ? args[i + 1] : null; }
    private static string Quote(string s) { return "\"" + s + "\""; }
    private static bool Hidden { get { return Has("--hidden") || Has("--quiet") || Path.GetFileName(Self).Equals("IMPEX-Startup.exe", StringComparison.OrdinalIgnoreCase); } }

    /** The first settings; IMPEX adds its own (src/setup/first-run.ts). False: the person does not want to begin. */
    private static bool FirstStart()
    {
        string env = Path.Combine(Home, ".env");
        if (File.Exists(env)) return true;
        string name = After("--name") ?? Environment.UserName;
        if (Hidden && !Has("--quiet")) return false; // nobody is there to be asked
        if (!Has("--quiet"))
            using (var ask = new WelcomeForm(name))
            {
                if (ask.ShowDialog() != DialogResult.OK) return false;
                name = ask.PersonName;
            }
        string clean = Regex.Replace(Regex.Replace(name, @"[^\p{L}\p{M} '\-]", " "), @"\s+", " ").Trim();
        if (clean.Length > 40) clean = clean.Substring(0, 40).Trim();
        var lines = new List<string> { "# Made when IMPEX was first opened. Keys do not go here: add them in IMPEX, under Models." };
        lines.Add("IMPEX_OWNER_NAME=\"" + (Regex.IsMatch(clean, @"\p{L}") ? clean : "friend") + "\"");
        // The IMPEX from the website may be on this PC as well, even if it does not run now: that one has 7700, or one of 7720 to 7759.
        bool other = File.Exists(Path.Combine(Local, "Programs", "IMPEX", "IMPEX.exe"));
        int port = (other ? new int[0] : new[] { 7700 }).Concat(Enumerable.Range(7760, 40)).FirstOrDefault(Free);
        if (port != 7700 && port != 0) lines.Add("IMPEX_API_PORT=" + port);
        Directory.CreateDirectory(Home);
        File.WriteAllText(env, String.Join("\r\n", lines) + "\r\n", new UTF8Encoding(false));
        return true;
    }

    private static bool Free(int port)
    {
        try { var l = new TcpListener(IPAddress.Loopback, port) { ExclusiveAddressUse = true }; l.Start(); l.Stop(); return true; }
        catch (SocketException) { return false; }
    }

    /** The folder that Windows keeps for this app and removes with it. */
    private static string OwnFolder()
    {
        int length = 256;
        var family = new StringBuilder(length);
        int error = GetCurrentPackageFamilyName(ref length, family);
        if (error != 0) throw new Exception("IMPEX has to be opened from the Start menu (Windows error " + error + ").");
        return Path.Combine(Local, "Packages", family.ToString(), "LocalCache");
    }

    /** At the first start, and after an update that brings another Node. Without it IMPEX runs too, only its commands find no Node. */
    private static void Prepare()
    {
        var work = new Thread(() =>
        {
            try
            {
                foreach (string old in Directory.GetDirectories(OwnFolder(), "runtime-*")) try { Directory.Delete(old, true); } catch (Exception) { } // in use: next time
                Copy(Path.Combine(App, "runtime"), Tools + ".new");
                Directory.Move(Tools + ".new", Tools); // whole or not at all
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        });
        if (Hidden) { work.Start(); work.Join(); return; }
        using (var form = new Form())
        {
            Look.Apply(form, new Size(420, 96));
            form.ControlBox = false;
            form.Controls.Add(new Label { Text = "Getting IMPEX ready\u2026", Location = new Point(24, 20), Size = new Size(372, 24) });
            form.Controls.Add(new ProgressBar { Location = new Point(24, 54), Size = new Size(372, 14), Style = ProgressBarStyle.Marquee });
            var look = new System.Windows.Forms.Timer { Interval = 200 };
            look.Tick += delegate { if (!work.IsAlive) { look.Stop(); form.Close(); } };
            form.Load += delegate { work.Start(); look.Start(); };
            Application.Run(form);
            work.Join();
        }
    }

    private static void Copy(string from, string to)
    {
        Directory.CreateDirectory(to);
        foreach (string f in Directory.GetFiles(from)) File.Copy(f, Path.Combine(to, Path.GetFileName(f)));
        foreach (string d in Directory.GetDirectories(from)) Copy(d, Path.Combine(to, Path.GetFileName(d)));
    }

    private static void Open()
    {
        string line = Quote(Path.Combine(App, "src", "desktop", "electron")) + " " + Quote("--node=" + Node) + (Hidden ? " --hidden" : "") + (Has("--dive") ? " --dive" : "");
        var info = new ProcessStartInfo(Path.Combine(App, "node_modules", "electron", "dist", "electron.exe"), line) { WorkingDirectory = Home, UseShellExecute = false };
        // IMPEX finds the Node (and npx) that came with it first, and nothing on this PC changes how that runs.
        info.EnvironmentVariables["PATH"] = Tools + ";" + info.EnvironmentVariables["PATH"];
        foreach (string name in new[] { "NODE_OPTIONS", "ELECTRON_RUN_AS_NODE", "IMPEX_STARTED_BY" }) info.EnvironmentVariables.Remove(name);
        Process.Start(info).Dispose();
    }

    /** Only programs that came with this IMPEX: not what the person made and runs. */
    private static bool Mine(Process p)
    {
        try { return new[] { App, Tools }.Any(d => p.MainModule.FileName.StartsWith(d + "\\", StringComparison.OrdinalIgnoreCase)); }
        catch (Exception) { return false; } // gone, or another user's
    }

    private static void End()
    {
        for (int i = 0; i < 20; i++) // the window starts IMPEX again, and IMPEX starts helpers: until none is left
        {
            Process[] all = Process.GetProcesses().Where(Mine).ToArray();
            if (all.Length == 0) return;
            foreach (Process p in all) { try { p.Kill(); p.WaitForExit(5000); } catch (Exception) { } }
            Thread.Sleep(200);
        }
    }
}

internal sealed class WelcomeForm : Form
{
    private const string Privacy = "https://github.com/MichaelHaber0/impex/blob/main/docs/store/privacy.md";
    private readonly TextBox name = new TextBox { Location = new Point(28, 268), Size = new Size(230, 26), MaxLength = 40 };
    internal string PersonName { get { return name.Text; } }

    internal WelcomeForm(string suggestion)
    {
        Look.Apply(this, new Size(500, 370));
        var title = new Label { Text = "Welcome to IMPEX", Font = new Font("Segoe UI Semibold", 17), Location = new Point(24, 18), AutoSize = true };
        var text = new Label
        {
            Location = new Point(28, 62), Size = new Size(446, 176),
            Text = "IMPEX is a free AI assistant that works on this PC.\n\n" +
                   "\u2022  It can read and change your files, run programs and use websites to do what you ask.\n" +
                   "\u2022  What you write to it goes to free AI services on the internet. Do not give it anything secret.\n" +
                   "\u2022  AI makes mistakes: check what matters.\n" +
                   "\u2022  Your chats and settings are kept on this PC.",
        };
        var ask = new Label { Text = "What should IMPEX call you?", Location = new Point(26, 244), AutoSize = true };
        name.Text = suggestion;
        var privacy = new LinkLabel { Text = "Privacy", Location = new Point(26, 326), AutoSize = true };
        privacy.LinkClicked += delegate { Process.Start(new ProcessStartInfo(Privacy) { UseShellExecute = true }); };
        var start = new Button { Text = "Start", DialogResult = DialogResult.OK, Location = new Point(374, 318), Size = new Size(98, 32), FlatStyle = FlatStyle.System };
        var cancel = new Button { Text = "Cancel", DialogResult = DialogResult.Cancel, Location = new Point(268, 318), Size = new Size(98, 32), FlatStyle = FlatStyle.System };
        Controls.AddRange(new Control[] { title, text, ask, name, privacy, start, cancel });
        AcceptButton = start;
        CancelButton = cancel;
        ActiveControl = start;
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

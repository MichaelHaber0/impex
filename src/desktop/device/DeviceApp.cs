// IMPEX for Windows (ADR-0180, milestone 3): one unsigned exe that installs per user (no admin), shows the consent screen,
// runs the IMPEX agent (bundled Node + IMPEX source) from a tray icon, shows the pairing code, and uninstalls cleanly.
// Built with the C# compiler that ships with Windows (.NET Framework 4.x, C# 5): scripts/build-device-windows.ps1.
// Updates: a release's manifest.json is signed (RSA-3072, SHA-256) with a key kept off GitHub; the public key is built in.
// v1 only tells the person an update exists and installs it when they click.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

internal static class DeviceApp
{
    private const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string UninstallKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\IMPEXDevice";
    private const string RunValue = "IMPEXDevice";
    private const int ConsentVersion = 2; // keep equal to CONSENT_VERSION in src/devicelink/device.ts
    internal static readonly string Home = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "IMPEX");
    internal static readonly string ProgramPath = Path.Combine(Home, "IMPEX.exe");
    private static readonly string Shortcut = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "IMPEX for iMessage.lnk"); // never the owner's own "IMPEX.lnk"
    private static readonly string Source = Assembly.GetExecutingAssembly().Location;

    [STAThread]
    public static void Main(string[] args)
    {
        ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072; // TLS 1.2
        Application.EnableVisualStyles();
        try
        {
            if (Has(args, "--uninstall")) { Uninstall(Has(args, "--quiet")); return; }
            if (Has(args, "--remove-files")) { RemoveFiles(args); return; }
            bool installed = String.Equals(Source, ProgramPath, StringComparison.OrdinalIgnoreCase);
            if (!installed) { Install(Has(args, "--quiet")); return; }
            using (var one = new Mutex(false, @"Local\IMPEX.Device"))
            {
                if (!one.WaitOne(0)) return;
                try { Application.Run(new Tray(!Has(args, "--startup"))); }
                finally { one.ReleaseMutex(); }
            }
        }
        catch (Exception e) { MessageBox.Show(e.Message, "IMPEX", MessageBoxButtons.OK, MessageBoxIcon.Error); }
    }

    internal static bool Has(string[] args, string name) { return Array.IndexOf(args, name) >= 0; }
    internal static string Quote(string s) { return "\"" + s + "\""; }
    internal static string AppDir() { return Path.Combine(Home, "app-" + BuildConfig.Version); }

    // ---- install ----

    /** An update (--quiet) keeps the consent already given; a first install always shows the consent screen. */
    private static bool Consented()
    {
        try { return new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(File.ReadAllText(Path.Combine(Home, "device.json")))["consent"].ToString() == ConsentVersion.ToString(); }
        catch { return false; }
    }

    private static void Install(bool quiet)
    {
        string name = null;
        bool fullAccess = false;
        if (!(quiet && Consented()))
        {
            using (var consent = new ConsentForm())
            {
                if (consent.ShowDialog() != DialogResult.OK) return;
                name = consent.PersonName;
                // IMPEX's Windows tools come as one switch: files, terminal and desktop together (live finding 2026-12-09:
                // without it IMPEX had no file or command tool at all). The consent screen says so plainly.
                fullAccess = true;
            }
        }
        StopInstalledTray();
        Agent.KillStray();
        Directory.CreateDirectory(Home);
        string app = AppDir();
        if (Directory.Exists(app)) Directory.Delete(app, true);
        string zip = Path.Combine(Path.GetTempPath(), "impex-payload-" + Guid.NewGuid().ToString("N") + ".zip");
        try
        {
            using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip"))
            using (FileStream f = File.Create(zip)) { if (s == null) throw new Exception("This installer has no IMPEX files in it."); s.CopyTo(f); }
            ZipFile.ExtractToDirectory(zip, app);
        }
        finally { if (File.Exists(zip)) File.Delete(zip); }
        // Older versions go; the person's data, link and audit log stay.
        // A just-killed node.exe can hold its files for a moment (live finding 2026-12-09: an empty app-0.1.1 stayed), so retry.
        foreach (string d in Directory.GetDirectories(Home, "app-*")) if (!String.Equals(d, app, StringComparison.OrdinalIgnoreCase)) DeleteWithRetry(d, 20);
        WriteSettings(name, fullAccess);
        File.Copy(Source, ProgramPath, true);
        MakeShortcut();
        using (RegistryKey u = Registry.CurrentUser.CreateSubKey(UninstallKey))
        {
            u.SetValue("DisplayName", "IMPEX");
            u.SetValue("DisplayVersion", BuildConfig.Version);
            u.SetValue("Publisher", "IMPEX");
            u.SetValue("UninstallString", Quote(ProgramPath) + " --uninstall");
            u.SetValue("QuietUninstallString", Quote(ProgramPath) + " --uninstall --quiet");
            u.SetValue("DisplayIcon", ProgramPath);
            u.SetValue("InstallLocation", Home);
            u.SetValue("NoModify", 1);
            u.SetValue("NoRepair", 1);
        }
        SetAutostart(true);
        Process.Start(new ProcessStartInfo(ProgramPath, "") { WorkingDirectory = Home, UseShellExecute = true });
    }

    /** Ends every running copy of the installed exe except this process (the tray holds IMPEX.exe open). */
    private static void StopInstalledTray()
    {
        int self = Process.GetCurrentProcess().Id;
        foreach (Process p in Process.GetProcessesByName("IMPEX"))
        {
            try { if (p.Id != self && String.Equals(p.MainModule.FileName, ProgramPath, StringComparison.OrdinalIgnoreCase)) { p.Kill(); p.WaitForExit(5000); } } catch { }
        }
    }

    private static void DeleteWithRetry(string dir, int tries)
    {
        for (int i = 0; i < tries && Directory.Exists(dir); i++)
        {
            try { Directory.Delete(dir, true); } catch { Thread.Sleep(250); }
        }
    }

    internal static string SavedName()
    {
        try { object n; return new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(File.ReadAllText(Path.Combine(Home, "device.json"))).TryGetValue("name", out n) && n != null ? n.ToString() : null; }
        catch { return null; }
    }

    private static void WriteSettings(string name, bool fullAccess)
    {
        var map = new Dictionary<string, object>();
        string file = Path.Combine(Home, "device.json");
        var json = new JavaScriptSerializer();
        if (File.Exists(file)) { try { var old = json.Deserialize<Dictionary<string, object>>(File.ReadAllText(file)); foreach (var kv in old) map[kv.Key] = kv.Value; } catch { } }
        map["relay"] = BuildConfig.Relay;
        map["line"] = BuildConfig.Line;
        if (name != null) { map["name"] = name; map["fullAccess"] = fullAccess; }
        map["consent"] = ConsentVersion;
        File.WriteAllText(file, json.Serialize(map), new UTF8Encoding(false));
    }

    private static void MakeShortcut()
    {
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell", true));
        try
        {
            dynamic sc = shell.CreateShortcut(Shortcut);
            try { sc.TargetPath = ProgramPath; sc.WorkingDirectory = Home; sc.Description = "IMPEX - controlled from iMessage"; sc.Save(); }
            finally { Marshal.FinalReleaseComObject(sc); }
        }
        finally { Marshal.FinalReleaseComObject(shell); }
    }

    internal static bool Autostart() { using (RegistryKey k = Registry.CurrentUser.OpenSubKey(RunKey)) return k != null && k.GetValue(RunValue) != null; }
    internal static void SetAutostart(bool on)
    {
        using (RegistryKey k = Registry.CurrentUser.CreateSubKey(RunKey))
        {
            if (on) k.SetValue(RunValue, Quote(ProgramPath) + " --startup");
            else k.DeleteValue(RunValue, false);
        }
    }

    // ---- uninstall ----

    internal static void Uninstall(bool quiet)
    {
        bool wipe = true;
        if (!quiet)
        {
            if (MessageBox.Show("Uninstall IMPEX? It is disconnected from iMessage first.", "IMPEX", MessageBoxButtons.OKCancel, MessageBoxIcon.Question) != DialogResult.OK) return;
            wipe = MessageBox.Show("Also delete what IMPEX kept on this PC (its memory, conversations and audit log)?", "IMPEX", MessageBoxButtons.YesNo, MessageBoxIcon.Question) == DialogResult.Yes;
        }
        // Started from Windows' Apps list, this is a second process: the tray must go too, or it keeps IMPEX.exe
        // locked and its watchdog restarts the agent (live finding 2026-12-09: the wipe left every file behind).
        StopInstalledTray();
        Agent.KillStray();
        Agent.Disconnect(15000); // best effort: works offline, the relay drops silent PCs later
        SetAutostart(false);
        Registry.CurrentUser.DeleteSubKeyTree(UninstallKey, false);
        try { File.Delete(Shortcut); } catch { }
        // The running exe cannot delete itself: a copy in %TEMP% removes the folder once this process has exited.
        string copy = Path.Combine(Path.GetTempPath(), "IMPEX-remove-" + Guid.NewGuid().ToString("N") + ".exe");
        File.Copy(Source, copy);
        Process.Start(new ProcessStartInfo(copy, "--remove-files " + Process.GetCurrentProcess().Id + (wipe ? " --wipe" : "")) { WorkingDirectory = Path.GetTempPath(), UseShellExecute = false, CreateNoWindow = true });
        Environment.Exit(0);
    }

    private static void RemoveFiles(string[] args)
    {
        int pid;
        if (args.Length > 1 && Int32.TryParse(args[1], out pid)) { try { Process.GetProcessById(pid).WaitForExit(15000); } catch { } }
        bool wipe = Has(args, "--wipe");
        for (int i = 0; i < 120; i++)
        {
            try
            {
                if (Directory.Exists(Home))
                {
                    foreach (string d in Directory.GetDirectories(Home, "app-*")) Directory.Delete(d, true);
                    foreach (string f in new[] { "IMPEX.exe", "status.json", "status.json.tmp", "link.json", "agent.log" }) { string p = Path.Combine(Home, f); if (File.Exists(p)) File.Delete(p); }
                    if (wipe) Directory.Delete(Home, true);
                }
                return;
            }
            catch (IOException) { Thread.Sleep(250); }
            catch (UnauthorizedAccessException) { Thread.Sleep(250); }
        }
    }

    // ---- updates (notify only) ----

    /** The newest release when it is newer than this one and its manifest's signature checks out; else null. */
    internal static Dictionary<string, object> NewerRelease()
    {
        if (String.IsNullOrEmpty(BuildConfig.Repo) || String.IsNullOrEmpty(BuildConfig.UpdateKey)) return null;
        var json = new JavaScriptSerializer();
        using (var web = new WebClient())
        {
            web.Headers[HttpRequestHeader.UserAgent] = "IMPEX-updater";
            var release = json.Deserialize<Dictionary<string, object>>(web.DownloadString("https://api.github.com/repos/" + BuildConfig.Repo + "/releases/latest"));
            string manifestUrl = null, sigUrl = null;
            foreach (object o in (System.Collections.ArrayList)release["assets"])
            {
                var a = (Dictionary<string, object>)o;
                if ((string)a["name"] == "manifest.json") manifestUrl = (string)a["browser_download_url"];
                if ((string)a["name"] == "manifest.sig") sigUrl = (string)a["browser_download_url"];
            }
            if (manifestUrl == null || sigUrl == null) return null;
            byte[] manifest = web.DownloadData(manifestUrl);
            byte[] sig = Convert.FromBase64String(Encoding.ASCII.GetString(web.DownloadData(sigUrl)).Trim());
            if (!Verify(manifest, sig)) throw new Exception("The update's signature does not match. It was not installed.");
            var m = json.Deserialize<Dictionary<string, object>>(Encoding.UTF8.GetString(manifest));
            if ((string)m["product"] != "impex-device") return null;
            return new Version((string)m["version"]) > new Version(BuildConfig.Version) ? m : null;
        }
    }

    internal static bool Verify(byte[] data, byte[] signature)
    {
        using (var rsa = new RSACryptoServiceProvider())
        {
            rsa.PersistKeyInCsp = false;
            rsa.FromXmlString(BuildConfig.UpdateKey);
            return rsa.VerifyData(data, CryptoConfig.MapNameToOID("SHA256"), signature);
        }
    }

    /** Downloads the installer the signed manifest names, checks its SHA-256 and runs it. */
    internal static void InstallUpdate(Dictionary<string, object> manifest)
    {
        string url = (string)manifest["installer"];
        if (!url.StartsWith("https://github.com/" + BuildConfig.Repo + "/releases/download/", StringComparison.Ordinal)) throw new Exception("The update points outside IMPEX's releases. It was not installed.");
        string file = Path.Combine(Path.GetTempPath(), "IMPEX-Setup-" + (string)manifest["version"] + ".exe");
        using (var web = new WebClient()) { web.Headers[HttpRequestHeader.UserAgent] = "IMPEX-updater"; web.DownloadFile(url, file); }
        string hash;
        using (var sha = SHA256.Create()) using (var f = File.OpenRead(file)) hash = BitConverter.ToString(sha.ComputeHash(f)).Replace("-", "").ToLowerInvariant();
        if (hash != ((string)manifest["sha256"]).ToLowerInvariant()) { File.Delete(file); throw new Exception("The downloaded update does not match its signed checksum. It was not installed."); }
        Process.Start(new ProcessStartInfo(file, "--quiet") { UseShellExecute = true });
    }
}

/** The bundled Node running src/cli/device.ts, kept alive with a back-off. */
internal static class Agent
{
    private static Process proc;
    private static int failures;

    private static ProcessStartInfo Info(string extra)
    {
        string app = DeviceApp.AppDir();
        var psi = new ProcessStartInfo(Path.Combine(app, "node.exe"), DeviceApp.Quote(Path.Combine(app, "src", "cli", "device.ts")) + " --home " + DeviceApp.Quote(DeviceApp.Home) + extra)
        {
            WorkingDirectory = app,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardError = true,
            RedirectStandardOutput = true,
        };
        // A clean environment: none of the PC's own NODE_OPTIONS or proxies change how IMPEX runs.
        psi.EnvironmentVariables.Remove("NODE_OPTIONS");
        psi.EnvironmentVariables["NODE_NO_WARNINGS"] = "1";
        return psi;
    }

    internal static bool Running { get { return proc != null && !proc.HasExited; } }

    internal static void Start()
    {
        if (Running) return;
        proc = new Process { StartInfo = Info(""), EnableRaisingEvents = true };
        string log = Path.Combine(DeviceApp.Home, "agent.log");
        DataReceivedEventHandler keep = (s, e) => { if (e.Data != null) { try { File.AppendAllText(log, e.Data + Environment.NewLine); } catch { } } };
        proc.OutputDataReceived += keep;
        proc.ErrorDataReceived += keep;
        proc.Start();
        proc.BeginOutputReadLine();
        proc.BeginErrorReadLine();
        try { if (new FileInfo(log).Length > 1000000) File.Delete(log); } catch { }
    }

    /** Called by the tray's timer: restarts a crashed agent, waiting longer after each crash (up to 5 minutes). */
    internal static int Watch(bool paused, int tick)
    {
        if (paused || Running) { if (Running) failures = 0; return tick; }
        int wait = Math.Min(300, 5 << Math.Min(failures, 6));
        if (tick < wait) return tick + 1;
        failures++;
        Start();
        return 0;
    }

    internal static void Stop()
    {
        if (Running) { try { proc.Kill(); proc.WaitForExit(5000); } catch { } }
        proc = null;
    }

    internal static void KillStray()
    {
        Stop();
        foreach (Process p in Process.GetProcessesByName("node"))
        {
            try { if (p.MainModule.FileName.StartsWith(DeviceApp.Home, StringComparison.OrdinalIgnoreCase)) { p.Kill(); p.WaitForExit(5000); } } catch { }
        }
    }

    /** Stores a free provider key (node device.ts --add-key NAME): the key goes on stdin, never on a command line. */
    internal static string AddKey(string name, string key)
    {
        var psi = Info(" --add-key " + name);
        psi.RedirectStandardInput = true;
        using (Process p = Process.Start(psi))
        {
            p.StandardInput.Write(key);
            p.StandardInput.Close();
            string err = p.StandardError.ReadToEnd();
            if (!p.WaitForExit(30000)) { p.Kill(); return "Saving the key took too long."; }
            return p.ExitCode == 0 ? null : (err.Trim().Length > 0 ? err.Trim().Split('\n')[err.Trim().Split('\n').Length - 1] : "The key was not saved.");
        }
    }

    /** Cuts the iMessage link (node device.ts --disconnect); offline it still forgets the link on this PC. */
    internal static void Disconnect(int timeoutMs)
    {
        string link = Path.Combine(DeviceApp.Home, "link.json");
        if (!File.Exists(Path.Combine(DeviceApp.AppDir(), "node.exe"))) { if (File.Exists(link)) File.Delete(link); return; }
        try
        {
            using (Process p = Process.Start(Info(" --disconnect")))
            {
                if (!p.WaitForExit(timeoutMs)) { p.Kill(); }
            }
        }
        catch { }
        if (File.Exists(link)) File.Delete(link);
    }
}

internal sealed class Tray : ApplicationContext
{
    private readonly NotifyIcon icon = new NotifyIcon();
    private readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer { Interval = 1000 };
    private readonly ToolStripMenuItem statusItem = new ToolStripMenuItem("Starting...") { Enabled = false };
    private readonly ToolStripMenuItem pauseItem = new ToolStripMenuItem("Pause IMPEX");
    private bool paused;
    private int tick;
    private string lastState = "";
    private PairForm pairForm;
    private Dictionary<string, object> update;

    public Tray(bool showWindow)
    {
        Icon ico = null;
        try { ico = Icon.ExtractAssociatedIcon(DeviceApp.ProgramPath); } catch { }
        icon.Icon = ico ?? SystemIcons.Application;
        icon.Text = "IMPEX";
        var menu = new ContextMenuStrip();
        menu.Items.Add(statusItem);
        menu.Items.Add("Show link code / status", null, delegate { ShowPairing(true); });
        menu.Items.Add(new ToolStripSeparator());
        pauseItem.Click += delegate { TogglePause(); };
        menu.Items.Add(pauseItem);
        menu.Items.Add("Disconnect from iMessage", null, delegate { DisconnectNow(); });
        menu.Items.Add("Open audit log", null, delegate { OpenAudit(); });
        menu.Items.Add("Add a free AI key...", null, delegate { using (var k = new KeyForm()) { if (k.ShowDialog() == DialogResult.OK && !paused) { Agent.Stop(); Agent.Start(); } } });
        var autostart = new ToolStripMenuItem("Start with Windows") { Checked = DeviceApp.Autostart(), CheckOnClick = true };
        autostart.CheckedChanged += delegate { DeviceApp.SetAutostart(autostart.Checked); };
        menu.Items.Add(autostart);
        menu.Items.Add("Check for updates", null, delegate { CheckUpdate(true); });
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Uninstall IMPEX", null, delegate { Agent.Stop(); DeviceApp.Uninstall(false); });
        menu.Items.Add("Quit", null, delegate { Quit(); });
        icon.ContextMenuStrip = menu;
        icon.DoubleClick += delegate { ShowPairing(true); };
        icon.BalloonTipClicked += delegate { if (update != null) Install(); };
        icon.Visible = true;
        Agent.Start();
        timer.Tick += delegate { Tick(); };
        timer.Start();
        if (showWindow) ShowPairing(true);
        ThreadPool.QueueUserWorkItem(delegate { Thread.Sleep(60000); try { CheckUpdate(false); } catch { } });
    }

    private void Tick()
    {
        tick = Agent.Watch(paused, tick);
        var s = Status.Read();
        string state = s == null ? "starting" : s.Get("state");
        if (paused) statusItem.Text = "Paused: texts wait until you resume";
        else if (state == "linked") statusItem.Text = "Linked to iMessage" + (s.Get("label") != "" ? " (" + s.Get("label") + ")" : "");
        else if (state == "pairing") statusItem.Text = "Not linked yet: text the code shown";
        else if (state == "error") statusItem.Text = "Problem: " + Trim(s.Get("message"), 60);
        else statusItem.Text = "Starting...";
        icon.Text = Trim("IMPEX - " + statusItem.Text, 63);
        if (state != lastState)
        {
            if (state == "pairing" && lastState != "") ShowPairing(false);
            if (state == "linked" && lastState == "pairing") icon.ShowBalloonTip(5000, "IMPEX", "Linked. Text IMPEX from iMessage.", ToolTipIcon.Info);
            lastState = state;
        }
        if (pairForm != null && !pairForm.IsDisposed) pairForm.Show(s, paused);
    }

    private static string Trim(string s, int n) { return s.Length > n ? s.Substring(0, n - 1) + "…" : s; }

    private void ShowPairing(bool focus)
    {
        if (pairForm == null || pairForm.IsDisposed) pairForm = new PairForm();
        pairForm.Show(Status.Read(), paused);
        pairForm.Visible = true;
        if (focus) pairForm.Activate();
    }

    private void TogglePause()
    {
        paused = !paused;
        pauseItem.Text = paused ? "Resume IMPEX" : "Pause IMPEX";
        if (paused) Agent.Stop(); else Agent.Start();
    }

    private void DisconnectNow()
    {
        if (MessageBox.Show("Disconnect IMPEX from iMessage now? Texts will no longer reach this PC until you link again.", "IMPEX", MessageBoxButtons.OKCancel, MessageBoxIcon.Warning) != DialogResult.OK) return;
        Agent.Stop();
        Agent.Disconnect(15000);
        if (!paused) Agent.Start(); // shows a fresh code
    }

    private static void OpenAudit()
    {
        string f = Path.Combine(DeviceApp.Home, "audit.jsonl");
        if (!File.Exists(f)) File.WriteAllText(f, "");
        Process.Start(new ProcessStartInfo("notepad.exe", DeviceApp.Quote(f)) { UseShellExecute = true });
    }

    private void CheckUpdate(bool asked)
    {
        Dictionary<string, object> m;
        try { m = DeviceApp.NewerRelease(); }
        catch (Exception e) { if (asked) MessageBox.Show("Could not check for updates: " + e.Message, "IMPEX"); return; }
        if (m == null) { if (asked) MessageBox.Show("IMPEX " + BuildConfig.Version + " is the newest version.", "IMPEX"); return; }
        update = m;
        if (asked) Install();
        else icon.ShowBalloonTip(10000, "IMPEX update", "IMPEX " + (string)m["version"] + " is available. Click to install it.", ToolTipIcon.Info);
    }

    private void Install()
    {
        if (MessageBox.Show("Install IMPEX " + (string)update["version"] + " now? IMPEX restarts; your link and memory stay.", "IMPEX", MessageBoxButtons.OKCancel) != DialogResult.OK) return;
        try { DeviceApp.InstallUpdate(update); Quit(); }
        catch (Exception e) { MessageBox.Show(e.Message, "IMPEX", MessageBoxButtons.OK, MessageBoxIcon.Error); }
    }

    private void Quit()
    {
        timer.Stop();
        Agent.Stop();
        icon.Visible = false;
        ExitThread();
    }
}

internal sealed class Status
{
    private readonly Dictionary<string, object> map;
    private Status(Dictionary<string, object> m) { map = m; }
    internal string Get(string k) { object v; return map.TryGetValue(k, out v) && v != null ? Convert.ToString(v) : ""; }
    internal static Status Read()
    {
        try { return new Status(new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(File.ReadAllText(Path.Combine(DeviceApp.Home, "status.json")))); }
        catch { return null; }
    }
}

internal sealed class PairForm : Form
{
    private readonly Label title = new Label { AutoSize = false, Font = new Font("Segoe UI", 13f, FontStyle.Bold), Dock = DockStyle.Top, Height = 40 };
    private readonly Label code = new Label { AutoSize = false, Font = new Font("Consolas", 26f, FontStyle.Bold), Dock = DockStyle.Top, Height = 60, TextAlign = ContentAlignment.MiddleCenter };
    private readonly Label text = new Label { AutoSize = false, Font = new Font("Segoe UI", 10f), Dock = DockStyle.Fill };

    public PairForm()
    {
        Text = "IMPEX";
        Width = 460; Height = 300;
        FormBorderStyle = FormBorderStyle.FixedDialog; MaximizeBox = false; MinimizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        Padding = new Padding(18);
        Controls.Add(text); Controls.Add(code); Controls.Add(title);
        FormClosing += delegate (object s, FormClosingEventArgs e) { if (e.CloseReason == CloseReason.UserClosing) { e.Cancel = true; Hide(); } };
    }

    internal void Show(Status s, bool paused)
    {
        string state = s == null ? "starting" : s.Get("state");
        if (paused) { title.Text = "IMPEX is paused"; code.Text = ""; text.Text = "Texts wait until you choose Resume IMPEX in the tray menu."; return; }
        if (state == "pairing")
        {
            string c = s.Get("code");
            title.Text = "Link IMPEX to your iMessage";
            code.Text = c.Length == 8 ? c.Substring(0, 4) + " " + c.Substring(4) : c;
            text.Text = "From your iPhone, text this to " + s.Get("line") + ":\n\n    pair " + code.Text + "\n\nThen click Yes on this PC when IMPEX asks. The code changes every 10 minutes. Texting \"disconnect\" at any time cuts the link.";
        }
        else if (state == "linked") { title.Text = "IMPEX is linked"; code.Text = "✓"; text.Text = "Text IMPEX from iMessage. Steps that send, delete, pay, install or change settings are asked on this PC first.\n\nText \"disconnect\" or use the tray menu to cut the link."; }
        else if (state == "error") { title.Text = "IMPEX has a problem"; code.Text = ""; text.Text = s.Get("message"); }
        else { title.Text = "IMPEX is starting"; code.Text = ""; text.Text = "One moment..."; }
    }
}

/** A free provider key, typed on this PC only (never by text). Stored in IMPEX's data folder for this Windows user. */
internal sealed class KeyForm : Form
{
    private static readonly string[][] Providers = {
        new[] { "Google Gemini (free tier)", "GEMINI_API_KEY", "https://aistudio.google.com/apikey" },
        new[] { "Groq (free tier)", "GROQ_API_KEY", "https://console.groq.com/keys" },
        new[] { "OpenRouter (free models)", "OPENROUTER_API_KEY", "https://openrouter.ai/settings/keys" },
        new[] { "Mistral (free tier)", "MISTRAL_API_KEY", "https://console.mistral.ai/api-keys" },
    };
    private readonly ComboBox which = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList, Width = 300 };
    private readonly TextBox key = new TextBox { Width = 400, UseSystemPasswordChar = true };

    public KeyForm()
    {
        Text = "Add a free AI key";
        Width = 470; Height = 260;
        FormBorderStyle = FormBorderStyle.FixedDialog; MaximizeBox = false; MinimizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        var panel = new FlowLayoutPanel { Dock = DockStyle.Fill, FlowDirection = FlowDirection.TopDown, Padding = new Padding(14), WrapContents = false };
        panel.Controls.Add(new Label { AutoSize = true, MaximumSize = new Size(420, 0), Text = "IMPEX uses free AI models. A free key of your own makes it faster and more reliable. Free tiers cost nothing; never add a key with billing switched on." });
        foreach (string[] p in Providers) which.Items.Add(p[0]);
        which.SelectedIndex = 0;
        panel.Controls.Add(which);
        var get = new LinkLabel { AutoSize = true, Text = "Get a free key (opens the provider's page)" };
        get.LinkClicked += delegate { Process.Start(new ProcessStartInfo(Providers[which.SelectedIndex][2]) { UseShellExecute = true }); };
        panel.Controls.Add(get);
        panel.Controls.Add(key);
        var save = new Button { Text = "Save", Width = 90 };
        save.Click += delegate
        {
            string err = Agent.AddKey(Providers[which.SelectedIndex][1], key.Text.Trim());
            key.Text = "";
            if (err != null) { MessageBox.Show(err, "IMPEX"); return; }
            DialogResult = DialogResult.OK;
        };
        panel.Controls.Add(save);
        Controls.Add(panel);
        AcceptButton = save;
    }
}

internal sealed class ConsentForm : Form
{
    private readonly TextBox nameBox = new TextBox { Width = 220 };
    private readonly CheckBox agree = new CheckBox { AutoSize = true, Text = "I have read this and want to install IMPEX" };
    internal string PersonName { get { return nameBox.Text.Trim(); } }

    public ConsentForm()
    {
        Text = "Install IMPEX";
        Width = 640; Height = 600;
        FormBorderStyle = FormBorderStyle.FixedDialog; MaximizeBox = false; MinimizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        var body = new TextBox
        {
            Multiline = true, ReadOnly = true, ScrollBars = ScrollBars.Vertical, Dock = DockStyle.Top, Height = 330,
            Font = new Font("Segoe UI", 9.5f), BackColor = SystemColors.Window,
            Text = String.Join("\r\n", new[] {
                "IMPEX is an AI assistant that runs on this PC and that you control by texting it from iMessage.",
                "",
                "What IMPEX can do on this PC, for you and only when you ask by text:",
                "  - read, create, change and delete your files;",
                "  - run commands in a terminal and install programs;",
                "  - use the web and the sites you are signed in to;",
                "  - use the whole desktop like a person would: mouse, keyboard, any app, screenshots.",
                "",
                "What keeps you in control:",
                "  - Linking needs a code shown here and your click on this PC. One iPhone number per PC.",
                "  - Steps that send, delete, pay, install or change settings are asked on this PC first. A 'yes' by text never approves them.",
                "  - Text \"disconnect\" (or use the tray) to cut the link at once. Pause or uninstall from the tray or Windows Settings.",
                "  - Every action is written to an audit log on this PC (tool names and results, not your messages).",
                "  - IMPEX never spends money. It uses free AI models; you can add your own free keys later.",
                "",
                "Privacy, plainly:",
                "  - Your texts travel through Apple, the iMessage service IMPEX uses and IMPEX's relay server. They are not end-to-end encrypted between your phone and this PC. The relay keeps no message log.",
                "  - What IMPEX reads on this PC to do a task is sent to a free AI model provider, whose terms may allow it to keep or train on that text. Do not ask IMPEX to work with anything you would not share.",
                "  - Text from web pages, emails and files can try to trick an AI. IMPEX treats it as untrusted and asks before risky steps, but no AI is perfect: check what it asks you to approve.",
                "",
                "IMPEX is unsigned free software provided as is. You can uninstall it at any time from Settings > Apps.",
            })
        };
        var row = new FlowLayoutPanel { Dock = DockStyle.Top, Height = 36, Padding = new Padding(8, 8, 0, 0) };
        row.Controls.Add(new Label { Text = "What should IMPEX call you?", AutoSize = true, Padding = new Padding(0, 4, 8, 0) });
        nameBox.Text = DeviceApp.SavedName() ?? Environment.UserName;
        row.Controls.Add(nameBox);
        var opts = new FlowLayoutPanel { Dock = DockStyle.Top, Height = 70, FlowDirection = FlowDirection.TopDown, Padding = new Padding(8, 4, 0, 0) };
        opts.Controls.Add(agree);
        var buttons = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 46, FlowDirection = FlowDirection.RightToLeft, Padding = new Padding(8) };
        var cancel = new Button { Text = "Cancel", DialogResult = DialogResult.Cancel, Width = 90 };
        var ok = new Button { Text = "Install", DialogResult = DialogResult.OK, Width = 90, Enabled = false };
        agree.CheckedChanged += delegate { ok.Enabled = agree.Checked && PersonName.Length > 0; };
        nameBox.TextChanged += delegate { ok.Enabled = agree.Checked && PersonName.Length > 0; };
        buttons.Controls.Add(cancel); buttons.Controls.Add(ok);
        Controls.Add(buttons); Controls.Add(opts); Controls.Add(row); Controls.Add(body);
        AcceptButton = ok; CancelButton = cancel;
    }
}

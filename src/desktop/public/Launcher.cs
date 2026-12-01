using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

internal static class Launcher
{
    private const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string UninstallKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\IMPEXPublic";
    private static readonly string Root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "IMPEX Public");
    private static readonly string ProgramPath = Path.Combine(Root, "IMPEX.exe");
    private static readonly string Source = Assembly.GetExecutingAssembly().Location;
    private static readonly string Shortcut = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "IMPEX", "IMPEX.lnk");

    [STAThread]
    public static void Main(string[] args)
    {
        try
        {
            if (Array.IndexOf(args, "--uninstall") >= 0) { Uninstall(); return; }
            if (Array.IndexOf(args, "--remove-files") >= 0) { RemoveInstalledProgram(); return; }
            if (!String.Equals(Source, ProgramPath, StringComparison.OrdinalIgnoreCase)) { Install(); return; }
            using (var instance = new Mutex(false, @"Local\IMPEX.Public.Desktop"))
            {
                if (!instance.WaitOne(0)) { if (!Has(args, "--startup")) OpenImpex(); return; }
                try { RunTray(Has(args, "--startup"), Has(args, "--installed")); }
                finally { instance.ReleaseMutex(); }
            }
        }
        catch (Exception error) { MessageBox.Show(error.Message, "IMPEX", MessageBoxButtons.OK, MessageBoxIcon.Error); }
    }

    private static bool Has(string[] args, string name) { return Array.IndexOf(args, name) >= 0; }
    private static string Quote(string value) { return "\"" + value + "\""; }

    private static void Install()
    {
        if (MessageBox.Show("Install IMPEX for your Windows account and start its tray app when you sign in?", "Install IMPEX", MessageBoxButtons.OKCancel) != DialogResult.OK) return;
        Directory.CreateDirectory(Root);
        if (!File.Exists(ProgramPath)) File.Copy(Source, ProgramPath);
        Directory.CreateDirectory(Path.GetDirectoryName(Shortcut));
        dynamic shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell", true));
        try
        {
            dynamic shortcut = shell.CreateShortcut(Shortcut);
            try
            {
                shortcut.TargetPath = ProgramPath;
                shortcut.WorkingDirectory = Root;
                shortcut.Description = "Open IMPEX";
                shortcut.Save();
            }
            finally { Marshal.FinalReleaseComObject(shortcut); }
        }
        finally { Marshal.FinalReleaseComObject(shell); }
        using (var uninstall = Registry.CurrentUser.CreateSubKey(UninstallKey))
        {
            uninstall.SetValue("DisplayName", "IMPEX");
            uninstall.SetValue("DisplayVersion", "1.0.0");
            uninstall.SetValue("UninstallString", Quote(ProgramPath) + " --uninstall");
            uninstall.SetValue("DisplayIcon", ProgramPath);
            uninstall.SetValue("NoModify", 1);
            uninstall.SetValue("NoRepair", 1);
        }
        SetAutostart(true);
        Start(ProgramPath, "--installed", Root);
    }

    private static void Uninstall()
    {
        if (MessageBox.Show("Uninstall the Windows launcher? Your cloud account stays available online.", "IMPEX", MessageBoxButtons.OKCancel) != DialogResult.OK) return;
        var copy = Path.Combine(Path.GetTempPath(), "IMPEX-remove-" + Guid.NewGuid().ToString("N") + ".exe");
        File.Copy(Source, copy);
        Start(copy, "--remove-files", Path.GetTempPath());
    }

    private static void RemoveInstalledProgram()
    {
        for (int i = 0; i < 25; i++)
        {
            try { File.Delete(ProgramPath); }
            catch (IOException) { Thread.Sleep(200); continue; }
            catch (UnauthorizedAccessException) { Thread.Sleep(200); continue; }
            SetAutostart(false);
            Registry.CurrentUser.DeleteSubKeyTree(UninstallKey, false);
            File.Delete(Shortcut);
            return;
        }
        MessageBox.Show("Close IMPEX from its tray icon and run uninstall again to remove its program file.", "IMPEX");
    }

    private static bool Autostart()
    {
        using (var key = Registry.CurrentUser.OpenSubKey(RunKey)) return key != null && key.GetValue("IMPEXPublic") != null;
    }

    private static void SetAutostart(bool enabled)
    {
        using (var key = Registry.CurrentUser.CreateSubKey(RunKey))
        {
            if (enabled) key.SetValue("IMPEXPublic", Quote(ProgramPath) + " --startup");
            else key.DeleteValue("IMPEXPublic", false);
        }
    }

    private static void RunTray(bool startup, bool initial)
    {
        using (var tray = new NotifyIcon())
        using (var menu = new ContextMenuStrip())
        using (var icon = Icon.ExtractAssociatedIcon(ProgramPath))
        {
            tray.Icon = icon ?? SystemIcons.Application;
            tray.Text = "IMPEX";
            tray.ContextMenuStrip = menu;
            tray.Visible = true;
            tray.DoubleClick += (sender, args) => OpenImpex();
            menu.Items.Add("Open IMPEX", null, (sender, args) => OpenImpex());
            menu.Items.Add("Open local terminal", null, (sender, args) => OpenTerminal());
            var autostart = new ToolStripMenuItem("Start with Windows") { Checked = Autostart(), CheckOnClick = true };
            autostart.CheckedChanged += (sender, args) => SetAutostart(autostart.Checked);
            menu.Items.Add(autostart);
            menu.Items.Add("Uninstall IMPEX", null, (sender, args) => { if (UninstallFromTray()) Application.ExitThread(); });
            menu.Items.Add("Quit", null, (sender, args) => Application.ExitThread());
            if (!startup) OpenImpex();
            if (initial) OpenTerminal();
            Application.Run();
            tray.Visible = false;
        }
    }

    private static bool UninstallFromTray()
    {
        Start(ProgramPath, "--uninstall", Root);
        return true;
    }

    private static void OpenImpex()
    {
        string[] roots = { Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData) };
        foreach (string root in roots)
        {
            if (root.Length == 0) continue;
            string edge = Path.Combine(root, "Microsoft", "Edge", "Application", "msedge.exe");
            if (File.Exists(edge)) { Start(edge, "--app=" + BuildConfig.Origin, Root); return; }
        }
        Start(BuildConfig.Origin, "", Root);
    }

    private static void OpenTerminal()
    {
        string workspace = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "IMPEX Workspace");
        Directory.CreateDirectory(workspace);
        string powershell = Path.Combine(Environment.SystemDirectory, "WindowsPowerShell", "v1.0", "powershell.exe");
        Start(powershell, "-NoLogo -NoProfile", workspace);
    }

    private static void Start(string file, string args, string workingDirectory)
    {
        Process.Start(new ProcessStartInfo(file, args) { WorkingDirectory = workingDirectory, UseShellExecute = true });
    }
}

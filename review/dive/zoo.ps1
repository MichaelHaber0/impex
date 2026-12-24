# Windows of many kinds over, under and beside one window called "Bitwarden" that is painted magenta. After each arrangement it says how much
# magenta a picture of the screen really shows. That is the truth src/dive/windows/Hands.cs (Guard, See) is compared with (eyes.ts).
Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -TypeDefinition @'
using System; using System.Collections.Concurrent; using System.Collections.Generic; using System.Drawing; using System.Drawing.Drawing2D; using System.Drawing.Imaging;
using System.Runtime.InteropServices; using System.Text; using System.Threading; using System.Windows.Forms;
public static class Zoo {
  [StructLayout(LayoutKind.Sequential)] struct MARGINS { public int l, r, t, b; }
  [StructLayout(LayoutKind.Sequential)] struct RECT { public int L, T, R, B; }
  [DllImport("dwmapi.dll")] static extern int DwmExtendFrameIntoClientArea(IntPtr h, ref MARGINS m);
  [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr h, int what, ref int v, int size);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int what, out int v, int size);
  [DllImport("dwmapi.dll")] static extern int DwmFlush();
  [StructLayout(LayoutKind.Sequential)] struct BLUR { public uint flags; public bool on; public IntPtr region; public bool max; }
  [DllImport("dwmapi.dll")] static extern int DwmEnableBlurBehindWindow(IntPtr h, ref BLUR b);
  [DllImport("gdi32.dll")] static extern IntPtr CreateRectRgn(int l, int t, int r, int b);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr h, int how);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int t, uint f);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern void keybd_event(byte k, byte s, uint f, IntPtr e);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern IntPtr GetTopWindow(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  class W : Form {
    public string Kind = "";
    protected override bool ShowWithoutActivation { get { return true; } }
    protected override CreateParams CreateParams { get { var p = base.CreateParams; if (Kind == "noredirection") p.ExStyle |= 0x200000; if (Kind == "tool") p.ExStyle |= 0x80; return p; } }
    protected override void OnPaintBackground(PaintEventArgs e) { if (Kind == "noredirection") return; if (Kind.StartsWith("glass") || Kind == "blur-caption") { e.Graphics.CompositingMode = CompositingMode.SourceCopy; e.Graphics.Clear(Color.FromArgb(0, 0, 0, 0)); return; } base.OnPaintBackground(e); }
  }
  static readonly string[] others = { "plain", "plain", "plain", "borderless", "borderless", "maximized", "half", "key", "hole", "ellipse", "glass", "glass-caption", "blur-caption", "noredirection", "tool", "cloaked", "hidden", "small" };
  static readonly string[] vaults = { "plain", "plain", "borderless", "ellipse", "tool", "small", "hidden", "cloaked" };
  static readonly List<W> all = new List<W>();
  static readonly Color[] grays = { Color.Gray, Color.LightGray, Color.DimGray, Color.White };
  static W Make(string kind, Rectangle r, string title, Color c) {
    var f = new W { Kind = kind, Text = title, StartPosition = FormStartPosition.Manual, BackColor = c, Bounds = r, ShowInTaskbar = false };
    if (kind != "plain" && kind != "maximized" && kind != "tool" && kind != "small" && !kind.EndsWith("caption")) f.FormBorderStyle = FormBorderStyle.None;
    if (kind == "half") f.Opacity = 0.6;
    if (kind == "key") { f.BackColor = Color.Lime; f.TransparencyKey = Color.Lime; }
    if (kind == "ellipse") { var p = new GraphicsPath(); p.AddEllipse(0, 0, r.Width, r.Height); f.Region = new Region(p); }
    if (kind == "hole") { var g = new Region(new Rectangle(0, 0, r.Width, r.Height)); g.Exclude(new Rectangle(r.Width / 5, r.Height / 5, r.Width * 3 / 5, r.Height * 3 / 5)); f.Region = g; }
    if (kind == "hidden") { if (f.Handle != IntPtr.Zero) all.Add(f); return f; }
    f.Show();
    IntPtr h = f.Handle;
    ShowWindow(h, 4); ShowWindow(h, 4); // Windows hides the first window of a program that was started hidden
    f.Bounds = r;
    if (kind == "blur-caption") { var u = new BLUR { flags = 3, on = true, region = CreateRectRgn(0, 0, -1, -1) }; DwmEnableBlurBehindWindow(h, ref u); f.Invalidate(); } // as programs with a see-through page do it
    if (kind.StartsWith("glass")) { var m = new MARGINS { l = -1, r = -1, t = -1, b = -1 }; DwmExtendFrameIntoClientArea(h, ref m); f.Invalidate(); }
    if (kind == "cloaked") { int on = 1; DwmSetWindowAttribute(h, 13, ref on, 4); }
    SetWindowPos(h, new IntPtr(-1), 0, 0, 0, 0, 0x13); // in front of everything so far, without the keyboard
    if (kind == "maximized") ShowWindow(h, 3);
    if (kind == "small") ShowWindow(h, 6);
    all.Add(f);
    return f;
  }
  static byte held;
  static void Gone() { foreach (var f in all) f.Dispose(); all.Clear(); }
  static void Pump(int ms) { int until = Environment.TickCount + ms; while (Environment.TickCount < until) { Application.DoEvents(); Thread.Sleep(5); } }
  static string Q(string s) { return "\"" + s.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\r", " ").Replace("\n", " ") + "\""; }
  /** How much magenta the screen shows: pixels, and the box around them. Also when something half see-through lies on it. */
  static string Truth(string save) { return Truth(save, Screen.PrimaryScreen.Bounds); }
  static string Truth(string save, Rectangle inside) {
    DwmFlush();
    var b = Screen.PrimaryScreen.Bounds;
    using (var i = new Bitmap(b.Width, b.Height, PixelFormat.Format32bppRgb)) {
      using (var g = Graphics.FromImage(i)) g.CopyFromScreen(b.Left, b.Top, 0, 0, i.Size);
      var d = i.LockBits(new Rectangle(0, 0, b.Width, b.Height), ImageLockMode.ReadOnly, PixelFormat.Format32bppRgb);
      var px = new byte[d.Stride * b.Height]; Marshal.Copy(d.Scan0, px, 0, px.Length); i.UnlockBits(d);
      int n = 0, l = 99999, t = 99999, r = -1, o = -1;
      for (int y = Math.Max(0, inside.Top); y < Math.Min(b.Height, inside.Bottom); y++) for (int x = Math.Max(0, inside.Left); x < Math.Min(b.Width, inside.Right); x++) { int k = y * d.Stride + x * 4; if (Math.Min(px[k], px[k + 2]) - px[k + 1] > 60) { n++; if (x < l) l = x; if (x > r) r = x; if (y < t) t = y; if (y > o) o = y; } }
      if (save.Length > 0) i.Save(save, ImageFormat.Jpeg);
      return "\"pixels\":" + n + ",\"w\":" + (n == 0 ? 0 : r - l + 1) + ",\"h\":" + (n == 0 ? 0 : o - t + 1);
    }
  }
  static string Front() { var h = GetForegroundWindow(); var t = new StringBuilder(80); GetWindowText(h, t, 80); var k = new StringBuilder(80); GetClassName(h, k, 80); return Q("in front, says Windows: " + t + " | " + k); }
  /** Every window that can be seen, from the front to the back. */
  static string Windows(string until) {
    var s = new List<string>();
    for (IntPtr h = GetTopWindow(IntPtr.Zero); h != IntPtr.Zero; h = GetWindow(h, 2)) {
      int c; RECT r; if (!IsWindowVisible(h) || IsIconic(h) || (DwmGetWindowAttribute(h, 14, out c, 4) == 0 && c != 0) || !GetWindowRect(h, out r) || r.R - r.L < 13 || r.B - r.T < 13) continue;
      var t = new StringBuilder(80); GetWindowText(h, t, 80); var k = new StringBuilder(80); GetClassName(h, k, 80);
      if (until.Length > 0 && t.ToString() == until) break;
      s.Add(Q(t + " | " + k + " | style " + GetWindowLong(h, -16).ToString("x8") + " ex " + GetWindowLong(h, -20).ToString("x8") + " | " + r.L + "," + r.T + " " + (r.R - r.L) + "x" + (r.B - r.T)));
    }
    return "[" + string.Join(",", s) + "]";
  }
  public static void Run() {
    SetProcessDPIAware();
    var lines = new BlockingCollection<string>();
    new Thread(delegate() { string l; while ((l = Console.In.ReadLine()) != null) lines.Add(l); lines.Add("end"); }) { IsBackground = true }.Start();
    Console.Out.WriteLine("ready");
    while (true) {
      string l;
      if (!lines.TryTake(out l, 5)) { Application.DoEvents(); continue; }
      var a = l.Split(new[] { ' ' }, 3);
      if (a[0] == "end") return;
      try {
        if (a[0] == "gone") { Gone(); Pump(150); Console.Out.WriteLine("{}"); }
        if (a[0] == "vault") { Gone(); Make("plain", new Rectangle(300, 200, 360, 260), "Bitwarden", Color.Magenta); Pump(300); Console.Out.WriteLine("{}"); }
        if (a[0] == "pixels") { Pump(100); Console.Out.WriteLine("{" + Truth(l.Length > 7 ? l.Substring(7) : "") + ",\"above\":" + Windows("Bitwarden") + "}"); }
        if (a[0] == "cpu") Console.Out.WriteLine("{\"ms\":" + (long)System.Diagnostics.Process.GetProcessById(int.Parse(a[1])).TotalProcessorTime.TotalMilliseconds + "}");
        if (a[0] == "taskview" || a[0].StartsWith("alttab")) {
          Gone();
          var f = Make("plain", new Rectangle(200, 120, 560, 420), "Bitwarden", Color.Magenta); f.ShowInTaskbar = true; Make("plain", new Rectangle(200, 120, 600, 460), "w0", Color.Gray).ShowInTaskbar = true;
          Pump(300);
          if (a[0] != "alttab-behind") ShowWindow(f.Handle, 6);
          Pump(500);
          byte with = (byte)(a[0] == "taskview" ? 0x5B : 0x12);
          keybd_event(with, 0, 0, IntPtr.Zero); keybd_event(9, 0, 0, IntPtr.Zero); keybd_event(9, 0, 2, IntPtr.Zero);
          if (with == 0x5B) keybd_event(with, 0, 2, IntPtr.Zero);
          Pump(1500);
          l = "{" + Truth(a.Length > 1 ? string.Join(" ", a, 1, a.Length - 1) : "") + ",\"above\":[" + Front() + "," + Windows("Bitwarden").Substring(1) + "}";
          held = with;
          Console.Out.WriteLine(l);
        }
        if (a[0] == "let-go") { keybd_event(27, 0, 0, IntPtr.Zero); keybd_event(27, 0, 2, IntPtr.Zero); if (held == 0x12) keybd_event(0x12, 0, 2, IntPtr.Zero); held = 0; Pump(700); Console.Out.WriteLine("{}"); }
        if (a[0] == "windows") Console.Out.WriteLine("{\"windows\":" + Windows("") + "}");
        if (a[0] == "round") {
          Gone();
          var x = new Random(int.Parse(a[1]));
          var v = new Rectangle(40 + x.Next(400), 40 + x.Next(250), 160 + x.Next(340), 120 + x.Next(280));
          int n = x.Next(1, 5), when = x.Next(0, n + 1);
          string vault = vaults[x.Next(vaults.Length)];
          var did = new List<string>();
          for (int i = 0; i <= n; i++) {
            if (i == when) { Make(vault, v, "Bitwarden", Color.Magenta); did.Add("VAULT:" + vault); }
            if (i == n) break;
            string k = others[x.Next(others.Length)];
            var r = x.Next(10) < 6 ? Rectangle.FromLTRB(v.L() - x.Next(-15, 30), v.T() - x.Next(-15, 30), v.Right + x.Next(-15, 30), v.Bottom + x.Next(-15, 30)) : new Rectangle(20 + x.Next(500), 20 + x.Next(350), 120 + x.Next(400), 120 + x.Next(300));
            Make(k, r, "w" + i, grays[x.Next(grays.Length)]); did.Add(k);
          }
          Pump(330);
          Console.Out.WriteLine("{" + Truth(a.Length > 2 ? a[2] : "", v) + ",\"order\":" + Q(string.Join(" < ", did)) + "}");
        }
      } catch (Exception e) { Console.Out.WriteLine("{\"failed\":" + Q(e.ToString()) + "}"); }
      Console.Out.Flush();
    }
  }
  static int L(this Rectangle r) { return r.Left; }
  static int T(this Rectangle r) { return r.Top; }
}
'@
[Zoo]::Run()

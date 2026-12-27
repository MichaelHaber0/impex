# PR 362 (E-1837): how often do "two equal walks" over the windows not come, and does an accepted walk ever miss a window that is there?
# The walk is the one of Hands.cs at 5393fbc4. Storms: programs of their own that open and close windows, or change their order, without a pause.
Add-Type -ReferencedAssemblies System.Core -TypeDefinition @'
using System; using System.Collections.Generic; using System.Diagnostics; using System.Linq; using System.Runtime.InteropServices;
public static class Storm {
  [DllImport("user32.dll")] static extern IntPtr GetTopWindow(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr h, uint cmd);
  [DllImport("user32.dll")] static extern bool DestroyWindow(IntPtr h);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int t, uint f);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateWindowExW(uint ex, string c, string n, uint s, int x, int y, int w, int h, IntPtr p, IntPtr m, IntPtr i, IntPtr l);
  static IntPtr Make(string n, int x) { return CreateWindowExW(0x08000080, "Static", n, 0x90000000, x, 500, 150, 60, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero); }
  static List<IntPtr> Walk() { var all = new List<IntPtr>(); for (IntPtr h = GetTopWindow(IntPtr.Zero); h != IntPtr.Zero && all.Count < 20000; h = GetWindow(h, 2)) all.Add(h); return all; }
  public static void Blow(string how, int pause) {
    var hs = new IntPtr[6]; for (int i = 0; i < 6; i++) hs[i] = Make("storm", 20 * i);
    Console.Out.WriteLine("go"); Console.Out.Flush();
    for (int i = 0; ; i = (i + 1) % 6) {
      if (how == "order") SetWindowPos(hs[i], new IntPtr(i % 2), 0, 0, 0, 0, 0x13); // to the front, to the back
      else { DestroyWindow(hs[i]); hs[i] = Make("storm", 20 * i); }
      if (pause > 0) System.Threading.Thread.Sleep(pause);
    }
  }
  public static string Measure(int ms) {
    IntPtr mine = Make("always there", 700); SetWindowPos(mine, new IntPtr(1), 0, 0, 0, 0, 0x13);
    var tries = new List<int>(); var took = new List<double>(); int failed = 0, missed = 0, oneMissed = 0, asked = 0, count = 0;
    var end = Stopwatch.StartNew();
    while (end.ElapsedMilliseconds < ms) {
      asked++; var t = Stopwatch.StartNew(); List<IntPtr> before = null, got = null; int i = 0;
      for (; i < 100; i++) { var all = Walk(); if (i == 0 && !all.Contains(mine)) oneMissed++; if (before != null && all.SequenceEqual(before)) { got = all; break; } before = all; }
      took.Add(t.Elapsed.TotalMilliseconds); tries.Add(i + 1);
      if (got == null) failed++; else { count = got.Count; if (!got.Contains(mine)) missed++; }
    }
    DestroyWindow(mine); tries.Sort(); took.Sort();
    Func<double, int> at = delegate(double p) { return Math.Min(asked - 1, (int)(asked * p)); };
    return string.Format("asked {0}, windows {1}, ONE walk missed it {2}, accepted walks missed it {3}, no two equal {4}, tries p50 {5} p99 {6} max {7}, ms p50 {8:0.00} p99 {9:0.00} max {10:0.00}", asked, count, oneMissed, missed, failed, tries[at(.5)], tries[at(.99)], tries[asked - 1], took[at(.5)], took[at(.99)], took[asked - 1]);
  }
}
'@ -OutputAssembly "$PWD\storm.dll"
Add-Type -Path "$PWD\storm.dll"
foreach ($s in @('open',0,0), @('open',1,15), @('open',4,15), @('open',1,0), @('open',3,0), @('order',1,15), @('order',4,15), @('order',1,0), @('order',3,0)) {
  $ps = @(); for ($i = 0; $i -lt $s[1]; $i++) { $ps += Start-Process powershell -PassThru -WindowStyle Hidden -ArgumentList '-NoProfile', '-Command', "Add-Type -Path '$PWD\storm.dll'; [Storm]::Blow('$($s[0])', $($s[2]))" }
  if ($s[1]) { Start-Sleep 6 }
  "$($s[0]), programs $($s[1]), pause $($s[2]) ms: $([Storm]::Measure(5000)); alive $(@($ps | Where-Object { -not $_.HasExited }).Count)"
  $ps | ForEach-Object { Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue }
}

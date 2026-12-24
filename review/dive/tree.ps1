param([int]$x, [int]$y)
# What UI Automation says about one place: the thing there, and the way down to it from its window, with sizes and what counts as off the screen.
Add-Type -ReferencedAssemblies UIAutomationClient, UIAutomationTypes, WindowsBase -TypeDefinition @'
using System; using System.Text; using System.Runtime.InteropServices; using System.Windows.Automation;
public static class Tree {
  [StructLayout(LayoutKind.Sequential)] public struct P { public int X, Y; }
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(P p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint f);
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr c);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  static string Cls(IntPtr h) { var s = new StringBuilder(200); GetClassName(h, s, 200); return h + " " + s; }
  static string Say(AutomationElement e, int x, int y) { try { var c = e.Current; var r = c.BoundingRectangle; return c.ControlType.ProgrammaticName.Replace("ControlType.", "") + " \"" + c.Name + "\" [" + c.ClassName + "] " + (r.IsEmpty ? "EMPTY" : r.ToString()) + (!r.IsEmpty && r.Contains(x, y) ? " HOLDS IT" : "") + (c.IsOffscreen ? " OFFSCREEN" : "") + (c.NativeWindowHandle != 0 ? " hwnd " + c.NativeWindowHandle : ""); } catch (Exception ex) { return ex.GetType().Name; } }
  static int n;
  static void Walk(AutomationElement e, int d, int x, int y, StringBuilder o) {
    if (n++ > 90 || d > 9) return;
    o.AppendLine(new string(' ', 2 * d) + Say(e, x, y));
    for (var k = TreeWalker.ControlViewWalker.GetFirstChild(e); k != null; k = TreeWalker.ControlViewWalker.GetNextSibling(k)) Walk(k, d + 1, x, y, o);
  }
  public static string Go(int x, int y) {
    try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch {}
    var o = new StringBuilder();
    var p = new P { X = x, Y = y }; IntPtr w = WindowFromPoint(p), root = GetAncestor(w, 2);
    o.AppendLine("window there " + Cls(w) + ", its root " + Cls(root));
    for (int i = 0; i < 2; i++) { var h = AutomationElement.FromPoint(new System.Windows.Point(x, y)); o.AppendLine("from the point: " + Say(h, x, y)); if (i == 1) for (var u = TreeWalker.ControlViewWalker.GetParent(h); u != null; u = TreeWalker.ControlViewWalker.GetParent(u)) o.AppendLine("  in " + Say(u, x, y)); }
    Walk(AutomationElement.FromHandle(root), 0, x, y, o);
    return o.ToString();
  }
}
'@
[Tree]::Go($x, $y)

// The files of an installed IMPEX and how they change (ADR-0412): what is there, what is new, download, check, put in place, take back.
// Nothing here shows a window. The person's own files (.env, data, workspace) lie beside the program's in `app` and are never in a package.
using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;

/** One package of a release: `Entries` are the names it puts into `app`. Each is downloaded only when its key changed. */
internal sealed class Part
{
    public string name { get; set; }
    public string key { get; set; }
    public string url { get; set; }
    public string sha256 { get; set; }
    public long size { get; set; }
    public string[] entries { get; set; }
}

internal sealed class Release
{
    public string product { get; set; }
    public string version { get; set; }
    public string commit { get; set; }
    public Part[] parts { get; set; }
}

/** state.json: what is installed. `bad`: a version that did not start here, not tried again. */
internal sealed class Installed
{
    public string version { get; set; }
    public Part[] parts { get; set; }
    public string bad { get; set; }
}

/** change.json: a change that is under way. While it is there, the old version is what counts. */
internal sealed class Change
{
    public string version { get; set; }
    public string[] before { get; set; }
    public string[] after { get; set; }
    public bool data { get; set; }
}

internal sealed class Stopped : Exception { internal Stopped() : base("Stopped.") { } }

internal sealed class Updates
{
    internal readonly string Home, App, Next, Old, Saved;
    private readonly string stateFile, changeFile;
    private static readonly string[] Theirs = { ".env", "data", "workspace" };
    private const long LargestSaved = 512L * 1024 * 1024;

    internal Updates(string home)
    {
        Home = home;
        App = Path.Combine(home, "app");
        Next = Path.Combine(home, "next");
        Old = Path.Combine(home, "old");
        Saved = Path.Combine(home, "saved");
        stateFile = Path.Combine(home, "state.json");
        changeFile = Path.Combine(home, "change.json");
    }

    // ---- what is there ----

    internal Installed State() { return ReadJson<Installed>(stateFile); }

    internal static bool Newer(string a, string b) { return b == null || new Version(a) > new Version(b); }

    /** The newest release, proven to be IMPEX's. */
    internal static Release Newest(int timeoutMs)
    {
        for (int again = 1; ; again--)
        {
            byte[] manifest = Get(BuildConfig.Feed + "/manifest.json", timeoutMs);
            string proof = Encoding.UTF8.GetString(Get(BuildConfig.Feed + "/manifest.sigstore.json", timeoutMs));
            try { Attestation.Check(manifest, proof, BuildConfig.Authority, BuildConfig.Issuer, BuildConfig.Workflow, BuildConfig.Repository); }
            catch (NotFromImpex) { if (again > 0) continue; throw; } // a release that came out between the two downloads
            var r = new JavaScriptSerializer().Deserialize<Release>(Encoding.UTF8.GetString(manifest));
            if (r.product != "impex-pc") throw new NotFromImpex("it is another product");
            new Version(r.version);
            foreach (string e in r.parts.SelectMany(p => p.entries))
                if (!Regex.IsMatch(e, @"^[A-Za-z0-9_][A-Za-z0-9_.-]*$") || Theirs.Contains(e, StringComparer.OrdinalIgnoreCase)) throw new NotFromImpex("it would change " + e);
            return r;
        }
    }

    // ---- fetch ----

    /** Puts the packages that differ into `next`, checked. Says how far it is, 0 to 100. */
    internal void Fetch(Release r, Action<int> progress, Func<bool> stop)
    {
        Remove(Next);
        bool all = false;
        try
        {
            Directory.CreateDirectory(Next);
            Part[] wanted = Wanted(r);
            long total = Math.Max(1, wanted.Sum(p => p.size)), done = 0;
            foreach (Part p in wanted)
            {
                string zip = Path.Combine(Home, "package.zip");
                try
                {
                    Download(p, zip, n => progress((int)(100 * Math.Min(total, done + n) / total)), stop);
                    done += p.size;
                    string to = Path.Combine(Next, p.name);
                    ZipFile.ExtractToDirectory(zip, to);
                    string[] got = Directory.GetFileSystemEntries(to).Select(Path.GetFileName).OrderBy(x => x, StringComparer.Ordinal).ToArray();
                    if (!got.SequenceEqual(p.entries.OrderBy(x => x, StringComparer.Ordinal))) throw new Exception("The package " + p.name + " does not hold what it should.");
                }
                finally { File.Delete(zip); }
            }
            all = true;
        }
        finally { if (!all) Drop(Next); }
    }

    private Part[] Wanted(Release r)
    {
        Installed now = State();
        return r.parts.Where(p => now == null || !now.parts.Any(q => q.name == p.name && q.key == p.key && q.entries.All(e => Exists(Path.Combine(App, e))))).ToArray();
    }

    private static void Download(Part p, string file, Action<long> progress, Func<bool> stop)
    {
        using (WebResponse answer = Ask(p.url, 30000).GetResponse())
        using (Stream from = answer.GetResponseStream())
        using (FileStream to = File.Create(file))
        {
            from.ReadTimeout = 30000; // silence, not the whole download
            var block = new byte[81920];
            long n = 0;
            for (int got; (got = from.Read(block, 0, block.Length)) > 0; )
            {
                if (stop()) throw new Stopped();
                n += got;
                if (n > p.size) throw new NotFromImpex("a package is larger than it should be");
                to.Write(block, 0, got);
                progress(n);
            }
        }
        using (FileStream f = File.OpenRead(file)) if (Attestation.Hash(f) != p.sha256) throw new NotFromImpex("a package was changed on the way");
    }

    private static HttpWebRequest Ask(string url, int timeoutMs)
    {
        var q = (HttpWebRequest)WebRequest.Create(url);
        q.UserAgent = "IMPEX-app";
        q.Timeout = timeoutMs;
        return q;
    }

    internal static byte[] Get(string url, int timeoutMs)
    {
        using (WebResponse a = Ask(url, timeoutMs).GetResponse())
        using (Stream s = a.GetResponseStream())
        using (var all = new MemoryStream())
        {
            s.ReadTimeout = timeoutMs;
            s.CopyTo(all);
            return all.ToArray();
        }
    }

    // ---- change ----

    /** Puts what was fetched in place of what is there. IMPEX must not be running. Until Keep, TakeBack undoes it, also after a power cut. */
    internal void Apply(Release r)
    {
        Remove(Old);
        Remove(Saved);
        Directory.CreateDirectory(App);
        Directory.CreateDirectory(Old);
        Installed now = State();
        Part[] wanted = Wanted(r);
        bool data = now != null && SaveData();
        var change = new Change
        {
            version = r.version,
            before = now == null ? new string[0] : now.parts.Where(p => wanted.Any(w => w.name == p.name)).SelectMany(p => p.entries).ToArray(),
            after = wanted.SelectMany(p => p.entries).ToArray(),
            data = data,
        };
        WriteJson(changeFile, change);
        foreach (string e in change.before.Union(change.after))
            if (Exists(Path.Combine(App, e))) Move(Path.Combine(App, e), Path.Combine(Old, e)); // also what an install that was cut off left behind
        foreach (Part p in wanted)
            foreach (string e in p.entries) Move(Path.Combine(Path.Combine(Next, p.name), e), Path.Combine(App, e));
    }

    /** The new version works: it is the installed one from now on. */
    internal void Keep(Release r)
    {
        WriteJson(stateFile, new Installed { version = r.version, parts = r.parts });
        Remove(changeFile);
        Tidy();
    }

    /** Puts the old version back if a change is unfinished. True when there was one. `bad`: the version that is not to be tried again. */
    internal bool TakeBack(string bad)
    {
        var c = ReadJson<Change>(changeFile);
        if (c == null) return false;
        Installed now = State();
        if (now != null && now.version == c.version) { Remove(changeFile); Tidy(); return false; } // it was kept, only this file was still there
        foreach (string e in c.before.Union(c.after))
        {
            string old = Path.Combine(Old, e), app = Path.Combine(App, e);
            if (Exists(old)) { Remove(app); Move(old, app); }
            else if (!c.before.Contains(e)) Remove(app); // else it was not moved yet
        }
        if (c.data) RestoreData();
        if (now != null && bad != null) { now.bad = bad; WriteJson(stateFile, now); }
        Remove(changeFile);
        Tidy();
        return true;
    }

    /** What is left over is only space: it goes now or next time. */
    private void Tidy()
    {
        foreach (string d in new[] { Next, Old, Saved }) Drop(d);
    }

    private static void Drop(string folder)
    {
        try { Remove(folder); } catch (IOException) { } catch (UnauthorizedAccessException) { }
    }

    // ---- the person's records, as they were before a new version touched them ----

    /** The settings and the files directly in `data` (its folders hold pictures, backups and the like, which a start does not rewrite). */
    private IEnumerable<string> Records()
    {
        if (File.Exists(Path.Combine(App, ".env"))) yield return ".env";
        string data = Path.Combine(App, "data");
        if (Directory.Exists(data)) foreach (string f in Directory.GetFiles(data)) yield return Path.Combine("data", Path.GetFileName(f));
    }

    private bool SaveData()
    {
        string[] files = Records().ToArray();
        if (files.Sum(f => new FileInfo(Path.Combine(App, f)).Length) > LargestSaved) return false;
        Directory.CreateDirectory(Path.Combine(Saved, "data"));
        foreach (string f in files) { Step(); File.Copy(Path.Combine(App, f), Path.Combine(Saved, f), true); }
        return true;
    }

    private void RestoreData()
    {
        // A log beside a database belongs to the database as the new version left it.
        foreach (string f in Records().Where(f => Regex.IsMatch(f, "-(wal|shm|journal)$")).ToArray()) File.Delete(Path.Combine(App, f));
        foreach (string f in Directory.GetFiles(Saved, "*", SearchOption.AllDirectories)) { Step(); File.Copy(f, Path.Combine(App, f.Substring(Saved.Length + 1)), true); }
    }

    // ---- files ----

    /** Before every change of a file while a version is put in place or taken back: the test cuts the power here. */
    internal static Action Step = () => { };

    private static bool Exists(string p) { return File.Exists(p) || Directory.Exists(p); }

    /** A virus scanner holds new files for a moment. */
    private static void Patiently(Action act)
    {
        for (int i = 0; ; i++)
        {
            try { act(); return; }
            catch (Exception e)
            {
                if (i >= 60 || !(e is IOException || e is UnauthorizedAccessException)) throw;
                Thread.Sleep(500);
            }
        }
    }

    private static void Move(string from, string to) { Step(); Patiently(() => Directory.Move(from, to)); } // files too

    internal static void Remove(string p)
    {
        Step();
        Patiently(() =>
        {
            if (File.Exists(p)) File.Delete(p);
            else if (Directory.Exists(p)) Directory.Delete(p, true);
        });
    }

    private static T ReadJson<T>(string file) where T : class
    {
        try { return new JavaScriptSerializer().Deserialize<T>(File.ReadAllText(file)); }
        catch (FileNotFoundException) { return null; }
        catch (DirectoryNotFoundException) { return null; }
        catch (ArgumentException) { return null; } // damaged: everything is fetched again
        catch (InvalidOperationException) { return null; }
    }

    /** Whole or not at all, also when the power goes. */
    private static void WriteJson(string file, object value)
    {
        Step();
        string fresh = file + ".new";
        using (var f = new FileStream(fresh, FileMode.Create))
        {
            byte[] text = new UTF8Encoding(false).GetBytes(new JavaScriptSerializer().Serialize(value));
            f.Write(text, 0, text.Length);
            f.Flush(true);
        }
        if (File.Exists(file)) File.Replace(fresh, file, null); else File.Move(fresh, file);
    }
}

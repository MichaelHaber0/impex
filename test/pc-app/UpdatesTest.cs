// The update of the PC app, cut off before every single change it makes to a file (ADR-0412). Run by scripts/check-pc-app.ts on Windows.
// After each cut the next start must find a whole version with the person's records as they were.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;

internal static class UpdatesTest
{
    private sealed class PowerCut : Exception { }
    private static int checks;

    public static int Main(string[] args)
    {
        string dir = Path.Combine(Path.GetTempPath(), "impex-updates-test-" + Guid.NewGuid().ToString("N"));
        try
        {
            if (args.Length == 4) { RealProof(args); }
            int cuts = 0;
            for (int at = 1; Cut(Path.Combine(dir, "a" + at), at, false); at++) cuts = at;
            Is(cuts > 12, "the update has steps to cut: " + cuts);
            for (int at = 1; Cut(Path.Combine(dir, "b" + at), at, true); at++) cuts = at;
            Is(cuts > 8, "the way back has steps to cut: " + cuts);
            FirstInstall(Path.Combine(dir, "c"));
            Console.WriteLine("updates: " + checks + " checks passed");
            return 0;
        }
        catch (Exception e) { Console.WriteLine("updates: FAILED " + e); return 1; }
        finally { Updates.Step = () => { }; if (Directory.Exists(dir)) Directory.Delete(dir, true); }
    }

    private static void Is(bool ok, string what) { if (!ok) throw new Exception(what); checks++; }

    /** A bundle that GitHub and Sigstore really made (for an npm package) is read and its signatures hold; it vouches for another file. */
    private static void RealProof(string[] a)
    {
        string bundle = File.ReadAllText(a[0]), authority = a[1];
        const string issuer = "https://token.actions.githubusercontent.com";
        Refused("another file", bundle, authority, issuer, a[2], a[3]);
        Refused("workflow is", bundle, authority, issuer, a[2] + "x", a[3]);
        Refused("issuer is", bundle, authority, "https://accounts.google.com", a[2], a[3]);
        Refused("repository is", bundle, authority, issuer, a[2], "1");
        Refused("cannot be read", "{}", authority, issuer, a[2], a[3]);
    }

    private static void Refused(string why, string bundle, string authority, string issuer, string workflow, string repository)
    {
        try { Attestation.Check(new byte[] { 1 }, bundle, authority, issuer, workflow, repository); }
        catch (NotFromImpex e) { Is(e.Message.Contains(why), "refused because of \"" + why + "\", not: " + e.Message); return; }
        throw new Exception("accepted although " + why);
    }

    private static Part Of(string name, string key, params string[] entries) { return new Part { name = name, key = key, entries = entries }; }
    private static void Put(string file, string text) { Directory.CreateDirectory(Path.GetDirectoryName(file)); File.WriteAllText(file, text); }
    private static string In(string file) { return File.Exists(file) ? File.ReadAllText(file) : null; }

    private static void Prepare(Updates u, Release r, string mark)
    {
        foreach (Part p in r.parts)
            foreach (string e in p.entries) Put(Path.Combine(u.Next, p.name, e, "it"), mark);
    }

    /** False once there was nothing left to cut. */
    private static bool Cut(string home, int at, bool wayBack)
    {
        Updates.Step = () => { };
        var u = new Updates(home);
        var one = new Release { product = "impex-pc", version = "1.0.1", parts = new[] { Of("engine", "e1", "runtime"), Of("app", "a1", "src", "gone") } };
        var two = new Release { product = "impex-pc", version = "1.0.2", parts = new[] { Of("engine", "e1", "runtime"), Of("app", "a2", "src", "added") } };
        Prepare(u, one, "1");
        u.Apply(one);
        u.Keep(one);
        Put(Path.Combine(u.App, ".env"), "mine");
        Put(Path.Combine(u.App, "data", "notes.json"), "before");
        Put(Path.Combine(u.App, "workspace", "work.txt"), "work");

        int steps = 0;
        Action cut = () => { if (++steps == at) throw new PowerCut(); };
        bool ended = false;
        try
        {
            Prepare(u, two, "2");
            if (!wayBack) Updates.Step = cut;
            u.Apply(two);
            Updates.Step = () => { };
            Put(Path.Combine(u.App, "data", "notes.json"), "after");
            Put(Path.Combine(u.App, "data", "db.sqlite-wal"), "of the new one");
            Updates.Step = cut;
            if (wayBack) u.TakeBack("1.0.2"); else u.Keep(two);
        }
        catch (PowerCut) { ended = true; }
        Updates.Step = () => { };

        u.TakeBack(null); // the next start
        string v = u.State().version, where = " (cut " + at + (wayBack ? " on the way back)" : ")");
        bool isNew = v == "1.0.2";
        Is(!wayBack || !isNew, "it is the old one" + where);
        Is(In(Path.Combine(u.App, "src", "it")) == (isNew ? "2" : "1"), "src is of " + v + where);
        Is(In(Path.Combine(u.App, "gone", "it")) == (isNew ? null : "1"), "what only the old one has" + where);
        Is(In(Path.Combine(u.App, "added", "it")) == (isNew ? "2" : null), "what only the new one has" + where);
        Is(In(Path.Combine(u.App, "runtime", "it")) == "1", "the part that did not change" + where);
        Is(In(Path.Combine(u.App, ".env")) == "mine" && In(Path.Combine(u.App, "workspace", "work.txt")) == "work", "settings and files" + where);
        Is(In(Path.Combine(u.App, "data", "notes.json")) == (isNew ? "after" : "before"), "records" + where);
        Is(isNew || In(Path.Combine(u.App, "data", "db.sqlite-wal")) == null, "the new one's log is gone" + where);
        Is(!File.Exists(Path.Combine(home, "change.json")), "nothing is left open" + where);
        return ended;
    }

    /** An install that was cut off left files behind, and no word about them. */
    private static void FirstInstall(string home)
    {
        var u = new Updates(home);
        Put(Path.Combine(u.App, "src", "half"), "0");
        var one = new Release { product = "impex-pc", version = "1.0.1", parts = new[] { Of("app", "a1", "src") } };
        Prepare(u, one, "1");
        u.Apply(one);
        u.Keep(one);
        Is(In(Path.Combine(u.App, "src", "it")) == "1" && !File.Exists(Path.Combine(u.App, "src", "half")), "a cut-off install is replaced whole");
        File.WriteAllText(Path.Combine(home, "state.json"), "{ broken");
        Is(u.State() == null, "a damaged record counts as none");
    }
}

// Whether a file really was made by IMPEX's own release workflow on GitHub (ADR-0412). GitHub signs what a workflow builds with a
// certificate that lives ten minutes and names the workflow and its branch (Sigstore). So no signing key is kept anywhere, and nobody
// can steal one: only the workflow file on `main` can make a release that this program accepts.
// Written for the C# 5 compiler that comes with Windows.
using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Web.Script.Serialization;

internal sealed class NotFromImpex : Exception { internal NotFromImpex(string why) : base(why) { } }

internal static class Attestation
{
    private const string Payload = "application/vnd.in-toto+json";
    private const string IssuerOid = "1.3.6.1.4.1.57264.1.8";     // who vouched for the signer: GitHub Actions
    private const string RepositoryOid = "1.3.6.1.4.1.57264.1.15"; // the repository's number: a new one under the same name has another
    private const string NamesOid = "2.5.29.17";

    /** Throws NotFromImpex unless `bundle` proves that `workflow` made exactly `content`. `authority` is the certificate that signs GitHub's. */
    internal static void Check(byte[] content, string bundle, string authority, string issuer, string workflow, string repository)
    {
        try
        {
            var root = (Dictionary<string, object>)new JavaScriptSerializer().DeserializeObject(bundle);
            var material = (Dictionary<string, object>)root["verificationMaterial"];
            var cert = new X509Certificate2(Convert.FromBase64String((string)((Dictionary<string, object>)material["certificate"])["rawBytes"]));
            SignedBy(cert, new X509Certificate2(Convert.FromBase64String(authority)));
            Same("issuer", Text(cert, IssuerOid), issuer);
            Same("repository", Text(cert, RepositoryOid), repository);
            Same("workflow", OnlyUri(cert), workflow);

            var envelope = (Dictionary<string, object>)root["dsseEnvelope"];
            Same("kind", (string)envelope["payloadType"], Payload);
            byte[] statement = Convert.FromBase64String((string)envelope["payload"]);
            var signatures = (object[])envelope["signatures"];
            if (signatures.Length != 1) throw new NotFromImpex("signatures: " + signatures.Length);
            byte[] signature = Convert.FromBase64String((string)((Dictionary<string, object>)signatures[0])["sig"]);
            using (ECDsa key = cert.GetECDsaPublicKey())
                if (key == null || !key.VerifyData(Signed(statement), Raw(signature, 32), HashAlgorithmName.SHA256)) throw new NotFromImpex("the signature does not match");

            string hash = Hash(new MemoryStream(content));
            foreach (object s in (object[])((Dictionary<string, object>)new JavaScriptSerializer().DeserializeObject(Encoding.UTF8.GetString(statement)))["subject"])
            {
                object named;
                if (((Dictionary<string, object>)((Dictionary<string, object>)s)["digest"]).TryGetValue("sha256", out named) && (string)named == hash) return;
            }
            throw new NotFromImpex("it vouches for another file");
        }
        catch (NotFromImpex) { throw; }
        catch (Exception e) { throw new NotFromImpex("the proof cannot be read (" + e.GetType().Name + ")"); }
    }

    internal static string Hash(Stream s)
    {
        using (var sha = SHA256.Create()) return BitConverter.ToString(sha.ComputeHash(s)).Replace("-", "").ToLowerInvariant();
    }

    private static void Same(string what, string got, string want)
    {
        if (!String.Equals(got, want, StringComparison.Ordinal)) throw new NotFromImpex(what + " is " + got);
    }

    /** What a DSSE signature covers: the type and the length count too. */
    private static byte[] Signed(byte[] statement)
    {
        byte[] head = Encoding.UTF8.GetBytes("DSSEv1 " + Payload.Length + " " + Payload + " " + statement.Length + " ");
        var all = new byte[head.Length + statement.Length];
        head.CopyTo(all, 0);
        statement.CopyTo(all, head.Length);
        return all;
    }

    /** The authority itself signed this certificate (ECDSA P-384, SHA-384, as Sigstore's does). No chain through Windows' own list of authorities. */
    private static void SignedBy(X509Certificate2 cert, X509Certificate2 authority)
    {
        int at = 0;
        byte[] raw = cert.RawData;
        Element whole = Read(raw, ref at);
        at = whole.Start;
        int begin = at;
        Read(raw, ref at);
        var body = new byte[at - begin];
        Array.Copy(raw, begin, body, 0, body.Length);
        Read(raw, ref at); // the algorithm: only one is tried, so a weaker one named here changes nothing
        Element bits = Read(raw, ref at);
        if (bits.Tag != 3 || raw[bits.Start] != 0) throw new NotFromImpex("the certificate is malformed");
        var signature = new byte[bits.Length - 1];
        Array.Copy(raw, bits.Start + 1, signature, 0, signature.Length);
        using (ECDsa key = authority.GetECDsaPublicKey())
            if (key == null || !key.VerifyData(body, Raw(signature, 48), HashAlgorithmName.SHA384)) throw new NotFromImpex("the certificate comes from somebody else");
    }

    private static string Text(X509Certificate2 cert, string oid)
    {
        X509Extension e = cert.Extensions[oid];
        if (e == null) throw new NotFromImpex("the certificate says nothing about " + oid);
        int at = 0;
        Element t = Read(e.RawData, ref at);
        return Encoding.UTF8.GetString(e.RawData, t.Start, t.Length);
    }

    /** The certificate's one name, which has to be an address. */
    private static string OnlyUri(X509Certificate2 cert)
    {
        X509Extension e = cert.Extensions[NamesOid];
        if (e == null) throw new NotFromImpex("the certificate names nobody");
        int at = 0;
        Element list = Read(e.RawData, ref at);
        at = list.Start;
        Element name = Read(e.RawData, ref at);
        if (name.Tag != 0x86 || at != list.Start + list.Length) throw new NotFromImpex("the certificate names something else");
        return Encoding.ASCII.GetString(e.RawData, name.Start, name.Length);
    }

    // ---- the few parts of DER that are needed ----

    private struct Element { internal int Tag, Start, Length; }

    private static Element Read(byte[] d, ref int at)
    {
        var e = new Element { Tag = d[at++] };
        int n = d[at++];
        if (n >= 0x80)
        {
            int count = n & 0x7f;
            if (count < 1 || count > 3) throw new NotFromImpex("a length is malformed");
            for (n = 0; count > 0; count--) n = n << 8 | d[at++];
        }
        if (n > d.Length - at) throw new NotFromImpex("a length is malformed");
        e.Start = at;
        e.Length = n;
        at += n;
        return e;
    }

    /** An ECDSA signature as two numbers of `size` bytes, the way .NET takes it. */
    private static byte[] Raw(byte[] der, int size)
    {
        int at = 0;
        Element both = Read(der, ref at);
        at = both.Start;
        var raw = new byte[2 * size];
        for (int i = 1; i <= 2; i++)
        {
            Element n = Read(der, ref at);
            int start = n.Start, length = n.Length;
            while (length > size && der[start] == 0) { start++; length--; }
            if (length > size) throw new NotFromImpex("a signature is malformed");
            Array.Copy(der, start, raw, i * size - length, length);
        }
        return raw;
    }
}

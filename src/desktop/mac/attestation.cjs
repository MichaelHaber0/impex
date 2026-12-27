// Whether a file really was made by IMPEX's own release workflow on GitHub: what src/desktop/app/Attestation.cs does on Windows (ADR-0412),
// for the Mac app (ADR-0445). GitHub signs what a workflow builds with a certificate that lives ten minutes and names the workflow and its
// branch (Sigstore), so no signing key is kept anywhere.
"use strict";
const crypto = require("node:crypto");

const PAYLOAD = "application/vnd.in-toto+json";
const ISSUER = "2b0601040183bf300108"; // 1.3.6.1.4.1.57264.1.8: who vouched for the signer, GitHub Actions
const REPOSITORY = "2b0601040183bf30010f"; // 1.3.6.1.4.1.57264.1.15: the repository's number, a new one under the same name has another
const NAMES = "551d11"; // 2.5.29.17

class NotFromImpex extends Error {}

/** One DER element at `at`: its tag, what is in it, and where the next one begins. */
function read(d, at) {
  const tag = d[at++];
  let n = d[at++];
  if (n >= 0x80) {
    const count = n & 0x7f;
    if (count < 1 || count > 3) throw new NotFromImpex("a length is malformed");
    n = d.readUIntBE(at, count);
    at += count;
  }
  if (!(n <= d.length - at)) throw new NotFromImpex("a length is malformed");
  return { tag, body: d.subarray(at, at + n), next: at + n };
}
function all(d) {
  const out = [];
  for (let at = 0; at < d.length;) { const e = read(d, at); out.push(e); at = e.next; }
  return out;
}

/** The certificate's extensions, by the bytes of their number. */
function extensions(raw) {
  const signed = all(read(raw, 0).body)[0].body;
  const list = all(signed).find((e) => e.tag === 0xa3);
  const found = new Map();
  for (const e of list ? all(read(list.body, 0).body) : []) {
    const parts = all(e.body), number = parts[0].body.toString("hex");
    if (found.has(number)) throw new NotFromImpex("the certificate says something twice");
    found.set(number, parts.at(-1).body);
  }
  return found;
}

const same = (what, got, want) => { if (got !== want) throw new NotFromImpex(`${what} is ${got}`); };

/** Throws NotFromImpex unless `bundle` proves that `trust.workflow` made exactly `content`. `trust.authority` is the certificate that signs GitHub's. */
function check(content, bundle, trust) {
  try {
    const { verificationMaterial, dsseEnvelope } = JSON.parse(bundle);
    const cert = new crypto.X509Certificate(Buffer.from(verificationMaterial.certificate.rawBytes, "base64"));
    const authority = new crypto.X509Certificate(Buffer.from(trust.authority, "base64"));
    if (!cert.verify(authority.publicKey)) throw new NotFromImpex("the certificate comes from somebody else");
    const says = extensions(cert.raw);
    const text = (number) => { const e = says.get(number); if (!e) throw new NotFromImpex(`the certificate says nothing about ${number}`); return e; };
    same("issuer", read(text(ISSUER), 0).body.toString("utf8"), trust.issuer);
    same("repository", read(text(REPOSITORY), 0).body.toString("utf8"), trust.repository);
    const names = all(read(text(NAMES), 0).body); // its one name, which has to be an address
    if (names.length !== 1 || names[0].tag !== 0x86) throw new NotFromImpex("the certificate names something else");
    same("workflow", names[0].body.toString("latin1"), trust.workflow);

    same("kind", dsseEnvelope.payloadType, PAYLOAD);
    const statement = Buffer.from(dsseEnvelope.payload, "base64");
    if (dsseEnvelope.signatures.length !== 1) throw new NotFromImpex(`signatures: ${dsseEnvelope.signatures.length}`);
    const signed = Buffer.concat([Buffer.from(`DSSEv1 ${PAYLOAD.length} ${PAYLOAD} ${statement.length} `), statement]);
    if (!crypto.verify("sha256", signed, cert.publicKey, Buffer.from(dsseEnvelope.signatures[0].sig, "base64"))) throw new NotFromImpex("the signature does not match");
    const hash = crypto.createHash("sha256").update(content).digest("hex");
    if (!JSON.parse(statement.toString("utf8")).subject.some((s) => s.digest.sha256 === hash)) throw new NotFromImpex("it vouches for another file");
  } catch (e) {
    throw e instanceof NotFromImpex ? e : new NotFromImpex(`the proof cannot be read (${e.name})`);
  }
}

module.exports = { check, NotFromImpex };

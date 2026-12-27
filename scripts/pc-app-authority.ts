// An authority like Sigstore's and signers like GitHub's, made up in `temp` with openssl: the checks of the downloadable apps (ADR-0412,
// ADR-0445) sign their releases with them. `github` is the right one, `branch` is GitHub for another branch, `forger` a stranger.
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export type Signer = "github" | "branch" | "forger";

export function testAuthority(temp: string): { sign(content: string, by: string): string; authority: string; issuer: string; workflow: string } {
  const openssl = (...a: string[]) => execFileSync("openssl", a, { cwd: temp, stdio: ["ignore", "ignore", "pipe"] });
  const issuer = "https://token.actions.githubusercontent.com";
  const workflow = "https://github.com/test/impex/.github/workflows/pc-app.yml@refs/heads/main";
  const der = (file: string) => new crypto.X509Certificate(fs.readFileSync(path.join(temp, file))).raw.toString("base64");
  function authority(name: string): void {
    openssl("req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-384", "-sha384", "-nodes", "-days", "30", "-subj", `/CN=${name}`, "-keyout", `${name}-key.pem`, "-out", `${name}.pem`);
  }
  function signer(name: Signer, by: string, who: string): void {
    fs.writeFileSync(path.join(temp, `${name}.cnf`), `[v]\nsubjectAltName=critical,URI:${who}\nextendedKeyUsage=codeSigning\n1.3.6.1.4.1.57264.1.8=ASN1:UTF8String:${issuer}\n1.3.6.1.4.1.57264.1.15=ASN1:UTF8String:42\n`);
    openssl("req", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-subj", "/CN=signer", "-keyout", `${name}-key.pem`, "-out", `${name}.csr`);
    openssl("x509", "-req", "-in", `${name}.csr`, "-CA", `${by}.pem`, "-CAkey", `${by}-key.pem`, "-sha384", "-days", "1", "-set_serial", "7", "-extfile", `${name}.cnf`, "-extensions", "v", "-out", `${name}.pem`);
  }
  authority("authority");
  authority("stranger");
  signer("github", "authority", workflow);
  signer("branch", "authority", workflow.replace("main", "my-branch"));
  signer("forger", "stranger", workflow);

  function sign(content: string, by: string): string {
    const type = "application/vnd.in-toto+json";
    const statement = JSON.stringify({ _type: "https://in-toto.io/Statement/v1", subject: [{ name: "manifest.json", digest: { sha256: crypto.createHash("sha256").update(content).digest("hex") } }] });
    const sig = crypto.sign("sha256", Buffer.from(`DSSEv1 ${type.length} ${type} ${Buffer.byteLength(statement)} ${statement}`), fs.readFileSync(path.join(temp, `${by}-key.pem`)));
    return JSON.stringify({ verificationMaterial: { certificate: { rawBytes: der(`${by}.pem`) } }, dsseEnvelope: { payloadType: type, payload: Buffer.from(statement).toString("base64"), signatures: [{ sig: sig.toString("base64") }] } });
  }
  return { sign, authority: der("authority.pem"), issuer, workflow };
}

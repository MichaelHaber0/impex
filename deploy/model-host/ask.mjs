// Asks Oracle for the free model server until there is one, so that nobody has to keep a page open (ADR-0416). Runs on the owner's
// server, which is allowed to do this one thing by `create.sh --unattended`: that script looks at the account, works out the exact order
// (the free size, no more) and lays it into a private bucket. This program only reads it, looks before every try that no Arm server is
// there, and sends it. It signs its calls as the machine it runs on (Oracle's "instance principal"); there is no key to keep. Nothing
// secret is logged.
import { createHash, createPrivateKey, createSign, generateKeyPairSync, randomUUID, X509Certificate } from "node:crypto";
import fs from "node:fs";
import { pathToFileURL } from "node:url";

const NAME = "impex-models", ARM = /^VM\.Standard\.A1\b/, FREE = { ocpus: 2, memoryInGBs: 12, disk: 200 };
const bare = (pem) => pem.replace(/-----[A-Z ]+-----|\s/g, "");

/**
 * Oracle's way to sign a request: RSA-SHA256 over the named headers, in this order. `host` is left out only when a pass is asked for.
 * @param {string} method @param {string} url @param {string | undefined} body @param {string} keyId @param {import("node:crypto").KeyObject} key
 * @param {{ host?: boolean, date?: string }} [o]
 */
export function signed(method, url, body, keyId, key, { host = true, date = new Date().toUTCString() } = {}) {
  const u = new URL(url);
  const h = { date, "(request-target)": `${method.toLowerCase()} ${u.pathname}${u.search}`, ...(host ? { host: u.host } : {}) };
  if (body !== undefined) Object.assign(h, { "content-length": String(Buffer.byteLength(body)), "content-type": "application/json", "x-content-sha256": createHash("sha256").update(body).digest("base64") });
  const names = Object.keys(h), signature = createSign("RSA-SHA256").update(names.map((n) => `${n}: ${h[n]}`).join("\n")).sign(key, "base64");
  const send = { ...h };
  for (const n of ["(request-target)", "host", "content-length"]) delete send[n]; // fetch sets the last two itself, to the same values
  return { ...send, authorization: `Signature algorithm="rsa-sha256",headers="${names.join(" ")}",keyId="${keyId}",signature="${signature}",version="1"` };
}

/** Why an order is not exactly the free server, or undefined: the file could be old, or not ours. */
export function wrongOrder(job) {
  const o = job?.order, s = o?.shapeConfig, disk = o?.sourceDetails?.bootVolumeSizeInGBs;
  if (!o || !Array.isArray(job.zones) || !job.zones.length || !Array.isArray(job.compartments) || !job.compartments.length) return "the order is not complete";
  if (o.shape !== "VM.Standard.A1.Flex" || s?.ocpus !== FREE.ocpus || s?.memoryInGBs !== FREE.memoryInGBs || !(disk >= 50 && disk <= FREE.disk) || o.displayName !== NAME) return "the order is not the free server";
  if (!(Date.parse(job.until) > 0)) return "the order has no end";
  return undefined;
}

export function asker({ meta = "http://169.254.169.254/opc/v2", service = (name, region) => `https://${name}.${region}.oraclecloud.com`, now = Date.now, done = { get: () => "", set: () => {} } } = {}) {
  let session;
  const metadata = async (path) => {
    const r = await fetch(`${meta}/${path}`, { headers: { authorization: "Bearer Oracle" }, signal: AbortSignal.timeout(10_000) });
    if (!r.ok) throw new Error(`the machine's own page ${path} said ${r.status}`);
    return r.text();
  };
  /** A pass of about 20 minutes, made from the machine's certificate. */
  async function pass() {
    if (session && session.until > now() + 120_000) return session;
    const [region, cert, key, between] = await Promise.all(["instance/regionInfo", "identity/cert.pem", "identity/key.pem", "identity/intermediate.pem"].map(metadata));
    const x = new X509Certificate(cert), tenancy = /opc-(?:tenant|identity):(\S+)/.exec(x.subject)?.[1], at = JSON.parse(region).regionIdentifier;
    if (!tenancy || !at) throw new Error("this machine's certificate names no account");
    const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const url = `${service("auth", at)}/v1/x509`;
    const body = JSON.stringify({ certificate: bare(cert), publicKey: bare(pair.publicKey.export({ type: "spki", format: "pem" })), intermediateCertificates: [bare(between)] });
    const r = await fetch(url, { method: "POST", body, headers: signed("POST", url, body, `${tenancy}/fed-x509/${x.fingerprint}`, createPrivateKey(key), { host: false }), signal: AbortSignal.timeout(30_000) });
    if (!r.ok) throw new Error(`Oracle gave no pass (${r.status})`);
    const { token } = await r.json(), { exp } = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
    session = { token, key: pair.privateKey, region: at, until: exp * 1000 };
    return session;
  }
  async function call(name, method, path, body, extra = {}) {
    const p = await pass(), url = service(name, p.region) + path, text = body === undefined ? undefined : JSON.stringify(body);
    const r = await fetch(url, { method, ...(text === undefined ? {} : { body: text }), headers: { ...signed(method, url, text, `ST$${p.token}`, p.key), ...extra }, signal: AbortSignal.timeout(90_000) });
    const said = await r.text();
    let data;
    try { data = JSON.parse(said); } catch { /* no JSON */ }
    return { status: r.status, data, next: r.headers.get("opc-next-page"), message: String(data?.message ?? "") };
  }
  /** The order, or undefined while the owner has not laid one down (Oracle says "not found" also for "not allowed"). */
  async function order() {
    const space = await call("objectstorage", "GET", "/n");
    if (space.status !== 200) return undefined;
    const r = await call("objectstorage", "GET", `/n/${encodeURIComponent(space.data)}/b/${NAME}/o/job.json`);
    return r.status === 200 ? r.data : undefined;
  }
  /** Every Arm server of the account. An answer that is missing is never read as "none". */
  async function arms(job) {
    const found = [];
    for (const c of job.compartments) {
      let page = "";
      do {
        const r = await call("iaas", "GET", `/20160918/instances?compartmentId=${encodeURIComponent(c)}&limit=100${page && `&page=${encodeURIComponent(page)}`}`);
        if (r.status !== 200 || !Array.isArray(r.data)) throw new Error(`Oracle did not say which servers are there (${r.status})`);
        found.push(...r.data.filter((i) => ARM.test(i.shape) && !/^TERMINAT/.test(i.lifecycleState)));
        page = r.next ?? "";
      } while (page);
    }
    return found;
  }
  let retry, zone = 0;
  /** One look and at most one try. Says what state things are in; "made", "refused" and "ended" are final. */
  async function round() {
    const job = await order();
    if (!job) return { state: "waiting" };
    const wrong = wrongOrder(job);
    if (wrong) return { state: "refused", why: wrong };
    const there = await arms(job), ours = there.find((i) => i.displayName === NAME);
    if (ours) { done.set(String(job.until)); return { state: "made", id: ours.id }; }
    // Somebody took the server away again: that is a decision, not a gap to fill. A new order starts anew.
    if (done.get() === String(job.until)) return { state: "ended", why: "the server I got is gone again" };
    if (there.length) return { state: "refused", why: "another Arm server is there, so one more could cost money" };
    if (now() >= Date.parse(job.until)) return { state: "ended", why: "the time for asking is over" };
    // The same mark on a repeated order makes Oracle answer for the first one instead of making a second server.
    retry ??= { mark: randomUUID(), zone: job.zones[zone++ % job.zones.length] };
    const r = await call("iaas", "POST", "/20160918/instances", { ...job.order, availabilityDomain: retry.zone }, { "opc-retry-token": retry.mark });
    if (r.status === 200) { done.set(String(job.until)); return { state: "made", id: r.data?.id }; }
    if (/out of (host )?capacity/i.test(r.message)) { retry = undefined; return { state: "asking", why: "no free server right now" }; }
    // Not allowed yet: a new permission takes some minutes to arrive everywhere.
    if (r.status === 401 || r.status === 404) { session = undefined; retry = undefined; return { state: "asking", why: `not allowed (${r.status})` }; }
    if (r.status === 429 || r.status === 409 || r.status >= 500) return { state: "asking", why: `no clear answer (${r.status})` };
    return { state: "refused", why: `Oracle refused (${r.status} ${String(r.data?.code ?? "")})` };
  }
  return { round };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = `${process.env.RUNTIME_DIRECTORY ?? "."}/state.json`, FINAL = new Set(["made", "refused", "ended"]);
  const kept = `${process.env.STATE_DIRECTORY ?? "."}/got`;
  const { round } = asker({ done: { get: () => (fs.existsSync(kept) ? fs.readFileSync(kept, "utf8") : ""), set: (v) => fs.writeFileSync(kept, v) } });
  let last = "", tries = 0;
  for (;;) {
    let s;
    try { s = await round(); } catch (e) { s = { state: "asking", why: String(e?.cause?.code ?? e?.message).slice(0, 160) }; }
    if (s.state === "asking") tries++;
    fs.writeFileSync(`${file}.new`, JSON.stringify({ ...s, tries, at: new Date().toISOString() }), { mode: 0o644 });
    fs.renameSync(`${file}.new`, file);
    const line = `${s.state}${s.why ? `: ${s.why}` : ""}`;
    if (line !== last || (s.state === "asking" && tries % 60 === 0)) console.log(`${line} (try ${tries})`);
    last = line;
    // Final states are looked at again now and then: a new order after a refusal starts it again.
    await new Promise((r) => setTimeout(r, FINAL.has(s.state) ? 15 * 60_000 : s.state === "waiting" ? 5 * 60_000 : 55_000 + Math.random() * 20_000));
  }
}

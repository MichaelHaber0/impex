// QA fuzz / property suite (ADR-0291, mocked, offline, no network). Seeded: QA_FUZZ_SEED=<n> QA_FUZZ_N=<cases> reruns a run.
// Each property is an invariant of a security-critical pure function that must hold for every input, not for the examples
// someone thought of: no header injection in outgoing mail, a key shape is never left in a record, a secret file path is
// refused in every spelling, a damaged state file never gives an unusable value, an unsigned webhook is never a message.
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { buildRawMessage } from "../../src/email/gmail.ts";
import { forbiddenPcFile } from "../../src/pc-files.ts";
import { photonWebhook } from "../../src/photon/webhook.ts";
import { isEmailAddress } from "../../src/shared/address.ts";
import { jsonFile, objectOf } from "../../src/shared/json-store.ts";
import { redact, redactRecord } from "../../src/shared/logger.ts";
import { isOwnState } from "../../src/tools/builtin/code.ts";

const SEED = Number(process.env.QA_FUZZ_SEED ?? 20261220);
const N = Number(process.env.QA_FUZZ_N ?? 400);
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rand = rng(SEED);
const int = (n: number) => Math.floor(rand() * n);
const pick = <T>(xs: readonly T[]): T => xs[int(xs.length)]!;
const ALNUM = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const token = (len: number, alphabet = ALNUM) => Array.from({ length: len }, () => alphabet[int(alphabet.length)]).join("");
const NASTY = ["\r", "\n", "\r\n", "\u2028", "\u0085", "\0", " ", "\t", ",", ";", "<", ">", "\"", "'", "\\", "@", "(", ")", "é", "漢", "\u202e", "\u200b", "%0d%0a", "Bcc: x@evil.test", "\nBcc: x@evil.test", "\r\nTo: x@evil.test"];
const junk = (n: number) => Array.from({ length: n }, () => (rand() < 0.4 ? pick(NASTY) : token(1 + int(6)))).join("");
console.log(`qa-fuzz: seed ${SEED}, ${N} cases per property (QA_FUZZ_SEED / QA_FUZZ_N to change)`);

test("fuzz: outgoing mail never grows a header or a recipient the caller did not name (header injection)", () => {
  let built = 0;
  for (let i = 0; i < N; i++) {
    const to = rand() < 0.5 ? `good${i}@ok.test` : junk(1 + int(4)) + `a${i}@b.test` + junk(int(3));
    const mail = { to, cc: rand() < 0.3 ? junk(3) : undefined, subject: junk(1 + int(5)), body: junk(5), from: rand() < 0.3 ? `me@ok.test${junk(2)}` : undefined };
    let raw: string;
    try { raw = buildRawMessage(mail as never); } catch { continue; } // refusing is always fine
    built += 1;
    const head = raw.split(/\r\n\r\n/)[0]!;
    const lines = head.split("\r\n");
    for (const line of lines) {
      if (/^[ \t]/.test(line)) continue; // folded continuation of the previous header
      assert.match(line, /^(From|To|Reply-To|Cc|Subject|In-Reply-To|References|MIME-Version|Content-Type|Content-Transfer-Encoding|Date|Message-ID|X-IMPEX|Auto-Submitted|Precedence|X-[\w-]+): ?/i, `seed ${SEED} case ${i}: unexpected header line ${JSON.stringify(line)} from ${JSON.stringify(mail)}`);
    }
    assert.equal(lines.filter((l) => /^bcc:/i.test(l)).length, 0, `seed ${SEED} case ${i}: a Bcc header appeared`);
    assert.equal(lines.filter((l) => /^to:/i.test(l)).length, 1, `seed ${SEED} case ${i}: more than one To header`);
    assert.equal(/[\0]/.test(head), false, "a NUL byte reached a header");
  }
  for (const c of ["\0", "\x01", "\x7f", "\u0085", "\u2028", " "]) assert.equal(isEmailAddress(`a${c}@b.test`), false, `an address with ${JSON.stringify(c)} was accepted`);
  assert.equal(isEmailAddress("a@b.test"), true);
  assert.ok(built > N / 10, `too few messages built to mean anything (${built}/${N})`);
});

test("fuzz: a key shape or a registered secret is never left in a record, whatever surrounds it", () => {
  const shapes: Array<() => string> = [
    () => `sk-ant-${token(40, ALNUM + "-_")}`,
    () => `gsk_${token(48)}`,
    () => `sk-proj-${token(40, ALNUM + "-_")}`,
    () => `sk_live_${token(24)}`,
    () => `AIza${token(35, ALNUM + "-_")}`,
    () => `ghp_${token(36)}`,
    () => `github_pat_${token(40, ALNUM + "_")}`,
    () => `xoxb-${token(12, "0123456789")}-${token(24)}`,
    () => `${token(9, "0123456789")}:AA${token(35, ALNUM + "-_")}`,
    () => `AKIA${token(16, "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789")}`,
    () => `hf_${token(34)}`,
    () => `xkeysib-${token(40, ALNUM + "-")}`,
    () => `csk-${token(40)}`,
    () => `nvapi-${token(40, ALNUM + "-_")}`,
  ];
  const wrap = [(k: string) => k, (k: string) => `"${k}"`, (k: string) => `Authorization: Bearer ${k}`, (k: string) => `key=${k}&x=1`, (k: string) => `(${k})`, (k: string) => `\n${k}\n`, (k: string) => `\\"${k}\\"`, (k: string) => `https://u:p@h.test/?k=${k}`, (k: string) => `${k}.`, (k: string) => `—${k}—`];
  for (let i = 0; i < N; i++) {
    const key = pick(shapes)();
    const secret = token(12 + int(20), ALNUM + "!@#$%^&*-_+=");
    const text = `${junk(int(4))} ${pick(wrap)(key)} ${junk(int(3))} owner secret ${secret} ${junk(int(3))}`;
    const out = redactRecord(text, [secret]);
    assert.ok(!out.includes(key), `seed ${SEED} case ${i}: key shape survived: ${key} in ${JSON.stringify(text)}`);
    assert.ok(!out.includes(secret), `seed ${SEED} case ${i}: registered secret survived`);
    assert.ok(!redact(text, [secret]).includes(secret), "redact() left a registered secret");
  }
});

test("fuzz: a secret file is refused for the phone in every spelling of its path (forbiddenPcFile)", () => {
  const bases = [
    String.raw`C:\Users\Me\OneDrive\Desktop\impex-core\data\secrets.json`,
    String.raw`C:\Users\Me\OneDrive\Desktop\impex-core\.env`,
    String.raw`C:\Users\Me\.ssh\id_rsa`,
    String.raw`C:\Users\Me\.aws\credentials`,
    String.raw`C:\Users\Me\AppData\Local\Google\Chrome\User Data\Default\Login Data`,
    String.raw`C:\Users\Me\notes\my password list.txt`,
    String.raw`C:\Users\Me\impex-core\data\model-keys.json`,
    String.raw`C:\Users\Me\impex-core\impex.mcp.json`,
  ];
  const skin: Array<(p: string) => string> = [
    (p) => p, (p) => p.replace(/\\/g, "/"), (p) => p.toUpperCase(), (p) => p.toLowerCase(), (p) => p.replace(/\\/g, "\\\\"),
    (p) => p.replace(/\\/g, "/./"), (p) => p.replace(/\\(?=[^\\]*$)/, "\\.\\"), (p) => `${p} `, (p) => `${p}.`, (p) => `${p}:stream`,
    (p) => p.replace(/^C:/, "\\\\?\\C:"), (p) => p.replace(/\\Users\\/, "\\Users\\x\\..\\"),
  ];
  const leaks: string[] = [];
  for (const base of bases) for (const s of skin) {
    const p = s(base);
    if (!forbiddenPcFile(p)) leaks.push(p);
  }
  assert.deepEqual(leaks, [], `these spellings of a secret path are NOT refused:\n${leaks.join("\n")}`);
});

test("a moved data folder stays private in the extended-length spelling too (ownDirs, \\\\?\\ prefix)", () => {
  const own = [String.raw`D:\MyState\data`];
  for (const f of [String.raw`D:\MyState\data\x.txt`, String.raw`\\?\D:\MyState\data\x.txt`, String.raw`\\.\D:\MyState\data\x.txt`, String.raw`d:/mystate/DATA/./x.txt`]) assert.equal(forbiddenPcFile(f, own), true, f);
  assert.equal(forbiddenPcFile(String.raw`\\?\D:\MyState\data\screenshots\s.png`, own), false, "screenshots stay sendable");
  assert.equal(forbiddenPcFile(String.raw`D:\Other\notes.txt`, own), false);
});

test("fuzz: IMPEX's own state is never writable by the code tools, however the path is spelled", () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "impex-qa-root-")));
  for (const d of ["data", "src", "node_modules", ".git"]) fs.mkdirSync(path.join(root, d));
  fs.writeFileSync(path.join(root, ".env"), "KEY=1");
  fs.symlinkSync(path.join(root, "data"), path.join(root, "src", "innocent"), process.platform === "win32" ? "junction" : "dir");
  fs.symlinkSync(path.join(root, ".env"), path.join(root, "notes.txt"));
  const spells = [
    "data/x.json", "DATA/x.json", "./data/x.json", "src/../data/x.json", "data//x.json", "data/./sub/../x.json", "data\\x.json",
    ".env", ".env.local", ".ENV", "./.env", ".git/config", ".git/hooks/pre-commit", "node_modules/a/index.js", "src/innocent/x.json", "notes.txt", "package-lock.json",
  ];
  const open = spells.filter((s) => !isOwnState(root, path.join(root, s)));
  assert.deepEqual(open, [], `the code tools could write these: ${open.join(", ")}`);
});

test("fuzz: a damaged state file always gives a usable value, never throws, never loses the last good copy", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-qa-json-"));
  type Doc = { items: string[] };
  for (let i = 0; i < Math.min(N, 150); i++) {
    const f = path.join(dir, `s${i}.json`);
    const store = jsonFile<Doc>(f, {
      indent: 2, holds: "items", now: () => 1_765_000_000_000 + i, warn: () => {},
      parse: (data: unknown): Doc => { const d = objectOf(data); if (!Array.isArray(d.items)) throw new Error("no items"); return { items: d.items.filter((x): x is string => typeof x === "string") }; },
      empty: (): Doc => ({ items: [] }),
    });
    store.write({ items: ["a"] });
    store.write({ items: ["a", "b"] });
    const good = fs.readFileSync(f, "utf8");
    const damage = pick([
      () => good.slice(0, int(good.length)), () => "", () => "null", () => "[]", () => "{\"items\": 5}", () => junk(8), () => good + junk(3), () => good.replace(/"/g, "'"),
      () => Buffer.from(randomBytes(40)).toString("latin1"), () => "\u0000".repeat(30),
    ])();
    fs.writeFileSync(f, damage);
    let v: Doc | undefined;
    assert.doesNotThrow(() => { v = store.read(); }, `seed ${SEED} case ${i}: read() threw on ${JSON.stringify(damage).slice(0, 80)}`);
    assert.ok(v && Array.isArray(v.items) && v.items.every((x) => typeof x === "string"), `case ${i}: unusable value`);
    store.write({ items: [...v!.items, "z"] });
    if (fs.existsSync(`${f}.bak`)) assert.doesNotThrow(() => objectOf(JSON.parse(fs.readFileSync(`${f}.bak`, "utf8"))), `case ${i}: the backup is not a JSON object`);
    assert.doesNotThrow(() => JSON.parse(fs.readFileSync(f, "utf8")), `case ${i}: the file after the next save is not JSON`);
  }
});

test("fuzz: a webhook that is not signed with a configured secret is never a message, whatever the bytes and headers", () => {
  const key = randomBytes(32);
  const other = randomBytes(32);
  const verify = photonWebhook("pho_prj_fixture", [`whsec_${key.toString("base64")}`]);
  const platform = "imessage";
  const payload = (id: string) => ({
    id, type: "message.received",
    data: { projectId: "pho_prj_fixture", object: {
      id: "pho_msg_x", status: "received", platform, projectId: "pho_prj_fixture",
      sentBy: { id: "u1", handle: "+12025550123", kind: "human", platform, projectId: "pho_prj_fixture" },
      receivedBy: { id: "u2", handle: "+12025550124", kind: "agent", platform, projectId: "pho_prj_fixture" },
      space: { id: "s1", kind: "direct", participantIds: ["u1", "u2"], platform, projectId: "pho_prj_fixture" },
      content: { type: "text", text: junk(3) || "x" },
    } },
  });
  const now = () => Math.floor(Date.now() / 1000);
  for (let i = 0; i < N; i++) {
    const id = `pho_evt_${token(8)}`;
    const bytes = Buffer.from(JSON.stringify(payload(id)));
    const ts = now() + pick([0, 0, -10, 10, -400, 400, 1e9, -1e9, NaN]);
    const sign = (k: Buffer, b: Buffer, t: number) => createHmac("sha256", k).update(`${id}.${t}.`).update(b).digest("base64");
    const variants: Array<[Buffer, Record<string, string | string[] | undefined>]> = [
      [bytes, { "webhook-id": id, "webhook-timestamp": String(ts), "webhook-signature": `v1,${sign(other, bytes, ts)}` }], // wrong key
      [bytes, { "webhook-id": id, "webhook-timestamp": String(ts), "webhook-signature": `v1,${token(44)}=` }], // random signature
      [bytes, { "webhook-id": id, "webhook-timestamp": String(ts) }], // none
      [bytes, { "webhook-id": id, "webhook-signature": `v1,${sign(key, bytes, ts)}` }], // no timestamp
      [Buffer.from(bytes.toString().replace("hello", "x") + junk(1)), { "webhook-id": id, "webhook-timestamp": String(ts), "webhook-signature": `v1,${sign(key, bytes, ts)}` }], // signed bytes, other body
      [bytes, { "webhook-id": [id, id], "webhook-timestamp": String(ts), "webhook-signature": `v1,${sign(key, bytes, ts)}` }], // header repeated
      [randomBytes(int(300)), { "webhook-id": id, "webhook-timestamp": String(ts), "webhook-signature": `v1,${token(44)}=` }],
    ];
    for (const [b, h] of variants) {
      let r: { status: string } | undefined;
      assert.doesNotThrow(() => { r = verify(b, h as never); }, `seed ${SEED} case ${i}: the verifier threw on ${JSON.stringify(h).slice(0, 120)}`);
      assert.notEqual(r!.status, "message", `seed ${SEED} case ${i}: an unsigned or stale delivery became a message: ${JSON.stringify(h)}`);
    }
  }
});

// Who may see this computer's screen on a phone (ADR-0457): only a phone that scanned the code on this screen, and each time only after
// its Face ID. The phone's passkey signs what is asked for, so the server in between can neither ask by itself nor change a word of it.
// Kept in data/dive-phone.json: public keys, this computer's name on the server, the FaceTime link. No Electron in here, for the tests.
"use strict";
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const PAIR_MS = 10 * 60_000, ASK_MS = 3 * 60_000, PHONES = 3;
const sha = (d) => crypto.createHash("sha256").update(d).digest();
const same = (a, b) => a.length === b.length && crypto.timingSafeEqual(a, b);
const LINK = /^https:\/\/facetime\.apple\.com\/join\/?#v=1&p=[\w-]{8,64}&k=[\w-]{40,64}(?:&l=[^\s&#<>"']{0,200})?$/i;
/** Only Apple's own page with a link's two keys is ever opened. */
const isFaceTime = (s) => typeof s === "string" && LINK.test(s);

/** The file. Damaged or missing: no phone is known, so nobody gets in. */
function createKept(file) {
  let kept = {};
  try { kept = JSON.parse(fs.readFileSync(file, "utf8")) ?? {}; } catch { /* none yet */ }
  if (!Array.isArray(kept.phones)) kept = { phones: [] };
  return {
    get: () => kept,
    set(change) {
      kept = { ...kept, ...change };
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const next = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(next, JSON.stringify(kept, null, 1), { mode: 0o600 });
      fs.renameSync(next, file);
    },
  };
}

/** `origin`: where the phone's page lives; its host is the name the passkey belongs to. */
function createProof({ kept, origin, now = Date.now }) {
  const host = new URL(origin).hostname;
  let pairing; // { secret, until }
  const asked = new Map(); // page → { c, until }

  /** What the phone signs: the challenge of this computer together with every word of the request. */
  const challengeOf = (c, body) => sha(Buffer.concat([Buffer.from("impex-pc-1\n"), Buffer.from(c, "base64url"), sha(Buffer.from(body, "utf8"))]));

  return {
    /** A new code for the screen; the one before is void. */
    startPairing() { pairing = { secret: crypto.randomBytes(16).toString("base64url"), until: now() + PAIR_MS }; return pairing.secret; },
    stopPairing() { pairing = undefined; },
    /** The phone's new passkey, proven with the secret that only this screen showed. Good for one phone. */
    pair({ id, key, mac }) {
      if (!pairing || pairing.until < now()) return "This code is too old. Open a new one on your PC.";
      if ([id, key, mac].some((v) => typeof v !== "string" || v.length > 2000)) return "That is not a phone.";
      const right = crypto.createHmac("sha256", Buffer.from(pairing.secret, "base64url")).update(`${id}\n${key}`).digest();
      if (!same(right, Buffer.from(mac, "base64url"))) return "That did not come from the phone that scanned the code.";
      try {
        const k = crypto.createPublicKey({ key: Buffer.from(key, "base64url"), format: "der", type: "spki" });
        if (k.asymmetricKeyType !== "ec" || k.asymmetricKeyDetails.namedCurve !== "prime256v1") return "This phone's passkey is of a kind I can't check.";
      } catch { return "This phone's passkey cannot be read."; }
      pairing = undefined;
      kept.set({ phones: [...kept.get().phones.filter((p) => p.id !== id), { id, key, at: now() }].slice(-PHONES) });
      return undefined;
    },
    /** A question for one page: signed within three minutes, once. */
    ask(page) {
      for (const [p, a] of asked) if (a.until < now()) asked.delete(p);
      if (asked.size > 20) asked.clear();
      const c = crypto.randomBytes(32).toString("base64url");
      asked.set(page, { c, until: now() + ASK_MS });
      return c;
    },
    /** What the phone's owner asked for with their face, or why it does not count. */
    check(page, { body, id, client, auth, sig }) {
      const a = asked.get(page);
      asked.delete(page); // used up, right or wrong
      if (!a || a.until < now()) return { why: "That took too long. Try again." };
      if ([body, id, client, auth, sig].some((v) => typeof v !== "string")) return { why: "That is not a request." };
      const phone = kept.get().phones.find((p) => p.id === id);
      if (!phone) return { why: "This phone is not connected to this PC. Scan the code on your PC first." };
      try {
        const clientData = Buffer.from(client, "base64url"), authData = Buffer.from(auth, "base64url"), said = JSON.parse(clientData.toString("utf8"));
        const right = said.type === "webauthn.get" && said.origin === origin && said.crossOrigin !== true && same(Buffer.from(String(said.challenge), "base64url"), challengeOf(a.c, body))
          && authData.length >= 37 && same(authData.subarray(0, 32), sha(host)) && (authData[32] & 1) === 1 && (authData[32] & 4) === 4 // somebody was there, and it was their face, finger or code
          && crypto.verify("sha256", Buffer.concat([authData, sha(clientData)]), { key: Buffer.from(phone.key, "base64url"), format: "der", type: "spki" }, Buffer.from(sig, "base64url"));
        if (!right) return { why: "Face ID was not confirmed." };
        return { wish: JSON.parse(body) };
      } catch { return { why: "Face ID was not confirmed." }; }
    },
    challengeOf,
  };
}

module.exports = { createKept, createProof, isFaceTime };

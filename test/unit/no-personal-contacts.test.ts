// E-09: no personal contact detail may be committed. This reads every tracked
// file and fails when it finds a mail address at a personal mailbox provider, an
// address carrying the owner's surname, or a telephone number that is not
// plainly made up. Findings are reported masked, so a CI log never repeats them.
//
// Writing a test or a document? Use a reserved domain (`@example.test`,
// `@shop.example`) and a 555 number (`+15550001111`, `973-555-0100`). The real
// values live in `.env` and `data/`, which are never committed.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

export type Finding = { file: string; line: number; rule: "mailbox" | "surname" | "phone"; masked: string };

/** Providers where an address is a person's own mailbox, not a company's. */
const PERSONAL_PROVIDERS = /^(gmail|googlemail|outlook|hotmail|live|msn|yahoo|ymail|icloud|me|mac|proton|protonmail|pm|aol|gmx|web|mail|yandex|qq|163|fastmail|hey|tutanota|tuta|zoho)\.(com|net|org|me|de|fr|it|es|nl|ca|ru|io|co\.uk|com\.au|com\.br)$/;

/** Made-up local parts the tests and guides already use at those providers. */
const FICTIONAL_LOCAL_PARTS = new Set([
  "+impex", "michael", "michael+impex", "me", "me+bot", "me.personal", "you", "you+impex",
  "ann", "dana.r", "hello", "joe", "old", "q", "x", "someone.else", "mailer-daemon",
]);

const SURNAME = /haber/i;

/** Telephone numbers that are allowed although they are not 555 numbers. */
const ALLOWED_PHONES: Array<{ digits: RegExp; files?: RegExp; why: string }> = [
  { digits: /^49151123401\d\d$/, why: "made-up German mobile numbers in the tests" },
  { digits: /^5511990000\d{3}$/, why: "made-up Brazilian mobile number in the tests" },
  { digits: /^9173973962$/, files: /^src\/business\/sales\.ts$/, why: "the business's published line, part of its public facts" },
  { digits: /^214748364[89]$/, files: /^src\/workspace\/artifacts\.ts$/, why: "2^31 and 2^31+1, not telephone numbers" },
];

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
const PHONES = [
  /(?<![\w.+-])(?:\+?1[-. ]?)?\(?[2-9]\d{2}\)?[-. ]\d{3}[-. ]\d{4}(?![\w-])/g, // 973-555-0100, (973) 555 0100, +1 973.555.0100
  /(?<![\w.])\+[1-9]\d{9,14}(?!\d)/g, // +15550001111
  /(?<![\w.+-])[2-9]\d{9}(?![\w-]|\.\d)/g, // 9735550100
];

function mask(value: string): string {
  return `${value.slice(0, 2)}…(${value.length} characters)`;
}

function phoneIsFictional(digits: string, file: string): boolean {
  if (digits.includes("555")) return true;
  return ALLOWED_PHONES.some((a) => a.digits.test(digits) && (!a.files || a.files.test(file)));
}

/** Personal contact details in one file's text. Pure, so the rules themselves are tested below. */
export function findPersonalContacts(file: string, text: string): Finding[] {
  const found: Finding[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (line.includes("@")) {
      for (const m of line.matchAll(EMAIL)) {
        const address = m[0];
        const at = address.lastIndexOf("@");
        const local = address.slice(0, at).toLowerCase();
        const domain = address.slice(at + 1).toLowerCase();
        if (SURNAME.test(address)) found.push({ file, line: i + 1, rule: "surname", masked: mask(address) });
        else if (PERSONAL_PROVIDERS.test(domain) && !FICTIONAL_LOCAL_PARTS.has(local)) {
          found.push({ file, line: i + 1, rule: "mailbox", masked: mask(address) });
        }
      }
    }
    const seen = new Set<string>();
    for (const pattern of PHONES) {
      for (const m of line.matchAll(pattern)) {
        const digits = m[0].replace(/\D/g, "");
        const key = `${m.index}:${digits}`;
        if (seen.has(key) || phoneIsFictional(digits, file)) continue;
        seen.add(key);
        found.push({ file, line: i + 1, rule: "phone", masked: mask(m[0]) });
      }
    }
  }
  return found;
}

const ROOT = path.resolve(import.meta.dirname, "..", "..");
// This file is skipped because its own fixtures and allow-lists must spell out numbers the rules reject.
const SKIPPED_FILES = /^(package-lock\.json|test\/unit\/no-personal-contacts\.test\.ts)$/;

function trackedFiles(): string[] | undefined {
  try {
    const out = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
    return out.split("\0").filter(Boolean);
  } catch {
    return undefined;
  }
}

test("the rules catch a personal mailbox, the owner's surname and a real-looking telephone number", () => {
  const provider = ["gm", "ail.com"].join("");
  const rules = (text: string, file = "docs/x.md") => findPersonalContacts(file, text).map((f) => f.rule);
  assert.deepEqual(rules(`write to first.last@${provider} today`), ["mailbox"]);
  assert.deepEqual(rules(`From: Someone <First.Last+tag@${provider.toUpperCase()}>`), ["mailbox"]);
  assert.deepEqual(rules(`m.${"hab"}${"er"}@company.example`), ["surname"]);
  assert.deepEqual(rules("call 212-867-5309"), ["phone"]);
  assert.deepEqual(rules("call (212) 867 5309 or +12128675309"), ["phone", "phone"]);
  assert.deepEqual(rules("allowlist locked to 2128675309."), ["phone"]);
  const [finding] = findPersonalContacts("docs/x.md", "call 212-867-5309");
  assert.ok(finding && !finding.masked.includes("867"), "a finding never repeats the value");
});

test("made-up addresses and numbers pass", () => {
  const provider = ["gm", "ail.com"].join("");
  const clean = [
    `michael@${provider}, michael+impex@${provider}, <your address>+impex@${provider}`,
    "bob@example.test, sales@saunders.example, owner.mail@example.test",
    "+15550001111, 973-555-0100, (555) 010-2000, 5125550100, +4915112340101",
    "2026-12-04T05:06:37Z 1764824797 0.123456789012 v1.2.3-4567 id 12345678901234",
  ].join("\n");
  assert.deepEqual(findPersonalContacts("docs/x.md", clean), []);
  assert.deepEqual(findPersonalContacts("src/business/sales.ts", 'phone: "(917) 397-3962"'), []);
  assert.equal(findPersonalContacts("docs/x.md", "(917) 397-3962").length, 1, "the business line is allowed only where the business facts are");
});

test("E-09: no tracked file holds a personal mail address or telephone number", (t) => {
  const files = trackedFiles();
  if (!files) return t.skip("not a git checkout: the tracked files cannot be listed");
  const found: Finding[] = [];
  for (const file of files) {
    if (SKIPPED_FILES.test(file)) continue;
    let bytes: Buffer;
    try {
      bytes = fs.readFileSync(path.join(ROOT, file));
    } catch {
      continue; // deleted in the working tree, or a submodule entry
    }
    if (bytes.length > 4 * 1024 * 1024 || bytes.subarray(0, 8000).includes(0)) continue; // binary
    found.push(...findPersonalContacts(file, bytes.toString("utf8")));
  }
  assert.deepEqual(
    found.map((f) => `${f.file}:${f.line} ${f.rule} ${f.masked}`),
    [],
    "Personal contact details are committed. Replace them with a reserved-domain address (@example.test) or a 555 number, " +
      "or point at the setting that holds the real value (.env, data/). See the top of test/unit/no-personal-contacts.test.ts.",
  );
});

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
import os from "node:os";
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
  { digits: /^214748364[89]$/, files: /^src\/workspace\/artifacts\.ts$/, why: "PowerPoint layout ids (2^31 and up) inside XML strings" },
  { digits: /^9173973962$/, files: /^src\/business\/sales\.ts$/, why: "the business's published line, part of its public facts" },
];

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
/** Source files: there a bare run of ten digits is a telephone number only inside a string, otherwise it is arithmetic (2^32, a seed). */
const CODE_FILE = /\.(ts|tsx|js|mjs|cjs|py|ps1|sh|cmd|bat)$/;
const BARE = 2; // index of the bare ten-digit pattern below

function insideString(line: string, index: number): boolean {
  for (const quote of ['"', "'", "`"]) {
    let count = 0;
    for (let i = 0; i < index; i++) if (line[i] === quote) count++;
    if (count % 2 === 1) return true;
  }
  return false;
}

const PHONES = [
  /(?<![\w.+-])(?:\+?1[-. ]?)?\(?[2-9]\d{2}\)?[-. ]\d{3}[-. ]\d{4}(?![\w-])/g, // 973-555-0100, (973) 555 0100, +1 973.555.0100
  /(?<![\w.])\+[1-9]\d{9,14}(?!\d)/g, // +15550001111
  /(?<![\w.+-])[2-9]\d{9}(?![\w-]|\.\d)/g, // 9735550100
];

function mask(value: string): string {
  return `${value.slice(0, 2)}…(${value.length} characters)`;
}

function phoneIsFictional(digits: string, file: string): boolean {
  // North American numbers: only the reserved 555 area code or 555 exchange is made up, not 555 anywhere.
  const national = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  if (national.length === 10 && (national.startsWith("555") || national.slice(3, 6) === "555")) return true;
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
    for (const [which, pattern] of PHONES.entries()) {
      for (const m of line.matchAll(pattern)) {
        if (which === BARE && CODE_FILE.test(file) && !insideString(line, m.index)) continue;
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

function gitLsFiles(root: string): string {
  return execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
}

/** The tracked files, or undefined for a copy without `.git`. A checkout whose git fails is an error, never a skip. */
export function trackedFiles(root: string, list: (root: string) => string = gitLsFiles): string[] | undefined {
  try {
    return list(root).split("\0").filter(Boolean);
  } catch (err) {
    if (fs.existsSync(path.join(root, ".git"))) throw new Error(`git ls-files failed in a git checkout, so the E-09 check cannot run: ${String(err)}`);
    return undefined;
  }
}

/** A file's text, or undefined when it is binary. UTF-16 files (Windows scripts) are decoded, not taken for binary. */
export function textOf(bytes: Buffer): string | undefined {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.subarray(2).toString("utf16le");
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return Buffer.from(bytes.subarray(2)).swap16().toString("utf16le");
  if (bytes.subarray(0, 8000).includes(0)) return undefined;
  return bytes.toString("utf8");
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
  assert.deepEqual(rules("call 212-867-5555 or +12128675551"), ["phone", "phone"], "555 outside the area code or exchange is not made up");
  assert.deepEqual(rules("const seed = t / 4294967296 + 2147483648;", "src/x.ts"), [], "arithmetic in source code is not a telephone number");
  assert.deepEqual(rules('const to = "2128675309";', "src/x.ts"), ["phone"], "ten digits inside a string in source code still count");
  assert.deepEqual(rules("ring 212-867-5309 // unquoted but formatted", "src/x.ts"), ["phone"]);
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

test("a git checkout whose file list fails is an error, and only a copy without .git is skipped", () => {
  const broken = () => { throw new Error("fatal: detected dubious ownership"); };
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), "impex-contacts-"));
  assert.equal(trackedFiles(copy, broken), undefined);
  fs.mkdirSync(path.join(copy, ".git"));
  assert.throws(() => trackedFiles(copy, broken), /git ls-files failed/);
  assert.deepEqual(trackedFiles(copy, () => "a.md\0b/c.ts\0"), ["a.md", "b/c.ts"]);
});

test("UTF-16 text is read, binary files are not", () => {
  const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("call 212-867-5309", "utf16le")]);
  assert.equal(findPersonalContacts("scripts/x.ps1", textOf(utf16) ?? "").length, 1);
  assert.equal(textOf(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 13])), undefined);
});

test("E-09: no tracked file holds a personal mail address or telephone number", (t) => {
  const files = trackedFiles(ROOT);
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
    const text = textOf(bytes);
    if (text !== undefined) found.push(...findPersonalContacts(file, text));
  }
  assert.deepEqual(
    found.map((f) => `${f.file}:${f.line} ${f.rule} ${f.masked}`),
    [],
    "Personal contact details are committed. Replace them with a reserved-domain address (@example.test) or a 555 number, " +
      "or point at the setting that holds the real value (.env, data/). See the top of test/unit/no-personal-contacts.test.ts.",
  );
});

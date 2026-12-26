// No tool shows a model the keys and passwords of IMPEX's settings (ADR-0408): a model has no use for them, and what it has seen it can pass on.
// So the values themselves are taken out of what every tool answers, whatever file or program they come from: plain, reversed, and packed as base64 or hex.
import fs from "node:fs";
import path from "node:path";
import { readStart } from "../shared/read-start.ts";
import { parseSettings, settingsFiles } from "./env-file.ts";
import { settingNamed } from "./registry.ts";

const GONE = "[REDACTED]";
/** A key or password by its name, or by a value no person would write. */
const SECRET_NAME = /PASSWORD|PASSWD|PASSPHRASE|SECRET|TOKEN|CREDENTIAL|(?:^|_)(?:KEY|PASS|PWD|DSN|COOKIE)$/i;
const MADE = /^(?=\S*[a-z])(?=\S*\d)[\w+/=.~-]{24,}$/i;
const WEB = /^[a-z][a-z\d+.-]*:\/\/[^@]*$/i; // without a password in it
/** Mail addresses, phone numbers and computers' names, one or a list: private, but no key, and his own work is full of them (`git log`). */
const WHO = /^(?:[^\s,;@]+@[^\s,;@]+|\+?\d[\d()-]*|[\w-]+(?:\.[\w-]+)+)(?:[\s,;]+(?:[^\s,;@]+@[^\s,;@]+|\+?\d[\d()-]*|[\w-]+(?:\.[\w-]+)+))*$/;

const secretsIn = (text: string): Array<[string, string]> => Object.entries(parseSettings(text)).filter((e): e is [string, string] => {
  const [name, value] = e, setting = settingNamed(name);
  if (!value || value.length < 6) return false;
  if (setting) return Boolean(setting.secret) && (SECRET_NAME.test(name) || !WHO.test(value));
  return !WEB.test(value) && (SECRET_NAME.test(name) || MADE.test(value) || value.includes("://"));
});
const storedKeys = (text: string): Array<[string, string]> => Object.entries(JSON.parse(text) as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === "string" && e[1].length >= 6);

interface Secret { plain: string[]; base64: string[]; hex: string[]; value: string }
/** The letters that stand for a value in base64, wherever it begins (three ways), without those its neighbours have a part in. */
const inBase64 = (bytes: Buffer): string[] => [0, 1, 2].map((shift) => {
  const all = Buffer.concat([Buffer.alloc(shift), bytes]).toString("base64").replace(/=+$/, "");
  return all.slice([0, 2, 3][shift], (shift + bytes.length) % 3 ? -1 : undefined);
});
const secretOf = ([name, value]: [string, string]): Secret => {
  // A password that is a plain word stands in many texts: only behind its name does it give anything away.
  if (/^[a-z]{1,15}$/i.test(value)) return { value, plain: ["=", ": ", "=\"", "='", "\": \"", " = \""].map((is) => name + is + value), base64: [], hex: [] };
  const utf8 = Buffer.from(value), utf16 = Buffer.from(value, "utf16le");
  return {
    value, plain: [...new Set([value, encodeURIComponent(value), JSON.stringify(value).slice(1, -1), [...value].reverse().join("")])],
    base64: [...inBase64(utf8), ...inBase64(utf16)], hex: [utf8.toString("hex"), utf16.toString("hex")],
  };
};

const known = new Map<string, { stamp: string; secrets: Secret[] }>();
/** The secret values of one file, read again when it changed. */
function secretsOf(file: string, read: (text: string) => Array<[string, string]>): Secret[] {
  try {
    const st = fs.statSync(file), stamp = `${st.mtimeMs}:${st.size}`, had = known.get(file);
    if (had?.stamp === stamp) return had.secrets;
    const { data } = readStart(file, 1024 * 1024);
    const secrets = read(data[0] === 0xff && data[1] === 0xfe ? data.subarray(2).toString("utf16le") : data.toString("utf8")).map(secretOf);
    known.set(file, { stamp, secrets });
    return secrets;
  } catch { return []; }
}

/** One line, or lines cut to one length as programs cut them; then, when that was not all, whatever stands in lines below each other. */
const BASE64_RUNS = [/(?:[A-Za-z\d+/_-]{40,}\r?\n)*[A-Za-z\d+/_-]{4,}={0,2}/g, /[A-Za-z\d+/_-](?:[A-Za-z\d+/_-]|\r?\n(?=[A-Za-z\d+/_-])){7,}={0,2}/g];
const HEX_RUNS = [/(?:[\da-f]{2}[ :]?){6,}(?:\r?\n(?:[\da-f]{2}[ :]?){6,})*/gi, /[\da-f]{2}(?:[\s:]?[\da-f]{2}){5,}/gi];
const asBase64 = (s: string) => s.replace(/[\r\n]+/g, "").replace(/-/g, "+").replace(/_/g, "/");
const asHex = (s: string) => s.replace(/[\s:]+/g, "").toLowerCase();

/** `text` without the keys and passwords of the IMPEX in `selfRoot`. Another project: as it is. */
export function hideOwnSecrets(text: string, o: { selfRoot?: string | undefined; dataDir?: string | undefined }): string {
  if (!o.selfRoot || !text) return text;
  const secrets = [...settingsFiles(o.selfRoot).flatMap((file) => secretsOf(file, secretsIn)), ...secretsOf(path.join(o.dataDir ?? path.join(o.selfRoot, "data"), "model-keys.json"), storedKeys)]
    .sort((a, b) => b.value.length - a.value.length); // one may be a part of another
  let out = text;
  for (const s of secrets) for (const form of s.plain) if (out.includes(form)) out = out.split(form).join(form.endsWith(s.value) ? form.slice(0, -s.value.length) + GONE : GONE);
  // Packed ones are looked for as they would stand there; only when one does is the run it stands in searched for.
  for (const [kind, unpack, all] of [["base64", asBase64, BASE64_RUNS], ["hex", asHex, HEX_RUNS]] as const) {
    for (const runs of all) {
      const packed = unpack(out);
      const parts = secrets.flatMap((s) => s[kind]).filter((part) => packed.includes(part));
      if (!parts.length) break;
      out = out.replace(runs, (run) => (parts.some((part) => unpack(run).includes(part)) ? GONE : run));
    }
  }
  return out;
}

// E-432 (2026-12-13 security audit): files that hold secrets must ask (or be refused at full access after outside text)
// whichever read tool names them. code_search and code_outline had no sensitivity check for a single file, and the
// list of secret names missed common credential files and the folder of saved conversations.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkTool } from "../../src/governor.ts";
import { isSensitivePath } from "../../src/tools/builtin/pc.ts";
import { codeTools } from "../../src/tools/builtin/code.ts";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "impex-secret-reads-"));
const tools = codeTools({ workspace: path.join(root, "workspace"), selfRoot: root, dataDir: path.join(root, "data") });
const tool = (name: string) => tools.find((t) => t.name === name)!;

test("E-432: a single secret file is not read by code_search or code_outline without a question", () => {
  const env = path.join(root, ".env");
  fs.writeFileSync(env, "GROQ_API_KEY=gsk_not_a_real_key\n");
  for (const name of ["code_search", "code_outline", "read_code"]) {
    const input = name === "code_search" ? { path: env, pattern: "." } : { path: env };
    const asked = checkTool(tool(name), new Set(), { input, autonomy: "ask" });
    assert.equal(asked.decision, "ask", `${name} on .env must ask by default`);
    const refused = checkTool(tool(name), new Set(), { input, autonomy: "full", tainted: true, userText: "summarise my project" });
    assert.equal(refused.decision, "deny", `${name} on .env after outside text must be refused at full access`);
  }
});

test("E-432: an ordinary source file is still read freely", () => {
  const file = path.join(root, "notes.ts");
  fs.writeFileSync(file, "export const a = 1;\n");
  assert.equal(checkTool(tool("code_search"), new Set(), { input: { path: file, pattern: "a" }, autonomy: "ask" }).decision, "allow");
});

test("E-432: names of credential files and saved conversations are secret", () => {
  for (const p of [
    "/home/u/.npmrc", "/home/u/.netrc", "/home/u/.git-credentials", "/home/u/.docker/config.json", "/home/u/.kube/config",
    "/home/u/.config/gcloud/application_default_credentials.json", "/home/u/app/client_secret_123.json", "/home/u/app/token.json",
    "C:\\Users\\u\\AppData\\Local\\Google\\Chrome\\User Data\\Local State", "C:\\Users\\u\\AppData\\Local\\Google\\Chrome\\User Data\\Default\\Web Data",
    "/home/u/.mozilla/firefox/x.default/logins.json", "/home/u/.mozilla/firefox/x.default/key4.db",
    "/srv/impex/data/sessions/abc.json", "/srv/impex/data/sessions/archive/abc.json", "/srv/impex/data/email.json",
  ]) assert.equal(isSensitivePath(p), true, p);
  for (const p of ["/home/u/app/src/session.ts", "/home/u/app/README.md", "/home/u/docs/tokenizer.ts"]) assert.equal(isSensitivePath(p), false, p);
});

test("E-432: a link that leads to a secret file is as secret as the file", { skip: process.platform === "win32" }, () => {
  const env = path.join(root, ".env");
  fs.writeFileSync(env, "X=1\n");
  const link = path.join(root, "innocent.txt");
  fs.rmSync(link, { force: true });
  fs.symlinkSync(env, link);
  assert.equal(isSensitivePath(link), true);
});

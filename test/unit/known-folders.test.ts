import { test } from "node:test";
import assert from "node:assert/strict";
import { expandEnv, knownFoldersNote, parseRegValue, readKnownFolders } from "../../src/shared/known-folders.ts";
import { codeTools } from "../../src/tools/builtin/code.ts";

const env = { USERPROFILE: "C:\\Users\\Ann", OneDrive: "C:\\Users\\Ann\\OneDrive" } as NodeJS.ProcessEnv;
const reg: Record<string, string> = {
  Desktop: "    Desktop    REG_EXPAND_SZ    %OneDrive%\\Desktop\r\n",
  Personal: "    Personal    REG_EXPAND_SZ    %USERPROFILE%\\Documents\r\n",
};

test("a redirected Desktop is read from the registry, not guessed from the home folder", () => {
  const f = readKnownFolders((k) => { if (!reg[k]) throw new Error("not found"); return reg[k]!; }, "win32", env);
  assert.equal(f.desktop, "C:\\Users\\Ann\\OneDrive\\Desktop");
  assert.equal(f.documents, "C:\\Users\\Ann\\Documents");
  assert.equal(f.downloads, "C:\\Users\\Ann\\Downloads"); // key missing: home folder fallback
  assert.deepEqual(readKnownFolders(() => "", "linux", env), {});
});

test("registry values and %VARS% are parsed", () => {
  assert.equal(parseRegValue(reg.Desktop!), "%OneDrive%\\Desktop");
  assert.equal(expandEnv("%USERPROFILE%\\x", env), "C:\\Users\\Ann\\x");
  assert.equal(expandEnv("%NOPE%\\x", env), "%NOPE%\\x");
});

test("the shell tool tells the model where the user's real Desktop is (G-02)", () => {
  const tools = codeTools({ workspace: "W", platform: "win32", folders: { desktop: "C:\\Users\\Ann\\OneDrive\\Desktop" } });
  const shell = tools.find((t) => t.name === "run_command" || t.name === "shell")!;
  assert.match(shell.description, /Desktop=C:\\Users\\Ann\\OneDrive\\Desktop/);
  assert.equal(knownFoldersNote({}), "");
});

test("on this machine the registry lookup runs without error (real call on Windows, empty elsewhere)", () => {
  const f = readKnownFolders();
  if (process.platform === "win32") assert.match(f.desktop ?? "", /Desktop$/);
  else assert.deepEqual(f, {});
});

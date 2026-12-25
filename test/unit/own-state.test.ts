// ADR-0408: which files of the data folder are IMPEX's own word, and that every store that writes one of them says so: its own
// save must stay while a program runs, or the look would undo what he has just asked for.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { linkLock } from "../../src/models/paid/lock.ts";
import { createKeyStore } from "../../src/models/paid/key.ts";
import { KEY, ORG } from "./claude-wire.ts";
import os from "node:os";
import { test } from "node:test";
import { LEFT_OUT, OWN_STATE, ownStateFiles } from "../../src/shared/own-state.ts";

const src = path.resolve(import.meta.dirname, "..", "..", "src");
/** Programs of their own, with their own folders. */
const OTHERS = /^(?:public|executive|devicelink|sessionlog|engineering|workspace)\/|^cli\/(?:device|executive|engineering)/;

test("every file the program names in its data folder is either looked after or left out for a reason", () => {
  const seen = new Set<string>();
  for (const rel of fs.readdirSync(src, { recursive: true }) as string[]) {
    const name = rel.split(path.sep).join("/");
    if (!name.endsWith(".ts") || OTHERS.test(name)) continue;
    const text = fs.readFileSync(path.join(src, rel), "utf8");
    for (const m of text.matchAll(/(?:[dD]ataDir|dir|path\.dirname\([\w.]+\)), "([\w.-]+\.(?:jsonl?|sqlite|db|key|sealed|lock))"/g)) seen.add(m[1]!);
    for (const m of text.matchAll(/^const (?:FILE|MARKER|META) = "([\w.-]+\.jsonl?)"/gm)) seen.add(m[1]!);
  }
  assert.ok(seen.size > 40, `the search still finds the names (${seen.size})`);
  const known = new Set([...OWN_STATE.map((n) => path.posix.basename(n)), ...Object.keys(LEFT_OUT)]);
  // Files of a folder that is looked after as a whole, or that is not IMPEX's data folder itself.
  const inFolders = new Set(["_threads.json", "index.json", "package.json", "boot.json", "healed.json", "profile.json"]);
  assert.deepEqual([...seen].filter((n) => !known.has(n) && !inFolders.has(n)).sort(), []);
});

test("the switch of the paid Claude models: a program may switch them off, and nothing else (ADR-0401)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-own-claude-"));
  const file = path.join(dir, "paid-claude.json");
  const rule = ownStateFiles(dir, dir).find((f) => f.name === "data/paid-claude.json");
  assert.ok(rule?.accept, "it is looked after");
  const keys = createKeyStore({ file, lock: linkLock("a password") });
  keys.enter({ key: KEY, organization: ORG, models: { sonnet: true, opus: true } });
  const on = fs.readFileSync(file);
  keys.stop("owner");
  const off = fs.readFileSync(file);
  assert.equal(rule.accept(off, on), true);
  assert.equal(rule.accept(on, off), false);
  assert.equal(rule.accept(Buffer.from("broken"), on), false);
});

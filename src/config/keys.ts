// Provider keys Michael pasted on the Models page (ADR-0028), kept beside the other state in
// data/model-keys.json so he never has to edit .env for a free provider. Like connection tokens they are
// stored unencrypted on this PC; only names on a fixed list are accepted, and a value set in .env wins.
import fs from "node:fs";
import { renameRetry } from "../shared/fs-retry.ts";
import path from "node:path";
import { KEY_NAMES } from "../models/free-providers.ts";
import { LOADED_FROM_FILES } from "./env-file.ts";

const FILE = "model-keys.json";

/** The keys kept in this data folder, by their names. */
export function storedKeys(dataDir: string): Record<string, string> {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(dataDir, FILE), "utf8")) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(data).filter((e): e is [string, string] => KEY_NAMES.includes(e[0]) && typeof e[1] === "string" && e[1].length > 0));
  } catch {
    return {};
  }
}

/** Names that got their value from the store when this process started. */
const FROM_STORE = new Set<string>();
/** The provider keys he set in .env (or in Windows), not on the Models page. */
export function setKeys(env: Record<string, string | undefined>): Record<string, string> {
  return Object.fromEntries(KEY_NAMES.flatMap((name) => { const v = env[name]?.trim(); return v && !(env === process.env && FROM_STORE.has(name)) ? [[name, v]] : []; }));
}

/** Put the stored keys into `env` (call right after the .env file is loaded). Returns the names that were added.
 *  `root` is the IMPEX folder the data folder is relative to (default: the working folder). */
export function loadStoredKeys(env: Record<string, string | undefined> = process.env, root = process.cwd()): string[] {
  const dataDir = path.resolve(root, env.IMPEX_DATA_DIR?.trim() || "data");
  const added: string[] = [];
  for (const [name, value] of Object.entries(storedKeys(dataDir))) {
    if (!env[name]?.trim()) {
      env[name] = value;
      if (env === process.env) { LOADED_FROM_FILES.add(name); FROM_STORE.add(name); }
      added.push(name);
    }
  }
  return added;
}

export function storeKey(dataDir: string, name: string, value: string): void {
  if (!KEY_NAMES.includes(name)) throw new Error(`Not a provider key: ${name}`);
  storeKeys(dataDir, { ...storedKeys(dataDir), [name]: value });
}

/** All of them at once: a name that is not in `all` is gone afterwards. */
export function storeKeys(dataDir: string, all: Record<string, string>): void {
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, FILE);
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(all, null, 1), { encoding: "utf8", mode: 0o600 });
  renameRetry(tmp, file);
}

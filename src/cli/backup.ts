// npm run backup                       makes a backup of what IMPEX knows (data/backups, or IMPEX_BACKUP_DIR)
// npm run backup -- list               the backups there are
// npm start -- /backup ...               the same inside IMPEX
// npm run backup -- restore <id>       puts one back; also a file from another computer, by its path. Asks first (--yes: does not).
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { loadEnvFile } from "../config/env-file.ts";
import { loadConfig } from "../config/index.ts";
import { applyRestore, backupFile, backupLine, checkRestore, countsLine, createBackup, dropRestore, findBackup, goAhead, listBackups, type BackupPlace } from "../recovery/backup.ts";
import { heldByRunningImpex } from "../setup/data-folder.ts";
import { isEntryPoint } from "../shared/entry.ts";
import { localWhen, localZone } from "../shared/local-time.ts";


export interface BackupIO { out(line: string): void; ask(question: string): Promise<string>; /** IMPEX itself runs this command and has the data open: it is put back at the next start. */ open?: boolean }

/** `words`: what stands after the command. Gives back the exit code. */
export async function backupCommand(place: BackupPlace, words: string[], io: BackupIO): Promise<number> {
  const [what = "create", ...rest] = words.filter((w) => w !== "--yes"), sure = words.includes("--yes");
  if (what === "create") {
    const b = await createBackup({ ...place, kind: "asked" });
    io.out(`Backed up: ${countsLine(b.counts)}.\n${backupFile(place, b)}\nNot in it: keys, sign-ins and IMPEX's settings${b.vault ? "; the vault is in it as the locked file it is" : ""}.`);
    return 0;
  }
  if (what === "list") {
    const all = listBackups(place);
    io.out(all.length ? all.map(backupLine).join("\n") : "There is no backup yet.");
    return 0;
  }
  if (what !== "restore" || !rest.length) { io.out("Use: backup, backup list, or backup restore <id or file>."); return 1; }
  const which = rest.join(" "), asFile = /[\\/]|\.gz$/.test(which) && fs.existsSync(which);
  const ready = await checkRestore({ ...place, ...(asFile ? { file: path.resolve(which) } : { backup: findBackup(place, which) }) });
  const about = `the backup of ${localWhen(Date.parse(ready.made), localZone())} (${countsLine(ready.counts)})`;
  if (!sure && !/^\s*y(?:es)?\s*$/i.test(await io.ask(`Put back ${about}? It replaces what IMPEX knows now, which is backed up first. yes/no: `))) {
    dropRestore(place.dataDir);
    io.out("Nothing was changed.");
    return 0;
  }
  goAhead(place.dataDir);
  if (io.open || heldByRunningImpex(place.dataDir)) { io.out(`IMPEX is running. It puts back ${about} the next time it starts: close it and open it again.`); return 0; }
  io.out((await applyRestore(place)) ?? "Nothing was changed.");
  return 0;
}

if (isEntryPoint(import.meta.url)) {
  loadEnvFile(".env");
  const config = loadConfig(process.env);
  const place = { dataDir: config.dataDir, ...(config.backups.dir ? { dir: config.backups.dir } : {}) };
  const ask = async (q: string) => { if (!process.stdin.isTTY) return ""; const rl = readline.createInterface({ input: process.stdin, output: process.stdout }); try { return await rl.question(q); } finally { rl.close(); } };
  try { process.exitCode = await backupCommand(place, process.argv.slice(2), { out: (l) => console.log(l), ask }); } catch (e) { console.error((e as Error).message); process.exitCode = 1; }
}

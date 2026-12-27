// "Back up my data", "what backups do I have?", "restore yesterday's" (GitHub 303, ADR-0419).
import { z } from "zod";
import { backupLine, countsLine, createBackup, dropRestore, findBackup, listBackups, prepareRestore, type BackupPlace } from "../../recovery/backup.ts";
import { localWhen, localZone } from "../../shared/local-time.ts";
import type { Tool } from "../registry.ts";

const input = z.object({
  action: z.enum(["create", "list", "restore"]),
  which: z.string().max(60).optional().describe("restore: an id from list, a day (YYYY-MM-DD) or latest"),
}).strict();

/** `restart`: IMPEX's own, undefined where it cannot restart itself. */
export function backupTools(o: BackupPlace & { group: string; restart: (note: string) => Promise<string> | undefined }): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const tool: Tool<z.infer<typeof input>> = {
    name: "data_backup", group: o.group, input, risk: "consequential", noReplay: true,
    description: "Back up what IMPEX itself knows (notes, reminders, contacts, lists, skills, goals, conversations; no keys or settings), list the backups, or put one back. A daily one is made by itself. For one wrong change use undo_change.",
    riskFor: (i) => (i.action === "restore" ? "consequential" : i.action === "list" ? "read_only" : "reversible"),
    askWhenTainted: (i) => i.action === "restore",
    mustAsk: (i) => (i.action === "restore" ? "This replaces what IMPEX knows now with an older state." : undefined),
    async run({ action, which }) {
      if (action === "list") { const all = listBackups(o); return all.length ? all.map(backupLine).join("\n") : "There is no backup yet."; }
      if (action === "create") { const b = await createBackup({ ...o, kind: "asked" }); return `Backed up as ${b.id}: ${countsLine(b.counts)}. Keys, sign-ins and settings are not in it.`; }
      if (!which) throw new Error("Say which backup: an id from action list, a day, or latest.");
      const b = findBackup(o, which), about = `the backup of ${localWhen(Date.parse(b.at), localZone())} (${countsLine(b.counts)})`;
      await prepareRestore({ ...o, backup: b });
      let begun: Promise<string> | undefined;
      try { begun = o.restart(`Restarted to put back ${about}.`); await begun; } catch (e) { dropRestore(o.dataDir); throw e; }
      return begun ? `Ready: IMPEX restarts now and puts back ${about}. How things are now is backed up first, and he is told when it is done.`
        : `Ready, not done yet: IMPEX puts back ${about} the next time it starts. He has to close it and open it again.`;
    },
  };
  return [tool];
}

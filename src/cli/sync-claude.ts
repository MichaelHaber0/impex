// The PC and the server use one key and one count for the paid Claude models (ADR-0401). The PC does the exchange, over
// the SSH link of the memory sync (`sync.ts`): it reads the server's two files, takes them in, and leaves there what the
// server lacks, in files of their own, which the server takes in by itself. So neither machine ever writes into a file
// the other one is using. The count goes first: a key never arrives before what was already spent with it. With the count
// goes a sign every time, also when nothing is new: how much of the server's own spending the PC knows of (`spend.ts`).
import { execFile } from "node:child_process";
import { CLAUDE_FILES, type PaidClaude } from "../models/paid/claude.ts";
import type { Logger } from "../shared/logger.ts";
import type { SyncTarget } from "./sync.ts";

export interface ClaudeTransport {
  /** The server's files; "" for one that does not exist. Fails when they could not be read: that is not the same as none. */
  read(): Promise<{ spend: string; key: string }>;
  write(name: string, text: string): Promise<void>;
}

/** One exchange. Returns the files with news in them that were left on the server; the sign alone, one line, is none. */
export async function exchangeClaude(claude: Pick<PaidClaude, "meet">, t: ClaudeTransport): Promise<string[]> {
  const give = claude.meet(await t.read());
  const left: string[] = [];
  for (const [name, text] of [[CLAUDE_FILES.spendInbox, give.spend], [CLAUDE_FILES.keyInbox, give.key]] as const) {
    if (!text) continue;
    await t.write(name, text);
    if (name !== CLAUDE_FILES.spendInbox || text.trim().includes("\n")) left.push(name);
  }
  return left;
}

/**
 * Keeps the two together while IMPEX runs. With a `target` this is the PC: an exchange soon after the start, every quarter
 * of an hour, and seconds after a change made here. Without one it is the server (or the only machine), which takes in what
 * was left there once a minute, so that a key Michael removed on the PC does not lie around here.
 */
export function shareClaude(a: { claude: Pick<PaidClaude, "meet" | "refresh" | "onChange">; logger: Pick<Logger, "info" | "warn">; onClose: (fn: () => void) => void }, target: SyncTarget | undefined,
  o: { transport?: ClaudeTransport; firstMs?: number; everyMs?: number; soonMs?: number } = {}): void {
  const transport = target ? o.transport ?? sshClaudeTransport(target) : undefined;
  const one = async () => {
    try {
      if (!transport) return a.claude.refresh();
      const left = await exchangeClaude(a.claude, transport);
      if (left.length) a.logger.info("claude_sync", { left });
    } catch (e) {
      a.logger.warn("claude_sync_failed", { detail: (e instanceof Error ? e.message : String(e)).slice(0, 200) });
    }
  };
  let last = Promise.resolve();
  const turn = () => { last = last.then(one); }; // one after the other
  const timers = [setTimeout(turn, o.firstMs ?? 25_000), setInterval(turn, o.everyMs ?? (transport ? 15 : 1) * 60_000)]; // just after the memory's first sync
  let soon: NodeJS.Timeout | undefined;
  a.claude.onChange(() => {
    clearTimeout(soon);
    soon = setTimeout(turn, o.soonMs ?? 5_000);
    soon.unref();
  });
  for (const t of timers) t.unref();
  a.onClose(() => { for (const t of [...timers, soon]) clearTimeout(t); });
}

/** One command on the server. IMPEX goes on working meanwhile: a server that is away costs a wait, not a standstill. */
export const sshAside = (t: SyncTarget, command: string, input = ""): Promise<string> => new Promise((resolve, reject) => {
  const child = execFile("ssh", ["-i", t.keyFile, "-o", "BatchMode=yes", "-o", "ConnectTimeout=15", t.host, command], { encoding: "utf8", windowsHide: true, timeout: 60_000, maxBuffer: 64 * 1024 * 1024 },
    (e, stdout, stderr) => e ? reject(new Error((stderr.trim() || `ssh ended with ${e.code ?? e.signal}`).slice(0, 300))) : resolve(stdout));
  child.stdin!.on("error", () => { /* it ended before it read everything: the callback says why */ });
  child.stdin!.end(input);
});

const MARK = "=====paid-claude.json=====";

export function sshClaudeTransport(t: SyncTarget, run: typeof sshAside = sshAside): ClaudeTransport {
  const show = (name: string) => `if [ -e ${name} ]; then cat ${name}; fi`;
  return {
    async read() {
      const said = await run(t, `set -e; cd '${t.remoteDir}'; ${show(CLAUDE_FILES.spend)}; printf '\\n%s\\n' '${MARK}'; ${show(CLAUDE_FILES.key)}`);
      const [spend, key] = said.split(MARK);
      if (key === undefined) throw new Error("the server's answer was not whole");
      return { spend: spend!, key: key.trim() };
    },
    // Only this user may read what is left there: one of the two files holds the key, locked.
    write: async (name, text) => void await run(t, `umask 077; cd '${t.remoteDir}' && cat > ${name}.tmp && mv ${name}.tmp ${name}`, text),
  };
}

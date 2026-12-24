// The PC and the server use one key and one count for the paid Claude models (ADR-0401). The PC does the exchange, over
// the SSH link of the memory sync (`sync.ts`): it reads the server's two files, takes them in, and leaves there what the
// server lacks, in files of their own, which the server takes in by itself. So neither machine ever writes into a file
// the other one is using. The count goes first: a key never arrives before what was already spent with it.
import { CLAUDE_FILES, type PaidClaude } from "../models/paid/claude.ts";
import { ssh, type SyncTarget } from "./sync.ts";

export interface ClaudeTransport {
  /** The server's files; "" for one that does not exist. Throws when they could not be read: that is not the same as none. */
  read(): { spend: string; key: string };
  write(name: string, text: string): void;
}

/** One exchange. Returns the files that were left on the server. */
export function exchangeClaude(claude: Pick<PaidClaude, "meet">, t: ClaudeTransport): string[] {
  const give = claude.meet(t.read());
  const left: string[] = [];
  for (const [name, text] of [[CLAUDE_FILES.spendInbox, give.spend], [CLAUDE_FILES.keyInbox, give.key]] as const) {
    if (!text) continue;
    t.write(name, text);
    left.push(name);
  }
  return left;
}

const MARK = "=====paid-claude.json=====";

export function sshClaudeTransport(t: SyncTarget, run: typeof ssh = ssh): ClaudeTransport {
  const dir = t.remoteDir.replace(/\/+$/, "");
  const show = (name: string) => `if [ -e ${name} ]; then cat ${name}; fi`;
  return {
    read() {
      const said = run(t, `set -e; cd '${dir}'; ${show(CLAUDE_FILES.spend)}; printf '\\n%s\\n' '${MARK}'; ${show(CLAUDE_FILES.key)}`);
      const at = said.lastIndexOf(MARK);
      if (at < 0) throw new Error("the server's answer was not whole");
      return { spend: said.slice(0, at), key: said.slice(at + MARK.length).trim() };
    },
    // Only this user may read what is left there: one of the two files holds the key.
    write: (name, text) => void run(t, `umask 077; cat > '${dir}/${name}.tmp' && mv '${dir}/${name}.tmp' '${dir}/${name}'`, text),
  };
}

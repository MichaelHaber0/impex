// The index behind recall_past (ADR-0034): every past conversation and task on SQLite's full-text search, in memory. The first
// question builds it; from then on each question reads again only the files that changed since the last one. Building it anew for a
// question held all of IMPEX up for as long as 20 seconds on the server (E-1499), so the work also stops every few milliseconds to
// let everything else run.
import { hash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { hisPart } from "../../governor-recipients.ts";
import { marksOf } from "../../memory/talk.ts";
import { sincePrivate } from "../../models/private-data.ts";

/** After so long everything else gets its turn. */
const STEP_MS = 15;
/** A file written this recently may change once more without its time or size telling: it is read again at the next question. */
const SETTLED_MS = 2_000;

export interface PastHit { kind: "Michael" | "IMPEX" | "task"; at: string; private: number; marks: string; text: string }
export interface PastIndex {
  /** The best matches of an FTS5 query in what the files say now; among equals the newest first. `forgotten`: what he asked to be forgotten, by its marks (E-1687). */
  search(query: string, max: number, forgotten?: (marks: readonly string[]) => boolean): Promise<PastHit[]>;
}

/** One message or one task: the `n`th of `file`. */
interface Row { text: string; kind: PastHit["kind"]; file: string; n: number; at: string; private: boolean; marks: string }
/** What the index holds of one file or one line: the rows `first` to `last` (none when last < first), as it was when `sign` was taken. */
interface Part { sign: string; first: number; last: number }
type Message = { role: string; text?: string; request?: string; internal?: boolean; privateData?: boolean; at?: string; toolCalls?: Array<{ name: string }> };

function conversation(json: string, file: string, at: string): Row[] {
  const s = JSON.parse(json) as { messages?: Message[] };
  const rows: Row[] = [], kept = new Set(sincePrivate(s.messages ?? []));
  let marks = "";
  for (const [n, m] of (s.messages ?? []).entries()) {
    if (m.internal || !m.text?.trim() || (m.role !== "user" && m.role !== "assistant")) continue;
    const text = m.role === "user" ? hisPart({ ...m, text: m.text }) : m.text;
    if (m.role === "user") {
      const rest = s.messages!.slice(n + 1), next = rest.findIndex((x) => x.role === "user" && !x.internal);
      marks = marksOf(m.request?.trim() || m.text, m.at, rest.slice(0, next < 0 ? undefined : next).flatMap((x) => x.toolCalls?.map((c) => c.name) ?? [])).join(" ");
    }
    if (text.trim()) rows.push({ text: text.slice(0, 4_000), kind: m.role === "user" ? "Michael" : "IMPEX", file, n, at, private: kept.has(m), marks });
  }
  return rows;
}

function task(line: string, n: number): Row[] {
  const t = JSON.parse(line) as { objective?: string; status?: string; startedAt?: string; steps?: Array<{ tool: string }>; private?: boolean };
  if (!t.objective) return [];
  const text = `${hisPart({ text: t.objective })} [${t.status}; tools: ${[...new Set((t.steps ?? []).map((x) => x.tool))].join(", ")}]`;
  return [{ text, kind: "task", file: "", n, at: (t.startedAt ?? "").slice(0, 10), private: t.private === true, marks: marksOf(t.objective, undefined, (t.steps ?? []).map((x) => x.tool)).join(" ") }];
}

/** What cannot be read (a broken file or line) has no rows. */
function rowsOf(read: () => Row[]): Row[] {
  try { return read(); } catch { return []; }
}

/** Tells one state of a file from another, also when words gave way to others of the same length and the old time was put back. */
function stateOf(file: string): { sign: string; day: string } | undefined {
  try {
    const s = fs.statSync(file, { bigint: true });
    const settled = Date.now() - Math.max(Number(s.mtimeMs), Number(s.ctimeMs)) > SETTLED_MS;
    return { sign: settled ? `${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}` : "", day: s.mtime.toISOString().slice(0, 10) };
  } catch {
    return undefined; // not there, or gone since the folder was read
  }
}

function open(dataDir: string) {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE VIRTUAL TABLE p USING fts5(text, kind UNINDEXED, file UNINDEXED, n UNINDEXED, at UNINDEXED, private UNINDEXED, marks UNINDEXED)");
  db.exec("INSERT INTO p(p, rank) VALUES('automerge', 8)"); // it tidies up later and in smaller pieces, so no step takes long
  const insert = db.prepare("INSERT INTO p(rowid, text, kind, file, n, at, private, marks) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");
  // One row at a time: a DELETE of several makes FTS5 write its index out each time, 25 times slower.
  const remove = db.prepare("DELETE FROM p WHERE rowid = ?");
  const best = db.prepare("SELECT kind, at, private, marks, snippet(p, 0, '[', ']', '…', 28) AS text FROM p WHERE p MATCH ? ORDER BY bm25(p), at DESC, file, n LIMIT ?");
  const talks = new Map<string, Part>(), tasks: Part[] = [];
  let next = 1, tasksSign = "", since = 0;

  const breathe = async () => {
    if (performance.now() - since < STEP_MS) return;
    await new Promise((go) => setImmediate(go));
    since = performance.now();
  };
  const drop = async (p: Part | undefined) => {
    for (let id = p?.first ?? 1; id <= (p?.last ?? 0); id++) {
      remove.run(id);
      await breathe();
    }
  };
  const put = async (sign: string, rows: Row[]): Promise<Part> => {
    const first = next;
    for (const r of rows) {
      insert.run(next++, r.text, r.kind, r.file, r.n, r.at, Number(r.private), r.marks);
      await breathe();
    }
    return { sign, first, last: next - 1 };
  };

  async function lookAtTalks(): Promise<void> {
    const there = new Map<string, { sign: string; day: string }>();
    for (const dir of [path.join(dataDir, "sessions"), path.join(dataDir, "sessions", "archive")]) {
      let names: string[] = [];
      try { names = fs.readdirSync(dir).filter((f) => f.endsWith(".json")); } catch { /* none yet */ }
      for (const name of names) {
        const file = path.join(dir, name), state = stateOf(file);
        if (state) there.set(file, state);
        await breathe();
      }
    }
    // The old rows go before new ones come: FTS5 writes a piece of its index out each time the row numbers step back.
    for (const [file, part] of talks) {
      if (part.sign && part.sign === there.get(file)?.sign) continue;
      talks.delete(file);
      await drop(part);
    }
    const changed = [...there].filter(([file]) => !talks.has(file));
    for (let i = 0; i < changed.length; i += 16) {
      const some = changed.slice(i, i + 16);
      const read = await Promise.all(some.map(([file]) => fs.promises.readFile(file, "utf8").catch(() => undefined)));
      for (const [k, [file, { sign, day }]] of some.entries()) {
        const json = read[k];
        talks.set(file, await put(json === undefined ? "" : sign, rowsOf(() => conversation(json!, file, day))));
      }
    }
  }

  /** The history grows at its end, and words can be cleaned out of it anywhere (`npm run doctor -- --fix`): each line is compared. */
  async function lookAtTasks(): Promise<void> {
    const file = path.join(dataDir, "tasks.jsonl"), state = stateOf(file);
    if (state?.sign && state.sign === tasksSign) return;
    let n = 0, rest = "";
    const take = async (lines: string[]) => {
      const changed: Array<{ n: number; line: string; sign: string }> = [];
      for (const line of lines) {
        const sign = hash("sha1", line);
        if (tasks[n]?.sign !== sign) changed.push({ n, line, sign });
        n++;
      }
      for (const c of changed) await drop(tasks[c.n]);
      for (const c of changed) tasks[c.n] = await put(c.sign, c.line.trim() ? rowsOf(() => task(c.line, c.n)) : []);
    };
    tasksSign = state?.sign ?? "";
    if (state) try {
      for await (const chunk of fs.createReadStream(file, { encoding: "utf8", highWaterMark: 1 << 18 })) {
        const lines = (rest + chunk).split("\n");
        rest = lines.pop()!;
        await take(lines);
      }
      await take([rest]);
    } catch (e) {
      if (!(e as NodeJS.ErrnoException).syscall) throw e;
      tasksSign = ""; // it cannot be read right now: the next question tries again
    }
    for (const p of tasks.splice(n)) await drop(p);
  }

  return {
    async look() {
      since = performance.now();
      db.exec("BEGIN");
      await lookAtTalks();
      await lookAtTasks();
      db.exec("COMMIT");
    },
    best: (query: string, max: number) => best.all(query, max) as unknown as PastHit[],
    close: () => db.close(),
  };
}

export function createPastIndex(dataDir: string): PastIndex {
  let index = open(dataDir), last: Promise<unknown> = Promise.resolve();
  return {
    search(query, max, forgotten) {
      // One after the other, and each looks for itself, so it sees what was there when it was asked.
      const hits = last.then(async () => {
        await index.look();
        for (let most = forgotten ? max + 50 : max; ; most *= 4) {
          const rows = index.best(query, most), left = rows.filter((r) => !forgotten?.(r.marks.split(" "))).slice(0, max);
          if (left.length === max || rows.length < most) return left; // however many are forgotten, the others are found
        }
      });
      last = hits.catch(() => {
        index.close(); // it stopped halfway: the next question starts a new one
        index = open(dataDir);
      });
      return hits;
    },
  };
}

// Full access while it is open (ADR-0404): since when, until when and for which task, and how a job on his other computer proves that he
// has said the word. All of it in memory only, so a restart closes it.
import { randomBytes, type KeyObject } from "node:crypto";
import type { FullAccessTask } from "./gate.ts";
import { signed, signs } from "./word.ts";

const HOUR = 3_600_000;
/** So long the PC waits for the job after it was asked for a number. */
const NONCE_MS = 5 * 60_000;

/** When something began, and in which order: a clock may stand still or jump. */
interface Begun { at: number; n: number }

/** What a proof signs: this job and the number the PC gave out for it. */
const promise = (nonce: string, job: string) => `impex job ${nonce}\n${job}`;

/** `standing`: his no-guardrails setting (ADR-0478) opens every task of his, but not what only the word opens (`byWord`). */
export function createAccess(o: { now: () => number; letThrough: FullAccessTask["letThrough"]; standing?: () => boolean }) {
  let count = 0;
  /** Everything that began up to here is over. */
  let shut: Begun = { at: -Infinity, n: 0 };
  const begin = (): Begun => ({ at: o.now(), n: ++count });
  const over = (x: Begun) => x.n <= shut.n || x.at < shut.at;
  /** The last time he said it in each chat. */
  const said = new Map<string, Begun & { until: number }>();
  /** The jobs of his other computer that run here with full access. */
  const jobs = new Set<Begun>();
  const nonces = new Map<string, Begun>();
  /** The word's signing key, from the moment he says it until he closes full access. */
  let key: KeyObject | undefined;
  const openings = () => [...said.values()].filter((x) => !over(x));
  const running = () => [...jobs].filter((x) => !over(x));

  return {
    open(k: KeyObject, chat: string): void {
      said.delete(chat);
      said.set(chat, { ...begin(), until: o.now() + HOUR });
      if (said.size > 200) said.delete(said.keys().next().value!);
      key = k;
    },
    /** He has another word now; what is open stays open. */
    rekey(k: KeyObject): void { if (key) key = k; },
    until(): number | undefined {
      const last = Math.max(0, ...openings().map((x) => x.until));
      return last > o.now() ? last : undefined;
    },
    /** Ends all of it, or what began before a moment. False when there was nothing to end, not even for a task that still runs. */
    close(before?: number): boolean {
      const was = openings().length + running().length;
      shut = before === undefined ? { at: shut.at, n: count } : { at: Math.max(shut.at, before), n: shut.n };
      if (!openings().length) key = undefined;
      return openings().length + running().length < was;
    },
    /** For a task of his: open when it was open as the task began, or once he says it later in the same chat; to the end of the task or until he closes it. */
    forTask(chat?: string): FullAccessTask {
      const born = begin();
      const then = openings().filter((x) => x.until > born.at);
      const since = () => (chat === undefined ? openings() : [said.get(chat)]).some((x) => x && x.n > born.n && !over(x));
      const byWord = () => then.some((x) => !over(x)) || since();
      return { open: () => byWord() || o.standing?.() === true, byWord, letThrough: o.letThrough };
    },
    /** A job from his other computer has it here right now. */
    lent: () => running().length > 0,
    /** On the PC: a number for one job, so that no proof counts twice, on another day or after he has closed full access. */
    challenge(): string {
      const nonce = randomBytes(18).toString("base64url");
      nonces.set(nonce, begin());
      if (nonces.size > 50) nonces.delete(nonces.keys().next().value!);
      return nonce;
    },
    /** On the server: signs one job with the word he has said there. */
    proof(job: string, nonce: string | undefined): string | undefined {
      return key && nonce && /^[\w-]{24}$/.test(nonce) ? `${nonce}.${signed(key, promise(nonce, job))}` : undefined;
    },
    /** On the PC: full access for that job alone, when the word both computers know has signed it. Call `end` when it is over. */
    forJob(proof: unknown, job: string, hash: string | undefined): (FullAccessTask & { end(): void }) | undefined {
      const [, nonce = "", signature = ""] = /^([\w-]{24})\.([\w-]{86})$/.exec(String(proof)) ?? [];
      const asked = nonces.get(nonce);
      if (!hash || !asked || over(asked) || o.now() - asked.at > NONCE_MS || !signs(hash, promise(nonce, job), signature)) return undefined;
      nonces.delete(nonce);
      const mine = begin();
      jobs.add(mine);
      return { open: () => jobs.has(mine) && !over(mine), letThrough: o.letThrough, end: () => void jobs.delete(mine) };
    },
  };
}

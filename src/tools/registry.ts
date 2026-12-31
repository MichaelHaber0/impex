import { z } from "zod";
import type { ImagePart, ToolCall, ToolSpec } from "../models/types.ts";
import { NotAttempted, certainlyNotDone, classifyError, countsAgainstService, createBreaker, guidance, outcomeUnknown, retryable, serviceOf, type Breaker, type ErrorClass, type HeldService } from "./outcome.ts";
import { paidRefusal, type PaidService } from "../config/paid.ts";
import { MalformedOutput, checkToolOutput, manifestEntry, type ToolManifestEntry } from "./manifest.ts";
import { wholeStart } from "../shared/ink.ts";
import type { Exits } from "../shared/exit-codes.ts";
import { own, ownIn } from "../shared/owner.ts";

/** READ.md §7: read-only, reversible, consequential (sends, deletes, payments). */
export type Risk = "read_only" | "reversible" | "consequential";

export interface ToolContext {
  signal: AbortSignal;
  now: () => number;
  fetch: typeof globalThis.fetch;
  /** The conversation the call belongs to (ADR-0095: background processes are kept per conversation). */
  sessionId?: string;
  /** The conversation the person is in: the same, except for a request that runs beside another one in a conversation of its own (E-1525). */
  talk?: string;
  /** The task has read outside text before this call (E-131: what a contact gets then is marked as from outside). */
  tainted?: boolean;
  /** False: whoever started this task gave no way to put a question to Michael, so nobody would answer one (E-1407). */
  canAsk?: boolean;
  /** The chat this task runs in asks him itself; his next message there is the answer (E-1410). */
  ask?: AskHim;
  /** An email address the model read off a picture, or out of words that only sound like one: nobody has confirmed it yet (E-1487). */
  isGuess?(address: string): boolean;
  /** A phone number that stands neither in his words nor in anything the task read (E-1205). */
  isGuessedNumber?(number: string): boolean;
  /** What Michael himself wrote in this task. Work that a tool hands on after outside text (a later run, a helper, the other machine) is held to these words, never to its own text (ADR-0377). */
  said?: string;
  /** The same for as long as he has not said anything new: what a tool asked him in this turn cannot be answered in it (ADR-0437). */
  turn?: string;
  /** What this conversation read with its tools and still holds: a file, a transcript, a mail (`from`: the file it came out of). */
  read?(): readonly { text: string; from?: string }[];
  /** Addresses this task may open without a question; a helper it starts gets the same ones. */
  knownUrls?: ReadonlySet<string>;
}

/** What he answered: his words, and the pictures he sent with them. */
export interface HisAnswer { text: string; images?: ImagePart[] }
/** Puts a question to Michael where he is; undefined when no answer came. It fails when the question could not be sent. */
export type AskHim = (q: { question: string; kind: "text" | "done" }, signal: AbortSignal) => Promise<HisAnswer | undefined>;

export interface Tool<I = unknown> {
  name: string;
  description: string;
  risk: Risk;
  /** Repeating an attempted side effect may duplicate it if its response was lost. */
  noReplay?: boolean;
  /**
   * Repeating a call does no harm (it makes one more file, nothing is sent or changed elsewhere), so a lost answer leaves
   * no outcome to be unsure about: the failure is a plain temporary one and a later success settles it (E-388).
   */
  repeatSafe?: boolean;
  /** The tool tries again (or elsewhere) by itself, so the registry adds no tries of its own: one refused search made 9 requests (E-95). */
  ownRetries?: boolean;
  /** Runs programs on this machine itself (a local MCP server's tools): "where work runs" governs it (ADR-0097). */
  runsOnHost?: boolean;
  /** Longest a call may take before it is abandoned as hung (ADR-0094). Default DEFAULT_TOOL_TIMEOUT_MS; 0: no limit. */
  timeoutMs?: number;
  /**
   * The service this tool bills per use (E-85). Such a call runs only when the registry's `paid` check allows the
   * service (Michael named it in IMPEX_PAID_SERVICES; a budget does not); a registry without that check refuses it.
   * Checked before guards, grants, approvals and autonomy, so none of them can open it.
   */
  paid?: PaidService;
  /**
   * The service one call goes to, for the circuit breaker (ADR-0094). Default: the MCP server for `server__tool`, else
   * the tool. A tool that reaches many independent services (fetch_url: any web site) names the one for this input.
   */
  serviceFor?(input: I): string;
  /**
   * Other tools that can do the same job (ADR-0210). When this tool is down or its credentials are refused, the failure
   * names those that are registered, so the model may use one that fits what Michael asked. The runtime never runs one
   * itself: a fallback is a new call that goes through the governor like any other. Not for an action that may have run.
   */
  alternatives?: readonly string[];
  /** Tools in a group are not sent to the model until it asks for the group with load_tools (ADR-0019). */
  group?: string;
  input: z.ZodType<I>;
  /** JSON Schema to show the model instead of one derived from `input` (e.g. an MCP server's own schema). */
  jsonSchema?: Record<string, unknown>;
  /** What a model with a small window is told instead of the first sentence, when that is not enough to use the tool (ADR-0384). */
  brief?: { description: string; jsonSchema: Record<string, unknown> };
  /** Raise the risk for particular inputs (e.g. a memory write that is a standing instruction). */
  riskFor?(input: I): Risk;
  /**
   * A reason to ask Michael before this call whatever the autonomy level and grants (ADR-0086): e.g. a reminder or
   * goal he did not ask for. Undefined: the usual rules decide.
   */
  mustAsk?(input: I): string | undefined;
  /** With full access open (ADR-0404) his request is the yes `mustAsk` wants, while the task has read no outside text. */
  fullAccessIsYes?: boolean;
  /** This call changes what keeps his spending under his limits: full access changes nothing about its question (ADR-0404). */
  guardsMoney?(input: I): boolean;
  /** This call changes IMPEX's own program (ADR-0404): `guard`, a file that holds IMPEX to his rules and limits, or any other file of it. */
  ownPart?(input: I): { guard: string } | { program: string } | undefined;
  /**
   * Michael's recorded, revocable written consent covers this whole tool for a task he started himself (ADR-0181: his PC
   * from his phone): it runs without a question while the task has read no outside text, at every autonomy level. After
   * outside text the usual rules apply. It never lowers `risk`; the tool answers false when the consent is switched off.
   */
  preAuthorized?(): boolean;
  /**
   * The question this call puts to Michael and waits for (a pop-up), or undefined when it does not ask him to answer or
   * decide (he must act himself, e.g. sign in). A question about work his message already asks for is the model's
   * hesitation: the agent loop sends it back to the model once instead of asking him (E-80, `src/brain/hesitation.ts`).
   */
  asksMichael?(input: I): string | undefined;
  /**
   * Every effect of this tool stays inside a sandboxed workspace (ADR-0093): files in one tenant's workspace and runs
   * without network or host access. A contained reversible call is allowed at every autonomy level, tainted or not,
   * because nothing outside the workspace changes; consequential inputs (riskFor) still ask. Reading a public page with a
   * GET is not an effect (E-853, `bizops_competitors`): such a tool sets `untrustedOutput` and `askWhenTainted`, which is
   * checked before this rule, so an address that could carry something out still asks.
   */
  contained?: boolean;
  /**
   * The call saves a draft in Michael's own mailbox and sends nothing to anyone (E-97, E-1010): on the auto level it does not
   * ask even after outside text, because the effect is a note he reads before anything leaves. It carries no file and no
   * address a person receives; recipients must still be traceable (E-256), and `ask` keeps asking.
   */
  draftOnly?: boolean;
  /**
   * This call only makes a NEW document (text, table, chart) inside IMPEX's own workspace (E-97, E-1284): nothing is replaced,
   * nothing is run and nothing leaves the computer, so on the auto level it is not a question after outside text was read.
   */
  newOwnDocument?(input: I): boolean;
  /**
   * For a reversible tool that sends a few words to one fixed, harmless service and otherwise stays in IMPEX's own workspace
   * (E-1298): asked on the auto level after outside text was read. Undefined: what leaves holds nothing the outside text could
   * have put there, so the call runs. A reason: it is refused with that reason, which says what would pass; nobody is asked,
   * because the tool can always be used with harmless words instead. Whose words are his: `requestWords` (brain/initiative.ts).
   */
  carriesOutsideText?(input: I): string | undefined;
  /**
   * The text of this call comes back in a later conversation or run as something IMPEX knows (a note, a list, a reminder, a
   * goal). An email address in it must be traceable now (E-907, ADR-0280): later nobody can tell that a model made it up.
   */
  keepsText?: boolean;
  /** An address under a recipient key that is only a guess (`ToolContext.isGuess`) is kept with a mark, so saving it is no question (E-1487). */
  marksGuesses?: boolean;
  /** Output may contain text written by third parties (web pages, MCP servers): taints the task. */
  untrustedOutput?: boolean;
  /**
   * Output is Michael's private business data (mail, contacts, customer records, business figures): from then on the
   * task's model requests go only to providers whose terms rule out training and human review (S-02).
   */
  privateOutput?: boolean;
  /** The same for one result: true when it shows something of his own (his webmail or his bank in the browser, E-93). */
  privateResult?(text: string): boolean;
  /** Narrows `privateOutput` by input: false when the result of this call shows no more than the call said itself, his own sending address and a message id (E-1463). */
  privateFor?(input: I): boolean;
  /** Narrows `untrustedOutput` by what came back: true when this result shows only trusted text (pages on sites Michael trusts, ADR-0030). */
  trustedResult?(text: string): boolean;
  /** What it says when it fails is IMPEX's own text as well, so `trustedResult` judges that too: a plan sent back to be put right is nobody else's. */
  ownErrors?: true;
  /** Narrows `untrustedOutput` by input: false when this particular call reads only trusted text (IMPEX's own source, ADR-0029). */
  untrustedFor?(input: I): boolean;
  /** A worked example of the input (JSON text), shown only after a call with invalid input, never in the always-sent spec (E-1031). */
  inputExample?: string;
  /** Once the task is tainted, ask before running with this input (e.g. a URL that carries data out).
   *  `knownUrls`: URLs from Michael's message or from search-engine results, which cannot carry data the model composed.
   *  `shownLinks`: links of pages read in this task, as listed; for readers without cookies or sign-in only (E-1469). */
  askWhenTainted?(input: I, ctx: { knownUrls: ReadonlySet<string>; shownLinks?: ReadonlySet<string> }): boolean;
  /**
   * The tool operates the controls of a UI (browser clicks, key presses). Once the task has read untrusted text, a call is
   * still the user's own request when it carries nothing but what he said and names no sending or destroying control he did
   * not mention (ADR-0087). `descriptive`: keys that name a control the model picked from the page (checked for risky
   * words, not for provenance). `trustedHosts`: sites whose addresses may be opened without being in his words.
   */
  interaction?: {
    descriptive: readonly string[];
    trustedHosts?: readonly string[];
    /**
     * The names the UI itself gives the controls this call would press (from the newest snapshot), checked like `descriptive`; `""` for one
     * without a name. Undefined: nobody can tell what it would press, and after untrusted text it is not run on auto and full (E-1754).
     * `all`: also what his own words in a field make harmless, for the question he gets.
     */
    labelsOf?(input: I, all?: boolean): readonly string[] | undefined;
    /** Does this field (its key in small letters) hold something the page or IMPEX offers, an option or a workspace, not text for the page? */
    offers?(input: I, key: string): boolean;
    /** The tool that looks at the page again and gives today's refs (default browser_snapshot). */
    look?: string;
  };
  /** The call as the model wrote it, with what stands for something written out ("me" is his address, E-2319), so that it is judged, asked about, run and recorded as what it is. */
  spelledOut?(input: Readonly<Record<string, unknown>>): Record<string, unknown> | undefined;
  /** For the question he gets before this runs: what a value of the input means to him, by its key ("b_7f2" is the gym's bill). */
  inHisWords?(input: I): Readonly<Record<string, string>>;
  /** The URLs in this tool's output come from a search engine, not from page content. */
  vouchesForUrls?: boolean;
  /** This tool reads a page and names in `links` what IMPEX listed from its markup. Without it `links` counts for nothing (E-1469). */
  listsLinks?: boolean;
  /**
   * The output is written by a model (a sub-agent's report, another assistant's answer), not read from a mailbox, page or
   * record: an email address in it proves nothing, so it never makes a recipient known to the task (E-256, ADR-0280).
   */
  modelWrittenOutput?: boolean;
  run(input: I, ctx: ToolContext): Promise<string | ToolOutput>;
  /**
   * Whether this call, cut off by a restart, happened (ADR-0301): looked up where its effect would show (the SENT folder),
   * reading only. "not_done" lets the task do it again, so answer it only when that is certain. Without this, or when it
   * cannot tell, the action is never repeated and Michael is told. `retryInMs`: ask again then, it may be clear by that time.
   */
  settle?(input: I, ctx: ToolContext): Promise<Settled>;
}

/** Whether what this call returns is private business data (S-02): the tool's mark, narrowed by the input; in doubt it is. */
export function resultIsPrivate(tool: Tool | undefined, input: unknown): boolean {
  if (tool?.privateOutput !== true) return false;
  try {
    return tool.privateFor?.(input) !== false;
  } catch {
    return true;
  }
}

export type Settled = "done" | "not_done" | { unknown: true; retryInMs?: number };

/** Structured tool output. `urls`: links the tool vouches for (search-engine result URLs), never scraped from text. */
export interface ToolOutput {
  text: string;
  urls?: string[];
  /** Links of the page this result shows, as they are listed in it. The page chose them, so they are never `urls` (E-1469). */
  links?: string[];
  source?: { url: string; retrievedAt: string; publishedAt?: string; lastModified?: string; ageSeconds?: number };
  artifact?: { name: string; path: string };
  /** The tool's own words for the person (how to add the file, what to paste), put under the answer as they stand unless it has them; a later card of the same name replaces it (ADR-0384). */
  card?: { name: string; text: string };
  /** All of them, when one call made several files. */
  artifacts?: { name: string; path: string }[];
  /** Pictures for the model to look at (a screenshot). Dropped, with a note, for models that cannot see. */
  images?: ImagePart[];
  /** The tool ran but what it was asked to do did not happen (a command's non-zero exit, failing checks, a PC that
   *  stopped early). The text still goes to the model; the step is recorded as failed, not as a success (audit P1). */
  failed?: boolean;
  /** How the programs of a command line with a test run in it ended, asked of the shell (E-1643). */
  exits?: Exits;
  /** What the tool states for the task's record (`StepRecord.record`): the record keeps only the start of `text`, and what a judge of
   *  the finished task must know may stand further down (E-1414). The tool's own words, never a page's or a file's, one fact a line; cut after MAX_RECORD_CHARS. */
  record?: string;
  /**
   * The finished reply, written by the tool's own code from what it looked up. When the runtime made this call itself because
   * the message asks for exactly this (`firstCall`), the reply is these words and no model is asked (ADR-0378).
   */
  answer?: string;
  /** The text shows lines of a file written after outside text was read, though the call itself names no such place (E-1518): taints the task. */
  outside?: boolean;
  /** Whether this very result shows private data, for a tool marked `privateOutput` that knows (E-1477). Left out: `resultIsPrivate`. */
  private?: boolean;
  /** The answer is only likely. A model is asked for a better one first, with this same tool; without one these words are the reply. */
  unsure?: boolean;
}

export interface ToolResult {
  text: string;
  isError: boolean;
  /** Why a call failed, decided by code from the error (ADR-0094). */
  errorClass?: ErrorClass;
  /** An action that may or may not have happened: its answer was lost, or it was cut off while it ran. */
  unknown?: boolean;
  /** The call was refused for its input before it acted: its schema failed, or the tool threw `NotAttempted` (E-96). */
  rejected?: boolean;
  urls?: string[];
  links?: string[];
  source?: ToolOutput["source"];
  artifact?: ToolOutput["artifact"];
  card?: ToolOutput["card"];
  artifacts?: ToolOutput["artifacts"];
  images?: ImagePart[];
  exits?: Exits;
  record?: string;
  answer?: string;
  outside?: boolean;
  private?: boolean;
  unsure?: boolean;
  /** A rehearsal wrote this call down instead of making it (ADR-0438): progress there, though nothing was done. */
  planned?: boolean;
}

export interface ToolGroup {
  name: string;
  description: string;
  tools: string[];
}

export interface ToolRegistry {
  specs(): ToolSpec[];
  /** The tools sent to the model: ungrouped ones plus the groups loaded so far. */
  specsFor(active: ReadonlySet<string>): ToolSpec[];
  /** Groups that load on demand. */
  groups(): ToolGroup[];
  groupOf(name: string): string | undefined;
  describeGroup(group: string, description: string): void;
  get(name: string): Tool | undefined;
  /** Every tool described by one record: schemas, permission, cost, timeout, retry, side effects, idempotency, availability (ADR-0210). */
  manifest(): ToolManifestEntry[];
  /** The services left alone for now because they kept failing (E-469). */
  leftAlone(): HeldService[];
  /** Check the call's input without running it (used before asking for approval); a paid call that may not bill fails it (E-85). */
  validate(call: ToolCall): { ok: true; input: unknown } | { ok: false; error: string };
  execute(call: ToolCall, ctx: ToolContext): Promise<ToolResult>;
  /** Register more tools later (e.g. from MCP servers connected after startup). */
  add(tools: Tool<any>[]): void;
  /** Take tools away again (a connection that was removed). Unknown names are ignored. */
  remove(names: string[]): void;
  /** What no caller may do on this computer; a sub-agent's registry must carry it too (ADR-0097). */
  readonly guard?: ToolGuard;
  /** Which per-use paid services may bill (E-85); a sub-agent's registry carries it too. Absent: none may. */
  readonly paid?: PaidCheck;
}

export type PaidCheck = (service: PaidService) => boolean;

/** The limits a sub-agent's registry must carry from its parent's: the computer's guard and the paid check. */
export function inheritedLimits(parent: ToolRegistry): { guard?: ToolGuard; paid?: PaidCheck } {
  return { ...(parent.guard ? { guard: parent.guard } : {}), ...(parent.paid ? { paid: parent.paid } : {}) };
}

export type ToolGuard = (name: string, input: unknown, risk: Risk) => string | undefined;

const MAX_OUTPUT_CHARS = 20_000;
const MAX_RECORD_CHARS = 8_000;
/** A backstop against a call that never returns (a hung page, a stuck server): a quarter of an hour. */
export const DEFAULT_TOOL_TIMEOUT_MS = 15 * 60_000;
/** A read-only call that failed with a temporary error is made again this many times, after these pauses. */
export const READ_RETRIES = [250, 750];

/** A call's own time limit: the tool's, or the default, or longer when its input asks for a longer run (timeout_s). */
function timeoutFor(tool: Tool, input: unknown): number {
  if (tool.timeoutMs !== undefined) return tool.timeoutMs;
  const asked = isPlainObject(input) && typeof input.timeout_s === "number" && Number.isFinite(input.timeout_s) ? input.timeout_s * 1000 + 60_000 : 0;
  return Math.max(DEFAULT_TOOL_TIMEOUT_MS, asked);
}

class ToolTimeout extends Error {}
/** Runs a call inside something else: the record of what it changes (E-2232). */
type Around = (tool: string, run: () => Promise<string | ToolOutput>) => Promise<string | ToolOutput>;

/**
 * Runs one call with its time limit. On timeout the call's signal is aborted, so a well-behaved tool stops too. A call
 * also ends when its task is stopped (Stop, a shutdown, a goal's watchdog), even if the tool ignores its signal: the
 * task must not hang on it (ADR-0104). What the tool was doing may still finish; an action's outcome is then unknown.
 */
async function runWithin(tool: Tool, data: unknown, ctx: ToolContext, around: Around = (_t, run) => run()): Promise<string | ToolOutput> {
  const ms = timeoutFor(tool, data);
  const stop = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  let onAbort: (() => void) | undefined;
  const cutShort = new Promise<never>((_, reject) => {
    if (ms) {
      timer = setTimeout(() => {
        // Settle as a timeout first: aborting makes a well-behaved tool reject at once with its own "aborted".
        setImmediate(() => stop.abort());
        reject(new ToolTimeout(`timed out after ${ms >= 60_000 ? `${Math.round(ms / 60_000)} min` : `${Math.round(ms / 1000)} s`} without an answer`));
      }, ms);
      timer.unref(); // a time limit alone never keeps the process alive
    }
    // A tool that honours its signal rejects first, with its own words; this only ends one that does not.
    onAbort = () => setImmediate(() => reject(new Error("stopped: the task was stopped while this call was running")));
    if (ctx.signal.aborted) onAbort();
    else ctx.signal.addEventListener("abort", onAbort, { once: true });
  });
  void cutShort.catch(() => {});
  try {
    const work = around(tool.name, () => tool.run(data, { ...ctx, signal: AbortSignal.any([ctx.signal, stop.signal]) }));
    void work.catch(() => {}); // a tool that rejects after its timeout is not an unhandled rejection
    return await Promise.race([work, cutShort]);
  } finally {
    clearTimeout(timer);
    if (onAbort) ctx.signal.removeEventListener("abort", onAbort);
  }
}

const pause = (ms: number, signal: AbortSignal) => new Promise<void>((resolve) => {
  if (signal.aborted) return resolve();
  const stop = () => { clearTimeout(t); resolve(); };
  const t = setTimeout(() => { signal.removeEventListener("abort", stop); resolve(); }, ms);
  signal.addEventListener("abort", stop, { once: true });
});

/** The words of anything a tool threw, never throwing itself: an Error's message, a string, an object's `message`
 *  (a service client's plain error object), else its JSON. `String(e)` read "[object Object]" for the plain objects and
 *  threw for a null-prototype one, which failed the whole task (E-401). */
export function describeThrown(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === "string") return e;
  try {
    if (e && typeof e === "object") {
      const m = (e as { message?: unknown }).message;
      if (typeof m === "string" && m.trim()) return m;
      const json = JSON.stringify(e);
      if (json && json !== "{}") return json;
      return "the tool threw an object with no message";
    }
    if (e === undefined || e === null) return "the tool threw nothing (no error text)";
    return String(e);
  } catch {
    return "the tool threw a value that cannot be printed";
  }
}

function truncate(text: string): string {
  if (text.length <= MAX_OUTPUT_CHARS) return text;
  // A tool that cut its own text says how much there is in its last line; that line stays ("36 more characters" of a 50 MB file, GitHub 249).
  const own = /\n\[truncated: [^\]\n]{1,120}\]$/.exec(text.slice(-140))?.[0], keep = own ? MAX_OUTPUT_CHARS - own.length : MAX_OUTPUT_CHARS;
  return `${wholeStart(text, keep)}${own ?? `\n[truncated: ${text.length - keep} more characters]`}`;
}
/** Every line of a record is read by itself: half a line would say something else. */
const wholeLines = (record: string): string => (record.length <= MAX_RECORD_CHARS ? record : record.slice(0, Math.max(0, record.lastIndexOf("\n", MAX_RECORD_CHARS)) || MAX_RECORD_CHARS));

/** A `pattern` longer than this is validation, not guidance: zod's date-time regex alone is about 290 characters in every model call. */
const MAX_SPEC_PATTERN = 100;

function jsonSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _ignored, ...rest } = z.toJSONSchema(schema) as Record<string, unknown>;
  return forTheModel(rest) as Record<string, unknown>;
}

/**
 * The spec the model reads leaves out long regexes (the input is checked by zod when the call arrives, E-419); `format` stays.
 * A field with a default is not listed as required: zod describes the parsed value, where it always is (E-1429).
 */
function forTheModel(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(forTheModel);
  if (!node || typeof node !== "object") return node;
  const out: Record<string, unknown> = {};
  const fields = (node as { properties?: unknown }).properties;
  for (const [k, v] of Object.entries(node)) {
    if (k === "pattern" && typeof v === "string" && v.length > MAX_SPEC_PATTERN) continue;
    if (k === "required" && Array.isArray(v) && isPlainObject(fields)) {
      const needed = v.filter((f) => !(isPlainObject(fields[f]) && Object.hasOwn(fields[f], "default")));
      if (needed.length) out[k] = needed;
      continue;
    }
    out[k] = forTheModel(v);
  }
  return out;
}

export const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Names models invent for tools that exist under another name. Only names that are registered are suggested. */
const ALIASES: Record<string, string[]> = {
  shell: ["server_shell", "shell"], run_command: ["server_shell", "shell"], bash: ["server_shell", "shell"], exec: ["server_shell", "shell"], terminal: ["server_shell", "shell"],
  read: ["read_code", "read_file"], read_file: ["read_code", "read_file"], open_file: ["read_code", "read_file"],
  search: ["web_search", "code_search"], google: ["web_search"], grep: ["code_search"],
  self_check: ["self_check"], self_info: ["self_status", "self_info"], powershell: ["shell", "run_command", "server_shell"],
};

/**
 * Tools that need the Windows desktop, so they exist only on Michael's PC (ADR-0018). Called anywhere else, the
 * answer says so and what to do instead: pc_do while the PC is on, or what this computer can do itself.
 */
const DESKTOP_ONLY: Record<string, string> = {
  open_app: "For a web page, fetch_url reads it here.",
  list_windows: "",
  focus_window: "",
  keyboard: "",
  mouse: "",
  screenshot: "For a web page, fetch_url reads it here.",
  screen_read: "For a web page, fetch_url reads it here.",
  screen_act: "",
  clipboard: "To give Michael text to copy, put it in your reply.",
  speak: "To be heard here, reply in words: a voice note is sent when Michael spoke to you.",
  spotify: "",
};

export function levenshtein(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length]!;
}

/** Up to three registered names close to one the model made up: aliases, then substrings, then small typos. */
export function suggest(name: string, known: string[], max = 3): string[] {
  const n = name.toLowerCase();
  const out: string[] = [];
  const push = (x: string) => {
    if (x !== name && known.includes(x) && !out.includes(x)) out.push(x);
  };
  for (const a of Object.hasOwn(ALIASES, n) ? ALIASES[n]! : []) push(a); // not "constructor" from the prototype
  if (n.length >= 3) for (const k of known) if (k.includes(n) || n.includes(k)) push(k);
  const close = known.map((k) => ({ k, d: levenshtein(n, k) })).filter((x) => x.d <= Math.min(3, Math.floor(n.length / 2))).sort((x, y) => x.d - y.d);
  for (const { k } of close) push(k);
  return out.slice(0, max);
}

/**
 * null for a field that may be left out says "nothing" (models trained on strict schemas send every field, the unused ones
 * as null): read as left out, for every tool, as it changes nothing about what the call does (E-1429). Only where the schema
 * refused it: a null the tool has a use for never gets here, and without its null a needed field is still reported missing.
 */
function withoutNulls(input: Record<string, unknown>, issues: z.core.$ZodIssue[]): Record<string, unknown> | undefined {
  const out = structuredClone(input);
  let changed = false;
  for (const i of issues) {
    let holder: unknown = out;
    for (const k of i.code === "unrecognized_keys" ? i.path : i.path.slice(0, -1)) holder = isPlainObject(holder) || Array.isArray(holder) ? (holder as Record<string, unknown>)[k as string] : undefined;
    if (!isPlainObject(holder)) continue; // a list keeps its places
    for (const k of i.code === "unrecognized_keys" ? i.keys : [String(i.path.at(-1))]) {
      if (holder[k] !== null) continue;
      delete holder[k];
      changed = true;
    }
  }
  return changed ? out : undefined;
}

const SAFE = Number.MAX_SAFE_INTEGER;

/** One round of repair for a read-only tool: read a list, record, number or yes/no that came as text, clamp numbers to their bounds, drop keys the schema does not know. */
function repair(input: Record<string, unknown>, issues: z.core.$ZodIssue[], notes: string[]): Record<string, unknown> | undefined {
  const out = structuredClone(input);
  let changed = false;
  // The record or list that holds the value at `p` (a list inside a list of records too, E-1031).
  const parentOf = (p: PropertyKey[]): Record<string, unknown> | undefined => {
    let o: unknown = out;
    for (const k of p) o = isPlainObject(o) || Array.isArray(o) ? (o as Record<string, unknown>)[k as string] : undefined;
    return isPlainObject(o) || Array.isArray(o) ? (o as Record<string, unknown>) : undefined;
  };
  for (const i of issues) {
    if (i.code === "invalid_type" && (i.expected === "array" || i.expected === "object") && i.path.length) {
      // A list or object sent as JSON text (E-1031): only when the text parses to the shape the schema asks for.
      const o = parentOf(i.path.slice(0, -1));
      const key = i.path.at(-1) as string;
      const text = o?.[key];
      if (!o || typeof text !== "string" || text.length > 200_000) continue;
      let v: unknown;
      try { v = JSON.parse(text); } catch { continue; }
      if (i.expected === "array" ? !Array.isArray(v) : !isPlainObject(v)) continue;
      o[key] = v;
      notes.push(`${i.path.join(".")} was text, read it as a ${i.expected === "array" ? "list" : "record"}`);
      changed = true;
    } else if (i.code === "invalid_type" && (i.expected === "number" || i.expected === "boolean") && i.path.length) {
      // "8000" where a number belongs, "true" where a yes or no does (E-1996): only what can be read in one way.
      const o = parentOf(i.path.slice(0, -1));
      const key = i.path.at(-1) as string;
      const text = typeof o?.[key] === "string" ? (o[key] as string).trim() : "";
      const v = i.expected === "number" ? (/^-?\d{1,15}(\.\d{1,15})?$/.test(text) ? Number(text) : undefined) : /^true$/i.test(text) ? true : /^false$/i.test(text) ? false : undefined;
      if (!o || v === undefined) continue;
      o[key] = v;
      notes.push(`${i.path.join(".")} was text, read it as ${i.expected === "number" ? "a number" : v}`);
      changed = true;
    } else if (i.code === "unrecognized_keys") {
      const o = parentOf(i.path);
      if (!o) continue;
      for (const k of i.keys) delete o[k];
      notes.push(`ignored unknown keys: ${i.keys.join(", ")}`);
      changed = true;
    } else if ((i.code === "too_big" || i.code === "too_small") && i.origin === "number" && i.inclusive !== false && i.path.length) {
      const o = parentOf(i.path.slice(0, -1));
      const key = i.path.at(-1) as string;
      const bound = Number(i.code === "too_big" ? i.maximum : i.minimum);
      if (!o || typeof o[key] !== "number" || !Number.isFinite(bound)) continue;
      notes.push(`${i.path.join(".")} ${o[key]} was out of range, used ${bound}`);
      o[key] = bound;
      changed = true;
    }
  }
  return changed ? out : undefined;
}

/** "command (string, required), timeout_s (integer 1-1800)": what the next try should look like. */
function describeInput(schema: Record<string, unknown>): string {
  const props = schema.properties;
  if (!isPlainObject(props)) return "";
  const required = new Set(Array.isArray(schema.required) ? (schema.required as string[]) : []);
  return Object.entries(props).map(([k, v]) => {
    const p = isPlainObject(v) ? v : {};
    const type = Array.isArray(p.enum) ? `one of ${p.enum.slice(0, 8).map((x) => JSON.stringify(x)).join("|")}` : typeof p.type === "string" ? p.type : Array.isArray(p.type) ? p.type.join("|") : "any";
    const min = typeof p.minimum === "number" && Math.abs(p.minimum) < SAFE ? p.minimum : undefined;
    const max = typeof p.maximum === "number" && Math.abs(p.maximum) < SAFE ? p.maximum : undefined;
    const range = min !== undefined || max !== undefined ? ` ${min ?? ""}-${max ?? ""}` : "";
    return `${k} (${type}${range}${required.has(k) ? ", required" : ""})`;
  }).join(", ");
}

// Tools are stored type-erased; each validates its own input with its zod schema before running.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
/** Michael's lifecycle hooks (ADR-0095, src/hooks/hooks.ts): a before hook may block a call, never allow one. */
export interface ToolHooks {
  before(tool: string, input: unknown, risk: Risk, sessionId?: string): Promise<string | undefined>;
  after(tool: string, input: unknown, result: { ok: boolean; output: string }, sessionId?: string): void;
}

export function createToolRegistry(tools: Tool<any>[], o: { breaker?: Breaker; guard?: (name: string, input: unknown, risk: Risk) => string | undefined; hooks?: ToolHooks; paid?: PaidCheck; conceal?: (text: string) => string; around?: Around; stuck?: (m: { tool: string; sessionId?: string | undefined; message: string; errorClass?: ErrorClass | undefined }) => string | undefined } = {}): ToolRegistry {
  /** What no tool may show a model, in an answer or in an error (ADR-0408). */
  const shown = o.conceal ?? ((text: string) => text);
  const map = new Map<string, Tool>();
  /** A code-written line for a call that failed again (ADR-0511); whoever gives it never breaks a call. */
  const stuckLine = (tool: string, sessionId: string | undefined, message: string, errorClass?: ErrorClass): string => {
    try { const line = o.stuck?.({ tool, sessionId, message, errorClass }); return line ? `\n${line}` : ""; } catch { return ""; }
  };
  const breaker = o.breaker ?? createBreaker();
  let specs: ToolSpec[] = [];
  function add(more: Tool<any>[]): void {
    const names = new Set<string>();
    for (const t of more) {
      if (map.has(t.name) || names.has(t.name)) throw new Error(`Duplicate tool: ${t.name}`);
      names.add(t.name);
    }
    for (const t of more) map.set(t.name, t as Tool);
    rebuild();
  }
  function rebuild(): void {
    // `own`: the owner's name in IMPEX's own descriptions (E-301); a connected server's tools (their own schema) are left as they came.
    specs = [...map.values()].map((t) => {
      const short: ToolSpec | undefined = t.brief && { name: t.name, description: own(t.brief.description), inputSchema: ownIn(t.brief.jsonSchema), brief: () => short! };
      return { ...(t.jsonSchema ? { name: t.name, description: t.description, inputSchema: t.jsonSchema }
        : { name: t.name, description: own(t.description), inputSchema: ownIn(jsonSchema(t.input)) }), ...(short ? { brief: () => short } : {}) };
    });
  }
  add(tools);

  function unknownTool(name: string): string {
    const groupNote = (n: string) => {
      const g = map.get(n)?.group;
      return g ? ` (in the ${g} group: call load_tools with group "${g}" first if it is not in your tool list)` : "";
    };
    const pc = map.has("pc_do") ? " Tools that exist only on the Windows PC run through pc_do." : "";
    if (Object.hasOwn(DESKTOP_ONLY, name)) {
      const via = map.has("pc_do") ? ` To do it on the PC, call pc_do with the whole job in words (it works only while the PC is on).` : "";
      const alt = DESKTOP_ONLY[name]!.includes("fetch_url") && !map.has("fetch_url") ? "" : DESKTOP_ONLY[name]!;
      return `Unknown tool: ${name}. ${name} needs the Windows desktop, so it exists only on Michael's PC, not on this computer.${via}${alt ? ` ${alt}` : ""}`;
    }
    const names = suggest(name, [...map.keys()]);
    if (!names.length) return `Unknown tool: ${name}. Use only tools from your tool list.${pc}`;
    return `Unknown tool: ${name}. Did you mean: ${names.map((n) => n + groupNote(n)).join(", ")}? Use only tools from your tool list.${pc}`;
  }

  function parse(call: ToolCall): { ok: true; tool: Tool; data: unknown; note?: string } | { ok: false; error: string } {
    const tool = map.get(call.name);
    if (!tool) return { ok: false, error: unknownTool(call.name) };
    let input = call.input;
    // Weaker models often send the arguments as a JSON string instead of an object.
    if (typeof input === "string") {
      try {
        const v: unknown = JSON.parse(input);
        if (isPlainObject(v)) input = v;
      } catch { /* left as is: the schema error below says what is wrong */ }
    }
    let parsed = tool.input.safeParse(input);
    if (!parsed.success && isPlainObject(input)) {
      const bare = withoutNulls(input, parsed.error.issues);
      if (bare) parsed = tool.input.safeParse(input = bare);
    }
    const notes: string[] = [];
    // Repair near misses only where it cannot change what an action does: never strip or bend
    // the input of a tool that sends, deletes or writes (dropping email_send.bcc would change the email).
    for (let round = 0; !parsed.success && tool.risk === "read_only" && isPlainObject(input) && round < 3; round++) {
      const fixed = repair(input, parsed.error.issues, notes);
      if (!fixed) break;
      input = fixed;
      parsed = tool.input.safeParse(input);
    }
    if (parsed.success) return { ok: true, tool, data: parsed.data, ...(notes.length ? { note: `(${notes.join("; ")})` } : {}) };
    const issues = parsed.error.issues.map((i) => `${i.path.join(".") || "(input)"}: ${i.message}`).join("; ");
    const accepted = describeInput(tool.jsonSchema ?? jsonSchema(tool.input));
    return { ok: false, error: `Invalid input for ${tool.name}: ${issues}${accepted ? `. Accepted: ${accepted}` : ""}${tool.inputExample ? `. Example: ${tool.inputExample}` : ""}` };
  }

  const descriptions = new Map<string, string>();
  return {
    specs: () => specs,
    specsFor: (active) => specs.filter((s) => {
      const g = map.get(s.name)?.group;
      return !g || active.has(g);
    }),
    groups() {
      const out = new Map<string, ToolGroup>();
      for (const t of map.values()) {
        if (!t.group) continue;
        const g = out.get(t.group) ?? { name: t.group, description: descriptions.get(t.group) ?? "", tools: [] };
        g.tools.push(t.name);
        out.set(t.group, g);
      }
      return [...out.values()];
    },
    ...(o.guard ? { guard: o.guard } : {}),
    ...(o.paid ? { paid: o.paid } : {}),
    groupOf: (name) => map.get(name)?.group,
    describeGroup: (group, description) => void descriptions.set(group, description),
    add,
    remove(names) {
      for (const n of names) map.delete(n);
      rebuild();
    },
    get: (name) => map.get(name),
    manifest() {
      const registered = new Set(map.keys());
      return [...map.values()].map((t) => manifestEntry(t, {
        inputSchema: t.jsonSchema ?? jsonSchema(t.input),
        readRetries: READ_RETRIES.length,
        defaultTimeoutMs: DEFAULT_TOOL_TIMEOUT_MS,
        held: breaker.holding(serviceOf(t.name)),
        paidRefusal: billable(t) ? undefined : `refused at $0: ${t.paid} is not named in IMPEX_PAID_SERVICES`,
        registered,
      }));
    },
    leftAlone: () => breaker.snapshot(),
    validate(call) {
      const p = parse(call);
      if (!p.ok) return { ok: false, error: p.error };
      // A call that cannot run is never put to Michael for approval: a paid service at $0 is one (E-85).
      return billable(p.tool) ? { ok: true, input: p.data } : { ok: false, error: paidRefusal(p.tool.name, p.tool.paid!) };
    },
    async execute(call, ctx) {
      if (!o.hooks) return executeCall(call, ctx);
      const p = parse(call);
      if (p.ok) {
        let risk: Risk = p.tool.risk;
        try { if (p.tool.riskFor) risk = p.tool.riskFor(p.data); } catch { risk = "consequential"; }
        const blocked = await o.hooks.before(p.tool.name, p.data, risk, ctx.sessionId);
        if (blocked) return { text: blocked, isError: true, errorClass: "invalid" };
      }
      const result = await executeCall(call, ctx);
      if (p.ok) {
        try { o.hooks.after(p.tool.name, p.data, { ok: !result.isError, output: result.text }, ctx.sessionId); } catch { /* a hook never breaks a call */ }
      }
      return result;
    },
  };

  /** The registered tools that can do this tool's job, for a failure message (E-522); empty when it declares none. */
  function alternativesNote(tool: Tool): string {
    const names = (tool.alternatives ?? []).filter((n) => n !== tool.name && map.has(n));
    return names.length ? `\nOther tools that can do this job: ${names.join(", ")}. Use one only if it fits what Michael asked.` : "";
  }

  /** False for a tool that bills per use while its service may not (fail closed: no check given, none may). */
  function billable(tool: Tool): boolean {
    if (!tool.paid) return true;
    try { return o.paid?.(tool.paid) === true; } catch { return false; }
  }

  async function executeCall(call: ToolCall, ctx: ToolContext): Promise<ToolResult> {
    {
      const p = parse(call);
      if (!p.ok) return { text: p.error, isError: true, errorClass: "invalid", rejected: true };
      const { tool, data } = p;
      // A paid service at a $0 budget is refused before any guard, breaker or the tool itself; a hook may only block (E-85).
      if (!billable(tool)) return { text: paidRefusal(tool.name, tool.paid!), isError: true, errorClass: "invalid" };
      const noted = (text: string) => (p.note ? `${text}\n${p.note}` : text);
      let risk: Risk = tool.risk;
      try { if (tool.riskFor) risk = tool.riskFor(data); } catch { risk = "consequential"; }
      // What no caller may do on this computer, whoever approved it.
      const refused = o.guard?.(tool.name, data, risk);
      if (refused) return { text: refused, isError: true, errorClass: "invalid" };
      let service = serviceOf(tool.name);
      try { if (tool.serviceFor) service = `${tool.name}:${tool.serviceFor(data)}`; } catch { /* the tool's own key */ }
      const held = breaker.open(service);
      if (held) return { text: `${held}${alternativesNote(tool)}`, isError: true, errorClass: "transient" };
      // Only a read-only call is made again by the runtime; an action is never repeated blindly (ADR-0094).
      for (let attempt = 0; ; attempt++) {
        try {
          // A result that is not the output shape is a failure, not a success: what the tool did is not known (E-520).
          const out = checkToolOutput(tool.name, await runWithin(tool, data, ctx, o.around));
          breaker.succeeded(service);
          return { text: noted(truncate(shown(out.text))) + (out.failed === true ? stuckLine(tool.name, ctx.sessionId, out.text.slice(-600)) : ""), isError: out.failed === true, ...(out.urls ? { urls: out.urls } : {}), ...(out.links ? { links: out.links } : {}), ...(out.source ? { source: out.source } : {}), ...(out.artifact ? { artifact: out.artifact } : {}), ...(out.artifacts ? { artifacts: out.artifacts } : {}), ...(out.card ? { card: { name: out.card.name, text: shown(out.card.text) } } : {}), ...(out.images?.length ? { images: out.images as ImagePart[] } : {}), ...(out.answer && out.failed !== true ? { answer: shown(out.answer), ...(out.unsure ? { unsure: true } : {}) } : {}), ...(out.record ? { record: wholeLines(shown(out.record)) } : {}), ...(out.outside ? { outside: true } : {}), ...(out.private === undefined ? {} : { private: out.private }), ...(out.exits ? { exits: out.exits } : {}) };
        } catch (e) {
          const full = shown(describeThrown(e));
          // The service's own words, cut at the same cap as an answer: an error page must not spend a free model's minute (E-402).
          // Classified on the whole text (a marker late in a long page still counts), shown capped.
          const message = full.length > MAX_OUTPUT_CHARS ? truncate(full) : full;
          // Garbage from an action that may have run is an unknown outcome; from a read it is only a failed read.
          const errorClass = e instanceof ToolTimeout ? "ambiguous" : e instanceof NotAttempted ? "invalid" : e instanceof MalformedOutput ? (risk === "read_only" ? "permanent" : "ambiguous") : classifyError(full);
          if (ctx.signal.aborted) {
            breaker.abandoned(service);
            return { text: `Tool ${tool.name} failed: ${message}`, isError: true, errorClass, ...(risk !== "read_only" ? { unknown: true } : {}) };
          }
          // A service-level failure counts against the service; an answer about this input (bad input, a missing
          // host, a refusal) shows the service is up.
          if (countsAgainstService(errorClass, message)) breaker.failed(service, message);
          else breaker.succeeded(service);
          const again = !tool.ownRetries && risk === "read_only" && retryable(errorClass) && !(e instanceof ToolTimeout) && attempt < READ_RETRIES.length && !breaker.holding(service);
          if (again) {
            await pause(READ_RETRIES[attempt]!, ctx.signal);
            continue;
          }
          const unknown = !tool.repeatSafe && outcomeUnknown(errorClass, risk);
          const tried = attempt > 0 ? ` (tried ${attempt + 1} times)` : "";
          const advice = guidance(errorClass, tool.repeatSafe ? "read_only" : risk);
          const others = (countsAgainstService(errorClass, message) || errorClass === "auth") && (risk === "read_only" || tool.repeatSafe || certainlyNotDone(errorClass)) ? alternativesNote(tool) : "";
          const head = e instanceof MalformedOutput ? message : `Tool ${tool.name} failed${tried}: ${message}`;
          const more = stuckLine(tool.name, ctx.sessionId, message, errorClass);
          return { text: `${head}${advice ? `\n${advice}` : ""}${others}${more}`, isError: true, errorClass, ...(unknown ? { unknown: true } : {}), ...(e instanceof NotAttempted ? { rejected: true } : {}) };
        }
      }
    }
  }
}

// Computer use or cloud (ADR-0097): the tools that tell the model where a job should run, from measured specs and
// Michael's setting, and that hand a whole job from his computer to the cloud server (the mirror of pc_do).
import { spawn } from "node:child_process";
import { z } from "zod";
import { holdPrivate, taskHoldsPrivate } from "../models/private-data.ts";
import type { Tool } from "../tools/registry.ts";
import type { Goal } from "../goals/store.ts";
import { describeGoal, type CloudGoals } from "../goals/tools.ts";
import { keptPrivate, showsKept } from "../models/private-data.ts";
import { handedOver, marksFrom } from "./handover.ts";
import { describeMachine, parseMachine, type Machine, type Place } from "./machine.ts";
import { allowedPlaces, measured, recommendation, route, WORK_KIND_HELP, WORK_KINDS, type ExecutionMode, type Seen } from "./placement.ts";

export const EXECUTION_GROUP = "machines";
export const EXECUTION_DESCRIPTION = "where work runs: Michael's computer (computer use) or the cloud server, their specs and which suits a job";

/** Runs one command of src/cli/cloud.ts on the server over SSH, with stdin, and returns its stdout. */
export type CloudRunner = (command: "machine" | "task" | "goal", stdin: string, o: { signal?: AbortSignal; timeoutMs: number }) => Promise<string>;

export function sshCloudRunner(t: { host: string; keyFile: string; remoteDir: string }): CloudRunner {
  const root = t.remoteDir.replace(/\/+$/, "").replace(/\/data$/, "") || "/home/ubuntu/impex";
  if (!/^[\w./~-]+$/.test(root)) throw new Error("IMPEX_SYNC_DIR has characters a remote path should not have.");
  return (command, stdin, o) => new Promise((resolve, reject) => {
    if (o.signal?.aborted) return reject(new Error("stopped before it was sent"));
    // "--" ends ssh's options, so a host value can never be read as one.
    const child = spawn("ssh", ["-i", t.keyFile, "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "--", t.host, `cd '${root}' && node src/cli/cloud.ts ${command}`], { windowsHide: true });
    let out = "", err = "";
    const stop = () => child.kill();
    const timer = setTimeout(() => { stop(); const e = new Error("timed out"); e.name = "TimeoutError"; reject(e); }, o.timeoutMs);
    o.signal?.addEventListener("abort", stop, { once: true });
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => { clearTimeout(timer); reject(e); });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (out.trim()) resolve(out);
      else if (/Cannot find module .*cloud\.ts/.test(err)) reject(new Error("the server runs an older IMPEX without the cloud link (src/cli/cloud.ts is not there yet)"));
      else reject(new Error((err.trim().split("\n").filter((l) => l.trim() && !/^\s+at /.test(l)).slice(-2).join(" ") || `ssh exit ${code}`).slice(0, 300)));
    });
    child.stdin.end(stdin);
  });
}

export interface MachinesOptions {
  here: () => Machine;
  /** Measures the other machine (the server over SSH, or the PC over the bridge); undefined when there is no link. */
  probeOther?: () => Promise<Seen>;
  now?: () => number;
  ttlMs?: number;
}

/** Both machines as measured now: this one fresh, the other one cached for a while (asking it costs a round trip). */
export class Machines {
  private other?: { seen: Seen; at: number };
  private readonly o: MachinesOptions;
  constructor(o: MachinesOptions) { this.o = o; }
  /** Which machine this IMPEX is. */
  place(): Place { return this.o.here().place; }
  /** This machine's specs. */
  here(): Machine { return this.o.here(); }
  async seen(fresh = false): Promise<Partial<Record<Place, Seen>>> {
    const here = this.o.here();
    const otherPlace: Place = here.place === "computer" ? "cloud" : "computer";
    const now = (this.o.now ?? Date.now)();
    if (!this.o.probeOther) return { [here.place]: here, [otherPlace]: { error: here.place === "computer" ? "no cloud server is linked (IMPEX_SYNC_HOST and IMPEX_SYNC_KEY)" : "no computer is linked (IMPEX_PC_TOKEN)" } };
    // A failed check is retried sooner than a good one is refreshed.
    const ttl = this.other && measured(this.other.seen) ? (this.o.ttlMs ?? 10 * 60_000) : 60_000;
    if (fresh || !this.other || now - this.other.at > ttl) {
      let seen: Seen;
      try { seen = await this.o.probeOther(); } catch (e) { seen = { error: (e instanceof Error ? e.message : String(e)).slice(0, 200) }; }
      // A machine that calls itself the same kind as this one is misconfigured (the server tells itself by IMPEX_PUBLIC_URL):
      // trusting it would send work to the wrong machine.
      if (measured(seen) && seen.place !== otherPlace) {
        seen = { error: `it reports itself as ${seen.place === "computer" ? "a computer" : "the cloud server"}, like this one (check IMPEX_PUBLIC_URL in the server's .env)` };
      }
      this.other = { seen, at: now };
    }
    return { [here.place]: here, [otherPlace]: this.other.seen };
  }
}

/** The cloud server's background goals through a CloudRunner (ADR-0100): start_goal's `where: "cloud"` and list_goals. */
export function cloudGoals(run: CloudRunner, mode: () => ExecutionMode): CloudGoals {
  const ask = async (input: unknown) => {
    const line = (await run("goal", JSON.stringify(input), { timeoutMs: 60_000 })).trim().split("\n").pop() ?? "";
    let data: { ok?: boolean; text?: string; error?: string; goals?: Goal[] };
    try { data = JSON.parse(line); } catch { throw new Error("the server did not answer (it may run an older IMPEX without goals over the cloud link)"); }
    if (!data.ok) throw new Error(data.error ?? "no reason given");
    return data;
  };
  return {
    mode,
    // The server's script passes a goal's text on, not every mark beside it (ADR-0377); the newest of his words, to stay within the route's 10,000 characters.
    add: async ({ outside, said, ...g }) => {
      const kept = keptPrivate(g.title, g.objective);
      return String((await ask({ op: "add", ...g, ...kept, ...(outside ? { objective: handedOver(g.objective, { ...kept, outside, said: said?.slice(-3_500) }) } : {}) })).text ?? "Started.");
    },
    list: async () => {
      const goals = (await ask({ op: "list" })).goals ?? [];
      showsKept(...goals);
      return goals.length ? goals.map((g) => describeGoal(g)).join("\n") : "No goals.";
    },
  };
}

/** The other machine's specs, read through a CloudRunner (from the PC). */
export const probeCloud = (run: CloudRunner) => async (): Promise<Seen> => parseMachine(await run("machine", "", { timeoutMs: 30_000 }));

/** The PC's specs, read through the bridge (from the server). */
export const probePc = (o: { token: string; port: number; fetch?: typeof globalThis.fetch }) => async (): Promise<Seen> => {
  const f = o.fetch ?? globalThis.fetch;
  let res: Response;
  try {
    res = await f(`http://127.0.0.1:${o.port}/v1/machine`, { headers: { authorization: `Bearer ${o.token}` }, signal: AbortSignal.timeout(15_000) });
  } catch {
    return { error: "the computer is not reachable (off, asleep or offline)" };
  }
  if (!res.ok) return { error: `the computer answered HTTP ${res.status} (it may run an older IMPEX without this check)` };
  return parseMachine(await res.text());
};

const MODE_WORDS: Record<ExecutionMode, string> = {
  both: "both (IMPEX picks the better machine for each job)",
  computer: "computer use only (no job is handed to the other machine; reminders and schedules keep their usual home, the cloud server when it is linked, so they fire while the computer is off)",
  cloud: "cloud only (nothing runs on the computer's desktop, command line, browser or local tool servers)",
};

/** The full report Michael asked for: both machines, which is better for what, his setting and the honest limits. */
export function executionReport(mode: ExecutionMode, here: Place, seen: Partial<Record<Place, Seen>>): string {
  const lines = [`Where work runs: ${MODE_WORDS[mode]}. Michael changes this in Settings ("Where work runs"); you cannot.`, "", "Measured:"];
  for (const p of ["computer", "cloud"] as const) {
    const s = seen[p];
    lines.push(measured(s) ? `- ${describeMachine(s)}${p === here ? " (this IMPEX)" : ""}` : `- ${p === "computer" ? "Your computer" : "The cloud server"}: could not be checked (${s?.error ?? "not linked"}).`);
  }
  lines.push("", "Better for each kind of work:", ...recommendation(here, seen));
  const ruled = mode === "both" ? [] : WORK_KINDS.map((k) => ({ k, r: route(k, mode, here, seen) })).filter(({ r }) => r.betterElsewhere || !r.place);
  if (ruled.length) {
    lines.push("", "Because of the setting:");
    for (const { k, r } of ruled) lines.push(`- ${k}: ${r.place ? `runs on ${r.place === "computer" ? "your computer" : "the cloud server"}, although ${r.betterElsewhere} would be better` : "cannot run at all with this setting"}.`);
  }
  return lines.join("\n");
}

export function executionTools(o: {
  machines: Machines;
  mode: () => ExecutionMode;
  /** Present on the computer when a cloud server is linked: hands it a whole job. */
  cloud?: CloudRunner;
}): Tool<any>[] {
  const plan: Tool<{ work?: (typeof WORK_KINDS)[number] | undefined; recheck?: boolean | undefined }> = {
    name: "execution_plan",
    group: EXECUTION_GROUP,
    description:
      "Where a job should run: Michael's computer (computer use: desktop, apps, his signed-in Chrome, files, commands) or the always-on cloud server, from both machines' measured specs and Michael's setting. " +
      "Without `work` it reports both machines, which is better for what, the setting and the limits (for \"which is better\", \"what are your specs\"). " +
      "With `work` it names the machine and the tool to use: here = this IMPEX's own tools, cloud_do = hand the whole job to the server, pc_do = hand it to the computer.",
    risk: "read_only",
    input: z.object({
      work: z.enum(WORK_KINDS).optional().describe(Object.entries(WORK_KIND_HELP).map(([k, v]) => `${k}: ${v}`).join("; ")),
      recheck: z.boolean().optional().describe("Measure the other machine again now instead of using the last few minutes' result."),
    }).strict(),
    async run(i) {
      const seen = await o.machines.seen(i.recheck === true);
      const thisOne = o.machines.place();
      if (!i.work) return executionReport(o.mode(), thisOne, seen);
      const r = route(i.work, o.mode(), thisOne, seen);
      const use = r.how === "here" ? "Use your own tools here." : r.how ? `Hand the whole job over with ${r.how}.` : "Tell Michael it cannot run now and why.";
      return { text: `${r.reason}${r.betterElsewhere ? ` (${r.betterElsewhere} would be better; only Michael can change the setting.)` : ""}\n${use}`, failed: !r.place };
    },
  };
  const tools: Tool<any>[] = [plan];
  if (o.cloud) {
    const run = o.cloud;
    const allowed = () => allowedPlaces(o.mode()).includes("cloud");
    tools.push({
      name: "cloud_do",
      group: EXECUTION_GROUP,
      timeoutMs: 22 * 60_000,
      noReplay: true,
      // The server's answer is model text, often written from web pages, email or connectors.
      untrustedOutput: true,
      description:
        "Hand a whole job to IMPEX on the always-on cloud server (execution_plan has its measured specs): for work that must keep running or happen while this computer is off, or when Michael chose cloud only. " +
        "The server has no desktop and may have no browser; it cannot use this computer's apps, screen, files or sign-ins. Write the job as a complete request. It runs there as a handed-over job, not as Michael's own message. Its answer is its own report, not proof.",
      risk: "consequential",
      input: z.object({ task: z.string().min(3).max(4000).describe("The whole job for the server, written as a complete request.") }).strict(),
      async run(i: { task: string }, ctx) {
        if (!allowed()) throw new Error("Michael chose computer use only, so nothing is sent to the cloud server.");
        let out: string;
        try {
          out = await run("task", JSON.stringify({ task: handedOver(i.task, { private: taskHoldsPrivate(), ...marksFrom(ctx) }) }), { signal: ctx.signal, timeoutMs: 21 * 60_000 });
        } catch (e) {
          if (ctx.signal.aborted) throw new Error("Stopped while waiting for the cloud server. The outcome is UNKNOWN: the server may still be doing it. Check before doing anything again.");
          if (e instanceof Error && e.name === "TimeoutError") throw new Error("The cloud server took longer than 21 minutes. The outcome is UNKNOWN: it may have done some or all of it. Check before doing anything again.");
          throw new Error(`The cloud server could not take the job, so nothing was done there: ${e instanceof Error ? e.message : String(e)}`);
        }
        const line = out.trim().split("\n").pop() ?? "";
        let data: { ok?: boolean; timeout?: boolean; error?: string; reply?: { text?: string; status?: string; stopReason?: string; private?: boolean; steps?: Array<{ ok: boolean }> } };
        try { data = JSON.parse(line); } catch { throw new Error("The cloud server did not answer with a result (it may run an older IMPEX without cloud_do). Nothing is known to have been done."); }
        if (!data.ok) {
          if (data.timeout) throw new Error("The cloud server's IMPEX took longer than 20 minutes. The outcome is UNKNOWN: check before doing anything again.");
          throw new Error(`The cloud server refused or failed before doing it: ${data.error ?? "no reason given"}`);
        }
        if (data.reply?.private) holdPrivate(); // the server read his mail or customers for it: its report is private here too
        const steps = data.reply?.steps ?? [];
        const failedSteps = steps.filter((s) => !s.ok).length;
        const count = steps.length ? ` (${steps.length} step${steps.length === 1 ? "" : "s"}${failedSteps ? `, ${failedSteps} failed` : ""})` : "";
        const status = data.reply?.status ?? "done";
        const finished = status === "done" && data.reply?.stopReason !== "limit";
        const head = finished ? `The cloud server's IMPEX finished${count}. Its report:` : `The cloud server's IMPEX stopped before finishing (${status === "done" ? "it hit a limit" : status})${count}. Its report:`;
        return { text: `${head}\n${data.reply?.text ?? "(no reply)"}`, failed: !finished };
      },
    } as Tool<any>);
  }
  return tools;
}

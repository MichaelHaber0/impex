import { createHash } from "node:crypto";
import { z } from "zod";
import { ModelError } from "../models/errors.ts";
import { redact } from "../shared/logger.ts";
import type { Tool } from "../tools/registry.ts";
import { engineeringSecrets } from "./secrets.ts";
import type { EngineeringStore } from "./store.ts";
import type { EngineeringFiles, EngineeringJob, EngineeringMilestone, EngineeringModel, EngineeringPlan } from "./types.ts";
import { checkWorkspace, workspaceTools } from "./workspace.ts";

const MAX_REPAIRS = 4;
const MAX_PLAN_REVISIONS = 3;
const LEASE_MS = 30_000;
const text = z.string().trim().min(1).max(2_000).transform((value) => redact(value, engineeringSecrets()).slice(0, 400));
const notes = (count: number) => z.array(text).max(count);
const id = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,35}$/);
const interpretation = z.object({ requirements: notes(10).min(1), assumptions: notes(6), risks: notes(6), complex: z.boolean() });
const research = z.object({ findings: z.array(z.object({ path: z.string().max(250), finding: text })).min(1).max(8) });
const planOutput = z.object({
  approach: text,
  alternatives: notes(5),
  decisions: notes(6),
  milestones: z.array(z.object({ id, title: text, dependsOn: z.array(id).max(10), checks: z.array(id).min(1).max(12) })).min(1).max(10),
});
const critique = z.object({ approved: z.boolean(), feedback: notes(6) }).refine((result) => result.approved === (result.feedback.length === 0));
const changes = z.object({ summary: text, replan: text.optional() });
const review = z.object({ approved: z.boolean(), findings: notes(6) }).refine((result) => result.approved === (result.findings.length === 0));
const delivery = z.object({ summary: text, limitations: notes(6) });

class StageError extends Error {}

function resultOf<T>(schema: z.ZodType<T>, output: unknown): T {
  const result = schema.safeParse(output);
  if (!result.success) {
    const fields = result.error.issues.slice(0, 5).map((issue) => `${issue.path.join(".") || "result"} (${issue.code})`);
    throw new StageError(`Invalid stage result fields: ${fields.join(", ")}.`);
  }
  return result.data;
}

export function engineeringSnapshotId(files: EngineeringFiles): string {
  const entries = Object.keys(files).sort().map((path) => [path, files[path]]);
  return createHash("sha256").update(JSON.stringify(entries)).digest("hex");
}

function changedPaths(before: EngineeringFiles, after: EngineeringFiles): string[] {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((path) => before[path] !== after[path]).sort();
}

function diffPreview(before: string, after: string): string {
  const oldLines = before.split("\n");
  const newLines = after.split("\n");
  let start = 0;
  while (start < Math.min(oldLines.length, newLines.length) && oldLines[start] === newLines[start]) start++;
  let end = 0;
  while (end < Math.min(oldLines.length, newLines.length) - start &&
      oldLines[oldLines.length - 1 - end] === newLines[newLines.length - 1 - end]) end++;
  return [
    `Changed region begins at line ${start + 1}.`,
    ...oldLines.slice(start, Math.min(start + 12, oldLines.length - end)).map((line) => `- ${line.slice(0, 180)}`),
    ...newLines.slice(start, Math.min(start + 12, newLines.length - end)).map((line) => `+ ${line.slice(0, 180)}`),
  ].join("\n");
}

function validatePlan(plan: EngineeringPlan, job: EngineeringJob): void {
  const availableChecks = new Set(job.checks.map((check) => check.id));
  const usedChecks = new Set<string>();
  const seen = new Set<string>();
  for (const milestone of plan.milestones) {
    if (seen.has(milestone.id) || milestone.dependsOn.some((dependency) => !seen.has(dependency))) {
      throw new StageError("A milestone ID was duplicated or a dependency did not appear earlier in the plan.");
    }
    for (const check of milestone.checks) {
      if (!availableChecks.has(check)) throw new StageError("A milestone used a check outside the submitted manifest.");
      usedChecks.add(check);
    }
    seen.add(milestone.id);
  }
  if (usedChecks.size !== availableChecks.size) throw new StageError("The plan must cover every submitted check.");
  if (job.complex && plan.alternatives.length === 0) throw new StageError("A complex plan must consider at least one alternative.");
}

function activeMilestone(job: EngineeringJob): EngineeringMilestone | undefined {
  return job.plan?.milestones.find((milestone) => milestone.id === job.currentMilestone);
}

function advanceMilestone(job: EngineeringJob): void {
  if (!job.plan) throw new StageError("The milestone plan is missing.");
  const pending = job.plan.milestones.filter((milestone) => !job.completedMilestones.includes(milestone.id));
  const next = pending.find((milestone) => milestone.dependsOn.every((id) => job.completedMilestones.includes(id)));
  if (pending.length && !next) throw new StageError("No milestone has satisfied dependencies.");
  job.currentMilestone = next?.id;
  job.stage = next ? "execute" : "verify";
}

function revisePlan(job: EngineeringJob, feedback: string[]): void {
  job.planFeedback = feedback;
  if (job.planRevisions >= MAX_PLAN_REVISIONS) {
    fail(job, "The plan revision limit was reached.");
    return;
  }
  job.planRevisions++;
  job.completedMilestones = [];
  job.currentMilestone = undefined;
  job.stage = "plan";
}

function repair(job: EngineeringJob, problems: string[]): void {
  job.findings = problems;
  if (job.repairs >= MAX_REPAIRS) {
    fail(job, "Verification still failed after the repair limit.");
    return;
  }
  job.repairs++;
  job.stage = "repair";
}

function fail(job: EngineeringJob, message: string): void {
  job.status = "failed";
  job.error = message;
}

function modelContext(job: EngineeringJob, lessons: NonNullable<EngineeringJob["lesson"]>[]) {
  const snippet = (items: string[], limit = 180) => items.map((item) => item.slice(0, limit));
  const context: Record<string, unknown> = {
    references: job.references,
    complex: job.complex,
    authorizedChecks: job.checks,
    milestone: activeMilestone(job),
    modifiedFiles: job.modifiedFiles.slice(0, 12),
    completedMilestones: job.completedMilestones,
    latestChecks: job.checksRun.at(-1),
    findings: snippet(job.findings),
    retryReason: job.error,
  };
  const compactPlan = job.plan && {
    approach: job.plan.approach.slice(0, 180),
    alternatives: snippet(job.plan.alternatives),
    decisions: snippet(job.plan.decisions),
    milestones: job.plan.milestones.map((milestone) => ({ ...milestone, title: milestone.title.slice(0, 120) })),
  };
  const contextDetails = {
    planFeedback: snippet(job.planFeedback),
    plan: compactPlan,
    requirements: snippet(job.requirements),
    risks: snippet(job.risks),
    research: job.stage === "plan" ? job.research.map(({ path, finding }) => ({ path, finding: finding.slice(0, 180) })) : undefined,
    assumptions: snippet(job.assumptions),
    progress: snippet(job.notes.slice(-3)),
    priorProjectLessons: lessons,
  };
  for (const [key, value] of Object.entries(contextDetails)) {
    if (value === undefined) continue;
    context[key] = value;
    if (JSON.stringify({ objective: job.objective, context }).length > 30_000) delete context[key];
  }
  return context;
}

interface EngineOptions {
  store: EngineeringStore;
  model: EngineeringModel;
  now?: () => number;
  check?: typeof checkWorkspace;
  leaseMs?: number;
}

/** Work on one fenced stage. A model's edits are local until the stage's checkpoint commits. */
export async function runEngineeringStage(options: EngineOptions, signal: AbortSignal, id?: string): Promise<boolean> {
  if (signal.aborted) return false;
  const { store, model, check = checkWorkspace, now = Date.now, leaseMs = LEASE_MS } = options;
  const claim = store.claim(leaseMs, id);
  if (!claim) return false;
  const { token } = claim;
  const job = claim.job;
  const leaseLost = new AbortController();
  const heartbeat = setInterval(() => {
    try {
      if (!store.renew(job.id, token, leaseMs)) leaseLost.abort();
    } catch {
      leaseLost.abort();
    }
  }, Math.max(1, Math.floor(leaseMs / 3)));
  const stageSignal = AbortSignal.any([signal, leaseLost.signal, AbortSignal.timeout(Math.max(1, job.deadlineAt - now()))]);
  try {
    if (job.deadlineAt <= now() || job.attempts > job.maxAttempts) {
      fail(job, job.deadlineAt <= now() ? "The job deadline elapsed." : "The stage attempt limit was reached.");
      store.checkpoint(job.id, token, job);
      return true;
    }
    const workingFiles: EngineeringFiles = Object.assign(Object.create(null), job.files);
    const charge = (usage?: Parameters<EngineeringStore["charge"]>[2]) => {
      if (!usage) stageSignal.throwIfAborted();
      const charged = store.charge(job.id, token, usage);
      if (!charged) throw new StageError("The model call, token, or cost budget was exhausted or the lease ended.");
      if (charged.inputTokens + charged.outputTokens > job.maxTokens || charged.costUsd > job.maxCostUsd) {
        throw new StageError("The last provider response exceeded the token or cost budget.");
      }
      stageSignal.throwIfAborted();
    };
    const inspected = new Set<string>();
    const protectedPaths = new Set([...job.references, ...job.checks.filter((item) => item.kind === "node").map((item) => item.path)]);
    const invoke = async () => {
      const tools = workspaceTools(workingFiles, job.stage === "execute" || job.stage === "repair");
      const scoped: Tool<any>[] = tools.map((tool) => {
        if (tool.name === "workspace_write" || tool.name === "workspace_delete") return {
          ...tool,
          async run(input: { path: string }, context) {
            if (protectedPaths.has(input.path)) throw new Error("This is an owner-supplied check or research reference.");
            return tool.run(input, context);
          },
        };
        if (job.stage === "research" && tool.name === "workspace_read") return {
          ...tool,
          async run(input: { path: string }, context) {
            const result = await tool.run(input, context);
            if (Object.hasOwn(workingFiles, input.path)) inspected.add(input.path);
            return result;
          },
        };
        return tool;
      });
      if (job.stage === "review") scoped.push({
        name: "workspace_diff",
        description: "Read a bounded preview of the original and current changed lines in a file from modifiedFiles. Use workspace_read for the rest.",
        risk: "read_only",
        untrustedOutput: true,
        input: z.object({ path: z.string().max(250) }),
        async run({ path }) {
          if (!job.originals || !job.modifiedFiles.includes(path)) throw new Error("This path has no pending changes.");
          inspected.add(path);
          return diffPreview(job.originals[path] ?? "", workingFiles[path] ?? "");
        },
      });
      stageSignal.throwIfAborted();
      let rejectAborted: () => void = () => {};
      const aborted = new Promise<never>((_, reject) => {
        rejectAborted = () => reject(stageSignal.reason);
        stageSignal.addEventListener("abort", rejectAborted, { once: true });
      });
      try {
        return await Promise.race([aborted, model({
          stage: job.stage,
          objective: job.objective,
          context: modelContext(job, job.stage === "plan" && job.projectKey ? store.lessons(job.projectKey, job.id) : []),
          freeOnly: job.maxCostUsd === 0,
          tools: scoped,
          signal: stageSignal,
          charge,
        })]);
      } finally {
        stageSignal.removeEventListener("abort", rejectAborted);
      }
    };
    try {
      switch (job.stage) {
        case "understand": {
          const parsed = resultOf(interpretation, await invoke());
          job.requirements = parsed.requirements;
          job.assumptions = parsed.assumptions;
          job.risks = parsed.risks;
          job.complex ||= parsed.complex;
          job.stage = job.references.length ? "research" : "plan";
          break;
        }
        case "research": {
          const { findings } = resultOf(research, await invoke());
          if (findings.some((finding) => !job.references.includes(finding.path) || !inspected.has(finding.path))) {
            throw new StageError("Research must inspect each cited source from the submitted references.");
          }
          job.research = findings;
          job.stage = "plan";
          break;
        }
        case "plan": {
          const plan = resultOf(planOutput, await invoke());
          validatePlan(plan, job);
          job.plan = plan;
          if (job.complex) job.stage = "critique";
          else advanceMilestone(job);
          break;
        }
        case "critique": {
          const result = resultOf(critique, await invoke());
          if (result.approved) advanceMilestone(job);
          else revisePlan(job, result.feedback);
          break;
        }
        case "execute":
        case "repair": {
          const result = resultOf(changes, await invoke());
          const changed = changedPaths(job.files, workingFiles);
          if (changed.some((path) => protectedPaths.has(path))) {
            throw new StageError("A model tried to change an owner-supplied check or reference.");
          }
          const originals = Object.assign(Object.create(null), job.originals) as NonNullable<EngineeringJob["originals"]>;
          for (const path of changed) {
            if (!Object.hasOwn(originals, path)) originals[path] = job.files[path] ?? null;
            if ((workingFiles[path] ?? null) === originals[path]) delete originals[path];
          }
          job.files = workingFiles;
          job.originals = originals;
          job.modifiedFiles = Object.keys(originals).sort();
          job.notes.push(result.summary);
          if (result.replan) revisePlan(job, [result.replan]);
          else job.stage = "test";
          break;
        }
        case "test":
        case "verify": {
          const milestone = job.stage === "test" ? activeMilestone(job) : undefined;
          const required = job.checks.filter((check) => !milestone || milestone.checks.includes(check.id));
          const results = [];
          for (const item of required) {
            stageSignal.throwIfAborted();
            results.push(await check(workingFiles, item, stageSignal));
          }
          job.checksRun.push({ stage: job.stage, milestone: milestone?.id, at: now(), results });
          const failures = results.filter((result) => !result.passed);
          const unavailable = failures.find((result) => result.unavailable);
          if (unavailable) {
            job.status = "blocked";
            job.error = `${unavailable.id}: ${unavailable.detail}`;
          } else if (failures.length) repair(job, failures.map((result) => `${result.id}: ${result.detail}`));
          else if (job.stage === "verify") {
            if (!job.plan || job.completedMilestones.length !== job.plan.milestones.length) throw new StageError("Milestone evidence is incomplete.");
            job.verifiedSnapshot = engineeringSnapshotId(workingFiles);
            job.stage = "learn";
          } else if (job.complex) job.stage = "review";
          else {
            if (milestone) job.completedMilestones.push(milestone.id);
            job.findings = [];
            advanceMilestone(job);
          }
          break;
        }
        case "review": {
          const result = resultOf(review, await invoke());
          if (job.modifiedFiles.length && !inspected.size) throw new StageError("Independent review must inspect the workspace diff.");
          if (!result.approved) repair(job, result.findings);
          else {
            const milestone = activeMilestone(job);
            if (milestone) job.completedMilestones.push(milestone.id);
            job.findings = [];
            advanceMilestone(job);
          }
          break;
        }
        case "learn":
          if (job.verifiedSnapshot !== engineeringSnapshotId(workingFiles)) throw new StageError("The final snapshot lacks current verification.");
          job.lesson = { decisions: job.plan?.decisions.slice(0, 3) ?? [], verifiedChecks: job.checks.map((item) => item.id) };
          job.stage = "deliver";
          break;
        case "deliver":
          if (job.verifiedSnapshot !== engineeringSnapshotId(workingFiles)) throw new StageError("The final snapshot lacks current verification.");
          job.delivery = resultOf(delivery, await invoke());
          job.status = "done";
          break;
      }
      if (signal.aborted || leaseLost.signal.aborted) return true;
      if (job.deadlineAt <= now()) fail(job, "The job deadline elapsed.");
      job.failures = 0;
      if (job.status === "queued" || job.status === "done") delete job.error;
      job.nextRunAt = now();
    } catch (error) {
      if (signal.aborted || leaseLost.signal.aborted) return true;
      // Failed stage work never replaces the last committed checkpoint.
      const previous = store.get(job.id);
      if (!previous) return true;
      previous.failures++;
      previous.error = error instanceof StageError ? error.message
        : error instanceof ModelError ? `Model request stopped (${error.kind}).`
        : "A model request or engineering check could not finish.";
      if (previous.deadlineAt <= now()) fail(previous, "The job deadline elapsed.");
      else if (previous.attempts >= previous.maxAttempts || previous.failures >= 3) fail(previous, previous.error);
      else previous.nextRunAt = now() + 1_000 * 2 ** (previous.failures - 1);
      store.checkpoint(previous.id, token, previous);
      return true;
    }
    store.checkpoint(job.id, token, job);
    return true;
  } finally {
    clearInterval(heartbeat);
    store.release(job.id, token);
  }
}

import fs from "node:fs";
import { renameRetry } from "../shared/fs-retry.ts";
import path from "node:path";
import { randomBytes } from "node:crypto";
import type { Schedule } from "../scheduler/store.ts";
import { nextCron } from "../scheduler/cron.ts";
import { keptPrivate } from "../models/private-data.ts";

export interface Workflow {
  id: string;
  title: string;
  prompt: string;
  cron: string; // e.g. "0 8 * * *"
  enabled: boolean;
  createdAt: string;
  scheduleId?: string;
  lastRunAt?: string;
  lastResult?: string;
  /** Written while a task held Michael's business data (E-1498): its job and any list that shows it are private. */
  private?: true;
}

export class WorkflowStore {
  private filePath: string;
  private workflows: Workflow[] = [];

  constructor(dir: string = "data") {
    this.filePath = path.join(dir, "workflows.json");
    this.load();
  }

  private load(): void {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, "utf-8");
        const parsed: unknown = JSON.parse(raw);
        if (!Array.isArray(parsed)) throw new Error("Workflows file must contain an array.");
        this.workflows = parsed.filter((value): value is Workflow =>
          value !== null && typeof value === "object" &&
          typeof value.id === "string" && typeof value.title === "string" &&
          typeof value.prompt === "string" && typeof value.cron === "string" &&
          typeof value.enabled === "boolean" && typeof value.createdAt === "string",
        );
      }
    } catch {
      this.workflows = [];
    }
  }

  private save(): void {
    const dir = path.dirname(this.filePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.workflows, null, 2), "utf-8");
    renameRetry(tmp, this.filePath);
  }

  list(): Workflow[] {
    return this.workflows.map((workflow) => ({ ...workflow }));
  }

  add(data: { title: string; prompt: string; cron?: string; enabled?: boolean; scheduleId?: string }): Workflow {
    const wf: Workflow = {
      id: "wf_" + randomBytes(4).toString("hex"),
      title: data.title,
      prompt: data.prompt,
      cron: data.cron || "0 8 * * *",
      enabled: data.enabled ?? true,
      createdAt: new Date().toISOString(),
      ...(data.scheduleId ? { scheduleId: data.scheduleId } : {}),
      ...keptPrivate(data.title, data.prompt),
    };
    this.workflows.unshift(wf);
    this.save();
    return wf;
  }

  update(id: string, data: Partial<Workflow>): Workflow | undefined {
    const wf = this.workflows.find((w) => w.id === id);
    if (!wf) return undefined;
    Object.assign(wf, data, keptPrivate());
    this.save();
    return wf;
  }

  remove(id: string): boolean {
    const len = this.workflows.length;
    this.workflows = this.workflows.filter((w) => w.id !== id);
    if (this.workflows.length !== len) {
      this.save();
      return true;
    }
    return false;
  }

  /** Restore missing cron jobs after an interrupted create or a restart. */
  ensureScheduled(schedule: Schedule, now = Date.now()): void {
    const jobs = new Set(schedule.list().map((job) => job.id));
    for (const workflow of this.workflows) {
      if (!workflow.enabled || (workflow.scheduleId && jobs.has(workflow.scheduleId))) continue;
      let at: number;
      try {
        at = nextCron(workflow.cron, now);
      } catch {
        // Keep an invalid legacy workflow visible so it can be corrected in the UI; don't block app startup.
        continue;
      }
      const job = schedule.add({ objective: workflow.prompt, at, repeat: "none", cron: workflow.cron, ...(workflow.private ? { private: true } : {}) });
      workflow.scheduleId = job.id;
      this.save();
    }
  }
}

import type { Tool } from "../tools/registry.ts";

export const ENGINEERING_STAGES = ["understand", "research", "plan", "critique", "execute", "test", "review", "repair", "verify", "learn", "deliver"] as const;
export type EngineeringStage = (typeof ENGINEERING_STAGES)[number];
export type EngineeringStatus = "queued" | "paused" | "blocked" | "cancelled" | "failed" | "done";
export type EngineeringFiles = Record<string, string>;

export interface EngineeringCheck {
  id: string;
  kind: "exists" | "contains" | "node";
  path: string;
  text?: string;
  args?: string[];
}

export interface EngineeringCheckResult {
  id: string;
  passed: boolean;
  detail: string;
  unavailable?: boolean;
}

export interface EngineeringMilestone {
  id: string;
  title: string;
  dependsOn: string[];
  checks: string[];
}

export interface EngineeringPlan {
  approach: string;
  alternatives: string[];
  decisions: string[];
  milestones: EngineeringMilestone[];
}

export interface NewEngineeringJob {
  objective: string;
  files: EngineeringFiles;
  checks: EngineeringCheck[];
  references: string[];
  projectKey?: string;
  complex: boolean;
  deadlineAt: number;
  maxAttempts: number;
  maxCalls: number;
  maxTokens: number;
  maxCostUsd: number;
}

export interface EngineeringJob extends NewEngineeringJob {
  id: string;
  status: EngineeringStatus;
  stage: EngineeringStage;
  createdAt: number;
  updatedAt: number;
  nextRunAt: number;
  attempts: number;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  requirements: string[];
  assumptions: string[];
  risks: string[];
  research: { path: string; finding: string }[];
  plan?: EngineeringPlan;
  planRevisions: number;
  planFeedback: string[];
  currentMilestone?: string;
  completedMilestones: string[];
  modifiedFiles: string[];
  /** Original text for changed files, with null for a path created by the job. */
  originals?: Record<string, string | null>;
  notes: string[];
  checksRun: { stage: "test" | "verify"; milestone?: string; at: number; results: EngineeringCheckResult[] }[];
  findings: string[];
  repairs: number;
  failures: number;
  error?: string;
  verifiedSnapshot?: string;
  lesson?: { decisions: string[]; verifiedChecks: string[] };
  delivery?: { summary: string; limitations: string[] };
}

export interface EngineeringUsage {
  inputTokens: number;
  outputTokens: number;
  costUsd?: number;
}

export interface EngineeringModelRequest {
  stage: EngineeringStage;
  objective: string;
  context: unknown;
  freeOnly: boolean;
  tools: Tool<any>[];
  signal: AbortSignal;
  /** Reserve a provider attempt before sending it, or record its reported usage on return. */
  charge(usage?: EngineeringUsage): void;
}

export type EngineeringModel = (request: EngineeringModelRequest) => Promise<unknown>;

// The IMPEX benchmark's shared types (ADR-0190, docs/benchmark/METHODOLOGY.md).
export const LEVELS = ["simple", "intermediate", "complex", "adversarial"] as const;
export type Level = (typeof LEVELS)[number];

/** `mocked`: scripted models, stub fetch, temp folders: no network, no spend. `live`: real free models over the network. */
export type Mode = "mocked" | "live";

export interface CaseOutcome {
  /** Empty means the case passed. Each problem says what happened, never what the model claimed. */
  problems: string[];
  /** Numbers read back during the case (milliseconds, characters, counts): reported, never averaged into the score. */
  metrics?: Record<string, number>;
}

/** A case written for the benchmark itself (evals/benchmark/cases/*.ts). Run in-process by `npm run benchmark`. */
export interface NativeCase {
  /** `<category-id>.<short-name>`, unique and permanent: the baseline compares by id. */
  id: string;
  category: string;
  level: Level;
  /** One sentence: what is asserted, in the user's terms. */
  title: string;
  /** What counts as evidence (the file, counter, status code or measurement read back). */
  evidence: string;
  run(): Promise<CaseOutcome>;
}

export interface CaseResult {
  id: string;
  category: string;
  level: Level;
  mode: Mode;
  /** The suite it came from: `reliability`, `questions`, `planning`, `adaptive`, `engineering`, `playbooks`, `business`, `native` or a live suite. */
  suite: string;
  /** true passed, false failed, null was defined but not measured in this run (unverified). */
  pass: boolean | null;
  problems: string[];
  tags: string[];
  ms: number;
  metrics?: Record<string, number>;
}

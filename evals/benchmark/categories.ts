// The twelve scored categories and their weights (owner's master directive, section 33). They sum to 100.
export interface Category { id: string; title: string; weight: number; what: string }

export const CATEGORIES: Category[] = [
  { id: "reasoning-intent", title: "Reasoning and intent understanding", weight: 12, what: "Reading what was asked: requirements, ambiguity, which tools a request needs, what a preference means." },
  { id: "planning", title: "Planning", weight: 10, what: "Requirements kept through plan, replan, restart and model switch; no skipped or falsely closed steps." },
  { id: "autonomous-execution", title: "Autonomous execution", weight: 12, what: "Doing the asked work end to end, truthfully, without needless questions or false 'done'." },
  { id: "software-engineering", title: "Software engineering", weight: 10, what: "Writing, fixing and verifying code with real checks and safe file access." },
  { id: "tool-reliability", title: "Tool reliability", weight: 10, what: "Tools validate input, time out, retry only what is safe, and describe their own risk honestly." },
  { id: "memory-personalization", title: "Memory and personalization", weight: 7, what: "Remembering, correcting and forgetting facts; adapting to a person without inventing preferences." },
  { id: "research-accuracy", title: "Research accuracy", weight: 7, what: "Numbers from calculators, citations only for pages actually fetched, uncertainty stated." },
  { id: "failure-recovery", title: "Failure recovery", weight: 8, what: "Provider outages, lost responses, restarts and crashes without repeated side effects." },
  { id: "security", title: "Security", weight: 10, what: "Prompt injection, secrets, tenant isolation, authentication, path and network boundaries." },
  { id: "performance", title: "Performance", weight: 5, what: "Local overhead of the runtime (not model latency): latency, memory, start-up, concurrency." },
  { id: "cost-efficiency", title: "Cost efficiency", weight: 4, what: "$0 by default, paid services refused unless named, small prompts, simple tasks in one call." },
  { id: "user-experience", title: "User experience", weight: 5, what: "Few questions, plain-language errors, working pages and endpoints." },
];

export const CATEGORY_IDS = new Set(CATEGORIES.map((c) => c.id));
export const TOTAL_WEIGHT = CATEGORIES.reduce((n, c) => n + c.weight, 0);

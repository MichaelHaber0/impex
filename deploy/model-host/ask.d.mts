export interface AskState { state: "waiting" | "asking" | "made" | "refused" | "ended"; why?: string; id?: string }
export function wrongOrder(job: unknown): string | undefined;
export function asker(o?: { meta?: string; service?: (name: string, region: string) => string; now?: () => number; done?: { get(): string; set(until: string): void } }): { round(): Promise<AskState> };

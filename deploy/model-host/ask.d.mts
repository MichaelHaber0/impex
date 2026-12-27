export interface AskState { state: "waiting" | "asking" | "made" | "refused" | "ended"; why?: string; id?: string; left?: number }
export interface Kept { got?: string; zone?: number; retry?: { mark: string; zone: string } | null }
export function wrongOrder(job: unknown): string | undefined;
export function asker(o?: { meta?: string; service?: (name: string, region: string) => string; now?: () => number; kept?: { get(): Kept; set(v: Kept): void } }): { round(): Promise<AskState> };
export function run(round: () => Promise<AskState>, pause?: number): Promise<AskState>;

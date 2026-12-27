import { ProviderFailure, type Transport } from "../errors.ts";
import type { RateInfo } from "../limits.ts";
import type { AdapterRequest, AdapterResult, ProviderAdapter, ProviderId, StopReason, TokenCounts, ToolCall } from "../types.ts";

/** Scriptable test double. Each call consumes one step. */
export type FakeStep =
  | { reply: string; tokens?: Partial<TokenCounts>; model?: string; stopReason?: StopReason; warnings?: string[]; toolCalls?: ToolCall[]; native?: unknown; rate?: RateInfo; sentChars?: number }
  | { fail: { status?: number; retryAfterMs?: number; transport?: Exclude<Transport, "abort">; message?: string; badOutput?: boolean; rate?: RateInfo; sentChars?: number } }
  | { crash: string } // simulates a bug in adapter code (plain TypeError)
  | { delayMs: number; then: FakeStep }
  | { after: Promise<unknown>; then: FakeStep }; // answers when the test says so: no race with a slow machine

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const aborted = () => reject(new ProviderFailure("Request was aborted.", { transport: "abort" }));
    if (signal.aborted) return aborted();
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(timer), aborted()), { once: true });
  });
}

export class FakeProvider implements ProviderAdapter {
  readonly id: ProviderId;
  readonly calls: AdapterRequest[] = [];
  private readonly steps: FakeStep[];

  constructor(id: ProviderId, steps: FakeStep[]) {
    this.id = id;
    this.steps = [...steps];
  }

  async complete(req: AdapterRequest): Promise<AdapterResult> {
    this.calls.push(req);
    const step = this.steps.shift();
    if (!step) throw new Error(`FakeProvider(${this.id}) script exhausted`);
    return this.run(step, req);
  }

  private async run(step: FakeStep, req: AdapterRequest): Promise<AdapterResult> {
    if ("delayMs" in step) {
      await sleep(step.delayMs, req.signal);
      return this.run(step.then, req);
    }
    if ("after" in step) {
      await step.after;
      return this.run(step.then, req);
    }
    if ("crash" in step) throw new TypeError(step.crash);
    if ("fail" in step) {
      const { message, ...opts } = step.fail;
      throw new ProviderFailure(message ?? `fake failure ${opts.status ?? opts.transport ?? ""}`.trim(), opts);
    }
    return {
      text: step.reply,
      model: step.model ?? req.model.id,
      stopReason: step.stopReason ?? "end",
      tokens: { input: 10, output: 20, cacheRead: 0, cacheWrite: 0, ...step.tokens },
      native: step.native ?? [{ type: "text", text: step.reply }],
      ...(step.warnings ? { warnings: step.warnings } : {}),
      ...(step.toolCalls ? { toolCalls: step.toolCalls } : {}),
      ...(step.rate ? { rate: step.rate } : {}),
      ...(step.sentChars !== undefined ? { sentChars: step.sentChars } : {}),
    };
  }
}

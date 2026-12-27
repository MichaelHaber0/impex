// What a public account's assistant may do (ADR-0170). Every tool the public chat offers is declared here with the
// permissions it needs, what it costs ($0, always) and its daily allowance per account; `abilityRegistry` refuses a
// tool without a declaration or with a permission outside PUBLIC_PERMISSIONS, so nothing of the owner's (agent, vault,
// shell, files, sends) can be handed to a public account by accident. Allowances are counted in the accounts database
// (atomic, survive restarts); heavy tools also share an in-process cap so a few users cannot fill the 1 GB server.
import type { z } from "zod";
import { createToolRegistry, type Tool, type ToolContext, type ToolOutput } from "../tools/registry.ts";
import type { Accounts } from "./accounts.ts";
import { DAY } from "./accounts.ts";
import { span } from "./clock.ts";

/** Everything a public tool may touch. There is deliberately no permission for the owner's data, a shell, the file
 *  system or credentials. `program.sealed` (ADR-0400) runs a program that sees none of these. `tenant.iphone` (ADR-0345) reaches the account's own iPhone only, by texts to its own chat; `tenant.files` (ADR-0366) is the text of documents the person sent in this conversation, in the accounts database, not a file system; `tenant.plans` (ADR-0422) is the account's own to-dos and events, and reads the one calendar address the person sent; `tenant.records` (ADR-0430) is its own book of dated entries. `shortcut.sign` (ADR-0384) sends a finished iPhone shortcut, without any detail of the person, to the service that signs it. `mail.send` (ADR-0171) is the one way out to other people: only through the user's own approval of a shown draft, under hard daily caps. */
export const PUBLIC_PERMISSIONS = ["tenant.memory.read", "tenant.memory.write", "tenant.reminders", "tenant.plans", "tenant.records", "net.public.read", "model.gate", "turn.files", "program.sealed", "mail.read", "mail.write", "mail.send", "feedback.submit",
  "tenant.settings", "tenant.jobs", "tenant.iphone", "tenant.files", "shortcut.sign"] as const;
export type Permission = typeof PUBLIC_PERMISSIONS[number];

export interface Ability<I = unknown> {
  tool: Tool<I>;
  permissions: readonly Permission[];
  /** Public tools never spend: anything that would is not a public tool. */
  cost: "$0";
  /** Calls per account per UTC day; undefined: no separate allowance (model tokens still count at the gate). */
  perDay?: number;
  /** Calls running at once across all accounts in this process. */
  concurrent?: number;
}

/** Per-account daily allowances and global caps. One instance per process (the caps are in memory). */
export class Budget {
  private readonly accounts: Pick<Accounts, "take"> | undefined;
  private readonly now: () => number;
  private readonly running = new Map<string, number>();

  constructor(accounts?: Pick<Accounts, "take">, now: () => number = Date.now) { this.accounts = accounts; this.now = now; }

  /** Takes one use of `name` for `account`; false when the allowance is used up. Without an accounts db (unit tests) it always allows. */
  take(account: string, name: string, perDay: number, units = 1): boolean {
    return this.accounts ? this.accounts.take([{ key: `ability:${name}:${account}`, max: perDay, window: DAY, units }], this.now()) : true;
  }

  /** How long until the day's allowances are back. */
  untilTomorrow(): number { return DAY - this.now() % DAY; }

  /** A slot of a global cap, or undefined when all are busy. Call the returned function once to free it. */
  slot(name: string, max: number): (() => void) | undefined {
    const n = this.running.get(name) ?? 0;
    if (n >= max) return undefined;
    this.running.set(name, n + 1);
    let freed = false;
    return () => { if (freed) return; freed = true; this.running.set(name, (this.running.get(name) ?? 1) - 1); };
  }
}

export function declare<S extends z.ZodType>(a: Omit<Ability<z.infer<S>>, "tool"> & { tool: Tool<z.infer<S>> }): Ability<z.infer<S>> { return a; }

/** The registry for one account's turn: only declared tools, each behind its allowance and global cap. */
export function abilityRegistry(account: string, abilities: readonly Ability<any>[], budget: Budget) { // eslint-disable-line @typescript-eslint/no-explicit-any
  const tools = abilities.map((a) => {
    if (a.cost !== "$0") throw new Error(`Public tool ${a.tool.name} must cost $0.`);
    if (!a.permissions.length && a.tool.name !== "calculate") throw new Error(`Public tool ${a.tool.name} declares no permissions.`);
    for (const p of a.permissions) if (!(PUBLIC_PERMISSIONS as readonly string[]).includes(p)) throw new Error(`Public tool ${a.tool.name} asks for ${p}, which public accounts never get.`);
    if (a.tool.paid || a.tool.runsOnHost) throw new Error(`Public tool ${a.tool.name} is paid or runs on the host.`);
    const run = a.tool.run.bind(a.tool);
    const tool: Tool<unknown> = {
      ...a.tool,
      async run(input: unknown, ctx: ToolContext): Promise<string | ToolOutput> {
        // The slot first: a call refused as busy must not use up the account's allowance (review of PR 103).
        const free = a.concurrent ? budget.slot(a.tool.name, a.concurrent) : () => {};
        if (!free) throw new Error(`${a.tool.name} is busy for other people right now; try once more in a minute or answer without it.`);
        if (a.perDay !== undefined && !budget.take(account, a.tool.name, a.perDay)) {
          free();
          throw new Error(`Today's allowance for ${a.tool.name} (${a.perDay} a day) is used up; it is back in ${span(budget.untilTomorrow())}. Answer without it.`);
        }
        try { return await run(input as never, ctx); } finally { free(); }
      },
    };
    return tool;
  });
  return createToolRegistry(tools);
}

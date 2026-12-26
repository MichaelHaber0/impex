// Commands that only wait or look (E-882, E-888): running one twice is the same as once, and one that was cut short left
// nothing behind. Every command is "consequential" to the governor, whatever it says; this says only what its outcome
// means for the record afterwards. It never decides whether a command may run.

/** A command that only waits or looks. Anything else (a POST, a write, a script, a wrapper such as `timeout 60 node x.js`) is not one. */
export function inertCommand(input: unknown): boolean {
  const c = String((input as { command?: unknown } | null)?.command ?? "").trim();
  if (!c || /[;&|<>`$()\n\r{}]/.test(c) || /\s--output\b/i.test(c)) return false;
  return /^timeout\s+(?:\/t\s+)?\d+(?:\s+\/nobreak)?$/i.test(c)
    || /^(?:sleep|Start-Sleep|echo|pwd|ls|dir|cat|type|Get-Content|Get-ChildItem|git\s+(?:status|log|diff)|node\s+(?:--version|-v))(?:\s|$)/i.test(c);
}

interface Step { tool: string; input: unknown; ok: boolean; denied?: boolean; unknown?: boolean; risk?: string }

/** Whether something was really looked at after step `i`: a send or a payment proves nothing about what came before it. */
export const lookedAfter = (steps: readonly Step[], i: number): boolean =>
  steps.slice(i + 1).some((x) => x.ok && !x.denied && !x.unknown && (x.risk !== "consequential" || (x.tool === "run_command" && inertCommand(x.input))));

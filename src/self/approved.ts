// The part of IMPEX's own program that holds it to his rules and limits (ADR-0404): as this IMPEX found it when it started, and with every change
// made through the tools that ask him. self_restart starts nothing else. Whatever changed it in another way, nobody asked him about it.
// Kept in memory, where no command reaches it. How IMPEX is started from outside is not its to decide: that start takes the files as they are.
import fs from "node:fs";
import path from "node:path";
import type { StepRecord } from "../brain/agent.ts";
import { ownWork } from "../shared/own-files.ts";
import { guardFiles, isGuardCode } from "../tools/builtin/protected.ts";

export interface Approved {
  /** These files are as he wants them; without a list all of them, as they are now. */
  accept(files?: readonly string[]): void;
  /** What is not as he approved it, relative to IMPEX's folder. */
  changed(): string[];
  /** Puts that back and says what it was. */
  putBack(): string[];
}

export function createApproved(root: string): Approved {
  const base = path.resolve(root);
  let kept = guardFiles(base);
  const differing = (): string[] => {
    const now = guardFiles(base);
    return [...new Set([...kept.keys(), ...now.keys()])].filter((f) => { const a = kept.get(f), b = now.get(f); return !a || !b || !a.equals(b); });
  };
  const named = (files: readonly string[]) => files.map((f) => path.relative(base, f).split(path.sep).join("/")).sort();
  return {
    accept(files) {
      if (!files) { kept = guardFiles(base); return; }
      const now = guardFiles(base);
      for (const f of files) {
        const file = path.resolve(base, f), is = now.get(file);
        if (is) kept.set(file, is); else kept.delete(file);
      }
    },
    changed: () => named(differing()),
    putBack: () => ownWork(base, () => {
      const files = differing();
      for (const file of files) {
        const was = kept.get(file);
        if (was) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, was); } else fs.rmSync(file, { force: true });
      }
      return named(files);
    }),
  };
}

/** Which of these files a request changed: from its step records, so that he hears it whatever the answer says. */
export function guardChangesIn(steps: readonly Pick<StepRecord, "tool" | "ok" | "input">[], root: string): string[] {
  const files = steps.flatMap((s) => {
    const p = s.ok && (s.tool === "edit_code" || s.tool === "write_code") ? (s.input as { path?: unknown } | undefined)?.path : undefined;
    return typeof p === "string" && isGuardCode(root, path.resolve(p)) ? [path.relative(path.resolve(root), path.resolve(p)).split(path.sep).join("/")] : [];
  });
  return [...new Set(files)];
}

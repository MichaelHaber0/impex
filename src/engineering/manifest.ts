import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { redact } from "../shared/logger.ts";
import { engineeringSecrets } from "./secrets.ts";
import type { EngineeringFiles, NewEngineeringJob } from "./types.ts";
import { importWorkspace, isEngineeringPath } from "./workspace.ts";

const id = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,35}$/);
const filePath = z.string().max(250).refine(isEngineeringPath);
const checks = z.discriminatedUnion("kind", [
  z.strictObject({ id, kind: z.literal("exists"), path: filePath }),
  z.strictObject({ id, kind: z.literal("contains"), path: filePath, text: z.string().min(1).max(500) }),
  z.strictObject({ id, kind: z.literal("node"), path: filePath, args: z.array(z.string().max(300)).max(12).optional() }),
]);
const manifest = z.strictObject({
  objective: z.string().trim().min(1).max(6_000),
  workspace: z.string().min(1).max(600).optional(),
  complex: z.boolean().default(false),
  references: z.array(filePath).max(8).default([]),
  checks: z.array(checks).min(1).max(12),
  maxMinutes: z.number().int().min(1).max(24 * 60).default(240),
  maxAttempts: z.number().int().min(7).max(300).default(100),
  maxCalls: z.number().int().min(4).max(500).default(100),
  maxTokens: z.number().int().min(1_000).max(10_000_000).default(300_000),
  maxCostUsd: z.number().min(0).max(100).default(0),
});

function containsPath(directory: string, file: string): boolean {
  const relative = path.relative(directory, file);
  return relative === "" || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`));
}

/** Resolve owner-authorized input once so later restarts use the same manifest and project snapshot. */
export function readEngineeringManifest(file: string, dataDir: string, now = Date.now): NewEngineeringJob {
  const info = fs.statSync(file);
  if (!info.isFile() || info.size > 32_000) throw new Error("An engineering manifest must be a regular file of at most 32 KB.");
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    throw new Error("The engineering manifest must be a valid JSON object.");
  }
  const parsed = manifest.safeParse(raw);
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map((issue) => issue.path.join(".") || "manifest"))];
    throw new Error(`Invalid engineering manifest fields: ${fields.join(", ")}.`);
  }
  const input = parsed.data;
  const secrets = engineeringSecrets();
  const serialized = JSON.stringify(input);
  if (JSON.stringify(input, (_key, value: unknown) => typeof value === "string" ? redact(value, secrets) : value) !== serialized) {
    throw new Error("Remove detected credentials from the engineering manifest.");
  }
  if (JSON.stringify({ objective: input.objective, checks: input.checks, references: input.references }).length > 20_000) {
    throw new Error("The objective and acceptance criteria exceed the engineering context allowance.");
  }
  if (new Set(input.checks.map((check) => check.id)).size !== input.checks.length) throw new Error("Engineering check IDs must be unique.");
  if (new Set(input.references).size !== input.references.length) throw new Error("Engineering reference paths must be unique.");

  let files: EngineeringFiles = Object.create(null);
  let projectKey: string | undefined;
  if (input.workspace) {
    const root = path.resolve(path.dirname(path.resolve(file)), input.workspace);
    const realRoot = fs.realpathSync(root);
    const realData = fs.existsSync(dataDir) ? fs.realpathSync(dataDir) : path.resolve(dataDir);
    if (containsPath(realData, realRoot) || containsPath(realRoot, realData)) {
      throw new Error("The engineering workspace and IMPEX data directory must be separate.");
    }
    files = importWorkspace(root);
    projectKey = createHash("sha256").update(process.platform === "win32" ? realRoot.toLowerCase() : realRoot).digest("hex");
  }
  const suppliedFiles = [...input.references, ...input.checks.filter((check) => check.kind === "node").map((check) => check.path)];
  if (suppliedFiles.some((name) => !Object.hasOwn(files, name))) {
    throw new Error("Every research reference and Node check script must exist in the imported workspace.");
  }
  return {
    objective: input.objective,
    files,
    checks: input.checks,
    references: input.references,
    projectKey,
    complex: input.complex || input.references.length > 0 || input.checks.length > 1 || input.checks.some((check) => check.kind === "node"),
    deadlineAt: now() + input.maxMinutes * 60_000,
    maxAttempts: input.maxAttempts,
    maxCalls: input.maxCalls,
    maxTokens: input.maxTokens,
    maxCostUsd: input.maxCostUsd,
  };
}

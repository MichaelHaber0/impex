// Steps of .github/workflows/opencode-review.yml that are code, not shell: `plan`, `attempt`, `settle`.
// Run by Node 24 directly (type stripping), no dependencies, nothing printed that came from a secret.
//   node scripts/opencode-review/cli.ts plan      choose providers, build prompts and configs, decide whether to run at all
//   node scripts/opencode-review/cli.ts attempt   after one provider's try: did it leave a usable review comment?
//   node scripts/opencode-review/cli.ts settle    keep exactly one review comment, delete the rest, scrub, summarize
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { GitHub } from "./github.ts";
import {
  buildConfig, buildPrompt, coverageLine, finalBody, findLeaks, fitDiff, isNoFindings, isOwnComment,
  modelText, priorMarker, reviewRulesFrom, settle as settlement, skipReason, summarizeOthers,
} from "./lib.ts";
import type { ChangedFile, FittedDiff, Marker } from "./lib.ts";
import { PROVIDERS, selectProviders } from "./providers.ts";

type Env = Readonly<Record<string, string | undefined>>;

export interface Io {
  env: Env;
  github: GitHub;
  /** Append a line to the job summary and print it. */
  say: (line: string) => void;
  /** Workflow outputs (GITHUB_OUTPUT). */
  output: (name: string, value: string) => void;
  stateDir: string;
  agentsMd: () => string;
}

interface State {
  pr: number;
  headSha: string;
  baseCommentId: number;
  marker: Marker;
  providers: Record<string, { model: string; coverage: string }>;
  attempts: Array<{ provider: string; ok: boolean; why: string }>;
}

const statePath = (io: Io) => path.join(io.stateDir, "state.json");
const readState = (io: Io): State => JSON.parse(fs.readFileSync(statePath(io), "utf8")) as State;
const writeState = (io: Io, s: State) => { fs.mkdirSync(io.stateDir, { recursive: true }); fs.writeFileSync(statePath(io), JSON.stringify(s)); };

const flag = (v: string | undefined) => (v ?? "").trim().toLowerCase() === "true";
const num = (v: string | undefined, d: number) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.trunc(n) : d; };
const dryRun = (io: Io) => flag(io.env.OPENCODE_REVIEW_DRY_RUN);

// ------------------------------------------------------------------------------------------------ plan

interface PullRequestEvent {
  action: string;
  label?: { name?: string };
  pull_request: {
    number: number; title: string; draft?: boolean;
    labels?: Array<{ name: string }>;
    user?: { login: string; type?: string };
    head: { sha: string; ref: string };
    base: { ref: string };
  };
}

export async function plan(io: Io): Promise<void> {
  const off = (reason: string) => {
    io.output("run", "false");
    io.output("reason", reason);
    io.say(`OpenCode review skipped: ${reason}`);
  };
  const event = JSON.parse(fs.readFileSync(io.env.GITHUB_EVENT_PATH ?? "", "utf8")) as PullRequestEvent;
  const pr = event.pull_request;
  const today = io.env.TODAY ?? new Date().toISOString().slice(0, 10);

  const hasKey = Object.fromEntries(PROVIDERS.map((p) => [p.id, flag(io.env[`HAS_${p.id.toUpperCase()}`])]));
  const modelOverrides = Object.fromEntries(PROVIDERS.map((p) => [p.id, io.env[`OPENCODE_REVIEW_MODEL_${p.id.toUpperCase()}`] ?? ""]));
  const selection = selectProviders({
    hasKey, modelOverrides,
    enabled: io.env.OPENCODE_REVIEW_PROVIDERS,
    maxAttempts: num(io.env.OPENCODE_REVIEW_MAX_ATTEMPTS, 3),
  });
  for (const n of selection.notes) io.say(`provider: ${n}`);
  if (!selection.chosen.length) return off("no usable free provider (OPENCODE_REVIEW_PROVIDERS leaves out every provider that has a key or needs none; see docs/engineering/opencode-review.md)");

  const files = await io.github.files(pr.number);
  const comments = await io.github.comments(pr.number);
  const prior = priorMarker(comments);
  const reason = skipReason({
    action: event.action, labelName: event.label?.name, draft: Boolean(pr.draft), reviewDrafts: flag(io.env.OPENCODE_REVIEW_DRAFTS),
    labels: (pr.labels ?? []).map((l) => l.name), authorType: pr.user?.type, authorLogin: pr.user?.login,
    files: files.map((f) => f.filename), headSha: pr.head.sha, today, prior: prior?.marker,
    maxPerDay: num(io.env.OPENCODE_REVIEW_MAX_PER_DAY, 10),
  });
  if (reason) return off(reason);

  const others = summarizeOthers(await io.github.priorFindings(pr.number));
  const rules = reviewRulesFrom(io.agentsMd());
  const sameDay = prior?.marker?.day === today;
  const marker: Marker = { sha: pr.head.sha, day: today, n: (sameDay ? prior?.marker?.n ?? 0 : 0) + 1 };
  const baseCommentId = comments.reduce((m, c) => Math.max(m, c.id), 0);

  const state: State = { pr: pr.number, headSha: pr.head.sha, baseCommentId, marker, providers: {}, attempts: [] };
  io.output("run", "true");
  io.output("base_comment_id", String(baseCommentId));
  const wide = new Set(selection.chosen.map((c) => c.provider.id));
  for (const p of PROVIDERS) io.output(`use_${p.id}`, wide.has(p.id) ? "true" : "false");
  for (const { provider, model } of selection.chosen) {
    const fit: FittedDiff = fitDiff(files as ChangedFile[], provider.maxDiffChars);
    const prompt = buildPrompt({
      repo: io.github.repo, prNumber: pr.number, title: pr.title, base: pr.base.ref, head: pr.head.ref, headSha: pr.head.sha,
      author: pr.user?.login ?? "unknown", fit, totalFiles: files.length, others, rules,
    });
    state.providers[provider.id] = { model, coverage: coverageLine(fit, files.length) };
    io.output(`model_${provider.id}`, model);
    io.output(`config_${provider.id}`, buildConfig(provider));
    io.output(`prompt_${provider.id}`, prompt);
    io.say(`plan: ${provider.id} -> ${model}; prompt ${prompt.length} chars; ${coverageLine(fit, files.length)}`);
  }
  writeState(io, state);
  io.say(`plan: reviewing ${pr.head.sha.slice(0, 7)} of #${pr.number} with ${selection.chosen.map((c) => c.provider.id).join(" then ")}; review ${marker.n} of the day`);
}

// ------------------------------------------------------------------------------------------------ attempt

export async function attempt(io: Io): Promise<void> {
  const provider = io.env.PROVIDER ?? "";
  const outcome = io.env.OUTCOME ?? "";
  const state = readState(io);
  const fresh = (await io.github.comments(state.pr)).filter((c) => isOwnComment(c) && c.id > state.baseCommentId);
  const usable = fresh.some((c) => modelText(c.body).length >= 3);
  const ok = outcome === "success" && usable;
  const why = ok ? "left a review comment" : outcome !== "success" ? `step ${outcome}` : "no usable comment was posted";
  if (!ok && fresh.length && !dryRun(io)) for (const c of fresh) await io.github.deleteComment(c.id);
  state.attempts.push({ provider, ok, why });
  writeState(io, state);
  io.say(`attempt ${provider}: ${ok ? "ok" : "failed"} (${why})`);
  io.output("ok", ok ? "true" : "false");
}

// ------------------------------------------------------------------------------------------------ settle

export async function settleCmd(io: Io): Promise<number> {
  if (!fs.existsSync(statePath(io))) { io.say("OpenCode review: nothing to settle (the run was skipped)."); return 0; }
  const state = readState(io);
  const winner = io.env.WINNER ?? "";
  const comments = await io.github.comments(state.pr);
  const fresh = comments.filter((c) => isOwnComment(c) && c.id > state.baseCommentId).sort((a, b) => a.id - b.id);
  const apply = !dryRun(io);
  const secrets: Record<string, string> = {};
  for (const [k, v] of Object.entries(io.env)) if (k.startsWith("LEAK_CHECK_") && v) secrets[k.slice("LEAK_CHECK_".length)] = v;
  if (io.env.GH_TOKEN) secrets.GITHUB_TOKEN = io.env.GH_TOKEN;

  const tried = state.attempts.map((a) => `${a.provider}: ${a.ok ? "ok" : `failed, ${a.why}`}`).join("; ") || "none";
  const raw = fresh.at(-1);
  if (!winner || !raw) {
    const s = settlement(comments, state.baseCommentId, false);
    if (apply) for (const id of s.deleteIds) await io.github.deleteComment(id);
    io.say(`::warning title=OpenCode review::No free provider produced a review (${tried}). Nothing was posted. Free quotas reset daily; add another provider key (docs/engineering/opencode-review.md).`);
    io.say(`OpenCode review: no review posted. Attempts: ${tried}.`);
    return 0;
  }

  const leaks = fresh.flatMap((c) => findLeaks(c.body, secrets));
  if (leaks.length) {
    if (apply) for (const c of fresh) await io.github.deleteComment(c.id);
    io.say(`::error title=OpenCode review withheld::The model's answer looked like it contained credentials (${[...new Set(leaks)].join(", ")}). It was deleted and not posted. Rotate the key named above if it is real, and look at this run.`);
    return 1;
  }

  const info = state.providers[winner];
  const body = finalBody({
    rawBody: raw.body, marker: state.marker, model: info?.model ?? winner, coverage: info?.coverage ?? "coverage unknown",
    attempts: state.attempts.length,
  });
  const s = settlement(comments, state.baseCommentId, true);
  if (apply) {
    if (s.patchId !== undefined) await io.github.patchComment(s.patchId, body);
    for (const id of s.deleteIds) await io.github.deleteComment(id);
  }
  const clean = isNoFindings(modelText(raw.body));
  io.say(`OpenCode review of ${state.headSha.slice(0, 7)}: ${clean ? "no new findings" : "findings posted"} (${winner}, ${info?.model ?? "?"}); updated comment ${s.patchId ?? "-"}, removed ${s.deleteIds.length}. Attempts: ${tried}.${apply ? "" : " (dry run: nothing written)"}`);
  return 0;
}

// ------------------------------------------------------------------------------------------------ entry

export function ioFromEnv(env: Env = process.env): Io {
  const summary = env.GITHUB_STEP_SUMMARY;
  const outFile = env.GITHUB_OUTPUT;
  return {
    env,
    github: new GitHub({ token: env.GH_TOKEN ?? "", repo: env.GITHUB_REPOSITORY ?? "", apiUrl: env.GITHUB_API_URL }),
    say: (line) => {
      console.log(line);
      if (summary && !line.startsWith("::")) fs.appendFileSync(summary, `${line}\n\n`);
    },
    output: (name, value) => {
      if (!outFile) { console.log(`output ${name}=${value.length > 80 ? `<${value.length} chars>` : value}`); return; }
      if (!value.includes("\n")) { fs.appendFileSync(outFile, `${name}=${value}\n`); return; }
      const delimiter = `EOF_${Math.random().toString(36).slice(2)}_${Date.now()}`;
      fs.appendFileSync(outFile, `${name}<<${delimiter}\n${value}\n${delimiter}\n`);
    },
    stateDir: path.join(env.RUNNER_TEMP ?? os.tmpdir(), "opencode-review"),
    agentsMd: () => { try { return fs.readFileSync("AGENTS.md", "utf8"); } catch { return ""; } },
  };
}

async function main(): Promise<void> {
  const cmd = process.argv[2];
  const io = ioFromEnv();
  if (cmd === "plan") await plan(io);
  else if (cmd === "attempt") await attempt(io);
  else if (cmd === "settle") process.exitCode = await settleCmd(io);
  else { console.error("usage: cli.ts plan|attempt|settle"); process.exitCode = 2; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e: unknown) => {
    // A reviewer that cannot run must never break the pull request: say why, fail soft.
    const msg = e instanceof Error ? e.message : String(e);
    console.log(`::warning title=OpenCode review::${msg.replace(/[\r\n]+/g, " ").slice(0, 300)}`);
    if (process.argv[2] === "plan") { fs.appendFileSync(process.env.GITHUB_OUTPUT ?? os.devNull, "run=false\n"); }
  });
}

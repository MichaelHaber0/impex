// Minimal GitHub REST client for the reviewer: only the calls it needs, with the workflow's own token.
// `fetch` and the API base are injectable so the tests talk to a local fake instead of github.com.
import type { ChangedFile, IssueComment, PriorFinding } from "./lib.ts";
import { BOT_LOGIN, hasMarker } from "./lib.ts";

export type FetchLike = typeof fetch;

export interface ClientOptions { token: string; repo: string; apiUrl?: string; fetchImpl?: FetchLike }

export class GitHub {
  readonly repo: string;
  private readonly token: string;
  private readonly api: string;
  private readonly fetchImpl: FetchLike;

  constructor(o: ClientOptions) {
    this.repo = o.repo;
    this.token = o.token;
    this.api = (o.apiUrl ?? "https://api.github.com").replace(/\/+$/, "");
    this.fetchImpl = o.fetchImpl ?? fetch;
  }

  private async call(method: string, path: string, body?: unknown): Promise<Response> {
    const res = await this.fetchImpl(`${this.api}/repos/${this.repo}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${this.token}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "user-agent": "impex-opencode-review",
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok && res.status !== 404) throw new Error(`GitHub ${method} ${path.split("?")[0]} answered ${res.status}`);
    return res;
  }

  /** Every page of a list endpoint (100 per page), at most `maxPages`. */
  async list<T>(path: string, maxPages = 10): Promise<T[]> {
    const out: T[] = [];
    for (let page = 1; page <= maxPages; page++) {
      const res = await this.call("GET", `${path}${path.includes("?") ? "&" : "?"}per_page=100&page=${page}`);
      if (res.status === 404) break;
      const rows = (await res.json()) as T[];
      out.push(...rows);
      if (rows.length < 100) break;
    }
    return out;
  }

  files(pr: number): Promise<ChangedFile[]> {
    return this.list<ChangedFile>(`/pulls/${pr}/files`, 10);
  }

  comments(pr: number): Promise<IssueComment[]> {
    return this.list<IssueComment>(`/issues/${pr}/comments`, 20);
  }

  /** Text of every review and inline review comment (what the OpenCode action puts in its prompt), whoever wrote it. */
  async reviewBodies(pr: number): Promise<string[]> {
    type Rev = { body?: string | null };
    const [inline, reviews] = await Promise.all([this.list<Rev>(`/pulls/${pr}/comments`, 5), this.list<Rev>(`/pulls/${pr}/reviews`, 5)]);
    return [...inline, ...reviews].map((r) => r.body ?? "").filter(Boolean);
  }

  /** Findings other people and tools already posted: inline review comments, review bodies, and plain comments. */
  async priorFindings(pr: number): Promise<PriorFinding[]> {
    type Rev = { user?: { login: string }; path?: string; line?: number | null; original_line?: number | null; body?: string };
    const [inline, reviews, plain] = await Promise.all([
      this.list<Rev>(`/pulls/${pr}/comments`, 5),
      this.list<Rev>(`/pulls/${pr}/reviews`, 5),
      this.comments(pr),
    ]);
    const out: PriorFinding[] = [];
    for (const c of inline) if (c.body && c.user?.login !== BOT_LOGIN) out.push({ who: c.user?.login ?? "unknown", path: c.path, line: c.line ?? c.original_line, text: c.body });
    for (const r of reviews) if (r.body?.trim() && r.user?.login !== BOT_LOGIN) out.push({ who: r.user?.login ?? "unknown", text: r.body });
    for (const c of plain) if (!(c.user.login === BOT_LOGIN && hasMarker(c.body)) && c.body.trim()) out.push({ who: c.user.login, text: c.body });
    return out;
  }

  async patchComment(id: number, body: string): Promise<void> {
    await this.call("PATCH", `/issues/comments/${id}`, { body });
  }

  async deleteComment(id: number): Promise<void> {
    await this.call("DELETE", `/issues/comments/${id}`);
  }
}

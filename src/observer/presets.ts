// Services an observer knows by name (ADR-0186): their documented API base, where the token goes, one harmless read that
// proves the token works, and named read-only views (a view is a GET with a fixed path and the fields worth showing).
// Only GET ever happens (guard.ts). A service not listed here connects as "generic": its API address, a header and a token.
//
// Verified against each service's public API documentation on 2026-12-12 by reading it, NOT by calling the live service
// (no credentials were available): the first real token proves a preset, and the setup page's probe says so honestly.

export interface ViewDef {
  id: string;
  about: string;
  /** Path under the base; ":name" is filled from the call's arguments. */
  path: string;
  /** Query parameters; a value may hold {name} (an argument) or {now} (the current instant, ISO). */
  query?: Record<string, string>;
  /** Fields to show for each row, as dot paths ("submission.score"); the last segment labels the value. */
  pick: string[];
  /** Where the rows are in the answer when it is not an array (default: the first of value, items, data, or the answer itself). */
  rows?: string;
  /** Follow the service's "next page" link this many times (default 1 page). */
  pages?: number;
}

export interface ApiPreset {
  id: string;
  title: string;
  about: string;
  keywords: string[];
  /** The service lives at an address of the user's own (a school's Canvas): the setup page asks for it. */
  hostLabel?: string;
  base: (host?: string) => string;
  header: string;
  prefix?: string;
  headers?: Record<string, string>;
  /** A read that needs the token and changes nothing: path under the base. */
  probe: string;
  keyLabel: string;
  keyUrl: string;
  help: string;
  views: ViewDef[];
}

const bearer = { header: "authorization", prefix: "Bearer " } as const;
const HOST = /^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
export const isHostname = (s: string): boolean => HOST.test(s);

export const PRESETS: readonly ApiPreset[] = [
  {
    id: "canvas", title: "Canvas (Instructure)", ...bearer, keywords: ["canvas", "instructure", "lms", "school", "course", "assignment", "homework", "grades"],
    about: "courses, assignments and due dates, announcements, grades and messages in a Canvas school account (read only)",
    hostLabel: "Your school's Canvas address, e.g. school.instructure.com",
    base: (host) => `https://${host}/api/v1`,
    probe: "/users/self/profile",
    keyLabel: "Canvas access token", keyUrl: "https://community.canvaslms.com/t5/Canvas-Basics-Guide/How-do-I-manage-API-access-tokens-in-my-user-account/ta-p/615312",
    help: "In Canvas: Account, Settings, then 'New Access Token' under Approved Integrations. Copy it once, it is shown only then. IMPEX only ever reads with it.",
    views: [
      { id: "courses", about: "active courses with the current score and grade", path: "/courses", query: { enrollment_state: "active", "include[]": "total_scores", per_page: "50" },
        pick: ["id", "name", "course_code", "enrollments.0.computed_current_score", "enrollments.0.computed_current_grade"] },
      { id: "todo", about: "what needs doing: assignments to submit or grade, with due dates", path: "/users/self/todo", query: { per_page: "50" },
        pick: ["context_name", "assignment.name", "assignment.due_at", "assignment.points_possible", "type"] },
      { id: "upcoming", about: "upcoming events and assignment due dates", path: "/users/self/upcoming_events", query: { per_page: "50" },
        pick: ["title", "start_at", "assignment.due_at", "context_name"] },
      { id: "missing", about: "assignments past due with nothing submitted", path: "/users/self/missing_submissions", query: { per_page: "50" },
        pick: ["name", "due_at", "points_possible", "course_id"] },
      { id: "assignments", about: "a course's assignments in due order with your submission state and score (arg: course_id)", path: "/courses/:course_id/assignments",
        query: { order_by: "due_at", "include[]": "submission", per_page: "50" },
        pick: ["name", "due_at", "points_possible", "submission.workflow_state", "submission.score", "submission.grade"] },
      { id: "announcements", about: "a course's latest announcements (arg: course_id)", path: "/announcements", query: { "context_codes[]": "course_{course_id}", per_page: "15" },
        pick: ["title", "posted_at", "message"] },
      { id: "inbox", about: "latest inbox conversations", path: "/conversations", query: { scope: "inbox", per_page: "15" },
        pick: ["subject", "last_message_at", "workflow_state", "last_message"] },
    ],
  },
  {
    id: "github", title: "GitHub", ...bearer, headers: { accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" }, keywords: ["github", "repo", "pull request", "issues", "commits"],
    about: "GitHub notifications, repositories, issues and pull requests (read only)",
    base: () => "https://api.github.com", probe: "/user",
    keyLabel: "GitHub fine-grained personal access token", keyUrl: "https://github.com/settings/personal-access-tokens/new",
    help: "Create a fine-grained token with read-only permissions on the repositories IMPEX should watch (Metadata, Issues, Pull requests: Read).",
    views: [
      { id: "notifications", about: "unread notifications", path: "/notifications", query: { per_page: "30" }, pick: ["subject.title", "repository.full_name", "reason", "updated_at"] },
      { id: "repos", about: "your repositories by recent activity", path: "/user/repos", query: { sort: "pushed", per_page: "30" }, pick: ["full_name", "private", "pushed_at", "open_issues_count"] },
      { id: "my_issues", about: "open issues assigned to you", path: "/issues", query: { filter: "assigned", state: "open", per_page: "30" }, pick: ["title", "repository.full_name", "updated_at"] },
      { id: "pulls", about: "open pull requests of a repository (args: owner, repo)", path: "/repos/:owner/:repo/pulls", query: { state: "open", per_page: "30" }, pick: ["number", "title", "user.login", "updated_at"] },
      { id: "commits", about: "latest commits of a repository (args: owner, repo)", path: "/repos/:owner/:repo/commits", query: { per_page: "20" }, pick: ["commit.author.date", "commit.author.name", "commit.message"] },
    ],
  },
  {
    id: "gitlab", title: "GitLab", header: "private-token", keywords: ["gitlab", "merge request"],
    about: "GitLab to-dos, projects and issues (read only)",
    base: () => "https://gitlab.com/api/v4", probe: "/user",
    keyLabel: "GitLab personal access token (read_api scope)", keyUrl: "https://gitlab.com/-/user_settings/personal_access_tokens",
    help: "Create a token with only the read_api scope.",
    views: [
      { id: "todos", about: "your pending to-dos", path: "/todos", query: { state: "pending", per_page: "30" }, pick: ["action_name", "target.title", "project.name_with_namespace", "created_at"] },
      { id: "projects", about: "your projects by recent activity", path: "/projects", query: { membership: "true", order_by: "last_activity_at", per_page: "30" }, pick: ["path_with_namespace", "last_activity_at", "open_issues_count"] },
      { id: "issues", about: "open issues assigned to you", path: "/issues", query: { scope: "assigned_to_me", state: "opened", per_page: "30" }, pick: ["title", "references.full", "updated_at"] },
    ],
  },
  {
    id: "todoist", title: "Todoist", ...bearer, keywords: ["todoist", "tasks", "to-do"],
    about: "Todoist tasks and projects (read only)",
    base: () => "https://api.todoist.com/api/v1", probe: "/projects",
    keyLabel: "Todoist API token", keyUrl: "https://app.todoist.com/app/settings/integrations/developer", help: "Settings, Integrations, Developer: copy the API token.",
    views: [
      { id: "tasks", about: "active tasks", path: "/tasks", rows: "results", pick: ["content", "due.date", "priority", "project_id"] },
      { id: "projects", about: "projects", path: "/projects", rows: "results", pick: ["id", "name"] },
    ],
  },
  {
    id: "microsoft", title: "Microsoft 365 (Graph)", ...bearer, keywords: ["microsoft", "outlook", "office 365", "onedrive", "teams", "graph"],
    about: "Outlook mail and calendar and OneDrive files through Microsoft Graph (read only)",
    base: () => "https://graph.microsoft.com/v1.0", probe: "/me",
    keyLabel: "Microsoft Graph access token", keyUrl: "https://developer.microsoft.com/en-us/graph/graph-explorer",
    help: "A Graph access token expires after about an hour unless it comes from a refresh flow; for lasting access prefer a connector that signs in. Needs Mail.Read, Calendars.Read, Files.Read.",
    views: [
      { id: "mail", about: "latest inbox messages", path: "/me/mailFolders/inbox/messages", query: { $top: "20", $select: "subject,from,receivedDateTime,isRead", $orderby: "receivedDateTime desc" },
        pick: ["receivedDateTime", "from.emailAddress.address", "subject", "isRead"] },
      { id: "calendar", about: "upcoming calendar events", path: "/me/calendarView", query: { startDateTime: "{now}", endDateTime: "{later}", $top: "30", $orderby: "start/dateTime", $select: "subject,start,end,location" },
        pick: ["start.dateTime", "end.dateTime", "subject", "location.displayName"] },
      { id: "files", about: "recent OneDrive files", path: "/me/drive/recent", pick: ["name", "lastModifiedDateTime", "webUrl"] },
    ],
  },
  {
    id: "google", title: "Google APIs", ...bearer, keywords: ["google", "calendar", "drive", "classroom"],
    about: "Google Calendar and Drive through an access token (read only)",
    base: () => "https://www.googleapis.com", probe: "/calendar/v3/users/me/calendarList?maxResults=1",
    keyLabel: "Google OAuth access token", keyUrl: "https://developers.google.com/oauthplayground/",
    help: "A Google access token lasts about an hour. For lasting access to Gmail, Drive and Calendar use the Google Account connector instead; this is for a quick, read-only look.",
    views: [
      { id: "calendar", about: "upcoming events on the primary calendar", path: "/calendar/v3/calendars/primary/events", query: { timeMin: "{now}", singleEvents: "true", orderBy: "startTime", maxResults: "20" },
        pick: ["start.dateTime", "start.date", "summary", "location"] },
      { id: "drive", about: "recently modified Drive files", path: "/drive/v3/files", query: { orderBy: "modifiedTime desc", pageSize: "20", fields: "files(name,modifiedTime,mimeType)" }, rows: "files",
        pick: ["modifiedTime", "name", "mimeType"] },
    ],
  },
];

export const findPreset = (id: string): ApiPreset | undefined => PRESETS.find((p) => p.id === id.trim().toLowerCase());
/** The preset a spoken name points at ("my school's Canvas", "outlook"), if exactly one matches. */
export function presetByWords(text: string): ApiPreset | undefined {
  const t = text.toLowerCase();
  const hits = PRESETS.filter((p) => p.id === t || p.keywords.some((k) => new RegExp(`\\b${k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(t)));
  return hits.length === 1 ? hits[0] : undefined;
}

// ---------- reading a view ----------

const ARG = /^[\w.@:+\- ]{1,100}$/;
const DAY = 86_400_000;

/** Fill ":name" in the path and "{name}" in the query values from the arguments; refuse anything that is not a plain value. */
export function expandView(view: ViewDef, args: Record<string, string>, now: number): { path: string; query: Record<string, string> } {
  const need = (name: string): string => {
    const v = args[name];
    if (v === undefined || !ARG.test(v)) throw new Error(`The view "${view.id}" needs the argument "${name}" (letters, digits and . _ @ : + - only).`);
    return v;
  };
  const path = view.path.replace(/:([a-z_]+)/g, (_, name: string) => encodeURIComponent(need(name)));
  const query: Record<string, string> = {};
  for (const [k, v] of Object.entries(view.query ?? {})) {
    query[k] = v.replace(/\{([a-z_]+)\}/g, (_, name: string) => name === "now" ? new Date(now).toISOString() : name === "later" ? new Date(now + 14 * DAY).toISOString() : need(name));
  }
  return { path, query };
}

function dig(value: unknown, path: string): unknown {
  let at: unknown = value;
  for (const part of path.split(".")) {
    if (at === null || typeof at !== "object") return undefined;
    at = (at as Record<string, unknown>)[part];
  }
  return at;
}

function show(v: unknown): string | undefined {
  if (v === null || v === undefined || v === "") return undefined;
  if (typeof v === "string") {
    const text = v.replace(/<[^<>]*>/g, " ").replace(/\s+/g, " ").trim();
    return text.length > 200 ? `${text.slice(0, 199)}…` : text;
  }
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return undefined;
}

/** The rows of an answer, each reduced to the chosen fields: compact text a model can read, not the raw JSON. */
export function summarizeRows(data: unknown, view: Pick<ViewDef, "pick" | "rows">, max = 40): string {
  let rows: unknown = Array.isArray(data) ? data : view.rows ? dig(data, view.rows) : data;
  if (!view.rows && !Array.isArray(rows) && rows && typeof rows === "object") {
    const o = rows as Record<string, unknown>;
    rows = (["value", "items", "data", "results"] as const).map((k) => o[k]).find(Array.isArray) ?? [rows];
  }
  if (!Array.isArray(rows)) return "The service answered, but not with a list.";
  if (!rows.length) return "Nothing there.";
  const lines = rows.slice(0, max).map((row, i) => {
    const parts = view.pick.map((p) => {
      const v = show(dig(row, p));
      return v === undefined ? undefined : `${p.split(".").at(-1)}: ${v}`;
    }).filter(Boolean);
    return `${i + 1}. ${parts.join(" | ") || "(no readable fields)"}`;
  });
  return `${lines.join("\n")}${rows.length > max ? `\n(+${rows.length - max} more not shown)` : ""}`;
}

/** The "next" address of an RFC 8288 Link header, or undefined. */
export function nextLink(header: string | null): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(/,\s*(?=<)/)) {
    const m = /^<([^>]+)>\s*;.*\brel="?next"?/i.exec(part.trim());
    if (m?.[1]) return m[1];
  }
  return undefined;
}

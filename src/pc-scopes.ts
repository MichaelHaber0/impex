// What a job on Michael's own computer may touch (ADR-0254). The switch in pc-control.ts says whether IMPEX may use the PC
// at all; scopes say how: files, applications, keyboard and mouse, the screen, commands, his signed-in browser, the iPhone on its cable. He can
// turn one off, or allow one for a while, from his own chat; the server sends the scopes that are on with every job, and
// the PC refuses a tool outside them in code, whatever the model was asked or told.
//
// Scopes only take away. A job without scopes (an older server) is as before; a scope list that leaves something out is
// enforced, and the server will not fall back to a plain request for a PC that does not know the field.
export const SCOPES = ["files", "apps", "input", "screen", "shell", "browser", "phone"] as const;
export type Scope = (typeof SCOPES)[number];

export const SCOPE_HELP: Record<Scope, string> = {
  files: "read, write, list and search files and folders",
  apps: "open applications, switch between windows, use other programs' connected tools",
  input: "type, click, press keys, use the clipboard",
  screen: "take and read screenshots of the screen",
  shell: "run commands and scripts",
  browser: "use his signed-in browser and web pages",
  phone: "read and operate the iPhone plugged into the computer",
};

const BY_TOOL: Record<string, Scope> = {
  read_file: "files", write_file: "files", list_dir: "files", find_files: "files", read_code: "files", code_search: "files", edit_code: "files", write_code: "files",
  open_app: "apps", list_windows: "apps", focus_window: "apps", spotify: "apps",
  keyboard: "input", mouse: "input", clipboard: "input", screen_act: "input", speak: "input",
  screenshot: "screen", screen_read: "screen",
  run_command: "shell", shell: "shell", git: "shell", run_checks: "shell", self_check: "shell", server_shell: "shell", run_tool: "shell", create_tool: "shell", adapter_run: "shell", adapter_build: "shell",
  iphone_look: "phone", iphone_go: "phone", iphone_act: "phone",
  web_go: "browser", web_act: "browser", web_read: "browser",
  // Added after the independent review: these read or write files, or run programs, and were unscoped.
  process_start: "shell", process_output: "shell", process_stop: "shell", process_list: "shell", install_repo: "shell", ultracode: "shell",
  self_restart: "shell", self_undo: "shell", self_restore: "shell", ui_check: "shell", delete_tool: "shell", workspace_run: "shell", workspace_make: "shell",
  read_document: "files", write_document: "files", download_file: "files", code_outline: "files", data_table: "files", transcribe_audio: "files", system_info: "files",
  workspace_open: "files", workspace_files: "files", workspace_read: "files", workspace_write: "files", workspace_edit: "files", workspace_move: "files",
  workspace_unzip: "files", workspace_deliver: "files", workspace_checkpoint: "files", workspace_claim: "files", cloudflare_pages_publish: "files",
};

/** Tools in a machine group that were looked at and touch no file, program or window of his (web APIs, IMPEX's own bookkeeping). */
export const SCOPE_FREE = ["github_search", "github_read", "project_memory", "self_info", "self_checkpoints", "adapter_list", "adapter_revoke", "workspace_progress", "workspace_capabilities", "execution_plan"] as const;

/** Tool groups that touch this computer: every tool in one must have a scope (test `pc-scopes.test.ts` checks the real registry). */
export const MACHINE_GROUPS = ["pc", "code", "self", "toolmaker", "adapters", "workspace", "machines", "iphone"] as const;

/** The scope a tool belongs to, or undefined for a tool that does not touch this computer (memory, notes, web search, time). */
export function scopeOf(tool: string): Scope | undefined {
  if (tool.startsWith("browser__") || tool.startsWith("chrome__")) return "browser";
  // Any other connected (MCP) tool is a program IMPEX does not control: under a narrowed list it counts as "apps".
  if (!BY_TOOL[tool] && tool.includes("__")) return "apps";
  return BY_TOOL[tool];
}

/** Why a call may not run under these scopes, or undefined when it may. `scopes` undefined: no restriction was sent. */
export function scopeRefusal(scopes: readonly Scope[] | undefined, tool: string): string | undefined {
  if (!scopes) return undefined;
  const need = scopeOf(tool);
  if (!need || scopes.includes(need)) return undefined;
  return `Michael did not allow "${need}" on his computer for this job (${SCOPE_HELP[need]}), so ${tool} was not run. Do what can be done without it, or tell him it needs that permission: he allows it from his own chat with "allow pc ${need}".`;
}

/** Every scope is allowed: nothing narrower than the switch itself. */
export const allScopes = (s: readonly Scope[]): boolean => SCOPES.every((x) => s.includes(x));

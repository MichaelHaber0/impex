// Everything the window's HTTP API can do, and the way the owner does the same from iMessage (ADR-0145 addendum:
// "everything from iMessage"). The parity test fails when a /v1 route appears in the server without a line here, when a
// tool named here does not exist, or when a command named here is not in the chat hub. A new window feature therefore
// cannot ship without saying how the phone reaches it, or why it never should.
export type Way =
  | { via: "tools"; tools: string[] }
  | { via: "commands"; commands: string[] }
  | { via: "chat"; note: string } // the iMessage conversation itself does this
  | { via: "window-only"; why: string }; // a hard limit: nothing that would put a credential or a password in a text

const tools = (...t: string[]): Way => ({ via: "tools", tools: t });
const cmds = (...c: string[]): Way => ({ via: "commands", commands: c });
const chat = (note: string): Way => ({ via: "chat", note });
const only = (why: string): Way => ({ via: "window-only", why });

/** Keyed by the route as written in src/http/server.ts (a trailing slash: every route below it). */
export const WINDOW_PARITY: Record<string, Way> = {
  "/v1/login": chat("the paired phone number is the sign-in"),
  "/v1/ask": chat("every message is a request"),
  "/v1/react": chat("tapbacks need the Stable plan; replies and reactions as words work"),
  "/v1/prompts": chat("ask_michael questions arrive as messages and are answered by replying"),
  "/v1/inbox": chat("what IMPEX sends on its own is a message to the phone"),
  "/v1/steer": chat("a message sent while a task runs steers it; change-the-plan words stop and replace it"),
  "/v1/stop": cmds("/stop"),
  "/v1/halt": cmds("/halt", "/unhalt"),
  "/v1/full-access": chat("\"close full access\", said on the phone, closes it there and reaches the PC over this route (ADR-0404)"),
  "/v1/ops": cmds("/ops"),
  "/v1/restart": cmds("/reset"),
  "/v1/approvals": cmds("/approvals", "/approve", "/deny"),
  "/v1/sessions": cmds("/chats", "/switch", "/new"),
  "/v1/sessions/": cmds("/chats", "/switch", "/new"),
  "/v1/sessions/deleted": cmds("/deleted", "/restore"),
  "/v1/activity": tools("activity_history"),
  "/v1/state": tools("self_status", "capabilities", "system_health"),
  "/v1/overview": tools("list_goals", "list_schedules", "list_skills", "list_lessons", "list_connections", "recall", "workflow_manage"),
  "/v1/schedules": tools("list_schedules", "schedule_task", "cancel_schedule", "automation_preset"),
  "/v1/schedules/cancel": tools("cancel_schedule"),
  "/v1/schedules/reminders/done": tools("cancel_schedule"),
  "/v1/settings": tools("settings_show", "settings_change"),
  "/v1/manage": tools("start_goal", "cancel_goal", "resume_goal", "automation_preset", "workflow_manage", "forget", "memory_correct", "memory_confirm", "delete_skill", "forget_lesson", "connect_service", "disconnect_service", "connection_reconnect", "vault_status"),
  "/v1/account": only("the account's password is typed in the desktop app only, never in a text"),
  "/v1/vault": only("the vault's passphrase is typed in the window, never in a text; vault_status tells whether it is open"),
  "/v1/proposals": tools("proposals_show", "proposal_decide"),
  "/v1/memory/export": tools("memory_export"),
  "/v1/memory/import": tools("memory_request", "bring_memory"),
  "/v1/knowledge": tools("knowledge_find"),
  "/v1/knowledge/": tools("knowledge_forget"),
  "/v1/backups": tools("data_backup"),
  "/v1/backups/": tools("data_backup"),
  "/v1/costs": tools("cost_report"),
  "/v1/status": tools("setup_status"),
  "/v1/status/fix": tools("setup_fix"),
  "/v1/logs": tools("log_tail"),
  "/v1/models": tools("model_status"),
  "/v1/models/refresh": tools("refresh_models"),
  "/v1/models/key": tools("add_model_key"),
  "/v1/models/claude": only("the key of the organization that pays for Claude is typed in the window, never in a text; what it cost is answered in the chat (cost_report)"),
  "/v1/machine": tools("system_info"),
  "/v1/pc/file": only("the server's pc_do fetches a file a phone job's report named, over the bridge; the phone already receives the file in the chat"),
  "/v1/session-findings": only("the server's own review of a conversation, sent to this PC over the bridge for the executive controller (ADR-0185); no one types it"),
  "/v1/execution": tools("execution_plan"),
  "/v1/business": tools("business_overview", "business_setup", "business_report", "business_customers", "business_spend", "business_stop"),
  "/v1/business/": tools("business_overview", "business_setup", "business_report", "business_customers", "business_spend", "business_stop"),
  "/v1/browser": tools("web_go", "web_read", "web_act"),
  "/v1/browser/frame": chat("the picture of the page comes back as an image when asked"),
  "/v1/voice/transcribe": chat("voice notes are heard"),
  "/v1/voice/speak": chat("voice-note replies"),
  "/v1/connect/setup": only("a service's own sign-in page and API keys are opened from a link IMPEX sends; the key is typed there, never in a text"),
  "/v1/observe/setup": only("a watch-only connection's one-time setup page opens from a link IMPEX sends (observe_connect); the token is typed there, never in a text"),
  "/v1/imessage": only("linking a phone starts in the window, which shows the code that the phone then texts; ending it is also \"unlink my app\" in the chat (ADR-0519)"),
  "/v1/imessage/": only("the routes below it: link and test (ADR-0519)"),
  "/v1/imessage/link": only("the code is shown in the window and texted from the phone: both ends are needed (ADR-0519)"),
  "/v1/imessage/test": only("a test of the way from the window to the phone starts in the window (ADR-0519)"),
  "/v1/photon": only("the Photon line's own keys are set up in the window; a key is not sent over the line it opens"),
  "/v1/widget/pairing": only("pairing the phone widget shows a code on the window"),
  "/v1/widget/reminders": tools("list_schedules"),
  "/v1/push/key": chat("web push is the window's way of reaching a phone; iMessage is the push"),
  "/v1/push/subscribe": chat("web push is the window's way of reaching a phone; iMessage is the push"),
  "/v1/push/test": chat("web push is the window's way of reaching a phone; iMessage is the push"),
  "/v1/push/message/": chat("web push is the window's way of reaching a phone; iMessage is the push"),
  "/v1/wake": chat("the window's idle wake-up; not a feature"),
  "/v1/window": chat("how IMPEX and its desktop window find each other again; not a feature"),
  "/v1/wallpaper": chat("the window's background picture; not a feature"),
};

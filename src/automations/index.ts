// Automations IMPEX keeps up with by itself (ADR-0050). They are plain code on a timer: no model call, so they
// cost nothing and never get stuck behind a busy model.
// - Meeting heads-up: 15 minutes before an event on Michael's Google Calendar, a notification on his phone.
//   Only on the always-on server (IMPEX_PUBLIC_URL set), so two copies of IMPEX never tell him twice.
//   Michael removed calendar reminders (2026-11-25): IMPEX_MEETING_ALERTS=on brings it back; IMPEX_MEETING_LEAD_MIN changes the 15 minutes.
// - Log upkeep: data/log.jsonl is cut back to its newest part when it grows past 20 MB.
import fs from "node:fs";
import path from "node:path";
import type { App } from "../app.ts";
import { startEmailWatch } from "./email-watch.ts";
import { startSales } from "../business/engine.ts";
import { readSalesOps, startSalesOperations } from "../business/sales-runtime.ts";
import { startHealth } from "./health.ts";
import { BusinessRuntime } from "../business-os/runtime.ts";

const LOG_MAX = 20 * 1024 * 1024;
const LOG_KEEP = 8 * 1024 * 1024;

export function trimLog(file: string, max = LOG_MAX, keep = LOG_KEEP): boolean {
  let size = 0;
  try { size = fs.statSync(file).size; } catch { return false; }
  if (size <= max) return false;
  const fd = fs.openSync(file, "r");
  const buf = Buffer.alloc(keep);
  fs.readSync(fd, buf, 0, keep, size - keep);
  fs.closeSync(fd);
  const text = buf.toString("utf8");
  fs.writeFileSync(file, text.slice(text.indexOf("\n") + 1));
  return true;
}

interface CalEvent { id: string; summary?: string; location?: string; description?: string; hangoutLink?: string; conferenceData?: { entryPoints?: Array<{ entryPointType?: string; uri?: string }> }; attendees?: Array<{ email?: string; displayName?: string; self?: boolean }>; start?: { dateTime?: string } }

/** The heads-up text: what, when, where, who, and the link to join. */
export function headsUpText(e: CalEvent, now: number): string {
  const mins = Math.max(1, Math.round((Date.parse(e.start!.dateTime!) - now) / 60_000));
  const time = new Date(e.start!.dateTime!).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const link = e.hangoutLink ?? e.conferenceData?.entryPoints?.find((p) => p.entryPointType === "video")?.uri ?? (/(https:\/\/\S*(zoom\.us|teams\.microsoft|meet\.google)\S*)/.exec(`${e.location ?? ""} ${e.description ?? ""}`)?.[1]);
  const who = (e.attendees ?? []).filter((a) => !a.self).map((a) => a.displayName ?? a.email?.split("@")[0]).filter(Boolean).slice(0, 4);
  const about = (e.description ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
  return [`${e.summary ?? "An event"} at ${time}, in ${mins} min${e.location && !/^https?:/.test(e.location) ? ` · ${e.location}` : ""}.`, who.length ? `With ${who.join(", ")}.` : "", about && !link?.includes(about) ? about : "", link ? `Join: ${link}` : ""].filter(Boolean).join("\n");
}

/** Events starting within `leadMin` that have not been announced yet; marks them announced. */
export function dueHeadsUps(events: CalEvent[], announced: Record<string, string>, now: number, leadMin: number): CalEvent[] {
  const out: CalEvent[] = [];
  for (const e of events) {
    const at = e.start?.dateTime ? Date.parse(e.start.dateTime) : NaN; // all-day events have no time: skipped
    if (Number.isNaN(at) || at < now || at - now > leadMin * 60_000) continue;
    const key = `${e.id}@${e.start!.dateTime}`; // a moved event is announced again at its new time
    if (announced[key]) continue;
    announced[key] = new Date(now).toISOString();
    out.push(e);
  }
  return out;
}

// One runtime per app: the timer and a round the owner asks for share it, so two rounds never overlap.
const runtimes = new WeakMap<App, BusinessRuntime>();
export function businessRuntime(app: App): BusinessRuntime {
  let runtime = runtimes.get(app);
  if (!runtime) runtimes.set(app, runtime = newRuntime(app));
  return runtime;
}

function newRuntime(app: App): BusinessRuntime {
  return new BusinessRuntime(app.businessOs, {
    providers: app.businessProviders,
    notify: (text, critical, business) => void app.notifier.notify(text, { title: critical ? `${business}: needs you` : business, kind: "message" }).catch(() => app.logger.warn("business_notify_failed", { business })),
    log: (event, detail) => app.logger.warn(event, detail),
  });
}

function startBusinessOs(app: App): () => void {
  app.logger.info("business_os_started", { businesses: app.businessOs.ids().length });
  return businessRuntime(app).start();
}

export function startAutomations(app: App): void {
  const timers: NodeJS.Timeout[] = [];
  const logFile = path.join(app.config.dataDir, "log.jsonl");
  const upkeep = () => {
    try {
      if (trimLog(logFile)) app.logger.info("log_trimmed", {});
    } catch (e) {
      app.logger.warn("log_trim_failed", { detail: e instanceof Error ? e.message : String(e) });
    }
  };
  upkeep();
  timers.push(setInterval(upkeep, 6 * 3_600_000));

  const primary = Boolean(process.env.IMPEX_PUBLIC_URL?.trim());
  const stateFile = path.join(app.config.dataDir, "automations.json");
  let state: { announced: Record<string, string> } = { announced: {} };
  try { state = { announced: {}, ...JSON.parse(fs.readFileSync(stateFile, "utf8")) }; } catch { /* first run */ }
  // Calendar "Starting soon" reminders are off: Michael removed them (2026-11-25). IMPEX_MEETING_ALERTS=on brings them back.
  const meetingAlerts = process.env.IMPEX_MEETING_ALERTS === "on";
  if (primary && app.googleToken && meetingAlerts) {
    const lead = Number(process.env.IMPEX_MEETING_LEAD_MIN) || 15;
    const token = app.googleToken;
    const check = async () => {
      try {
        const now = Date.now();
        const url = `https://www.googleapis.com/calendar/v3/calendars/primary/events?singleEvents=true&orderBy=startTime&maxResults=20&timeMin=${new Date(now).toISOString()}&timeMax=${new Date(now + (lead + 5) * 60_000).toISOString()}`;
        const res = await fetch(url, { headers: { authorization: `Bearer ${await token()}` }, signal: AbortSignal.timeout(20_000) });
        if (!res.ok) throw new Error(`Google Calendar answered HTTP ${res.status}`);
        const events = ((await res.json()) as { items?: CalEvent[] }).items ?? [];
        const due = dueHeadsUps(events, state.announced, now, lead);
        for (const e of due) await app.notifier.notify(headsUpText(e, now), { title: "Starting soon", kind: "message" });
        // Forget announcements older than two days.
        for (const [k, at] of Object.entries(state.announced)) if (now - Date.parse(at) > 2 * 86_400_000) delete state.announced[k];
        if (due.length) fs.writeFileSync(stateFile, JSON.stringify(state, null, 2));
      } catch (e) {
        app.logger.warn("meeting_alert_failed", { detail: e instanceof Error ? e.message : String(e) });
      }
    };
    void check();
    timers.push(setInterval(() => void check(), 60_000));
  }
  // Important mail becomes a banner (ADR-0059); IMPEX_EMAIL_ALERTS=off turns it off. Independent of the calendar.
  const emailAlerts = primary && Boolean(app.gmail) && process.env.IMPEX_EMAIL_ALERTS !== "off";
  if (emailAlerts) {
    const st = state as { announced: Record<string, string>; seen?: Record<string, string> };
    st.seen ??= {};
    const stop = startEmailWatch(app, st as { seen: Record<string, string> }, () => { try { fs.writeFileSync(stateFile, JSON.stringify(state, null, 2)); } catch { /* next time */ } });
    app.onClose(stop);
  }
  if (primary) app.logger.info("automations_started", { meetingAlerts: meetingAlerts && Boolean(app.googleToken), emailAlerts });
  // The daily health check (ADR-0070): a message only when something needs attention.
  if (process.env.IMPEX_HEALTH !== "off") app.onClose(startHealth(app));
  // The Saunders Wholesale outreach (ADR-0064): only on the server, only when switched on.
  if (primary && process.env.IMPEX_SALES_OPERATIONS === "on") {
    try {
      const settings = readSalesOps(app.config.dataDir);
      if (settings) app.onClose(startSalesOperations(app, settings));
      else app.logger.warn("sales_operations_config_missing", {});
    } catch (error) {
      app.logger.warn("sales_operations_start_failed", { error: error instanceof Error ? error.name : "unknown" });
    }
  } else if (primary && process.env.IMPEX_SALES === "on") app.onClose(startSales(app));
  // The Business OS (ADR-0091): off unless switched on for this machine. Switch it on on one machine only.
  // It keeps its own CRM, queue and suppression list, separate from the legacy outreach ledger, so with a legacy
  // engine switched on both could mail the same prospect. The owner's explicit legacy switch wins and the Business OS
  // waits (audit E-30); switch the legacy engine off (docs/business-os.md step 6) to let the Business OS run.
  const legacyOutreach = primary && (process.env.IMPEX_SALES_OPERATIONS === "on" || process.env.IMPEX_SALES === "on");
  if (process.env.IMPEX_BUSINESS_OS === "on") {
    if (legacyOutreach) app.logger.warn("business_os_held_by_legacy_outreach", { detail: "IMPEX_SALES or IMPEX_SALES_OPERATIONS is on, so the Business OS was not started: two outreach engines must not run at once." });
    else app.onClose(startBusinessOs(app));
  }
  for (const t of timers) t.unref();
  app.onClose(() => timers.forEach(clearInterval));
}

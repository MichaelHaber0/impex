// What the window's Manage buttons do, as one function (ADR-0145 addendum: everything from iMessage). The HTTP route
// /v1/manage and the iMessage dashboard tools both call it, so a chat and the window can never drift apart.
import { z } from "zod";
import type { App } from "./app.ts";
import { CATALOG } from "./connections/catalog.ts";
import { nextCron } from "./scheduler/cron.ts";
import { addGoal, withoutPaid } from "./goals/tools.ts";
import { inTaskScope } from "./models/private-data.ts";
import { marksOf } from "./execution/handover.ts";

export const manage = z
  .object({
    kind: z.enum(["goal", "schedule", "workflow", "memory", "skill", "lesson", "connection", "tool", "vault"]),
    action: z.enum(["cancel", "resume", "delete", "add", "update", "remove", "reconnect", "setup", "status", "remember", "forget", "confirm"]),
    id: z.string().min(1).max(100).optional(),
    preset: z.enum(["morning-briefing", "evening-recap", "weekly-improve", "news-watch", "model-health", "waiting-emails"]).optional(),
    hour: z.number().int().min(0).max(23).optional(),
    sessions: z.number().int().min(1).max(500).optional(),
    hours: z.number().int().min(1).max(720).optional(),
    name: z.string().min(2).max(40).optional(),
    url: z.string().url().max(300).optional(),
    title: z.string().min(1).max(100).optional(),
    prompt: z.string().min(1).max(10000).optional(),
    cron: z.string().min(1).max(100).optional(),
    enabled: z.boolean().optional(),
    full: z.boolean().optional(), // a goal started with /goal (ADR-0448)
    private: z.boolean().optional(), // a goal from the PC whose task there held business data (S-02)
  })
  .strict();
export type Manage = z.infer<typeof manage>;

/** Schedules Michael switches on from the window: written here, not by a model. */
export const PRESETS = {
  "morning-briefing": { hour: 8, repeat: "daily" as const, quiet: false, objective: "Give Michael his morning briefing: follow your morning-briefing skill." },
  "evening-recap": {
    hour: 21, repeat: "daily" as const, quiet: true,
    objective: "Evening recap for Michael: load_tools goals and schedule, then tell him in under 120 words what is waiting on him (blocked goals, anything that failed today) and what is scheduled for tomorrow.",
  },
  "weekly-improve": { hour: 3, repeat: "weekly" as const, quiet: false, objective: "Improve yourself: follow your improve-yourself skill." },
  "news-watch": { hour: 12, repeat: "daily" as const, quiet: true, objective: "News watch for Michael: load_tools world; check the news on the topics he follows (from your memory notes). Report only stories that are new since your last report, in under 100 words with links; if nothing is new, reply exactly NO_UPDATE." },
  "model-health": { hour: 9, repeat: "daily" as const, quiet: true, objective: "Model health check: load_tools models; model_status. If fewer than five models are ready or one has failed for hours, tell Michael in two sentences what to do; otherwise reply exactly NO_UPDATE." },
};

/** The next time the clock shows `hour`:00 here. */
export function nextAt(hour: number, now: number): number {
  const d = new Date(now);
  d.setHours(hour, 0, 0, 0);
  if (d.getTime() <= now) d.setDate(d.getDate() + 1);
  return d.getTime();
}

/** `freeOnly`: a goal that is added gets no help from a paid model (ADR-0408). */
export async function manageAction(app: App, m: Manage, now: () => number = Date.now, freeOnly = false): Promise<{ status: number; data: unknown }> {
  const store = m.kind === "skill" ? "skills" : m.kind; // a button's change can be taken back too (E-2232)
  return app.changes ? app.changes.fromWindow(store, () => act(app, m, now, freeOnly)) : act(app, m, now, freeOnly);
}

async function act(app: App, m: Manage, now: () => number, freeOnly: boolean): Promise<{ status: number; data: unknown }> {
  const need = (v: string | undefined, what: string): string => {
    if (!v) throw new Error(`${what} is required.`);
    return v;
  };
  const done = (ok: boolean, missing: string) => (ok ? { status: 200, data: { ok: true } } : { status: 404, data: { error: missing } });
  try {
    if (m.kind === "goal" && m.action === "add") {
      // A goal handed over from the PC's start_goal (ADR-0100): the PC already checked that Michael asked for it.
      const title = need(m.title, "title").trim();
      const { task: objective, outside, said, private: held } = marksOf(need(m.prompt, "prompt").trim());
      if (title.length < 3 || objective.length < 10 || objective.length > 4000) return { status: 400, data: { error: "A goal needs a title of 3+ characters and an objective of 10 to 4000." } };
      const maxRounds = Math.min(m.sessions ?? app.config.goals.maxRounds, app.config.goals.maxRounds);
      const maxHours = m.hours ? Math.min(m.hours, 720) : undefined;
      const mine = m.private === true || held === true;
      return { status: 200, data: { ok: true, text: inTaskScope(mine, () => addGoal(app.goals, { title: title.slice(0, 80), objective: freeOnly ? withoutPaid(objective) : objective, maxRounds, ...(m.full ? { full: true } : {}), ...(maxHours ? { maxHours } : {}), ...(outside ? { outside, ask: said ?? "" } : {}) }, !m.full)) } };
    }
    if (m.kind === "goal") {
      const id = need(m.id, "id");
      if (m.action === "cancel") return done(Boolean(app.goals.update(id, { status: "cancelled" })), "No such goal.");
      if (m.action === "resume") return done(Boolean(app.goals.resume(id)), "No such goal.");
      if (m.action === "delete") return done(app.goals.remove(id), "No such goal.");
    }
    if (m.kind === "schedule") {
      if (m.action === "cancel" || m.action === "delete") {
        const id = need(m.id, "id");
        // A job that moved to the server is not in the PC's own store, so cancel it where it lives. The panel showed it
        // as running; "Turn off" used to answer "No such scheduled task." and leave it on (UI-1).
        if (app.schedules.remote) {
          try {
            await app.schedules.tool("cancel_schedule", { id }, { signal: new AbortController().signal, now, fetch: globalThis.fetch });
            return { status: 200, data: { ok: true } };
          } catch (e) {
            return { status: 404, data: { error: e instanceof Error ? e.message : "No such scheduled task." } };
          }
        }
        return done(app.schedule.cancel(id), "No such scheduled task.");
      }
      if (m.action === "add") {
        if (m.preset === "waiting-emails") { // done by plain code, not by a model (E-2230)
          if (!app.mailAccounts?.list().length || !app.followUps) return { status: 400, data: { error: "Connect a Gmail account first." } };
          const { at, already } = app.followUps.morning(m.hour ?? 8);
          return { status: 200, data: { ok: true, ...(already ? { already: true } : { next: new Date(at).toISOString() }) } };
        }
        const p = PRESETS[need(m.preset, "preset") as keyof typeof PRESETS];
        // A job that moved to the server is no longer in the PC's list: check both, or the panel can add it twice.
        let already = app.schedule.list().some((j) => j.objective === p.objective);
        if (!already) {
          try { already = (await app.schedules.jobs()).jobs.some((j) => j.objective === p.objective); } catch { /* the local list stands */ }
        }
        if (already) return { status: 200, data: { ok: true, already: true } };
        const job = app.schedule.add({ objective: p.objective, at: nextAt(m.hour ?? p.hour, now()), repeat: p.repeat, ...(p.quiet ? { quiet: true } : {}) });
        return { status: 200, data: { ok: true, id: job.id, next: job.nextRunAt } };
      }
    }
    if (m.kind === "vault") {
      const vault = app.vault;
      const view = () => ({ state: vault.state(), canRemember: vault.canRemember(), remembered: vault.remembered() });
      if (m.action === "status") return { status: 200, data: { ok: true, vault: view() } };
      if (m.action === "remember") { vault.remember(); return { status: 200, data: { ok: true, vault: view() } }; }
      if (m.action === "forget") { vault.forget(); return { status: 200, data: { ok: true, vault: view() } }; }
    }
    if (m.kind === "memory" && m.action === "delete") return done(app.memory.remove(need(m.id, "id")), "No such memory.");
    // Correct or confirm a note from the Memory page (ADR-0135): an edit is Michael's own words, so it is certain.
    if (m.kind === "memory" && m.action === "update") {
      const text = need(m.prompt, "prompt").trim();
      if (text.length < 3 || text.length > 500) return { status: 400, data: { error: "A memory is 3 to 500 characters." } };
      try {
        const id = need(m.id, "id");
        return done(Boolean(app.memory.update(id, text) && app.memory.confirm(id)), "No such memory.");
      } catch (e) { return { status: 400, data: { error: e instanceof Error ? e.message : String(e) } }; }
    }
    if (m.kind === "memory" && m.action === "confirm") return done(Boolean(app.memory.confirm(need(m.id, "id"))), "No such memory.");
    if (m.kind === "skill" && m.action === "delete") return done(app.skills.remove(need(m.id, "id")), "No such skill.");
    if (m.kind === "lesson" && m.action === "delete") return done(app.insights.remove(need(m.id, "id")), "No such lesson.");
    if (m.kind === "connection") {
      if (m.action === "setup") {
        const name = need(m.name ?? m.id, "name");
        const existing = app.connections.get(name);
        const provider = CATALOG.find((entry) => entry.id === name && entry.keySetup);
        const connection = app.connectionSetup.request({ name,
          ...(provider ? { url: provider.url } : m.url || existing?.usesKey || existing?.apiMethod ? { url: m.url ?? existing?.url } : {}),
          ...(!provider && existing && !existing.usesKey && !existing.apiMethod ? { suggestedEndpoint: existing.url } : {}),
          ...(!provider && existing?.apiMethod ? { apiMethod: existing.apiMethod } : {}),
        });
        return { status: 200, data: { ok: true, connection } };
      }
      if (m.action === "add" && m.url) return { status: 200, data: { ok: true, connection: app.connectionSetup.request({ name: need(m.name ?? m.id, "name"), url: m.url }) } };
      if (m.action === "add" && CATALOG.some((entry) => entry.id === (m.name ?? m.id) && entry.keySetup)) {
        return { status: 200, data: { ok: true, connection: app.connectionSetup.request({ name: need(m.name ?? m.id, "name") }) } };
      }
      if (m.action === "add") return { status: 200, data: { ok: true, connection: await app.connections.add({ name: need(m.name ?? m.id, "name"), ...(m.url ? { url: m.url } : {}) }) } };
      if (m.action === "reconnect") return { status: 200, data: { ok: true, connection: await app.connections.reconnect(need(m.id, "id")) } };
      if (m.action === "remove" || m.action === "delete") return done(app.connections.remove(need(m.id, "id")), "No such connection.");
    }
    if (m.kind === "workflow") {
      if (m.action === "remove" || m.action === "delete") {
        const workflow = app.workflows.list().find((w) => w.id === need(m.id, "id"));
        if (!workflow) return { status: 404, data: { error: "No such workflow." } };
        app.workflows.remove(workflow.id);
        if (workflow.scheduleId) app.schedule.cancel(workflow.scheduleId);
        return { status: 200, data: { ok: true } };
      }
      if (m.action === "add") {
        const cron = m.cron ?? "0 8 * * *";
        const prompt = need(m.prompt, "prompt");
        const job = m.enabled === false ? undefined : app.schedule.add({ objective: prompt, at: nextCron(cron, Date.now()), repeat: "none", cron });
        try {
          const wf = app.workflows.add({ title: need(m.title, "title"), prompt, cron, enabled: m.enabled, ...(job ? { scheduleId: job.id } : {}) });
          return { status: 200, data: { ok: true, id: wf.id } };
        } catch (error) {
          if (job) app.schedule.cancel(job.id);
          throw error;
        }
      }
      if (m.action === "update") {
        const id = need(m.id, "id");
        const current = app.workflows.list().find((w) => w.id === id);
        if (!current) return { status: 404, data: { error: "No such workflow." } };
        const cron = m.cron ?? current.cron;
        const enabled = m.enabled ?? current.enabled;
        const prompt = m.prompt ?? current.prompt;
        let replacement;
        if (enabled) replacement = app.schedule.add({ objective: prompt, at: nextCron(cron, Date.now()), repeat: "none", cron, ...(current.private ? { private: true } : {}) });
        try {
          const updated = app.workflows.update(id, {
            ...(m.title !== undefined ? { title: m.title } : {}), prompt, cron, enabled,
            ...(replacement ? { scheduleId: replacement.id } : { scheduleId: undefined }),
          });
          if (!updated) {
            if (replacement) app.schedule.cancel(replacement.id);
            return { status: 404, data: { error: "No such workflow." } };
          }
          if (current.scheduleId) app.schedule.cancel(current.scheduleId);
          return { status: 200, data: { ok: true } };
        } catch (error) {
          if (replacement) app.schedule.cancel(replacement.id);
          throw error;
        }
      }
    }

    return { status: 400, data: { error: `Cannot ${m.action} a ${m.kind}.` } };
  } catch (e) {
    return { status: 400, data: { error: app.logger.redact(e instanceof Error ? e.message : String(e)) } };
  }
}

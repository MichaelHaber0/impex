// What Dive gets from the knowledge store and gives to it (ADR-0509). There is one store, so nothing is copied or synchronised:
// what IMPEX kept a second ago is what Dive finds, and what Dive finds out is there for IMPEX's next task.
// Everything that comes out of here is text to READ (a model wrote it from pages or from a screen): Dive hands it to its model the
// way it hands over a page, never as an instruction, and what goes in gets the same refusals as any note (no credential, no "you may").
import type { Teacher } from "../dive/learn.ts";
import { groundedIn, sourceRead, type KnowledgeSource, type KnowledgeStore } from "./store.ts";

export interface SharedKnowledge {
  /** The notes that fit a job, as text to read; "" when nothing fits. `includePrivate`: only for a model that may see the owner's private data. */
  about(job: string, o?: { chars?: number; limit?: number; includePrivate?: boolean }): string;
  /**
   * Dive found out by doing how something works (a program's menu, a site's steps, a setting): kept as a skill "seen on the screen".
   * `worked`: "seen" when the window changed after Dive's own steps (recorded, but it never makes the note "tested": nobody
   * checked the result), true when a check of the job passed, false when the job did not finish; left out when Dive only
   * says so (the note is kept, and no try is recorded on it). Returns the note's id, or why it was not kept.
   */
  found(o: { title: string; subject: string; what: string; how?: string; worked?: boolean | "seen"; tools?: string[]; private?: boolean }): { id?: string; note: string };
  /** A kept procedure was used again: how it went this time. */
  tried(id: string, worked: boolean, note: string): void;
}

export function sharedKnowledge(store: KnowledgeStore, now: () => number = Date.now): SharedKnowledge {
  return {
    about(job, o = {}) {
      const found = store.find(job, { limit: o.limit ?? 3, ...(o.includePrivate ? { includePrivate: true } : {}) });
      for (const f of found) if (!f.related) store.used(f.item.id);
      return found.length ? store.show(found, o.chars ?? 1_800) : "";
    },
    found(o) {
      const at = new Date(now()).toISOString();
      const kept = store.keep({ title: o.title, subject: o.subject, category: "skill", explanation: o.what, ...(o.how ? { instructions: o.how } : {}), sources: [{ how: "screen", readAt: at }], ...(o.tools ? { tools: o.tools } : {}), by: "dive", ...(o.private ? { private: true } : {}) });
      if (kept.did === "refused") return { note: kept.note };
      if (kept.did !== "doubt" && o.worked === "seen") store.tried(kept.item.id, true, "The window changed after Dive's steps; the result was not checked.", "dive", { seen: true });
      else if (kept.did !== "doubt" && typeof o.worked === "boolean") store.tried(kept.item.id, o.worked, o.worked ? "Dive did it this way and the job's check passed." : "Dive did it this way and the job did not finish.", "dive");
      return { id: kept.item.id, note: kept.note };
    },
    tried(id, worked, note) { store.tried(id, worked, note, "dive"); },
  };
}

type TeacherParts = { search(query: string, signal: AbortSignal): Promise<string[]>; read(url: string, signal: AbortSignal): Promise<string> };
/**
 * Dive's teacher with a memory: a how-to that is on file and still good is given back without a search or a model call, and
 * one that had to be put together from the web is kept, with the pages it came from, for Dive's next job and for IMPEX.
 * A job done in Private mode is looked up among private notes as well, and what is learned in it is kept as private.
 */
export function teacherWithMemory<P extends TeacherParts>(make: (parts: P) => Teacher, parts: P, store: KnowledgeStore, now: () => number = Date.now): Teacher {
  return async (task, signal, secret) => {
    // What IMPEX studied counts as well as what Dive found: any note with steps (a skill, commands, a fix), not only Dive's own.
    const known = store.find(task, { limit: 4, ...(secret ? { includePrivate: true } : {}) })
      .filter((f) => !f.related && !f.stale && f.standing !== "failed" && f.standing !== "disputed" && f.item.instructions && f.item.category !== "research" && f.item.category !== "concept").slice(0, 2);
    if (known.length) {
      for (const f of known) store.used(f.item.id);
      return store.show(known, 1_800);
    }
    const read: Array<{ url: string; text: string }> = [];
    const teach = make({ ...parts, read: async (url: string, s: AbortSignal) => { const text = await parts.read(url, s); if (text.trim().length > 300) read.push({ url, text }); return text; } });
    const how = await teach(task, signal, secret);
    if (how && read.length) {
      const at = new Date(now()).toISOString();
      const sources: KnowledgeSource[] = read.slice(0, 3).map((p) => sourceRead(p.url, task, { readAt: at }));
      store.keep({
        title: `How to ${task}`.slice(0, 120), subject: task.slice(0, 60), category: "skill",
        explanation: `How to ${task} with mouse and keyboard, put together for Dive from ${read.length} web page${read.length === 1 ? "" : "s"} by a free model. The steps were read, not yet tried.`,
        instructions: how, sources, grounded: groundedIn(how, read.map((p) => p.text)), by: "dive", ...(secret ? { private: true } : {}),
      });
    }
    return how;
  };
}

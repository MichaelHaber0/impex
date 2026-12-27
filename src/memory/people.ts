// Yearly days and whom Michael wants to stay in touch with (ADR-0433), kept in data/people.json. Who somebody is comes from his
// contacts: a new name there is a new name here, and a mail, call or meeting noted there counts as being in touch.
import fs from "node:fs";
import path from "node:path";
import { jsonFile } from "../shared/json-store.ts";
import { heAsksTo } from "../shared/asks-change.ts";
import { localZone } from "../shared/local-time.ts";
import { nobody, peopleDue, peopleShape, peopleToday, peopleTools, type People } from "../shared/people-tools.ts";
import { touched } from "../shared/people-dates.ts";
import { plainWords } from "../shared/which-one.ts";
import { NotAttempted } from "../tools/outcome.ts";
import type { Tool, ToolContext } from "../tools/registry.ts";
import { CONTACTS_GROUP, type ContactStore } from "./contacts.ts";

export function createPeople(file: string, contacts: Pick<ContactStore, "list">, warn?: (detail: string) => void) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const disk = jsonFile<People>(file, { holds: "yearly days and people to keep in touch with", indent: 1, ...(warn ? { warn } : {}), parse: (data) => peopleShape.parse(data) as People, empty: nobody });
  let kept = disk.read();
  const store = {
    /** With the names his contacts have now, and when he was last in touch by what is noted there. */
    read(): People {
      const known = new Map(contacts.list().map((c) => [c.id, c]));
      return {
        ...kept,
        dates: kept.dates.map((d) => { const c = d.ref ? known.get(d.ref) : undefined; return c ? { ...d, who: c.name } : d; }),
        touch: kept.touch.map((t) => {
          const c = t.ref ? known.get(t.ref) : undefined, at = Date.parse(c?.lastContact?.at ?? "");
          return !c ? t : { ...(at > (t.last?.at ?? 0) ? touched(t, at, c.lastContact!.how) : t), name: c.name };
        }),
      };
    },
    write(p: People): void { kept = p; disk.write(p); },
    /** What there is to say now, as one text. `said` writes down that it went out. */
    dueNow(now: number, zone = localZone()): { text: string; key: string; private: true; said(): void } | undefined {
      const p = store.read(), due = peopleDue(p, now, zone);
      if (!due) return undefined;
      if (!due.text) { store.write(due.said); return undefined; }
      return { text: due.text, key: `people\n${due.text}`, private: true, said: () => store.write(due.said) };
    },
    /** For his summary of the day. */
    today: (now: number, zone = localZone()): string[] => peopleToday(store.read(), now, zone),
  };
  return store;
}
export type PeopleStore = ReturnType<typeof createPeople>;

const inWords = (t: string): string[] => plainWords(t).split(" ").filter((w) => w.length > 2 || /\d/.test(w));

export function ownerPeopleTools(store: PeopleStore, contacts: ContactStore): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const t = peopleTools({
    now: (ctx) => ctx.now?.() ?? Date.now(), zone: () => localZone(), read: () => store.read(), write: (p) => store.write(p),
    person(said) {
      const c = contacts.resolve(said), several = c ? [] : contacts.named(said);
      if (several.length > 1) throw new NotAttempted(`Nothing written down: “${said}” fits ${several.slice(0, 6).map((x) => x.name).join(" and ")}. Ask him which one he means.`);
      return c ? { name: c.name, ref: c.id } : { name: said.replace(/\s+/g, " ").replace(/^my /i, "your ") };
    },
    own(words, ctx: ToolContext) { const his = new Set(inWords(ctx.said ?? "")), all = words.flatMap(inWords); return !ctx.tainted || (all.length > 0 && all.every((w) => his.has(w))); },
    asked(act, names, ctx) {
      const not = ctx.tainted ? names.find((n) => !heAsksTo(act, ctx.said, n)) : undefined;
      if (not !== undefined) throw new NotAttempted(`Nothing changed: this task read what others wrote, and Michael did not ask for this about “${not}” himself.`);
    },
    met(p, how, ctx) { if (p.ref && contacts.list().some((c) => c.id === p.ref)) contacts.note(p.ref, `In touch: ${how}`, { how, about: "he said so" }, ctx.tainted === true); },
  });
  return [t.dates, t.touch].map((x) => ({ ...x, group: CONTACTS_GROUP, privateOutput: true, keepsText: true }));
}

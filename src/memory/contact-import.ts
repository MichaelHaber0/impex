// "Import my contacts from contacts.vcf", "export my contacts for my phone" (ADR-0434).
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { readChecked } from "../shell/opened.ts";
import { inWorkspace } from "../tools/builtin/data.ts";
import { isSensitivePath } from "../tools/builtin/pc.ts";
import { thirdPartyIn } from "../tools/builtin/trust.ts";
import { NotAttempted } from "../tools/outcome.ts";
import type { Tool, ToolContext } from "../tools/registry.ts";
import { cardsOf, readContacts, tableOf } from "./contact-files.ts";
import { CONTACTS_GROUP, unconfirmedNumber, type ContactStore } from "./contacts.ts";
import type { PeopleStore } from "./people.ts";

const MAX_BYTES = 30 * 1024 * 1024, MOST_DAYS = 2_000;
const importInput = z.object({
  file: z.string().trim().min(1).max(500).optional().describe("The .vcf or .csv file from a phone, Google or Outlook."),
  dry_run: z.boolean().optional().describe("true: only say what it would change."),
  tag: z.string().trim().min(1).max(40).optional().describe("A tag for all of them, if he asks for one."),
  undo: z.boolean().optional().describe("true, without file: take away again what the last import added."),
}).strict();
const exportInput = z.object({
  format: z.enum(["vcf", "csv"]).optional().describe("vcf (default) for a phone, csv for a table or Google."),
  query: z.string().trim().min(1).max(100).optional().describe("Only those with this tag, company or name."),
}).strict();

export interface ContactFileOptions {
  store: ContactStore; people: PeopleStore; workspace: string;
  /** Keeps a made file as one of his, which his chat sends him with the answer. */
  keep(f: { name: string; mime: string; bytes: Buffer; outside: boolean }): { text: string; artifact: { name: string; path: string } };
}

export function contactFileTools({ store, people, workspace, keep }: ContactFileOptions): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const n = (count: number, what: string) => `${count.toLocaleString("en-US")} ${what}`;
  const importer: Tool<z.infer<typeof importInput>> = {
    name: "contact_import",
    description: "Add the contacts of a file (.vcf or .csv from a phone, Google or Outlook) to Michael's. Who is there already gets what is missing; nothing is replaced.",
    risk: "reversible", group: CONTACTS_GROUP, privateOutput: true, untrustedOutput: true,
    untrustedFor: (i) => typeof i.file === "string" && thirdPartyIn(workspace, inWorkspace(workspace, i.file)),
    riskFor: (i) => (i.file !== undefined && isSensitivePath(inWorkspace(workspace, i.file)) ? "consequential" : "reversible"),
    input: importInput,
    async run(i, ctx: ToolContext) {
      if (i.undo) {
        if (i.file) throw new NotAttempted("Nothing changed: undo takes no file.");
        const u = store.undoImport();
        if (!u) throw new NotAttempted("Nothing changed: no contacts came from a file.");
        const gone = new Set(u.ids), p = people.read();
        if (p.dates.some((d) => d.ref && gone.has(d.ref))) people.write({ ...p, dates: p.dates.filter((d) => !d.ref || !gone.has(d.ref)) });
        return `Taken away again: ${n(u.gone, "contacts")} of the last import.${u.kept ? ` ${n(u.kept, "of them were")} changed since, so they stay.` : ""} What it added to people who were there before stays too.`;
      }
      if (!i.file) throw new NotAttempted("Nothing imported: say which file.");
      const file = inWorkspace(workspace, i.file), name = path.basename(file), size = fs.statSync(file, { throwIfNoEntry: false });
      if (!size?.isFile()) throw new NotAttempted(`Nothing imported: there is no file ${file}. Ask him to send it here, or where it is.`);
      if (size.size > MAX_BYTES) throw new NotAttempted("Nothing imported: that file is larger than 30 MB.");
      let read; try { read = readContacts(readChecked(file)); } catch (e) { throw new NotAttempted(`Nothing imported: I could not read ${name}: ${e instanceof Error ? e.message : "unknown"}.`); }
      if (!read.contacts.length) throw new NotAttempted(`Nothing imported: there is nobody with a name in ${name}.`);
      const outside = ctx.tainted === true || importer.untrustedFor!(i), r = store.importAll(read.contacts, { outside, tag: i.tag, dry: i.dry_run });
      // Birthdays are kept as yearly days without a reminder: hundreds of texts a year are not what "import" asks for.
      const p = people.read(), has = new Set(p.dates.filter((d) => d.label === "birthday").map((d) => d.ref ?? "")), days = read.contacts.flatMap((c, k) => {
        const w = r.who[k]!;
        if (!c.birthday || has.has(w.id)) return [];
        has.add(w.id);
        return [{ id: randomUUID(), who: w.name, ref: w.id, label: "birthday", ...c.birthday, lead: [], since: ctx.now?.() ?? Date.now(), ...(outside ? { outside: true as const } : {}) }];
      }).slice(0, Math.max(0, MOST_DAYS - p.dates.length));
      if (days.length && !i.dry_run) people.write({ ...p, dates: [...p.dates, ...days] });
      const example = r.fresh.slice(0, 3).map((id) => { const k = r.who.findIndex((w) => w.id === id), c = read.contacts[k]!; return [c.name, c.phones[0] ?? c.emails[0]].filter(Boolean).join(", "); });
      return [
        `${i.dry_run ? `Nothing is changed yet. ${name} would give` : `Imported ${name}`}: ${n(r.added, "added")}, ${n(r.merged, "merged into people who were there")}, ${n(r.same, "already there with nothing new")}${read.nameless ? `, ${n(read.nameless, "skipped (no name)")}` : ""}.`,
        example.length ? `For example: ${example.join("; ")}.` : "",
        days.length ? `${n(days.length, days.length > 1 ? "birthdays" : "birthday")} ${i.dry_run ? "would be " : ""}kept, without reminders: he says for whom he wants one.` : "",
        read.lost.length ? `Left out: ${read.lost.join("; ")}.` : "",
        outside && !i.dry_run && r.added + r.merged ? "The addresses and numbers are marked as coming from that file: before the first mail or text to one of them he is asked." : "",
        !i.dry_run && r.added ? "“Undo the import” takes the new ones away again." : "",
      ].filter(Boolean).join("\n");
    },
  };

  const exporter: Tool<z.infer<typeof exportInput>> = {
    name: "contact_export",
    description: "Michael's contacts as a file for his phone (.vcf) or a table (.csv). It goes to his chat with your answer. Notes stay here.",
    risk: "reversible", repeatSafe: true, contained: true, group: CONTACTS_GROUP, privateOutput: true, input: exportInput,
    async run({ format = "vcf", query }) {
      const q = query?.toLowerCase(), all = store.list(), tagged = q ? all.filter((c) => c.tags.some((t) => t.toLowerCase() === q)) : all;
      const some = (tagged.length ? tagged : store.find(query!, 500)).toSorted((a, b) => a.name.localeCompare(b.name));
      if (!some.length) throw new NotAttempted(all.length ? `Nothing exported: no contact matches “${query}”.` : "Nothing exported: no contacts are saved yet.");
      const days = new Map(people.read().dates.filter((d) => d.ref && d.label === "birthday").map((d) => [d.ref!, d])), files = some.map((c) => ({ ...c, birthday: days.get(c.id) }));
      const doubtful = some.reduce((sum, c) => sum + c.phones.filter((p) => unconfirmedNumber(c, p)).length + new Set([...(c.outsideEmails ?? []), ...(c.unsureEmails ?? [])]).size, 0);
      const made = keep({ name: `contacts.${format}`, mime: format === "vcf" ? "text/vcard" : "text/csv", bytes: format === "vcf" ? cardsOf(files) : tableOf(files), outside: doubtful > 0 });
      return { ...made, private: true, text: `${made.text}\n${n(some.length, some.length > 1 ? "contacts" : "contact")}, with names, numbers, addresses, company and birthday; the notes about them are not in it.${doubtful ? ` ${n(doubtful, "addresses or numbers")} in it were never confirmed by him.` : ""}` };
    },
  };
  return [importer, exporter];
}

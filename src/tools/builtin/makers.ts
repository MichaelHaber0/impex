// Small programs, moving pictures, sounds, calendar events and contact cards on Michael's own line (ADR-0400, E-1846, E-1847, E-1857). The rules are shared with the
// public line (src/shared/cards.ts, text-files.ts, program.ts); here a made file becomes an artifact of his, which his chat sends
// him with the answer. Nothing else is touched, so none of these asks first.
import { contactFile, contactsInput, eventFile, eventsInput, type CardFile } from "../../shared/cards.ts";
import { localZone } from "../../shared/local-time.ts";
import { ONLY_SVG, pictureFor } from "../../shared/svg-check.ts";
import { textFile } from "../../shared/text-files.ts";
import { NotAttempted } from "../outcome.ts";
import type { Tool } from "../registry.ts";
import { animationTool } from "./animation.ts";
import { artifactName, storeArtifact } from "./artifacts.ts";
import { programTool } from "./program.ts";
import { soundTool } from "./sounds.ts";

export const PROGRAM_GROUP = "program";
export const PROGRAM_DESCRIPTION = "puzzles, simulations, picks";
export const MOVING_GROUP = "moving";
export const MOVING_DESCRIPTION = "GIFs, short videos, sounds";
export const CARDS_GROUP = "cards";
export const CARDS_DESCRIPTION = "calendar and contact files";

const INSTEAD = { docx: "write_document", doc: "write_document", pdf: "write_document", xlsx: "data_table", xls: "data_table", ics: "make_event", vcf: "make_contact", gif: "make_animation", mp4: "make_animation", mp3: "make_sound", wav: "make_sound" };
/** A wrong date or number is refused before anything is made. */
const checked = <T>(make: () => T): T => { try { return make(); } catch (e) { throw new NotAttempted(e instanceof Error ? e.message : String(e)); } };
const first = async <T>(make: () => Promise<T>): Promise<T> => { try { return await make(); } catch (e) { throw new NotAttempted(e instanceof Error ? e.message : String(e)); } };

/** `said`: what Michael wrote for this task; a program works on it without the model copying it. */
export function ownerMakers(o: { dataDir: string; said: () => string }): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const keep = (f: { name: string; mime: string; bytes: Buffer }) => {
    const name = artifactName(f.name), { path } = storeArtifact(o.dataDir, { name, bytes: f.bytes, contentType: f.mime, tenant: "owner" });
    return { text: `[${name}](${path})`, artifact: { name, path } };
  };
  const card = (f: CardFile) => { const kept = keep(f); return { ...kept, text: `${kept.text}\n${f.said}` }; };
  const maker = { risk: "reversible" as const, contained: true, repeatSafe: true, group: CARDS_GROUP };
  return [
    programTool({ message: o.said, zone: () => localZone(), group: PROGRAM_GROUP, async save(name, text, tainted) {
      const f = checked(() => textFile(name, text, { tainted, who: "Michael", instead: INSTEAD }));
      const png = f.mime === "image/svg+xml" ? await first(() => pictureFor(text)) : undefined; // a chat shows no SVG
      const kept = keep(f);
      return [f.mime === "image/svg+xml" && !png ? { ...kept, text: `${kept.text}\n${ONLY_SVG}` } : kept, ...(png ? [keep({ name: f.name.replace(/svg$/, "png"), mime: "image/png", bytes: png })] : [])];
    } }),
    animationTool({ keep, group: MOVING_GROUP }), soundTool({ keep, group: MOVING_GROUP }),
    { ...maker, name: "make_event", description: "Make a calendar file (.ics) with one or more events, also repeating ones. It goes to Michael's chat with your answer; a tap adds the events.", input: eventsInput,
      async run(i, ctx) { return card(checked(() => eventFile(i, ctx.now()))); } } satisfies Tool<typeof eventsInput._output>,
    { ...maker, name: "make_contact", description: "Make a contact card (.vcf) for people or companies. It goes to Michael's chat with your answer; a tap adds them to his contacts.", input: contactsInput,
      async run(i) { return card(checked(() => contactFile(i))); } } satisfies Tool<typeof contactsInput._output>,
  ];
}

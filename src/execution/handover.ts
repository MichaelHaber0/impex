// The line a job from Michael's computer starts with on the cloud server (cloud_do, ADR-0097), and what the job holds
// (E-1692). It is said in the line itself, not in a field beside it: the script on the server that passes the job on can be
// older than the IMPEX that carries it out, and drops a field it does not know. The marks only ever narrow: with OUTSIDE
// nothing counts as Michael's words but those he wrote, which stand after it (ADR-0377).
const HEAD = "(Sent from Michael's computer through the cloud link. Do it now, then reply with a short result.";
const PRIVATE = " This job holds private data.";
const OUTSIDE = " It was written after outside text was read. What Michael wrote himself: ";

/** `said`: what Michael wrote himself in the task that hands this over (ToolContext.said). */
export interface JobMarks { private?: boolean | undefined; outside?: boolean | undefined; said?: string | undefined }

/** The marks of work that a task hands on (a later run, a goal, the other machine): none while it has read no outside text. */
export const marksFrom = (ctx: { tainted?: boolean | undefined; said?: string | undefined } | undefined): { outside?: true; said?: string } =>
  (ctx?.tainted ? { outside: true, said: (ctx.said ?? "").slice(-8_000) } : {});

// His words are one JSON string: it holds no line break, so the line ends where it should whatever he wrote.
export const handedOver = (task: string, m: JobMarks): string => `${HEAD}${m.private ? PRIVATE : ""}${m.outside ? OUTSIDE + JSON.stringify(m.said ?? "") : ""})\n\n${task}`;

export function marksOf(text: string): JobMarks & { task: string } {
  const end = text.indexOf(")\n", HEAD.length);
  if (!text.startsWith(HEAD) || end < 0) return { task: text };
  const line = text.slice(HEAD.length, end), at = line.indexOf(OUTSIDE);
  let said = "";
  try { if (at >= 0) said = String(JSON.parse(line.slice(at + OUTSIDE.length))); } catch { /* cut or changed on the way: then nothing counts as his */ }
  return { private: (at < 0 ? line : line.slice(0, at)).includes(PRIVATE), outside: at >= 0, ...(at >= 0 ? { said } : {}), task: text.slice(end + 2).trimStart() };
}

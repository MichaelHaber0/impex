// The line a job from Michael's computer starts with on the cloud server (cloud_do, ADR-0097), and what the job holds
// (E-1692). It is said in the line itself, not in a field beside it: the script on the server that passes the job on can be
// older than the IMPEX that carries it out, and drops a field it does not know. Both marks only ever narrow.
const HEAD = "(Sent from Michael's computer through the cloud link. Do it now, then reply with a short result.";
const PRIVATE = " This job holds private data.";
const OUTSIDE = " It was written after outside text was read.";

export interface JobMarks { private?: boolean | undefined; outside?: boolean | undefined }

export const handedOver = (task: string, m: JobMarks): string => `${HEAD}${m.private ? PRIVATE : ""}${m.outside ? OUTSIDE : ""})\n\n${task}`;

export function marksOf(text: string): JobMarks {
  if (!text.startsWith(HEAD)) return {};
  const said = text.slice(HEAD.length, text.indexOf(")\n", HEAD.length));
  return { private: said.includes(PRIVATE), outside: said.includes(OUTSIDE) };
}

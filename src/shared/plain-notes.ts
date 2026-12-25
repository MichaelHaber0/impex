// IMPEX's own notes about a task, as a person reads them under a reply (E-1533). They were written for the terminal and the log, which
// still get them word for word: "The claimed action has no matching successful tool result." says nothing to somebody on a phone.

const steps = (n: number) => `${n} ${n === 1 ? "step is" : "steps are"} still open`;

/** What the exact note means for him; "" where the reply says it already, or where only IMPEX has a use for it. */
const PLAIN: readonly (readonly [RegExp, string | ((note: string) => string)])[] = [
  // These come with a reply that says the same in its own words (`told` in src/brain/agent.ts).
  [/^The claimed action has no matching|^He asked for something only a tool can do|^The answer promises something for later|^The numerical answer disagrees|^The answer does not report the weekday|^The answer claims a web search|^The answer names a download|^The answer hands over a file|^This request needs successfully retrieved|^The answer cites a URL|^(?:The|A separate) source review /, ""],
  [/ returned an empty reply\.$/, ""],
  [/^The last answer came from a small model/, ""],
  [/ declined this request\.$/, "The model would not answer that. Put it another way and I'll try again."],
  [/^Reply cut off at the token limit/, 'That answer got too long and was cut off. Say "go on" for the rest.'],
  [/^An address the answer named was never opened/, "I left out a link that I had not opened myself."],
  [/^The answer said checks passed;/, "I took out a line that said the checks had passed: they did not, or never ran."],
  [/^Plan not finished: /, (note) => `This is not finished yet: ${steps(note.match(/\bstep \d+/g)?.length ?? 1)}.`],
  [/^The plan has failed or skipped steps\.$/, "Some of the steps failed or were left out."],
  [/^An attempted action has an unconfirmed outcome\.$/, "I could not confirm that everything I tried went through."],
  [/^Not every requirement of the request was done/, "Not everything you asked for is done."],
  [/^Verification step failed: /, "I could not check this answer a second time."],
];

/** The notes of a task for a chat or an email, each on its own line behind "! "; a note nobody has worded yet comes as it is. */
export function plainNotes(notices: readonly string[]): string {
  const said = notices.map((note) => {
    const rule = PLAIN.find(([is]) => is.test(note));
    return !rule ? note : typeof rule[1] === "string" ? rule[1] : rule[1](note);
  });
  return [...new Set(said)].filter(Boolean).map((note) => `! ${note}`).join("\n");
}

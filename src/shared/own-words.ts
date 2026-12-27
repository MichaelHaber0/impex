// Is a text made of the person's own words? Read on both lines before something is written down after text from others.
const parts = (t: string): string[] => t.normalize("NFKC").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
export const words = (t: string) => parts(t).filter((w) => w.length > 2);
export const numbers = (t: string) => new Set(parts(t).join(" ").match(/\d+/g) ?? []);
export const within = (a: Set<string>, b: Set<string>) => [...a].every((x) => b.has(x));

/** A text the model writes is the user's only when every content word and every number in it is theirs, from this message. */
export function inUsersWords(memory: string, userText: string): boolean {
  const said = new Set(words(userText)), m = words(memory);
  return m.length > 0 && m.every((w) => said.has(w)) && within(numbers(memory), numbers(userText));
}

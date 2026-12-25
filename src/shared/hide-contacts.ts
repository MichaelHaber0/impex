// His standing rules go into the prompt of every conversation, also one that a free model which may train on it answers
// (E-93, ADR-0373). Who a rule is about (a customer's address, a competitor's name) is left out there: the model learns that
// there is such a rule, the code that enforces it knows the whole one, and a private conversation shows it in full.
const only = (what: string) => `[${what}: only shown in private conversations]`;

/** The text without addresses and phone numbers, and without the given names (domains, companies, people). */
export function hideContacts(text: string, names: readonly string[] = []): string {
  let out = text.replace(/(?<![\w.+-])[\w.+-]+@[\w-]+\.[\w.-]*\w/g, only("an address")).replace(/(?<![\w$.,-])(?!\d{4}-\d\d-\d\d)\+?\(?\d[\d ().-]{7,}\d(?![\w.-])/g, (m) => (m.replace(/\D/g, "").length >= 9 ? only("a phone number") : m));
  for (const name of [...new Set(names)].filter((n) => n.trim().length > 1 && !n.includes("@")).sort((a, b) => b.length - a.length)) {
    const word = name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
    out = out.replace(new RegExp(String.raw`(?<![\w[])@?${word}(?![\w])`, "gi"), only("a name"));
  }
  return out;
}

// Where a mail stops being its sender's own words: the message he forwarded or answered, which his mail program put below them.
// Read as his words it could pass for his request (E-438); an unmarked Outlook forward still did (E-1298 review). Each program
// marks it in its own way and language; what they share is a sender and a date in lines above it.

const set = (list: string): Set<string> => new Set(list.split(/\s+/));
const FROM = set("from von de da van fra från od от מאת expéditeur remitente kimden 发件人 差出人");
const DATE = set("sent date gesendet datum envoyé enviado enviada fecha inviato data verzonden sendt skickat wysłano отправлено дата נשלח תאריך gönderildi tarih 发送时间 日期 送信日時");
const SUBJECT = set("subject betreff objet asunto assunto oggetto onderwerp emne ämne temat тема נושא konu 主题 件名");
const OTHER = set("to cc an kopie à para a aan til till do кому копия אל עותק kime bilgi 收件人 抄送 宛先");

/** Marks that turn the direction of writing sit inside Hebrew and Arabic lines. */
const unmarked = (line: string): string => line.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").trim();

/** "From: x", "*Gesendet:* y", "Enviado el: z" as label and value; undefined for any other line. */
function header(line: string): { label: string; value: string } | undefined {
  const m = /^[*_]{0,2}(\p{L}{1,14})(?: \p{L}{1,3})?[*_ \t]{0,4}[:：][*_]{0,2}[ \t]*(.*)$/u.exec(unmarked(line).slice(0, 400));
  const label = m?.[1]!.toLowerCase();
  return label !== undefined && [FROM, DATE, SUBJECT, OTHER].some((s) => s.has(label)) ? { label, value: m![2]! } : undefined;
}

/** The lines from `at` on that stand together above a mail: a sender, a date, and an address or a subject. */
function isMailHead(lines: readonly string[], at: number): boolean {
  const head: Array<{ label: string; value: string }> = [];
  for (let i = at; i < lines.length && head.length < 9; i++) { const h = header(lines[i]!); if (!h) break; head.push(h); }
  const from = head.find((h) => FROM.has(h.label) && h.value);
  return from !== undefined && head.some((h) => DATE.has(h.label) && h.value) && (from.value.includes("@") || head.some((h) => SUBJECT.has(h.label)));
}

const FORWARDED = /^(?:-{2,}\s*forwarded message\s*-{2,}|begin forwarded message:?)$/i;
const ORIGINAL = /^-{2,}\s*original message\s*-{2,}$/i;
/** The line a program draws above the sender: a rule, words between dashes, or words with a colon. */
const RULE = /^(?:[-_=*]{5,}|-{2,}[^-].{0,60}[^-]-{2,}|[^:]{1,60}:)$/;
const WROTE = /^On\b.{0,300}\bwrote:$/;
/** The same line in another language: a year, a time and an address, with a colon at the end. */
const SAID_AT = /^(?=.{0,300}\b(?:19|20)\d\d\b)(?=.{0,300}\d[:.h]\d\d).{0,240}<[^<>\s]{1,120}@[^<>\s]{1,120}>.{0,40}:$/;

/**
 * The line from which the mail below is another person's. "either": Outlook marks a forwarded and an answered mail alike, so the
 * subject has to tell.
 */
export function othersMail(lines: readonly string[]): { at: number; kind: "forwarded" | "answered" | "either" } | undefined {
  for (let i = 0; i < lines.length; i++) {
    const line = unmarked(lines[i]!);
    if (!line) continue;
    if (FORWARDED.test(line)) return { at: i, kind: "forwarded" };
    if (ORIGINAL.test(line) || WROTE.test(line) || SAID_AT.test(line)) return { at: i, kind: "answered" };
    const both = `${line} ${unmarked(lines[i + 1] ?? "")}`; // a long line of this kind is broken in two
    if ((/^On\b/.test(line) && WROTE.test(both)) || (/\d[:.h]\d\d/.test(line) && !SAID_AT.test(unmarked(lines[i + 1] ?? "")) && SAID_AT.test(both))) return { at: i, kind: "answered" };
    if (!header(line) || !isMailHead(lines, i)) continue;
    let rule = i - 1;
    while (rule > 0 && rule >= i - 2 && !unmarked(lines[rule]!)) rule--;
    const above = unmarked(lines[rule] ?? "");
    return RULE.test(above) ? { at: rule, kind: /[^-_=*]/.test(above) ? "forwarded" : "either" } : { at: i, kind: "either" };
  }
  return undefined;
}

/** The subject of a mail he forwards or answers starts like this; what follows is the other person's. */
export const forwards = (subject: string): boolean => /^\s*(?:fwd?|wg|tr|rv|enc|vb|vl|pd|ilt|i|doorst)\s*:/i.test(subject);
export const answers = (subject: string): boolean => /^\s*(?:re|aw|antw|sv|vs|rif|r|odp|ynt|res)\s*:/i.test(subject);

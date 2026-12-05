// The one email-address check used everywhere (config, outgoing mail, sender matching): a bare addr-spec.
export const EMAIL_ADDRESS = /^[^\s<>@,;"]+@[^\s<>@,;"]+\.[^\s<>@,;"]+$/;

export function isEmailAddress(text: string): boolean {
  return EMAIL_ADDRESS.test(text);
}

/** `Display Name <address>`: the form of one entry of an address list that carries a display name. */
export const NAMED_MAILBOX = /^(.*?)\s*<([^<>]+)>$/;

/** An address list ("Bob <bob@x.com>, amy@y.org") split at the commas outside quotes, as outgoing mail splits it. */
export function splitAddresses(value: string): string[] {
  const parts: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]!;
    if (ch === "\\" && quoted && i + 1 < value.length) {
      cur += ch + value[++i]!;
      continue;
    }
    if (ch === '"') quoted = !quoted;
    if (ch === "," && !quoted) {
      parts.push(cur);
      cur = "";
    } else cur += ch;
  }
  parts.push(cur);
  return parts.map((p) => p.trim()).filter(Boolean);
}

/** Where one entry of an address list goes: the part in angle brackets when it has a display name, else the entry. */
export function mailboxAddress(entry: string): string {
  const named = entry.match(NAMED_MAILBOX);
  return (named ? named[2]! : entry).trim();
}

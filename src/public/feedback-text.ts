// Cleaning of a stranger's wish before it is stored or mailed (ADR-0171). Pure text, shared by the collector and the owner's mail side.

export const MAX_TEXT = 280;
const INVISIBLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu; // controls, zero-width, bidi marks and overrides

/**
 * One cleaned sentence of a request, safe to store and to put in an email: no phone numbers, email addresses, links or
 * long tokens, no invisible or bidi characters, one line, at most MAX_TEXT characters. Returns "" when nothing is left.
 */
export function cleanFeedback(raw: string, max = MAX_TEXT): string {
  const t = raw.normalize("NFKC").replace(/[\r\n\t]+/g, " ").replace(INVISIBLE, "")
    .replace(/\b[a-z][a-z0-9+.-]{1,12}:\/\/\S+/gi, "[link]")
    .replace(/\b(?:www\.)\S+/gi, "[link]")
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[email]")
    .replace(/\b[\w-]+\.(?:com|net|org|io|app|ai|co|me|dev|xyz|info|ly|gg|tv|us|uk|de|fr)\b(?:\/\S*)?/gi, "[link]")
    .replace(/\+?\d[\d\s().-]{6,}\d/g, "[number]")
    .replace(/\b(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{20,}\b/g, "[secret]")
    .replace(/\b[A-Za-z0-9+/_-]{32,}={0,2}/g, "[secret]")
    .replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}


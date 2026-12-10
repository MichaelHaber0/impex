// What the outgoing mail route carries (ADR-0177): the same list on the public side (a clear refusal at compose and send time)
// and at the broker (the check that cannot be skipped). Documents, pictures and plain text; no executables, scripts, archives, HTML.
export const SEND_FILE_TYPES: ReadonlySet<string> = new Set(["pdf", "txt", "csv", "md", "json", "ics", "rtf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods", "odp", "png", "jpg", "jpeg", "gif", "bmp", "tif", "tiff", "webp"]);
/** Brevo's transactional route is kept to 4 MiB of attachments in total. */
export const SEND_FILE_BYTES = 4 * 1024 * 1024;

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

export const canSendFile = (name: string) => SEND_FILE_TYPES.has(extensionOf(name));

/** A name that is safe in a header and a path: the last path segment, only letters, digits and a few marks, at most 99 characters. */
export function safeFileName(name: string): string {
  const last = name.normalize("NFKC").split(/[\\/]/).pop() ?? "";
  const cleaned = last.replace(/[^A-Za-z0-9 ._()+-]+/g, "_").replace(/_{2,}/g, "_").replace(/^[^A-Za-z0-9]+/, "");
  const dot = cleaned.lastIndexOf(".");
  if (dot <= 0) return cleaned.slice(0, 99);
  const ext = cleaned.slice(dot).slice(0, 6);
  return cleaned.slice(0, dot).slice(0, 99 - ext.length) + ext;
}

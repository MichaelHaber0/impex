// An address chosen after untrusted text was read can carry data out in more places than its query string: the path
// ("/c/<contents of a mail>") and the host name ("<secret>.collector.example", a DNS lookup the attacker reads) do too
// (E-431). `mayCarryOut` is the one test every tool that fetches a model-chosen address uses in `askWhenTainted`.
// It cannot prove an address clean (a short word fits anywhere); it refuses what looks like copied data.

const hex = /^[0-9a-f]+$/i;
const b64 = /^[A-Za-z0-9+/_=-]+$/;

/** A path segment or host label that looks like copied data: a hash or key, base64, or text with many escapes. */
function dataLike(token: string): boolean {
  if (token.length < 20) return false;
  if (hex.test(token)) return true;
  if ((token.match(/%[0-9a-f]{2}/gi) ?? []).length >= 4) return true;
  if (b64.test(token) && /\d/.test(token) && /[a-z]/.test(token) && /[A-Z]/.test(token)) return true;
  if (/^[a-z2-7]{32,}$/.test(token)) return true; // base32 and long unbroken lowercase runs
  return false;
}

/** True when this address could carry data the model composed: ask first, or refuse at full access. */
export function mayCarryOut(url: string, knownUrls: ReadonlySet<string>): boolean {
  if (["back", "forward", "reload"].includes(url) || knownUrls.has(url)) return false;
  let u: URL;
  try { u = new URL(url); } catch { return true; }
  if (u.search.length > 1 || u.hash.length > 1 || u.username || u.password) return true;
  let path = u.pathname;
  try { path = decodeURIComponent(u.pathname); } catch { return true; }
  if (path.length > 160) return true;
  const tokens = [...u.hostname.split("."), ...u.pathname.split("/")];
  return tokens.some(dataLike) || u.hostname.split(".").length > 6;
}

/**
 * The same test for a reader that sends no cookie and no sign-in (`fetch_url`, `research_read`). A link that IMPEX listed from a
 * page it read stood there before the model composed anything: letter for letter it carries no more out than a path does,
 * so its query is no reason to ask (E-1469). Not for the browser or a service: there such an address can act in his name.
 */
export function plainReadMayCarryOut(url: string, known: { knownUrls: ReadonlySet<string>; shownLinks?: ReadonlySet<string> }): boolean {
  return !known.shownLinks?.has(url) && mayCarryOut(url, known.knownUrls);
}

/**
 * True when free text that a tool hands to a third-party service (an image prompt, a translation request) looks like
 * copied data instead of a description: an address, an email address, or a long opaque token (E-440). Plain words can
 * still carry a little data; this refuses what carries a lot of it, or the usual shape of a secret.
 */
export function textMayCarryOut(text: string): boolean {
  if (text.length > 600) return true;
  if (/https?:\/\/|www\./i.test(text) || /[^\s@]+@[^\s@]+\.[a-z]{2,}/i.test(text)) return true;
  return text.split(/[\s,;:()"'<>[\]{}]+/).some(dataLike);
}

// Browser targets that work the first time (ADR-0087).
// The Playwright MCP server wants `target` to be a ref from its last snapshot ("e41", "f1e7") or a real selector.
// Models often write what they see instead: link 'Use another account'. The server then fails and the model
// retries with a ref, a wasted step. This maps such a description to the ref in the newest snapshot, locally.

const REF = /^(f\d+)?e\d+$/;
// A string Playwright reads as a selector: leave those to the server.
const SELECTOR = /^(#|\.|\[|\/\/|\.\/|\(\/\/|css=|xpath=|text=|role=|id=|data-testid=|internal:|>>)|>>|^[a-z][a-z0-9-]*(\[|\.|#)/i;
const INTERACTIVE = new Set(["link", "button", "menuitem", "tab", "checkbox", "radio", "textbox", "combobox", "option", "searchbox", "switch", "menuitemcheckbox", "menuitemradio", "treeitem", "listitem", "cell", "row", "img", "heading"]);

interface Entry { role: string; name: string; ref: string }

function entries(snapshot: string): Entry[] {
  const out: Entry[] = [];
  for (const line of snapshot.split(/\r?\n/)) {
    const ref = /\[ref=((?:f\d+)?e\d+)\]/.exec(line)?.[1];
    if (!ref) continue;
    const m = /^\s*(?:-\s+)?([A-Za-z][\w-]*)(?:\s+"((?:[^"\\]|\\.)*)")?/.exec(line);
    if (!m) continue;
    out.push({ role: m[1]!.toLowerCase(), name: (m[2] ?? "").replace(/\\(.)/g, "$1"), ref });
  }
  return out;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** What the model wrote, split into an optional role and the name: `link 'Use another account'`, `"Next"`, `text=Next`. */
function parse(target: string): { role?: string; name: string } | undefined {
  let t = target.trim();
  if (!t) return undefined;
  t = t.replace(/^text\s*=\s*/i, "");
  const quoted = /^([A-Za-z][\w-]*)?\s*(?:["'`])(.*)(?:["'`])\s*$/.exec(t);
  if (quoted) return { ...(quoted[1] ? { role: quoted[1].toLowerCase() } : {}), name: norm(quoted[2]!) };
  return { name: norm(t) };
}

/** The ref a description points at in `snapshot`, or undefined (a ref, a selector, nothing found): then the call goes through unchanged. */
export function resolveBrowserTarget(target: string, snapshot: string): string | undefined {
  const t = target.trim();
  const wrapped = /^\[?\s*ref\s*[=:]\s*((?:f\d+)?e\d+)\s*\]?$/i.exec(t)?.[1]; // "[ref=f3e60]", "ref=e41": a ref written the way the snapshot prints it
  if (wrapped) return wrapped;
  if (!t || !snapshot || REF.test(t) || SELECTOR.test(t)) return undefined;
  const want = parse(t);
  if (!want || !want.name) return undefined;
  const all = entries(snapshot);
  const roleOk = (e: Entry) => !want.role || e.role === want.role;
  const exact = all.filter((e) => roleOk(e) && norm(e.name) === want.name);
  const pool = exact.length ? exact : all.filter((e) => roleOk(e) && e.name && norm(e.name).includes(want.name));
  if (!pool.length) return undefined;
  if (pool.length === 1) return pool[0]!.ref;
  if (!exact.length) return undefined; // several partial matches: the model must say which
  const handy = pool.filter((e) => INTERACTIVE.has(e.role) && e.role !== "heading");
  return (handy[0] ?? pool[0])!.ref;
}

/**
 * The names the page gives the controls a call would act on (`target` or `ref`, resolved as `fixBrowserArgs` does), for
 * the governor's sending/destroying check (ADR-0087 amendment): a bare ref, or a vague description that resolves to
 * "Delete account", is judged by that name, not only by what the model wrote.
 */
export function controlLabels(args: Record<string, unknown>, snapshot: string): string[] {
  if (!snapshot) return [];
  const all = entries(snapshot);
  const labels: string[] = [];
  for (const key of ["target", "ref"]) {
    const v = args[key];
    if (typeof v !== "string") continue;
    const t = v.trim();
    const ref = REF.test(t) ? t : resolveBrowserTarget(t, snapshot);
    const name = ref ? all.find((e) => e.ref === ref)?.name : undefined;
    if (name) labels.push(name);
  }
  return labels;
}

/** The newest browser snapshot that carries refs, from any browser tool's result (a click returns the new page too). */
export class BrowserSnapshotMemory {
  text = "";
  see(result: string): void {
    if (/\[ref=(?:f\d+)?e\d+\]/.test(result)) this.text = result;
  }
}

/** Fix `target` / `ref` (the key an older server calls it) in a tool call's arguments. Returns the same object when nothing changes. */
export function fixBrowserArgs(args: Record<string, unknown>, snapshot: string): Record<string, unknown> {
  let out = args;
  for (const key of ["target", "ref"]) {
    const v = args[key];
    if (typeof v !== "string") continue;
    const ref = resolveBrowserTarget(v, snapshot);
    if (ref) out = { ...out, [key]: ref };
  }
  return out;
}

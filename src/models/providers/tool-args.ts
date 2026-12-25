// Tool-call arguments on the OpenAI chat wire (Groq, NVIDIA and the other OpenAI-compatible providers).
// The wire wants a JSON object string for every call in the history, and one invalid call makes every later
// request fail with the same 400 on every model. So what goes out is always a valid object, and what comes in
// is repaired where a model only slipped on the form (a fence, a trailing comma, a raw newline, JSON in a string).

const isPlainObject = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);

/** Raw newlines and tabs inside strings escaped, trailing commas before } or ] dropped; string contents otherwise untouched. */
function mend(s: string): string {
  let out = "";
  let inString = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (inString) {
      if (ch === "\\") {
        out += ch + (s[i + 1] ?? "");
        i++;
      } else if (ch === '"') {
        inString = false;
        out += ch;
      } else out += ch === "\n" ? "\\n" : ch === "\r" ? "\\r" : ch === "\t" ? "\\t" : ch;
      continue;
    }
    if (ch === '"') inString = true;
    if (ch === ",") {
      let j = i + 1;
      while (j < s.length && /\s/.test(s[j]!)) j++;
      if (s[j] === "}" || s[j] === "]") continue;
    }
    out += ch;
  }
  return out;
}

function tryParse(s: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(s) };
  } catch {
    return { ok: false };
  }
}

/**
 * The name of the tool a model called. gpt-oss puts its own control words behind it now and then
 * ("list_skills<|channel|>commentary"): refused as an unknown tool, and sent back with the conversation ever after (E-1734).
 */
export function toolCallName(raw: string): string {
  return raw.replace(/<\|[\s\S]*$/, "").trim() || raw;
}

/**
 * The arguments a model sent, parsed. Lenient JSON is repaired first; what still cannot be read comes back as
 * the raw string, which the tool layer rejects and explains to the model.
 */
export function parseToolArgs(raw: unknown): unknown {
  if (typeof raw !== "string") return raw ?? {}; // some servers (Ollama) send an object already
  if (!raw.trim()) return {};
  const first = tryParse(raw);
  if (first.ok && typeof first.value !== "string") return first.value;
  let s = first.ok ? (first.value as string) : raw;
  const fenced = /^\s*```[a-z]*\s*([\s\S]*?)\s*```\s*$/i.exec(s);
  if (fenced) s = fenced[1]!;
  for (const candidate of [s, mend(s)]) {
    const r = tryParse(candidate);
    if (!r.ok) continue;
    // Double-encoded: a JSON string that holds the object.
    if (typeof r.value === "string" && /^\s*[{[]/.test(r.value)) {
      const inner = tryParse(r.value);
      if (inner.ok) return inner.value;
      const mended = tryParse(mend(r.value));
      if (mended.ok) return mended.value;
      continue;
    }
    return r.value;
  }
  return raw;
}

/**
 * JSON a model wrote as text for a tool that checks every field afterwards (a site spec): repaired as above, and a closing
 * bracket that closes nothing is dropped (live, two complete website specs were refused for one brace too many, E-1287).
 * Text that ends before its brackets are closed was cut off and stays refused, unless `close` says the caller would notice
 * what is missing (a plan, E-1462). Not for tool arguments in general: there a dropped bracket could move a value to another
 * field unseen.
 */
export function parseLooseJson(text: string, o: { close?: boolean } = {}): { ok: true; value: unknown } | { ok: false; why: string } {
  const first = parseToolArgs(text);
  if (typeof first !== "string") return { ok: true, value: first };
  const mended = mend(text.trim());
  const open: string[] = [];
  let out = "", inString = false;
  for (let i = 0; i < mended.length; i++) {
    const ch = mended[i]!;
    if (inString) {
      out += ch;
      if (ch === "\\") out += mended[++i] ?? "";
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{" || ch === "[") open.push(ch === "{" ? "}" : "]");
    else if (ch === "}" || ch === "]") {
      if (open.at(-1) !== ch) continue;
      open.pop();
    }
    out += ch;
  }
  if (!inString && (open.length === 0 || o.close)) {
    const r = tryParse(open.length ? mend(out + open.reverse().join("")) : out);
    if (r.ok) return r;
  }
  try { JSON.parse(text); } catch (e) { return { ok: false, why: (e as Error).message }; }
  return { ok: false, why: "it is text" };
}

/** A call's arguments for the wire: always a JSON object string, whatever was stored in the history. */
export function toolArguments(input: unknown): string {
  if (input === undefined || input === null) return "{}";
  if (typeof input === "string") {
    const parsed = parseToolArgs(input);
    if (isPlainObject(parsed)) return JSON.stringify(parsed);
    return JSON.stringify({ _invalid_arguments: input.slice(0, 500) });
  }
  if (isPlainObject(input)) return JSON.stringify(input);
  return JSON.stringify({ _invalid_arguments: JSON.stringify(input).slice(0, 500) });
}

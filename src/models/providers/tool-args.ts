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

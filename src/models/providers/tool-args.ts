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

interface Open { end: string; keys: Set<string>; before?: { of: Open; at: number } | undefined }
/**
 * The text with its brackets put right, the brackets still open behind it, and whether it stops inside a word. A closing bracket
 * that does not fit is one too many and dropped, or, with `closing`, one was forgotten before it and is put in.
 */
function bracketed(text: string, closing: boolean): { out: string; open: string[]; cut: boolean } {
  const open: Open[] = [];
  let out = "", cut = false;
  const shut = (): void => {
    const top = open.pop()!, list = open.at(-1);
    if (list) list.before = top.end === "}" ? { of: top, at: out.length } : undefined;
    out += top.end;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!, top = open.at(-1);
    if (ch === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      cut = j >= text.length;
      const word = text.slice(i, j + 1);
      if (/^\s*:/.test(text.slice(j + 1, j + 40))) {
        // A key in a list has lost its brace: with a key the entry before it has not, that entry was closed too early; else a new one begins.
        if (top?.end === "]") {
          const last = top.before;
          if (last && !last.of.keys.has(word) && /^\}\s*,\s*$/.test(out.slice(last.at))) { out = out.slice(0, last.at) + out.slice(last.at + 1); open.push(last.of); }
          else { out += "{"; open.push({ end: "}", keys: new Set() }); }
          top.before = undefined;
        }
        open.at(-1)?.keys.add(word);
      }
      out += word;
      i = j;
    } else if (ch === "{" || ch === "[") {
      if (ch === "{" && top?.end === "}") { // where a key belongs: the brace before it was forgotten, or this one is written twice
        const end = out.trimEnd();
        if (end.endsWith("{")) continue;
        const key = /^\{\s*("(?:[^"\\]|\\.){0,60}")\s*:/.exec(text.slice(i, i + 140))?.[1];
        // { "type": "text", ... , { "type": ... }: the next entry of that list. Else a "[" may be missing, and nothing is guessed.
        if (end.endsWith(",") && open.at(-2)?.end === "]" && key !== undefined && top.keys.has(key)) { out = end.slice(0, -1); shut(); out += ","; }
      }
      open.push({ end: ch === "{" ? "}" : "]", keys: new Set() });
      out += ch;
    }
    else if (ch === "}" || ch === "]") {
      if (closing && top?.end !== ch && open.at(-2)?.end === ch) shut();
      if (open.at(-1)?.end === ch) shut();
    } else out += ch;
  }
  return { out, open: open.map((o) => o.end).reverse(), cut };
}

/**
 * JSON a model wrote as text for a tool that checks every field afterwards (a site spec): repaired as above, and its brackets
 * where they have one clear meaning (live, two complete website specs were refused for one brace too many, E-1287, and one for a
 * brace left out, E-1973). With `ends`, text that stops right behind a closing bracket gets those it still owes, and `added` says
 * how many, for the answer to name. Text that stops inside a word or a value was cut off and stays refused. Not for tool
 * arguments in general: there a moved bracket could give a value to another field unseen.
 */
export function parseLooseJson(text: string, how: { ends?: boolean } = {}): { ok: true; value: unknown; added?: number } | { ok: false; why: string } {
  const first = parseToolArgs(text);
  if (typeof first !== "string") return { ok: true, value: first };
  const mended = mend(text.trim()), readings = [bracketed(mended, false), bracketed(mended, true)];
  for (const r of readings) if (!r.cut && !r.open.length) { const got = tryParse(r.out); if (got.ok) return got; }
  if (how.ends) for (const r of readings) if (!r.cut && /[}\]]\s*$/.test(r.out)) { const got = tryParse(r.out + r.open.join("")); if (got.ok) return { ...got, added: r.open.length }; }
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

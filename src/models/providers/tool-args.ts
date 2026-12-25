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

/** What stands in a code fence, where that is the whole text. Read by hand: as one pattern it took seconds for a page of spaces. */
function fenced(s: string): string | undefined {
  const t = s.trim();
  return t.length >= 6 && t.startsWith("```") && t.endsWith("```") ? t.slice(3, -3).replace(/^[a-z]*/i, "").trim() : undefined;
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
  s = fenced(s) ?? s;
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
 * that does not fit is one too many and dropped, or, with `closing`, one was forgotten before it and is put in. Text that goes on
 * behind its own end was closed too early (`early`): its last closing brackets are taken back until what follows has a place (E-1984).
 * One pass over the text, kept as pieces: a description of 400 KB took ten seconds while every brace looked at all that stood before it.
 */
function bracketed(text: string, closing: boolean): { out: string; open: string[]; cut: boolean; early: boolean } {
  const open: Open[] = [], out: string[] = [], solid: number[] = []; // solid: where the pieces that are not blank stand
  const closed: Open[] = []; // what the closing brackets at the very end of `out` closed, the outermost last
  let cut = false, early = false;
  const put = (piece: string): void => { if (piece.trim()) { solid.push(out.length); closed.length = 0; } out.push(piece); };
  const last = (back = 1): string | undefined => { const at = solid.at(-back); return at === undefined ? undefined : out[at]; };
  const shut = (): void => {
    const top = open.pop()!, list = open.at(-1);
    if (list) list.before = top.end === "}" ? { of: top, at: out.length } : undefined;
    solid.push(out.length); out.push(top.end); closed.push(top);
  };
  const goesOn = (from: number): void => {
    const next = /^\s*(?:(\{)|"(?:[^"\\]|\\.){0,60}"\s*:)/.exec(text.slice(from, from + 200)), place = next?.[1] ? "]" : "}";
    if (!next || !closed.some((c) => c.end === place)) return;
    early = true;
    while (open.at(-1)?.end !== place) { out[solid.pop()!] = ""; open.push(closed.pop()!); }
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
          const entry = top.before;
          if (entry && !entry.of.keys.has(word) && last() === "," && solid.at(-2) === entry.at) { out[entry.at] = ""; solid.splice(-2, 1); open.push(entry.of); }
          else { put("{"); open.push({ end: "}", keys: new Set() }); }
          top.before = undefined;
        }
        open.at(-1)?.keys.add(word);
      }
      put(word);
      i = j;
    } else if (ch === "{" || ch === "[") {
      if (ch === "{" && top?.end === "}") { // where a key belongs: the brace before it was forgotten, or this one is written twice
        if (last() === "{") continue;
        const key = /^\{\s*("(?:[^"\\]|\\.){0,60}")\s*:/.exec(text.slice(i, i + 140))?.[1];
        // { "type": "text", ... , { "type": ... }: the next entry of that list. Else a "[" may be missing, and nothing is guessed.
        if (last() === "," && open.at(-2)?.end === "]" && key !== undefined && top.keys.has(key)) { out.length = solid.pop()!; shut(); put(","); }
      }
      open.push({ end: ch === "{" ? "}" : "]", keys: new Set() });
      put(ch);
    }
    else if (ch === "}" || ch === "]") {
      if (closing && top?.end !== ch && open.at(-2)?.end === ch) shut();
      if (open.at(-1)?.end === ch) shut();
    } else {
      if (ch === "," && !open.length) goesOn(i + 1);
      put(ch);
    }
  }
  return { out: out.join(""), open: open.map((o) => o.end).reverse(), cut, early };
}

/**
 * JSON a model wrote as text for a tool that checks every field afterwards (a site spec): repaired as above, and its brackets
 * where they have one clear meaning (live, two complete website specs were refused for one brace too many, E-1287, and one for a
 * brace left out, E-1973). With `ends`, text that stops right behind a closing bracket gets those it still owes, and `added` says
 * how many, for the answer to name; `early` says that it went on behind its own end. Text that stops inside a word or a value was cut off and stays refused. Not for tool
 * With `close` the caller would notice what is missing (a plan, E-1462): whatever is open is closed.
 * arguments in general: there a moved bracket could give a value to another field unseen.
 */
export function parseLooseJson(text: string, how: { ends?: boolean; close?: boolean } = {}): { ok: true; value: unknown; added?: number; early?: boolean } | { ok: false; why: string } {
  const first = parseToolArgs(text);
  if (typeof first !== "string") return { ok: true, value: first };
  const mended = mend(text.trim()), readings = [bracketed(mended, false), bracketed(mended, true)];
  const told = (r: { early: boolean }) => (r.early ? { early: true } : {});
  for (const r of readings) if (!r.cut && !r.open.length) { const got = tryParse(r.out); if (got.ok) return { ...got, ...told(r) }; }
  if (how.ends) for (const r of readings) if (!r.cut && /[}\]]\s*$/.test(r.out)) { const got = tryParse(r.out + r.open.join("")); if (got.ok) return { ...got, added: r.open.length, ...told(r) }; }
  if (how.close) for (const r of readings) if (!r.cut) { const got = tryParse(mend(r.out + r.open.join(""))); if (got.ok) return { ...got, ...told(r) }; }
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

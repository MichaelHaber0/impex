// Languages an iPhone translates into or reads aloud (ADR-0384), found by any name a model gives them: "Spanish", "es-MX",
// "español", "Mexican Spanish", "Chinese (Simplified)".

/** What "Translate Text" takes. */
const TRANSLATES: Record<string, string> = {
  english: "en_US", spanish: "es_ES", french: "fr_FR", german: "de_DE", italian: "it_IT", portuguese: "pt_BR", dutch: "nl_NL", polish: "pl_PL", russian: "ru_RU", ukrainian: "uk_UA", turkish: "tr_TR",
  arabic: "ar_AE", chinese: "zh_CN", japanese: "ja_JP", korean: "ko_KR", hindi: "hi_IN", indonesian: "id_ID", thai: "th_TH", vietnamese: "vi_VN",
};
/** Voices read more languages than Apple translates. */
const VOICES: Record<string, string> = { arabic: "ar-001", hebrew: "he-IL", greek: "el-GR", swedish: "sv-SE", danish: "da-DK", norwegian: "nb-NO", finnish: "fi-FI", czech: "cs-CZ", hungarian: "hu-HU", romanian: "ro-RO", slovak: "sk-SK" };
const CODES: [name: string, code: string][] = Object.entries({ ...VOICES, ...TRANSLATES }).map(([name, code]) => [name, code.slice(0, 2)]);
const OTHER: Record<string, string> = { mandarin: "chinese", castilian: "spanish", flemish: "dutch", no: "norwegian", nn: "norwegian", norsk: "norwegian", iw: "hebrew" };

/** Each language in its own words, whole and word by word: "deutsch", "tiếng việt". Worked out once, when a name needs it. */
let own: Map<string, string> | undefined;
const ownNames = () => (own ??= new Map(CODES.flatMap(([name, code]) => {
  const said = new Intl.DisplayNames([code], { type: "language" }).of(code)?.toLowerCase() ?? name;
  return [said, ...said.split(/\s+/)].map((w): [string, string] => [w, name]);
})));

/** The language a name means, as the lists above call it; undefined for one an iPhone does not have, and for no language. */
export function languageName(said: string | undefined): string | undefined {
  const text = (said ?? "").trim().toLowerCase();
  const known = (word: string) => (CODES.some(([name]) => name === word) ? word : OTHER[word]);
  const code = /^([a-z]{2})(?:[-_][a-z\d]{2,8})*$/.exec(text)?.[1];
  const whole = known(text) ?? (code && (known(code) ?? CODES.find(([, c]) => c === code)?.[0]));
  if (whole || !text) return whole || undefined;
  // "English to Spanish" is Spanish, and so is "Spanish from English".
  const words = text.replace(/\bfrom\b.*?(?=\b(?:in)?to\b|$)/, " ").match(/[\p{L}\p{M}]+/gu) ?? [];
  return words.map((w) => known(w)).findLast(Boolean) ?? ownNames().get(text) ?? words.map((w) => (w.length > 2 || !/^[a-z]+$/.test(w) ? ownNames().get(w) : undefined)).findLast(Boolean);
}
export const languageCode = (name: string | undefined): string | undefined => TRANSLATES[languageName(name) ?? ""];
export const voice = (name: string | undefined): string | undefined => { const known = languageName(name) ?? ""; return VOICES[known] ?? TRANSLATES[known]?.replace("_", "-"); };
/** "Spanish" for "es-MX", as a person reads it. */
export const languageSaid = (name: string | undefined): string | undefined => { const known = languageName(name); return known && known[0]!.toUpperCase() + known.slice(1); };
export const LANGUAGE_NAMES = Object.keys(TRANSLATES).map((l) => languageSaid(l)!);

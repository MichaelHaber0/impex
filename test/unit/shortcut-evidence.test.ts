// A wrong setting does not fail when a shortcut is made: it fails silently on the phone. So every setting the engine can write
// is held against what real shared shortcuts use (ADR-0384). Something new here needs evidence, or a line in ASSUMED.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readPlan } from "../../src/shortcuts/plan.ts";
import type { Action } from "../../src/shortcuts/build.ts";
import { DRAFTS, STARTED } from "../fixtures/shortcut-drafts.ts";
import { everyVariant } from "../fixtures/shortcut-variants.ts";

type Seen = string[] | { shape: string[]; words: unknown[] };
const SEEN = JSON.parse(readFileSync(new URL("../fixtures/shortcut-actions.json", import.meta.url), "utf8")) as { actions: Record<string, Record<string, Seen>>; inside: string[]; conditions: string[] };

/** Never seen in a real shortcut; each follows from its neighbours, and a phone has not confirmed it. */
const ASSUMED = [
  "airplanemode.set OnValue true", // seen: false, and true on every other switch
  'getdirections WFGetDirectionsActionMode "Transit"', 'gettraveltime WFGetDirectionsActionMode "Walking"', // each seen on the other of the two
  'image.combine WFImageCombineMode "Vertically"', // seen: "Horizontally"
  'image.combine WFImageCombineMode "In a Grid"', // Apple's name for the third way, as appleinsider.com shows it on the Mac
  "unit mph", // seen: km/h
  'filter.health.quantity WFHKSampleFilteringGroupBy "Day"', // seen: "Minute"; matthewcassinelli.com/actions/find-health-samples lists Day among the choices
  "getlastscreenshot WFGetLatestPhotoCount as number", // the setting of "Get Latest Photos"; the open library shortcuts-js 0.6.0 writes it here too
  // Of an article only the title was seen behind a pointer; "Get Details of Articles" was seen with Body and URL, a sort by Published Date. Author stands beside them.
  ...["Author", "Body", "Published Date", "URL"].map((name) => `property ${name} null`),
  "1 WFMeasurement", // seen: 0, 2, 3 and 4
  // Seen: en_US for translations; en-US, en-GB, de-DE, fr-FR, it-IT, es-MX, pt-PT, ja-JP, ko-KR and ar-001 for voices.
  ...["ar_AE", "de_DE", "es_ES", "fr_FR", "hi_IN", "id_ID", "it_IT", "ja_JP", "ko_KR", "nl_NL", "pl_PL", "pt_BR", "ru_RU", "th_TH", "tr_TR", "uk_UA", "vi_VN", "zh_CN"].map((l) => `text.translate WFSelectedLanguage "${l}"`),
  ...["cs-CZ", "da-DK", "el-GR", "es-ES", "fi-FI", "he-IL", "hi-IN", "hu-HU", "id-ID", "nb-NO", "nl-NL", "pl-PL", "pt-BR", "ro-RO", "ru-RU", "sk-SK", "sv-SE", "th-TH", "tr-TR", "uk-UA", "vi-VN", "zh-CN"].map((l) => `speaktext WFSpeakTextLanguage "${l}"`),
];

const shape = (v: unknown): string => {
  if (typeof v === "boolean") return "yes or no";
  if (typeof v === "number") return "number";
  if (typeof v === "string") return "text";
  if (Array.isArray(v)) return "list";
  const o = v as Record<string, unknown>;
  return (o.WFSerializationType as string | undefined) ?? `keys ${Object.keys(o).sort().join(" ")}`;
};
const sorted = (v: unknown): unknown => (Array.isArray(v) ? v.map(sorted) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sorted(x)])) : v);
const line = (v: unknown) => JSON.stringify(sorted(v));
/** Pointers, their details and units, wherever they stand. */
function inside(v: unknown, out: Set<string>) {
  if (Array.isArray(v)) { for (const x of v) inside(x, out); return; }
  if (!v || typeof v !== "object") return;
  const o = v as Record<string, unknown>;
  if (["ActionOutput", "Variable", "CurrentDate", "ExtensionInput", "Clipboard"].includes(o.Type as string)) out.add(`value ${o.Type}`);
  if (o.Type === "WFPropertyVariableAggrandizement") out.add(`property ${o.PropertyName} ${JSON.stringify(o.PropertyUserInfo ?? null)}`);
  if (o.Type === "WFCoercionVariableAggrandizement") out.add(`as ${o.CoercionItemClass}`);
  if (o.Type === "WFDateFormatVariableAggrandizement") out.add(`date ${o.WFDateFormatStyle} ${o.WFDateFormatStyle === "Custom" ? "" : o.WFTimeFormatStyle}`);
  if (o.Type === "WFDictionaryValueVariableAggrandizement") out.add("part of data");
  if (o.WFSerializationType === "WFQuantityFieldValue") out.add(`unit ${(o.Value as { Unit: string }).Unit}`);
  for (const x of Object.values(o)) inside(x, out);
}
/** Everything in these actions that no real shortcut has. */
function unseen(actions: Action[]): string[] {
  const out = new Set<string>();
  for (const a of actions) {
    const id = a.WFWorkflowActionIdentifier.replace("is.workflow.actions.", "");
    const known = SEEN.actions[id];
    if (!known) { out.add(`action ${id}`); continue; }
    for (const [k, v] of Object.entries(a.WFWorkflowActionParameters)) {
      if (k === "UUID" || k === "CustomOutputName") continue; // any action with a result has these
      const real = known[k];
      if (!real) { out.add(`${id} ${k}`); continue; }
      if (!(Array.isArray(real) ? real : real.shape).includes(shape(v))) out.add(`${id} ${k} as ${shape(v)}`);
      if (!Array.isArray(real) && (typeof v === "string" || typeof v === "boolean" || (typeof v === "object" && !(v as { WFSerializationType?: string }).WFSerializationType)) && !real.words.some((w) => line(w) === line(v))) out.add(`${id} ${k} ${line(v)}`);
    }
    const p = a.WFWorkflowActionParameters;
    if (id === "conditional" && p.WFControlFlowMode === 0) { const c = `${p.WFCondition} ${["WFNumberValue", "WFConditionalActionString", "WFMeasurement"].find((k) => k in p) ?? "alone"}`; if (!SEEN.conditions.includes(c)) out.add(c); }
    const parts = new Set<string>();
    inside(p, parts);
    for (const x of parts) if (!SEEN.inside.includes(x)) out.add(x);
  }
  return [...out].sort();
}

test("every setting a shortcut can get was seen in real ones, but for a known few", () => {
  assert.deepEqual(unseen(everyVariant()), [...ASSUMED].sort());
});

test("the example shortcuts hold nothing else", () => {
  const extra = unseen([...DRAFTS, ...STARTED].flatMap((d) => readPlan(d).actions)).filter((x) => !ASSUMED.includes(x));
  assert.deepEqual(extra, []);
});

test("the check sees a wrong setting", () => {
  const action = (id: string, p: Action["WFWorkflowActionParameters"]): Action => ({ WFWorkflowActionIdentifier: `is.workflow.actions.${id}`, WFWorkflowActionParameters: p });
  assert.deepEqual(unseen([action("showalert", {})]), ["action showalert"]);
  assert.deepEqual(unseen([action("alert", { Message: "hi" })]), ["alert Message"]);
  assert.deepEqual(unseen([action("round", { WFRoundTo: "Two" })]), ['round WFRoundTo "Two"']);
  assert.deepEqual(unseen([action("setvolume", { WFVolume: "loud" })]), ["setvolume WFVolume as text"]);
});

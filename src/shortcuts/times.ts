// Times as a model writes them, in the form every iPhone set to English reads (ADR-0384).
import { phoneClock } from "../iphone/jobs.ts";
import { refs, yearlyDay } from "./build.ts";
import { DAYS, clockIn } from "./starts.ts";

const DAY_WORD = new RegExp(`\\b(?:today|tonight|tomorrow|(?:next |this |on )?(?:${DAYS.join("|")})|next week)\\b`, "i");
const CLOCK_WORDS = /\b(?:at\s+)?(?:\d{1,2}(?:[:.]\d{2})?\s*[ap]\.?m\b\.?|\d{1,2}:\d{2}(?::\d{2})?|noon|midnight)|\bin the (?:morning|afternoon|evening)\b/gi;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** "Tomorrow at 9:00 AM", "January 31, 2027 at 6:00 PM". Undefined: it is no time. */
export function phoneTime(value: string): string | undefined {
  const t = value.trim();
  if (refs(t).length) return t;
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T ]+(?:at\s+)?)/.exec(t);
  const said = iso ? t.slice(iso[0].length) : t;
  const time = clockIn(said);
  const at = time ? ` at ${phoneClock(time)}` : "";
  const rest = said.replace(CLOCK_WORDS, " ").replace(/\bat\b/gi, " ").replace(/\s+/g, " ").replace(/^[\s,]+|[\s,]+$/g, "");
  if (iso) return MONTHS[Number(iso[2]) - 1] && Number(iso[3]) >= 1 && Number(iso[3]) <= 31 && !rest ? `${MONTHS[Number(iso[2]) - 1]} ${Number(iso[3])}, ${iso[1]}${at}` : undefined;
  if (!rest) return time ? phoneClock(time) : undefined;
  const day = DAY_WORD.exec(rest)?.[0];
  if (day && rest.replace(day, "").trim() === "") { const word = day.replace(/^(?:this|on) /i, ""); return /^tonight$/i.test(word) ? `Today${at || " at 8:00 PM"}` : `${word[0]!.toUpperCase()}${word.slice(1)}${at}`; }
  const year = /,?\s*\b(\d{4})$/.exec(rest);
  const yearly = yearlyDay(year ? rest.slice(0, year.index) : rest);
  return yearly && `${yearly}${year ? `, ${year[1]}` : ""}${at}`;
}

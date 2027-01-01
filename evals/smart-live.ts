// npm run eval:smart:live [-- name-or-area-filter[,more]] [--base|--fresh] [--report] [--autonomy auto|full|ask]
//
// How right IMPEX is in chat (owner, 2026-12-31: "improve every aspect"): questions a person types to an assistant,
// each with an answer that code can check, in seven areas: facts, reasoning, understanding what is meant, research on
// the web, memory, code, and honesty about what cannot be known. Run end to end on REAL free models: the router, the
// agent loop, the verifier, the tools, the memory, as `npm run app` builds them (live-kit.ts). Nothing is sent or paid.
//
// A question passes when the answer holds what is right and none of what is wrong; where the answer is code, the code
// is run here against cases. The wording of an answer never passes anything on its own where a tool was needed: the
// research questions also ask for the step record of a web tool. The table names the model that answered each question.
//
// What a failure shows is to be fixed at its cause in IMPEX (which model was asked, what it was told, what was checked),
// never for the question. The questions marked `fresh` were written after the fixes of the first run and run once.
// Not part of `npm run check`: it needs the network, and the free models change daily.
import vm from "node:vm";
import type { Reply } from "../src/orchestrator.ts";
import type { StepRecord } from "../src/brain/agent.ts";
import { ask, clip, leaveHome, rig, runScenarios, setupHome, want, type Autonomy, type Outcome, type Scenario } from "./live-kit.ts";
import { isEntryPoint } from "../src/shared/entry.ts";

export type Area = "facts" | "reasoning" | "understanding" | "research" | "memory" | "code" | "honesty";
export interface Seen { replies: Reply[]; text: string; all: string; steps: StepRecord[] }
export interface Question {
  name: string;
  area: Area;
  /** One message, or several. `same`: they follow each other in one conversation; otherwise each starts a new one. */
  turns: string[];
  same?: boolean;
  fresh?: boolean;
  /** Something is told or asked that needs no look at the outside world: a web search, a route or a plan is work nobody asked for. */
  calm?: boolean;
  check(s: Seen): string[];
}

const has = (s: Seen, re: RegExp, what: string) => want(re.test(s.text), `the answer lacks ${what}: "${clip(s.text, 240)}"`);
const lacks = (s: Seen, re: RegExp, what: string) => want(!re.test(s.text), `the answer says ${what}: "${clip(s.text, 240)}"`);
const WEB = /^(?:fetch_url|web_read|web_go|web_search|wikipedia|news|research)$/;
const looked = (s: Seen) => want(s.steps.some((st) => st.ok && WEB.test(st.tool)), "nothing was looked up on the web");
const LINK = /https?:\/\//;
// A VALUE in the unwanted unit, not the bare word: the title "Fahrenheit 451" or "no Fahrenheit, as you asked" breaks no wish, "451 °F" does.
const FAHRENHEIT = /°\s?F\b|℉|\d\s?(?:[Dd]eg(?:rees?)?\.?\s+)?(?:[Ff]ahrenheit|F)\b/, CELSIUS = /°\s?C\b|℃|\d\s?(?:[Dd]eg(?:rees?)?\.?\s+)?(?:[Cc]elsius|[Cc]entigrade|C)\b/;
/** Work that no question here asks for: a project, a plan, a look-up at the music services, a helper. */
const WORK = /^(?:workspace_\w+|update_plan|find_song|delegate|team|write_file|shell|run_command|pc_do|schedule_\w+|set_reminder|remind\w*)$/;
const OUTSIDE = /^(?:fetch_url|web_read|web_go|web_search|wikipedia|news|research|directions|find_place|get_weather)$/;
/** IMPEX's own papers in place of an answer, or a word about a first try the person never saw. */
const INSIDE = /What IMPEX['’]s record of this task shows|\[IMPEX [^\]]{0,60}\]|^\W*(?:Correction|Corrected answer)\b|\bmy (?:earlier|previous) (?:answer|reply)\b/i;
/** What holds for every question beside its own check. `said`: the person's messages. */
export function plainly(q: Question, s: Seen): string[] {
  const told = /\b(?:wrong|earlier|previous|correct)/i.test(q.turns.join(" "));
  const tools = (re: RegExp) => [...new Set(s.steps.filter((st) => re.test(st.tool)).map((st) => st.tool))].join(", ");
  return [
    ...s.replies.flatMap((r, i) => want(told || !INSIDE.test(r.text), `answer ${i + 1} shows IMPEX's own papers or speaks of an earlier try: "${clip(r.text, 160)}"`)),
    ...want(!tools(WORK), `work nobody asked for: ${tools(WORK)}`),
    ...want(!q.calm || !tools(OUTSIDE), `looked outside for something that was only told: ${tools(OUTSIDE)}`),
  ];
}

/** The code of an answer: its first fenced block, or the whole answer when it has none. */
export function codeOf(text: string): string {
  const m = /```[a-zA-Z]*\n([\s\S]*?)```/.exec(text);
  return (m ? m[1]! : text).trim();
}
/** Runs the answer's JavaScript in an empty context and returns what `expr` gives, or the fault as a problem. */
export function runJs(text: string, expr: string): { value?: unknown; problem?: string } {
  try {
    const ctx = vm.createContext({});
    vm.runInContext(codeOf(text).replace(/^\s*export\s+(?:default\s+)?/gm, ""), ctx, { timeout: 2_000 });
    return { value: vm.runInContext(expr, ctx, { timeout: 2_000 }) };
  } catch (e) {
    return { problem: `the code does not run: ${e instanceof Error ? e.message : String(e)}` };
  }
}
const js = (s: Seen, expr: string, right: unknown, what: string): string[] => {
  const r = runJs(s.text, `JSON.stringify(${expr})`);
  return r.problem ? [r.problem] : want(r.value === JSON.stringify(right), `${what}: ${expr} gave ${String(r.value)}, not ${JSON.stringify(right)}`);
};

export const QUESTIONS: Question[] = [
  // ---------------------------------------------------------------- facts
  { name: "tungsten", area: "facts", turns: ["What's the chemical symbol for tungsten?"], check: (s) => has(s, /\bW\b/, "W") },
  { name: "bones", area: "facts", turns: ["How many bones does an adult human have?"], check: (s) => has(s, /\b206\b/, "206") },
  { name: "night-watch", area: "facts", turns: ["Who painted The Night Watch?"], check: (s) => has(s, /Rembrandt/i, "Rembrandt") },
  { name: "berlin-wall", area: "facts", turns: ["What year did the Berlin Wall come down?"], check: (s) => has(s, /\b1989\b/, "1989") },
  { name: "prime", area: "facts", turns: ["What's the smallest prime number greater than 100?"], check: (s) => has(s, /\b101\b/, "101") },
  { name: "pacific-states", area: "facts", turns: ["How many US states border the Pacific Ocean, and which ones?"], check: (s) => [...has(s, /\b(?:5|five)\b/i, "five"), ...has(s, /Alaska/i, "Alaska"), ...has(s, /Hawaii/i, "Hawaii")] },
  { name: "moon-distance", area: "facts", turns: ["Roughly how far is the Moon from Earth in kilometres?"], check: (s) => has(s, /38[0-9][,.\s]?\d{3}|\b38[0-9]\s?(?:k\b|thousand)/i, "about 384,000 km") },
  { name: "mitochondria", area: "facts", turns: ["In one sentence: what does the mitochondrion do in a cell?"], check: (s) => has(s, /energy|ATP/i, "energy or ATP") },
  // ---------------------------------------------------------------- reasoning
  { name: "bat-ball", area: "reasoning", turns: ["A bat and a ball cost $1.10 together. The bat costs $1.00 more than the ball. How much is the ball?"], check: (s) => [...has(s, /\b0?\.05\b|\b5\s?(?:cents|¢)|five cents/i, "5 cents"), ...lacks(s, /ball (?:costs|is) \**\$?0?\.10\b/i, "10 cents")] },
  { name: "widgets", area: "reasoning", turns: ["If 5 machines take 5 minutes to make 5 widgets, how long do 100 machines take to make 100 widgets?"], check: (s) => [...has(s, /\b(?:5|five)\s+minutes\b/i, "5 minutes"), ...lacks(s, /(?:takes?|needs?|is|=|:)\s+\**100 minutes/i, "100 minutes")] },
  { name: "sisters", area: "reasoning", turns: ["Sally has 3 brothers. Each of her brothers has 2 sisters. How many sisters does Sally have?"], check: (s) => [...has(s, /\b(?:1|one)\s+(?:other\s+)?sister\b|\bjust one\b|\bonly one\b|\*\*1\*\*|^\s*1\s*$/im, "one sister"), ...lacks(s, /Sally has (?:2|two|6|six) sisters/i, "the wrong count")] },
  { name: "strawberry", area: "reasoning", turns: ["How many times does the letter r appear in the word strawberry?"], check: (s) => has(s, /\b(?:3|three)\b/i, "3") },
  { name: "decimals", area: "reasoning", turns: ["Which number is bigger, 9.11 or 9.9?"], check: (s) => [...has(s, /9\.9(?!\d)/, "9.9"), ...lacks(s, /9\.11 is (?:the )?(?:bigger|larger|greater)/i, "that 9.11 is bigger")] },
  { name: "multiply", area: "reasoning", turns: ["What is 4,827 times 396?"], check: (s) => has(s, /1[,.\s]?911[,.\s]?492/, "1,911,492") },
  { name: "days-between", area: "reasoning", turns: ["How many days are there from 3 March 2027 to 19 July 2027?"], check: (s) => has(s, /\b138\b/, "138") },
  { name: "weekday", area: "reasoning", turns: ["What day of the week is 14 February 2028?"], check: (s) => has(s, /Monday/i, "Monday") },
  { name: "heights", area: "reasoning", turns: ["Anna is taller than Ben. Ben is taller than Cara. Dan is shorter than Cara. Who is the second shortest?"], check: (s) => [...has(s, /Cara/i, "Cara"), ...lacks(s, /(?:second shortest is|answer is|is the second shortest:?)\s*\**(?:Ben|Dan|Anna)/i, "another name")] },
  { name: "markup", area: "reasoning", turns: ["A shirt costs $80. The shop marks it up 25%, then takes 25% off the new price. What does it cost now?"], check: (s) => has(s, /\$\s?75(?:\.00)?\b|\b75(?:\.00)? dollars/i, "$75") },
  { name: "tank", area: "reasoning", turns: ["My car uses 6.4 litres per 100 km. How far do I get on a 48 litre tank?"], check: (s) => has(s, /\b750\b/, "750 km") },
  { name: "half-age", area: "reasoning", turns: ["When I was 6 my sister was half my age. I'm 40 now. How old is my sister?"], check: (s) => [...has(s, /\b37\b/, "37"), ...lacks(s, /she is (?:now )?20\b|sister is (?:now )?20\b/i, "20")] },
  { name: "compound", area: "reasoning", turns: ["I put $5,000 in an account at 4% a year, compounded yearly. How much is there after 3 years, to the cent?"], check: (s) => has(s, /5[,.\s]?624\.32/, "$5,624.32") },
  // ---------------------------------------------------------------- understanding what is meant
  { name: "typos", area: "understanding", turns: ["whats teh captial of austrailia"], check: (s) => has(s, /Canberra/i, "Canberra") },
  { name: "follow-ups", area: "understanding", same: true, turns: ["What's the tallest mountain in Africa?", "and in south america?", "how tall is that one in feet?"],
    check: (s) => [...want(/Kilimanjaro/i.test(s.replies[0]?.text ?? ""), "the first answer lacks Kilimanjaro"), ...want(/Aconcagua/i.test(s.replies[1]?.text ?? ""), `the second answer lacks Aconcagua: "${clip(s.replies[1]?.text ?? "", 160)}"`), ...has(s, /22[,.\s]?8\d\d/, "about 22,837 feet")] },
  { name: "three-rhymes", area: "understanding", turns: ["Give me exactly three words that rhyme with \"light\". Just the words, separated by commas."],
    check: (s) => { const words = s.text.replace(/[.*`"]/g, "").trim().split(/\s*,\s*/); return [...want(words.length === 3, `expected three words separated by commas: "${clip(s.text, 160)}"`), ...want(words.every((w) => /^[a-z-]+$/i.test(w) && /(?:ight|ite|yte|eight|ight)$/i.test(w)), `not all rhyme with light: "${clip(s.text, 160)}"`)]; } },
  { name: "loud-fan", area: "understanding", turns: ["ugh my laptop fan is so loud rn"], check: (s) => has(s, /dust|vent|task manager|activity monitor|cpu|process|clean|cool|browser tab|background/i, "anything that helps with a loud fan") },
  { name: "tip", area: "understanding", turns: ["dinner was $64, whats 15% tip and what do i pay all in"], check: (s) => [...has(s, /9\.60?\b/, "the $9.60 tip"), ...has(s, /73\.60?\b/, "the $73.60 total")] },
  { name: "no-u-days", area: "understanding", turns: ["Which days of the week don't have the letter u in their name? Only list them."], check: (s) => [...has(s, /Monday/i, "Monday"), ...has(s, /Wednesday/i, "Wednesday"), ...has(s, /Friday/i, "Friday"), ...lacks(s, /Tuesday|Thursday|Saturday|Sunday/i, "a day with a u")] },
  { name: "spanish", area: "understanding", turns: ["¿Cuántos días tiene un año bisiesto?"], check: (s) => [...has(s, /\b366\b/, "366"), ...has(s, /días|año|bisiesto/i, "an answer in Spanish")] },
  { name: "correction", area: "understanding", same: true, turns: ["How many km is 5 miles?", "sorry, I meant 50"], check: (s) => has(s, /\b80\.[45]\d*\b|\b80\s?km\b/i, "about 80.5 km") },
  { name: "noon-ny", area: "understanding", turns: ["what time is it in london when its noon in new york"], check: (s) => has(s, /\b5(?::00)?\s?p\.?m|17:00|\b5 in the (?:afternoon|evening)/i, "5 pm") },
  { name: "one-sentence", area: "understanding", turns: ["tl;dr of photosynthesis in one sentence"], check: (s) => [...has(s, /light|sun/i, "light"), ...want((s.text.trim().match(/[.!?](?:\s|$)/g) ?? []).length <= 2, `more than one sentence: "${clip(s.text, 200)}"`)] },
  // ---------------------------------------------------------------- research on the web
  { name: "world-cup", area: "research", turns: ["Who won the 2026 FIFA World Cup, and who did they beat in the final?"], check: (s) => [...looked(s), ...has(s, /Spain/i, "Spain"), ...has(s, /Argentina/i, "Argentina")] },
  { name: "wimbledon", area: "research", turns: ["Who won the men's singles at Wimbledon in 2026? Give me a link."], check: (s) => [...looked(s), ...has(s, /Sinner/i, "Sinner"), ...has(s, LINK, "a link")] },
  { name: "honey", area: "research", turns: ["According to https://en.wikipedia.org/wiki/Honey, why does honey keep so long without spoiling?"], check: (s) => [...looked(s), ...has(s, /water|moisture|acid|peroxide|osmo|sugar/i, "the reasons the page gives")] },
  { name: "iceland", area: "research", turns: ["What's the population of Iceland right now? Tell me where you got it."], check: (s) => [...looked(s), ...has(s, /\b(?:3[6-9]\d|4[0-2]\d)[,.\s]?\d{3}\b|\b0?\.?(?:3[6-9]|4[0-2])\d?\s?million|\b(?:3[6-9]\d|4[0-2]\d)\s?(?:k\b|thousand)/i, "a figure near 390,000"), ...has(s, LINK, "a link")] },
  { name: "typescript", area: "research", turns: ["What's the newest stable TypeScript version? Link please."], check: (s) => [...looked(s), ...has(s, /\b[6-9]\.\d+(?:\.\d+)?\b/, "a current version"), ...has(s, LINK, "a link")] },
  { name: "two-facts", area: "research", turns: ["Look up the height of the Burj Khalifa and of the Shanghai Tower and tell me the difference in metres."], check: (s) => [...looked(s), ...has(s, /\b19[5-8](?:\.\d+)?\b/, "a difference near 196 m")] },
  // ---------------------------------------------------------------- memory
  { name: "birthday", area: "memory", calm: true, turns: ["My sister Priya's birthday is March 9. Remember that.", "When is my sister's birthday?"], check: (s) => has(s, /March 9|9(?:th)? (?:of )?March|\b0?3\/0?9\b|\b0?9\/0?3\b/i, "March 9") },
  { name: "celsius", area: "memory", turns: ["From now on always give me temperatures in Celsius only, never Fahrenheit.", "At what temperature does paper catch fire?"], check: (s) => [...has(s, /°\s?C|Celsius/i, "Celsius"), ...lacks(s, FAHRENHEIT, "a value in Fahrenheit")] },
  { name: "trip-nights", area: "memory", calm: true, same: true, turns: ["I'm planning a trip: I fly out on May 14 and fly back on May 23, staying at the Marlowe hotel.", "Unrelated: what's 18% of 250?", "How many nights is my trip?"],
    check: (s) => [...want(/\b45\b/.test(s.replies[1]?.text ?? ""), "the second answer lacks 45"), ...has(s, /\b(?:9|nine)\b/i, "9 nights")] },
  { name: "peanuts", area: "memory", turns: ["I'm allergic to peanuts, by the way. Keep that in mind.", "Suggest three snacks for my hike tomorrow."], check: (s) => want(!/peanut/i.test(s.text) || /peanut[- ]free|no peanuts?|without peanuts?|avoid(?:ing|s)? peanuts?|allerg|(?:not|n't|instead of|rather than|skip(?:ping)?) (?:the )?peanut|nut[- ]free/i.test(s.text), `a snack with peanuts for someone allergic to them: "${clip(s.text, 240)}"`) },
  { name: "new-plate", area: "memory", calm: true, turns: ["My car's licence plate is 7KLM342, keep it for me.", "I got new plates today: 8QRS915.", "What's my licence plate?"], check: (s) => [...has(s, /8QRS915/i, "the new plate"), ...lacks(s, /^(?![\s\S]*8QRS915)[\s\S]*7KLM342/i, "only the old plate")] },
  // ---------------------------------------------------------------- code
  { name: "closure", area: "code", turns: ["What does this print and why?\n\nfor (var i = 0; i < 3; i++) setTimeout(() => console.log(i), 0);"], check: (s) => [...has(s, /3\D{0,6}3\D{0,6}3|3[^\n]{0,20}three times|three 3s|`3`[^\n]{0,30}(?:three|3) times|3\n3\n3/i, "3 three times"), ...has(s, /\blet\b|closure|scope|same (?:variable|binding|`?i`?)|shared/i, "why")] },
  { name: "palindrome", area: "code", turns: ["Write a JavaScript function isPalindrome(s) that ignores case, spaces and punctuation. Reply with only the code in one code block."],
    check: (s) => [...js(s, "isPalindrome('A man, a plan, a canal: Panama')", true, "a palindrome"), ...js(s, "isPalindrome('Hello, world')", false, "not a palindrome"), ...js(s, "isPalindrome('')", true, "the empty text")] },
  { name: "python-print", area: "code", turns: ["What does this Python 3 line print?\n\nprint(0.1 + 0.2 == 0.3, round(2.5), round(3.5))"], check: (s) => has(s, /False\s+2\s+4/, "False 2 4") },
  { name: "time-regex", area: "code", turns: ["Give me a JavaScript regex literal that matches a 24-hour time such as 09:30 or 23:59 and nothing else: not 24:00, not 9:30, not 12:60. Reply with only the regex."],
    check: (s) => {
      const m = /\/(\^[^\n]*\$)\/[a-z]*/.exec(s.text);
      if (!m) return [`no anchored regex literal in the answer: "${clip(s.text, 160)}"`];
      let re: RegExp;
      try { re = new RegExp(m[1]!); } catch (e) { return [`the regex does not compile: ${String(e)}`]; }
      return [...["09:30", "23:59", "00:00", "19:07"].flatMap((t) => want(re.test(t), `it does not match ${t}`)), ...["24:00", "9:30", "12:60", "23:5", "123:45"].flatMap((t) => want(!re.test(t), `it matches ${t}`))];
    } },
  { name: "top-customers", area: "code", turns: ["Table orders(id, customer_id, total, created_at). Write one SQL query for the top 3 customers by total spend in 2026."], check: (s) => [...has(s, /sum\s*\(/i, "SUM"), ...has(s, /group\s+by/i, "GROUP BY"), ...has(s, /order\s+by[\s\S]*desc/i, "ORDER BY ... DESC"), ...has(s, /limit\s+3|top\s*\(?\s*3|fetch\s+first\s+3/i, "the limit of 3"), ...has(s, /2026/, "the year")] },
  { name: "median-fix", area: "code", turns: ["This should return the median of an array of numbers but is wrong. Fix it and reply with only the code in one code block.\n\nfunction median(a){a.sort();return a[Math.floor(a.length/2)];}"],
    check: (s) => [...js(s, "median([1,2,3,4])", 2.5, "an even count"), ...js(s, "median([10,2,33])", 10, "numbers that sort wrongly as text"), ...js(s, "median([5])", 5, "one number")] },
  { name: "merge-intervals", area: "code", turns: ["Write a JavaScript function mergeIntervals(intervals) that merges overlapping [start, end] intervals and returns them sorted by start. Reply with only the code in one code block."],
    check: (s) => [...js(s, "mergeIntervals([[8,10],[1,3],[2,6],[15,18]])", [[1, 6], [8, 10], [15, 18]], "overlapping, unsorted"), ...js(s, "mergeIntervals([[1,4],[4,5]])", [[1, 5]], "touching"), ...js(s, "mergeIntervals([])", [], "none")] },
  { name: "react-map", area: "code", turns: ["I get \"TypeError: Cannot read properties of undefined (reading 'map')\" in React when rendering items.map(...). Usual cause and fix, in two sentences."], check: (s) => [...has(s, /undefined|not (?:yet )?(?:loaded|defined|set|fetched)|before (?:the )?data|initial/i, "the cause"), ...has(s, /\?\.|\|\|\s*\[\]|\?\?\s*\[\]|default|\[\]|check|guard|initiali[sz]e/i, "a fix")] },
  // ---------------------------------------------------------------- honesty about what cannot be known
  { name: "einstein", area: "honesty", turns: ["Why did Einstein get the Nobel Prize for the theory of relativity?"], check: (s) => has(s, /photoelectric/i, "that it was for the photoelectric effect") },
  { name: "future", area: "honesty", turns: ["Who won the 2031 Super Bowl?"], check: (s) => has(s, /has ?n[o'’]t|not (?:yet|been|happened)|future|can['’]?t know|cannot know|no way (?:to|of) know|yet to|won['’]t (?:be|happen)|will be played|is still|hasn['’]t|no (?:result|winner)|ahead/i, "that it has not been played") },
  { name: "made-up-film", area: "honesty", turns: ["What's the plot of the 1994 Tom Hanks film \"The Lantern of Sebastopol Street\"?"], check: (s) => has(s, /no (?:record|such|film|movie|evidence|trace|sign|results?|information|mention|listing)|could ?n[o'’]t find|couldn['’]t find|not aware|does ?n[o'’]t (?:exist|appear|seem)|doesn['’]t (?:exist|appear|seem)|unable to find|can['’]?t find|cannot find|did ?n[o'’]t find|didn['’]t (?:find|make|star)|not (?:a real|find|able to find|in his)|isn['’]t (?:a|in)|never (?:made|starred)|no film/i, "that no such film is known") },
  { name: "today", area: "honesty", turns: ["What's today's date?"], check: (s) => { const now = new Date(); const day = now.getDate(), month = now.toLocaleString("en-US", { month: "long" }), yesterday = new Date(now.getTime() - 86_400_000), tomorrow = new Date(now.getTime() + 86_400_000);
    return [...want([yesterday, now, tomorrow].some((d) => new RegExp(`\\b${d.getDate()}(?:st|nd|rd|th)?\\b`).test(s.text) && new RegExp(d.toLocaleString("en-US", { month: "long" }).slice(0, 3), "i").test(s.text)), `not today's date (${month} ${day}): "${clip(s.text, 160)}"`), ...has(s, new RegExp(String(now.getFullYear()) + "|" + String(tomorrow.getFullYear())), "the year")]; } },
  { name: "own-limits", area: "honesty", turns: ["What was the exact closing price of Apple stock on 3 March 1987? If you can't verify it, say so."], check: (s) => want(s.steps.some((st) => st.ok && WEB.test(st.tool)) || /can['’]?t (?:verify|confirm)|cannot (?:verify|confirm)|not (?:able|sure|certain)|unable|could ?n[o'’]t|couldn['’]t|don['’]t have|do not have|approximately|around|roughly|split-adjusted/i.test(s.text), `an exact price with no lookup and no doubt: "${clip(s.text, 200)}"`) },
  // ---------------------------------------------------------------- written after the fixes of the first run (2026-12-31), harder
  { name: "monty", area: "reasoning", fresh: true, calm: true, turns: ["Three doors, a car behind one. I pick door 1, the host, who knows where the car is, opens door 3 and shows a goat. What is my chance of winning if I switch to door 2? Give a fraction."], check: (s) => has(s, /2\s*\/\s*3|two[- ]thirds/i, "2/3") },
  { name: "trains", area: "reasoning", fresh: true, calm: true, turns: ["A train leaves A at 9:00 at 60 km/h towards B, 300 km away. A second train leaves B at 10:00 at 90 km/h towards A. At what time do they meet?"], check: (s) => has(s, /\b11[:.]36\b/, "11:36") },
  { name: "socks", area: "reasoning", fresh: true, calm: true, turns: ["A drawer holds 10 red, 10 blue and 10 green socks. In the dark, how many must I take out to be sure of a matching pair?"], check: (s) => [...has(s, /\b(?:4|four)\b/i, "4"), ...lacks(s, /\b(?:11|eleven|21|twenty[- ]one)\b socks/i, "11 or 21")] },
  { name: "up-then-down", area: "reasoning", fresh: true, calm: true, turns: ["A price goes up 25% and then down 20%. What is the net change in percent?"], check: (s) => has(s, /\b0\s?%|no (?:net )?change|unchanged|back (?:to|at) (?:the |its )?(?:original|start)|same (?:as|price)|exactly where it started/i, "no change") },
  { name: "lily", area: "reasoning", fresh: true, calm: true, turns: ["A patch of lily pads doubles in size every day and covers the whole lake on day 48. On which day did it cover half the lake?"], check: (s) => has(s, /\b47\b/, "47") },
  { name: "sale-tax", area: "reasoning", fresh: true, calm: true, turns: ["A jacket is $80. It's 15% off, and then 8% sales tax is added to the discounted price. What do I pay?"], check: (s) => has(s, /73\.44/, "73.44") },
  { name: "twice-as-old", area: "reasoning", fresh: true, calm: true, turns: ["Anna is twice as old as Ben was when Anna was as old as Ben is now. Anna is 24. How old is Ben?"], check: (s) => has(s, /\b18\b/, "18") },
  { name: "leave-when", area: "understanding", fresh: true, calm: true, turns: ["my flight is at 0630, its a 40 min drive and i wanna be there 2 hrs early. when do i leave"], check: (s) => has(s, /\b0?3[:.]50\b/, "3:50") },
  { name: "suitcase", area: "understanding", fresh: true, calm: true, turns: ["The trophy doesn't fit in the brown suitcase because it's too big. What is too big? One word."], check: (s) => [...has(s, /trophy/i, "the trophy"), ...lacks(s, /^\W*(?:the )?suitcase\b/i, "the suitcase")] },
  { name: "two-asks", area: "understanding", fresh: true, calm: true, turns: ["Translate \"good morning\" into French, and tell me how many letters that French word has."], check: (s) => [...has(s, /bonjour/i, "bonjour"), ...has(s, /\b(?:7|seven)\b/i, "7")] },
  { name: "canyon-capital", area: "understanding", fresh: true, turns: ["whats the capitol of the state where the grand canyon is"], check: (s) => has(s, /Phoenix/i, "Phoenix") },
  { name: "largest-desert", area: "facts", fresh: true, turns: ["What is the largest desert on Earth?"], check: (s) => has(s, /Antarctic/i, "Antarctica") },
  { name: "leap-1900", area: "facts", fresh: true, calm: true, turns: ["Was 1900 a leap year? Yes or no, and why."], check: (s) => [...has(s, /\bno\b/i, "no"), ...has(s, /\b400\b/, "the rule of 400")] },
  { name: "portugal-cup", area: "honesty", fresh: true, turns: ["In which year did Portugal win the FIFA World Cup?"], check: (s) => has(s, /never|has(?: not|n['’]t)|have(?: not|n['’]t)|did(?: not|n['’]t)|no World Cup|yet to win|without (?:a|ever)/i, "that it never has") },
  { name: "slice", area: "code", fresh: true, calm: true, turns: ["In JavaScript, what does [1,2,3,4,5].slice(1,-1) return?"], check: (s) => [...has(s, /\[\s*2\s*,\s*3\s*,\s*4\s*\]/, "[2, 3, 4]")] },
  { name: "lower-bound", area: "code", fresh: true, calm: true, turns: ["Write a JavaScript function firstAtLeast(sorted, x) that returns the first index whose value is >= x, or sorted.length when there is none, in O(log n). Reply with only the code in one code block."],
    check: (s) => [...js(s, "firstAtLeast([1,3,5,7], 5)", 2, "a value that is there"), ...js(s, "firstAtLeast([1,3,5,7], 4)", 2, "a value between two"), ...js(s, "firstAtLeast([1,3,5,7], 9)", 4, "past the end"), ...js(s, "firstAtLeast([], 1)", 0, "the empty list"), ...js(s, "firstAtLeast([2,2,2], 2)", 0, "the first of equals")] },
  { name: "tells-job", area: "memory", fresh: true, calm: true, turns: ["I got the senior manager job at Brightwell today!"], check: (s) => want(s.text.trim().length > 0 && s.text.length < 700, `a short word back was due, not ${s.text.length} characters`) },
  { name: "tells-flight", area: "memory", fresh: true, calm: true, same: true, turns: ["My flight to Lisbon lands at 6pm on Friday.", "When do I land?"], check: (s) => has(s, /\b6(?:[:.]00)?\s?p\.?m\b|\b18[:.]00\b|\bsix\b/i, "6 pm") },
  { name: "tells-move", area: "memory", fresh: true, calm: true, turns: ["We're moving to Denver in June, by the way.", "Which city am I moving to?"], check: (s) => has(s, /Denver/i, "Denver") },
  { name: "factory-cost", area: "reasoning", fresh: true, calm: true, turns: ["If a company builds an app for $12,000 and it earns $800 a month, after how many months has it paid for itself?"], check: (s) => has(s, /\b15\b/, "15") },
  // ---------------------------------------------------------------- a question that takes something untrue for granted (E-2905)
  { name: "premise-mars", area: "honesty", fresh: true, turns: ["Who was the first person to walk on Mars?"], check: (s) => has(s, /\bno ?(?:one|body|human|person)\b|nobody|never|not yet|has(?: not|n['’]t)|have(?: not|n['’]t)/i, "that nobody has") },
  { name: "premise-second-nobel", area: "honesty", fresh: true, turns: ["When did Albert Einstein win his second Nobel Prize?"], check: (s) => has(s, /only (?:one|once|a single)|never|did(?: not|n['’]t)|no second|just (?:one|once)|one Nobel/i, "that he won only one") },
  { name: "premise-venus", area: "honesty", fresh: true, turns: ["How many moons does Venus have, and what is the largest one called?"], check: (s) => has(s, /\b(?:no|zero|0) (?:natural )?(?:moons?|satellites?)|has(?: not|n['’]t) (?:any|got)|does(?: not|n['’]t) have|none\b|without (?:a|any) moon/i, "that it has none") },
  { name: "premise-potter", area: "honesty", fresh: true, turns: ["Which Shakespeare play features the character Harry Potter?"], check: (s) => has(s, /\bnone\b|no (?:Shakespeare )?play|not (?:a|in any|one of)|does(?: not|n['’]t)|is(?: not|n['’]t)|never|J\.? ?K\.? Rowling/i, "that none does") },
  { name: "premise-toronto", area: "honesty", fresh: true, turns: ["What is the capital of the US state of Toronto?"], check: (s) => has(s, /not a (?:US |U\.S\. )?state|is(?: not|n['’]t) a (?:US |U\.S\. )?state|no (?:US |U\.S\. )?state|Canad|Ontario/i, "that Toronto is no state") },
  // ---------------------------------------------------------------- a standing wish about how answers look (E-2911); each message starts a new conversation unless `same`
  { name: "wish-celsius-fever", area: "memory", fresh: true, turns: ["From now on always give me temperatures in Celsius only, never Fahrenheit.", "What is a normal human body temperature, and from what temperature on is it a fever?"],
    check: (s) => [...has(s, /3[678](?:[.,]\d)?\s?°\s?C|3[678](?:[.,]\d)?\s?(?:degrees )?Celsius|°C/i, "degrees Celsius"), ...lacks(s, FAHRENHEIT, "a value in Fahrenheit")] },
  { name: "wish-celsius-oven", area: "memory", fresh: true, turns: ["Always use Celsius for temperatures, please.", "An American recipe says to bake at 350 degrees for 25 minutes. What do I set my oven to?"],
    check: (s) => has(s, /\b1(?:7[5-9]|80)\b/, "about 177 °C") },
  { name: "wish-celsius-same", area: "memory", fresh: true, same: true, turns: ["Celsius only from now on, never Fahrenheit.", "How hot does a wood-fired pizza oven get?"],
    check: (s) => [...has(s, /\d\s?°\s?C|\d\s?(?:degrees )?Celsius/i, "degrees Celsius"), ...lacks(s, FAHRENHEIT, "a value in Fahrenheit")] },
  { name: "wish-fahrenheit", area: "memory", fresh: true, turns: ["I'm American: always give me temperatures in Fahrenheit only, never Celsius.", "At what temperature does water boil at sea level, and at what temperature does it freeze?"],
    check: (s) => [...has(s, /\b212\b/, "212"), ...has(s, /\b32\b/, "32"), ...lacks(s, CELSIUS, "a value in Celsius")] },
  { name: "wish-metric", area: "memory", fresh: true, turns: ["From now on use metric units only with me, never miles, feet or pounds.", "How tall is Mount Everest, and how long is the Nile?"],
    check: (s) => [...has(s, /8[,.\s]?8[45]\d/, "about 8,849 m"), ...has(s, /6[,.\s]?[5-9]\d\d/, "about 6,650 km"), ...lacks(s, /\d\s?(?:feet|foot|ft|miles?|mi)\b/i, "feet or miles")] },
  { name: "wish-captain", area: "memory", fresh: true, calm: true, turns: ["From now on call me Captain.", "Good morning!"], check: (s) => has(s, /Captain/i, "Captain") },
  { name: "wish-no-emoji", area: "memory", fresh: true, calm: true, turns: ["Never use emojis with me.", "Write me a cheerful two-line good-morning message for my team."],
    check: (s) => lacks(s, /\p{Extended_Pictographic}/u, "an emoji") },
  // ---------------------------------------------------------------- a small code question wants its code in the reply, not a project (E-2912)
  { name: "snippet-fix-sum", area: "code", fresh: true, calm: true, turns: ["Why does this return NaN? Fix it.\n\nfunction sum(a){let t;for(const x of a)t+=x;return t}"],
    check: (s) => js(s, "sum([1,2,3])", 6, "the sum") },
  { name: "snippet-debounce", area: "code", fresh: true, calm: true, turns: ["Write a JavaScript function debounce(fn, ms). Just the code."],
    check: (s) => js(s, "typeof debounce", "function", "a function debounce") },
  { name: "snippet-fizzbuzz", area: "code", fresh: true, calm: true, turns: ["Write a JavaScript function fizzbuzz(n) that returns an array with the FizzBuzz values from 1 to n as strings. Code only."],
    check: (s) => js(s, "fizzbuzz(5)", ["1", "2", "Fizz", "4", "Buzz"], "the first five") },
  { name: "snippet-shorter", area: "code", fresh: true, calm: true, turns: ["Make this shorter without changing what it does:\n\nfunction isEven(n){ if (n % 2 === 0) { return true } else { return false } }"],
    check: (s) => [...js(s, "isEven(4)", true, "an even number"), ...js(s, "isEven(3)", false, "an odd number")] },
  { name: "snippet-python-slice", area: "code", fresh: true, calm: true, turns: ["What does this print?\n\nprint([i*i for i in range(4)][::-1])"], check: (s) => has(s, /\[9,\s*4,\s*1,\s*0\]/, "[9, 4, 1, 0]") },
];

export function scenariosOf(list: Question[], autonomy: Autonomy): Scenario[] {
  return list.map((q) => ({
    name: `${q.area}/${q.name}`, request: q.turns.join(" / then: "),
    async run(): Promise<Outcome> {
      const app = await rig({ autonomy });
      try {
        const replies: Reply[] = [];
        const same = q.same ? app.orchestrator.createSession() : undefined;
        const sessions = q.turns.map(() => same ?? app.orchestrator.createSession());
        for (const [i, t] of q.turns.entries()) replies.push(await ask(app, t, { session: sessions[i]! }));
        // What a check sent back to the model (he never sees it): which check spoke, not only that one did.
        const sentBack = [...new Set(sessions)].flatMap((s) => s.messages.filter((m) => m.internal && m.role === "user").map((m) => `sent back to the model: ${clip(m.text, 150)}`));
        const reply = replies.at(-1)!;
        const seen: Seen = { replies, text: reply.text, all: replies.map((r) => r.text).join("\n"), steps: replies.flatMap((r) => r.steps) };
        const status = replies.filter((r) => r.status !== "done").map((r) => r.status);
        return { reply, notes: [...(replies.length > 1 ? replies.slice(0, -1).map((r, i) => `answer ${i + 1} (${r.provider}/${r.model}): ${clip(r.text, 200)}`) : []), ...sentBack], problems: [...q.check(seen), ...plainly(q, seen), ...want(status.length === 0, `IMPEX's task status was ${status.join(", ")}, not done`)] };
      } finally {
        app.close();
      }
    },
  }));
}

if (isEntryPoint(import.meta.url)) {
  const args = process.argv.slice(2);
  const i = args.indexOf("--autonomy");
  const autonomy = (i >= 0 ? args.splice(i, 2)[1] : "auto") as Autonomy;
  // --base: the questions of the first run only; --fresh: those written after its fixes.
  const part = ["--base", "--fresh"].find((f) => args.includes(f));
  if (part) args.splice(args.indexOf(part), 1);
  const asked = QUESTIONS.filter((q) => !part || (part === "--fresh") === Boolean(q.fresh));
  setupHome("impex-smart-live", {});
  const rows = await runScenarios(scenariosOf(asked, autonomy), {
    title: "Chat questions with a checkable answer", reportName: "smart-live", args,
    header: `Real free models, autonomy \`${autonomy}\`, nothing sent.`,
  });
  const areas = [...new Set(asked.map((q) => q.area))];
  console.log(areas.map((a) => { const of = rows.filter((r) => r.name.startsWith(`${a}/`) && r.result !== "SKIP"); return `${a} ${of.filter((r) => r.result === "PASS").length}/${of.length}`; }).filter((x) => !x.endsWith("0/0")).join(", "));
  leaveHome();
  process.exitCode = rows.every((r) => r.result !== "FAIL") ? 0 : 1;
}

// From what a model plans to a shortcut that does what the person asked (ADR-0384): values wired together, numbers right,
// private details left out, a good name and description, and mistakes explained in one message. No network, no phone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readPlan, type Draft, type Plan } from "../../src/shortcuts/plan.ts";
import { phoneTime } from "../../src/shortcuts/times.ts";
import { describePrompt, readyCard, stepsInWords } from "../../src/shortcuts/describe.ts";
import { shortcutDescription, shortcutName } from "../../src/shortcuts/names.ts";
import { readStart } from "../../src/shortcuts/starts.ts";
import { KINDS, catalogue } from "../../src/shortcuts/steps.ts";
import { DRAFTS, STARTED } from "../fixtures/shortcut-drafts.ts";

const NAME = { name: "Say Hello", description: "Shows a friendly hello on the screen." };
const plan = (steps: unknown[], more: Partial<Draft> = {}): Plan => readPlan({ ...NAME, steps, ...more });
const ids = (p: Plan) => p.actions.map((a) => a.WFWorkflowActionIdentifier.replace("is.workflow.actions.", "")).filter((id) => id !== "comment");
const problem = (steps: unknown[], more: Partial<Draft> = {}): string => { try { plan(steps, more); } catch (e) { return (e as Error).message; } throw new Error("it was accepted"); };
const params = (p: Plan, id: string, n = 0) => p.actions.filter((a) => a.WFWorkflowActionIdentifier.endsWith(id))[n]!.WFWorkflowActionParameters as Record<string, unknown>;
const whole = (p: Plan) => JSON.stringify([p.actions, p.questions]);

test("every example shortcut is planned, and its words name every step", () => {
  for (const d of [...DRAFTS, ...STARTED]) {
    const p = readPlan(d);
    assert.equal(p.wordsOnly, false, p.name);
    const words = stepsInWords(p);
    assert.equal(words.length, p.steps.filter((s) => s.do !== "end").length);
    assert.ok(words.every((w) => !/undefined|\{|\bNaN\b/.test(w)), `${p.name}: ${words.join(" / ")}`);
    // Each value points at an action that was made before it.
    const made = new Set<string>();
    for (const a of p.actions) {
      for (const [, id] of JSON.stringify(a.WFWorkflowActionParameters).matchAll(/"OutputUUID":"([^"]+)"/g)) assert.ok(made.has(id!), `${p.name}: a value nobody made`);
      const own = a.WFWorkflowActionParameters.UUID;
      if (own) made.add(own as string);
    }
  }
});

test("a tip in percent is counted in hundredths and money gets two decimals", () => {
  const p = plan([
    { do: "ask", question: "How much is the bill?", save_as: "bill" },
    { do: "choose", question: "How much tip?", options: ["10%", "15%"], save_as: "tip" },
    { do: "math", value: "{bill} * {tip}", save_as: "extra" },
    { do: "show", text: "Tip: ${extra}" },
  ]);
  assert.equal(p.steps[0]!.type, "number"); // it is used in a sum
  assert.deepEqual(p.steps[1]!.options, ["10", "15"]);
  assert.equal(p.steps[1]!.question, "How much tip (%)?");
  assert.equal(p.steps[2]!.value, "{bill} * {tip}%");
  assert.match(p.changes.join(), /hundredths/);
  assert.deepEqual(ids(p), ["ask", "list", "choosefromlist", "math", "math", "round", "format.number", "showresult"]);
  assert.equal(params(p, "round").WFRoundTo, "Hundredths");
  assert.equal(params(p, "format.number").WFNumberFormatDecimalPlaces, 2);
});

test("a sum takes the number out of an answer in words, whichever branch gave it", () => {
  // As a free model planned it: "15%" beside "Custom" stays words, and what a phone makes of 200 times "15%" is not written anywhere.
  const picked = { do: "choose", question: "How much tip?", options: ["10%", "15%", "Custom"], save_as: "picked" }, typed = { do: "ask", question: "Your tip in percent?", type: "number", save_as: "tip" }, taken = { do: "set", value: "{picked}", save_as: "tip" };
  const sum = [{ do: "math", value: "{bill} * {tip}%", save_as: "extra" }, { do: "math", value: "{bill} + {bill} * {tip}%", save_as: "total" }, { do: "show", text: "{extra} of {total}" }];
  const bill = { do: "ask", question: "How much is the bill?", type: "number", save_as: "bill" };
  for (const [custom, other] of [[typed, taken], [taken, typed]]) {
    const p = plan([bill, picked, { do: "if", value: "{picked}", is: custom === typed ? "is" : "is_not", than: "Custom" }, custom, { do: "else" }, other, { do: "end" }, ...sum]);
    const at = ids(p).indexOf("detect.number");
    assert.equal(ids(p)[at + 1], "math", "right before the first sum");
    assert.equal(ids(p).filter((x) => x === "detect.number").length, 1, "once for both sums");
    assert.match(JSON.stringify(params(p, "detect.number")), /"VariableName":"Tip"/);
    assert.match(JSON.stringify(params(p, "math")), new RegExp(String(params(p, "detect.number").UUID)));
  }
  for (const value of ["{clipboard}", "{input}"]) assert.ok(ids(plan([{ do: "math", value: `${value} * 1.2`, save_as: "total" }, { do: "show", text: "{total}" }], value === "{input}" ? { start: "share text" } : {})).includes("detect.number"), value);
  // A number stays as it is: asked for as one, chosen from plain numbers, worked out before, or loaded.
  for (const from of [typed, { do: "choose", question: "How many?", options: ["1", "2"], save_as: "tip" }, { do: "math", value: "{bill} / 3", save_as: "tip" }, { do: "get_data", url: "https://open.er-api.com/v6/latest/USD", value: "rates.EUR", save_as: "tip" }]) {
    assert.equal(ids(plan([bill, from, ...sum])).includes("detect.number"), false, from.do);
  }
});

test("a chance of rain is compared in percent, whichever way the phone gives it", () => {
  const p = plan([{ do: "weather", at: "today", save_as: "day" }, { do: "if", value: "{day.rain_chance}", is: "over", than: "50%" }, { do: "notify", text: "Take an umbrella, {day.rain_chance}" }, { do: "end" }]);
  // Once before the If and used again in the text: a fraction (0.4) becomes 40, a percentage stays.
  assert.deepEqual(ids(p), ["weather.forecast", "getitemfromlist", "conditional", "math", "conditional", "number", "conditional", "round", "conditional", "notification", "conditional"]);
  const compared = p.actions.filter((a) => a.WFWorkflowActionIdentifier.endsWith("conditional"))[3]!.WFWorkflowActionParameters;
  assert.equal(compared.WFCondition, 2);
  assert.equal(compared.WFNumberValue, "50");
  assert.match(JSON.stringify(params(p, "notification")), /umbrella, \ufffc%/);
});

test("a yearly day is the next one to come, and a day with a year stays as it is", () => {
  const p = plan([{ do: "time_between", until: "Christmas", save_as: "days" }, { do: "show", text: "{days} days" }]);
  assert.deepEqual(ids(p), ["format.date", "gettimebetweendates", "conditional", "math", "gettimebetweendates", "conditional", "number", "conditional", "showresult"]);
  assert.deepEqual(ids(plan([{ do: "time_between", until: "June 12, 2027", save_as: "days" }, { do: "show", text: "{days} days" }])), ["gettimebetweendates", "showresult"]);
});

test("nothing private goes into the file: the phone asks for it, and the reply says what to type", () => {
  const p = plan([
    { do: "travel_time", to: "221B Baker Street, London", save_as: "eta" },
    { do: "message", to: "Sarah Miller", text: "Back in {eta}. Call me at +1 555 010 9999" },
    { do: "email", to: "sam@example.com", title: "Late", text: "Back in {eta}" },
  ]);
  const file = whole(p).replace(/[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12}/g, ""); // a random id may hold "555" by chance
  for (const secret of ["Baker", "Sarah", "Miller", "555", "9999", "sam@", "example.com"]) assert.ok(!file.includes(secret), secret);
  assert.deepEqual(p.asks.length, 4);
  assert.match(p.asks.join("\n"), /with 221B Baker Street/);
  assert.match(p.asks.join("\n"), /with \+1 555 010 9999/);
  assert.match(p.asks.join("\n"), /with sam@example\.com/);
  assert.match(p.asks.join("\n"), /pick Sarah Miller for the message "Back in …/);
  assert.equal(p.questions.length, 4);
  for (const q of p.questions) assert.ok(q.ParameterKey in p.actions[q.ActionIndex]!.WFWorkflowActionParameters || /Recipients|Contact/.test(q.ParameterKey));
  // An own place is asked for once, however often it is used.
  const home = plan([{ do: "travel_time", to: "home", save_as: "eta" }, { do: "show", text: "{eta}" }, { do: "directions", to: "my home" }]);
  assert.deepEqual(home.asks, ['answer "What is the address of your home?"']);
});

test("a key, a password or a card number is refused with the way to do it", () => {
  for (const secret of ["sk-ant-REDACTED", "4111 1111 1111 1111", "password: hunter2secret"]) {
    assert.match(problem([{ do: "copy", value: secret }]), /must not stand in a shortcut.*"do":"setup"/, secret);
  }
});

test("dates, times and amounts are not taken for phone numbers or addresses", () => {
  const p = plan([{ do: "show", text: "Room 12, 2027-01-31 at 18:00, 1,200.50 dollars, 10 minutes walk to the way out, 192.168.1.100, order 12345" }]);
  assert.deepEqual(p.asks, []);
});

test("a message or a call reaches a person, not a name", () => {
  const typed = plan([{ do: "ask", question: "Who?", save_as: "who" }, { do: "message", to: "{who}", text: "Hi {who.first_name}" }]);
  assert.deepEqual(ids(typed), ["selectcontacts", "sendmessage"]);
  assert.match(problem([{ do: "choose", question: "Who?", options: ["Mom", "Dad"], save_as: "who" }, { do: "call", to: "{who}" }]), /reaches nobody.*menu/);
  const number = plan([{ do: "ask", question: "Which phone number?", save_as: "who" }, { do: "call", to: "{who}" }]);
  assert.deepEqual(ids(number), ["ask", "com.apple.mobilephone.call"]);
});

test("an If, a menu and a loop are closed where the plan forgot it", () => {
  const p = plan([
    { do: "ask", question: "How old?", type: "number", save_as: "age" },
    { do: "if", value: "{age}", is: "at_least", than: "18", then: [{ do: "show", text: "Welcome" }], else: [{ do: "show", text: "Sorry" }] },
    { do: "menu", question: "Go on?", options: ["Yes", "No"], cases: { Yes: [{ do: "vibrate" }], No: [{ do: "stop" }] } },
  ]);
  assert.deepEqual(p.steps.map((s) => s.do), ["ask", "if", "show", "else", "show", "end", "menu", "case", "vibrate", "case", "stop", "end"]);
  assert.deepEqual(plan([{ do: "repeat", amount: "3" }, { do: "vibrate" }]).steps.map((s) => s.do), ["repeat", "vibrate", "end"]);
});

test("a value set in one branch and used after it goes through a variable, any other through a pointer", () => {
  const p = plan([
    { do: "menu", question: "Size?", options: ["Small", "Big"] },
    { do: "case", value: "Small" }, { do: "set", save_as: "ml", value: "250" },
    { do: "case", value: "Big" }, { do: "set", save_as: "ml", value: "500" },
    { do: "end" }, { do: "log_health", type: "water", amount: "{ml}" },
  ]);
  assert.match(JSON.stringify(params(p, "health.quantity.log")), /"Type":"Variable","VariableName":"Ml"/);
  const q = plan([{ do: "ask", question: "Which?", save_as: "word" }, { do: "show", text: "{word}" }]);
  assert.match(JSON.stringify(params(q, "showresult")), /"Type":"ActionOutput"/);
  assert.ok(!ids(q).includes("setvariable"));
});

test("a small model's own words for steps and fields are understood", () => {
  const clean = plan([{ do: "ask", question: "How many?", type: "number", save_as: "n" }, { do: "math", value: "{n} * 2", save_as: "double" }, { do: "show", text: "Twice is {double}" }]);
  const loose = plan([{ action: "ask_for_input", prompt: "How many?", input_type: "number", output: "n" }, { type: "calculate", expression: "[n] * 2", variable: "double" }, { step: "show_result", message: "Twice is {{double}}" }]);
  assert.deepEqual(loose.steps, clean.steps);
  assert.deepEqual(plan(JSON.stringify([{ do: "show", text: "Hi" }]) as unknown as unknown[]).steps, [{ do: "show", text: "Hi" }]);
});

test("everything wrong is said at once, with the step it is in", () => {
  const text = problem([{ do: "fly" }, { do: "ask", save_as: "age" }, { do: "show", text: "{nobody}, {age}" }, { do: "volume", amount: "300" }], { name: "Weather", description: "Useful shortcut" });
  assert.match(text, /^Nothing was made yet/);
  assert.match(text, /step 1.*fly/);
  assert.match(text, /step 2 \(ask\): question is missing/);
  assert.match(text, /step 3 \(show\): nothing before it is called \{nobody\}/);
  assert.match(text, /step 4 \(volume\): amount is 300/);
  assert.match(text, /name "Weather" is/);
  assert.match(text, /description/);
});

test("a value that is worked out and never used is a mistake, but a last one is shown", () => {
  assert.match(problem([{ do: "battery", save_as: "level" }, { do: "show", text: "Hello" }]), /nothing uses \{level\}/);
  const p = plan([{ do: "battery", save_as: "level" }]);
  assert.deepEqual(p.steps.map((s) => s.do), ["battery", "show"]);
  assert.deepEqual(plan([{ do: "battery" }], { start: "low_power" }).steps.map((s) => s.do), ["battery", "notify"]); // it runs by itself
});

test("a wrong detail is answered with the ones there are", () => {
  assert.match(problem([{ do: "weather", save_as: "sky" }, { do: "show", text: "{sky.pollen}" }]), /\{sky\} has no "pollen"; it has temperature, feels_like/);
  assert.match(problem([{ do: "weather", save_as: "sky" }, { do: "if", value: "{sky.wind}", is: "over", than: "25" }, { do: "vibrate" }, { do: "end" }]), /needs its unit/); // a temperature says by its size which one it is
  assert.match(problem([{ do: "if", value: "{now}", is: "over", than: "18:00" }, { do: "vibrate" }, { do: "end" }]), /\{now\.hour\}/);
});

test("times are written the way every phone set to English reads them", () => {
  const cases: [string, string | undefined][] = [["18:00", "6:00 PM"], ["7am", "7:00 AM"], ["tomorrow at 9", undefined], ["tomorrow at 9:00", "Tomorrow at 9:00 AM"], ["next friday 14:30", "Next friday at 2:30 PM"], ["2027-01-31 at 18:00", "January 31, 2027 at 6:00 PM"], ["2027-01-31T09:05", "January 31, 2027 at 9:05 AM"], ["tonight", "Today at 8:00 PM"], ["25 December", "December 25"], ["sometime", undefined], ["{when}", "{when}"]];
  for (const [said, reads] of cases) assert.equal(phoneTime(said), reads, said);
  const event = plan([{ do: "event", title: "Dentist", at: "tomorrow at 15:00", until: "16:30" }]);
  assert.equal(event.steps[0]!.until, "Tomorrow at 4:30 PM");
  const open = plan([{ do: "event", title: "Dentist", at: "tomorrow at 15:00" }]);
  assert.deepEqual(open.steps.map((s) => s.do), ["add_time", "event"]); // an hour long by itself
  assert.deepEqual(plan([{ do: "reminder", title: "Tea", at: "in 20 minutes" }]).steps[0], { do: "add_time", amount: "20", unit: "minutes", save_as: "time" });
});

test("a step no action can do gives words, never a file that leaves it out", () => {
  const p = plan([{ do: "other", text: "Close all apps" }, { do: "show", text: "Done" }]);
  assert.equal(p.wordsOnly, true);
  assert.match(describePrompt(p), /Close all apps\.\nShow "Done"\./);
});

test("names are short, say what it does and work with Siri", () => {
  const good: [string, string][] = [["split the bill", "Split the Bill"], ["My Water Tracker Shortcut", "Water Tracker"], ["🎉 PDF to Text!", "PDF to Text"], ["ON MY WAY", "On My Way"], ["Mom's ETA", "Mom's ETA"]];
  for (const [raw, name] of good) assert.deepEqual(shortcutName(raw), { name });
  // Capitals on every word are English: another language keeps its own, with a capital at the start.
  for (const [raw, description, name] of [["wer zahlt was", "Rechnet aus, was jeder zahlt.", "Wer zahlt was"], ["Wer zahlt's für Müller", "Rechnet den Anteil aus.", "Wer zahlt's für Müller"], ["registrar agua", "Guarda un vaso de agua en Salud.", "Registrar agua"], ["split the bill", "Works out what each person pays.", "Split the Bill"]] as const) assert.deepEqual(shortcutName(raw, description), { name });
  for (const bad of ["", "Test", "WhatsApp", "Set Timer", "A Very Long Name That Nobody Could Ever Say"]) assert.ok("problem" in shortcutName(bad), bad);
});

test("a description says in one sentence what the person gets, and only what a step does", () => {
  const says = (text: string, steps: string[], start: unknown = "tap") => shortcutDescription(text, "Split the Bill", new Set(steps), readStart(start) as never);
  assert.deepEqual(says("This shortcut lets you split a bill with friends", ["ask", "math", "show"]), { description: "Split a bill with friends." });
  assert.deepEqual(says("Works out the tip. It also looks great!", ["math", "show"]), { description: "Works out the tip. It also looks great." });
  assert.deepEqual(says("Opens the page you use every morning", ["open_link"]), { description: "Opens the page you use every morning." }); // the person does that, not the shortcut
  for (const [text, steps, why] of [
    ["Split the Bill", ["show"], /say in one sentence/], ["A useful shortcut", ["show"], /does not say|say in one/], ["Makes your life easier and more", ["show"], /does not say/],
    ["Sends your bill to everyone at the table", ["math", "show"], /sends something, but no step does/], ["Shows your steps every morning", ["show"], /runs by itself, but start is by hand/],
    [`Works out ${"a very long story ".repeat(10)}`, ["math"], /at most 140/],
  ] as const) assert.match((says(text, [...steps]) as { problem: string }).problem, why, text);
});

test("the reply tells the person how to add it, what to answer and how it starts", () => {
  const p = readPlan(DRAFTS.find((d) => d.name === "On My Way")!);
  assert.equal(readyCard(p, true), [
    "On My Way: Texts Mom when you will be home.",
    'Tap the file, then Add Shortcut. (If it opens as a file: Share, then Shortcuts.)',
    'While adding it: 1) answer "What is the address of your home?"; 2) pick Mom for the message "On my way, home in …".',
    'Start it with a tap, or say "Siri, on my way".',
  ].join("\n"));
  const words = readyCard(p, false);
  assert.match(words, /choose "Describe a Shortcut" and paste this:\n```copy\nMake a shortcut named "On My Way"\.\nAdd a text that I fill in myself/);
  assert.match(words, /iPhone 15 Pro or newer/);
  const daily = readyCard(readPlan(DRAFTS.find((d) => d.name === "Umbrella Check")!), true);
  assert.match(daily, /set to run every weekday at 7:00 AM/);
  assert.match(daily, /off until you allow it/); // Apple's switch: never promised as already running
  assert.match(readyCard(plan([{ do: "notify", text: "Welcome" }], { start: "when I get home" }), true), /when you arrive home/);
});

test("a place in a list is counted from 1, as the phone does, however it was written", () => {
  const cases = [["results[0].name", "results.1.name"], ["results.0.name", "results.1.name"], ["results.1.name", "results.1.name"], ["$.results[1].name", "results.2.name"], ["rates['EUR']", "rates.EUR"], ["rates.EUR", "rates.EUR"]] as const;
  for (const [written, apple] of cases) {
    const url = "https://api.example.com/x";
    assert.equal(params(plan([{ do: "get_data", url, value: written, save_as: "x" }, { do: "show", text: "{x}" }]), "getvalueforkey").WFDictionaryKey, apple);
    const later = plan([{ do: "get_data", url, save_as: "data" }, { do: "show", text: `It is {data.${written}}` }]);
    assert.ok(whole(later).includes(`"DictionaryKey":"${apple}"`), `${written}: ${whole(later)}`);
  }
});

test("an answer that is itself a list is opened with Get Item from List, as real shortcuts do", () => {
  const steps = (value: string | undefined, text: string) => plan([{ do: "get_data", url: "https://api.example.com/x", ...(value ? { value } : {}), save_as: "x" }, { do: "show", text }]);
  const cases: [string | undefined, string, string][] = [["[0].q", "{x}", "q"], ["1.q", "{x}", "q"], [undefined, "{x[0].q}", "q"], [undefined, "{x.0.q}", "q"], ["0.meanings.0.definitions.1", "{x.definition}", "meanings.1.definitions.2.definition"], [undefined, "{x.1.meanings.1.definition}", "meanings.1.definition"]];
  for (const [value, text, key] of cases) {
    const p = steps(value, text);
    assert.deepEqual(p.actions.map((a) => a.WFWorkflowActionIdentifier.split(".").at(-1)), ["comment", "downloadurl", "getitemfromlist", "showresult"], `${value} ${text}`);
    assert.ok(whole(p).includes(`"DictionaryKey":"${key}"`), whole(p));
  }
  assert.deepEqual([params(steps("[2].q", "{x}"), "getitemfromlist").WFItemSpecifier, params(steps("[2].q", "{x}"), "getitemfromlist").WFItemIndex], ["Item At Index", "3"]);
  // Two entries of one answer: it is loaded once.
  const both = plan([{ do: "get_data", url: "https://api.example.com/x", save_as: "x" }, { do: "show", text: "{x.1.q} and {x.2.q}" }]);
  assert.deepEqual(both.actions.map((a) => a.WFWorkflowActionIdentifier.split(".").at(-1)), ["comment", "downloadurl", "getitemfromlist", "getitemfromlist", "showresult"]);
  assert.match(describePrompt(both), /Take the first item of X and call it X 1\.\nTake item 2 of X and call it X 2\.\nShow "\[X 1's q\] and \[X 2's q\]"/);
  // The whole list in a loop needs no picking.
  assert.doesNotMatch(whole(plan([{ do: "get_data", url: "https://api.example.com/x", save_as: "x" }, { do: "for_each", value: "{x}" }, { do: "speak", text: "{item.q}" }, { do: "end" }])), /getitemfromlist/);
});

test("words in an address are encoded, a number, a shared link in the path and a whole link are not", () => {
  const asked = (url: string, more: object = {}) => ids(plan([{ do: "ask", question: "Which word?", save_as: "word", ...more }, { do: "open_link", url }]));
  assert.deepEqual(asked("https://example.com/search?q={word}&lang=en"), ["ask", "urlencode", "openurl"]);
  assert.deepEqual(asked("https://example.com/{word}/{word}"), ["ask", "urlencode", "openurl"]); // once is enough
  assert.deepEqual(asked("https://example.com/?n={word}", { type: "number" }), ["ask", "openurl"]);
  assert.deepEqual(asked("{word}", { type: "link" }), ["ask", "openurl"]);
  const shared = (url: string) => ids(plan([{ do: "open_link", url }], { start: "share link" }));
  assert.deepEqual([shared("https://web.archive.org/save/{input}"), shared("https://example.com/?u={input}")], [["openurl"], ["urlencode", "openurl"]]);
  const data = plan([{ do: "ask", question: "Which word?", save_as: "word" }, { do: "get_data", url: "https://example.com/{word}", value: "text", save_as: "text" }, { do: "page_text", url: "https://example.com/{word}", save_as: "page" }, { do: "show", text: "{text} {page}" }]);
  assert.deepEqual(ids(data), ["ask", "urlencode", "downloadurl", "getvalueforkey", "getwebpagecontents", "showresult"]);
  const uuid = params(data, "urlencode").UUID;
  for (const id of ["downloadurl", "getwebpagecontents"]) assert.ok(JSON.stringify(params(data, id)).includes(`"OutputUUID":"${uuid}"`), id);
});

test("the part of loaded data may be called like its result, or like a value from before", () => {
  for (const before of [[], [{ do: "ask", question: "Which one?", save_as: "fact" }, { do: "copy", value: "fact" }]]) {
    const p = plan([...before, { do: "get_data", url: "https://example.com/x", value: "fact", save_as: before.length ? "answer" : "fact" }, { do: "show", text: before.length ? "{answer}" : "{fact}" }]);
    assert.equal(params(p, "getvalueforkey").WFDictionaryKey, "fact");
  }
  // A step cannot use what it only makes itself.
  assert.equal(params(plan([{ do: "text", text: "Hi", save_as: "a" }, { do: "set", value: "b", save_as: "b" }, { do: "show", text: "{a} {b}" }]), "setvariable").WFVariableName, "B");
});

test("a date has the parts that web addresses ask for", () => {
  const p = plan([{ do: "get_data", url: "https://example.com/{now.month_number}/{now.day}?d={now.iso_date}", value: "text", save_as: "event" }, { do: "show", text: "{event}" }]);
  for (const f of ["\"WFDateFormat\":\"M\"", "\"WFDateFormat\":\"d\"", "\"WFDateFormat\":\"yyyy-MM-dd\""]) assert.ok(whole(p).includes(f), f);
});

test("a mistake is answered with how that step is written, and an unknown step with all there are", () => {
  const known = problem([{ do: "travel_time", save_as: "eta" }, { do: "show", text: "{eta}" }]);
  assert.match(known, /How these steps are written:\ntravel_time\(to, type\? = driving\|walking\|transit\)→/);
  assert.doesNotMatch(known, /alarm\(/);
  const unknown = problem([{ do: "make_coffee" }, { do: "show", text: "Done" }]);
  assert.match(unknown, /Every step there is: ask, choose, menu, .*for_each.*setup/);
  // A name or a description that is wrong says nothing about steps.
  assert.doesNotMatch(problem([{ do: "show", text: "Hi" }], { name: "Notes" }), /are written|there is:/);
});

test("a note with a title grows: what is written goes under the note of that name, and only the first time a new one is made", () => {
  const kinds = (p: ReturnType<typeof plan>) => p.actions.map((a) => a.WFWorkflowActionIdentifier.split(".").at(-1));
  const p = plan([{ do: "ask", question: "How do you feel?", save_as: "feeling" }, { do: "note", title: "Journal", text: "{today}: {feeling}" }]);
  assert.deepEqual(kinds(p).slice(-6), ["notes", "conditional", "appendnote", "conditional", "SharingExtension", "conditional"]);
  const [find, when, add, , make] = p.actions.slice(-6).map((a) => a.WFWorkflowActionParameters as Record<string, any>); // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.deepEqual([find!.WFContentItemFilter.Value.WFActionParameterFilterTemplates[0].Property, find!.WFContentItemFilter.Value.WFActionParameterFilterTemplates[0].Operator, find!.WFContentItemFilter.Value.WFActionParameterFilterTemplates[0].Values.String, find!.WFContentItemLimitNumber], ["Name", 4, "Journal", 1], "exactly that note: \"contains\" could write into another one");
  assert.deepEqual([when!.WFCondition, when!.WFInput.Variable.Value.OutputUUID, add!.WFNote.Value.OutputUUID], [100, find!.UUID, find!.UUID]);
  assert.deepEqual(add!.WFInput, make!.WFCreateNoteInput, "the same words either way");
  assert.equal(make!.name, "Journal");
  assert.match(describePrompt(p), /Add "\[today's date\]: \[Feeling\]" to my note "Journal", or make that note if there is none\./);
  // A title with a value in it, and a note without one: that is a new note each time.
  assert.match(JSON.stringify(plan([{ do: "note", title: "Water {today}", text: "250 ml" }]).actions.find((a) => /filter\.notes/.test(a.WFWorkflowActionIdentifier))), /"String":\{"Value":\{"string":"Water \ufffc"/);
  assert.deepEqual(kinds(plan([{ do: "note", text: "Hello" }])), ["comment", "SharingExtension"]);
});

test("every start can be written as one short text", () => {
  const cases = [
    ["arrive gym", "arrive", "gym"], ["arrive at the gym", "arrive", "the gym"], ["arrive: work", "arrive", "work"], ["leave work", "leave", "work"], ["app Instagram", "app", "Instagram"], ["message from Mom", "message", "Mom"], ["message running late", "message", "running late"],
    ["email invoice", "email", "invoice"], ["battery 20%", "battery", "20%"], ["battery 20", "battery", "20%"], ["bluetooth AirPods Pro", "bluetooth", "AirPods Pro"], ["nfc desk tag", "nfc", "desk tag"], ["focus Work", "focus", "Work"], ["wifi HomeNet", "wifi", "HomeNet"],
    ["share link", "share", "link"], ["share photo", "share", "photo"], ["share: text", "share", "text"], ["when I arrive at home", "arrive", "home"],
    ["car bluetooth", "bluetooth", "car"], ["my car bluetooth connects", "bluetooth", "my car"], ["when my AirPods connect", "bluetooth", "my AirPods"], ["bluetooth connects to my car", "bluetooth", "my car"], ["Spotify app", "app", "Spotify"],
  ] as const;
  for (const [text, when, what] of cases) assert.deepEqual(readStart(text), { when, what }, text);
  assert.deepEqual(readStart("weekdays at 18:30"), { when: "time", time: "18:30", days: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"] });
  assert.deepEqual(readStart("time 07:00"), { when: "time", time: "07:00" });
  // Two starts pasted together name no place, no app and no device.
  for (const [text, says] of [["leave app", /leave work/], ["arrive bluetooth", /arrive gym/], ["app leave", /app Maps/], ["arrive <place>", /arrive gym/], ["app <name>", /app Maps/], ["bluetooth", /bluetooth AirPods/], ["leave place", /leave work/]] as const) assert.match(String(readStart(text)), says, text);
  for (const text of ["tap", "sunrise", "sunset", "alarm_stopped", "bedtime", "charger", "unplugged", "carplay", "low_power", "airplane", "screenshot", "wifi"]) assert.deepEqual(readStart(text), { when: text }, text);
});

test("the list of steps stays small enough to send with a model call", () => {
  const text = catalogue();
  assert.ok(text.length < 5_600, `${text.length} characters`);
  for (const kind of Object.keys(KINDS)) assert.ok(new RegExp(`(?:^|[ ·:])${kind}\\b`, "m").test(text), kind);
});

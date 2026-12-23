// From what a model plans to a shortcut that does what the person asked (ADR-0384): values wired together, numbers right,
// private details left out, a good name and description, and mistakes explained in one message. No network, no phone.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readPlan, phoneTime, type Draft, type Plan } from "../../src/shortcuts/plan.ts";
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
  const file = whole(p);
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
  assert.match(problem([{ do: "weather", save_as: "sky" }, { do: "if", value: "{sky.temperature}", is: "over", than: "25" }, { do: "vibrate" }, { do: "end" }]), /needs its unit/);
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
  for (const bad of ["", "Test", "WhatsApp", "Set Timer", "A Very Long Name That Nobody Could Ever Say"]) assert.ok("problem" in shortcutName(bad), bad);
});

test("a description says in one sentence what the person gets, and only what a step does", () => {
  const says = (text: string, steps: string[], start: unknown = "tap") => shortcutDescription(text, "Split the Bill", new Set(steps), readStart(start) as never);
  assert.deepEqual(says("This shortcut lets you split a bill with friends", ["ask", "math", "show"]), { description: "Split a bill with friends." });
  assert.deepEqual(says("Works out the tip. It also looks great!", ["math", "show"]), { description: "Works out the tip. It also looks great." });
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
    'Open "On My Way.shortcut" above and tap Add Shortcut.',
    'While adding it: 1) answer "What is the address of your home?"; 2) pick Mom for the message "On my way, home in …".',
    'Start it with a tap, or say "Siri, on my way".',
  ].join("\n"));
  const words = readyCard(p, false);
  assert.match(words, /choose "Describe a Shortcut" and paste this:\n\nMake a shortcut named "On My Way"\.\nAdd a text that I fill in myself/);
  assert.match(words, /iPhone 15 Pro or newer/);
  const daily = readyCard(readPlan(DRAFTS.find((d) => d.name === "Umbrella Check")!), true);
  assert.match(daily, /set to run every weekday at 7:00 AM/);
  assert.match(daily, /off until you allow it/); // Apple's switch: never promised as already running
  assert.match(readyCard(plan([{ do: "notify", text: "Welcome" }], { start: "when I get home" }), true), /when you arrive home/);
});

test("a place in a list is counted from 1, as the phone does, however it was written", () => {
  const cases = [["results[0].name", "results.1.name"], ["results.0.name", "results.1.name"], ["results.1.name", "results.1.name"], ["$.results[1].name", "results.2.name"], ["[0].q", "1.q"], ["0.meanings.0.definitions.1.definition", "1.meanings.1.definitions.2.definition"], ["rates['EUR']", "rates.EUR"], ["rates.EUR", "rates.EUR"]] as const;
  for (const [written, apple] of cases) {
    const url = "https://api.example.com/x";
    assert.equal(params(plan([{ do: "get_data", url, value: written, save_as: "x" }, { do: "show", text: "{x}" }]), "getvalueforkey").WFDictionaryKey, apple);
    const later = plan([{ do: "get_data", url, save_as: "data" }, { do: "show", text: `It is {data${written.startsWith("[") ? "" : "."}${written}}` }]);
    assert.ok(whole(later).includes(`"DictionaryKey":"${apple}"`), `${written}: ${whole(later)}`);
  }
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

test("every start can be written as one short text", () => {
  const cases = [
    ["arrive gym", "arrive", "gym"], ["arrive at the gym", "arrive", "the gym"], ["arrive: work", "arrive", "work"], ["leave work", "leave", "work"], ["app Instagram", "app", "Instagram"], ["message from Mom", "message", "Mom"], ["message running late", "message", "running late"],
    ["email invoice", "email", "invoice"], ["battery 20%", "battery", "20%"], ["battery 20", "battery", "20"], ["bluetooth AirPods Pro", "bluetooth", "AirPods Pro"], ["nfc desk tag", "nfc", "desk tag"], ["focus Work", "focus", "Work"], ["wifi HomeNet", "wifi", "HomeNet"],
    ["share link", "share", "link"], ["share photo", "share", "photo"], ["share: text", "share", "text"], ["when I arrive at home", "arrive", "home"],
  ] as const;
  for (const [text, when, what] of cases) assert.deepEqual(readStart(text), { when, what }, text);
  assert.deepEqual(readStart("weekdays at 18:30"), { when: "time", time: "18:30", days: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"] });
  assert.deepEqual(readStart("time 07:00"), { when: "time", time: "07:00" });
  for (const text of ["tap", "sunrise", "sunset", "alarm_stopped", "bedtime", "charger", "unplugged", "carplay", "low_power", "airplane", "screenshot", "wifi"]) assert.deepEqual(readStart(text), { when: text }, text);
});

test("the list of steps stays small enough to send with a model call", () => {
  const text = catalogue();
  assert.ok(text.length < 4_800, `${text.length} characters`);
  for (const kind of Object.keys(KINDS)) assert.ok(new RegExp(`(?:^|[ ·:])${kind}\\b`, "m").test(text), kind);
});

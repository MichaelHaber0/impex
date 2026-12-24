// What a small free model really wrote when it was asked for everyday shortcuts (ADR-0384; live runs of 2026-12-24 on the
// public line). Each of these plans passed every check, a signed file went out, and on the phone it did something else than
// the person had asked for. So each is put right here when only one thing can be meant, and sent back with the way to do it otherwise.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readPlan, type Draft, type Plan } from "../../src/shortcuts/plan.ts";
import { readyCard } from "../../src/shortcuts/describe.ts";
import { readStart } from "../../src/shortcuts/starts.ts";
import { BRIEF, RECIPES } from "../../src/shortcuts/tools.ts";

const HELLO = { name: "Say Hello", description: "Shows a friendly hello on the screen." };
const plan = (steps: unknown[], more: Partial<Draft> = {}): Plan => readPlan({ ...HELLO, steps, ...more });
const kinds = (p: Plan) => p.steps.map((s) => s.do);
const problem = (steps: unknown[], more: Partial<Draft> = {}): string => { try { plan(steps, more); } catch (e) { return (e as Error).message; } throw new Error("it was accepted"); };

test("a name nobody gave goes to a result it fits, never to the only one without a name", () => {
  // "Get where I am now and call it Travel Time": the message to his wife said how long it takes with an address.
  const wrote = [{ do: "location" }, { do: "message", to: "my wife", text: "On my way home, about {travel_time} minutes" }];
  assert.match(problem(wrote), /\{travel_time\}.*\{"do":"travel_time","to":"home","save_as":"travel_time"\}/);
  assert.match(problem([{ do: "battery" }, { do: "show", text: "{weather.temperature}" }]), /\{"do":"weather","save_as":"weather"\}/);
  assert.match(problem([{ do: "location" }, { do: "show", text: "{distance} to go" }]), /nothing before it is called \{distance\}/);
  // What it can only mean is still understood: the step's own word, what the step is about, or an answer or a sum, which can be anything.
  for (const [steps, name] of [
    [[{ do: "location" }, { do: "show", text: "You are in {place.city}" }], "place"],
    [[{ do: "weather" }, { do: "show", text: "{weather.high}" }], "weather"],
    [[{ do: "take_photo" }, { do: "save_photo", value: "{picture}" }], "picture"],
    [[{ do: "ask", question: "How much is the bill?", type: "number" }, { do: "show", text: "{bill}" }], "bill"],
    [[{ do: "ask", question: "How many of you?", type: "number" }, { do: "show", text: "{people}" }], "people"],
    [[{ do: "math", value: "3 * 4" }, { do: "show", text: "{total}" }], "total"],
    [[{ do: "get_data", url: "https://open.er-api.com/v6/latest/USD", value: "rates.EUR" }, { do: "show", text: "{rate}" }], "rate"],
    [[{ do: "battery" }, { do: "show", text: "{level}%" }], "level"],
    [[{ do: "time_between", until: "June 12" }, { do: "show", text: "{days_left} days" }], "days left"],
  ] as [unknown[], string][]) assert.equal(plan(steps).steps[0]!.save_as?.replace(/_/g, " "), name, JSON.stringify(steps));
});

test("a photo that was shared is not asked for again, and photos become a PDF", () => {
  const p = plan([{ do: "pick_photo", amount: 10, save_as: "photos" }, { do: "combine_photos", value: "{photos}", to: "pdf", save_as: "pdf" }, { do: "save_file", value: "{pdf}" }], { name: "Photos to PDF", description: "Turns photos you share into one PDF.", start: "share photo" });
  assert.deepEqual(p.steps, [{ do: "make_pdf", value: "{input}", save_as: "pdf" }, { do: "save_file", value: "{pdf}" }]);
  assert.match(p.changes.join(), /\{input\}/);
  assert.deepEqual(kinds(plan([{ do: "pick_photo" }, { do: "convert_photo", to: "PDF" }], { start: "tap" })), ["pick_photo", "make_pdf", "preview"]);
  // One picture under the name of a PDF is none.
  const stacked = [{ do: "pick_photo", amount: "many", save_as: "photos" }, { do: "combine_photos", value: "{photos}", to: "stacked", save_as: "pdf" }, { do: "save_file", value: "{pdf}" }];
  assert.match(problem(stacked, { name: "Photos to PDF", description: "Turns your photos into one file." }), /PDF.*make_pdf/);
  assert.match(problem(stacked, { name: "One File", description: "Combines your photos into a single PDF." }), /PDF.*make_pdf/);
  assert.equal(plan([{ do: "pdf_text", value: "{input}", save_as: "words" }, { do: "copy", value: "{words}" }], { name: "PDF to Text", description: "Copies the words of a PDF you share.", start: "share file" }).name, "PDF to Text");
});

test("a start from the Share button uses what was shared", () => {
  const spanish = (start: string, text: string) => plan([{ do: "translate", text, to: "Spanish", save_as: "translated" }, { do: "show", text: "{translated}" }], { name: "Copy to Spanish", description: "Translates the text you copied into Spanish.", start });
  assert.deepEqual(spanish("share", "{clipboard}").start, { when: "tap" }, "what was copied is not shared");
  assert.deepEqual(spanish("share", "{input}").start, { when: "share", what: "text" });
  assert.deepEqual(spanish("text", "{input}").start, { when: "share", what: "text" });
  assert.deepEqual(plan([{ do: "make_pdf", value: "{input}" }], { start: "share" }).start, { when: "share", what: "photo" });
  assert.deepEqual(plan([{ do: "page_text", url: "{input}" }], { start: "share sheet" }).start, { when: "share", what: "link" });
  assert.deepEqual(plan([{ do: "save_photo", value: "{input}" }]).start, { when: "share", what: "photo" });
  assert.match(problem([{ do: "show", text: "Hello" }], { start: "share link" }), /no step uses \{input\}/);
});

test("a wrong start is answered with what to write", () => {
  for (const [start, says] of [["when I sneeze", /"share text"/], ["arrive", /"arrive gym"/], ["battery", /"battery 20"/], ["app", /"app Maps"/], ["every day", /"every day at 07:00"/]] as const) assert.match(readStart(start) as string, says, start);
  assert.deepEqual(readStart("Battery level drops to 20% or lower"), { when: "battery", what: "20%" });
  assert.deepEqual(readStart("battery 15"), { when: "battery", what: "15%" });
  assert.match(readyCard(plan([{ do: "low_power" }], { start: "Battery level drops to 20% or lower" }), true), /choose Battery Level, then 20%\./);
});

test("the place it starts at is the one it speaks of", () => {
  const music = (start: string, description: string, name = "Gym Playlist") => ({ name, description, start });
  const steps = [{ do: "music", on: "play", title: "Workout" }];
  assert.match(problem(steps, music("arrive home", "Starts your workout playlist when you arrive at the gym.")), /start says "home".*gym/);
  assert.match(problem(steps, music("leave home", "Plays your list when you leave work.", "Leaving Work")), /start says "home".*work/);
  for (const [start, description] of [["arrive gym", "Starts your workout playlist when you arrive at the gym."], ["arrive the office", "Plays your list when you get to work."], ["arrive home", "Starts your playlist when you get home."], ["arrive home", "Plays what you like when you come back from work."]] as const) assert.equal(plan(steps, music(start, description)).start.when, "arrive", description);
});

test("a sum takes numbers: a date, a list and half a sentence are none", () => {
  const between = (value: string, save_as: string, text: string, ask: Record<string, unknown> = {}) => plan([{ do: "ask", question: "When is your vacation?", type: "date", save_as: "day", ...ask }, { do: "math", value, save_as }, { do: "show", text }]).steps.slice(0, 2);
  assert.deepEqual(between("{day} - {today}", "left", "{left} days"), [{ do: "ask", question: "When is your vacation?", type: "date", save_as: "day" }, { do: "time_between", until: "{day}", unit: "days", save_as: "left" }]);
  // The model asked for the date as text; subtracting today from it says what it is.
  const typed = plan([{ do: "ask", question: "Which vacation date? (month/day)", type: "text", save_as: "vacation_date" }, { do: "math", value: "{vacation_date} - {now.date}", save_as: "days_left" }, { do: "show", text: "{days_left} days until your vacation!" }], { name: "Days Until Vacation", description: "Shows how many days are left until your vacation." });
  assert.deepEqual(typed.steps.slice(0, 2), [{ do: "ask", question: "Which vacation date? (month/day)", type: "date", save_as: "vacation_date" }, { do: "time_between", until: "{vacation_date}", unit: "days", save_as: "days_left" }]);
  assert.match(typed.changes.join(), /time_between/);
  // The unit is the one the text goes on with, or the one in the name; the other way round it counts what has passed.
  assert.deepEqual(between("{day} - {now}", "left", "{left} hours to go")[1], { do: "time_between", until: "{day}", unit: "hours", save_as: "left" });
  assert.deepEqual(between("{now} - {day}", "weeks_since", "It was {weeks_since} ago")[1], { do: "time_between", until: "{now}", value: "{day}", unit: "weeks", save_as: "weeks_since" });
  assert.match(problem([{ do: "ask", question: "When is your vacation?", type: "date", save_as: "day" }, { do: "math", value: "{day} * 2 - {today}", save_as: "left" }, { do: "show", text: "{left} days" }]), /time_between.*"until":"\{day\}"/);
  assert.equal(plan([{ do: "math", value: "24 - {now.hour}", save_as: "left" }, { do: "show", text: "{left} hours left today" }]).steps[0]!.do, "math", "an hour is a number");
  assert.match(problem([{ do: "find", value: "{clipboard}", type: "numbers", save_as: "numbers" }, { do: "math", value: "{numbers} * 2", save_as: "twice" }, { do: "show", text: "{twice}" }]), /\{numbers\} is a list.*pick_item/);
  assert.match(problem([{ do: "events", save_as: "events" }, { do: "math", value: "{events} + 1", save_as: "n" }, { do: "show", text: "{n}" }]), /\{events\} is a list.*count/);
  assert.match(problem([{ do: "weather", save_as: "weather" }, { do: "math", value: "{weather} * 2", save_as: "n" }, { do: "show", text: "{n}" }]), /\{weather\} is no number.*\{weather\.temperature\}/);
  assert.equal(plan([{ do: "events", save_as: "events" }, { do: "count", value: "{events}", save_as: "n" }, { do: "show", text: "{n} today" }]).steps.length, 3);
  // A whole sum between the braces is still a sum.
  assert.equal(plan([{ do: "ask", question: "How many?", type: "number", save_as: "n" }, { do: "math", value: "{n * 2} + 1", save_as: "more" }, { do: "show", text: "{more}" }]).steps[1]!.value, "({n} * 2) + 1");
});

test("a date the description names is not asked for each time", () => {
  const countdown = (description: string, ask: Record<string, unknown> = {}, text = "{left} days until your vacation!") => plan([{ do: "ask", question: "When is your vacation?", type: "date", save_as: "day", ...ask }, { do: "time_between", until: "{day}", save_as: "left" }, { do: "show", text }], { name: "Vacation Countdown", description });
  const p = countdown("Shows how many days are left until your vacation on June 12.");
  assert.deepEqual(p.steps, [{ do: "time_between", until: "June 12", save_as: "left" }, { do: "show", text: "{left} days until your vacation!" }]);
  assert.match(p.changes.join(), /June 12/);
  assert.equal(countdown("Counts the days until Christmas.", { question: "Which day?" }).steps[0]!.until, "December 25");
  assert.equal(countdown("Shows how many days are left until your vacation on 12 June 2027.", {}, "{left} days until {day}").steps[1]!.text, "{left} days until 12 June 2027");
  for (const other of ["Shows how many days are left until a date you pick.", "Shows how many days are left until a day you pick, like June 12.", "Shows how many days are left until any date, for example Christmas."]) assert.equal(countdown(other).steps[0]!.do, "ask", other);
  assert.equal(countdown("Shows how many days are left until your vacation on June 12.", {}, "{left} days, it is a {day.weekday}").steps[0]!.do, "ask", "its weekday is only known of a real date");
});

test("a text holds names and words, no sums and no gaps", () => {
  const show = (text: string) => plan([{ do: "ask", question: "How many dollars?", type: "number", save_as: "euros" }, { do: "show", text }]).steps[1]!.text;
  assert.equal(show("You get €{round({euros}, 2)} today"), "You get €{euros} today", "money is shown with two decimals anyway");
  assert.match(problem([{ do: "ask", question: "How many?", type: "number", save_as: "n" }, { do: "show", text: "Twice is {{n} * 2}" }]), /math/);
  assert.match(problem([{ do: "events", amount: "1", save_as: "event" }, { do: "show", text: "Next: {event.title}\nIn: ..." }]), /"In: \.\.\."/);
  assert.equal(plan([{ do: "show", text: "Thinking..." }]).steps[0]!.text, "Thinking...");
  for (const text of ["a } b", "Pick one of {1, 2}", 'Answer as {"title": "...", "words": 5}', "Note: ... and so on"]) assert.equal(plan([{ do: "show", text }]).steps[0]!.text, text);
});

test("an If says something else than what it just found empty", () => {
  const event = { do: "events", amount: 1, save_as: "event" }, details = { do: "show", text: "Next event: {event.title} at {event.start}" };
  // As it was written: nothing was shown whenever there was an event, and a frame without words when there was none.
  assert.match(problem([event, { do: "if", value: "{event.title}", is: "empty", than: "No upcoming events" }, details, { do: "end" }]), /"No upcoming events".*else/);
  assert.match(problem([event, { do: "if", value: "{event.title}", is: "empty" }, details, { do: "end" }]), /\{event\.title\} is empty there/);
  assert.deepEqual(kinds(plan([event, { do: "if", value: "{event.title}", is: "empty" }, { do: "show", text: "Nothing today" }, { do: "else" }, details, { do: "end" }])), ["events", "if", "show", "else", "show", "end"]);
  assert.equal(plan([event, { do: "if", value: "{event}", is: "has_value", than: "true" }, details, { do: "end" }]).steps[1]!.than, undefined, "nothing is lost with a bare yes");
});

test("a web search gives nothing back", () => {
  const data = { do: "get_data", url: "https://open.er-api.com/v6/latest/USD", value: "rates.EUR", save_as: "rate" };
  const p = plan([{ do: "search_web", text: "USD to EUR" }, data, { do: "show", text: "{rate}" }]);
  assert.deepEqual(kinds(p), ["get_data", "show"]);
  assert.match(p.changes.join(), /search_web only opens Safari/);
  assert.match(problem([{ do: "search_web", text: "bitcoin price", save_as: "search" }, { do: "show", text: "{search}" }]), /search_web only opens Safari.*get_data/);
  assert.match(problem([{ do: "search_web", text: "bitcoin price" }, { do: "show", text: "There is the price" }]), /search_web only opens Safari/);
  assert.deepEqual(kinds(plan([{ do: "ask", question: "Search for what?", save_as: "words" }, { do: "search_web", text: "{words} recipe" }])), ["ask", "search_web"]);
});

test("nothing waits for a timer: Do Not Disturb ends by itself, and the timer says when it is over", () => {
  const p = plan([{ do: "do_not_disturb", on: true }, { do: "timer", amount: "25", unit: "minutes" }, { do: "do_not_disturb", on: false }], { name: "Focus Timer", description: "Turns on Do Not Disturb and starts a 25 minute timer." });
  assert.deepEqual(p.steps, [{ do: "add_time", amount: "25", unit: "minutes", save_as: "end" }, { do: "do_not_disturb", on: "on", until: "{end}" }, { do: "timer", amount: "25", unit: "minutes" }]);
  assert.match(p.changes.join(), /do not wait for the timer/);
  assert.match(problem([{ do: "timer", amount: "5" }, { do: "speak", text: "Time's up!" }]), /timer.*rings by itself/);
  assert.match(problem([{ do: "dark_mode", on: "on" }, { do: "timer", amount: "5" }, { do: "dark_mode", on: "off" }]), /wait/);
  assert.deepEqual(kinds(plan([{ do: "timer", amount: "5" }, { do: "notify", text: "Timer started" }])), ["timer", "notify"]);
});

test("whoever the description names gets the message", () => {
  const eta = (description: string, to?: string) => plan([{ do: "travel_time", to: "home", save_as: "eta" }, { do: "message", ...(to ? { to } : {}), text: "Home in {eta}" }], { name: "On My Way", description });
  assert.equal(eta("Texts your wife that you are on your way.").steps.at(-1)!.to, "your wife");
  assert.match(readyCard(eta("Texts Mom when you will be home."), true), /pick Mom for the message/);
  assert.match(readyCard(eta("Texts your wife that you are on your way."), true), /pick your wife for the message/);
  assert.equal(eta("Texts someone when you will be home.").steps.at(-1)!.to, undefined);
  assert.equal(eta("Texts your wife when you will be home.", "Sam").steps.at(-1)!.to, "Sam");
});

test("the way home is told in the words the phone has for it, and counted in minutes", () => {
  // The phone writes "25 min" for it; as a number it is 1500, the seconds.
  const trip = { do: "travel_time", to: "home", save_as: "time" };
  const said = (text: string, more: unknown[] = []) => plan([trip, ...more, { do: "message", to: "Mom", text }]).steps.at(-1)!.text;
  assert.equal(said("On my way, about {time} minutes away"), "On my way, about {time} away");
  assert.equal(said("Home in {time} min."), "Home in {time}.");
  assert.equal(said("Bin in {time} Minuten da"), "Bin in {time} da");
  assert.equal(said("Home in {time}, 5 minutes later than usual"), "Home in {time}, 5 minutes later than usual");
  const parts = JSON.stringify(plan([trip, { do: "show", text: "There at {time.arrival} by {time.route}" }]).actions);
  assert.match(parts, /"PropertyName":"Arrival Time"\},\{"Type":"WFDateFormatVariableAggrandizement","WFDateFormatStyle":"None","WFTimeFormatStyle":"Short"/);
  assert.match(parts, /"PropertyName":"Route Name"/);
  // Compared or added up, 30 means minutes.
  const ids = (steps: unknown[]) => plan(steps).actions.map((a) => a.WFWorkflowActionIdentifier.split(".").at(-1));
  const late = plan([trip, { do: "if", value: "{time}", is: "over", than: "30" }, { do: "show", text: "Leave now: {time.minutes} minutes" }, { do: "end" }]);
  const at = late.actions.findIndex((a) => a.WFWorkflowActionIdentifier.endsWith("conditional"));
  const [seconds, divided, rounded, when] = late.actions.slice(at - 3, at + 1).map((a) => a.WFWorkflowActionParameters as Record<string, any>); // eslint-disable-line @typescript-eslint/no-explicit-any
  assert.deepEqual([divided!.WFMathOperation, divided!.WFMathOperand, when!.WFNumberValue], ["÷", "60", "30"]);
  assert.deepEqual([divided!.WFInput.Value.OutputUUID, rounded!.WFInput.Value.OutputUUID, when!.WFInput.Variable.Value.OutputUUID], [seconds!.UUID, divided!.UUID, rounded!.UUID]);
  assert.match(JSON.stringify(late.actions.at(-2)), new RegExp(`Leave now: \ufffc minutes.+${rounded!.UUID as string}`), "worked out once");
  assert.deepEqual(ids([trip, { do: "math", value: "{time} + 10", save_as: "sum" }, { do: "show", text: "{sum} minutes" }]).filter((k) => ["detect.number", "number", "math", "round"].some((x) => k === x.split(".").at(-1))), ["number", "math", "round", "math"]);
});

test("here is no name of a place", () => {
  for (const to of ["current location", "Current Location", "my location", "here", "my current location", "where I am"]) {
    assert.deepEqual(plan([{ do: "weather", to, save_as: "w" }, { do: "show", text: "{w.temperature}" }]).steps[0], { do: "weather", save_as: "w" }, to);
    assert.deepEqual(plan([{ do: "forecast", to, save_as: "w" }, { do: "show", text: "{w}" }]).steps[0]!.to, undefined, to);
  }
  assert.equal(plan([{ do: "weather", to: "Paris", save_as: "w" }, { do: "show", text: "{w.temperature}" }]).steps[0]!.to, "Paris");
});

test("the next event may be days away, and the time until then is written out", () => {
  const steps = (none: string, at?: string) => [{ do: "events", amount: 1, ...(at ? { at } : {}), save_as: "event" }, { do: "if", value: "{event}", is: "empty" }, { do: "show", text: none }, { do: "else" }, { do: "time_between", until: "{event.start}", unit: "minutes", save_as: "minutes" }, { do: "show", text: "Next: {event.title}, starts in {minutes} min" }, { do: "end" }];
  const next = { name: "Next Event", description: "Shows your next calendar event and how many minutes until it starts." };
  const far = plan(steps("No calendar events ahead"), next);
  assert.deepEqual([far.steps[0]!.at, far.steps[4]!.unit, far.steps[5]!.text], ["any", "total", "Next: {event.title}, starts in {minutes}"]);
  assert.match(JSON.stringify(far.actions), /"WFTimeUntilUnit":"Total Time"/);
  assert.doesNotMatch(JSON.stringify(far.actions), /WFDateSpecifier/);
  // Of today only when the plan says so.
  for (const today of [plan(steps("Nothing planned today"), next), plan(steps("Nothing more", "today"), next)]) assert.deepEqual([today.steps[0]!.at ?? "today", today.steps[4]!.unit, today.steps[5]!.text], ["today", "minutes", "Next: {event.title}, starts in {minutes} min"]);
  // Compared, it has to stay a number.
  assert.equal(plan([{ do: "events", amount: 1, save_as: "event" }, { do: "time_between", until: "{event.start}", unit: "minutes", save_as: "left" }, { do: "if", value: "{left}", is: "under", than: "15" }, { do: "show", text: "Hurry" }, { do: "end" }], { name: "Next Event", description: "Tells you to hurry when your next event is close." }).steps[1]!.unit, "minutes");
  assert.match(problem([{ do: "time_between", until: "June 12", unit: "total", save_as: "left" }, { do: "math", value: "{left} * 2", save_as: "x" }, { do: "show", text: "{x}" }]), /\{left\} is written out, like "2 days, 3 hours"/);
});

test("a number of days or minutes says which it is", () => {
  const said = (text: string, unit = "days", more: Partial<Draft> = {}) => plan([{ do: "time_between", until: "June 12", unit, save_as: "left" }, { do: "show", text }], more).steps[1]!.text;
  assert.equal(said("Your vacation starts in {left}!"), "Your vacation starts in {left} days!");
  assert.equal(said("Only {left} to go", "weeks"), "Only {left} weeks to go");
  for (const fine of ["{left} days to go", "Days until vacation: {left}", "{left} sleeps", "{left}"]) assert.equal(said(fine), fine);
  assert.equal(said("Noch {left}", "days", { name: "Urlaub", description: "Zeigt, wie lange es noch dauert." }), "Noch {left}", "an English word has no place there");
});

test("a length of time is read the way people say it", () => {
  const first = (step: Record<string, unknown>) => { const { do: _, save_as: __, ...rest } = plan([step, ...(step.do === "add_time" ? [{ do: "show", text: "{end}" }] : [])]).steps[0]!; return rest; };
  for (const [amount, is, unit] of [["2 hours", "2", "hours"], ["90 min", "90", "minutes"], ["-3 days", "-3", "days"], ["an hour", "1", "hours"], ["half an hour", "30", "minutes"], ["1 hour 30 minutes", "90", "minutes"], ["1 hour and 30 minutes", "90", "minutes"], ["1h 15m", "75", "minutes"], ["an hour and a half", "90", "minutes"]] as const) {
    assert.deepEqual(first({ do: "add_time", amount, save_as: "end" }), { amount: is, unit }, amount);
  }
  assert.deepEqual(first({ do: "timer", amount: "half an hour" }), { amount: "30", unit: "minutes" });
  assert.deepEqual(first({ do: "timer", amount: "1 hour 30 minutes", unit: "minutes" }), { amount: "90", unit: "minutes" });
  assert.deepEqual(first({ do: "wait", amount: "1 minute 30 seconds" }), { amount: "90" });
  assert.deepEqual(first({ do: "wait", amount: "half a minute" }), { amount: "30" });
  assert.deepEqual(plan([{ do: "reminder", title: "Turn the oven off", at: "in 1 hour and 15 minutes" }]).steps[0], { do: "add_time", amount: "75", unit: "minutes", save_as: "time" });
  assert.deepEqual(plan([{ do: "ask", question: "How long?", type: "number", save_as: "n" }, { do: "add_time", amount: "{n} hours", save_as: "end" }, { do: "show", text: "{end}" }]).steps[1], { do: "add_time", amount: "{n}", unit: "hours", save_as: "end" });
  // What is no length stays a question.
  assert.match(problem([{ do: "add_time", amount: "2", save_as: "end" }, { do: "show", text: "{end}" }]), /unit is missing; it can be minutes, hours/);
  assert.match(problem([{ do: "timer", amount: "a while" }]), /amount is "a while"/);
});

test("a playlist it plays is named, so the person can look for it", () => {
  assert.ok(plan([{ do: "music", title: "Workout Mix" }]).limits.includes('The playlist "Workout Mix" has to be in your Apple Music library under exactly that name.'));
  assert.ok(plan([{ do: "ask", question: "Which playlist?", save_as: "list" }, { do: "music", title: "{list}" }]).limits.includes("The playlist has to be in your Apple Music library under exactly that name."));
});

test("what a description promises is there, and how it is done is said", () => {
  assert.match(problem([{ do: "events", amount: "1", save_as: "event" }, { do: "show", text: "{event.title}" }], { name: "Next Event", description: "Shows your next event and how long until it starts." }), /how long.*time_between/);
  assert.equal(plan([{ do: "low_power" }], { name: "Low Power at 20%", description: "Turns on Low Power Mode when the battery is low." }).name, "Low Power at 20 Percent");
});

test("whatever the guides show is taken exactly as it stands there", () => {
  for (const { what, start = "tap", steps } of RECIPES) {
    const p = plan([...steps], { start });
    assert.deepEqual([kinds(p).filter((k) => k !== "setup"), p.changes], [steps.map((s) => s.do), []], what); // "home" is asked for once, by the phone
  }
  // The starts too: with a place, an app and each kind of thing to share filled in.
  const line = /^name: .+?start: (.+?) \.\.\. /m.exec(BRIEF.description)![1]!;
  const shown = line.split(/, (?![^"]*"(?:,|$))/).map((s) => s.replace(/ \(default\)$/, "").replace(/^"|"$/g, ""));
  assert.ok(shown.length >= 7, line);
  for (const s of shown) {
    const filled = s.replace("<place>", "the gym").replace("<name>", "Maps");
    for (const one of filled.startsWith("share ") ? filled.slice(6).split("|").map((k) => `share ${k}`) : [filled]) {
      const start = readStart(one);
      assert.equal(typeof start === "string" ? start : start.when, one.startsWith("weekdays") ? "time" : one.split(" ")[0], one);
    }
  }
});

// What a shortcut's description says and its steps do not do (ADR-0384). 24 new wishes went to a small free model on 2026-12-24: 19
// came back as a signed file and only 8 were right. The plans below are its own: a "random" restaurant that was always the
// first one, "session done" shown as the timer started, a total "for today" that never began again at 0.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readPlan, type Draft, type Plan } from "../../src/shortcuts/plan.ts";
import { describePrompt, readyCard } from "../../src/shortcuts/describe.ts";
import { readStart } from "../../src/shortcuts/starts.ts";

const HELLO = { name: "Say Hello", description: "Shows a friendly hello on the screen." };
const SHOW = { do: "show", text: "Hello" };
const plan = (steps: unknown[], more: Partial<Draft> = {}): Plan => readPlan({ ...HELLO, steps, ...more });
const kinds = (p: Plan) => p.steps.map((s) => s.do);
const problem = (steps: unknown[], more: Partial<Draft> = {}): string => { try { plan(steps, more); } catch (e) { return (e as Error).message; } throw new Error("it was accepted"); };

test("a description in the first person is said to the person", () => {
  const said = (description: string) => plan([SHOW], { description }).description;
  assert.equal(said("Shows me a hello when I tap it, so that I'm happy with my day."), "Shows you a hello when you tap it, so that you're happy with your day.");
  assert.equal(said("Says hello to me and tells me what I've done myself."), "Says hello to you and tells you what you've done yourself.");
  // What it sends stays as it is.
  const wife = plan([{ do: "message", to: "my wife", text: "I'm on my way" }], { name: "On My Way", description: "Texts \"I'm on my way\" to my wife when I tap it." });
  assert.equal(wife.description, "Texts \"I'm on my way\" to your wife when you tap it.");
  assert.equal(wife.steps[0]!.text, "I'm on my way");
  assert.equal(plan([SHOW], { description: "Shows 'I'm home' to me." }).description, "Shows 'I'm home' to you.");
  assert.equal(said("Stuur me een bericht."), "Stuur me een bericht.");
});

test("a random pick is random", () => {
  const spots = { do: "list", options: ["Chipotle", "Sweetgreen", "Shake Shack"], save_as: "places" };
  const wrote = [spots, { do: "pick_item", value: "{places}", save_as: "pick" }, { do: "show", text: "How about {pick}?" }];
  const p = plan(wrote, { name: "Pick a Restaurant", description: "Picks a random restaurant from Chipotle, Sweetgreen and Shake Shack." });
  assert.equal(p.steps[1]!.at, "random");
  // A list somebody wrote out and only ever the first of it: nobody means that, with or without the word.
  assert.equal(plan(wrote, { name: "Lunch Decider", description: "Decides where you have lunch today." }).steps[1]!.at, "random");
  assert.equal(plan([spots, { do: "pick_item", value: "{places}", at: "1", save_as: "pick" }, { do: "show", text: "{pick}" }], { name: "Pick a Restaurant", description: "Picks a random restaurant for you." }).steps[1]!.at, "random");
  // The first of what the phone has is what it says.
  const next = plan([{ do: "events", amount: "5", save_as: "events" }, { do: "pick_item", value: "{events}", save_as: "one" }, { do: "show", text: "{one.title}" }], { name: "First Event", description: "Shows the first event of your day." });
  assert.notEqual(next.steps[1]!.at, "random");
  // Said, and no step draws anything.
  assert.match(problem([{ do: "show", text: "Chipotle" }], { name: "Pick a Restaurant", description: "Picks a random restaurant for you." }), /"at":"random"/);
  assert.equal(plan([{ do: "random", value: "1-6", save_as: "roll" }, { do: "show", text: "{roll}" }], { name: "Roll a Die", description: "Shows a random number from 1 to 6." }).steps.length, 2);
  assert.equal(plan([{ do: "ai", text: "Tell me a random fun fact", save_as: "fact" }, { do: "show", text: "{fact}" }], { name: "Fun Fact", description: "Tells you a random fun fact." }).steps.length, 2);
});

test("whole texts to pick from stay whole", () => {
  const texts = ["Good morning, Mom!", "Rise and shine, Mom!", "Have a great day, Mom!"];
  const mom = { name: "Good Morning Mom", description: "Sends your mom a random good morning message every day at 9 AM.", start: "every day at 09:00" };
  const send = { do: "message", to: "Mom", text: "{msg}" };
  for (const pick of [{ do: "random", value: texts }, { do: "random", options: texts }, { do: "pick_item", value: texts, at: "random" }, { do: "pick_item", options: texts }, { do: "random", value: texts.join("\n") }, { do: "random_item", list: texts }]) {
    const p = plan([{ ...pick, save_as: "msg" }, send], mom);
    assert.deepEqual([kinds(p), p.steps[0]!.options, p.steps[1]!.at], [["list", "pick_item", "message"], texts, "random"], JSON.stringify(pick));
  }
  // One message is no list, though it has a comma: "Good morning" on one day and "Mom! Hope your day is off to a great start." on the next.
  assert.match(problem([{ do: "random", value: "Good morning, Mom! Hope your day is off to a great start.", save_as: "msg" }, send], mom), /one text.*"do":"list","options":\["/);
  assert.match(problem([{ do: "random", value: "Good morning, Mom!", save_as: "msg" }, send], mom), /one text/);
  assert.deepEqual(plan([{ do: "random", value: "Pizza, Tacos or Pasta", save_as: "meal" }, { do: "show", text: "{meal}" }]).steps[0]!.options, ["Pizza", "Tacos", "Pasta"]);
});

test("what is said after a timer is said when it is over", () => {
  const wrote = [{ do: "timer", amount: "25", unit: "minutes" }, { do: "notify", text: "Focus session done — time for a break" }];
  const p = plan(wrote, { name: "Focus Session", description: "Starts a 25 minute focus timer, then pings you to take a break." });
  assert.deepEqual(kinds(p), ["timer", "add_time", "reminder"]);
  assert.deepEqual([p.steps[1]!.amount, p.steps[1]!.unit, p.steps[2]!.at, p.steps[2]!.title], ["25", "minutes", `{${p.steps[1]!.save_as}}`, "Focus session done — time for a break"]);
  assert.match(p.changes.join(), /does not wait for the timer/);
  // Only that it is over: the timer rings and says it.
  for (const text of ["Time's up!", "Timer done", "Your 5 minutes are over.", "Session complete!", "Your tea is ready!"]) assert.deepEqual(kinds(plan([{ do: "timer", amount: "5" }, { do: "speak", text }])), ["timer"], text);
  // What is meant for the start stays there.
  for (const text of ["Timer started", "Focus for 5 minutes. Good luck!", "Your tea is ready in 5 minutes"]) assert.deepEqual(kinds(plan([{ do: "timer", amount: "5" }, { do: "notify", text }])), ["timer", "notify"], text);
  // The words of the description after "then" are what comes at the end.
  assert.deepEqual(kinds(plan([{ do: "timer", amount: "20" }, { do: "notify", text: "Flip the chicken" }], { name: "Chicken Timer", description: "Starts a 20 minute timer and then tells you to flip the chicken." })), ["timer", "add_time", "reminder"]);
  // Two of them would start in the same moment.
  assert.match(problem([{ do: "timer", amount: "25" }, { do: "timer", amount: "5" }], { name: "Pomodoro Round", description: "Runs 25 minutes of work and then a 5 minute break." }), /same moment.*"do":"reminder"/s);
});

test("a total for today begins again each day", () => {
  const water = (title: string) => [
    { do: "ask", question: "How much water did you drink (ml)?", type: "number", save_as: "ml" }, { do: "load_value", title, value: "0", save_as: "total" }, { do: "math", value: "{total} + {ml}", save_as: "new_total" },
    { do: "save_value", title, value: "{new_total}" }, { do: "show", text: "You've drunk {new_total} ml of water." },
  ];
  const titles = (p: Plan) => p.steps.filter((s) => s.do === "load_value" || s.do === "save_value").map((s) => s.title);
  const today = { name: "Water Tracker", description: "Adds how much water you drank today to a running total, and shows the total for today." };
  assert.deepEqual(titles(plan(water("Water"), today)), ["Water {today.iso_date}", "Water {today.iso_date}"]);
  assert.deepEqual(titles(plan(water("Water today"), { name: "Water Tracker", description: "Adds up the water you drink." })), ["Water today {today.iso_date}", "Water today {today.iso_date}"]);
  // It has the day already, or it counts on for ever.
  assert.deepEqual(titles(plan(water("Water {today.iso_date}"), today)), ["Water {today.iso_date}", "Water {today.iso_date}"]);
  assert.deepEqual(titles(plan(water("Water"), { name: "Water Tracker", description: "Adds up all the water you ever drank." })), ["Water", "Water"]);
  assert.deepEqual(titles(plan(water("Streak"), { name: "Gym Streak", description: "Counts your streak of days in a row, up to today." })), ["Streak", "Streak"]);
});

test("degrees are those of the phone, and a limit without a unit has the one that fits", () => {
  const jacket = (text: string, than: string) => [{ do: "weather", at: "tomorrow", save_as: "tomorrow" }, { do: "show", text }, { do: "if", value: "{tomorrow.low}", is: "under", than }, { do: "show", text: "Bring a jacket." }, { do: "end" }];
  const more = { name: "Tomorrow Weather", description: "Shows tomorrow's weather and tells you whether you need a jacket." };
  const p = plan(jacket("Tomorrow: {tomorrow.high}°C high, {tomorrow.low} °C low", "15"), more);
  assert.equal(p.steps[1]!.text, "Tomorrow: {tomorrow.high}° high, {tomorrow.low}° low");
  assert.equal(p.steps[2]!.than, "15°C");
  assert.equal(plan(jacket("{tomorrow.high} degrees Fahrenheit", "15"), more).steps[1]!.text, "{tomorrow.high} degrees");
  const limit = (is: string, than: string) => plan([{ do: "weather", save_as: "weather" }, { do: "if", value: "{weather.temperature}", is, than }, { do: "show", text: "Look out" }, { do: "end" }]).steps[1]!.than;
  assert.deepEqual([limit("under", "15"), limit("under", "60"), limit("over", "80"), limit("over", "30"), limit("under", "32"), limit("under", "0"), limit("under", "60 degrees"), limit("under", "55°")], ["15°C", "60°F", "80°F", "30°C", "32°F", "0°C", "60°F", "55°F"]);
  // The words other weather services use.
  const shown = (details: string[]) => { const p = plan([{ do: "weather", at: "tomorrow", save_as: "day" }, { do: "show", text: details.map((d) => `{day.${d}}`).join(" ") }], more); return p.actions.map((a) => [a.WFWorkflowActionIdentifier, JSON.stringify(a.WFWorkflowActionParameters).replace(/[0-9A-F]{8}-[0-9A-F-]{27}/g, "id")]); };
  assert.deepEqual(shown(["maxTemp", "min_temperature", "temperatureMax", "summary", "precipitationProbability", "apparentTemperature"]), shown(["high", "low", "high", "condition", "rain_chance", "feels_like"]));
  // An event has a summary too, and there it is its title.
  assert.equal(plan([{ do: "events", at: "today", amount: "1", save_as: "event" }, { do: "show", text: "{event.summary} on {event.date}" }]).steps.length, 2);
  assert.equal(plan([{ do: "reminders", save_as: "todo" }, { do: "show", text: "{todo.title}, {todo.date}" }]).steps.at(-1)!.do, "show");
});

test("what is typed or said is asked for, not shared", () => {
  const youtube = plan([{ do: "search_web", text: "youtube {input}" }], { name: "YouTube Search", description: "Opens YouTube search results for whatever you type.", start: "share text|link" });
  assert.deepEqual([kinds(youtube), youtube.start], [["ask", "open_link"], { when: "tap" }]);
  assert.equal(youtube.steps[0]!.question, "What do you want to search for?");
  assert.equal(youtube.steps[1]!.url, `https://www.youtube.com/results?search_query={${youtube.steps[0]!.save_as}}`);
  const spanish = plan([{ do: "translate", text: "{input}", to: "Spanish", save_as: "words" }, { do: "show", text: "{words}" }], { name: "Say It in Spanish", description: "Translates what you type into Spanish." });
  assert.deepEqual([kinds(spanish), spanish.start], [["ask", "translate", "show"], { when: "tap" }]);
  const note = plan([{ do: "note", title: "Ideas", text: "{input}" }], { name: "Quick Idea", description: "Adds what you say to your notes.", start: "share text" });
  assert.deepEqual([kinds(note), note.start], [["dictate", "note"], { when: "tap" }]);
  // Shared or typed: the Share button takes both, and asks when nothing was shared.
  assert.equal(plan([{ do: "translate", text: "{input}", to: "Spanish", save_as: "words" }, { do: "show", text: "{words}" }], { name: "Say It in Spanish", description: "Translates text you share or type into Spanish." }).start.when, "share");
});

test("a search on a site opens the search of that site", () => {
  const url = (text: string, description: string, name = "Quick Search") => { const p = plan([{ do: "ask", question: "Search for?", save_as: "q" }, { do: "search_web", text }], { name, description }); return p.steps[1]!.url ?? p.steps[1]!.do; };
  assert.equal(url("youtube {q}", "Searches YouTube for what you type."), "https://www.youtube.com/results?search_query={q}");
  assert.equal(url("{q} on youtube", "Finds videos of what you type."), "https://www.youtube.com/results?search_query={q}");
  assert.equal(url("{q}", "Searches Amazon for what you type."), "https://www.amazon.com/s?k={q}");
  assert.equal(url("site:reddit.com {q}", "Looks up what people say about anything you type."), "https://www.reddit.com/search/?q={q}");
  assert.equal(url("wikipedia {q}", "Looks up what you type in Wikipedia."), "https://en.wikipedia.org/w/index.php?search={q}");
  assert.equal(url("{q}", "Searches Spotify for the song you type."), "https://open.spotify.com/search/{q}");
  assert.equal(url("{q}", "Searches Google for what you type."), "search_web");
  assert.equal(url("{q} reviews", "Searches the web for reviews of what you type."), "search_web");
  assert.equal(url("youtube downloader {q}", "Searches the web for a tool you name."), "search_web");
});

test("an app that is kept closed is left again at once", () => {
  // As it was written: a notice at 22:00, and Instagram opened at 22:05 as ever.
  const wrote = [{ do: "notify", text: "It's past 10pm. Instagram is locked until morning." }, { do: "do_not_disturb", on: "off" }, { do: "alert", text: "Night time: Instagram is closed." }];
  const said = problem(wrote, { name: "Instagram Night Lock", description: "Blocks opening Instagram after 10pm by warning you and switching the app off.", start: "every day at 22:00" });
  assert.match(said, /start: "app Instagram from 22:00 to 05:00"/);
  assert.match(said, /\{"do":"home_screen"\}/);
  assert.match(problem([SHOW], { name: "No More TikTok", description: "Keeps you out of TikTok in the evening." }), /start: "app TikTok from 17:00 to 23:00"/);
  assert.match(problem([SHOW], { name: "Focus Guard", description: "Stops you from using social media apps." }), /"do":"home_screen"/);
  assert.match(problem([SHOW], { name: "Focus Guard", description: "Blocks instagram while you work." }), /"do":"home_screen"/);
  // "Phone", "Home" and "Messages" are apps too, but here they are words.
  for (const d of ["Locks the phone and shows a hello.", "Blocks messages from strangers with a hello."]) assert.equal(plan([SHOW, { do: "lock" }], { name: "Quick Lock", description: d }).description, d);
  const right = plan([{ do: "home_screen" }, { do: "notify", text: "Instagram is closed until morning" }], { name: "Instagram Night Lock", description: "Blocks opening Instagram after 10pm.", start: "app Instagram after 10pm" });
  assert.deepEqual(right.start, { when: "app", what: "Instagram", between: ["22:00", "05:00"] });
  // Late in the evening goes on after midnight; from the afternoon on is the rest of the day.
  assert.deepEqual(readStart("charger after 20:00"), { when: "charger", between: ["20:00", "05:00"] });
  assert.deepEqual(readStart("charger after 18:00"), { when: "charger", between: ["18:00", "00:00"] });
  assert.equal(plan([SHOW], { description: "Stops the music and shows a hello." }).steps.length, 1);
});

test("the shopping list is a list in Reminders, and which one is asked once", () => {
  const add = (reminder: Record<string, string>, description = "Turns what you say into a reminder and adds it to your shopping list.") => plan([{ do: "dictate", save_as: "grocery" }, { do: "reminder", ...reminder }, { do: "notify", text: "Added {grocery}" }], { name: "Add to Shopping List", description });
  const p = add({ title: "Shopping: {grocery}" });
  assert.deepEqual(kinds(p), ["setup", "dictate", "reminder", "notify"]);
  assert.equal(p.steps[2]!.title, "{grocery}");
  assert.equal(p.steps[2]!.to, `{${p.steps[0]!.save_as}}`);
  assert.equal(p.questions[0]!.DefaultValue, "Shopping");
  assert.match(p.asks.join(), /list in Reminders/);
  assert.equal(add({ title: "{grocery}" }, "Adds what you say to your grocery list.").questions[0]!.DefaultValue, "Groceries");
  assert.equal(add({ title: "{grocery}" }, "Adds what you say to your Packing list.").questions[0]!.DefaultValue, "Packing");
  // A list the plan names is taken as it is, and the reply says that it has to be there.
  const own = add({ title: "{grocery}", to: "Costco" });
  assert.deepEqual([own.steps[1]!.to, own.questions.length], ["Costco", 0]);
  assert.match(readyCard(own, true), /list "Costco" has to be in Reminders/);
  assert.equal(add({ title: "{grocery}", text: "{grocery}" }).steps[2]!.text, undefined, "the same words again are no note");
  // No list is named: Reminders puts it where it always does.
  assert.equal(add({ title: "{grocery}" }, "Turns what you say into a reminder.").questions.length, 0);
  assert.equal(plan([{ do: "reminder", title: "Water the plants", at: "18:00" }], { name: "Plant Reminder", description: "Reminds you to water the plants tonight." }).questions.length, 0);
});

test("a name that is taken gets another one", () => {
  const p = plan([{ do: "dictate", save_as: "item" }, { do: "reminder", title: "{item}" }, { do: "notify", text: "Added {item}" }], { name: "Quick Reminder", description: "Turns what you say into a reminder." });
  const own = p.steps[0]!.save_as!;
  assert.notEqual(own, "item");
  assert.deepEqual([p.steps[1]!.title, p.steps[2]!.text], [`{${own}}`, `Added {${own}}`]);
  const asked = plan([{ do: "ask", question: "Your text?", save_as: "input" }, { do: "translate", text: "{input}", to: "French", save_as: "words" }, { do: "show", text: "{words}" }]);
  assert.deepEqual([asked.start, asked.steps[1]!.text], [{ when: "tap" }, `{${asked.steps[0]!.save_as}}`]);
  // In a loop {item} is the entry it is at.
  const loop = plan([{ do: "ask", question: "What for?", save_as: "item" }, { do: "events", save_as: "events" }, { do: "for_each", value: "{events}", steps: [{ do: "show", text: "{item.title}" }] }, { do: "show", text: "For {item}" }]);
  assert.equal(loop.steps.find((s) => s.do === "show")!.text, "{item.title}");
  assert.equal(loop.steps.at(-1)!.text, `For {${loop.steps[0]!.save_as}}`);
});

test("several events are told one by one", () => {
  // "Dentist Lunch Call at 9:00 AM 12:00 PM 3:00 PM": all the titles, then all the times.
  const wrote = (text: string, amount = "10") => plan([{ do: "events", at: "today", amount, save_as: "event" }, { do: "show", text }], { name: "Morning Calendar", description: "Shows your calendar events for today." });
  const p = wrote("{event.title} at {event.start}");
  assert.deepEqual(kinds(p), ["events", "for_each", "add_to", "end", "show"]);
  assert.equal(p.steps[2]!.value, "{item.title} at {item.start}");
  assert.equal(p.steps[4]!.text, `{${p.steps[2]!.save_as}}`);
  const list = "lines";
  assert.equal(wrote("Today: {event.title} at {event.start}").steps.at(-1)!.text, `Today:\n{${list}}`);
  assert.equal(wrote("Your day\n- {event.start}: {event.title}\nHave a good one").steps.at(-1)!.text, `Your day\n{${list}}\nHave a good one`);
  assert.equal(wrote("Your day\n- {event.start}: {event.title}\nHave a good one").steps[2]!.value, "- {item.start}: {item.title}");
  // One event, one detail of many, or one by its place: as they were.
  assert.deepEqual(kinds(wrote("{event.title} at {event.start}", "1")), ["events", "show"]);
  assert.deepEqual(kinds(wrote("{event.title}")), ["events", "show"]);
  assert.match(describePrompt(p), /For each item in/);
});

test("what a description promises, a step does", () => {
  const says = (description: string, steps: unknown[] = [SHOW]) => problem(steps, { name: "One Tap Helper", description });
  assert.match(says("Sets an alarm for 7 AM tomorrow."), /"do":"alarm"/);
  assert.match(says("Starts a 10 minute timer for your tea."), /"do":"timer"/);
  assert.match(says("Adds a dentist visit to your calendar."), /"do":"event"/);
  assert.match(says("Takes a photo and shows it to you."), /"do":"take_photo"/);
  assert.match(says("Plays your favorite playlist."), /"do":"music"/);
  assert.match(says("Turns on Low Power Mode and shows a hello."), /"do":"low_power","on":"on"/);
  assert.match(says("Turns Wi-Fi off and shows a hello."), /"do":"wifi","on":"off"/);
  assert.match(says("Switches off Bluetooth and shows a hello."), /"do":"bluetooth","on":"off"/);
  const fine = (description: string, steps: unknown[]) => assert.equal(plan(steps, { name: "One Tap Helper", description }).description, description);
  fine("Turns what you say into a note.", [{ do: "dictate", save_as: "words" }, { do: "note", text: "{words}" }]);
  fine("Turns on Do Not Disturb for an hour.", [{ do: "do_not_disturb", on: "on", until: "1 hour" }]);
  fine("Turns on Do Not Disturb and dark mode.", [{ do: "do_not_disturb", on: "on" }, { do: "dark_mode", on: "on" }]);
  fine("Turns the volume down and starts a timer.", [{ do: "volume", amount: "20" }, { do: "timer", amount: "10" }]);
  fine("Plays your workout playlist.", [{ do: "music", title: "Workout" }]);
  fine("Opens Spotify, which plays your music.", [{ do: "open_app", app: "Spotify" }]);
  fine("Shows what is in your calendar today.", [{ do: "events", at: "today", save_as: "events" }, { do: "show", text: "{events}" }]);
  fine("Asks how long, then sets a timer for it.", [{ do: "ask", question: "How long?", type: "number", save_as: "n" }, { do: "timer", amount: "{n}" }]);
  fine("Removes the background from a photo you pick.", [{ do: "pick_photo", save_as: "photo" }, { do: "remove_background", value: "{photo}", save_as: "cut" }, { do: "save_photo", value: "{cut}" }]);
  fine("Leaves the app you are in and locks the phone.", [{ do: "home_screen" }, { do: "lock" }]);
  fine("Closes the app and locks the screen.", [{ do: "home_screen" }, { do: "lock" }]);
  fine("Tells you to set your alarm and take a photo of your desk.", [{ do: "notify", text: "Set your alarm" }]);
  fine("Shows which team your team plays next.", [{ do: "get_data", url: "https://example.com/next.json", value: "opponent", save_as: "team" }, { do: "show", text: "{team}" }]);
  fine("Turns your photos into a slide on your screen.", [{ do: "pick_photo", save_as: "photo" }, { do: "preview", value: "{photo}" }]);
  fine("Turns Low Power Mode on or off with one tap.", [{ do: "low_power", on: "toggle" }]);
  fine("Turns on the lights scene in the Home app.", [{ do: "open_app", app: "Home" }]);
});

test("a whole day has a high and a low, and the temperature is that of now", () => {
  const of = (at: string, text: string) => plan([{ do: "weather", at, save_as: "w" }, { do: "show", text }], { name: "My Weather Line", description: "Shows the weather in one line." }).steps;
  // Apple's forecast of a day has no temperature: it showed an empty place.
  assert.deepEqual(of("tomorrow", "{w.temperature}, feels like {w.feels_like}, {w.condition}").map((s) => s.text ?? s.at), ["tomorrow", "{w.high}, feels like {w.high}, {w.condition}"]);
  const both = of("today", "Now {w.temperature}, up to {w.high}");
  assert.deepEqual([both.map((s) => s.do), both.map((s) => s.at)], [["weather", "weather", "show"], ["today", undefined, undefined]]);
  assert.equal(both[2]!.text, `Now {${both[1]!.save_as!.replace(/ /g, "_")}.temperature}, up to {w.high}`);
  assert.deepEqual(of("today", "{w.temperature} and {w.condition}").map((s) => s.at), [undefined, undefined]);
  assert.deepEqual(of("now", "{w.temperature}").map((s) => s.at), ["now", undefined]);
  const week = (type: string) => plan([{ do: "forecast", type, save_as: "days" }, { do: "for_each", value: "{days}", steps: [{ do: "show", text: "{item.temperature}" }] }], { name: "Weather Ahead", description: "Shows the weather of the days ahead." }).steps[2]!.text;
  assert.deepEqual([week("daily"), week("hourly")], ["{item.high}", "{item.temperature}"]);
});

test("days until a date, as a small model first wrote it", () => {
  const p = plan([{ type: "text", text: "Days to Vacation" }, { type: "calculate_days_until_date", date: "June 14" }, { type: "show_notification", text: "Days until your vacation: {result}" }], { name: "Days to Vacation", description: "Shows how many days are left until June 14, plus the date itself.", start: "Siri" });
  assert.deepEqual(kinds(p), ["time_between", "notify"]);
  assert.deepEqual([p.steps[0]!.until, p.steps[0]!.unit ?? "days"], ["June 14", "days"]);
  // Words that nobody sees are left out. Words with a value in them were meant for something.
  assert.deepEqual(kinds(plan([{ do: "text", text: "Hello there", save_as: "greeting" }, SHOW])), ["show"]);
  assert.match(problem([{ do: "weather", save_as: "weather" }, { do: "text", text: "It is {weather.temperature}", save_as: "greeting" }, SHOW]), /nothing uses \{greeting\}/);
});

test("a step by another verb or with a word more is the same step", () => {
  /** What the step needs, by the step that is meant. */
  const needs: Record<string, object> = { random: { value: "1-6" }, translate: { text: "Hi", to: "Spanish" }, notify: { text: "Hi" }, alert: { text: "Hi" }, show: { text: "Hi" }, ask: { question: "Which?" }, time_between: { until: "June 14" }, directions: { to: "Paris" } };
  const words: Record<string, string> = {
    weather: "fetch_weather check_weather get_weather_data get_current_weather_conditions", events: "retrieve_events fetch_calendar_events check_calendar", battery: "check_battery_level get_device_battery",
    time_between: "calculate_time_between compute_days_until days_until_date days_left calculate_days_until_date", random: "get_random_number", translate: "run_translation perform_translation", ask: "ask_question",
    directions: "show_directions", alert: "display_alert", notify: "display_notification", vibrate: "trigger_vibration vibrate_device", show: "show_text_result display_text",
  };
  for (const [kind, all] of Object.entries(words)) for (const word of all.split(" ")) {
    const gives = ["weather", "events", "battery", "time_between", "random", "translate", "ask"].includes(kind);
    const p = plan([{ do: word, ...needs[kind], ...(gives ? { save_as: "x" } : {}) }, ...(gives ? [{ do: "show", text: "{x}" }] : [])]);
    assert.equal(kinds(p)[0], kind, word);
  }
  assert.deepEqual(kinds(plan([{ type: "action", name: "Set Do Not Disturb", on: "on" }, { type: "action", name: "Set Display Brightness", amount: "20" }])), ["do_not_disturb", "brightness"]);
  assert.match(problem([{ do: "calculate_moon_phase", save_as: "x" }, { do: "show", text: "{x}" }]), /there is no step "calculate_moon_phase"/);
});

test("a day is no town", () => {
  const more = { name: "Tomorrow Weather", description: "Shows tomorrow's weather at a glance." };
  for (const said of [{ to: "tomorrow" }, { day: "tomorrow" }, { at: "Tomorrow" }, { date: "tomorrow", type: "daily" }]) {
    const p = plan([{ do: "forecast", ...said, save_as: "fc" }, { do: "show", text: "{fc.high} and {fc.condition}" }], more);
    assert.deepEqual([kinds(p), p.steps[0]!.at, p.steps[0]!.to], [["weather", "show"], "tomorrow", undefined], JSON.stringify(said));
  }
  const hours = plan([{ do: "forecast", type: "hourly", to: "today", save_as: "hours" }, { do: "for_each", value: "{hours}", steps: [{ do: "show", text: "{item.temperature}" }] }], { name: "Weather by Hour", description: "Shows the weather of each hour." });
  assert.deepEqual([hours.steps[0]!.do, hours.steps[0]!.to], ["forecast", undefined]);
  assert.equal(plan([{ do: "weather", to: "Paris", at: "today", save_as: "w" }, { do: "show", text: "{w.high}" }], { name: "Paris Weather", description: "Shows the weather in Paris." }).steps[0]!.to, "Paris");
});

test("a question that is asked once can have its first answer, but nothing private", () => {
  const glass = plan([{ do: "setup", question: "How many ml does your glass hold?", type: "number", value: "250", save_as: "glass" }, { do: "log_health", type: "water", amount: "{glass}" }], { name: "Drink a Glass", description: "Logs a glass of water in Health." });
  assert.equal(glass.questions[0]!.DefaultValue, "250");
  assert.match(describePrompt(glass), /250/);
  const home = plan([{ do: "setup", question: "What is your home address?", value: "12 Main Street, Springfield", save_as: "home" }, { do: "directions", to: "{home}" }], { name: "Take Me Home", description: "Opens the way home in Maps." });
  assert.equal(home.questions.length, 1);
  assert.equal(home.questions[0]!.DefaultValue, undefined);
  assert.doesNotMatch(JSON.stringify([home.actions, home.questions]), /Main Street/);
  assert.match(home.asks.join(), /12 Main Street/);
});

test("starts as they were copied from the guide", () => {
  const start = (written: string, description: string, steps: unknown[] = [{ do: "open_app", app: "Spotify" }]) => plan(steps, { name: "Car Spotify", description, start: written }).start;
  assert.deepEqual(start("arrive|leave Car", "Opens Spotify when you connect to your car."), { when: "carplay" });
  assert.deepEqual(start("arrive|leave work", "Opens Spotify when you leave work."), { when: "leave", what: "work" });
  assert.deepEqual(start("arrive|leave work", "Opens Spotify when you get to work."), { when: "arrive", what: "work" });
  assert.deepEqual(start("share text|link|photo|file", "Makes a PDF of the photos you share.", [{ do: "make_pdf", value: "{input}", save_as: "pdf" }, { do: "share", value: "{pdf}" }]), { when: "share", what: "photo" });
  assert.deepEqual(start("alarm dismissed", "Opens Spotify when you stop your alarm."), { when: "alarm_stopped" });
  assert.deepEqual(start("alarm is dismissed", "Opens Spotify when you stop your alarm."), { when: "alarm_stopped" });
});

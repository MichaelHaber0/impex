// When a shortcut runs by itself (ADR-0384): several times a day, only at night, only on workdays. Two of 24 live wishes went wrong
// here on 2026-12-24: "every 2 hours" became one start and six waits of two hours, "at night" ran at noon as well.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readPlan, type Draft, type Plan } from "../../src/shortcuts/plan.ts";
import { describePrompt, readyCard } from "../../src/shortcuts/describe.ts";
import { readStart, triggerFor, type Start } from "../../src/shortcuts/starts.ts";

const HELLO = { name: "Say Hello", description: "Shows a friendly hello on the screen." };
const NOTIFY = [{ do: "notify", text: "Hello" }];
const plan = (steps: unknown[], more: Partial<Draft> = {}): Plan => readPlan({ ...HELLO, steps, ...more });
const problem = (steps: unknown[], more: Partial<Draft> = {}): string => { try { plan(steps, more); } catch (e) { return (e as Error).message; } throw new Error("it was accepted"); };
const WORKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"];
const card = (p: Plan) => readyCard(p, true);

test("getting out of the car is a start of its own", () => {
  for (const said of ["carplay disconnects", "CarPlay disconnected", "leave car", "leaving the car", "when I get out of the car"]) assert.deepEqual(readStart(said), { when: "carplay_disconnects" }, said);
  for (const said of ["carplay", "arrive car", "CarPlay connects", "when I get in the car"]) assert.deepEqual(readStart(said), { when: "carplay" }, said);
  const parked = plan([{ do: "location", save_as: "spot" }, { do: "save_value", title: "Parking", value: "{spot}" }], { name: "Park Here", description: "Saves where you parked when you leave the car.", start: "leave car" });
  assert.match(card(parked), /choose CarPlay, then Disconnects/);
  assert.match(describePrompt(parked), /CarPlay disconnects/i);
  assert.deepEqual(triggerFor(parked.start, "UTC", 0), [], "how it is written in a file was never seen, so the person sets it up");
});

test("several times a day are several times, however they are written", () => {
  const two = ["08:00", "10:00", "12:00", "14:00", "16:00", "18:00", "20:00"];
  for (const [said, times] of [
    ["every 2 hours", two], ["Time of day — every 2 hours", two], ["every two hours", two], ["every other hour", two], ["every 2 hours during the day", two],
    ["every 2 hours from 9:00 to 17:00", ["09:00", "11:00", "13:00", "15:00", "17:00"]], ["every 2 hours between 9am and 5pm", ["09:00", "11:00", "13:00", "15:00", "17:00"]], ["every 3 hours, 9:00-18:00", ["09:00", "12:00", "15:00", "18:00"]],
    ["Run it from a Time of Day automation every 2 hours (e.g. 8am–8pm), or tap to test.", two], ["every 4 hours starting at 10:00", ["10:00", "14:00", "18:00"]],
    ["hourly from 9:00 to 12:00", ["09:00", "10:00", "11:00", "12:00"]], ["every 90 minutes from 9:00 to 12:00", ["09:00", "10:30", "12:00"]], ["every half hour from 9:00 to 10:00", ["09:00", "09:30", "10:00"]],
    ["every day at 08:00, 12:00 and 18:00", ["08:00", "12:00", "18:00"]], ["daily at 8am and 8pm", ["08:00", "20:00"]], ["every day at 9, 13 and 17", ["09:00", "13:00", "17:00"]], ["twice a day", ["09:00", "21:00"]], ["three times a day", ["09:00", "15:00", "21:00"]], ["twice a day at 7:30 and 19:30", ["07:30", "19:30"]],
    [{ when: "time", times: ["18:00", "08:00", "08:00"] }, ["08:00", "18:00"]], [{ type: "timeOfDay", every: "2 hours", from: "09:00", until: "13:00" }, ["09:00", "11:00", "13:00"]], [{ type: "time", interval: "every 6 hours", start: "06:00", end: "18:00" }, ["06:00", "12:00", "18:00"]],
  ] as [unknown, string[]][]) assert.deepEqual(readStart(said), { when: "time", times }, JSON.stringify(said));
  assert.deepEqual(readStart("every 3 hours from 9:00 to 15:00 on weekdays"), { when: "time", times: ["09:00", "12:00", "15:00"], days: WORKDAYS });
  // "At 7" is one hour once the part of the day is said.
  assert.deepEqual(readStart("every weekday morning at 7"), { when: "time", time: "07:00", days: WORKDAYS });
  assert.deepEqual(readStart("every evening at 9"), { when: "time", time: "21:00" });
  assert.match(readStart("every day at 7") as string, /"every day at 07:00"/);
  assert.deepEqual(readStart("every day at 13.30"), { when: "time", time: "13:30" });
  // A clock in the words of a message is not when it starts.
  assert.deepEqual(readStart("message that says 8:30"), { when: "message", what: "8:30" });
  assert.equal((readStart("when I connect to HomeWifi") as Start).when, "wifi");
  // Other times on other days are two shortcuts, not four starts.
  assert.match(readStart("Fridays at 5 PM and Sundays at 8 PM") as string, /same times on each of its days/);
  assert.deepEqual(readStart("at 8:00 and 18:00 on Mondays and Fridays"), { when: "time", times: ["08:00", "18:00"], days: ["Monday", "Friday"] });
  // Past midnight too, and one time stays one.
  assert.deepEqual(readStart("every 2 hours from 22:00 to 4:00"), { when: "time", times: ["00:00", "02:00", "04:00", "22:00"] });
  assert.deepEqual(readStart("every day at 07:00"), { when: "time", time: "07:00" });
  assert.deepEqual(readStart({ when: "time", times: ["07:00"] }), { when: "time", time: "07:00" });
  // Each one is an automation of its own that somebody switches on.
  assert.match(readStart("every 10 minutes from 8:00 to 20:00") as string, /73 times a day.*at most 25.*every hour/);
});

test("each time of the day is an automation of its own in the file", () => {
  const start = readStart("every 6 hours from 6:00 to 18:00") as Start;
  const all = triggerFor(start, "America/New_York", Date.UTC(2026, 11, 24, 12)) as { WFTriggerIdentifier: string; WFTriggerSerializedParameters: { WFTimeComponents: unknown; WFTime: Date } }[];
  assert.deepEqual(all.map((t) => [t.WFTriggerIdentifier, t.WFTriggerSerializedParameters.WFTimeComponents]), [6, 12, 18].map((hour) => ["WFTimeOfDayTrigger", { hour, minute: 0 }]));
  assert.deepEqual(all.map((t) => t.WFTriggerSerializedParameters.WFTime.toISOString().slice(11, 16)), ["11:00", "17:00", "23:00"]);
});

test("the reply and the words for Apple's builder name every time", () => {
  const water = (start: unknown, description = "Reminds you to drink some water.") => plan([{ do: "notify", text: "Drink some water." }], { name: "Water Reminder", description, start });
  const every = water("every 2 hours from 9:00 to 17:00");
  assert.match(card(every), /It is set to run every 2 hours from 9:00 AM to 5:00 PM\. .*switch each of the 5 times on\./);
  assert.match(card(every), /On iOS 26 or older, once for each time: Automation tab, \+, Time of Day, Run Immediately, then pick "Water Reminder"\./);
  assert.match(describePrompt(every), /Every 2 hours from 9:00 AM to 5:00 PM, do this without asking first/);
  assert.match(card(water("weekdays at 9:00 and 15:00")), /run every weekday at 9:00 AM and 3:00 PM\. .*switch both times on\. It shows as daily: the shortcut stops by itself on the other days\./);
  assert.match(card(water("every 3 hours from 9:00 to 18:00 on weekdays")), /run every weekday, every 3 hours from 9:00 AM to 6:00 PM\./);
  assert.match(card(water("every day at 8:00, 12:00 and 18:30")), /run every day at 8:00 AM, 12:00 PM and 6:30 PM\./);
  assert.match(card(water("every hour from 9:00 to 12:00")), /run every hour from 9:00 AM to 12:00 PM\./);
  assert.match(card(water("every day at 9:00")), /run every day at 9:00 AM\. .*check the time and switch it on\./);
});

test("the start is what the description says: every two hours, also when the plan has one time or none", () => {
  const every = (start: unknown, description = "Reminds you to drink water every 2 hours during the day.") => plan([{ do: "notify", text: "Drink some water." }], { name: "Water Reminder", description, start });
  for (const start of ["every day at 09:00", undefined, "tap"]) {
    const p = every(start);
    assert.deepEqual(p.start.times?.slice(0, 2), start === "every day at 09:00" ? ["09:00", "11:00"] : ["08:00", "10:00"], String(start));
    assert.match(p.changes.join(), /every 2 hours/);
  }
  assert.deepEqual(every("weekdays at 10:00", "Reminds you every hour to stand up.").start.days, WORKDAYS);
  // What is said of something else, or of a number of hours, is no start.
  for (const d of ["Says that you can sleep 2 hours more.", "Tells you to stand up for 5 minutes."]) assert.equal(every("every day at 09:00", d).start.time, "09:00", d);
  // One that plans the reminders itself is tapped once.
  const later = [{ do: "repeat", amount: "4" }, { do: "math", value: "{index} * 2", save_as: "hours" }, { do: "add_time", amount: "{hours}", unit: "hours", save_as: "then" }, { do: "reminder", title: "Drink some water", at: "{then}" }, { do: "end" }];
  assert.equal(plan(later, { name: "Water for Today", description: "Sets a reminder to drink every 2 hours." }).start.when, "tap");
  assert.deepEqual(plan([{ do: "ask", question: "How much?", type: "number", save_as: "ml" }, { do: "log_health", type: "water", amount: "{ml}" }], { description: "Logs the water you drank." }).start, { when: "tap" });
});

test("a shortcut does not wait for hours: the way to do it is said", () => {
  const water = { name: "Water Reminder", description: "Reminds you to drink some water during the day.", start: "every day at 09:00" };
  const drink = { do: "notify", text: "Drink some water." };
  // As it was written: a file of twelve steps that iOS stops in the first wait.
  assert.match(problem([drink, { do: "wait", amount: "7200" }, drink, { do: "wait", amount: "7200" }, drink], water), /iPhone stops a shortcut that waits longer than a few minutes.*"every 2 hours from 09:00 to 21:00"/);
  assert.match(problem([{ do: "repeat", amount: "12" }, drink, { do: "wait", amount: "1 hour" }, { do: "end" }], water), /"every hour from 09:00 to 21:00"/);
  assert.match(problem([{ do: "repeat", amount: "30" }, drink, { do: "wait", amount: "60" }, { do: "end" }], { ...water, start: "tap" }), /waits longer/, "half an hour in small bits");
  assert.match(problem([{ do: "wait", amount: "40 minutes" }, drink], { ...water, start: "tap" }), /timer, a reminder or an alarm/);
  for (const amount of ["5", "120", "5 minutes"]) assert.equal(plan([{ do: "wait", amount }, drink]).steps.length, 2, amount);
});

test("a start can hold for some hours or days only: the shortcut looks at the clock first", () => {
  for (const [said, start] of [
    ["charger at night", { when: "charger", between: ["21:00", "06:00"] }], ["charger between 22:00 and 6:30", { when: "charger", between: ["22:00", "06:30"] }], ["charger after 18:00", { when: "charger", between: ["18:00", "00:00"] }], ["charger from 9pm to 6am", { when: "charger", between: ["21:00", "06:00"] }],
    ["leave work on weekdays", { when: "leave", what: "work", days: WORKDAYS }], ["arrive home after 6pm", { when: "arrive", what: "home", between: ["18:00", "00:00"] }], ["app Instagram before 9:00", { when: "app", what: "Instagram", between: ["00:00", "09:00"] }], ["bluetooth AirPods on weekends", { when: "bluetooth", what: "AirPods", days: ["Saturday", "Sunday"] }],
    [{ when: "charger", from: "21:00", until: "06:00" }, { when: "charger", between: ["21:00", "06:00"] }],
    ["open Instagram after 22:00", { when: "app", what: "Instagram", between: ["22:00", "05:00"] }], ["charger", { when: "charger" }], ["app Night Sky", { when: "app", what: "Night Sky" }],
  ] as [unknown, Start][]) assert.deepEqual(readStart(said), start, JSON.stringify(said));

  const quiet = plan([{ do: "do_not_disturb", on: "on" }], { name: "Night Charging", description: "Turns on Do Not Disturb when you charge your iPhone.", start: "charger between 21:30 and 6:00 on weekdays" });
  const ids = quiet.actions.map((a) => a.WFWorkflowActionIdentifier.split(".").at(-1));
  assert.equal(ids.filter((i) => i === "exit").length, 2, "the wrong day, the wrong hour");
  assert.equal(ids.at(-1), "set");
  assert.deepEqual(quiet.steps.map((s) => s.do), ["do_not_disturb"], "the plan is what the person asked for");
  // Stops from 6:00 on and before 21:30: 600 and 2130 as the phone writes the time.
  const asked = quiet.actions.filter((a) => a.WFWorkflowActionParameters.WFNumberValue !== undefined).map((a) => [a.WFWorkflowActionParameters.WFCondition, a.WFWorkflowActionParameters.WFNumberValue]);
  assert.deepEqual(asked, [[3, "600"], [0, "2130"]]);
  assert.match(JSON.stringify(quiet.actions), /"WFDateFormat":"HHmm"/);
  assert.match(card(quiet), /when you connect your iPhone to a charger on weekdays between 9:30 PM and 6:00 AM\..*At other times it stops by itself, also when you tap it to try it\./s);
  assert.match(describePrompt(quiet), /When I connect my iPhone to a charger on weekdays between 9:30 PM and 6:00 AM, do this without asking first/);
  assert.match(card(plan(NOTIFY, { start: "leave work on weekdays" })), /when you leave work on weekdays:/);
  assert.match(card(plan(NOTIFY, { start: "arrive home after 6pm" })), /when you arrive home after 6:00 PM:/);
  assert.match(card(plan(NOTIFY, { start: "charger before 9:00 on Mondays and Fridays" })), /to a charger on Mondays and Fridays before 9:00 AM\./);
  // Within one day the two sides are two checks.
  const day = plan(NOTIFY, { start: "charger between 8:00 and 20:00" }).actions.filter((a) => a.WFWorkflowActionParameters.WFNumberValue !== undefined).map((a) => [a.WFWorkflowActionParameters.WFCondition, a.WFWorkflowActionParameters.WFNumberValue]);
  assert.deepEqual(day, [[0, "800"], [3, "2000"]]);
});

test("\"at night\" in the description is when it runs, unless a step looks at the clock itself", () => {
  const night = (description: string, start = "charger", steps: unknown[] = [{ do: "do_not_disturb", on: "on" }, { do: "brightness", amount: "20" }]) => plan(steps, { name: "Nightly Charger", description, start }).start;
  // Live: it dimmed the screen whenever the phone was charged.
  for (const d of ["Turns on Do Not Disturb and dims the screen when you plug in your phone overnight.", "Dims the screen when you plug in your phone at night.", "Every night when you plug in your phone, dims the screen."]) assert.deepEqual(night(d), { when: "charger", between: ["21:00", "06:00"] }, d);
  assert.deepEqual(night("Shows your day when you leave home in the morning.", "leave home"), { when: "leave", what: "home", between: ["05:00", "11:00"] });
  assert.deepEqual(night("Texts your wife when you leave work on weekdays.", "leave work", [{ do: "message", to: "my wife", text: "On my way" }]).days, WORKDAYS);
  for (const [d, start] of [["Dims the screen when you plug in your phone.", "charger"], ["Dims the screen at night.", "bedtime"], ["Dims the screen at night.", "sunset"], ["Dims the screen every night.", "every day at 22:00"]] as const) assert.equal(night(d, start).between, undefined, d);
  assert.equal(night("Plays your night playlist when the car connects.", "carplay", [{ do: "music", title: "Night" }]).between, undefined);
  const own = [{ do: "if", value: "{now.hour}", is: "at_least", than: "21" }, { do: "brightness", amount: "20" }, { do: "end" }];
  assert.equal(night("Dims the screen when you plug in your phone at night.", "charger", own).between, undefined);
});

test("a start a model writes as the first step is the start", () => {
  const steps = [{ type: "trigger", data: { kind: "timeOfDay", times: ["09:00", "11:00"] } }, { type: "showNotification", data: { title: "Time for water", body: "Drink a glass of water." } }];
  const p = plan(steps, { name: "Water Reminder", description: "Reminds you to drink water.", start: "Time of day" });
  assert.deepEqual([p.start, p.steps], [{ when: "time", times: ["09:00", "11:00"] }, [{ do: "notify", text: "Drink a glass of water.", title: "Time for water" }]]);
  assert.deepEqual(plan([{ do: "trigger", when: "charger" }, ...NOTIFY]).start, { when: "charger" });
  assert.equal(plan([{ do: "trigger", when: "charger" }, ...NOTIFY], { start: "sunset" }).start.when, "sunset", "the field for it comes first");
});

test("whatever begins with the person is a tap", () => {
  for (const said of ["dictate", "ask", "menu", "open", "opened", "launch", "when launched", "manual tap", "on tap", "shortcut opened"]) assert.deepEqual(readStart(said), { when: "tap" }, said);
});

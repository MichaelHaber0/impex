// Everyday wishes that no plan could fulfil, or that small free models wrote in a way we did not take (ADR-0384; live runs of
// 2026-12-24): a picture in a message, headlines, passwords, Google Maps, ticking off a shopping list, "how long until 6".
// The settings are those of real shared shortcuts (test/fixtures/shortcut-actions.json).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readPlan, type Draft, type Plan } from "../../src/shortcuts/plan.ts";
import { describePrompt, readyCard } from "../../src/shortcuts/describe.ts";
import { tryAddresses } from "../../src/shortcuts/check.ts";
import type { Plist } from "../../src/shortcuts/plist.ts";

const HELLO = { name: "Say Hello", description: "Shows a friendly hello on the screen." };
const plan = (steps: unknown[], more: Partial<Draft> = {}): Plan => readPlan({ ...HELLO, steps, ...more });
const kinds = (p: Plan) => p.steps.map((s) => s.do);
const problem = (steps: unknown[], more: Partial<Draft> = {}): string => { try { plan(steps, more); } catch (e) { return (e as Error).message; } throw new Error("it was accepted"); };
const ids = (p: Plan) => p.actions.map((a) => a.WFWorkflowActionIdentifier.replace("is.workflow.actions.", "")).filter((id) => id !== "comment");
const params = (p: Plan, id: string, n = 0) => p.actions.filter((a) => a.WFWorkflowActionIdentifier.endsWith(id))[n]!.WFWorkflowActionParameters as Record<string, Plist>;
/** The text of a setting with the names of the values in it: "On my way [Photo]". */
const shown = (value: Plist): string => {
  if (typeof value === "string") return value;
  const { string, attachmentsByRange } = (value as { Value: { string: string; attachmentsByRange: Record<string, { OutputName?: string; VariableName?: string; Type: string }> } }).Value;
  const names = Object.entries(attachmentsByRange).sort(([a], [b]) => parseInt(a.slice(1), 10) - parseInt(b.slice(1), 10)).map(([, t]) => `[${t.OutputName ?? t.VariableName ?? t.Type}]`);
  return string.replace(/\ufffc/g, () => names.shift()!);
};

test("a message and an email take a picture or a file with them", () => {
  // As a free model planned it: {"do":"message","text":"Here's a screenshot","to":"{mom}","attachment":"{shot}"}.
  for (const field of ["attachment", "attachments", "photo", "image", "file", "media", "value"]) {
    const p = plan([{ do: "take_photo", save_as: "shot" }, { do: "message", text: "Look at this", to: "my wife", [field]: "{shot}" }]);
    assert.equal(shown(params(p, "sendmessage").WFSendMessageContent!), "Look at this\n[Shot]", field);
  }
  // Without any words the picture is the message.
  assert.equal(shown(params(plan([{ do: "take_photo", save_as: "shot" }, { do: "message", to: "my wife", photo: "{shot}" }]), "sendmessage").WFSendMessageContent!), "[Shot]");
  assert.equal(shown(params(plan([{ do: "take_photo", save_as: "shot" }, { do: "message", to: "my wife", text: "{shot}" }]), "sendmessage").WFSendMessageContent!), "[Shot]");
  const mail = plan([{ do: "pick_photo", amount: "many", save_as: "photos" }, { do: "make_pdf", value: "{photos}", save_as: "pdf" }, { do: "email", title: "Receipts", text: "Here they are.", file: "{pdf}", to: "my accountant" }]);
  assert.equal(shown(params(mail, "sendemail").WFSendEmailActionInputAttachments!), "Here they are.\n[PDF]");
  assert.equal(params(mail, "sendemail").WFSendEmailActionSubject, "Receipts");
  assert.match(describePrompt(mail), /says "Here they are\." with \[?PDF\]? /);
  // Its name in a field for a file is still the name of the file.
  assert.equal(plan([{ do: "ask", question: "What was it?", save_as: "line" }, { do: "log", text: "{line}", file: "Ideas" }]).steps[1]!.title, "Ideas");
  assert.deepEqual(plan([{ do: "pick_file", save_as: "doc" }, { do: "rename", file: "{doc}", name: "Report", save_as: "named" }, { do: "save_file", value: "{named}" }]).steps[1], { do: "rename", value: "{doc}", title: "Report", save_as: "named" });
});

test("a person the wish names is picked once, not every time", () => {
  const to = (steps: unknown[], description: string) => plan(steps, { name: "Photo to Mom", description });
  const wrote = [{ do: "take_photo", save_as: "shot" }, { do: "pick_contact", save_as: "mom" }, { do: "message", text: "Look", to: "{mom}", photo: "{shot}" }];
  const p = to(wrote, "Takes a photo and sends it to your mom.");
  assert.deepEqual(kinds(p), ["take_photo", "message"]);
  assert.deepEqual(p.asks, ['pick your mom for the message "Look"']);
  assert.match(p.changes.join(), /mom.*once/);
  // The same when only the description says who it is, and for a call.
  assert.deepEqual(to([{ do: "pick_contact", save_as: "contact" }, { do: "call", to: "{contact}" }], "Calls your wife with one tap.").asks, ["pick your wife for the call"]);
  // Somebody else each time stays a choice, and so does a contact of which more is used.
  assert.deepEqual(kinds(to([{ do: "pick_contact", save_as: "person" }, { do: "message", text: "Hi", to: "{person}" }], "Sends hello to a friend you pick.")), ["pick_contact", "message"]);
  assert.deepEqual(kinds(to([{ do: "pick_contact", save_as: "person" }, { do: "message", text: "Hi", to: "{person}" }], "Texts someone that you are late.")), ["pick_contact", "message"]);
  assert.deepEqual(kinds(to([{ do: "pick_contact", save_as: "mom" }, { do: "message", text: "Hi {mom.first_name}", to: "{mom}" }], "Sends hello to your mom.")), ["pick_contact", "message"]);
  assert.deepEqual(kinds(to([{ do: "pick_contact", amount: "many", save_as: "family" }, { do: "message", text: "Hi", to: "{family}" }], "Sends hello to your family.")), ["pick_contact", "message"]);
});

test("a shortcut that takes the screenshot itself is started by hand", () => {
  // "Takes a screenshot and sends it to your mom" with the start "when I take a screenshot" would do it for every one of them.
  const steps = [{ do: "screenshot", save_as: "shot" }, { do: "message", text: "Look", to: "my mom", photo: "{shot}" }];
  const p = plan(steps, { name: "Screenshot to Mom", description: "Takes a screenshot and sends it to your mom.", start: "screenshot" });
  assert.deepEqual(p.start, { when: "tap" });
  assert.deepEqual(kinds(p), ["screenshot", "message"]);
  assert.match(p.changes.join(), /tap/);
  // When it is meant to follow a screenshot, that one is used and no second one is taken.
  const after = plan(steps, { name: "Screenshot to Mom", description: "Sends each screenshot you take to your mom.", start: "screenshot" });
  assert.deepEqual([after.start.when, ...kinds(after)], ["screenshot", "last_photo", "message"]);
  const when = plan(steps, { name: "Screenshot to Mom", description: "Sends it to your mom when you take a screenshot.", start: "screenshot" });
  assert.deepEqual([when.start.when, ...kinds(when)], ["screenshot", "last_photo", "message"]);
});

test("news: the top headlines, a topic or a feed of one's own", () => {
  const p = plan([{ do: "news", amount: 3, save_as: "news" }, { do: "speak", text: "Here is the news. {news}" }], { name: "Morning News", description: "Reads you the top three headlines." });
  assert.deepEqual(ids(p), ["rss", "speaktext"]);
  assert.equal(params(p, "rss").WFRSSItemQuantity, 3);
  assert.equal(params(p, "rss").WFRSSFeedURL, "https://feeds.bbci.co.uk/news/rss.xml");
  // In a sentence an article is its title, not a web page.
  assert.match(JSON.stringify(params(p, "speaktext").WFText), /"PropertyName":"Title"/);
  assert.match(readyCard(p, true), /It loads data from feeds\.bbci\.co\.uk\./);
  assert.match(describePrompt(p), /Get the 3 latest articles from the RSS feed https:\/\/feeds\.bbci\.co\.uk\/news\/rss\.xml and call it News/);
  // About something: also what somebody types, with its spaces encoded.
  assert.equal(params(plan([{ do: "news", text: "electric cars", save_as: "news" }, { do: "show", text: "{news}" }]), "rss").WFRSSFeedURL, "https://news.google.com/rss/search?q=electric%20cars");
  const typed = plan([{ do: "ask", question: "News about what?", save_as: "topic" }, { do: "news", topic: "{topic}", save_as: "news" }, { do: "show", text: "{news}" }]);
  assert.deepEqual(ids(typed), ["ask", "urlencode", "rss", "showresult"]);
  assert.match(shown(params(typed, "rss").WFRSSFeedURL!), /^https:\/\/news\.google\.com\/rss\/search\?q=\[URL Encoded Text\]$/);
  // Its details, one by one, and the page behind the one that is picked.
  const each = plan([{ do: "news", url: "https://hnrss.org/frontpage", save_as: "news" }, { do: "for_each", value: "{news}" }, { do: "show", text: "{item.title} by {item.author}, {item.date}\n{item.summary}" }, { do: "end" }]);
  const said = JSON.stringify(params(each, "showresult"));
  for (const part of ["Title", "Author", "Published Date", "Body"]) assert.ok(said.includes(`"PropertyName":"${part}"`), part);
  const read = plan([{ do: "news", save_as: "news" }, { do: "choose", question: "Which one?", value: "{news}", save_as: "pick" }, { do: "open_link", url: "{pick}" }], { name: "Read the News", description: "Lets you pick a headline and opens it." });
  assert.deepEqual(ids(read), ["rss", "choosefromlist", "openurl"]);
  const link = plan([{ do: "news", save_as: "news" }, { do: "pick_item", value: "{news}", save_as: "first" }, { do: "open_link", url: "{first.link}" }], { name: "Top Story", description: "Opens the top story of the day." });
  assert.match(JSON.stringify(params(link, "openurl")), /"PropertyName":"URL"/);
});

test("a news feed is not data: it becomes the news step, whatever its parts were called", () => {
  // As two free models planned it: get_data on a feed with value "items.title", and {feed.rss.channel.item.0.title}.
  const read = (steps: unknown[]) => plan(steps, { name: "News Reader", description: "Reads you the top news headlines." });
  const wrote = read([{ do: "get_data", url: "https://rss.nytimes.com/services/xml/rss/nyt/HomePage.xml", value: "items.title", save_as: "headlines" }, { do: "speak", text: "Top news: {headlines}" }]);
  assert.deepEqual(kinds(wrote), ["news", "speak"]);
  assert.equal(wrote.steps[0]!.url, "https://rss.nytimes.com/services/xml/rss/nyt/HomePage.xml");
  assert.match(wrote.changes.join(), /news feed/);
  const first = read([{ do: "get_data", url: "https://feeds.bbci.co.uk/news/rss.xml", save_as: "feed" }, { do: "speak", text: "{feed.rss.channel.item.0.title}. {feed.rss.channel.item.1.title}" }]);
  assert.deepEqual(kinds(first), ["news", "pick_item", "pick_item", "speak"]);
  assert.deepEqual(first.steps.slice(1, 3).map((s) => s.at), ["first", "2"]);
  assert.match(JSON.stringify(params(first, "speaktext")), /"PropertyName":"Title".*"PropertyName":"Title"/);
  const page = read([{ do: "page_text", url: "https://feeds.npr.org/1001/rss.xml", save_as: "page" }, { do: "speak", text: "{page}" }]);
  assert.deepEqual(kinds(page), ["news", "speak"]);
  const loop = read([{ do: "get_data", url: "https://hnrss.org/frontpage.rss", value: "channel.item", save_as: "items" }, { do: "for_each", value: "{items}" }, { do: "speak", text: "{item.title}: {item.description}" }, { do: "end" }]);
  assert.deepEqual(kinds(loop), ["news", "for_each", "speak", "end"]);
  assert.match(JSON.stringify(params(loop, "speaktext")), /"PropertyName":"Body"/);
  // A service that turns a feed into JSON stays data.
  assert.deepEqual(kinds(read([{ do: "get_data", url: "https://api.rss2json.com/v1/api.json?rss_url=https://hnrss.org/frontpage", value: "items.1.title", save_as: "top" }, { do: "speak", text: "News: {top}" }])).slice(0, 1), ["get_data"]);
});

test("who counts one entry from 0 counts all of them from 0", () => {
  // {data.results.0.name} and {data.results.1.name} gave the first result twice, because the second path holds no 0.
  const p = plan([{ do: "get_data", url: "https://example.com/a.json", save_as: "data" }, { do: "show", text: "{data.results.0.name}, {data.results.1.name}, {data.results.2.name}" }]);
  const keys = [...JSON.stringify(params(p, "showresult")).matchAll(/"DictionaryKey":"([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(keys, ["results.1.name", "results.2.name", "results.3.name"]);
  // Apple's own way of counting stays: nothing here begins with 0.
  const apple = plan([{ do: "get_data", url: "https://example.com/a.json", save_as: "data" }, { do: "show", text: "{data.results.1.name}, {data.results.2.name}" }]);
  assert.deepEqual([...JSON.stringify(params(apple, "showresult")).matchAll(/"DictionaryKey":"([^"]+)"/g)].map((m) => m[1]), ["results.1.name", "results.2.name"]);
  // Two loads of one address are counted alike too.
  const two = plan([0, 1].map((i) => ({ do: "get_data", url: "https://example.com/a.json", value: `results.${i}.name`, save_as: `name${i}` })).concat([{ do: "show", text: "{name0}, {name1}" }] as never[]));
  assert.deepEqual([params(two, "getvalueforkey").WFDictionaryKey, params(two, "getvalueforkey", 1).WFDictionaryKey], ["results.1.name", "results.2.name"]);
});

test("a news feed is tried before the shortcut is made, and data that is a feed is sent to the news step", async () => {
  const FEED = '<?xml version="1.0"?><rss version="2.0"><channel><title>x</title><item><title>One</title></item></channel></rss>';
  const asked: string[] = [];
  const tried = (steps: unknown[], answer: () => Response) => tryAddresses(plan(steps).steps, { fetch: (async (url: string) => { asked.push(String(url)); return answer(); }) as typeof fetch, signal: new AbortController().signal, now: Date.UTC(2026, 11, 24) });
  const own = (url?: string, text?: string) => [{ do: "news", ...(url ? { url } : {}), ...(text ? { text } : {}), save_as: "news" }, { do: "show", text: "{news}" }];
  const feed = () => new Response(FEED, { headers: { "content-type": "application/rss+xml" } });
  assert.deepEqual(await tried(own("https://example.com/rss"), feed), { problems: [], untried: [], outside: false });
  const gone = await tried(own("https://example.com/rss"), () => new Response("no", { status: 404 }));
  assert.match(gone.problems.join(), /example\.com\/rss is no news feed.*leave url out/i);
  assert.match((await tried(own("https://example.com/news"), () => new Response("<html><body>News</body></html>"))).problems.join(), /is no news feed/);
  assert.match((await tried(own("https://example.com/rss"), () => new Response("", { status: 503 }))).untried.join(), /503/);
  // A topic is searched with its real words; one that is typed on the phone with a guess.
  asked.length = 0;
  await tried(own(undefined, "electric cars"), feed);
  await tried([{ do: "ask", question: "About what?", save_as: "topic" }, ...own(undefined, "{topic}")], feed);
  assert.deepEqual(asked, ["https://news.google.com/rss/search?q=electric%20cars", "https://news.google.com/rss/search?q=hello"]);
  // The headlines it takes by itself are known to be there: nothing is asked.
  asked.length = 0;
  await tried(own(), feed);
  assert.deepEqual(asked, []);
  // A feed under an address that does not say so.
  const data = await tried([{ do: "get_data", url: "https://hnrss.org/frontpage", save_as: "top" }, { do: "show", text: "{top.1.title}" }], feed);
  assert.match(data.problems.join(), /is a news feed.*\{"do":"news","url":"https:\/\/hnrss\.org\/frontpage"/);
});

test("a random password comes from the phone's own chance, not from a language model", () => {
  const p = plan([{ do: "password", amount: 16, save_as: "secret" }, { do: "copy", value: "{secret}" }, { do: "notify", text: "Copied a new password" }], { name: "New Password", description: "Makes a strong random password and copies it." });
  assert.deepEqual(ids(p), ["gettext", "text.split", "repeat.count", "getitemfromlist", "repeat.count", "text.combine", "number.random", "list", "getitemfromlist", "gettext", "setclipboard", "notification"]);
  assert.equal(params(p, "repeat.count").WFRepeatCount, 14, "a digit and a sign come on top");
  const letters = params(p, "gettext").WFTextActionText as string;
  assert.match(letters, /^[A-Za-z2-9]+$/);
  assert.doesNotMatch(letters, /[lIO01]/, "nothing that looks like something else");
  assert.equal(params(p, "text.split").WFTextSeparator, "Every Character");
  assert.match(JSON.stringify(params(p, "text.combine").text), /"OutputName":"Repeat Results"/);
  assert.equal(params(p, "text.combine").WFTextSeparator, "Custom");
  assert.equal("WFTextCustomSeparator" in params(p, "text.combine"), false, "nothing between the letters");
  assert.deepEqual(p.limits, []);
  assert.match(describePrompt(p), /random password of 16 letters, digits and signs/);
  // As a free model planned it: Apple Intelligence was told to make one up.
  for (const text of ["Generate a strong random password with 20 characters", "Create a secure password of 20 characters using letters, numbers and symbols. Only answer with it."]) {
    const wrote = plan([{ do: "ai", text, save_as: "pw" }, { do: "copy", value: "{pw}" }], { name: "New Password", description: "Makes a strong random password and copies it." });
    assert.deepEqual([wrote.steps[0]!.do, wrote.steps[0]!.amount, wrote.limits], ["password", "20", []]);
  }
  assert.equal(plan([{ do: "generate_password", length: "12", save_as: "pw" }, { do: "copy", value: "{pw}" }]).steps[0]!.amount, "12");
  assert.equal(plan([{ do: "password", save_as: "pw" }, { do: "copy", value: "{pw}" }]).steps[0]!.amount, "16");
  // As long as somebody says on the phone.
  const asked = plan([{ do: "ask", question: "How long?", type: "number", value: 16, save_as: "size" }, { do: "password", amount: "{size}", save_as: "pw" }, { do: "copy", value: "{pw}" }]);
  assert.match(JSON.stringify(params(asked, "repeat.count").WFRepeatCount), /Calculation Result/);
  assert.match(problem([{ do: "password", amount: 4, save_as: "pw" }, { do: "copy", value: "{pw}" }]), /8 to 64/);
  assert.deepEqual(kinds(plan([{ do: "password", save_as: "pw" }, { do: "show", text: "Your new password: {pw}" }])), ["password", "show"]);
  // A password somebody has is still nothing for a shortcut.
  assert.match(problem([{ do: "copy", value: "password: hunter2secret" }]), /must not stand in a shortcut/);
});

test("directions open in the map app the person asked for", () => {
  const to = (steps: unknown[], description: string, name = "Drive to Work") => plan(steps, { name, description });
  const app = (p: Plan) => params(p, "getdirections").WFGetDirectionsActionApp;
  assert.equal(app(to([{ do: "directions", to: "work", app: "Google Maps" }], "Opens the way to work.")), "Google Maps");
  assert.equal(app(to([{ do: "directions", to: "work", app: "waze" }], "Opens the way to work.")), "Waze");
  // As a free model planned it: the wish and the description said Google Maps, the step did not.
  const wrote = to([{ do: "directions", to: "work" }], "Opens Google Maps with directions to work.");
  assert.equal(app(wrote), "Google Maps");
  assert.match(wrote.limits.join(), /Google Maps app/);
  assert.match(describePrompt(wrote), /directions to .+ in Google Maps\./);
  assert.equal(app(to([{ do: "directions", to: "work" }], "Starts the drive to work in Waze.")), "Waze");
  const apple = to([{ do: "directions", to: "work" }], "Opens the way to work in Maps.");
  assert.deepEqual([app(apple), apple.limits], [undefined, []]);
  // The way back to a kept place, by its coordinates, in that app too.
  const back = (words: string) => to([{ do: "load_value", title: "Parking", save_as: "car" }, { do: "directions", to: "{car}", type: "walking" }, { do: "location", save_as: "spot" }, { do: "save_value", title: "Parking", value: "{spot}" }], words, "Find My Car").steps.find((s) => s.do === "open_link")!.url;
  assert.equal(back("Leads you back to your car with Google Maps."), "https://www.google.com/maps/dir/?api=1&destination={car}&travelmode=walking");
  assert.equal(back("Leads you back to your car with Waze."), "https://waze.com/ul?ll={car}&navigate=yes");
  assert.equal(back("Leads you back to your car."), "https://maps.apple.com/directions?destination={car}&mode=walking");
});

test("a list in Reminders is read by its name, and what is done is ticked off", () => {
  const LIST = { name: "Grocery Check", description: "Shows your grocery list and ticks off what you bought." };
  const p = plan([{ do: "reminders", to: "Groceries", save_as: "todo" }, { do: "choose", question: "What did you buy?", value: "{todo}", amount: "many", save_as: "bought" }, { do: "complete_reminder", value: "{bought}" }], LIST);
  assert.deepEqual(ids(p), ["filter.reminders", "choosefromlist", "repeat.each", "setters.reminders", "repeat.each"]);
  const filter = JSON.stringify(params(p, "filter.reminders").WFContentItemFilter);
  assert.match(filter, /"Property":"List".*"Groceries"|"Groceries".*"Property":"List"/);
  assert.match(filter, /"Is Completed"/);
  const { WFInput, ...done } = params(p, "setters.reminders");
  assert.match(JSON.stringify(WFInput), /"VariableName":"Repeat Item"/);
  assert.deepEqual(done, { Mode: "Set", WFContentItemPropertyName: "Is Completed", WFReminderContentItemIsCompleted: 1 });
  assert.match(describePrompt(p), /Get the open reminders of my list "Groceries" and call them Todo\.|Get the open reminders of my list "Groceries" and call it Todo\./);
  assert.match(describePrompt(p), /Mark Bought as completed\./);
  // One at a time: inside a loop the reminder itself is set, without a loop of its own.
  const each = plan([{ do: "reminders", list: "Groceries", save_as: "todo" }, { do: "for_each", value: "{todo}" }, { do: "menu", question: "{item.title}", options: ["Bought it", "Not yet"] }, { do: "case", value: "Bought it" }, { do: "mark_as_completed", reminder: "{item}" }, { do: "case", value: "Not yet" }, { do: "end" }, { do: "end" }], LIST);
  assert.equal(ids(each).filter((id) => id === "repeat.each").length, 2);
  assert.match(JSON.stringify(params(each, "setters.reminders").WFInput), /"VariableName":"Repeat Item"/);
  // A list somebody names on the phone, and how many of it.
  const asked = plan([{ do: "ask", question: "Which list?", save_as: "which" }, { do: "reminders", to: "{which}", amount: 1, save_as: "next" }, { do: "show", text: "{next.title}" }]);
  assert.deepEqual(ids(asked), ["ask", "filter.reminders", "getitemfromlist", "showresult"]);
  assert.match(JSON.stringify(params(asked, "filter.reminders")), /"OutputName":"Which"/);
  const three = plan([{ do: "reminders", to: "Work", amount: 3, save_as: "next" }, { do: "show", text: "{next}" }]);
  assert.deepEqual([params(three, "getitemfromlist").WFItemSpecifier, params(three, "getitemfromlist").WFItemRangeEnd], ["Items in Range", "3"]);
  // Without a list nothing changes: the next ones, as before.
  assert.deepEqual(ids(plan([{ do: "reminders", amount: 3, save_as: "next" }, { do: "show", text: "{next}" }])), ["getupcomingreminders", "showresult"]);
});

test("reminders are looked for with find, a question has answers, and a choice has cases", () => {
  // The plan a free model sent four times and gave up on: find with type "reminders", {"is":"Yes"}, a choose with cases.
  const LIST = { name: "Grocery Check Off", description: "Walks through your grocery reminders one at a time and ticks off what you bought." };
  const p = plan([
    { do: "ask", question: "Which reminder list has the groceries?", type: "text", save_as: "grocerylist" },
    { do: "find", value: "grocerylist", type: "reminders", save_as: "all" },
    { do: "for_each", value: "{all}" },
    { do: "choose", question: "Did you buy {item}?", options: ["Yes", "No"], save_as: "answer" },
    { do: "if", value: "{answer}", is: "Yes" }, { do: "mark_reminder_complete", value: "{item}" }, { do: "end" }, { do: "end" },
  ], LIST);
  assert.deepEqual(p.steps[1], { do: "reminders", to: "{grocerylist}", save_as: "all" });
  assert.deepEqual(p.steps[4], { do: "if", value: "{answer}", is: "is", than: "Yes" });
  assert.deepEqual(ids(p).filter((id) => /reminders/.test(id)), ["filter.reminders", "setters.reminders"]);
  // The other things a phone has.
  assert.equal(plan([{ do: "find", value: "today", type: "events", save_as: "day" }, { do: "show", text: "{day}" }]).steps[0]!.do, "events");
  assert.deepEqual(plan([{ do: "find", value: "Groceries", type: "reminder", save_as: "list" }, { do: "show", text: "{list}" }]).steps[0], { do: "reminders", to: "Groceries", save_as: "list" });
  assert.equal(plan([{ do: "find", value: "Which friend?", type: "contacts", save_as: "who" }, { do: "message", text: "Hi", to: "{who}" }]).steps[0]!.do, "pick_contact");
  // A choice with a case for each option is a menu.
  const menu = plan([{ do: "choose", question: "What now?", options: ["Tea", "Coffee"], save_as: "drink" }, { do: "case", value: "Tea" }, { do: "timer", amount: 4 }, { do: "case", value: "Coffee" }, { do: "timer", amount: 3 }, { do: "end" }], { name: "Brew Timer", description: "Starts the right timer for tea or coffee." });
  assert.deepEqual(kinds(menu), ["menu", "case", "timer", "case", "timer", "end"]);
  // A picked answer that is used stays one.
  assert.match(problem([{ do: "if", value: "{now.hour}", is: "over" }, { do: "vibrate" }, { do: "end" }]), /than is missing/);
});

test("how long until a time of day counts to the next one to come", () => {
  const until = (step: Record<string, unknown>, text: string, more: Partial<Draft> = {}) => plan([{ do: "time_between", ...step, save_as: "left" }, { do: "show", text }], { name: "Until Six", description: "Shows how long it is until 6 PM.", ...more });
  // At 8 PM the phone would say "-120": the next 6 PM is tomorrow's.
  const p = until({ until: "18:00", unit: "minutes" }, "{left} minutes left");
  assert.deepEqual(ids(p), ["gettimebetweendates", "conditional", "math", "conditional", "number", "conditional", "showresult"]);
  assert.equal(shown(params(p, "gettimebetweendates").WFInput!), "6:00 PM");
  assert.deepEqual([params(p, "conditional").WFCondition, params(p, "conditional").WFNumberValue, params(p, "math").WFMathOperand], [0, "0", "1440"]);
  assert.equal(params(until({ until: "6pm", unit: "hours" }, "{left} hours left"), "math").WFMathOperand, "24");
  assert.match(describePrompt(p), /from now until the next 6:00 PM/);
  // Without a unit "days" would always be 0: it is written out, and tomorrow's time is taken when today's is over.
  for (const unit of [undefined, "days", "total"]) {
    const all = until({ until: "18:00", ...(unit ? { unit } : {}) }, "{left} left until 6 PM");
    assert.deepEqual(ids(all), ["gettimebetweendates", "conditional", "adjustdate", "gettimebetweendates", "conditional", "gettimebetweendates", "conditional", "showresult"], unit);
    assert.deepEqual([0, 1, 2].map((n) => params(all, "gettimebetweendates", n).WFTimeUntilUnit), ["Minutes", "Total Time", "Total Time"]);
  }
  assert.equal(until({ until: "18:00" }, "{left} hours left until 6 PM").steps[0]!.unit, "hours", "the words behind it say in what it counts");
  assert.equal(plan([{ do: "time_between", until: "18:00", save_as: "left" }, { do: "if", value: "{left}", is: "under", than: "60" }, { do: "notify", text: "Less than an hour" }, { do: "end" }]).steps[0]!.unit, "minutes");
  // A time somebody picks, and from one time to another: 23:00 to 7:00 are 8 hours.
  const asked = plan([{ do: "ask", question: "When do you get up?", type: "time", save_as: "up" }, { do: "time_between", until: "{up}", save_as: "left" }, { do: "show", text: "{left} until then" }]);
  assert.equal(ids(asked).filter((id) => id === "adjustdate").length, 1);
  const night = plan([{ do: "ask", question: "When did you go to bed?", type: "time", save_as: "bed" }, { do: "ask", question: "When did you get up?", type: "time", save_as: "up" }, { do: "time_between", value: "{bed}", until: "{up}", unit: "hours", save_as: "slept" }, { do: "show", text: "You slept {slept} hours" }]);
  assert.equal(params(night, "math").WFMathOperand, "24");
  assert.equal(shown(params(night, "gettimebetweendates").WFTimeUntilFromDate!), "[Bed]");
  // A time with its day is that one, and so is an event's.
  assert.deepEqual(ids(until({ until: "tomorrow at 9:00", unit: "hours" }, "{left} hours left")), ["gettimebetweendates", "showresult"]);
  assert.equal(ids(plan([{ do: "events", at: "any", amount: 1, save_as: "next" }, { do: "time_between", until: "{next.start}", unit: "minutes", save_as: "left" }, { do: "show", text: "{left} minutes" }])).includes("math"), false);
});

test("a language is known by any of its names", () => {
  const into = (to: string) => plan([{ do: "dictate", save_as: "words" }, { do: "translate", text: "{words}", to, save_as: "said" }, { do: "speak", text: "{said}" }], { name: "Say It", description: "Translates what you say and says it out loud." });
  const cases: [string, string, string][] = [
    ["es", "Spanish", "es_ES"], ["es-MX", "Spanish", "es_ES"], ["español", "Spanish", "es_ES"], ["Mexican Spanish", "Spanish", "es_ES"], ["Spanish (Spain)", "Spanish", "es_ES"], ["English to Spanish", "Spanish", "es_ES"],
    ["zh_CN", "Chinese", "zh_CN"], ["Chinese (Simplified)", "Chinese", "zh_CN"], ["Mandarin", "Chinese", "zh_CN"], ["Deutsch", "German", "de_DE"], ["pt-BR", "Portuguese", "pt_BR"], ["FRENCH", "French", "fr_FR"], ["日本語", "Japanese", "ja_JP"],
  ];
  for (const [to, name, code] of cases) {
    const p = into(to);
    assert.deepEqual([p.steps[1]!.to, params(p, "text.translate").WFSelectedLanguage, params(p, "speaktext").WFSpeakTextLanguage], [name, code, code.replace("_", "-")], to);
  }
  assert.equal(params(plan([{ do: "speak", text: "Shalom", to: "he-IL" }]), "speaktext").WFSpeakTextLanguage, "he-IL");
  assert.equal(params(plan([{ do: "speak", text: "Hej", to: "svenska" }]), "speaktext").WFSpeakTextLanguage, "sv-SE");
  assert.match(problem([{ do: "translate", text: "Hello", to: "Klingon", save_as: "x" }, { do: "show", text: "{x}" }]), /Apple translates into English, Spanish/);
});

test("half of it is 50 percent, as a word and as a part of one", () => {
  for (const [amount, percent] of [["0.5", 0.5], ["0.05", 0.05], ["1.0", 1], ["1", 0.01], ["max", 1], ["half", 0.5], ["mute", 0], ["30", 0.3], ["30%", 0.3]] as const) assert.equal(params(plan([{ do: "volume", amount }]), "setvolume").WFVolume, percent, amount);
  assert.equal(params(plan([{ do: "brightness", amount: "full" }]), "setbrightness").WFBrightness, 1);
});

test("rain today is the whole day's, not that of this minute", () => {
  const day = (steps: unknown[], description = "Tells you if you need an umbrella today.") => plan(steps, { name: "Umbrella Check", description });
  const ask = [{ do: "if", value: "{weather.rain_chance}", is: "over", than: "40" }, { do: "show", text: "Take an umbrella" }, { do: "else" }, { do: "show", text: "No umbrella today" }, { do: "end" }];
  for (const at of [undefined, "now"]) assert.equal(day([{ do: "weather", ...(at ? { at } : {}), save_as: "weather" }, ...ask]).steps[0]!.at, "today", at);
  // With the temperature of now beside it, each comes from its own.
  const both = day([{ do: "weather", save_as: "weather" }, { do: "show", text: "{weather.temperature}, {weather.rain_chance} rain, up to {weather.high}" }]);
  assert.deepEqual(both.steps.map((s) => [s.do, s.at, s.text]), [["weather", undefined, undefined], ["weather", "today", undefined], ["show", undefined, "{weather.temperature}, {day.rain_chance} rain, up to {weather.high}"]]);
  // Whoever asks about now means now, and a plan that says which day is left alone.
  assert.equal(day([{ do: "weather", at: "now", save_as: "weather" }, ...ask], "Tells you if it rains right now.").steps[0]!.at, "now");
  assert.equal(day([{ do: "weather", at: "tomorrow", save_as: "weather" }, ...ask], "Tells you if it rains tomorrow.").steps[0]!.at, "tomorrow");
  assert.equal(day([{ do: "weather", save_as: "weather" }, { do: "show", text: "{weather.temperature}" }], "Shows the temperature today.").steps[0]!.at, undefined);
});

test("a collage is a grid", () => {
  const mode = (step: Record<string, unknown>, description = "Puts the photos you pick into one picture.") => params(plan([{ do: "pick_photo", amount: "many", save_as: "photos" }, { do: "combine_photos", value: "{photos}", ...step, save_as: "all" }, { do: "save_photo", value: "{all}" }], { name: "One Picture", description }), "image.combine").WFImageCombineMode;
  for (const to of ["grid", "collage", "in a grid", "tiled"]) assert.equal(mode({ to }), "In a Grid", to);
  assert.equal(mode({}, "Makes a collage of the photos you pick."), "In a Grid");
  assert.equal(mode({}), "Horizontally");
  assert.equal(mode({ to: "vertical" }, "Makes a collage of the photos you pick."), "Vertically");
  assert.equal(params(plan([{ do: "pick_photo", amount: "many", save_as: "photos" }, { do: "make_collage", photos: "{photos}", save_as: "all" }, { do: "save_photo", value: "{all}" }]), "image.combine").WFImageCombineMode, "In a Grid");
});

test("what you pick is picked, what you share is taken, and nothing shared is a tap", () => {
  const steps = [{ do: "pick_photo", amount: "many", save_as: "photos" }, { do: "combine_photos", value: "{photos}", to: "grid", save_as: "all" }, { do: "save_photo", value: "{all}" }];
  const pick = plan(steps, { name: "Photo Collage", description: "Combines the photos you pick into one collage.", start: "share photo" });
  assert.deepEqual([pick.start, kinds(pick)], [{ when: "tap" }, ["pick_photo", "combine_photos", "save_photo"]]);
  // Shared ones are taken as they come, all of them.
  const share = plan(steps, { name: "Photo Collage", description: "Combines the photos you share into one collage.", start: "share photo" });
  assert.deepEqual([share.start.when, kinds(share)], ["share", ["combine_photos", "save_photo"]]);
  assert.match(readyCard(share, true), /share the photos and pick "Photo Collage"/);
  assert.match(readyCard(plan([{ do: "remove_background", value: "{input}", save_as: "cut" }, { do: "save_photo", value: "{cut}" }], { start: "share photo" }), true), /share a photo and pick/);
  // A question for the link that was just shared.
  const link = plan([{ do: "ask", question: "What is the link?", type: "link", save_as: "link" }, { do: "note", title: "Ideas", text: "{link}" }], { name: "Save to Ideas", description: "Saves the link you share to your Ideas note.", start: "share link" });
  assert.deepEqual([link.start, kinds(link), link.steps[0]!.text], [{ when: "share", what: "link" }, ["note"], "{input}"]);
  // Nothing is shared at all: a tap.
  const tap = plan([{ do: "dictate", save_as: "words" }, { do: "show", text: "{words}" }], { name: "Say and Show", description: "Shows what you say.", start: "share text" });
  assert.deepEqual(tap.start, { when: "tap" });
  assert.match(tap.changes.join(), /tap/);
  assert.match(problem([{ do: "dictate", save_as: "words" }, { do: "show", text: "{words}" }], { description: "Saves the text you share in a note.", start: "share text" }), /no step uses \{input\}/);
});

test("a value that is one thing is meant whole, whatever part of it was written", () => {
  const p = plan([{ do: "battery", save_as: "battery" }, { do: "if", value: "{battery.level}", is: "under", than: "20" }, { do: "notify", text: "Only {battery.percentage}% left" }, { do: "end" }]);
  assert.deepEqual([p.steps[1]!.value, p.steps[2]!.text], ["{battery}", "Only {battery}% left"]);
  assert.equal(plan([{ do: "choose", question: "Where to?", options: ["Home", "Work"], save_as: "place" }, { do: "show", text: "{place.value}" }]).steps[1]!.text, "{place}");
  assert.equal(plan([{ do: "ask", question: "What is it?", save_as: "idea" }, { do: "note", text: "{idea.text}" }]).steps[1]!.text, "{idea}");
  // Data has parts of its own, and a part nobody can mean is still a mistake.
  assert.equal(plan([{ do: "get_data", url: "https://api.example.com/x", save_as: "data" }, { do: "show", text: "{data.value}" }]).steps[1]!.text, "{data.value}");
  assert.match(problem([{ do: "battery", save_as: "battery" }, { do: "show", text: "{battery.color}" }]), /it is one value/);
});

test("a stand-in is no value", () => {
  assert.match(problem([{ do: "text", text: "x", save_as: "placeholder" }, { do: "show", text: "{placeholder}" }]), /stands in for something/);
});

test("the reply speaks of your wife, and of Mom", () => {
  const asks = (to: string) => plan([{ do: "message", text: "On my way", to }]).asks[0];
  assert.deepEqual(["Wife", "Boss", "my wife", "husband", "Mom", "Grandma", "Sam", "the babysitter"].map(asks), ["your wife", "your boss", "your wife", "your husband", "Mom", "Grandma", "Sam", "the babysitter"].map((who) => `pick ${who} for the message "On my way"`));
});

test("on and off are understood wherever they were written", () => {
  // A free model wrote {"type":"do_not_disturb","value":"turn on"} and was sent back twice.
  for (const field of ["value", "state", "text", "mode", "to", "type", "action", "set", "turn", "status", "enabled", "title"]) for (const [word, on] of [["on", "on"], ["turn on", "on"], ["Turned On", "on"], ["enable", "on"], [true, "on"], ["off", "off"], ["switch off", "off"], ["disabled", "off"], [false, "off"]] as const) {
    const p = plan([{ do: "do_not_disturb", [field]: word }, { do: "flashlight", [field]: word }]);
    assert.deepEqual(p.steps, [{ do: "do_not_disturb", on }, { do: "flashlight", on }], `${field}: ${word}`);
  }
  assert.deepEqual(plan([{ do: "do_not_disturb", value: "on", until: "9:00 AM" }]).steps[0], { do: "do_not_disturb", on: "on", until: "9:00 AM" });
  assert.deepEqual(plan([{ do: "do_not_disturb", value: "9:00 AM" }]).steps[0], { do: "do_not_disturb", until: "9:00 AM" }, "a time is still a time");
  assert.deepEqual(plan([{ do: "music", value: "pause" }]).steps[0], { do: "music", on: "pause" });
  assert.deepEqual(plan([{ do: "music", value: "Gym" }]).steps[0], { do: "music", title: "Gym" });
});

test("a random number called a password is a password", () => {
  // As a free model planned it: {"do":"random","value":"16","save_as":"password"}, a number from 1 to 16.
  for (const [value, amount] of [["12", "12"], ["8-20", "20"], ["100000-999999", "16"], ["letters, numbers and symbols", "16"]] as const) {
    const p = plan([{ do: "random", value, save_as: "password" }, { do: "copy", value: "{password}" }], { name: "Random Password", description: "Makes a random password and copies it." });
    assert.deepEqual(p.steps[0], { do: "password", amount, save_as: "password" }, value);
    assert.match(p.changes.join(), /password/);
  }
  // A code of digits is a number.
  for (const [save_as, description] of [["pin", "Makes a random 4 digit PIN and copies it."], ["passcode", "Makes a random 4-digit passcode and copies it."]]) assert.equal(plan([{ do: "random", value: "1000-9999", save_as }, { do: "copy", value: `{${save_as}}` }], { name: "Random Code", description: description! }).steps[0]!.do, "random");
});

test("a time that is asked for, tomorrow's weather and a dim screen", () => {
  const sleep = plan([{ do: "ask", question: "What time do you want to wake up?", save_as: "wake" }, { do: "time_between", at: "now", until: "{wake}", unit: "hours", save_as: "left" }, { do: "show", text: "{left} hours of sleep" }], { name: "Sleep Length", description: "Tells you how many hours of sleep you get." });
  assert.equal(sleep.steps[0]!.type, "time");
  for (const [description, at] of [["Tells you each evening what the weather is tomorrow.", "tomorrow"], ["Tells you what the weather is like.", undefined]] as const) {
    assert.equal(plan([{ do: "weather", save_as: "sky" }, { do: "show", text: "{sky.condition}" }], { name: "Weather Check", description }).steps[0]!.at, at, description);
  }
  assert.equal(params(plan([{ do: "brightness", value: "low" }]), "setbrightness").WFBrightness, 0.2);
});

test("it starts at the times its description names", () => {
  const water = (start: string, description: string, steps: unknown[] = [{ do: "notify", text: "Drink some water." }]) => plan(steps, { name: "Water Reminder", description, start });
  // The description is what the person reads: "from 8 AM to 10 PM" beside a start "from 08:00 to 21:00" would leave out the last one.
  const day = ["08:00", "10:00", "12:00", "14:00", "16:00", "18:00", "20:00"];
  const p = water("every 2 hours from 08:00 to 21:00", "Reminds you every 2 hours from 8 AM to 10 PM to drink water.");
  assert.deepEqual(p.start.times, [...day, "22:00"]);
  assert.match(p.changes.join(), /the times its description names/);
  assert.deepEqual(water("every 2 hours from 08:00 to 20:00", "Reminds you every 2 hours during the day to drink water.").start.times, day, "no hours named, nothing to change");
  assert.deepEqual(water("every 2 hours from 9:00 to 17:00", "Reminds you every 2 hours to drink water.").start.times, ["09:00", "11:00", "13:00", "15:00", "17:00"]);
  // One time, copied from an example.
  assert.equal(water("every day at 07:00", "Reminds you at 9:30 PM to drink water.").start.time, "21:30");
  assert.deepEqual(water("every day at 07:00", "Reminds you at 9 AM and 9 PM to drink water.").start.times, ["09:00", "21:00"]);
  assert.deepEqual(water("weekdays at 07:00", "Reminds you on weekdays at 8 AM to drink water.").start, { when: "time", time: "08:00", days: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"] });
  // A time that something else has: an alarm set in the evening, a day that ends at six.
  assert.equal(water("every day at 22:00", "Sets your alarm at 7 AM every evening.", [{ do: "alarm", at: "7:00", title: "Wake up" }]).start.time, "22:00");
  assert.equal(water("every day at 08:00", "Shows how long until 6 PM each morning.", [{ do: "time_between", at: "now", until: "6:00 PM", unit: "hours", save_as: "left" }, { do: "notify", text: "{left} hours" }]).start.time, "08:00");
  assert.equal(water("every day at 07:00", "Reminds you every morning to drink water.").start.time, "07:00");
  // Half past ten at night, written without its half of the day.
  assert.equal(water("every day at 22:30", "Reminds you at 10:30 to lock the door.").start.time, "22:30");
  assert.equal(water("every day at 07:00", "Reminds you every night at 10:30 to lock the door.").start.time, "22:30");
  assert.equal(water("every day at 07:00", "Reminds you every night at 1:30 to feed the baby.").start.time, "01:30");
  assert.equal(water("every day at 07:00", "Reminds you at 6:15 to feed the cat.").start.time, "06:15");
});

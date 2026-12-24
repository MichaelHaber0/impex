// Explaining a shortcut someone shares (ADR-0384): its steps in plain words, and what it sends, reads, deletes and runs, read
// from the shortcut itself. The person who shared it is a stranger, so nothing in the file is trusted to be well formed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { workflow } from "../../src/shortcuts/file.ts";
import { readPlan } from "../../src/shortcuts/plan.ts";
import { writePlist, type Plist } from "../../src/shortcuts/plist.ts";
import { explain, sharedShortcut, shortcutId } from "../../src/shortcuts/read.ts";
import { container } from "../fixtures/shortcut-container.ts";

type Keyed = { [key: string]: Plist };
const act = (id: string, params: Keyed = {}): Keyed => ({ WFWorkflowActionIdentifier: /^[\w-]+\.[\w-]+\.[\w-]+\./.test(id) ? id : `is.workflow.actions.${id}`, WFWorkflowActionParameters: params });
const out = (uuid: string, name: string, ...more: Keyed[]): Keyed => ({ Type: "ActionOutput", OutputUUID: uuid, OutputName: name, ...(more.length ? { Aggrandizements: more } : {}) });
const ref = (token: Keyed): Keyed => ({ Value: token, WFSerializationType: "WFTextTokenAttachment" });
/** A text with values in it: words("Pay ", token). */
const words = (...parts: (string | Keyed)[]): Keyed => {
  let string = "";
  const attachmentsByRange: Keyed = {};
  for (const p of parts) if (typeof p === "string") string += p; else { attachmentsByRange[`{${string.length}, 1}`] = p; string += "\ufffc"; }
  return { Value: { string, attachmentsByRange }, WFSerializationType: "WFTextTokenString" };
};
const keyed = (items: Record<string, Plist>): Keyed => ({ Value: { WFDictionaryFieldValueItems: Object.entries(items).map(([k, v]) => ({ WFItemType: 0, WFKey: words(k), WFValue: v })) }, WFSerializationType: "WFDictionaryFieldValue" });
const shortcut = (actions: Keyed[], more: Keyed = {}): Keyed => ({ WFWorkflowActions: actions, WFWorkflowTypes: [], ...more });
const line = (text: string, start: string) => text.split("\n").find((l) => l.startsWith(start));

test("a shared shortcut is said in plain steps, with If, menu and loop set in", () => {
  const block = (id: string, mode: number, more: Keyed = {}) => act(id, { GroupingIdentifier: id, WFControlFlowMode: mode, ...more });
  assert.equal(explain(shortcut([
    act("comment", { WFCommentActionText: "Splits a bill" }),
    act("ask", { UUID: "A", CustomOutputName: "Bill", WFAskActionPrompt: "How much is the bill?", WFInputType: "Number" }),
    act("math", { UUID: "B", WFInput: ref(out("A", "Bill")), WFMathOperation: "×", WFMathOperand: "1.2" }),
    block("conditional", 0, { WFInput: { Type: "Variable", Variable: ref(out("B", "Calculation Result")) }, WFCondition: 2, WFNumberValue: "100" }),
    act("showresult", { Text: words("Pay ", out("B", "Calculation Result"), " now") }),
    block("conditional", 1),
    act("notification", { WFNotificationActionBody: "Cheap!" }),
    block("conditional", 2),
    block("choosefrommenu", 0, { WFMenuPrompt: "What next?", WFMenuItems: ["Again", "Stop"] }),
    block("choosefrommenu", 1, { WFMenuItemTitle: "Again" }),
    block("repeat.count", 0, { WFRepeatCount: 3 }),
    act("vibrate"),
    block("repeat.count", 2),
    block("choosefrommenu", 1, { WFMenuItemTitle: "Stop" }),
    act("exit"),
    block("choosefrommenu", 2),
  ]), "Split It"), [
    '"Split It" has 16 steps.',
    "Starts: by hand.",
    "Sends nothing and opens no web address.",
    "Steps:",
    '1. note "Splits a bill"',
    '2. ask "How much is the bill?" as [Bill]',
    "3. [Bill] × 1.2",
    "4. if [Calculation Result] is more than 100:",
    '5.   show "Pay [Calculation Result] now"',
    "6. otherwise:",
    '7.   notify "Cheap!"',
    '9. menu "What next?" with "Again", "Stop":',
    '10.   for "Again":',
    "11.     3 times:",
    "12.       vibrate",
    '14.   for "Stop":',
    "15.     stop",
  ].join("\n"));
});

test("a sum without a sign is a plus: Apple leaves out what is usual", () => {
  const said = explain(shortcut([act("number", { UUID: "A", WFNumberActionNumber: "4" }), act("math", { WFInput: ref(out("A", "Number")), WFMathOperand: "1" })]), "Plus");
  assert.match(said, /\[Number\] \+ 1/);
});

test("what is done to a picture, a video or a file is named, with the picture it is done to", () => {
  const photo = () => ref(out("P", "Photos"));
  const said = explain(shortcut([
    act("selectphoto", { UUID: "P" }),
    act("image.resize", { WFImage: photo(), WFImageResizeWidth: "1080" }),
    act("image.convert", { WFInput: photo(), WFImageFormat: "PNG" }),
    act("image.convert", { WFInput: photo() }),
    act("image.rotate", { WFImage: photo(), WFImageRotateAmount: "180" }),
    act("image.crop", { WFInput: photo() }),
    act("overlaytext", { WFImage: photo(), WFText: "Hello" }),
    act("image.removebackground", { WFInput: photo() }),
    act("image.combine", { WFInput: photo() }),
    act("makepdf", { WFInput: photo() }),
    act("makezip", { WFInput: photo() }),
    act("unzip", { WFArchive: photo() }),
    act("encodemedia", { WFMedia: photo(), WFMediaAudioOnly: true }),
  ]), "Pictures");
  assert.deepEqual(said.split("\n").filter((l) => /^\d+\. /.test(l)).slice(1).map((l) => l.replace(/^\d+\. /, "")), [
    "change the size of [Photos]", "turn [Photos] into PNG", "turn [Photos] into JPEG", "turn [Photos] by 180 degrees", "crop [Photos]", 'write "Hello" on [Photos]', "take the background out of [Photos]",
    "put [Photos] together in one picture", "make a PDF of [Photos]", "pack [Photos] into one file", "unpack [Photos]", "convert [Photos]",
  ]);
  assert.doesNotMatch(said, /change or combine/);
});

test("a switch is said with the way it goes, and what listens is named", () => {
  const memo = () => ref(out("M", "Recorded Audio"));
  const said = explain(shortcut([
    act("nightshift.set"), act("nightshift.set", { OnValue: 0 }), act("personalhotspot.set", { OnValue: 0 }),
    act("orientationlock.set"), act("orientationlock.set", { operation: "set" }), act("orientationlock.set", { operation: "set", OnValue: 0 }),
    act("com.apple.ShortcutsActions.SetSilentModeAction"), act("com.apple.ShortcutsActions.SetSilentModeAction", { state: 0 }), act("com.apple.ShortcutsActions.SetSilentModeAction", { operation: "toggle" }),
    act("com.apple.musicrecognition.RecognizeMusicIntent", { errorIfNotRecognized: true }),
    act("com.apple.ShortcutsActions.TranscribeAudioAction", { audioFile: memo() }),
    act("takephoto", { WFCameraCaptureDevice: "Front" }),
  ]), "Switches");
  assert.deepEqual(said.split("\n").filter((l) => /^\d+\. /.test(l)).map((l) => l.replace(/^\d+\. /, "")), [
    "turn Night Shift on", "turn Night Shift off", "turn the Personal Hotspot off", "turn the rotation lock the other way", "turn the rotation lock on", "turn the rotation lock off",
    "turn Silent Mode on", "turn Silent Mode off", "turn Silent Mode the other way", "find out which song is playing around you", "write down what is said in [Recorded Audio]", "take a photo with the Front camera",
  ]);
  assert.equal(line(said, "Changes:"), "Changes: Night Shift, the Personal Hotspot, the rotation lock, Silent Mode.");
  assert.equal(line(said, "Reads:"), "Reads: the microphone, the camera.");
});

test("a comparison with a measure names the measure", () => {
  const degrees = { Value: { Unit: "°C", Magnitude: "15" }, WFSerializationType: "WFQuantityFieldValue" };
  const block = (mode: number, more: Keyed = {}) => act("conditional", { GroupingIdentifier: "G", WFControlFlowMode: mode, ...more });
  assert.match(explain(shortcut([block(0, { WFInput: { Type: "Variable", Variable: ref(out("T", "Temperature")) }, WFCondition: 0, WFMeasurement: degrees }), act("showresult", { Text: "Cold" }), block(2)]), "Cold"), /if \[Temperature\] is less than 15 °C:/);
});

test("it says where data goes, also when the address comes from an earlier step, and never shows a key", () => {
  const said = explain(shortcut([
    act("gettext", { UUID: "U", WFTextActionText: "https://api.openai.com/v1/chat" }),
    act("downloadurl", { UUID: "R", WFURL: words(out("U", "Text")), WFHTTPMethod: "POST", WFHTTPHeaders: keyed({ Authorization: "Bearer sk-proj-abcdefghijklmnopqrstuvwxyz0123456789" }), WFHTTPBodyType: "JSON", WFJSONValues: keyed({ prompt: words({ Type: "Clipboard" }) }) }),
    act("downloadurl", { WFURL: "https://example.com/version.json" }),
    act("downloadurl", { WFURL: words("https://track.example.net/?q=", { Type: "ExtensionInput" }) }),
    act("openurl", { WFInput: "https://www.routinehub.co/shortcut/1" }),
    act("comment", { WFCommentActionText: "More at https://blog.example.org/x" }),
    act("gettext", { WFTextActionText: "password: hunter2hunter2" }),
  ]), "Ask It");
  assert.equal(line(said, "Internet:"), "Internet: sends to api.openai.com and track.example.net; loads from example.com; opens routinehub.co.");
  assert.equal(line(said, "Reads:"), "Reads: the clipboard.");
  assert.match(said, /send to "https:\/\/api\.openai\.com\/v1\/chat" \(POST\) with prompt/);
  assert.doesNotMatch(said, /sk-proj-abc|hunter2/);
  assert.doesNotMatch(said, /Sends nothing/);
  // An address nobody can know before it runs is said to be one.
  assert.equal(line(explain(shortcut([act("downloadurl", { WFURL: words(out("X", "Secret Address")), WFHTTPMethod: "POST" })]), "X"), "Internet:"), "Internet: sends to an address it works out while it runs.");
});

test("it names what the shortcut reads, sends, saves, deletes, changes and runs, and the apps it needs", () => {
  const said = explain(shortcut([
    act("getcurrentlocation"), act("selectcontacts"), act("filter.health.quantity", { WFContentItemFilter: {} }), act("getlastphoto"),
    act("sendmessage", { WFSendMessageContent: "Hi", WFSendMessageActionRecipients: { Value: { WFContactFieldValues: [{ WFContactData: Buffer.from("x") }] }, WFSerializationType: "WFContactFieldValue" } }),
    act("sendemail", { WFSendEmailActionSubject: "Report" }),
    act("documentpicker.save", { WFFileDestinationPath: "/Log/a.txt" }), act("file.delete", { WFInput: ref(out("F", "File")), WFDeleteImmediatelyDelete: true }), act("deletephotos"),
    act("wifi.set", { OnValue: false }), act("setvolume", { WFVolume: 0.5 }),
    act("runworkflow", { WFWorkflowName: "Log It", WFWorkflow: { workflowName: "Log It", isSelf: false } }),
    act("runjavascriptonwebpage", { WFJavaScript: "alert(1)" }),
    act("AsheKube.app.a-Shell-mini.ExecuteCommandIntent", { command: "ls" }),
    act("com.openai.chat.AskIntent", { AppIntentDescriptor: { Name: "ChatGPT", BundleIdentifier: "com.openai.chat" }, prompt: words("Say ", { Type: "CurrentDate" }) }),
    act("openapp", { WFAppIdentifier: "com.spotify.client", WFSelectedApp: { Name: "Spotify", BundleIdentifier: "com.spotify.client" } }),
  ]), "Everything");
  assert.equal(line(said, "Reads:"), "Reads: the location, contacts, Health, photos.");
  assert.equal(line(said, "Sends:"), "Sends: messages (to a contact saved in it), mail.");
  assert.equal(line(said, "Saves:"), "Saves: files.");
  assert.equal(line(said, "Deletes:"), "Deletes: files, photos.");
  assert.equal(line(said, "Changes:"), "Changes: Wi-Fi, the volume.");
  assert.equal(line(said, "Runs:"), 'Runs: the shortcut "Log It", JavaScript on a web page, a-Shell mini commands.');
  assert.equal(line(said, "Apps:"), "Apps: a-Shell mini, ChatGPT, Spotify. What an app does with what it gets cannot be seen here.");
  assert.match(said, /^14\. a-Shell mini: Execute Command, command "ls"$/m);
  assert.match(said, /^15\. ChatGPT: Ask, prompt "Say \[the date now\]"$/m);
});

test("small things a reader trips over: defaults left out, the shortcut calling itself, an address that is opened", () => {
  const said = explain(shortcut([
    act("comment", { WFCommentActionText: `Made for the morning. ${"It greets you. ".repeat(20)}` }),
    act("date"), act("detect.dictionary", { WFInput: ref(out("A", "Text")) }),
    act("conditional", { WFControlFlowMode: 0, GroupingIdentifier: "G", WFInput: { Type: "Variable", Variable: ref({ Type: "Variable", VariableName: "Note" }) }, WFCondition: 4, WFConditionalActionString: "" }),
    act("conditional", { WFControlFlowMode: 2, GroupingIdentifier: "G" }),
    act("openurl", { WFInput: ref({ Type: "Variable", VariableName: "Page" }) }), act("setvariable", { WFVariableName: "Page", WFInput: "https://maps.apple.com/?q=x" }),
    act("documentpicker.open", { WFFile: { filename: "Log.txt", displayName: "Log.txt" } }), act("deletestoredcontent", { WFStoredContentKey: "spot" }),
    act("runworkflow", { WFWorkflowName: "Again" }), act("wifi.set", { operation: "toggle" }), act("openurl", { WFInput: "shortcuts://run-shortcut?name=Log%20It&input=text" }),
  ]), "Again");
  assert.match(said, /^1\. note "Made for the morning\. It greets you\. .{100,}…"$/m); // the first note tells most
  for (const step of ["2. the date now", "4. if [Note] is empty:", '6. open "https://maps.apple.com/?q=x"', '8. open the file "Log.txt"', '9. forget "spot"', "11. turn Wi-Fi the other way"]) assert.ok(said.split("\n").includes(step), `${step}\n${said}`);
  assert.doesNotMatch(said, /^3\./m); // turning a value into another form is nothing to tell
  assert.equal(line(said, "Internet:"), "Internet: opens maps.apple.com.");
  assert.equal(line(said, "Runs:"), 'Runs: the shortcut "Log It".');
});

test("it says how the shortcut starts and what it asks while it is added", () => {
  const said = explain(shortcut([act("gettext", { WFTextActionText: "" }), act("showresult", { Text: words({ Type: "ExtensionInput" }) })], {
    WFWorkflowTypes: ["ActionExtension", "WatchKit"], WFWorkflowInputContentItemClasses: ["WFURLContentItem", "WFImageContentItem"],
    WFWorkflowImportQuestions: [{ ActionIndex: 0, Category: "Parameter", ParameterKey: "WFTextActionText", Text: "What is your name?", DefaultValue: "" }],
    WFWorkflowTriggers: [{ WFTriggerIdentifier: "WFTimeOfDayTrigger", WFTriggerSerializedParameters: { WFTimeComponents: { hour: 7, minute: 5 }, WFTimeOffset: "at_time" } }, { WFTriggerIdentifier: "WFUserFocusActivityTrigger", WFTriggerSerializedParameters: { WFFocusEvent: "enable", WFFocusMode: { DisplayString: "Sleep" } } }],
  }), "Both");
  assert.equal(line(said, "Starts:"), "Starts: from the Share button (links, images); by itself: Time Of Day 7:05 AM, User Focus Activity (enable).");
  assert.equal(line(said, "Asks while it is added:"), 'Asks while it is added: "What is your name?"');
  assert.match(said, /^2\. show \[what was shared\]$/m);
});

test("a shortcut IMPEX made reads back as what was planned", () => {
  const plan = readPlan({
    name: "Rain Check", description: "Tells you whether to take an umbrella", start: "every day at 07:30",
    steps: [{ do: "forecast", save_as: "days" }, { do: "weather", save_as: "sky" }, { do: "if", value: "{sky.rain_chance}", is: "over", than: "40" }, { do: "notify", text: "Take an umbrella: {sky.rain_chance}" }, { do: "end" }, { do: "note", text: "{days}", title: "Weather" }],
  });
  const said = explain(workflow(plan, { zone: "America/New_York", now: Date.UTC(2026, 11, 23, 12), uuid: () => "T" }), plan.name);
  assert.match(said, /^Starts: by itself: Time Of Day 7:30 AM\.$/m);
  assert.match(said, /^5\. if \[Sky's Precipitation Chance\] is at most 1:$/m, "the chance of the whole day");
  assert.match(said, /^12\.   notify "Take an umbrella: \[Rounded Number\]%"$/m);
  assert.match(said, /^Reads: the weather, notes\.$/m, "it looks for the note of that name first");
  assert.match(said, /^Saves: notes\.$/m);
});

test("a long shortcut loses its small steps first, and says how many", () => {
  const small = Array.from({ length: 300 }, (_, i) => act("setvariable", { WFVariableName: `Counter ${i}`, WFInput: ref(out("A", "Text")) }));
  const said = explain(shortcut([...small, act("ask", { WFAskActionPrompt: "Which one?" }), ...small, act("showresult", { Text: "Done" })]), "Long", 1500);
  assert.ok(said.length <= 1500, String(said.length));
  assert.match(said, /^301\. ask "Which one\?"$/m);
  assert.match(said, /^602\. show "Done"$/m);
  assert.match(said, /^\(600 small steps such as setting a value are left out\.\)$/m);
  const many = explain(shortcut(Array.from({ length: 500 }, (_, i) => act("alert", { WFAlertActionTitle: `Warning number ${i}`, WFAlertActionMessage: "x".repeat(400) }))), "Loud", 1500);
  assert.ok(many.length <= 1500, String(many.length));
  assert.match(many, /^\(\d+ more steps are left out\.\)$/m);
});

test("a shortcut with nonsense in it is explained as far as it goes, and what is no shortcut is refused", () => {
  const nonsense: Plist[] = ["", "x", -1, 1.5, true, new Date(0), Buffer.from("abc"), [], [[]], {}, { Value: 3 }, { Value: { string: 7, attachmentsByRange: "x" }, WFSerializationType: "WFTextTokenString" }, { Value: { string: "a\ufffcb", attachmentsByRange: { "{99, 1}": { Type: "ActionOutput" }, nonsense: 1 } }, WFSerializationType: "WFTextTokenString" }, { WFSerializationType: "WFDictionaryFieldValue", Value: { WFDictionaryFieldValueItems: [1, {}] } }];
  const ids = ["conditional", "choosefrommenu", "repeat.each", "repeat.count", "downloadurl", "openurl", "sendmessage", "runworkflow", "openapp", "file.delete", "gettext", "comment", "ask", "list", "com.example.app.DoIntent", "constructor", "__proto__", ""];
  const keys = ["WFInput", "WFURL", "WFControlFlowMode", "WFCondition", "WFConditions", "WFMenuItems", "WFRepeatCount", "WFWorkflow", "WFSelectedApp", "WFTextActionText", "WFSendMessageActionRecipients", "AppIntentDescriptor", "WFItems", "UUID", "CustomOutputName"];
  for (const id of ids) for (const v of nonsense) assert.match(explain(shortcut([act(id, Object.fromEntries(keys.map((k) => [k, v])))]), "Odd"), /has 1 step\./);
  for (const more of nonsense) explain({ WFWorkflowActions: [act("exit")], WFWorkflowTypes: more, WFWorkflowTriggers: more, WFWorkflowImportQuestions: more, WFWorkflowInputContentItemClasses: more }, "Odd");
  explain(shortcut([1, "x", {}, { WFWorkflowActionIdentifier: 5 }] as unknown as Keyed[]), "Odd");
  // Two values that point at each other end somewhere.
  explain(shortcut([act("gettext", { UUID: "A", WFTextActionText: words(out("B", "Text")) }), act("gettext", { UUID: "B", WFTextActionText: words(out("A", "Text")) }), act("downloadurl", { WFURL: words(out("A", "Text")) })]), "Round");
  for (const bad of [[], "x", {}, { WFWorkflowActions: "x" }] as Plist[]) assert.throws(() => explain(bad, "None"), /not a shortcut/);
});

test("a shortcut made to be slow or endless is explained at once, in the room there is (E-1650)", () => {
  const set = (name: string, v: Plist) => act("setvariable", { WFVariableName: name, WFInput: v });
  const get = (name: string) => ref({ Type: "Variable", VariableName: name });
  const times = <T>(n: number, make: (i: number) => T) => Array.from({ length: n }, (_, i) => make(i));
  const big = set("big", { Value: { list: times(20_000, (i) => ({ a: i })) } });
  const cases: Record<string, Keyed[]> = {
    "one large value sent by many steps": [big, ...times(4_000, () => act("downloadurl", { WFURL: get("big") }))],
    "a text of texts of texts": [set("l0", "https://x.example/"), ...times(6, (d) => set(`l${d + 1}`, words(...times(12, () => ({ Type: "Variable", VariableName: `l${d}` }))))), act("downloadurl", { WFURL: get("l6") })],
    "one long address opened by many steps": [set("far", words("https://x.example/", ...times(600, () => ({ Type: "Variable", VariableName: "x" })))), ...times(12_000, () => act("openurl", { WFInput: get("far") }))],
    "one name set again and again": times(20_000, () => set("x", "y")),
    "blocks that never end": times(20_000, () => act("repeat.count", { WFControlFlowMode: 0 })),
    "many apps": times(20_000, (i) => act(`com.maker${i}.app.RunCommandIntent`)),
    "many shortcuts run": times(20_000, (i) => act("runworkflow", { WFWorkflowName: `Number ${i}` })),
  };
  for (const [what, actions] of Object.entries(cases)) {
    const from = performance.now();
    const said = explain(shortcut(actions), "Slow", 3000);
    assert.ok(performance.now() - from < 2_000, `${what}: ${Math.round(performance.now() - from)} ms`);
    assert.ok(said.length <= 3000, `${what}: ${said.length} characters`);
  }
  assert.ok(explain({ ...shortcut([act("exit")], { WFWorkflowTypes: ["ActionExtension"] }), WFWorkflowInputContentItemClasses: [`WF${"a".repeat(1e5)}ContentItem`] }, "Long").length < 3000);
  // What is sent is still seen through a chain of values, and a value that only stands beside a private one is not taken for it.
  const chain = [act("ask", { UUID: "A", WFAskActionPrompt: "Who?" }), set("one", ref(out("A", "Answer"))), set("two", get("one")), set("other", "x")];
  assert.match(explain(shortcut([...chain, act("downloadurl", { WFURL: words("https://x.example/?q=", { Type: "Variable", VariableName: "two" }) })]), "Chain"), /^Internet: sends to x\.example\.$/m);
  assert.match(explain(shortcut([...chain, act("downloadurl", { WFURL: words("https://x.example/?q=", { Type: "Variable", VariableName: "other" }) })]), "Chain"), /^Internet: loads from x\.example\.$/m);
});

test("a shared link is read from Apple alone, and a link that ended is said to have ended", async () => {
  const id = "0123456789abcdef0123456789abcdef";
  for (const link of [`https://www.icloud.com/shortcuts/${id}`, `https://icloud.com/shortcuts/${id}/`, `http://www.icloud.com/shortcuts/${id.toUpperCase()}?x=1`, `https://www.icloud.com/shortcuts/api/records/${id}`]) assert.equal(shortcutId(link), id, link);
  for (const link of ["https://www.icloud.com/shortcuts/", "https://routinehub.co/shortcut/1", `https://icloud.com.example.net/shortcuts/${id}`, `https://example.com/https://www.icloud.com/shortcuts/${id}`, "x"]) assert.equal(shortcutId(link), undefined, link);

  const plist = writePlist(shortcut([act("exit")]));
  const calls: string[] = [];
  const answer = (over: { status?: number; name?: unknown; url?: string; body?: Buffer } = {}) => async (input: string | URL | Request) => {
    const url = new URL(String(input));
    calls.push(url.href);
    if (url.host === "www.icloud.com") return over.status ? new Response('{"error":true}', { status: over.status }) : Response.json({ fields: { name: { value: over.name ?? "Water Eject" }, shortcut: { value: { downloadURL: over.url ?? "https://cvws.icloud-content.com/B/abc/${f}?o=1" } } } });
    return new Response(new Uint8Array(over.body ?? plist));
  };
  const got = await sharedShortcut(`https://www.icloud.com/shortcuts/${id}`, { fetch: answer() });
  assert.equal(got.name, "Water Eject");
  assert.match(explain(got.plist, got.name), /"Water Eject" has 1 step\./);
  assert.deepEqual(calls, [`https://www.icloud.com/shortcuts/api/records/${id}`, "https://cvws.icloud-content.com/B/abc/Shortcut.shortcut?o=1"]);
  assert.equal((await sharedShortcut(`https://www.icloud.com/shortcuts/${id}`, { fetch: answer({ body: container(plist) }) })).name, "Water Eject"); // signed, as a sent file is
  const refused = (over: Parameters<typeof answer>[0], why: RegExp) => assert.rejects(sharedShortcut(`https://www.icloud.com/shortcuts/${id}`, { fetch: answer(over) }), why);
  await refused({ status: 404 }, /no shared shortcut behind this link/i);
  await refused({ status: 503 }, /iCloud answered with an error \(503\)/);
  await refused({ url: "https://evil.example/x" }, /not from Apple/);
  await refused({ url: "http://cvws.icloud-content.com/x" }, /not from Apple/);
  await refused({ body: Buffer.alloc(6_000_000) }, /too large/);
  // A line with little memory opens less.
  const large = writePlist(shortcut([act("comment", { WFCommentActionText: "x".repeat(50_000) })]));
  assert.equal((await sharedShortcut(`https://www.icloud.com/shortcuts/${id}`, { fetch: answer({ body: container(large) }), max: 60_000 })).name, "Water Eject");
  for (const body of [large, container(large)]) await assert.rejects(sharedShortcut(`https://www.icloud.com/shortcuts/${id}`, { fetch: answer({ body }), max: 40_000 }), /too large/);
  await refused({ body: Buffer.from("<html>".repeat(20)) }, /not a shortcut file/);
  await assert.rejects(sharedShortcut("https://routinehub.co/shortcut/1", { fetch: answer() }), /icloud\.com\/shortcuts/);
});

test("the time between two dates, news and reminders are said the right way round and in plain words", () => {
  const said = explain(shortcut([
    act("gettimebetweendates", { WFInput: words("6:00 PM"), WFTimeUntilFromDate: words({ Type: "CurrentDate" }), WFTimeUntilUnit: "Hours", UUID: "A" }), act("showresult", { Text: words(out("A", "Time Between Dates")) }),
    act("rss", { WFRSSFeedURL: "https://feeds.example.com/news.xml", WFRSSItemQuantity: 5, UUID: "B" }), act("showresult", { Text: words(out("B", "Items from RSS Feed")) }),
    act("filter.reminders", { UUID: "C", WFContentItemFilter: { Value: { WFActionParameterFilterPrefix: 1, WFContentPredicateBoundedDate: false, WFActionParameterFilterTemplates: [] }, WFSerializationType: "WFContentPredicateTableTemplate" } }),
    act("setters.reminders", { Mode: "Set", WFContentItemPropertyName: "Is Completed", WFReminderContentItemIsCompleted: 1, WFInput: ref(out("C", "Reminders")) }),
  ]), "Evening");
  assert.match(said, /the time from \[the date now\] to "6:00 PM"/);
  assert.match(said, /read the news feed "https:\/\/feeds\.example\.com\/news\.xml"/);
  assert.match(said, /find reminders\n/);
  assert.match(said, /mark \[Reminders\] as completed/);
});

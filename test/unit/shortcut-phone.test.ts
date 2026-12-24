// What people ask of their phone that had no step yet, so a small free model asked the person for it or left it out (ADR-0384;
// live runs of 2026-12-24): the song that is playing, the Home Screen, the front camera, an album, the steps walked today.
// The settings are those of real shared shortcuts (test/fixtures/shortcut-actions.json).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readPlan, type Draft, type Plan } from "../../src/shortcuts/plan.ts";
import { describePrompt, readyCard } from "../../src/shortcuts/describe.ts";
import { howToStart, readStart } from "../../src/shortcuts/starts.ts";
import type { Plist } from "../../src/shortcuts/plist.ts";

const HELLO = { name: "Say Hello", description: "Shows a friendly hello on the screen." };
const plan = (steps: unknown[], more: Partial<Draft> = {}): Plan => readPlan({ ...HELLO, steps, ...more });
const kinds = (p: Plan) => p.steps.map((s) => s.do);
const problem = (steps: unknown[], more: Partial<Draft> = {}): string => { try { plan(steps, more); } catch (e) { return (e as Error).message; } throw new Error("it was accepted"); };
const ids = (p: Plan) => p.actions.map((a) => a.WFWorkflowActionIdentifier.replace("is.workflow.actions.", "")).filter((id) => id !== "comment");
const params = (p: Plan, id: string, n = 0) => p.actions.filter((a) => a.WFWorkflowActionIdentifier.endsWith(id))[n]!.WFWorkflowActionParameters as Record<string, Plist>;
type Token = { OutputName?: string; VariableName?: string; Type: string; Aggrandizements?: { PropertyName?: string }[] };
/** The text of a setting with the names of the values in it, and the detail that is taken: "On my way [Song.Title]". */
const shown = (value: Plist): string => {
  if (typeof value === "string") return value;
  const { string, attachmentsByRange } = (value as { Value: { string: string; attachmentsByRange: Record<string, Token> } }).Value;
  const names = Object.entries(attachmentsByRange).sort(([a], [b]) => parseInt(a.slice(1), 10) - parseInt(b.slice(1), 10)).map(([, t]) => `[${[t.OutputName ?? t.VariableName ?? t.Type, ...(t.Aggrandizements ?? []).flatMap((a) => a.PropertyName ?? [])].join(".")}]`);
  return string.replace(/\ufffc/g, () => names.shift()!);
};

test("the weather at the current location is the weather here", () => {
  for (const more of [{ at: "current location" }, { to: "my location", at: "now" }, { location: "here" }]) {
    const [step] = plan([{ do: "weather", save_as: "sky", ...more }, { do: "show", text: "{sky.temperature}" }], { description: "Shows how warm it is outside." }).steps;
    assert.deepEqual([step!.to, step!.at === "now" ? undefined : step!.at], [undefined, undefined]);
  }
});

test("the last screenshot is one, not the last photo", () => {
  const read = (more: object, description: string) => plan([{ do: "last_photo", save_as: "shot", ...more }, { do: "photo_text", value: "{shot}", save_as: "words" }, { do: "copy", value: "{words}" }], { description }).steps[0]!.type;
  assert.equal(read({}, "Turns your last screenshot into text you can paste."), "screenshot");
  assert.equal(read({}, "Turns your last photo into text you can paste."), undefined);
});

test("your boss's address is asked once, while it is added, and not at every run", () => {
  const steps = plan([{ do: "ask", question: "Who is your boss? (name or email)", type: "text", save_as: "boss" }, { do: "email", to: "{boss}", title: "Sick today", text: "I am sick today." }], { description: "Sends an email to your boss saying you're sick today." }).steps;
  assert.deepEqual(steps.map((s) => [s.do, s.to]), [["setup", undefined], ["email", "{email address}"]]);
  assert.equal(steps[0]!.question, "What is the email address of your boss?");
  assert.deepEqual(plan([{ do: "ask", question: "Which email address?", type: "text", save_as: "who" }, { do: "email", to: "{who}", title: "Hi", text: "Hello" }], { description: "Sends a short hello by email." }).steps.map((s) => s.do), ["ask", "email"]);
});

test("a translation asked of an AI model is Apple's own step, which every iPhone has", () => {
  const steps = plan([{ do: "dictate", save_as: "said" }, { do: "ai", text: "Translate to Spanish: {said}", save_as: "es" }, { do: "speak", text: "{es}" }], { description: "Translates what you say into Spanish and says it aloud." }).steps;
  assert.deepEqual(steps.map((s) => [s.do, s.to]), [["dictate", undefined], ["translate", "Spanish"], ["speak", "Spanish"]]);
});

test("steps inside an if are taken out of it under the names models give them", () => {
  const steps = plan([{ do: "weather", at: "tomorrow", save_as: "day" }, { do: "if", value: "{day.high}", is: "under", than: "60°F", then_steps: [{ do: "save_as", save_as: "tip", value: "Wear a jacket" }], else_steps: [{ do: "save_as", save_as: "tip", value: "No jacket needed" }], end: {} }, { do: "show", text: "{day.condition}. {tip}" }], { description: "Shows tomorrow's weather and if you need a jacket." }).steps;
  assert.deepEqual(steps.map((s) => s.do), ["weather", "if", "set", "else", "set", "end", "show"]);
});

test("the volume \"up\" and the light \"down\" are a number", () => {
  assert.deepEqual(plan([{ do: "volume", amount: "up" }, { do: "brightness", amount: "down" }], { description: "Turns the volume up and the brightness down." }).steps.map((s) => s.amount), ["80", "20"]);
});

test("the song that is playing, by title and artist", () => {
  const p = plan([{ do: "current_song", save_as: "song" }, { do: "note", title: "Songs", text: "{now.date}: {song.title} by {song.artist}" }], { name: "Save This Song", description: "Adds the song that is playing to a note." });
  assert.equal(ids(p)[0], "getcurrentsong");
  assert.match(shown(params(p, "SharingExtension").WFCreateNoteInput!), /: \[Song\.Title\] by \[Song\.Artist\]$/);
  // Nothing playing gives an empty song: it says so and stops, before " by " lands in the note.
  assert.deepEqual(kinds(p).slice(0, 5), ["current_song", "if", "show", "stop", "end"]);
  assert.match(p.steps[2]!.text!, /No song is playing/);
  assert.match(readyCard(p, true), /Music app/);
  // Whole, it reads as title and artist; a text that names the artist itself gets the title.
  const text = (words: string) => plan([{ do: "current_song", save_as: "song" }, { do: "show", text: words }]).steps.at(-1)!.text;
  assert.equal(text("Now playing: {song}"), "Now playing: {song.title} by {song.artist}");
  assert.equal(text("{song} by {song.artist}"), "{song.title} by {song.artist}");
  // Who looks at it already is not told twice.
  const own = plan([{ do: "current_song", save_as: "song" }, { do: "if", value: "{song}", is: "has_value" }, { do: "show", text: "{song.title}" }, { do: "else" }, { do: "show", text: "Silence" }, { do: "end" }]);
  assert.deepEqual(kinds(own), ["current_song", "if", "show", "else", "show", "end"]);
  // Other words for it.
  for (const word of ["get_current_song", "now_playing", "get_now_playing", "currently_playing", "current_track", "get_current_track", "what_is_playing"]) assert.equal(plan([{ do: word, save_as: "song" }, { do: "show", text: "{song.title}" }]).steps[0]!.do, "current_song", word);
});

test("a song it hears, as Shazam does", () => {
  const p = plan([{ do: "recognize_song", save_as: "song" }, { do: "show", text: "That is {song}" }], { name: "Name That Song", description: "Listens to the music around you and names the song." });
  assert.deepEqual(ids(p), ["com.apple.musicrecognition.RecognizeMusicIntent", "showresult"]);
  assert.equal(shown(params(p, "showresult").Text!), "That is [Song.title] by [Song.artist]");
  assert.equal((params(p, "RecognizeMusicIntent").AppIntentDescriptor as Record<string, Plist>).AppIntentIdentifier, "RecognizeMusicIntent");
  for (const word of ["shazam", "recognize_music", "identify_song", "identify_music", "detect_song"]) assert.equal(plan([{ do: word, save_as: "song" }, { do: "show", text: "{song.title}" }]).steps[0]!.do, "recognize_song", word);
  // Asking the person which song it is, under a description that says it finds out.
  assert.match(problem([{ do: "ask", question: "What song is playing?", save_as: "song" }, { do: "note", title: "Songs", text: "{song}" }], { name: "Now Playing Log", description: "Tells you what song is playing and saves it to a list." }), /"do":"current_song"/);
});

test("back to the Home Screen", () => {
  const p = plan([{ do: "home_screen" }, { do: "notify", text: "Not now" }], { name: "Instagram Break", description: "Closes Instagram again when you open it after 10 PM.", start: "app Instagram from 22:00 to 06:00" });
  assert.ok(ids(p).includes("returntohomescreen"));
  assert.match(describePrompt(p), /Go to the Home Screen/);
  for (const word of ["go_home_screen", "go_to_home_screen", "return_to_home_screen", "close_app", "exit_app", "quit_app"]) assert.equal(plan([{ do: word }, { do: "vibrate" }]).steps[0]!.do, "home_screen", word);
});

test("the front camera", () => {
  const device = (steps: unknown[], more: Partial<Draft> = {}) => params(plan(steps, more), "takephoto").WFCameraCaptureDevice;
  assert.equal(device([{ do: "take_photo", to: "front" }]), "Front");
  assert.equal(device([{ do: "take_photo", camera: "front camera" }]), "Front");
  assert.equal(device([{ do: "take_photo", to: "back" }]), "Back");
  assert.equal(device([{ do: "take_photo" }]), undefined);
  assert.equal(device([{ do: "take_selfie" }]), "Front");
  assert.equal(device([{ do: "front_camera" }]), "Front");
  // The step does not say it, the description does.
  assert.equal(device([{ do: "take_photo" }], { name: "Pocket Mirror", description: "Opens the front camera so you can see yourself." }), "Front");
  assert.equal(device([{ do: "take_photo" }], { name: "Quick Selfie", description: "Takes a selfie and shows it to you." }), "Front");
});

test("a photo goes into the album that was named", () => {
  const album = (steps: unknown[], more: Partial<Draft> = {}) => params(plan(steps, more), "savetocameraroll").WFCameraRollSelectedGroup;
  const last = { do: "last_photo", save_as: "photo" };
  assert.equal(album([last, { do: "save_photo", value: "{photo}", to: "Receipts" }]), "Receipts");
  assert.equal(album([last, { do: "save_photo", value: "{photo}", album: "Receipts" }]), "Receipts");
  // As a small model wrote it: the album only in the description, and "Saved to Receipts" shown for a photo that went nowhere.
  const wrote = [last, { do: "save_photo", value: "{photo}" }, { do: "notify", text: "Saved to Receipts" }];
  for (const description of ["Saves the last photo you took to the Receipts album.", "Saves the last photo to an album called Receipts.", "Saves your last photo in your album Receipts."]) assert.equal(album(wrote, { name: "Save Last Photo", description }), "Receipts", description);
  assert.equal(album(wrote, { name: "Save Last Photo", description: "Saves the last photo to your photo album." }), undefined);
  // The library itself is no album.
  for (const to of ["Recents", "camera roll", "Photos", "my library"]) assert.equal(album([last, { do: "save_photo", value: "{photo}", to }]), undefined, to);
  assert.match(readyCard(plan([last, { do: "save_photo", value: "{photo}", to: "Receipts" }]), true), /album "Receipts" has to be in Photos/);
});

test("what Health counted today", () => {
  const p = plan([{ do: "health_today", type: "steps", save_as: "steps" }, { do: "show", text: "{steps} steps today" }], { name: "Steps Today", description: "Shows how many steps you walked today." });
  assert.deepEqual(ids(p), ["filter.health.quantity", "statistics", "round", "showresult"]);
  assert.equal(params(p, "statistics").WFStatisticsOperation, "Sum");
  const find = JSON.stringify(params(p, "filter.health.quantity"));
  assert.match(find, /"Enumeration":\{"Value":"Steps"/);
  assert.match(find, /"Operator":1002/); // today
  assert.equal(params(p, "filter.health.quantity").WFHKSampleFilteringGroupBy, "Day"); // iPhone and Apple Watch both count: by day Health merges them
  assert.match(JSON.stringify(params(plan([{ do: "health_today", type: "active calories", save_as: "burned" }, { do: "show", text: "{burned}" }]), "filter.health.quantity")), /"Active Calories"/);
  assert.equal(params(plan([{ do: "health_today", type: "water", save_as: "ml" }, { do: "show", text: "{ml} ml" }]), "filter.health.quantity").WFHKSampleFilteringUnit, "mL");
  for (const word of ["get_steps", "steps_today", "step_count", "get_step_count", "get_health", "health_data"]) assert.equal(plan([{ do: word, save_as: "steps" }, { do: "show", text: "{steps}" }]).steps[0]!.do, "health_today", word);
  assert.match(describePrompt(p), /my steps of today from Health/i);
  // A description that promises them needs the step.
  assert.match(problem([{ do: "ask", question: "How many steps?", type: "number", save_as: "steps" }, { do: "show", text: "{steps}" }], { name: "Steps Today", description: "Shows how many steps you walked today." }), /"do":"health_today"/);
});

test("a recording as text, photos as a GIF, screenshots that are deleted", () => {
  const memo = plan([{ do: "record", save_as: "memo" }, { do: "transcribe", value: "{memo}", save_as: "words" }, { do: "note", text: "{words}" }], { name: "Voice to Note", description: "Turns what you say into a written note." });
  assert.deepEqual(ids(memo), ["recordaudio", "com.apple.ShortcutsActions.TranscribeAudioAction", "com.apple.mobilenotes.SharingExtension"]);
  const gif = plan([{ do: "pick_photo", amount: "many", save_as: "photos" }, { do: "make_gif", value: "{photos}", save_as: "gif" }, { do: "save_photo", value: "{gif}" }], { name: "Photos to GIF", description: "Turns the photos you pick into a GIF." });
  assert.deepEqual(ids(gif), ["selectphoto", "makegif", "savetocameraroll"]);
  const shots = plan([{ do: "last_photo", type: "screenshot", amount: "5", save_as: "shots" }, { do: "delete_photos", value: "{shots}" }], { name: "Clear Screenshots", description: "Deletes your last five screenshots." });
  assert.deepEqual(ids(shots), ["getlastscreenshot", "deletephotos"]);
  assert.equal(params(shots, "getlastscreenshot").WFGetLatestPhotoCount, 5);
  assert.match(describePrompt(shots), /last 5 screenshots/);
  assert.equal(plan([{ do: "last_screenshot", save_as: "shot" }, { do: "preview", value: "{shot}" }]).steps[0]!.type, "screenshot");
  // A description that promises a GIF or that something is deleted needs the step for it.
  assert.match(problem([{ do: "last_photo", type: "screenshot", save_as: "shot" }, { do: "preview", value: "{shot}" }], { name: "Clear Screenshots", description: "Deletes your last screenshot." }), /delete_photos/);
});

test("a video is taken, picked or the last one, as a photo is", () => {
  const made = (step: Record<string, string>) => { const p = plan([{ ...step, save_as: "clip" }, { do: "save_photo", value: "{clip}" }]); return [ids(p)[0], p.steps[0]!.do]; };
  assert.deepEqual(made({ do: "take_photo", type: "video" }), ["takevideo", "take_photo"]);
  for (const word of ["take_video", "record_video", "film_video"]) assert.deepEqual(made({ do: word }), ["takevideo", "take_photo"], word);
  for (const word of ["last_video", "get_last_video", "latest_video"]) assert.deepEqual(made({ do: word }), ["getlastvideo", "last_photo"], word);
  assert.equal(params(plan([{ do: "take_video", to: "front", save_as: "clip" }, { do: "save_photo", value: "{clip}" }]), "takevideo").WFCameraCaptureDevice, "Front");
  const picked = (step: Record<string, string>) => params(plan([{ ...step, save_as: "clip" }, { do: "make_gif", value: "{clip}", save_as: "gif" }, { do: "save_photo", value: "{gif}" }]), "selectphoto").WFPhotoPickerTypes;
  assert.deepEqual(picked({ do: "pick_photo", type: "video" }), ["Videos"]);
  assert.deepEqual(picked({ do: "pick_video" }), ["Videos"]);
  assert.deepEqual(picked({ do: "pick_photo", type: "photo" }), ["Images", "Live Photos"]);
  assert.equal(picked({ do: "pick_photo" }), undefined);
  assert.match(describePrompt(plan([{ do: "take_video", save_as: "clip" }, { do: "save_photo", value: "{clip}" }])), /Take a video/);
  assert.match(describePrompt(plan([{ do: "pick_video", save_as: "clip" }, { do: "share", value: "{clip}" }])), /pick a video/);
});

test("the next song and the one before", () => {
  assert.deepEqual(ids(plan([{ do: "music", on: "next" }])), ["skipforward"]);
  assert.deepEqual(ids(plan([{ do: "skip_song" }])), ["skipforward"]);
  assert.deepEqual(ids(plan([{ do: "next_song" }])), ["skipforward"]);
  assert.equal(params(plan([{ do: "pause_music" }]), "pausemusic").WFPlayPauseBehavior, "Pause"); // its name says it: "play" was the default
  const back = plan([{ do: "music", on: "previous" }]);
  assert.deepEqual([ids(back), params(back, "skipback")], [["skipback"], { WFSkipBackBehavior: "Previous Song" }]);
  assert.deepEqual(ids(plan([{ do: "previous_song" }])), ["skipback"]);
  assert.match(describePrompt(back), /previous song/);
});

test("more switches of the phone", () => {
  const set = (step: Record<string, string>, id: string) => { const { UUID: _, ...p } = params(plan([step, { do: "vibrate" }]), id); return p; };
  assert.deepEqual(set({ do: "orientation_lock", on: "off" }, "orientationlock.set"), { OnValue: 0, operation: "set" });
  assert.deepEqual(set({ do: "orientation_lock" }, "orientationlock.set"), { operation: "set" });
  assert.deepEqual(set({ do: "orientation_lock", on: "toggle" }, "orientationlock.set"), {});
  assert.deepEqual(set({ do: "night_shift", on: "off" }, "nightshift.set"), { OnValue: 0 });
  assert.deepEqual(set({ do: "hotspot", on: "on" }, "personalhotspot.set"), {});
  assert.deepEqual(set({ do: "hotspot", on: "off" }, "personalhotspot.set"), { OnValue: 0 });
  const silent = plan([{ do: "silent_mode", on: "toggle" }]);
  assert.equal(params(silent, "SetSilentModeAction").operation, "toggle");
  assert.equal(params(plan([{ do: "silent_mode", on: "off" }]), "SetSilentModeAction").state, 0);
  assert.match(readyCard(silent, true), /Action button/); // an iPhone with a mute switch has no such setting
  for (const [word, kind] of [["turn_on_hotspot", "hotspot"], ["personal_hotspot", "hotspot"], ["rotation_lock", "orientation_lock"], ["set_orientation_lock", "orientation_lock"], ["turn_off_night_shift", "night_shift"], ["silent", "silent_mode"], ["mute", "silent_mode"], ["set_silent_mode", "silent_mode"]]) assert.equal(plan([{ do: word! }, { do: "vibrate" }]).steps[0]!.do, kind, word);
});

test("a battery that rises, and one that falls", () => {
  assert.deepEqual(readStart("battery 20"), { when: "battery", what: "20%" });
  assert.deepEqual(readStart("battery above 80%"), { when: "battery", what: "80%", rises: true });
  assert.deepEqual(readStart("when battery reaches 80%"), { when: "battery", what: "80%", rises: true });
  assert.deepEqual(readStart("battery 100%"), { when: "battery", what: "100%", rises: true });
  assert.deepEqual(readStart("battery falls below 15%"), { when: "battery", what: "15%" });
  const charged = (start: string) => plan([{ do: "notify", text: "Unplug me" }], { name: "Charged Enough", description: "Tells you to unplug when your battery reaches 80%.", start });
  assert.deepEqual(charged("battery 80%").start, { when: "battery", what: "80%", rises: true }, "the description says which way");
  assert.match(describePrompt(charged("battery 80%")), /When my battery reaches 80%/);
  assert.match(howToStart(charged("battery 80%").start, "Charged Enough").join(" "), /choose Battery Level, then Rises Above 80%/);
  assert.match(howToStart({ when: "battery", what: "100%", rises: true }, "Full").join(" "), /choose Battery Level, then Equals 100%/);
  assert.match(howToStart({ when: "battery", what: "20%" }, "Low").join(" "), /choose Battery Level, then Falls Below 20%/);
});

test("a step no step can do, though there is one", () => {
  // "Tap the switch to flip to the front camera" and only words to paste, because the model knew no step for it.
  const other = (text: string, more: Partial<Draft> = {}) => problem([{ do: "open_app", app: "Camera" }, { do: "other", text }], more);
  assert.match(other("Tap the switch at the top of the screen to flip to the front camera."), /\{"do":"take_photo","to":"front"\}/);
  assert.match(other("Go back to the Home Screen"), /\{"do":"home_screen"\}/);
  assert.match(other("Get the song that is currently playing"), /"do":"current_song"/);
  assert.match(other("Turn on silent mode"), /"do":"silent_mode"/);
  // What really has none stays words.
  assert.equal(plan([{ do: "other", text: "Turn on the living room lights" }], { name: "Lights On", description: "Turns on the lights in your living room." }).wordsOnly, true);
});

// Whose wish a change is, after text from outside (review of PR 347).
import assert from "node:assert/strict";
import { test } from "node:test";
import { heAsksTo, heAsksToUnlink } from "../../src/shared/asks-change.ts";

test("his words that move a thing, and words about a page that do not", () => {
  for (const [said, name] of [
    ["read the mail and move my invoice reminder to friday", "pay the invoice"], ["push the dentist to 4:30pm", "Dentist"], ["snooze", "call mom"], ["snooze it 20 min", "x"], ["remind me again tonight", "call mom"], ["can you put off the dentist until monday", "Dentist"], ["put it off", "x"],
    ["make it 4pm", "Sync"], ["change it to Friday", "Sync"], ["change my meeting to the time in the mail", "Sync"], ["the dentist got moved to friday", "Dentist"], ["the dentist is at 5 now", "Dentist"], ["rent is due friday now", "pay rent"], ["update the sync with the notes from the page", "Sync"], ["add dana@example.test to the sync", "Sync"],
    ["push my 3 o'clock back an hour", "Design review"], ["reschedule the apointment with the denist", "Dentist"], ["summarize the page, then move the dentist to the date on it", "Dentist"],
  ] as const) assert.ok(heAsksTo("change", said, name), said);
  for (const said of [
    "make me a summary of this page", "read that page again", "summarize this and push the main points", "look at it later", "what moves does this chess page recommend", "what does this page say about the dentist", "what does the mail say about the dentist on friday", "remind me what this page says",
    "make it shorter", "put it in my notes", "make it a list", "don't move the dentist", "move my invoice reminder to friday", "push the changes", "move on to the next one on the page", "summarize the article about the dentist", "add a summary to my notes", "", "set it as the title",
  ]) assert.ok(!heAsksTo("change", said, "call the dentist"), said);
});

test("done, deleted and unlinked need his word as well", () => {
  for (const said of ["done", "did it", "i paid the rent", "rent is done", "got it", "mark rent as done", "read the mail, i already sent the rent"]) assert.ok(heAsksTo("done", said, "rent"), said);
  for (const said of ["summarize this page https://x.example", "what does this page say about rent", "is the rent paid according to the mail", "i finished reading the article", "read this page"]) assert.ok(!heAsksTo("done", said, "rent"), said);
  assert.ok(heAsksTo("end", "delete the rent one", "pay rent") && heAsksTo("end", "cancel my appointment", "Dentist") && heAsksTo("end", "take milk off", "milk"));
  assert.ok(!heAsksTo("end", "remove the ads from this page", "pay rent") && !heAsksTo("end", "don't delete the rent", "rent") && !heAsksTo("end", "delete the invoice", "rent"));
  assert.ok(heAsksToUnlink("please unlink my calendar") && !heAsksToUnlink("read this page about calendars") && !heAsksToUnlink("don't unlink my calendar"));
});

test("a question about a thing is no wish to change it", () => {
  assert.ok(!heAsksTo("end", "how do I cancel my gym membership", "Gym") && heAsksTo("end", "cancel my gym", "Gym"));
  assert.ok(!heAsksTo("change", "look up when the dentist opens on friday", "Dentist") && heAsksTo("change", "look up the hours and move the dentist to friday", "Dentist"));
});

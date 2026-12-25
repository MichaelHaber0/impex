// E-1529 (ADR-0379). Words that choose something by an exact list (which tools a request loads, whether he asked for a
// reminder, "continue", "stop") missed the same words mistyped: "remnid me to call mom tommorow at 5" loaded no reminder tool,
// and a reminder the model made anyway was refused as "he did not ask for that". Nothing here decides who gets a message, what
// is deleted or whether something was a yes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { askedSomething } from "../../src/shared/common-sense.ts";
import { readable } from "../../src/shared/typos.ts";
import { groupsFor } from "../../src/brain/intent.ts";
import { askedFor } from "../../src/brain/initiative.ts";
import { askedActionUndone, claimsAskedAction } from "../../src/brain/verifier.ts";
import { isContinuation } from "../../src/orchestrator.ts";
import { aboutMail, offerTools } from "../../src/public/tool-offer.ts";

test("mistyped topic words are read as what they were meant to be; real words and names stay what they are", () => {
  for (const [typed, read] of [
    ["remnid me to call mom tommorow", "remind me to call mom tomorrow"],
    ["add milk to my grocreies", "add milk to my groceries"],
    ["whats teh wether in tokyo", "whats teh weather in tokyo"],
    ["emial dan the invioce", "email dan the invoice"],
    ["put it on my calender for wendesday", "put it on my calendar for wednesday"],
    ["call mom tmrw", "call mom tomorrow"],
  ] as const) assert.equal(readable(typed), read);
  for (const same of ["text Emil that the contract is signed", "tell Holliday the shipping contains socks", "whether we go or not", "the massage was great", "i am mourning my tiger", "the remainder of 17 / 5", "I'm camping with Clint", "in the current batter"]) assert.equal(readable(same), same);
});

const groups = ["schedule", "lookup", "contacts", "data", "pc", "songs", "code"].map((name) => ({ name, description: "", tools: [] }));
test("the song tool is at hand for a bare line of a song and for \"continue\" after it, not for a song to play or for code (ADR-0378)", () => {
  const line = "take me out to the ball game, take me out with the crowd";
  for (const text of [line, `${line}\nA baseball classic!`, "who sings amazing grace"]) assert.ok(groupsFor(text, groups).includes("songs"), text);
  for (const text of ["play some songs", "fix the bug in songs.py that sorts the songs wrong", "remind me to call mom"]) assert.ok(!groupsFor(text, groups).includes("songs"), text);
});
test("a mistyped request loads the same tools as the right words", () => {
  for (const [typed, group] of [["remnid me to call mom", "schedule"], ["add milk to my grocreies", "schedule"], ["whats on my calender", "schedule"], ["transalte good morning to spansh", "lookup"], ["open spotfy", "pc"], ["add him to my contcats", "contacts"], ["make a spredsheet of my costs", "data"]] as const) {
    assert.ok(groupsFor(typed, groups).includes(group), `${typed} -> ${groupsFor(typed, groups)}`);
  }
  // Not more than it says: a name or another word that is only near one of ours.
  for (const none of ["tell me about Emil Zola", "whether to go or stay", "write a poem about rain"]) assert.deepEqual(groupsFor(none, groups).filter((g) => g !== "songs"), [], none); // any bare line may be out of a song
});

test("his own mistyped words still ask for the reminder, the list and the goal", () => {
  for (const said of ["remnid me to call mom", "remidn me tommorow at 5", "shedule a report for friday", "set an alram for 7", "wake me at 7 tmrw"]) assert.equal(askedFor("schedule", [said]), true, said);
  for (const said of ["milk and eggs on my grocreies", "put stamps on the shoping lsit"]) assert.equal(askedFor("list", [said]), true, said);
  assert.equal(askedFor("goal", ["do this in the backround"]), true);
  for (const said of ["whats the wether like tommorow?", "tell me about tigers", "the remainder of 17 / 5"]) assert.equal(askedFor("schedule", [said]), false, said);
});

test("a mistyped request for an action counts as one, so a made-up \"done\" is still caught", () => {
  for (const said of ["remnid me to call mom at 5", "emial dan the report", "scedule a task for 5 pm"]) assert.equal(askedActionUndone(said, []), true, said);
  assert.equal(claimsAskedAction("remnid me to call mom at 5", "Done! I set the reminder.", []), true);
  assert.equal(askedActionUndone("Emil is my cousin", []), false);
});

test("a mistyped go-ahead carries the task on", () => {
  for (const said of ["contineu", "contnue", "continue pls", "keep goign", "ok continue", "yes continue", "finsih it", "go on then"]) assert.equal(isContinuation(said), true, said);
  for (const said of ["contact", "confine", "going home", "go to google", "finish line", "ok what about rome"]) assert.equal(isContinuation(said), false, said);
});

test("public line: a mistyped request is offered the tools it is about", () => {
  const all = ["web_search", "remember", "set_reminder", "set_timezone", "iphone_do", "iphone_send_text", "iphone_setup", "schedule_job", "list_jobs", "cancel_job", "start_job", "email_list", "email_search", "email_read", "email_compose"].map((name) => ({ name, description: "", inputSchema: {} }));
  const offered = (text: string) => offerTools(all as never, text, [], 16, false).map((s) => s.name);
  assert.ok(offered("remnid me tommorow at noon").includes("set_timezone"), "his time zone is not known yet, and a reminder needs it");
  assert.ok(offered("turn on the flashligth").includes("iphone_do"));
  assert.ok(offered("reserch the best laptops").includes("start_job"));
  assert.ok(aboutMail("chek my emial"));
  assert.ok(!aboutMail("tell me about Emil Zola"));
});

test("E-1888: public line: what a long message is about is seen in a moment, whatever stands in it", () => {
  const all = ["web_search", "remember", "find_song", "iphone_do", "schedule_job", "forget_memory", "email_list", "set_timezone"].map((name) => ({ name, description: name, inputSchema: {} }));
  for (const part of ["\n", "\n\n\n\nAbc", "Abcdef ", " ", "A ", "remnid me tommorow. ", "!"]) {
    const text = `${part.repeat(Math.ceil(40_000 / part.length))} Bob Bob`, from = performance.now();
    offerTools(all, text, [text, text], 16, false);
    askedSomething(text);
    assert.ok(performance.now() - from < 600, `${JSON.stringify(part)}: ${Math.round(performance.now() - from)} ms`);
  }
  // A name keeps its letters in the middle of a sentence, not at the beginning of one or of a line.
  assert.equal(readable("ask Emial"), "ask Emial");
  for (const text of ["Emial dan", "ok.  Emial dan", "ok\n \n  Emial dan"]) assert.match(readable(text), /email dan$/, text);
});

// The control words of the chats (src/chat/orders.ts): what steers IMPEX while it works, and what is an ordinary message (E-410, E-1530).
import { test } from "node:test";
import assert from "node:assert/strict";
import { asksStatus, changesPlan, saysPause, saysResume, saysStop } from "../../src/chat/orders.ts";
import { plainOpsCommand } from "../../src/chat/plain-ops.ts";

const read = (text: string): string => [asksStatus(text) && "status", saysPause(text) && "pause", changesPlan(text) !== undefined && "change", saysStop(text) && "stop", saysResume(text) && "resume"].filter(Boolean).join("+") || "none";

test("control words, as people type them", () => {
  const as: Record<string, string[]> = {
    stop: ["stop", "Stop!", "/stop", "cancel it", "stop everything", "stpo", "canel it", "pls stop", "stop please", "stop stop", "never mind", "nevermind", "nvm", "actually never mind", "forget it", "forget about it", "no stop", "no don't", "don't do it", "dont bother", "leave it", "abort", "stop working on it", "ok cancel that", "cancel the task please"],
    pause: ["pause", "/pause", "pause it", "pause for now", "puase", "wait", "wait wait", "wait, no", "no wait", "wait a sec", "hold on", "hold on a sec", "hold up", "hang on", "Wiat"],
    status: ["status", "/status", "status update", "progress", "?", "??", "?!", "hello?", "hey?", "done?", "so?", "you there?", "u there?", "are you there", "you still there?", "are you working on it", "is it done yet?", "is it ready", "done yet?", "are you done", "any update?", "any updates yet", "any progress yet", "any luck?", "how much longer?", "how long will it take", "how's it going?", "how's the page coming along", "whats the status", "stauts", "still working?", "what's taking so long", "eta?", "how far along are you"],
    resume: ["continue", "contineu", "continue please", "ok continue", "yes continue", "you can continue now", "go on", "ok go on then", "keep goign", "carry on", "pick up where you left off", "continue where we left off", "go ahead", "/resume", "resume it"],
    change: ["change the plan", "scratch that", "forget that", "never mind that, do the other one", "change the plan: make it blue"],
  };
  for (const [want, texts] of Object.entries(as)) for (const text of texts) assert.equal(read(text), want, text);
});

test("ordinary messages stay ordinary", () => {
  for (const text of ["cancer", "what is cancer", "stop the music at 5", "cancel my dentist appointment", "wait for bob before you publish it", "make the update button green", "ok", "thanks", "yes", "hello", "hey impex", "good morning", "hold the door open sign", "continue the story with a dragon",
    "how long does it take to boil an egg", "is it raining?", "who is there", "don't call mom", "resume template", "the progress report", "is bob done?", "parse", "statue", "freezer", "spot", "quit smoking tips", "leave it to beaver", "what is the status of my order"]) assert.equal(read(text), "none", text);
});

test("a mistyped emergency stop still stops everything; lifting it takes the exact words", () => {
  for (const text of ["emergency stop", "emergancy stop", "emergency stpo", "stop evrything", "stop everything now!"]) assert.equal(plainOpsCommand(text), "/halt", text);
  for (const text of ["freezer", "al clear", "resume evrything", "emergency", "stop"]) assert.equal(plainOpsCommand(text), undefined, text);
});

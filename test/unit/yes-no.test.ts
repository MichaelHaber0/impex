// What counts as a yes to "Reply yes or no" (E-1526). A yes lets IMPEX send, pay or delete something: the list is exact.
import { test } from "node:test";
import assert from "node:assert/strict";
import { almostAnswers, answersWithMore, yesOrNo } from "../../src/shared/yes-no.ts";

test("people say yes and no in many words", () => {
  for (const yes of ["y", "Yes", "YES!!", "yesss", "yeah", "yep", "yup", "sure", "Sure, go ahead", "ok", "k", "yes please", "yes thank you", "ok cool", "go for it", "do it", "sounds good", "looks good to me", "that\u2019s fine", "thats fine",
    "\u{1F44D}", "\u{1F44D}\u{1F3FD}", "yes \u{1F60A}", "approved", "yeah man go ahead", "sure why not", "why not?", "Sure, why not? go ahead", "\u05DB\u05DF"]) assert.equal(yesOrNo(yes, "email_send"), "yes", yes);
  for (const no of ["n", "no", "No.", "nope", "nah", "no thanks", "don\u2019t", "dont send it", "please don't", "no way", "not now", "cancel it", "never mind", "forget it", "absolutely not", "hell no", "no no no", "\u{1F44E}", "\u05DC\u05D0"]) assert.equal(yesOrNo(no, "email_send"), "no", no);
});

test("anything more, anything unclear and anything mistyped is neither", () => {
  for (const other of ["yes but say 5pm", "yes and cc bob", "yes and", "no, send it to bob", "no make it 6", "send it to eve@evil.test", "ok but change the subject", "yes no", "no yes", "", "  ", "send my notes to alice", "maybe", "not sure", "wait",
    "ok?", "Sure?", "yes?", "sounds good?", "right?", "ok\uFF1F", "really? yes",
    "yse", "yed", "please", "thanks", "1", "yes if it's cheap", "no problem", "yes, to mom", "go to bed", "do it tomorrow", "fine but shorter", "what's the weather", "yesterday", "nobody", `yes ${"yes ".repeat(60)}`]) assert.equal(yesOrNo(other, "email_send"), undefined, other);
});

test("\"send it\" is a yes to a send and to nothing else", () => {
  for (const said of ["send it", "yes send it", "send the email", "go ahead and send it now please"]) {
    assert.equal(yesOrNo(said, "email_send"), "yes", said);
    assert.equal(yesOrNo(said, "gmail__sendMessage"), "yes", said);
    assert.equal(yesOrNo(said, "email_delete"), undefined, said);
    assert.equal(yesOrNo(said), undefined, said);
  }
  assert.equal(yesOrNo("yes delete it", "delete_note"), "yes");
  // "Change it" about a file IMPEX wants to write asks for another one more often than it says yes.
  for (const said of ["change it", "edit it", "update it", "edit", "update", "change that"]) for (const tool of ["write_file", "write_document", "notion__update_page", "edit_code"]) assert.equal(yesOrNo(said, tool), undefined, `${said} ${tool}`);
  assert.equal(yesOrNo("write it", "write_file"), "yes");
  // "Text it" is no yes to an email, and a bare "text" or "email" says what kind of message, not yes.
  for (const said of ["text it", "message it", "text", "email", "mail", "message", "reply", "forward it"]) for (const tool of ["email_send", "gmail__sendMessage"]) assert.equal(yesOrNo(said, tool), undefined, `${said} ${tool}`);
  for (const [said, tool] of [["email it", "email_send"], ["mail it", "gmail__sendMessage"], ["text it", "iphone_send_text"], ["yes text it", "sms_send"], ["reply", "sms_send"], ["reply to it", "email_reply"], ["forward it", "email_forward"], ["order it", "x_buy"], ["book it", "calendar_book"], ["pay", "x_pay"]] as const)
    assert.equal(yesOrNo(said, tool), said === "reply" || said === "reply to it" ? undefined : "yes", `${said} ${tool}`);
  assert.equal(yesOrNo("add it", "address_delete"), undefined);
  for (const said of ["send email", "send mail", "send message", "send reply", "send that email", "yes send this email now", "send the draft"]) for (const tool of ["email_send", "gmail__sendMessage"]) assert.equal(yesOrNo(said, tool), "yes", `${said} ${tool}`);
  assert.equal(yesOrNo("delete that note", "delete_note"), "yes");
  // "Send the text" about an email names another message than the one that was asked about, and so does "send the email" about a text.
  for (const [said, tool] of [["send text", "email_send"], ["send the text", "gmail__sendMessage"], ["send email", "iphone_send_text"], ["send the email", "sms_send"], ["send alice", "email_send"]] as const) assert.equal(yesOrNo(said, tool), undefined, `${said} ${tool}`);
  assert.equal(yesOrNo("send the text", "iphone_send_text"), "yes");
});

test("a yes or no that goes on is told apart from a message about something else, and a slip is asked about again", () => {
  for (const more of ["yes but say 5pm", "no, send it to bob", "ok but shorter", "sure, and cc dan"]) assert.equal(answersWithMore(more), true, more);
  for (const other of ["what is the weather", "yes", "no", "yesterday was fun", "okra soup recipe", "remind me at 5"]) assert.equal(answersWithMore(other), false, other);
  for (const slip of ["yse", "yed", "yws", "oky", "np", "nop\u0435"]) assert.equal(almostAnswers(slip), true, slip);
  for (const other of ["yes", "no", "maybe", "hello", "what", "yes but", "send it", "1", ""]) assert.equal(almostAnswers(other), false, other);
});

test("hostile text costs nothing", () => {
  const start = performance.now();
  for (const evil of ["yes ".repeat(29), "ok ".repeat(40), "that's ".repeat(17), "don't ".repeat(20), "y".repeat(100_000)]) for (let i = 0; i < 100; i++) { yesOrNo(evil, "email_send"); answersWithMore(evil); almostAnswers(evil); }
  assert.ok(performance.now() - start < 2_500);
});

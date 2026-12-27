import assert from "node:assert/strict";
import { test } from "node:test";
import { asksForPc, facetimeLink, forgetsPc, pcCode } from "../../src/phone/words.ts";
import { asksForCall } from "../../src/call/words.ts";

const LINK = "https://facetime.apple.com/join#v=1&p=AbCdEfGhIjKlMnOp&k=" + "a_-9".repeat(11);

test("asking for the PC on the phone is known by its words, and nothing longer is taken for it", () => {
  for (const t of ["FaceTime me", "facetime me please", "Can you FaceTime me?", "hey impex, facetime me", "show me my PC", "Show me my screen", "let me control dive", "Skydive", "open skydive", "i want to control my pc from my phone", "FaceTime me and show me my screen", "/pc", LINK, `join ${LINK}`, `facetime me ${LINK}`]) assert.equal(asksForPc(t), true, t);
  for (const t of ["FaceTime my mom at 5", "remind me to facetime Ben", "what is a pc", "show me my PC's price", "how do I facetime on android", "dive bars near me", "can you facetime?? what is that", "screen", "stop", "call me", "show me pc games under 20 dollars", "skydiving places near me", `what is this ${LINK}`, "https://facetime.apple.com.evil.example/join#v=1&p=AbCdEfGhIj&k=" + "a".repeat(44)]) assert.equal(asksForPc(t), false, t);
  assert.equal(asksForCall("facetime me") && !asksForPc("facetime me"), false);
});

test("a FaceTime link is taken only from Apple's address with its two keys", () => {
  assert.equal(facetimeLink(`here: ${LINK} ok`), LINK);
  for (const t of ["http://facetime.apple.com/join#v=1&p=AbCdEfGhIj&k=" + "a".repeat(44), "https://facetime.apple.com/join", "https://facetime.apple.com@evil.example/join#v=1&p=AbCdEfGhIj&k=" + "a".repeat(44), "https://facetime.apple.com/other#v=1&p=AbCdEfGhIj&k=" + "a".repeat(44)]) assert.equal(facetimeLink(t), undefined, t);
});

test("the code of the PC, and letting go of it", () => {
  assert.equal(pcCode("my pc 1234 5678"), "12345678");
  assert.equal(pcCode("My PC 12345678."), "12345678");
  for (const t of ["my pc 123 4567", "my pc is 1234 5678", "12345678"]) assert.equal(pcCode(t), undefined, t);
  assert.equal(forgetsPc("Disconnect my PC"), true);
  assert.equal(forgetsPc("forget my pc password"), false);
});

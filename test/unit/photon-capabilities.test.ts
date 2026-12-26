// Mocked/offline: no Photon request is made. Checks the iMessage capability registry and its fail-closed gates.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  PHOTON_CAPABILITIES, assertPhotonCapability, assertPhotonSendBody, photonCan, photonCapabilityBrief, photonRequestAllowed,
} from "../../src/photon/capabilities.ts";

const P = "https://api.photon.codes/v1/projects/pho_prj_abc";

test("nothing billable is ever usable, and nothing is marked live-verified without a live phone test", () => {
  for (const [id, row] of Object.entries(PHOTON_CAPABILITIES)) {
    if (row.billable) assert.equal(photonCan(id), false, id);
    // "verified" is reserved for the owner's live two-way test; mocked tests only reach "implemented".
    assert.notEqual(row.status, "verified", id);
  }
  for (const id of ["sms.fallback", "line.dedicated", "group.chat"]) assert.throws(() => assertPhotonCapability(id), /iMessage cannot/);
});

test("unsupported and unknown operations fail closed with a plain reason", () => {
  for (const id of ["reaction.send", "message.edit", "message.effect", "interactive.poll", "sticker.send", "made.up"]) {
    assert.equal(photonCan(id), false, id);
    assert.throws(() => assertPhotonCapability(id), /iMessage cannot/);
  }
  for (const id of ["text.send", "text.receive", "attachment.send", "voice.send", "typing.send", "text.long", "send.first", "reply.inline", "read.receive", "delivery.status"]) {
    assert.equal(photonCan(id), true, id);
  }
});

test("the transport gate allows only the messaging routes IMPEX uses", () => {
  assert.equal(photonRequestAllowed("POST", P + "/messages"), true);
  assert.equal(photonRequestAllowed("GET", P + "/messages/pho_msg_1"), true);
  assert.equal(photonRequestAllowed("POST", P + "/attachments"), true);
  assert.equal(photonRequestAllowed("GET", P + "/attachments/pho_att_1/content"), true);
  // Photon removed the per-message read and the /typing routes (404, 2026-12-09): no code may call them any more.
  assert.equal(photonRequestAllowed("POST", P + "/messages/pho_msg_1/read"), false);
  // Since 2026-12-12 a read mark is for the conversation; as a message iMessage refuses it (422 UNSUPPORTED_CONTENT, E-1304).
  assert.equal(photonRequestAllowed("POST", P + "/spaces/pho_spc_1/read?actorId=pho_usr_line"), true);
  assert.equal(photonRequestAllowed("GET", P + "/spaces/pho_spc_1/read"), false);
  assert.throws(() => assertPhotonSendBody({ spaceId: "s", senderId: "l", parentMessageId: "pho_msg_1", content: { type: "message.read" } }));
  assert.equal(photonRequestAllowed("POST", P + "/spaces/pho_spc_1/typing"), false);
  assert.doesNotThrow(() => assertPhotonSendBody({ spaceId: "s", senderId: "l", content: { type: "typing", active: true } }));
  assert.equal(photonRequestAllowed("GET", P + "/platforms/imessage/assignments"), true);
  assert.equal(photonRequestAllowed("DELETE", P + "/messages/pho_msg_1"), true);
  // Billable or account-changing routes are refused whatever code asks for them.
  for (const [method, url] of [
    ["POST", P + "/platforms/imessage/assignments"],
    ["POST", P + "/platforms/imessage/dedicated-lines"],
    ["POST", P + "/platforms/sms/numbers"],
    ["POST", "https://api.photon.codes/v1/organizations/pho_org_1/billing/plans"],
    // A message can be taken back (ADR-0383) and nothing else deleted; what was sent is never edited.
    ["DELETE", P + "/messages"],
    ["DELETE", P + "/messages/pho_msg_1/content"],
    ["DELETE", P + "/attachments/pho_att_1"],
    ["DELETE", P + "/spaces/pho_spc_1"],
    ["DELETE", P + "/platforms/imessage/assignments"],
    ["DELETE", P],
    ["PATCH", P + "/messages/pho_msg_1"],
    ["POST", P + "/api-keys"],
    ["POST", "https://evil.example/v1/projects/pho_prj_abc/messages"],
    ["POST", "not a url"],
  ]) assert.equal(photonRequestAllowed(method!, url!), false, method + " " + url);
});

test("send bodies: text, attachment, voice and inline replies pass; reactions, edits and other-platform options are refused", () => {
  const base = { spaceId: "pho_spc_1", senderId: "pho_usr_1" };
  assertPhotonSendBody({ ...base, content: { type: "text", format: "plain", text: "hi" } });
  assertPhotonSendBody({ ...base, content: { type: "attachment", attachmentId: "pho_att_1" } });
  assertPhotonSendBody({ ...base, content: { type: "voice", attachmentId: "pho_att_1" } });
  assert.throws(() => assertPhotonSendBody({ ...base, content: { type: "reaction", reaction: "love" } }), /Tapbacks/);
  assert.throws(() => assertPhotonSendBody({ ...base, content: { type: "message.update", content: {} } }), /Editing/);
  assert.throws(() => assertPhotonSendBody({ ...base, content: { type: "poll" } }), /sticker/);
  assertPhotonSendBody({ ...base, parentMessageId: "pho_msg_1", content: { type: "text", format: "plain", text: "x" } });
  assert.throws(() => assertPhotonSendBody({ ...base, parentMessageId: "pho_msg_1", email: {}, content: { type: "text", format: "plain", text: "x" } }), /SMS/, "a reply-to cannot carry other options through");
  assert.throws(() => assertPhotonSendBody({ ...base, telegram: {}, content: { type: "text", format: "plain", text: "x" } }), /SMS/);
  assert.throws(() => assertPhotonSendBody(null), /iMessage cannot/);
});

test("the model brief names what works and what does not", () => {
  const brief = photonCapabilityBrief();
  assert.match(brief, /^This chat is iMessage/);
  assert.match(brief, /Tapbacks are only on Photon Stable/);
  assert.match(brief, /never sends SMS/);
  assert.match(brief, /Without a confirmation nobody knows whether a text arrived/, "so it never claims a text was delivered, or lost (E-1305)");
  assert.ok(brief.length < 3000, "brief stays small: it goes with every iMessage task");
});

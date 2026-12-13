import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { test } from "node:test";
import { photonWebhook } from "../../src/photon/webhook.ts";

const projectId = "pho_prj_fixture";
const platform = "imessage";
// The clock is read inside each call: read once at file load, a slow run let a "301 s in the future" delivery drift under the
// 300 s tolerance and be accepted (flaky). The stale offsets also leave a 2 s margin for the floor to the whole second.
const nowSecond = () => Math.floor(Date.now() / 1000);
const key = randomBytes(32);
const verify = photonWebhook(projectId, [
  `whsec_${randomBytes(32).toString("base64")}`,
  `whsec_${key.toString("base64")}`,
]);

function fixture() {
  return {
    id: "pho_evt_fixture", type: "message.received",
    data: { projectId, object: {
      id: "pho_msg_fixture", status: "received", platform, projectId,
      sentBy: { id: "pho_usr_peer", handle: "+12025550123", kind: "human", platform, projectId },
      receivedBy: { id: "pho_usr_line", handle: "+12025550124", kind: "agent", platform, projectId },
      space: { id: "pho_spc_fixture", kind: "direct", participantIds: ["pho_usr_peer", "pho_usr_line"], platform, projectId },
      content: { type: "text", text: "hello" },
    } },
  };
}

function delivery(payload = fixture(), timestamp = nowSecond()) {
  const bytes = Buffer.from(JSON.stringify(payload, null, 2));
  const signature = createHmac("sha256", key).update(`${payload.id}.${timestamp}.`).update(bytes).digest("base64");
  const headers = { "webhook-id": payload.id, "webhook-timestamp": String(timestamp), "webhook-signature": `v2,unknown v1,${signature}` };
  return { bytes, headers };
}

test("Photon Beta verifies original delivery bytes with a rotating webhook secret", () => {
  const { bytes, headers } = delivery();
  const accepted = verify(bytes, headers);
  assert.equal(accepted.status, "message");
  if (accepted.status !== "message") return;
  assert.equal(accepted.eventId, "pho_evt_fixture");
  assert.equal(accepted.messageId, "pho_msg_fixture");
  assert.deepEqual(accepted.binding, {
    projectId, spaceId: "pho_spc_fixture", senderId: "pho_usr_peer", senderPhone: "+12025550123",
    lineId: "pho_usr_line", linePhone: "+12025550124",
  });
  assert.deepEqual(accepted.content, { type: "text", text: "hello" });
  assert.equal(verify(Buffer.from(JSON.stringify(fixture())), headers).status, "invalid");
  assert.equal(verify(bytes, { ...headers, "webhook-id": "pho_evt_other" }).status, "invalid");
  for (const offset of [-303, 303]) {
    const stale = delivery(fixture(), nowSecond() + offset);
    assert.equal(verify(stale.bytes, stale.headers).status, "invalid");
  }
});

test("Photon Beta ignores signed traffic outside the expected direct iMessage route", () => {
  const change: Array<(payload: ReturnType<typeof fixture>) => void> = [
    (p) => { p.data.projectId = "pho_prj_other"; },
    (p) => { p.data.object.platform = "sms"; },
    (p) => { p.data.object.receivedBy.platform = "sms"; },
    (p) => { p.data.object.receivedBy.projectId = "pho_prj_other"; },
    (p) => { p.data.object.space.kind = "group"; },
    (p) => { p.data.object.space.participantIds[1] = "pho_usr_other"; },
    (p) => { p.data.object.sentBy.kind = "agent"; },
    (p) => { p.data.object.sentBy.handle = "x@example.invalid"; },
    (p) => { p.data.object.content.type = "space.typing.update"; },
  ];
  for (const mutate of change) {
    const payload = fixture();
    mutate(payload);
    const { bytes, headers } = delivery(payload);
    assert.equal(verify(bytes, headers).status, "ignored");
  }
});

test("Photon Beta retains attachment and voice references without fetching media", () => {
  for (const type of ["attachment", "voice"]) {
    const payload = fixture();
    Object.assign(payload.data.object.content, { type, attachmentId: "pho_att_fixture" });
    const { bytes, headers } = delivery(payload);
    const result = verify(bytes, headers);
    assert.equal(result.status, "message");
    if (result.status === "message") assert.deepEqual(result.content, { type, attachmentId: "pho_att_fixture" });
  }
});

test("Photon Beta refuses incidents without a usable signing secret or a fresh signed request", () => {
  assert.throws(() => photonWebhook(projectId, []));
  assert.throws(() => photonWebhook(projectId, ["whsec_bad"]));
  const { bytes, headers } = delivery();
  assert.equal(verify(bytes, {}).status, "invalid");
  assert.equal(verify(bytes, { ...headers, "webhook-signature": "v1,invalid" }).status, "invalid");
  assert.equal(verify(Buffer.alloc(256 * 1024 + 1), headers).status, "invalid");
});

test("E-625: a kind of message this build does not list is reported as unsupported, with every other check still applied; signals stay ignored", () => {
  const payload = fixture();
  Object.assign(payload.data.object, { content: { type: "contact.card", name: "x" } });
  const { bytes, headers } = delivery(payload as never);
  const got = verify(bytes, headers);
  assert.equal(got.status, "message");
  if (got.status === "message") assert.deepEqual(got.content, { type: "unsupported", kind: "contact.card" });
  const wrong = fixture();
  Object.assign(wrong.data.object, { content: { type: "contact.card" } });
  wrong.data.object.space.kind = "group"; // still refused: a group is not this line's route
  const refused = delivery(wrong as never);
  assert.equal(verify(refused.bytes, refused.headers).status, "ignored");
  const reaction = fixture();
  Object.assign(reaction.data.object, { content: { type: "reaction.added" } });
  const sig = delivery(reaction as never);
  assert.equal(verify(sig.bytes, sig.headers).status, "ignored");
});

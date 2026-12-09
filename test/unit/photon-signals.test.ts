// Mocked: a stub fetch stands in for Photon. Checks the read and typing requests Photon's API takes since 2026-12-09
// (the old per-message read and /typing routes answer 404) and that a failure never reaches the task.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createPhotonSignals } from "../../src/photon/signals.ts";

function setup(status = 204) {
  const calls: { method: string; url: string; body: unknown; headers: Headers }[] = [];
  const errors: [string, unknown][] = [];
  const request = (async (resource: Request) => {
    const text = await resource.clone().text();
    calls.push({ method: resource.method, url: resource.url, body: text ? JSON.parse(text) : undefined, headers: resource.headers });
    return new Response(null, { status });
  }) as unknown as typeof fetch;
  const signals = createPhotonSignals({ projectId: "pho_prj_x", apiKey: "k", request, onError: (e, d) => errors.push([e, d]) });
  return { signals, calls, errors };
}

test("marking read is POST spaces/{id}/read with no body, the line as actor and a per-message key", async () => {
  const { signals, calls, errors } = setup();
  await signals.markRead("pho_spc_1", "pho_usr_line", "pho_msg_9");
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.method, "POST");
  assert.equal(calls[0]!.url, "https://api.photon.codes/v1/projects/pho_prj_x/spaces/pho_spc_1/read?actorId=pho_usr_line");
  assert.equal(calls[0]!.body, undefined);
  assert.equal(calls[0]!.headers.get("idempotency-key"), "read-pho_msg_9");
  assert.equal(calls[0]!.headers.get("authorization"), "Bearer k");
  assert.deepEqual(errors, []);
});

test("typing is a message POST with typing content; false stops it", async () => {
  const { signals, calls } = setup();
  await signals.typing("pho_spc_1", "pho_usr_line");
  await signals.typing("pho_spc_1", "pho_usr_line", false);
  assert.deepEqual(calls.map((c) => c.url), Array(2).fill("https://api.photon.codes/v1/projects/pho_prj_x/messages"));
  assert.deepEqual(calls.map((c) => (c.body as { content: unknown }).content), [{ type: "typing", active: true }, { type: "typing", active: false }]);
  assert.equal((calls[0]!.body as { spaceId: string }).spaceId, "pho_spc_1");
});

test("a refused or failing signal is reported, never thrown into the task", async () => {
  const { signals, errors } = setup(404);
  await signals.markRead("pho_spc_1", "pho_usr_line", "pho_msg_9");
  await signals.typing("pho_spc_1", "pho_usr_line");
  assert.deepEqual(errors, [["photon_mark_read_failed", { status: 404 }], ["photon_typing_failed", { status: 404 }]]);
});

test("a malformed space id is stopped by the transport gate, not sent", async () => {
  const { signals, calls, errors } = setup();
  await signals.markRead("pho_spc_1/../../billing", "pho_usr_line", "m");
  assert.equal(calls.length, 0);
  assert.equal(errors.length, 1);
});

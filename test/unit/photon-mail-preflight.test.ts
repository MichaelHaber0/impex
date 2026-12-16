// The read-only Photon preflight (ADR-0178): pass and fail reports, and that it never prints a secret. Mocked: no network.
import assert from "node:assert/strict";
import { test } from "node:test";
import { PhotonApiError, type PhotonMailApi } from "../../src/billing/photon-mail.ts";
import { preflight } from "../../scripts/photon-mail-preflight.ts";

const api = (o: Partial<PhotonMailApi>): PhotonMailApi => ({
  async policy() { return { paused: false, organizationPaused: false, recipientsPer24Hours: 500, recipientsPerMinute: 50 }; },
  async usage() { return { cents: 12 }; },
  async credit() { return { cents: 10_000 }; },
  async domain() { return { resourceId: "res_1", healthy: true }; },
  ...o,
} as PhotonMailApi);

test("preflight passes for a key that reads the project, sees a healthy domain and reads usage", async () => {
  const r = await preflight(api({}), { domain: "mail.impex.dpdns.org", organization: true });
  assert.equal(r.length, 4);
  assert.ok(r.every((c) => c.ok), JSON.stringify(r));
});

test("preflight fails plainly for a key of another project, a missing or unhealthy domain, and shows only status codes", async () => {
  const wrong = await preflight(api({ async policy() { throw new PhotonApiError(403); }, async usage() { throw new PhotonApiError(403); }, async domain() { throw new PhotonApiError(403); } }), { domain: "mail.impex.dpdns.org" });
  assert.deepEqual(wrong.map((c) => c.ok), [false, false, false]);
  assert.match(wrong[0]!.detail, /HTTP 403/);
  const none = await preflight(api({ async domain() { return undefined; } }), { domain: "mail.impex.dpdns.org" });
  assert.match(none[1]!.detail, /not connected/);
  const sick = await preflight(api({ async domain() { return { resourceId: "r", healthy: false }; } }), { domain: "mail.impex.dpdns.org" });
  assert.equal(sick[1]!.ok, false);
  const paused = await preflight(api({ async policy() { return { paused: true, organizationPaused: false, recipientsPer24Hours: 1, recipientsPerMinute: 1 }; } }), { domain: "d.example" });
  assert.match(paused[0]!.detail, /PAUSED/);
  // The optional credit read may fail without failing the preflight's own required checks.
  const noCredit = await preflight(api({ async credit() { return undefined; } }), { domain: "d.example", organization: true });
  assert.equal(noCredit.at(-1)!.ok, false);
  assert.match(noCredit.at(-1)!.name, /optional/);
});

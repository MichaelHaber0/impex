// P1-5: two independent outreach engines must not run at once.
// See docs/audit/2026-12-02-independent-audit.md and test/regressions/README.md.
//
// The Business OS (ADR-0091) has its own CRM, queue and suppression state, and the legacy Saunders engines
// (IMPEX_SALES / IMPEX_SALES_OPERATIONS) have their own ledger. Nothing joins them, so the only thing that stops
// the same prospect being mailed twice is a manual step in docs/business-os.md. This test pins the wiring.
import { test } from "node:test";
import assert from "node:assert/strict";
import { startAutomations } from "../../src/automations/index.ts";
import { testApp } from "../unit/helpers.ts";

const KEYS = ["IMPEX_PUBLIC_URL", "IMPEX_SALES", "IMPEX_SALES_OPERATIONS", "IMPEX_BUSINESS_OS", "IMPEX_HEALTH", "IMPEX_EMAIL_ALERTS"] as const;

function withEnv(values: Record<string, string>, fn: () => void): void {
  const saved = new Map(KEYS.map((k) => [k, process.env[k]]));
  Object.assign(process.env, values);
  try {
    fn();
  } finally {
    for (const k of KEYS) {
      const v = saved.get(k);
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

test("P1-5: the Business OS does not start while a legacy sales engine is switched on", () => {
  const t = testApp({});
  let businessOsStarts = 0;
  const realIds = t.app.businessOs.ids.bind(t.app.businessOs);
  t.app.businessOs.ids = () => {
    businessOsStarts += 1;
    return realIds();
  };
  try {
    withEnv(
      {
        IMPEX_PUBLIC_URL: "https://example.invalid",
        IMPEX_SALES: "on",
        IMPEX_BUSINESS_OS: "on",
        IMPEX_HEALTH: "off",
        IMPEX_EMAIL_ALERTS: "off",
      },
      () => startAutomations(t.app),
    );
  } finally {
    t.app.close();
  }

  // If the owner chooses the other resolution (skip the legacy engine and let the Business OS run), invert this
  // assertion and assert that startSales was not reached instead. Either way, exactly one engine may start.
  assert.equal(businessOsStarts, 0, "two outreach engines started: both can mail the same prospect from separate ledgers");
});

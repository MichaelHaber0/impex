// E-174 (2026-12-09): a mutation probe turned web_search's `untrustedOutput` off and the whole suite still passed; only
// fetch_url and screen_read had a test. Every tool that returns third-party text (CLAUDE.md "Security") is pinned here,
// so turning one off fails a test. A tool added to this list is never taken off it without an ADR.
import { test } from "node:test";
import assert from "node:assert/strict";
import { testApp } from "./helpers.ts";

const THIRD_PARTY = [
  "business_customers", "code_outline", "code_search", "define_word", "delegate", "domain_info", "fetch_url", "find_books",
  "find_connectors", "find_files", "find_free_models", "find_place", "git", "github_read", "github_search", "install_repo",
  "news", "package_info", "process_output", "process_start", "project_memory", "read_code", "read_document", "read_feed",
  "read_file", "read_skill", "recall_past", "research_papers", "run_checks", "run_command", "run_tool", "search_skills",
  "shell", "team", "transcribe_audio", "translate", "ultracode", "web_act", "web_go", "web_read", "web_search",
  "wikipedia", "workspace_read", "workspace_run",
  // E-1030 (E-175): other people's cells, file names and map or listing names
  "data_table", "list_dir", "directions", "air_quality", "market_price",
  // E-1856: a ride's link prints the name the open map gives the place (untrustedFor: the other kinds print only what was asked for)
  "one_tap_link",
];

// E-1030 (E-175): lookups decided to stay trusted, each with the reason. A tool moves out of this list into THIRD_PARTY
// the day it prints a field another person can write.
//   get_weather      numbers and a weather code; the place printed is the one Michael asked for
//   exchange_rate    numbers and currency codes he typed
//   public_holidays  dates and names from a curated calendar (Nager.Date), no free-text field
//   wayback          one archive.org address, shown to him and read with fetch_url (which taints)
const TRUSTED_BY_DESIGN = ["get_weather", "exchange_rate", "public_holidays", "wayback"];

test("E-174: every tool that returns third-party text still marks it untrusted (taints the task)", () => {
  const t = testApp({}, { IMPEX_PC_CONTROL: "on", IMPEX_SELF_IMPROVE: "on" });
  try {
    const missing = THIRD_PARTY.filter((n) => !t.app.tools.get(n));
    assert.deepEqual(missing, [], "a pinned tool is no longer in the app: rename it here, never drop it silently");
    const off = THIRD_PARTY.filter((n) => t.app.tools.get(n)!.untrustedOutput !== true);
    assert.deepEqual(off, [], "these tools return web, file, command or sub-agent text but no longer taint the task");
  } finally {
    t.app.close();
  }
});

test("E-1030: the lookups left trusted by design are still in the app and still print no free text", () => {
  const t = testApp({}, {});
  try {
    for (const n of TRUSTED_BY_DESIGN) assert.ok(t.app.tools.get(n), `${n} is no longer a tool: update TRUSTED_BY_DESIGN`);
    assert.deepEqual(TRUSTED_BY_DESIGN.filter((n) => THIRD_PARTY.includes(n)), [], "a tool is in both lists");
    const marked = TRUSTED_BY_DESIGN.filter((n) => t.app.tools.get(n)!.untrustedOutput === true);
    assert.deepEqual(marked, [], "a lookup listed as trusted now taints: move it to THIRD_PARTY with its reason, or take the mark off");
  } finally {
    t.app.close();
  }
});

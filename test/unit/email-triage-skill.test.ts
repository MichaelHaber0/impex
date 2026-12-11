// E-98: the built-in email-triage skill told the model to "Write the replies with email_draft", so "which of my emails
// need an answer today?" drafted replies nobody asked for (live 2026-12-04/05, both runs on `auto`).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FORMER_SEED_STEPS, SEED_SKILLS } from "../../src/memory/skill-library.ts";
import { createSkillStore, seedSkills } from "../../src/memory/skills.ts";

const store = () => createSkillStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "e98-")), "skills.json"));
const current = SEED_SKILLS.find((s) => s.name === "email-triage")!;

test("E-98: email-triage drafts only when Michael asked for replies", () => {
  assert.doesNotMatch(current.steps, /Write the replies with email_draft/);
  assert.match(current.steps, /email_draft only when he asked you to answer, reply to or deal with them/);
  assert.match(current.steps, /without drafting/);
  assert.match(current.steps, /Send only what he explicitly told you to send/);
});

test("E-98: an installed, unedited copy of the old steps is brought up to date; an edited one is kept", () => {
  const old = FORMER_SEED_STEPS["email-triage"]![0]!;
  const unedited = store();
  unedited.save("email-triage", current.description, old);
  seedSkills(unedited);
  assert.equal(unedited.get("email-triage")!.steps, current.steps);

  const edited = store();
  edited.save("email-triage", current.description, `${old}\n6. Always draft replies for Saunders customers.`);
  seedSkills(edited);
  assert.match(edited.get("email-triage")!.steps, /Saunders customers/, "Michael's own edit stays");

  const fresh = store();
  seedSkills(fresh);
  assert.equal(fresh.get("email-triage")!.steps, current.steps);
  seedSkills(fresh);
  assert.equal(fresh.get("email-triage")!.steps, current.steps, "seeding twice changes nothing");
});

test("every former seed text names a built-in skill and differs from its current steps", () => {
  for (const [name, olds] of Object.entries(FORMER_SEED_STEPS)) {
    const now = SEED_SKILLS.find((s) => s.name === name);
    assert.ok(now, name);
    for (const o of olds) assert.notEqual(o, now.steps, name);
  }
});

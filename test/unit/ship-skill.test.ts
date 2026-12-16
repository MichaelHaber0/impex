import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createSkillStore, seedSkills } from "../../src/memory/skills.ts";
import { SEED_SKILLS } from "../../src/memory/skill-library.ts";

const store = () => createSkillStore(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "impex-ship-")), "skills.json"));

test("a request to build a whole program and deliver it as an executable finds the ship-a-program skill (G-01, G-02, G-06)", () => {
  const s = store();
  seedSkills(s);
  const block = s.relevantBlock("Build an original game from the brief and ship it as a Windows exe on my Desktop", 3);
  assert.match(block, /ship-a-program/);
  const steps = SEED_SKILLS.find((k) => k.name === "ship-a-program")!.steps;
  for (const must of [/ACCEPTANCE\.md/, /real Desktop/, /screenshot/, /clean folder/, /tick a line only after/]) assert.match(steps, must);
});

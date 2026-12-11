// Mocked. The background words, and that the transport gate lets only the space-background PATCH through.
import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKGROUND_PRESETS, parseBackground, parseBackgroundCommand } from "../../src/photon/background.ts";
import { PHOTON_CAPABILITIES, photonRequestAllowed } from "../../src/photon/capabilities.ts";

test("silver means Apple's animated colorSilver, and every preset is reachable by name", () => {
  assert.deepEqual(parseBackground("Silver"), { type: "preset", preset: "colorSilver" });
  assert.deepEqual(parseBackground("deep sea"), { type: "preset", preset: "colorDeepSea" });
  assert.deepEqual(parseBackground("sky dusk"), { type: "preset", preset: "skyDusk" });
  for (const preset of BACKGROUND_PRESETS) assert.deepEqual(parseBackground(preset), { type: "preset", preset });
  assert.deepEqual(parseBackground("clear"), { type: "none" });
  assert.equal(parseBackground("hot pink"), undefined);
});

test("only the exact /background command is read; ordinary words never change a chat", () => {
  assert.deepEqual(parseBackgroundCommand("/background silver"), { type: "preset", preset: "colorSilver" });
  assert.deepEqual(parseBackgroundCommand("  /Background clear "), { type: "none" });
  assert.equal(parseBackgroundCommand("/background"), "help");
  assert.equal(parseBackgroundCommand("/background nonsense"), "help");
  assert.equal(parseBackgroundCommand("make the background silver"), undefined);
  assert.equal(parseBackgroundCommand("please /background silver"), undefined);
});

test("the gate allows PATCH on one space and nothing else on spaces", () => {
  const base = "https://api.photon.codes/v1/projects/pho_prj_a/spaces/pho_spc_b";
  assert.equal(photonRequestAllowed("PATCH", base + "?actorId=pho_usr_c"), true);
  for (const method of ["DELETE", "PUT", "POST"]) assert.equal(photonRequestAllowed(method, base), false);
  assert.equal(photonRequestAllowed("PATCH", "https://api.photon.codes/v1/projects/pho_prj_a/spaces"), false);
  assert.equal(photonRequestAllowed("POST", base + "/participants"), false);
  assert.equal(PHOTON_CAPABILITIES["space.background"].status, "implemented");
});

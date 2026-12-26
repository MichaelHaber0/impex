// E-2064, live 2026-12-24: a model looked for "#757575" in its own styles for four minutes. That grey is the browser's own for a hint in a field.
import { test } from "node:test";
import assert from "node:assert/strict";
import { contrastFix } from "../../src/sitebuilder/check.ts";
import { contrast } from "../../src/sitebuilder/colors.ts";

test("E-2064: the advice for low contrast names a rule and a colour that pass on that background, in light and dark", () => {
  for (const [bg, dark] of [["#f7f8fa", false], ["#121218", true], ["#4caf8a", true], ["#777777", false]] as const) {
    const fix = contrastFix({ sel: "input#name::placeholder", bg, min: 4.5 }, dark), colour = /color: (#[0-9a-f]{6})/.exec(fix)![1]!;
    assert.match(fix, /^In the site's css: (@media \(prefers-color-scheme: dark\) \{ )?input::placeholder, textarea::placeholder \{ color: #[0-9a-f]{6}; opacity: 1; \}/);
    assert.equal(fix.includes("prefers-color-scheme: dark"), dark);
    assert.ok(contrast(colour, bg) >= 4.5, `${colour} on ${bg}`);
  }
  assert.match(contrastFix({ sel: "button#add", bg: "#4caf8a", min: 4.5 }, true), /on this background #000000 passes[^]*dark/);
});

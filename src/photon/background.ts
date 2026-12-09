// Chat background (ADR-0145 addendum). Photon's API sets a space's background with PATCH /spaces/{spaceId}
// {background: {type:"preset", preset}} (spec 2026-07-01); the 24 built-in presets are Apple's own (colorSilver is the
// animated silver one). Only a preset or a clear is ever sent, never an image, a name or an avatar. Apple syncs a
// background to the other person's phone (iOS 26+), so the owner sees it too. The shared line may still refuse it
// (OPERATION_UNAVAILABLE, like the old read route): the failure is reported, never thrown into a task.
import { assertPhotonCapability } from "./capabilities.ts";

export const BACKGROUND_PRESETS = [
  "skyDusk", "skyHaze", "skySunset", "skyClear", "skySunrise", "skyDawn", "waterLight", "waterDark",
  "auroraGreen", "auroraPurple", "auroraPink", "colorMango", "colorIce", "colorPlum", "colorDeepSea", "colorGreenApple",
  "colorCherry", "colorBubblegum", "colorTangerine", "colorMagenta", "colorLime", "colorSilver", "colorCarbon", "colorStone",
] as const;
export type BackgroundPreset = typeof BACKGROUND_PRESETS[number];
export type BackgroundChoice = { type: "preset"; preset: BackgroundPreset } | { type: "none" };

const squash = (text: string) => text.toLowerCase().replace(/[^a-z]/g, "");
const byName = new Map<string, BackgroundPreset>();
for (const preset of BACKGROUND_PRESETS) {
  byName.set(squash(preset), preset);
  if (preset.startsWith("color")) byName.set(squash(preset.slice(5)), preset); // "silver" for colorSilver
}

/** "silver", "colorSilver", "deep sea", "sky dusk" -> a preset; "none", "clear", "off" -> clear; anything else undefined. */
export function parseBackground(name: string): BackgroundChoice | undefined {
  const key = squash(name);
  if (key === "none" || key === "clear" || key === "off" || key === "default") return { type: "none" };
  const preset = byName.get(key);
  return preset ? { type: "preset", preset } : undefined;
}

/** The owner's words "/background silver" (also "/background clear"). Only an exact command: ordinary text never changes a chat. */
export function parseBackgroundCommand(text: string): BackgroundChoice | "help" | undefined {
  const match = /^\/background(?:\s+(.{1,40}))?$/i.exec(text.trim());
  if (!match) return undefined;
  return match[1] ? parseBackground(match[1]) ?? "help" : "help";
}

export const BACKGROUND_HELP = "Chat backgrounds: /background silver, /background carbon, /background stone, or any of Apple's colors (mango, ice, plum, deep sea, green apple, cherry, bubblegum, tangerine, magenta, lime), sky dusk/haze/sunset/clear/sunrise/dawn, water light/dark, aurora green/purple/pink. /background clear removes it.";

/** The PATCH body; refuses anything but a built-in preset or a clear. */
export function backgroundBody(choice: BackgroundChoice): { background: BackgroundChoice } {
  assertPhotonCapability("space.background");
  if (choice.type === "preset" && !(BACKGROUND_PRESETS as readonly string[]).includes(choice.preset)) throw new Error("Unknown chat background.");
  if (choice.type !== "preset" && choice.type !== "none") throw new Error("Unknown chat background.");
  return { background: choice };
}

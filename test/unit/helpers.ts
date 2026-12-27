import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig, type Config } from "../../src/config/index.ts";
import { createApp, type App, type AppOverrides } from "../../src/app.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";

export const FAKE_GEMINI_KEY = "gemini-SECRET111";
export const FAKE_GROQ_KEY = "gsk_SECRET222";

export function testConfig(env: Record<string, string> = {}): Config {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-app-"));
  return loadConfig({ IMPEX_ACCOUNT_URL: "off", GEMINI_API_KEY: FAKE_GEMINI_KEY, GROQ_API_KEY: FAKE_GROQ_KEY, IMPEX_DATA_DIR: dataDir, ...env });
}

export interface TestApp {
  app: App;
  gemini: FakeProvider;
  groq: FakeProvider;
  stderr: string[];
  dataDir: string;
}

export function testApp(scripts: { gemini?: FakeStep[]; groq?: FakeStep[] }, env: Record<string, string> = {}, extra: AppOverrides = {}): TestApp {
  const config = testConfig(env);
  const gemini = new FakeProvider("gemini", scripts.gemini ?? []);
  const groq = new FakeProvider("groq", scripts.groq ?? []);
  const stderr: string[] = [];
  const app = createApp(config, { claudeSeal: null, adapters: [...(config.freeProviders.some((provider) => provider.id === "gemini") ? [gemini] : []), groq], stderr: { write: (s) => stderr.push(s) }, sleep: async () => {}, workspaceOutputs: path.join(config.dataDir, "outputs"), ...extra });
  return { app, gemini, groq, stderr, dataDir: config.dataDir };
}

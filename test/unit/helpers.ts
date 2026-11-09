import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { loadConfig, type Config } from "../../src/config/index.ts";
import { createApp, type App, type AppOverrides } from "../../src/app.ts";
import { FakeProvider, type FakeStep } from "../../src/models/providers/fake.ts";

export const FAKE_ANTHROPIC_KEY = "sk-ant-SECRET111";
export const FAKE_GROQ_KEY = "gsk_SECRET222";

export function testConfig(env: Record<string, string> = {}): Config {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "impex-app-"));
  return loadConfig({ ANTHROPIC_API_KEY: FAKE_ANTHROPIC_KEY, GROQ_API_KEY: FAKE_GROQ_KEY, IMPEX_DATA_DIR: dataDir, ...env });
}

export interface TestApp {
  app: App;
  anthropic: FakeProvider;
  groq: FakeProvider;
  stderr: string[];
  dataDir: string;
}

export function testApp(scripts: { anthropic?: FakeStep[]; groq?: FakeStep[] }, env: Record<string, string> = {}, extra: AppOverrides = {}): TestApp {
  const config = testConfig(env);
  const anthropic = new FakeProvider("anthropic", scripts.anthropic ?? []);
  const groq = new FakeProvider("groq", scripts.groq ?? []);
  const stderr: string[] = [];
  const app = createApp(config, { adapters: [anthropic, groq], stderr: { write: (s) => stderr.push(s) }, sleep: async () => {}, ...extra });
  return { app, anthropic, groq, stderr, dataDir: config.dataDir };
}

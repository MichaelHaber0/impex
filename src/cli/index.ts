// Entry point: npm start            -> interactive REPL
//              npm start -- "text"  -> one-shot answer
import { loadEnvFile } from "../config/env-file.ts";
import { loadStoredKeys } from "../config/keys.ts";
import { redact } from "../shared/logger.ts";
import { main } from "./main.ts";

// Optional .env in the working directory; variables already set in the shell take precedence.
loadEnvFile(".env");
loadStoredKeys();

try {
  process.exitCode = await main(process.argv.slice(2), {
    env: process.env,
    out: (s) => process.stdout.write(s + "\n"),
    err: (s) => process.stderr.write(s + "\n"),
  });
} catch (e) {
  const keys = [process.env.ANTHROPIC_API_KEY, process.env.GROQ_API_KEY].filter((k): k is string => Boolean(k));
  process.stderr.write(redact(`Fatal: ${e instanceof Error ? e.message : String(e)}`, keys) + "\n");
  process.exitCode = 1;
}

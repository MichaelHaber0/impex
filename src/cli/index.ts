// Entry point: npm start            -> interactive REPL
//              npm start -- "text"  -> one-shot answer
import fs from "node:fs";
import { main } from "./main.ts";

// Optional .env in the working directory; variables already set in the shell take precedence.
if (fs.existsSync(".env")) process.loadEnvFile(".env");

try {
  process.exitCode = await main(process.argv.slice(2), {
    env: process.env,
    out: (s) => process.stdout.write(s + "\n"),
    err: (s) => process.stderr.write(s + "\n"),
  });
} catch (e) {
  process.stderr.write(`Fatal: ${e instanceof Error ? e.message : String(e)}\n`);
  process.exitCode = 1;
}

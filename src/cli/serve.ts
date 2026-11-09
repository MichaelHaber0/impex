// Entry point: npm run serve -> the local HTTP API (src/http/server.ts).
import { runInterfaces } from "./boot.ts";

await runInterfaces("http");

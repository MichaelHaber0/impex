// Entry point: npm run email -> email IMPEX and get the answer by reply (src/email/channel.ts, ADR-0010).
import { runInterfaces } from "./boot.ts";

await runInterfaces("email");

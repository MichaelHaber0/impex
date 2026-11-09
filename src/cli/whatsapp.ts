// Entry point: npm run whatsapp -> IMPEX on WhatsApp via the Cloud API webhook (src/whatsapp/whatsapp.ts, ADR-0013).
import { runInterfaces } from "./boot.ts";

await runInterfaces("whatsapp");

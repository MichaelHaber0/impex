// Entry point: npm run telegram -> IMPEX as a private Telegram bot, which also runs scheduled tasks (src/telegram/bot.ts).
import { runInterfaces } from "./boot.ts";

await runInterfaces("telegram");

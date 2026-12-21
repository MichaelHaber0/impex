// The iPhone on this PC's cable, checked by hand (ADR-0315, docs/iphone-control.md):
//   npm run iphone            -> what is in place and the next step; starts nothing
//   npm run iphone -- start   -> starts the link and stays until Ctrl+C
//   npm run iphone -- look    -> starts the link and prints the screen as IMPEX reads it
import { createIphoneLink } from "../iphone/link.ts";
import { iphoneTools } from "../iphone/tools.ts";

const link = createIphoneLink();
const what = process.argv[2] ?? "status";
const say = (s: string) => process.stdout.write(`${s}\n`);
const ctx = { signal: new AbortController().signal, now: Date.now, fetch };
const look = iphoneTools({ link }).find((t) => t.name === "iphone_look")!;
const show = async (kind: string) => { const r = await look.run({ what: kind }, ctx); say(typeof r === "string" ? r : r.text); };

try {
  if (what === "status") await show("status");
  else if (what === "look") await show("screen");
  else if (what === "start") {
    await link.ready();
    say("The iPhone link is up. Keep this window open; Ctrl+C ends it. (IMPEX starts the link by itself when it needs it.)");
    await new Promise<void>((done) => { process.once("SIGINT", done); process.once("SIGTERM", done); });
  } else {
    say("Use: npm run iphone (status), npm run iphone -- start, or npm run iphone -- look");
    process.exitCode = 2;
  }
} catch (e) {
  say(e instanceof Error ? e.message : String(e));
  process.exitCode = 1;
} finally {
  link.close();
}

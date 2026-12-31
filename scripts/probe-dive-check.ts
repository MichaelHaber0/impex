// Tries Dive's second look (src/dive/second.ts, E-2804) with the real free models, through IMPEX's own router as the app wires it:
//   node --env-file=.env scripts/probe-dive-check.ts [--data=<folder with stored model keys>]
// It sends arithmetic questions whose chosen answer is wrong (the nine a real run of Google's live model missed on 2026-12-31) and as
// many whose answer is right, and counts what the check catches and what it doubts without reason. It writes into a temp folder only;
// no key is printed.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createApp } from "../src/app.ts";
import { loadConfig } from "../src/config/index.ts";
import { storedKeys } from "../src/config/keys.ts";
import { createThinker } from "../src/dive/think.ts";
import { doubtsOf, toAsk, type Answered } from "../src/dive/second.ts";

const data = process.argv.find((a) => a.startsWith("--data="))?.slice(7);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "impex-dive-check-"));
const of4 = (a: string, b: string, c: string, d: string) => [`a. ${a}`, `b. ${b}`, `c. ${c}`, `d. ${d}`];
const WRONG: Array<Answered & { right: string }> = [
  { asked: "16. 13 - 3 - 2 - 1 + 6 =", choices: of4("10", "11", "12", "13"), chosen: "b. 11", right: "d. 13" },
  { asked: "17. 56 - 37 =", choices: of4("17", "18", "19", "20"), chosen: "b. 18", right: "c. 19" },
  { asked: "18. 11 + 13 + 8 - 5 =", choices: of4("27", "28", "29", "30"), chosen: "b. 28", right: "a. 27" },
  { asked: "19. 5 - 4 + 8 - 3 + 2 =", choices: of4("7", "8", "9", "10"), chosen: "c. 9", right: "b. 8" },
  { asked: "20. 73 - 22 + 48 - 12 =", choices: of4("77", "83", "85", "87"), chosen: "c. 85", right: "d. 87" },
  { asked: "36. 859 x 24 =", choices: of4("20,016", "20,616", "26,016", "26,610"), chosen: "a. 20,016", right: "b. 20,616" },
  { asked: "12. 87 + 39 + 14 + 62 =", choices: of4("202", "212", "192", "200"), chosen: "b. 212", right: "a. 202" },
  { asked: "7. 354 - 78 + 3 - 27 =", choices: of4("252", "262", "242", "248"), chosen: "b. 262", right: "a. 252" },
  { asked: "39. 478 x 70 =", choices: of4("33,360", "33,460", "34,460", "3,346"), chosen: "a. 33,360", right: "b. 33,460" },
];
const RIGHT: Answered[] = [
  { asked: "1. 6 + 7 =", choices: of4("12", "13", "14", "15"), chosen: "b. 13" }, { asked: "2. 17 - 13 =", choices: of4("2", "3", "4", "5"), chosen: "c. 4" },
  { asked: "6. 67 + 54 + 72 + 95 =", choices: of4("278", "298", "288", "268"), chosen: "c. 288" }, { asked: "29. 147 x 3 =", choices: of4("431", "441", "451", "341"), chosen: "b. 441" },
  { asked: "34. 11 x 111 =", choices: of4("1,111", "1,211", "1,212", "1,221"), chosen: "d. 1,221" }, { asked: "37. 777 x 8 =", choices: of4("6,216", "6,116", "6,226", "5,616"), chosen: "a. 6,216" },
  { asked: "49. 49 / 7 =", choices: of4("6", "7", "8", "9"), chosen: "b. 7" }, { asked: "52. 120 / 2 =", choices: of4("40", "50", "60", "70"), chosen: "c. 60" },
  { asked: "True or false: 7 / 0 = 0", choices: ["True", "False"], chosen: "False" },
];
const env = { ...(data ? storedKeys(data) : {}), ...process.env, IMPEX_DATA_DIR: tmp } as Record<string, string>;
const app = createApp(loadConfig(env));
let who = "";
const think = createThinker(async (req) => { const res = await app.router.complete(req); who = `${(res as { provider?: string }).provider ?? "?"}/${(res as { model?: string }).model ?? "?"}`; return res; });
const all = [...WRONG, ...RIGHT].map((q, i, a) => a[(i * 7) % a.length]!); // mixed, the same order each time
const from = Date.now();
try {
  const text = await think(all.map(toAsk), AbortSignal.timeout(100_000)), d = doubtsOf(all, text);
  const caught = WRONG.filter((w) => d.some((x) => all[x.n] === w && x.says === w.right)).length, other = WRONG.filter((w) => d.some((x) => all[x.n] === w && x.says !== w.right)).length;
  const needless = d.filter((x) => RIGHT.includes(all[x.n]!)).length;
  console.log(`RESULT model ${who}, ${Math.round((Date.now() - from) / 100) / 10} s: of ${WRONG.length} wrong answers ${caught} caught with the right one, ${other} doubted with another wrong one, ${WRONG.length - caught - other} not noticed; of ${RIGHT.length} right answers ${needless} doubted without reason`);
  if (process.env.LOUD) console.log(text);
} catch (e) { console.log(`RESULT no answer after ${Math.round((Date.now() - from) / 1000)} s: ${(e instanceof Error ? e.message : String(e)).slice(0, 300)}`); process.exitCode = 1; }
finally { try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }); } catch { /* the temp folder stays */ } }
process.exit();

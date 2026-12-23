// What a test runner says about its own run (E-1549). `npm test 2>&1 | tail -20` exits 0 whatever the tests did, so such a
// run is judged by the lines its runner prints at the end. They count only when all that decides can be seen: a summary
// of which a part is cut off (the failed tests, a file that could not be loaded, a test that never ended) says nothing.
// The lines are those of Node, jest, vitest, pytest, unittest and cargo, copied from real runs.

/** One summary: a file that could not be loaded and an error outside a test count as failed. */
export interface TestCount { passed: number; failed: number }

// eslint-disable-next-line no-control-regex
const COLOUR = /\x1b\[[0-9;]*m/g;
/** A summary stands at the end of a run; what comes after it (another command) is short. */
const LOOK_BACK = 30_000;
/** "2 failed, 1 passed" -> the sum of the numbers in front of the words that match. */
const sum = (text: string, words: RegExp): number => [...text.matchAll(/(\d+) ([a-z]+)/g)].reduce((n, m) => (words.test(m[2]!) ? n + Number(m[1]) : n), 0);
const BAD = /^(?:failed|failures?|errors?|xpassed)$/;

type Reader = [RegExp, (m: RegExpMatchArray, text: string) => TestCount | undefined];
const READERS: Reader[] = [
  // node --test: "# pass 3" or, on a screen, "ℹ pass 3" (which Windows may show as other signs).
  [/^(?:\S{1,9} tests (\d+)\n)?(?:\S{1,9} suites \d+\n)?\S{1,9} pass (\d+)\n\S{1,9} fail (\d+)(?:\n\S{1,9} cancelled (\d+))?$/gm, (m) => {
    const passed = Number(m[2]), failed = Number(m[3]);
    // Without the "cancelled" line a test that never ended would be missed, unless the counts add up to all tests.
    if (m[4] === undefined && failed === 0 && Number(m[1] ?? NaN) !== passed) return undefined;
    return { passed, failed: failed + Number(m[4] ?? 0) };
  }],
  // jest
  [/^Test Suites: +(\S.*) total\nTests: +(\S.*) total$/gm, (m) => ({ passed: sum(m[2]!, /^passed$/), failed: sum(m[1]!, BAD) + sum(m[2]!, BAD) })],
  // vitest: "Errors  1 error" (outside a test) stands between the counts and "Start at".
  [/^ *Test Files {2}(\S.*) \(\d+\)\n *Tests {2}(\S.*) \(\d+\)\n(?: *Type Errors {2}(\S.*)\n)?(?: *Errors {2}(\S.*)\n)? *Start at /gm,
    (m) => ({ passed: sum(m[2]!, /^passed$/), failed: [m[1]!, m[2]!, m[3] ?? "", m[4] ?? ""].reduce((n, t) => n + sum(t, BAD), 0) })],
  // pytest
  [/^(?:=+ )?(\d+ [a-z]+(?:, \d+ [a-z]+)*) in \d[\d.]*s(?: \([\d:]+\))?(?: =+)?$/gm, (m) => (/ (?:passed|failed|errors?|skipped|deselected|xfailed|xpassed)\b/.test(m[1]!) ? { passed: sum(m[1]!, /^passed$/), failed: sum(m[1]!, BAD) } : undefined)],
  // unittest: "Ran 2 tests in 0.001s", an empty line, "OK (skipped=1)" or "FAILED (failures=1, errors=1)"
  [/^Ran (\d+) tests? in \d[\d.]*s\n\n(OK|FAILED)(?: \(([^()\n]*)\))?$/gm, (m) => {
    const parts = [...(m[3] ?? "").matchAll(/([a-z ]+)=(\d+)/g)].map((x) => [x[1]!.trim(), Number(x[2])] as const);
    const failed = parts.reduce((n, [k, v]) => (/^(?:failures|errors|unexpected successes)$/.test(k) ? n + v : n), 0), skipped = parts.reduce((n, [k, v]) => (k === "skipped" ? n + v : n), 0);
    return { passed: Math.max(0, Number(m[1]) - failed - skipped), failed: m[2] === "FAILED" ? Math.max(1, failed) : failed };
  }],
  // cargo: one line for each test program; it stops at the first that fails and says so.
  [/^test result: (?:ok|FAILED)\. (\d+) passed; (\d+) failed;/gm, (m, text) => ({ passed: Number(m[1]), failed: Number(m[2]) + (/^error: (?:test failed|\d+ targets? failed)/m.test(text) ? 1 : 0) })],
];

/** Every whole summary in what a command printed, in order. */
export function testCounts(output: string): TestCount[] {
  const text = output.slice(-LOOK_BACK).replace(COLOUR, "").replace(/\r\n?/g, "\n");
  const found: { at: number; count: TestCount }[] = [];
  for (const [line, read] of READERS) for (const m of text.matchAll(line)) {
    const count = read(m, text);
    if (count) found.push({ at: m.index, count });
  }
  return found.sort((a, b) => a.at - b.at).map((f) => f.count);
}

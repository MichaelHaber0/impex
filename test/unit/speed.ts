// A limit in milliseconds for tests of how long something holds everybody up, on a computer of any speed: GitHub's Windows machine is some three
// times slower than others, and a fixed second went red there with nothing broken (E-2141, 2026-12-27).
const V = Array.from({ length: 1_500 }, (_, i) => ((i + 1) * 7919 + 1_000_000).toString(36));
const TEXT = Array.from({ length: 36_000 }, (_, i) => V[(i * 48_271) % V.length]!).join(" ");
/** How long this computer needs now to count the words of a text: about 15 ms on an ordinary one. */
function count(): number {
  const from = performance.now(), seen = new Map<string, number>();
  for (let i = 0; i < 4; i++) for (const w of TEXT.toLowerCase().split(/[^\p{L}\p{N}]+/u)) seen.set(w, (seen.get(w) ?? 0) + 1);
  return performance.now() - from;
}
/** `ms`, or more by as much as this computer is slower than an ordinary one, at most five times. Call it right after what is measured. */
export function atMost(ms: number): number {
  count(); // the first count is slower than the next one
  return ms * Math.min(5, Math.max(1, count() / 16));
}

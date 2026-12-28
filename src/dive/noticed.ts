// What happened on the screen since the model last heard of it (ADR-0472), in a few words. Programs by name only: a window's title and a page
// can say anything, also to the model, and what was typed is nobody's business. It is told with an answer, never by itself.
import type { Point } from "./actions.ts";
import type { Noticed } from "./hands.ts";

const KEEP_MS = 60_000, MOST = 14, WHEEL_MS = 1500;
const DID = { opened: "a window of % opened", closed: "a window of % was closed", moved: "the window of % was moved", sized: "the window of % got another size", minimized: "the window of % was minimized", back: "the window of % came back", front: "% came to the front", page: "% shows another page or file" } as const;

export interface Log {
  /** In words; "": nothing new. */
  add(n: Noticed, share: (p: Point) => Point, screen: (p: Point) => number | undefined): string;
  /** All that was not told yet, and forgets it. */
  take(): string;
  clear(): void;
  /** The user turned the wheel just now: that the page moves is no news. */
  wheeled(): boolean;
}

export function createLog(now: () => number): Log {
  let kept: Array<{ at: number; key: string; text: string; n: number }> = [], wheelAt = -Infinity;
  const place = (p: Point, share: (p: Point) => Point, screen: (p: Point) => number | undefined) => { const n = screen(p); if (n) return `on screen ${n}`; const s = share(p); return `at (${Math.round(s.x)}, ${Math.round(s.y)})`; };
  return {
    add(n, share, screen) {
      let key: string = n.k, count = 0, text: (total: number) => string;
      switch (n.k) {
        case "click": { const at = place(n, share, screen); text = () => `the user ${n.right ? "right-clicked" : "clicked"} ${at}`; break; }
        case "mouse": { const at = place(n, share, screen); text = () => `the mouse moved and is ${at}`; break; }
        case "wheel": wheelAt = now(); key = `wheel ${Math.sign(n.n)}`; text = () => `the user scrolled ${n.n > 0 ? "up" : "down"}`; break;
        case "scrolled": key = `scrolled ${n.dir}`; text = () => `the page scrolled ${n.dir}`; break;
        case "keys": count = n.n; text = (all) => `the user typed (${all} key${all === 1 ? "" : "s"})`; break;
        default: { const app = n.app.replace(/[^\p{L}\p{N} ._+-]/gu, "").trim().slice(0, 40) || "a program"; key = `${n.k} ${app}`; text = () => DID[n.k].replace("%", app); }
      }
      const last = kept.at(-1);
      // Scrolling on, typing on, moving on: one line that grows.
      const same = last?.key === key && n.k !== "click" ? last : undefined, all = (same?.n ?? 0) + count, line = text(all);
      if (same) kept.pop();
      kept = [...kept, { at: now(), key, text: line, n: all }].slice(-MOST);
      return same && n.k !== "keys" && n.k !== "mouse" && now() - same.at < 1000 ? "" : line;
    },
    take() {
      const lines = kept.filter((k) => now() - k.at < KEEP_MS);
      kept = [];
      return lines.length ? `Seen on the screen meanwhile, oldest first: ${lines.map((l) => `${((now() - l.at) / 1000).toFixed(1)} s ago ${l.text}`).join("; ")}.` : "";
    },
    clear() { kept = []; },
    wheeled: () => now() - wheelAt < WHEEL_MS,
  };
}

// One time IMPEX Dive is open (ADR-0393): between the desktop window (microphone, pictures of the screen, the bar and the drawings over
// everything), the brain (live or private) and the hands. What the user does always wins: Stop, Esc twice, their own mouse, new words.
// Nothing that is seen, heard or said is written to the disk or a log; the log gets how long it was and how many steps it took.
import { z } from "zod";
import type { Autonomy } from "../governor.ts";
import type { ToolSpec } from "../models/types.ts";
import type { Logger } from "../shared/logger.ts";
import { Act, Controls, Look, Remember, Show, Style, toolsFor, toShare, type Point, type Rect } from "./actions.ts";
import type { Brain, BrainCall, BrainEvents, BrainSetup } from "./brain.ts";
import type { Hands, HandsEvent } from "./hands.ts";
import { asksToRemember, isPasswordWindow, saysNo, saysStop, saysYes, type Front, type RuleOf } from "./policy.ts";
import { divePrompt } from "./prompt.ts";
import { runSteps, type Answer, type Draft, type Review } from "./steps.ts";
import { SettingsChange, type DiveSettings, type DiveStore } from "./store.ts";

const pixel = z.number().int().min(-100_000).max(100_000);
const ScreenShape = z.object({ x: pixel, y: pixel, w: z.number().int().min(1).max(100_000), h: z.number().int().min(1).max(100_000) });
export const OpenRequest = z.object({
  screen: ScreenShape, screens: z.number().int().min(1).max(16).default(1),
  /** The process of the desktop window: nothing of it is ever clicked. */
  own: z.array(z.number().int().positive()).max(8).default([]),
}).strip();
export type OpenRequest = z.infer<typeof OpenRequest>;

/** What the window sends. */
export const FromWindow = z.discriminatedUnion("t", [
  z.object({ t: z.literal("audio"), d: z.string().max(400_000) }),
  z.object({ t: z.literal("mic"), on: z.boolean() }),
  z.object({ t: z.literal("frame"), d: z.string().max(3_000_000), look: z.number().optional() }),
  z.object({ t: z.literal("screen"), screen: ScreenShape, n: z.number().int(), look: z.number().optional() }),
  z.object({ t: z.literal("text"), text: z.string().trim().min(1).max(8000) }),
  z.object({ t: z.literal("stop") }),
  z.object({ t: z.literal("review"), id: z.number(), ok: z.boolean() }),
  z.object({ t: z.literal("settings"), change: SettingsChange }),
]);
export type FromWindow = z.infer<typeof FromWindow>;

export type State = "connecting" | "listening" | "thinking" | "working" | "paused" | "review" | "stopped";
export type ToWindow =
  | { t: "open"; id: string; settings: DiveSettings; hands: boolean; why?: string }
  /** Which brain answers. Pictures are only taken for the live one. */
  | { t: "mode"; mode: "live" | "private" }
  | { t: "state"; state: State }
  | { t: "heard"; text: string; done: boolean; typed?: true }
  | { t: "said"; text: string; done: boolean }
  | { t: "voice"; d: string }
  | { t: "hush" }
  | { t: "pointer"; x: number; y: number; do: string }
  | { t: "draw"; marks: unknown[]; seconds: number }
  | { t: "look"; look: number; screen?: number }
  | { t: "review"; id: number; what: string; hold: boolean; seconds: number }
  | { t: "reviewed"; id: number }
  | { t: "way"; x: number; y: number }
  | { t: "acted" }
  | { t: "note"; text: string }
  | { t: "settings"; settings: DiveSettings }
  | { t: "ping" }
  | { t: "end"; why: string };

export interface DiveParts {
  store: DiveStore;
  logger: Logger;
  autonomy(): Autonomy;
  halted(): string | undefined;
  /** The owner's standing rules, one line each. */
  rules?(): string[];
  /** The standing rule that forbids this, in words. */
  rule?: RuleOf;
  /** The live brain, or why there is none ("no key"). */
  live?(setup: BrainSetup, tools: ToolSpec[], events: BrainEvents): Brain | string;
  private?(setup: BrainSetup, tools: ToolSpec[], events: BrainEvents): Brain | string;
  /** The hands, or why there are none (not Windows, computer control is off). */
  hands(onEvent: (e: HandsEvent) => void): Hands | string;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface DiveSession {
  readonly id: string;
  from(m: FromWindow): void;
  close(why: string): void;
}

/** Of the 65,000 tokens a minute the free live model takes; above the first share pictures come more slowly, above the second only after a step. */
const EASY = 35_000, TIGHT = 50_000;
const QUIET_END_MS = 15 * 60_000;
const LISTED = 90;

export function openDive(id: string, open: OpenRequest, parts: DiveParts, send: (m: ToWindow) => void, onClose: () => void): DiveSession {
  const now = parts.now ?? Date.now;
  const sleep = parts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const began = now();
  let settings = parts.store.settings();
  let screen: Rect = open.screen;
  let closed = false;
  let state: State = "connecting";
  let brain: Brain | undefined;
  let stopped = false; // Stop was pressed: nothing moves and nothing is said until the user asks for something
  let acting: AbortController | undefined;
  let fresh = false; // new words since the running steps began
  let thinking = false;
  const draft: Draft = { composed: false, command: "" };
  let listed = new Map<number, Point & { name: string }>();
  const said: Array<{ at: number; text: string }> = []; // the user's own words of the last minutes
  let utterance = "", heardAt = 0, sentence: { at: number; text: string } | undefined;
  let lastWords = now();
  let seq = 0;
  const looks = new Map<number, (ok: boolean) => void>();
  const reviews = new Map<number, (a: Answer) => void>();
  let idle: Array<(ok: boolean) => void> = [];
  let taken = false; // the user has the mouse or the keyboard right now
  let spent: Array<{ at: number; tokens: number }> = [];
  let frameAt = 0, blindFor = "", steps = 0, asked = 0;

  let noted = "";
  const say = (m: ToWindow) => { if (closed) return; if (m.t === "note") noted = m.text; send(m); };
  const show = (s: State) => { if (s !== state) { state = s; say({ t: "state", state: s }); } };
  const rest = () => { if (!closed && !stopped && !acting && !reviews.size) show(thinking ? "thinking" : "listening"); };
  const words = () => said.filter((w) => now() - w.at < 10 * 60_000).map((w) => w.text).join(".\n").slice(-2000);

  const handsOrWhy = parts.hands(onHands);
  const hands = typeof handsOrWhy === "string" ? undefined : handsOrWhy;
  let handsGone: string | undefined;
  // Windows builds the helper each time: a second, or a quarter of a minute the first time after a start. Until it answers nobody can
  // say whether passwords are in front, so no picture goes out and no step begins.
  let up = !hands;
  let waitingForIt: Array<() => void> = [];
  const STARTING = "My eyes and hands are starting. This takes a few seconds the first time.";
  const slow = up ? undefined : setTimeout(() => say({ t: "note", text: STARTING }), 1500);
  slow?.unref?.();
  function isUp(): void {
    if (up) return;
    up = true;
    clearTimeout(slow);
    if (noted === STARTING) say({ t: "note", text: "" });
    for (const go of waitingForIt.splice(0)) go();
  }
  const untilUp = (): Promise<void> => (up || closed ? Promise.resolve() : new Promise((resolve) => waitingForIt.push(resolve)));
  const arm = () => hands?.arm({ own: open.own, speed: settings.mouseSpeed }).catch((e: unknown) => {
    if (closed || handsGone) return;
    handsGone = e instanceof Error ? e.message : String(e);
    parts.logger.warn("dive_hands_failed", { detail: handsGone.slice(0, 300) });
    say({ t: "note", text: "I can see and explain, but I can't use the mouse and keyboard: the Windows helper did not start." });
  }).finally(isUp);

  // ---------- the user ----------
  function onHands(e: HandsEvent): void {
    if (closed) return;
    if (e.ev === "stop") return stop();
    if (e.ev === "taken") { taken = true; if (acting) show("paused"); return; }
    if (e.ev === "idle") { letGo(true); if (state === "paused") show(acting ? "working" : "listening"); return; }
    if (e.ev === "gone" && !handsGone) {
      handsGone = e.why;
      parts.logger.warn("dive_hands_failed", { detail: e.why.slice(0, 300) });
      acting?.abort();
      say({ t: "note", text: "I can't use the mouse and keyboard any more: the Windows helper ended. Close and open me to try again." });
      isUp();
    }
  }

  function letGo(ok: boolean): void { taken = false; const waiting = idle; idle = []; for (const go of waiting) go(ok); }
  const untilIdle = (): Promise<boolean> => (stopped || closed ? Promise.resolve(false) : !taken ? Promise.resolve(true) : new Promise((resolve) => { show("paused"); idle.push(resolve); }));

  function stop(): void {
    if (closed) return;
    stopped = true;
    hands?.stop();
    acting?.abort();
    for (const answer of reviews.values()) answer("no");
    letGo(false);
    say({ t: "hush" });
    show("stopped");
  }

  /** The user said something that is a wish, not a stop: IMPEX may move again. */
  function wake(): void {
    lastWords = now();
    if (acting) fresh = true;
    if (!stopped) return;
    stopped = false;
    void arm();
    rest();
  }

  function heard(text: string, more: boolean): void {
    if (!more || now() - heardAt > 2500) { utterance = ""; sentence = undefined; }
    heardAt = now();
    const first = utterance === "";
    utterance += text;
    say({ t: "heard", text: utterance, done: !more });
    if (reviews.size && saysNo(utterance)) { utterance = ""; for (const answer of reviews.values()) answer("no"); return; }
    // "Stop" halts at the first word; if it goes on as "stop the music" the next words wake it again.
    if (saysStop(utterance)) { if (sentence) said.splice(said.indexOf(sentence), 1); sentence = undefined; return stop(); }
    if (!utterance.trim()) return;
    if (!sentence) said.push(sentence = { at: now(), text: "" });
    sentence.at = now();
    sentence.text = utterance;
    if (said.length > 40) said.shift();
    wake();
    if (first && !acting) void look(); // what they mean is what is on the screen now
  }

  function typed(text: string): void {
    say({ t: "heard", text, done: true, typed: true });
    utterance = "";
    sentence = undefined;
    if (saysStop(text)) return stop();
    if (reviews.size && (saysNo(text) || saysYes(text))) { for (const answer of reviews.values()) answer(saysNo(text) ? "no" : "yes"); if (saysYes(text)) return; }
    said.push({ at: now(), text });
    wake();
    void look().then(() => brain?.tell(text));
  }

  // ---------- eyes ----------
  /** A picture taken now, sent to the brain. False: there was none in time. */
  async function look(other?: number): Promise<boolean> {
    await untilUp();
    if (closed || brain?.kind !== "live") return false;
    const n = ++seq;
    return new Promise((resolve) => {
      const timer = setTimeout(() => { looks.delete(n); resolve(false); }, 2500);
      looks.set(n, (ok) => { clearTimeout(timer); looks.delete(n); resolve(ok); });
      say({ t: "look", look: n, ...(other ? { screen: other } : {}) });
    });
  }
  const perMinute = () => { spent = spent.filter((s) => now() - s.at < 60_000); return spent.reduce((a, s) => a + s.tokens, 0); };

  async function frame(data: string, wanted?: number): Promise<void> {
    const answer = (ok: boolean) => { if (wanted !== undefined) looks.get(wanted)?.(ok); };
    if (brain?.kind !== "live" || stopped || !up) return answer(false);
    if (wanted === undefined) {
      const used = perMinute();
      const busy = acting || thinking || now() - lastWords < 20_000;
      if (now() - frameAt < (used > TIGHT ? 15_000 : !busy ? 5000 : used > EASY ? 3000 : 950)) return;
    }
    const before = frameAt, taken = now();
    frameAt = taken;
    // What stands in a password manager is not sent to anyone. Without an answer, or with a late one, nobody knows what the picture shows.
    if (hands && !handsGone) {
      const front = await hands.front().catch(() => undefined);
      if (!handsGone && (!front || now() - taken > 1500)) {
        frameAt = before;
        return answer(false);
      }
      if (isPasswordWindow(front)) {
        if (blindFor !== front!.app) { blindFor = front!.app; say({ t: "note", text: "I'm not looking while your passwords are open." }); }
        frameAt = before;
        return answer(false);
      }
      blindFor = "";
    }
    if (closed || stopped) return answer(false);
    brain?.see(Buffer.from(data, "base64"));
    answer(true);
  }

  // ---------- questions before a step that cannot be taken back ----------
  function review(r: Review): Promise<Answer> {
    if (closed || stopped) return Promise.resolve("none");
    const n = ++seq;
    asked++;
    hands?.watch(false); // the way to the button is not taking over
    taken = false;
    show("review");
    say({ t: "review", id: n, what: r.what, hold: r.hold, seconds: r.seconds });
    return new Promise<Answer>((resolve) => {
      const timer = setTimeout(() => answer(r.hold ? "none" : "yes"), r.hold ? 120_000 : r.seconds * 1000);
      const answer = (a: Answer) => {
        clearTimeout(timer);
        if (!reviews.delete(n)) return;
        say({ t: "reviewed", id: n });
        show(stopped ? "stopped" : "working");
        void sleep(a === "yes" ? 400 : 0).then(() => { hands?.watch(true); resolve(a); });
      };
      reviews.set(n, answer);
    });
  }

  // ---------- what the brain asks for ----------
  async function call(c: BrainCall): Promise<Record<string, unknown>> {
    if (closed) return { error: "It is closed." };
    if (stopped) return { error: "The user pressed Stop. Do nothing and say nothing until they ask for something new." };
    try {
      switch (c.name) {
        case "act": return await act(c.args);
        case "controls": return await controls(Controls.parse(c.args ?? {}).find);
        case "show": {
          const s = Show.parse(c.args ?? {});
          const marks = s.clear && !s.marks.length ? [] : s.marks.map((m) => {
            const at = m.control === undefined ? undefined : listed.get(m.control);
            if (m.control !== undefined && !at) throw new Error(`There is no control ${m.control} in the last list.`);
            return { ...m, ...(at ? toShare(at, screen) : {}) };
          }).map((m) => {
            if (m.x === undefined || m.y === undefined) throw new Error(`${m.kind} needs x and y (0 to 1000).`);
            if ((m.kind === "arrow" || m.kind === "box" || m.kind === "line") && (m.to_x === undefined || m.to_y === undefined)) throw new Error(`${m.kind} needs to_x and to_y.`);
            return m;
          });
          if (!marks.length && !s.clear) return { error: "Give at least one mark, or clear." };
          say({ t: "draw", marks, seconds: s.seconds ?? 12 });
          return { result: marks.length ? "It is on the user's screen." : "The drawings are gone." };
        }
        case "look": {
          const l = Look.parse(c.args ?? {});
          if (l.screen !== undefined && l.screen > open.screens) return { error: `This computer has ${open.screens} screen${open.screens > 1 ? "s" : ""}.` };
          return (await look(l.screen)) ? { result: "A new picture was sent." } : { error: "There is no picture right now." };
        }
        case "remember": {
          if (!asksToRemember(words())) return { error: "The user did not ask to keep anything, so nothing was kept." };
          const why = parts.store.remember(Remember.parse(c.args ?? {}).note);
          return why ? { error: why } : { result: "Kept for the next time." };
        }
        case "style": {
          const s = Style.parse(c.args ?? {});
          change({ ...(s.text_color ? { textColor: s.text_color } : {}), ...(s.mouse_speed ? { mouseSpeed: s.mouse_speed } : {}), ...(s.speak !== undefined ? { speak: s.speak } : {}) });
          return { result: "Changed." };
        }
        default: return { error: `There is no tool "${c.name}".` };
      }
    } catch (e) {
      if (e instanceof z.ZodError) return { error: e.issues.slice(0, 3).map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ") };
      return { error: e instanceof Error ? e.message : String(e) };
    }
  }

  async function act(args: unknown): Promise<Record<string, unknown>> {
    if (!hands || handsGone) return { error: "The mouse and keyboard cannot be used here. Point with show instead." };
    if (acting) return { error: "The last steps are still running." };
    const { steps: wanted } = Act.parse(args);
    const rule = parts.rule?.("any", undefined);
    if (rule) return { error: rule };
    const mine = (acting = new AbortController());
    fresh = false;
    show("working");
    try {
      await untilUp();
      if (handsGone) return { error: "The mouse and keyboard cannot be used here. Point with show instead." };
      await untilIdle(); // they are using the mouse this moment: after them
      const out = await runSteps(wanted, {
        hands, screen: () => screen, listed, words, autonomy: parts.autonomy, draft, review, halted: parts.halted, signal: mine.signal, sleep,
        newWords: () => fresh,
        pointer: (at, step) => say({ t: "pointer", ...at, do: step.do }),
        makeWay: async (at) => { say({ t: "way", ...at }); await sleep(300); },
        untilIdle,
        ...(parts.rule ? { rule: parts.rule } : {}),
      });
      steps += out.done;
      if (stopped || closed) return { error: "The user pressed Stop. Do nothing and say nothing until they ask for something new." };
      await sleep(350); // what a click opens needs a moment to be there
      const lines = [...out.lines];
      if (out.front?.title) lines.push(`In front: ${out.front.title.slice(0, 120)}.`);
      if (brain?.kind === "private") {
        const list = await controls().catch(() => undefined);
        if (typeof list?.result === "string") lines.push(list.result);
      } else if (!(await look())) lines.push("No new picture came; look before you go on.");
      return out.all ? { result: lines.join("\n") } : { error: lines.join("\n") };
    } finally {
      if (acting === mine) acting = undefined;
      say({ t: "acted" });
      rest();
    }
  }

  async function controls(find?: string): Promise<Record<string, unknown>> {
    await untilUp();
    if (!hands || handsGone) return { error: "The controls cannot be read here." };
    const { front, items } = await hands.controls(screen, find);
    if (isPasswordWindow(front)) return { error: "This window holds passwords. The user has to do this part." };
    listed = new Map(items.slice(0, LISTED).map((c, i) => [i + 1, { x: c.x, y: c.y, name: c.name }]));
    if (!items.length) return { result: `${front.title.slice(0, 120) || front.app}: no controls${find ? ` with "${find}"` : ""} that Windows can name.` };
    const lines = items.slice(0, LISTED).map((c, i) => { const p = toShare(c, screen); return `${i + 1}. ${c.type}${c.name ? ` "${c.name}"` : ""} (${p.x}, ${p.y})${c.on ? "" : " off"}`; });
    return { result: `Window: ${front.title.slice(0, 120)}\n${lines.join("\n")}${items.length > LISTED ? `\nand ${items.length - LISTED} more: use find` : ""}` };
  }

  function change(part: z.input<typeof SettingsChange>): void {
    const before = settings;
    settings = parts.store.change(part);
    say({ t: "settings", settings });
    if (settings.mouseSpeed !== before.mouseSpeed && !stopped && !acting) void arm();
    // Another brain or another pace needs a new talk with it.
    if (settings.mode !== before.mode || settings.modelSpeed !== before.modelSpeed) { brain?.close(); brain = undefined; think(); }
  }

  // ---------- the brain ----------
  function think(forced?: "private", why?: string): void {
    if (closed) return;
    show("connecting");
    const mode = forced ?? settings.mode ?? "private"; // the window asks before the first time; without an answer nothing goes to Google
    const withHands = Boolean(hands && !handsGone);
    const setup: BrainSetup = {
      hands: withHands, speed: settings.modelSpeed,
      instructions: divePrompt({
        hands: withHands, pictures: mode === "live", screens: open.screens, now: new Date(now()), notes: settings.memory ? parts.store.notes() : [],
        instructions: [settings.instructions, ...(parts.rules?.() ?? []).slice(0, 12)].filter(Boolean).join("\n"),
        ...(typeof handsOrWhy === "string" ? { noHands: handsOrWhy } : {}),
      }),
    };
    let mine: Brain | string | undefined;
    const current = () => !closed && brain !== undefined && brain === mine;
    const events: BrainEvents = {
      ready(note) { if (!current()) return; if (note) say({ t: "note", text: note }); thinking = false; rest(); void look(); },
      heard: (text, more) => { if (current()) heard(text, more); },
      said(text, done) { if (current() && !stopped) say({ t: "said", text, done }); },
      voice(pcm) { if (current() && !stopped && settings.speak) say({ t: "voice", d: pcm.toString("base64") }); },
      call: (c) => (current() ? call(c) : Promise.resolve({ error: "It is closed." })),
      cancelled() { if (!current()) return; fresh = true; say({ t: "hush" }); },
      thinking(on) { if (!current()) return; thinking = on; rest(); },
      used(tokens) { spent.push({ at: now(), tokens }); },
      ended(reason, gone) {
        if (!current()) return;
        brain = undefined;
        parts.logger.warn("dive_brain_ended", { mode, detail: reason.slice(0, 200) });
        if (mode === "live" && gone) return think("private", `Google's free live model does not answer now (${reason.slice(0, 160)}). I go on without it: I read the window's controls instead of looking, so I'm slower.`);
        api.close(`The connection ended: ${reason.slice(0, 200)}`);
      },
    };
    const make = mode === "live" ? parts.live : parts.private;
    mine = make ? make(setup, toolsFor({ hands: withHands, pictures: mode === "live" }), events) : "not available here";
    if (typeof mine === "string") {
      const reason = mine;
      if (mode === "live") return think("private", reason);
      return api.close(why ? `${why} ${reason}` : reason);
    }
    brain = mine;
    say({ t: "mode", mode });
    if (why) say({ t: "note", text: why });
  }

  const quiet = setInterval(() => {
    say({ t: "ping" });
    if (now() - lastWords > QUIET_END_MS && !acting) api.close("Closed after 15 quiet minutes.");
  }, 20_000);
  quiet.unref();

  const api: DiveSession = {
    id,
    from(m) {
      if (closed) return;
      switch (m.t) {
        case "audio": brain?.hear(Buffer.from(m.d, "base64")); break;
        case "mic": if (!m.on) brain?.micOff(); break;
        case "frame": void frame(m.d, m.look); break;
        case "screen": screen = m.screen; listed = new Map(); break;
        case "text": typed(m.text); break;
        case "stop": stop(); break;
        case "review": reviews.get(m.id)?.(m.ok ? "yes" : "no"); break;
        case "settings": try { change(m.change); } catch (e) { say({ t: "note", text: e instanceof Error ? e.message : String(e) }); } break;
      }
    },
    close(why) {
      if (closed) return;
      say({ t: "end", why });
      closed = true;
      clearInterval(quiet);
      clearTimeout(slow);
      for (const go of waitingForIt.splice(0)) go();
      hands?.stop();
      acting?.abort();
      for (const answer of reviews.values()) answer("none");
      letGo(false);
      for (const seen of looks.values()) seen(false);
      brain?.close();
      hands?.close();
      parts.logger.info("dive_ended", { mode: brain?.kind ?? "none", seconds: Math.round((now() - began) / 1000), steps, reviews: asked });
      onClose();
    },
  };

  say({ t: "open", id, settings, hands: Boolean(hands), ...(typeof handsOrWhy === "string" ? { why: handsOrWhy } : {}) });
  void arm();
  think();
  return api;
}

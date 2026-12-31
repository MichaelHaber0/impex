// What the public iMessage line does without asking a model (ADR-0345): "call me", voice notes, chat backgrounds, "status",
// "stop" for background jobs, the stress test of its models (ADR-0398) and the list of what IMPEX can do. The owner's line has the same words; here every answer is
// about the account that wrote, and nothing reaches the owner's computer, files or accounts.
import { asksForCall, onlyVoiceWish, splitCallReply, voiceWish } from "../call/words.ts";
import { BACKGROUND_HELP, parseBackgroundCommand, type BackgroundChoice } from "../photon/background.ts";
import { asksForModelTest } from "../shared/model-test-words.ts";
import { chunk } from "../voice/cloudflare-tts.ts";
import { joinWav } from "../voice/speak-long.ts";
import type { AccountState } from "./account-state.ts";
import { spoken } from "./call.ts";
import type { PublicCalls } from "./calls.ts";
import type { PcRelay } from "../phone/relay.ts";
import type { AppLinks } from "./app-link.ts";
import type { PlatformChat, TurnResult } from "./conversation.ts";
import type { TurnAnswer, TurnFile, TurnInput } from "./imessage-os.ts";
import { scopeOf } from "./forget.ts";
import { helpLine, namesHelpLine } from "./help-line.ts";
import { afterSlash, pointsBack } from "../goals/full.ts";
import { toVoiceNote } from "./media.ts";
import type { ModelTest } from "./model-test.ts";
import { urlsIn } from "./web.ts";
import type { WorkDesk } from "./work.ts";

const STATUS = /^(?:\/status|\/jobs|status(?: update)?|progress|(?:my|list(?: my)?) jobs|what'?s running|what are you (?:doing|working on)(?: now| right now)?|how(?:'s| is) (?:it|the job|my job) (?:going|coming(?: along)?))\s*[?!.]*$/i;
/** These are a greeting when nothing is going on (E-1445). */
const SMALL_TALK = /^(?:what are you|how(?:'s| is) it)\b/i;
const GOAL_HOW = "Send /goal and what you want done, all in one message: research, a plan, a text, sums, a document. I keep at it until all of it is done well.";
const GOAL_CHARS = 4_000;
const WAITS = "Your last message is waiting for a free AI model. I'll answer it as soon as one is free.";
/** Asked for the list in the ways people ask (E-1458): a model's own list took 18 seconds and left half of it out. */
const HELP = /^(?:\/help|\/commands|(?:(?:hey|hi|ok(?:ay)?|so|and|cool|wait)[, ]+)*(?:what (?:all |else )?(?:can|do) (?:you|u|ya) do(?: for me)?|what can i (?:do (?:with (?:this|it|you|u)|here)|ask(?: (?:you|u))?)|how can (?:you|u) help(?: me)?|what are (?:you|u) (?:capable of|good (?:at|for))))\s*[?!.]*$/i;
/** Voice notes are short: what does not fit is read, not heard. */
const NOTE_CHARS = 1_200;
const NO_VOICE = "(I can't make voice notes right now, so here it is in writing.)";

/** What IMPEX says it can do names only what works here now: calls may be off, and the server may have no voice of its own. */
export const lineHelp = (can: { calls: boolean; voice: boolean }) => [
  "Text me what you need. For example:",
  "• Research with sources, comparisons, plans, letters. \"Humanize this: …\" rewrites a text so it sounds like a person. Ask for a Word, PDF, Excel or PowerPoint file and I'll send one.",
  "• Also a web page, a table (CSV), a calendar event, a contact card, a QR code or a chart as a file. Or a small program: sums, dice, puzzles.",
  "• \"Draw a fox in the snow\" for a picture; also GIFs, short clips, tunes and ringtones. Send a photo or a PDF: \"crop it\", \"brighter\", \"fill in this form\".",
  "• \"Pharmacy open late near Times Square\", \"how long is the drive to Boston\", \"250 dollars in euros\", \"what's in the news\".",
  "• \"Track my package\", \"get me an Uber to JFK\", \"flights from Boston to Miami\": a link that opens filled in, the last tap is yours.",
  "• Bigger jobs run in the background: I text you progress and the result. Text status or stop any time. \"Every weekday at 8, send me the news about…\" or \"Tell me when the price drops below $50\" works too. /goal and what you want: I don't stop until all of it is done well.",
  "• Reminders (answer \"snooze 20 min\" to one), the weather, what you send me (photos, videos, voice notes, PDFs, Word and Excel files), things to remember. \"Forget that\" deletes them; \"import my memory from ChatGPT\" brings over what it knows.",
  "• To-dos with a due date, a shopping list, your calendar, when you are free. \"Link my calendar\" lets me read the one you have.",
  "• \"Spent 12 on lunch\", \"Ben owes me 40\", \"track my reading\", \"start the timer for Acme\", links for later, a journal: I keep it and add it up.",
  ...(can.calls || can.voice ? [`• ${[...(can.calls ? ["\"Call me\" to talk live. \"FaceTime me\" to see your own PC and tell it what to do (it needs IMPEX on the PC)."] : []), ...(can.voice ? ["\"Answer with a voice note\" to hear me."] : [])].join(" ")}`] : []),
  "• \"Make me a shortcut that…\" for your iPhone: I send it ready to add. Send me one to hear what it does.",
  "• \"Connect my iPhone\" for alarms, timers, calendar events, notes and texts from your number (iOS 27).",
  "• /background silver changes this chat's background.",
  "Text STOP in capitals to disconnect and delete your data.",
].join("\n");

/** Their account and what IMPEX keeps of them, and this line's own commands: for IMPEX, also while a call goes on. */
const ACCOUNT = /\b(?:delete|close|cancel|remove|deactivate|erase|end|export|download)\b.{0,20}\b(?:my|this|the)\s+(?:impex\s+)?(?:account|data|subscription)\b(?!\s+(?:in|on|from|at)\b)/i;
export const aboutThemselves = (text: string): boolean => ACCOUNT.test(text) || ["everything", "chats", "chat", "unclear"].includes(scopeOf(text)) || /^\/(?!facetime\b|pc\b)[a-z]/i.test(text);

export function lineAbilities(o: {
  state: AccountState;
  chat: Pick<PlatformChat, "callAbilities" | "speak">;
  work: WorkDesk;
  modelTest: ModelTest;
  /** Absent: calls are switched off. */
  calls?: PublicCalls;
  /** The person's own PC on their iPhone (ADR-0457). */
  pc?: Pick<PcRelay, "text" | "stop">;
  /** The person's own IMPEX app, linked to this chat (ADR-0519). */
  app?: Pick<AppLinks, "text" | "takes">;
  background: (account: string, choice: BackgroundChoice) => Promise<boolean>;
  encode?: (sound: Buffer) => Promise<Buffer | undefined>;
}) {
  /** The answer as a voice note, or undefined when the server's voice or the converter is not there now. */
  async function voiceNote(account: string, words: string, signal: AbortSignal): Promise<TurnFile | undefined> {
    const parts: { audio: Buffer; mime: string }[] = [];
    for (const piece of chunk(words, 380)) {
      const r = await o.chat.speak(account, piece, { signal });
      if ("limited" in r) return undefined;
      parts.push(r);
    }
    if (!parts.length || parts.some((p) => p.mime !== parts[0]!.mime)) return undefined;
    const sound = /wav/.test(parts[0]!.mime) ? joinWav(parts.map((p) => p.audio)) : Buffer.concat(parts.map((p) => p.audio));
    const bytes = await (o.encode ?? toVoiceNote)(sound);
    return bytes && { name: "IMPEX.m4a", mime: "audio/mp4", bytes };
  }

  return {
    /** "/goal ..." (ADR-0448): what follows the word, carried out without a model. */
    goal(account: string, words: string): string {
      if (!words || /^status[\s.!]*$/i.test(words)) return o.work.goalStatus(account) ?? `No goal is running. ${GOAL_HOW}`;
      if (/^(?:stop|cancel|end|pause)(?: it| (?:the|my) goal)?[\s.!]*$/i.test(words)) return o.work.stopGoal(account) ? "Stopped your goal." : "No goal is running.";
      if (pointsBack(words) || words.length < 10) return `I start a goal from what you write after /goal. ${GOAL_HOW}`;
      if (words.length > GOAL_CHARS) return `That is too long for one goal: keep it under ${GOAL_CHARS.toLocaleString("en-US")} letters.`;
      if (!o.work.startGoal(account, words, urlsIn(words))) return `${o.work.goalStatus(account)} One goal at a time: /goal stop ends it.`;
      return "Goal started. I keep at it until the whole of it is done and has passed a separate check, then I text you the result. The models are free and shared, so a big one can take until tomorrow. /goal shows how far it is, /goal stop ends it.";
    },
    async intercept(account: string, raw: string, on: { busy: boolean; kept?: number }): Promise<{ handled: boolean; reply?: string }> {
      const text = raw.trim(), done = (reply: string) => ({ handled: true, reply });
      // First: while the person's own PC is on their phone, what they text is for it (ADR-0457). Never what is about their life or their data here.
      if (text === "stop" && o.pc?.stop(account)) return { handled: true };
      if (text && text !== "stop" && o.pc && !helpLine(text) && !aboutThemselves(text)) { const x = o.pc.text(account, text); if (x.handled) return x; }
      // Then the person's own IMPEX app (ADR-0519): the link words, and, when they said "use my app" and it is running, every text. STOP in capitals, help and what is about their account here never go there.
      if (text && o.app && !helpLine(text) && !aboutThemselves(text) && (text !== "stop" || o.app.takes(account))) { const x = o.app.text(account, text); if (x.handled) return x; }
      if (text === "stop") { // the line's own word for any plain stop
        const n = on.busy ? 0 : o.work.stopJobs(account);
        return n ? done(n === 1 ? "Stopped that job." : `Stopped ${n} jobs.`) : { handled: false };
      }
      const goal = afterSlash(text);
      if (goal !== undefined && !helpLine(goal)) return done(this.goal(account, goal));
      if (asksForCall(text)) return done(o.calls ? o.calls.invite(account) : "Calls are switched off right now. Send me a voice note instead.");
      const background = parseBackgroundCommand(text);
      if (background) return done(background === "help" ? BACKGROUND_HELP : await o.background(account, background) ? "Done. It can take a moment to show." : "Apple's side refused the background change. Try again later.");
      if (STATUS.test(text)) {
        const going = [on.kept ? WAITS : "", o.work.status(account) ?? ""].filter(Boolean).join("\n");
        if (going || !SMALL_TALK.test(text)) return done(going || "Nothing is running in the background.");
      }
      if (HELP.test(text)) return done(lineHelp({ calls: Boolean(o.calls), voice: o.chat.callAbilities(account).speak }));
      // Without a model, so it also works while they are down, which is when it is asked for.
      const test = asksForModelTest(text);
      if (test) return done(o.modelTest.ask(account, o.work, text, test.again));
      const wish = voiceWish(text);
      if (wish === "always" || wish === "never") {
        if (wish === "always" && !o.chat.callAbilities(account).speak) return done("I can't make voice notes right now. Ask me again later.");
        o.state.set(account, "voice", wish);
        if (onlyVoiceWish(text)) return done(wish === "always" ? "Done. I'll answer with voice notes from now on. Say \"text me instead\" to go back." : "Okay, back to text.");
      }
      return { handled: false };
    },

    /** Runs a turn the way the person wants it answered: on the call, as a voice note, or as text. */
    async answer(account: string, text: string, signal: AbortSignal, input: TurnInput | undefined, turn: (voice?: "line" | "note") => Promise<TurnResult>): Promise<TurnAnswer> {
      if (input?.spoken) return turn("line");
      const wish = voiceWish(text);
      const wanted = wish === "once" || wish === "always" || (wish !== "never" && o.state.get(account, "voice") === "always");
      const able = wanted && o.chat.callAbilities(account).speak;
      const r = await turn(able ? "note" : undefined);
      if (!wanted || r.limited) return r;
      const parts = splitCallReply(r.reply), whole = [parts.say, parts.text].filter(Boolean).join("\n\n");
      const words = spoken(parts.say, NOTE_CHARS);
      const note = able && words ? await voiceNote(account, words, signal).catch(() => undefined) : undefined;
      if (!note) return { ...r, reply: wish ? `${whole}\n\n${NO_VOICE}` : whole };
      // What a voice cannot say (a link), a help line's number and what was cut for length is texted in full.
      const lossy = /https?:\/\/|```/.test(parts.say) || namesHelpLine(parts.say) || spoken(parts.say, 1e6).length > words.length;
      return { ...r, reply: lossy ? whole : parts.text ?? "", voice: { note, words: lossy ? "" : parts.say } };
    },
  };
}
